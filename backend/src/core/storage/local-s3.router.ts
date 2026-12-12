import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { esModoAlmacenamientoLocalDemo, obtenerConfiguracionS3 } from '../../config/s3.config.js';

const FIRMA_V4 = 'AWS4-HMAC-SHA256';
const PAYLOAD_SIN_FIRMA = 'UNSIGNED-PAYLOAD';

function hashHex(datos: string | Buffer): string {
  return crypto.createHash('sha256').update(datos).digest('hex');
}

function hmac(clave: Buffer | string, datos: string): Buffer {
  return crypto.createHmac('sha256', clave).update(datos, 'utf8').digest();
}

function claveDeFirma(secretKey: string, fechaIso: string, region: string, servicio: string): Buffer {
  const fecha = fechaIso.slice(0, 8);
  const kFecha = hmac(`AWS4${secretKey}`, fecha);
  const kRegion = hmac(kFecha, region);
  const kServicio = hmac(kRegion, servicio);
  return hmac(kServicio, 'aws4_request');
}

function parsearFechaAmz(amzDate: string): number | null {
  const match = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) return null;
  const [, anio, mes, dia, hora, min, seg] = match;
  const ms = Date.UTC(Number(anio), Number(mes) - 1, Number(dia), Number(hora), Number(min), Number(seg));
  return Number.isNaN(ms) ? null : ms;
}

function canonicalizarQuery(consulta: Record<string, string>): string {
  return Object.keys(consulta)
    .sort()
    .map((clave) => `${encodeURIComponent(clave)}=${encodeURIComponent(consulta[clave])}`)
    .join('&');
}

function verificarFirmaSigV4(req: Request): { ok: boolean; motivo?: string } {
  const config = obtenerConfiguracionS3();
  const q = req.query as Record<string, unknown>;
  const algoritmo = typeof q['X-Amz-Algorithm'] === 'string' ? q['X-Amz-Algorithm'] : '';
  const credencial = typeof q['X-Amz-Credential'] === 'string' ? q['X-Amz-Credential'] : '';
  const amzDate = typeof q['X-Amz-Date'] === 'string' ? q['X-Amz-Date'] : '';
  const amzExpiresRaw = typeof q['X-Amz-Expires'] === 'string' ? q['X-Amz-Expires'] : '';
  const signedHeaders = typeof q['X-Amz-SignedHeaders'] === 'string' ? q['X-Amz-SignedHeaders'] : '';
  const firmaRecibida = typeof q['X-Amz-Signature'] === 'string' ? q['X-Amz-Signature'] : '';

  if (
    algoritmo !== FIRMA_V4 ||
    !credencial ||
    !amzDate ||
    !amzExpiresRaw ||
    !signedHeaders ||
    !/^[0-9a-f]{64}$/i.test(firmaRecibida)
  ) {
    return { ok: false, motivo: 'Parámetros SigV4 incompletos o inválidos.' };
  }

  const partesCred = credencial.split('/');
  if (partesCred.length !== 5 || partesCred[0] !== config.accessKey || partesCred[3] !== 's3' || partesCred[4] !== 'aws4_request') {
    return { ok: false, motivo: 'Credencial SigV4 no autorizada.' };
  }

  const selloFecha = partesCred[1];
  const regionFirmada = partesCred[2];
  if (selloFecha !== amzDate.slice(0, 8) || regionFirmada !== config.region) {
    return { ok: false, motivo: 'Alcance o fecha de firma inconsistente.' };
  }

  const inicioMs = parsearFechaAmz(amzDate);
  const expiraSeg = Number(amzExpiresRaw);
  if (inicioMs === null || !Number.isFinite(expiraSeg) || expiraSeg <= 0 || expiraSeg > 604_800) {
    return { ok: false, motivo: 'Ventana de expiración SigV4 inválida.' };
  }
  const ahoraMs = Date.now();
  // Tolerancia de 60s para desfase de reloj
  if (ahoraMs > inicioMs + expiraSeg * 1000 + 60_000 || ahoraMs + 60_000 < inicioMs) {
    return { ok: false, motivo: 'URL prefirmada expirada.' };
  }

  const querySinFirma: Record<string, string> = {};
  for (const [k, v] of Object.entries(q)) {
    if (k === 'X-Amz-Signature') continue;
    if (typeof v === 'string') {
      querySinFirma[k] = v;
    }
  }

  const urlOriginal = new URL(req.originalUrl, 'http://localhost');
  const uriCanonica = urlOriginal.pathname;
  const nombresHeaders = signedHeaders.split(';').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const alcance = `${selloFecha}/${regionFirmada}/s3/aws4_request`;
  const claveFirma = claveDeFirma(config.secretKey, amzDate, regionFirmada, 's3');

  // Validar con host real de la petición (y como respaldo, host del endpoint configurado tras reverse proxy)
  const hostsCandidatos = Array.from(
    new Set(
      [req.get('host'), (() => { try { return new URL(config.endpoint).host; } catch { return ''; } })()]
        .filter((h): h is string => Boolean(h && h.trim().length > 0)),
    ),
  );

  const firmaRecibidaBuf = Buffer.from(firmaRecibida.toLowerCase(), 'utf8');

  for (const hostCandidato of hostsCandidatos) {
    const cabecerasMap: Record<string, string> = {};
    for (const nombre of nombresHeaders) {
      if (nombre === 'host') {
        cabecerasMap[nombre] = hostCandidato;
      } else {
        const valor = req.get(nombre) ?? '';
        cabecerasMap[nombre] = valor.trim();
      }
    }
    const canonicalCabeceras = `${nombresHeaders.map((n) => `${n}:${cabecerasMap[n]}`).join('\n')}\n`;
    const peticionCanonica = [
      req.method.toUpperCase(),
      uriCanonica,
      canonicalizarQuery(querySinFirma),
      canonicalCabeceras,
      nombresHeaders.join(';'),
      PAYLOAD_SIN_FIRMA,
    ].join('\n');

    const cadenaASignar = [FIRMA_V4, amzDate, alcance, hashHex(peticionCanonica)].join('\n');
    const firmaCalculada = hmac(claveFirma, cadenaASignar).toString('hex');
    const firmaCalculadaBuf = Buffer.from(firmaCalculada, 'utf8');

    if (
      firmaCalculadaBuf.length === firmaRecibidaBuf.length &&
      crypto.timingSafeEqual(firmaCalculadaBuf, firmaRecibidaBuf)
    ) {
      return { ok: true };
    }
  }

  return { ok: false, motivo: 'Firma SigV4 inválida.' };
}

