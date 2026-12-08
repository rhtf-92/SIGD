import { apiClient } from '../api/client';

export interface VarianteTarifaTupaDto {
  codigoVariante: string;
  nombreVariante: string;
  descripcion: string | null;
  monto: number;
  moneda: string;
  fuente: string;
}

export interface ConfiguracionComercialDto {
  configId: string;
  codigoTupa: string;
  version: number;
  areaAtencionId: string;
  areaAtencionCodigo: string;
  areaAtencionNombre: string;
  productoNombre: string;
  unidadMedida: string;
  precioBase: number | null;
  tieneVariantes: boolean;
  requierePago: boolean;
  requiereAutorizacionSalida: boolean;
  autorizacionUnidadesRequeridas: string[];
  esProvisionalLab: boolean;
  variantes: VarianteTarifaTupaDto[];
  registroVersionId: string | null;
}

export interface HistorialComercialDto {
  historialId: string;
  tipoEvento: string;
  estadoAnterior: string | null;
  estadoPosterior: string;
  cantidadDisponible: number | null;
  cantidadOfrecida: number | null;
  cantidadAceptada: number | null;
  cantidadEntregada: number | null;
  detalle: string | null;
  actorUsuario: string | null;
  actorAreaCodigo: string | null;
  creadoEn: string;
}

export interface AutorizacionComercialDto {
  autorizacionId: string;
  tipoActuacion: string;
  rolUnidadTupa: string;
  estado: string;
  esActuacionSinteticaLab: boolean;
  observacion: string | null;
  actualizadoEn: string;
}

export interface OrdenPagoComercialDto {
  ordenPagoId: string;
  codigoPago: string;
  monto: number;
  moneda: string;
  estado: string;
  codigoRecibo: string | null;
  fechaPago: string | null;
  fechaVencimiento: string;
}

export interface SolicitudComercialDetalleDto {
  idSolicitud: string;
  codigoSolicitud: string;
  tipoFormulario: string;
  codigoTupa: string;
  denominacion: string;
  idPersona: string;
  nombreSolicitante: string;
  correo: string;
  telefono: string | null;
  montoTotal: number;
  datosFormulario: Record<string, unknown>;
  estado: string;
  observacion: string | null;
  observacionOperativa: string | null;
  fechaSolicitud: string;
  fechaActualizacion: string;
  fechaEntrega: string | null;
  areaAsignadaId: string | null;
  areaAsignadaCodigo: string | null;
  areaAsignadaNombre: string | null;
  varianteCodigo: string | null;
  precioUnitarioAplicado: number | null;
  unidadMedida: string;
  cantidadSolicitada: number | null;
  cantidadDisponible: number | null;
  cantidadOfrecida: number | null;
  cantidadAceptada: number | null;
  cantidadEntregada: number | null;
  versionConcurrencia: number;
  requierePago: boolean;
  requiereAutorizacionSalida: boolean;
  autorizacionSalidaEstado: string | null;
  autorizacionSalidaRef: string | null;
  esProvisionalLab: boolean;
  ordenPago: OrdenPagoComercialDto | null;
  autorizaciones: AutorizacionComercialDto[];
  historial: HistorialComercialDto[];
}

export interface BandejaComercialResponse {
  area: { id: string; codigo: string; nombre: string };
  solicitudes: SolicitudComercialDetalleDto[];
}

function buildSolicitudTokenHeaders(tokenSolicitud?: string | null): Record<string, string> | undefined {
  if (!tokenSolicitud) return undefined;
  return { 'x-solicitud-token': tokenSolicitud };
}

