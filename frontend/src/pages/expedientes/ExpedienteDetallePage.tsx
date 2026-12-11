import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useExpedienteTimeline } from "../../hooks/useExpedienteTimeline";
import { useRutaDocDetalle } from "./rutadoc/useRutaDocDetalle";
import { useContextoTupa } from "./rutadoc/useContextoTupa";
import { rutaDoc } from "./rutadoc/rutadoc.service";
import type { DocumentoAdjuntoDto, SolicitanteResumenDto } from "./rutadoc/rutadoc.dto";
import RutaDocEstado, { FechaRutaDoc } from "./rutadoc/RutaDocEstado";
import { AREAS_INSTITUCIONALES } from "../../utils/areaPresentacion";
import { etiquetaExpediente, formatearFechaLima } from "../../utils/expedientePresentacion";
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
import ObservacionDevolucionInternaPanel from "../../components/expedientes/ObservacionDevolucionInternaPanel";
import ExpedienteActionToast from "../../components/expedientes/ExpedienteActionToast";
import RecorridoTramiteStepper from "../../components/expedientes/RecorridoTramiteStepper";
import PanelFlujoOperativoSuiza from "../../components/expedientes/PanelFlujoOperativoSuiza";
import CentroIdiomasFlujoPanel from "../../components/expedientes/CentroIdiomasFlujoPanel";
import { obtenerFichaNormativaProcedimiento } from "../../data/jerarquiaNormativaIes";
import { ModalVistaPreviaPdf } from "../../components/documentos/ModalVistaPreviaPdf";
import { CertificadoEstudiosPanel } from "../../components/documentos/CertificadoEstudiosPanel";
import {
  motorDocumentalKeys,
  useContextoDocumentalExpediente,
  useListarDocumentosInstitucionales,
  useVincularExpedienteDocumento,
  type DocumentoExpedienteResumenDto,
} from "../../services/motorDocumental.service";
import {
  abrirBlobPdfEnNuevaPestana,
  descargarAcuseRecepcionPdf,
  descargarProveidoDerivacionPdf,
  obtenerContextoDerivacionInteligente,
} from "../../services/derivacionInteligente.service";
import { ReciboPagoPrintable } from "../../components/tesoreria/ReciboPagoPrintable";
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
    .split(" ")
    .map((p) => {
      if (!p) return "";
      if (p.startsWith("[") && p.endsWith("]")) return p.toUpperCase();
      return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
    })
    .join(" ");
}

function formatearFechaLarga(fechaStr?: string | null): string {
  return formatearFechaLima(fechaStr, true);
}

function formatearFechaCorta(fechaStr?: string | null): string {
  return formatearFechaLima(fechaStr, false);
}

const ETIQUETAS_BLOQUEO_DOCUCORE: Record<string, string> = {
  SIN_INFORME_TECNICO_VINCULADO: "Sin informe técnico vinculado",
  ACTUACION_ATENCION_RUTADOC_PENDIENTE: "Atención técnica pendiente en RutaDoc",
};

