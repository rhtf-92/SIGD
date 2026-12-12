import { useAuthStore } from '../stores/authStore';
import { publicTrackingHeaders } from './radicacionPublicaService';
import type { NotificacionCorreoFutEstado } from '../types/tramiteWizardState';

export interface OpcionesDescargaSegura {
  tokenSeguimiento?: string;
  cutParaSesion?: string;
  abrirEnPestaña?: boolean;
  soloBlob?: boolean;
}

export interface ResultadoDescargaSegura {
  ok: boolean;
  status: number;
  mensaje: string;
  detalle: string;
  urlBlob?: string;
}

/**
 * Obtiene el token JWT del usuario si cuenta con una sesión iniciada
 */
function obtenerTokenSesion(): string | null {
  try {
    const tokenStore = useAuthStore.getState().accessToken;
    if (tokenStore) return tokenStore;
  } catch {}

  if (typeof localStorage !== 'undefined') {
    try {
      const authRaw = localStorage.getItem('sigd_auth');
      if (authRaw) {
        const parsed = JSON.parse(authRaw);
        const token = parsed.state?.accessToken ?? parsed.accessToken;
        if (token) return token;
      }
    } catch {}

    const directToken = localStorage.getItem('sigd_token') || localStorage.getItem('token');
    if (directToken) return directToken;
  }

  if (typeof sessionStorage !== 'undefined') {
    const sessionToken = sessionStorage.getItem('sigd_token') || sessionStorage.getItem('token');
    if (sessionToken) return sessionToken;
  }

  return null;
}

/**
 * Descarga o abre de forma segura y controlada un PDF protegido institucionalmente.
 * Previene la apertura directa en nueva pestaña que expondría respuestas JSON crudas (403 Forbidden o 401).
 * Si no está autorizado, retorna una respuesta estructurada con mensajes amigables para el usuario.
 */
export async function descargarDocumentoSeguro(
  urlBase: string,
  nombreArchivo: string,
  opciones?: OpcionesDescargaSegura
): Promise<ResultadoDescargaSegura> {
  const urlObj = new URL(urlBase, window.location.origin);

  if (opciones?.tokenSeguimiento && !urlObj.searchParams.has('token')) {
    urlObj.searchParams.set('token', opciones.tokenSeguimiento);
  }

  const headers: Record<string, string> = {
    Accept: 'application/pdf, application/json, */*',
  };

  const tokenSesion = obtenerTokenSesion();
  if (tokenSesion) {
    headers['Authorization'] = `Bearer ${tokenSesion}`;
  }

  if (opciones?.tokenSeguimiento) {
    headers['X-SIGD-Public-Tracking-Token'] = opciones.tokenSeguimiento;
  }

  if (opciones?.cutParaSesion) {
    const tracking = publicTrackingHeaders(opciones.cutParaSesion);
    for (const [k, v] of Object.entries(tracking)) {
      if (!headers[k]) headers[k] = v;
    }
  }

  try {
    const response = await fetch(urlObj.toString(), {
      method: 'GET',
      headers,
    });

    if (response.ok) {
      const arrayBuf = await response.arrayBuffer();
      const blob = new Blob([arrayBuf], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);

      if (opciones?.soloBlob) {
        return {
          ok: true,
          status: response.status,
          mensaje: 'Documento PDF cargado correctamente',
          detalle: 'Listo para vista previa e impresión sin alterar correlativos.',
          urlBlob: blobUrl,
        };
      }

      if (opciones?.abrirEnPestaña !== false) {
        const ventana = window.open(blobUrl, '_blank', 'noopener,noreferrer');
        if (!ventana) {
          // Si el bloqueador de ventanas emergentes bloqueó el popup, forzar descarga mediante link
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = nombreArchivo;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      } else {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = nombreArchivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }

      // Revocar URL tras 60 segundos
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);

      return {
        ok: true,
        status: response.status,
        mensaje: 'Comprobante descargado correctamente',
        detalle: 'El documento PDF fue generado y emitido exitosamente.',
        urlBlob: blobUrl,
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: response.status,
        mensaje: 'No tiene permiso para ver este comprobante',
        detalle: 'Ingrese con su token de seguimiento o sesión institucional para descargar el comprobante.',
      };
    }

    if (response.status === 404) {
      let detalle404 = 'No se encontró un comprobante de pago oficial verificado para este expediente.';
      try {
        const json = await response.json();
        if (json.detail || json.message) {
          detalle404 = json.detail || json.message;
        }
      } catch {}
      return {
        ok: false,
        status: 404,
        mensaje: 'Comprobante no encontrado',
        detalle: detalle404,
      };
    }

    let detalleOtro = 'No se pudo obtener el documento solicitado en este momento.';
    try {
      const json = await response.json();
      if (json.detail || json.message) {
        detalleOtro = json.detail || json.message;
      }
    } catch {}

    return {
      ok: false,
      status: response.status,
      mensaje: 'Servicio no disponible temporalmente',
      detalle: detalleOtro,
    };
  } catch (err) {
    console.error('[descargarDocumentoSeguro] Error de conexión:', err);
    return {
      ok: false,
      status: 0,
      mensaje: 'Error de conexión',
      detalle: 'No fue posible contactar con el servidor institucional para obtener el comprobante.',
    };
  }
}

/**
 * Descarga segura del Comprobante de Pago Oficial de un expediente
 */
