import { apiClient } from "../../../api/client";
import { adaptarTrazabilidad, RespuestaRutaDocInvalida, validarRespuesta } from "./rutadoc.adapters";
import { bandejaSchema, detalleSchema, foliacionSchema, slaSchema, uuid, type Filtros, type DocumentoAdjuntoDto, type SolicitanteResumenDto } from "./rutadoc.dto";
import type { ObservacionExpedienteDto } from "../../../services/subsanacionCiudadana.service";

export type EstadoCondicionArchivo =
  | "CUMPLIDA"
  | "PENDIENTE"
  | "NO_VERIFICABLE"
  | "NO_APLICABLE";

export interface CondicionPrevalidacionArchivoDto {
  codigo: string;
  nombre: string;
  estado: EstadoCondicionArchivo;
  obligatoria: boolean;
  codigoBloqueo: string | null;
  motivoBloqueo: string | null;
  evidencia: string | null;
  accionPendiente: string | null;
}

export interface PrevalidacionArchivoDto {
  expedienteId: string;
  cut: string | null;
  estadoExpediente: string | null;
  elegible: boolean;
  codigoBloqueoPrincipal: string | null;
  motivoBloqueoPrincipal: string | null;
  fuenteVerificacion: "CIRCUITO_HEREDADO" | "DOCUCORE" | "MIXTO" | "INDETERMINADO";
  condiciones: CondicionPrevalidacionArchivoDto[];
}

export interface CapacidadAccionDto {
  visible: boolean;
  habilitado: boolean;
  codigo?: string;
  motivo?: string;
  prevalidacion?: PrevalidacionArchivoDto;
}

export type ModoRecorridoInstitucional =
  | "WORKFLOW_INSTANCIA_ACTIVA"
  | "RUTA_PREVISTA_SIN_INICIO"
  | "HISTORIAL_MOVIMIENTOS_RUTADOC"
  | "ESTADO_INICIAL_SIN_MOVIMIENTOS";

export type EstadoEtapaRecorrido =
  | "COMPLETADO"
  | "ACTUAL"
  | "OBSERVADO"
  | "DESFAVORABLE"
  | "PENDIENTE"
  | "PREVISTA";

export interface EtapaRecorridoDto {
  orden: number;
  clave: string;
  titulo: string;
  descripcion: string;
  unidadResponsableNombre: string | null;
  unidadResponsableCodigo: string | null;
  responsableAsignadoNombre: string | null;
  estadoVisual: EstadoEtapaRecorrido;
  evidenciaPersistida: boolean;
  fechaEvidencia: string | null;
  eventoRelacionado: string | null;
  esPasoResolutivo: boolean;
  esPasoFinal: boolean;
}

export interface RecorridoInstitucionalDto {
  modo: ModoRecorridoInstitucional;
  fuenteDefinicion: string | null;
  procedimientoNombre: string | null;
  estadoActualExpediente: string;
  resultadoDesfavorable: boolean;
  motivoResultadoDesfavorable: string | null;
  pasoActual: number;
  totalPasosDefinidos: number;
  totalEtapasCompletadas: number;
  rutaPrevistaDistintaDeHistorial: boolean;
  etapas: EtapaRecorridoDto[];
  historialEjecutadoResumen: Array<{
    fechaHora: string;
    evento: string;
    estadoNuevo: string;
    areaNombre: string | null;
  }>;
}

