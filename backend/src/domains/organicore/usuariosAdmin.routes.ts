
import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { extraerTokenBearer, verificarTokenAcceso } from "../../core/auth/jwt.service.js";
import { AppError, ForbiddenError, UnauthorizedError } from "../../shared/domain/errors/index.js";
import { setUsuarioId } from "../../shared/request-context/request-context.js";
import {
  obtenerAutorizacionCuenta,
  verificarSesionYCuentaActiva,
} from "../../core/auth/auth.guard.js";
import { esModeloIdentidadActivado } from "../../config/identidad.config.js";

import { crearUsuariosAdminService } from "./usuariosAdmin.service.js";
import { crearUsuariosAdminController } from "./usuariosAdmin.controller.js";

/** ADMIN_USUARIOS/GLOBAL del catálogo original; el JWT identifica la cuenta y contexto activo. */
export function exigirAdministracionUsuarios(pool: Pool): RequestHandler {
  return async (req, _res, next) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError();
    const claims = verificarTokenAcceso(token);
    const { sub, ctx, sid, tv, roles } = claims;
    if (!z.string().uuid().safeParse(sub).success) throw new UnauthorizedError();

    if ((ctx && ctx === sub) || (Array.isArray(roles) && roles.includes('PERSONAL'))) {
      throw new AppError({
        status: 403,
        code: 'CONTEXTO_PERSONAL_NO_HABILITADO',
        message: 'El contexto PERSONAL corresponde a trámites propios y no habilita administración de usuarios.',
      });
    }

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
      const autorizacion = await obtenerAutorizacionCuenta(pool, sub, ctx, sid, tv);
      if (!autorizacion) throw new ForbiddenError({ message: 'Cuenta institucional inactiva o no autorizada.' });
      if (autorizacion.versionToken !== null && autorizacion.versionToken !== undefined && !sid) {
        throw new ForbiddenError({ message: 'Sesión administrativa requerida.' });
      }
      if (autorizacion.contextoRevocado) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_REVOKED',
          message: 'El contexto activo ha sido revocado. Debe seleccionar un contexto vigente.',
        });
      }
      if (autorizacion.requiereSeleccionContexto || autorizacion.roles.includes('PERSONAL')) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_SELECTION_REQUIRED',
          message: 'Debe seleccionar un contexto institucional vigente para administrar usuarios.',
        });
      }

      const tienePermisoAdmin = autorizacion.permisos.some(
        (p) => p.codigo === 'ADMIN_USUARIOS' && p.ambito === 'GLOBAL',
      ) || autorizacion.roles.includes('ADMINISTRADOR');

      if (!tienePermisoAdmin) throw new ForbiddenError();
    } else {
      if (sid) {
        const sesRes = await pool.query<{ revocado_en: Date | null; expira_en?: Date | null }>(
          `SELECT revocado_en, expira_en FROM sigd_auth.sesion_usuario WHERE id_sesion = $1::uuid AND id_usuario = $2::uuid LIMIT 1`,
          [sid, sub],
        );
        const sesFila = sesRes.rows[0];
        if (!sesFila || sesFila.revocado_en !== null || (sesFila.expira_en && new Date(sesFila.expira_en) <= new Date())) {
          throw new ForbiddenError({ message: 'Sesión revocada, vencida o inexistente.' });
        }
      }
      if (esModeloIdentidadActivado()) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_SELECTION_REQUIRED',
          message: 'Debe seleccionar un contexto operativo vigente para administrar usuarios.',
        });
      }
      const acceso = await pool.query<{ autorizado: boolean; token_version?: string | number | null }>(`
        SELECT EXISTS (
          SELECT 1 FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
          JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
          JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
          JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
          WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
            AND p.codigo = 'ADMIN_USUARIOS' AND p.ambito = 'GLOBAL'
            AND ur.area_id IS NULL
        ) AS autorizado,
        (SELECT to_jsonb(cu2)->>'token_version' FROM sigd_auth.cuenta_usuario cu2 WHERE cu2.id_usuario = $1::uuid AND cu2.activo = TRUE) AS token_version`, [sub]);
      if (acceso.rows.length !== 1 || acceso.rows[0].autorizado !== true) throw new ForbiddenError();
      if (acceso.rows[0].token_version !== undefined && acceso.rows[0].token_version !== null) {
        if (!sid || typeof tv !== 'number' || !Number.isInteger(tv) || Number(acceso.rows[0].token_version) !== tv) {
          throw new ForbiddenError({ message: 'Token administrativo revocado por versión o sesión ausente.' });
        }
      }
    }

    setUsuarioId(sub);
    (req as any).usuarioId = sub;
    next();
  };
}

