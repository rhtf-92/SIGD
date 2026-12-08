import type {
  Request,
  Response,
  NextFunction,
} from "express";
import type { Pool } from "pg";

import {
  listarUsuariosQuerySchema,
  crearUsuarioAdminSchema,
  actualizarUsuarioAdminSchema,
  usuarioIdParamSchema,
  nuevoUsuarioInstitucionalSchema,
  buscarPersonaQuerySchema,
  otorgarHabilitacionSchema,
  cambiarEstadoHabilitacionSchema,
  cambiarEstadoCuentaSchema,
  verificarVinculoSchema,
  uuidSchema,
} from "./dto/usuarioAdmin.dto.js";

import {
  crearUsuariosAdminService,
  type UsuariosAdminService,
} from "./usuariosAdmin.service.js";
import { HabilitacionPrivilegiosService } from "./habilitacionPrivilegios.service.js";

// Re-exportar para compatibilidad con módulos consumidores
export { nuevoUsuarioInstitucionalSchema };

export function crearUsuariosAdminController(
  service: UsuariosAdminService,
  pool?: Pool,
) {
  // Asegurar servicio funcional incluso si se instancia con service vacío en pruebas unitarias
  const srv: UsuariosAdminService =
    service && typeof service.crearUsuario === "function"
      ? service
      : pool
        ? crearUsuariosAdminService(pool)
        : service;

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
      const filtros = listarUsuariosQuerySchema.parse(req.query);
      const resultado = await srv.listarUsuarios(filtros);
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/usuarios/institucional
   *
   * Alta segura de usuario institucional (ADMINISTRADOR).
   */
  async function crearUsuarioInstitucional(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const requester = (req as any).user as
        | { sub?: string; roles?: string[] }
        | undefined;
      const datos = nuevoUsuarioInstitucionalSchema.parse(req.body);
      const resultado = await srv.crearUsuario(datos, requester);
      res.status(201).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/usuarios
   *
   * Alta institucional canónica REST. Soporta payload administrativo
   * institucional y DTO de estructura de personal.
   */
  async function crearUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const requester = (req as any).user as
        | { sub?: string; roles?: string[] }
        | undefined;
      const datos =
        req.body?.username !== undefined ||
        req.body?.tipoDocumentoId !== undefined
          ? crearUsuarioAdminSchema.parse(req.body)
          : nuevoUsuarioInstitucionalSchema.parse(req.body);

      const resultado = await srv.crearUsuario(datos, requester);
      res.status(201).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/admin/usuarios/:id
   *
   * Actualización segura de usuario institucional.
   */
  async function actualizarUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const requester = (req as any).user as
        | { sub?: string; roles?: string[] }
        | undefined;
      const datos = actualizarUsuarioAdminSchema.parse(req.body);

      const resultado = await srv.actualizarUsuario(id, datos, requester);
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  const habService = pool ? new HabilitacionPrivilegiosService(pool) : null;

  async function buscarPersona(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!habService) throw new Error("Pool no inicializado");
      const { documento } = buscarPersonaQuerySchema.parse(req.query);
      const resultado = await habService.buscarPersonaPorDocumento(documento);
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  async function obtenerPrivilegios(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!habService) throw new Error("Pool no inicializado");
      const usuarioId = uuidSchema.parse(req.params.id);
      const ficha = await habService.obtenerFichaPrivilegiosUsuario(usuarioId);
      res.status(200).json(ficha);
    } catch (error) {
      next(error);
    }
  }

  async function otorgarHabilitacion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!habService) throw new Error("Pool no inicializado");
      const usuarioId = uuidSchema.parse(req.params.id);
      const requester = (req as any).user as { sub?: string; roles?: string[] } | undefined;
      const body = otorgarHabilitacionSchema.parse(req.body ?? {});
      const ficha = await habService.otorgarHabilitacion({
        usuarioId,
        rolId: body.rolId,
        areaId: body.areaId ?? null,
        idVinculoOrigen: body.idVinculoOrigen ?? null,
        facultades: body.facultades,
        fechaInicio: body.fechaInicio,
        fechaFin: body.fechaFin ?? null,
        motivo: body.motivo,
        ambitoDelegado: body.ambitoDelegado,
        solicitante: requester,
      });
      res.status(201).json(ficha);
    } catch (error) {
      next(error);
    }
  }

  async function cambiarEstadoHabilitacion(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!habService) throw new Error("Pool no inicializado");
      const usuarioId = uuidSchema.parse(req.params.id);
      const habilitacionId = uuidSchema.parse(req.params.habilitacionId);
      const requester = (req as any).user as { sub?: string; roles?: string[] } | undefined;
      const body = cambiarEstadoHabilitacionSchema.parse(req.body ?? {});
      const ficha = await habService.cambiarEstadoHabilitacion({
        usuarioId,
        habilitacionId,
        estado: body.estado,
        motivo: body.motivo,
        solicitante: requester,
      });
      res.status(200).json(ficha);
    } catch (error) {
      next(error);
    }
  }

  async function cambiarEstadoCuenta(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!habService) throw new Error("Pool no inicializado");
      const usuarioId = uuidSchema.parse(req.params.id);
      const requester = (req as any).user as { sub?: string; roles?: string[] } | undefined;
      const body = cambiarEstadoCuentaSchema.parse(req.body ?? {});
      const ficha = await habService.cambiarEstadoCuentaSeparado({
        usuarioId,
        accion: body.accion,
        motivo: body.motivo,
        solicitante: requester,
      });
      res.status(200).json(ficha);
    } catch (error) {
      next(error);
    }
  }

  async function verificarVinculo(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!habService) throw new Error("Pool no inicializado");
      const usuarioId = uuidSchema.parse(req.params.id);
      const vinculoId = uuidSchema.parse(req.params.vinculoId);
      const requester = (req as any).user as { sub?: string; roles?: string[] } | undefined;
      const body = verificarVinculoSchema.parse(req.body ?? {});
      const ficha = await habService.verificarVinculoPersona({
        usuarioId,
        vinculoId,
        fuenteVerificacion: body.fuenteVerificacion,
        motivo: body.motivo,
        solicitante: requester,
      });
      res.status(200).json(ficha);
    } catch (error) {
      next(error);
    }
  }

  return {
    listarUsuarios,
    crearUsuario,
    crearUsuarioInstitucional,
    actualizarUsuario,
    buscarPersona,
    obtenerPrivilegios,
    otorgarHabilitacion,
    cambiarEstadoHabilitacion,
    cambiarEstadoCuenta,
    verificarVinculo,
  };
}

export type UsuariosAdminController = ReturnType<
  typeof crearUsuariosAdminController
>;
