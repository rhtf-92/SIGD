import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ActorProviderRutaDoc } from '../rutadoc/rutadoc.actor-provider.js';
import {
  obtenerEstadoCertificadoEstudiosExpediente,
  registrarVerificacionAcademicaEstudios,
  proyectarCertificadoEstudios,
  reservarCorrelativoOficialCertificadoEstudiosParaFirma,
  vincularCertificadoEstudiosDigitalizado,
  entregarYConcluirCertificadoEstudios,
} from './certificadoEstudios.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { setUnidadOrganicaId, setUsuarioId } from '../../shared/request-context/request-context.js';

const VerificarAntecedentesSchema = z.object({
  registroEstudioId: z.string().uuid().nullable().optional(),
  resultado: z.enum(['FAVORABLE', 'OBSERVADO', 'IMPROCEDENTE']),
  observacionesAcademicas: z.string().trim().min(10).max(2000),
}).strict();

const ProyectarCertificadoSchema = z.object({
  asunto: z.string().trim().min(5).max(500).optional(),
  periodoEstudios: z.string().trim().min(3).max(120).optional(),
}).strict();

const VincularDigitalizadoSchema = z.object({
  documentoAdjuntoId: z.string().uuid(),
  referenciaCertificadoFisico: z.string().trim().min(3).max(120),
  fechaEmisionFisica: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  asunto: z.string().trim().min(5).max(500).optional(),
}).strict();