/**
 * Middleware dedicado para identidad institucional y validación de vínculos (Bloque D).
 * Separa estrictamente la autoridad técnica (ADMIN_USUARIOS) de la autoridad institucional
 * que aprueba/cesa vínculos (IDENTIDAD_VINCULO_VALIDAR), sin auto-conceder permisos cruzados.
 */
export function exigirAutoridadIdentidadVinculo(
  pool: Pool,
  modo: 'GESTION_O_LECTURA' | 'VALIDACION_AUTORIZADA',
): RequestHandler {
  return async (req, _res, next) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError();
    const claims = verificarTokenAcceso(token);
    const { sub, ctx, sid, tv } = claims;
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
      const autorizacion = await obtenerAutorizacionCuenta(pool, sub, ctx, sid, tv);
      if (!autorizacion) throw new ForbiddenError({ message: 'Cuenta institucional inactiva o no autorizada.' });
      if (autorizacion.versionToken !== null && autorizacion.versionToken !== undefined && !sid) {
        throw new ForbiddenError({ message: 'Sesión administrativa requerida.' });
      }
      if (autorizacion.contextoRevocado) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_REVOKED',
          message: 'El contexto activo ha sido revocado. Debe seleccionar un contexto vigente.',
        });
      }
      if (autorizacion.requiereSeleccionContexto) {
        throw new AppError({
          status: 403,
          code: 'CONTEXT_SELECTION_REQUIRED',
          message: 'Debe seleccionar un contexto institucional vigente para operar.',
        });
      }

      const tieneValidacion = autorizacion.permisos.some((p) => p.codigo === 'IDENTIDAD_VINCULO_VALIDAR');
      const tieneAdminUsuarios =
        autorizacion.permisos.some((p) => p.codigo === 'ADMIN_USUARIOS' && p.ambito === 'GLOBAL') ||
        autorizacion.roles.includes('ADMINISTRADOR');

      if (modo === 'VALIDACION_AUTORIZADA') {
        if (!tieneValidacion) {
          throw new AppError({
            status: 403,
            code: 'AUTORIDAD_VALIDACION_NO_CONFIGURADA',
            message: 'Operación reservada a la autoridad institucional con facultad IDENTIDAD_VINCULO_VALIDAR.',
            detail: 'ADMIN_USUARIOS no otorga automáticamente la autoridad de validación de vínculos institucionales.',
          });
        }
      } else if (!tieneValidacion && !tieneAdminUsuarios) {
        throw new ForbiddenError();
      }
    } else {
      await verificarSesionYCuentaActiva(pool, claims, { status: 403 });
      const codigosPermitidos = modo === 'VALIDACION_AUTORIZADA'
        ? ['IDENTIDAD_VINCULO_VALIDAR']
        : ['IDENTIDAD_VINCULO_VALIDAR', 'ADMIN_USUARIOS'];
      const acceso = await pool.query<{ autorizado: boolean }>(`
        SELECT (
          EXISTS (
            SELECT 1 FROM sigd_auth.cuenta_usuario cu
            JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
            JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
            JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
            WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
              AND ur.vigente_desde <= now()
              AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
              AND p.codigo = ANY($2::text[])
              AND (p.codigo <> 'ADMIN_USUARIOS' OR (p.ambito = 'GLOBAL' AND ur.area_id IS NULL))
          )
          OR EXISTS (
            SELECT 1 FROM sigd_auth.cuenta_usuario cu
            JOIN sigd_org.usuario_capacidad uc ON uc.id_usuario = cu.id_usuario
            JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad AND cs.vigente = TRUE
            JOIN sigd_org.capacidad_permiso cp ON cp.id_capacidad = cs.id_capacidad
            JOIN sigd_org.permiso_sistema p ON p.permiso_id = cp.permiso_id
            WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
              AND uc.activo = TRUE
              AND uc.vigente_desde <= now()
              AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
              AND p.codigo = ANY($2::text[])
              AND p.codigo <> 'ADMIN_USUARIOS'
          )
        ) AS autorizado`, [sub, codigosPermitidos]);
      if (acceso.rows.length !== 1 || acceso.rows[0].autorizado !== true) {
        if (modo === 'VALIDACION_AUTORIZADA') {
          throw new AppError({
            status: 403,
            code: 'AUTORIDAD_VALIDACION_NO_CONFIGURADA',
            message: 'Operación reservada a la autoridad institucional con facultad IDENTIDAD_VINCULO_VALIDAR.',
          });
        }
        throw new ForbiddenError();
      }
    }

    setUsuarioId(sub);
    (req as any).usuarioId = sub;
    next();
  };
}

