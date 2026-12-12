import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ActorProviderRutaDoc } from '../rutadoc/rutadoc.actor-provider.js';
import {
  confirmarProgramacionSolicitanteExamen,
  obtenerEstadoOperativoCentroIdiomas,
  programarExamenSuficiencia,
  registrarConformidadResponsableCI,
  registrarEvaluacionExamenSuficiencia,
  registrarInscripcionCursoIdiomas,
  registrarResultadoCursoIdiomas,
  registrarRevisionResultadoExamen,
  reprogramarExamenSuficiencia,
} from './centroIdiomasOperativo.service.js';
import { UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';

export function crearRouterCentroIdiomasOperativo(
  pool: Pool,
  actorProvider: ActorProviderRutaDoc,
): Router {
  const router = Router();

  const exigirUuid = (raw: string | string[] | undefined): string => {
    const val = Array.isArray(raw) ? raw[0] : raw;
    const id = String(val ?? '').trim();
    if (!z.string().uuid().safeParse(id).success) {
      throw new ValidationError({ invalidParams: [{ name: 'expedienteId', reason: 'UUID de expediente inválido.' }] });
    }
    return id;
  };

  router.get('/expediente/:expedienteId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      const data = await obtenerEstadoOperativoCentroIdiomas(pool, expedienteId, actor.id);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/curso/inscribir', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        idioma: z.enum(['INGLES', 'PORTUGUES']),
        turno: z.enum(['MANANA', 'TARDE', 'NOCHE']),
        condicionVerificada: z.boolean().default(false),
        periodoProgramado: z.string().trim().max(80).optional(),
        fechaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        fechaFin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        docenteAsignado: z.string().trim().max(180).optional(),
        observaciones: z.string().trim().max(1000).optional(),
      }).strict().parse(req.body);
      res.status(201).json(await registrarInscripcionCursoIdiomas(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/curso/resultado', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        asistenciaPorcentaje: z.coerce.number().min(0).max(100).optional(),
        notaFinal: z.coerce.number().min(0).max(20).nullable().optional(),
        resultadoAcademico: z.enum(['EN_CURSO', 'APROBADO', 'DESAPROBADO', 'RETIRADO']),
        observaciones: z.string().trim().max(1000).optional(),
      }).strict().parse(req.body);
      res.status(200).json(await registrarResultadoCursoIdiomas(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/examen/programar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        idioma: z.enum(['INGLES', 'PORTUGUES']),
        evaluadorUsuarioId: z.string().uuid().nullable().optional(),
        evaluadorNombre: z.string().trim().min(3).max(180),
        documentoDesignacion: z.string().trim().max(120).optional(),
        fechaProgramada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        horaProgramada: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
        lugarEvaluacion: z.string().trim().min(3).max(180),
      }).strict().parse(req.body);
      res.status(201).json(await programarExamenSuficiencia(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/examen/confirmar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        decision: z.enum(['CONFIRMADA', 'REPROGRAMACION_SOLICITADA']),
        motivo: z.string().trim().max(500).optional(),
      }).strict().parse(req.body);
      res.status(200).json(await confirmarProgramacionSolicitanteExamen(pool, expedienteId, actor.id, body.decision, body.motivo));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/examen/evaluar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        asistencia: z.enum(['ASISTIO', 'INASISTENCIA']),
        notaObtenida: z.coerce.number().min(0).max(20).nullable().optional(),
        informeEvaluador: z.string().trim().min(10).max(2000),
      }).strict().parse(req.body);
      res.status(200).json(await registrarEvaluacionExamenSuficiencia(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/examen/conformidad', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        observaciones: z.string().trim().max(1000).optional(),
      }).strict().parse(req.body);
      res.status(200).json(await registrarConformidadResponsableCI(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body.observaciones));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/examen/reprogramar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        fechaProgramada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        horaProgramada: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
        lugarEvaluacion: z.string().trim().min(3).max(180),
        motivo: z.string().trim().min(5).max(1000),
      }).strict().parse(req.body);
      res.status(200).json(await reprogramarExamenSuficiencia(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body));
    } catch (error) {
      next(error);
    }
  });

  router.post('/expediente/:expedienteId/examen/revision', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = exigirUuid(req.params.expedienteId);
      const actor = await actorProvider.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      const body = z.object({
        nuevaNota: z.coerce.number().min(0).max(20).nullable().optional(),
        sustento: z.string().trim().min(10).max(2000),
      }).strict().parse(req.body);
      res.status(200).json(await registrarRevisionResultadoExamen(pool, expedienteId, { idUsuario: actor.id, roles: actor.roles }, body));
    } catch (error) {
      next(error);
    }
  });

  return router;
}
