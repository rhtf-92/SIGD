import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import QRCode from 'qrcode';
import { AppError } from '../../shared/domain/errors/index.js';
import { obtenerAnioPeru } from '../../shared/utils/fechaPeru.js';

function esHostLocalOIpOFicticio(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.example') ||
    host.endsWith('.test') ||
    host.endsWith('.invalid')
  ) {
    return true;
  }
  // IPv4 literal o IPv6 literal
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return true;
  }
  // Debe ser un FQDN con al menos un punto
  return !host.includes('.');
}

/**
 * Resuelve la URL pública base del portal SIGD para embeber en códigos QR.
 * - En producción exige una URL HTTPS válida y explícitamente configurada en SIGD_PUBLIC_BASE_URL
 *   (jamás incrusta localhost, direcciones IP ni dominios ficticios por defecto).
 * - Permite http://localhost:5178 exclusivamente fuera de producción para pruebas locales.
 */
export function resolverUrlBasePublicaSigd(env: NodeJS.ProcessEnv = process.env): string {
  const candidata = (
    env.SIGD_PUBLIC_BASE_URL ??
    env.PUBLIC_WEB_URL ??
    env.FRONTEND_PUBLIC_URL ??
    env.RENDER_EXTERNAL_URL ??
    ''
  ).trim();

  const esProduccion = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';

  if (candidata) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(candidata);
    } catch {
      parsed = null;
    }

    if (esProduccion) {
      if (parsed && parsed.protocol === 'https:' && !esHostLocalOIpOFicticio(parsed.hostname)) {
        return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
      }
      throw new AppError({
        status: 503,
        code: 'SIGD_PUBLIC_BASE_URL_INVALIDA_PRODUCCION',
        message:
          'SIGD_PUBLIC_BASE_URL debe configurarse explícitamente con un dominio HTTPS público válido en producción (no se permiten HTTP, localhost, direcciones IP ni dominios ficticios).',
      });
    }

    if (parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
    }
  }

  if (esProduccion) {
    throw new AppError({
      status: 503,
      code: 'SIGD_PUBLIC_BASE_URL_NO_CONFIGURADA',
      message:
        'En producción debe configurarse la variable SIGD_PUBLIC_BASE_URL con la URL HTTPS del dominio desplegado antes de generar QR y CVD.',
    });
  }

  return 'http://localhost:5178';
}

export function construirUrlVerificacionPublica(cvd: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = resolverUrlBasePublicaSigd(env).replace(/\/+$/, '');
  return `${base}/validador-cvd/${encodeURIComponent(cvd.trim().toUpperCase())}`;
}

/**
 * Genera un CVD único, criptográficamente impredecible (64 bits CSPRNG = 16 hex mayúsculas)
 * con formato compatible CVD-YYYY-XXXXXXXXXXXXXXXX, verificando unicidad en PostgreSQL.
 */
export async function generarCvdUnicoSeguro(
  db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  anioReferencia?: number,
): Promise<string> {
  const anio =
    typeof anioReferencia === 'number' && anioReferencia >= 2020 && anioReferencia <= 2099
      ? anioReferencia
      : obtenerAnioPeru();

  for (let intento = 0; intento < 5; intento += 1) {
    const sufijo = crypto.randomBytes(8).toString('hex').toUpperCase();
    const candidato = `CVD-${anio}-${sufijo}`;

    const existeRes = await db.query<{ existe: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1 FROM sigd_doc.documento_institucional_evento e
            WHERE e.tipo_evento = 'PREPARADO_PARA_FIRMA'
              AND e.detalle LIKE '%' || $1 || '%'
         )
         OR EXISTS (
           SELECT 1 FROM sigd_doc.firma_digital_documento f
            WHERE f.cvd = $1
         )
       ) AS existe`,
      [candidato],
    ).catch(() => ({ rows: [{ existe: false }] }));

    if (!existeRes.rows[0]?.existe) {
      return candidato;
    }
  }

  return `CVD-${anio}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
}

/**
 * Genera el PNG del código QR apuntando a la URL pública de verificación del CVD
 * utilizando la biblioteca `qrcode` ya instalada en backend.
 */
export async function generarQrVerificacionPng(urlVerificacion: string): Promise<Uint8Array> {
  const buf = await QRCode.toBuffer(urlVerificacion, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 220,
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
  return new Uint8Array(buf);
}
