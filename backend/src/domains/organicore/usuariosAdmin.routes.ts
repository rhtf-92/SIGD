import { Router, type Request, type Response, type NextFunction } from "express";
import type { Pool } from "pg";

import { crearUsuariosAdminService } from "./usuariosAdmin.service.js";
import { crearUsuariosAdminController } from "./usuariosAdmin.controller.js";
import { extraerTokenBearer, verificarTokenAcceso } from "../../core/auth/jwt.service.js";
import { validarEstadoSesionJwt } from "../../core/auth/session-revocation.guard.js";
import { UnauthorizedError, ForbiddenError } from "../../shared/domain/errors/index.js";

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

export const ROLES_ADMIN_USUARIOS_PERMITIDOS = ['ADMINISTRADOR', 'SUPERADMINISTRADOR'] as const;

/**
 * Middleware de guarda: autenticación y autorización para administración de usuarios (N-01).
 * Exige Bearer Token válido con rol institucional canónico ADMINISTRADOR o SUPERADMINISTRADOR.
 */
export function requireAdminUsuarios(req: Request, _res: Response, next: NextFunction): void {
  const token = extraerTokenBearer(req.get("authorization"));
  if (!token) {
    throw new UnauthorizedError({
      detail: "Debe autenticarse con Authorization: Bearer <jwt> para acceder a la administración de usuarios.",
    });
  }

  const claims = verificarTokenAcceso(token);

  const tieneRol = claims.roles.some((r) =>
    (ROLES_ADMIN_USUARIOS_PERMITIDOS as readonly string[]).includes(r.toUpperCase()),
  );

  if (!tieneRol) {
    throw new ForbiddenError({
      message: "Acceso denegado.",
      detail: "Se requiere rol institucional ADMINISTRADOR o SUPERADMINISTRADOR para gestionar usuarios.",
    });
  }

  if (claims.ctx === "PERSONAL") {
    throw new ForbiddenError({
      detail: "Se requiere contexto operativo institucional para administrar usuarios.",
    });
  }

  (req as any).user = claims;
  const pool = req.app?.locals?.__sigdPool;
  if (pool) {
    void validarEstadoSesionJwt(pool, claims, { exigirInstitucional: true })
      .then(() => next())
      .catch(next);
    return;
  }
  next();
}

export function crearUsuariosAdminRouter(pool: Pool): Router {
  const router = Router();

  const service = crearUsuariosAdminService(pool);

  const controller = crearUsuariosAdminController(service, pool);

  // Guarda estricta aplicada a todas las rutas de administración de usuarios
  router.use(requireAdminUsuarios);

  /**
   * Directorio institucional paginado.
   */
  router.get(
    "/",
    controller.listarUsuarios,
  );

  /**
   * Alta segura de usuario institucional (+ Nuevo usuario).
   */
  router.post(
    "/institucional",
    controller.crearUsuarioInstitucional,
  );

  /**
   * Alta de usuario institucional (contrato intermodular).
   */
  router.post(
    "/",
    controller.crearUsuario,
  );

  /**
   * Búsqueda de persona existente por documento antes de crear otra identidad.
   */
  router.get(
    "/buscar-persona",
    controller.buscarPersona,
  );

  /**
   * Ficha completa de identidad, condición, vínculos, habilitaciones, permisos efectivos y auditoría.
   */
  router.get(
    "/:id/privilegios",
    controller.obtenerPrivilegios,
  );

  /**
   * Otorgamiento opcional de habilitación institucional temporal/vigente.
   */
  router.post(
    "/:id/habilitaciones",
    controller.otorgarHabilitacion,
  );

  /**
   * Activar, suspender o revocar habilitación institucional sin destruir cuenta ni vínculo personal.
   */
  router.patch(
    "/:id/habilitaciones/:habilitacionId/estado",
    controller.cambiarEstadoHabilitacion,
  );

  /**
   * Suspender o reactivar la cuenta completa (operación separada, motivada y auditable).
   */
  router.patch(
    "/:id/estado-cuenta",
    controller.cambiarEstadoCuenta,
  );

  /**
   * Verificar vínculo institucional existente.
   */
  router.patch(
    "/:id/vinculos/:vinculoId/verificar",
    controller.verificarVinculo,
  );

  /**
   * Actualización de usuario institucional.
   */
  router.put(
    "/:id",
    controller.actualizarUsuario,
  );

  return router;
}