export async function descargarComprobantePagoSeguro(
  cut: string,
  opciones?: OpcionesDescargaSegura
): Promise<ResultadoDescargaSegura> {
  const cutLimpio = cut.trim().toUpperCase();
  const url = `/api/v1/tramites/publico/expedientes/${encodeURIComponent(cutLimpio)}/comprobante/pdf`;
  return descargarDocumentoSeguro(url, `Recibo_Oficial_${cutLimpio}.pdf`, opciones);
}

/**
 * Descarga segura de la Orden de Pago Institucional
 */
export async function descargarOrdenPagoSegura(
  idOrCut: string,
  opciones?: OpcionesDescargaSegura
): Promise<ResultadoDescargaSegura> {
  const target = idOrCut.trim();
  const url = `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/orden-pago/pdf`;
  return descargarDocumentoSeguro(url, `Orden_Pago_${target}.pdf`, opciones);
}

/**
 * Descarga segura del Formulario Único de Trámite (FUT) generado automáticamente en PDF
 */
export async function descargarFutSeguro(
  idOrCut: string,
  cutNombreArchivo: string,
  opciones?: OpcionesDescargaSegura & { publico?: boolean }
): Promise<ResultadoDescargaSegura> {
  const target = idOrCut.trim();
  const base = opciones?.publico
    ? `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/fut/pdf`
    : `/api/v1/tramites/expedientes/${encodeURIComponent(target)}/fut/pdf`;
  return descargarDocumentoSeguro(base, `FUT_${cutNombreArchivo}.pdf`, {
    ...opciones,
    cutParaSesion: opciones?.cutParaSesion ?? cutNombreArchivo,
  });
}

/**
 * Reintenta el envío de correo con el FUT PDF adjunto sin duplicar expediente ni FUT
 */
export async function reenviarCorreoFutSeguro(
  idOrCut: string,
  cutParaSesion: string,
  opciones?: { tokenSeguimiento?: string; publico?: boolean }
): Promise<{ ok: boolean; data?: NotificacionCorreoFutEstado; error?: string }> {
  const target = idOrCut.trim();
  const path = opciones?.publico
    ? `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/fut/reenviar-correo`
    : `/api/v1/tramites/expedientes/${encodeURIComponent(target)}/fut/reenviar-correo`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const tokenSesion = obtenerTokenSesion();
  if (tokenSesion && !opciones?.publico) {
    headers['Authorization'] = `Bearer ${tokenSesion}`;
  }
  if (opciones?.tokenSeguimiento) {
    headers['X-SIGD-Public-Tracking-Token'] = opciones.tokenSeguimiento;
  }
  const tracking = publicTrackingHeaders(cutParaSesion);
  for (const [k, v] of Object.entries(tracking)) {
    if (!headers[k]) headers[k] = v;
  }

  try {
    const resp = await fetch(new URL(path, window.location.origin).toString(), {
      method: 'POST',
      headers,
      body: '{}',
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json) {
      return {
        ok: false,
        error: json?.detail || json?.message || 'No se pudo reintentar el envío del correo electrónico.',
      };
    }
    return { ok: true, data: json as NotificacionCorreoFutEstado };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error de conexión al reintentar el envío.',
    };
  }
}

/**
 * Descarga segura del Cargo de Recepción Formal de Mesa de Partes (PDF independiente)
 */
export async function descargarCargoRecepcionSeguro(
  idOrCut: string,
  cutNombreArchivo: string,
  opciones?: OpcionesDescargaSegura & { publico?: boolean }
): Promise<ResultadoDescargaSegura> {
  const target = idOrCut.trim();
  const base = opciones?.publico
    ? `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/cargo-recepcion/pdf`
    : `/api/v1/tramites/expedientes/${encodeURIComponent(target)}/cargo-recepcion/pdf`;
  return descargarDocumentoSeguro(base, `Cargo_Recepcion_${cutNombreArchivo}.pdf`, {
    ...opciones,
    cutParaSesion: opciones?.cutParaSesion ?? cutNombreArchivo,
  });
}

/**
 * Reintenta el envío del segundo correo institucional con el Cargo de Recepción PDF adjunto
 */
export async function reenviarCorreoCargoRecepcionSeguro(
  idOrCut: string,
  cutParaSesion: string,
  opciones?: { tokenSeguimiento?: string; publico?: boolean }
): Promise<{ ok: boolean; data?: NotificacionCorreoFutEstado; error?: string }> {
  const target = idOrCut.trim();
  const path = opciones?.publico
    ? `/api/v1/tramites/publico/expedientes/${encodeURIComponent(target)}/cargo-recepcion/reenviar-correo`
    : `/api/v1/tramites/expedientes/${encodeURIComponent(target)}/cargo-recepcion/reenviar-correo`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const tokenSesion = obtenerTokenSesion();
  if (tokenSesion && !opciones?.publico) {
    headers['Authorization'] = `Bearer ${tokenSesion}`;
  }
  if (opciones?.tokenSeguimiento) {
    headers['X-SIGD-Public-Tracking-Token'] = opciones.tokenSeguimiento;
  }
  const tracking = publicTrackingHeaders(cutParaSesion);
  for (const [k, v] of Object.entries(tracking)) {
    if (!headers[k]) headers[k] = v;
  }

  try {
    const resp = await fetch(new URL(path, window.location.origin).toString(), {
      method: 'POST',
      headers,
      body: '{}',
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json) {
      return {
        ok: false,
        error: json?.detail || json?.message || 'No se pudo reintentar el envío del correo del Cargo de Recepción.',
      };
    }
    return { ok: true, data: json as NotificacionCorreoFutEstado };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error de conexión al reintentar el envío.',
    };
  }
}
