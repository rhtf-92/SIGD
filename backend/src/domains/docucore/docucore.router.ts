import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  AppError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import {
  autenticarActorDocuCore,
  validarCustodiaYEstadoExpediente,
} from './docucore.auth.js';

import {
  asignarFoliacionContinua,
} from './foliacionAgn.service.js';

import {
  registrarCallbackRefirma,
  verificarFirmaWebhook,
} from './callbackRefirma.service.js';

import {
  crearVerificadorCvd,
} from './validadorCvd.controller.js';

type RequestConRawBody = Request & {
  rawBody?: Buffer;
};

const foliacionSchema = z.object({
  documento_id: z.string().uuid(),
  total_folios: z.number().int().positive(),
});

const callbackSchema = z.object({
  documento_id: z.string().uuid(),
  sha256_firmado: z.string().regex(/^[a-fA-F0-9]{64}$/),
  firmante: z.string().trim().min(1),
  fecha_sello_tsa: z.string().datetime(),
  s3_bucket: z.string().trim().min(1),
  s3_key: z.string().trim().min(1),
});

export function crearRouterDocuCore(pool: Pool): Router {
  const router = Router();

  router.post(
    '/v1/expedientes/:id/foliar-documento',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = req.params.id;
        if (Array.isArray(idParam)) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente no puede ser un arreglo.' }],
          });
        }
        if (!idParam || typeof idParam !== 'string' || !idParam.trim()) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente es obligatorio.' }],
          });
        }

        const expedienteId = idParam.trim();
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!actor.esMockUnitarioSinBd && !uuidRe.test(expedienteId)) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente debe ser un UUID válido.' }],
          });
        }

        const datos = foliacionSchema.parse(req.body);

        await validarCustodiaYEstadoExpediente(pool, actor, expedienteId, {
          bloquearCerrados: true,
        });

        if (!actor.esMockUnitarioSinBd) {
          const docPertenece = await pool.query(
            `SELECT 1
               FROM sigd_doc.documento_adjunto
              WHERE documento_adjunto_id = $1::uuid
                AND (expediente_tra_id = $2::uuid OR expediente_id = $2::uuid)
              LIMIT 1`,
            [datos.documento_id, expedienteId],
          ).catch(() => ({ rowCount: 0 }));

          if ((docPertenece.rowCount ?? 0) === 0) {
            throw new NotFoundError({
              detail: 'El documento indicado no existe o no pertenece al expediente especificado.',
            });
          }

          const tblFoliacion = await pool.query<{ existe: string | null }>(
            `SELECT to_regclass('sigd_doc.foliacion_documento')::text AS existe`,
          );
          if (!tblFoliacion.rows[0]?.existe) {
            throw new AppError({
              status: 501,
              code: 'ESQUEMA_FOLIACION_AUSENTE',
              message: 'La tabla sigd_doc.foliacion_documento no está habilitada en el esquema actual.',
            });
          }
        }

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');

          const foliacion = await asignarFoliacionContinua(
            cliente,
            expedienteId,
            datos.documento_id,
            datos.total_folios,
          );

          await cliente.query('COMMIT');

          return res.status(201).json(foliacion);
        } catch (error) {
          await cliente.query('ROLLBACK');
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        return next(error);
      }
    },
  );

  router.post(
    '/v1/firma/callback-refirma',
    async (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      try {
        const rawReq = req as RequestConRawBody;
        if (!rawReq.rawBody) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'rawBody',
                reason: 'No se recibió el cuerpo original para validar el callback.',
              },
            ],
          });
        }

        verificarFirmaWebhook(
          rawReq.rawBody,
          req.get('x-refirma-signature') ?? undefined,
          process.env.REFIRMA_WEBHOOK_SECRET ?? '',
        );

        const datos = callbackSchema.parse(req.body);

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');

          const cvd = await registrarCallbackRefirma(cliente, datos);

          await cliente.query('COMMIT');

          return res.status(200).json({
            estado: 'FIRMADO_DIGITALMENTE',
            cvd,
          });
        } catch (error) {
          await cliente.query('ROLLBACK');
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        return next(error);
      }
    },
  );

  router.get(
    '/v1/validador-cvd/verificar/:cvd',
    crearVerificadorCvd(pool),
  );

  return router;
}
