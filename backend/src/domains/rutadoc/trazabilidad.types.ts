import type { EstadoRutaDoc } from './rutadoc.fsm.js';

export type TipoActuacionTrazabilidad =
  | 'NORMAL'
  | 'COMPENSATORIA'
  | 'ACUSE_DIGITAL'
  | 'REGISTRAL'
  | 'FINANCIERO'
  | 'CALCULO_PLAZO'
  | 'HABILITACION'
  | 'EVALUACION_ACADEMICA'
  | 'DICTAMEN'
  | 'PROYECCION_RESOLUTIVA'
  | 'FIRMA_DIGITAL'
  | 'NOTIFICACION'
  | 'CIERRE'
  | 'CUSTODIA';

export type CategoriaMovimientoTrazabilidad =
  | 'MOVIMIENTO_ECONOMICO'
  | 'TRANSFERENCIA_CUSTODIA'
  | 'ACTUACION_DOCUMENTAL';

export interface ResumenTrazabilidadExpediente {
  expedienteId: string;
  cut: string;
  procedimientoCodigo: string;
  procedimientoNombre: string;
  estadoDocumentario: string;
  estadoEconomico: 'PAGADO' | 'PENDIENTE_PAGO' | 'GRATUITO' | 'NO_REGISTRADO';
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

export interface ActuacionTrazabilidad {
  movimientoId: string;
  secuencia: string;
  fechaHora: string;
  estadoAnterior: EstadoRutaDoc | string;
  evento: string;
  estadoNuevo: EstadoRutaDoc | string;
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
  tipoActuacion: TipoActuacionTrazabilidad;
  origen?: string;
  unidadOrganica?: string | null;
  rol?: string | null;
  // Campos enriquecidos Bloque D (sin alterar datos históricos ni inventar faltantes)
  categoriaMovimiento?: CategoriaMovimientoTrazabilidad;
  trasladaCustodia?: boolean;
  areaOrigenVisible?: string;
  areaDestinoVisible?: string;
  responsableVisible?: string;
  fechaRecepcion?: string | null;
  estadoRecepcion?: 'DERIVADO_PENDIENTE_RECEPCION' | 'RECEPCIONADO' | 'NO_APLICA';
  documentoSustento?: string;
}

export interface RepositorioTrazabilidadRutaDoc {
  existeExpediente(idExpediente: string): Promise<boolean>;
  listar(idExpediente: string): Promise<readonly Omit<ActuacionTrazabilidad,
    'duracionMs' | 'duracionMinutos'>[]>;
  obtenerResumen?(idExpediente: string): Promise<ResumenTrazabilidadExpediente | null>;
}