export const atencionComercialService = {
  async obtenerCatalogoPiloto(codigoTupa: string): Promise<ConfiguracionComercialDto | null> {
    try {
      const { data } = await apiClient.get<ConfiguracionComercialDto>(
        `/api/v1/tramites/solicitudes-comerciales/catalogo/${encodeURIComponent(codigoTupa)}`,
      );
      return data;
    } catch {
      return null;
    }
  },

  async listarBandejaArea(estado?: string): Promise<BandejaComercialResponse> {
    const query = estado && estado !== 'TODOS' ? `?estado=${encodeURIComponent(estado)}` : '';
    const { data } = await apiClient.get<BandejaComercialResponse>(
      `/api/v1/tramites/solicitudes-comerciales/bandeja${query}`,
    );
    return data;
  },

  async obtenerDetalle(
    codigoOId: string,
    tokenSolicitud?: string | null,
  ): Promise<SolicitudComercialDetalleDto> {
    const { data } = await apiClient.get<SolicitudComercialDetalleDto>(
      `/api/v1/tramites/solicitudes-comerciales/${encodeURIComponent(codigoOId)}`,
      { headers: buildSolicitudTokenHeaders(tokenSolicitud) },
    );
    return data;
  },

  async registrarDisponibilidad(
    codigoOId: string,
    payload: {
      cantidadDisponible: number;
      cantidadOfrecida?: number;
      observacionOperativa?: string;
      versionEsperada?: number;
      idempotencyKey?: string;
    },
  ): Promise<SolicitudComercialDetalleDto> {
    const { data } = await apiClient.post<SolicitudComercialDetalleDto>(
      `/api/v1/tramites/solicitudes-comerciales/${encodeURIComponent(codigoOId)}/disponibilidad`,
      payload,
    );
    return data;
  },

  async confirmarDisponibilidadCiudadano(
    codigoOId: string,
    payload: {
      aceptar: boolean;
      motivo?: string;
      versionEsperada?: number;
      idempotencyKey?: string;
    },
    tokenSolicitud?: string | null,
  ): Promise<SolicitudComercialDetalleDto> {
    const { data } = await apiClient.post<SolicitudComercialDetalleDto>(
      `/api/v1/tramites/solicitudes-comerciales/${encodeURIComponent(codigoOId)}/confirmar-disponibilidad`,
      payload,
      { headers: buildSolicitudTokenHeaders(tokenSolicitud) },
    );
    return data;
  },

  async aprobarPapeletaSinteticaLab(
    codigoOId: string,
    payload: {
      observacion?: string;
      versionEsperada?: number;
      idempotencyKey?: string;
    } = {},
  ): Promise<SolicitudComercialDetalleDto> {
    const { data } = await apiClient.post<SolicitudComercialDetalleDto>(
      `/api/v1/tramites/solicitudes-comerciales/${encodeURIComponent(codigoOId)}/autorizacion-salida-lab`,
      payload,
    );
    return data;
  },

  async registrarEntregaYCierre(
    codigoOId: string,
    payload: {
      cantidadEntregada?: number;
      observacionEntrega?: string;
      cerrarSolicitud?: boolean;
      versionEsperada?: number;
      idempotencyKey?: string;
    } = {},
  ): Promise<SolicitudComercialDetalleDto> {
    const { data } = await apiClient.post<SolicitudComercialDetalleDto>(
      `/api/v1/tramites/solicitudes-comerciales/${encodeURIComponent(codigoOId)}/entregar`,
      payload,
    );
    return data;
  },

  async solicitarAccesoPublicoOtp(payload: {
    codigoSolicitud: string;
    numeroDocumento: string;
    correo: string;
  }): Promise<{ verificacionId: string; correo: string; estadoEnvio: string; expiraEnMinutos: number }> {
    const { data } = await apiClient.post(
      '/api/v1/tramites/solicitudes-comerciales/consulta-publica/solicitar-acceso',
      payload,
    );
    return data;
  },

  async confirmarAccesoPublicoOtp(payload: {
    codigoSolicitud: string;
    numeroDocumento: string;
    correo: string;
    verificacionId: string;
    codigo: string;
  }): Promise<{
    verificado: true;
    idSolicitud: string;
    codigoSolicitud: string;
    tokenAcceso: string;
    expiraEnMinutos: number;
  }> {
    const { data } = await apiClient.post(
      '/api/v1/tramites/solicitudes-comerciales/consulta-publica/confirmar-acceso',
      payload,
    );
    return data;
  },
};
