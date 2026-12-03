import { createHash } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

interface SolicitudFirmaDemo {
  documentoId: string;
  anio: number;
  tipoActo: string;
  numeroDocumento: string;
  asunto: string;
  hashSha256: string;
}

interface RegistroFirmaDemo {
  cvd: string;
  sha256_firmado: string;
  fecha_sello_tsa: Date | string;
}

function leerSolicitud(body: unknown): SolicitudFirmaDemo {
  const datos =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const errores: Array<{ name: string; reason: string }> = [];
  const documentoId =
    typeof datos.documentoId === 'string' ? datos.documentoId.trim() : '';
  const tipoActo =
    typeof datos.tipoActo === 'string' ? datos.tipoActo.trim().toUpperCase() : '';
  const numeroDocumento =
    typeof datos.numeroDocumento === 'string' ? datos.numeroDocumento.trim() : '';
  const asunto = typeof datos.asunto === 'string' ? datos.asunto.trim() : '';
  const hashSha256 =
    typeof datos.hashSha256 === 'string' ? datos.hashSha256.trim().toLowerCase() : '';
  const anio = datos.anio;

  if (!documentoId || documentoId.length > 128) {
    errores.push({ name: 'documentoId', reason: 'Debe ser un identificador de hasta 128 caracteres.' });
  }
  if (!Number.isInteger(anio) || Number(anio) < 2000 || Number(anio) > 2099) {
    errores.push({ name: 'anio', reason: 'Debe ser un año válido entre 2000 y 2099.' });
  }
  if (!/^[A-Z]{2,6}$/.test(tipoActo)) {
    errores.push({ name: 'tipoActo', reason: 'Debe ser un código de tipo documental de 2 a 6 letras.' });
  }
  if (!numeroDocumento || numeroDocumento.length > 100) {
    errores.push({ name: 'numeroDocumento', reason: 'Debe contener hasta 100 caracteres.' });
  }
  if (!asunto || asunto.length > 255) {
    errores.push({ name: 'asunto', reason: 'Debe contener hasta 255 caracteres.' });
  }
  if (!/^[a-f0-9]{64}$/.test(hashSha256)) {
    errores.push({ name: 'hashSha256', reason: 'Debe ser un hash SHA-256 hexadecimal de 64 caracteres.' });
  }
  if (errores.length > 0) {
    throw new ValidationError({ invalidParams: errores });
  }

  return {
    documentoId,
    anio: Number(anio),
    tipoActo,
    numeroDocumento,
    asunto,
    hashSha256,
  };
}

export function crearRouterFirmaDemo(pool: Pool): Router {
  const router = Router();

  router.post(
    '/mock-completion',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (
          process.env.NODE_ENV === 'production' ||
          process.env.ENABLE_CVD_DEMO !== 'true'
        ) {
          throw new ForbiddenError({
            detail: 'La firma simulada solo está disponible en desarrollo cuando ENABLE_CVD_DEMO=true.',
          });
        }

        const solicitud = leerSolicitud(req.body);
        const idNumerico = Number(solicitud.documentoId);
        if (!Number.isInteger(idNumerico) || idNumerico < 1 || idNumerico > 999999) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'documentoId',
                reason: 'Para la firma demo debe ser un correlativo entre 1 y 999999.',
              },
            ],
          });
        }

        const cvd = [
          'CVD',
          solicitud.anio,
          solicitud.tipoActo,
          String(idNumerico).padStart(6, '0'),
          solicitud.hashSha256.slice(0, 4).toUpperCase(),
        ].join('-');
        const sha256Firmado = createHash('sha256')
          .update(`SIGD-DEMO|${cvd}|${solicitud.hashSha256}`)
          .digest('hex');

        const resultado = await pool.query<RegistroFirmaDemo>(
          `INSERT INTO sigd_doc.firma_digital_demo AS existente (
             cvd,
             documento_id,
             anio,
             tipo_acto,
             numero_documento,
             asunto,
             sha256_origen,
             sha256_firmado
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (cvd) DO UPDATE SET cvd = EXCLUDED.cvd
           WHERE existente.documento_id = EXCLUDED.documento_id
             AND existente.sha256_origen = EXCLUDED.sha256_origen
             AND existente.numero_documento = EXCLUDED.numero_documento
             AND existente.asunto = EXCLUDED.asunto
           RETURNING cvd, sha256_firmado, fecha_sello_tsa`,
          [
            cvd,
              String(idNumerico),
            solicitud.anio,
            solicitud.tipoActo,
            solicitud.numeroDocumento,
            solicitud.asunto,
            solicitud.hashSha256,
            sha256Firmado,
          ],
        );

        const registro = resultado.rows[0];
        if (!registro) {
          throw new ConflictError({
            detail: 'El CVD ya está asociado a otro registro de demostración.',
          });
        }

        res.status(201).json({
          cvd: registro.cvd,
          sha256_firmado: registro.sha256_firmado.trim(),
          timestamp:
            typeof registro.fecha_sello_tsa === 'string'
              ? registro.fecha_sello_tsa
              : registro.fecha_sello_tsa.toISOString(),
          fecha_sello_tsa:
            typeof registro.fecha_sello_tsa === 'string'
              ? registro.fecha_sello_tsa
              : registro.fecha_sello_tsa.toISOString(),
          estado: 'DEMO_SIN_VALIDEZ_LEGAL',
          esDemo: true,
          urlFirmado: '',
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
