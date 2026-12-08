import type { EstadoRutaDoc } from './rutadoc.fsm.js';

/** Mapeo operativo acordado para RD-03; las seis pestañas son exhaustivas. */
export const ESTADOS_POR_PESTANA = Object.freeze({
  PENDIENTES: ['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION'],
  EN_TRAMITE: ['EN_REVISION', 'OBSERVADO', 'SUBSANADO'],
  DERIVADOS: ['DERIVADO'],
  POR_FIRMAR: ['EN_FIRMA'],
  ATENDIDOS: ['RESUELTO'],
  ARCHIVADOS: ['ARCHIVADO'],
} as const satisfies Record<string, readonly EstadoRutaDoc[]>);

export type PestanaRutaDoc = keyof typeof ESTADOS_POR_PESTANA;
export type ContadoresRutaDoc = Record<PestanaRutaDoc, number>;

export interface FiltrosRutaDoc {
  pestana: PestanaRutaDoc;
  limite: number;
  terminoBusqueda?: string;
  areaId?: string;
  estadoEspecifico?: EstadoRutaDoc;
  usuarioAsignadoId?: string;
  personaAsignadaId?: string;
  bandeja?: 'AREA' | 'PERSONAL' | 'GENERAL';
  fechaDesde?: string;
  fechaHasta?: string;
  cursor?: string;
}

export interface AlcanceRutaDoc {
  areaActorId?: string;
  esMesaPartes?: boolean;
}

export interface PosicionCursor {
  fechaRadicacion: string;
  idExpediente: string;
}

export interface ExpedienteResumen {
  idExpediente: string;
  cut: string;
  asunto: string;
  fechaRadicacion: string;
  estadoActual: EstadoRutaDoc;
  /** Procede de datos.areaId del último movimiento, si el escritor lo aporta. */
  areaActualId: string | null;
  areaActualNombre?: string | null;
  areaActualCodigo?: string | null;
  areaOrigenId?: string | null;
  areaOrigenNombre?: string | null;
  areaOrigenCodigo?: string | null;
  estadoRecepcion?: 'EN_TRANSITO' | 'RECIBIDO' | 'CONCLUIDO' | 'PENDIENTE_CALIFICACION';
  estadoEntrega?: 'ENTREGADO' | 'NOTIFICADO' | 'DISPONIBLE_PARA_ENTREGA' | 'PENDIENTE_ENTREGA' | 'NO_APLICA';
  estadoEntregaDetalle?: string | null;
  incidenciaPlazo?:
    | 'OBSERVADO'
    | 'SUBSANACION_PENDIENTE'
    | 'PLAZO_ATENCION_VENCIDO'
    | 'INASISTENCIA_REGISTRADA'
    | 'RESUELTO'
    | 'ARCHIVADO'
    | 'EN_PLAZO';
  personaAsignadaId?: string | null;
  usuarioAsignadoId?: string | null;
  usuarioAsignadoNombre?: string | null;
  fechaPresentacion?: string | null;
  fueraDeHorario?: boolean;
  canalIngreso?: string | null;
  numeroRegistro?: string | null;
  programaEstudioId?: string | null;
  programaEstudioCodigo?: string | null;
  programaEstudioNombre?: string | null;
  modalidadEntrega?: string | null;
}

export interface UltimoMovimiento {
  idMovimiento: string;
  evento: string;
  estadoNuevo: EstadoRutaDoc;
  fechaHora: string;
  usuarioOperadorId: string;
  operadorNombre?: string | null;
  operadorCargo?: string | null;
  operadorRol?: string | null;
  areaOrigenId?: string | null;
  areaOrigenNombre?: string | null;
  areaDestinoId?: string | null;
  areaDestinoNombre?: string | null;
  motivo?: string | null;
  estadoRecepcion?: 'EN_TRANSITO_PENDIENTE_RECEPCION' | 'RECIBIDO' | 'NO_APLICA';
}

export interface DocumentoAdjuntoResumen {
  idDocumento: string;
  nombreArchivo: string;
  tamanoBytes: number;
  mimeType: string;
  sha256: string | null;
  tipoDocumental: string;
  categoriaDocumental?: string;
  origenDocumental?: 'APORTADO_CIUDADANO' | 'GENERADO_SISTEMA' | 'EMITIDO_AREA' | 'RESULTADO_FINAL';
  origenEtiqueta?: string;
  clasificacionRectificada?: {
    aplicada: boolean;
    tipoCatalogoHistorico: string;
    nombreCatalogoHistorico: string | null;
    motivo: string;
  } | null;
  creadoEn: string;
  foliado: boolean;
  folios: string | null;
}

export interface SolicitanteResumen {
  idPersona: string;
  nombreCompleto: string;
  tipoDocumento: string;
  numeroDocumento: string;
  documentoEnmascarado: string;
  correo: string | null;
  telefono: string | null;
  direccion: string | null;
  condicionInstitucional?: string | null;
  cuentaActiva?: boolean;
  vinculoVerificado?: boolean;
  cuentaVerificada?: boolean;
  estadoVinculacion?:
    | 'VINCULO_VERIFICADO'
    | 'VINCULO_POR_VERIFICAR'
    | 'SOLO_CUENTA_CIUDADANA'
    | 'SIN_CUENTA';
  vinculosInstitucionales?: Array<{ codigo: string; nombre: string; verificado: boolean }>;
}

export interface ExpedienteDetalle extends ExpedienteResumen {
  /** UUID de sigd_tra.expediente.solicitante_id; el nombre requiere IdentiCore. */
  solicitanteId: string | null;
  resumenDocumentos: {
    cantidadDocumentos: number;
    totalFolios: number;
    cantidadFoliados?: number;
  } | null;
  ultimoMovimiento: UltimoMovimiento | null;
  /** El cálculo SLA corresponde a otro entregable. */
  sla: null;
}

export interface ResultadoBandeja {
  elementos: ExpedienteResumen[];
  siguienteCursor: string | null;
  tieneMas: boolean;
  contadores: ContadoresRutaDoc;
}

export interface ActorRutaDoc {
  id: string;
  idPersona?: string | null;
  roles: readonly string[];
  contextoOperacion?: 'PERSONAL' | 'INSTITUCIONAL';
  /** Unidad derivada por el proveedor de identidad verificado, si está disponible. */
  unidadOrganicaId?: string | null;
  /** La visibilidad fina queda a cargo del proveedor de autenticación. */
  puedeVerExpediente?: (idExpediente: string) => boolean | Promise<boolean>;
  /** En modo estricto RBAC-02, bloquea acceso sustantivo a cuentas puramente técnicas. */
  esSoloTecnicoSinAccesoExpedientes?: boolean;
}
