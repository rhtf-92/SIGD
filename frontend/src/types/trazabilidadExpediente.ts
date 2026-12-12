/**
 * Contratos TypeScript de trazabilidad inmutable del expediente (ENT-M03-03).
 * Fuente normativa: frontend/docs/05_gestion-expedientes/03_modelo_datos_typescript_y_trazabilidad_inmutable.md
 *
 * Principio inquebrantable: ningún evento aquí representado puede editarse ni eliminarse
 * desde la interfaz. El Timeline es de solo lectura (Write Once, Read Many).
 */

/** Tipo de evento registrado en la bitácora inmutable del expediente. */
export type TipoEventoBitacora =
  | "CREACION"
  | "RECEPCION"
  | "VERSION_ADJUNTA"
  | "DERIVACION"
  | "OBSERVACION"
  | "SUBSANACION"
  | "NOTIFICACION"
  | "ARCHIVADO"
  | "DESARCHIVADO";

/** Bitácora de auditoría inmutable y eventos del expediente (un nodo del Timeline). */
export interface BitacoraEventoExpediente {
  eventoId: string;
  expedienteId: string;
  tipoEvento: TipoEventoBitacora;
  /** Marca temporal ISO 8601 del evento. */
  timestamp: string;
  usuarioId: string;
  usuarioNombre: string;
  areaNombre: string;
  estadoAnterior?: string;
  estadoNuevo: string;
  descripcionDetallada: string;
  /** Huella SHA-256 de la transacción, para verificación de integridad del historial. */
  hashTransaccion: string;
}

/** Etiquetas legibles en español para cada tipo de evento del Timeline. */
export const ETIQUETAS_TIPO_EVENTO: Record<TipoEventoBitacora, string> = {
  CREACION: "Registro del expediente",
  RECEPCION: "Recepción formal",
  VERSION_ADJUNTA: "Documento adjuntado",
  DERIVACION: "Derivación a otra área",
  OBSERVACION: "Observación emitida",
  SUBSANACION: "Subsanación recibida",
  NOTIFICACION: "Notificación al administrado",
  ARCHIVADO: "Archivo definitivo",
  DESARCHIVADO: "Desarchivo motivado",
};

export type CategoriaMovimientoTrazabilidad =
  | "MOVIMIENTO_ECONOMICO"
  | "TRANSFERENCIA_CUSTODIA"
  | "ACTUACION_DOCUMENTAL";

export interface ResumenTrazabilidadExpediente {
  expedienteId: string;
  cut: string;
  procedimientoCodigo: string;
  procedimientoNombre: string;
  estadoDocumentario: string;
  estadoEconomico: "PAGADO" | "PENDIENTE_PAGO" | "GRATUITO" | "NO_REGISTRADO";
  detalleEstadoEconomico: string;
  ordenPagoCodigo: string | null;
  reciboNumero: string | null;
  reciboReferencia: string | null;
  tieneComprobante: boolean;
  areaActualConfirmada: string;
  derivadoPendienteRecepcion: boolean;
  areaDestinoPendienteRecepcion: string | null;
  fechaUltimaRecepcionConfirmada: string | null;
}

export interface ActuacionRutaDoc {
  movimientoId: string;
  secuencia: string;
  fechaHora: string;
  estadoAnterior: string;
  evento: string;
  estadoNuevo: string;
  usuarioOperadorId: string;
  usuarioOperadorNombre?: string | null;
  areaAnteriorId: string | null;
  areaDestinoId: string | null;
  remitente: string | null;
  destinatario: string | null;
  proveido: unknown | null;
  datosAsociados: Record<string, unknown>;
  duracionMs: number | null;
  duracionMinutos: number | null;
  tipoActuacion:
    | "NORMAL"
    | "COMPENSATORIA"
    | "ACUSE_DIGITAL"
    | "REGISTRAL"
    | "FINANCIERO"
    | "CALCULO_PLAZO"
    | "HABILITACION"
    | "EVALUACION_ACADEMICA"
    | "DICTAMEN"
    | "PROYECCION_RESOLUTIVA"
    | "FIRMA_DIGITAL"
    | "NOTIFICACION"
    | "CIERRE"
    | "CUSTODIA";
  origen?: string;
  unidadOrganica?: string | null;
  rol?: string | null;
  categoriaMovimiento?: CategoriaMovimientoTrazabilidad;
  trasladaCustodia?: boolean;
  areaOrigenVisible?: string;
  areaDestinoVisible?: string;
  responsableVisible?: string;
  fechaRecepcion?: string | null;
  estadoRecepcion?: "DERIVADO_PENDIENTE_RECEPCION" | "RECEPCIONADO" | "NO_APLICA";
  documentoSustento?: string;
}
