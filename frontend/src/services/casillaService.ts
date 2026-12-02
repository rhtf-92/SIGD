/**
 * Módulo: Capa de Servicio para Casilla Electrónica y Acuse Legal (ENT-M01-05)
 * Centraliza las llamadas HTTP reales, sin mocks ni datos en memoria.
 * Consume los endpoints autenticados de Casilla y sus descargas reales.
 */

import { apiClient } from "../api/client";
import { env } from "../config/env";
import type {
  EstadisticasCasilla,
  FiltrosCasilla,
  GenerarAcuseRequest,
  GenerarAcuseResponse,
  Notificacion,
  NotificacionesResponse,
} from "../types/casilla";

// ===========================================================================
// CONSTANTES DE ENDPOINTS (Fácilmente editables según documentación del backend)
// ===========================================================================
export const CASILLA_ENDPOINTS = {
  /**
   * GET /api/v1/casilla/notificaciones
   * Query params: page, limit, tipo, estado, fechaInicio, fechaFin, busqueda
   */
  LISTAR_NOTIFICACIONES: "/api/v1/casilla/notificaciones",

  /**
   * GET /api/v1/casilla/notificaciones/:id
   * Obtiene el detalle completo del acto administrativo y notificación
   */
  DETALLE_NOTIFICACION: (id: string) => `/api/v1/casilla/notificaciones/${id}`,

  /**
   * PATCH /api/v1/casilla/notificaciones/:id/lectura
   * Registra el primer acceso/lectura del administrado
   */
  MARCAR_LEIDO: (id: string) => `/api/v1/casilla/notificaciones/${id}/lectura`,

  /**
   * POST /api/v1/casilla/notificaciones/:id/acuse
   * Solicita al backend el registro idempotente del acuse
   * La primera emisión requiere { confirmacionAdministrado: true }.
   * Response: { success: boolean, data: AcuseNotificacion (con timestamp ISO-8601 y hash SHA-256) }
   */
  GENERAR_ACUSE: (id: string) => `/api/v1/casilla/notificaciones/${id}/acuse`,

  /**
   * GET /api/v1/casilla/estadisticas
   * Retorna métricas de la casilla (no leídos, notificados, etc.)
   */
  ESTADISTICAS: "/api/v1/casilla/estadisticas",

  /**
   * GET /api/v1/casilla/notificaciones/:id/documento/descargar
   * Descarga el acto administrativo en PDF
   */
  DESCARGAR_DOCUMENTO: (id: string) =>
    `/api/v1/casilla/notificaciones/${id}/documento/descargar`,

  /**
   * GET /api/v1/casilla/notificaciones/:id/acuse/descargar
   * Descarga el PDF generado a partir del registro del acuse
   */
  DESCARGAR_ACUSE: (id: string) =>
    `/api/v1/casilla/notificaciones/${id}/acuse/descargar`,
} as const;

