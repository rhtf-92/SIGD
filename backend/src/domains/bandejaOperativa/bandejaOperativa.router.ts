import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';

import {
  extraerTokenBearer,
  verificarTokenAcceso,
} from '../../core/auth/jwt.service.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import {
  normalizarRoles,
  ROLES_ADMINISTRACION,
  ROLES_PERSONAL,
  tieneAlgunRol,
} from '../../shared/domain/roles.js';
import { RepositorioBandejaOperativa } from './bandejaOperativa.repository.js';
import { ServicioBandejaOperativa } from './bandejaOperativa.service.js';
import type { ActorBandeja } from './bandejaOperativa.types.js';

type RequestConActor = Request & { actorBandeja?: ActorBandeja };

/**
 * Rutas operativas de la bandeja. Se montan ANTES del router genérico
 * `/expedientes/:id` para que el segmento `bandeja-operativa` no sea
 * interpretado como un UUID. Ningún endpoint existente se modifica.
 */
export function crearRouterBandejaOperativa(pool: Pool): Router {
  const router = Router();
  const servicio = new ServicioBandejaOperativa(new RepositorioBandejaOperativa(pool));

  const autenticar = (req: RequestConActor, _res: Response, next: NextFunction): void => {
    try {
      const token = extraerTokenBearer(req.headers.authorization);
      if (!token) {
        throw new UnauthorizedError({ detail: 'Se requiere un token de acceso.' });
      }
      const claims = verificarTokenAcceso(token);
      const roles = normalizarRoles(claims.roles);
      if (!tieneAlgunRol(roles, ROLES_PERSONAL)) {
        throw new ForbiddenError({ detail: 'El actor no puede operar la bandeja de expedientes.' });
      }
      req.actorBandeja = { id: claims.sub, roles };
      next();
    } catch (error) {
      next(error);
    }
  };

  router.get('/expedientes/bandeja-operativa/clasificador-ccd', autenticar, async (_req, res, next) => {
    try {
      res.json({ elementos: await servicio.listarCcd() });
    } catch (error) {
      next(error);
    }
  });

  router.get('/expedientes/bandeja-operativa', autenticar, async (req: RequestConActor, res, next) => {
    try {
      const actor = req.actorBandeja as ActorBandeja;
      const esAdministrador = tieneAlgunRol(actor.roles, ROLES_ADMINISTRACION);
      res.json({ elementos: await servicio.listar(actor, esAdministrador) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
