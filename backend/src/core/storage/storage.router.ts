/**
 * #18 POST /api/v1/storage/presigned-url
 * #19 POST /api/v1/storage/confirmar-carga
 *     GET  /api/v1/storage/download/...
 * Todos exigen JWT. El bucket nunca lo decide el cliente.
 */

import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import {
  calcularSha256Objeto,
  generarUrlPresigned,
  headObject,
  leerPrimerosBytes,
  validarMagicBytes,
} from './s3-storage.service.js';
import { ValidationError } from '../../shared/domain/errors/index.js';
import { requerirAutenticacion, type RequestConActor } from '../../middleware/autorizacion.js';

const PREFIJO_CLAVES = 'expedientes/';

function claveEsValida(key: string): boolean {
  return (
    key.startsWith(PREFIJO_CLAVES) &&
    !key.includes('..') &&
    !key.includes('//') &&
    /^[A-Za-z0-9._/-]+$/.test(key)
  );
}

const hash64 = z.string().length(64).regex(/^[a-fA-F0-9]{64}$/);

const presignedInputSchema = z.preprocess(
  (val: unknown) => {
    if (val && typeof val === 'object') {
      const v = val as Record<string, unknown>;
      return { ...v, sha256Hash: v.sha256Hash ?? v.checksumSha256 };
    }
    return val;
  },
  z.object({
    nombreArchivo: z.string().min(1).max(255),
    tamanoBytes: z.number().int().positive().max(26_214_400),
    mimeType: z.literal('application/pdf'),
    sha256Hash: hash64,
  }),
);

const confirmarInputSchema = z.object({
  s3Key: z.string().min(3).refine(claveEsValida, 's3Key fuera del prefijo permitido'),
  sha256Hash: hash64,
  idExpediente: z.string().uuid(),
  tipoDocumentalId: z.string().uuid(),
  nombreArchivo: z.string().min(1).max(255),
  tamanoBytes: z.number().int().positive().max(26_214_400),
  mimeType: z.literal('application/pdf').default('application/pdf'),
});

const invalido = (name: string, reason: string) =>
  new ValidationError({ invalidParams: [{ name, reason }] });

export function crearRouterStorage(pool?: Pool): Router {
  const router = Router();
  const config = obtenerConfiguracionS3();

  router.use('/storage', requerirAutenticacion);

  router.post('/storage/presigned-url', (req: Request, res: Response) => {
    const datos = presignedInputSchema.parse(req.body);
    const s3Key = `${PREFIJO_CLAVES}${new Date().getFullYear()}/${crypto.randomUUID()}.pdf`;

    const uploadUrl = generarUrlPresigned(s3Key, config, {
      metodo: 'PUT',
      contentType: datos.mimeType,
      expiraSegundos: config.presignExpirationSegundos,
    });

    res.status(200).json({
      uploadUrl,
      s3Key,
      expiraEnSegundos: config.presignExpirationSegundos,
      expiresIn: config.presignExpirationSegundos,
    });
  });

  router.post('/storage/confirmar-carga', async (req: Request, res: Response) => {
    const datos = confirmarInputSchema.parse(req.body);
    const actor = (req as RequestConActor).actor;

    if (!pool) {
      throw new Error('confirmar-carga requiere conexión a la base de datos.');
    }

    // Integridad: existencia, tamaño, tipo PDF y hash real del archivo
    const objeto = await headObject(datos.s3Key, config);
    if (!objeto.existe) {
      throw invalido('s3Key', 'El archivo no fue subido al almacenamiento.');
    }
    if (objeto.contentLength !== datos.tamanoBytes) {
      throw invalido('tamanoBytes', 'El tamaño no coincide con el archivo subido.');
    }
    const cabecera = await leerPrimerosBytes(datos.s3Key, config);
    if (!validarMagicBytes(cabecera, 'PDF')) {
      throw invalido('s3Key', 'El archivo subido no es un PDF válido.');
    }
    const hashReal = await calcularSha256Objeto(datos.s3Key, config);
    if (hashReal !== datos.sha256Hash.toLowerCase()) {
      throw invalido('sha256Hash', 'El hash declarado no coincide con el archivo subido.');
    }

    let resultado;
    try {
      resultado = await pool.query<{ documento_adjunto_id: string }>(
        `INSERT INTO sigd_doc.documento_adjunto
           (expediente_id, tipo_documental_id, nombre_archivo, s3_bucket,
            s3_key, sha256, tamano_bytes, mime_type, subido_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT DO NOTHING
         RETURNING documento_adjunto_id`,
        [
          datos.idExpediente,
          datos.tipoDocumentalId,
          datos.nombreArchivo,
          config.bucket,
          datos.s3Key,
          hashReal,
          datos.tamanoBytes,
          datos.mimeType,
          actor.id,
        ],
      );
    } catch (error) {
      // 23503 = clave foránea inexistente (expediente o tipo documental): error del cliente
      if ((error as { code?: string }).code === '23503') {
        throw invalido('idExpediente', 'El expediente o el tipo documental no existe.');
      }
      throw error;
    }

    if (!resultado.rowCount) {
      const existente = await pool.query<{ documento_adjunto_id: string }>(
        `SELECT documento_adjunto_id FROM sigd_doc.documento_adjunto
          WHERE s3_key = $1 OR sha256 = $2 LIMIT 1`,
        [datos.s3Key, hashReal],
      );
      if (!existente.rows[0]) {
        throw new Error('Conflicto al registrar el adjunto y no se encontró el existente.');
      }
      res.status(200).json({
        idDocumentoAdjunto: existente.rows[0].documento_adjunto_id,
        s3Key: datos.s3Key,
        confirmado: true,
        duplicado: true,
      });
      return;
    }

    res.status(201).json({
      idDocumentoAdjunto: resultado.rows[0].documento_adjunto_id,
      s3Key: datos.s3Key,
      confirmado: true,
    });
  });

  function responderDescarga(key: string | undefined, res: Response): void {
    if (!key || !claveEsValida(key)) {
      throw invalido('key', 'Clave requerida y dentro de expedientes/');
    }
    const downloadUrl = generarUrlPresigned(key, config, { metodo: 'GET', expiraSegundos: 900 });
    res.status(200).json({ downloadUrl, expiraEnSegundos: 900 });
  }

  const extraerKey = (req: Request): string => {
    const raw = (req.params as Record<string, string | string[]>).key;
    return Array.isArray(raw) ? raw.join('/') : raw;
  };

  router.get('/storage/download/:bucket/*key', (req, res) => {
    responderDescarga(extraerKey(req), res);
  });
  router.get('/storage/download/*key', (req, res) => {
    responderDescarga(extraerKey(req), res);
  });

  return router;
}

export default crearRouterStorage;