/**
 * Rutas de administración de OrganiCore bajo `/api/v1/admin`.
 *
 * Mapea los endpoints canónicos del plan maestro (§7.4.3, asignados a B_HECTOR):
 *   #47  GET  /api/v1/admin/tablas-maestras
 *   #48  GET  /api/v1/admin/calendario-laboral
 *   #49  POST /api/v1/admin/calendario-laboral/feriado-excepcional
 *
 * Y los endpoints institucionales de versionado y auditoría TUPA (Parte 4):
 *   GET  /api/v1/admin/tupa/versiones
 *   GET  /api/v1/admin/tupa/versiones/:codigoVersion/tramites
 *   GET  /api/v1/admin/tupa/auditoria
 */

import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { CalendarioService } from './calendario.service.js';
import { TablasMaestrasService } from './tablasMaestras.service.js';
import { TupaVersionadoService } from './tupaVersionado.service.js';
import { ProgramasEstudioService } from './programasEstudio.service.js';
import {
  AsignacionesResponsabilidadesService,
  cerrarEncargaturaUnidadSchema,
  cerrarResponsableSchema,
  crearAsignacionSchema,
  crearEncargaturaUnidadSchema,
  designarResponsableSchema,
  finalizarAsignacionSchema,
} from './asignacionesResponsabilidades.service.js';
import { MatrizFacultadesService } from './matrizFacultades.service.js';
import { AutoridadesDelegacionesService } from './autoridadesDelegaciones.service.js';
import { diagnosticarRequisitosActivacionIdentidad } from '../../core/auth/vigenciaInstitucional.service.js';
import {
  evaluarSolicitudAutoridadInicial,
  resolverTiposVinculoCompetentesActor,
} from '../identicore/identidadInstitucional.service.js';
import { exigirAdministracionUsuarios, exigirAutoridadIdentidadVinculo } from './usuariosAdmin.routes.js';
import { getRequestContext, setUsuarioId } from '../../shared/request-context/request-context.js';
import { extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { ForbiddenError, UnauthorizedError, AppError } from '../../shared/domain/errors/index.js';
import { obtenerAutorizacionCuenta } from '../../core/auth/auth.guard.js';
import {
  listarCalendario,
  listarTablasMaestras,
  registrarFeriadoExcepcional,
  type DependenciasController,
} from './adminMaestras.controller.js';

/**
 * Middleware de autorización RBAC institucional para administración y publicación del TUPA.
 * Autoriza expresamente a cuentas con rol ADMINISTRADOR o SUPER_ADMIN, o permiso global ADMIN_USUARIOS.
 */
export function exigirAdministradorTupa(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError();
    let claims: any;
    try {
      claims = verificarTokenAcceso(token);
    } catch {
      throw new UnauthorizedError();
    }
    const sub = claims.sub;
    const ctx = claims.ctx;
    if (!z.string().uuid().safeParse(sub).success) throw new UnauthorizedError();

    const contextoHeader = req.get('x-contexto-id')?.trim() || null;
    if (contextoHeader && ctx && contextoHeader !== ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_HEADER_MISMATCH',
        message: 'El encabezado x-contexto-id no coincide con el contexto activo firmado.',
      });
    }
    if (contextoHeader && !ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_SELECTION_REQUIRED',
        message: 'Debe seleccionar un contexto mediante POST /api/v1/auth/seleccionar-contexto.',
      });
    }

    if (ctx) {
      const autorizacion = await obtenerAutorizacionCuenta(pool, sub, ctx, claims.sid ?? null, claims.tv ?? null);
      if (!autorizacion) {
        throw new ForbiddenError({ detail: 'Cuenta institucional inactiva o no autorizada.' });
      }
      if (autorizacion.versionToken !== null && autorizacion.versionToken !== undefined && !claims.sid) {
        throw new UnauthorizedError({ detail: 'Token administrativo sin sesión activa válida.' });
      }
      if (autorizacion.contextoRevocado) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_REVOKED',
          message: 'El contexto activo ha sido revocado. Debe seleccionar un contexto vigente.',
        });
      }
      const autorizado =
        autorizacion.roles.includes('ADMINISTRADOR') ||
        autorizacion.permisos.some((p) => p.codigo === 'ADMIN_USUARIOS' && p.ambito === 'GLOBAL' && p.areaId === null);
      if (!autorizado) {
        throw new ForbiddenError({
          detail: 'Acceso denegado: Se requiere el rol institucional ADMINISTRADOR o permiso global ADMIN_USUARIOS vigente para administrar y publicar versiones del TUPA.',
        });
      }
      setUsuarioId(sub);
      (req as any).usuario = { id: sub, roles: autorizacion.roles };
      return next();
    }

    // Verificación en PostgreSQL: cuenta institucional activa con rol ADMINISTRADOR o permiso global ADMIN_USUARIOS
    // No se confía exclusivamente en los claims afirmados por el cliente ni se admiten roles ficticios como SUPER_ADMIN
    if (claims.sid) {
      if (!z.string().uuid().safeParse(claims.sid).success) {
        throw new UnauthorizedError({ detail: 'Identificador de sesión inválido.' });
      }
      const sesRes = await pool.query<{ revocado_en: Date | string | null; expira_en?: Date | string | null }>(
        `SELECT revocado_en, expira_en FROM sigd_auth.sesion_usuario WHERE id_sesion = $1::uuid AND id_usuario = $2::uuid LIMIT 1`,
        [claims.sid, sub],
      );
      const sesFila = sesRes.rows[0];
      if (!sesFila || sesFila.revocado_en !== null || (sesFila.expira_en && new Date(sesFila.expira_en) <= new Date())) {
        throw new ForbiddenError({ detail: 'Sesión administrativa revocada, expirada o inexistente.' });
      }
    }

    let accesoAutorizado = false;
    let tokenVersionDb: string | number | null | undefined;
    try {
      const acceso = await pool.query<{ autorizado: boolean; token_version?: string | number | null }>(`
        SELECT EXISTS (
          SELECT 1 FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
          JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
          LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
          LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
          WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
            AND (
              r.codigo = 'ADMINISTRADOR'
              OR (p.codigo = 'ADMIN_USUARIOS' AND p.ambito = 'GLOBAL' AND ur.area_id IS NULL)
            )
        ) AS autorizado,
        (SELECT to_jsonb(cu2)->>'token_version' FROM sigd_auth.cuenta_usuario cu2 WHERE cu2.id_usuario = $1::uuid AND cu2.activo = TRUE LIMIT 1) AS token_version`, [sub]);

      accesoAutorizado = acceso.rows[0]?.autorizado === true;
      tokenVersionDb = acceso.rows[0]?.token_version;
    } catch {
      // Si la consulta a BD falla (e.g. contingencia), denegar fail-closed
    }

    if (accesoAutorizado) {
      if (tokenVersionDb !== undefined && tokenVersionDb !== null) {
        if (
          !claims.sid ||
          !z.string().uuid().safeParse(claims.sid).success ||
          typeof claims.tv !== 'number' ||
          !Number.isInteger(claims.tv) ||
          Number(tokenVersionDb) !== claims.tv
        ) {
          throw new ForbiddenError({ detail: 'Token administrativo revocado o sin versión/sesión vigente.' });
        }
      }
      setUsuarioId(sub);
      (req as any).usuario = { id: sub, roles: ['ADMINISTRADOR'] };
      return next();
    }

    throw new ForbiddenError({
      detail: 'Acceso denegado: Se requiere el rol institucional ADMINISTRADOR o permiso global ADMIN_USUARIOS vigente para administrar y publicar versiones del TUPA.',
    });
  };
}