/**
 * OrganiCore - Rutas de administración de usuarios
 * Responsable: Leonardo
 * Rama: B_LEONARDO
 *
 * Endpoints:
 * GET  /api/v1/admin/usuarios
 * POST /api/v1/admin/usuarios
 * PUT  /api/v1/admin/usuarios/:id
 */

export function crearUsuariosAdminRouter(pool: Pool): Router {
  const router = Router();
  const guardAdminUsuarios = exigirAdministracionUsuarios(pool);
  const guardVinculosGestion = exigirAutoridadIdentidadVinculo(pool, 'GESTION_O_LECTURA');
  const guardVinculosValidacion = exigirAutoridadIdentidadVinculo(pool, 'VALIDACION_AUTORIZADA');

  const service = crearUsuariosAdminService(pool);

  const controller = crearUsuariosAdminController(service, pool);

  /** R2.1 + Bloque D — Identidad Institucional y Vínculos Validados (separado de ADMIN_USUARIOS para validar/cesar) */
  router.post("/personas-vinculos", guardVinculosGestion, controller.registrarPersonaConVinculo);
  router.get("/personas/:id/vinculos", guardVinculosGestion, controller.obtenerIdentidadPersona);
  router.post("/personas/:id/vinculos", guardVinculosGestion, controller.registrarVinculoPersona);
  router.post("/personas/:id/vinculos/:vinculoId/evidencia", guardVinculosGestion, controller.verificarEvidenciaPersona);
  router.post("/personas/:id/vinculos/:vinculoId/validar", guardVinculosValidacion, controller.validarVinculoPersona);
  router.post("/personas/:id/vinculos/:vinculoId/estado", guardVinculosValidacion, controller.cambiarEstadoVinculoPersona);

  router.get("/:id/vinculos", guardVinculosGestion, controller.obtenerIdentidadInstitucional);
  router.post("/:id/vinculos", guardVinculosGestion, controller.registrarVinculo);
  router.post("/:id/vinculos/:vinculoId/evidencia", guardVinculosGestion, controller.verificarEvidencia);
  router.post("/:id/vinculos/:vinculoId/validar", guardVinculosValidacion, controller.validarVinculo);
  router.post("/:id/vinculos/:vinculoId/estado", guardVinculosValidacion, controller.cambiarEstadoVinculo);

  /**
   * Directorio institucional paginado (requiere ADMIN_USUARIOS/GLOBAL).
   */
  router.get(
    "/",
    guardAdminUsuarios,
    controller.listarUsuarios,
  );

  /**
   * Alta de usuario institucional.
   */
  router.post(
    "/",
    guardAdminUsuarios,
    controller.crearUsuario,
  );

  router.get("/:id", guardAdminUsuarios, controller.consultarUsuario);

  /**
   * Actualización de usuario institucional.
   */
  router.put(
    "/:id",
    guardAdminUsuarios,
    controller.actualizarUsuario,
  );

  router.post("/:id/restablecer-credenciales", guardAdminUsuarios, controller.restablecerCredenciales);

  /** Asignación posterior de rol institucional */
  router.post("/:id/roles", guardAdminUsuarios, controller.asignarRol);

  /** Revocación de asignación de rol institucional */
  router.delete("/:id/roles/:usuarioRolId", guardAdminUsuarios, controller.revocarRol);

  /** Asignación de capacidad operativa de área */
  router.post("/:id/capacidades", guardAdminUsuarios, controller.asignarCapacidad);

  /** Revocación de capacidad operativa de área */
  router.delete("/:id/capacidades/:usuarioCapacidadId", guardAdminUsuarios, controller.revocarCapacidad);

  /**
   * Regla institucional permanente: ningún usuario puede eliminarse físicamente del SIGD.
   * Únicamente se puede desactivar su cuenta mediante PUT /:id con estado: 'INACTIVO'.
   */
  router.delete("/:id", guardAdminUsuarios, (_req, _res) => {
    throw new AppError({
      status: 405,
      code: "METHOD_NOT_ALLOWED",
      message: "Eliminación física de usuarios no permitida.",
      detail: "Regla institucional permanente: ningún usuario puede eliminarse físicamente del SIGD. Únicamente se puede desactivar su cuenta institucional mediante PUT /api/v1/admin/usuarios/:id con estado INACTIVO.",
    });
  });

  return router;
}