function url(ruta: string) {
  // Evita duplicar /api al usar baseURL=/api.
  return new URL(`/api/v1/expedientes${ruta}`,
    new URL(apiClient.defaults.baseURL || "/", window.location.origin)).href;
}
async function leer(ruta: string, signal?: AbortSignal, params?: Filtros) {
  const { data } = await apiClient.get<unknown>(url(ruta), { signal, params });
  return data;
}
function rutaId(id: string) {
  if (!uuid.safeParse(id).success) throw new Error("400: UUID de expediente inválido.");
  return `/${encodeURIComponent(id)}`;
}
export const rutaDoc = {
  bandeja: async (filtros: Filtros, signal?: AbortSignal) =>
    validarRespuesta(bandejaSchema, await leer("", signal, filtros)),
  detalle: async (id: string, signal?: AbortSignal) => {
    const dato = validarRespuesta(detalleSchema, await leer(rutaId(id), signal));
    if (dato.idExpediente.toLowerCase() !== id.toLowerCase()) throw new RespuestaRutaDocInvalida();
    return dato;
  },
  resumen: async (id: string, signal?: AbortSignal) => {
    const data = await leer(`${rutaId(id)}/resumen`, signal);
    return data as {
      expediente: ReturnType<typeof detalleSchema.parse>;
      estado: string;
      incidenciaPlazo?:
        | "OBSERVADO"
        | "SUBSANACION_PENDIENTE"
        | "PLAZO_ATENCION_VENCIDO"
        | "INASISTENCIA_REGISTRADA"
        | "RESUELTO"
        | "ARCHIVADO"
        | "EN_PLAZO";
      estadoEntrega?: "ENTREGADO" | "NOTIFICADO" | "DISPONIBLE_PARA_ENTREGA" | "PENDIENTE_ENTREGA" | "NO_APLICA" | null;
      estadoEntregaDetalle?: string | null;
      observacionActual?: ObservacionExpedienteDto | null;
      historialObservaciones?: ObservacionExpedienteDto[];
      slaResumen: {
        estado: "VERDE" | "AMARILLO" | "ROJO";
        diasHabilesRestantes: number;
        diasHabilesLimite?: number;
        diasHabilesTranscurridos?: number;
        porcentaje: number;
        fechaLimite: string;
        diasHabilesSuspendidos?: number;
        suspendidoActualmente?: boolean;
        estadoCalendario?: "OFICIAL_INSTITUCIONAL" | "PROVISIONAL_BASE_LEGAL_PERU";
        notaCalendario?: string | null;
        feriadosExcluidos?: string[];
      } | null;
      foliacionResumen: { cantidadDocumentos: number; totalFolios: number; cantidadFoliados?: number };
      tupaResumen: {
        registroVersionId: string;
        codigo: string;
        denominacion: string;
        clasificacion: string;
        plazoDias: number;
        costo: number;
        unidadResponsableId?: string | null;
        unidadResponsableNombre?: string | null;
        unidadResponsableCodigo?: string | null;
        versionCodigo?: string | null;
        versionDenominacion?: string | null;
        versionAnio?: number | null;
        versionRevision?: number | null;
      } | null;
      documentos?: DocumentoAdjuntoDto[];
      solicitanteResumen?: SolicitanteResumenDto | null;
      elegibilidadDerivacion?: {
        puedeDerivar: boolean;
        requisitosConformes: boolean;
        pagoConforme: boolean;
        bloqueos: string[];
        totalRequisitosDocumentalesObligatorios: number;
        totalRequisitosDocumentalesConformes: number;
        montoRequerido: number;
        pagoRegistrado: boolean;
      } | null;
      flujoAtencion?: {
        requiereAtencionTecnica: boolean;
        atencionTecnicaCompletada: boolean;
        tieneAsignacion?: boolean;
        tieneDictamenTecnico?: boolean;
        areaResponsableId: string | null;
        areaResolutivaId: string | null;
      } | null;
      recorridoInstitucional?: RecorridoInstitucionalDto | null;
      accionesPermitidas?: {
        derivar: CapacidadAccionDto;
        recepcionar: CapacidadAccionDto;
        observar: CapacidadAccionDto;
        observarInterna?: CapacidadAccionDto;
        devolver?: CapacidadAccionDto;
        subsanar: CapacidadAccionDto;
        iniciarRevision: CapacidadAccionDto;
        asignar: CapacidadAccionDto;
        atender: CapacidadAccionDto;
        enviarAFirma: CapacidadAccionDto;
        resolver: CapacidadAccionDto;
        archivar: CapacidadAccionDto;
        acumular: CapacidadAccionDto;
      } | null;
      archivoInstitucional?: {
        codigoArchivo: string | null;
        serieCodigo: string | null;
        serieNombre: string | null;
        estante: string | null;
        balda: string | null;
        caja: string | null;
        fechaArchivado: string | null;
        resumenHistorial: string | null;
        archivadoAutomatico: boolean;
      } | null;
    };
  },
  archivoSugerido: async (id: string, signal?: AbortSignal) => {
    const data = await leer(`${rutaId(id)}/archivo-sugerido`, signal);
    return data as {
      codigoArchivo: string;
      serieCodigo: string;
      serieNombre: string;
      subserieCodigo: string;
      estante: string;
      balda: string;
      caja: string;
      observaciones: string;
      resumenHistorial: string;
      archivadoAutomatico: boolean;
    };
  },
  obtenerUrlArchivo: async (idExpediente: string, idDocumento: string, signal?: AbortSignal) => {
    const { data } = await apiClient.get<{
      url: string;
      downloadUrl: string;
      nombreArchivo: string;
      mimeType: string;
      tamanoBytes: number;
      sha256: string | null;
      expiraEnSegundos: number;
    }>(`/api/v1/expedientes/${encodeURIComponent(idExpediente)}/documentos/${encodeURIComponent(idDocumento)}/url-archivo`, { signal });
    return data;
  },
  trazabilidad: async (id: string, signal?: AbortSignal) =>
    adaptarTrazabilidad(await leer(`${rutaId(id)}/trazabilidad`, signal), id),
  foliacion: async (id: string, signal?: AbortSignal) =>
    validarRespuesta(foliacionSchema, await leer(`${rutaId(id)}/foliacion`, signal)),
  sla: async (id: string, signal?: AbortSignal) =>
    validarRespuesta(slaSchema, await leer(`${rutaId(id)}/sla-status`, signal)),
};
