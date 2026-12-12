import type {
  Request,
  Response,
  NextFunction,
} from "express";

import {
  listarUsuariosQuerySchema,
  crearUsuarioAdminSchema,
  actualizarUsuarioAdminSchema,
  restablecerCredencialesAdminSchema,
  usuarioIdParamSchema,
  asignarRolUsuarioSchema,
  revocarRolParamSchema,
  asignarCapacidadUsuarioSchema,
  revocarCapacidadParamSchema,
} from "./dto/usuarioAdmin.dto.js";
import { getRequestContext } from "../../shared/request-context/request-context.js";
import { UnauthorizedError } from "../../shared/domain/errors/index.js";
import {
  consultarIdentidadUsuarioAdmin,
  registrarVinculoPendiente,
  registrarPersonaConVinculoPendiente,
  verificarEvidenciaVinculo,
  validarVinculoInstitucional,
  cambiarEstadoVinculoInstitucional,
  vinculoParamsSchema,
} from "../identicore/identidadInstitucional.service.js";
import { extraerTokenBearer, verificarTokenAcceso } from "../../core/auth/jwt.service.js";
import type { Pool } from "pg";

import type {
  UsuariosAdminService,
} from "./usuariosAdmin.service.js";

/**
 * OrganiCore - Controller de administración de usuarios
 * Responsable: Leonardo
 * Rama: B_LEONARDO
 *
 * Endpoints:
 * - GET  /api/v1/admin/usuarios
 * - POST /api/v1/admin/usuarios
 * - PUT  /api/v1/admin/usuarios/:id
 */

