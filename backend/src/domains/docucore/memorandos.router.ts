import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import type { Pool } from 'pg';
import type { S3Client } from '@aws-sdk/client-s3';
import { autenticarActorDocuCore } from './docucore.auth.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { ValidationError } from '../../shared/domain/errors/index.js';
import {
  esOpcionesMemorandosService,
  MemorandosService,
  type OpcionesMemorandosService,
} from './memorandos.service.js';
import { MemorandosFirmaService } from './memorandosFirma.service.js';
import { MemorandosEmisionService } from './memorandosEmision.service.js';
import {
  crearMemorandoBorradorSchema,
  actualizarMemorandoBorradorSchema,
  prepararParaFirmaSchema,
  registrarFirmaDnieMemorandoSchema,
  firmarLocalPadesMemorandoSchema,
  registrarContingenciaFirmaEscaneadaSchema,
  cancelarFirmaMemorandoSchema,
  emitirMemorandoSchema,
  registrarRecepcionAcuseSchema,
  type EstadoEntregaMemorando,
} from './memorandos.types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validarUuidParam(idParam: unknown, nombre = 'id'): string {
  if (!idParam || typeof idParam !== 'string' || !UUID_RE.test(idParam.trim())) {
    throw new ValidationError({
      invalidParams: [{ name: nombre, reason: `El parámetro ${nombre} debe ser un UUID válido.` }],
    });
  }
  return idParam.trim();
}

