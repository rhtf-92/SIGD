import { apiClient } from '../api/client';

export type EstadoRequerimientoInterno =
  | 'BORRADOR'
  | 'EMITIDO'
  | 'PENDIENTE_REVISION'
  | 'OBSERVADO'
  | 'CORRECCION_SOLICITADA'
  | 'APROBADO'
  | 'RECHAZADO'
  | 'ATENDIDO_PARCIAL'
  | 'ATENDIDO_TOTAL'
  | 'ENTREGADO'
  | 'CERRADO'
  | 'ANULADO';

export type PrioridadRequerimiento = 'BAJA' | 'NORMAL' | 'ALTA' | 'URGENTE';

export interface ItemRequerimientoInputDto {
  tipoItem: 'BIEN' | 'SERVICIO';
  nombreBienServicio: string;
  descripcion: string;
  cantidad: number;
  unidadMedida: string;
  observacion?: string | null;
}

export interface EntregaRequerimientoDto {
  entregaId: string;
  responsableEntregaId: string;
  responsableEntregaNombre: string;
  responsableRecepcionId: string;
  responsableRecepcionNombre: string;
  unidadEntregaAreaId: string | null;
  fechaEntrega: string;
  detalleItems: Array<{
    itemId: string;
    nombreBienServicio: string;
    cantidadEntregada: number;
    unidadMedida: string;
    estadoBien: string;
  }>;
  observaciones: string | null;
  estadoBien: string;
  conformidadEstado: string;
  conformidadActorId: string | null;
  conformidadActorNombre: string | null;
  conformidadFecha: string | null;
  conformidadObservacion: string | null;
  evidenciaSustentoId: string | null;
  cantidadesInmutables: boolean;
  cerradoEn: string | null;
  cerradoPor: string | null;
}

export interface RequerimientoInternoDetalleDto {
  requerimientoId: string;
  codigoBorrador: string;
  documentoInternoId: string;
  numeroDocumento: string | null;
  numeroCorrelativo: number | null;
  estadoDocumentoInterno: string;
  plantillaCodigo: string;
  plantillaVersion: number;
  plantillaAprobadaOficial: boolean;
  siglaProvisional: string | null;
  siglaAprobadaOficial: boolean;
  estado: EstadoRequerimientoInterno;
  etapaRevisionEstado?: string;
  etapaAutorizacionEstado: string;
  etapaAbastecimientoEstado: string;
  etapaEntregaEstado?: string;
  configCircuito: {
    configId: string;
    codigoCircuito: string;
    version: number;
    unidadRevisionAreaId: string | null;
    unidadRevisionCodigo?: string | null;
    unidadRevisionNombre?: string | null;
    observacionProvisionalLabHabilitada: boolean;
    unidadAprobadoraAreaId: string | null;
    unidadAprobadoraCodigo?: string | null;
    unidadAprobadoraNombre?: string | null;
    permisoAprobacionRequerido?: string | null;
    autorizacionConfirmadaInstitucional: boolean;
    unidadAbastecimientoAreaId?: string | null;
    unidadAbastecimientoCodigo?: string | null;
    unidadAbastecimientoNombre?: string | null;
    unidadAlmacenAreaId?: string | null;
    unidadAlmacenCodigo?: string | null;
    unidadAlmacenNombre?: string | null;
    unidadAdministrativaAreaId?: string | null;
    unidadAdministrativaCodigo?: string | null;
    unidadAdministrativaNombre?: string | null;
    unidadEjecutoraAreaId?: string | null;
    unidadEjecutoraCodigo?: string | null;
    unidadEjecutoraNombre?: string | null;
    abastecimientoConfirmadoInstitucional: boolean;
    unidadEntregaAreaId?: string | null;
    unidadEntregaCodigo?: string | null;
    unidadEntregaNombre?: string | null;
    entregaConfirmadaInstitucional?: boolean;
    conformidadCargoCodigo?: string | null;
    conformidadPerfilCodigo?: string | null;
    conformidadConfirmadaInstitucional?: boolean;
    documentosRequeridosPorActuacion?: Record<string, string[]>;
    permisosPorTransicion?: Record<string, string>;
    esProvisionalLab: boolean;
    aprobadoOficial: boolean;
    observacionInstitucional: string | null;
  };
  areaSolicitanteId: string;
  areaSolicitanteCodigo: string;
  areaSolicitanteNombre: string;
  areaDestinatariaId: string | null;
  areaDestinatariaCodigo: string | null;
  areaDestinatariaNombre: string | null;
  responsableSolicitanteId: string;
  responsableSolicitanteNombre: string;
  creadoPor: string;
  creadoPorNombre: string;
  emitidoPor: string | null;
  emitidoEn: string | null;
  asunto: string;
  justificacion: string;
  prioridad: PrioridadRequerimiento;
  observaciones: string | null;
  observacionRevisionActual: string | null;
  respuestaObservacionActual: string | null;
  motivoSolicitudCorreccion?: string | null;
  disponibilidadInformada: number | null;
  cantidadAprobada: number | null;
  cantidadAtendida: number | null;
  motivoRechazo: string | null;
  fechaEntrega: string | null;
  conformidadObservacion: string | null;
  sha256Pdf: string | null;
  archivoAutomatico?: {
    codigoArchivo: string;
    serieCodigo: string;
    serieNombre: string;
    subserieCodigo: string;
    estante: string;
    balda: string;
    caja: string;
    observaciones: string;
    resumenHistorial: string;
    archivadoAutomatico: boolean;
  } | null;
  versionConcurrencia: number;
  creadoEn: string;
  actualizadoEn: string;
  items: Array<{
    itemId: string;
    orden: number;
    tipoItem: 'BIEN' | 'SERVICIO';
    nombreBienServicio: string;
    descripcion: string;
    cantidad: number;
    unidadMedida: string;
    cantidadAprobada: number | null;
    disponibilidadInformada?: number | null;
    cantidadAtendida: number | null;
    saldoPendiente?: number | null;
    motivoAtencionParcial?: string | null;
    motivoRechazo?: string | null;
    evidenciaSustentoId?: string | null;
    observacion: string | null;
  }>;
  sustentos: Array<{
    sustentoId: string;
    nombreArchivo: string;
    mimeType: string;
    tamanoBytes: number;
    sha256: string;
    subidoPor: string;
    creadoEn: string;
  }>;
  entregas?: EntregaRequerimientoDto[];
  historial: Array<{
    historialId: string;
    tipoEvento: string;
    estadoAnterior: string | null;
    estadoPosterior: string;
    etapaAutorizacionSnap: string | null;
    actorUsuarioId: string | null;
    actorNombre: string | null;
    actorAreaCodigo: string | null;
    detalle: string | null;
    creadoEn: string;
  }>;
  capacidades: {
    puedeEditarBorrador: boolean;
    puedeEmitir: boolean;
    puedeObservar: boolean;
    puedeResponderObservacion: boolean;
    puedeAprobar: boolean;
    puedeRechazar?: boolean;
    puedeSolicitarCorreccion?: boolean;
    motivoBloqueoAprobacion: string | null;
    puedeAbastecerOEntregar: boolean;
    motivoBloqueoAbastecimiento: string | null;
    puedeEntregar?: boolean;
    motivoBloqueoEntrega?: string | null;
    puedeDarConformidad?: boolean;
    motivoBloqueoConformidad?: string | null;
    puedeAtenderDirecto?: boolean;
  };
}

