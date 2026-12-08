import type { EstadoRutaDoc } from './rutadoc.fsm.js';

export interface ActuacionTrazabilidad {
  movimientoId: string;
  codigoExpediente?: string | null;
  secuencia: string;
  fechaHora: string;
  estadoAnterior: EstadoRutaDoc;
  evento: string;
  estadoNuevo: EstadoRutaDoc;
  usuarioOperadorId: string;
  usuarioResponsableNombre?: string | null;
  actorRol?: string | null;
  actorCargo?: string | null;
  codigoVerificacionProveido?: string | null;
  acuseRecepcionCodigo?: string | null;
  acuseRecepcionFechaHora?: string | null;
  receptorNombre?: string | null;
  receptorRol?: string | null;
  receptorCargo?: string | null;
  areaAnteriorId: string | null;
  areaAnteriorNombre?: string | null;
  areaAnteriorCodigo?: string | null;
  areaDestinoId: string | null;
  custodiaActual?: string | null;
  estadoRecepcion?: 'EN_TRANSITO_PENDIENTE_RECEPCION' | 'RECIBIDO' | 'NO_APLICA';
  motivo?: string | null;
  documentoRelacionado?: string | null;
  documentoInternoId?: string | null;
  documentoInternoTipo?: string | null;
  documentoInternoNumero?: string | null;
  documentoInternoAsunto?: string | null;
  documentoInternoEstado?: string | null;
  documentoInternoEstadoHistorico?: string | null;
  documentoInternoEstadoActual?: string | null;
  documentoInternoVersion?: number | null;
  documentoInternoVersionActual?: number | null;
  documentoInternoSha256?: string | null;
  documentoInternoAreaCodigo?: string | null;
  documentoInternoEstadoRevisionHistorico?: string | null;
  documentoInternoEstadoRevisionActual?: string | null;
  remitente: string | null;
  destinatario: string | null;
  proveido: unknown | null;
  datosAsociados: Record<string, unknown>;
  duracionMs: number | null;
  duracionMinutos: number | null;
  tipoActuacion: 'NORMAL' | 'COMPENSATORIA';
  areaDestinoNombre?: string | null;
  areaDestinoCodigo?: string | null;
}

export interface EventoTrazabilidad {
  id: string;
  tipo:
    | 'RADICACION'
    | 'ORDEN_PAGO'
    | 'PAGO_CONFIRMADO'
    | 'MOVIMIENTO'
    | 'NOTIFICACION'
    | 'DEVOLUCION_SOLICITADA'
    | 'DEVOLUCION_APROBADA'
    | 'DEVOLUCION_PROCESADA';
  fechaHora: string;
  titulo: string;
  detalle: string | null;
}

export interface RepositorioTrazabilidadRutaDoc {
  existeExpediente(idExpediente: string): Promise<boolean>;
  listarEventosOrigen?(idExpediente: string): Promise<readonly EventoTrazabilidad[]>;
  listar(idExpediente: string): Promise<readonly Omit<ActuacionTrazabilidad,
    'duracionMs' | 'duracionMinutos'>[]>;
}
