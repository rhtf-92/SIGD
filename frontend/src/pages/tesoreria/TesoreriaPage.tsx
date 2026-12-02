import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../../api/client";
import { PERMISOS, tienePermiso } from "../../auth/permissions";
import PagoRevisionDialog, { type AccionRevision } from "../../components/tesoreria/PagoRevisionDialog";
import PagoTupaForm, { type NuevoPagoFormulario, type TarifaTesoreria } from "../../components/tesoreria/PagoTupaForm";
import RutaTupaEditor, { type RutaAtencionTesoreria } from "../../components/tesoreria/RutaTupaEditor";
import PagoSubsanarDialog, { type CorreccionPago } from "../../components/tesoreria/PagoSubsanarDialog";
import PagoHistorialDialog from "../../components/tesoreria/PagoHistorialDialog";
import HistorialExpedienteTesoreriaDialog from "../../components/tesoreria/HistorialExpedienteTesoreriaDialog";
import ReportExportModal from "../../components/reportes/ReportExportModal";
import { useAuthStore } from "../../stores/authStore";
import { ApiHttpError } from "../../types/api";

type EstadoPago = "PENDIENTE_VALIDACION" | "VERIFICADO" | "RECHAZADO" | "ANULADO";
type Pestana = "bandeja" | "pagos" | "tarifario" | "rutas" | "reportes";

interface PagoTesoreria {
  id: string;
  codigo: string;
  variante: string;
  versionTupa: string;
  concepto: string;
  unidad: string;
  documentoPagador: string;
  nombrePagador: string;
  referenciaExpediente: string | null;
  cantidad: string;
  importeUnitario: string;
  importeTotal: string;
  referenciaContrato: string | null;
  medioPago: string;
  referenciaPago: string;
  fechaPago: string;
  estado: EstadoPago;
  notaRevision: string | null;
  registradoEn: string;
  revisadoEn: string | null;
  pagoReemplazadoId: string | null;
  documentoAdjuntoId: string | null;
  cantidadDesglose: { horas: number; equipos: number } | null;
  adeudosVerificados: boolean;
  contratoVerificado: boolean;
}

interface ResumenTesoreria {
  pendientes: number;
  verificados: number;
  rechazados: number;
  anulados: number;
  recaudadoHoy: string;
  recaudadoSemana: string;
  recaudadoMes: string;
}

interface ReporteConcepto {
  codigo: string;
  concepto: string;
  estado: EstadoPago;
  operaciones: number;
  cantidad: string;
  importePendiente: string;
  importeVerificado: string;
}

interface PagosResponse {
  items: PagoTesoreria[];
  total: number;
  pagina: number;
  limite: number;
}

interface ExpedienteTesoreria {
  id_expediente: string;
  cut: string;
  asunto: string;
  nombre_solicitante: string | null;
  documento_solicitante: string | null;
  codigo_tramite: string | null;
  tipo_tramite: string | null;
  fecha_radicacion: string;
  estado_actual: string;
  cantidad_documentos: number;
  cantidad_pagos: number;
  pagos_pendientes: number;
  documentos: Array<{ id: string; nombreArchivo: string; mimeType: string; tamanoBytes: number }>;
}

interface ExpedientesTesoreriaResponse {
  items: ExpedienteTesoreria[];
  total: number;
  pagina: number;
  limite: number;
}

interface CambioRevisionPago {
  motivo?: string;
  registroOficialReferencia?: string;
}

const ESTADOS: Array<{ id: "TODOS" | EstadoPago; etiqueta: string }> = [
  { id: "TODOS", etiqueta: "Todos los estados" },
  { id: "PENDIENTE_VALIDACION", etiqueta: "Pendiente" },
  { id: "VERIFICADO", etiqueta: "Verificado" },
  { id: "RECHAZADO", etiqueta: "Rechazado" },
  { id: "ANULADO", etiqueta: "Anulado" },
];

const ESTADO_ETIQUETA: Record<EstadoPago, string> = {
  PENDIENTE_VALIDACION: "Pendiente de validar",
  VERIFICADO: "Verificado",
  RECHAZADO: "Rechazado",
  ANULADO: "Anulado",
};

const ESTADO_COLOR: Record<EstadoPago, string> = {
  PENDIENTE_VALIDACION: "border-amber-200 bg-amber-50 text-amber-900",
  VERIFICADO: "border-emerald-200 bg-emerald-50 text-emerald-800",
  RECHAZADO: "border-red-200 bg-red-50 text-red-800",
  ANULADO: "border-slate-300 bg-slate-100 text-slate-700",
};

function formatoSoles(importe: string | number): string {
  return new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(Number(importe));
}

function formatoFecha(fecha: string): string {
  const isoDate = fecha.slice(0, 10);
  const [anio, mes, dia] = isoDate.split("-").map(Number);
  if (!anio || !mes || !dia) return fecha;
  return new Intl.DateTimeFormat("es-PE", { dateStyle: "medium" }).format(new Date(anio, mes - 1, dia));
}

function mensajeError(error: unknown, predeterminado: string): string {
  if (error instanceof ApiHttpError) return error.problemDetails.detail || predeterminado;
  if (error instanceof Error) return error.message || predeterminado;
  return predeterminado;
}

