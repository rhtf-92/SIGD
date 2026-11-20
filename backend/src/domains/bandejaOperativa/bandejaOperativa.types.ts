/**
 * Contratos de la Bandeja de Trabajo Diario (ENT-M03-01).
 *
 * Se definen en backend para que el DTO devuelto por la API coincida con el
 * `ExpedienteSGD` del frontend sin importar código del frontend (evita acoplar
 * capas) y sin modificar el contrato histórico de RutaDoc.
 */

export type EstadoFlujoBandeja =
  | 'PENDIENTE'
  | 'EN_PROCESO'
  | 'OBSERVADO'
  | 'DERIVADO'
  | 'NOTIFICADO'
  | 'ARCHIVADO';

export type PrioridadBandeja = 'NORMAL' | 'URGENTE' | 'MUY_URGENTE';

export type CanalIngresoBandeja = 'MESA_DE_PARTES_VIRTUAL' | 'VENTANILLA_PRESENCIAL';

export interface SolicitanteBandejaDTO {
  tipoPersona: 'NATURAL' | 'JURIDICA';
  tipoDocumento: 'DNI' | 'RUC' | 'CE' | 'PASAPORTE';
  numeroDocumento: string;
  nombreOrazonSocial: string;
  correoNotificacion: string;
  telefonoContacto: string;
}

export interface ClasificacionCcdBandejaDTO {
  fondo: 'IESTP_SUIZA';
  seccion: string;
  serieDocumental: string;
  subserieDocumental?: string;
  codigoSerie: string;
  codigoSubserie?: string;
}

export interface MetadatosBandejaDTO {
  tipoDocumentoPrincipal:
    | 'OFICIO'
    | 'INFORME'
    | 'CARTA'
    | 'RESOLUCION_DIRECTORAL'
    | 'SOLICITUD'
    | 'PROVEIDO'
    | 'EXPEDIENTE_EXTERNO';
  palabrasClave: string[];
  creadorId: string;
  creadorNombre: string;
  responsableAsignadoId?: string;
  responsableAsignadoNombre?: string;
  canalIngreso?: CanalIngresoBandeja;
}

export interface ExpedienteBandejaDTO {
  id: string;
  codigoExpediente: string;
  asunto: string;
  solicitante: SolicitanteBandejaDTO;
  clasificacionCCD: ClasificacionCcdBandejaDTO;
  metadatos: MetadatosBandejaDTO;
  areaOrigen: string;
  areaActual: string;
  estadoFlujo: EstadoFlujoBandeja;
  prioridad: PrioridadBandeja;
  fechaIngreso: string;
  fechaUltimoMovimiento: string;
  fechaLimiteAtencion: string;
  versionesDocumentos: never[];
  cantidadFolios: number;
}

export interface SerieCcdDTO {
  tipo: 'serie';
  id: string;
  nombre: string;
  codigo: string;
}

export interface SeccionCcdDTO {
  tipo: 'seccion';
  id: string;
  nombre: string;
  series: SerieCcdDTO[];
}

export interface FondoCcdDTO {
  tipo: 'fondo';
  id: string;
  nombre: 'IESTP_SUIZA';
  secciones: SeccionCcdDTO[];
}

/** Fila cruda devuelta por la consulta operativa (nombres de columnas SQL). */
export interface FilaExpedienteBandeja {
  id: string;
  codigo_expediente: string;
  asunto: string | null;
  nombre_solicitante: string | null;
  numero_documento: string | null;
  correo_notificacion: string | null;
  telefono_contacto: string | null;
  tipo_persona: string | null;
  serie_ccd_codigo: string | null;
  serie_ccd_nombre: string | null;
  seccion_ccd_nombre: string | null;
  subserie_ccd_nombre: string | null;
  subserie_ccd_codigo: string | null;
  prioridad: string;
  fecha_radicacion: Date;
  fecha_ultimo_movimiento: Date | null;
  fecha_limite: Date | null;
  total_folios: number | null;
  canal_recepcion: string | null;
  palabras_clave: unknown;
  tipo_documental_codigo: string | null;
  area_origen: string | null;
  area_actual: string | null;
  estado_actual: string | null;
  responsable_nombre: string | null;
  responsable_id: string | null;
}

export interface FilaSerieCcd {
  codigo: string;
  nombre: string;
  seccion_codigo: string;
  seccion_nombre: string;
}

export interface ActorBandeja {
  id: string;
  roles: string[];
}