export function crearRouterCertificadoEstudios(
  pool: Pool,
  actorProvider: ActorProviderRutaDoc,
): Router {
  const router = Router();

  router.get('/expediente/:expedienteId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.expedienteId ?? '').trim();
      if (!z.string().uuid().safeParse(expedienteId).success) {
        throw new ValidationError({
          invalidParams: [{ name: 'expedienteId', reason: 'Identificador de expediente inválido.' }],
        });
      }

      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();

      if (actor.puedeVerExpediente) {
        const autorizado = await actor.puedeVerExpediente(expedienteId);
        if (!autorizado) {
          throw new ForbiddenError({ detail: 'No cuenta con autorización para consultar este expediente.' });
        }
      }

      let areaCodigoActor: string | null = null;
      if (actor.unidadOrganicaId) {
        areaCodigoActor = await pool
          .query<{ codigo: string }>(`SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`, [actor.unidadOrganicaId])
          .then((r) => r.rows[0]?.codigo ?? null)
          .catch(() => null);
      }
      if (!areaCodigoActor) {
        areaCodigoActor = await pool
          .query<{ codigo: string }>(
            `SELECT a.codigo
               FROM sigd_org.usuario_rol ur
               JOIN sigd_org.area a ON a.area_id = ur.area_id AND a.vigente = TRUE
              WHERE ur.id_usuario = $1::uuid
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
              ORDER BY ur.vigente_desde ASC
              LIMIT 1`,
            [actor.id],
          )
          .then((r) => r.rows[0]?.codigo ?? null)
          .catch(() => null);
      }

      const estado = await obtenerEstadoCertificadoEstudiosExpediente(pool, expedienteId, {
        id: actor.id,
        roles: actor.roles,
        areaCodigo: areaCodigoActor,
      });
      if (!estado) {
        throw new NotFoundError({ detail: 'Expediente no encontrado.' });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(estado);
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/verificar-antecedentes', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.expedienteId ?? '').trim();
      if (!z.string().uuid().safeParse(expedienteId).success) {
        throw new ValidationError({
          invalidParams: [{ name: 'expedienteId', reason: 'Identificador de expediente inválido.' }],
        });
      }

      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();

      await exigirNoAutoActuacionSobreExpedientePropio(pool, actor.id, expedienteId, 'verificar antecedentes académicos de');
      const datos = VerificarAntecedentesSchema.parse(req.body);
      setUsuarioId(actor.id);
      setUnidadOrganicaId(actor.unidadOrganicaId ?? null);

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const verificacion = await registrarVerificacionAcademicaEstudios(
          cliente,
          expedienteId,
          actor.id,
          actor.roles,
          datos,
        );
        await cliente.query('COMMIT');
        res.status(201).json({ ok: true, verificacion });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/proyectar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.expedienteId ?? '').trim();
      if (!z.string().uuid().safeParse(expedienteId).success) {
        throw new ValidationError({
          invalidParams: [{ name: 'expedienteId', reason: 'Identificador de expediente inválido.' }],
        });
      }

      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();

      await exigirNoAutoActuacionSobreExpedientePropio(pool, actor.id, expedienteId, 'proyectar certificado de estudios de');
      const datos = ProyectarCertificadoSchema.parse(req.body ?? {});
      setUsuarioId(actor.id);
      setUnidadOrganicaId(actor.unidadOrganicaId ?? null);

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const certificado = await proyectarCertificadoEstudios(
          cliente,
          expedienteId,
          actor.id,
          actor.roles,
          datos,
        );
        await cliente.query('COMMIT');
        res.status(201).json({ ok: true, certificado });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/preparar-firma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.expedienteId ?? '').trim();
      if (!z.string().uuid().safeParse(expedienteId).success) {
        throw new ValidationError({
          invalidParams: [{ name: 'expedienteId', reason: 'Identificador de expediente inválido.' }],
        });
      }
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      const autorizado = actor.roles.some((r) => ['SECRETARIO', 'DIRECTOR'].includes(r));
      if (!autorizado) {
        throw new ForbiddenError({ detail: 'Solo Secretaría Académica o Dirección General pueden preparar el certificado para firma oficial.' });
      }
      await exigirNoAutoActuacionSobreExpedientePropio(pool, actor.id, expedienteId, 'preparar para firma certificado de estudios de');
      setUsuarioId(actor.id);
      setUnidadOrganicaId(actor.unidadOrganicaId ?? null);

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const preparado = await reservarCorrelativoOficialCertificadoEstudiosParaFirma(cliente, expedienteId, actor.id);
        await cliente.query('COMMIT');
        res.status(200).json({
          ok: true,
          certificadoId: preparado.certificadoId,
          documentoId: preparado.documentoId,
          numeroCertificado: preparado.numeroCertificado,
          cvd: preparado.cvd,
          estado: preparado.estado,
          sha256: preparado.sha256,
          reutilizado: preparado.reutilizado,
          firmantes: preparado.firmantes,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/vincular-digitalizado', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.expedienteId ?? '').trim();
      if (!z.string().uuid().safeParse(expedienteId).success) {
        throw new ValidationError({
          invalidParams: [{ name: 'expedienteId', reason: 'Identificador de expediente inválido.' }],
        });
      }
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      const datos = VincularDigitalizadoSchema.parse(req.body ?? {});
      setUsuarioId(actor.id);
      setUnidadOrganicaId(actor.unidadOrganicaId ?? null);

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const certificado = await vincularCertificadoEstudiosDigitalizado(
          cliente,
          expedienteId,
          actor.id,
          actor.roles,
          {
            ...datos,
            areaActivaId: actor.unidadOrganicaId ?? null,
          },
        );
        await cliente.query('COMMIT');
        res.status(200).json({ ok: true, certificado });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/entregar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.expedienteId ?? '').trim();
      if (!z.string().uuid().safeParse(expedienteId).success) {
        throw new ValidationError({
          invalidParams: [{ name: 'expedienteId', reason: 'Identificador de expediente inválido.' }],
        });
      }
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      const observacionEntrega =
        typeof (req.body as Record<string, unknown> | undefined)?.observacionEntrega === 'string'
          ? String((req.body as Record<string, unknown>).observacionEntrega).trim().slice(0, 500)
          : null;
      await exigirNoAutoActuacionSobreExpedientePropio(pool, actor.id, expedienteId, 'entregar certificado de estudios de');
      setUsuarioId(actor.id);
      setUnidadOrganicaId(actor.unidadOrganicaId ?? null);

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const resultado = await entregarYConcluirCertificadoEstudios(
          cliente,
          expedienteId,
          actor.id,
          actor.roles,
          { observacionEntrega },
        );
        await cliente.query('COMMIT');
        res.status(200).json({ ok: true, ...resultado });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  return router;
}
