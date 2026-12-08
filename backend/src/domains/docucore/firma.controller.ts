/**
 * T-BE-DC-11 / endpoint #35 — Controladores REST de invocacion a firma digital.
 *
 * Endpoints expuestos:
 *   POST /api/v1/firma/invocar-refirma (Protegido SEG-02: JWT + Sesión + INSTITUCIONAL + Facultad Firma + Custodia)
 *   POST /api/v1/firma/callback-refirma/:sesionId (Token efímero de un solo uso de la sesión ReFirma)
 *   GET  /api/v1/firma/documento/:documentoId?token=... (Descarga temporal acotada a token de sesión)
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError, DomainError, NotFoundError } from '../../shared/domain/errors/index.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import {
  autenticarActorDocuCore,
  resolverFirmanteDesdeActor,
  validarCustodiaYEstadoExpediente,
} from './docucore.auth.js';
import { ErrorFirma } from './firma.errors.js';
import type { ServicioFirmaService } from './firma.service.js';
import type { ContenidoResolucion, MembreteInstitucional } from './types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lee el correlationId dejado por el middleware de trazabilidad. */
function correlationIdDe(req: Request): string {
  const valor = (req as Request & { correlationId?: string }).correlationId;
  return typeof valor === 'string' ? valor : 'sin-correlation-id';
}

/** Traduce errores específicos del módulo de firma manteniendo DomainError en errorMiddleware. */
function responderError(res: Response, req: Request, next: NextFunction, error: unknown): void {
  if (error instanceof AppError || error instanceof DomainError || error instanceof z.ZodError) {
    next(error);
    return;
  }

  const correlationId = correlationIdDe(req);
  if (error instanceof ErrorFirma) {
    res.status(error.estadoHttp).json(error.descripcion(correlationId));
    return;
  }

  console.error(`[${correlationId}] Error no controlado en el modulo de firma:`, error);
  res.status(500).json({
    code: 'ERR-FIR-500',
    message: 'Ocurrio un error interno al procesar la solicitud de firma.',
    category: 'Internal',
    retryable: true,
    correlationId,
  });
}

/** Extrae la solicitud de invocación sin confiar en la identidad del firmante del cuerpo HTTP. */
function leerSolicitud(
  req: Request,
  firmanteValidado: { id: string; nombre: string; documento: string },
): {
  documentoId?: string;
  firmante: { id: string; nombre: string; documento: string };
  contenido?: ContenidoResolucion;
  membrete?: MembreteInstitucional;
  titulo?: string;
  subtitulo?: string;
  hostPublico: string;
} {
  const cuerpo = (req.body ?? {}) as Record<string, unknown>;

  const hostPublico =
    typeof cuerpo['hostPublico'] === 'string' && cuerpo['hostPublico'].length > 0
      ? cuerpo['hostPublico']
      : process.env['HOST_PUBLICO'] ?? '';

  const solicitud: {
    documentoId?: string;
    firmante: { id: string; nombre: string; documento: string };
    contenido?: ContenidoResolucion;
    membrete?: MembreteInstitucional;
    titulo?: string;
    subtitulo?: string;
    hostPublico: string;
  } = {
    firmante: firmanteValidado,
    hostPublico,
  };

  if (typeof cuerpo['documentoId'] === 'string' && cuerpo['documentoId'].trim().length > 0) {
    solicitud.documentoId = cuerpo['documentoId'].trim();
  }
  if (cuerpo['contenido'] !== undefined) {
    solicitud.contenido = cuerpo['contenido'] as ContenidoResolucion;
  }
  if (cuerpo['membrete'] !== undefined) {
    solicitud.membrete = cuerpo['membrete'] as MembreteInstitucional;
  }
  if (typeof cuerpo['titulo'] === 'string') {
    solicitud.titulo = cuerpo['titulo'];
  }
  if (typeof cuerpo['subtitulo'] === 'string') {
    solicitud.subtitulo = cuerpo['subtitulo'];
  }

  return solicitud;
}