export function crearRouterMemorandos(
  pool: Pool,
  s3ClientOrOptions?: S3Client | OpcionesMemorandosService,
): Router {
  const router = Router();
  const service = new MemorandosService(s3ClientOrOptions);
  const opcionesSvc = esOpcionesMemorandosService(s3ClientOrOptions)
    ? s3ClientOrOptions
    : undefined;

  const firmaService = new MemorandosFirmaService({
    storage: service.obtenerStorage(),
    prepStore: opcionesSvc?.prepStore,
    portalPublico: opcionesSvc?.portalPublico,
    ahora: opcionesSvc?.ahora,
  });

  const emisionService = new MemorandosEmisionService({
    storage: service.obtenerStorage(),
    padesVerifier: opcionesSvc?.padesVerifier,
    verificadorRevocacion: opcionesSvc?.verificadorRevocacion,
    ahora: opcionesSvc?.ahora,
  });

  /**
   * GET /capacidades
   * Evalúa en vivo las capacidades reales del usuario autenticado y la gobernanza de siglas.
   */
  router.get(
    '/capacidades',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const areaId =
          typeof req.query.area_id === 'string' && req.query.area_id.trim()
            ? validarUuidParam(req.query.area_id, 'area_id')
            : undefined;
        const documentoId =
          typeof req.query.documento_id === 'string' && req.query.documento_id.trim()
            ? validarUuidParam(req.query.documento_id, 'documento_id')
            : undefined;

        const capacidades = await service.obtenerCapacidadesActor(pool, actor, {
          areaId,
          documentoId,
        });
        res.status(200).json(capacidades);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /recibidos
   * Bandeja de recepción institucional por unidad orgánica destinataria (solo memorandos EMITIDOS).
   */
  router.get(
    '/recibidos',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const areaId =
          typeof req.query.area_id === 'string' && req.query.area_id.trim()
            ? validarUuidParam(req.query.area_id, 'area_id')
            : undefined;
        const estadoEntregaRaw =
          typeof req.query.estado_entrega === 'string' && req.query.estado_entrega.trim()
            ? req.query.estado_entrega.trim().toUpperCase()
            : undefined;
        if (
          estadoEntregaRaw &&
          !['PUESTO_A_DISPOSICION', 'RECIBIDO', 'ACUSADO'].includes(estadoEntregaRaw)
        ) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'estado_entrega',
                reason: 'Estado de entrega inválido (permitidos: PUESTO_A_DISPOSICION, RECIBIDO, ACUSADO).',
              },
            ],
          });
        }
        const limite = req.query.limite ? Number(req.query.limite) : undefined;
        const offset = req.query.offset ? Number(req.query.offset) : undefined;

        const resultado = await emisionService.listarRecibidosPorUnidad(pool, actor, {
          areaId,
          estadoEntrega: estadoEntregaRaw as EstadoEntregaMemorando | undefined,
          limite,
          offset,
        });
        res.status(200).json(resultado);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /firma/estado-mecanismo
   * Reporta el estado real de disponibilidad del lector DNIe/firmador local y verificador PAdES.
   */
  router.get(
    '/firma/estado-mecanismo',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const estado = await firmaService.obtenerEstadoMecanismo(pool);
        res.status(200).json(estado);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /borradores
   * Crea un nuevo memorando institucional en estado BORRADOR.
   */
  router.post(
    '/borradores',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const parseResult = crearMemorandoBorradorSchema.safeParse(req.body);
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const borrador = await service.crearBorrador(pool, actor, parseResult.data);
        res.status(201).json({
          mensaje: 'Borrador de memorando creado con éxito.',
          memorando: borrador,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * PUT /borradores/:id
   * Actualiza un borrador existente.
   */
  router.put(
    '/borradores/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');

        const parseResult = actualizarMemorandoBorradorSchema.safeParse(req.body);
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const actualizado = await service.actualizarBorrador(pool, actor, idParam, parseResult.data);
        res.status(200).json({
          mensaje: 'Borrador de memorando actualizado con éxito.',
          memorando: actualizado,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /borradores/:id/preparar-firma
   * Transiciona BORRADOR -> PENDIENTE_FIRMA con numeración atómica, idempotencia y congelamiento PDF.
   */
  router.post(
    '/borradores/:id/preparar-firma',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');

        const parseResult = prepararParaFirmaSchema.safeParse(req.body);
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const headerIdempotency = req.get('idempotency-key')?.trim() || null;
        if (headerIdempotency && headerIdempotency.length > 100) {
          throw new ValidationError({
            invalidParams: [
              { name: 'Idempotency-Key', reason: 'La clave de idempotencia no puede exceder 100 caracteres.' },
            ],
          });
        }

        const preparado = await service.prepararParaFirma(
          pool,
          actor,
          idParam,
          parseResult.data,
          headerIdempotency,
        );

        res.status(200).json({
          mensaje: preparado.idempotente
            ? 'Memorando ya preparado previamente (respuesta idempotente).'
            : 'Memorando numerado y congelado en estado PENDIENTE_FIRMA.',
          idempotente: Boolean(preparado.idempotente),
          memorando: preparado,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/firma/preparar
   * Reserva CVD (inactivo), estampa QR/CVD en el PDF base y abre sesión efímera para firmador DNIe.
   */
  router.post(
    '/:id/firma/preparar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const contexto = await firmaService.prepararFirmaMemorando(pool, actor, idParam);
        res.status(200).json(contexto);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /:id/firma/paquete-pdf
   * Entrega los bytes del PDF preparado con QR/CVD listo para firmar por el agente local.
   */
  router.get(
    '/:id/firma/paquete-pdf',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const preparacionId =
          typeof req.query.preparacion_id === 'string' && req.query.preparacion_id.trim()
            ? validarUuidParam(req.query.preparacion_id, 'preparacion_id')
            : undefined;

        const { buffer, sha256Firmable, cvdReservado } = await firmaService.obtenerPaquetePdfFirmable(
          pool,
          actor,
          idParam,
          preparacionId,
        );

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="memorando-firmable-${idParam.slice(0, 8)}.pdf"`,
        );
        res.setHeader('Content-Length', buffer.length);
        res.setHeader('X-Content-SHA256', sha256Firmable);
        res.setHeader('X-SIGD-CVD-Reservado', cvdReservado);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.status(200).send(buffer);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/firma/registrar
   * Recibe PDF firmado PAdES/PKCS#7, valida criptografía, almacena WORM y transiciona a FIRMADO.
   */
  router.post(
    '/:id/firma/registrar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = registrarFirmaDnieMemorandoSchema.safeParse(req.body);
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const headerIdempotency = req.get('idempotency-key')?.trim() || null;
        if (headerIdempotency && headerIdempotency.length > 100) {
          throw new ValidationError({
            invalidParams: [
              { name: 'Idempotency-Key', reason: 'La clave de idempotencia no puede exceder 100 caracteres.' },
            ],
          });
        }

        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        const { idempotente, evidencia } = await firmaService.registrarFirmaPdfMemorando(
          pool,
          actor,
          idParam,
          parseResult.data,
          headerIdempotency,
          correlationId,
        );

        const memorando = await service.obtenerBorradorPorId(pool, actor, idParam);

        res.status(idempotente ? 200 : 201).json({
          ok: true,
          idempotente,
          mensaje: idempotente
            ? 'Firma digital verificada previamente (respuesta idempotente).'
            : 'Firma digital PAdES verificada y registrada con inmutabilidad WORM (estado FIRMADO).',
          memorando,
          evidencia,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/firma/firmar-local-pades
   * Ejecuta la preparación, firma incremental PAdES en lector Windows PC/SC y registro WORM en un flujo local nativo.
   */
  router.post(
    '/:id/firma/firmar-local-pades',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = firmarLocalPadesMemorandoSchema.safeParse(req.body ?? {});
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const headerIdempotency = req.get('idempotency-key')?.trim() || null;
        if (headerIdempotency && headerIdempotency.length > 100) {
          throw new ValidationError({
            invalidParams: [
              { name: 'Idempotency-Key', reason: 'La clave de idempotencia no puede exceder 100 caracteres.' },
            ],
          });
        }

        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        const { idempotente, evidencia } = await firmaService.firmarLocalPadesMemorando(
          pool,
          actor,
          idParam,
          parseResult.data,
          headerIdempotency,
          correlationId,
        );

        const memorando = await service.obtenerBorradorPorId(pool, actor, idParam);

        res.status(idempotente ? 200 : 201).json({
          ok: true,
          idempotente,
          mensaje: idempotente
            ? 'Firma digital local verificada previamente (respuesta idempotente).'
            : 'Memorando firmado digitalmente con lector DNIe local y consolidado (estado FIRMADO).',
          memorando,
          evidencia,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/firma/contingencia-escaneada
   * Plan de contingencia sin lector HID/Bit4id: adjunta PDF real firmado y sellado físicamente.
   */
  router.post(
    '/:id/firma/contingencia-escaneada',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = registrarContingenciaFirmaEscaneadaSchema.safeParse(req.body);
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const headerIdempotency = req.get('idempotency-key')?.trim() || null;
        if (headerIdempotency && headerIdempotency.length > 100) {
          throw new ValidationError({
            invalidParams: [
              { name: 'Idempotency-Key', reason: 'La clave de idempotencia no puede exceder 100 caracteres.' },
            ],
          });
        }

        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        const { idempotente, evidencia } = await firmaService.registrarContingenciaFirmaEscaneada(
          pool,
          actor,
          idParam,
          parseResult.data,
          headerIdempotency,
          correlationId,
        );

        const memorando = await service.obtenerBorradorPorId(pool, actor, idParam);

        res.status(idempotente ? 200 : 201).json({
          ok: true,
          idempotente,
          mensaje: idempotente
            ? 'PDF firmado físicamente (contingencia escaneada) ya registrado previamente.'
            : 'Documento actualizado a estado FIRMADO mediante PDF escaneado con firma/sello físico (contingencia sin lector HID/Bit4id).',
          memorando,
          evidencia,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/firma/cancelar
   * Registra cancelación o incidencia de hardware local preservando correlativos y estado PENDIENTE_FIRMA.
   */
  router.post(
    '/:id/firma/cancelar',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = cancelarFirmaMemorandoSchema.safeParse(req.body);
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const resp = await firmaService.registrarIncidenciaCancelacionFirma(
          pool,
          actor,
          idParam,
          parseResult.data,
        );
        res.status(200).json(resp);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /:id/firma/evidencia
   * Consulta los metadatos criptográficos WORM de la firma asentada en sigd_doc.firma_documento_interno.
   */
  router.get(
    '/:id/firma/evidencia',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const evidencia = await firmaService.obtenerEvidenciaFirma(pool, actor, idParam);
        res.status(200).json(evidencia);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /:id/pdf-firmado
   * Retorna el archivo PDF definitivamente firmado verificando integridad SHA-256 contra PostgreSQL.
   */
  router.get(
    '/:id/pdf-firmado',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const { buffer, sha256Firmado } = await firmaService.obtenerPdfFirmado(pool, actor, idParam);
        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        await emisionService
          .registrarLecturaSiDestinatario(pool, actor, idParam, 'DESCARGA_PDF_FIRMADO', correlationId)
          .catch(() => undefined);

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="memorando-firmado-${idParam.slice(0, 8)}.pdf"`,
        );
        res.setHeader('Content-Length', buffer.length);
        res.setHeader('X-Content-SHA256', sha256Firmado);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.status(200).send(buffer);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/emitir
   * Transición controlada FIRMADO -> EMITIDO con las 12 validaciones de seguridad,
   * puesta a disposición en área destinataria y cola transaccional Outbox.
   */
  router.post(
    '/:id/emitir',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = emitirMemorandoSchema.safeParse(req.body ?? {});
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const headerIdempotency = req.get('idempotency-key')?.trim() || null;
        if (headerIdempotency && headerIdempotency.length > 100) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'Idempotency-Key',
                reason: 'La clave de idempotencia no puede exceder 100 caracteres.',
              },
            ],
          });
        }

        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        const resultadoEmision = await emisionService.emitirMemorando(
          pool,
          actor,
          idParam,
          parseResult.data,
          headerIdempotency,
          correlationId,
        );
        const memorando = await service.obtenerBorradorPorId(pool, actor, idParam);

        res.status(resultadoEmision.idempotente ? 200 : 201).json({
          ok: true,
          idempotente: resultadoEmision.idempotente,
          mensaje: resultadoEmision.idempotente
            ? 'Memorando emitido y puesto a disposición previamente (respuesta idempotente).'
            : 'Memorando emitido oficialmente y puesto a disposición de la unidad destinataria.',
          memorando,
          entrega: resultadoEmision.entrega,
          outbox_evento_id: resultadoEmision.outbox_evento_id,
          rutadoc_integracion: resultadoEmision.rutadoc_integracion,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /:id/entrega
   * Consulta el estado de entrega y línea de eventos WORM de recepción/acuse.
   */
  router.get(
    '/:id/entrega',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const entrega = await emisionService.obtenerDetalleEntrega(pool, actor, idParam);
        res.status(200).json(entrega);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/entrega/recepcion
   * Confirma recepción institucional en la bandeja de la unidad destinataria (RECIBIDO).
   */
  router.post(
    '/:id/entrega/recepcion',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = registrarRecepcionAcuseSchema.safeParse(req.body ?? {});
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        const resRec = await emisionService.registrarRecepcionMemorando(
          pool,
          actor,
          idParam,
          parseResult.data,
          correlationId,
        );
        res.status(200).json({
          ok: true,
          idempotente: resRec.idempotente,
          entrega: resRec.entrega,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * POST /:id/entrega/acuse
   * Registra acuse formal de recibo por parte de la unidad destinataria (ACUSADO).
   */
  router.post(
    '/:id/entrega/acuse',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');
        const parseResult = registrarRecepcionAcuseSchema.safeParse(req.body ?? {});
        if (!parseResult.success) {
          throw new ValidationError({
            invalidParams: parseResult.error.issues.map((issue) => ({
              name: issue.path.join('.'),
              reason: issue.message,
            })),
          });
        }

        const correlationId = (req as Request & { correlationId?: string }).correlationId;
        const resAcuse = await emisionService.registrarAcuseMemorando(
          pool,
          actor,
          idParam,
          parseResult.data,
          correlationId,
        );
        res.status(200).json({
          ok: true,
          idempotente: resAcuse.idempotente,
          entrega: resAcuse.entrega,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /borradores/:id
   * Obtiene un memorando por identificador.
   */
  router.get(
    '/borradores/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');

        const borrador = await service.obtenerBorradorPorId(pool, actor, idParam);
        if (borrador.estado === 'EMITIDO') {
          const correlationId = (req as Request & { correlationId?: string }).correlationId;
          await emisionService
            .registrarLecturaSiDestinatario(pool, actor, idParam, 'DETALLE_WEB', correlationId)
            .catch(() => undefined);
        }
        res.status(200).json(borrador);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /
   * Lista los memorandos según el alcance autorizado del usuario.
   */
  router.get(
    '/',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const estado = typeof req.query.estado === 'string' ? req.query.estado : undefined;
        const limite = req.query.limite ? Number(req.query.limite) : undefined;
        const offset = req.query.offset ? Number(req.query.offset) : undefined;

        const resultado = await service.listarMemorandos(pool, actor, { estado, limite, offset });
        res.status(200).json(resultado);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /borradores/:id/vista-previa-pdf
   * Genera el PDF A4 de vista previa del borrador (o devuelve el PDF congelado si ya fue preparado).
   */
  router.get(
    '/borradores/:id/vista-previa-pdf',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const actor = await autenticarActorDocuCore(pool, req);
        setUsuarioId(actor.idUsuario);

        const idParam = validarUuidParam(req.params.id, 'id');

        const pdfBuffer = await service.generarVistaPreviaPdf(pool, actor, idParam);

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="memorando-${idParam.slice(0, 8)}.pdf"`,
        );
        res.setHeader('Content-Length', pdfBuffer.length);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.status(200).send(pdfBuffer);
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * GET /borradores/:id/pdf-preparado y alias GET /:id/pdf-preparado
   * Retorna exclusivamente el PDF congelado numerado listo para firma digital, verificando SHA-256.
   */
  const manejarPdfPreparado = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);

      const idParam = validarUuidParam(req.params.id, 'id');

      const { buffer, sha256Pdf } = await service.obtenerPdfPreparado(pool, actor, idParam);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="memorando-preparado-${idParam.slice(0, 8)}.pdf"`,
      );
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('X-Content-SHA256', sha256Pdf);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };

  router.get('/borradores/:id/pdf-preparado', manejarPdfPreparado);
  router.get('/:id/pdf-preparado', manejarPdfPreparado);

  return router;
}
