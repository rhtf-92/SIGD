import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import type { Pool } from 'pg';
import type { S3Client } from '@aws-sdk/client-s3';
import { autenticarActorDocuCore } from './docucore.auth.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { ForbiddenError, ValidationError } from '../../shared/domain/errors/index.js';
import { crearRouterMemorandos } from './memorandos.router.js';
import { type OpcionesMemorandosService } from './memorandos.service.js';
import { actualizarMemorandoBorradorSchema, prepararParaFirmaSchema } from './memorandos.types.js';
import {
  consolidarSinFirmaSchema,
  crearDocumentoInstitucionalSchema,
  vincularExpedienteDocumentoSchema,
  vistaPreviaEnVivoSchema,
} from './motorDocumental.types.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  devolverBorradorOficioSchema,
  emitirLaboratorioOficioSchema,
  enviarRevisionOficioSchema,
  prepararFirmaLabOficioSchema,
  prepararRemisionOficioSchema,
} from './oficiosInstitucionales.types.js';
import {
  devolverBorradorConstanciaSchema,
  intentarEmisionOficialConstanciaSchema,
  registrarVerificacionAreaSchema,
  solicitarAutorizacionConstanciaSchema,
  solicitarVerificacionConstanciaSchema,
} from './constanciasInstitucionales.types.js';
import { intentarEmisionOficialResolucionSchema } from './resolucionesInstitucionales.types.js';
import { MotorDocumentalService } from './motorDocumental.service.js';
import {
  listarReglasRespuestaDocumental,
  obtenerReglaRespuestaDocumental,
} from './reglasRespuestaDocumental.js';
import { obtenerUnidadesVigentesActor } from './memorandos.auth.js';
import { esModoEstrictoAutorizacion } from '../../core/auth/authorization.service.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUTAS_RESERVADAS = new Set(['catalogo', 'expedientes-buscar', 'unidades-emisoras', 'reglas-respuesta', 'oficios', 'constancias', 'resoluciones', 'informes', 'capacidades', 'recibidos', 'firma', 'borradores', 'vista-previa-pdf']);

function validarUuidParam(idParam: unknown, nombre = 'id'): string {
  if (!idParam || typeof idParam !== 'string' || !UUID_RE.test(idParam.trim())) {
    throw new ValidationError({
      invalidParams: [{ name: nombre, reason: `El parámetro ${nombre} debe ser un UUID válido.` }],
    });
  }
  return idParam.trim();
}

