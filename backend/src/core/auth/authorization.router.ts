/**
-- =============================================================================
-- Router de Autorización y Perfiles Operativos (Fase 5D)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Autor     : Geric (B_GERIC)
-- Marco     : Modelo Canónico de Autorización Contextual, Scopes y Segregación SIGD 2026
-- =============================================================================
*/

import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import { resolverIdentidad } from './auth.guard.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { AuthorizationService } from './authorization.service.js';
import {
  actualizarPerfilOperativoSchema,
  anularAsignacionPerfilSchema,
  cambiarEstadoPerfilSchema,
  configurarPermisosPerfilSchema,
  crearAsignacionPerfilSchema,
  crearPerfilOperativoSchema,
  duplicarPerfilOperativoSchema,
  finalizarAsignacionPerfilSchema,
  revocarAsignacionPerfilSchema,
} from './authorization.types.js';

export function crearRouterAutorizacion(pool: Pool): Router {
  const router = Router();
  const service = new AuthorizationService(pool);

  // 1. Catálogo maestro de perfiles operativos
  router.get('/autorizacion/perfiles', async (req: Request, res: Response, next: NextFunction) => {
    try {
      resolverIdentidad(req);
      const soloVigentes = req.query.solo_vigentes !== 'false';
      const perfiles = await service.listarCatalogoPerfiles(soloVigentes);
      res.status(200).json({ perfiles });
    } catch (error) {
      next(error);
    }
  });

  // 2. Consulta del contexto resuelto de la sesión autenticada
  router.get('/autorizacion/mi-contexto', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      const fechaCorte = typeof req.query.fecha === 'string' ? new Date(req.query.fecha) : new Date();
      const contexto = await service.resolverContextoAutorizacion(identidad.idUsuario, fechaCorte);
      res.status(200).json({ contexto });
    } catch (error) {
      next(error);
    }
  });

  // 3. Asignación de perfil operativo a una cuenta de usuario
  router.post('/autorizacion/asignaciones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      await service.exigirAutorizacion({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'CUENTA_GESTIONAR',
        recurso: { tipo: 'CUENTA', id: req.body?.idUsuario },
      });

      const parsed = crearAsignacionPerfilSchema.parse(req.body);
      const asignacion = await service.asignarPerfilOperativo(parsed, identidad.idUsuario);
      res.status(201).json({ ok: true, asignacion });
    } catch (error) {
      next(error);
    }
  });

  // 3.1 Historial y asignaciones de perfiles (por usuario o unidad)
  router.get('/autorizacion/asignaciones', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      const idUsuarioFiltro = typeof req.query.id_usuario === 'string' ? req.query.id_usuario : undefined;
      const areaIdFiltro = typeof req.query.area_id === 'string' ? req.query.area_id : undefined;
      if (!idUsuarioFiltro || idUsuarioFiltro !== identidad.idUsuario) {
        const evalVer = await service.autorizar({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'ADMIN_USUARIOS',
        });
        if (!evalVer.autorizado) {
          await service.exigirAutorizacion({
            usuarioId: identidad.idUsuario,
            rolesDeclarados: identidad.roles,
            accion: 'CUENTA_GESTIONAR',
          });
        }
      }
      const asignaciones = await service.listarAsignacionesPerfil({
        idUsuario: idUsuarioFiltro,
        areaId: areaIdFiltro,
      });
      res.status(200).json({ asignaciones });
    } catch (error) {
      next(error);
    }
  });

  // 4. Detalle de una asignación de perfil
  router.get('/autorizacion/asignaciones/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      resolverIdentidad(req);
      const asignacion = await service.obtenerAsignacionPerfilPorId(String(req.params.id));
      if (!asignacion) {
        res.status(404).json({ error: 'Asignación no encontrada' });
        return;
      }
      res.status(200).json({ asignacion });
    } catch (error) {
      next(error);
    }
  });

  // 5. Finalizar asignación de perfil
  router.put('/autorizacion/asignaciones/:id/finalizar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      await service.exigirAutorizacion({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'CUENTA_GESTIONAR',
      });

      const parsed = finalizarAsignacionPerfilSchema.parse(req.body);
      const asignacion = await service.finalizarAsignacionPerfil(
        String(req.params.id),
        parsed.fechaFinalizacion,
        parsed.motivoFinalizacion,
        identidad.idUsuario,
      );
      res.status(200).json({ ok: true, asignacion });
    } catch (error) {
      next(error);
    }
  });

  // 6. Revocar asignación de perfil
  router.put('/autorizacion/asignaciones/:id/revocar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      await service.exigirAutorizacion({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'CUENTA_GESTIONAR',
      });

      const parsed = revocarAsignacionPerfilSchema.parse(req.body);
      const asignacion = await service.revocarAsignacionPerfil(
        String(req.params.id),
        parsed.fechaRevocacion,
        parsed.motivoRevocacion,
        identidad.idUsuario,
      );
      res.status(200).json({ ok: true, asignacion });
    } catch (error) {
      next(error);
    }
  });

  // 7. Anular asignación de perfil
  router.post('/autorizacion/asignaciones/:id/anular', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      await service.exigirAutorizacion({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'CUENTA_GESTIONAR',
      });

      const parsed = anularAsignacionPerfilSchema.parse(req.body);
      const asignacion = await service.anularAsignacionPerfil(
        String(req.params.id),
        identidad.idUsuario,
        parsed.motivoAnulacion,
      );
      res.status(200).json({ ok: true, asignacion });
    } catch (error) {
      next(error);
    }
  });

  // 8. Motor central RBAC-02/03: Permisos efectivos propios y por usuario (sin auto-comparación en render)
  router.get('/autorizacion/permisos-efectivos', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      const fechaCorte = typeof req.query.fecha === 'string' ? new Date(req.query.fecha) : new Date();
      const incluirComparacion = req.query.incluir_comparacion === 'true';
      const informe = await service.obtenerPermisosEfectivos(identidad.idUsuario, fechaCorte, {
        incluirComparacion,
      });
      res.status(200).json({ informe });
    } catch (error) {
      next(error);
    }
  });

  router.get('/autorizacion/permisos-efectivos/:usuarioId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      const targetId = String(req.params.usuarioId);
      if (targetId !== identidad.idUsuario) {
        const evalPerm = await service.autorizar({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'PERMISO_COMPARAR_VER',
        });
        if (!evalPerm.autorizado) {
          await service.exigirAutorizacion({
            usuarioId: identidad.idUsuario,
            rolesDeclarados: identidad.roles,
            accion: 'ADMIN_USUARIOS',
          });
        }
      }
      const fechaCorte = typeof req.query.fecha === 'string' ? new Date(req.query.fecha) : new Date();
      const incluirComparacion = req.query.incluir_comparacion === 'true';
      const informe = await service.obtenerPermisosEfectivos(targetId, fechaCorte, {
        incluirComparacion,
      });
      res.status(200).json({ informe });
    } catch (error) {
      next(error);
    }
  });

  // 9. Comparación explícita y auditada entre modelo antiguo (puente RBAC) y modelo nuevo contextual
  router.post('/autorizacion/comparar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      await service.exigirAutorizacion({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'PERMISO_COMPARAR_VER',
      });
      const body = req.body ?? {};
      const comparacion = await service.compararModelosAutorizacion(
        {
          usuarioId: String(body.usuarioId || identidad.idUsuario),
          rolesDeclarados: Array.isArray(body.rolesDeclarados) ? body.rolesDeclarados : undefined,
          accion: String(body.accion || 'EXPEDIENTE_VER'),
          recurso: body.recurso,
          contextoOperacion: body.contextoOperacion,
          fechaReferencia: body.fechaReferencia ? new Date(body.fechaReferencia) : new Date(),
        },
        { auditar: true },
      );
      res.status(200).json({ comparacion });
    } catch (error) {
      next(error);
    }
  });

  // ===========================================================================
  // 10. ENDPOINTS ADMINISTRATIVOS VISUALES RBAC-03 (SOBRE MOTOR CANÓNICO)
  // ===========================================================================

  async function exigirLecturaGobiernoRbac(identidad: ReturnType<typeof resolverIdentidad>): Promise<void> {
    const porAdmin = await service.autorizar({
      usuarioId: identidad.idUsuario,
      rolesDeclarados: identidad.roles,
      accion: 'ADMIN_USUARIOS',
    });
    if (porAdmin.autorizado) return;

    const porAuditor = await service.autorizar({
      usuarioId: identidad.idUsuario,
      rolesDeclarados: identidad.roles,
      accion: 'AUDITORIA_GLOBAL_VER',
    });
    if (porAuditor.autorizado) return;

    await service.exigirAutorizacion({
      usuarioId: identidad.idUsuario,
      rolesDeclarados: identidad.roles,
      accion: 'PERFILES_GESTIONAR',
    });
  }

  router.get('/autorizacion/permisos-catalogo', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      await exigirLecturaGobiernoRbac(identidad);
      const permisos = await service.listarCatalogoPermisosAgrupado();
      res.status(200).json({ permisos });
    } catch (error) {
      next(error);
    }
  });

  router.get('/autorizacion/perfiles-detalle', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      await exigirLecturaGobiernoRbac(identidad);
      const perfiles = await service.listarPerfilesDetalle();
      res.status(200).json({ perfiles });
    } catch (error) {
      next(error);
    }
  });

  router.post('/autorizacion/perfiles', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      const perm = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'PERFILES_GESTIONAR',
      });
      if (!perm.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'ROLES_GESTIONAR',
        });
      }
      const parsed = crearPerfilOperativoSchema.parse(req.body);
      const perfil = await service.crearPerfilOperativo(parsed, identidad.idUsuario);
      res.status(201).json({ ok: true, perfil });
    } catch (error) {
      next(error);
    }
  });

  router.put('/autorizacion/perfiles/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      const perm = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'PERFILES_GESTIONAR',
      });
      if (!perm.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'ROLES_GESTIONAR',
        });
      }
      const perfilId = Number(req.params.id);
      const parsed = actualizarPerfilOperativoSchema.parse(req.body);
      const perfil = await service.actualizarPerfilOperativo(perfilId, parsed, identidad.idUsuario);
      res.status(200).json({ ok: true, perfil });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/autorizacion/perfiles/:id/estado', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      const perm = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'PERFILES_GESTIONAR',
      });
      if (!perm.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'ROLES_GESTIONAR',
        });
      }
      const perfilId = Number(req.params.id);
      const parsed = cambiarEstadoPerfilSchema.parse(req.body);
      const perfil = await service.actualizarPerfilOperativo(
        perfilId,
        { vigente: parsed.vigente },
        identidad.idUsuario,
      );
      res.status(200).json({ ok: true, perfil });
    } catch (error) {
      next(error);
    }
  });

  router.post('/autorizacion/perfiles/:id/duplicar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      const perm = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'PERFILES_GESTIONAR',
      });
      if (!perm.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'ROLES_GESTIONAR',
        });
      }
      const perfilId = Number(req.params.id);
      const parsed = duplicarPerfilOperativoSchema.parse(req.body);
      const resultado = await service.duplicarPerfilOperativo(perfilId, parsed, identidad.idUsuario);
      res.status(201).json({ ok: true, ...resultado });
    } catch (error) {
      next(error);
    }
  });

  router.put('/autorizacion/perfiles/:id/permisos', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      setUsuarioId(identidad.idUsuario);
      const perm = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'PERMISOS_GESTIONAR',
      });
      if (!perm.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'PERFILES_GESTIONAR',
        });
      }
      const perfilId = Number(req.params.id);
      const parsed = configurarPermisosPerfilSchema.parse(req.body);
      const perfil = await service.configurarPermisosPerfil(perfilId, parsed.permisos, identidad.idUsuario);
      res.status(200).json({ ok: true, perfil });
    } catch (error) {
      next(error);
    }
  });

  router.get('/autorizacion/perfiles/:id/usuarios', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      const ev = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'ADMIN_USUARIOS',
      });
      if (!ev.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'AUDITORIA_GLOBAL_VER',
        });
      }
      const perfilId = Number(req.params.id);
      const usuarios = await service.listarUsuariosDePerfil(perfilId);
      res.status(200).json({ usuarios });
    } catch (error) {
      next(error);
    }
  });

  router.get('/autorizacion/organigrama-detalle', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      await exigirLecturaGobiernoRbac(identidad);
      const unidades = await service.obtenerOrganigramaDetallado();
      res.status(200).json({ unidades });
    } catch (error) {
      next(error);
    }
  });

  router.get('/autorizacion/auditoria', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identidad = resolverIdentidad(req);
      const ev = await service.autorizar({
        usuarioId: identidad.idUsuario,
        rolesDeclarados: identidad.roles,
        accion: 'AUDITORIA_GLOBAL_VER',
      });
      if (!ev.autorizado) {
        await service.exigirAutorizacion({
          usuarioId: identidad.idUsuario,
          rolesDeclarados: identidad.roles,
          accion: 'PERMISO_COMPARAR_VER',
        });
      }
      const limite = req.query.limite ? Number(req.query.limite) : 60;
      const registros = await service.listarAuditoriaRbac(limite);
      res.status(200).json({ registros });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
