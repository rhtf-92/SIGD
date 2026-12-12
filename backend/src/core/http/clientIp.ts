import net from 'node:net';
import type { Request } from 'express';

export function esEntornoRender(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    (env.RENDER ?? '').trim().toLowerCase() === 'true' ||
    Boolean((env.RENDER_EXTERNAL_URL ?? '').trim()) ||
    Boolean((env.RENDER_SERVICE_ID ?? '').trim())
  );
}

/**
 * Configura `trust proxy` de Express de forma segura según la topología de red:
 * - Si `TRUST_PROXY_HOPS` está definido explícitamente (entero >= 0), usa ese conteo.
 * - En Render (Cloudflare + Ingress/Router interno = múltiples saltos de proxy),
 *   confía en la cadena gestionada por la plataforma para evitar tomar IPs rotativas
 *   de nodos edge en `req.ip`.
 * - En entornos locales o detrás de un único proxy inverso, conserva exactamente `1`.
 */
export function resolverTrustProxy(env: NodeJS.ProcessEnv = process.env): number | boolean {
  const hopsRaw = (env.TRUST_PROXY_HOPS ?? '').trim();
  if (/^\d+$/.test(hopsRaw)) {
    return Number(hopsRaw);
  }
  if (esEntornoRender(env)) {
    return true;
  }
  return 1;
}

function normalizarIpValida(valor: string | undefined): string | null {
  if (!valor) return null;
  const primera = valor.split(',')[0]?.trim() ?? '';
  if (!primera) return null;
  const sinPrefijoIpv4Mapped = primera.startsWith('::ffff:') ? primera.slice(7) : primera;
  return net.isIP(sinPrefijoIpv4Mapped) !== 0 ? sinPrefijoIpv4Mapped : null;
}

/**
 * Resuelve la IP real del cliente sin degradar la seguridad:
 * - En Render, Cloudflare sobreescribe incondicionalmente `True-Client-IP` y
 *   `CF-Connecting-IP` en el borde con la IP del visitante (inmune a rotación de
 *   nodos internos y a cabeceras `X-Forwarded-For` forjadas).
 * - Fuera de Render, estas cabeceras se ignoran para impedir suplantación y se
 *   utiliza `req.ip` / `req.socket.remoteAddress`.
 */
export function resolverIpCliente(req: Request, env: NodeJS.ProcessEnv = process.env): string {
  if (esEntornoRender(env)) {
    const edgeIp =
      normalizarIpValida(req.get('true-client-ip')) ??
      normalizarIpValida(req.get('cf-connecting-ip'));
    if (edgeIp) return edgeIp;
  }
  return normalizarIpValida(req.ip) ?? normalizarIpValida(req.socket.remoteAddress) ?? req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