export function crearUsuariosAdminController(
  service: UsuariosAdminService,
  pool?: Pool,
) {
  /**
   * GET /api/v1/admin/usuarios
   *
   * Directorio institucional paginado.
   */
  async function listarUsuarios(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const filtros =
        listarUsuariosQuerySchema.parse(
          req.query,
        );

      const resultado =
        await service.listarUsuarios(
          filtros,
        );

      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/usuarios
   *
   * Valida los datos del usuario institucional
   * y delega las reglas de negocio al servicio.
   */
  async function crearUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const datos =
        crearUsuarioAdminSchema.parse(
          req.body,
        );

      const resultado =
        await service.crearUsuario(
          datos,
        );

      res.status(201).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/admin/usuarios/:id
   *
   * Valida el identificador y los datos
   * enviados para la actualización.
   */
  async function actualizarUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { id } =
        usuarioIdParamSchema.parse(
          req.params,
        );

      const datos =
        actualizarUsuarioAdminSchema.parse(
          req.body,
        );

      const resultado =
        await service.actualizarUsuario(
          id,
          datos,
        );

      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  async function consultarUsuario(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      res.status(200).json(await service.consultarUsuario(id));
    } catch (error) { next(error); }
  }

  async function restablecerCredenciales(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const { passwordInicial } = restablecerCredencialesAdminSchema.parse(req.body);
      await service.restablecerCredenciales(id, passwordInicial);
      res.status(204).end();
    } catch (error) { next(error); }
  }

  async function asignarRol(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const { rolId } = asignarRolUsuarioSchema.parse(req.body);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      const resultado = await service.asignarRol(id, rolId, actorId);
      res.status(201).json(resultado);
    } catch (error) { next(error); }
  }

  async function revocarRol(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, usuarioRolId } = revocarRolParamSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      const resultado = await service.revocarRol(id, usuarioRolId, actorId);
      res.status(200).json(resultado);
    } catch (error) { next(error); }
  }

  async function asignarCapacidad(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const { capacidadCodigo, areaId, justificacion } = asignarCapacidadUsuarioSchema.parse(req.body);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      const resultado = await service.asignarCapacidad(id, capacidadCodigo, areaId, actorId, justificacion);
      res.status(201).json(resultado);
    } catch (error) { next(error); }
  }

  async function revocarCapacidad(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, usuarioCapacidadId } = revocarCapacidadParamSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      const resultado = await service.revocarCapacidad(id, usuarioCapacidadId, actorId);
      res.status(200).json(resultado);
    } catch (error) { next(error); }
  }

  function extraerContextoActor(req: Request): string | null {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) return null;
    try {
      return verificarTokenAcceso(token).ctx ?? null;
    } catch {
      return null;
    }
  }

  function extraerSesionContextoActor(req: Request): { sid?: string | null; tv?: number | null } {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) return {};
    try {
      const claims = verificarTokenAcceso(token);
      return { sid: claims.sid ?? null, tv: claims.tv ?? null };
    } catch {
      return {};
    }
  }

  async function obtenerIdentidadInstitucional(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      if (!pool) throw new UnauthorizedError({ message: "Pool institucional no disponible." });
      res.status(200).json(await consultarIdentidadUsuarioAdmin(pool, id, 'USUARIO'));
    } catch (error) { next(error); }
  }

  async function obtenerIdentidadPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      if (!pool) throw new UnauthorizedError({ message: "Pool institucional no disponible." });
      res.status(200).json(await consultarIdentidadUsuarioAdmin(pool, id, 'PERSONA'));
    } catch (error) { next(error); }
  }

  async function registrarPersonaConVinculo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const resultado = await registrarPersonaConVinculoPendiente(pool, req.body, actorId);
      res.status(201).json(resultado);
    } catch (error) { next(error); }
  }

  async function registrarVinculo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await registrarVinculoPendiente(pool, id, req.body, actorId, 'USUARIO');
      res.status(201).json(vinculo);
    } catch (error) { next(error); }
  }

  async function registrarVinculoPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await registrarVinculoPendiente(pool, id, req.body, actorId, 'PERSONA');
      res.status(201).json(vinculo);
    } catch (error) { next(error); }
  }

  async function verificarEvidencia(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, vinculoId } = vinculoParamsSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await verificarEvidenciaVinculo(pool, id, vinculoId, req.body, actorId, 'USUARIO');
      res.status(200).json(vinculo);
    } catch (error) { next(error); }
  }

  async function verificarEvidenciaPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, vinculoId } = vinculoParamsSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await verificarEvidenciaVinculo(pool, id, vinculoId, req.body, actorId, 'PERSONA');
      res.status(200).json(vinculo);
    } catch (error) { next(error); }
  }

  async function validarVinculo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, vinculoId } = vinculoParamsSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await validarVinculoInstitucional(
        pool,
        id,
        vinculoId,
        req.body,
        actorId,
        'USUARIO',
        extraerContextoActor(req),
        extraerSesionContextoActor(req),
      );
      res.status(200).json(vinculo);
    } catch (error) { next(error); }
  }

  async function validarVinculoPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, vinculoId } = vinculoParamsSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await validarVinculoInstitucional(
        pool,
        id,
        vinculoId,
        req.body,
        actorId,
        'PERSONA',
        extraerContextoActor(req),
        extraerSesionContextoActor(req),
      );
      res.status(200).json(vinculo);
    } catch (error) { next(error); }
  }

  async function cambiarEstadoVinculo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, vinculoId } = vinculoParamsSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await cambiarEstadoVinculoInstitucional(
        pool,
        id,
        vinculoId,
        req.body,
        actorId,
        'USUARIO',
        extraerContextoActor(req),
        extraerSesionContextoActor(req),
      );
      res.status(200).json(vinculo);
    } catch (error) { next(error); }
  }

  async function cambiarEstadoVinculoPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { id, vinculoId } = vinculoParamsSchema.parse(req.params);
      const actorId = getRequestContext()?.usuario_id ?? (req as any).usuarioId;
      if (!actorId || !pool) throw new UnauthorizedError({ message: "Identidad administrativa requerida." });
      const vinculo = await cambiarEstadoVinculoInstitucional(
        pool,
        id,
        vinculoId,
        req.body,
        actorId,
        'PERSONA',
        extraerContextoActor(req),
        extraerSesionContextoActor(req),
      );
      res.status(200).json(vinculo);
    } catch (error) { next(error); }
  }

  return {
    listarUsuarios,
    crearUsuario,
    actualizarUsuario,
    consultarUsuario,
    restablecerCredenciales,
    asignarRol,
    revocarRol,
    asignarCapacidad,
    revocarCapacidad,
    obtenerIdentidadInstitucional,
    obtenerIdentidadPersona,
    registrarPersonaConVinculo,
    registrarVinculo,
    registrarVinculoPersona,
    verificarEvidencia,
    verificarEvidenciaPersona,
    validarVinculo,
    validarVinculoPersona,
    cambiarEstadoVinculo,
    cambiarEstadoVinculoPersona,
  };
}

export type UsuariosAdminController =
  ReturnType<
    typeof crearUsuariosAdminController
  >;