export function crearRouterDocumentosInstitucionales(
  pool: Pool,
  s3ClientOrOptions?: S3Client | OpcionesMemorandosService,
): Router {
  const router = Router();
  const motorService = new MotorDocumentalService(s3ClientOrOptions);
  const service = motorService.baseService;

  /**
   * GET /catalogo
   * Devuelve el catálogo configurable de tipos documentales (OPERATIVO vs EN_DISENO),
   * plantillas y evaluación de competencia si se especifica area_id.
   */
  router.get('/catalogo', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const areaId =
        typeof req.query.area_id === 'string' && req.query.area_id.trim()
          ? validarUuidParam(req.query.area_id, 'area_id')
          : undefined;
      const catalogo = await motorService.obtenerCatalogo(pool, actor, areaId);
      res.status(200).json(catalogo);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /reglas-respuesta?tipoOrigen=MEM
   * Devuelve las reglas tipificadas de respuesta documental según el tipo de documento origen.
   */
  router.get('/reglas-respuesta', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const rawTipo =
        typeof req.query.tipoOrigen === 'string'
          ? req.query.tipoOrigen
          : typeof req.query.tipo_origen === 'string'
            ? req.query.tipo_origen
            : '';
      const tipoOrigen = rawTipo.trim();
      const reglas = listarReglasRespuestaDocumental();
      const regla = tipoOrigen ? obtenerReglaRespuestaDocumental(tipoOrigen) : null;
      res.status(200).json({ reglas, ...(regla ? { regla } : {}) });
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /expedientes-buscar?q=EXP-...
   * Búsqueda contextual de expedientes por CUT, número o TUPA (evita copiar UUIDs).
   */
  router.get('/expedientes-buscar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const limite = req.query.limite ? Number(req.query.limite) : 12;
      const registros = await motorService.buscarExpedientes(pool, actor, q, limite);
      res.status(200).json({ registros });
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /unidades-emisoras
   * Unidades vigentes donde el actor posee adscripción o habilitación, con estado de sigla
   * y cargos/firmantes reales vigentes obtenidos de OrganiCore (sin inventar jefaturas).
   */
  router.get('/unidades-emisoras', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const unidadesSet = await obtenerUnidadesVigentesActor(pool, actor);

      const resAreas = await pool.query<{
        area_id: string;
        codigo: string;
        nombre: string;
        tipo_unidad: string;
        sigla_documental: string | null;
        aprobado_oficial: boolean | null;
        cargo_actor_actual: string | null;
        responsable_usuario_id: string | null;
        responsable_nombre: string | null;
        responsable_cargo: string | null;
        responsable_fuente: string | null;
      }>(
        `SELECT a.area_id::text, a.codigo, a.nombre, a.tipo_unidad,
                sda.sigla_documental, sda.aprobado_oficial,
                COALESCE(
                  (SELECT c.nombre
                     FROM sigd_org.asignacion_personal ap
                     JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                    WHERE ap.id_usuario = $1::uuid AND ap.area_id = a.area_id
                      AND ap.estado = 'ACTIVO' AND ap.vigente_desde <= clock_timestamp()
                      AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
                    ORDER BY ap.vigente_desde DESC LIMIT 1),
                  (SELECT c.nombre
                     FROM sigd_org.responsabilidad_temporal rt
                     JOIN sigd_org.cargo c ON c.cargo_id = rt.cargo_id
                    WHERE rt.id_usuario = $1::uuid AND rt.area_id = a.area_id
                      AND rt.estado = 'ACTIVO' AND rt.vigente_desde <= clock_timestamp()
                      AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
                    ORDER BY rt.vigente_desde DESC LIMIT 1),
                  (SELECT rs.nombre
                     FROM sigd_org.usuario_rol ur
                     JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
                    WHERE ur.id_usuario = $1::uuid AND ur.area_id = a.area_id
                      AND ur.vigente_desde <= clock_timestamp()
                      AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
                    ORDER BY CASE rs.codigo WHEN 'DIRECTOR' THEN 1 WHEN 'SECRETARIO' THEN 2 ELSE 3 END
                    LIMIT 1),
                  (SELECT po.nombre
                     FROM sigd_org.asignacion_perfil_operativo apo
                     JOIN sigd_org.perfil_operativo po ON po.perfil_id = apo.perfil_id
                    WHERE apo.id_usuario = $1::uuid AND apo.estado = 'ACTIVO'
                      AND (apo.area_id = a.area_id OR apo.scope IN ('INSTITUCIONAL', 'SUBARBOL'))
                      AND apo.vigente_desde <= clock_timestamp()
                      AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
                    ORDER BY (apo.area_id = a.area_id) DESC LIMIT 1)
                ) AS cargo_actor_actual,
                resp.usuario_id AS responsable_usuario_id,
                resp.nombre_completo AS responsable_nombre,
                resp.cargo AS responsable_cargo,
                resp.fuente AS responsable_fuente
           FROM sigd_org.area a
      LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = a.area_id
      LEFT JOIN LATERAL (
        SELECT sub.usuario_id, sub.nombre_completo, sub.cargo, sub.fuente
          FROM (
            SELECT cu.id_usuario::text AS usuario_id,
                   COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                   c.nombre AS cargo,
                   'ASIGNACION_PERSONAL'::text AS fuente,
                   1 AS orden
              FROM sigd_org.asignacion_personal ap
              JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
              JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
             WHERE ap.area_id = a.area_id AND ap.estado = 'ACTIVO'
               AND ap.vigente_desde <= clock_timestamp()
               AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
            UNION ALL
            SELECT cu.id_usuario::text AS usuario_id,
                   COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                   rs.nombre AS cargo,
                   'ROL_DIRECTIVO'::text AS fuente,
                   2 AS orden
              FROM sigd_org.usuario_rol ur
              JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
              JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
             WHERE ur.area_id = a.area_id AND rs.codigo = 'DIRECTOR'
               AND ur.vigente_desde <= clock_timestamp()
               AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
            UNION ALL
            SELECT cu.id_usuario::text AS usuario_id,
                   COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                   c.nombre || ' (' || rt.tipo_responsabilidad || ')' AS cargo,
                   'RESPONSABILIDAD_TEMPORAL'::text AS fuente,
                   3 AS orden
              FROM sigd_org.responsabilidad_temporal rt
              JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = rt.id_usuario
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
         LEFT JOIN sigd_org.cargo c ON c.cargo_id = rt.cargo_id
             WHERE rt.area_id = a.area_id AND rt.estado = 'ACTIVO'
               AND rt.tipo_responsabilidad IN ('ENCARGATURA', 'DELEGACION', 'SUPLENCIA', 'DESIGNACION_ESPECIFICA')
               AND rt.vigente_desde <= clock_timestamp()
               AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
               AND c.nombre IS NOT NULL
          ) sub
         ORDER BY sub.orden ASC
         LIMIT 1
      ) resp ON TRUE
          WHERE a.vigente = true
          ORDER BY a.nombre ASC`,
        [actor.idUsuario],
      );

      // Consultar firmantes reales habilitados por unidad (sin inventar autoridades)
      const resFirmantes = await pool.query<{
        area_id: string;
        usuario_id: string;
        nombre_completo: string;
        cargo_o_fuente: string;
      }>(
        `SELECT DISTINCT area_id, usuario_id, nombre_completo, cargo_o_fuente FROM (
           SELECT a_dest.area_id::text AS area_id,
                  cu.id_usuario::text AS usuario_id,
                  COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                  po.nombre AS cargo_o_fuente
             FROM sigd_org.asignacion_perfil_operativo apo
             JOIN sigd_org.perfil_operativo po ON po.perfil_id = apo.perfil_id
             JOIN sigd_org.perfil_permiso pp ON pp.perfil_id = po.perfil_id
             JOIN sigd_org.permiso_sistema p ON p.permiso_id = pp.permiso_id
             JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = apo.id_usuario
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
             JOIN sigd_org.area a_dest ON a_dest.vigente = true
        LEFT JOIN sigd_org.area a_orig ON a_orig.area_id = apo.area_id
            WHERE apo.estado = 'ACTIVO' AND po.vigente = true AND p.codigo IN ('FIRMA_FIRMAR', 'DOCUMENTO_FIRMAR')
              AND apo.vigente_desde <= clock_timestamp()
              AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
              AND (
                apo.scope = 'INSTITUCIONAL'
                OR (apo.scope = 'AREA' AND apo.area_id = a_dest.area_id)
                OR (
                  apo.scope = 'SUBARBOL'
                  AND (
                    apo.area_id = a_dest.area_id
                    OR ($1::boolean = false AND a_orig.vigente = true AND a_dest.path <@ a_orig.path)
                  )
                )
              )
           UNION ALL
           SELECT hi.area_id::text AS area_id,
                  cu.id_usuario::text AS usuario_id,
                  COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                  'Habilitación Institucional FIRMAR'::text AS cargo_o_fuente
             FROM sigd_org.habilitacion_institucional hi
             JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = hi.id_usuario
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
            WHERE hi.estado = 'ACTIVA' AND hi.area_id IS NOT NULL
              AND hi.fecha_inicio <= clock_timestamp()
              AND (hi.fecha_fin IS NULL OR hi.fecha_fin > clock_timestamp())
              AND (hi.facultades @> '["FIRMA_FIRMAR"]'::jsonb OR hi.facultades @> '["DOCUMENTO_FIRMAR"]'::jsonb OR hi.facultades @> '["FIRMAR"]'::jsonb)
         ) f`,
        [esModoEstrictoAutorizacion()],
      );

      const firmantesPorArea = new Map<
        string,
        Array<{ usuario_id: string; nombre_completo: string; cargo_o_fuente: string }>
      >();
      for (const f of resFirmantes.rows) {
        const lista = firmantesPorArea.get(f.area_id) ?? [];
        lista.push({
          usuario_id: f.usuario_id,
          nombre_completo: f.nombre_completo,
          cargo_o_fuente: f.cargo_o_fuente,
        });
        firmantesPorArea.set(f.area_id, lista);
      }

      const registros = resAreas.rows.map((a) => {
        const firmantes = firmantesPorArea.get(a.area_id) ?? [];
        return {
          area_id: a.area_id,
          codigo: a.codigo,
          nombre: a.nombre,
          tipo_unidad: a.tipo_unidad,
          sigla_documental: a.sigla_documental,
          aprobado_oficial: a.aprobado_oficial,
          actor_habilitado_emisor: unidadesSet.has(a.area_id),
          sigla_aprobada_oficial: a.aprobado_oficial === true,
          cargo_actor_actual: a.cargo_actor_actual,
          responsable_oficial_vigente: a.responsable_usuario_id
            ? {
                usuario_id: a.responsable_usuario_id,
                nombre_completo: a.responsable_nombre,
                cargo: a.responsable_cargo,
                fuente: a.responsable_fuente,
              }
            : null,
          firmantes_habilitados: firmantes,
          actor_es_firmante_en_area: firmantes.some((f) => f.usuario_id === actor.idUsuario),
        };
      });
      res.status(200).json({ registros });
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /
   * Bandeja unificada de Documentos Institucionales (con filtros por tipo, alcance y búsqueda).
   */
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const estado = typeof req.query.estado === 'string' && req.query.estado.trim() ? req.query.estado.trim() : undefined;
      const tipoCodigo =
        typeof req.query.tipo_documental_codigo === 'string' && req.query.tipo_documental_codigo.trim()
          ? req.query.tipo_documental_codigo.trim().toUpperCase()
          : undefined;
      const alcanceRaw =
        typeof req.query.alcance === 'string' ? req.query.alcance.trim().toUpperCase() : 'TODOS';
      const alcance =
        alcanceRaw === 'AUTONOMOS' || alcanceRaw === 'EXPEDIENTE' ? alcanceRaw : 'TODOS';
      const expedienteId =
        typeof req.query.expediente_id === 'string' && req.query.expediente_id.trim()
          ? validarUuidParam(req.query.expediente_id, 'expediente_id')
          : undefined;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const limite = req.query.limite ? Number(req.query.limite) : undefined;
      const offset = req.query.offset ? Number(req.query.offset) : undefined;

      const resultado = await service.listarMemorandos(pool, actor, {
        estado,
        tipo_documental_codigo: tipoCodigo,
        alcance,
        expediente_id: expedienteId,
        q,
        limite,
        offset,
      });
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /vista-previa-pdf
   * Genera la vista previa A4 en vivo (stateless) sin guardar en PostgreSQL ni consumir correlativos.
   */
  router.post('/vista-previa-pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const parseResult = vistaPreviaEnVivoSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError({
          invalidParams: parseResult.error.issues.map((issue) => ({
            name: issue.path.join('.'),
            reason: issue.message,
          })),
        });
      }
      const pdfBuffer = await motorService.generarVistaPreviaPdfEnVivo(pool, actor, parseResult.data);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="vista-previa-borrador.pdf"');
      res.setHeader('Content-Length', pdfBuffer.length);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdfBuffer);
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /
   * Crea un nuevo documento institucional en estado BORRADOR (MEM, INF, PROV, etc. operativos).
   */
  router.post('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma, aprobación o autoridad oficial.',
        });
      }
      const parseResult = crearDocumentoInstitucionalSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError({
          invalidParams: parseResult.error.issues.map((issue) => ({
            name: issue.path.join('.'),
            reason: issue.message,
          })),
        });
      }
      const documento = await motorService.crearDocumentoBorrador(pool, actor, parseResult.data);
      res.status(201).json({
        mensaje: `Borrador de ${documento.tipo_documental_nombre} creado con éxito.`,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/consolidar
   * Consolida y emite documentos cuya política no requiere firma digital ni correlativo (ej. PROV).
   */
  router.post('/:id/consolidar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const parseResult = consolidarSinFirmaSchema.safeParse(req.body ?? {});
      if (!parseResult.success) {
        throw new ValidationError({
          invalidParams: parseResult.error.issues.map((issue) => ({
            name: issue.path.join('.'),
            reason: issue.message,
          })),
        });
      }
      const headerIdem = req.get('idempotency-key')?.trim() || null;
      const documento = await motorService.consolidarSinFirma(pool, actor, idParam, parseResult.data, headerIdem);
      res.status(200).json({
        ok: true,
        idempotente: Boolean(documento.idempotente),
        mensaje: 'Documento consolidado oficialmente sin firma digital (no requerida por su tipo).',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/vincular-expediente
   * Vincula un documento interno a un expediente SIN generar movimientos FSM de custodia.
   */
  router.post('/:id/vincular-expediente', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const parseResult = vincularExpedienteDocumentoSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError({
          invalidParams: parseResult.error.issues.map((issue) => ({
            name: issue.path.join('.'),
            reason: issue.message,
          })),
        });
      }
      const documento = await motorService.vincularAExpediente(pool, actor, idParam, parseResult.data);
      res.status(200).json({
        ok: true,
        mensaje: 'Documento vinculado al expediente sin alterar su custodia FSM.',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * PUT /:id — Actualiza borrador por ID directo (compatibilidad directa con UI generalizada).
   */
  router.put('/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idRaw = String(req.params.id ?? '');
      if (RUTAS_RESERVADAS.has(idRaw)) {
        next();
        return;
      }
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma, aprobación o autoridad oficial.',
        });
      }
      const idParam = validarUuidParam(idRaw, 'id');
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
        mensaje: 'Borrador actualizado con éxito.',
        documento: actualizado,
        memorando: actualizado,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/preparar-firma — Prepara y numera el documento para firma digital.
   */
  router.post('/:id/preparar-firma', async (req: Request, res: Response, next: NextFunction) => {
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
      const headerIdem = req.get('idempotency-key')?.trim() || null;
      const preparado = await service.prepararParaFirma(pool, actor, idParam, parseResult.data, headerIdem);
      res.status(200).json({
        mensaje: preparado.idempotente
          ? 'Documento ya preparado previamente (respuesta idempotente).'
          : 'Documento numerado y congelado en estado PENDIENTE_FIRMA.',
        idempotente: Boolean(preparado.idempotente),
        documento: preparado,
        memorando: preparado,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /oficios/capacidades?area_id=...
   * Evalúa capacidades estrictas del actor sobre Oficios Institucionales (OFI) en sigd_lab.
   */
  router.get('/oficios/capacidades', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const areaId =
        typeof req.query.area_id === 'string' && req.query.area_id.trim()
          ? validarUuidParam(req.query.area_id, 'area_id')
          : Array.from(await obtenerUnidadesVigentesActor(pool, actor))[0];
      if (!areaId) {
        res.status(200).json({
          area_id: null,
          area_codigo: null,
          puede_redactar: false,
          puede_enviar_revision: false,
          puede_preparar_firma_lab: false,
          puede_emitir_sintetico_lab: false,
          puede_firmar_oficial: false,
          puede_emitir_oficial: false,
          es_entorno_laboratorio: true,
          autoridad_oficial_confirmada: false,
          motivo_bloqueo_oficial: 'Sin unidad orgánica activa asignada.',
          motivo_bloqueo_emision_lab: 'Sin unidad orgánica activa asignada.',
        });
        return;
      }
      const caps = await service.obtenerOficiosService().evaluarCapacidadesOficio(pool, actor, areaId);
      res.status(200).json(caps);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /:id/oficio/historial — Detalle extendido, versiones, remisión preparada e historial de oficio.
   */
  router.get('/:id/oficio/historial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const doc = await service.obtenerBorradorPorId(pool, actor, idParam);
      const [detHist, caps] = await Promise.all([
        service.obtenerOficiosService().obtenerDetalleYHistorial(pool, idParam),
        service.obtenerOficiosService().evaluarCapacidadesOficio(pool, actor, doc.area_emisora_id),
      ]);
      res.status(200).json({
        documento_interno_id: idParam,
        estado: doc.estado,
        numero_documento: doc.numero_documento ?? null,
        detalle: detHist.detalle,
        historial: detHist.historial,
        capacidades_oficio: caps,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/oficio/enviar-revision — Transiciona BORRADOR -> PENDIENTE_REVISION sin consumir correlativo.
   */
  router.post('/:id/oficio/enviar-revision', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma o aprobación.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = enviarRevisionOficioSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerOficiosService().enviarARevision(pool, actor, idParam, parsed.data);
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Oficio enviado a revisión sin consumir correlativo.',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/oficio/devolver-borrador — Transiciona PENDIENTE_REVISION -> BORRADOR con observación.
   */
  router.post('/:id/oficio/devolver-borrador', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma o aprobación.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = devolverBorradorOficioSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerOficiosService().devolverABorrador(pool, actor, idParam, parsed.data.observacion, req.body);
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Oficio devuelto a estado BORRADOR para edición.',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/oficio/preparar-firma-laboratorio — Reserva correlativo único y congela PDF en PENDIENTE_FIRMA (solo sigd_lab).
   */
  router.post('/:id/oficio/preparar-firma-laboratorio', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma o aprobación.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = prepararFirmaLabOficioSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      const claveIdem = req.get('idempotency-key')?.trim() || parsed.data.clave_idempotencia || null;
      const resPrep = await service.obtenerOficiosService().prepararFirmaLaboratorio(
        pool,
        actor,
        idParam,
        { sha256_esperado: parsed.data.sha256_esperado, clave_idempotencia: claveIdem },
        req.body,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: `Oficio preparado para firma en laboratorio (${resPrep.numero_documento}).`,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/oficio/emitir-laboratorio — Emisión sintética controlada exclusiva de sigd_lab.
   */
  router.post('/:id/oficio/emitir-laboratorio', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma o aprobación.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = emitirLaboratorioOficioSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      const claveIdem = req.get('idempotency-key')?.trim() || parsed.data.clave_idempotencia || null;
      const resEm = await service.obtenerOficiosService().emitirLaboratorio(
        pool,
        actor,
        idParam,
        {
          sha256_esperado: parsed.data.sha256_esperado,
          clave_idempotencia: claveIdem,
          observacion: parsed.data.observacion,
        },
        req.body,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        idempotente: resEm.idempotente,
        emision_sintetica_lab: true,
        mensaje: `Emisión sintética de laboratorio completada (${resEm.numero_documento}).`,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/oficio/preparar-remision — Registra preparación de futura remisión interna o externa sin envío real ni CUT artificial.
   */
  router.post('/:id/oficio/preparar-remision', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de firma o aprobación.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = prepararRemisionOficioSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      const detalle = await service.obtenerOficiosService().prepararRemision(
        pool,
        actor,
        idParam,
        parsed.data,
        req.body,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Remisión preparada en laboratorio (sin despacho externo real).',
        detalle,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  // =========================================================================
  // CONSTANCIAS INSTITUCIONALES (BLOQUE 5B-2 - sigd_lab)
  // =========================================================================

  /**
   * GET /constancias/capacidades?area_id=...
   * Evalúa capacidades estrictas del actor sobre Constancias (CONST) en sigd_lab.
   */
  router.get('/constancias/capacidades', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const areaId =
        typeof req.query.area_id === 'string' && req.query.area_id.trim()
          ? validarUuidParam(req.query.area_id, 'area_id')
          : Array.from(await obtenerUnidadesVigentesActor(pool, actor))[0];
      if (!areaId) {
        res.status(200).json({
          area_id: null,
          area_codigo: null,
          puede_redactar: false,
          puede_solicitar_verificacion: false,
          puede_autorizar_oficial: false,
          puede_firmar_oficial: false,
          puede_emitir_oficial: false,
          es_entorno_laboratorio: true,
          motivo_bloqueo_emision_oficial: 'Sin unidad orgánica activa asignada.',
        });
        return;
      }
      const caps = await service.obtenerConstanciasService().evaluarCapacidadesConstancia(pool, actor, areaId);
      res.status(200).json(caps);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /constancias/programas
   * Lista programas de estudio reales de sigd_org.programa_estudio para asociar constancias.
   */
  router.get('/constancias/programas', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      if (actor.roles.includes('CIUDADANO') && actor.roles.length === 1) {
        throw new ForbiddenError({
          code: 'ACCESO_CIUDADANO_DENEGADO',
          detail: 'Catálogo operativo interno reservado para personal institucional.',
        });
      }
      const resProg = await pool.query<{
        programa_id: string;
        codigo: string;
        nombre_oficial: string;
        nivel_formacion: string | null;
        area_coordinacion_id: string | null;
      }>(
        `SELECT programa_id::text, codigo, nombre_oficial, nivel_formacion, area_coordinacion_id::text
           FROM sigd_org.programa_estudio
          ORDER BY nombre_oficial ASC`,
      );
      res.status(200).json({ registros: resProg.rows });
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /constancias/tesoreria?expediente_id=...&dni=...
   * Consulta honesta de órdenes TUPA en sigd_tra.orden_pago (sin asumir ausencia de otras deudas).
   */
  router.get('/constancias/tesoreria', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      if (actor.roles.includes('CIUDADANO') && actor.roles.length === 1) {
        throw new ForbiddenError({
          code: 'ACCESO_CIUDADANO_DENEGADO',
          detail: 'Consulta interna reservada para funcionarios autorizados.',
        });
      }
      const expedienteId =
        typeof req.query.expediente_id === 'string' && req.query.expediente_id.trim()
          ? validarUuidParam(req.query.expediente_id, 'expediente_id')
          : null;
      const dni = typeof req.query.dni === 'string' && req.query.dni.trim() ? req.query.dni.trim() : null;
      const consulta = await service.obtenerConstanciasService().consultarTesoreriaConstancia(pool, {
        expedienteId,
        solicitanteDni: dni,
      });
      res.status(200).json(consulta);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /:id/constancia/historial — Detalle estructurado, matriz de verificaciones por área e historial.
   */
  router.get('/:id/constancia/historial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const doc = await service.obtenerBorradorPorId(pool, actor, idParam);
      const [detHist, caps] = await Promise.all([
        service.obtenerConstanciasService().obtenerDetalleYHistorial(pool, actor, idParam),
        service.obtenerConstanciasService().evaluarCapacidadesConstancia(pool, actor, doc.area_emisora_id),
      ]);
      res.status(200).json({
        documento_interno_id: idParam,
        estado: doc.estado,
        numero_documento: doc.numero_documento ?? null,
        detalle: detHist.detalle,
        historial: detHist.historial,
        capacidades_constancia: caps,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/constancia/consultar-tesoreria — Refresca diagnóstico financiero de sigd_tra.orden_pago.
   */
  router.post('/:id/constancia/consultar-tesoreria', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const resTes = await service.obtenerConstanciasService().refrescarConsultaTesoreria(pool, actor, idParam);
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        ...resTes,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/constancia/solicitar-verificacion — Inicia verificación multidependencia sin consumir correlativo.
   */
  router.post('/:id/constancia/solicitar-verificacion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de validación o firma.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = solicitarVerificacionConstanciaSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerConstanciasService().solicitarVerificacion(pool, actor, idParam, parsed.data);
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Solicitud de verificación evaluada y registrada sin consumir correlativo.',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/constancia/devolver-borrador — Devuelve a BORRADOR para correcciones.
   */
  router.post('/:id/constancia/devolver-borrador', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de validación o firma.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = devolverBorradorConstanciaSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerConstanciasService().devolverABorrador(pool, actor, idParam, parsed.data.observacion);
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Constancia devuelta a BORRADOR para edición.',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/constancia/verificaciones/:codigoDependencia — Registra resultado por unidad competente.
   */
  router.post('/:id/constancia/verificaciones/:codigoDependencia', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de validación o firma.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = registrarVerificacionAreaSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerConstanciasService().registrarVerificacionArea(
        pool,
        actor,
        idParam,
        String(req.params.codigoDependencia ?? ''),
        parsed.data,
        req.body,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: `Verificación ${String(req.params.codigoDependencia).toUpperCase()} registrada.`,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/constancia/solicitar-autorizacion — Solo permitido si todas las verificaciones previas son CONFORME.
   */
  router.post('/:id/constancia/solicitar-autorizacion', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      if (contieneAutoOtorgamientoPrivilegios(req.body)) {
        throw new ForbiddenError({
          code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
          detail: 'Ningún usuario puede otorgarse facultades de validación o firma.',
        });
      }
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = solicitarAutorizacionConstanciaSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerConstanciasService().solicitarAutorizacion(pool, actor, idParam, parsed.data);
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Constancia enviada a revisión de autorización.',
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /:id/constancia/intentar-emision-oficial — Bloqueo determinista de emisión/firma oficial en Bloque 5B-2.
   */
  router.post('/:id/constancia/intentar-emision-oficial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = intentarEmisionOficialConstanciaSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerConstanciasService().intentarEmisionOficialBloqueada(
        pool,
        actor,
        idParam,
        'EMITIR_OFICIAL',
        req.body,
      );
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // RESOLUCIONES INSTITUCIONALES (BLOQUE 5B-3 FASE 2A - sigd_lab)
  // ===========================================================================

  router.get('/resoluciones/capacidades', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      let areaId =
        typeof req.query.area_id === 'string' && req.query.area_id.trim()
          ? validarUuidParam(req.query.area_id, 'area_id')
          : null;
      if (!areaId) {
        const unidades = Array.from(await obtenerUnidadesVigentesActor(pool, actor));
        areaId = unidades[0] ?? null;
      }
      if (!areaId) {
        res.status(200).json({
          area_id: null,
          area_codigo: null,
          puede_redactar: false,
          puede_revisar: false,
          puede_enviar_revision: false,
          puede_devolver: false,
          puede_preparar_firma_oficial: false,
          puede_firmar_oficial: false,
          puede_emitir_oficial: false,
          es_entorno_laboratorio: true,
          motivo_denegacion_redactar: 'Sin unidad orgánica asignada.',
          motivo_denegacion_revisar: 'Sin unidad orgánica asignada.',
          motivo_bloqueo_emision_oficial: 'Firma y emisión oficial bloqueadas en Bloque 5B-3 Fase 2A.',
          dependencias_fase2b: [],
        });
        return;
      }
      const capacidades = await service.obtenerResolucionesService().evaluarCapacidadesResolucion(
        pool,
        actor,
        areaId,
      );
      res.status(200).json(capacidades);
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/resolucion/historial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const data = await service.obtenerResolucionesService().obtenerDetalleYHistorial(pool, actor, idParam);
      res.status(200).json({
        documento_interno_id: idParam,
        detalle: data.detalle,
        historial: data.historial,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/resolucion/preparacion-firma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const prevalidacion = await service.obtenerPrevalidacionFirmaResolucion(pool, actor, idParam);
      res.status(200).json(prevalidacion);
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/resolucion/evidencia-firma', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const evidencia = await service.obtenerEvidenciaFirmaResolucion(pool, actor, idParam);
      res.status(200).json(evidencia);
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/resolucion/enviar-revision', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const claveHeader = req.get('Idempotency-Key') ?? req.get('x-idempotency-key') ?? null;
      const resEnvio = await service.obtenerResolucionesService().enviarARevision(
        pool,
        actor,
        idParam,
        req.body,
        claveHeader,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Borrador de Resolución enviado a revisión interna provisional.',
        ...resEnvio,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/resolucion/observar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const claveHeader = req.get('Idempotency-Key') ?? req.get('x-idempotency-key') ?? null;
      const resObs = await service.obtenerResolucionesService().observarResolucion(
        pool,
        actor,
        idParam,
        req.body,
        claveHeader,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Observación registrada en la revisión provisional de la Resolución.',
        ...resObs,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/resolucion/devolver-borrador', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const claveHeader = req.get('Idempotency-Key') ?? req.get('x-idempotency-key') ?? null;
      const resDev = await service.obtenerResolucionesService().devolverABorrador(
        pool,
        actor,
        idParam,
        req.body,
        claveHeader,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Borrador devuelto a BORRADOR para corrección y nueva versión.',
        ...resDev,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/resolucion/aprobar-revision-lab', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const claveHeader = req.get('Idempotency-Key') ?? req.get('x-idempotency-key') ?? null;
      const resApr = await service.obtenerResolucionesService().aprobarRevisionLab(
        pool,
        actor,
        idParam,
        req.body,
        claveHeader,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({
        ok: true,
        mensaje: 'Revisión interna provisional marcada conforme (firma y emisión oficial deshabilitadas en Fase 2A).',
        ...resApr,
        documento,
        memorando: documento,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/resolucion/intentar-firma-oficial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = intentarEmisionOficialResolucionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerResolucionesService().intentarEmisionOficialBloqueada(
        pool,
        actor,
        idParam,
        'FIRMAR_OFICIAL',
        req.body,
      );
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/resolucion/intentar-emision-oficial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const parsed = intentarEmisionOficialResolucionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
        });
      }
      await service.obtenerResolucionesService().intentarEmisionOficialBloqueada(
        pool,
        actor,
        idParam,
        'EMITIR_OFICIAL',
        req.body,
      );
    } catch (error) {
      next(error);
    }
  });

  /**
   * Bloques 6A-1: Capacidades, historial y flujo de revisión técnica interna para INF
   * (sin habilitar firma digital DNIe, sin emisión oficial y sin crear movimiento ATENCION automático).
   */
  router.get('/informes/capacidades', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const areaId = typeof req.query.area_id === 'string' ? validarUuidParam(req.query.area_id, 'area_id') : '';
      if (!areaId) {
        throw new ValidationError({
          invalidParams: [{ name: 'area_id', reason: 'Debe especificar area_id válido.' }],
        });
      }
      const caps = await service.obtenerInformesService().evaluarCapacidadesInforme(pool, actor, areaId);
      res.status(200).json(caps);
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/informe/historial', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      await service.obtenerBorradorPorId(pool, actor, idParam);
      const data = await service.obtenerInformesService().obtenerDetalleYHistorial(pool, idParam);
      res.status(200).json({ documento_interno_id: idParam, ...data });
    } catch (error) {
      next(error);
    }
  });

  const ejecutarAccionRevisionInforme = async (
    req: Request,
    res: Response,
    next: NextFunction,
    accion: 'ENVIAR_REVISION' | 'OBSERVAR' | 'DEVOLVER_BORRADOR' | 'APROBAR_REVISION_LAB',
  ) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const claveHeader = req.get('Idempotency-Key') ?? req.get('x-idempotency-key') ?? null;
      const resultado = await service.obtenerInformesService().cambiarEstadoRevisionInforme(
        pool,
        actor,
        idParam,
        accion,
        req.body,
        claveHeader,
      );
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json({ ok: true, ...resultado, documento, memorando: documento });
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/informe/enviar-revision', (req, res, next) =>
    ejecutarAccionRevisionInforme(req, res, next, 'ENVIAR_REVISION'),
  );
  router.post('/:id/informe/observar', (req, res, next) =>
    ejecutarAccionRevisionInforme(req, res, next, 'OBSERVAR'),
  );
  router.post('/:id/informe/devolver-borrador', (req, res, next) =>
    ejecutarAccionRevisionInforme(req, res, next, 'DEVOLVER_BORRADOR'),
  );
  router.post('/:id/informe/aprobar-revision-lab', (req, res, next) =>
    ejecutarAccionRevisionInforme(req, res, next, 'APROBAR_REVISION_LAB'),
  );

  /**
   * GET /:id/pdf — Descarga o previsualiza el PDF provisional/congelado con SHA-256 verificado.
   */
  router.get('/:id/pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const pdfBuffer = await service.generarVistaPreviaPdf(pool, actor, idParam);
      const sha256Pdf = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
      const esDescarga = req.query.descargar === '1' || req.query.descargar === 'true';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${esDescarga ? 'attachment' : 'inline'}; filename="documento-${idParam.slice(0, 8)}.pdf"`,
      );
      res.setHeader('Content-Length', pdfBuffer.length);
      res.setHeader('X-Content-SHA256', sha256Pdf);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdfBuffer);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /:id/vista-previa-pdf — Alias directo de vista previa A4.
   */
  router.get('/:id/vista-previa-pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(req.params.id, 'id');
      const pdfBuffer = await service.generarVistaPreviaPdf(pool, actor, idParam);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="documento-${idParam.slice(0, 8)}.pdf"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdfBuffer);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /:id — Consulta documento por ID directo (evita rutas reservadas del subrouter).
   */
  router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const idRaw = String(req.params.id ?? '');
      if (RUTAS_RESERVADAS.has(idRaw)) {
        next();
        return;
      }
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const idParam = validarUuidParam(idRaw, 'id');
      const documento = await service.obtenerBorradorPorId(pool, actor, idParam);
      res.status(200).json(documento);
    } catch (error) {
      next(error);
    }
  });

  // Reutilizar íntegramente capacidades, recibidos, firma DNIe, emisión, entrega y acuse de Memorandos
  router.use(crearRouterMemorandos(pool, s3ClientOrOptions));

  return router;
}