export default function TesoreriaPage() {
  const usuario = useAuthStore((state) => state.usuario);
  const permisos = usuario?.permisos ?? [];
  const puedeRegistrar = tienePermiso(permisos, PERMISOS.TESORERIA_REGISTRAR);
  const puedeValidar = tienePermiso(permisos, PERMISOS.TESORERIA_VALIDAR);
  const puedeConfigurarRutas = tienePermiso(permisos, PERMISOS.TESORERIA_RUTAS_CONFIGURAR);
  const puedeAprobarRutas = tienePermiso(permisos, PERMISOS.TESORERIA_RUTAS_APROBAR);

  const [pestana, setPestana] = useState<Pestana>("bandeja");
  const [resumen, setResumen] = useState<ResumenTesoreria | null>(null);
  const [tarifas, setTarifas] = useState<TarifaTesoreria[]>([]);
  const [cargandoTarifas, setCargandoTarifas] = useState(true);
  const [pagos, setPagos] = useState<PagoTesoreria[]>([]);
  const [expedientes, setExpedientes] = useState<ExpedienteTesoreria[]>([]);
  const [totalExpedientes, setTotalExpedientes] = useState(0);
  const [paginaBandeja, setPaginaBandeja] = useState(1);
  const [cargandoBandeja, setCargandoBandeja] = useState(true);
  const [totalPagos, setTotalPagos] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [estado, setEstado] = useState<"TODOS" | EstadoPago>("TODOS");
  const [busqueda, setBusqueda] = useState("");
  const [codigo, setCodigo] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [rutas, setRutas] = useState<RutaAtencionTesoreria[]>([]);
  const [cargandoRutas, setCargandoRutas] = useState(true);
  const [reporte, setReporte] = useState<ReporteConcepto[]>([]);
  const [cargandoReporte, setCargandoReporte] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");
  const [errorCatalogos, setErrorCatalogos] = useState("");
  const [pagoEnRevision, setPagoEnRevision] = useState<PagoTesoreria | null>(null);
  const [accionRevision, setAccionRevision] = useState<AccionRevision | null>(null);
  const [pagoSubsanar, setPagoSubsanar] = useState<PagoTesoreria | null>(null);
  const [pagoHistorialId, setPagoHistorialId] = useState<string | null>(null);
  const [expedienteHistorial, setExpedienteHistorial] = useState<{ id: string; cut: string } | null>(null);
  const [pagoInicial, setPagoInicial] = useState<{ cut: string; nombre: string; documento: string } | undefined>();
  const claveIdempotenciaRef = useRef<string | null>(null);

  const totalPaginas = Math.max(1, Math.ceil(totalPagos / 25));
  const consultaTarifas = useMemo(() => {
    const texto = busqueda.trim().toLocaleLowerCase("es-PE");
    return tarifas.filter((tarifa) => !texto || `${tarifa.codigo} ${tarifa.variante} ${tarifa.concepto}`.toLocaleLowerCase("es-PE").includes(texto));
  }, [busqueda, tarifas]);

  const cargarPagos = useCallback(async () => {
    try {
      const { data } = await apiClient.get<PagosResponse>("/api/v1/tesoreria/admin/pagos", {
        params: {
          pagina,
          limite: 25,
          ...(estado === "TODOS" ? {} : { estado }),
          ...(codigo ? { codigo } : {}),
          ...(desde ? { desde } : {}),
          ...(hasta ? { hasta } : {}),
          ...(busqueda.trim() ? { busqueda: busqueda.trim() } : {}),
        },
      });
      setPagos(data.items);
      setTotalPagos(data.total);
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo cargar el registro de pagos."));
    } finally {
      setCargando(false);
    }
  }, [busqueda, codigo, desde, hasta, estado, pagina]);

  const cargarBandeja = useCallback(async () => {
    setCargandoBandeja(true);
    try {
      const { data } = await apiClient.get<ExpedientesTesoreriaResponse>("/api/v1/tesoreria/admin/bandeja", {
        params: { limite: 50, pagina: paginaBandeja, ...(busqueda.trim() ? { busqueda: busqueda.trim() } : {}) },
      });
      setExpedientes(data.items);
      setTotalExpedientes(data.total);
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo cargar la bandeja de expedientes de Tesorería."));
    } finally {
      setCargandoBandeja(false);
    }
  }, [busqueda, paginaBandeja]);

  const cargarCatalogos = useCallback(async () => {
    const fallas: string[] = [];
    setCargandoTarifas(true);
    setCargandoRutas(true);

    const resumenTask = apiClient.get<{ resumen: ResumenTesoreria }>("/api/v1/tesoreria/admin/resumen")
      .then(({ data }) => setResumen(data.resumen))
      .catch((causa: unknown) => fallas.push(`Resumen: ${mensajeError(causa, "no disponible")}`));
    const tarifarioTask = apiClient.get<{ tarifas: TarifaTesoreria[] }>("/api/v1/tesoreria/admin/tarifario")
      .then(({ data }) => setTarifas(data.tarifas))
      .catch((causa: unknown) => fallas.push(`Tarifario TUPA: ${mensajeError(causa, "no se pudo cargar")}`))
      .finally(() => setCargandoTarifas(false));
    const rutasTask = apiClient.get<{ rutas: RutaAtencionTesoreria[] }>("/api/v1/tesoreria/admin/rutas-tupa")
      .then(({ data }) => setRutas(data.rutas))
      .catch((causa: unknown) => fallas.push(`Rutas por concepto: ${mensajeError(causa, "no se pudieron cargar; verifica que la migración 28 esté aplicada")}`))
      .finally(() => setCargandoRutas(false));

    await Promise.all([resumenTask, tarifarioTask, rutasTask]);
    setErrorCatalogos(fallas.join(" "));
  }, []);

  useEffect(() => {
    const task = window.setTimeout(() => { void cargarCatalogos(); }, 0);
    return () => window.clearTimeout(task);
  }, [cargarCatalogos]);
  useEffect(() => {
    const task = window.setTimeout(() => { void cargarPagos(); }, 0);
    return () => window.clearTimeout(task);
  }, [cargarPagos]);
  useEffect(() => {
    const task = window.setTimeout(() => { void cargarBandeja(); }, 0);
    return () => window.clearTimeout(task);
  }, [cargarBandeja]);

  async function registrarPago(entrada: NuevoPagoFormulario): Promise<boolean> {
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      const clave = claveIdempotenciaRef.current ?? window.crypto.randomUUID();
      claveIdempotenciaRef.current = clave;
      await apiClient.post("/api/v1/tesoreria/admin/pagos", entrada, { headers: { "Idempotency-Key": clave } });
      claveIdempotenciaRef.current = null;
      setMensaje("Comprobante registrado y agregado a la cola de validación.");
      setMostrarFormulario(false);
      setPagoInicial(undefined);
      await Promise.all([cargarCatalogos(), cargarPagos(), cargarBandeja()]);
      return true;
    } catch (causa) {
      if (causa instanceof ApiHttpError && causa.status < 500) claveIdempotenciaRef.current = null;
      setError(mensajeError(causa, "No se pudo registrar el comprobante."));
      return false;
    } finally {
      setGuardando(false);
    }
  }

  async function subsanarPago(correccion: CorreccionPago) {
    if (!pagoSubsanar) return;
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      const clave = claveIdempotenciaRef.current ?? window.crypto.randomUUID();
      claveIdempotenciaRef.current = clave;
      await apiClient.post(`/api/v1/tesoreria/admin/pagos/${pagoSubsanar.id}/subsanaciones`, correccion, {
        headers: { "Idempotency-Key": clave },
      });
      claveIdempotenciaRef.current = null;
      setPagoSubsanar(null);
      setMensaje("Se registró la subsanación como un nuevo movimiento, enlazado al pago observado.");
      await Promise.all([cargarCatalogos(), cargarPagos(), cargarBandeja()]);
    } catch (causa) {
      if (causa instanceof ApiHttpError && causa.status < 500) claveIdempotenciaRef.current = null;
      setError(mensajeError(causa, "No se pudo registrar la subsanación."));
    } finally {
      setGuardando(false);
    }
  }

  async function guardarRuta(id: string, etapas: RutaAtencionTesoreria["etapas"], observacion: string) {
    setGuardando(true);
    setError("");
    try {
      await apiClient.put(`/api/v1/tesoreria/admin/rutas-tupa/${id}`, { etapas, observacion });
      setMensaje("La ruta quedó guardada como borrador pendiente de aprobación institucional.");
      await cargarCatalogos();
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo guardar la ruta."));
    } finally {
      setGuardando(false);
    }
  }

  async function aprobarRuta(id: string) {
    setGuardando(true);
    setError("");
    try {
      await apiClient.patch(`/api/v1/tesoreria/admin/rutas-tupa/${id}/aprobacion`);
      setMensaje("La ruta institucional fue aprobada.");
      await cargarCatalogos();
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo aprobar la ruta."));
    } finally {
      setGuardando(false);
    }
  }

  async function cargarReporte() {
    setCargandoReporte(true);
    setError("");
    try {
      const { data } = await apiClient.get<{ items: ReporteConcepto[] }>("/api/v1/tesoreria/admin/reportes/conceptos", {
        params: { ...(desde ? { desde } : {}), ...(hasta ? { hasta } : {}) },
      });
      setReporte(data.items);
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo generar el reporte."));
    } finally {
      setCargandoReporte(false);
    }
  }

  async function abrirComprobante(pagoId: string) {
    setError("");
    try {
      const { data } = await apiClient.get<{ downloadUrl: string }>(`/api/v1/tesoreria/admin/pagos/${pagoId}/comprobante`);
      window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo abrir el comprobante seguro."));
    }
  }

  function iniciarRevision(pago: PagoTesoreria, accion: AccionRevision) {
    setPagoEnRevision(pago);
    setAccionRevision(accion);
  }

  async function guardarRevision(datosRevision: CambioRevisionPago) {
    if (!pagoEnRevision || !accionRevision) return;
    setGuardando(true);
    setError("");
    try {
      const { data } = await apiClient.patch<{ continuacion: { estado: "DERIVADO" | "PENDIENTE"; detalle: string } | null }>(`/api/v1/tesoreria/admin/pagos/${pagoEnRevision.id}/estado`, {
        estado: accionRevision,
        ...datosRevision,
      });
      const mensajeBase = accionRevision === "VERIFICADO" ? "El pago quedó verificado y la conciliación oficial fue registrada." : accionRevision === "RECHAZADO" ? "El pago fue observado con motivo. El CUT original se conserva para la subsanación." : "El pago fue anulado con trazabilidad.";
      setMensaje(data.continuacion ? `${mensajeBase} ${data.continuacion.detalle}` : mensajeBase);
      setPagoEnRevision(null);
      setAccionRevision(null);
      await Promise.all([cargarCatalogos(), cargarPagos(), cargarBandeja()]);
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo actualizar el estado del pago."));
    } finally {
      setGuardando(false);
    }
  }

  async function recibirExpediente(expediente: ExpedienteTesoreria) {
    setGuardando(true);
    setError("");
    setMensaje("");
    try {
      await apiClient.post(`/api/v1/tesoreria/admin/expedientes/${expediente.id_expediente}/recepcion`);
      setMensaje(`El expediente ${expediente.cut} fue recibido en Tesorería. El CUT no cambió.`);
      await cargarBandeja();
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo recibir el expediente."));
    } finally {
      setGuardando(false);
    }
  }

  async function abrirDocumento(expediente: ExpedienteTesoreria, documentoId: string) {
    setError("");
    try {
      const { data } = await apiClient.get<{ downloadUrl: string }>(`/api/v1/tesoreria/admin/documentos/${documentoId}/descarga`, {
        params: { cut: expediente.cut },
      });
      window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (causa) {
      setError(mensajeError(causa, "No se pudo abrir el documento del expediente."));
    }
  }

  function actualizarEstado(valor: string) {
    setEstado(valor as "TODOS" | EstadoPago);
    setPagina(1);
    setCargando(true);
  }

  function actualizarBusqueda(valor: string) {
    setBusqueda(valor);
    setPagina(1);
    setPaginaBandeja(1);
    setCargando(true);
  }

  function actualizarFiltro(filtro: "codigo" | "desde" | "hasta", valor: string) {
    if (filtro === "codigo") setCodigo(valor);
    if (filtro === "desde") setDesde(valor);
    if (filtro === "hasta") setHasta(valor);
    setPagina(1);
    setCargando(true);
  }

  function cambiarPagina(valor: number) {
    setPagina(valor);
    setCargando(true);
  }

  function cambiarPaginaBandeja(valor: number) {
    setPaginaBandeja(valor);
    setCargandoBandeja(true);
  }

  const totalPaginasBandeja = Math.max(1, Math.ceil(totalExpedientes / 50));

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-5 py-5 sm:px-8">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-800">Área operativa · Finanzas institucionales</p>
          <h1 className="mt-1 text-2xl font-black text-[#123746]">Tesorería</h1>
          <p className="mt-1 text-sm text-slate-600">Validación de pagos, conciliación oficial y continuidad de expedientes con rutas TUPA aprobadas.</p>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-5 py-7 sm:px-8">
        <div className="mb-6 rounded-xl border border-[#c7d9dc] bg-white p-4 text-sm leading-6 text-[#123746]">
          <strong>Control financiero:</strong> los importes provienen del único catálogo TUPA 2026 registrado en SIGD. Todo comprobante nace pendiente; registra la referencia oficial de conciliación al verificarlo. Las tarifas pendientes de confirmación institucional no admiten liquidación.
        </div>

        {mensaje && <p role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{mensaje}</p>}
        {error && <p role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</p>}
        {errorCatalogos && <p role="alert" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">{errorCatalogos}</p>}

        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <article className="rounded-xl border border-amber-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-amber-800">Pendientes de validación</p>
            <p className="mt-2 text-3xl font-black text-slate-950">{resumen?.pendientes ?? "—"}</p>
          </article>
          <article className="rounded-xl border border-emerald-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-emerald-800">Pagos verificados</p>
            <p className="mt-2 text-3xl font-black text-slate-950">{resumen?.verificados ?? "—"}</p>
          </article>
          <article className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-blue-800">Recaudado hoy</p>
            <p className="mt-2 text-2xl font-black text-slate-950">{resumen ? formatoSoles(resumen.recaudadoHoy) : "—"}</p>
          </article>
          <article className="rounded-xl border border-cyan-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-cyan-800">Recaudado esta semana</p>
            <p className="mt-2 text-2xl font-black text-slate-950">{resumen ? formatoSoles(resumen.recaudadoSemana) : "—"}</p>
          </article>
          <article className="rounded-xl border border-indigo-200 bg-white p-5 shadow-sm">
            <p className="text-sm font-semibold text-indigo-800">Recaudado este mes</p>
            <p className="mt-2 text-2xl font-black text-slate-950">{resumen ? formatoSoles(resumen.recaudadoMes) : "—"}</p>
          </article>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-slate-200" role="tablist" aria-label="Secciones de Tesorería">
          <button type="button" role="tab" aria-selected={pestana === "bandeja"} aria-pressed={pestana === "bandeja"} onClick={() => setPestana("bandeja")} className={`border-b-2 px-4 py-3 text-sm font-bold ${pestana === "bandeja" ? "border-emerald-800 text-[#123746]" : "border-transparent text-slate-600 hover:text-slate-900"}`}>Bandeja de expedientes ({totalExpedientes})</button>
          <button type="button" role="tab" aria-selected={pestana === "pagos"} aria-pressed={pestana === "pagos"} onClick={() => setPestana("pagos")} className={`border-b-2 px-4 py-3 text-sm font-bold ${pestana === "pagos" ? "border-emerald-800 text-[#123746]" : "border-transparent text-slate-600 hover:text-slate-900"}`}>Pagos y conciliación</button>
          <button type="button" role="tab" aria-selected={pestana === "tarifario"} aria-pressed={pestana === "tarifario"} onClick={() => setPestana("tarifario")} className={`border-b-2 px-4 py-3 text-sm font-bold ${pestana === "tarifario" ? "border-emerald-800 text-[#123746]" : "border-transparent text-slate-600 hover:text-slate-900"}`}>Tarifario TUPA</button>
          <button type="button" role="tab" aria-selected={pestana === "rutas"} aria-pressed={pestana === "rutas"} onClick={() => setPestana("rutas")} className={`border-b-2 px-4 py-3 text-sm font-bold ${pestana === "rutas" ? "border-emerald-800 text-[#123746]" : "border-transparent text-slate-600 hover:text-slate-900"}`}>Rutas por concepto</button>
          <button type="button" role="tab" aria-selected={pestana === "reportes"} aria-pressed={pestana === "reportes"} onClick={() => { setPestana("reportes"); void cargarReporte(); }} className={`border-b-2 px-4 py-3 text-sm font-bold ${pestana === "reportes" ? "border-emerald-800 text-[#123746]" : "border-transparent text-slate-600 hover:text-slate-900"}`}>Reportes</button>
          {pestana === "pagos" && puedeRegistrar && (
            <button type="button" onClick={() => { setMostrarFormulario((visible) => !visible); if (mostrarFormulario) setPagoInicial(undefined); }} className="ml-auto rounded-lg bg-[#123746] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#0d2d39]">
              {mostrarFormulario ? "Cerrar formulario" : "Registrar comprobante"}
            </button>
          )}
          {tienePermiso(permisos, PERMISOS.TESORERIA_RESULTADO) && (
            <Link to="/tesoreria/resultado" className="ml-auto rounded-lg border border-[#123746] px-4 py-2.5 text-sm font-semibold text-[#123746] hover:bg-slate-50">Consultar resultado por CUT</Link>
          )}
        </div>

        {pestana === "bandeja" && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="bandeja-tesoreria-heading">
            <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 id="bandeja-tesoreria-heading" className="text-xl font-bold text-[#123746]">Expedientes derivados a Tesorería</h2>
                <p className="mt-1 text-sm text-slate-600">Consulta el CUT, solicitante, trámite y documentos. Recibe el expediente antes de revisar sus pagos.</p>
              </div>
              <div className="flex gap-2">
                <label className="min-w-0 flex-1 md:w-72">
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Buscar en bandeja</span>
                  <input value={busqueda} onChange={(event) => actualizarBusqueda(event.target.value)} placeholder="CUT, solicitante o asunto" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
                </label>
                <button type="button" onClick={() => void cargarBandeja()} disabled={cargandoBandeja} className="h-10 self-end rounded-lg border border-slate-300 px-3 text-sm font-semibold text-[#123746] hover:bg-slate-50 disabled:opacity-50">Actualizar</button>
              </div>
            </div>
            {cargandoBandeja ? <p role="status" className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-600">Cargando expedientes…</p> : expedientes.length === 0 ? <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-600">No hay expedientes asignados actualmente a Tesorería.</p> : (
              <div className="space-y-3">
                {expedientes.map((expediente) => (
                  <article key={expediente.id_expediente} className="rounded-xl border border-slate-200 p-4 sm:p-5">
                    <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-black text-[#123746]">{expediente.cut}</span>
                          <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${expediente.estado_actual === "DERIVADO" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
                            {expediente.estado_actual === "DERIVADO" ? "Pendiente de recepción" : `Recibido · ${expediente.estado_actual.replaceAll("_", " ")}`}
                          </span>
                        </div>
                        <h3 className="mt-2 text-lg font-bold text-slate-900">{expediente.tipo_tramite ?? "Trámite sin denominación TUPA"}</h3>
                        <p className="mt-1 text-sm text-slate-600">{expediente.asunto}</p>
                        <div className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2 xl:grid-cols-3">
                          <p><strong>Solicitante:</strong> {expediente.nombre_solicitante ?? "No consignado"}</p>
                          <p><strong>Documento:</strong> {expediente.documento_solicitante ?? "No consignado"}</p>
                          <p><strong>Tipo registrado:</strong> {expediente.codigo_tramite ?? "Sin código"}</p>
                          <p><strong>Radicado:</strong> {formatoFecha(expediente.fecha_radicacion)}</p>
                          <p><strong>Documentos:</strong> {expediente.cantidad_documentos}</p>
                          <p><strong>Pagos vinculados:</strong> {expediente.cantidad_pagos} · pendientes: {expediente.pagos_pendientes}</p>
                        </div>
                        {expediente.documentos.length > 0 && (
                          <div className="mt-4 flex flex-wrap gap-2" aria-label={`Documentos de ${expediente.cut}`}>
                            {expediente.documentos.map((documento) => (
                              <button key={documento.id} type="button" onClick={() => void abrirDocumento(expediente, documento.id)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-[#123746] hover:bg-slate-50">
                                Ver · {documento.nombreArchivo}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2 xl:max-w-64 xl:justify-end">
                        <button type="button" onClick={() => setExpedienteHistorial({ id: expediente.id_expediente, cut: expediente.cut })} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-[#123746] hover:bg-slate-50">Historial</button>
                        {puedeRegistrar && expediente.estado_actual === "DERIVADO" && (
                          <button type="button" disabled={guardando} onClick={() => void recibirExpediente(expediente)} className="rounded-lg bg-[#123746] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#0d2d39] disabled:opacity-50">Recibir expediente</button>
                        )}
                        {puedeRegistrar && expediente.estado_actual !== "DERIVADO" && (
                          <button type="button" onClick={() => { setPagoInicial({ cut: expediente.cut, nombre: expediente.nombre_solicitante ?? "", documento: expediente.documento_solicitante ?? "" }); setMostrarFormulario(true); setPestana("pagos"); }} className="rounded-lg border border-emerald-700 px-4 py-2.5 text-sm font-bold text-emerald-800 hover:bg-emerald-50">Registrar comprobante</button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4 text-sm">
              <span className="text-slate-600">Página {paginaBandeja} de {totalPaginasBandeja} · {totalExpedientes} expediente(s)</span>
              <div className="flex gap-2">
                <button type="button" disabled={paginaBandeja <= 1 || cargandoBandeja} onClick={() => cambiarPaginaBandeja(paginaBandeja - 1)} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-50">Anterior</button>
                <button type="button" disabled={paginaBandeja >= totalPaginasBandeja || cargandoBandeja} onClick={() => cambiarPaginaBandeja(paginaBandeja + 1)} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-50">Siguiente</button>
              </div>
            </div>
          </section>
        )}

        {pestana === "pagos" && (
          <>
            {mostrarFormulario && puedeRegistrar && <div className="mb-6"><PagoTupaForm key={pagoInicial?.cut ?? "pago-manual"} tarifas={tarifas} guardando={guardando} initialValues={pagoInicial} onSubmit={registrarPago} /></div>}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="pagos-heading">
              <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <h2 id="pagos-heading" className="text-xl font-bold">Registro de pagos</h2>
                  <p className="mt-1 text-sm text-slate-500">{totalPagos} registro(s) · totales recaudados solo incluyen pagos verificados</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <label>
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Buscar</span>
                    <input value={busqueda} onChange={(event) => actualizarBusqueda(event.target.value)} placeholder="DNI, operación, CUT o concepto" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Código TUPA</span>
                    <select value={codigo} onChange={(event) => actualizarFiltro("codigo", event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">
                      <option value="">Todos los conceptos</option>
                      {[...new Set(tarifas.map((tarifa) => tarifa.codigo))].sort().map((item) => <option key={item} value={item}>{item}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Estado</span>
                    <select value={estado} onChange={(event) => actualizarEstado(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100">
                      {ESTADOS.map((item) => <option key={item.id} value={item.id}>{item.etiqueta}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Desde</span>
                    <input type="date" value={desde} onChange={(event) => actualizarFiltro("desde", event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Hasta</span>
                    <input type="date" value={hasta} onChange={(event) => actualizarFiltro("hasta", event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" />
                  </label>
                </div>
              </div>

              {cargando ? <p role="status" className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-600">Cargando movimientos…</p> : pagos.length === 0 ? <p className="rounded-lg bg-slate-50 p-8 text-center text-sm text-slate-600">No hay pagos con esos filtros.</p> : (
                <div className="space-y-3">
                  {pagos.map((pago) => (
                    <article key={pago.id} className="grid gap-4 rounded-xl border border-slate-200 p-4 lg:grid-cols-[1.2fr_1fr_0.8fr_auto] lg:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-blue-800">{pago.codigo}{pago.variante ? ` · ${pago.variante.replaceAll("_", " ")}` : ""}</span>
                          <span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${ESTADO_COLOR[pago.estado]}`}>{ESTADO_ETIQUETA[pago.estado]}</span>
                        </div>
                        <h3 className="mt-1 font-bold text-slate-900">{pago.concepto}</h3>
                        <p className="mt-1 text-sm text-slate-600">{pago.nombrePagador} · {pago.documentoPagador}</p>
                      </div>
                      <div className="text-sm leading-6 text-slate-600">
                        <p><strong className="text-slate-800">Operación:</strong> {pago.referenciaPago}</p>
                        <p><strong className="text-slate-800">Medio:</strong> {pago.medioPago.replaceAll("_", " ")}</p>
                        <p><strong className="text-slate-800">Fecha:</strong> {formatoFecha(pago.fechaPago)}</p>
                        {pago.referenciaExpediente && <p><strong className="text-slate-800">Expediente:</strong> {pago.referenciaExpediente}</p>}
                      </div>
                      <div>
                        <p className="text-xl font-black text-slate-950">{formatoSoles(pago.importeTotal)}</p>
                        <p className="text-xs text-slate-500">{pago.cantidadDesglose ? `${pago.cantidadDesglose.horas} h × ${pago.cantidadDesglose.equipos} equipos` : `${pago.cantidad} ${pago.unidad}`} × S/ {pago.importeUnitario}</p>
                        {pago.notaRevision && <p className="mt-1 max-w-xs text-xs text-slate-600">Motivo: {pago.notaRevision}</p>}
                        {pago.adeudosVerificados && <p className="mt-1 text-xs font-semibold text-amber-800">Adeudos previos consultados en el registro institucional.</p>}
                        {pago.contratoVerificado && <p className="mt-1 text-xs font-semibold text-amber-800">Contrato e importe autorizado cotejados.</p>}
                        {pago.pagoReemplazadoId && <p className="mt-1 text-xs text-blue-700">Subsanación enlazada al pago rechazado {pago.pagoReemplazadoId.slice(0, 8)}…</p>}
                      </div>
                      <div className="flex flex-wrap gap-2 lg:justify-end">
                          <button type="button" onClick={() => setPagoHistorialId(pago.id)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Historial</button>
                          {pago.documentoAdjuntoId && <button type="button" onClick={() => void abrirComprobante(pago.id)} className="rounded-lg border border-blue-300 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50">Ver PDF</button>}
                          {puedeRegistrar && pago.estado === "RECHAZADO" && <button type="button" onClick={() => setPagoSubsanar(pago)} className="rounded-lg border border-blue-300 px-3 py-2 text-sm font-bold text-blue-800 hover:bg-blue-50">Subsanar</button>}
                          {puedeValidar && <>
                            {pago.estado === "PENDIENTE_VALIDACION" && <>
                              <button type="button" onClick={() => iniciarRevision(pago, "VERIFICADO")} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-800">Verificar</button>
                              <button type="button" onClick={() => iniciarRevision(pago, "RECHAZADO")} className="rounded-lg border border-amber-300 px-3 py-2 text-sm font-bold text-amber-900 hover:bg-amber-50">Rechazar</button>
                            </>}
                            {pago.estado === "VERIFICADO" && <button type="button" onClick={() => iniciarRevision(pago, "ANULADO")} className="rounded-lg border border-red-300 px-3 py-2 text-sm font-bold text-red-800 hover:bg-red-50">Anular</button>}
                          </>}
                      </div>
                    </article>
                  ))}
                </div>
              )}

              <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4 text-sm">
                <span className="text-slate-600">Página {pagina} de {totalPaginas}</span>
                <div className="flex gap-2">
                  <button type="button" disabled={pagina <= 1 || cargando} onClick={() => cambiarPagina(pagina - 1)} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-50">Anterior</button>
                  <button type="button" disabled={pagina >= totalPaginas || cargando} onClick={() => cambiarPagina(pagina + 1)} className="rounded-lg border border-slate-300 px-3 py-2 font-semibold disabled:cursor-not-allowed disabled:opacity-50">Siguiente</button>
                </div>
              </div>
            </section>
          </>
        )}

        {pestana === "tarifario" && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="tarifario-heading">
            <div className="mb-5">
              <h2 id="tarifario-heading" className="text-xl font-bold">Conceptos del tarifario TUPA</h2>
              <p className="mt-1 text-sm text-slate-600">Versión 2026. Los importes aplicados al registrar un pago se copian a su historial y permanecen inmutables.</p>
            </div>
            {cargandoTarifas ? <p role="status" className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-600">Cargando conceptos…</p> : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {consultaTarifas.map((tarifa) => (
                  <article key={tarifa.id} className={`rounded-xl border p-4 ${tarifa.modoImporte === "REVISION" ? "border-amber-200 bg-amber-50/60" : "border-slate-200 bg-white"}`}>
                    <p className="text-xs font-bold uppercase tracking-wider text-blue-800">{tarifa.codigo}{tarifa.variante ? ` · ${tarifa.variante.replaceAll("_", " ")}` : ""} · {tarifa.version}</p>
                    <h3 className="mt-1.5 font-bold text-slate-900">{tarifa.concepto}</h3>
                    <p className="mt-2 text-sm text-slate-600">Unidad: {tarifa.unidad}</p>
                    <p className="mt-2 font-extrabold text-slate-950">
                      {tarifa.modoImporte === "FIJO" ? formatoSoles(tarifa.montoUnitario ?? 0) : tarifa.modoImporte === "CONTRACTUAL" ? "Importe según contrato" : "Pendiente de validación"}
                    </p>
                    {tarifa.observacion && <p className="mt-2 text-sm leading-5 text-amber-900">{tarifa.observacion}</p>}
                  </article>
                ))}
              </div>
            )}
            {!cargando && consultaTarifas.length === 0 && <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No se encontraron conceptos con ese término.</p>}
          </section>
        )}

        {pestana === "rutas" && (
          <section className="space-y-4" aria-labelledby="rutas-heading">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
              <h2 id="rutas-heading" className="font-bold">Rutas de atención por tarifa</h2>
              <p>Las rutas se configuran por concepto y variante. La fuente local del TUPA describe requisitos para algunos trámites, pero no define todas las secuencias internas; cada ruta queda pendiente hasta aprobación institucional.</p>
              <p className="mt-1">Guardar un borrador no deriva expedientes ni cambia estados documentales. La ruta aprobada aún requiere integración formal con RutaDoc antes de aplicarse.</p>
            </div>
            {cargandoRutas ? <p role="status" className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-600">Cargando rutas…</p> : (
              <div className="grid gap-4 xl:grid-cols-2">
                {rutas.map((ruta) => (
                  <RutaTupaEditor
                    key={`${ruta.id}-${ruta.actualizadoEn}-${ruta.estado}`}
                    ruta={ruta}
                    puedeConfigurar={puedeConfigurarRutas}
                    puedeAprobar={puedeAprobarRutas}
                    guardando={guardando}
                    onGuardar={guardarRuta}
                    onAprobar={aprobarRuta}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {pestana === "reportes" && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="reporte-tesoreria-heading">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 id="reporte-tesoreria-heading" className="text-xl font-bold">Recaudación por concepto y estado</h2>
                <p className="mt-1 text-sm text-slate-600">Los importes verificados corresponden únicamente a pagos conciliados. Use los mismos filtros de fecha que en la bandeja.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void cargarReporte()} disabled={cargandoReporte} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{cargandoReporte ? "Actualizando…" : "Actualizar reporte"}</button>
                <ReportExportModal
                  reportName="Reporte de Tesorería por concepto"
                  filters={{ fechaInicio: desde, fechaFin: hasta, periodo: desde || hasta ? `${desde || "inicio"} – ${hasta || "actualidad"}` : "General" }}
                  records={reporte.map((item) => ({
                    Código: item.codigo,
                    Concepto: item.concepto,
                    Estado: ESTADO_ETIQUETA[item.estado],
                    Operaciones: item.operaciones,
                    Cantidad: Number(item.cantidad),
                    "Importe pendiente (S/)": Number(item.importePendiente),
                    "Importe verificado (S/)": Number(item.importeVerificado),
                  }))}
                />
              </div>
            </div>
            {cargandoReporte ? <p role="status" className="mt-5 rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-600">Preparando reporte…</p> : reporte.length === 0 ? <p className="mt-5 rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">No hay movimientos para el rango consultado.</p> : (
              <div className="mt-5 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
                    <tr><th className="px-3 py-3">Concepto</th><th className="px-3 py-3">Estado</th><th className="px-3 py-3">Operaciones</th><th className="px-3 py-3">Cantidad</th><th className="px-3 py-3">Pendiente</th><th className="px-3 py-3">Verificado</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reporte.map((item, index) => (
                      <tr key={`${item.codigo}-${item.estado}-${index}`}>
                        <td className="px-3 py-3"><span className="font-bold text-blue-800">{item.codigo}</span><span className="ml-2 text-slate-800">{item.concepto}</span></td>
                        <td className="px-3 py-3">{ESTADO_ETIQUETA[item.estado]}</td>
                        <td className="px-3 py-3">{item.operaciones}</td>
                        <td className="px-3 py-3">{item.cantidad}</td>
                        <td className="px-3 py-3">{formatoSoles(item.importePendiente)}</td>
                        <td className="px-3 py-3 font-semibold">{formatoSoles(item.importeVerificado)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {cargando && <p className="sr-only">Cargando información de Tesorería</p>}
        <p className="mt-6 text-xs leading-5 text-slate-500">No se procesa ni se debita dinero desde el SIGD. La confirmación de recaudación debe contrastarse con el canal oficial del medio de pago. Los importes no sustituyen el TUPA aprobado vigente.</p>
      </section>

      {pagoEnRevision && accionRevision && (
        <PagoRevisionDialog
          referencia={pagoEnRevision.referenciaPago}
          importe={pagoEnRevision.importeTotal}
          accion={accionRevision}
          guardando={guardando}
          onCancelar={() => { setPagoEnRevision(null); setAccionRevision(null); }}
          onConfirmar={guardarRevision}
        />
      )}
      {pagoSubsanar && (
        <PagoSubsanarDialog pago={pagoSubsanar} guardando={guardando} onCancelar={() => setPagoSubsanar(null)} onConfirmar={subsanarPago} />
      )}
      {pagoHistorialId && <PagoHistorialDialog pagoId={pagoHistorialId} onCerrar={() => setPagoHistorialId(null)} />}
      {expedienteHistorial && <HistorialExpedienteTesoreriaDialog expedienteId={expedienteHistorial.id} cut={expedienteHistorial.cut} onCerrar={() => setExpedienteHistorial(null)} />}
    </main>
  );
}
