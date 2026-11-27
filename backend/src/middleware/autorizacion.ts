import type { Request, RequestHandler } from 'express';
import { extraerTokenBearer, verificarTokenAcceso } from '../core/auth/jwt.service.js';
import { ForbiddenError, UnauthorizedError } from '../shared/domain/errors/index.js';
import { normalizarRoles, tieneAlgunRol } from '../shared/domain/roles.js';

export interface ActorAutenticado {
  id: string;
  roles: ReturnType<typeof normalizarRoles>;
}

/** Request con actor opcional: lo que ven los guards. */
export type RequestAutenticado = Request & { actor?: ActorAutenticado };

/** Request con actor garantizado: úsalo en handlers que van DESPUÉS de un guard. */
export type RequestConActor = Request & { actor: ActorAutenticado };

type RolesPermitidos = Parameters<typeof tieneAlgunRol>[1];

/**
 * Actores cuya firma JWT fue verificada por ESTE módulo. Solo se reutiliza un
 * req.actor que esté aquí, así un middleware ajeno que asigne req.actor
 * (p. ej. desde una cabecera) nunca se toma como autenticado.
 */
const actoresVerificados = new WeakSet<ActorAutenticado>();

/**
 * Devuelve el actor ya verificado por un guard anterior, o lee y valida el Bearer.
 * Lanza UnauthorizedError (401) si falta, es inválido o está vencido.
 */
function resolverActor(req: Request): ActorAutenticado {
  const previo = (req as RequestAutenticado).actor;
  if (previo && actoresVerificados.has(previo)) return previo;

  const token = extraerTokenBearer(req.headers.authorization);
  if (!token) {
    throw new UnauthorizedError({ detail: 'Se requiere un token de acceso.' });
  }
  const claims = verificarTokenAcceso(token);
  const actor: ActorAutenticado = { id: claims.sub, roles: normalizarRoles(claims.roles) };
  actoresVerificados.add(actor);
  return actor;
}

/** Exige un token válido (cualquier rol). 401 si no. */
export const requerirAutenticacion: RequestHandler = (req, _res, next) => {
  try {
    (req as RequestAutenticado).actor = resolverActor(req);
    next();
  } catch (error) {
    next(error);
  }
};

/** Exige token válido Y que el rol esté en la lista. 401 sin token, 403 sin rol. */
export function requerirRoles(permitidos: RolesPermitidos): RequestHandler {
  return (req, _res, next) => {
    try {
      const actor = resolverActor(req);
      if (!tieneAlgunRol(actor.roles, permitidos)) {
        throw new ForbiddenError({ detail: 'No tiene permisos para esta operación.' });
      }
      (req as RequestAutenticado).actor = actor;
      next();
    } catch (error) {
      next(error);
    }
  };
}