async function guardarPdf(blob: Blob, nombre: string, signal?: AbortSignal) {
  if (await blob.slice(0, 5).text() !== "%PDF-") {
    throw new Error("El servidor no devolvió un archivo PDF válido.");
  }
  signal?.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nombre;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

// ===========================================================================
// SERVICIO DE CASILLA ELECTRÓNICA
// ===========================================================================
export const casillaService = {
  /**
   * Obtiene el listado paginado de notificaciones aplicando filtros de tipo, fecha y estado
   */
  async getNotificaciones(
    filtros: FiltrosCasilla,
    signal?: AbortSignal,
  ): Promise<NotificacionesResponse> {
    const response = await apiClient.get<NotificacionesResponse>(
      CASILLA_ENDPOINTS.LISTAR_NOTIFICACIONES,
      {
        signal,
        params: {
          page: filtros.page,
          limit: filtros.limit,
          tipo: filtros.tipo !== "TODOS" ? filtros.tipo : undefined,
          estado: filtros.estado !== "TODOS" && filtros.estado !== undefined
            ? filtros.estado
            : undefined,
          fechaInicio: filtros.fechaInicio || undefined,
          fechaFin: filtros.fechaFin || undefined,
          busqueda: filtros.busqueda || undefined,
        },
      },
    );
    if (!Array.isArray(response.data?.data) || !response.data.meta) {
      throw new Error("El servidor no devolvió una bandeja válida.");
    }
    return response.data;
  },

  /**
   * Obtiene una notificación por su identificador
   */
  async getNotificacionById(id: string, signal?: AbortSignal): Promise<Notificacion> {
    const response = await apiClient.get<Notificacion>(
      CASILLA_ENDPOINTS.DETALLE_NOTIFICACION(id),
      { signal },
    );
    return response.data;
  },

  /**
   * Marca una notificación como LEÍDA tras su apertura en el modal
   */
  async marcarComoLeido(id: string, signal?: AbortSignal): Promise<Notificacion> {
    const response = await apiClient.patch<Notificacion>(
      CASILLA_ENDPOINTS.MARCAR_LEIDO(id),
      undefined,
      { signal },
    );
    if (response.data?.id !== id || !response.data.fechaLecturaIso) {
      throw new Error("El servidor no confirmó el registro de la lectura.");
    }
    return response.data;
  },

  /**
   * Registra el acuse y muestra fecha/hora y hash provistos por el servidor.
   * El hash del registro no acredita por sí solo la firma de un PDF.
   */
  async generarAcuseLegal(
    notificacionId: string,
    signal?: AbortSignal,
  ): Promise<GenerarAcuseResponse> {
    const response = await apiClient.post<GenerarAcuseResponse>(
      CASILLA_ENDPOINTS.GENERAR_ACUSE(notificacionId),
      {
        notificacionId,
        confirmacionAdministrado: true,
        metadataCliente: {
          navegador: navigator.userAgent,
          zonaHoraria: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      } satisfies GenerarAcuseRequest,
      { signal },
    );
    const resultado = response.data;
    if (resultado?.success !== true || resultado.data?.idNotificacion !== notificacionId
      || resultado.notificacionActualizada?.id !== notificacionId
      || resultado.notificacionActualizada.estado !== "NOTIFICADO"
      || !resultado.data.idAcuse || resultado.notificacionActualizada.acuse?.idAcuse !== resultado.data.idAcuse) {
      throw new Error("El servidor no confirmó el registro del acuse.");
    }
    return resultado;
  },

  /**
   * Obtiene estadísticas de la casilla del usuario
   */
  async getEstadisticas(signal?: AbortSignal): Promise<EstadisticasCasilla> {
    const response = await apiClient.get<EstadisticasCasilla>(
      CASILLA_ENDPOINTS.ESTADISTICAS,
      { signal },
    );
    const stats = response.data;
    if (!stats || [stats.total, stats.noLeidos, stats.leidos, stats.notificados]
      .some((valor) => !Number.isSafeInteger(valor) || valor < 0)) {
      throw new Error("El servidor no devolvió contadores válidos.");
    }
    return stats;
  },

  /** Solicita al backend una URL temporal tras validar la propiedad del documento. */
  async descargarDocumento(notificacionId: string, signal?: AbortSignal): Promise<void> {
    const { data } = await apiClient.get<{ downloadUrl: string }>(
      CASILLA_ENDPOINTS.DESCARGAR_DOCUMENTO(notificacionId),
      { signal },
    );
    if (typeof data?.downloadUrl !== "string" || !data.downloadUrl.startsWith("/api/v1/storage/download/")) {
      throw new Error("El servidor no devolvió una ruta de descarga válida.");
    }
    const origenApi = new URL(env.apiBaseUrl || window.location.origin, window.location.origin);
    const ruta = new URL(data.downloadUrl, origenApi);
    if (ruta.origin !== origenApi.origin || !ruta.pathname.startsWith("/api/v1/storage/download/")) {
      throw new Error("El servidor no devolvió una ruta de descarga válida.");
    }
    signal?.throwIfAborted();
    const { data: firmado } = await apiClient.get<{ downloadUrl: string }>(ruta.pathname, { signal });
    if (typeof firmado?.downloadUrl !== "string" || !firmado.downloadUrl) {
      throw new Error("El servidor no devolvió el enlace temporal de descarga.");
    }
    const url = new URL(firmado.downloadUrl, origenApi);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("El enlace del documento no usa un protocolo permitido.");
    }
    const descarga = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal });
    if (!descarga.ok) {
      throw new Error(`El almacenamiento no pudo entregar el documento (HTTP ${descarga.status}).`);
    }
    await guardarPdf(await descarga.blob(), `ACTO_${notificacionId}.pdf`, signal);
  },

  /** Descarga el PDF de acuse generado y servido por el backend. */
  async descargarAcuse(notificacionId: string, signal?: AbortSignal): Promise<void> {
    const response = await apiClient.get<Blob>(CASILLA_ENDPOINTS.DESCARGAR_ACUSE(notificacionId), {
      responseType: "blob",
      signal,
    });
    await guardarPdf(response.data, `ACUSE_${notificacionId}.pdf`, signal);
  },
};
