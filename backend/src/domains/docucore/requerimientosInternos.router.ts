import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Pool } from 'pg';
import { autenticarActorDocuCore } from './docucore.auth.js';
import type { OpcionesMemorandosService } from './memorandos.service.js';
import { RequerimientosInternosService } from './requerimientosInternos.service.js';

const itemSchema = z.object({
  tipoItem: z.enum(['BIEN', 'SERVICIO']).default('BIEN'),
  nombreBienServicio: z.string().trim().min(2).max(200),
  descripcion: z.string().trim().min(2).max(1000),
  cantidad: z.coerce.number().positive(),
  unidadMedida: z.string().trim().min(1).max(60),
  observacion: z.string().trim().max(500).optional().nullable(),
});

const crearBorradorSchema = z.object({
  areaSolicitanteId: z.string().uuid().optional(),
  areaDestinatariaId: z.string().uuid().optional().nullable(),
  responsableSolicitanteId: z.string().uuid().optional().nullable(),
  asunto: z.string().trim().min(5).max(500),
  justificacion: z.string().trim().min(10).max(5000),
  prioridad: z.enum(['BAJA', 'NORMAL', 'ALTA', 'URGENTE']).default('NORMAL'),
  observaciones: z.string().trim().max(2000).optional().nullable(),
  items: z.array(itemSchema).min(1),
  idempotencyKey: z.string().trim().max(160).optional().nullable(),
});

const actualizarBorradorSchema = z.object({
  areaDestinatariaId: z.string().uuid().optional().nullable(),
  responsableSolicitanteId: z.string().uuid().optional().nullable(),
  asunto: z.string().trim().min(5).max(500).optional(),
  justificacion: z.string().trim().min(10).max(5000).optional(),
  prioridad: z.enum(['BAJA', 'NORMAL', 'ALTA', 'URGENTE']).optional(),
  observaciones: z.string().trim().max(2000).optional().nullable(),
  items: z.array(itemSchema).min(1).optional(),
  versionEsperada: z.coerce.number().int().positive(),
});

