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
const CSP_SPA_INTEGRADA =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; frame-src 'self' blob:; object-src 'self' blob:; base-uri 'self'; frame-ancestors 'none';";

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
  res.setHeader('Content-Security-Policy', servirSpa ? CSP_SPA_INTEGRADA : CSP_ESTRICTO_API);

  if (process.env.NODE_ENV === 'production' || req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}
