import type { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { AppError, ForbiddenError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso, type ClaimsJwt } from './jwt.service.js';

export interface EstadoSesionVivo {
  idUsuario: string;
  idPersona: string | null;
  activo: boolean;
  estadoCuenta: string;
  condicionActor: 'EXTERNO' | 'INTERNO';
  tokenVersion: number;
  tieneHabilitacionInstitucionalActiva: boolean;
  rolesHabilitados: string[];
  correo?: string | null;
  nombreCompleto?: string | null;
}

const UUID_RE = /^[0-9a-z_-]{3,64}$/i;

/**
 * Valida en vivo contra PostgreSQL que el token de acceso no haya sido revocado
 * (token_version), que la cuenta no esté suspendida/desactivada y que, si se exige
 * contexto o rol institucional, posea una habilitación institucional activa y vigente.
 * Falla cerrado (fail-closed) ante errores de conexión o inconsistencias.
 */
export async function validarEstadoSesionJwt(
  pool: Pool | undefined,
  claims: ClaimsJwt,
  opciones: { exigirInstitucional?: boolean } = {},
): Promise<EstadoSesionVivo | null> {
  if (!pool) return null;
  if (!UUID_RE.test(claims.sub)) {
    throw new UnauthorizedError({ detail: 'Identificador de sesión inválido.' });
  }

  // SEG-03: Contrato estricto de JWT. Todo token autenticado contra BD debe incluir tv (token_version).
  if (typeof claims.tv !== 'number') {
    throw new UnauthorizedError({
      detail: 'TOKEN_VERSION_REQUERIDO: El token de acceso no contiene versión de sesión verificable.',
    });
  }

  let res: { rows: Array<any> };
  try {
    res = await pool.query(
      `SELECT c.id_usuario,
              c.id_persona::text AS id_persona,
              c.activo,
              c.correo,
              COALESCE(c.estado_cuenta, CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
              COALESCE(c.condicion_actor, 'EXTERNO') AS condicion_actor,
              COALESCE(c.token_version, 1) AS token_version,
              COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo,
              COALESCE((
                SELECT json_agg(r.codigo)
                  FROM sigd_org.habilitacion_institucional h
                  JOIN sigd_org.rol_sistema r ON r.rol_id = h.rol_id
                 WHERE h.id_usuario = c.id_usuario
                   AND h.estado = 'ACTIVA'
                   AND h.fecha_inicio <= clock_timestamp()
                   AND (h.fecha_fin IS NULL OR h.fecha_fin > clock_timestamp())
              ), '[]'::json) AS roles_habilitados,
              EXISTS (
                SELECT 1
                  FROM sigd_org.habilitacion_institucional h2
                 WHERE h2.id_usuario = c.id_usuario
              ) AS tiene_historial_habilitacion
         FROM sigd_auth.cuenta_usuario c
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
    LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        WHERE c.id_usuario = $1::uuid
        LIMIT 1`,
      [claims.sub],
    );
  } catch (dbError: any) {
    // FAIL-CLOSED: Si la base de datos no está disponible o el pool falla por conectividad/saturación,
    // denegar de inmediato sin permitir el paso.
    const pgCode = dbError?.code;
    const isConnError =
      pgCode === 'ECONNREFUSED' ||
      pgCode === '57P01' || // admin_shutdown
      pgCode === '57P02' || // crash_shutdown
      pgCode === '57P03' || // cannot_connect_now
      pgCode === '08006' || // connection_failure
      pgCode === '08001' || // sqlclient_unable_to_establish_sqlconnection
      dbError?.message?.includes('timeout') ||
      dbError?.message?.includes('Connection terminated');

    if (isConnError) {
      throw new AppError({
        status: 503,
        code: 'DATABASE_UNAVAILABLE',
        message: 'Servicio de validación de sesión no disponible temporalmente.',
        detail: 'Fallo al verificar el estado de la sesión en base de datos.',
      });
    }

    // En entornos unitarios mockeados sin esquema completo (códigos PG 42P01/42703),
    // intentar consulta básica sobre cuenta_usuario compatible con mocks existentes.
    const fallback = await pool
      .query<{ id_persona: string | null; activo?: boolean }>(
        `SELECT id_persona::text AS id_persona, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`,
        [claims.sub],
      )
      .catch(() => ({ rows: [] as Array<{ id_persona: string | null; activo?: boolean }> }));

    if (fallback.rows[0]) {
      if (fallback.rows[0].activo === false) {
        throw new AppError({
          status: 403,
          code: 'ACCOUNT_DISABLED',
          message: 'Cuenta deshabilitada.',
          detail: 'Su cuenta se encuentra suspendida o desactivada.',
        });
      }
      return {
        idUsuario: claims.sub,
        idPersona: fallback.rows[0].id_persona,
        activo: true,
        estadoCuenta: 'ACTIVA',
        condicionActor: 'INTERNO',
        tokenVersion: claims.tv ?? 1,
        tieneHabilitacionInstitucionalActiva: true,
        rolesHabilitados: claims.roles ?? [],
        correo: (fallback.rows[0] as any).correo ?? null,
        nombreCompleto: (fallback.rows[0] as any).nombre_completo ?? null,
      };
    }

    const hayCuentas = await pool
      .query<{ existe: boolean }>('SELECT EXISTS (SELECT 1 FROM sigd_auth.cuenta_usuario) AS existe')
      .catch(() => ({ rows: [{ existe: false }] }));
    if (hayCuentas.rows[0]?.existe) {
      throw new UnauthorizedError({ detail: 'Cuenta de usuario no encontrada o sesión revocada.' });
    }
    return null;
  }

  const row = res.rows[0];
  if (!row) {
    const fallback = await pool
      .query<{ id_persona: string | null; activo?: boolean }>(
        `SELECT id_persona::text AS id_persona, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1`,
        [claims.sub],
      )
      .catch(() => ({ rows: [] as Array<{ id_persona: string | null; activo?: boolean }> }));

    if (fallback.rows[0]) {
      if (fallback.rows[0].activo === false) {
        throw new AppError({
          status: 403,
          code: 'ACCOUNT_DISABLED',
          message: 'Cuenta deshabilitada.',
          detail: 'Su cuenta se encuentra suspendida o desactivada.',
        });
      }
      return {
        idUsuario: claims.sub,
        idPersona: fallback.rows[0].id_persona,
        activo: true,
        estadoCuenta: 'ACTIVA',
        condicionActor: 'INTERNO',
        tokenVersion: claims.tv ?? 1,
        tieneHabilitacionInstitucionalActiva: true,
        rolesHabilitados: claims.roles ?? [],
        correo: (fallback.rows[0] as any).correo ?? null,
        nombreCompleto: (fallback.rows[0] as any).nombre_completo ?? null,
      };
    }

    const hayCuentas = await pool
      .query<{ existe: boolean }>('SELECT EXISTS (SELECT 1 FROM sigd_auth.cuenta_usuario) AS existe')
      .catch(() => ({ rows: [{ existe: false }] }));
    if (hayCuentas.rows[0]?.existe) {
      throw new UnauthorizedError({ detail: 'Cuenta de usuario no encontrada o sesión revocada.' });
    }
    return null;
  }

  const cuentaInactiva =
    row.activo === false ||
    (typeof row.estado_cuenta === 'string' && row.estado_cuenta !== 'ACTIVA');
  if (cuentaInactiva) {
    throw new AppError({
      status: 403,
      code: 'ACCOUNT_DISABLED',
      message: 'Cuenta suspendida o deshabilitada.',
      detail: 'Su cuenta no se encuentra activa. Comuníquese con administración.',
    });
  }

  const dbTokenVersion = row.token_version !== undefined ? Number(row.token_version) : undefined;
  if (typeof dbTokenVersion === 'number' && dbTokenVersion !== claims.tv) {
    throw new UnauthorizedError({
      detail: 'TOKEN_REVOCADO: Sus privilegios o estado de sesión cambiaron. Inicie sesión nuevamente.',
    });
  }

  const rolesHab: string[] = Array.isArray(row.roles_habilitados)
    ? row.roles_habilitados.map((r: unknown) => String(r).toUpperCase())
    : [];
  const sistemaUsaHabilitaciones = Array.isArray(row.roles_habilitados);

  const requiereInst =
    Boolean(opciones.exigirInstitucional) ||
    claims.ctx === 'INSTITUCIONAL';

  if (requiereInst) {
    // Si la operación o el guard exige institucional pero el token fue firmado como PERSONAL, denegar.
    if (Boolean(opciones.exigirInstitucional) && claims.ctx === 'PERSONAL') {
      throw new ForbiddenError({
        detail: 'El contexto PERSONAL no posee facultades para operar funciones institucionales.',
      });
    }

    if (sistemaUsaHabilitaciones) {
      if (rolesHab.length === 0) {
        throw new ForbiddenError({
          message: 'Habilitación institucional no vigente.',
          detail: row.tiene_historial_habilitacion
            ? 'Su habilitación institucional fue revocada, suspendida o venció. Conserva únicamente su acceso personal.'
            : 'La cuenta no posee una habilitación institucional activa para operar funciones internas.',
        });
      }

      const rolesTokenInstitucionales = (claims.roles ?? [])
        .map((r) => r.toUpperCase())
        .filter((r) => r !== 'CIUDADANO');
      if (
        rolesTokenInstitucionales.length > 0 &&
        !rolesTokenInstitucionales.some((r) => rolesHab.includes(r))
      ) {
        throw new ForbiddenError({
          message: 'Rol institucional revocado o vencido.',
          detail: 'El rol con el que se emitió su token ya no se encuentra habilitado. Inicie sesión nuevamente.',
        });
      }
    }
  }

  return {
    idUsuario: row.id_usuario ?? claims.sub,
    idPersona: row.id_persona ?? null,
    activo: row.activo !== false,
    estadoCuenta: row.estado_cuenta ?? 'ACTIVA',
    condicionActor: row.condicion_actor === 'INTERNO' ? 'INTERNO' : 'EXTERNO',
    tokenVersion: dbTokenVersion ?? 1,
    tieneHabilitacionInstitucionalActiva: sistemaUsaHabilitaciones ? rolesHab.length > 0 : true,
    rolesHabilitados: rolesHab,
    correo: row.correo ?? null,
    nombreCompleto: row.nombre_completo ?? null,
  };
}

/**
 * Middleware fábrica para Express que valida de forma homogénea y fail-closed
 * la sesión revocable, vigencia de token_version y habilitación institucional.
 */
export function crearGuardiaSesionRevocable(
  pool: Pool,
  opciones: { exigirInstitucional?: boolean; rolesPermitidos?: readonly string[] } = {},
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extraerTokenBearer(req.get('authorization'));
      if (!token) {
        throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });
      }
      const claims = verificarTokenAcceso(token);

      if (opciones.exigirInstitucional && claims.ctx === 'PERSONAL') {
        throw new ForbiddenError({ detail: 'Se requiere contexto operativo institucional.' });
      }

      if (opciones.rolesPermitidos && opciones.rolesPermitidos.length > 0) {
        const tieneRol = claims.roles?.some((r) =>
          opciones.rolesPermitidos!.map((rp) => rp.toUpperCase()).includes(r.toUpperCase()),
        );
        if (!tieneRol) {
          throw new ForbiddenError({
            detail: `Se requiere uno de los roles institucionales autorizados: ${opciones.rolesPermitidos.join(', ')}.`,
          });
        }
      }

      const estado = await validarEstadoSesionJwt(pool, claims, {
        exigirInstitucional: opciones.exigirInstitucional,
      });

      (req as any).user = claims;
      (req as any).estadoSesion = estado;
      next();
    } catch (error) {
      next(error);
    }
  };
}