function humanizarClasificacionDocumentoAdjunto(doc: DocumentoAdjuntoDto): string {
  if (doc.categoriaDocumental && doc.tipoDocumental) {
    return doc.tipoDocumental;
  }
  const nombre = doc.nombreArchivo.toLowerCase();
  if (nombre.startsWith("cargo_")) return "Cargo de Recepción";
  if (nombre.startsWith("orden_pago") || nombre.startsWith("orden-pago")) return "Orden de Pago";
  if (nombre.includes("comprobante") || nombre.includes("voucher") || nombre.includes("recibo")) return "Comprobante de Pago";
  if (/^fut[\s._-]|^solicitud[\s._-]/.test(nombre)) return "FUT / Solicitud";
  if (nombre.startsWith("respaldo") || nombre.startsWith("anexo")) return "Anexo / Documento Sustento";
  if (doc.tipoDocumental && doc.tipoDocumental !== "Acta Institucional") return doc.tipoDocumental;
  return "Documento del Expediente";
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
  const [subiendoEntregable, setSubiendoEntregable] = useState(false);
  const [errorEntregable, setErrorEntregable] = useState<string | null>(null);
  const entregableInputRef = useRef<HTMLInputElement>(null);

  // Manejador tecla Escape para cerrar modales
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (documentoPreview) setDocumentoPreview(null);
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
      setDocumentoPreview({
        idDocumento: doc.idDocumento,
        nombreArchivo: data.nombreArchivo || doc.nombreArchivo,
        url: data.url,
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
      const a = document.createElement("a");
      a.href = data.downloadUrl || data.url;
      a.download = data.nombreArchivo || doc.nombreArchivo;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      setErrorDoc(err instanceof Error ? err.message : "No se pudo generar el enlace de descarga.");
    } finally {
      setCargandoAccionDoc(null);
    }
  };

  const handleSubirEntregableEscaneado = async (file: File | null) => {
    if (!id || !file) return;
    setErrorEntregable(null);
    const esPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!esPdf) {
      setErrorEntregable("Solo se admiten archivos PDF para el documento oficial escaneado.");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrorEntregable("El archivo PDF escaneado supera el límite de 15 MB.");
      return;
    }
    setSubiendoEntregable(true);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") resolve(reader.result);
          else reject(new Error("No se pudo leer el archivo PDF."));
        };
        reader.onerror = () => reject(new Error("Error al leer el archivo seleccionado."));
        reader.readAsDataURL(file);
      });
      await apiClient.post(`/api/v1/expedientes/${encodeURIComponent(id)}/entregable-escaneado`, {
        pdf_escaneado_b64: b64,
        nombre_archivo: file.name,
      });
      await queryClient.invalidateQueries({ queryKey: ["rutadoc", id] });
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { message?: string } }; message?: string };
      setErrorEntregable(
        apiErr?.response?.data?.message ||
          apiErr?.message ||
          "No se pudo adjuntar el documento oficial escaneado."
      );
    } finally {
      setSubiendoEntregable(false);
      if (entregableInputRef.current) {
        entregableInputRef.current.value = "";
      }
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
  const documentoResolucionFirmada = useMemo(() => {
    if (!documentosAdjuntos.length) return null;
    const candidatos = documentosAdjuntos.filter(
      (d) =>
        d.origenDocumental === "RESULTADO_FINAL" ||
        d.tipoDocumental === "RESOLUCION" ||
        /^Resolucion_/i.test(d.nombreArchivo) ||
        (d.origenDocumental === "EMITIDO_AREA" && !d.nombreArchivo.startsWith("FUT_CARGO"))
    );
    const lista =
      candidatos.length > 0
        ? candidatos
        : documentosAdjuntos.filter(
            (d) =>
              d.origenDocumental !== "APORTADO_CIUDADANO" &&
              !d.nombreArchivo.startsWith("FUT_CARGO")
          );
    if (lista.length === 0) return null;
    return [...lista].sort((a, b) => Date.parse(b.creadoEn) - Date.parse(a.creadoEn))[0];
  }, [documentosAdjuntos]);
  const documentoEntregableEscaneado = useMemo(() => {
    if (!documentosAdjuntos.length) return null;
    const candidatos = documentosAdjuntos.filter(
      (d) =>
        Boolean(d.s3Key && (d.s3Key.startsWith("entregables/") || d.s3Key.includes("certificados-escaneados/"))) ||
        /Escaneado/i.test(d.nombreArchivo)
    );
    if (candidatos.length === 0) return null;
    return [...candidatos].sort((a, b) => Date.parse(b.creadoEn) - Date.parse(a.creadoEn))[0];
  }, [documentosAdjuntos]);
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
    usuario && ["DIRECTOR", "ESPECIALISTA", "SECRETARIO", "MESA_PARTES"].includes(usuario.rol)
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
  const tieneRolArchivo = Boolean(
    usuario &&
    ["DIRECTOR", "SECRETARIO", "MESA_PARTES"].includes(usuario.rol)
  );
  const esEspecialista = usuario?.rol === "ESPECIALISTA";

  // Regla PM-5H-21: Módulo y acciones financieras requieren perfil operativo explícito
  const tieneCapacidadTesoreria = Boolean(
    usuario &&
    (usuario.rol === "TESORERIA" || usuario.perfiles?.includes("GESTOR_TESORERIA"))
  );
  const puedeGestionarDevoluciones = Boolean(
    usuario &&
    (usuario.rol === "TESORERIA" ||
     usuario.rol === "MESA_PARTES" ||
     usuario.perfiles?.includes("AUTORIZADOR_DEVOLUCION") ||
     usuario.perfiles?.includes("GESTOR_RECEPCION_DOCUMENTAL"))
  );
  const puedeGestionarPagosExpediente = tieneCapacidadTesoreria || puedeGestionarDevoluciones;

  const navigate = useNavigate();
  const [modal, setModal] = useState<"derivacion" | "observacion" | "subsanacion" | "acumulacion" | "atender" | "enviar-a-firma" | "resolver" | "archivar" | "asignacion" | null>(null);
  const [modoAtencionModal, setModoAtencionModal] = useState<"dictamen" | "nsp">("dictamen");
  const [verRequisitos, setVerRequisitos] = useState(false);
  const [documentoPdfPreview, setDocumentoPdfPreview] = useState<DocumentoExpedienteResumenDto | null>(null);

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

  const [verAsociarDocAutonomo, setVerAsociarDocAutonomo] = useState(false);

  useEffect(() => {
    setVerAsociarDocAutonomo(false);
    setDocAutonomoSeleccionado("");
    setAvisoVinculacionDoc(null);
  }, [id]);

  const esSoloAdminTechDetalle = Boolean(
    usuario &&
      (usuario.rol === "ADMINISTRADOR" || usuario.perfiles?.includes("ADMINISTRADOR_SIGD")) &&
      !tieneRolOperativo &&
      !usuario.perfiles?.includes("AUDITOR_INSTITUCIONAL"),
  );
  const contextoDocumentalQuery = useContextoDocumentalExpediente(
    id,
    Boolean(id && isSuccess && puedeOperar && !esTitular),
  );
  const derivacionInteligenteQuery = useQuery({
    queryKey: ["rutadoc", id, "derivacion-inteligente"],
    queryFn: ({ signal }) => obtenerContextoDerivacionInteligente(id!, signal),
    enabled: Boolean(id && isSuccess && esContextoInstitucional && !esTitular && !esSoloAdminTechDetalle),
    staleTime: 10_000,
    retry: false,
  });
  const derivacionEntrante = derivacionInteligenteQuery.data?.derivacion_entrante ?? null;
  const documentosAutonomosQuery = useListarDocumentosInstitucionales(
    { alcance: "AUTONOMOS" },
    Boolean(
      id &&
      isSuccess &&
      detalleData &&
      !["RESUELTO", "ARCHIVADO"].includes(detalleData.estadoActual) &&
      puedeOperar &&
      !esTitular &&
      verAsociarDocAutonomo
    ),
  );
  const vincularDocumentoMutation = useVincularExpedienteDocumento();
  const [docAutonomoSeleccionado, setDocAutonomoSeleccionado] = useState("");
  const [avisoVinculacionDoc, setAvisoVinculacionDoc] = useState<{ tipo: "ok" | "err"; texto: string } | null>(null);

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
          nombreCompleto?: string | null;
          personaNombre?: string | null;
          motivo: string;
          asignadoEn: string;
        } | null;
      }>(`/api/v1/expedientes/${encodeURIComponent(id!)}/asignacion`, { signal });
      return data;
    },
    enabled: Boolean(id) && usaResumen && puedeOperar && detalleData?.estadoActual === "EN_REVISION",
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
        motorDocumentalKeys.contextoExp(expId),
        ["rutadoc", expId, "derivacion-inteligente"],
        ["rutadoc", "bandeja"],
      ]),
  });

  const rolSubsanacionInstitucional = Boolean(usuario && usuario.rol === "MESA_PARTES");
  const tienePermisoSubsanacion =
    esTitular || (esContextoInstitucional && rolSubsanacionInstitucional);
  const capacidadesBackend = resumen.data?.accionesPermitidas ?? null;
  const puedeSubsanar = capacidadesBackend?.subsanar
    ? capacidadesBackend.subsanar.habilitado
    : tienePermisoSubsanacion && detalleData?.estadoActual === "OBSERVADO";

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
    if (detalleData?.areaActualId === areaId && detalleData?.areaActualNombre) {
      return detalleData.areaActualNombre;
    }
    if (tupaResumen?.unidadResponsableId === areaId && tupaResumen?.unidadResponsableNombre) {
      return tupaResumen.unidadResponsableNombre;
    }
    const encontrada = unidadesQuery.data?.find((u) => u.id === areaId);
    if (encontrada) return encontrada.nombre;
    const conocida = AREAS_INSTITUCIONALES.find((a) => a.id === areaId || a.codigo === areaId);
    if (conocida) return conocida.nombre;
    return "Unidad orgánica institucional";
  };

  const resolverCodigoArea = (areaId: string | null | undefined): string | null => {
    if (!areaId) return "MP";
    if (detalleData?.areaActualId === areaId && detalleData?.areaActualCodigo) {
      return detalleData.areaActualCodigo;
    }
    if (tupaResumen?.unidadResponsableId === areaId && tupaResumen?.unidadResponsableCodigo) {
      return tupaResumen.unidadResponsableCodigo;
    }
    const conocida = AREAS_INSTITUCIONALES.find((a) => a.id === areaId || a.codigo === areaId);
    return conocida?.codigo ?? null;
  };

  const resolverEtiquetaArea = (
    areaId: string | null | undefined,
    nombreExplicito?: string | null,
    codigoExplicito?: string | null,
  ): string => {
    const nombre = nombreExplicito || resolverNombreArea(areaId);
    const codigo = codigoExplicito || resolverCodigoArea(areaId);
    if (codigo && !nombre.includes(`(${codigo})`)) {
      return `${nombre} (${codigo})`;
    }
    return nombre;
  };

  // Coherencia estricta con backend: custodia orgánica, asignación activa y estado FSM
  const AREA_DIR_ID = "a0000000-0000-0000-0000-000000000002";
  const areaExpedienteId = detalleData?.areaActualId ?? null;
  const nombreAreaCustodia = resolverNombreArea(areaExpedienteId);
  const esAreaMesaODir =
    !areaExpedienteId ||
    areaExpedienteId === "Mesa de Partes" ||
    areaExpedienteId === "DIR" ||
    areaExpedienteId === AREA_DIR_ID;
  const esMismaArea = Boolean(
    usuario?.areaId && areaExpedienteId
      ? usuario.areaId === areaExpedienteId ||
          (usuario.areaId === AREA_DIR_ID && areaExpedienteId === "DIR")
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

  const tienePermisosExplicitosDerivar =
    Array.isArray(usuario?.permisos) || Array.isArray(usuario?.perfiles);
  const tieneFacultadDerivarFallback = Boolean(
    usuario &&
    (["DIRECTOR", "SECRETARIO", "MESA_PARTES"].includes(usuario.rol) ||
      (usuario.rol === "ESPECIALISTA" &&
        (!tienePermisosExplicitosDerivar ||
          usuario.permisos?.includes("EXPEDIENTE_DERIVAR") ||
          usuario.perfiles?.includes("GESTOR_AREA_ACADEMICA"))))
  );
  const tieneCustodiaDerivar = Boolean(
    esMismaArea ||
    (usuario?.rol === "MESA_PARTES" && detalleData?.estadoActual === "REGISTRADO")
  );
  const estadoPermiteDerivar = Boolean(
    detalleData?.estadoActual &&
    !["RESUELTO", "ARCHIVADO", "OBSERVADO", "SUBSANADO", "EN_FIRMA"].includes(detalleData.estadoActual)
  );
  const puedeDerivarFallback =
    puedeOperar &&
    tieneFacultadDerivarFallback &&
    tieneCustodiaDerivar &&
    estadoPermiteDerivar &&
    !bloqueadoPorPago &&
    !bloqueadoPorRequisitos &&
    !bloqueadoPorSubsanacion;
  const puedeDerivar = capacidadesBackend?.derivar
    ? capacidadesBackend.derivar.habilitado
    : puedeDerivarFallback;

  const tieneCustodiaObservar = Boolean(
    usuario &&
    (esMismaArea ||
      (usuario.rol === "MESA_PARTES" && detalleData?.estadoActual === "EN_CALIFICACION"))
  );
  const estadoPermiteObservar = debeUsarFallback
    ? Boolean(detalleData?.estadoActual !== "RESUELTO" && detalleData?.estadoActual !== "ARCHIVADO")
    : Boolean(detalleData?.estadoActual === "EN_CALIFICACION" || detalleData?.estadoActual === "EN_REVISION");
  const puedeObservarFallback = puedeOperar && tieneCustodiaObservar && estadoPermiteObservar;
  const puedeObservar = capacidadesBackend?.observar
    ? capacidadesBackend.observar.habilitado
    : puedeObservarFallback;

  const tieneFacultadAsignacion = Boolean(usuario && usuario.rol === "SECRETARIO");
  const puedeAsignarFallback =
    puedeOperar &&
    tieneFacultadAsignacion &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_REVISION";
  const puedeAsignar = capacidadesBackend?.asignar
    ? capacidadesBackend.asignar.habilitado
    : puedeAsignarFallback;

  const fichaNormativaExpediente = useMemo(() => {
    const cod = tupaResumen?.codigo || "";
    const den = tupaResumen?.denominacion || detalleData?.asunto || "";
    return obtenerFichaNormativaProcedimiento(cod, tupaResumen?.clasificacion, den);
  }, [tupaResumen, detalleData?.asunto]);

  const esTramiteIdiomas = useMemo(() => {
    const cod = (tupaResumen?.codigo || "").toLowerCase().trim();
    const den = (tupaResumen?.denominacion || detalleData?.asunto || "").toLowerCase().trim();
    if (!cod && !den) return false;
    return (
      ["p1-fila-06", "p1-fila-07", "p1-fila-08", "p1-fila-09"].includes(cod) ||
      /idioma|ingl[eé]s|portugu[eé]s/i.test(den)
    );
  }, [tupaResumen, detalleData?.asunto]);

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
    areaResponsableTecnicaId &&
    areaExpedienteId === areaResponsableTecnicaId
  );
  const evaluacionAcademicaPendiente = Boolean(
    requiereAtencionTecnica && !atencionTecnicaYaCompletada
  );
  const hayAsignacionEfectiva = Boolean(
    hayAsignacionActiva || flujoAtencion?.tieneAsignacion
  );

  // Solo el ESPECIALISTA en procedimientos con evaluación técnica intermedia emite dictamen técnico (/atender).
  const tieneRolAtencion = Boolean(requiereAtencionTecnica && usuario?.rol === "ESPECIALISTA");
  const cumpleAsignacionAtender = esUsuarioAsignado;
  const bloqueadoPorAreaTecnicaParaAtender = Boolean(
    requiereAtencionTecnica && !estaEnAreaTecnica
  );
  const puedeAtenderFallback =
    puedeOperar &&
    tieneRolAtencion &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_REVISION" &&
    !atencionTecnicaYaCompletada &&
    !bloqueadoPorAreaTecnicaParaAtender &&
    cumpleAsignacionAtender;
  const puedeAtender = capacidadesBackend?.atender
    ? capacidadesBackend.atender.habilitado
    : puedeAtenderFallback;

  const requiereAtencionPendienteFirma = evaluacionAcademicaPendiente;
  const puedeEnviarAFirmaFallback =
    puedeOperar &&
    tieneFacultadDespacho &&
    !esEspecialista &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_REVISION" &&
    !requiereAtencionPendienteFirma;
  const puedeEnviarAFirma = capacidadesBackend?.enviarAFirma
    ? capacidadesBackend.enviarAFirma.habilitado
    : puedeEnviarAFirmaFallback;

  const puedeResolverFallback =
    puedeResolver &&
    esMismaArea &&
    detalleData?.estadoActual === "EN_FIRMA" &&
    !evaluacionAcademicaPendiente;
  const puedeResolverEfectivo = capacidadesBackend?.resolver
    ? capacidadesBackend.resolver.habilitado
    : puedeResolverFallback;

  const tieneCustodiaArchivo = Boolean(
    esMismaArea || (usuario?.rol === "MESA_PARTES" && esAreaMesaODir)
  );
  const puedeArchivarFallback =
    puedeOperar &&
    tieneRolArchivo &&
    tieneCustodiaArchivo &&
    detalleData?.estadoActual === "RESUELTO";
  const puedeArchivar = capacidadesBackend?.archivar
    ? capacidadesBackend.archivar.habilitado
    : puedeArchivarFallback;

  const tieneCustodiaAcumular = Boolean(
    usuario && (esMismaArea || (usuario.rol === "MESA_PARTES" && esAreaMesaODir))
  );
  const puedeAcumularFallback =
    puedeOperar &&
    tieneCustodiaAcumular &&
    detalleData?.estadoActual !== "ARCHIVADO";
  const puedeAcumular = capacidadesBackend?.acumular
    ? capacidadesBackend.acumular.habilitado
    : puedeAcumularFallback;

  const puedeRecepcionarFallback =
    puedeOperar &&
    esMismaArea &&
    detalleData?.estadoActual === "DERIVADO";
  const puedeRecepcionar = capacidadesBackend?.recepcionar
    ? capacidadesBackend.recepcionar.habilitado
    : puedeRecepcionarFallback;

  const puedeIniciarRevisionFallback =
    puedeOperar &&
    detalleData?.estadoActual === "SUBSANADO" &&
    Boolean(
      usuario &&
      (esMismaArea ||
        (usuario.rol === "MESA_PARTES" && esAreaMesaODir))
    );
  const puedeIniciarRevision = capacidadesBackend?.iniciarRevision
    ? capacidadesBackend.iniciarRevision.habilitado
    : puedeIniciarRevisionFallback;

  const [iniciandoRevision, setIniciandoRevision] = useState(false);
  const [errorIniciarRevision, setErrorIniciarRevision] = useState<string | null>(null);
  const handleIniciarRevision = async () => {
    if (!id || iniciandoRevision || !puedeIniciarRevision) return;
    setIniciandoRevision(true);
    setErrorIniciarRevision(null);
    try {
      await apiClient.post(`/api/v1/expedientes/${id}/iniciar-revision`, {
        motivo: "Inicio formal de revisión tras subsanación",
      });
      await queryClient.invalidateQueries({ queryKey: ["rutadoc", id] });
      await queryClient.invalidateQueries({ queryKey: ["rutadoc", "bandeja"] });
    } catch (err: unknown) {
      console.error("Error al iniciar revisión:", err);
      setErrorIniciarRevision(
        err instanceof Error && err.message
          ? "No se pudo iniciar la revisión formal. Verifique permisos, custodia o estado actual del expediente."
          : "No se pudo iniciar la revisión formal."
      );
    } finally {
      setIniciandoRevision(false);
    }
  };

  const esEstadoConcluido =
    detalleData?.estadoActual === "RESUELTO" || detalleData?.estadoActual === "ARCHIVADO";
  const accionesCandidatas = [
    {
      nombre: "Derivar",
      tipo: "derivacion" as const,
      visible: capacidadesBackend?.derivar
        ? capacidadesBackend.derivar.visible
        : !esEstadoConcluido && (tieneFacultadDerivarFallback || !puedeOperar),
      ayuda: capacidadesBackend?.derivar?.motivo
        ? capacidadesBackend.derivar.motivo
        : !puedeOperar
          ? motivoBaseOperacion("No cuenta con permisos para derivar este expediente.")
          : !tieneFacultadDerivarFallback
            ? "El rol ESPECIALISTA no posee facultad explícita ni delegación vigente para derivar este expediente."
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
      visible: capacidadesBackend?.observar ? capacidadesBackend.observar.visible : !esEstadoConcluido,
      ayuda: capacidadesBackend?.observar?.motivo
        ? capacidadesBackend.observar.motivo
        : !puedeOperar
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
      visible: capacidadesBackend?.subsanar
        ? capacidadesBackend.subsanar.visible
        : !esEstadoConcluido &&
          (!resumen.data || (detalleData?.estadoActual === "OBSERVADO" && Boolean(tienePermisoSubsanacion || debeUsarFallback))),
      ayuda: capacidadesBackend?.subsanar?.motivo
        ? capacidadesBackend.subsanar.motivo
        : !tienePermisoSubsanacion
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
      visible: capacidadesBackend?.asignar
        ? capacidadesBackend.asignar.visible
        : !esEstadoConcluido && Boolean(puedeOperar && tieneFacultadAsignacion),
      ayuda: capacidadesBackend?.asignar?.motivo
        ? capacidadesBackend.asignar.motivo
        : !puedeOperar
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
      visible: capacidadesBackend?.atender
        ? capacidadesBackend.atender.visible
        : !esEstadoConcluido && Boolean(puedeOperar && tieneRolAtencion),
      ayuda: capacidadesBackend?.atender?.motivo
        ? capacidadesBackend.atender.motivo
        : !puedeOperar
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
                        : `El expediente se encuentra asignado a ${asignacionActiva?.nombreCompleto || asignacionActiva?.personaNombre || "otro especialista"}.`
                      : "Registrar dictamen e informe de atención técnica del expediente.",
      habilitado: puedeAtender,
      clase: "border-teal-800 bg-teal-800 text-white hover:bg-teal-900 focus-visible:outline-teal-700 shadow-xs",
    },
    {
      nombre: "Enviar a Firma",
      tipo: "enviar-a-firma" as const,
      visible: capacidadesBackend?.enviarAFirma
        ? capacidadesBackend.enviarAFirma.visible
        : !esEstadoConcluido && Boolean(puedeOperar && tieneFacultadDespacho && !esEspecialista),
      ayuda: capacidadesBackend?.enviarAFirma?.motivo
        ? capacidadesBackend.enviarAFirma.motivo
        : !puedeOperar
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
      visible: capacidadesBackend?.resolver
        ? capacidadesBackend.resolver.visible
        : !esEstadoConcluido && Boolean(puedeOperar && tieneFacultadFirmaResolucion),
      ayuda: capacidadesBackend?.resolver?.motivo
        ? capacidadesBackend.resolver.motivo
        : !puedeResolver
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
      visible: capacidadesBackend?.archivar
        ? capacidadesBackend.archivar.visible
        : detalleData?.estadoActual === "RESUELTO" && Boolean(puedeOperar && tieneRolArchivo),
      ayuda: capacidadesBackend?.archivar?.motivo
        ? capacidadesBackend.archivar.motivo
        : !puedeOperar
          ? motivoBaseOperacion("No cuenta con facultades para archivar formalmente el expediente.")
          : !tieneRolArchivo
            ? "El rol activo no posee facultades para el archivado formal del expediente."
            : !tieneCustodiaArchivo
              ? `No tiene custodia en ${nombreAreaCustodia} para archivar este expediente.`
              : detalleData?.estadoActual !== "RESUELTO"
                ? "Solo se pueden archivar expedientes en estado RESUELTO."
                : "Registrar ubicación de inventario físico y archivar expediente.",
      habilitado: puedeArchivar,
      clase: "border-amber-800 bg-amber-800 text-white hover:bg-amber-900 focus-visible:outline-amber-700 shadow-xs",
    },
    {
      nombre: "Acumular",
      tipo: "acumulacion" as const,
      visible: capacidadesBackend?.acumular ? capacidadesBackend.acumular.visible : !esEstadoConcluido,
      ayuda: capacidadesBackend?.acumular?.motivo
        ? capacidadesBackend.acumular.motivo
        : !puedeOperar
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
  const accionesDisponibles = accionesCandidatas.filter((accion) => accion.visible);
  const esAccionVisible = (tipo: (typeof accionesCandidatas)[number]["tipo"]) =>
    accionesCandidatas.some((accion) => accion.tipo === tipo && accion.visible);

  const areaOrigenLabel = useMemo(() => {
    const origenId = detalleData?.areaOrigenId ?? detalleData?.ultimoMovimiento?.areaOrigenId;
    const origenNombre = detalleData?.areaOrigenNombre ?? detalleData?.ultimoMovimiento?.areaOrigenNombre;
    if (origenNombre) return origenNombre;
    return origenId ? resolverNombreArea(origenId) : null;
  }, [detalleData, unidadesQuery.data]);

  const ubicacionActual = useMemo(() => {
    const areaActualLabel = resolverNombreArea(detalleData?.areaActualId);
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Archivo Central (Custodia Pasiva — Historial Inmutable)";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      const entregaTxt = resumen.data?.estadoEntregaDetalle ?? detalleData?.estadoEntregaDetalle ?? "Resolución emitida";
      return `${areaActualLabel} — ${entregaTxt}`;
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return `${areaActualLabel} (Despacho de Firma)`;
    }
    if (detalleData?.estadoActual === "DERIVADO") {
      return areaOrigenLabel && areaOrigenLabel !== areaActualLabel
        ? `En tránsito hacia ${areaActualLabel} (desde ${areaOrigenLabel}) — Recepción pendiente`
        : `En tránsito hacia ${areaActualLabel} — Recepción pendiente`;
    }
    if (detalleData?.estadoActual === "EN_REVISION") {
      return `Recibido — ${areaActualLabel} (Custodia activa)`;
    }
    if (detalleData?.estadoActual === "RECEPCIONADO" || detalleData?.estadoActual === "EN_CALIFICACION") {
      return `Recibido — ${areaActualLabel}`;
    }
    if (detalleData?.estadoActual === "OBSERVADO" || detalleData?.estadoActual === "SUBSANADO") {
      return `${areaActualLabel} (${detalleData.estadoActual === "OBSERVADO" ? "Observado" : "Subsanación pendiente de revisión"})`;
    }
    return areaActualLabel;
  }, [detalleData, areaOrigenLabel, resumen.data?.estadoEntregaDetalle, unidadesQuery.data]);

  const responsableActual = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Archivo Central (Solo consulta)";
    }
    const nombreAsignado =
      asignacionActiva?.nombreCompleto ||
      asignacionActiva?.personaNombre ||
      detalleData?.usuarioAsignadoNombre;
    if (detalleData?.estadoActual === "RESUELTO") {
      return nombreAsignado
        ? `Emitido · Último asignado: ${nombreAsignado}`
        : `${resolverNombreArea(detalleData?.areaActualId)} (Decisión emitida)`;
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return "Director General (Despacho de firma)";
    }
    if (detalleData?.estadoActual === "EN_REVISION") {
      if (nombreAsignado) {
        return `${nombreAsignado} (Asignado vigente)`;
      }
      return hayAsignacionActiva ? "Especialista asignado" : `Pendiente de asignación en ${resolverNombreArea(detalleData?.areaActualId)}`;
    }
    if (detalleData?.estadoActual === "DERIVADO") {
      return `Pendiente de recepción por ${resolverNombreArea(detalleData?.areaActualId)}`;
    }
    return "Operador de Mesa de Partes";
  }, [detalleData, asignacionActiva, hayAsignacionActiva, unidadesQuery.data]);

  const ultimaActuacion = useMemo(() => {
    const mov = detalleData?.ultimoMovimiento;
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Archivado formalmente en legajo institucional";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      return resumen.data?.estadoEntregaDetalle || "Acto administrativo emitido y firmado";
    }
    if (detalleData?.estadoActual === "EN_FIRMA") {
      return "Remitido formalmente a Despacho de Dirección para emisión de resolución y firma";
    }
    if (detalleData?.estadoActual === "EN_REVISION") {
      return `Recibido formalmente en ${resolverNombreArea(detalleData?.areaActualId)} y en atención`;
    }
    if (detalleData?.estadoActual === "DERIVADO") {
      const dest = resolverNombreArea(detalleData?.areaActualId);
      const motivoTxt = mov?.motivo ? ` (${mov.motivo})` : "";
      return areaOrigenLabel && areaOrigenLabel !== dest
        ? `Derivado de ${areaOrigenLabel} a ${dest} — En tránsito${motivoTxt}`
        : `Derivado formalmente a ${dest} — En tránsito${motivoTxt}`;
    }
    if (pagoConfirmado) {
      return "Pago de derecho verificado y confirmado por Tesorería";
    }
    if (bloqueadoPorPago) {
      return `Orden de pago emitida (${ordenPago?.codigoPago || "Pendiente"})`;
    }
    return `Expediente radicado formalmente (${formatearFechaLarga(detalleData?.fechaRadicacion || "")})`;
  }, [detalleData, pagoConfirmado, bloqueadoPorPago, ordenPago]);

  const siguienteAccion = useMemo(() => {
    if (detalleData?.estadoActual === "ARCHIVADO") {
      return "Trámite concluido (custodia pasiva definitiva)";
    }
    if (detalleData?.estadoActual === "RESUELTO") {
      const estadoEntrega = resumen.data?.estadoEntrega ?? detalleData?.estadoEntrega;
      if (estadoEntrega === "PENDIENTE_ENTREGA" || estadoEntrega === "DISPONIBLE_PARA_ENTREGA") {
        return resumen.data?.estadoEntregaDetalle ?? detalleData?.estadoEntregaDetalle ?? "Completar entrega o notificación al administrado antes de archivar";
      }
      return "Entrega registrada · Listo para inventario y archivo definitivo";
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
            return `Derivar a ${resolverEtiquetaArea(areaResponsableTecnicaId)} para evaluación académica`;
          }
          if (!hayAsignacionEfectiva) {
            return `Asignar especialista en ${resolverEtiquetaArea(areaResponsableTecnicaId)}`;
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
    resumen.data?.estadoEntrega,
    resumen.data?.estadoEntregaDetalle,
  ]);

  // Regla PM-5H-23 / PM-5H-24: Solo sugerir destino si proviene de configuración explícita verificable
  const destinoSugeridoId = tupaResumen?.unidadResponsableId ?? undefined;
  const destinoSugeridoNombre =
    tupaResumen?.unidadResponsableNombre ??
    (destinoSugeridoId ? resolverNombreArea(destinoSugeridoId) : undefined);

  const estadoInfo = humanizarEstado(detalleData?.estadoActual, esTitular);
  const cantidadDocs = foliacionResumen?.cantidadDocumentos ?? detalleData?.resumenDocumentos?.cantidadDocumentos ?? documentosAdjuntos.length ?? 0;
  const foliosAsignados = foliacionResumen?.totalFolios ?? detalleData?.resumenDocumentos?.totalFolios ?? 0;
  const esFoliadoCompleto = foliacionResumen?.cantidadFoliados ? foliacionResumen.cantidadFoliados >= cantidadDocs : foliosAsignados > 0;
  const areaResponsableConSigla = resolverEtiquetaArea(
    detalleData?.estadoActual === "ARCHIVADO" ? null : detalleData?.areaActualId,
    detalleData?.estadoActual === "ARCHIVADO" ? "Archivo Central" : detalleData?.areaActualNombre,
    detalleData?.estadoActual === "ARCHIVADO" ? "ARCH" : detalleData?.areaActualCodigo,
  );

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 pb-28 text-slate-800 overflow-x-hidden">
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
            {/* Si está en modo fallback (legacy), renderizamos estructura institucional limpia sin UUIDs visibles */}
            {debeUsarFallback ? (
              <section aria-label="Detalle legacy" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="text-2xl font-bold text-slate-900">Detalle de expediente</h1>
                    <h2 className="text-xl font-extrabold text-slate-800">{detalleData.cut}</h2>
                  </div>
                  <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${estadoInfo.badgeClass}`}>
                    <span className={`w-2 h-2 rounded-full ${estadoInfo.dotClass}`} aria-hidden="true"></span>
                    {estadoInfo.texto}
                  </span>
                </div>
                <p className="text-sm font-medium text-slate-700">{detalleData.asunto}</p>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <dt className="text-slate-400 font-semibold">Radicación</dt>
                    <dd className="font-medium text-slate-800"><FechaRutaDoc valor={detalleData.fechaRadicacion} /></dd>
                  </div>
                  <div>
                    <dt className="text-slate-400 font-semibold">Área actual</dt>
                    <dd className="font-medium text-slate-800">{areaResponsableConSigla}</dd>
                  </div>
                  {detalleData.programaEstudioNombre && (
                    <div>
                      <dt className="text-slate-400 font-semibold">Programa de estudios</dt>
                      <dd className="font-medium text-slate-800">
                        {detalleData.programaEstudioNombre}
                        {detalleData.programaEstudioCodigo ? ` (${detalleData.programaEstudioCodigo})` : ""}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-slate-400 font-semibold">Resumen documental</dt>
                    <dd className="font-medium text-slate-800">{`${cantidadDocs} ${cantidadDocs === 1 ? 'documento' : 'documentos'}, ${foliosAsignados} folios asignados`}</dd>
                  </div>
                </dl>
              </section>
            ) : (
              /* MODO OPERACIONAL MODERNO (/resumen) */
              <>
                {/* 2. CABECERA DEL EXPEDIENTE */}
                <header className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold uppercase tracking-wider text-slate-500">Expediente</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-700">{areaResponsableConSigla}</span>
                        {detalleData.programaEstudioNombre && (
                          <>
                            <span className="text-slate-400">·</span>
                            <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-semibold text-indigo-900">
                              {detalleData.programaEstudioNombre}
                              {detalleData.programaEstudioCodigo ? ` (${detalleData.programaEstudioCodigo})` : ""}
                            </span>
                          </>
                        )}
                      </div>
                      <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight break-words">
                        {detalleData.cut}
                      </h1>
                    </div>
                    <div className="shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${estadoInfo.badgeClass}`}
                      >
                        <span className={`w-2 h-2 rounded-full ${estadoInfo.dotClass}`} aria-hidden="true"></span>
                        {estadoInfo.texto}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <p className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                      {detalleData.asunto || tupaResumen?.denominacion || "Trámite documentario institucional"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-y-2 gap-x-4 pt-2.5 border-t border-slate-100 text-xs text-slate-600">
                    {detalleData.fechaPresentacion && (
                      <div>
                        <span className="text-slate-400">Presentado: </span>
                        <span className="font-medium text-slate-800">{formatearFechaLarga(detalleData.fechaPresentacion)}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-slate-400">Radicación legal: </span>
                      <span className="font-medium text-slate-800">{formatearFechaLarga(detalleData.fechaRadicacion)}</span>
                      {detalleData.fueraDeHorario && (
                        <span
                          title="Ingresado fuera del horario laboral institucional (Lun–Vie 08:00–16:30); el cómputo legal inicia al siguiente día hábil."
                          className="ml-1.5 inline-flex items-center rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                        >
                          Fuera de horario · día hábil siguiente
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-400">Área responsable: </span>
                      <span className="font-semibold text-slate-800">{areaResponsableConSigla}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Resumen: </span>
                      <span className="font-semibold text-slate-900">
                        {cantidadDocs} {cantidadDocs === 1 ? 'documento' : 'documentos'}, {foliosAsignados} folios asignados
                      </span>
                    </div>
                  </div>
                </header>

                {/* PANEL GUIADO PARA BIENES PRODUCTIVOS TUPA, ABASTECIMIENTO (PECOSA) Y TRÁMITES INTERÁREA */}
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
                      <p className="font-semibold text-slate-800 text-sm flex items-center gap-1.5 break-words">
                        <span>🏛️</span>
                        <span>{areaResponsableConSigla}</span>
                      </p>
                    </div>

                    {/* Responsable Actual */}
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Responsable Actual
                      </span>
                      <p className="font-semibold text-slate-800 text-sm flex items-center gap-1.5 break-words">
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
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1 min-w-0">
                      <span className="text-slate-400 font-bold uppercase tracking-wider text-[10px] block">
                        Última Actuación
                      </span>
                      <p className="font-medium text-slate-700 break-words leading-snug" title={ultimaActuacion}>
                        {ultimaActuacion}
                      </p>
                    </div>

                    {/* Siguiente Acción */}
                    <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-100 space-y-1 min-w-0">
                      <span className="text-blue-700 font-bold uppercase tracking-wider text-[10px] block">
                        Siguiente Acción Requerida
                      </span>
                      <p className="font-bold text-blue-950 break-words leading-snug" title={siguienteAccion}>
                        {siguienteAccion}
                      </p>
                    </div>
                  </div>

                  {/* Estado de Plazos, Incidencias y Modalidad de Entrega (sin conclusión automática por vencimiento) */}
                  {(resumen.data?.incidenciaPlazo && resumen.data.incidenciaPlazo !== "EN_PLAZO") || areaOrigenLabel ? (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                      {areaOrigenLabel ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-medium">
                          <span>Origen de movimiento:</span>
                          <strong className="text-slate-900">{areaOrigenLabel}</strong>
                        </span>
                      ) : <span />}

                      {resumen.data?.incidenciaPlazo && resumen.data.incidenciaPlazo !== "EN_PLAZO" && (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold ${
                            resumen.data.incidenciaPlazo === "PLAZO_ATENCION_VENCIDO" || resumen.data.incidenciaPlazo === "INASISTENCIA_REGISTRADA"
                              ? "bg-amber-50 border-amber-300 text-amber-900"
                              : resumen.data.incidenciaPlazo === "OBSERVADO" || resumen.data.incidenciaPlazo === "SUBSANACION_PENDIENTE"
                                ? "bg-yellow-50 border-yellow-300 text-yellow-900"
                                : resumen.data.incidenciaPlazo === "RESUELTO"
                                  ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                                  : "bg-slate-100 border-slate-300 text-slate-800"
                          }`}
                        >
                          {resumen.data.incidenciaPlazo === "OBSERVADO" && "Incidencia: Observado (espera subsanación)"}
                          {resumen.data.incidenciaPlazo === "SUBSANACION_PENDIENTE" && "Incidencia: Subsanación pendiente de revisión"}
                          {resumen.data.incidenciaPlazo === "PLAZO_ATENCION_VENCIDO" && "Plazo de atención vencido (sin abandono ni caducidad automática)"}
                          {resumen.data.incidenciaPlazo === "INASISTENCIA_REGISTRADA" && "Incidencia: Inasistencia registrada"}
                          {resumen.data.incidenciaPlazo === "RESUELTO" && (resumen.data.estadoEntregaDetalle ? `Resuelto — ${resumen.data.estadoEntregaDetalle}` : "Resuelto")}
                          {resumen.data.incidenciaPlazo === "ARCHIVADO" && "Archivado — Solo consulta"}
                        </span>
                      )}
                    </div>
                  ) : null}
                </section>

                {/* RECORRIDO INSTITUCIONAL BASADO EN EVIDENCIA REAL (RutaDoc / Workflow) */}
                {resumen.data?.recorridoInstitucional && (
                  <RecorridoTramiteStepper recorrido={resumen.data.recorridoInstitucional} />
                )}

                {/* PANEL ACADÉMICO CENTRO DE IDIOMAS (PROGRAMACIÓN, ASISTENCIA, NOTA MCER, NSP, INFORME) */}
                {id && esTramiteIdiomas && detalleData && (
                  <CentroIdiomasFlujoPanel
                    expedienteId={id}
                    codigoProcedimiento={tupaResumen?.codigo || null}
                    denominacionProcedimiento={tupaResumen?.denominacion || detalleData.asunto || null}
                    puedeOperar={puedeOperar}
                    rolUsuario={usuario?.rol || null}
                    usuarioId={usuario?.id || null}
                    usuarioAreaId={usuario?.areaId || null}
                    areaActualId={detalleData.areaActualId || null}
                    estadoRutaDoc={detalleData.estadoActual || null}
                  />
                )}

                {/* BANNER OBSERVADO (EN ESPERA DE SUBSANACIÓN CIUDADANA) */}
                {detalleData.estadoActual === "OBSERVADO" && resumen.data?.observacionActual && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 sm:p-5 space-y-2 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300">
                          ⚠ Observación Activa #{resumen.data.observacionActual.numeroObservacion}
                        </span>
                        <h3 className="text-sm font-bold text-amber-950 uppercase tracking-wide">
                          En espera de subsanación del administrado
                        </h3>
                      </div>
                      {resumen.data.observacionActual.areaObservacionNombre && (
                        <span className="text-xs font-semibold text-amber-900">
                          Unidad observadora: {resumen.data.observacionActual.areaObservacionNombre}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-amber-950 bg-white/80 rounded-lg border border-amber-200 px-3 py-2 whitespace-pre-line">
                      <strong>Motivo:</strong> {resumen.data.observacionActual.motivo}
                    </p>
                  </div>
                )}

                {/* BANNER SUBSANADO (PENDIENTE DE INICIAR REVISIÓN FORMAL) */}
                {detalleData.estadoActual === "SUBSANADO" && (
                  <div className="rounded-2xl border border-teal-300 bg-teal-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 shadow-xs">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-teal-600 animate-pulse" aria-hidden="true" />
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800 border border-teal-300">
                          {esTitular ? "✓ Subsanación Registrada" : "✓ Subsanado por Administrado"}
                        </span>
                        <h3 className="text-sm font-bold text-teal-950 uppercase tracking-wide">
                          {esTitular ? "Pendiente de nueva revisión por la institución" : "Pendiente de Inicio de Revisión"}
                        </h3>
                        {resumen.data?.observacionActual?.numeroConstancia && (
                          <span className="font-mono text-[11px] font-bold bg-white text-teal-900 border border-teal-200 rounded px-2 py-0.5">
                            {resumen.data.observacionActual.numeroConstancia}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-teal-900">
                        {esTitular
                          ? "Su subsanación ha sido ingresada formalmente. El personal institucional procederá con la revisión correspondiente."
                          : "El administrado completó el levantamiento de observaciones. Revise la respuesta y los adjuntos e inicie la revisión formal para reanudar la calificación."}
                      </p>
                      {resumen.data?.observacionActual && (
                        <div className="rounded-xl border border-teal-200 bg-white/85 p-3 space-y-1.5 text-xs text-slate-800">
                          <p className="text-[11px] text-slate-500">
                            <strong>Observación atendida:</strong> {resumen.data.observacionActual.motivo}
                          </p>
                          {resumen.data.observacionActual.motivoSubsanacion && (
                            <p className="text-slate-900 whitespace-pre-line">
                              <strong>Respuesta del administrado:</strong>{" "}
                              {resumen.data.observacionActual.motivoSubsanacion}
                            </p>
                          )}
                          {resumen.data.observacionActual.documentosSubsanacion &&
                            resumen.data.observacionActual.documentosSubsanacion.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {resumen.data.observacionActual.documentosSubsanacion.map((docSub) => {
                                  const matchDoc = (resumen.data?.documentos ?? []).find(
                                    (d) => d.idDocumento === docSub.documentoAdjuntoId,
                                  );
                                  return (
                                    <button
                                      key={docSub.documentoAdjuntoId}
                                      type="button"
                                      onClick={() => {
                                        if (matchDoc) {
                                          void handleVerPdf(matchDoc);
                                        }
                                      }}
                                      disabled={!matchDoc || cargandoAccionDoc?.id === docSub.documentoAdjuntoId}
                                      className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-60 cursor-pointer"
                                    >
                                      📄 {docSub.nombreArchivo} ({Math.max(1, Math.round(docSub.tamanoBytes / 1024))} KB)
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                        </div>
                      )}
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
                        {errorIniciarRevision && (
                          <p role="alert" className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                            {errorIniciarRevision}
                          </p>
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

                {/* BANNER OPERACIONAL SDA / ATENCIÓN SEGÚN ESTADO FSM */}
                {detalleData.estadoActual === "DERIVADO" && (
                  <div className="rounded-2xl border border-indigo-200 bg-indigo-50/90 p-4 sm:p-5 space-y-3 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 animate-pulse"></span>
                          <h3 className="text-sm font-bold text-indigo-950 uppercase tracking-wide">
                            Atención del Expediente — Pendiente de Recepción ({nombreAreaCustodia})
                          </h3>
                        </div>
                        <p className="text-xs text-indigo-900">
                          Este expediente fue derivado a su área. Verifique el proveído y actuados vinculados, y confirme la recepción formal para iniciar la evaluación técnica.
                        </p>
                      </div>
                      {puedeOperar && (
                        <div className="shrink-0 flex flex-col items-end gap-1">
                          <button
                            type="button"
                            disabled={acciones.recepcion.pending || !puedeRecepcionar}
                            onClick={
                              puedeRecepcionar
                                ? () => {
                                    const claveRec =
                                      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                                        ? `rec-${crypto.randomUUID()}`
                                        : `rec-${Date.now()}`;
                                    void acciones.recepcion.ejecutar({
                                      expediente: refExpediente,
                                      clave_idempotencia: claveRec,
                                    });
                                  }
                                : undefined
                            }
                            className="shrink-0 rounded-xl bg-indigo-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            {acciones.recepcion.pending ? "Recepcionando..." : "📥 Recepcionar Expediente"}
                          </button>
                          {!puedeRecepcionar && (
                            <span className="text-[11px] text-indigo-900">
                              Solo personal de {nombreAreaCustodia} puede recepcionar
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {derivacionEntrante && (
                      <div
                        data-testid="ficha-derivacion-entrante"
                        className="rounded-xl border border-indigo-200/80 bg-white/95 p-3 text-xs text-slate-800 space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          <div>
                            <span className="text-[11px] font-semibold text-slate-500 block">Remitente</span>
                            <span className="font-semibold text-slate-900">
                              {derivacionEntrante.remitente_nombre || "Operador de origen"}
                            </span>
                            {(derivacionEntrante.remitente_cargo || derivacionEntrante.remitente_rol) && (
                              <span className="block text-[11px] text-slate-600">
                                {[derivacionEntrante.remitente_cargo, derivacionEntrante.remitente_rol]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            )}
                          </div>
                          <div>
                            <span className="text-[11px] font-semibold text-slate-500 block">Área de origen y envío</span>
                            <span className="font-semibold text-slate-900">
                              {derivacionEntrante.area_origen_nombre || "Mesa de Partes"}
                              {derivacionEntrante.area_origen_codigo
                                ? ` (${derivacionEntrante.area_origen_codigo})`
                                : ""}
                            </span>
                            <span className="block text-[11px] text-slate-600">
                              {formatearFechaLarga(derivacionEntrante.fecha_hora_envio)}
                            </span>
                          </div>
                          <div>
                            <span className="text-[11px] font-semibold text-slate-500 block">Estado de entrega</span>
                            <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                              En tránsito — Pendiente de recepción
                            </span>
                          </div>
                        </div>

                        {derivacionEntrante.motivo && (
                          <div className="text-[11px] text-slate-700 border-t border-slate-100 pt-1.5">
                            <strong className="text-slate-600">Motivo / Disposición: </strong>
                            {derivacionEntrante.motivo}
                          </div>
                        )}

                        {derivacionEntrante.proveido && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                            <div className="text-[11px]">
                              <span className="font-semibold text-slate-600">Proveído emitido: </span>
                              <span className="font-bold text-indigo-950">
                                {derivacionEntrante.proveido.numero_documento || derivacionEntrante.proveido.asunto}
                              </span>
                              {derivacionEntrante.proveido.codigo_verificacion && (
                                <span className="ml-2 font-mono text-[10px] text-slate-500">
                                  ({derivacionEntrante.proveido.codigo_verificacion})
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!id) return;
                                try {
                                  const blob = await descargarProveidoDerivacionPdf(
                                    id,
                                    derivacionEntrante.movimiento_derivacion_id,
                                  );
                                  abrirBlobPdfEnNuevaPestana(
                                    blob,
                                    `proveido-${derivacionEntrante.proveido?.numero_documento || id.slice(0, 8)}.pdf`,
                                  );
                                } catch {
                                  // Silencioso en UI
                                }
                              }}
                              className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-900 hover:bg-indigo-100"
                            >
                              Ver Proveído PDF
                            </button>
                          </div>
                        )}

                        {derivacionEntrante.documentos_vinculados.length > 0 && (
                          <div className="text-[11px] text-slate-600 border-t border-slate-100 pt-1.5">
                            <strong>Documentos vinculados ({derivacionEntrante.documentos_vinculados.length}): </strong>
                            {derivacionEntrante.documentos_vinculados
                              .map((d) => `${d.nombreArchivo}${d.folios ? ` (${d.folios})` : ""}`)
                              .join(" · ")}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detalleData.estadoActual !== "DERIVADO" && derivacionEntrante?.acuse_recepcion && (
                  <div
                    data-testid="constancia-acuse-recepcion-interna"
                    className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-950 font-mono">
                          Acuse: {derivacionEntrante.acuse_recepcion.codigo_acuse}
                        </span>
                        <span className="font-bold text-emerald-950">
                          Recepción formal registrada en {derivacionEntrante.acuse_recepcion.area_receptora_nombre}
                        </span>
                      </div>
                      <p className="text-[11px] text-emerald-900">
                        Recibido por <strong>{derivacionEntrante.acuse_recepcion.receptor_nombre}</strong> (
                        {derivacionEntrante.acuse_recepcion.receptor_cargo}) el{" "}
                        {formatearFechaLarga(derivacionEntrante.acuse_recepcion.fecha_hora_recepcion)}
                        {derivacionEntrante.proveido?.numero_documento
                          ? ` · Proveído ${derivacionEntrante.proveido.numero_documento}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {derivacionEntrante.proveido && id && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const blob = await descargarProveidoDerivacionPdf(
                                id,
                                derivacionEntrante.movimiento_derivacion_id,
                              );
                              abrirBlobPdfEnNuevaPestana(
                                blob,
                                `proveido-${derivacionEntrante.proveido?.numero_documento || id.slice(0, 8)}.pdf`,
                              );
                            } catch {
                              // Silencioso en UI
                            }
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Ver Proveído PDF
                        </button>
                      )}
                      {id && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const blob = await descargarAcuseRecepcionPdf(
                                id,
                                derivacionEntrante.acuse_recepcion!.movimiento_recepcion_id,
                              );
                              abrirBlobPdfEnNuevaPestana(
                                blob,
                                `acuse-${derivacionEntrante.acuse_recepcion!.codigo_acuse}.pdf`,
                              );
                            } catch {
                              // Silencioso en UI
                            }
                          }}
                          className="rounded-lg border border-emerald-300 bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-950 hover:bg-emerald-200"
                        >
                          Ver Acuse de Recepción PDF
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {detalleData.estadoActual === "EN_REVISION" && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-600 animate-pulse"></span>
                        <h3 className="text-sm font-bold text-amber-950 uppercase tracking-wide">
                          {requiereAtencionTecnica
                            ? atencionTecnicaYaCompletada
                              ? "Revisión Técnica: Dictamen Registrado"
                              : !estaEnAreaTecnica
                                ? `Evaluación Técnica Pendiente — Remitir a ${resolverEtiquetaArea(areaResponsableTecnicaId)}`
                                : !hayAsignacionEfectiva
                                  ? `Evaluación en ${areaResponsableConSigla} — Pendiente de Asignación`
                                  : `Evaluación en ${areaResponsableConSigla} — En atención por Especialista`
                            : "Expediente en Calificación y Revisión"}
                        </h3>
                      </div>
                      <p className="text-xs text-amber-900">
                        {requiereAtencionTecnica
                          ? atencionTecnicaYaCompletada
                            ? esEspecialista
                              ? "✓ El dictamen de atención técnica fue registrado. El expediente se encuentra a disposición de la Secretaría del área para elevar a Despacho de Dirección."
                              : "✓ El dictamen de atención técnica fue registrado por el especialista. Proceda a elevar el expediente a Despacho de Dirección mediante 'Enviar a Firma'."
                            : !estaEnAreaTecnica
                              ? `El procedimiento requiere asignación y dictamen técnico obligatorio en ${resolverEtiquetaArea(areaResponsableTecnicaId)} antes de poder elevarse a firma o resolverse. Derive el expediente a dicha unidad.`
                              : !hayAsignacionEfectiva
                                ? "La Secretaría del área debe asignar formalmente un especialista antes de registrar el dictamen técnico."
                                : `Especialista asignado (${asignacionActiva?.nombreCompleto || asignacionActiva?.personaNombre || "asignado"}). Registre el dictamen técnico para habilitar el envío a firma.`
                          : "El expediente se encuentra en revisión. Una vez evaluado, remítalo a despacho mediante 'Enviar a Firma' para su resolución."}
                      </p>
                    </div>
                    {puedeOperar && (
                      <div className="flex flex-wrap items-center gap-2">
                        {evaluacionAcademicaPendiente && !estaEnAreaTecnica && esAccionVisible("derivacion") && (
                          <button
                            type="button"
                            disabled={!puedeDerivar}
                            onClick={puedeDerivar ? () => setModal("derivacion") : undefined}
                            className="shrink-0 rounded-xl bg-blue-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            🚀 Derivar a {resolverCodigoArea(areaResponsableTecnicaId) || "unidad técnica"}
                          </button>
                        )}
                        {esAccionVisible("asignacion") && (!requiereAtencionTecnica || estaEnAreaTecnica) && (
                          <button
                            type="button"
                            disabled={!puedeAsignar}
                            onClick={puedeAsignar ? () => setModal("asignacion") : undefined}
                            title={!puedeAsignar ? `Custodia actual en ${nombreAreaCustodia}` : undefined}
                            className="shrink-0 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-800 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            👤 Asignar Especialista
                          </button>
                        )}
                        {requiereAtencionTecnica && !atencionTecnicaYaCompletada && estaEnAreaTecnica && esAccionVisible("atender") && (
                          <>
                            <button
                              type="button"
                              disabled={!puedeAtender}
                              onClick={puedeAtender ? () => { setModoAtencionModal("dictamen"); setModal("atender"); } : undefined}
                              title={
                                !puedeAtender
                                  ? !cumpleAsignacionAtender
                                    ? hayAsignacionActiva
                                      ? `Asignado a ${asignacionActiva?.nombreCompleto || asignacionActiva?.personaNombre || "otro especialista"}`
                                      : "Requiere asignación formal previa"
                                    : "Sin permiso para atender en este estado"
                                  : undefined
                              }
                              className="shrink-0 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-900 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                            >
                              📝 Registrar Dictamen Técnico
                            </button>
                            {esTramiteIdiomas && (
                              <button
                                type="button"
                                disabled={!puedeAtender}
                                onClick={puedeAtender ? () => { setModoAtencionModal("nsp"); setModal("atender"); } : undefined}
                                className="shrink-0 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800 hover:bg-rose-100 transition shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                ⚠ Registrar Inasistencia (NSP)
                              </button>
                            )}
                          </>
                        )}
                        {(!requiereAtencionTecnica || atencionTecnicaYaCompletada) &&
                          esAccionVisible("enviar-a-firma") && (
                          <button
                            type="button"
                            disabled={!puedeEnviarAFirma}
                            onClick={puedeEnviarAFirma ? () => setModal("enviar-a-firma") : undefined}
                            className="shrink-0 rounded-xl bg-violet-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-violet-800 transition shadow-xs disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            🚀 Enviar a Firma (Dirección)
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detalleData.estadoActual === "RESUELTO" && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-xs">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-600"></span>
                        <h3 className="text-sm font-bold text-emerald-950 uppercase tracking-wide">
                          Expediente Atendido y Resuelto
                        </h3>
                      </div>
                      <p className="text-xs text-emerald-900">
                        {puedeArchivar
                          ? "Resolución emitida y notificación enviada al solicitante. El expediente ya puede pasar a archivo."
                          : capacidadesBackend?.archivar?.motivo ??
                            "El expediente fue resuelto. Completa las verificaciones pendientes para proceder con el archivo."}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {documentoResolucionFirmada && (
                        <button
                          type="button"
                          onClick={() => void handleVerPdf(documentoResolucionFirmada)}
                          disabled={cargandoAccionDoc?.id === documentoResolucionFirmada.idDocumento}
                          className="shrink-0 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 transition shadow-xs disabled:opacity-50"
                        >
                          {cargandoAccionDoc?.id === documentoResolucionFirmada.idDocumento &&
                          cargandoAccionDoc.tipo === "preview"
                            ? "Abriendo PDF..."
                            : "📄 Ver documento firmado (PDF)"}
                        </button>
                      )}
                      {documentoEntregableEscaneado && (
                        <button
                          type="button"
                          onClick={() => void handleVerPdf(documentoEntregableEscaneado)}
                          disabled={cargandoAccionDoc?.id === documentoEntregableEscaneado.idDocumento}
                          className="shrink-0 rounded-xl border border-emerald-700 bg-white px-4 py-2.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100 transition shadow-xs disabled:opacity-50"
                        >
                          {cargandoAccionDoc?.id === documentoEntregableEscaneado.idDocumento &&
                          cargandoAccionDoc.tipo === "preview"
                            ? "Abriendo..."
                            : "📄 Ver documento entregado (PDF)"}
                        </button>
                      )}
                      {esContextoInstitucional &&
                        !esTitular &&
                        usuario?.rol &&
                        ["DIRECTOR", "SECRETARIO", "MESA_PARTES", "ADMINISTRADOR"].includes(usuario.rol) && (
                          <>
                            <input
                              ref={entregableInputRef}
                              type="file"
                              accept="application/pdf"
                              className="hidden"
                              onChange={(e) => void handleSubirEntregableEscaneado(e.target.files?.[0] ?? null)}
                            />
                            <button
                              type="button"
                              disabled={subiendoEntregable}
                              onClick={() => entregableInputRef.current?.click()}
                              className="shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition disabled:opacity-50"
                            >
                              {subiendoEntregable ? "Subiendo PDF..." : "📎 Adjuntar documento escaneado (PDF)"}
                            </button>
                          </>
                        )}
                      {errorEntregable && (
                        <span className="text-[11px] font-medium text-rose-700">{errorEntregable}</span>
                      )}
                      {esAccionVisible("archivar") && (puedeArchivar || Boolean(capacidadesBackend?.archivar?.prevalidacion)) && (
                        <button
                          type="button"
                          onClick={() => setModal("archivar")}
                          className={`shrink-0 rounded-xl px-4 py-2.5 text-xs font-bold transition shadow-xs ${
                            puedeArchivar
                              ? "bg-amber-800 text-white hover:bg-amber-900"
                              : "border border-amber-400 bg-amber-100 text-amber-950 hover:bg-amber-200"
                          }`}
                        >
                          {puedeArchivar ? "🗄️ Archivar Expediente" : "📋 Revisar Requisitos de Archivo"}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {detalleData.estadoActual === "ARCHIVADO" && (() => {
                  const archInfo = resumen.data?.archivoInstitucional ?? detalleData.archivoInstitucional ?? null;
                  return (
                    <div className="rounded-2xl border border-slate-300 bg-slate-100/90 p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-slate-700"></span>
                          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                            Expediente Archivado Automáticamente
                          </h3>
                          {archInfo?.codigoArchivo && (
                            <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-900">
                              {archInfo.codigoArchivo}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-700">
                          Trámite cerrado en estado terminal ARCHIVADO. Clasificación documental registrada en el Archivo Institucional.
                        </p>
                        {archInfo && (
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-700 pt-1">
                            {archInfo.serieCodigo && (
                              <span>
                                <strong className="text-slate-900">Serie CCD:</strong> {archInfo.serieCodigo} — {archInfo.serieNombre}
                              </span>
                            )}
                            {archInfo.estante && (
                              <span>
                                <strong className="text-slate-900">Ubicación:</strong> {archInfo.estante} / {archInfo.balda} / {archInfo.caja}
                              </span>
                            )}
                            {archInfo.resumenHistorial && (
                              <span className="text-slate-600">{archInfo.resumenHistorial}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {documentoResolucionFirmada && (
                          <button
                            type="button"
                            onClick={() => void handleVerPdf(documentoResolucionFirmada)}
                            disabled={cargandoAccionDoc?.id === documentoResolucionFirmada.idDocumento}
                            className="shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 transition shadow-xs disabled:opacity-50"
                          >
                            {cargandoAccionDoc?.id === documentoResolucionFirmada.idDocumento &&
                            cargandoAccionDoc.tipo === "preview"
                              ? "Abriendo PDF..."
                              : "Ver documento firmado (PDF)"}
                          </button>
                        )}
                        {documentoEntregableEscaneado && (
                          <button
                            type="button"
                            onClick={() => void handleVerPdf(documentoEntregableEscaneado)}
                            disabled={cargandoAccionDoc?.id === documentoEntregableEscaneado.idDocumento}
                            className="shrink-0 rounded-xl border border-slate-400 bg-white px-4 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 transition shadow-xs disabled:opacity-50"
                          >
                            {cargandoAccionDoc?.id === documentoEntregableEscaneado.idDocumento &&
                            cargandoAccionDoc.tipo === "preview"
                              ? "Abriendo..."
                              : "Ver documento entregado (PDF)"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* 3. RESUMEN SUPERIOR: DOS TARJETAS COMPACTAS (SOLICITANTE + TRÁMITE) */}
                <section aria-label="Resumen operativo" className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Tarjeta Solicitante */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Solicitante
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {solicitanteResumen?.condicionInstitucional && (
                            <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                              {solicitanteResumen.condicionInstitucional}
                            </span>
                          )}
                          {solicitanteResumen?.vinculoVerificado ? (
                            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              ✓ Vínculo institucional verificado
                            </span>
                          ) : solicitanteResumen?.estadoVinculacion === "VINCULO_POR_VERIFICAR" ? (
                            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              Vínculo pendiente de verificación
                            </span>
                          ) : solicitanteResumen?.estadoVinculacion === "SOLO_CUENTA_CIUDADANA" || solicitanteResumen?.cuentaActiva ? (
                            <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                              Cuenta ciudadana registrada
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          {solicitanteResumen?.nombreCompleto
                            ? formatoNombre(solicitanteResumen.nombreCompleto)
                            : "Solicitante no identificado"}
                        </h2>
                        <p className="text-xs text-slate-600 font-mono mt-0.5">
                          {solicitanteResumen?.tipoDocumento || "DNI"}:{" "}
                          <span className="font-semibold text-slate-800">
                            {solicitanteResumen?.documentoEnmascarado || "No registrado"}
                          </span>
                        </p>
                      </div>
                      <div className="space-y-1 text-xs text-slate-600 pt-2 border-t border-slate-100">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-slate-400 shrink-0">Correo:</span>
                          <span className="text-slate-800 font-medium break-all">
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
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Procedimiento TUPA
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tupaResumen?.codigo && (
                            <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
                              TUPA {tupaResumen.codigo}
                            </span>
                          )}
                          {(tupaResumen?.versionCodigo || tupaResumen?.versionRevision) && (
                            <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              {[tupaResumen.versionCodigo, tupaResumen.versionRevision ? `Rev. ${tupaResumen.versionRevision}` : null]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          )}
                        </div>
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-slate-900 line-clamp-2">
                          {tupaResumen?.denominacion || detalleData.asunto || "Trámite General"}
                        </h2>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {humanizarClasificacion(tupaResumen?.clasificacion)}
                          {tupaResumen?.unidadResponsableNombre && (
                            <span className="text-slate-500">
                              {" · "}Unidad TUPA: {tupaResumen.unidadResponsableNombre}
                              {tupaResumen.unidadResponsableCodigo ? ` (${tupaResumen.unidadResponsableCodigo})` : ""}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-2 border-t border-slate-100 text-xs">
                        <div>
                          <span className="text-slate-400 block text-[11px]">Plazo de ley:</span>
                          <span className="font-semibold text-slate-800">
                            {tupaResumen?.plazoDias ? `${tupaResumen.plazoDias} días hábiles` : "30 días hábiles"}
                          </span>
                          {slaResumen?.fechaLimite && (
                            <span
                              className="block text-[11px] text-slate-500"
                              title={slaResumen.notaCalendario ?? undefined}
                            >
                              {slaResumen.estadoCalendario === "OFICIAL_INSTITUCIONAL"
                                ? `Límite: ${formatearFechaCorta(slaResumen.fechaLimite)}`
                                : `Límite referencial: ${formatearFechaCorta(slaResumen.fechaLimite)}`}
                            </span>
                          )}
                          {slaResumen?.estadoCalendario === "PROVISIONAL_BASE_LEGAL_PERU" && (
                            <span className="block text-[10px] text-amber-700">
                              Descuenta feriados Perú; calendario interno pendiente
                            </span>
                          )}
                          {slaResumen?.suspendidoActualmente && (
                            <span className="block text-[10px] font-semibold text-indigo-700">
                              Plazo suspendido por observación
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Derecho de tramitación:</span>
                          <span className="font-semibold text-slate-800">
                            {tupaResumen?.costo && tupaResumen.costo > 0
                              ? `S/ ${tupaResumen.costo.toFixed(2)}`
                              : "Gratuito"}
                          </span>
                          {tieneCostoTupa && (
                            <span className={`block text-[11px] font-medium ${pagoConfirmado ? "text-emerald-700" : "text-amber-700"}`}>
                              {pagoConfirmado
                                ? "Pago confirmado en Tesorería"
                                : ordenPago
                                  ? `Orden ${etiquetaExpediente(ordenPago.estado)}`
                                  : "Pendiente de pago"}
                            </span>
                          )}
                        </div>
                        {detalleData.canalIngreso && (
                          <div>
                            <span className="text-slate-400 block text-[11px]">Canal de ingreso:</span>
                            <span className="font-medium text-slate-800">
                              {etiquetaExpediente(detalleData.canalIngreso)}
                            </span>
                          </div>
                        )}
                        {detalleData.modalidadEntrega && (
                          <div>
                            <span className="text-slate-400 block text-[11px]">Entrega del resultado:</span>
                            <span className="font-medium text-slate-800">
                              {etiquetaExpediente(detalleData.modalidadEntrega)}
                            </span>
                          </div>
                        )}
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
                              {humanizarClasificacionDocumentoAdjunto(doc)}
                            </span>
                            {doc.origenEtiqueta && (
                              <span className="rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] text-indigo-800 font-medium">
                                {doc.origenEtiqueta}
                              </span>
                            )}
                            {doc.clasificacionRectificada?.aplicada && (
                              <span
                                className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] text-amber-900 font-medium"
                                title={doc.clasificacionRectificada.motivo}
                              >
                                Clasificación rectificada (registro histórico intacto)
                              </span>
                            )}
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

                          {/* Integridad verificada */}
                          <div className="flex items-center gap-2 pt-0.5">
                            {doc.sha256?.trim().toLowerCase() === "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" || doc.tamanoBytes <= 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                ⚠ Archivo sin contenido disponible
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                ✓ Integridad verificada
                              </span>
                            )}
                            {doc.sha256 && (
                              <button
                                type="button"
                                onClick={() => toggleSha(doc.idDocumento)}
                                className="text-[11px] text-slate-500 hover:text-slate-800 underline transition"
                              >
                                {expandirShaDoc[doc.idDocumento] ? "Ocultar detalles" : "Detalles técnicos"}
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
                ) : requisitosQuery.isError ? (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 text-xs text-amber-950">
                    {(requisitosQuery.error as { status?: number })?.status === 403
                      ? "Su usuario no cuenta con custodia o asignación vigente para consultar los requisitos de este expediente."
                      : "No fue posible cargar el detalle de requisitos en este momento. Intente nuevamente."}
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
                                        💳 Recibo {evid.ordenPago.codigoPago} (S/ {evid.ordenPago.monto.toFixed(2)}) - {evid.ordenPago.estado}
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
                        {puedeGestionarDevoluciones && saldosQuery.data?.ordenes?.some((o) => (o.saldoDevolvible ?? 0) > 0) && (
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
                          {pagoConfirmado && puedeGestionarPagosExpediente && (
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
                                  Monto: <strong>S/ {ord.monto.toFixed(2)}</strong>
                                  {ord.codigoRecibo ? ` · Recibo: ${ord.codigoRecibo}` : ""}
                                  {ord.fechaPago ? ` · Fecha: ${formatearFechaLarga(ord.fechaPago)}` : ""}
                                </p>
                                {ord.estado === "CONFIRMADO" && (
                                  <p className="text-[11px] text-teal-800">
                                    Saldo devolvible de esta orden: <strong>S/ {ord.saldoDevolvible.toFixed(2)}</strong>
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
                                          moneda: "PEN",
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
                                {puedeGestionarDevoluciones && ord.estado === "CONFIRMADO" && ord.saldoDevolvible > 0 && (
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
                        {puedeGestionarPagosExpediente && (
                          <button
                            type="button"
                            disabled={generandoOrden}
                            onClick={() => void handleGenerarOrdenPago()}
                            className="shrink-0 rounded-xl bg-blue-800 px-4 py-2 text-xs font-bold text-white hover:bg-blue-900 transition shadow-xs disabled:opacity-50"
                          >
                            {generandoOrden ? "Generando..." : "Generar orden de pago"}
                          </button>
                        )}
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
                                : "Pago Digital QR"}
                            {ordenPago.fechaPago ? ` · Fecha: ${formatearFechaLarga(ordenPago.fechaPago)}` : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setModalReciboDetalle({
                                ...ordenPago,
                                codigoExpediente: ordenPago.codigoExpediente || detalleData.cut,
                                solicitanteNombre:
                                  ordenPago.solicitanteNombre ||
                                  solicitanteResumen?.nombreCompleto ||
                                  "Administrado",
                                documentoEnmascarado:
                                  ordenPago.documentoEnmascarado ||
                                  solicitanteResumen?.documentoEnmascarado ||
                                  "---",
                              })
                            }
                            className="shrink-0 rounded-xl border border-emerald-700 bg-white px-3.5 py-1.5 text-xs font-bold text-emerald-900 hover:bg-emerald-50 transition shadow-xs"
                          >
                            Ver Recibo Oficial
                          </button>
                          {puedeGestionarDevoluciones && (
                            <button
                              type="button"
                              onClick={() => handleAbrirSolicitarDevolucion(ordenPago.ordenPagoId)}
                              className="shrink-0 rounded-xl border border-teal-700 bg-teal-50 px-3.5 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100 transition shadow-xs"
                            >
                              ↩️ Solicitar Devolución
                            </button>
                          )}
                          {puedeGestionarPagosExpediente && (
                            <button
                              type="button"
                              onClick={handleAbrirPagoAdicionalDirecto}
                              className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 transition shadow-xs"
                            >
                              + Registrar Pago Adicional
                            </button>
                          )}
                          {!consultarPagoBajoDemanda && puedeGestionarPagosExpediente && (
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

              {/* 5.4B PREPARACIÓN DE CERTIFICADO DE ESTUDIOS (BLOQUE 5A - p4-fila-06) */}
              {puedeOperar &&
                !esTitular &&
                id &&
                String(tupaResumen?.denominacion || tupaLegacy.data?.tupa?.denominacion || "")
                  .toLowerCase()
                  .includes("certificado") && <CertificadoEstudiosPanel expedienteId={id} />}

              {/* 5.4C CONSTANCIA INSTITUCIONAL PROVISIONAL (BLOQUE 5B-2 - p4-fila-02) */}
              {puedeOperar &&
                !esTitular &&
                id &&
                String(tupaResumen?.denominacion || tupaLegacy.data?.tupa?.denominacion || "")
                  .toLowerCase()
                  .includes("constancia") && (() => {
                  const constanciaVinculada = (contextoDocumentalQuery.data?.documentos_vinculados ?? []).find(
                    (d) => d.tipo_documental_codigo === "CONST",
                  );
                  return (
                    <section
                      aria-label="Preparación de Constancia Institucional"
                      data-testid="panel-expediente-constancia-bloque5b2"
                      className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 sm:p-5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-bold">
                              DOCUMENTO INSTITUCIONAL
                            </span>
                            <h2 className="text-sm font-bold text-slate-900">
                              Constancia Institucional Provisional ({tupaResumen?.codigo || "CONST"})
                            </h2>
                          </div>
                          <p className="text-xs text-slate-700 mt-1">
                            La constancia se prepara dentro de este mismo expediente sin generar un nuevo código de trámite. Requiere verificación previa de Tesorería, Biblioteca y Laboratorios.
                          </p>
                        </div>
                        {constanciaVinculada ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/documentos/institucionales/${constanciaVinculada.documento_interno_id}`)}
                            className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 transition shrink-0"
                          >
                            Abrir Constancia ({constanciaVinculada.estado})
                          </button>
                        ) : !esEstadoConcluido && (
                          <button
                            type="button"
                            onClick={() => {
                              const params = new URLSearchParams({
                                expedienteId: detalleData.idExpediente,
                                cut: detalleData.cut,
                                tipo: "CONST",
                                ...(detalleData.areaActualId ? { areaEmisoraId: detalleData.areaActualId } : {}),
                                ...(tupaResumen?.codigo ? { tupaCodigo: tupaResumen.codigo } : {}),
                              });
                              navigate(`/documentos/institucionales/nuevo?${params.toString()}`);
                            }}
                            className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 transition shrink-0"
                          >
                            + Preparar Constancia (CONST)
                          </button>
                        )}
                      </div>
                    </section>
                  );
                })()}

              {/* 5.5 CONTEXTO DOCUMENTAL Y SUSTENTO DE ACTUACIONES (DOCUCORE) */}
              {puedeOperar && !esTitular && (() => {
                const permiteRedactarEnEtapa =
                  !esEstadoConcluido && detalleData.estadoActual !== "EN_FIRMA";
                const denomTupa = String(
                  tupaResumen?.denominacion || tupaLegacy.data?.tupa?.denominacion || ""
                ).toLowerCase();
                const esTramiteConstancia = denomTupa.includes("constancia");
                const tiposPermitidosFiltrados = (
                  contextoDocumentalQuery.data?.tipos_permitidos_area ?? []
                ).filter((t) => {
                  if (t.codigo === "CONST" && !esTramiteConstancia) return false;
                  if (t.codigo === "RES" && !tieneFacultadFirmaResolucion) return false;
                  if (t.codigo === "INF" && !requiereAtencionTecnica) return false;
                  return true;
                });
                const docsVinculados = contextoDocumentalQuery.data?.documentos_vinculados ?? [];
                const mostrarSeccion =
                  permiteRedactarEnEtapa ||
                  docsVinculados.length > 0 ||
                  contextoDocumentalQuery.isLoading;

                if (!mostrarSeccion) return null;

                return (
                <section aria-label="Documentos institucionales vinculados" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-col gap-3 border-b border-slate-100 pb-3">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-slate-900">
                        Documentos Institucionales del Expediente
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {permiteRedactarEnEtapa
                          ? "Redacte o vincule los documentos institucionales que correspondan a esta etapa del trámite."
                          : "Documentos internos emitidos o vinculados durante la tramitación del expediente."}
                      </p>
                    </div>
                    {permiteRedactarEnEtapa && tiposPermitidosFiltrados.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {tiposPermitidosFiltrados.map((t) => (
                          <button
                            key={t.codigo}
                            type="button"
                            onClick={() => {
                              const params = new URLSearchParams({
                                expedienteId: detalleData.idExpediente,
                                cut: detalleData.cut,
                                tipo: t.codigo,
                                ...(detalleData.areaActualId ? { areaEmisoraId: detalleData.areaActualId } : {}),
                              });
                              navigate(`/documentos/institucionales/nuevo?${params.toString()}`);
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition shadow-2xs"
                          >
                            + Redactar {etiquetaExpediente(t.codigo)}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Asociar documento institucional autónomo existente al expediente */}
                  {permiteRedactarEnEtapa && (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3 text-xs space-y-2">
                      {!verAsociarDocAutonomo ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-600">
                            ¿Desea respaldar el trámite con un documento ya emitido en su unidad?
                          </span>
                          <button
                            type="button"
                            onClick={() => setVerAsociarDocAutonomo(true)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                          >
                            + Asociar documento existente
                          </button>
                        </div>
                      ) : documentosAutonomosQuery.isLoading ? (
                        <p className="text-xs text-slate-500">Consultando documentos disponibles de la unidad...</p>
                      ) : (documentosAutonomosQuery.data?.registros?.filter((d) => d.estado !== "ANULADO").length ?? 0) === 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-500 italic">
                            No hay documentos disponibles para asociar en este momento.
                          </span>
                          <button
                            type="button"
                            onClick={() => setVerAsociarDocAutonomo(false)}
                            className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 underline"
                          >
                            Ocultar
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <label htmlFor="vincular-doc-autonomo" className="font-semibold text-slate-700 shrink-0">
                            Asociar documento existente:
                          </label>
                          <select
                            id="vincular-doc-autonomo"
                            value={docAutonomoSeleccionado}
                            onChange={(e) => setDocAutonomoSeleccionado(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            <option value="">-- Seleccione un documento de su unidad --</option>
                            {(documentosAutonomosQuery.data?.registros ?? [])
                              .filter((d) => d.estado !== "ANULADO")
                              .map((d) => (
                                <option key={d.documento_interno_id} value={d.documento_interno_id}>
                                  [{d.tipo_documental_codigo} · {d.estado}] {d.numero_documento || "Borrador"} — {d.asunto}
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            disabled={!docAutonomoSeleccionado || vincularDocumentoMutation.isPending}
                            onClick={async () => {
                              if (!docAutonomoSeleccionado || !id) return;
                              setAvisoVinculacionDoc(null);
                              try {
                                await vincularDocumentoMutation.mutateAsync({
                                  documentoId: docAutonomoSeleccionado,
                                  expediente_id: id,
                                });
                                setDocAutonomoSeleccionado("");
                                setAvisoVinculacionDoc({
                                  tipo: "ok",
                                  texto: "Documento asociado correctamente al expediente.",
                                });
                              } catch (err: unknown) {
                                setAvisoVinculacionDoc({
                                  tipo: "err",
                                  texto: err instanceof Error ? err.message : "No fue posible asociar el documento.",
                                });
                              }
                            }}
                            className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition"
                          >
                            {vincularDocumentoMutation.isPending ? "Asociando..." : "Asociar al expediente"}
                          </button>
                        </div>
                      )}
                      {avisoVinculacionDoc && (
                        <p className={`text-[11px] font-medium ${avisoVinculacionDoc.tipo === "ok" ? "text-emerald-800" : "text-rose-700"}`}>
                          {avisoVinculacionDoc.texto}
                        </p>
                      )}
                    </div>
                  )}

                  {permiteRedactarEnEtapa && contextoDocumentalQuery.data?.sustento_atencion && (() => {
                    const sa = contextoDocumentalQuery.data.sustento_atencion;
                    if (!requiereAtencionTecnica && !sa.informe_principal) return null;
                    const estadoVisualOk = sa.actuacion_atencion_registrada && sa.informe_sustento_valido;
                    return (
                    <div
                      data-testid="panel-sustento-atencion-tecnica"
                      className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                        estadoVisualOk
                          ? "border-emerald-200 bg-emerald-50/70"
                          : "border-slate-200 bg-slate-50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold uppercase tracking-wide text-slate-900">
                          Sustento Documental de Atención Técnica
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            estadoVisualOk
                              ? "bg-emerald-100 text-emerald-900"
                              : "bg-slate-200 text-slate-800"
                          }`}
                        >
                          {estadoVisualOk
                            ? "Sustento registrado"
                            : "Atención técnica en curso"}
                        </span>
                      </div>
                      {sa.informe_principal ? (
                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700 space-y-0.5">
                          <div className="font-semibold text-slate-900">
                            Informe v{sa.informe_principal.version_documental} ·{" "}
                            {etiquetaExpediente(sa.informe_principal.estado_revision)} ·{" "}
                            {sa.informe_principal.asunto}
                          </div>
                          <div>
                            Elaborado por: {sa.informe_principal.autor_nombre || "No registrado"} ·
                            Revisado por: {sa.informe_principal.revisado_por_nombre || "Pendiente de revisión independiente"}
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-600">
                          Este procedimiento requiere un Informe Técnico antes de elevarlo a firma.
                        </p>
                      )}
                      {sa.bloqueos.length > 0 && (
                        <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-700">
                          {sa.bloqueos.map((b) => (
                            <li key={b.codigo}>
                              <strong>{ETIQUETAS_BLOQUEO_DOCUCORE[b.codigo] ?? etiquetaExpediente(b.codigo)}:</strong> {b.detalle}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    );
                  })()}

                  {contextoDocumentalQuery.isLoading ? (
                    <p className="text-xs text-slate-500">Consultando documentos vinculados...</p>
                  ) : docsVinculados.length === 0 ? (
                    <p className="text-xs text-slate-500 italic">
                      No existen documentos internos vinculados a este expediente todavía.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {docsVinculados.map((doc) => (
                        <div
                          key={doc.documento_interno_id}
                          className="rounded-xl border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white hover:bg-slate-50/70 transition"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-white">
                                {etiquetaExpediente(doc.tipo_documental_codigo)}
                              </span>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                doc.estado === "EMITIDO"
                                  ? "bg-emerald-100 text-emerald-900"
                                  : doc.estado === "FIRMADO"
                                    ? "bg-sky-100 text-sky-900"
                                    : doc.estado === "PENDIENTE_FIRMA"
                                      ? "bg-indigo-100 text-indigo-900"
                                      : "bg-amber-100 text-amber-900"
                              }`}>
                                {etiquetaExpediente(doc.estado)}
                              </span>
                              {doc.estado_revision && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-900">
                                  Revisión: {etiquetaExpediente(doc.estado_revision)}
                                </span>
                              )}
                              {typeof doc.version_documental === "number" && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                                  v{doc.version_documental}
                                </span>
                              )}
                              <span className="font-mono text-xs font-semibold text-indigo-900">
                                {doc.numero_documento || (doc.requiere_numeracion ? "Sin numeración" : "Sin correlativo")}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-900">{doc.asunto}</p>
                            <p className="text-[11px] text-slate-500">
                              {doc.area_emisora_nombre} → {doc.area_destinataria_nombre}
                              {doc.creado_por_nombre ? ` · Autor: ${doc.creado_por_nombre}` : ""}
                              {doc.creado_en ? ` · ${formatearFechaLarga(doc.creado_en)}` : ""}
                              {doc.vinculos_actuacion.some((v) => v.movimiento_id) && (
                                <span className="ml-2 text-emerald-800 font-semibold">
                                  · Sustenta actuación ({doc.vinculos_actuacion.filter((v) => v.movimiento_id).map((v) => etiquetaExpediente(v.accion_rutadoc)).join(", ")})
                                </span>
                              )}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setDocumentoPdfPreview(doc)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 transition"
                            >
                              Ver PDF A4
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate(`/documentos/institucionales/${doc.documento_interno_id}`)}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition"
                            >
                              {doc.estado === "BORRADOR" ? "Editar / Consolidar" : "Consultar"}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
                );
              })()}

              {/* 5.6 OBSERVACIONES Y DEVOLUCIONES INTERNAS ENTRE UNIDADES (CIRCUITO B) */}
              {puedeOperar && !esTitular && (
                <ObservacionDevolucionInternaPanel
                  expedienteId={detalleData.idExpediente}
                  codigoExpediente={detalleData.cut}
                  estadoActual={detalleData.estadoActual}
                  areaActualId={detalleData.areaActualId ?? null}
                  areaActualNombre={nombreAreaCustodia}
                  usuarioAreaId={usuario?.areaId ?? null}
                  usuarioId={usuario?.id ?? null}
                  capacidadObservarInterna={capacidadesBackend?.observarInterna ?? null}
                  capacidadDevolver={capacidadesBackend?.devolver ?? null}
                  documentosVinculados={contextoDocumentalQuery.data?.documentos_vinculados ?? []}
                />
              )}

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

                {/* Acordeón Referencia institucional de auditoría (sin UUIDs crudos) */}
                <details className="group rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
                  <summary className="flex items-center justify-between p-4 cursor-pointer hover:bg-slate-50 transition list-none font-semibold text-sm text-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 group-open:rotate-90 transition-transform">▸</span>
                      <span>Referencia institucional y auditoría</span>
                    </div>
                    <span className="text-xs text-slate-500">
                      {detalleData.numeroRegistro ? `Asiento ${detalleData.numeroRegistro}` : "Registro de actuación"}
                    </span>
                  </summary>
                  <div className="p-4 border-t border-slate-100 bg-slate-50 text-xs text-slate-700 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {detalleData.numeroRegistro && (
                        <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                          <span className="text-slate-400 block text-[11px]">N.º Asiento de Registro:</span>
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <span className="font-mono text-xs font-semibold text-slate-900">
                              {detalleData.numeroRegistro}
                            </span>
                            <button
                              type="button"
                              onClick={() => copiarTexto(detalleData.numeroRegistro!, "asiento")}
                              className="text-xs text-blue-800 underline hover:text-blue-900 shrink-0"
                            >
                              {copiadoId === "asiento" ? "Copiado" : "Copiar"}
                            </button>
                          </div>
                        </div>
                      )}
                      {detalleData.canalIngreso && (
                        <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                          <span className="text-slate-400 block text-[11px]">Canal de ingreso:</span>
                          <span className="font-semibold text-slate-900 mt-1 block">
                            {etiquetaExpediente(detalleData.canalIngreso)}
                          </span>
                        </div>
                      )}
                    </div>

                    {detalleData.ultimoMovimiento && (
                      <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                        <span className="text-slate-400 block text-[11px]">Último movimiento registrado:</span>
                        <div className="text-xs text-slate-800 font-medium">
                          <span>{etiquetaExpediente(detalleData.ultimoMovimiento.evento)}</span> ·{" "}
                          <span>{etiquetaExpediente(detalleData.ultimoMovimiento.estadoNuevo)}</span> ·{" "}
                          <span>{formatearFechaLarga(detalleData.ultimoMovimiento.fechaHora)}</span>
                        </div>
                        {esContextoInstitucional && !esTitular && (
                          <div className="text-[11px] text-slate-600">
                            Operador:{" "}
                            <strong>{detalleData.ultimoMovimiento.operadorNombre || "Personal institucional autorizado"}</strong>
                            {(detalleData.ultimoMovimiento.operadorCargo || detalleData.ultimoMovimiento.operadorRol) && (
                              <span className="text-slate-500">
                                {" "}
                                ({[detalleData.ultimoMovimiento.operadorCargo, detalleData.ultimoMovimiento.operadorRol].filter(Boolean).join(" · ")})
                              </span>
                            )}
                          </div>
                        )}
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
            open={modal === "derivacion" && puedeDerivar}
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
            documentosSustento={contextoDocumentalQuery.data?.documentos_vinculados ?? []}
            reglasSustento={contextoDocumentalQuery.data?.reglas_actuacion?.DERIVAR ?? []}
            contextoInteligente={derivacionInteligenteQuery.data?.remitente ? derivacionInteligenteQuery.data : null}
          />
          <ObservacionModal
            open={modal === "observacion" && puedeObservar}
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
            open={modal === "acumulacion" && puedeAcumular}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.acumulacion}
            busqueda={busquedaConexos}
          />
          <AtencionModal
            open={modal === "atender" && puedeAtender}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.atencion}
            esIntermediaTecnica={Boolean(resumen.data?.flujoAtencion?.requiereAtencionTecnica)}
            modoInicial={modoAtencionModal}
            esTramiteIdiomas={esTramiteIdiomas}
            organoInstructor={fichaNormativaExpediente?.organoInstructorLey30512}
            baseLegal={fichaNormativaExpediente?.baseLegalEspecifica}
            actoSalida={fichaNormativaExpediente?.actoSalida}
            documentosSustento={contextoDocumentalQuery.data?.documentos_vinculados ?? []}
            reglasSustento={contextoDocumentalQuery.data?.reglas_actuacion?.ATENDER ?? []}
          />
          <AsignacionModal
            open={modal === "asignacion" && puedeAsignar}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            onAsignado={async () => {
              await queryClient.invalidateQueries({ queryKey: ["rutadoc", id] });
              await queryClient.invalidateQueries({ queryKey: ["rutadoc", "bandeja"] });
            }}
          />
          <EnviarAFirmaModal
            open={modal === "enviar-a-firma" && puedeEnviarAFirma}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.enviarAFirma}
            documentosSustento={contextoDocumentalQuery.data?.documentos_vinculados ?? []}
            reglasSustento={contextoDocumentalQuery.data?.reglas_actuacion?.ENVIAR_A_FIRMA ?? []}
          />
          <ResolverModal
            open={modal === "resolver" && puedeResolverEfectivo}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.resolver}
          />
          <ArchivadoModal
            open={modal === "archivar" && esAccionVisible("archivar") && (puedeArchivar || Boolean(capacidadesBackend?.archivar?.prevalidacion))}
            onClose={() => setModal(null)}
            expediente={refExpediente}
            accion={acciones.archivado}
            prevalidacion={capacidadesBackend?.archivar?.prevalidacion ?? null}
            bloqueadoPorCapacidad={!puedeArchivar}
            motivoBloqueo={capacidadesBackend?.archivar?.motivo ?? null}
            documentosSustento={contextoDocumentalQuery.data?.documentos_vinculados ?? []}
            reglasSustento={contextoDocumentalQuery.data?.reglas_actuacion?.ARCHIVAR ?? []}
          />
          <ModalVistaPreviaPdf
            documentoId={documentoPdfPreview?.documento_interno_id ?? null}
            asunto={documentoPdfPreview?.asunto}
            estado={documentoPdfPreview?.estado}
            numeroDocumento={documentoPdfPreview?.numero_documento}
            isOpen={Boolean(documentoPdfPreview)}
            onClose={() => setDocumentoPdfPreview(null)}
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
              {solicitanteResumen?.condicionInstitucional && (
                <div>
                  <span className="text-slate-400 block text-[11px]">Condición institucional:</span>
                  <span className="font-semibold text-slate-800">
                    {solicitanteResumen.condicionInstitucional}
                    {solicitanteResumen.cuentaVerificada ? " · Cuenta verificada" : ""}
                  </span>
                </div>
              )}
              {solicitanteResumen?.direccion && (
                <div>
                  <span className="text-slate-400 block text-[11px]">Dirección declarada:</span>
                  <span className="font-semibold text-slate-800">{solicitanteResumen.direccion}</span>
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
                  onClick={() => setDocumentoPreview(null)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                  aria-label="Cerrar visor PDF"
                >
                  Cerrar
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-1">
              <iframe
                src={documentoPreview.url}
                title={`Visor de ${documentoPreview.nombreArchivo}`}
                className="w-full h-full border-0 rounded"
              />
            </div>
          </div>
        </dialog>
      )}

      {/* RECIBO OFICIAL DE TESORERÍA MODAL */}
      {modalReciboDetalle && (
        <dialog
          open
          data-print-target="recibo-voucher"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 w-full h-full backdrop-blur-xs print:static print:inset-auto print:w-full print:h-auto print:bg-transparent print:p-0 print:block print:overflow-visible"
          aria-labelledby="recibo-modal-titulo"
          aria-modal="true"
        >
          <div
            data-print-target="recibo-card"
            className="bg-white rounded-2xl shadow-2xl w-full max-w-lg my-auto max-h-[92vh] overflow-y-auto p-6 space-y-4 border border-slate-200 print:max-h-none print:overflow-visible print:max-w-md print:mx-auto print:border print:border-dashed print:border-slate-400 print:shadow-none print:p-4 break-inside-avoid"
          >
            <ReciboPagoPrintable
              orden={modalReciboDetalle}
              formatearFecha={(val) => (val ? formatearFechaLarga(val) : "-")}
              onClose={() => setModalReciboDetalle(null)}
              headingId="recibo-modal-titulo"
            />
          </div>
        </dialog>
      )}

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
                    Verificación de pago
                  </span>
                  <h2 id="advertencia-pago-titulo" className="text-base font-bold text-slate-900">
                    {pasoAdvertencia === 1 ? "Pago ya confirmado" : "Confirmación de pago adicional"}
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
