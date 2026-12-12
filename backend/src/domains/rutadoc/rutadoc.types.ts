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
  fechaDesde?: string;
  fechaHasta?: string;
  cursor?: string;
}

export interface PosicionCursor {
  fechaRadicacion: string;
  idExpediente: string;
}

export interface HabilitacionInfoResumen {
  requierePago?: boolean;
  estadoPago: string;
  pagoVerificado?: boolean;
  fechaConfirmacionPago?: string | null;
  fechaInicioComputo?: string | null;
  fechaHabilitacion?: string | null;
  diasHabilesRestantes: number;
  habilitado: boolean;
  mensaje?: string;
  computoRealizadoEn?: string;
}

export interface ExpedienteResumen {
  idExpediente: string;
  cut: string;
  asunto: string;
  fechaRadicacion: string;
  /** Real reception from the first valid receipt or the canonical document record. */
  fechaIngreso?: string | null;
  estadoActual: EstadoRutaDoc;
  /** Procede de datos.areaId del último movimiento, si el escritor lo aporta. */
  areaActualId: string | null;
  areaActualNombre?: string | null;
  solicitanteNombre?: string | null;
  totalFolios?: number | null;
  cantidadDocumentos?: number | null;
  tipoTramitePlazoDias?: number | null;
  habilitacionInfo?: HabilitacionInfoResumen | null;
}

export interface UltimoMovimiento {
  idMovimiento: string;
  evento: string;
  estadoNuevo: EstadoRutaDoc;
  fechaHora: string;
  usuarioOperadorId: string;
  usuarioOperadorNombre?: string | null;
}

/** Información canónica de resolución directoral asociada al expediente. Consulta de PDF mediante Storage API (documentoAdjuntoId); nunca expone claves físicas S3. */
export interface ResolucionInfoRutaDoc {
  resolucionId: string;
  expedienteId: string;
  numeroBorrador: string;
  numeroResolucion?: string | null;
  tipoResolucion: string;
  asunto: string;
  estado: string;
  fechaProyeccion: string;
  firmadoPor?: string | null;
  firmanteNombre?: string | null;
  firmadoEn?: string | null;
  cvd?: string | null;
  hashPades?: string | null;
  documentoAdjuntoId?: string | null;
}

export interface CertificadoInglesInfoRutaDoc {
  certificadoId: string;
  numeroBorrador: string;
  numeroCertificado?: string | null;
  estado: string;
  titularNombre: string;
  nivelEstudios: string;
  horasAcademicas: number;
  promedioFinal: number;
  numeroActa: string;
  fechaProyeccion: string;
  firmanteNombre?: string | null;
  firmadoEn?: string | null;
  cvd?: string | null;
  hashPades?: string | null;
  documentoAdjuntoId?: string | null;
}

export interface OrdenPagoInfoRutaDoc {
  ordenId: string;
  numeroOrden: string;
  importe: number;
  estadoOrden: string;
  tienePago: boolean;
  pagoVerificado: boolean;
  reciboNumero: string | null;
  pendienteVerificacion: boolean;
  fechaPago?: string | null;
  comprobantePdfUrl?: string | null;
}

export interface SlaResumenRutaDoc {
  fechaInicio: string;
  fechaCalculo: string;
  fechaLimite: string;
  diasHabilesLimite: number;
  plazoFuente: 'TUPA' | 'REFERENCIAL_LPAG';
  diasHabilesTranscurridos: number;
  diasHabilesSuspendidos: number;
  diasHabilesConsumidos: number;
  diasHabilesRestantes: number;
  porcentaje: number;
  estado: 'VERDE' | 'AMARILLO' | 'ROJO';
  suspendidoActualmente: boolean;
}

export interface ExpedienteDetalle extends ExpedienteResumen {
  tipoTramiteCodigo?: string | null;
  tipoTramiteDenominacion?: string | null;
  tipoTramitePlazoDias?: number | null;
  /** UUID de sigd_tra.expediente.solicitante_id; se resuelve nombre/documento cuando existen en sigd_auth. */
  solicitanteId: string | null;
  solicitanteNombre?: string | null;
  solicitanteDocumento?: string | null;
  resumenDocumentos: { cantidadDocumentos: number; totalFolios: number } | null;
  /** Documentos foliados consultables mediante Storage; nunca incluye claves S3. */
  documentos?: {
    idDocumento: string;
    nombre: string;
    mimeType: string;
    folioInicio: number;
    folioFin: number;
    tieneFirmaDigital?: boolean;
    desglosado?: boolean;
  }[];
  acumulacionInfo?: {
    idAcumulacion: string;
    esAccesorio: boolean;
    esPrincipal: boolean;
    expedientePrincipalId: string;
    expedientePrincipalCodigo: string;
    expedienteAccesorioId: string;
    expedienteAccesorioCodigo: string;
    actoResolutivo: string;
    fechaAcumulacion: string;
  } | null;
  resolucionInfo?: ResolucionInfoRutaDoc | null;
  certificadoInglesInfo?: CertificadoInglesInfoRutaDoc | null;
  ordenPagoInfo?: OrdenPagoInfoRutaDoc | null;
  habilitacionInfo?: HabilitacionInfoResumen | null;
  ultimoMovimiento: UltimoMovimiento | null;
  sla: SlaResumenRutaDoc | null;
}

export interface ResultadoBandeja {
  elementos: ExpedienteResumen[];
  siguienteCursor: string | null;
  tieneMas: boolean;
  contadores: ContadoresRutaDoc;
}

export interface AlcanceBandejaRutaDoc {
  solicitanteId: string | null;
  accesoGlobal: boolean;
  esOperadorArea?: boolean;
}

export interface ActorRutaDoc {
  id: string;
  roles: readonly string[];
  /** Facultades del RBAC persistido, cuando el proveedor institucional las publica. */
  permisos?: readonly import('../../core/auth/auth.guard.js').PermisoInstitucional[];
  /** Unidad derivada por el proveedor de identidad verificado, si está disponible. */
  unidadOrganicaId?: string | null;
  /** La visibilidad fina queda a cargo del proveedor de autenticación. */
  puedeVerExpediente?: (idExpediente: string) => boolean | Promise<boolean>;
  obtenerAlcanceBandeja?: () => Promise<AlcanceBandejaRutaDoc | null>;
}