export function crearRouterRequerimientosInternos(
  pool: Pool,
  memorandosOpts?: OpcionesMemorandosService,
): Router {
  const router = Router();
  const service = new RequerimientosInternosService(memorandosOpts);

  // Bandeja institucional de requerimientos internos (ENVIADOS / RECIBIDOS / TODOS)
  router.get('/bandeja', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const modo =
      req.query.modo === 'ENVIADOS' || req.query.modo === 'RECIBIDOS' ? req.query.modo : 'TODOS';
    const estado = typeof req.query.estado === 'string' ? req.query.estado : 'TODOS';
    const items = await service.listarBandeja(pool, actor, { modo, estado });
    return res.status(200).json({ requerimientos: items });
  });

  // Casillero Interno: avisos exclusivos de requerimientos internos (jamás ciudadanos)
  router.get('/notificaciones', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const notificaciones = await service.listarNotificacionesInternas(pool, actor);
    return res.status(200).json({ notificaciones });
  });

  router.patch('/notificaciones/:notifId/leida', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const out = await service.marcarNotificacionLeida(pool, actor, String(req.params.notifId));
    return res.status(200).json(out);
  });

  // Crear borrador estructurado sin correlativo definitivo
  router.post('/', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = crearBorradorSchema.parse(req.body ?? {});
    const areaSolicitanteId =
      body.areaSolicitanteId ?? Array.from(actor.areasActivas)[0] ?? '';
    if (!areaSolicitanteId) {
      return res.status(403).json({
        error: {
          code: 'SIN_AREA_SOLICITANTE',
          message: 'El usuario no tiene una unidad orgánica activa asignada.',
        },
      });
    }
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.crearBorrador(pool, actor, {
      ...body,
      areaSolicitanteId,
      idempotencyKey: idem,
    });
    return res.status(201).json(det);
  });

  // Detalle con RBAC de unidad / revisor / auditor
  router.get('/:id', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const det = await service.obtenerPorId(pool, actor, String(req.params.id));
    return res.status(200).json(det);
  });

  // Editar borrador antes de emitir (409 si ya fue emitido)
  router.patch('/:id', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = actualizarBorradorSchema.parse(req.body ?? {});
    const det = await service.actualizarBorrador(pool, actor, String(req.params.id), body);
    return res.status(200).json(det);
  });

  // PDF A4 provisional de laboratorio (borrador o emitido congelado)
  router.get('/:id/pdf', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const pdf = await service.obtenerPdf(pool, actor, String(req.params.id));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdf.nombreArchivo}"`);
    res.setHeader('X-Content-SHA256', pdf.sha256);
    return res.status(200).send(pdf.buffer);
  });

  // Adjuntar sustento PDF
  router.post('/:id/sustentos', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        nombreArchivo: z.string().trim().min(3).max(200),
        pdfBase64: z.string().min(20),
      })
      .parse(req.body ?? {});
    const limpio = body.pdfBase64.includes(',') ? body.pdfBase64.split(',')[1] : body.pdfBase64;
    const bytes = Buffer.from(limpio, 'base64');
    const det = await service.adjuntarSustentoPdf(pool, actor, String(req.params.id), {
      nombre: body.nombreArchivo,
      mimeType: 'application/pdf',
      bytes,
    });
    return res.status(201).json(det);
  });

  router.get('/:id/sustentos/:sustentoId/pdf', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
    const sust = await service.descargarSustentoPdf(
      pool,
      actor,
      String(req.params.id),
      String(req.params.sustentoId),
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${sust.nombreArchivo}"`);
    return res.status(200).send(sust.buffer);
  });

  // Emitir requerimiento -> asigna correlativo único al emitir + genera/congela PDF + pasa a PENDIENTE_REVISION
  router.post('/:id/emitir', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.emitirRequerimiento(pool, actor, String(req.params.id), {
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  // Observar requerimiento (revisor configurado con SoD)
  router.post('/:id/observar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        motivoObservacion: z.string().trim().min(5).max(1500),
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.registrarObservacion(pool, actor, String(req.params.id), {
      motivoObservacion: body.motivoObservacion,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  // Responder observación desde unidad origen (COORD_DSI)
  router.post('/:id/responder-observacion', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        respuestaTexto: z.string().trim().min(5).max(2000),
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.responderObservacion(pool, actor, String(req.params.id), {
      respuestaTexto: body.respuestaTexto,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  // Aprobar / Rechazar / Observar como autoridad / Solicitar corrección
  // (bloqueado 409 mientras falte autoridad confirmada o 403 por SoD/RBAC)
  router.post('/:id/aprobar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        motivo: z.string().trim().max(1500).optional(),
        itemsAprobados: z
          .array(
            z.object({
              itemId: z.string().uuid(),
              cantidadAprobada: z.coerce.number().min(0),
            }),
          )
          .optional(),
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.resolverAutorizacion(pool, actor, String(req.params.id), {
      decision: 'APROBAR',
      motivo: body.motivo,
      itemsAprobados: body.itemsAprobados,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  router.post('/:id/rechazar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        motivo: z.string().trim().max(1500).optional(),
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.resolverAutorizacion(pool, actor, String(req.params.id), {
      decision: 'RECHAZAR',
      motivo: body.motivo,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  router.post('/:id/solicitar-correccion', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        motivo: z.string().trim().max(1500).optional(),
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.resolverAutorizacion(pool, actor, String(req.params.id), {
      decision: 'SOLICITAR_CORRECCION',
      motivo: body.motivo,
      versionEsperada: body.versionEsperada,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  // Atención de Abastecimiento (bloqueado 409 mientras falte confirmación institucional)
  router.post('/:id/abastecimiento', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = req.body && Object.keys(req.body).length > 0
      ? z
          .object({
            items: z.array(
              z.object({
                itemId: z.string().uuid(),
                disponibilidadInformada: z.coerce.number().min(0),
                cantidadAtendida: z.coerce.number().min(0),
                motivoAtencionParcial: z.string().trim().max(1000).optional().nullable(),
                motivoRechazo: z.string().trim().max(1000).optional().nullable(),
                evidenciaSustentoId: z.string().uuid().optional().nullable(),
              }),
            ),
            evidenciaSustentoId: z.string().uuid().optional().nullable(),
            observacionGeneral: z.string().trim().max(1500).optional().nullable(),
            versionEsperada: z.coerce.number().int().positive().optional(),
            idempotencyKey: z.string().max(160).optional(),
          })
          .parse(req.body)
      : undefined;
    const idem = body?.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.registrarAbastecimiento(
      pool,
      actor,
      String(req.params.id),
      body ? { ...body, idempotencyKey: idem } : undefined,
    );
    return res.status(200).json(det);
  });

  // Entrega y Conformidad (bloqueado 409 mientras falte confirmación institucional)
  router.post('/:id/entregar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = req.body && Object.keys(req.body).length > 0
      ? z
          .object({
            responsableEntregaId: z.string().uuid().optional().nullable(),
            responsableRecepcionId: z.string().uuid(),
            items: z.array(
              z.object({
                itemId: z.string().uuid(),
                cantidadEntregada: z.coerce.number().positive(),
                estadoBien: z.enum(['CONFORME', 'PARCIAL', 'OBSERVADO', 'NO_CONFORME']).optional(),
              }),
            ),
            observaciones: z.string().trim().max(1500).optional().nullable(),
            estadoBien: z.enum(['CONFORME', 'PARCIAL', 'OBSERVADO', 'NO_CONFORME']).optional(),
            evidenciaSustentoId: z.string().uuid().optional().nullable(),
            versionEsperada: z.coerce.number().int().positive().optional(),
            idempotencyKey: z.string().max(160).optional(),
          })
          .parse(req.body)
      : undefined;
    const idem = body?.idempotencyKey ?? req.get('idempotency-key') ?? '';
    const det = await service.registrarEntregaYConformidad(
      pool,
      actor,
      String(req.params.id),
      body ? { ...body, idempotencyKey: idem } : undefined,
    );
    return res.status(200).json(det);
  });

  router.post('/:id/conformidad', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        entregaId: z.string().uuid(),
        conformidadEstado: z.enum(['OTORGADA', 'DISCONFORME']),
        conformidadObservacion: z.string().trim().max(1500).optional().nullable(),
        evidenciaSustentoId: z.string().uuid().optional().nullable(),
        cerrarRequerimiento: z.boolean().optional(),
        versionEsperada: z.coerce.number().int().positive().optional(),
        idempotencyKey: z.string().max(160).optional(),
      })
      .parse(req.body ?? {});
    const idem = body.idempotencyKey ?? req.get('idempotency-key') ?? null;
    const det = await service.registrarConformidad(pool, actor, String(req.params.id), {
      ...body,
      idempotencyKey: idem,
    });
    return res.status(200).json(det);
  });

  router.post('/:id/atender-y-archivar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req);
    const body = z
      .object({
        observacion: z.string().trim().max(1500).optional().nullable(),
        receptorNombre: z.string().trim().max(160).optional().nullable(),
      })
      .parse(req.body ?? {});
    const det = await service.atenderFirmarYArchivarDirecto(pool, actor, String(req.params.id), body);
    return res.status(200).json(det);
  });

  return router;
}
