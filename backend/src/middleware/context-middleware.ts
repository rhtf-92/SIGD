import type { NextFunction, Request, Response } from 'express';
import {
  extraerTokenBearer,
  verificarTokenAcceso,
} from '../core/auth/jwt.service.js';
import {
  crearContexto,
  runWithContext,
  type RequestContext,
} from '../shared/request-context/request-context.js';

export const CONTEXT_HEADER = 'x-correlation-id';

/**
 * Resuelve la identidad del solicitante de forma no bloqueante.
 *
 * La auditoría necesita saber QUIÉN ejecutó cada petición, pero este middleware
 * corre ANTES de los guards de cada dominio. Por eso se limita a verificar el
 * JWT criptográficamente y, si es válido, pobla el contexto. Si no hay token o
 * es inválido, el contexto queda anónimo y los guards correspondientes ya
 * rechazarán la petición donde corresponda. Nunca se acepta una identidad
 * afirmada solo por cabecera (x-usuario-id) sin verificación.
 */
function resolverIdentidad(req: Request): Pick<RequestContext, 'usuario_id' | 'roles'> {
  const bearer = extraerTokenBearer(req.get('authorization'));
  const token = bearer ?? (typeof req.query.token === 'string' ? req.query.token : null);
  if (!token) return { usuario_id: null, roles: [] };

  try {
    const claims = verificarTokenAcceso(token);
    return { usuario_id: claims.sub, roles: claims.roles };
  } catch {
    return { usuario_id: null, roles: [] };
  }
}

export function contextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const recibido = req.get(CONTEXT_HEADER);
  const identidad = resolverIdentidad(req);
  const contexto = crearContexto({
    correlation_id: recibido && recibido.trim() !== '' ? recibido.trim() : undefined,
    usuario_id: identidad.usuario_id,
    roles: identidad.roles,
    ip_origen: req.ip || '',
    user_agent: req.get('user-agent') || '',
  });

  res.setHeader(CONTEXT_HEADER, contexto.correlation_id);

  runWithContext(contexto, () => next());
}
