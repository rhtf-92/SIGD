import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Pool } from 'pg';
import { autenticarActorDocuCore } from './docucore.auth.js';
import type { OpcionesMemorandosService } from './memorandos.service.js';
import { CertificadoEstudiosService } from './certificadoEstudios.service.js';

const prepararSchema = z
  .object({
    fuenteDatosAcademicos: z.enum(['NO_INTEGRADO', 'DEMO_SINTETICA_LAB']).optional(),
    periodoAcademico: z.string().trim().max(120).optional().nullable(),
    semestresCursados: z.string().trim().max(120).optional().nullable(),
    codigoEstudiante: z.string().trim().max(80).optional().nullable(),
    unidadesDidacticas: z
      .array(
        z.object({
          semestre: z.string().trim().min(1).max(30),
          unidadDidactica: z.string().trim().min(2).max(200),
          creditos: z.coerce.number().min(0).max(30).optional().nullable(),
          calificacion: z.union([z.string().trim().max(20), z.number()]).optional().nullable(),
        }),
      )
      .max(80)
      .optional(),
    observaciones: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export function crearRouterCertificadoEstudios(
  pool: Pool,
  memorandosOpts?: OpcionesMemorandosService,
): Router {
  const router = Router();
  const service = new CertificadoEstudiosService(memorandosOpts);

  router.get('/expediente/:expedienteId', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const ctx = await service.obtenerContextoPorExpediente(pool, actor, String(req.params.expedienteId));
    return res.status(200).json(ctx);
  });

  router.post('/expediente/:expedienteId/preparar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = prepararSchema.parse(req.body ?? {});
    const ctx = await service.prepararBorrador(pool, actor, String(req.params.expedienteId), body);
    return res.status(200).json(ctx);
  });

  router.get('/trazabilidad/:codigoVerificacion', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const det = await service.consultarTrazabilidadPorCodigo(
      pool,
      actor,
      String(req.params.codigoVerificacion),
    );
    return res.status(200).json(det);
  });

  router.get('/:certificadoId/pdf', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const pdf = await service.obtenerPdf(pool, actor, String(req.params.certificadoId));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.nombreArchivo}"`);
    res.setHeader('X-Content-SHA256', pdf.sha256);
    return res.status(200).send(pdf.buffer);
  });

  router.post('/:certificadoId/preparar-firma', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    await service.intentarEmisionOFirmaOficial(
      pool,
      actor,
      String(req.params.certificadoId),
      'PREPARAR_FIRMA',
    );
  });

  router.post('/:certificadoId/emitir-oficial', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    await service.intentarEmisionOFirmaOficial(
      pool,
      actor,
      String(req.params.certificadoId),
      'EMITIR_OFICIAL',
    );
  });

  router.post('/:certificadoId/entregar-oficial', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    await service.intentarEmisionOFirmaOficial(
      pool,
      actor,
      String(req.params.certificadoId),
      'ENTREGAR_OFICIAL',
    );
  });

  return router;
}
