process.env.AUTH_JWT_SECRET ??= 'test-jwt-secret-minimo-32-caracteres-para-sigd-auth';

import { firmarTokenAcceso } from '../../src/core/auth/jwt.service.js';

type RolCanonico =
  | 'ADMINISTRADOR'
  | 'DIRECTOR'
  | 'SECRETARIO'
  | 'ESPECIALISTA'
  | 'MESA_PARTES'
  | 'CIUDADANO';

/** Devuelve un header Authorization con un JWT real firmado con AUTH_JWT_SECRET. */
export function authHeader(
  rol: RolCanonico = 'ADMINISTRADOR',
  sub = '00000000-0000-4000-8000-000000000001',
): { Authorization: string } {
  const token = firmarTokenAcceso({ sub, roles: [rol], expiraSegundos: 900 });
  return { Authorization: `Bearer ${token}` };
}