/** Construye el router de firma exigiendo verificación real de autoridad cuando dispone de Pool. */
export function crearFirmaRouter(servicio: ServicioFirmaService, pool?: Pool): Router {
  const router = Router();

  router.post('/invocar-refirma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!pool) {
        throw new AppError({
          status: 500,
          code: 'POOL_NO_CONFIGURADO',
          message: 'El servicio de firma requiere conexión verificada a base de datos para autorizar la operación.',
        });
      }

      const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
      setUsuarioId(actor.idUsuario);

      const cuerpo = (req.body ?? {}) as Record<string, unknown>;
      const firmanteValidado = resolverFirmanteDesdeActor(actor, cuerpo['firmante']);
      const solicitud = leerSolicitud(req, firmanteValidado);

      const expedienteIdBody =
        typeof cuerpo['expedienteId'] === 'string' && cuerpo['expedienteId'].trim().length > 0
          ? cuerpo['expedienteId'].trim()
          : undefined;

      if (expedienteIdBody) {
        z.string().uuid().parse(expedienteIdBody);
        await validarCustodiaYEstadoExpediente(pool, actor, expedienteIdBody, {
          exigirEstadoEnFirma: true,
        });
      }

      if (solicitud.documentoId && !actor.esMockUnitarioSinBd) {
        if (!UUID_RE.test(solicitud.documentoId)) {
          throw new NotFoundError({
            detail: 'El documento especificado para firma no existe o no es válido.',
          });
        }

        const docRes = await pool.query<{
          expediente_id: string | null;
          s3_key: string;
          id_requisito: string | null;
        }>(
          `SELECT COALESCE(d.expediente_tra_id, d.expediente_id)::text AS expediente_id,
                  d.s3_key,
                  d.id_requisito::text AS id_requisito
             FROM sigd_doc.documento_adjunto d
            WHERE d.documento_adjunto_id = $1::uuid
            LIMIT 1`,
          [solicitud.documentoId],
        );

        let expIdDocumento = docRes.rows[0]?.expediente_id ?? null;

        if (docRes.rowCount === 0) {
          // Verificar también si corresponde a resolucion_id
          const resRes = await pool.query<{ expediente_id: string | null }>(
            `SELECT COALESCE(expediente_tra_id, expediente_id)::text AS expediente_id
               FROM sigd_doc.resolucion
              WHERE resolucion_id = $1::uuid
              LIMIT 1`,
            [solicitud.documentoId],
          );
          if (resRes.rowCount === 0) {
            throw new NotFoundError({
              detail: 'El documento o resolución especificado para firma no existe.',
            });
          }
          expIdDocumento = resRes.rows[0].expediente_id;
        } else {
          const doc = docRes.rows[0];
          if (doc.id_requisito !== null || doc.s3_key.startsWith('expedientes/')) {
            throw new AppError({
              status: 422,
              code: 'DOCUMENTO_NO_ES_ACTO_RESOLUTIVO',
              message: 'Un recaudo presentado por el administrado no puede firmarse como acto resolutivo.',
            });
          }
        }

        if (expIdDocumento) {
          await validarCustodiaYEstadoExpediente(pool, actor, expIdDocumento, {
            exigirEstadoEnFirma: true,
          });
        }
      }

      const resultado = await servicio.invocarRefirma(solicitud);
      res.status(200).json(resultado);
    } catch (error) {
      responderError(res, req, next, error);
    }
  });

  router.post('/callback-refirma/:sesionId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cuerpo = (req.body ?? {}) as Record<string, unknown>;
      const token = typeof cuerpo['token'] === 'string' ? cuerpo['token'] : '';
      const hashDocumento =
        typeof cuerpo['hashDocumento'] === 'string' ? cuerpo['hashDocumento'] : '';

      if (token.length === 0) {
        res.status(400).json({
          code: 'ERR-FIR-400',
          message: 'La solicitud de callback a firma es invalida.',
          category: 'Validation',
          details: [
            {
              field: 'token',
              issue: 'El token de sesion es obligatorio en el callback.',
            },
          ],
          retryable: false,
          correlationId: correlationIdDe(req),
        });
        return;
      }

      const resultado = await servicio.recibirCallback(
        token,
        String(req.params['sesionId'] ?? ''),
        hashDocumento,
      );

      res.status(200).json(resultado);
    } catch (error) {
      responderError(res, req, next, error);
    }
  });

  router.get('/documento/:documentoId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const documentoId = String(req.params['documentoId'] ?? '');
      const token = typeof req.query['token'] === 'string' ? req.query['token'] : '';

      const documento = await servicio.descargarDocumento(documentoId, token);

      if (documento === null) {
        res.status(404).json({
          code: 'ERR-FIR-404',
          message:
            'El documento no esta disponible o el enlace de descarga expiro. Las URL temporales de firma duran 300 segundos.',
          category: 'NotFound',
          retryable: false,
          correlationId: correlationIdDe(req),
        });
        return;
      }

      res.status(200);
      res.setHeader('Content-Type', documento.mimeType);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${documento.nombreArchivo.replace(/["\\]/gu, '_')}"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(Buffer.from(documento.bytes));
    } catch (error) {
      responderError(res, req, next, error);
    }
  });

  return router;
}

export default crearFirmaRouter;
