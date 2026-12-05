export type EstadoOrdenPago =
  | "EXONERADO"
  | "PENDIENTE_PAGO"
  | "EN_VERIFICACION"
  | "VALIDADO"
  | "RECHAZADO"
  | "ANULADO";

export interface MedioPagoDto {
  medioPagoId: string;
  codigo: string;
  nombre: string;
  activo: boolean;
  beneficiario: string | null;
  entidadFinanciera: string | null;
  numeroCuentaODestino: string | null;
  instrucciones: string | null;
  requiereNumeroOperacion: boolean;
  ordenVisual: number;
  actualizadoEn: string;
}

export interface ActualizarMedioPagoPayload {
  nombre?: string;
  activo?: boolean;
  beneficiario?: string | null;
  entidadFinanciera?: string | null;
  numeroCuentaODestino?: string | null;
  instrucciones?: string | null;
  requiereNumeroOperacion?: boolean;
  ordenVisual?: number;
}

export interface TarifaTramiteDto {
  tramiteVersionId: string;
  codigo: string;
  denominacion: string;
  rubro: string;
  montoTupa: number | null;
  derechoTexto: string | null;
  montoConfigurado: number | null;
  montoEfectivo: number;
  esGratuito: boolean;
  observacion: string | null;
}

export interface ConfigurarTarifaPayload {
  monto: number;
  esGratuito?: boolean;
  observacion?: string | null;
}

export interface AreaOrganicaDto {
  areaId: string;
  codigo: string;
  nombre: string;
  nivel: number;
}

export interface ConfiguracionFlujoDto {
  clave: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  descripcion: string;
  areasDisponibles: AreaOrganicaDto[];
}

export interface LiquidacionTramiteDto {
  tramiteVersionId: string;
  codigo: string;
  denominacion: string;
  monto: number;
  moneda: "PEN";
  requierePago: boolean;
  esGratuito: boolean;
  mediosPagoActivos: MedioPagoDto[];
}

export interface OrdenPagoResumen {
  ordenPagoId: string;
  codigoOrden: string;
  expedienteId: string;
  cut: string | null;
  tramiteVersionId: string | null;
  tramiteCodigo: string | null;
  tramiteDenominacion: string | null;
  asunto: string | null;
  montoRequerido: number;
  moneda: "PEN";
  estado: EstadoOrdenPago;
  medioPagoCodigo: string | null;
  medioPagoNombre: string | null;
  numeroComprobante: string | null;
  montoPagado: number | null;
  fechaPago: string | null;
  validadoEn: string | null;
  motivoObservacion: string | null;
  creadoEn: string;
  mediosPagoActivos?: MedioPagoDto[];
}

export interface PagoPublicoDto {
  codigoOrden: string;
  estado: EstadoOrdenPago;
  monto: number;
  moneda: "PEN";
  requierePago: boolean;
  medioPagoCodigo?: string | null;
  medioPagoNombre: string | null;
  numeroComprobante?: string | null;
  montoPagado?: number | null;
  validadoEn: string | null;
  motivoObservacion: string | null;
  mediosPagoActivos: MedioPagoDto[];
}

export interface RegistrarComprobantePublicoPayload {
  medioPagoCodigo: string;
  numeroComprobante: string;
  montoPagado: number;
  observacion?: string;
}

export interface ValidarPagoPayload {
  medioPagoCodigo: string;
  numeroComprobante: string;
  montoPagado: number;
  observacion?: string;
}

export interface ListadoOrdenesRespuesta {
  items: OrdenPagoResumen[];
  total: number;
  pagina: number;
  limite: number;
}