export function resolverDirectorioAlmacenamientoLocal(env: NodeJS.ProcessEnv = process.env): string {
  const custom = (env.LOCAL_STORAGE_DIR ?? '').trim();
  return custom ? path.resolve(custom) : path.join(os.tmpdir(), 'sigd-demo-storage');
}

function resolverRutaSegura(baseDir: string, bucket: string, rawKey: string): string | null {
  if (!/^[a-zA-Z0-9._-]{3,63}$/.test(bucket)) return null;
  let claveDecodificada: string;
  try {
    claveDecodificada = rawKey
      .split('/')
      .filter((s) => s.length > 0)
      .map((s) => decodeURIComponent(s))
      .join('/');
  } catch {
    return null;
  }
  if (!claveDecodificada || claveDecodificada.includes('\0')) return null;
  const segmentos = claveDecodificada.split('/');
  if (segmentos.some((s) => !s || s === '.' || s === '..' || s.includes('\\'))) return null;

  const baseResuelta = path.resolve(baseDir);
  const destino = path.resolve(baseResuelta, bucket, ...segmentos);
  if (!destino.startsWith(`${baseResuelta}${path.sep}`)) return null;
  return destino;
}

/**
 * Router S3-compatible para demostración académica en Render Free (STORAGE_MODE=local_demo).
 * - Exige URL prefirmada AWS Signature Version 4 válida y no expirada en todas las operaciones.
 * - Prohibido en producción oficial (SIGD_ENTORNO_OFICIAL=true).
 * - Usa caché local en /tmp y respaldo persistente en PostgreSQL (sigd_doc.local_demo_objeto)
 *   para evitar pérdida de documentos tras reinicios o redespliegues del contenedor en Render.
 */
