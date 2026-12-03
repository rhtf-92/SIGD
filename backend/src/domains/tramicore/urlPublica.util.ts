import type { Request } from 'express';

const HOSTS_LOCALES = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '0:0:0:0:0:0:0:1',
  'host.docker.internal',
]);

const PUBLIC_BASE_URL_DEFAULT = 'http://localhost:5173';

function primerValor(valor: string | string[] | undefined): string | undefined {
  if (Array.isArray(valor)) return valor[0];
  return valor;
}

export function extraerHostname(host: string): string {
  const limpio = host.trim().toLowerCase();
  if (limpio.startsWith('[')) {
    const fin = limpio.indexOf(']');
    return fin >= 0 ? limpio.slice(1, fin) : limpio;
  }
  return limpio.split(':')[0] ?? limpio;
}

export function esHostLocalOPrivado(host: string): boolean {
  const hostname = extraerHostname(host);
  if (!hostname) return false;
  if (HOSTS_LOCALES.has(hostname) || hostname.endsWith('.localhost')) return true;
  if (hostname.endsWith('.local')) return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }

  if (hostname.startsWith('fe80:') || hostname.startsWith('fc') || hostname.startsWith('fd')) {
    return true;
  }

  return false;
}

export function normalizarBaseUrl(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  let crudo = valor.trim();
  if (!crudo) return null;

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(crudo)) {
    if (!/^[\w.-]+(?::\d+)?(?:\/|$)/.test(crudo)) return null;
    crudo = `http://${crudo}`;
  }

  try {
    const url = new URL(crudo);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

function basePermitida(base: string, req: Request): boolean {
  let hostname: string;
  try {
    hostname = new URL(base).hostname;
  } catch {
    return false;
  }

  if (esHostLocalOPrivado(hostname)) return true;

  const configurada = normalizarBaseUrl(process.env.HOST_PUBLICO);
  if (configurada && new URL(configurada).hostname === hostname) return true;

  const forwardedHost = primerValor(req.headers['x-forwarded-host']);
  const host = forwardedHost ?? req.headers.host;
  if (host && extraerHostname(host) === hostname.toLowerCase()) return true;

  return false;
}

export function resolverBaseUrlPublica(req: Request): string {
  const baseExplicita = normalizarBaseUrl(
    req.get('x-public-base-url') ??
      (typeof req.query?.baseUrl === 'string' ? req.query.baseUrl : undefined),
  );
  if (baseExplicita && basePermitida(baseExplicita, req)) return baseExplicita;

  const forwardedHost = primerValor(req.headers['x-forwarded-host']);
  const host = forwardedHost ?? req.headers.host;
  const proto =
    primerValor(req.headers['x-forwarded-proto']) ??
    req.protocol ??
    'http';
  const baseDelHost = host ? normalizarBaseUrl(`${proto}://${host}`) : null;
  const hostLocal = host ? esHostLocalOPrivado(host) : false;

  if (baseDelHost && !hostLocal) {
    return normalizarBaseUrl(process.env.HOST_PUBLICO) ?? baseDelHost;
  }

  const baseReferer = normalizarBaseUrl(req.headers.referer);
  if (baseReferer) {
    if (basePermitida(baseReferer, req)) return baseReferer;
  }

  if (baseDelHost) return baseDelHost;
  return normalizarBaseUrl(process.env.HOST_PUBLICO) ?? PUBLIC_BASE_URL_DEFAULT;
}

export function construirUrlConsulta(base: string, cut: string): string {
  const limpio = normalizarBaseUrl(base) ?? PUBLIC_BASE_URL_DEFAULT;
  return `${limpio}/consulta/${encodeURIComponent(cut)}`;
}
