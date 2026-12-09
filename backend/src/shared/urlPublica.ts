/**
 * Resuelve la URL base pública del portal SIGD a partir de las variables de entorno
 * desplegadas (Oracle Cloud / Render / desarrollo local), evitando dominios ficticios
 * codificados en duro en los QR, PDFs y enlaces de notificación.
 */
export function obtenerUrlBasePublica(
  fallback = 'https://sigd-suiza.duckdns.org',
): string {
  const dominioRaw = (process.env.PUBLIC_DOMAIN ?? '').trim();
  const dominioConEsquema = dominioRaw
    ? /^https?:\/\//i.test(dominioRaw)
      ? dominioRaw
      : `https://${dominioRaw}`
    : '';

  const candidatas = [
    process.env.PUBLIC_APP_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.FRONTEND_URL,
    process.env.HOST_PUBLICO,
    process.env.APP_URL,
    dominioConEsquema,
  ];

  for (const raw of candidatas) {
    const limpia = (raw ?? '').trim().replace(/\/+$/, '');
    if (limpia && /^https?:\/\//i.test(limpia)) {
      return limpia;
    }
  }

  return fallback.trim().replace(/\/+$/, '');
}

/**
 * Construye la URL pública de consulta ciudadana para códigos QR y enlaces de seguimiento.
 * Solo incluye `?documento=` cuando se pasa explícitamente (respetando Ley 29733 en cargos QR).
 */
export function construirUrlConsultaPublica(
  cut: string,
  documento?: string | null,
): string {
  const base = obtenerUrlBasePublica();
  const ruta = `${base}/consulta/${encodeURIComponent(cut.trim())}`;
  const docLimpio = (documento ?? '').trim();
  if (!docLimpio) {
    return ruta;
  }
  return `${ruta}?documento=${encodeURIComponent(docLimpio)}`;
}

/**
 * Construye la URL pública del portal validador CVD para códigos QR de documentos firmados.
 */
export function construirUrlValidadorCvd(cvd: string): string {
  const base = obtenerUrlBasePublica();
  return `${base}/validador-cvd/${encodeURIComponent(cvd.trim())}`;
}