export function crearRouterLocalS3(pool?: Pool): Router {
  const router = Router();
  const baseDir = resolverDirectorioAlmacenamientoLocal();

  const normalizarClaveBd = (rawKey: string): string | null => {
    try {
      const dec = rawKey
        .split('/')
        .filter((s) => s.length > 0)
        .map((s) => decodeURIComponent(s))
        .join('/');
      if (!dec || dec.includes('\0')) return null;
      return dec;
    } catch {
      return null;
    }
  };

  if (esModoAlmacenamientoLocalDemo()) {
    console.log(
      `[STORAGE] MODO DEMO ACTIVO (STORAGE_MODE=local_demo): caché en ${baseDir}${pool ? ' + respaldo persistente PostgreSQL' : ' (solo disco local)'}.`,
    );
  }

  const extraerRutaObjeto = (req: Request): { bucket: string; clave: string } | null => {
    const pathname = req.path.replace(/^\/+/, '');
    const idx = pathname.indexOf('/');
    if (idx <= 0 || idx === pathname.length - 1) return null;
    return {
      bucket: pathname.slice(0, idx),
      clave: pathname.slice(idx + 1),
    };
  };

  router.use((req: Request, res: Response, next) => {
    if (!esModoAlmacenamientoLocalDemo()) {
      res.status(404).json({ error: 'Almacenamiento local temporal deshabilitado.' });
      return;
    }
    const verif = verificarFirmaSigV4(req);
    if (!verif.ok) {
      res.status(403).json({ error: 'AccessDenied', message: verif.motivo ?? 'Firma SigV4 no autorizada.' });
      return;
    }
    next();
  });

  router.put(
    /.*/,
    express.raw({ type: '*/*', limit: '26mb' }),
    async (req: Request, res: Response) => {
      const partes = extraerRutaObjeto(req);
      if (!partes) {
        res.status(400).json({ error: 'InvalidRequest', message: 'Bucket o clave S3 inválida.' });
        return;
      }
      const rutaArchivo = resolverRutaSegura(baseDir, partes.bucket, partes.clave);
      if (!rutaArchivo) {
        res.status(400).json({ error: 'InvalidKey', message: 'Ruta de objeto no permitida.' });
        return;
      }

      const cuerpo = Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === 'string'
          ? Buffer.from(req.body, 'utf8')
          : Buffer.alloc(0);

      await fs.mkdir(path.dirname(rutaArchivo), { recursive: true });
      const tmpPath = `${rutaArchivo}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(tmpPath, cuerpo);
      await fs.rename(tmpPath, rutaArchivo);

      const contentType = req.get('content-type') || 'application/octet-stream';
      const sha256 = hashHex(cuerpo);
      const etag = `"${crypto.createHash('md5').update(cuerpo).digest('hex')}"`;
      await fs.writeFile(
        `${rutaArchivo}.meta.json`,
        JSON.stringify({
          contentType,
          contentLength: cuerpo.length,
          sha256,
          etag,
          updatedAt: new Date().toISOString(),
        }),
        'utf8',
      );

      if (pool) {
        const claveBd = normalizarClaveBd(partes.clave);
        if (claveBd) {
          await pool
            .query(
              `INSERT INTO sigd_doc.local_demo_objeto (
                 bucket, clave, content_type, content_length, etag, sha256, contenido, actualizado_en
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
               ON CONFLICT (bucket, clave) DO UPDATE SET
                 content_type = EXCLUDED.content_type,
                 content_length = EXCLUDED.content_length,
                 etag = EXCLUDED.etag,
                 sha256 = EXCLUDED.sha256,
                 contenido = EXCLUDED.contenido,
                 actualizado_en = now()`,
              [partes.bucket, claveBd, contentType, cuerpo.length, etag, sha256, cuerpo],
            )
            .catch((err) => {
              console.warn('[STORAGE] No se pudo persistir copia en sigd_doc.local_demo_objeto:', err instanceof Error ? err.message : err);
            });
        }
      }

      res.setHeader('ETag', etag);
      res.status(200).end();
    },
  );

  router.head(/.*/, async (req: Request, res: Response) => {
    const partes = extraerRutaObjeto(req);
    if (!partes) {
      res.status(400).end();
      return;
    }
    const rutaArchivo = resolverRutaSegura(baseDir, partes.bucket, partes.clave);
    if (!rutaArchivo) {
      res.status(400).end();
      return;
    }

    try {
      const stat = await fs.stat(rutaArchivo);
      let contentType = 'application/pdf';
      let etag: string | undefined;
      try {
        const meta = JSON.parse(await fs.readFile(`${rutaArchivo}.meta.json`, 'utf8')) as {
          contentType?: string;
          etag?: string;
        };
        if (meta.contentType) contentType = meta.contentType;
        if (meta.etag) etag = meta.etag;
      } catch {
        // Sin metadatos sidecar; usar valores deducidos
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(stat.size));
      if (etag) res.setHeader('ETag', etag);
      res.status(200).end();
    } catch {
      if (pool) {
        const claveBd = normalizarClaveBd(partes.clave);
        if (claveBd) {
          const dbRes = await pool
            .query<{ content_type: string; content_length: number; etag: string }>(
              `SELECT content_type, content_length, etag
                 FROM sigd_doc.local_demo_objeto
                WHERE bucket = $1 AND clave = $2
                LIMIT 1`,
              [partes.bucket, claveBd],
            )
            .catch(() => ({ rows: [] as Array<{ content_type: string; content_length: number; etag: string }> }));
          if (dbRes.rows[0]) {
            res.setHeader('Content-Type', dbRes.rows[0].content_type || 'application/pdf');
            res.setHeader('Content-Length', String(dbRes.rows[0].content_length));
            if (dbRes.rows[0].etag) res.setHeader('ETag', dbRes.rows[0].etag);
            res.status(200).end();
            return;
          }
        }
      }
      res.status(404).end();
    }
  });

  router.get(/.*/, async (req: Request, res: Response) => {
    const partes = extraerRutaObjeto(req);
    if (!partes) {
      res.status(400).json({ error: 'InvalidRequest' });
      return;
    }
    const rutaArchivo = resolverRutaSegura(baseDir, partes.bucket, partes.clave);
    if (!rutaArchivo) {
      res.status(400).json({ error: 'InvalidKey' });
      return;
    }

    try {
      const bytes = await fs.readFile(rutaArchivo);
      let contentType = 'application/pdf';
      try {
        const meta = JSON.parse(await fs.readFile(`${rutaArchivo}.meta.json`, 'utf8')) as {
          contentType?: string;
        };
        if (meta.contentType) contentType = meta.contentType;
      } catch {
        // Valor por defecto application/pdf
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(bytes.length));
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(bytes);
    } catch {
      if (pool) {
        const claveBd = normalizarClaveBd(partes.clave);
        if (claveBd) {
          const dbRes = await pool
            .query<{ content_type: string; etag: string; sha256: string; contenido: Buffer }>(
              `SELECT content_type, etag, sha256, contenido
                 FROM sigd_doc.local_demo_objeto
                WHERE bucket = $1 AND clave = $2
                LIMIT 1`,
              [partes.bucket, claveBd],
            )
            .catch(() => ({ rows: [] as Array<{ content_type: string; etag: string; sha256: string; contenido: Buffer }> }));
          const fila = dbRes.rows[0];
          if (fila?.contenido) {
            const bytes = Buffer.isBuffer(fila.contenido) ? fila.contenido : Buffer.from(fila.contenido);
            const contentType = fila.content_type || 'application/pdf';
            // Rehidratar caché local /tmp de forma asíncrona segura
            fs.mkdir(path.dirname(rutaArchivo), { recursive: true })
              .then(() => fs.writeFile(rutaArchivo, bytes))
              .then(() =>
                fs.writeFile(
                  `${rutaArchivo}.meta.json`,
                  JSON.stringify({
                    contentType,
                    contentLength: bytes.length,
                    sha256: fila.sha256,
                    etag: fila.etag,
                    updatedAt: new Date().toISOString(),
                  }),
                  'utf8',
                ),
              )
              .catch(() => undefined);
            res.setHeader('Content-Type', contentType);
            res.setHeader('Content-Length', String(bytes.length));
            res.setHeader('Cache-Control', 'private, no-store');
            res.status(200).send(bytes);
            return;
          }
        }
      }
      res.status(404).json({ error: 'NoSuchKey', message: 'El objeto solicitado no existe en el almacenamiento temporal.' });
    }
  });

  router.delete(/.*/, async (req: Request, res: Response) => {
    const partes = extraerRutaObjeto(req);
    if (!partes) {
      res.status(400).end();
      return;
    }
    const rutaArchivo = resolverRutaSegura(baseDir, partes.bucket, partes.clave);
    if (!rutaArchivo) {
      res.status(400).end();
      return;
    }

    await fs.rm(rutaArchivo, { force: true }).catch(() => undefined);
    await fs.rm(`${rutaArchivo}.meta.json`, { force: true }).catch(() => undefined);
    if (pool) {
      const claveBd = normalizarClaveBd(partes.clave);
      if (claveBd) {
        await pool
          .query(`DELETE FROM sigd_doc.local_demo_objeto WHERE bucket = $1 AND clave = $2`, [partes.bucket, claveBd])
          .catch(() => undefined);
      }
    }
    res.status(204).end();
  });

  return router;
}