export function crearRouterAdminMaestras(pool: Pool): Router {
  const router = Router();
  const deps: DependenciasController = {
    calendario: new CalendarioService(pool),
    tablasMaestras: new TablasMaestrasService(pool),
  };
  const tupaVersionado = new TupaVersionadoService(pool);
  const programasEstudio = new ProgramasEstudioService(pool);

  router.get('/tablas-maestras', exigirAdministracionUsuarios(pool), listarTablasMaestras(deps));
  router.get('/calendario-laboral', exigirAdministracionUsuarios(pool), listarCalendario(deps));
  router.post('/calendario-laboral/feriado-excepcional', exigirAdministracionUsuarios(pool), registrarFeriadoExcepcional(deps));

  // Catálogo normalizado de Programas de Estudio y Denominaciones Históricas
  router.get('/programas-estudio', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id;
      const soloVigentes = req.query.solo_vigentes === 'true';
      const data = await programasEstudio.listarProgramas(String(usuarioId ?? ''), soloVigentes);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/programas-estudio', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id;
      const creado = await programasEstudio.crearPrograma(String(usuarioId ?? ''), req.body);
      deps.tablasMaestras.invalidarCache();
      res.status(201).json({ data: creado });
    } catch (error) {
      next(error);
    }
  });

  router.put('/programas-estudio/:id', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'ID de programa inválido.' });
        return;
      }
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id;
      const actualizado = await programasEstudio.actualizarPrograma(String(usuarioId ?? ''), id, req.body);
      deps.tablasMaestras.invalidarCache();
      res.json({ data: actualizado });
    } catch (error) {
      next(error);
    }
  });

  router.post('/programas-estudio/:id/denominaciones-historicas', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'ID de programa inválido.' });
        return;
      }
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id;
      const actualizado = await programasEstudio.agregarDenominacionHistorica(String(usuarioId ?? ''), id, req.body);
      deps.tablasMaestras.invalidarCache();
      res.json({ data: actualizado });
    } catch (error) {
      next(error);
    }
  });

  router.put('/programas-estudio/:id/coordinacion', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'ID de programa inválido.' });
        return;
      }
      const { areaId } = z.object({ areaId: z.string().uuid().nullable() }).parse(req.body ?? {});
      const usuarioId = (req as any).usuarioId ?? getRequestContext()?.usuario_id;
      const actualizado = await programasEstudio.vincularCoordinacion(String(usuarioId ?? ''), id, areaId);
      deps.tablasMaestras.invalidarCache();
      res.json({ data: actualizado });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/programas-estudio/:id', exigirAdministracionUsuarios(pool), (_req, _res) => {
    throw new AppError({
      status: 405,
      code: 'METHOD_NOT_ALLOWED',
      message: 'No se permite eliminar físicamente programas de estudio.',
      detail: 'Conserve las referencias históricas utilizando la actualización de vigencia (vigente = false).',
    });
  });

  // Endpoints canónicos de gestión de versiones y auditoría TUPA (Administración institucional)
  // 1. Listar versiones (Incluye BORRADOR / HISTORICO; restringido a ADMINISTRADOR / ADMIN_USUARIOS GLOBAL)
  router.get('/tupa/versiones', exigirAdministradorTupa(pool), async (_req, res, next) => {
    try {
      const versiones = await tupaVersionado.listarVersiones();
      res.json({ data: versiones });
    } catch (error) {
      next(error);
    }
  });

  // 2. Obtener trámites de una versión específica (Incluye borradores y metadatos internos)
  router.get('/tupa/versiones/:codigoVersion/tramites', exigirAdministradorTupa(pool), async (req, res, next) => {
    try {
      const codigoVersion = Array.isArray(req.params.codigoVersion) ? req.params.codigoVersion[0] : req.params.codigoVersion;
      const tramites = await tupaVersionado.obtenerTramitesPorVersion(codigoVersion);
      res.json({ data: tramites });
    } catch (error) {
      next(error);
    }
  });

  // 3. Auditoría de expedientes TUPA
  router.get('/tupa/auditoria', exigirAdministradorTupa(pool), async (_req, res, next) => {
    try {
      const auditoria = await tupaVersionado.auditarExpedientes();
      res.json({ data: auditoria });
    } catch (error) {
      next(error);
    }
  });

  // 4. Crear nuevo borrador TUPA (Requiere ADMINISTRADOR o SUPER_ADMIN)
  router.post('/tupa/versiones', exigirAdministradorTupa(pool), async (req, res, next) => {
    try {
      const { codigoVersion, denominacion, observaciones } = req.body ?? {};
      const usuarioId = getRequestContext()?.usuario_id || (req as any).usuario?.id;
      const nuevoBorrador = await tupaVersionado.crearBorrador({
        codigoVersion,
        denominacion,
        observaciones,
        usuarioId,
      });
      res.status(201).json({ data: nuevoBorrador });
    } catch (error: any) {
      if (error.message?.startsWith('SIGD-TUPA-')) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // 5. Editar borrador TUPA (Requiere ADMINISTRADOR o SUPER_ADMIN)
  router.put('/tupa/versiones/:codigoVersion', exigirAdministradorTupa(pool), async (req, res, next) => {
    try {
      const codigoVersion = Array.isArray(req.params.codigoVersion) ? req.params.codigoVersion[0] : req.params.codigoVersion;
      const { denominacion, observaciones } = req.body ?? {};
      const usuarioId = getRequestContext()?.usuario_id || (req as any).usuario?.id;
      const versionActualizada = await tupaVersionado.editarBorrador({
        codigoVersion,
        denominacion,
        observaciones,
        usuarioId,
      });
      res.json({ data: versionActualizada });
    } catch (error: any) {
      if (error.message?.startsWith('SIGD-TUPA-')) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // 6. Configurar requisitos documentales de un trámite en versión BORRADOR (Requiere ADMINISTRADOR o SUPER_ADMIN)
  router.put('/tupa/versiones/:codigoVersion/tramites/:codigo/requisitos', exigirAdministradorTupa(pool), async (req, res, next) => {
    try {
      const codigoVersion = Array.isArray(req.params.codigoVersion) ? req.params.codigoVersion[0] : req.params.codigoVersion;
      const codigoTramite = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      const { requisitos } = req.body ?? {};
      const usuarioId = getRequestContext()?.usuario_id || (req as any).usuario?.id;
      const resultado = await tupaVersionado.configurarRequisitosTramite({
        codigoVersion,
        codigoTramite,
        requisitos,
        usuarioId,
      });
      res.json({ data: resultado });
    } catch (error: any) {
      if (error.message?.startsWith('SIGD-TUPA-')) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // 7. Configurar unidades responsables de un trámite en versión BORRADOR (Requiere ADMINISTRADOR o SUPER_ADMIN)
  router.put('/tupa/versiones/:codigoVersion/tramites/:codigo/unidades', exigirAdministradorTupa(pool), async (req, res, next) => {
    try {
      const codigoVersion = Array.isArray(req.params.codigoVersion) ? req.params.codigoVersion[0] : req.params.codigoVersion;
      const codigoTramite = Array.isArray(req.params.codigo) ? req.params.codigo[0] : req.params.codigo;
      const { unidadResponsable, autoridadResolutiva } = req.body ?? {};
      const usuarioId = getRequestContext()?.usuario_id || (req as any).usuario?.id;
      const resultado = await tupaVersionado.configurarUnidadesTramite({
        codigoVersion,
        codigoTramite,
        unidadResponsable,
        autoridadResolutiva,
        usuarioId,
      });
      res.json({ data: resultado });
    } catch (error: any) {
      if (error.message?.startsWith('SIGD-TUPA-')) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // 8. Publicar versión oficial vigente (Requiere ADMINISTRADOR o SUPER_ADMIN)
  router.post('/tupa/versiones/:codigoVersion/publicar', exigirAdministradorTupa(pool), async (req, res, next) => {
    try {
      const { resolucionAprobacion, fechaAprobacion } = req.body ?? {};
      const codigoVersion = Array.isArray(req.params.codigoVersion) ? req.params.codigoVersion[0] : req.params.codigoVersion;
      const token = extraerTokenBearer(req.get('authorization'));
      let tokenSub: string | undefined;
      if (token) {
        try {
          tokenSub = verificarTokenAcceso(token)?.sub;
        } catch {
          tokenSub = undefined;
        }
      }
      const usuarioId = getRequestContext()?.usuario_id || tokenSub || (req as any).usuario?.id;
      const resultado = await tupaVersionado.publicarVersion({
        codigoVersion,
        resolucionAprobacion,
        fechaAprobacion,
        usuarioId,
      });
      res.json({ data: resultado });
    } catch (error: any) {
      if (error.message?.startsWith('SIGD-TUPA-PUBLICACION-INVALIDA') || error.message?.startsWith('SIGD-TUPA-VERSION-NO-ENCONTRADA') || error.message?.startsWith('SIGD-TUPA-')) {
        res.status(400).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  // Endpoints de Asignaciones Institucionales (Bloque A), Responsables Formales (Bloque B) y Encargaturas (Bloque C)
  const asignacionesService = new AsignacionesResponsabilidadesService(pool);

  const resolverActorAdmin = (req: any): string => {
    const token = extraerTokenBearer(req.get?.('authorization'));
    let tokenSub: string | undefined;
    if (token) {
      try {
        tokenSub = verificarTokenAcceso(token)?.sub;
      } catch {
        tokenSub = undefined;
      }
    }
    const actor = getRequestContext()?.usuario_id || req.usuarioId || tokenSub || req.usuario?.id;
    if (!actor || !z.string().uuid().safeParse(actor).success) {
      throw new UnauthorizedError();
    }
    return actor;
  };

  router.get('/asignaciones/catalogos', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const data = await asignacionesService.obtenerCatalogosOperativos(actor);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/asignaciones', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const areaId = typeof req.query.areaId === 'string' && z.string().uuid().safeParse(req.query.areaId).success ? req.query.areaId : undefined;
      const usuarioId = typeof req.query.usuarioId === 'string' && z.string().uuid().safeParse(req.query.usuarioId).success ? req.query.usuarioId : undefined;
      const estadoRaw = typeof req.query.estado === 'string' ? req.query.estado.toUpperCase() : 'TODAS';
      const estado = (['TODAS', 'VIGENTES', 'PROGRAMADAS', 'FINALIZADAS'] as const).includes(estadoRaw as any)
        ? (estadoRaw as 'TODAS' | 'VIGENTES' | 'PROGRAMADAS' | 'FINALIZADAS')
        : 'TODAS';
      const data = await asignacionesService.listarAsignaciones(actor, { areaId, usuarioId, estado });
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/asignaciones', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const payload = crearAsignacionSchema.parse(req.body ?? {});
      const data = await asignacionesService.crearAsignacion(actor, payload);
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/asignaciones/:id/finalizar', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const id = z.string().uuid().parse(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
      const payload = finalizarAsignacionSchema.parse(req.body ?? {});
      const data = await asignacionesService.finalizarAsignacion(actor, id, payload);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/responsables-unidad', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const areaId = typeof req.query.areaId === 'string' && z.string().uuid().safeParse(req.query.areaId).success ? req.query.areaId : undefined;
      const incluirHistorial = req.query.incluirHistorial !== 'false';
      const data = await asignacionesService.listarResponsables(actor, { areaId, incluirHistorial });
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/responsables-unidad', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const payload = designarResponsableSchema.parse(req.body ?? {});
      const data = await asignacionesService.designarResponsable(actor, payload);
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/responsables-unidad/:id/cerrar', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const id = z.string().uuid().parse(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
      const payload = cerrarResponsableSchema.parse(req.body ?? {});
      const data = await asignacionesService.cerrarResponsable(actor, id, payload);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/encargaturas-unidad', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const areaId = typeof req.query.areaId === 'string' && z.string().uuid().safeParse(req.query.areaId).success ? req.query.areaId : undefined;
      const incluirHistorial = req.query.incluirHistorial !== 'false';
      const data = await asignacionesService.listarEncargaturas(actor, { areaId, incluirHistorial });
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/encargaturas-unidad', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const payload = crearEncargaturaUnidadSchema.parse(req.body ?? {});
      const data = await asignacionesService.crearEncargatura(actor, payload);
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/encargaturas-unidad/:id/cerrar', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const id = z.string().uuid().parse(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
      const payload = cerrarEncargaturaUnidadSchema.parse(req.body ?? {});
      const data = await asignacionesService.cerrarEncargatura(actor, id, payload);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  // Bloque E: Matriz de Cargos, Roles, Permisos y Facultades (Propuesta vs Autorización Efectiva)
  const matrizService = new MatrizFacultadesService(pool);
  router.get('/matriz-facultades', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const data = await matrizService.obtenerMatrizCargosFacultades(actor);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  // Bloque F: Diagnóstico de requisitos previos para activación de identidad (solo lectura, no activa M41)
  router.get('/identidad-activacion/requisitos', exigirAdministracionUsuarios(pool), async (_req, res, next) => {
    try {
      const data = await diagnosticarRequisitosActivacionIdentidad(pool);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  // Bloque H3: Evaluación de precondiciones para designación de autoridad inicial (sin autoconcesión ni alta efectiva)
  router.post('/identidad-activacion/autoridad-inicial/evaluar', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actorId = resolverActorAdmin(req);
      const body = z.object({
        candidatoUsuarioId: z.string().uuid(),
        rolDestinoId: z.string().uuid(),
        documentoAutorizacion: z.string().trim().min(5).max(160),
        autoridadOtorganteId: z.string().uuid(),
      }).parse(req.body ?? {});
      const data = await evaluarSolicitudAutoridadInicial(pool, { actorId, ...body });
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  // IMP-03A: Bandeja acotada de vínculos pendientes para autoridad validadora (mismas restricciones de competencia, institución y no-autovalidación)
  router.get('/vinculos/pendientes', exigirAutoridadIdentidadVinculo(pool, 'VALIDACION_AUTORIZADA'), async (req, res, next) => {
    try {
      const token = extraerTokenBearer(req.get('authorization'));
      if (!token) throw new UnauthorizedError();
      const claims = verificarTokenAcceso(token);
      const autorizacion = await obtenerAutorizacionCuenta(pool, claims.sub, claims.ctx, claims.sid, claims.tv);
      const competencia = await resolverTiposVinculoCompetentesActor(pool, autorizacion);
      if (!competencia.permitido || competencia.tiposPermitidos.length === 0) {
        throw new AppError({
          status: 403,
          code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
          message: 'El contexto actual no posee competencia territorial/temática para consultar vínculos pendientes.',
        });
      }
      const actorInfo = await pool.query<{ id_persona: string | null; institucion_id: string | null }>(
        `SELECT cu.id_persona::text AS id_persona,
                (SELECT ui.institucion_id::text FROM sigd_auth.usuario_institucion ui
                  WHERE ui.id_usuario = cu.id_usuario AND ui.activo = TRUE ORDER BY ui.creado_en ASC LIMIT 1) AS institucion_id
           FROM sigd_auth.cuenta_usuario cu
          WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE LIMIT 1`,
        [claims.sub],
      );
      const idPersonaActor = actorInfo.rows[0]?.id_persona ?? null;
      const institucionActor = actorInfo.rows[0]?.institucion_id ?? null;
      const estadoFiltro =
        req.query.estado === 'ACTIVO'
          ? 'ACTIVO'
          : req.query.estado === 'SUSPENDIDO'
            ? 'SUSPENDIDO'
            : 'PENDIENTE_VALIDACION';
      const filas = await pool.query(
        `SELECT vi.vinculo_id::text AS "vinculoId",
                vi.id_persona::text AS "idPersona",
                cu.id_usuario::text AS "idUsuario",
                COALESCE(pn.nombre_completo, cu.usuario) AS "nombreCompleto",
                cu.usuario,
                vi.tipo_vinculo AS "tipoVinculo",
                vi.estado,
                vi.programa_codigo AS "programaCodigo",
                vi.fecha_fin AS "fechaFin",
                to_jsonb(vi)->>'modalidad_practica' AS "modalidadPractica",
                to_jsonb(vi)->>'area_receptora_id' AS "areaReceptoraId",
                ar.nombre AS "areaReceptoraNombre",
                to_jsonb(vi)->>'supervisor_id' AS "supervisorId",
                COALESCE(pns.nombre_completo, cus.usuario) AS "supervisorNombre",
                vi.evidencia_verificada AS "evidenciaVerificada",
                vi.evidencia_referencia AS "evidenciaReferencia",
                vi.creado_en AS "creadoEn"
           FROM sigd_auth.vinculo_institucional vi
           LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = vi.id_persona AND cu.activo = TRUE
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = vi.id_persona
           LEFT JOIN sigd_org.area ar ON ar.area_id = NULLIF(to_jsonb(vi)->>'area_receptora_id', '')::uuid
           LEFT JOIN sigd_auth.cuenta_usuario cus ON cus.id_usuario = NULLIF(to_jsonb(vi)->>'supervisor_id', '')::uuid
           LEFT JOIN sigd_auth.persona_natural pns ON pns.id_persona = cus.id_persona
          WHERE vi.estado = $4
            AND vi.tipo_vinculo = ANY($1::text[])
            AND (
              vi.tipo_vinculo <> 'PRACTICANTE_INTERNO'
              OR ($5::text IS NOT NULL AND (to_jsonb(vi)->>'modalidad_practica') = $5::text)
            )
            AND ($2::uuid IS NULL OR vi.institucion_id = $2::uuid)
            AND ($3::uuid IS NULL OR vi.id_persona <> $3::uuid)
          ORDER BY vi.creado_en DESC
          LIMIT 100`,
        [[...competencia.tiposPermitidos], institucionActor, idPersonaActor, estadoFiltro, competencia.modalidadPracticaPermitida],
      );
      res.json({
        data: filas.rows,
        competencia: {
          areaCodigo: competencia.areaCodigo,
          tiposPermitidos: competencia.tiposPermitidos,
          modalidadPracticaPermitida: competencia.modalidadPracticaPermitida,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // IMP-03B/D/E: Autoridades efectivas, Delegaciones de Facultades y Participantes Temporales
  const autoridadesService = new AutoridadesDelegacionesService(pool);

  router.get('/autoridades/facultades-efectivas/:usuarioId', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const usuarioId = z.string().uuid().parse(Array.isArray(req.params.usuarioId) ? req.params.usuarioId[0] : req.params.usuarioId);
      const contextoId = typeof req.query.contextoId === 'string' && z.string().uuid().safeParse(req.query.contextoId).success ? req.query.contextoId : undefined;
      const data = await autoridadesService.resolverFacultadesEfectivasUsuario(actor, usuarioId, new Date(), contextoId);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/delegaciones', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const data = await autoridadesService.listarDelegaciones(actor);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/delegaciones', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const data = await autoridadesService.crearDelegacion(actor, req.body ?? {});
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/delegaciones/:id/revocar', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const id = z.string().uuid().parse(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
      const data = await autoridadesService.revocarDelegacion(actor, id, req.body ?? {});
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get('/participantes-temporales', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const expedienteId = typeof req.query.expedienteId === 'string' && z.string().uuid().safeParse(req.query.expedienteId).success ? req.query.expedienteId : undefined;
      const usuarioId = typeof req.query.usuarioId === 'string' && z.string().uuid().safeParse(req.query.usuarioId).success ? req.query.usuarioId : undefined;
      const data = await autoridadesService.listarParticipantesTemporales(actor, { expedienteId, usuarioId });
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.post('/participantes-temporales', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const data = await autoridadesService.designarParticipanteTemporal(actor, req.body ?? {});
      res.status(201).json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/participantes-temporales/:id/revocar', exigirAdministracionUsuarios(pool), async (req, res, next) => {
    try {
      const actor = resolverActorAdmin(req);
      const id = z.string().uuid().parse(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
      const data = await autoridadesService.revocarParticipanteTemporal(actor, id, req.body ?? {});
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export default crearRouterAdminMaestras;
