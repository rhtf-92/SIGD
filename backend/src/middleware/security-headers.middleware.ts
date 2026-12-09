import type { Request, Response, NextFunction } from 'express';

/**
 * Middleware de Hardening HTTP (SEC-09)
 * Aplica cabeceras de seguridad defensivas en profundidad:
 * - X-Content-Type-Options: nosniff (evita MIME-sniffing)
 * - X-Frame-Options: DENY (mitiga Clickjacking)
 * - Referrer-Policy: strict-origin-when-cross-origin (evita fuga de tokens/IDs en URLs referer)
 * - Strict-Transport-Security: HSTS de 1 año con subdominios en producción
 * - Permissions-Policy: restringe APIs de hardware innecesarias
 */
const CSP_ESTRICTO_API = "default-src 'self'; frame-ancestors 'none';";

function obtenerOrigenS3Externo(): string {
  const crudo = process.env.S3_ENDPOINT?.trim();
  if (!crudo) return '';
  try {
    const u = new URL(crudo);
    if (
      u.protocol === 'https:' &&
      u.hostname !== 'localhost' &&
      u.hostname !== '127.0.0.1'
    ) {
      return u.origin;
    }
  } catch {
    // Ignorar URL malformada
  }
  return '';
}

function construirCspSpaIntegrada(): string {
  const origenS3 = obtenerOrigenS3Externo();
  const extraS3 = origenS3 ? ` ${origenS3}` : '';
  return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*${extraS3}; frame-src 'self' blob:${extraS3}; object-src 'self' blob:${extraS3}; base-uri 'self'; frame-ancestors 'none';`;
}

function esRutaTecnicaApi(ruta: string): boolean {
  return (
    ruta.startsWith('/api') ||
    ruta === '/health' ||
    ruta === '/ready' ||
    ruta.startsWith('/demo-pay')
  );
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  const servirSpa = process.env.SERVE_STATIC_FRONTEND === 'true' && !esRutaTecnicaApi(req.path ?? '');
  res.setHeader('Content-Security-Policy', servirSpa ? construirCspSpaIntegrada() : CSP_ESTRICTO_API);

  if (process.env.NODE_ENV === 'production' || req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}