export interface NotificacionInternaRequerimientoDto {
  id: string;
  asunto: string;
  tipoActo: string;
  numeroDocumento: string | null;
  estado: string;
  fechaDeposito: string;
  fechaLectura: string | null;
  cuerpo: Record<string, unknown>;
}

const BASE = '/api/v1/documentos/requerimientos-internos';

export const requerimientosInternosService = {
  async listarBandeja(params?: {
    modo?: 'ENVIADOS' | 'RECIBIDOS' | 'TODOS';
    estado?: string;
  }): Promise<{ requerimientos: RequerimientoInternoDetalleDto[] }> {
    const resp = await apiClient.get<{ requerimientos: RequerimientoInternoDetalleDto[] }>(
      `${BASE}/bandeja`,
      { params },
    );
    return resp.data;
  },

  async obtenerPorId(id: string): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.get<RequerimientoInternoDetalleDto>(`${BASE}/${id}`);
    return resp.data;
  },

  async crearBorrador(payload: {
    areaSolicitanteId?: string;
    areaDestinatariaId?: string | null;
    asunto: string;
    justificacion: string;
    prioridad: PrioridadRequerimiento;
    observaciones?: string | null;
    items: ItemRequerimientoInputDto[];
  }): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.post<RequerimientoInternoDetalleDto>(BASE, payload);
    return resp.data;
  },

  async actualizarBorrador(
    id: string,
    payload: {
      asunto?: string;
      justificacion?: string;
      prioridad?: PrioridadRequerimiento;
      observaciones?: string | null;
      items?: ItemRequerimientoInputDto[];
      versionEsperada: number;
    },
  ): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.patch<RequerimientoInternoDetalleDto>(`${BASE}/${id}`, payload);
    return resp.data;
  },

  async emitir(id: string, versionEsperada?: number): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.post<RequerimientoInternoDetalleDto>(`${BASE}/${id}/emitir`, {
      versionEsperada,
    });
    return resp.data;
  },

  async observar(
    id: string,
    payload: { motivoObservacion: string; versionEsperada?: number },
  ): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.post<RequerimientoInternoDetalleDto>(
      `${BASE}/${id}/observar`,
      payload,
    );
    return resp.data;
  },

  async responderObservacion(
    id: string,
    payload: { respuestaTexto: string; versionEsperada?: number },
  ): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.post<RequerimientoInternoDetalleDto>(
      `${BASE}/${id}/responder-observacion`,
      payload,
    );
    return resp.data;
  },

  async adjuntarSustento(
    id: string,
    payload: { nombreArchivo: string; pdfBase64: string },
  ): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.post<RequerimientoInternoDetalleDto>(
      `${BASE}/${id}/sustentos`,
      payload,
    );
    return resp.data;
  },

  async descargarPdfBlob(id: string): Promise<Blob> {
    const resp = await apiClient.get(`${BASE}/${id}/pdf`, { responseType: 'blob' });
    return resp.data as Blob;
  },

  async listarNotificaciones(): Promise<NotificacionInternaRequerimientoDto[]> {
    const resp = await apiClient.get<{ notificaciones: NotificacionInternaRequerimientoDto[] }>(
      `${BASE}/notificaciones`,
    );
    return resp.data.notificaciones;
  },

  async marcarNotificacionLeida(notifId: string): Promise<void> {
    await apiClient.patch(`${BASE}/notificaciones/${notifId}/leida`, {});
  },

  async atenderFirmarYArchivar(
    id: string,
    payload?: { observacion?: string; receptorNombre?: string },
  ): Promise<RequerimientoInternoDetalleDto> {
    const resp = await apiClient.post<RequerimientoInternoDetalleDto>(
      `${BASE}/${encodeURIComponent(id)}/atender-y-archivar`,
      payload ?? {},
    );
    return resp.data;
  },
};
