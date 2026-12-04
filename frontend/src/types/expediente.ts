/**
 * Contratos TypeScript del dominio de Gestión de Expedientes (Módulo 05 - RutaDoc).
 * Fuente normativa: frontend/docs/05_gestion-expedientes/03_modelo_datos_typescript_y_trazabilidad_inmutable.md
 *
 * Este archivo es la base compartida por los 5 entregables del Grupo 3 (ENT-M03-01 a ENT-M03-05).
 * No usar `any` en ningún punto (criterio de evaluación D4).
 */

/** Clasificación archivística según el Cuadro de Clasificación Documental (CCD). */
export interface ClasificacionCCD {
  /** Fondo Documental oficial institucional. */
  fondo: "IESTP_SUIZA";
  /** Sección o unidad orgánica responsable (ej. 'SECRETARIA_ACADEMICA'). */
  seccion: string;
  /** Serie documental reglamentaria (ej. 'TITULACION_PROFESIONAL'). */
  serieDocumental: string;
  /** Subdivisión de la serie, cuando ha sido clasificada. */
  subserieDocumental?: string;
  /** Código unificado de la serie archivística (ej. 'CCD-SA-TIT'). */
  codigoSerie: string;
  codigoSubserie?: string;
}

/** Representa una versión inmutable de un documento adjunto o proyectado. */
export interface VersionDocumento {
  /** Identificador único de versión (ej. 'v1.0', 'v1.1'). */
  versionId: string;
  /** Número correlativo incremental. */
  numeroVersion: number;
  /** Estado del documento dentro de su historial de versiones. */
  estado: "VIGENTE" | "HISTORICA";
  /** Nombre del archivo original. */
  nombreArchivo: string;
  /** Clave o URL de almacenamiento seguro en MinIO / S3. */
  urlArchivo: string;
  /** Identificador del autor que emitió o modificó la versión. */
  autorCambioId: string;
  /** Nombre legible del funcionario responsable. */
  autorCambioNombre: string;
  /** Marca temporal en formato ISO 8601. */
  fechaRegistro: string;
  /** Justificación de la creación de la nueva versión. */
  motivoModificacion: string;
  /** Huella criptográfica SHA-256 calculada localmente para auditoría de inmutabilidad. */
  hashIntegridad: string;
}

/** Tipología documental principal reconocida por el SIGD. */
export type TipoDocumentoPrincipal =
  | "OFICIO"
  | "INFORME"
  | "CARTA"
  | "RESOLUCION_DIRECTORAL"
  | "SOLICITUD"
  | "PROVEIDO"
  | "EXPEDIENTE_EXTERNO";

/** Metadatos documentales avanzados para indexación y búsqueda semántica. */
export interface MetadatosAvanzados {
  tipoDocumentoPrincipal: TipoDocumentoPrincipal;
  /** Etiquetas semánticas para búsqueda temática y filtrado rápido. */
  palabrasClave: string[];
  creadorId: string;
  creadorNombre: string;
  responsableAsignadoId?: string;
  responsableAsignadoNombre?: string;
  canalIngreso?: "MESA_DE_PARTES_VIRTUAL" | "VENTANILLA_PRESENCIAL";
}

/** Información del solicitante o administrado (modelo polimórfico). */
export interface SolicitanteExpediente {
  tipoPersona: "NATURAL" | "JURIDICA";
  tipoDocumento: "DNI" | "RUC" | "CE" | "PASAPORTE";
  numeroDocumento: string;
  nombreOrazonSocial: string;
  correoNotificacion: string;
  telefonoContacto: string;
}

/**
 * Estado del flujo de trabajo dentro de la máquina de estados finitos (FSM) institucional.
 * Corresponde a las 6 pestañas de la Bandeja Operativa (ENT-M03-01).
 */
export type EstadoFlujoExpediente =
  | "PENDIENTE"
  | "EN_PROCESO"
  | "OBSERVADO"
  | "DERIVADO"
  | "NOTIFICADO"
  | "ARCHIVADO";

/** Proyección operativa devuelta por RutaDoc para la tabla de la bandeja. */
export interface ExpedienteFilaBandeja {
  id: string;
  codigoExpediente: string;
  asunto: string;
  solicitanteNombre: string | null;
  codigoSerie: string | null;
  nombreSerie: string | null;
  cantidadFolios: number;
  fechaIngreso: string;
  estadoFlujo: EstadoFlujoExpediente;
  areaActualId: string | null;
  areaActualNombre?: string | null;
  procedimientoNombre?: string | null;
  areaResponsableNombre?: string | null;
}

/** Nivel de prioridad procesal del expediente. */
export type PrioridadExpediente = "NORMAL" | "URGENTE" | "MUY_URGENTE";

/** Entidad maestra del Expediente en el SIGD. */
export interface ExpedienteSGD {
  /** UUID primario en base de datos. */
  id: string;
  /** Código Único de Trámite con formato estricto EXP-YYYY-XXXXXX. */
  codigoExpediente: string;
  /** Resumen ejecutivo del petitorio. */
  asunto: string;
  /** Sujeto procesal que presenta la solicitud. */
  solicitante: SolicitanteExpediente;
  /** Taxonomía archivística CCD. */
  clasificacionCCD: ClasificacionCCD;
  /** Metadatos para búsqueda avanzada. */
  metadatos: MetadatosAvanzados;
  /** Área u oficina donde se originó el ingreso. */
  areaOrigen: string;
  /** Unidad orgánica que actualmente custodia y tramita el expediente. */
  areaActual: string;
  procedimientoNombre?: string | null;
  estadoFlujo: EstadoFlujoExpediente;
  prioridad: PrioridadExpediente;
  /** Fecha de ingreso formal al sistema (ISO 8601). */
  fechaIngreso: string;
  /** Marca de tiempo de la última actuación registrada. */
  fechaUltimoMovimiento: string;
  /** Fecha límite legal de atención (ISO 8601), usada para el semáforo SLA (ENT-M03-02). */
  fechaLimiteAtencion: string;
  /** Colección histórica de versiones documentales sin sobreescritura. */
  versionesDocumentos: VersionDocumento[];
  /** Total de folios acumulados según protocolo AGN. */
  cantidadFolios: number;
}

/** Detalle de pase o derivación entre unidades orgánicas (usado por ENT-M03-05). */
export interface DetalleDerivacion {
  derivacionId: string;
  expedienteId: string;
  areaOrigenId: string;
  areaDestinoId: string;
  usuarioRemitenteId: string;
  usuarioAsignadoId?: string;
  fechaDerivacion: string;
  plazoAtencionDias: number;
  estadoDerivacion: "PENDIENTE_RECEPCION" | "ACEPTADO" | "RECHAZADO";
  proveidoInstruccion: string;
  observacionDevolucion?: string;
}

/** Etiquetas legibles en español para cada estado, usadas en la UI de la bandeja. */
export const ETIQUETAS_ESTADO_FLUJO: Record<EstadoFlujoExpediente, string> = {
  PENDIENTE: "Pendientes",
  EN_PROCESO: "En Proceso",
  OBSERVADO: "Observados",
  DERIVADO: "Derivados",
  NOTIFICADO: "Notificados",
  ARCHIVADO: "Archivados",
};

/** Orden canónico de las 6 pestañas de la Bandeja Operativa (ENT-M03-01). */
export const ORDEN_PESTANAS_BANDEJA: EstadoFlujoExpediente[] = [
  "PENDIENTE",
  "EN_PROCESO",
  "OBSERVADO",
  "DERIVADO",
  "NOTIFICADO",
  "ARCHIVADO",
];
