import { useEffect, useId, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { useExpedienteTimeline } from "../../hooks/useExpedienteTimeline";
import { useRutaDocDetalle } from "./rutadoc/useRutaDocDetalle";
import { useContextoTupa } from "./rutadoc/useContextoTupa";
import { rutaDoc } from "./rutadoc/rutadoc.service";
import type { DocumentoAdjuntoDto, SolicitanteResumenDto } from "./rutadoc/rutadoc.dto";
import RutaDocEstado, { FechaRutaDoc, IdentificadorRutaDoc } from "./rutadoc/RutaDocEstado";
import RutaDocTimeline from "./rutadoc/RutaDocTimeline";
import RutaDocFoliacion from "./rutadoc/RutaDocFoliacion";
import RutaDocSla from "./rutadoc/RutaDocSla";
import RutaDocTupa from "./rutadoc/RutaDocTupa";
import DerivacionModal from "../../components/expedientes/DerivacionModal";
import ObservacionModal from "../../components/expedientes/ObservacionModal";
import SubsanacionModal from "../../components/expedientes/SubsanacionModal";
import AcumulacionModal from "../../components/expedientes/AcumulacionModal";
import AtencionModal from "../../components/expedientes/AtencionModal";
import EnviarAFirmaModal from "../../components/expedientes/EnviarAFirmaModal";
import ResolverModal from "../../components/expedientes/ResolverModal";
import ArchivadoModal from "../../components/expedientes/ArchivadoModal";
import AsignacionModal from "../../components/expedientes/AsignacionModal";
import ExpedienteActionToast from "../../components/expedientes/ExpedienteActionToast";
import RecorridoTramiteStepper from "../../components/expedientes/RecorridoTramiteStepper";
import PanelFlujoOperativoSuiza from "../../components/expedientes/PanelFlujoOperativoSuiza";
import { obtenerInfoArea } from "../../utils/areaPresentacion";
import { obtenerFichaNormativaProcedimiento } from "../../data/jerarquiaNormativaIes";
import { ReciboOficialTesoreriaModal } from "../../components/tesoreria/ReciboOficialTesoreriaModal";
import { formatearSoles } from "../../utils/monedaUtils";
import { useExpedienteActions } from "../../hooks/useExpedienteActions";
import { servicioExpedienteActionsReal } from "../../api/expedienteActions";
import { useAuthStore } from "../../stores/authStore";
import { apiClient } from "../../api/client";
import {
  tesoreriaService,
  type DtoOrdenPago,
  type DtoSolicitudDevolucion,
  type CausalDevolucion,
  type EstadoDevolucion,
} from "../../services/tesoreria.service";
import type { BusquedaExpedientes, ExpedienteAccionReferencia, UnidadDestino } from "../../types/expedienteActions";

const busquedaConexos: BusquedaExpedientes = {
  buscar: async (texto: string, signal: AbortSignal) => {
    try {
      const { apiClient } = await import("../../api/client");
      const res = await apiClient.get<{ elementos?: Array<{ idExpediente: string; cut: string }> }>(
        "/api/v1/expedientes",
        { params: { terminoBusqueda: texto, limite: 10, pestana: "EN_TRAMITE" }, signal }
      );
      return (res.data?.elementos ?? []).map((e) => ({ id: e.idExpediente, codigo: e.cut }));
    } catch {
      return [];
    }
  },
};

function formatearBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const unidades = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${unidades[i]}`;
}

function humanizarEstado(estado?: string, esTitular?: boolean): { texto: string; badgeClass: string; dotClass: string } {
  switch (estado) {
    case "REGISTRADO":
      return { texto: "Registrado", badgeClass: "bg-blue-50 text-blue-800 border-blue-200", dotClass: "bg-blue-600" };
    case "RECEPCIONADO":
      return { texto: "Recepcionado", badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200", dotClass: "bg-indigo-600" };
    case "EN_CALIFICACION":
      return { texto: "En calificación", badgeClass: "bg-purple-50 text-purple-800 border-purple-200", dotClass: "bg-purple-600" };
    case "EN_REVISION":
      return { texto: "En revisión", badgeClass: "bg-amber-50 text-amber-800 border-amber-200", dotClass: "bg-amber-600" };
    case "OBSERVADO":
      return { texto: "Observado", badgeClass: "bg-rose-50 text-rose-800 border-rose-200", dotClass: "bg-rose-600" };
    case "SUBSANADO":
      return {
        texto: esTitular ? "Subsanado (Pendiente de nueva revisión por la institución)" : "Subsanado",
        badgeClass: "bg-teal-50 text-teal-800 border-teal-200",
        dotClass: "bg-teal-600",
      };
    case "DERIVADO":
      return { texto: "Derivado", badgeClass: "bg-cyan-50 text-cyan-800 border-cyan-200", dotClass: "bg-cyan-600" };
    case "EN_FIRMA":
      return { texto: "En firma", badgeClass: "bg-violet-50 text-violet-800 border-violet-200", dotClass: "bg-violet-600" };
    case "RESUELTO":
      return { texto: "Resuelto", badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200", dotClass: "bg-emerald-600" };
    case "ARCHIVADO":
      return { texto: "Archivado", badgeClass: "bg-slate-100 text-slate-800 border-slate-300", dotClass: "bg-slate-500" };
    default:
      return { texto: estado || "Registrado", badgeClass: "bg-slate-100 text-slate-800 border-slate-200", dotClass: "bg-slate-500" };
  }
}

function humanizarClasificacion(clasificacion?: string): string {
  if (!clasificacion) return "Procedimiento administrativo";
  switch (clasificacion.toUpperCase()) {
    case "PROCEDIMIENTO_APROBADO":
      return "Procedimiento administrativo";
    case "AUTOMATICO":
    case "APROBACION_AUTOMATICA":
      return "Aprobación automática";
    case "EVALUACION_PREVIA_POSITIVO":
      return "Evaluación previa (Silencio positivo)";
    case "EVALUACION_PREVIA_NEGATIVO":
      return "Evaluación previa (Silencio negativo)";
    case "SERVICIO_NO_EXCLUSIVO":
      return "Servicio prestado en exclusividad";
    default:
      return "Procedimiento administrativo";
  }
}

function formatoNombre(nombre?: string | null): string {
  if (!nombre) return "Administrado";
  return nombre
    .toLowerCase()
    .split(" ")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function formatearFechaLarga(fechaStr?: string): string {
  if (!fechaStr) return "No disponible";
  const f = new Date(fechaStr);
  if (isNaN(f.getTime())) return fechaStr;
  return f.toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatearFechaCorta(fechaStr?: string): string {
  if (!fechaStr) return "No disponible";
  const f = new Date(fechaStr);
  if (isNaN(f.getTime())) return fechaStr;
  return f.toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function ExpedienteDetallePage() {
  const disponibilidadId = useId();
  const { id } = useParams<{ id: string }>();

  // Estados de carga bajo demanda
  const [verTrazabilidad, setVerTrazabilidad] = useState(false);
  const [verFoliacionDetallada, setVerFoliacionDetallada] = useState(false);
  const [documentoPreview, setDocumentoPreview] = useState<{ idDocumento: string; nombreArchivo: string; url: string } | null>(null);
  const [cargandoAccionDoc, setCargandoAccionDoc] = useState<{ id: string; tipo: 'preview' | 'download' } | null>(null);
  const [errorDoc, setErrorDoc] = useState<string | null>(null);
  const [verDatosSolicitante, setVerDatosSolicitante] = useState(false);
  const [expandirShaDoc, setExpandirShaDoc] = useState<Record<string, boolean>>({});
  const [copiadoId, setCopiadoId] = useState<string | null>(null);

  const cerrarPreviewModal = () => {
    if (documentoPreview?.url && documentoPreview.url.startsWith("blob:")) {
      URL.revokeObjectURL(documentoPreview.url);
    }
    setDocumentoPreview(null);
  };

  // Manejador tecla Escape para cerrar modales
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (documentoPreview) cerrarPreviewModal();
        if (verDatosSolicitante) setVerDatosSolicitante(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [documentoPreview, verDatosSolicitante]);

  const copiarTexto = async (texto: string, clave: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiadoId(clave);
      setTimeout(() => setCopiadoId(null), 2000);
    } catch {
      // noop
    }
  };

  const toggleSha = (docId: string) => {
    setExpandirShaDoc((prev) => ({ ...prev, [docId]: !prev[docId] }));
  };

  const handleVerPdf = async (doc: DocumentoAdjuntoDto) => {
    if (!id) return;
    setErrorDoc(null);
    setCargandoAccionDoc({ id: doc.idDocumento, tipo: 'preview' });
    try {
      const data = await rutaDoc.obtenerUrlArchivo(id, doc.idDocumento);
      const resBlob = await apiClient.get<Blob>(data.url, { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(new Blob([resBlob.data], { type: 'application/pdf' }));
      setDocumentoPreview({
        idDocumento: doc.idDocumento,
        nombreArchivo: data.nombreArchivo || doc.nombreArchivo,
        url: blobUrl,
      });
    } catch (err) {
      setErrorDoc(err instanceof Error ? err.message : "No se pudo obtener la vista previa del documento.");
    } finally {
      setCargandoAccionDoc(null);
    }
  };

  const handleDescargarPdf = async (doc: DocumentoAdjuntoDto) => {
    if (!id) return;
    setErrorDoc(null);
    setCargandoAccionDoc({ id: doc.idDocumento, tipo: 'download' });
    try {
      const data = await rutaDoc.obtenerUrlArchivo(id, doc.idDocumento);
      const resBlob = await apiClient.get<Blob>(data.downloadUrl || data.url, { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(new Blob([resBlob.data], { type: 'application/pdf' }));
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = data.nombreArchivo || doc.nombreArchivo;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    } catch (err) {
      setErrorDoc(err instanceof Error ? err.message : "No se pudo generar el enlace de descarga.");
    } finally {
      setCargandoAccionDoc(null);
    }
  };

  // 1. Endpoint consolidado: 1 solo request HTTP (/resumen) alimenta la vista inicial
  const queryClient = useQueryClient();
  const resumen = useQuery({
    queryKey: ["rutadoc", id, "resumen"],
    queryFn: ({ signal }) => rutaDoc.resumen(id!, signal),
    enabled: Boolean(id),
    retry: false,
  });

  const debeUsarFallback = resumen.isError || (resumen.isSuccess && !resumen.data?.expediente);
  const usaResumen = Boolean(resumen.data?.expediente);

  // Fallback transparente a endpoints granulares si /resumen falla o no contiene expediente
  const { detalle: detalleLegacy, sla: slaLegacy } = useRutaDocDetalle(
    debeUsarFallback ? id : undefined,
    { habilitarFoliacion: false }
  );

  // Foliación detallada: habilitada bajo demanda explícita (verFoliacionDetallada) o en modo fallback
  const foliacionDetallada = useQuery({
    queryKey: ["rutadoc", id, "foliacion"],
    queryFn: ({ signal }) => rutaDoc.foliacion(id!, signal),
    enabled: Boolean(id) && (debeUsarFallback || verFoliacionDetallada),
    retry: false,
  });

  const timelineQuery = useExpedienteTimeline(
    debeUsarFallback || verTrazabilidad ? id : undefined
  );
  const tupaLegacy = useContextoTupa(debeUsarFallback ? id : undefined);

  // Datos consolidados
  const detalleData = usaResumen ? resumen.data!.expediente : detalleLegacy.data;
  const isPending = usaResumen ? resumen.isPending : detalleLegacy.isPending;
  const isSuccess = Boolean(detalleData);
  const error = usaResumen ? resumen.error : detalleLegacy.error;

  const foliacionResumen = usaResumen ? resumen.data?.foliacionResumen : null;
  const documentosAdjuntos: DocumentoAdjuntoDto[] = usaResumen ? (resumen.data?.documentos ?? []) : [];
  const solicitanteResumen: SolicitanteResumenDto | null = usaResumen ? (resumen.data?.solicitanteResumen ?? null) : null;
  const tupaResumen = usaResumen ? (resumen.data?.tupaResumen ?? null) : null;
  const slaResumen = usaResumen ? (resumen.data?.slaResumen ?? null) : null;

  const usuario = useAuthStore((s) => s.usuario);
  const contextoActivo = useAuthStore((s) => s.contextoActivo);
  const contextosDisponibles = useAuthStore((s) => s.contextosDisponibles);
  const tieneMultiplesContextos = Boolean(contextosDisponibles && contextosDisponibles.length > 1);
  const esContextoInstitucional =
    usuario?.contexto === "INSTITUCIONAL" ||
    (contextoActivo === "INSTITUCIONAL") ||
    Boolean(usuario && usuario.rol !== "CIUDADANO" && !tieneMultiplesContextos);
  // Regla PM-5H-25 / PM-5H-26: La comparación de autoatención debe ser estrictamente PERSONA_ID <-> PERSONA_ID
  // sigd_tra.expediente.solicitante_id referencia sigd_auth.persona(id_persona). Nunca comparar con id_usuario.
  const esTitular = Boolean(
    usuario?.idPersona &&
    detalleData?.solicitanteId &&
    usuario.idPersona === detalleData.solicitanteId
  );
  const tieneRolOperativo = Boolean(
    usuario && ["ADMINISTRADOR", "DIRECTOR", "ESPECIALISTA", "SECRETARIO", "MESA_PARTES"].includes(usuario.rol)
  );
  const puedeOperar = esContextoInstitucional && tieneRolOperativo && !esTitular;

  // Regla PM-5H-21: Facultad de firma y resolución reservada a autoridad directiva/aprobador
  const tieneFacultadFirmaResolucion = Boolean(
    usuario &&
    (usuario.rol === "DIRECTOR" ||
     usuario.perfiles?.includes("APROBADOR_DIRECCION") ||
     usuario.permisos?.includes("FIRMA_FIRMAR") ||
     usuario.permisos?.includes("EXPEDIENTE_RESOLVER"))
  );
  const puedeResolver = puedeOperar && tieneFacultadFirmaResolucion;

  // Separación de funciones: Facultad de despacho y elevación a firma reservada a Secretaría/Dirección
  const tieneFacultadDespacho = Boolean(
    usuario &&
    ["SECRETARIO", "DIRECTOR"].includes(usuario.rol)
  );
  const tieneRolAtencion = Boolean(
    usuario &&
    ["DIRECTOR", "SECRETARIO", "ESPECIALISTA"].includes(usuario.rol)
  );
  const tieneRolArchivo = Boolean(
    usuario &&
    ["ADMINISTRADOR", "DIRECTOR", "SECRETARIO", "MESA_PARTES", "SUPER_ADMIN"].includes(usuario.rol)
  );
  const esEspecialista = usuario?.rol === "ESPECIALISTA";

  // Regla PM-5H-21: Módulo y acciones financieras requieren perfil operativo explícito
  const tieneCapacidadTesoreria = Boolean(
    usuario &&
    (usuario.rol === "TESORERIA" || usuario.perfiles?.includes("GESTOR_TESORERIA"))
  );
  const puedeGestionarDevoluciones = Boolean(
    usuario &&
    (usuario.rol === "MESA_PARTES" ||
     usuario.perfiles?.includes("AUTORIZADOR_DEVOLUCION") ||
     usuario.perfiles?.includes("GESTOR_RECEPCION_DOCUMENTAL"))
  );

  const [modal, setModal] = useState<"derivacion" | "observacion" | "subsanacion" | "acumulacion" | "atender" | "enviar-a-firma" | "resolver" | "archivar" | "asignacion" | null>(null);
  const [modoAtencionModal, setModoAtencionModal] = useState<"dictamen" | "nsp">("dictamen");
  const [verRequisitos, setVerRequisitos] = useState(true);

  const requisitosQuery = useQuery({
    queryKey: ["tramites", id, "requisitos"],
    queryFn: async ({ signal }) => {
      const { apiClient } = await import("../../api/client");
      const { data } = await apiClient.get<{
        expedienteId: string;
        totalRequisitos: number;
        requisitosAplicables: number;
        satisfechos: number;
        pendientes: number;
        observados: number;
        noAplica: number;
        porcentajeCumplimiento: number;
        cumplimientoCompleto: boolean;
        requisitos: Array<{
          idRequisito: string;
          codigo: string | null;
          nombre: string;
          descripcion: string | null;
          tipoRequisito: string;
          obligatorio: boolean;
          aplica: boolean;
          estado: string;
          cumplido: boolean;
          estadoHomologacion?: string;
          proveniencia?: string;
          anexo?: { codigo: string; nombre: string; nombreArchivo: string } | null;
          evidencias: Array<{
            idEvidencia: string;
            tipoEvidencia: string;
            estadoValidacion: string;
            esSubsanacion: boolean;
            evidenciaPreviaId: string | null;
            observacion: string | null;
            creadoEn: string;
            documento?: { nombreArchivo: string } | null;
            ordenPago?: { codigoPago: string; monto: number; estado: string } | null;
          }>;
        }>;
      }>(`/api/v1/tramites/expedientes/${encodeURIComponent(id!)}/requisitos`, { signal });
      return data;
    },
    enabled: Boolean(id) && verRequisitos,
    retry: false,
  });

  const unidadesQuery = useQuery({
    queryKey: ["organigrama", "areas-activas"],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<UnidadDestino[]>("/api/v1/organigrama/areas-activas", { signal });
      if (!Array.isArray(data)) throw new Error("Respuesta de unidades inválida.");
      return data;
    },
    enabled: puedeOperar && modal === "derivacion",
    staleTime: 60_000,
  });

  const asignacionQuery = useQuery({
    queryKey: ["rutadoc", id, "asignacion"],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<{
        ok: boolean;
        activa: {
          idAsignacion: string;
          idPersona: string;
          idUsuario: string;
          usuario: string;
          nombreCompleto: string;
          motivo: string;
          asignadoEn: string;
          rolCodigo?: string | null;
          perfilCodigo?: string | null;
          alcance?: any;
          esCoordinador?: boolean;
        } | null;
      }>(`/api/v1/expedientes/${encodeURIComponent(id!)}/asignacion`, { signal });
      return data;
    },
    enabled: Boolean(id) && usaResumen && detalleData?.estadoActual === "EN_REVISION",
    staleTime: 10_000,
    retry: false,
  });

  const acciones = useExpedienteActions({
    servicio: servicioExpedienteActionsReal,
    obtenerClavesAfectadas: (ids) =>
      ids.flatMap((expId) => [
        ["rutadoc", expId, "resumen"],
        ["rutadoc", expId, "detalle"],
        ["rutadoc", expId, "asignacion"],
        ["rutadoc", expId, "trazabilidad"],
        ["rutadoc", expId, "foliacion"],
        ["rutadoc", expId, "sla"],
        ["rutadoc", expId, "acumulaciones"],
        ["tramicore", expId, "tupa"],
        ["tramites", expId, "requisitos"],
        ["rutadoc", "bandeja"],
      ]),
  });

  const rolSubsanacionInstitucional = Boolean(usuario && ["ADMINISTRADOR", "DIRECTOR", "MESA_PARTES"].includes(usuario.rol));
  const tienePermisoSubsanacion = esTitular || (esContextoInstitucional && rolSubsanacionInstitucional);
  const puedeSubsanar = tienePermisoSubsanacion && detalleData?.estadoActual === "OBSERVADO";

  const refExpediente: ExpedienteAccionReferencia = {
    id: detalleData?.idExpediente ?? id ?? "",
    codigo: detalleData?.cut ?? "",
    unidadOrigenId: detalleData?.areaActualId ?? undefined,
  };

  const tieneCostoTupa = Boolean(tupaResumen && tupaResumen.costo > 0);
  const [consultarPagoBajoDemanda, setConsultarPagoBajoDemanda] = useState(false);

  // Consulta de pago / Tesorería: bajo demanda si se genera orden o se actualiza
  const pagoQuery = useQuery({
    queryKey: ["tesoreria", id, "pago"],
    queryFn: ({ signal }) => tesoreriaService.obtenerPagoExpediente(id!, signal),
    enabled: Boolean(id) && consultarPagoBajoDemanda,
    staleTime: 5_000,
  });

  // Saldos consolidados del expediente (Fase 3: Devoluciones y Sobrepagos bajo demanda)
  const saldosQuery = useQuery({
    queryKey: ["tesoreria", id, "saldos"],
    queryFn: ({ signal }) => tesoreriaService.obtenerSaldosExpediente(id!, signal),
    enabled: Boolean(id) && consultarPagoBajoDemanda,
    staleTime: 5_000,
  });

  // Solicitudes de devolución registradas para este expediente (bajo demanda)
  const devolucionesQuery = useQuery({
    queryKey: ["tesoreria", id, "devoluciones"],
    queryFn: ({ signal }) => tesoreriaService.listarDevoluciones({ expedienteId: id! }, signal),
    enabled: Boolean(id) && consultarPagoBajoDemanda,
    staleTime: 5_000,
  });

  const [generandoOrden, setGenerandoOrden] = useState(false);
  const [errorOrden, setErrorOrden] = useState<string | null>(null);
  const [modalReciboDetalle, setModalReciboDetalle] = useState<DtoOrdenPago | null>(null);

  // Modal de Doble Advertencia para Pago Duplicado / Adicional
  interface InfoPagoDuplicado {
    codigoRecibo?: string;
    monto?: number;
    totalPagado?: number;
    mensaje?: string;
  }
  const [modalDobleAdvertenciaPago, setModalDobleAdvertenciaPago] = useState<InfoPagoDuplicado | null>(null);
  const [pasoAdvertencia, setPasoAdvertencia] = useState<1 | 2>(1);
  const [motivoPagoAdicional, setMotivoPagoAdicional] = useState("");
  const [confirmandoPagoAdicional, setConfirmandoPagoAdicional] = useState(false);
  const [errorPagoAdicional, setErrorPagoAdicional] = useState<string | null>(null);

  // Modal de Solicitud de Devolución
  const [modalSolicitarDevAbierto, setModalSolicitarDevAbierto] = useState(false);
  const [ordenParaDevolucion, setOrdenParaDevolucion] = useState<string>("");
  const [causalDev, setCausalDev] = useState<CausalDevolucion>("SOBREPAGO");
  const [montoSolicitadoDev, setMontoSolicitadoDev] = useState<string>("");
  const [motivoDev, setMotivoDev] = useState<string>("");
  const [procesandoSolicitudDev, setProcesandoSolicitudDev] = useState(false);
  const [errorSolicitudDev, setErrorSolicitudDev] = useState<string | null>(null);

  // Modales de Gestión de Devoluciones (Mesa de Partes / Administrador / Subsanación)
  const [devParaGestion, setDevParaGestion] = useState<DtoSolicitudDevolucion | null>(null);
  const [modalAprobarDevAbierto, setModalAprobarDevAbierto] = useState(false);
  const [montoAutorizadoDev, setMontoAutorizadoDev] = useState<string>("");
  const [observacionResolucionDev, setObservacionResolucionDev] = useState("");

  const [modalObservarDevAbierto, setModalObservarDevAbierto] = useState(false);
  const [motivoObservacionDev, setMotivoObservacionDev] = useState("");

  const [modalRechazarDevAbierto, setModalRechazarDevAbierto] = useState(false);
  const [motivoRechazoDev, setMotivoRechazoDev] = useState("");

  const [modalSubsanarDevAbierto, setModalSubsanarDevAbierto] = useState(false);
  const [sustentoSubsanacionDev, setSustentoSubsanacionDev] = useState("");

  const [procesandoAccionDev, setProcesandoAccionDev] = useState(false);
  const [errorAccionDev, setErrorAccionDev] = useState<string | null>(null);

  const handleGenerarOrdenPago = async () => {
    if (!id) return;
    setGenerandoOrden(true);
    setErrorOrden(null);
    try {
      await tesoreriaService.generarOrdenPagoExpediente(id);
      setConsultarPagoBajoDemanda(true);
      void pagoQuery.refetch();
      void saldosQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { status?: number; data?: { error?: string; codigo?: string; mensaje?: string; detalles?: { codigoRecibo?: string; monto?: number; totalPagado?: number } } } };
      const respData = axiosErr.response?.data;
      if (
        axiosErr.response?.status === 409 &&
        (respData?.codigo === "PAGO_YA_CONFIRMADO" || respData?.error === "PAGO_YA_CONFIRMADO")
      ) {
        setModalDobleAdvertenciaPago({
          codigoRecibo: respData.detalles?.codigoRecibo,
          monto: respData.detalles?.monto,
          totalPagado: respData.detalles?.totalPagado,
          mensaje: respData.mensaje || "Este expediente ya cuenta con un pago verificado y confirmado.",
        });
        setPasoAdvertencia(1);
        setMotivoPagoAdicional("");
        setErrorPagoAdicional(null);
        return;
      }
      const msg = e instanceof Error ? e.message : "Error al generar orden de pago.";
      setErrorOrden(msg);
    } finally {
      setGenerandoOrden(false);
    }
  };

  const handleAbrirPagoAdicionalDirecto = () => {
    setConsultarPagoBajoDemanda(true);
    setModalDobleAdvertenciaPago({
      codigoRecibo: saldosQuery.data?.ordenes?.find((o) => o.codigoRecibo)?.codigoRecibo ?? ordenPago?.codigoRecibo ?? undefined,
      totalPagado: saldosQuery.data?.totalPagado ?? (ordenPago?.estado === "CONFIRMADO" ? ordenPago.monto : undefined),
      mensaje: "Registrar una nueva orden de pago adicional para este expediente.",
    });
    setPasoAdvertencia(1);
    setMotivoPagoAdicional("");
    setErrorPagoAdicional(null);
  };

  const handleConfirmarPagoAdicionalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    if (motivoPagoAdicional.trim().length < 10) {
      setErrorPagoAdicional("Debe ingresar un motivo o justificación de al menos 10 caracteres.");
      return;
    }
    setConfirmandoPagoAdicional(true);
    setErrorPagoAdicional(null);
    try {
      await tesoreriaService.generarOrdenPagoExpediente(id, {
        confirmarPagoAdicional: true,
        motivoAdicional: motivoPagoAdicional.trim(),
      });
      setModalDobleAdvertenciaPago(null);
      setConsultarPagoBajoDemanda(true);
      void pagoQuery.refetch();
      void saldosQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      const msg = axiosErr.response?.data?.mensaje || (e instanceof Error ? e.message : "Error al generar orden de pago adicional.");
      setErrorPagoAdicional(msg);
    } finally {
      setConfirmandoPagoAdicional(false);
    }
  };

  const handleAbrirSolicitarDevolucion = (ordenId?: string) => {
    setConsultarPagoBajoDemanda(true);
    const ordenesDisponibles = saldosQuery.data?.ordenes?.filter((o) => (o.saldoDevolvible ?? 0) > 0) ?? [];
    const targetOrden = ordenId
      ? (ordenesDisponibles.find((o) => o.ordenPagoId === ordenId) ?? (ordenPago?.ordenPagoId === ordenId ? { ordenPagoId: ordenPago.ordenPagoId, saldoDevolvible: ordenPago.monto } : null))
      : (ordenesDisponibles[0] ?? (ordenPago?.estado === "CONFIRMADO" ? { ordenPagoId: ordenPago.ordenPagoId, saldoDevolvible: ordenPago.monto } : null));

    if (!targetOrden) {
      alert("No se encontró ningún pago con saldo disponible para devolución.");
      return;
    }
    setOrdenParaDevolucion(targetOrden.ordenPagoId);
    setCausalDev(saldosQuery.data?.posibleSobrepago ? "SOBREPAGO" : "PAGO_INDEBIDO");
    setMontoSolicitadoDev(String((targetOrden.saldoDevolvible ?? 0).toFixed(2)));
    setMotivoDev("");
    setErrorSolicitudDev(null);
    setModalSolicitarDevAbierto(true);
  };

  const handleSolicitarDevolucionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !ordenParaDevolucion) return;
    const montoNum = Number(montoSolicitadoDev);
    if (isNaN(montoNum) || montoNum <= 0) {
      setErrorSolicitudDev("El monto a devolver debe ser mayor a 0.");
      return;
    }
    const ordenSeleccionadaActual = saldosQuery.data?.ordenes.find((o) => o.ordenPagoId === ordenParaDevolucion);
    if (ordenSeleccionadaActual && montoNum > ordenSeleccionadaActual.saldoDevolvible) {
      setErrorSolicitudDev(`El monto no puede exceder el saldo devolvible disponible de esta orden (S/ ${ordenSeleccionadaActual.saldoDevolvible.toFixed(2)}).`);
      return;
    }
    if (motivoDev.trim().length < 10) {
      setErrorSolicitudDev("El motivo de la solicitud debe tener al menos 10 caracteres.");
      return;
    }
    setProcesandoSolicitudDev(true);
    setErrorSolicitudDev(null);
    try {
      await tesoreriaService.solicitarDevolucion({
        expedienteId: id,
        ordenPagoId: ordenParaDevolucion,
        causal: causalDev,
        montoSolicitado: montoNum,
        motivo: motivoDev.trim(),
      });
      setModalSolicitarDevAbierto(false);
      void saldosQuery.refetch();
      void devolucionesQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      const msg = axiosErr.response?.data?.mensaje || (e instanceof Error ? e.message : "Error al registrar solicitud de devolución.");
      setErrorSolicitudDev(msg);
    } finally {
      setProcesandoSolicitudDev(false);
    }
  };

  const handleIniciarRevisionDev = async (devId: string) => {
    try {
      await tesoreriaService.revisarDevolucion(devId);
      void devolucionesQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      alert(axiosErr.response?.data?.mensaje || "Error al iniciar revisión de devolución.");
    }
  };

  const handleAbrirAprobarDev = (dev: DtoSolicitudDevolucion) => {
    setDevParaGestion(dev);
    setMontoAutorizadoDev(String(dev.montoSolicitado.toFixed(2)));
    setObservacionResolucionDev("");
    setErrorAccionDev(null);
    setModalAprobarDevAbierto(true);
  };

  const handleAprobarDevSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devParaGestion) return;
    const monto = Number(montoAutorizadoDev);
    if (isNaN(monto) || monto <= 0 || monto > devParaGestion.montoSolicitado) {
      setErrorAccionDev(`El monto autorizado debe estar entre S/ 0.01 y S/ ${devParaGestion.montoSolicitado.toFixed(2)}.`);
      return;
    }
    setProcesandoAccionDev(true);
    setErrorAccionDev(null);
    try {
      await tesoreriaService.aprobarDevolucion(
        devParaGestion.solicitudDevolucionId,
        monto,
        observacionResolucionDev.trim() || undefined
      );
      setModalAprobarDevAbierto(false);
      void saldosQuery.refetch();
      void devolucionesQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      setErrorAccionDev(axiosErr.response?.data?.mensaje || "Error al aprobar devolución.");
    } finally {
      setProcesandoAccionDev(false);
    }
  };

  const handleAbrirObservarDev = (dev: DtoSolicitudDevolucion) => {
    setDevParaGestion(dev);
    setMotivoObservacionDev("");
    setErrorAccionDev(null);
    setModalObservarDevAbierto(true);
  };

  const handleObservarDevSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devParaGestion) return;
    if (motivoObservacionDev.trim().length < 5) {
      setErrorAccionDev("Debe indicar el motivo u observación formal (mínimo 5 caracteres).");
      return;
    }
    setProcesandoAccionDev(true);
    setErrorAccionDev(null);
    try {
      await tesoreriaService.observarDevolucion(
        devParaGestion.solicitudDevolucionId,
        motivoObservacionDev.trim()
      );
      setModalObservarDevAbierto(false);
      void devolucionesQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      setErrorAccionDev(axiosErr.response?.data?.mensaje || "Error al observar devolución.");
    } finally {
      setProcesandoAccionDev(false);
    }
  };

  const handleAbrirRechazarDev = (dev: DtoSolicitudDevolucion) => {
    setDevParaGestion(dev);
    setMotivoRechazoDev("");
    setErrorAccionDev(null);
    setModalRechazarDevAbierto(true);
  };

  const handleRechazarDevSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devParaGestion) return;
    if (motivoRechazoDev.trim().length < 5) {
      setErrorAccionDev("Debe indicar el motivo del rechazo formal (mínimo 5 caracteres).");
      return;
    }
    setProcesandoAccionDev(true);
    setErrorAccionDev(null);
    try {
      await tesoreriaService.rechazarDevolucion(
        devParaGestion.solicitudDevolucionId,
        motivoRechazoDev.trim()
      );
      setModalRechazarDevAbierto(false);
      void saldosQuery.refetch();
      void devolucionesQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      setErrorAccionDev(axiosErr.response?.data?.mensaje || "Error al rechazar devolución.");
    } finally {
      setProcesandoAccionDev(false);
    }
  };

  const handleAbrirSubsanarDev = (dev: DtoSolicitudDevolucion) => {
    setDevParaGestion(dev);
    setSustentoSubsanacionDev("");
    setErrorAccionDev(null);
    setModalSubsanarDevAbierto(true);
  };

  const handleSubsanarDevSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!devParaGestion) return;
    if (sustentoSubsanacionDev.trim().length < 5) {
      setErrorAccionDev("Debe ingresar el sustento de la subsanación (mínimo 5 caracteres).");
      return;
    }
    setProcesandoAccionDev(true);
    setErrorAccionDev(null);
    try {
      await tesoreriaService.subsanarDevolucion(
        devParaGestion.solicitudDevolucionId,
        sustentoSubsanacionDev.trim()
      );
      setModalSubsanarDevAbierto(false);
      void devolucionesQuery.refetch();
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { mensaje?: string } } };
      setErrorAccionDev(axiosErr.response?.data?.mensaje || "Error al subsanar observación de devolución.");
    } finally {
      setProcesandoAccionDev(false);
    }
  };

  const badgeEstadoDevolucion = (estado: EstadoDevolucion) => {
    switch (estado) {
      case "SOLICITADA":
        return "bg-amber-50 text-amber-900 border-amber-300";
      case "EN_REVISION":
        return "bg-blue-50 text-blue-900 border-blue-300";
      case "OBSERVADA":
        return "bg-orange-50 text-orange-900 border-orange-300";
      case "SUBSANADA":
        return "bg-indigo-50 text-indigo-900 border-indigo-300";
      case "APROBADA":
        return "bg-purple-50 text-purple-900 border-purple-300";
      case "PENDIENTE_TESORERIA":
        return "bg-emerald-50 text-emerald-900 border-emerald-300";
      case "DEVUELTA":
        return "bg-teal-50 text-teal-900 border-teal-300";
      case "RECHAZADA":
        return "bg-rose-50 text-rose-900 border-rose-300";
      case "ANULADA":
        return "bg-slate-100 text-slate-700 border-slate-300";
      default:
        return "bg-slate-100 text-slate-700 border-slate-200";
    }
  };

  const pagoEnResumen = (resumen.data as { pago?: DtoOrdenPago | null } | undefined)?.pago;
  const ordenPago = pagoQuery.data?.tieneOrden ? pagoQuery.data.pago : (pagoEnResumen ?? null);
  const pagoConfirmado =
    Boolean(ordenPago && ordenPago.estado === "CONFIRMADO") ||
    Boolean(saldosQuery.data && saldosQuery.data.totalPagado > 0);
  const bloqueadoPorPago = tieneCostoTupa && !pagoConfirmado;

  const elegibilidadEnResumen = (resumen.data as any)?.elegibilidadDerivacion;
  const bloqueadoPorRequisitos = elegibilidadEnResumen ? !elegibilidadEnResumen.requisitosConformes : false;
  const bloqueadoPorSubsanacion = detalleData?.estadoActual === "SUBSANADO";

  // 1. Ubicación Actual y Nombres Institucionales (Sin UUIDs crudos)
  const resolverNombreArea = (areaId: string | null | undefined): string => {
    if (!areaId) return "Mesa de Partes";
    if (areaId === "a0000000-0000-0000-0000-000000000001" || areaId === "SDA") {
      return "Subdirección Académica";
    }
    if (areaId === "a0000000-0000-0000-0000-000000000002" || areaId === "DIR") {
      return "Dirección General";
    }
    if (areaId === "a0000000-0000-0000-0000-000000000003" || areaId === "CI") {
      return "Centro de Idiomas";
    }
    if (detalleData?.areaActualId === areaId && detalleData?.areaActualNombre) {
      return detalleData.areaActualNombre;
    }
    const encontrada = unidadesQuery.data?.find((u) => u.id === areaId);
    if (encontrada) return encontrada.nombre;
    const info = obtenerInfoArea(areaId);
    if (info.codigo !== "INST") return info.nombre;
    return "Mesa de Partes";
  };

  // Coherencia estricta con backend: custodia orgánica, asignación activa y estado FSM
  const AREA_DIR_ID = "a0000000-0000-0000-0000-000000000002";
  const AREA_SDA_ID = "a0000000-0000-0000-0000-000000000001";
  const AREA_CI_ID = "a0000000-0000-0000-0000-000000000003";

  const areaExpedienteId = detalleData?.areaActualId ?? null;
  const nombreAreaCustodia = resolverNombreArea(areaExpedienteId);
  const estaEnSubdireccionAcademica =
    areaExpedienteId === AREA_SDA_ID || areaExpedienteId === "SDA";
  const estaEnCentroIdiomas =
    areaExpedienteId === AREA_CI_ID || areaExpedienteId === "CI";
  const esAreaMesaODir =
    !areaExpedienteId ||
    areaExpedienteId === "Mesa de Partes" ||
    areaExpedienteId === "DIR" ||
    areaExpedienteId === AREA_DIR_ID;

  const sonAreasAcademicasCompatibles = Boolean(
    usuario?.areaId &&
      areaExpedienteId &&
      [AREA_SDA_ID, AREA_CI_ID].includes(usuario.areaId) &&
      [AREA_SDA_ID, AREA_CI_ID].includes(areaExpedienteId)
  );

  const esMismaArea = Boolean(
    usuario?.areaId && areaExpedienteId
      ? usuario.areaId === areaExpedienteId ||
          (usuario.areaId === AREA_DIR_ID && areaExpedienteId === "DIR") ||
          sonAreasAcademicasCompatibles
      : !usuario?.areaId && (!areaExpedienteId || areaExpedienteId === "Mesa de Partes")
  );

  const asignacionActiva = asignacionQuery.data?.activa ?? null;
  const usuarioAsignadoIdEfectivo =
    asignacionActiva?.idUsuario ?? detalleData?.usuarioAsignadoId ?? null;
  const personaAsignadoIdEfectivo =
    asignacionActiva?.idPersona ?? detalleData?.personaAsignadaId ?? null;
  const hayAsignacionActiva = Boolean(
    usuarioAsignadoIdEfectivo || personaAsignadoIdEfectivo
  );
  const esUsuarioAsignado = Boolean(
    usuario &&
      hayAsignacionActiva &&
      ((usuarioAsignadoIdEfectivo && usuarioAsignadoIdEfectivo === usuario.id) ||
        (usuario.idPersona &&
          personaAsignadoIdEfectivo &&
          personaAsignadoIdEfectivo === usuario.idPersona))
  );

  const motivoBaseOperacion = (permisoFallback: string): string => {
    if (esTitular) {
      return "Autoatención no permitida en expedientes propios. No cuenta con permisos para operar este expediente.";
    }
    if (!esContextoInstitucional && tieneMultiplesContextos) {
      return "Cambie al contexto Institucional para operar este expediente. No cuenta con permisos en este contexto.";
    }
    return permisoFallback;
  };

  const tieneCustodiaDerivar = Boolean(
    esMismaArea ||
    (usuario?.rol === "MESA_PARTES" && detalleData?.estadoActual === "REGISTRADO")
  );
  const estadoPermiteDerivar = Boolean(
    detalleData?.estadoActual &&
    !["RESUELTO", "ARCHIVADO", "OBSERVADO", "SUBSANADO", "EN_FIRMA"].includes(detalleData.estadoActual)
  );
  const puedeDerivar =
    puedeOperar &&
    tieneCustodiaDerivar &&
    estadoPermiteDerivar &&
    !bloqueadoPorPago &&
    !bloqueadoPorRequisitos &&
    !bloqueadoPorSubsanacion;

  const tieneCustodiaObservar = Boolean(
    usuario &&
    (["ADMINISTRADOR", "DIRECTOR"].includes(usuario.rol) ||
      esMismaArea ||
      (usuario.rol === "MESA_PARTES" && detalleData?.estadoActual === "EN_CALIFICACION"))
  );
  const estadoPermiteObservar = debeUsarFallback
    ? Boolean(detalleData?.estadoActual !== "RESUELTO" && detalleData?.estadoActual !== "ARCHIVADO")
    : Boolean(detalleData?.estadoActual === "EN_CALIFICACION" || detalleData?.estadoActual === "EN_REVISION");
  const puedeObservar = puedeOperar && tieneCustodiaObservar && estadoPermiteObservar;

  const esCoordinadorIdiomas = Boolean(
    usuario &&
      (usuario.perfiles?.includes("GESTOR_AREA_ACADEMICA") ||
        (usuario as any).funcion === "COORDINADOR_IDIOMAS" ||
        (usuario as any).perfilOperativoCodigo === "GESTOR_AREA_ACADEMICA" ||
        (usuario as any).perfilCodigo === "GESTOR_AREA_ACADEMICA" ||
        usuario.correo?.startsWith("coordinador.idiomas") ||
        usuario.correo?.startsWith("responsable_ingles") ||
        usuario.correo?.startsWith("ingles.demo"))
  );
  const esDocenteEspecialista = Boolean(esEspecialista && !esCoordinadorIdiomas);

  const tieneFacultadAsignacion = Boolean(
    usuario &&
      (usuario.rol === "SECRETARIO" ||
        usuario.rol === "DIRECTOR" ||
        esCoordinadorIdiomas)
  );
  const puedeAsignar =
    puedeOperar &&
    tieneFacultadAsignacion &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_REVISION";

  const flujoAtencion = resumen.data?.flujoAtencion ?? null;
  const requiereAtencionTecnica = Boolean(flujoAtencion?.requiereAtencionTecnica);
  const atencionTecnicaYaCompletada = Boolean(
    requiereAtencionTecnica && flujoAtencion?.atencionTecnicaCompletada
  );
  const areaResponsableTecnicaId =
    flujoAtencion?.areaResponsableId ?? tupaResumen?.unidadResponsableId ?? null;
  const estaEnAreaTecnica = Boolean(
    requiereAtencionTecnica &&
    areaExpedienteId &&
    (
      (areaResponsableTecnicaId && areaExpedienteId === areaResponsableTecnicaId) ||
      ([AREA_SDA_ID, AREA_CI_ID].includes(areaExpedienteId) &&
        [AREA_SDA_ID, AREA_CI_ID].includes(areaResponsableTecnicaId ?? AREA_SDA_ID))
    )
  );
  const evaluacionAcademicaPendiente = Boolean(
    requiereAtencionTecnica && !atencionTecnicaYaCompletada
  );
  const hayAsignacionEfectiva = Boolean(
    hayAsignacionActiva || flujoAtencion?.tieneAsignacion
  );
  const esAsignadoACoordinador = Boolean(
    asignacionActiva &&
      (asignacionActiva.esCoordinador ||
        asignacionActiva.perfilCodigo === "GESTOR_AREA_ACADEMICA" ||
        asignacionActiva.alcance?.funcion === "COORDINADOR_IDIOMAS" ||
        asignacionActiva.usuario === "responsable_ingles_demo" ||
        asignacionActiva.usuario === "coordinador_idiomas")
  );
  const hayDocenteEspecialistaAsignado = Boolean(
    hayAsignacionEfectiva && !esAsignadoACoordinador
  );

  const esEspecialistaOAreaAcademica = Boolean(
    usuario &&
      (["ESPECIALISTA", "ADMINISTRADOR"].includes(usuario.rol) &&
        !esCoordinadorIdiomas) &&
      (esMismaArea || sonAreasAcademicasCompatibles)
  );

  const fichaNormativaExpediente = useMemo(() => {
    const cod = tupaResumen?.codigo || "";
    const den = tupaResumen?.denominacion || detalleData?.asunto || "";
    return obtenerFichaNormativaProcedimiento(cod, tupaResumen?.clasificacion, den);
  }, [tupaResumen, detalleData?.asunto]);

  const esTramiteIdiomas = useMemo(() => {
    const cod = (tupaResumen?.codigo || "").toLowerCase().trim();
    const den = (tupaResumen?.denominacion || detalleData?.asunto || "").toLowerCase().trim();
    if (!cod && !den) return true;
    return (
      ["p1-fila-06", "p1-fila-07", "p1-fila-08", "p1-fila-09"].includes(cod) ||
      /idioma|ingl[eé]s|portugu[eé]s/i.test(den)
    );
  }, [tupaResumen, detalleData?.asunto]);

  // Para los 17 procedimientos académicos que NO son de Centro de Idiomas (ej. p1-fila-05 Certificado Modular,
  // Títulos, Convalidación, Reserva, Licencia, Traslados), Subdirección / Secretaría Académica (rol SECRETARIO en SDA)
  // evalúa directamente los requisitos curriculares sin derivar al Centro de Idiomas.
  const esSecretariaAcademicaEvaluadoraDirecta = Boolean(
    !esTramiteIdiomas &&
      usuario?.rol === "SECRETARIO" &&
      estaEnSubdireccionAcademica &&
      (!hayAsignacionActiva || esUsuarioAsignado)
  );

  const cumpleAsignacionAtender = requiereAtencionTecnica
    ? Boolean(
        esSecretariaAcademicaEvaluadoraDirecta ||
          (hayDocenteEspecialistaAsignado &&
            (esUsuarioAsignado || esDocenteEspecialista || usuario?.rol === "ADMINISTRADOR"))
      )
    : !hayAsignacionActiva
      ? esEspecialistaOAreaAcademica || esSecretariaAcademicaEvaluadoraDirecta
      : esUsuarioAsignado || esEspecialistaOAreaAcademica;
  const bloqueadoPorAreaTecnicaParaAtender = Boolean(
    requiereAtencionTecnica && !estaEnAreaTecnica
  );
  const puedeAtender =
    puedeOperar &&
    tieneRolAtencion &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_REVISION" &&
    !atencionTecnicaYaCompletada &&
    !bloqueadoPorAreaTecnicaParaAtender &&
    cumpleAsignacionAtender;

  const requiereAtencionPendienteFirma = evaluacionAcademicaPendiente;
  const puedeEnviarAFirma =
    puedeOperar &&
    (tieneFacultadDespacho || esCoordinadorIdiomas) &&
    !esDocenteEspecialista &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_REVISION" &&
    !requiereAtencionPendienteFirma;

  const puedeResolverEfectivo =
    puedeResolver &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_FIRMA" &&
    !evaluacionAcademicaPendiente;

  const puedeArchivar =
    puedeOperar &&
    tieneRolArchivo &&
    detalleData?.estadoActual === "RESUELTO";

  const tieneCustodiaAcumular = Boolean(
    usuario && (["ADMINISTRADOR", "DIRECTOR"].includes(usuario.rol) || esMismaArea)
  );
  const puedeAcumular =
    puedeOperar &&
    tieneCustodiaAcumular &&
    detalleData?.estadoActual !== "ARCHIVADO";

  // Recepción estricta por área de destino:
  // Si fue derivado a Centro de Idiomas, lo recepciona el Coordinador / personal de Centro de Idiomas.
  // Si fue derivado a Subdirección Académica, lo recepciona Subdirección Académica.
  const perteneceAlAreaExactaDestino = Boolean(
    usuario &&
      (estaEnCentroIdiomas
        ? usuario.areaId === AREA_CI_ID || esCoordinadorIdiomas || esDocenteEspecialista
        : estaEnSubdireccionAcademica
          ? usuario.areaId === AREA_SDA_ID || usuario.rol === "SECRETARIO"
          : esMismaArea)
  );
  const puedeRecepcionar =
    puedeOperar &&
    perteneceAlAreaExactaDestino &&
    detalleData?.estadoActual === "DERIVADO";

  const puedeIniciarRevision =
    puedeOperar &&
    detalleData?.estadoActual === "SUBSANADO" &&
    Boolean(
      usuario &&
      (["ADMINISTRADOR", "DIRECTOR"].includes(usuario.rol) ||
        esMismaArea ||
        (usuario.rol === "MESA_PARTES" && esAreaMesaODir))
    );

  const [iniciandoRevision, setIniciandoRevision] = useState(false);
  const handleIniciarRevision = async () => {
    if (!id || iniciandoRevision || !puedeIniciarRevision) return;
    setIniciandoRevision(true);
    try {
      await apiClient.post(`/api/v1/expedientes/${id}/iniciar-revision`, {
        motivo: "Inicio formal de revisión tras subsanación",
      });
      await queryClient.invalidateQueries({ queryKey: ["rutadoc", id] });
    } catch (err: unknown) {
      console.error("Error al iniciar revisión:", err);
    } finally {
      setIniciandoRevision(false);
    }
  };

  const accionesDisponibles = [
    {
      nombre: "Derivar",
      tipo: "derivacion" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con permisos para derivar este expediente.")
        : !tieneCustodiaDerivar
          ? `No pertenece al área de custodia actual (${nombreAreaCustodia}) para derivar este expediente.`
          : bloqueadoPorSubsanacion
            ? "El expediente se encuentra subsanado. Debe iniciar formalmente la revisión antes de poder derivarlo."
            : !estadoPermiteDerivar
              ? `No es posible derivar un expediente en estado ${detalleData?.estadoActual ?? "actual"}.`
              : bloqueadoPorRequisitos
                ? "Faltan requisitos documentales obligatorios por validar o conformar."
                : bloqueadoPorPago
                  ? "El expediente requiere pago confirmado en Tesorería antes de continuar."
                  : "Derivar el expediente hacia otra unidad orgánica para su atención.",
      habilitado: puedeDerivar,
      clase: "border-blue-800 bg-blue-800 text-white hover:bg-blue-900 focus-visible:outline-blue-700 shadow-xs",
    },
    {
      nombre: "Observar",
      tipo: "observacion" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con permisos para observar este expediente.")
        : !tieneCustodiaObservar
          ? `No tiene custodia activa en ${nombreAreaCustodia} para registrar observaciones.`
          : !estadoPermiteObservar
            ? "Solo se pueden observar expedientes en estado EN_CALIFICACION o EN_REVISION."
            : "Registrar pliego de observaciones formales para el administrado.",
      habilitado: puedeObservar,
      clase: "border-amber-700 bg-amber-700 text-white hover:bg-amber-800 focus-visible:outline-amber-700 shadow-xs",
    },
    {
      nombre: "Subsanar",
      tipo: "subsanacion" as const,
      ayuda: !tienePermisoSubsanacion
        ? "No cuenta con permisos para subsanar este expediente."
        : detalleData?.estadoActual !== "OBSERVADO"
          ? "Solo se pueden subsanar expedientes en estado OBSERVADO."
          : "Registrar la corrección y subsanación de las observaciones.",
      habilitado: puedeSubsanar,
      clase: "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800 focus-visible:outline-emerald-700 shadow-xs",
    },
    {
      nombre: "Asignar",
      tipo: "asignacion" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con permisos para operar este expediente.")
        : !tieneFacultadAsignacion
          ? "Solo el Secretario del área con custodia posee facultades para asignar especialistas."
          : !esMismaArea
            ? `El expediente está en custodia de ${nombreAreaCustodia}; no pertenece al área para asignar.`
            : detalleData?.estadoActual !== "EN_REVISION"
              ? "Solo se pueden asignar especialistas en estado EN_REVISION."
              : "Asignar expediente a un especialista o responsable técnico del área.",
      habilitado: puedeAsignar,
      clase: "border-indigo-700 bg-indigo-700 text-white hover:bg-indigo-800 focus-visible:outline-indigo-700 shadow-xs",
    },
    {
      nombre: "Atender",
      tipo: "atender" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con permisos para atender este expediente.")
        : !tieneRolAtencion
          ? "El rol activo no dispone de facultades para registrar atención técnica ni dictámenes."
          : !esMismaArea
            ? `No cuenta con custodia en el área actual (${nombreAreaCustodia}) para atender el expediente.`
            : detalleData?.estadoActual !== "EN_REVISION"
              ? "Solo se puede registrar atención cuando el expediente se encuentra EN_REVISION."
              : atencionTecnicaYaCompletada
                ? "El dictamen de atención técnica ya fue registrado; proceda con Enviar a Firma."
                : bloqueadoPorAreaTecnicaParaAtender
                  ? `La evaluación académica corresponde a ${resolverNombreArea(areaResponsableTecnicaId)}. Derive el expediente a dicha unidad.`
                  : !cumpleAsignacionAtender
                    ? !hayAsignacionActiva
                      ? "El expediente aún no ha sido asignado formalmente para su atención técnica."
                      : `El expediente se encuentra asignado a ${asignacionActiva?.nombreCompleto || "otro especialista"}.`
                    : requiereAtencionTecnica
                      ? "Registrar dictamen e informe de atención técnica del expediente."
                      : "Registrar evaluación interna en revisión.",
      habilitado: puedeAtender,
      clase: "border-teal-800 bg-teal-800 text-white hover:bg-teal-900 focus-visible:outline-teal-700 shadow-xs",
    },
    {
      nombre: "Enviar a Firma",
      tipo: "enviar-a-firma" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con permisos para enviar a firma.")
        : esEspecialista && !tieneFacultadDespacho
          ? "El especialista emite dictamen técnico. La elevación a firma corresponde a la Secretaría o Despacho del área."
          : !tieneFacultadDespacho
            ? "No cuenta con facultades de despacho para elevar expedientes a firma resolutiva."
            : !esMismaArea
              ? `No pertenece al área de custodia (${nombreAreaCustodia}) para elevar este expediente a firma.`
              : detalleData?.estadoActual !== "EN_REVISION"
                ? "Solo se puede enviar a firma cuando el expediente se encuentra EN_REVISION."
                : requiereAtencionPendienteFirma
                  ? `Requiere asignación y dictamen técnico previo en ${resolverNombreArea(areaResponsableTecnicaId)} antes de elevar a Dirección.`
                  : "Elevar expediente evaluado a Despacho de Dirección para suscripción formal.",
      habilitado: puedeEnviarAFirma,
      clase: "border-violet-700 bg-violet-700 text-white hover:bg-violet-800 focus-visible:outline-violet-700 shadow-xs",
    },
    {
      nombre: "Resolver con Firma",
      tipo: "resolver" as const,
      ayuda: !puedeResolver
        ? motivoBaseOperacion("No cuenta con facultades resolutivas institucionales.")
        : !esMismaArea
          ? `El expediente está en custodia de ${nombreAreaCustodia}; la resolución requiere despacho directivo con custodia.`
          : evaluacionAcademicaPendiente
            ? `Falta asignación formal y dictamen técnico de ${resolverNombreArea(areaResponsableTecnicaId)} antes de resolver.`
            : detalleData?.estadoActual !== "EN_FIRMA"
              ? "Solo se pueden resolver expedientes en estado EN_FIRMA."
              : "Emitir acto resolutivo formal suscrito y notificar a Casilla Electrónica.",
      habilitado: puedeResolverEfectivo,
      clase: "border-emerald-800 bg-emerald-800 text-white hover:bg-emerald-900 focus-visible:outline-emerald-700 shadow-xs",
    },
    {
      nombre: "Archivar",
      tipo: "archivar" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con facultades para archivar formalmente el expediente.")
        : !tieneRolArchivo
          ? "El rol activo no posee facultades para el archivado formal del expediente."
          : detalleData?.estadoActual !== "RESUELTO"
            ? "Solo se pueden archivar expedientes en estado RESUELTO."
            : "Registrar ubicación de inventario físico y archivar expediente.",
      habilitado: puedeArchivar,
      clase: "border-amber-800 bg-amber-800 text-white hover:bg-amber-900 focus-visible:outline-amber-700 shadow-xs",
    },
    {
      nombre: "Acumular",
      tipo: "acumulacion" as const,
      ayuda: !puedeOperar
        ? motivoBaseOperacion("No cuenta con permisos para acumular este expediente.")
        : !tieneCustodiaAcumular
          ? `No pertenece al área de custodia (${nombreAreaCustodia}) para acumular este expediente.`
          : detalleData?.estadoActual === "ARCHIVADO"
            ? "No se pueden acumular expedientes en estado ARCHIVADO."
            : "Acumular expedientes conexos bajo este expediente principal (Art. 160 LPAG).",
      habilitado: puedeAcumular,
      clase: "border-slate-700 bg-slate-700 text-white hover:bg-slate-800 focus-visible:outline-slate-700 shadow-xs",
    },
  ];

  const ubicacionActual = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Archivo Central (Custodia Física)";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      return "Mesa de Partes (Atención y Notificación) / Casilla Electrónica";
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return "Dirección General (Despacho de Firma)";
    }
    if (detalleData?.estadoActual === "DERIVADO" || detalleData?.estadoActual === "EN_REVISION") {
      return resolverNombreArea(detalleData.areaActualId);
    }
    // Si está en REGISTRADO o PAGO PENDIENTE: permanece en Mesa de Partes
    return "Mesa de Partes";
  }, [detalleData, unidadesQuery.data]);

  const areaResponsable = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Archivo Central";
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return resolverNombreArea(detalleData.areaActualId) || "Dirección General";
    }
    if (detalleData?.estadoActual === "DERIVADO" || detalleData?.estadoActual === "EN_REVISION" || detalleData?.estadoActual === "RESUELTO") {
      return resolverNombreArea(detalleData.areaActualId);
    }
    return "Mesa de Partes";
  }, [detalleData, unidadesQuery.data]);

  const responsableActual = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Encargado de Archivo Central";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      return "Secretario Académico / Director";
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return "Director General (Titular con DNIe)";
    }
    if (detalleData?.estadoActual === "EN_REVISION") {
      if (esAsignadoACoordinador) {
        return `${asignacionActiva?.nombreCompleto || "Coordinador Centro de Idiomas"} (Coordinador)`;
      }
      if (asignacionActiva?.nombreCompleto) {
        return esTramiteIdiomas
          ? `${asignacionActiva.nombreCompleto} (Docente Especialista)`
          : `${asignacionActiva.nombreCompleto} (${fichaNormativaExpediente.organoInstructorLey30512})`;
      }
      if (!esTramiteIdiomas && estaEnSubdireccionAcademica) {
        return fichaNormativaExpediente.organoInstructorLey30512;
      }
      return hayAsignacionActiva ? "Especialista asignado" : "Pendiente de asignación en área";
    }
    if (detalleData?.estadoActual === "DERIVADO") {
      return "Mesa de entrada / Despacho de área receptora";
    }
    return "Operador de Mesa de Partes";
  }, [
    detalleData,
    asignacionActiva,
    hayAsignacionActiva,
    esAsignadoACoordinador,
    esTramiteIdiomas,
    estaEnSubdireccionAcademica,
    fichaNormativaExpediente,
  ]);

  const esInasistenciaNsp = detalleData?.ultimoMovimiento?.evento === "INASISTENCIA_NSP";

  const ultimaActuacion = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Archivado formalmente en legajo institucional";
    }
    if (esInasistenciaNsp) {
      return "Memorándum de Inasistencia (NSP) emitido y notificado al correo";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      return "Acto administrativo emitido y depositado en Casilla";
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return "Remitido formalmente a Despacho de Dirección para emisión de resolución y firma digital DNIe";
    }
    if (detalleData?.estadoActual === "EN_REVISION") {
      return "Expediente recepcionado y en calificación técnica";
    }
    if (detalleData?.estadoActual === "DERIVADO") {
      return detalleData?.areaActualId
        ? `Derivado formalmente a ${resolverNombreArea(detalleData.areaActualId)}`
        : "Derivado formalmente a la unidad orgánica correspondiente";
    }
    if (pagoConfirmado) {
      return "Pago de derecho verificado y confirmado por Tesorería";
    }
    if (bloqueadoPorPago) {
      return `Orden de pago emitida (${ordenPago?.codigoPago || "Pendiente"})`;
    }
    return `Expediente radicado formalmente (${formatearFechaLarga(detalleData?.fechaRadicacion || "")})`;
  }, [detalleData, esInasistenciaNsp, pagoConfirmado, bloqueadoPorPago, ordenPago]);

  const siguienteAccion = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Trámite concluido (custodia pasiva definitiva)";
    }
    if (esInasistenciaNsp) {
      return "Trámite concluido por inasistencia a evaluación (NSP). Archivar legajo.";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      return "Trámite resuelto formalmente. Notificar y entregar al solicitante o archivar legajo.";
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      if (evaluacionAcademicaPendiente) {
        return `Completar evaluación académica en ${resolverNombreArea(areaResponsableTecnicaId)} antes de firmar`;
      }
      return "Firmar y resolver (Suscripción digital de acto resolutivo por Dirección General)";
    }
    if (detalleData?.estadoActual === "EN_REVISION") {
      if (requiereAtencionTecnica) {
        if (!atencionTecnicaYaCompletada) {
          if (!estaEnAreaTecnica) {
            return `Derivar a ${resolverNombreArea(areaResponsableTecnicaId)} (SDA) para evaluación académica`;
          }
          if (!esTramiteIdiomas) {
            return hayDocenteEspecialistaAsignado
              ? "Registrar dictamen técnico (Especialista asignado)"
              : `Registrar evaluación académica en ${fichaNormativaExpediente.organoInstructorLey30512} y elevar a Dirección`;
          }
          if (estaEnSubdireccionAcademica && !hayDocenteEspecialistaAsignado) {
            return "Asignar especialista en Subdirección Académica o enviar al Área de Centro de Idiomas";
          }
          if (!hayAsignacionEfectiva || esAsignadoACoordinador) {
            return "Coordinador Centro de Idiomas: Derivar / Asignar a Docente Especialista";
          }
          return "Registrar dictamen técnico (Especialista asignado)";
        }
        return estaEnAreaTecnica
          ? "Elevar a Dirección (Enviar a Firma)"
          : "Elevar a etapa de firma en Dirección General";
      }
      return "Elevar expediente a Dirección General para firma y resolución";
    }
    if (detalleData?.estadoActual === "SUBSANADO") {
      return esTitular
        ? "Pendiente de nueva revisión por la institución"
        : "Iniciar revisión formal tras subsanación";
    }
    if (detalleData?.estadoActual === "OBSERVADO") {
      return "Esperar subsanación del administrado";
    }
    if (detalleData?.estadoActual === "DERIVADO") {
      return detalleData?.areaActualId
        ? `Confirmar recepción formal en ${resolverNombreArea(detalleData.areaActualId)}`
        : "Confirmar recepción formal en la unidad correspondiente";
    }
    if (bloqueadoPorRequisitos) {
      return "Revisar y validar requisitos documentales obligatorios";
    }
    if (pagoConfirmado) {
      return "Derivar expediente a área técnica competente";
    }
    if (bloqueadoPorPago) {
      return "Esperar confirmación de pago en Tesorería";
    }
    return "Derivar expediente a área técnica competente";
  }, [
    detalleData,
    pagoConfirmado,
    bloqueadoPorPago,
    bloqueadoPorRequisitos,
    esTitular,
    evaluacionAcademicaPendiente,
    requiereAtencionTecnica,
    atencionTecnicaYaCompletada,
    estaEnAreaTecnica,
    hayAsignacionEfectiva,
    areaResponsableTecnicaId,
    esInasistenciaNsp,
    esTramiteIdiomas,
    estaEnSubdireccionAcademica,
    hayDocenteEspecialistaAsignado,
    esAsignadoACoordinador,
    fichaNormativaExpediente,
  ]);

  // Regla PM-5H-23 / PM-5H-24: Solo para procedimientos de idiomas (esTramiteIdiomas), si el expediente
  // está en Subdirección Académica (SDA) pendiente de evaluación, el destino sugerido es Centro de Idiomas (CI).
  // Para los otros 17 procedimientos académicos en SDA, jamás se sugiere derivar al Centro de Idiomas.
  const destinoSugeridoId =
    esTramiteIdiomas && estaEnSubdireccionAcademica && evaluacionAcademicaPendiente
      ? AREA_CI_ID
      : !esTramiteIdiomas && estaEnSubdireccionAcademica
        ? AREA_DIR_ID
        : (tupaResumen?.unidadResponsableId ?? undefined);
  const destinoSugeridoNombre =
    esTramiteIdiomas && estaEnSubdireccionAcademica && evaluacionAcademicaPendiente
      ? "Centro de Idiomas"
      : !esTramiteIdiomas && estaEnSubdireccionAcademica
        ? "Dirección General"
        : (tupaResumen?.unidadResponsableNombre ??
           (destinoSugeridoId ? resolverNombreArea(destinoSugeridoId) : undefined));

  const estadoInfo = esInasistenciaNsp
    ? {
        texto: "Improcedente por Inasistencia (NSP)",
        badgeClass: "bg-rose-50 text-rose-800 border-rose-300",
        dotClass: "bg-rose-600",
      }
    : humanizarEstado(detalleData?.estadoActual, esTitular);
  const cantidadDocs = foliacionResumen?.cantidadDocumentos ?? detalleData?.resumenDocumentos?.cantidadDocumentos ?? documentosAdjuntos.length ?? 0;
  const foliosAsignados = foliacionResumen?.totalFolios ?? detalleData?.resumenDocumentos?.totalFolios ?? 0;
  const esFoliadoCompleto = foliacionResumen?.cantidadFoliados ? foliacionResumen.cantidadFoliados >= cantidadDocs : foliosAsignados > 0;

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 text-slate-800">
      {/* 1. Volver a la bandeja */}
      <nav aria-label="Navegación secundaria">
        <Link
          to={contextoActivo === "PERSONAL" ? "/mis-expedientes" : "/expedientes"}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800 hover:text-blue-900 underline transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          {contextoActivo === "PERSONAL" ? "← Volver a Mis Expedientes" : "← Volver a la bandeja"}
        </Link>
      </nav>

      {/* BANNER DE AUTOATENCIÓN PROHIBIDA (REGLA 49) */}
      {esTitular && (
        <aside aria-label="Aviso de autoatención prohibida" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5 flex items-start gap-3 shadow-xs">
          <span className="text-xl shrink-0" aria-hidden="true">🛡️</span>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-amber-950 uppercase tracking-wide">
              Autoatención no permitida (Titular del expediente)
            </h3>
            <p className="text-xs text-amber-900">
              Usted es el titular o administrado solicitante de este expediente. Conforme a las normas de probidad y el sistema de control institucional (Regla 49), las facultades operativas de derivación, calificación, resolución o archivo sobre este trámite quedan inhabilitadas para evitar conflicto de interés.
            </p>
          </div>
        </aside>
      )}

      {/* BANNER DE MODO PERSONAL */}
      {!esContextoInstitucional && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-3 sm:p-4 text-xs text-blue-900 flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2">
            <span>👤</span>
            <span>
              Vista en <strong>Modo Personal</strong>: Está consultando el expediente como administrado. Las acciones de gestión interna institucional están reservadas para el portal institucional.
            </span>
          </div>
        </div>
      )}

      {/* Manejo de estado de carga y error principal */}
      <RutaDocEstado
        pendiente={isPending}
        error={error}
        reintentar={() => {
          void resumen.refetch();
          void detalleLegacy.refetch();
        }}
      >
        {detalleData && (
          <>
            {/* Si está en modo fallback (legacy), renderizamos la estructura de compatibilidad exacta */}
            {debeUsarFallback ? (
              <section aria-label="Detalle legacy">
                <h1 className="text-2xl font-bold">Detalle de expediente</h1>
                <h2>{detalleData.cut}</h2>
                <p>{detalleData.asunto}</p>
                <dl>
                  <dt>UUID</dt>
                  <dd className="break-all font-mono text-sm">{detalleData.idExpediente}</dd>
                  <dt>Estado</dt>
                  <dd>{detalleData.estadoActual}</dd>
                  <dt>Radicación</dt>
                  <dd><FechaRutaDoc valor={detalleData.fechaRadicacion} /></dd>
                  <dt>Área actual</dt>
                  <dd><IdentificadorRutaDoc valor={detalleData.areaActualId} /></dd>
                  <dt>Solicitante UUID</dt>
                  <dd><IdentificadorRutaDoc valor={detalleData.solicitanteId} /></dd>
                  <dt>Resumen documental</dt>
                  <dd>{`${cantidadDocs} ${cantidadDocs === 1 ? 'documento' : 'documentos'}, ${foliosAsignados} folios asignados`}</dd>
                </dl>
              </section>
            ) : (
              /* MODO OPERACIONAL MODERNO (/resumen) */
              <>
                {/* 2. CABECERA DEL EXPEDIENTE */}
                <header className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Expediente</span>
                        <span className="text-xs text-slate-400">·</span>
                        <span className="text-xs text-slate-600 font-medium">Mesa de Partes</span>
                      </div>
                      <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                        {detalleData.cut}
                      </h1>
                    </div>
                    <div>
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${estadoInfo.badgeClass}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${estadoInfo.dotClass}`} aria-hidden="true"></span>
                        {estadoInfo.texto}
                      </span>
                    </div>
                  </div>

                  <p className="text-base sm:text-lg font-semibold text-slate-800 leading-snug">
                    {detalleData.asunto || tupaResumen?.denominacion || "Trámite documentario institucional"}
                  </p>

                  <div className="flex flex-wrap items-center gap-y-1.5 gap-x-4 pt-2 border-t border-slate-100 text-xs text-slate-600">
                    <div>
                      <span className="text-slate-400">Radicado: </span>
                      <span className="font-medium text-slate-800">{formatearFechaLarga(detalleData.fechaRadicacion)}</span>
                    </div>
                    <span>·</span>
                    <div>
                      <span className="text-slate-400">Área actual: </span>
                      <span className="font-medium text-slate-800">{resolverNombreArea(detalleData.areaActualId)}</span>
                    </div>
                    <span>·</span>
                    <div>
                      <span className="text-slate-400">Resumen: </span>
                      <span className="font-semibold text-slate-900">
                        {cantidadDocs} {cantidadDocs === 1 ? 'documento' : 'documentos'}, {foliosAsignados} folios asignados
                      </span>
                    </div>
                  </div>
                </header>

                {/* PANEL GUIADO PARA VENTAS DE BIENES PRODUCTIVOS TUPA (EJ. MANGOS), ABASTECIMIENTO (PECOSA) Y TRÁMITES INTERÁREA */}
                <PanelFlujoOperativoSuiza
                  expedienteId={detalleData.idExpediente}
                  cut={detalleData.cut}
                  asunto={detalleData.asunto || tupaResumen?.denominacion}
                  codigoTupa={tupaResumen?.codigo}
                  estadoActual={detalleData.estadoActual}
                  areaActualId={detalleData.areaActualId}
                  pagoConfirmado={pagoConfirmado}
                  tieneOrdenPago={Boolean(ordenPago)}
                  esContextoInstitucional={esContextoInstitucional}
                  usuarioAreaId={usuario?.areaId}
                  usuarioRol={usuario?.rol}
                  onRefrescar={async () => {
                    await queryClient.invalidateQueries({ queryKey: ["rutadoc", id] });
                  }}
                />

                {/* TARJETA DE SEGUIMIENTO Y LIVE TRACKING OPERACIONAL */}
                <section aria-label="Seguimiento operacional en vivo" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-base" aria-hidden="true">📍</span>
                      <h2 className="text-sm font-bold uppercase tracking-wider text-slate-800">
                        Ubicación y Seguimiento Operacional (Live Tracking)
                      </h2>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200">
                      <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" aria-hidden="true" />
                      En tiempo real
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 pt-1 text-xs">
                    {/* Ubicación Actual */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Ubicación Actual
                      </span>
                      <p className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                        <span>🏢</span>
                        <span>{ubicacionActual}</span>
                      </p>
                    </div>

                    {/* Área Responsable */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Área Responsable
                      </span>
                      <p className="font-semibold text-slate-800 text-sm flex items-center gap-1.5">
                        <span>🏛️</span>
                        <span>{areaResponsable}</span>
                      </p>
                    </div>

                    {/* Responsable Actual */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Responsable Actual
                      </span>
                      <p className="font-semibold text-slate-800 text-sm flex items-center gap-1.5">
                        <span>👤</span>
                        <span>{responsableActual}</span>
                      </p>
                    </div>

                    {/* Estado Documental */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Estado Documental
                      </span>
                      <div className="pt-0.5">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border ${estadoInfo.badgeClass}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${estadoInfo.dotClass}`} aria-hidden="true" />
                          {estadoInfo.texto}
                        </span>
                      </div>
                    </div>

                    {/* Última Actuación */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Última Actuación
                      </span>
                      <p className="font-medium text-slate-700 truncate" title={ultimaActuacion}>
                        {ultimaActuacion}
                      </p>
                    </div>

                    {/* Siguiente Acción */}
                    <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-100 space-y-1">
                      <span className="text-blue-700 font-bold uppercase tracking-wider text-[10px] block">
                        Siguiente Acción Requerida
                      </span>
                      <p className="font-bold text-blue-950 truncate" title={siguienteAccion}>
                        {siguienteAccion}
                      </p>
                    </div>
                  </div>
                </section>

                {/* BANNER SUBSANADO (PENDIENTE DE INICIAR REVISIÓN FORMAL) */}
                {detalleData.estadoActual === "SUBSANADO" && (
                  <div className="rounded-2xl border border-teal-300 bg-teal-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-teal-600 animate-pulse" aria-hidden="true" />
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800 border border-teal-300">
                          {esTitular ? "✓ Subsanación Registrada" : "✓ Subsanado por Administrado"}
                        </span>
                        <h3 className="text-sm font-bold text-teal-950 uppercase tracking-wide">
                          {esTitular ? "Pendiente de nueva revisión por la institución" : "Pendiente de Inicio de Revisión"}
                        </h3>
                      </div>
                      <p className="text-xs text-teal-900">
                        {esTitular
                          ? "Su subsanación ha sido ingresada formalmente. El personal institucional procederá con la revisión correspondiente."
                          : "El administrado completó el levantamiento de observaciones. Inicie la revisión formal para reanudar la calificación sustantiva del expediente."}
                      </p>
                    </div>
                    {puedeOperar && !esTitular && (
                      <div className="shrink-0 flex flex-col items-end gap-1">
                        <button
                          type="button"
                          onClick={puedeIniciarRevision ? handleIniciarRevision : undefined}
                          disabled={iniciandoRevision || !puedeIniciarRevision}
                          title={!puedeIniciarRevision ? `El expediente está en custodia de ${nombreAreaCustodia}` : undefined}
                          className="shrink-0 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed px-4 py-2.5 text-xs font-bold text-white transition shadow-xs flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-teal-600 cursor-pointer"
                        >
                          <span>🔍</span>
                          <span>{iniciandoRevision ? "Iniciando..." : "Iniciar Revisión Formal"}</span>
                        </button>
                        {!puedeIniciarRevision && (
                          <span className="text-[11px] text-teal-800">
                            Custodia actual: {nombreAreaCustodia}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* BANNER REQUISITOS DOCUMENTALES PENDIENTES */}
                {detalleData.estadoActual !== "ARCHIVADO" && detalleData.estadoActual !== "RESUELTO" && detalleData.estadoActual !== "OBSERVADO" && detalleData.estadoActual !== "SUBSANADO" && bloqueadoPorRequisitos && (
                  <div className="rounded-2xl border border-rose-300 bg-rose-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300">
                          ⚠ Requisitos Pendientes
                        </span>
                        <h3 className="text-sm font-bold text-rose-950 uppercase tracking-wide">
                          Gate Documental Pendiente de Conformidad
                        </h3>
                      </div>
                      <p className="text-xs text-rose-900">
                        El expediente cuenta con requisitos documentales obligatorios pendientes de validación o no conformes. La derivación hacia otra unidad orgánica está bloqueada hasta que todos los requisitos documentales obligatorios sean validados formalmente.
                      </p>
                    </div>
                  </div>
                )}

                {/* BANNER LISTO PARA DERIVAR POST-PAGO (ESTADO REGISTRADO CON PAGO CONFIRMADO) */}
                {detalleData.estadoActual === "REGISTRADO" && pagoConfirmado && !bloqueadoPorRequisitos && (
                  <div className="rounded-2xl border border-emerald-300 bg-emerald-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-pulse" aria-hidden="true" />
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                          ✓ Listo para derivar
                        </span>
                        <h3 className="text-sm font-bold text-emerald-950 uppercase tracking-wide">
                          Pago Confirmado por Tesorería
                        </h3>
                      </div>
                      <p className="text-xs text-emerald-900">
                        El administrado completó el pago de derecho de tramitación en Tesorería. El expediente se encuentra en Mesa de Partes habilitado para su derivación inmediata.
                      </p>
                      {destinoSugeridoNombre && (
                        <p className="text-xs font-bold text-emerald-800 pt-0.5">
                          💡 Destino sugerido institucional: <span className="underline">{destinoSugeridoNombre}</span>
                        </p>
                      )}
                    </div>
                    {puedeDerivar && (
                      <button
                        type="button"
                        onClick={() => setModal("derivacion")}
                        className="shrink-0 rounded-xl bg-emerald-700 hover:bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white transition shadow-xs flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-emerald-600 cursor-pointer"
                      >
                        <span>🚀</span>
                        <span>Derivar Expediente</span>
                      </button>
                    )}
                  </div>
                )}

                {/* BANNER BLOQUEADO POR PAGO PENDIENTE (ESTADO REGISTRADO CON COSTO Y SIN PAGO CONFIRMADO) */}
                {detalleData.estadoActual === "REGISTRADO" && bloqueadoPorPago && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          ⏳ Pago Pendiente en Tesorería
                        </span>
                        <h3 className="text-sm font-bold text-amber-950 uppercase tracking-wide">
                          Trámite TUPA Arancelado ({tupaResumen?.costo ? `S/ ${tupaResumen.costo.toFixed(2)}` : "Con costo"})
                        </h3>
                      </div>
                      <p className="text-xs text-amber-900">
                        El expediente se encuentra en Mesa de Partes pero la derivación está bloqueada preventivamente hasta que Tesorería confirme el pago del arancel correspondiente.
                      </p>
                    </div>
                  </div>
                )}

                {/* BANNER OPERACIONAL SDA / CENTRO DE IDIOMAS / ATENCIÓN SEGÚN ESTADO FSM */}
                {detalleData.estadoActual === "DERIVADO" && (
                  <div className="rounded-2xl border border-indigo-200 bg-indigo-50/90 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-xs">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 shrink-0 rounded-full bg-indigo-600 animate-pulse"></span>
                        <h3 className="text-sm font-bold text-indigo-950 uppercase tracking-wide leading-snug">
                          {estaEnCentroIdiomas
                            ? "Área Centro de Idiomas — Pendiente de Recepción por Coordinador"
                            : `Atención del Expediente — Pendiente de Recepción (${nombreAreaCustodia})`}
                        </h3>
                      </div>
                      <p className="text-xs text-indigo-900 leading-relaxed">
                        {estaEnCentroIdiomas
                          ? "Este expediente fue enviado por Subdirección Académica al Área de Centro de Idiomas. El Coordinador del Centro de Idiomas debe confirmar la recepción formal del trámite para derivarlo/asignarlo al Docente Especialista."
                          : "Este expediente fue derivado a su área. Debe confirmar la recepción formal para continuar con el flujo institucional."}
                      </p>
                    </div>
                    {puedeOperar && (
                      <div className="shrink-0 flex flex-col items-start lg:items-end gap-1.5 pt-3 lg:pt-0 border-t lg:border-t-0 border-indigo-200/70">
                        <button
                          type="button"
                          disabled={acciones.recepcion.pending || !puedeRecepcionar}
                          onClick={puedeRecepcionar ? () => void acciones.recepcion.ejecutar({ expediente: refExpediente }) : undefined}
                          className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-indigo-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                        >
                          <span>📥</span>
                          <span>
                            {acciones.recepcion.pending
                              ? "Recepcionando..."
                              : estaEnCentroIdiomas
                                ? "Recepcionar en Centro de Idiomas"
                                : "Recepcionar Expediente"}
                          </span>
                        </button>
                        {!puedeRecepcionar && (
                          <span className="text-[11px] font-medium text-indigo-900">
                            {estaEnCentroIdiomas
                              ? "Pendiente de recepción por el Coordinador del Centro de Idiomas"
                              : `Solo personal de ${nombreAreaCustodia} puede recepcionar`}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detalleData.estadoActual === "EN_REVISION" && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-xs">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 shrink-0 rounded-full bg-amber-600 animate-pulse"></span>
                        <h3 className="text-sm font-bold text-amber-950 uppercase tracking-wide leading-snug">
                          {requiereAtencionTecnica
                            ? atencionTecnicaYaCompletada
                              ? esTramiteIdiomas
                                ? "Centro de Idiomas / Subdirección Académica: Dictamen Técnico Registrado"
                                : `${fichaNormativaExpediente.organoInstructorLey30512}: Evaluación Académica Registrada`
                              : !estaEnAreaTecnica
                                ? "Evaluación Académica Pendiente — Remitir a Subdirección Académica"
                                : !esTramiteIdiomas
                                  ? `${fichaNormativaExpediente.organoInstructorLey30512} — Calificación y Evaluación Académica (${fichaNormativaExpediente.baseLegalEspecifica})`
                                  : estaEnSubdireccionAcademica && !hayDocenteEspecialistaAsignado
                                    ? "Subdirección Académica (SDA) — Enviar al Área de Centro de Idiomas"
                                    : !hayDocenteEspecialistaAsignado
                                      ? "Área Centro de Idiomas — Coordinador: Derivar / Asignar a Docente Especialista"
                                      : "Área Centro de Idiomas — Evaluación Técnica por Docente Especialista"
                            : "Expediente en Calificación y Revisión"}
                        </h3>
                      </div>
                      <p className="text-xs text-amber-900 leading-relaxed">
                        {requiereAtencionTecnica
                          ? atencionTecnicaYaCompletada
                            ? !esTramiteIdiomas
                              ? `✓ La evaluación académica y verificación de requisitos fue registrada en ${fichaNormativaExpediente.organoInstructorLey30512}. Proceda a elevar el expediente a Despacho de Dirección General mediante 'Enviar a Firma' para la emisión de: ${fichaNormativaExpediente.actoSalida}.`
                              : esDocenteEspecialista
                                ? "✓ El dictamen de atención técnica fue registrado. El expediente queda a disposición del Coordinador del Centro de Idiomas o Subdirección Académica para elevarlo a Dirección General."
                                : "✓ El dictamen de atención técnica fue registrado por el Docente Especialista. Proceda a elevar el expediente a Despacho de Dirección mediante 'Enviar a Firma'."
                            : !estaEnAreaTecnica
                              ? `El procedimiento requiere evaluación técnica obligatoria. Derive el expediente a ${resolverNombreArea(areaResponsableTecnicaId)}.`
                              : !esTramiteIdiomas
                                ? `Expediente recepcionado en ${fichaNormativaExpediente.organoInstructorLey30512}. Este procedimiento académico (${tupaResumen?.codigo || "TUPA 2026"}) NO requiere derivación al Centro de Idiomas: verifique el cumplimiento de los requisitos documentales y curriculares (${fichaNormativaExpediente.baseLegalEspecifica}), registre la Evaluación Académica y eleve el expediente a Dirección General para la emisión de: ${fichaNormativaExpediente.actoSalida}.`
                                : estaEnSubdireccionAcademica && !hayDocenteEspecialistaAsignado
                                  ? "El expediente fue recepcionado en Subdirección Académica. Envíe el documento al Área de Centro de Idiomas para que el Coordinador del Centro de Idiomas lo recepcione y lo derive al Docente Especialista Evaluador."
                                  : !hayDocenteEspecialistaAsignado
                                    ? esCoordinadorIdiomas
                                      ? "Expediente recepcionado en el Área de Centro de Idiomas. Como Coordinador del Centro de Idiomas, atienda y derive/asigne el trámite al Docente Especialista del idioma (Inglés / Portugués) para la evaluación."
                                      : "Expediente en el Área de Centro de Idiomas. Pendiente de que el Coordinador del Centro de Idiomas lo derive/asigne al Docente Especialista Evaluador."
                                    : esDocenteEspecialista
                                      ? `Docente Especialista asignado (${asignacionActiva?.nombreCompleto || "asignado"}). Evalúe al estudiante y registre el Dictamen Técnico o emita el Memorándum de Inasistencia (NSP).`
                                      : `Expediente asignado al Docente Especialista ${asignacionActiva?.nombreCompleto || "del Centro de Idiomas"} para la evaluación del estudiante y emisión del Dictamen Técnico o Memorándum NSP.`
                          : "El expediente se encuentra en revisión. Una vez evaluado, remítalo a despacho mediante 'Enviar a Firma' para su resolución."}
                      </p>
                    </div>
                    {puedeOperar && (
                      <div className="shrink-0 flex flex-wrap items-center justify-start lg:justify-end gap-2.5 pt-3 lg:pt-0 border-t lg:border-t-0 border-amber-200/70">
                        {evaluacionAcademicaPendiente && !estaEnAreaTecnica && (
                          <button
                            type="button"
                            disabled={!puedeDerivar}
                            onClick={puedeDerivar ? () => setModal("derivacion") : undefined}
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <span>🚀</span>
                            <span>Derivar a SDA (Subdirección Académica)</span>
                          </button>
                        )}
                        {esTramiteIdiomas &&
                          evaluacionAcademicaPendiente &&
                          estaEnSubdireccionAcademica &&
                          !hayDocenteEspecialistaAsignado && (
                          <button
                            type="button"
                            disabled={!puedeDerivar}
                            onClick={puedeDerivar ? () => setModal("derivacion") : undefined}
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-blue-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <span>🚀</span>
                            <span>Enviar al Área de Centro de Idiomas</span>
                          </button>
                        )}
                        {esTramiteIdiomas &&
                          tieneFacultadAsignacion &&
                          (!requiereAtencionTecnica ||
                            (!atencionTecnicaYaCompletada && (estaEnCentroIdiomas || hayDocenteEspecialistaAsignado))) && (
                          <button
                            type="button"
                            disabled={!puedeAsignar}
                            onClick={puedeAsignar ? () => setModal("asignacion") : undefined}
                            title={!puedeAsignar ? `Custodia actual en ${nombreAreaCustodia}` : undefined}
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-800 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <span>👤</span>
                            <span>
                              {!hayDocenteEspecialistaAsignado
                                ? "Derivar / Asignar a Docente Especialista"
                                : "Reasignar Docente Especialista"}
                            </span>
                          </button>
                        )}
                        {!esTramiteIdiomas &&
                          requiereAtencionTecnica &&
                          !atencionTecnicaYaCompletada &&
                          estaEnAreaTecnica && (
                          <button
                            type="button"
                            disabled={!puedeAtender}
                            onClick={puedeAtender ? () => { setModoAtencionModal("dictamen"); setModal("atender"); } : undefined}
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <span>📝</span>
                            <span>Registrar Evaluación Académica (SDA)</span>
                          </button>
                        )}
                        {!atencionTecnicaYaCompletada && !evaluacionAcademicaPendiente && tieneRolAtencion && !bloqueadoPorAreaTecnicaParaAtender && (
                          <button
                            type="button"
                            disabled={!puedeAtender}
                            onClick={puedeAtender ? () => setModal("atender") : undefined}
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <span>📝</span>
                            <span>Registrar Evaluación Interna</span>
                          </button>
                        )}
                        {esTramiteIdiomas &&
                          requiereAtencionTecnica &&
                          !atencionTecnicaYaCompletada &&
                          estaEnAreaTecnica &&
                          hayDocenteEspecialistaAsignado &&
                          (esDocenteEspecialista || esUsuarioAsignado) && (
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              disabled={!puedeAtender}
                              onClick={puedeAtender ? () => { setModoAtencionModal("dictamen"); setModal("atender"); } : undefined}
                              title={
                                !puedeAtender
                                  ? !cumpleAsignacionAtender
                                    ? hayAsignacionActiva
                                      ? `Asignado a ${asignacionActiva?.nombreCompleto || "otro especialista"}`
                                      : "Requiere asignación formal previa"
                                    : "Sin permiso para atender en este estado"
                                  : undefined
                              }
                              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                            >
                              <span>📝</span>
                              <span>Registrar Dictamen Técnico</span>
                            </button>
                            <button
                              type="button"
                              disabled={!puedeAtender}
                              onClick={puedeAtender ? () => { setModoAtencionModal("nsp"); setModal("atender"); } : undefined}
                              title="Emitir Memorándum de Inasistencia si el alumno no se presentó a la evaluación programada"
                              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-rose-800 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                            >
                              <span>⚠️</span>
                              <span>No se presentó (NSP)</span>
                            </button>
                          </div>
                        )}
                        {(!requiereAtencionTecnica || atencionTecnicaYaCompletada) &&
                          (tieneFacultadDespacho || esCoordinadorIdiomas) &&
                          !esDocenteEspecialista && (
                          <button
                            type="button"
                            disabled={!puedeEnviarAFirma}
                            onClick={puedeEnviarAFirma ? () => setModal("enviar-a-firma") : undefined}
                            className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-violet-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-violet-800 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <span>🚀</span>
                            <span>Enviar a Firma (Dirección)</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detalleData.estadoActual === "EN_FIRMA" && (
                  <div className="rounded-2xl border border-violet-300 bg-violet-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-violet-600 animate-pulse"></span>
                        <h3 className="text-sm font-bold text-violet-950 uppercase tracking-wide">
                          Despacho de Dirección General — Pendiente de Firma Digital y Resolución
                        </h3>
                      </div>
                      <p className="text-xs text-violet-900">
                        El expediente cuenta con evaluación técnica completada y fue elevado a Dirección General para Visto Bueno (V/B), suscripción con Firma Digital DNIe y emisión del acto resolutivo oficial.
                      </p>
                    </div>
                    {puedeOperar && (
                      <div className="shrink-0 flex flex-col items-end gap-1">
                        <button
                          type="button"
                          disabled={!puedeResolverEfectivo}
                          onClick={puedeResolverEfectivo ? () => setModal("resolver") : undefined}
                          className="shrink-0 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed flex items-center gap-1.5"
                        >
                          <span>✍️</span>
                          <span>Resolver con Firma Digital</span>
                        </button>
                        {!puedeResolverEfectivo && (
                          <span className="text-[11px] text-violet-900">
                            Reservado para Dirección General (Rol DIRECTOR)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detalleData.estadoActual === "RESUELTO" && (
                  <div
                    className={`rounded-2xl border p-4 sm:p-5 flex flex-col gap-3 shadow-xs ${
                      esInasistenciaNsp
                        ? "border-rose-300 bg-rose-50/90"
                        : "border-emerald-200 bg-emerald-50/90"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${
                              esInasistenciaNsp ? "bg-rose-600" : "bg-emerald-600"
                            }`}
                          ></span>
                          <h3
                            className={`text-sm font-bold uppercase tracking-wide ${
                              esInasistenciaNsp ? "text-rose-950" : "text-emerald-950"
                            }`}
                          >
                            {esInasistenciaNsp
                              ? "Trámite Desestimado por Inasistencia a Evaluación (NSP)"
                              : "Expediente Resuelto con Firma Digital y Notificado al Solicitante"}
                          </h3>
                        </div>
                        <p className={`text-xs ${esInasistenciaNsp ? "text-rose-900" : "text-emerald-900"}`}>
                          {esInasistenciaNsp
                            ? "Se emitió el Memorándum Oficial de Inasistencia (PDF con código CVD y sello QR) tras registrarse que el solicitante no se presentó a la evaluación técnica programada, y fue notificado a su correo electrónico."
                            : "El documento oficial ha sido suscrito con firma digital por la Dirección General y notificado automáticamente a la Casilla Electrónica y al correo del solicitante."}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {puedeArchivar && (
                          <button
                            type="button"
                            onClick={() => setModal("archivar")}
                            className="shrink-0 rounded-xl bg-amber-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-900 transition shadow-xs cursor-pointer"
                          >
                            🗄️ Archivar Expediente
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {detalleData.estadoActual === "ARCHIVADO" && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-100/90 p-4 sm:p-5 shadow-xs">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-slate-600"></span>
                      <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                        Expediente Archivado Formalmente
                      </h3>
                    </div>
                    <p className="text-xs text-slate-700 mt-1">
                      Trámite cerrado en estado terminal ARCHIVADO. Custodia física formal registrada en el Archivo Institucional.
                    </p>
                  </div>
                )}

                {/* 3. RESUMEN SUPERIOR: DOS TARJETAS COMPACTAS (SOLICITANTE + TRÁMITE) */}
                <section aria-label="Resumen operativo" className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Tarjeta Solicitante */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Solicitante
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                          {solicitanteResumen?.tipoDocumento || "Persona"}
                        </span>
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          {solicitanteResumen?.nombreCompleto
                            ? formatoNombre(solicitanteResumen.nombreCompleto)
                            : "Administrado registrado"}
                        </h2>
                        <p className="text-xs text-slate-600 font-mono mt-0.5">
                          {solicitanteResumen?.tipoDocumento || "DNI"}:{" "}
                          <span className="font-semibold text-slate-800">
                            {solicitanteResumen?.documentoEnmascarado || "••••••••"}
                          </span>
                        </p>
                      </div>
                      <div className="space-y-1 text-xs text-slate-600 pt-1 border-t border-slate-100">
                        <div className="flex items-center gap-1.5 truncate">
                          <span className="text-slate-400">Correo:</span>
                          <span className="text-slate-800 font-medium truncate">
                            {solicitanteResumen?.correo || "No registrado"}
                          </span>
                        </div>
                        {solicitanteResumen?.telefono && (
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-400">Teléfono:</span>
                            <span className="text-slate-800 font-medium">{solicitanteResumen.telefono}</span>
                          </div>
                        )}
                      </div>
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => setVerDatosSolicitante(true)}
                        className="inline-flex items-center text-xs font-semibold text-blue-800 hover:text-blue-900 underline focus-visible:outline-2 focus-visible:outline-blue-700"
                      >
                        Ver datos completos
                      </button>
                    </div>
                  </div>

                  {/* Tarjeta Trámite TUPA */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Trámite solicitado
                        </span>
                        {tupaResumen?.codigo && (
                          <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
                            TUPA {tupaResumen.codigo}
                          </span>
                        )}
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-slate-900 line-clamp-2">
                          {tupaResumen?.denominacion || detalleData.asunto || "Trámite General"}
                        </h2>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {humanizarClasificacion(tupaResumen?.clasificacion)}
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                        <div>
                          <span className="text-slate-400 block text-[11px]">Plazo de ley:</span>
                          <span className="font-semibold text-slate-800">
                            {tupaResumen?.plazoDias ? `${tupaResumen.plazoDias} días hábiles` : "30 días hábiles"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Costo:</span>
                          <span className="font-semibold text-slate-800">
                            {tupaResumen?.costo && tupaResumen.costo > 0
                              ? `S/ ${tupaResumen.costo.toFixed(2)}`
                              : "Gratuito"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </RutaDocEstado>

      {/* BLOQUE PRINCIPAL SI EL DETALLE ESTÁ CARGADO */}
      {isSuccess && detalleData && (
        <>
          {/* MODO FALLBACK (LEGACY COMPATIBILITY) */}
          {debeUsarFallback ? (
            <>
              {/* Contexto TUPA Legacy */}
              <section aria-label="Contexto TUPA">
                <h2>Contexto TUPA</h2>
                <RutaDocEstado pendiente={tupaLegacy.isPending} error={tupaLegacy.error} reintentar={() => { void tupaLegacy.refetch(); }}>
                  {tupaLegacy.data && (tupaLegacy.data.tupa === null
                    ? <p>Expediente sin procedimiento TUPA vinculado</p>
                    : <RutaDocTupa datos={tupaLegacy.data.tupa} />)}
                </RutaDocEstado>
              </section>

              {/* Acciones del expediente Legacy */}
              <section aria-label="Acciones del expediente" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <h2 className="text-lg font-bold">Acciones del expediente</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  {accionesDisponibles.map((accion, indice) => (
                    <div key={accion.nombre}>
                      <button
                        type="button"
                        disabled={!accion.habilitado}
                        aria-describedby={`${disponibilidadId}-${indice}`}
                        onClick={accion.habilitado ? () => setModal(accion.tipo) : undefined}
                        className={`rounded-lg border px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 ${
                          accion.habilitado
                            ? "border-blue-800 bg-blue-800 text-white hover:bg-blue-900 focus-visible:outline-blue-700"
                            : "border-slate-300 bg-slate-100 text-slate-500 disabled:cursor-not-allowed"
                        }`}
                      >
                        {accion.nombre}
                      </button>
                      <p id={`${disponibilidadId}-${indice}`} className="mt-2 text-sm text-slate-600">
                        {accion.ayuda}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Clasificación CCD Legacy */}
              <section aria-label="Clasificación CCD" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <h2 className="text-lg font-bold">Clasificación CCD</h2>
                <p className="mt-2 text-sm text-slate-600">La consulta de clasificación documental no está disponible por el momento.</p>
              </section>

              {/* Versiones documentales Legacy */}
              <section aria-label="Versiones documentales" className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <h2 className="text-lg font-bold">Versiones documentales</h2>
                <p className="mt-2 text-sm text-slate-600">La consulta del historial de versiones documentales no está disponible por el momento.</p>
              </section>

              {/* Trazabilidad Legacy */}
              <section aria-label="Trazabilidad">
                <h2>Trazabilidad</h2>
                <RutaDocEstado pendiente={timelineQuery.isPending} error={timelineQuery.error} reintentar={() => { void timelineQuery.refetch(); }}>
                  {timelineQuery.data && <RutaDocTimeline datos={timelineQuery.data} />}
                </RutaDocEstado>
              </section>

              {/* Foliación Legacy */}
              <section aria-label="Foliación">
                <h2>Foliación</h2>
                <RutaDocEstado pendiente={foliacionDetallada.isPending} error={foliacionDetallada.error} reintentar={() => { void foliacionDetallada.refetch(); }}>
                  {foliacionDetallada.data && <RutaDocFoliacion datos={foliacionDetallada.data} />}
                </RutaDocEstado>
              </section>

              {/* SLA Legacy */}
              <section aria-label="SLA" role="region">
                <h2>SLA</h2>
                <RutaDocEstado pendiente={slaLegacy.isPending} error={slaLegacy.error} reintentar={() => { void slaLegacy.refetch(); }}>
                  {slaLegacy.data && <RutaDocSla datos={slaLegacy.data} />}
                </RutaDocEstado>
              </section>
            </>
          ) : (
            /* MODO MODERNO OPERACIONAL */
            <>
              {/* FICHA DE JERARQUÍA NORMATIVA E INSTITUCIONAL (LEY 30512 · D.S. 010-2017 · RVM 103-2022 CBC I) */}
              {detalleData && (
                <section
                  aria-label="Jerarquía normativa e institucional del procedimiento"
                  className="rounded-2xl border border-indigo-200 bg-white p-5 sm:p-6 shadow-xs space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-base" aria-hidden="true">🏛️</span>
                        <h2 className="text-sm sm:text-base font-bold text-indigo-950 uppercase tracking-wide">
                          Jerarquía Normativa e Institucional (Ley N.° 30512 · D.S. N.° 010-2017 · RVM N.° 103-2022)
                        </h2>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Articulación del procedimiento con los Instrumentos de Gestión (Art. 137 D.S. 011-2012-ED y CBC I) y el Régimen Académico
                      </p>
                    </div>
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-900 border border-indigo-200">
                      {fichaNormativaExpediente.macroprocesoNombre}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Nivel 1 · Instrumento Rector (CBC I)
                      </span>
                      <p className="font-bold text-slate-900">
                        {fichaNormativaExpediente.instrumentoRector}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Nivel 2 · Órgano Instructor (Art. 29 Ley 30512)
                      </span>
                      <p className="font-bold text-slate-900">
                        {fichaNormativaExpediente.organoInstructorLey30512}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Nivel 3 · Base Legal Específica
                      </span>
                      <p className="font-semibold text-slate-800">
                        {fichaNormativaExpediente.baseLegalEspecifica}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                        Acto Resolutivo / Producto Oficial
                      </span>
                      <p className="font-bold text-emerald-950">
                        {fichaNormativaExpediente.actoSalida}
                      </p>
                    </div>
                  </div>

                  {fichaNormativaExpediente.reglaEspecialNormativa && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
                      <strong>⚖️ Regla Normativa Especial (D.S. N.° 010-2017-MINEDU):</strong>{" "}
                      {fichaNormativaExpediente.reglaEspecialNormativa}
                    </div>
                  )}
                </section>
              )}

              {/* RECORRIDO Y PASOS DEL TRÁMITE INSTITUCIONAL */}
              {detalleData && (
                <RecorridoTramiteStepper
                  estadoActual={detalleData.estadoActual}
                  tieneCostoTupa={Boolean(tupaResumen && tupaResumen.costo && tupaResumen.costo > 0)}
                  pagoConfirmado={Boolean(ordenPago && ordenPago.estado === "CONFIRMADO")}
                  areaActualNombre={nombreAreaCustodia}
                  especialistaAsignado={asignacionActiva?.nombreCompleto || null}
                  esInasistenciaNsp={esInasistenciaNsp}
                  codigoProcedimiento={tupaResumen?.codigo || null}
                  denominacionProcedimiento={tupaResumen?.denominacion || detalleData.asunto || null}
                  unidadResponsableNombre={tupaResumen?.unidadResponsableNombre || null}
                />
              )}

              {/* 4. DOCUMENTOS ADJUNTOS */}
              <section aria-label="Documentos adjuntos" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-lg font-bold text-slate-900">Documentos adjuntos</h2>
                    <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                      {documentosAdjuntos.length} {documentosAdjuntos.length === 1 ? 'documento' : 'documentos'}
                    </span>
                  </div>
                </div>

                {errorDoc && (
                  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 flex items-center justify-between">
                    <span>{errorDoc}</span>
                    <button
                      type="button"
                      onClick={() => setErrorDoc(null)}
                      className="text-xs font-semibold text-red-900 underline ml-2"
                    >
                      Cerrar
                    </button>
                  </div>
                )}

                {documentosAdjuntos.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                    No se han registrado documentos adjuntos en este expediente.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {documentosAdjuntos.map((doc) => (
                      <li key={doc.idDocumento} className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center justify-center h-8 w-8 rounded-lg bg-red-100 text-red-700 font-extrabold text-xs uppercase shrink-0" aria-hidden="true">
                              PDF
                            </span>
                            <span className="font-semibold text-slate-900 break-all text-sm">{doc.nombreArchivo}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700 font-medium">
                              {doc.tipoDocumental || 'Solicitud'}
                            </span>
                            <span>·</span>
                            <span>{formatearBytes(doc.tamanoBytes)}</span>
                            <span>·</span>
                            <span>{formatearFechaLarga(doc.creadoEn)}</span>
                            <span>·</span>
                            <span
                              className={`inline-flex items-center gap-1.5 font-semibold px-2 py-0.5 rounded text-xs ${
                                doc.foliado
                                  ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                  : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${doc.foliado ? "bg-emerald-600" : "bg-amber-500"}`}
                                aria-hidden="true"
                              />
                              {doc.foliado ? `Foliado (${doc.folios})` : "Sin foliar"}
                            </span>
                          </div>

                          {/* Integridad criptográfica verificada */}
                          <div className="flex items-center gap-2 pt-0.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              ✓ Integridad verificada
                            </span>
                            {doc.sha256 && (
                              <button
                                type="button"
                                onClick={() => toggleSha(doc.idDocumento)}
                                className="text-[11px] text-slate-500 hover:text-slate-800 underline transition"
                              >
                                {expandirShaDoc[doc.idDocumento] ? "Ocultar SHA-256" : "Detalles técnicos"}
                              </button>
                            )}
                          </div>

                          {expandirShaDoc[doc.idDocumento] && doc.sha256 && (
                            <div className="mt-1 rounded-lg bg-slate-50 border border-slate-200 p-2 text-[11px] font-mono text-slate-600 break-all">
                              <span className="font-bold text-slate-700">SHA-256: </span>
                              {doc.sha256}
                            </div>
                          )}
                        </div>

                        {/* Botones de acción Ver PDF y Descargar */}
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleVerPdf(doc)}
                            disabled={cargandoAccionDoc?.id === doc.idDocumento}
                            className="rounded-xl border border-blue-800 bg-white px-3.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 transition focus-visible:outline-2 focus-visible:outline-blue-700 disabled:opacity-50"
                          >
                            {cargandoAccionDoc?.id === doc.idDocumento && cargandoAccionDoc.tipo === 'preview' ? "Cargando..." : "Ver PDF"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDescargarPdf(doc)}
                            disabled={cargandoAccionDoc?.id === doc.idDocumento}
                            className="rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 transition focus-visible:outline-2 focus-visible:outline-slate-700 disabled:opacity-50"
                          >
                            {cargandoAccionDoc?.id === doc.idDocumento && cargandoAccionDoc.tipo === 'download' ? "Descargando..." : "Descargar"}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* 5. REQUISITOS TUPA Y EVIDENCIAS DE TRAMITACIÓN */}
              <section aria-label="Requisitos del procedimiento" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 uppercase tracking-wide">
                      Requisitos del Procedimiento
                    </h2>
                    <p className="text-xs text-slate-500">
                      Cumplimiento normativo, evidencias presentadas y control de homologación institucional
                    </p>
                  </div>
                  {!verRequisitos ? (
                    <button
                      type="button"
                      onClick={() => setVerRequisitos(true)}
                      className="rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition"
                    >
                      Consultar requisitos y evidencias →
                    </button>
                  ) : requisitosQuery.data ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-700">
                        {requisitosQuery.data.satisfechos} de {requisitosQuery.data.requisitosAplicables} requisitos satisfechos
                      </span>
                      <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-800">
                        {requisitosQuery.data.porcentajeCumplimiento}%
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Barra de progreso de requisitos */}
                {verRequisitos && requisitosQuery.data && (
                  <div className="space-y-1">
                    <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                      <div
                        className={`h-full transition-all duration-300 ${
                          requisitosQuery.data.cumplimientoCompleto ? "bg-emerald-600" : "bg-blue-600"
                        }`}
                        style={{ width: `${Math.min(Math.max(requisitosQuery.data.porcentajeCumplimiento, 0), 100)}%` }}
                        aria-valuenow={requisitosQuery.data.porcentajeCumplimiento}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        role="progressbar"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 text-right">
                      {requisitosQuery.data.cumplimientoCompleto
                        ? "✓ Todos los requisitos homologados satisfechos"
                        : `${requisitosQuery.data.pendientes} requisito(s) pendiente(s)`}
                    </p>
                  </div>
                )}

                {/* Lista de Requisitos */}
                {!verRequisitos ? (
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
                    <div>
                      <p className="font-semibold text-slate-800">Evaluación de requisitos normativos TUPA</p>
                      <p className="text-slate-500">Consulte el estado detallado de homologación, documentos y evidencias presentadas.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setVerRequisitos(true)}
                      className="shrink-0 rounded-xl bg-blue-800 hover:bg-blue-900 px-3.5 py-2 text-xs font-bold text-white transition shadow-xs"
                    >
                      Ver requisitos completos
                    </button>
                  </div>
                ) : requisitosQuery.isPending ? (
                  <div className="p-4 text-center text-xs text-slate-500 animate-pulse">
                    Cargando requisitos del procedimiento...
                  </div>
                ) : requisitosQuery.data?.requisitos && requisitosQuery.data.requisitos.length > 0 ? (
                  <div className="space-y-3">
                    {requisitosQuery.data.requisitos.map((req, idx) => (
                      <div
                        key={req.idRequisito || idx}
                        className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`w-2 h-2 rounded-full ${req.cumplido ? "bg-emerald-500" : "bg-amber-500"}`} />
                            <span className="text-xs font-bold text-slate-900">
                              {req.nombre}
                            </span>
                            {req.obligatorio && (
                              <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                                Obligatorio
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {/* Homologación Badge */}
                            {req.estadoHomologacion === "HOMOLOGADO" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                ✓ Oficial Homologado
                              </span>
                            ) : (
                              <span
                                title="Configuración pendiente de validación institucional — No bloquea la tramitación"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300"
                              >
                                ⚠ Configuración pendiente de validación institucional — No bloquea la tramitación
                              </span>
                            )}
                            {/* Estado Validación */}
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${
                                req.estado === "VALIDADO" || req.estado === "PRESENTADO" || req.estado === "SUBSANADO"
                                  ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                  : req.estado === "OBSERVADO"
                                    ? "bg-rose-50 text-rose-800 border border-rose-200"
                                    : "bg-slate-100 text-slate-700 border border-slate-300"
                              }`}
                            >
                              {req.estado === "VALIDADO"
                                ? "Validado"
                                : req.estado === "PRESENTADO"
                                  ? "Presentado"
                                  : req.estado === "SUBSANADO"
                                    ? "Subsanado"
                                    : req.estado === "OBSERVADO"
                                      ? "Observado"
                                      : "Pendiente"}
                            </span>
                          </div>
                        </div>

                        {req.descripcion && (
                          <p className="text-xs text-slate-600 pl-4">{req.descripcion}</p>
                        )}

                        {/* Historial de Evidencias */}
                        {req.evidencias && req.evidencias.length > 0 && (
                          <div className="pl-4 pt-1 space-y-1.5 border-t border-slate-200/60">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                              Historial de Evidencias Presentadas ({req.evidencias.length})
                            </span>
                            <div className="space-y-1">
                              {req.evidencias.map((evid, eIdx) => (
                                <div
                                  key={evid.idEvidencia || eIdx}
                                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between text-xs p-2 rounded-lg bg-white border border-slate-200 gap-1.5"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-slate-800">
                                      {evid.esSubsanacion ? `Subsanación #${eIdx + 1}` : `Evidencia Inicial #${eIdx + 1}`}
                                    </span>
                                    {evid.documento?.nombreArchivo && (
                                      <span className="text-slate-600 font-mono text-[11px]">
                                        📄 {evid.documento.nombreArchivo}
                                      </span>
                                    )}
                                    {evid.ordenPago && (
                                      <span className="text-slate-600 font-mono text-[11px]">
                                        💳 Recibo {evid.ordenPago.codigoPago} ({formatearSoles(evid.ordenPago.monto)}) - {evid.ordenPago.estado}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {evid.observacion && (
                                      <span className="text-amber-800 italic text-[11px]">
                                        "{evid.observacion}"
                                      </span>
                                    )}
                                    <span className="text-[10px] text-slate-400">
                                      {formatearFechaLarga(evid.creadoEn)}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
                    No se registran requisitos específicos asociados al procedimiento de este expediente.
                  </div>
                )}
              </section>

              {/* 5.1 SECCIÓN PAGO DEL TRÁMITE / TESORERÍA */}
              <section aria-label="Control de Pago" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 uppercase tracking-wide">
                      Pago del Trámite (Tesorería)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Control institucional de arancel TUPA y confirmación de recaudación
                    </p>
                  </div>
                  {tieneCostoTupa ? (
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                        pagoConfirmado
                          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                          : ordenPago
                            ? "bg-amber-50 text-amber-800 border-amber-200"
                            : "bg-slate-100 text-slate-700 border-slate-300"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          pagoConfirmado ? "bg-emerald-500" : ordenPago ? "bg-amber-500" : "bg-slate-400"
                        }`}
                      />
                      {pagoConfirmado
                        ? "✓ Pago Confirmado"
                        : ordenPago
                          ? `Orden: ${ordenPago.estado}`
                          : "Pendiente de Generar Orden"}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border bg-slate-50 text-slate-700 border-slate-200">
                      ✓ Trámite Gratuito
                    </span>
                  )}
                </div>

                {!tieneCostoTupa ? (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600 flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-slate-800">Trámite no sujeto a arancel</p>
                      <p className="text-slate-500 mt-0.5">
                        Este procedimiento no requiere pago institucional previo para su derivación.
                      </p>
                    </div>
                    <span className="font-mono font-bold text-slate-700 text-sm">S/ 0.00</span>
                  </div>
                ) : (
                  <div className="space-y-4 text-xs">
                    {/* Alerta de Posible Sobrepago (Fase 3) */}
                    {saldosQuery.data?.posibleSobrepago && (
                      <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-lg">⚠️</span>
                            <strong className="text-sm font-bold text-amber-900">
                              Alerta de Posible Sobrepago Detectada
                            </strong>
                          </div>
                          <p className="text-xs text-amber-800">
                            El monto total pagado (<strong>S/ {saldosQuery.data.totalPagado.toFixed(2)}</strong>) supera el arancel oficial del TUPA (<strong>S/ {saldosQuery.data.costoOficial.toFixed(2)}</strong>) por una diferencia de <strong>S/ {saldosQuery.data.diferencia.toFixed(2)}</strong>. El administrado puede solicitar una devolución formal por el excedente.
                          </p>
                        </div>
                        {saldosQuery.data?.ordenes?.some((o) => (o.saldoDevolvible ?? 0) > 0) && (
                          <button
                            type="button"
                            onClick={() => handleAbrirSolicitarDevolucion()}
                            className="shrink-0 rounded-xl bg-amber-800 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-900 transition shadow-xs"
                          >
                            ↩️ Solicitar Devolución
                          </button>
                        )}
                      </div>
                    )}

                    {/* Resumen Financiero Consolidado */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <div>
                        <span className="text-slate-500 block">Arancel TUPA:</span>
                        <span className="font-mono text-base font-extrabold text-blue-900">
                          S/ {tupaResumen?.costo.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Total Pagado:</span>
                        <span className="font-mono font-bold text-slate-800 text-base">
                          S/ {(saldosQuery.data?.totalPagado ?? (ordenPago?.estado === "CONFIRMADO" ? ordenPago.monto : 0)).toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Estado General Pago:</span>
                        <span className={`inline-block font-bold mt-0.5 ${pagoConfirmado ? "text-emerald-700" : "text-amber-700"}`}>
                          {pagoConfirmado ? "✓ Pago Confirmado" : ordenPago ? ordenPago.estado : "Sin Orden"}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Saldo Devolvible Disponible:</span>
                        <span className="font-mono font-bold text-teal-800 text-base">
                          S/ {(saldosQuery.data?.ordenes?.reduce((acc, o) => acc + (o.saldoDevolvible ?? 0), 0) ?? (ordenPago?.estado === "CONFIRMADO" ? ordenPago.monto : 0)).toFixed(2)}
                        </span>
                      </div>
                    </div>

                    {/* Listado de Órdenes de Cobro (Principal y Adicionales) */}
                    {saldosQuery.data?.ordenes && saldosQuery.data.ordenes.length > 0 ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h3 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                            Órdenes de Pago del Expediente
                          </h3>
                          {pagoConfirmado && (
                            <button
                              type="button"
                              onClick={handleAbrirPagoAdicionalDirecto}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition shadow-2xs"
                            >
                              + Registrar Pago Adicional
                            </button>
                          )}
                        </div>
                        <div className="space-y-2">
                          {saldosQuery.data.ordenes.map((ord) => (
                            <div
                              key={ord.ordenPagoId}
                              className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 rounded-xl border ${
                                ord.estado === "CONFIRMADO"
                                  ? "bg-emerald-50/70 border-emerald-200"
                                  : "bg-amber-50/70 border-amber-200"
                              }`}
                            >
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-slate-900">
                                    {ord.codigoPago}
                                  </span>
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      ord.tipoOrden === "ADICIONAL"
                                        ? "bg-amber-100 text-amber-800 border border-amber-300"
                                        : "bg-slate-100 text-slate-700"
                                    }`}
                                  >
                                    {ord.tipoOrden}
                                  </span>
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      ord.estado === "CONFIRMADO"
                                        ? "bg-emerald-100 text-emerald-800"
                                        : "bg-amber-100 text-amber-800"
                                    }`}
                                  >
                                    {ord.estado}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-600 font-mono">
                                  Monto: <strong>{formatearSoles(ord.monto)}</strong>
                                  {ord.codigoRecibo ? ` · Recibo: ${ord.codigoRecibo}` : ""}
                                  {ord.fechaPago ? ` · Fecha: ${formatearFechaLarga(ord.fechaPago)}` : ""}
                                </p>
                                {ord.estado === "CONFIRMADO" && (
                                  <p className="text-[11px] text-teal-800">
                                    Saldo devolvible de esta orden: <strong>{formatearSoles(ord.saldoDevolvible)}</strong>
                                  </p>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {ord.estado === "CONFIRMADO" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (ordenPago && ordenPago.ordenPagoId === ord.ordenPagoId) {
                                        setModalReciboDetalle(ordenPago);
                                      } else {
                                        setModalReciboDetalle({
                                          ordenPagoId: ord.ordenPagoId,
                                          codigoPago: ord.codigoPago,
                                          expedienteId: detalleData.idExpediente,
                                          codigoExpediente: detalleData.cut,
                                          solicitanteId: detalleData.solicitanteId || "",
                                          solicitanteNombre: solicitanteResumen?.nombreCompleto || ordenPago?.solicitanteNombre || "Administrado",
                                          documentoEnmascarado: solicitanteResumen?.documentoEnmascarado || ordenPago?.documentoEnmascarado || "---",
                                          concepto: tupaResumen?.denominacion || ordenPago?.concepto || "Derecho de tramitación TUPA",
                                          codigoTupa: tupaResumen?.codigo || ordenPago?.codigoTupa || null,
                                          monto: ord.monto,
                                          moneda: "S/.",
                                          estado: ord.estado,
                                          tipoOrden: ord.tipoOrden,
                                          metodoPago: ordenPago?.metodoPago ?? "EFECTIVO",
                                          referenciaOperacion: null,
                                          montoRecibido: null,
                                          vuelto: null,
                                          codigoRecibo: ord.codigoRecibo,
                                          fechaCreacion: ord.fechaPago || detalleData.fechaRadicacion,
                                          fechaVencimiento: ord.fechaPago || detalleData.fechaRadicacion,
                                          fechaPago: ord.fechaPago,
                                          tesoreroId: null,
                                          tesoreroNombre: ordenPago?.tesoreroNombre || "Tesorería — IESTP Suiza",
                                          motivoRechazo: null,
                                        });
                                      }
                                    }}
                                    className="rounded-xl border border-emerald-700 bg-white px-3 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 transition shadow-xs"
                                  >
                                    Ver Recibo
                                  </button>
                                )}
                                {ord.estado === "CONFIRMADO" && ord.saldoDevolvible > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleAbrirSolicitarDevolucion(ord.ordenPagoId)}
                                    className="rounded-xl border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-100 transition shadow-xs"
                                  >
                                    ↩️ Devolución
                                  </button>
                                )}
                                {ord.estado === "PENDIENTE" && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void navigator.clipboard.writeText(ord.codigoPago);
                                        setCopiadoId(`pago-${ord.ordenPagoId}`);
                                        setTimeout(() => setCopiadoId(null), 2000);
                                      }}
                                      className="rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-50 transition"
                                    >
                                      {copiadoId === `pago-${ord.ordenPagoId}` ? "✓ Copiado" : "Copiar código"}
                                    </button>
                                    {(usuario?.rol === "TESORERIA" || usuario?.rol === "ADMINISTRADOR") && (
                                      <Link
                                        to="/tesoreria"
                                        className="rounded-xl bg-blue-800 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-blue-900 transition"
                                      >
                                        Ir a Cobrar →
                                      </Link>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : !ordenPago ? (
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 rounded-xl bg-amber-50/60 border border-amber-200">
                        <div>
                          <p className="font-semibold text-amber-900">
                            Se requiere generar la orden de pago oficial
                          </p>
                          <p className="text-amber-700 mt-0.5">
                            El administrado debe contar con su código de orden para abonar en caja o Yape.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={generandoOrden}
                          onClick={() => void handleGenerarOrdenPago()}
                          className="shrink-0 rounded-xl bg-blue-800 px-4 py-2 text-xs font-bold text-white hover:bg-blue-900 transition shadow-xs disabled:opacity-50"
                        >
                          {generandoOrden ? "Generando..." : "Generar orden de pago"}
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200">
                        <div className="space-y-0.5">
                          <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                            ✓ Pago verificado y liberado por Tesorería
                          </p>
                          <p className="text-emerald-800 font-mono text-[11px]">
                            Recibo: <strong>{ordenPago.codigoRecibo || "REC-2026-OFICIAL"}</strong> · Medio:{" "}
                            {ordenPago.metodoPago === "EFECTIVO"
                              ? "Efectivo"
                              : ordenPago.metodoPago === "YAPE"
                                ? "Yape Asistido"
                                : "QR Automático (Sandbox)"}
                            {ordenPago.fechaPago ? ` · Fecha: ${formatearFechaLarga(ordenPago.fechaPago)}` : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setModalReciboDetalle(ordenPago)}
                            className="shrink-0 rounded-xl border border-emerald-700 bg-white px-3.5 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 transition shadow-xs"
                          >
                            Ver Recibo Oficial
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAbrirSolicitarDevolucion(ordenPago.ordenPagoId)}
                            className="shrink-0 rounded-xl border border-teal-700 bg-teal-50 px-3.5 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100 transition shadow-xs"
                          >
                            ↩️ Solicitar Devolución
                          </button>
                          <button
                            type="button"
                            onClick={handleAbrirPagoAdicionalDirecto}
                            className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 transition shadow-xs"
                          >
                            + Registrar Pago Adicional
                          </button>
                          {!consultarPagoBajoDemanda && (
                            <button
                              type="button"
                              onClick={() => setConsultarPagoBajoDemanda(true)}
                              className="shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition shadow-xs"
                            >
                              Ver Detalle de Saldos y DEV
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Sección de Solicitudes de Devolución (DEV) */}
                    {devolucionesQuery.data?.items && devolucionesQuery.data.items.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-slate-200 space-y-2">
                        <div className="flex items-center justify-between">
                          <h3 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                            <span>↩️</span> Solicitudes de Devolución de Pago (DEV)
                          </h3>
                          <span className="text-[11px] text-slate-500 font-mono">
                            {devolucionesQuery.data.items.length} solicitud(es)
                          </span>
                        </div>
                        <div className="space-y-2">
                          {devolucionesQuery.data.items.map((dev) => (
                            <div
                              key={dev.solicitudDevolucionId}
                              className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/80 space-y-2"
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-purple-900 text-sm">
                                    {dev.codigoDev}
                                  </span>
                                  <span className="inline-block rounded bg-amber-100 text-amber-900 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase">
                                    {dev.causal}
                                  </span>
                                  <span className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${badgeEstadoDevolucion(dev.estado)}`}>
                                    {dev.estado}
                                  </span>
                                </div>
                                <div className="text-right text-xs">
                                  <span className="text-slate-500">Monto: </span>
                                  <strong className="font-mono text-slate-900">
                                    S/ {dev.montoSolicitado.toFixed(2)}
                                  </strong>
                                  {dev.montoAutorizado !== null && (
                                    <span className="text-emerald-700 font-bold ml-2">
                                      (Aut: S/ {dev.montoAutorizado.toFixed(2)})
                                    </span>
                                  )}
                                </div>
                              </div>

                              <p className="text-slate-700 text-xs">
                                <strong>Motivo: </strong> {dev.motivo}
                              </p>

                              {dev.motivoObservacion && (
                                <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-orange-900 text-xs">
                                  <strong>Observación de Mesa de Partes: </strong> {dev.motivoObservacion}
                                </div>
                              )}

                              {dev.motivoRechazo && (
                                <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs">
                                  <strong>Motivo de Rechazo: </strong> {dev.motivoRechazo}
                                </div>
                              )}

                              {dev.constanciaDevolucionCodigo && (
                                <div className="p-2 rounded-lg bg-teal-50 border border-teal-200 text-teal-950 font-mono text-xs flex items-center justify-between">
                                  <span>✓ Constancia de Devolución Oficial: <strong>{dev.constanciaDevolucionCodigo}</strong></span>
                                  <span className="text-[11px] font-sans font-semibold text-teal-800">
                                    Medio: {dev.metodoDevolucion}
                                  </span>
                                </div>
                              )}

                              {/* Acciones por rol en la Devolución */}
                              <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-200">
                                {dev.estado === "OBSERVADA" && (esTitular || rolSubsanacionInstitucional) && (
                                  <button
                                    type="button"
                                    onClick={() => handleAbrirSubsanarDev(dev)}
                                    className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-800 shadow-xs"
                                  >
                                    Subsanar Observación
                                  </button>
                                )}

                                {puedeGestionarDevoluciones && (
                                  <>
                                    {dev.estado === "SOLICITADA" && (
                                      <button
                                        type="button"
                                        onClick={() => void handleIniciarRevisionDev(dev.solicitudDevolucionId)}
                                        className="rounded-lg border border-blue-600 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                                      >
                                        Iniciar Revisión
                                      </button>
                                    )}
                                    {["SOLICITADA", "EN_REVISION", "OBSERVADA", "SUBSANADA"].includes(dev.estado) && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => handleAbrirAprobarDev(dev)}
                                          className="rounded-lg bg-purple-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-purple-800 shadow-xs"
                                        >
                                          Aprobar Devolución
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleAbrirObservarDev(dev)}
                                          className="rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-900 hover:bg-orange-100"
                                        >
                                          Observar
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleAbrirRechazarDev(dev)}
                                          className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                                        >
                                          Rechazar
                                        </button>
                                      </>
                                    )}
                                  </>
                                )}

                                {dev.estado === "PENDIENTE_TESORERIA" && tieneCapacidadTesoreria && (
                                  <Link
                                    to="/tesoreria"
                                    className="rounded-lg bg-teal-800 px-3 py-1 text-xs font-bold text-white hover:bg-teal-900 shadow-xs"
                                  >
                                    Ir a Tesorería para Desembolsar →
                                  </Link>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {errorOrden && (
                      <p className="text-xs text-rose-700 bg-rose-50 p-2 rounded-lg border border-rose-200">
                        {errorOrden}
                      </p>
                    )}
                  </div>
                )}
              </section>

              {/* 6. ACCIONES DEL EXPEDIENTE (FSM STRICT) */}
              <section aria-label="Acciones del expediente" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-2">
                  <h2 className="text-base font-bold text-slate-900">Acciones del expediente</h2>
                  <p className="text-xs text-slate-500">
                    Operaciones válidas según el estado actual del expediente y permisos del usuario
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {accionesDisponibles.map((accion, indice) => (
                    <div key={accion.nombre} className="flex flex-col justify-between p-3.5 rounded-xl border border-slate-100 bg-slate-50 space-y-2">
                      <div>
                        <button
                          type="button"
                          disabled={!accion.habilitado}
                          aria-describedby={`${disponibilidadId}-${indice}`}
                          onClick={accion.habilitado ? () => setModal(accion.tipo) : undefined}
                          className={`w-full rounded-xl border px-4 py-2.5 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 ${
                            accion.habilitado
                              ? accion.clase
                              : "border-slate-200 bg-slate-200 text-slate-400 cursor-not-allowed"
                          }`}
                        >
                          {accion.nombre}
                        </button>
                      </div>
                      <p id={`${disponibilidadId}-${indice}`} className="text-xs text-slate-600 leading-snug">
                        {accion.ayuda}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* 7. PLAZO DEL TRÁMITE (SLA) */}
              <section aria-label="SLA" role="region" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h2 className="text-base font-bold text-slate-900 uppercase tracking-wide">
                    Plazo del trámite
                  </h2>
                  {slaResumen && (
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-bold ${
                        slaResumen.estado === "VERDE"
                          ? "bg-emerald-100 text-emerald-800"
                          : slaResumen.estado === "AMARILLO"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          slaResumen.estado === "VERDE"
                            ? "bg-emerald-600"
                            : slaResumen.estado === "AMARILLO"
                            ? "bg-amber-600"
                            : "bg-red-600"
                        }`}
                      />
                      {slaResumen.estado === "VERDE"
                        ? "En plazo"
                        : slaResumen.estado === "AMARILLO"
                        ? "Por vencer"
                        : "Vencido"}
                    </span>
                  )}
                </div>

                {slaResumen ? (
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-sm">
                      <div className="text-slate-800 font-semibold">
                        {slaResumen.diasHabilesRestantes} días hábiles restantes
                      </div>
                      <div className="text-xs text-slate-500">
                        Fecha límite: <span className="font-semibold text-slate-800">{formatearFechaCorta(slaResumen.fechaLimite)}</span>
                      </div>
                    </div>

                    {/* Barra visual de progreso */}
                    <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                      <div
                        className={`h-full transition-all duration-300 ${
                          slaResumen.estado === "VERDE"
                            ? "bg-emerald-600"
                            : slaResumen.estado === "AMARILLO"
                            ? "bg-amber-500"
                            : "bg-red-600"
                        }`}
                        style={{ width: `${Math.min(Math.max(slaResumen.porcentaje, 0), 100)}%` }}
                        aria-valuenow={slaResumen.porcentaje}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        role="progressbar"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">Expediente sin plazo de SLA configurado</p>
                )}
              </section>

              {/* 8. INFORMACIÓN ADICIONAL Y SEGUIMIENTO (ACORDEONES) */}
              <section aria-label="Información adicional" className="space-y-3">
                <div className="border-b border-slate-200 pb-1">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Información adicional y seguimiento
                  </h2>
                </div>

                {/* Acordeón Foliación */}
                <details className="group rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                  <summary className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 transition list-none font-semibold text-sm text-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                      <span>Foliación</span>
                      <span className="text-xs font-normal text-slate-500">
                        · {cantidadDocs} documento(s) presentado(s), {foliosAsignados} folios asignados
                      </span>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2 py-0.5 rounded ${
                        esFoliadoCompleto ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {esFoliadoCompleto ? "Foliado" : "Pendiente de foliación"}
                    </span>
                  </summary>
                  <div className="p-4 border-t border-slate-100 bg-slate-50 text-sm space-y-3">
                    <p className="text-slate-700">
                      Estado actual: <span className="font-semibold">{cantidadDocs} documento(s) presentado(s), {foliosAsignados} folios asignados.</span>
                    </p>
                    <div>
                      {!verFoliacionDetallada ? (
                        <button
                          type="button"
                          onClick={() => setVerFoliacionDetallada(true)}
                          className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-50 transition"
                        >
                          Ver desglose detallado de documentos y folios
                        </button>
                      ) : (
                        <div className="space-y-3">
                          <button
                            type="button"
                            onClick={() => setVerFoliacionDetallada(false)}
                            className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                          >
                            Ocultar desglose detallado
                          </button>
                          <RutaDocEstado pendiente={foliacionDetallada.isPending} error={foliacionDetallada.error} reintentar={() => { void foliacionDetallada.refetch(); }}>
                            {foliacionDetallada.data && <RutaDocFoliacion datos={foliacionDetallada.data} />}
                          </RutaDocEstado>
                        </div>
                      )}
                    </div>
                  </div>
                </details>

                {/* Acordeón Trazabilidad */}
                <details
                  className="group rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs"
                  onToggle={(event) => {
                    if (event.currentTarget.open) setVerTrazabilidad(true);
                  }}
                >
                  <summary className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 transition list-none font-semibold text-sm text-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                      <span>Trazabilidad</span>
                      <span className="text-xs font-normal text-slate-500">· Historial del expediente</span>
                    </div>
                  </summary>
                  <div className="p-4 border-t border-slate-100 bg-slate-50 space-y-3">
                    {!verTrazabilidad ? (
                      <button
                        type="button"
                        onClick={() => setVerTrazabilidad(true)}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                      >
                        Cargar trazabilidad completa
                      </button>
                    ) : (
                      <RutaDocEstado pendiente={timelineQuery.isPending} error={timelineQuery.error} reintentar={() => { void timelineQuery.refetch(); }}>
                        {timelineQuery.data && <RutaDocTimeline datos={timelineQuery.data} />}
                      </RutaDocEstado>
                    )}
                  </div>
                </details>

                {/* Acordeón Clasificación CCD */}
                <details className="group rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                  <summary className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 transition list-none font-semibold text-sm text-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                      <span>Clasificación documental (CCD)</span>
                    </div>
                    <span className="text-xs text-slate-400">No disponible</span>
                  </summary>
                  <div className="p-4 border-t border-slate-100 bg-slate-50 text-xs text-slate-600">
                    La consulta de clasificación documental no está disponible por el momento.
                  </div>
                </details>

                {/* Acordeón Versiones documentales */}
                <details className="group rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                  <summary className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 transition list-none font-semibold text-sm text-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                      <span>Versiones documentales</span>
                    </div>
                    <span className="text-xs text-slate-400">No disponible</span>
                  </summary>
                  <div className="p-4 border-t border-slate-100 bg-slate-50 text-xs text-slate-600">
                    La consulta del historial de versiones documentales no está disponible por el momento.
                  </div>
                </details>

                {/* Acordeón Información técnica y auditoría */}
                <details className="group rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                  <summary className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 transition list-none font-semibold text-sm text-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                      <span>Información técnica y auditoría</span>
                    </div>
                    <span className="text-xs font-mono text-slate-400">UUID & metadata</span>
                  </summary>
                  <div className="p-4 border-t border-slate-100 bg-slate-50 text-xs text-slate-700 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                        <span className="text-slate-400 block text-[11px]">UUID Expediente:</span>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="font-mono text-xs break-all text-slate-800">{detalleData.idExpediente}</span>
                          <button
                            type="button"
                            onClick={() => copiarTexto(detalleData.idExpediente, "exp")}
                            className="text-xs text-blue-800 underline hover:text-blue-900 shrink-0"
                          >
                            {copiadoId === "exp" ? "Copiado" : "Copiar"}
                          </button>
                        </div>
                      </div>

                      {detalleData.solicitanteId && (
                        <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                          <span className="text-slate-400 block text-[11px]">UUID Solicitante:</span>
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <span className="font-mono text-xs break-all text-slate-800">{detalleData.solicitanteId}</span>
                            <button
                              type="button"
                              onClick={() => copiarTexto(detalleData.solicitanteId!, "sol")}
                              className="text-xs text-blue-800 underline hover:text-blue-900 shrink-0"
                            >
                              {copiadoId === "sol" ? "Copiado" : "Copiar"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {detalleData.ultimoMovimiento && (
                      <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                        <span className="text-slate-400 block text-[11px]">Último movimiento:</span>
                        <div className="text-xs text-slate-700">
                          <span className="font-semibold">{detalleData.ultimoMovimiento.evento}</span> ·{" "}
                          <span>{detalleData.ultimoMovimiento.estadoNuevo}</span> ·{" "}
                          <span>{formatearFechaLarga(detalleData.ultimoMovimiento.fechaHora)}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 truncate">
                          Operador ID: {detalleData.ultimoMovimiento.usuarioOperadorId} · Movimiento: {detalleData.ultimoMovimiento.idMovimiento}
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              </section>
            </>
          )}

          {/* MODALES FSM */}
          <ExpedienteActionToast notificacion={acciones.notificacion} onClose={acciones.limpiarNotificacion} />
          <DerivacionModal
            open={modal === "derivacion"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            unidades={unidadesQuery.isError
              ? { estado: "error", mensaje: "No se pudieron consultar las unidades vigentes." }
              : unidadesQuery.isSuccess
                ? { estado: "listo", datos: unidadesQuery.data }
                : { estado: "cargando" }}
            accion={acciones.derivacion}
            destinoSugeridoId={destinoSugeridoId}
            destinoSugeridoNombre={destinoSugeridoNombre}
          />
          <ObservacionModal
            open={modal === "observacion"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.observacion}
          />
          <SubsanacionModal
            open={modal === "subsanacion" && puedeSubsanar}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.subsanacion}
          />
          <AcumulacionModal
            open={modal === "acumulacion"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.acumulacion}
            busqueda={busquedaConexos}
          />
          <AtencionModal
            open={modal === "atender"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.atencion}
            esIntermediaTecnica={Boolean(resumen.data?.flujoAtencion?.requiereAtencionTecnica)}
            modoInicial={modoAtencionModal}
            esTramiteIdiomas={esTramiteIdiomas}
            organoInstructor={fichaNormativaExpediente.organoInstructorLey30512}
            baseLegal={fichaNormativaExpediente.baseLegalEspecifica}
            actoSalida={fichaNormativaExpediente.actoSalida}
          />
          <AsignacionModal
            open={modal === "asignacion"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            onAsignado={async () => {
              await queryClient.invalidateQueries({ queryKey: ["rutadoc", id] });
              await queryClient.invalidateQueries({ queryKey: ["rutadoc", "bandeja"] });
            }}
          />
          <EnviarAFirmaModal
            open={modal === "enviar-a-firma"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.enviarAFirma}
          />
          <ResolverModal
            open={modal === "resolver"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.resolver}
          />
          <ArchivadoModal
            open={modal === "archivar"}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.archivado}
          />
        </>
      )}

      {/* MODAL VER DATOS DEL SOLICITANTE */}
      {verDatosSolicitante && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="solicitante-modal-titulo"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 id="solicitante-modal-titulo" className="text-base font-bold text-slate-900">
                Datos del solicitante
              </h3>
              <button
                type="button"
                onClick={() => setVerDatosSolicitante(false)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
                aria-label="Cerrar ventana de solicitante"
              >
                ✕
              </button>
            </div>
            <div className="space-y-3 text-xs text-slate-700">
              <div>
                <span className="text-slate-400 block text-[11px]">Nombre completo:</span>
                <span className="font-bold text-sm text-slate-900">
                  {solicitanteResumen?.nombreCompleto ? formatoNombre(solicitanteResumen.nombreCompleto) : "Administrado registrado"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-slate-400 block text-[11px]">Tipo de documento:</span>
                  <span className="font-semibold text-slate-800">{solicitanteResumen?.tipoDocumento || "DNI"}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Número de documento:</span>
                  <span className="font-mono font-semibold text-slate-800">{solicitanteResumen?.numeroDocumento || "No disponible"}</span>
                </div>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Correo electrónico:</span>
                <span className="font-semibold text-slate-800">{solicitanteResumen?.correo || "No registrado"}</span>
              </div>
              {solicitanteResumen?.telefono && (
                <div>
                  <span className="text-slate-400 block text-[11px]">Teléfono de contacto:</span>
                  <span className="font-semibold text-slate-800">{solicitanteResumen.telefono}</span>
                </div>
              )}
              {solicitanteResumen?.direccion && (
                <div>
                  <span className="text-slate-400 block text-[11px]">Dirección declarada:</span>
                  <span className="font-semibold text-slate-800">{solicitanteResumen.direccion}</span>
                </div>
              )}
              {solicitanteResumen?.idPersona && (
                <div>
                  <span className="text-slate-400 block text-[11px]">ID de persona:</span>
                  <span className="font-mono text-[11px] text-slate-500 break-all">{solicitanteResumen.idPersona}</span>
                </div>
              )}
            </div>
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setVerDatosSolicitante(false)}
                className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200 transition"
              >
                Cerrar
              </button>
            </div>
          </div>
        </dialog>
      )}

      {/* VISOR MODAL DE PDF */}
      {documentoPreview && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="preview-modal-titulo"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-4xl h-[85vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2 truncate">
                <span className="font-bold text-sm text-red-600">PDF</span>
                <h3 id="preview-modal-titulo" className="font-bold text-slate-900 truncate">
                  {documentoPreview.nombreArchivo}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={documentoPreview.url}
                  download={documentoPreview.nombreArchivo}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  Descargar
                </a>
                <button
                  type="button"
                  onClick={cerrarPreviewModal}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                  aria-label="Cerrar visor PDF"
                >
                  Cerrar
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-1 relative flex flex-col items-center justify-center">
              <object
                data={documentoPreview.url}
                type="application/pdf"
                className="w-full h-full border-0 rounded"
              >
                <div className="flex flex-col items-center justify-center p-8 text-center text-slate-600 gap-3">
                  <p className="font-semibold text-slate-800">
                    El documento está disponible para su visualización y descarga.
                  </p>
                  <a
                    href={documentoPreview.url}
                    download={documentoPreview.nombreArchivo}
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-800 px-4 py-2 text-sm font-bold text-white hover:bg-blue-900 transition"
                  >
                    ⬇️ Descargar {documentoPreview.nombreArchivo}
                  </a>
                </div>
              </object>
            </div>
          </div>
        </dialog>
      )}

      {/* RECIBO OFICIAL DE TESORERÍA MODAL INSTITUCIONAL */}
      <ReciboOficialTesoreriaModal
        abierto={Boolean(modalReciboDetalle)}
        onCerrar={() => setModalReciboDetalle(null)}
        datos={modalReciboDetalle}
      />

      {/* MODAL DOBLE ADVERTENCIA: PAGO DUPLICADO / ADICIONAL */}
      {modalDobleAdvertenciaPago && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="advertencia-pago-titulo"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">⚠️</span>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                    Control Anti-Duplicados (Fase 3)
                  </span>
                  <h2 id="advertencia-pago-titulo" className="text-base font-bold text-slate-900">
                    {pasoAdvertencia === 1 ? "Nivel 1: Pago Ya Confirmado" : "Nivel 2: Confirmación de Pago Adicional"}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalDobleAdvertenciaPago(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            {pasoAdvertencia === 1 ? (
              <div className="space-y-4 text-xs">
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-2">
                  <p className="font-bold text-amber-900">
                    {modalDobleAdvertenciaPago.mensaje}
                  </p>
                  <p className="text-amber-800">
                    Este trámite ya cuenta con pago verificado en Tesorería:
                  </p>
                  <ul className="list-disc list-inside font-mono text-[11px] space-y-0.5 text-amber-950">
                    {modalDobleAdvertenciaPago.codigoRecibo && (
                      <li>Recibo emitido: <strong>{modalDobleAdvertenciaPago.codigoRecibo}</strong></li>
                    )}
                    {modalDobleAdvertenciaPago.monto !== undefined && (
                      <li>Monto pagado: <strong>S/ {modalDobleAdvertenciaPago.monto.toFixed(2)}</strong></li>
                    )}
                    {modalDobleAdvertenciaPago.totalPagado !== undefined && (
                      <li>Total acumulado: <strong>S/ {modalDobleAdvertenciaPago.totalPagado.toFixed(2)}</strong></li>
                    )}
                  </ul>
                  <p className="text-[11px] text-amber-800 pt-1">
                    Para evitar cobros accidentales o duplicados, el sistema no permite generar un pago idéntico de forma automática.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalDobleAdvertenciaPago(null)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Entendido, Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => setPasoAdvertencia(2)}
                    className="rounded-xl bg-amber-800 px-4 py-2 font-bold text-white hover:bg-amber-900 shadow-xs"
                  >
                    Deseo solicitar un Pago Adicional →
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleConfirmarPagoAdicionalSubmit} className="space-y-4 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <p className="font-bold text-slate-900">
                    Está a punto de emitir una orden de PAGO ADICIONAL
                  </p>
                  <p className="text-slate-600">
                    Debe ingresar una justificación explícita de por qué este expediente requiere un cobro complementario (por ejemplo: derechos de inspección adicional, arancel suplementario aprobado, rectificación formal).
                  </p>
                </div>

                <div>
                  <label htmlFor="motivo-pago-adicional" className="block font-bold text-slate-800 mb-1">
                    Motivo o Justificación del Pago Adicional *
                  </label>
                  <textarea
                    id="motivo-pago-adicional"
                    rows={3}
                    required
                    value={motivoPagoAdicional}
                    onChange={(e) => setMotivoPagoAdicional(e.target.value)}
                    placeholder="Ingrese la causal formal de la orden de pago adicional (mínimo 10 caracteres)..."
                    className="w-full rounded-xl border border-slate-300 p-2.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                  <span className="text-[10px] text-slate-400">
                    Caracteres ingresados: {motivoPagoAdicional.trim().length} / 10 requeridos
                  </span>
                </div>

                {errorPagoAdicional && (
                  <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                    {errorPagoAdicional}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setPasoAdvertencia(1)}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    ← Volver
                  </button>
                  <button
                    type="submit"
                    disabled={confirmandoPagoAdicional || motivoPagoAdicional.trim().length < 10}
                    className="rounded-xl bg-blue-800 px-4 py-2 font-bold text-white hover:bg-blue-900 shadow-xs disabled:opacity-50"
                  >
                    {confirmandoPagoAdicional ? "Generando..." : "Confirmar y Generar Pago Adicional"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </dialog>
      )}

      {/* MODAL: SOLICITAR DEVOLUCIÓN DE PAGO (DEV) */}
      {modalSolicitarDevAbierto && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="solicitar-dev-titulo"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-purple-700">
                  Mesa de Partes / Trámite Documental
                </span>
                <h2 id="solicitar-dev-titulo" className="text-base font-bold text-slate-900">
                  Solicitar Devolución de Pago (Ticket DEV)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalSolicitarDevAbierto(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSolicitarDevolucionSubmit} className="space-y-4 text-xs">
              {/* Selección de orden / pago a devolver */}
              {saldosQuery.data?.ordenes && saldosQuery.data.ordenes.length > 1 && (
                <div>
                  <label htmlFor="orden-devolucion-select" className="block font-bold text-slate-700 mb-1">
                    Seleccione la Orden de Pago Origen *
                  </label>
                  <select
                    id="orden-devolucion-select"
                    value={ordenParaDevolucion}
                    onChange={(e) => {
                      const selId = e.target.value;
                      setOrdenParaDevolucion(selId);
                      const target = saldosQuery.data?.ordenes.find((o) => o.ordenPagoId === selId);
                      if (target) setMontoSolicitadoDev(String(target.saldoDevolvible.toFixed(2)));
                    }}
                    className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                  >
                    {saldosQuery.data.ordenes
                      .filter((o) => o.saldoDevolvible > 0)
                      .map((o) => (
                        <option key={o.ordenPagoId} value={o.ordenPagoId}>
                          {o.codigoPago} ({o.tipoOrden}) — Pagado: S/ {o.monto.toFixed(2)} (Saldo Disp: S/ {o.saldoDevolvible.toFixed(2)})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="causal-devolucion" className="block font-bold text-slate-700 mb-1">
                  Causal de la Devolución *
                </label>
                <select
                  id="causal-devolucion"
                  value={causalDev}
                  onChange={(e) => setCausalDev(e.target.value as CausalDevolucion)}
                  className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                >
                  <option value="SOBREPAGO">SOBREPAGO (Pago por encima del arancel TUPA)</option>
                  <option value="PAGO_DUPLICADO">PAGO_DUPLICADO (Más de un pago confirmado en el trámite)</option>
                  <option value="PAGO_INDEBIDO">PAGO_INDEBIDO (Cobro erróneo o sin causa legal)</option>
                  <option value="DESISTIMIENTO">DESISTIMIENTO (Ciudadano desiste formalmente)</option>
                  <option value="TRAMITE_DENEGADO">TRAMITE_DENEGADO (Procedimiento no procedente con devolución)</option>
                  <option value="OTRO">OTRO (Causal extraordinaria debidamente sustentada)</option>
                </select>
              </div>

              <div>
                <label htmlFor="monto-solicitado-dev" className="block font-bold text-slate-700 mb-1">
                  Monto a Solicitar (S/) *
                </label>
                <input
                  id="monto-solicitado-dev"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={montoSolicitadoDev}
                  onChange={(e) => setMontoSolicitadoDev(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2 font-mono font-bold text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="motivo-devolucion" className="block font-bold text-slate-700 mb-1">
                  Sustento o Motivo de la Solicitud *
                </label>
                <textarea
                  id="motivo-devolucion"
                  rows={3}
                  required
                  value={motivoDev}
                  onChange={(e) => setMotivoDev(e.target.value)}
                  placeholder="Explique detalladamente el motivo de la devolución (mínimo 10 caracteres)..."
                  className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                />
                <span className="text-[10px] text-slate-400">
                  Caracteres ingresados: {motivoDev.trim().length} / 10 requeridos
                </span>
              </div>

              {errorSolicitudDev && (
                <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {errorSolicitudDev}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalSolicitarDevAbierto(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={procesandoSolicitudDev}
                  className="rounded-xl bg-purple-800 px-4 py-2 font-bold text-white hover:bg-purple-900 shadow-xs disabled:opacity-50"
                >
                  {procesandoSolicitudDev ? "Registrando..." : "Registrar Solicitud DEV"}
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}

      {/* MODAL: APROBAR DEVOLUCIÓN (MESA DE PARTES) */}
      {modalAprobarDevAbierto && devParaGestion && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="aprobar-dev-titulo"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-purple-700">
                  Mesa de Partes / Calificación Documental
                </span>
                <h2 id="aprobar-dev-titulo" className="text-base font-bold text-slate-900">
                  Aprobar Devolución — {devParaGestion.codigoDev}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalAprobarDevAbierto(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAprobarDevSubmit} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <p><strong>Administrado:</strong> {devParaGestion.solicitanteNombre}</p>
                <p><strong>Causal:</strong> {devParaGestion.causal}</p>
                <p><strong>Monto Solicitado:</strong> S/ {devParaGestion.montoSolicitado.toFixed(2)}</p>
                <p><strong>Motivo:</strong> {devParaGestion.motivo}</p>
              </div>

              <div>
                <label htmlFor="monto-autorizado-dev" className="block font-bold text-slate-700 mb-1">
                  Monto Autorizado a Devolver (S/) *
                </label>
                <input
                  id="monto-autorizado-dev"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={devParaGestion.montoSolicitado}
                  required
                  value={montoAutorizadoDev}
                  onChange={(e) => setMontoAutorizadoDev(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2 font-mono font-bold text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="observacion-resolucion-dev" className="block font-bold text-slate-700 mb-1">
                  Observación o Sustento de la Resolución (Opcional)
                </label>
                <textarea
                  id="observacion-resolucion-dev"
                  rows={2}
                  value={observacionResolucionDev}
                  onChange={(e) => setObservacionResolucionDev(e.target.value)}
                  placeholder="Detalles de la aprobación documental..."
                  className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                />
              </div>

              {errorAccionDev && (
                <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {errorAccionDev}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalAprobarDevAbierto(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={procesandoAccionDev}
                  className="rounded-xl bg-purple-800 px-4 py-2 font-bold text-white hover:bg-purple-900 shadow-xs disabled:opacity-50"
                >
                  {procesandoAccionDev ? "Aprobando..." : "Autorizar y Derivar a Tesorería"}
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}

      {/* MODAL: OBSERVAR DEVOLUCIÓN (MESA DE PARTES) */}
      {modalObservarDevAbierto && devParaGestion && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="observar-dev-titulo"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-orange-700">
                  Mesa de Partes / Observación Formal
                </span>
                <h2 id="observar-dev-titulo" className="text-base font-bold text-slate-900">
                  Observar Devolución — {devParaGestion.codigoDev}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalObservarDevAbierto(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleObservarDevSubmit} className="space-y-4 text-xs">
              <div>
                <label htmlFor="motivo-observacion-dev" className="block font-bold text-slate-700 mb-1">
                  Pliego de Observaciones para el Administrado *
                </label>
                <textarea
                  id="motivo-observacion-dev"
                  rows={3}
                  required
                  value={motivoObservacionDev}
                  onChange={(e) => setMotivoObservacionDev(e.target.value)}
                  placeholder="Detalle los requisitos faltantes o inconsistencias (mínimo 5 caracteres)..."
                  className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                />
              </div>

              {errorAccionDev && (
                <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {errorAccionDev}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalObservarDevAbierto(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={procesandoAccionDev}
                  className="rounded-xl bg-orange-700 px-4 py-2 font-bold text-white hover:bg-orange-800 shadow-xs disabled:opacity-50"
                >
                  {procesandoAccionDev ? "Registrando..." : "Confirmar Observación"}
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}

      {/* MODAL: RECHAZAR DEVOLUCIÓN (MESA DE PARTES) */}
      {modalRechazarDevAbierto && devParaGestion && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="rechazar-dev-titulo"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-rose-700">
                  Mesa de Partes / Denegación Formal
                </span>
                <h2 id="rechazar-dev-titulo" className="text-base font-bold text-slate-900">
                  Rechazar Devolución — {devParaGestion.codigoDev}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalRechazarDevAbierto(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleRechazarDevSubmit} className="space-y-4 text-xs">
              <div>
                <label htmlFor="motivo-rechazo-dev" className="block font-bold text-slate-700 mb-1">
                  Motivo de Rechazo *
                </label>
                <textarea
                  id="motivo-rechazo-dev"
                  rows={3}
                  required
                  value={motivoRechazoDev}
                  onChange={(e) => setMotivoRechazoDev(e.target.value)}
                  placeholder="Detalle la fundamentación jurídica/administrativa del rechazo (mínimo 5 caracteres)..."
                  className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                />
              </div>

              {errorAccionDev && (
                <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {errorAccionDev}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalRechazarDevAbierto(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={procesandoAccionDev}
                  className="rounded-xl bg-rose-700 px-4 py-2 font-bold text-white hover:bg-rose-800 shadow-xs disabled:opacity-50"
                >
                  {procesandoAccionDev ? "Rechazando..." : "Confirmar Rechazo Formal"}
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}

      {/* MODAL: SUBSANAR OBSERVACIÓN DE DEVOLUCIÓN */}
      {modalSubsanarDevAbierto && devParaGestion && (
        <dialog
          open
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 w-full h-full backdrop-blur-xs"
          aria-labelledby="subsanar-dev-titulo"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Subsanación de Devolución
                </span>
                <h2 id="subsanar-dev-titulo" className="text-base font-bold text-slate-900">
                  Subsanar Observación — {devParaGestion.codigoDev}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalSubsanarDevAbierto(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubsanarDevSubmit} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-orange-50 border border-orange-200 text-orange-950 space-y-1">
                <p className="font-bold">Observación formulada:</p>
                <p>{devParaGestion.motivoObservacion}</p>
              </div>

              <div>
                <label htmlFor="sustento-subsanacion-dev" className="block font-bold text-slate-700 mb-1">
                  Sustento o Corrección de Subsanación *
                </label>
                <textarea
                  id="sustento-subsanacion-dev"
                  rows={3}
                  required
                  value={sustentoSubsanacionDev}
                  onChange={(e) => setSustentoSubsanacionDev(e.target.value)}
                  placeholder="Detalle la subsanación realizada (mínimo 5 caracteres)..."
                  className="w-full rounded-xl border border-slate-300 p-2 text-slate-800"
                />
              </div>

              {errorAccionDev && (
                <p className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {errorAccionDev}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalSubsanarDevAbierto(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={procesandoAccionDev}
                  className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white hover:bg-emerald-800 shadow-xs disabled:opacity-50"
                >
                  {procesandoAccionDev ? "Subsanando..." : "Enviar Subsanación"}
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}
    </main>
  );
}
