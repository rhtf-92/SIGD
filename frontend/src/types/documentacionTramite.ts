export type ClasificacionAdjunto = 'EXPEDIENTE' | 'ANEXO';

export interface RequisitoDocumental {
  id: string;
  codigo: string;
  nombre: string;
  descripcion?: string;
  obligatorio: boolean;
  clasificacion: ClasificacionAdjunto;
  formatosAdmitidos?: readonly string[];
  observaciones?: string;
  fuente?: string;
  estadoValidacion?: string;
  versionTupa?: string;
  tipos: Array<{ id: string; codigo: string; nombre: string; condicion: string | null }>;
}

export interface RequerimientoProcedimientoTupa {
  id: string;
  codigo: string;
  denominacion: string;
  descripcion: string;
  obligatorio: boolean;
  formaCumplimiento: string;
  tipoValidacion: string;
  estadoCumplimiento: string;
  requiereArchivoAdjunto: boolean;
  anexosRelacionadosIds: string[];
  fuente?: string;
}

export interface AnexoProcedimientoTupa {
  id: string;
  codigo: string;
  nombreDocumento: string;
  descripcion: string;
  requerimientoRelacionadoId: string | null;
  requerimientoRelacionadoDenominacion: string | null;
  obligatorio: boolean;
  formatosPermitidos: readonly string[];
  cantidadArchivosPermitidos: number;
  tipoValidacion: string;
  estadoPresentacion: string;
  clasificacion: ClasificacionAdjunto;
  observaciones?: string;
  fuente?: string;
}

export interface DocumentacionTramite {
  id: string;
  codigo: string;
  codigoVisible?: string;
  numeroVisible?: string;
  denominacion: string;
  categoriaProcedimiento?: string;
  categoriaEtiqueta?: string;
  categoriaVisible?: string;
  familiaFuncional?: 'TRAMITE' | 'VENTA' | 'ALQUILER' | 'PAGO_DIRECTO' | 'GESTION_INTERNA';
  modalidadAtencion?: 'SOLICITUD_PUBLICA_CON_FUT' | 'PAGO_DIRECTO_CAJA' | 'GESTION_INTERNA_ACADEMICA';
  requiereDisponibilidad?: boolean;
  condicionFinanciera: 'GRATUITO' | 'SUJETO_PAGO' | 'PENDIENTE_VALIDACION' | 'TARIFA_VARIABLE';
  tarifa: { id?: string; importe: string; moneda: string; concepto: string; fuente?: string } | null;
  tarifaVisible?: string | null;
  esTarifaVariable?: boolean;
  unidadCobro?: string;
  plazoVisible?: string;
  asuntoSugerido?: string;
  estadoValidacion?: string;
  sinAnexosEspecificos?: boolean;
  observacionInstitucional?: string;
  unidadRecepcion?: string;
  unidadResponsable?: string;
  autoridadResolutiva?: string;
  plazoDias?: number | null;
  silencioAdministrativo?: string | null;
  versionTupa?: string;
  requisitos: RequisitoDocumental[];
  anexos: RequisitoDocumental[];
  requerimientosProcedimiento?: RequerimientoProcedimientoTupa[];
  anexosProcedimiento?: AnexoProcedimientoTupa[];
  nota: string;
}
