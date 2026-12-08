import React, { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { apiClient } from "../../api/client";
import { formatearFechaHoraLegible } from "../../utils/expedientePresentacion";
import { tesoreriaService, type DtoOrdenPago, type DtoSaldosExpediente, type CausalDevolucion } from "../../services/tesoreria.service";
import {
  listarMisSolicitudesDinamicas,
  type SolicitudDinamicaCiudadanoDto,
} from "../../services/procedimientosTupa.service";
import SubsanacionCiudadanaModal from "../../components/tramite/SubsanacionCiudadanaModal";
import {
  atencionComercialService,
  type SolicitudComercialDetalleDto,
} from "../../services/atencionComercial.service";
import { useAuthStore } from "../../stores/authStore";
import emptyExpedientesImg from "../../assets/sigd/empty-expedientes.webp";

export interface SolicitudVinculacionDto {
  solicitudId: string;
  expedienteId: string;
  cut: string;
  motivo: string | null;
  estado: 'PENDIENTE' | 'APROBADA' | 'RECHAZADA';
  motivoRechazo: string | null;
  fechaSolicitud: string;
  fechaResolucion: string | null;
}

export interface DtoExpedienteCiudadano {
  expedienteId: string;
  cut: string;
  codigoExpediente: string;
  numero: string;
  asunto: string;
  tipoDocumento: string;
  tipoTramite: string | null;
  estado: string;
  fechaRadicacion: string;
  canalIngreso: string;
  totalFolios: number;
  resolucionNumero?: string | null;
  resolucionEstado?: string | null;
  resolucionDisponible?: boolean;
  cvd?: string | null;
  notificacionId?: string | null;
  notificacionEstadoDetallado?: 'PUESTA_A_DISPOSICION' | 'LEIDA' | 'DESCARGADA' | 'ACUSE_CONFIRMADO' | null;
  tieneAcuse?: boolean;
  observacionActiva?: {
    idObservacion: string;
    estadoObservacion: string;
    motivo: string;
    areaObservacionNombre: string | null;
    numeroConstancia: string | null;
    subsanadoEn: string | null;
    fechaLimiteSubsanacion: string | null;
  } | null;
}


export interface PasoProgresoCiudadano {
  id: string;
  titulo: string;
  estado: 'COMPLETADO' | 'EN_CURSO' | 'PENDIENTE';
  icono: string;
  descripcion: string;
  badgeClase: string;
}

export function calcularProgresoCiudadano(
  estadoExpediente: string,
  notificacionEstadoDetallado?: DtoExpedienteCiudadano['notificacionEstadoDetallado'],
): PasoProgresoCiudadano[] {
  const norm = estadoExpediente.toUpperCase();
  const esArchivado = norm === 'ARCHIVADO';
  const esResuelto = norm === 'RESUELTO' || norm === 'ATENDIDO' || esArchivado;
  const esRevision = norm === 'EN_REVISION' || norm === 'RECEPCIONADO' || norm === 'EN_CALIFICACION' || esResuelto;
  const esDerivado = norm === 'DERIVADO' || esRevision;

  return [
    {
      id: 'paso-1',
      titulo: 'Solicitud recibida',
      estado: 'COMPLETADO',
      icono: '✓',
      descripcion: 'Ingreso formal en Mesa de Partes Virtual',
      badgeClase: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    },
    {
      id: 'paso-2',
      titulo: 'Pago confirmado',
      estado: esDerivado ? 'COMPLETADO' : 'EN_CURSO',
      icono: esDerivado ? '✓' : '●',
      descripcion: esDerivado ? 'Derecho de tramitación cancelado' : 'Validación transversal en Tesorería',
      badgeClase: esDerivado
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : 'bg-blue-50 border-blue-200 text-blue-900 animate-pulse',
    },
    {
      id: 'paso-3',
      titulo: 'Derivado al área responsable',
      estado: esDerivado ? 'COMPLETADO' : 'PENDIENTE',
      icono: esDerivado ? '✓' : '○',
      descripcion: esDerivado ? 'Expediente remitido a la unidad técnica' : 'En Mesa de Partes para pase oficial',
      badgeClase: esDerivado
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : 'bg-slate-50 border-slate-200 text-slate-500',
    },
    {
      id: 'paso-4',
      titulo: norm === 'OBSERVADO' ? 'Observado' : norm === 'SUBSANADO' ? 'Subsanación enviada' : 'En evaluación',
      estado: esResuelto
        ? 'COMPLETADO'
        : norm === 'OBSERVADO' || norm === 'SUBSANADO' || norm === 'EN_REVISION' || norm === 'RECEPCIONADO' || norm === 'DERIVADO'
        ? 'EN_CURSO'
        : 'PENDIENTE',
      icono: esResuelto
        ? '✓'
        : norm === 'OBSERVADO'
        ? '!'
        : norm === 'SUBSANADO' || norm === 'EN_REVISION' || norm === 'RECEPCIONADO' || norm === 'DERIVADO'
        ? '●'
        : '○',
      descripcion: esResuelto
        ? 'Evaluación y calificación finalizada'
        : norm === 'OBSERVADO'
        ? 'Requiere respuesta o subsanación del administrado'
        : norm === 'SUBSANADO'
        ? 'Subsanación ingresada, pendiente de revisión institucional'
        : norm === 'EN_REVISION' || norm === 'RECEPCIONADO' || norm === 'DERIVADO'
        ? 'Revisión técnica de requisitos por especialista'
        : 'En espera de turno de calificación',
      badgeClase: esResuelto
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : norm === 'OBSERVADO'
        ? 'bg-rose-50 border-rose-300 text-rose-900'
        : norm === 'SUBSANADO'
        ? 'bg-teal-50 border-teal-300 text-teal-900'
        : norm === 'EN_REVISION' || norm === 'RECEPCIONADO' || norm === 'DERIVADO'
        ? 'bg-amber-50 border-amber-200 text-amber-900 animate-pulse'
        : 'bg-slate-50 border-slate-200 text-slate-500',
    },
    {
      id: 'paso-5',
      titulo: 'Respuesta / Notificación',
      estado: esResuelto ? 'COMPLETADO' : 'PENDIENTE',
      icono: esResuelto ? '✓' : '○',
      descripcion: !esResuelto
        ? 'Pendiente de emisión de acto administrativo'
        : notificacionEstadoDetallado === 'ACUSE_CONFIRMADO'
          ? 'Notificación entregada y acuse confirmado'
          : notificacionEstadoDetallado === 'DESCARGADA'
            ? 'Resolución descargada en Casilla (acuse pendiente)'
            : notificacionEstadoDetallado === 'LEIDA'
              ? 'Notificación leída en Casilla (descarga/acuse pendientes)'
              : 'Puesta a disposición en Casilla (entrega/acuse pendiente)',
      badgeClase: esResuelto
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : 'bg-slate-50 border-slate-200 text-slate-500',
    },
    {
      id: 'paso-6',
      titulo: 'Finalizado',
      estado: esArchivado ? 'COMPLETADO' : 'PENDIENTE',
      icono: esArchivado ? '✓' : '○',
      descripcion: esArchivado
        ? 'Trámite concluido formalmente y archivado'
        : 'Expediente activo en el flujo documental',
      badgeClase: esArchivado
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : 'bg-slate-50 border-slate-200 text-slate-500',
    },
  ];
}

export default function MisExpedientesPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [expedientes, setExpedientes] = useState<DtoExpedienteCiudadano[]>([]);
  const [misSolicitudesDinamicas, setMisSolicitudesDinamicas] = useState<SolicitudDinamicaCiudadanoDto[]>([]);
  const [cargando, setCargando] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [expedienteSubsanarId, setExpedienteSubsanarId] = useState<string | null>(null);

  const [modalPago, setModalPago] = useState<{
    cargando: boolean;
    error: string | null;
    cut: string;
    orden: DtoOrdenPago | null;
    tieneOrden: boolean;
  } | null>(null);

  const [copiado, setCopiado] = useState(false);
  const [saldosDevolucion, setSaldosDevolucion] = useState<DtoSaldosExpediente | null>(null);
  const [errorDevolucion, setErrorDevolucion] = useState<string | null>(null);
  const [enviandoDevolucion, setEnviandoDevolucion] = useState(false);
  const [ordenDevolucionId, setOrdenDevolucionId] = useState("");
  const [causalDevolucion, setCausalDevolucion] = useState<CausalDevolucion>("SOBREPAGO");
  const [montoDevolucion, setMontoDevolucion] = useState("");
  const [motivoDevolucion, setMotivoDevolucion] = useState("");
  const [expandido, setExpandido] = useState<Record<string, boolean>>({});

  const [solicitudesVinculacion, setSolicitudesVinculacion] = useState<SolicitudVinculacionDto[]>([]);
  const [mostrarSolicitudes, setMostrarSolicitudes] = useState<boolean>(false);
  const [modalVinculacion, setModalVinculacion] = useState<boolean>(false);
  const [cutVinculacion, setCutVinculacion] = useState<string>('');
  const [motivoVinculacion, setMotivoVinculacion] = useState<string>('');
  const [enviandoVinculacion, setEnviandoVinculacion] = useState<boolean>(false);
  const [errorVinculacion, setErrorVinculacion] = useState<string | null>(null);
  const [exitoVinculacion, setExitoVinculacion] = useState<string | null>(null);
  const [descargandoExpId, setDescargandoExpId] = useState<string | null>(null);
  const [errorDescargaResolucion, setErrorDescargaResolucion] = useState<string | null>(null);
  const [modalComercial, setModalComercial] = useState<{
    cargando: boolean;
    procesando: boolean;
    error: string | null;
    detalle: SolicitudComercialDetalleDto | null;
  } | null>(null);

  const abrirDetalleComercial = async (codigoSolicitud: string) => {
    setModalComercial({ cargando: true, procesando: false, error: null, detalle: null });
    try {
      const det = await atencionComercialService.obtenerDetalle(codigoSolicitud);
      setModalComercial({ cargando: false, procesando: false, error: null, detalle: det });
    } catch (err: any) {
      setModalComercial({
        cargando: false,
        procesando: false,
        error: err?.response?.data?.detail || err?.response?.data?.message || 'No se pudo cargar el detalle comercial.',
        detalle: null,
      });
    }
  };

  const responderOfertaComercial = async (aceptar: boolean) => {
    const det = modalComercial?.detalle;
    if (!det) return;
    setModalComercial((prev) => (prev ? { ...prev, procesando: true, error: null } : prev));
    try {
      const updated = await atencionComercialService.confirmarDisponibilidadCiudadano(det.codigoSolicitud, {
        aceptar,
        versionEsperada: det.versionConcurrencia,
      });
      setModalComercial({ cargando: false, procesando: false, error: null, detalle: updated });
      void cargarExpedientes();
    } catch (err: any) {
      setModalComercial((prev) =>
        prev
          ? {
              ...prev,
              procesando: false,
              error: err?.response?.data?.detail || err?.response?.data?.message || 'No se pudo registrar su confirmación.',
            }
          : prev,
      );
    }
  };

  const cargarSolicitudesVinculacion = async () => {
    try {
      const resp = await apiClient.get<SolicitudVinculacionDto[]>(
        '/api/v1/tramites/vinculaciones/mis-solicitudes'
      );
      if (resp && Array.isArray(resp.data)) {
        setSolicitudesVinculacion(resp.data);
      }
    } catch {
      // Ignorar si no está disponible
    }
  };

  const handleSolicitarVinculacion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cutVinculacion.trim()) {
      setErrorVinculacion('Ingrese el código CUT del expediente.');
      return;
    }
    setEnviandoVinculacion(true);
    setErrorVinculacion(null);
    setExitoVinculacion(null);
    try {
      await apiClient.post('/api/v1/tramites/vinculaciones', {
        cut: cutVinculacion.trim().toUpperCase(),
        motivo: motivoVinculacion.trim() || undefined,
      });
      setExitoVinculacion('Solicitud de vinculación enviada exitosamente. Mesa de Partes revisará su solicitud.');
      setCutVinculacion('');
      setMotivoVinculacion('');
      void cargarSolicitudesVinculacion();
      void cargarExpedientes();
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'No se pudo enviar la solicitud de vinculación.';
      setErrorVinculacion(msg);
    } finally {
      setEnviandoVinculacion(false);
    }
  };

  const toggleProgreso = (expId: string) => {
    setExpandido((prev) => ({ ...prev, [expId]: !prev[expId] }));
  };

  const abrirModalPago = async (expedienteId: string, cut: string) => {
    setModalPago({ cargando: true, error: null, cut, orden: null, tieneOrden: false });
    setSaldosDevolucion(null);
    setErrorDevolucion(null);
    try {
      const [resp, saldos] = await Promise.all([
        tesoreriaService.obtenerPagoExpediente(expedienteId),
        tesoreriaService.obtenerSaldosExpediente(expedienteId),
      ]);
      setSaldosDevolucion(saldos);
      setModalPago({
        cargando: false,
        error: null,
        cut,
        orden: resp.pago,
        tieneOrden: resp.tieneOrden,
      });
    } catch (err: unknown) {
      setModalPago({
        cargando: false,
        error: err instanceof Error ? err.message : "Error al consultar estado de pago.",
        cut,
        orden: null,
        tieneOrden: false,
      });
    }
  };

  const descargarResolucionExpediente = async (exp: DtoExpedienteCiudadano) => {
    setErrorDescargaResolucion(null);
    setDescargandoExpId(exp.expedienteId);
    try {
      const resp = await apiClient.get<{
        downloadUrl: string;
        nombreArchivo: string;
        notificacionId?: string | null;
      }>(`/api/v1/tramites/expedientes/${exp.expedienteId}/resolucion/descargar`);

      const { downloadUrl, nombreArchivo, notificacionId } = resp.data;
      if (!downloadUrl) {
        throw new Error('No se obtuvo enlace de descarga válido para la resolución.');
      }

      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = nombreArchivo || `Resolucion_${exp.cut}.pdf`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      const idNotifConfirm = notificacionId || exp.notificacionId;
      if (idNotifConfirm) {
        await apiClient
          .post(`/api/v1/casilla/notificaciones/${idNotifConfirm}/descarga`)
          .catch(() => undefined);
      }
      void cargarExpedientes();
    } catch (err: unknown) {
      const detalle =
        (err as { response?: { data?: { detail?: string; message?: string } } })?.response?.data
          ?.detail ||
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error ? err.message : 'No se pudo descargar el PDF resolutivo.');
      setErrorDescargaResolucion(`${exp.cut}: ${detalle}`);
    } finally {
      setDescargandoExpId(null);
    }
  };

  const enviarDevolucion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!saldosDevolucion || enviandoDevolucion) return;
    const orden = saldosDevolucion.ordenes.find((item) => item.ordenPagoId === ordenDevolucionId);
    const monto = Number(montoDevolucion);
    if (!orden || !Number.isFinite(monto) || monto <= 0 || monto > orden.saldoDevolvible || motivoDevolucion.trim().length < 10) {
      setErrorDevolucion("Revise el monto, el saldo disponible y el motivo (mínimo 10 caracteres).");
      return;
    }
    setEnviandoDevolucion(true);
    setErrorDevolucion(null);
    try {
      await tesoreriaService.solicitarDevolucion({
        expedienteId: saldosDevolucion.expedienteId,
        ordenPagoId: ordenDevolucionId,
        causal: causalDevolucion,
        montoSolicitado: monto,
        motivo: motivoDevolucion.trim(),
      });
      setSaldosDevolucion(await tesoreriaService.obtenerSaldosExpediente(saldosDevolucion.expedienteId));
      setOrdenDevolucionId("");
      setMontoDevolucion("");
      setMotivoDevolucion("");
    } catch (error) {
      setErrorDevolucion(error instanceof Error ? error.message : "No se pudo registrar la devolución.");
    } finally {
      setEnviandoDevolucion(false);
    }
  };

  const cargarExpedientes = async () => {
    setCargando(true);
    setError(null);
    try {
      const response = await apiClient.get<DtoExpedienteCiudadano[]>(
        "/api/v1/tramites/mis-expedientes"
      );
      setExpedientes(Array.isArray(response.data) ? response.data : []);
    } catch (err: unknown) {
      const mensaje =
        err instanceof Error ? err.message : "Error al cargar sus expedientes.";
      setError(mensaje);
    } finally {
      setCargando(false);
    }
  };

  const cargarSolicitudesDinamicas = async () => {
    try {
      const lista = await listarMisSolicitudesDinamicas();
      setMisSolicitudesDinamicas(lista);
    } catch {
      // No bloquear la vista principal si falla este bloque secundario
    }
  };

  const abrirAnexoSolicitudDinamica = async (codigoSolicitud: string, sha256: string, nombreArchivo: string) => {
    const tokenActual = useAuthStore.getState().accessToken;
    if (!tokenActual) return;
    try {
      const res = await fetch(
        `/api/v1/tramites/solicitudes-dinamicas/${encodeURIComponent(codigoSolicitud)}/anexos/${encodeURIComponent(sha256)}`,
        { headers: { Authorization: `Bearer ${tokenActual}` } },
      );
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = nombreArchivo || "anexo.pdf";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      // Silencio seguro
    }
  };

  useEffect(() => {
    void cargarExpedientes();
    void cargarSolicitudesVinculacion();
    void cargarSolicitudesDinamicas();
  }, []);

  useEffect(() => {
    const targetSubsanar = searchParams.get("subsanar")?.trim();
    if (!targetSubsanar || expedientes.length === 0) return;
    const encontrado = expedientes.find(
      (e) =>
        e.expedienteId === targetSubsanar ||
        e.cut.toUpperCase() === targetSubsanar.toUpperCase(),
    );
    if (encontrado) {
      setExpedienteSubsanarId(encontrado.expedienteId);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("subsanar");
      setSearchParams(nextParams, { replace: true });
    }
  }, [expedientes, searchParams, setSearchParams]);

  const formatFecha = (isoString: string) => formatearFechaHoraLegible(isoString);

  const getBadgeEstado = (estado: string) => {
    const norm = estado.toUpperCase();
    if (norm.includes("REGISTRADO") || norm.includes("INICIADO")) {
      return "bg-gradient-to-b from-white via-blue-50/80 to-blue-100/60 text-blue-900 border-blue-200/80 shadow-[0_1px_3px_rgba(59,130,246,0.1),inset_0_1px_1px_rgba(255,255,255,0.9)]";
    }
    if (norm.includes("TRAMITE") || norm.includes("REVISION") || norm.includes("DERIVADO")) {
      return "bg-gradient-to-b from-white via-amber-50/80 to-amber-100/60 text-amber-900 border-amber-200/80 shadow-[0_1px_3px_rgba(245,158,11,0.1),inset_0_1px_1px_rgba(255,255,255,0.9)]";
    }
    if (norm.includes("ATENDIDO") || norm.includes("RESUELTO") || norm.includes("FINALIZADO") || norm.includes("CONCLUIDO") || norm.includes("ARCHIVADO")) {
      return "bg-gradient-to-b from-white via-emerald-50/80 to-emerald-100/60 text-emerald-900 border-emerald-200/80 shadow-[0_1px_3px_rgba(16,185,129,0.1),inset_0_1px_1px_rgba(255,255,255,0.9)]";
    }
    if (norm.includes("OBSERVADO")) {
      return "bg-gradient-to-b from-white via-rose-50/80 to-rose-100/60 text-rose-900 border-rose-200/80 shadow-[0_1px_3px_rgba(244,63,94,0.1),inset_0_1px_1px_rgba(255,255,255,0.9)]";
    }
    return "bg-gradient-to-b from-white via-slate-50/80 to-slate-100/60 text-slate-800 border-slate-200/80 shadow-[0_1px_3px_rgba(0,0,0,0.04),inset_0_1px_1px_rgba(255,255,255,0.9)]";
  };

  return (
    <main className="min-h-screen bg-slate-50 py-6 px-3.5 sm:px-6 sm:py-8 lg:px-8 text-slate-900">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Cabecera del Portal Ciudadano */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-200/80 bg-gradient-to-b from-white via-sky-50/80 to-blue-50/60 px-3 py-1 text-xs font-bold text-sky-950 shadow-[0_2px_6px_rgba(14,165,233,0.12),inset_0_1px_1px_rgba(255,255,255,0.9)] mb-1">
              Portal del Ciudadano
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Mis Expedientes
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-slate-500">
              Bienvenido(a), <span className="font-semibold text-slate-700">Mi cuenta</span>. Aquí puedes consultar y dar seguimiento a todos tus trámites registrados.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setModalVinculacion(true);
                setErrorVinculacion(null);
                setExitoVinculacion(null);
                void cargarSolicitudesVinculacion();
              }}
              className="inline-flex items-center rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs sm:text-sm font-semibold text-cyan-800 shadow-2xs hover:bg-cyan-100 transition"
            >
              🔗 Vincular Trámite Previo
            </button>
            <Link
              to="/casilla"
              className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition"
            >
              Casilla Electrónica
            </Link>
            <Link
              to="/tramite"
              state={{ nuevoTramite: true }}
              className="inline-flex items-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition"
            >
              + Nuevo Trámite
            </Link>
          </div>
        </div>

        {/* Estados de carga y error */}
        {cargando && (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
            <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-blue-600 border-r-transparent align-[-0.125em] motion-reduce:animate-[spin_1.5s_linear_infinite]" />
            <p className="mt-3 text-sm text-slate-600 font-medium">Cargando tus expedientes...</p>
          </div>
        )}

        {error && !cargando && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-800">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-sm">No se pudieron cargar los expedientes</h3>
                <p className="text-xs mt-1 text-rose-700">{error}</p>
              </div>
              <button
                type="button"
                onClick={() => void cargarExpedientes()}
                className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 transition"
              >
                Reintentar
              </button>
            </div>
          </div>
        )}

        {/* Banner de Solicitudes de Vinculación */}
        {solicitudesVinculacion.length > 0 && (
          <div className="rounded-2xl border border-cyan-200 bg-gradient-to-r from-cyan-50/70 via-white to-teal-50/40 p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base" aria-hidden="true">🔗</span>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-950">
                    Solicitudes de Vinculación de Trámites Previos ({solicitudesVinculacion.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Trámites presentados presencialmente o por Mesa Digital pública que solicitó asociar formalmente a su cuenta.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMostrarSolicitudes((prev) => !prev)}
                className="text-xs font-semibold text-cyan-800 underline hover:text-cyan-950 cursor-pointer"
              >
                {mostrarSolicitudes ? 'Ocultar detalles ▲' : 'Ver solicitudes ▼'}
              </button>
            </div>

            {mostrarSolicitudes && (
              <div className="mt-3 divide-y divide-cyan-100 border-t border-cyan-100 pt-3 space-y-2">
                {solicitudesVinculacion.map((sol) => (
                  <div key={sol.solicitudId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-cyan-900">{sol.cut}</span>
                      <span className="text-slate-400 mx-2">•</span>
                      <span className="text-slate-500">
                        Fecha: {new Date(sol.fechaSolicitud).toLocaleDateString('es-PE')}
                      </span>
                      {sol.motivo && (
                        <p className="text-slate-600 italic mt-0.5">&quot;{sol.motivo}&quot;</p>
                      )}
                      {sol.estado === 'RECHAZADA' && sol.motivoRechazo && (
                        <p className="text-rose-700 font-medium mt-0.5">Motivo rechazo: {sol.motivoRechazo}</p>
                      )}
                    </div>
                    <div>
                      {sol.estado === 'PENDIENTE' && (
                        <span className="inline-block rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 font-bold text-amber-800 text-[11px]">
                          En revisión Mesa de Partes
                        </span>
                      )}
                      {sol.estado === 'APROBADA' && (
                        <span className="inline-block rounded-full bg-emerald-100 border border-emerald-300 px-2.5 py-0.5 font-bold text-emerald-800 text-[11px]">
                          ✓ Aprobada y Vinculado
                        </span>
                      )}
                      {sol.estado === 'RECHAZADA' && (
                        <span className="inline-block rounded-full bg-rose-100 border border-rose-300 px-2.5 py-0.5 font-bold text-rose-800 text-[11px]">
                          Rechazada
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Contenido principal: listado o estado vacío */}
        {!cargando && !error && (
          <>
            {errorDescargaResolucion && (
              <div
                className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-3"
                role="alert"
              >
                <span>{errorDescargaResolucion}</span>
                <button
                  type="button"
                  onClick={() => setErrorDescargaResolucion(null)}
                  className="font-semibold text-amber-800 hover:underline shrink-0"
                >
                  Cerrar
                </button>
              </div>
            )}
            {expedientes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 sm:p-12 text-center shadow-xs">
                <div className="mx-auto mb-3 flex justify-center">
                  <img
                    src={emptyExpedientesImg}
                    alt="Sin expedientes"
                    width={144}
                    height={144}
                    loading="lazy"
                    decoding="async"
                    className="h-28 sm:h-36 w-auto object-contain aspect-square"
                  />
                </div>
                <h3 className="mt-3 text-base font-bold text-slate-900">
                  Aún no tienes expedientes radicados
                </h3>
                <p className="mt-1 text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                  No tienes expedientes pendientes. Todos los trámites que presentes a través de la Mesa de Partes Virtual aparecerán aquí con su estado y seguimiento en vivo.
                </p>
                <div className="mt-6">
                  <Link
                    to="/tramite"
                    state={{ nuevoTramite: true }}
                    className="inline-flex items-center rounded-lg bg-suiza-primary px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-suiza-hover transition"
                  >
                    Presentar Primer Trámite
                  </Link>
                </div>
              </div>
            ) : (
              <div className="relative overflow-hidden rounded-2xl border border-sky-200/70 bg-white/90 shadow-[0_4px_20px_-4px_rgba(14,165,233,0.08)] backdrop-blur-xs before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-[1px] before:bg-gradient-to-r before:from-transparent before:via-white before:to-transparent">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-slate-600">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase font-semibold text-slate-700">
                      <tr>
                        <th scope="col" className="px-5 py-3.5">CUT</th>
                        <th scope="col" className="px-5 py-3.5">Fecha</th>
                        <th scope="col" className="px-5 py-3.5">Asunto / Tipo</th>
                        <th scope="col" className="px-5 py-3.5 text-center">Folios</th>
                        <th scope="col" className="px-5 py-3.5">Canal</th>
                        <th scope="col" className="px-5 py-3.5">Estado</th>
                        <th scope="col" className="px-5 py-3.5 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expedientes.map((exp) => (
                        <React.Fragment key={exp.expedienteId}>
                          <tr className="hover:bg-slate-50/70 transition">
                          <td className="px-5 py-4 font-mono font-bold text-blue-700 whitespace-nowrap">
                            {exp.cut}
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap text-xs text-slate-500">
                            {formatFecha(exp.fechaRadicacion)}
                          </td>
                          <td className="px-5 py-4 max-w-xs">
                            <p className="font-semibold text-slate-800 line-clamp-1">{exp.asunto}</p>
                            <p className="text-xs text-slate-500 line-clamp-1">
                              {exp.tipoTramite || exp.tipoDocumento}
                            </p>
                          </td>
                          <td className="px-5 py-4 text-center whitespace-nowrap font-mono text-xs">
                            {exp.totalFolios}
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              {exp.canalIngreso}
                            </span>
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            <span
                              className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getBadgeEstado(
                                exp.estado
                              )}`}
                            >
                              {exp.estado}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => toggleProgreso(exp.expedienteId)}
                              className="rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition inline-flex items-center gap-1"
                              aria-expanded={Boolean(expandido[exp.expedienteId])}
                              aria-label="Ver progreso del trámite"
                            >
                              <span>{expandido[exp.expedienteId] ? "▲ Ocultar" : "▼ Progreso"}</span>
                            </button>
                            {(exp.estado === 'RESUELTO' || exp.estado === 'ATENDIDO' || exp.estado === 'ARCHIVADO') && (
                              <>
                                {exp.resolucionDisponible ? (
                                  <button
                                    type="button"
                                    disabled={descargandoExpId === exp.expedienteId}
                                    onClick={() => void descargarResolucionExpediente(exp)}
                                    className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 transition inline-flex items-center gap-1 disabled:opacity-50"
                                    title={exp.resolucionNumero ? `Descargar ${exp.resolucionNumero}` : 'Descargar resolución PDF'}
                                  >
                                    {descargandoExpId === exp.expedienteId ? 'Abriendo…' : '⬇ PDF'}
                                  </button>
                                ) : (
                                  <span
                                    className="inline-flex items-center rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800"
                                    title="Resolución aún no disponible como archivo PDF descargable"
                                  >
                                    PDF pendiente
                                  </span>
                                )}
                                {exp.cvd && (
                                  <Link
                                    to={`/validador-cvd?cvd=${encodeURIComponent(exp.cvd)}`}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition inline-flex items-center gap-1"
                                    title={`Verificar CVD ${exp.cvd}`}
                                  >
                                    CVD
                                  </Link>
                                )}
                                <Link
                                  to="/casilla"
                                  title={
                                    exp.notificacionEstadoDetallado === 'ACUSE_CONFIRMADO'
                                      ? 'Acuse legal confirmado en Casilla'
                                      : exp.notificacionEstadoDetallado === 'DESCARGADA'
                                        ? 'Resolución descargada (acuse pendiente)'
                                        : exp.notificacionEstadoDetallado === 'LEIDA'
                                          ? 'Leída en Casilla (acuse pendiente)'
                                          : 'Puesta a disposición en Casilla (entrega pendiente)'
                                  }
                                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition inline-flex items-center gap-1 shadow-2xs"
                                >
                                  <span>📫</span>{' '}
                                  {exp.notificacionEstadoDetallado === 'ACUSE_CONFIRMADO'
                                    ? 'Casilla (Acuse OK)'
                                    : exp.notificacionEstadoDetallado === 'DESCARGADA'
                                      ? 'Casilla (Descargada)'
                                      : exp.notificacionEstadoDetallado === 'LEIDA'
                                        ? 'Casilla (Leída)'
                                        : 'Casilla'}
                                </Link>
                              </>
                            )}
                            {exp.estado === 'OBSERVADO' && (
                              <button
                                type="button"
                                onClick={() => setExpedienteSubsanarId(exp.expedienteId)}
                                className="rounded-lg bg-amber-600 hover:bg-amber-700 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition cursor-pointer"
                              >
                                ⚠ Subsanar observación
                              </button>
                            )}
                            {exp.estado === 'SUBSANADO' && (
                              <button
                                type="button"
                                onClick={() => setExpedienteSubsanarId(exp.expedienteId)}
                                className="rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 px-2.5 py-1.5 text-xs font-bold text-teal-900 transition cursor-pointer"
                              >
                                ✓ Ver subsanación
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void abrirModalPago(exp.expedienteId, exp.cut)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                            >
                              Pago
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate(`/consulta/${encodeURIComponent(exp.cut)}`)}
                              className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition"
                            >
                              Seguimiento →
                            </button>
                          </td>
                        </tr>
                        {/* Sub-fila de Progreso Humano Transparente */}
                        {expandido[exp.expedienteId] && (
                          <tr className="bg-slate-50/90 border-b border-slate-200">
                            <td colSpan={7} className="px-5 py-4">
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between text-xs gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-base" aria-hidden="true">📈</span>
                                    <span className="font-bold uppercase tracking-wider text-slate-800">
                                      Progreso del Trámite: <span className="font-mono text-blue-800">{exp.cut}</span>
                                    </span>
                                  </div>
                                  <span className="text-slate-500 text-[11px]">
                                    Seguimiento en línea conforme a la LPAG (sin datos sensibles expuestos)
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 pt-1">
                                  {calcularProgresoCiudadano(exp.estado, exp.notificacionEstadoDetallado).map((paso) => (
                                    <div
                                      key={paso.id}
                                      className={`p-3 rounded-xl border flex flex-col justify-between space-y-1.5 shadow-2xs ${paso.badgeClase}`}
                                    >
                                      <div className="flex items-center justify-between">
                                        <span className="text-xs font-bold">{paso.titulo}</span>
                                        <span className="text-xs font-bold">{paso.icono}</span>
                                      </div>
                                      <p className="text-[11px] leading-tight text-slate-600">
                                        {paso.descripcion}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-3 text-xs text-slate-500 flex items-center justify-between">
                  <span>Total de expedientes: <strong>{expedientes.length}</strong></span>
                  <span>Actualizado en tiempo real</span>
                </div>
              </div>
            )}

            {/* Mis Solicitudes de Servicios Académicos, Alquileres y Otros (SOL) */}
            {misSolicitudesDinamicas.length > 0 && (
              <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden" aria-label="Mis solicitudes de servicio">
                <div className="border-b border-slate-100 bg-slate-50/60 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Mis Solicitudes de Servicio y Reserva ({misSolicitudesDinamicas.length})
                    </h2>
                    <p className="text-xs text-slate-500">
                      Solicitudes de servicios académicos, alquileres y atenciones registradas con código SOL.
                    </p>
                  </div>
                  <Link
                    to="/tupa"
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    + Nueva solicitud de servicio
                  </Link>
                </div>
                <div className="divide-y divide-slate-100">
                  {misSolicitudesDinamicas.map((sol) => {
                    const adjuntos = Array.isArray(sol.datosFormulario?.anexosAdjuntos)
                      ? (sol.datosFormulario.anexosAdjuntos as Array<{ nombreArchivo?: string; sha256?: string; folios?: number }>)
                      : [];
                    return (
                      <div key={sol.idSolicitud} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-blue-800">{sol.codigoSolicitud}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                              {sol.tipoFormulario}
                            </span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${getBadgeEstado(sol.estado)}`}>
                              {sol.estado}
                            </span>
                          </div>
                          <p className="font-semibold text-slate-900">{sol.denominacion}</p>
                          <p className="text-slate-500">
                            Registrada: {formatFecha(sol.fechaSolicitud)}
                            {Number(sol.montoTotal) > 0 ? ` · Importe: S/ ${Number(sol.montoTotal).toFixed(2)}` : ""}
                          </p>
                          {adjuntos.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {adjuntos.map((adj, i) =>
                                adj.sha256 ? (
                                  <button
                                    key={`${sol.idSolicitud}-${adj.sha256}-${i}`}
                                    type="button"
                                    onClick={() => void abrirAnexoSolicitudDinamica(sol.codigoSolicitud, adj.sha256!, adj.nombreArchivo || "anexo.pdf")}
                                    className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                                  >
                                    📄 {adj.nombreArchivo || "Anexo PDF"} {adj.folios ? `(${adj.folios} págs)` : ""}
                                  </button>
                                ) : null
                              )}
                            </div>
                          )}
                        </div>
                        {sol.tipoFormulario === 'VENTA_BIEN' && (
                          <div className="shrink-0">
                            <button
                              type="button"
                              onClick={() => void abrirDetalleComercial(sol.codigoSolicitud)}
                              className="rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 px-3 py-1.5 text-xs font-bold text-sky-900 transition"
                            >
                              Gestionar / Ver Detalle
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {/* MODAL VINCULACIÓN DE TRÁMITE PREVIO */}
        {modalVinculacion && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-800">Vinculación Histórica Controlada</span>
                  <h3 className="text-lg font-bold text-slate-900">
                    Vincular Trámite Previo
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setModalVinculacion(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  ✕
                </button>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Si radicó un trámite mediante <strong>Mesa de Partes Digital</strong> o <strong>Ventanilla Presencial</strong> antes de registrar su cuenta, puede solicitar vincularlo. Por seguridad (Ley N° 29733), el sistema validará que su documento de identidad coincida con el solicitante del expediente, y Mesa de Partes revisará formalmente la solicitud.
              </p>

              <form onSubmit={handleSolicitarVinculacion} className="space-y-4 pt-1">
                <div>
                  <label htmlFor="cut-vincular" className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Código Único de Trámite (CUT) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="cut-vincular"
                    type="text"
                    placeholder="Ejemplo: EXP-2026-000001"
                    value={cutVinculacion}
                    onChange={(e) => setCutVinculacion(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-mono text-sm uppercase focus:border-cyan-500 focus:ring-2 focus:ring-cyan-200 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="motivo-vincular" className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Motivo o Aclaración (Opcional)
                  </label>
                  <textarea
                    id="motivo-vincular"
                    rows={3}
                    placeholder="Ejemplo: Trámite presentado por Mesa de Partes Digital sin haber iniciado sesión."
                    value={motivoVinculacion}
                    onChange={(e) => setMotivoVinculacion(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs focus:border-cyan-500 focus:ring-2 focus:ring-cyan-200 focus:outline-none"
                  />
                </div>

                {errorVinculacion && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
                    {errorVinculacion}
                  </div>
                )}

                {exitoVinculacion && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 font-semibold">
                    {exitoVinculacion}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalVinculacion(false)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                  >
                    Cerrar
                  </button>
                  <button
                    type="submit"
                    disabled={enviandoVinculacion}
                    className="rounded-xl bg-cyan-800 hover:bg-cyan-900 px-5 py-2 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                  >
                    {enviandoVinculacion ? 'Enviando...' : 'Enviar Solicitud'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL ORDEN DE PAGO CIUDADANO */}
        {modalPago && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800">Estado de Recaudación</span>
                  <h3 className="text-base font-bold text-slate-900">
                    Orden de Pago — {modalPago.cut}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setModalPago(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  ✕
                </button>
              </div>

              {modalPago.cargando ? (
                <div className="p-8 text-center text-slate-500">
                  <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-solid border-blue-600 border-r-transparent" />
                  <p className="mt-2 text-xs">Consultando estado en Tesorería...</p>
                </div>
              ) : modalPago.error ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
                  {modalPago.error}
                </div>
              ) : !modalPago.tieneOrden || !modalPago.orden ? (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600 text-center">
                  <p className="font-semibold text-slate-800">Trámite sin orden de pago requerida</p>
                  <p className="mt-1 text-slate-500">
                    Este trámite es gratuito o aún no se ha generado una orden de pago en ventanilla.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Código de Pago:</span>
                      <span className="font-mono font-bold text-blue-900">{modalPago.orden.codigoPago}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Concepto:</span>
                      <span className="font-medium text-slate-800">{modalPago.orden.concepto}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Total Arancel:</span>
                      <span className="font-mono font-bold text-slate-900">
                        {modalPago.orden.moneda} {modalPago.orden.monto.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center pt-1 border-t border-slate-200">
                      <span className="text-slate-500">Estado:</span>
                      <span className="font-bold text-slate-800">
                        {modalPago.orden.estado}
                      </span>
                    </div>
                  </div>

                  {modalPago.orden.estado === "CONFIRMADO" ? (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-emerald-900 space-y-1">
                      <p className="font-bold flex items-center gap-1">✓ Pago Confirmado en Tesorería</p>
                      <p className="text-[11px] font-mono">
                        Comprobante Oficial: <strong>{modalPago.orden.codigoRecibo}</strong>
                      </p>
                      <p className="text-[11px] text-emerald-800">
                        Su expediente se encuentra habilitado para su prosecución regular.
                      </p>
                    </div>
                  ) : modalPago.orden.estado === "PENDIENTE" ? (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900 space-y-1">
                      <p className="font-bold">Pendiente de Cancelación</p>
                      <p className="text-[11px] text-amber-800">
                        Acérquese a la caja institucional o abone por Yape indicando el código{" "}
                        <strong className="font-mono">{modalPago.orden.codigoPago}</strong>.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(modalPago.orden!.codigoPago);
                          setCopiado(true);
                          setTimeout(() => setCopiado(false), 2000);
                        }}
                        className="mt-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition"
                      >
                        {copiado ? "✓ Código copiado" : "Copiar código de pago"}
                      </button>
                    </div>
                  ) : modalPago.orden.estado === "RECHAZADO" ? (
                    <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-900 space-y-1">
                      <p className="font-bold">Orden de Pago Rechazada</p>
                      <p className="text-[11px] text-rose-800">
                        {modalPago.orden.motivoRechazo || "El pago no pudo ser confirmado por Tesorería. Solicite una nueva orden en Mesa de Partes."}
                      </p>
                    </div>
                  ) : modalPago.orden.estado === "VENCIDO" ? (
                    <div className="rounded-xl bg-orange-50 border border-orange-200 p-3 text-orange-900 space-y-1">
                      <p className="font-bold">Orden de Pago Vencida</p>
                      <p className="text-[11px] text-orange-800">
                        El plazo establecido para abonar esta orden ha expirado. Solicite la reemisión en Mesa de Partes.
                      </p>
                    </div>
                  ) : null}
                </div>
              )}

              {saldosDevolucion && (
                <section className="space-y-3 border-t border-slate-200 pt-4 text-xs" aria-label="Devoluciones de pago">
                  <h4 className="font-bold text-slate-900">Devoluciones de pago</h4>
                  {saldosDevolucion.posibleSobrepago && (
                    <p className="rounded-lg bg-amber-50 p-2 text-amber-900">Posible sobrepago: S/ {saldosDevolucion.diferencia.toFixed(2)}</p>
                  )}
                  {saldosDevolucion.devoluciones.map((dev) => (
                    <p key={dev.solicitudDevolucionId} className="rounded-lg bg-slate-50 p-2">
                      <strong>{dev.codigoDev}</strong> · {dev.estado} · S/ {dev.montoSolicitado.toFixed(2)}
                    </p>
                  ))}
                  {saldosDevolucion.ordenes.some((orden) => orden.estado === "CONFIRMADO" && orden.saldoDevolvible > 0) && (
                    <form onSubmit={enviarDevolucion} className="space-y-2">
                      <label className="block">Pago confirmado
                        <select className="mt-1 w-full rounded border p-2" value={ordenDevolucionId} onChange={(e) => setOrdenDevolucionId(e.target.value)} required>
                          <option value="">Seleccione un pago</option>
                          {saldosDevolucion.ordenes.filter((orden) => orden.estado === "CONFIRMADO" && orden.saldoDevolvible > 0).map((orden) => (
                            <option key={orden.ordenPagoId} value={orden.ordenPagoId}>{orden.codigoPago} · {orden.codigoRecibo} · S/ {orden.monto.toFixed(2)} · saldo S/ {orden.saldoDevolvible.toFixed(2)}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block">Causal
                        <select className="mt-1 w-full rounded border p-2" value={causalDevolucion} onChange={(e) => setCausalDevolucion(e.target.value as CausalDevolucion)}>
                          <option value="SOBREPAGO">Sobrepago</option><option value="PAGO_DUPLICADO">Pago duplicado</option><option value="PAGO_INDEBIDO">Pago indebido</option><option value="DESISTIMIENTO">Desistimiento</option><option value="TRAMITE_DENEGADO">Trámite denegado</option><option value="OTRO">Otro</option>
                        </select>
                      </label>
                      <label className="block">Monto solicitado (S/)<input className="mt-1 w-full rounded border p-2" type="number" min="0.01" step="0.01" value={montoDevolucion} onChange={(e) => setMontoDevolucion(e.target.value)} required /></label>
                      <label className="block">Motivo<textarea className="mt-1 w-full rounded border p-2" minLength={10} value={motivoDevolucion} onChange={(e) => setMotivoDevolucion(e.target.value)} required /></label>
                      {errorDevolucion && <p role="alert" className="text-rose-700">{errorDevolucion}</p>}
                      <button type="submit" disabled={enviandoDevolucion} className="rounded bg-blue-800 px-3 py-2 font-semibold text-white disabled:opacity-50">{enviandoDevolucion ? "Enviando..." : "Solicitar devolución"}</button>
                    </form>
                  )}
                </section>
              )}

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setModalPago(null)}
                  className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 transition"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL DETALLE Y CONFIRMACIÓN DE SOLICITUD COMERCIAL */}
        {modalComercial && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-sky-800">Solicitud Comercial Productiva</span>
                  <h3 className="text-base font-bold text-slate-900">
                    {modalComercial.detalle?.codigoSolicitud ?? 'Detalle de Solicitud'}
                  </h3>
                </div>
                <button type="button" onClick={() => setModalComercial(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                  ✕
                </button>
              </div>
              {modalComercial.cargando ? (
                <p className="py-6 text-center text-slate-500">Cargando información de atención comercial...</p>
              ) : modalComercial.error ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-800">{modalComercial.error}</div>
              ) : modalComercial.detalle ? (
                <div className="space-y-3">
                  <p className="font-bold text-slate-900">{modalComercial.detalle.denominacion}</p>
                  <p className="text-slate-600">
                    Estado: <strong>{modalComercial.detalle.estado}</strong> · Unidad: {modalComercial.detalle.areaAsignadaNombre ?? modalComercial.detalle.areaAsignadaCodigo}
                  </p>
                  <div className="grid grid-cols-5 gap-1.5 text-center">
                    {[
                      { k: 'Solic.', v: modalComercial.detalle.cantidadSolicitada },
                      { k: 'Disp.', v: modalComercial.detalle.cantidadDisponible },
                      { k: 'Ofrec.', v: modalComercial.detalle.cantidadOfrecida },
                      { k: 'Acept.', v: modalComercial.detalle.cantidadAceptada },
                      { k: 'Entreg.', v: modalComercial.detalle.cantidadEntregada },
                    ].map((x) => (
                      <div key={x.k} className="rounded border border-slate-200 p-1.5 bg-slate-50">
                        <span className="text-[10px] text-slate-400 block">{x.k}</span>
                        <strong className="font-mono">{x.v ?? '—'}</strong>
                      </div>
                    ))}
                  </div>
                  {modalComercial.detalle.observacionOperativa && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-slate-700">
                      <strong>Respuesta del área:</strong> {modalComercial.detalle.observacionOperativa}
                    </div>
                  )}
                  {(modalComercial.detalle.estado === 'DISPONIBILIDAD_CONFIRMADA' ||
                    modalComercial.detalle.estado === 'PENDIENTE_CONFIRMACION_CIUDADANO') && (
                    <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3 space-y-2">
                      <p className="font-semibold text-indigo-950">
                        ¿Confirma aceptar {modalComercial.detalle.cantidadOfrecida} {modalComercial.detalle.unidadMedida} por S/ {modalComercial.detalle.montoTotal.toFixed(2)}?
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={modalComercial.procesando}
                          onClick={() => void responderOfertaComercial(true)}
                          className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1.5 font-bold"
                        >
                          Aceptar y Generar Orden de Pago
                        </button>
                        <button
                          type="button"
                          disabled={modalComercial.procesando}
                          onClick={() => void responderOfertaComercial(false)}
                          className="rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-800 px-3 py-1.5 font-bold"
                        >
                          Rechazar Oferta
                        </button>
                      </div>
                    </div>
                  )}
                  {modalComercial.detalle.ordenPago && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-950">
                      <p className="font-bold">
                        Orden: <span className="font-mono">{modalComercial.detalle.ordenPago.codigoPago}</span> ({modalComercial.detalle.ordenPago.estado})
                      </p>
                      <p>
                        S/ {modalComercial.detalle.ordenPago.monto.toFixed(2)}
                        {modalComercial.detalle.ordenPago.codigoRecibo ? ` · Recibo: ${modalComercial.detalle.ordenPago.codigoRecibo}` : ' · Pendiente en Tesorería'}
                      </p>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        )}

        {/* MODAL DE SUBSANACIÓN CIUDADANA */}
        {expedienteSubsanarId && (
          <SubsanacionCiudadanaModal
            isOpen={Boolean(expedienteSubsanarId)}
            expedienteId={expedienteSubsanarId}
            onClose={() => setExpedienteSubsanarId(null)}
            onSubsanadoSuccess={() => {
              void cargarExpedientes();
            }}
          />
        )}
      </div>
    </main>
  );
}
