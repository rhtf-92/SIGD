import type { Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError, ForbiddenError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import { esModeloIdentidadActivado } from '../../config/identidad.config.js';
import { extraerTokenBearer, verificarTokenAcceso, type ClaimsJwt } from './jwt.service.js';
import {
  evaluarCoordinacionEncargaturasUnidad,
  tieneAsignacionVigenteEnAreaSiExigible,
} from './vigenciaInstitucional.service.js';
import { esDireccionGeneralEnEjercicio } from './contexto.service.js';

export interface IdentidadAutenticada {
  idUsuario: string;
  roles: string[];
  contextoId?: string | null;
  sesionId?: string | null;
  tokenVersion?: number | null;
  requiereSeleccionContexto?: boolean;
  via: 'bearer' | 'query' | 'cabecera-interna';
}

/**
 * Resuelve la identidad del solicitante para los endpoints de streamed (SSE) y
 * de la cola de firma.
 *
 * Orden de precedencia (§4.8 de los endpoints #55 y #56):
 *   1. `Authorization: Bearer <jwt>` — vía autenticada.
 *   2. `?token=<jwt>` — compatibilidad con la API nativa `EventSource(url)`.
 *   3. `x-usuario-id` — ONLY la acepta si `ALLOW_HEADER_IDENTITY=true`, porque
 *      la API de `EventSource` no permite cabeceras personalizadas. En producción
 *      el valor por defecto es `false` para no aceptar identidades afirmadas por
 *      el cliente sin verificación criptográfica.
 */
export function resolverIdentidad(req: Request): IdentidadAutenticada {
  const contextoHeader = req.get('x-contexto-id')?.trim() || null;

  const bearer = extraerTokenBearer(req.get('authorization'));
  if (bearer) {
    const claims: ClaimsJwt = verificarTokenAcceso(bearer);

    // TSK-1.0A Regla de Seguridad:
    // 1. Un header x-contexto-id nunca debe sustituir libremente al contexto firmado.
    // 2. Si se envía x-contexto-id y el token tiene un ctx firmado, DEBEN coincidir.
    if (contextoHeader && claims.ctx && contextoHeader !== claims.ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_HEADER_MISMATCH',
        message: 'Violación de seguridad: El encabezado x-contexto-id no coincide con el contexto activo firmado en el token.',
      });
    }

    // 3. Si el token NO tiene un ctx firmado (ej. sesión con múltiples roles pendientes de selección),
    // el encabezado x-contexto-id NO puede ser usado para auto-atribuirse privilegios.
    if (contextoHeader && !claims.ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_SELECTION_REQUIRED',
        message: 'Debe seleccionar un contexto explícitamente mediante el endpoint autorizado POST /api/v1/auth/seleccionar-contexto.',
      });
    }

    return {
      idUsuario: claims.sub,
      roles: claims.roles,
      contextoId: claims.ctx ?? null,
      sesionId: claims.sid ?? null,
      tokenVersion: claims.tv ?? null,
      requiereSeleccionContexto: !claims.ctx && claims.roles.length === 0,
      via: 'bearer',
    };
  }

  const tokenQuery = typeof req.query.token === 'string' ? req.query.token : undefined;
  if (tokenQuery) {
    const claims = verificarTokenAcceso(tokenQuery);

    if (contextoHeader && claims.ctx && contextoHeader !== claims.ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_HEADER_MISMATCH',
        message: 'Violación de seguridad: El encabezado x-contexto-id no coincide con el token.',
      });
    }

    if (contextoHeader && !claims.ctx) {
      throw new AppError({
        status: 403,
        code: 'CONTEXT_SELECTION_REQUIRED',
        message: 'Debe seleccionar un contexto mediante POST /api/v1/auth/seleccionar-contexto.',
      });
    }

    return {
      idUsuario: claims.sub,
      roles: claims.roles,
      contextoId: claims.ctx ?? null,
      sesionId: claims.sid ?? null,
      tokenVersion: claims.tv ?? null,
      requiereSeleccionContexto: !claims.ctx && claims.roles.length === 0,
      via: 'query',
    };
  }

  const cabecera = req.get('x-usuario-id');
  const cabeceraPermitida = (process.env.ALLOW_HEADER_IDENTITY ?? 'false') === 'true';
  if (cabecera && cabecera.trim() !== '' && cabeceraPermitida) {
    return {
      idUsuario: cabecera.trim(),
      roles: [],
      contextoId: contextoHeader,
      requiereSeleccionContexto: false,
      via: 'cabecera-interna',
    };
  }

  throw new AppError({
    status: 401,
    code: 'UNAUTHORIZED',
    message: 'No autenticado.',
    detail: 'Debe autenticarse con Authorization: Bearer <jwt> o ?token=<jwt>.',
  });
}

export interface PermisoInstitucional {
  codigo: string;
  ambito: 'GLOBAL' | 'AREA';
  areaId: string | null;
}

export interface AutorizacionCuenta {
  roles: string[];
  permisos: PermisoInstitucional[];
  unidadOrganicaId?: string | null;
  contextoActivoId?: string | null;
  requiereSeleccionContexto?: boolean;
  identidadIncompleta?: boolean;
  contextoRevocado?: boolean;
  versionToken?: number | null;
}

export async function verificarSesionYCuentaActiva(
  pool: Pick<Pool, 'query'>,
  claims: Pick<ClaimsJwt, 'sub' | 'sid' | 'tv'>,
  opciones?: { status?: 401 | 403 },
): Promise<{ idUsuario: string; versionToken: number | null }> {
  const status = opciones?.status ?? 403;
  const crearError = (detail: string) =>
    status === 401 ? new UnauthorizedError({ detail }) : new ForbiddenError({ detail });

  if (!z.string().uuid().safeParse(claims.sub).success) {
    throw new UnauthorizedError();
  }

  if (claims.sid) {
    if (!z.string().uuid().safeParse(claims.sid).success) {
      throw crearError('Sesión inválida.');
    }
    const sesRes = await pool.query<{ revocado_en: Date | string | null; expira_en?: Date | string | null }>(
      `SELECT revocado_en, expira_en
         FROM sigd_auth.sesion_usuario
        WHERE id_sesion = $1::uuid AND id_usuario = $2::uuid
        LIMIT 1`,
      [claims.sid, claims.sub],
    );
    const sesFila = sesRes.rows[0];
    if (!sesFila || sesFila.revocado_en !== null || (sesFila.expira_en && new Date(sesFila.expira_en) <= new Date())) {
      throw crearError('Sesión revocada, expirada o inexistente.');
    }
  }

  const cuentaRes = await pool.query<{ id_usuario: string; token_version?: string | number | null }>(
    `SELECT id_usuario, to_jsonb(cuenta_usuario)->>'token_version' AS token_version
       FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid AND activo = TRUE`,
    [claims.sub],
  );
  if (cuentaRes.rows.length !== 1) {
    throw crearError('Cuenta institucional inactiva o no encontrada.');
  }

  const rawTv = cuentaRes.rows[0].token_version;
  if (rawTv !== undefined && rawTv !== null) {
    const versionActual = Number(rawTv);
    if (
      !claims.sid ||
      !z.string().uuid().safeParse(claims.sid).success ||
      typeof claims.tv !== 'number' ||
      !Number.isInteger(claims.tv) ||
      versionActual !== claims.tv
    ) {
      throw crearError('Token revocado o sin versión/sesión vigente para el esquema actual.');
    }
    return { idUsuario: claims.sub, versionToken: versionActual };
  }

  return { idUsuario: claims.sub, versionToken: null };
}

export async function revocarSesionesYRotarTokenVersion(
  db: Pick<Pool, 'query'>,
  usuarioIds: string | readonly string[],
): Promise<number> {
  const esUnico = typeof usuarioIds === 'string';
  const lista = (esUnico ? [usuarioIds] : [...usuarioIds])
    .filter((id) => typeof id === 'string' && z.string().uuid().safeParse(id).success);
  if (lista.length === 0) return 0;

  const sesRes = esUnico
    ? await db.query(
        `UPDATE sigd_auth.sesion_usuario SET revocado_en = now()
          WHERE id_usuario = $1::uuid AND revocado_en IS NULL`,
        [lista[0]],
      )
    : await db.query(
        `UPDATE sigd_auth.sesion_usuario SET revocado_en = now()
          WHERE id_usuario = ANY($1::uuid[]) AND revocado_en IS NULL`,
        [lista],
      );

  // Guard transaccional: pre-M47 no debe intentar UPDATE sobre columna inexistente y abortar TX (25P02);
  // mocks unitarios estrictos sin SQLSTATE que rechazan SELECT a information_schema se toleran sin romper su allowlist.
  let existeColTv = false;
  try {
    const colRes = await db.query<{ existe: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'sigd_auth'
            AND table_name = 'cuenta_usuario'
            AND column_name = 'token_version'
       ) AS existe`,
    );
    existeColTv = colRes.rows[0]?.existe === true;
  } catch (err: any) {
    if (err?.code) throw err;
  }
  if (existeColTv) {
    if (esUnico) {
      await db.query(
        `UPDATE sigd_auth.cuenta_usuario
            SET token_version = COALESCE(token_version, 1) + 1
          WHERE id_usuario = $1::uuid`,
        [lista[0]],
      );
    } else {
      await db.query(
        `UPDATE sigd_auth.cuenta_usuario
            SET token_version = COALESCE(token_version, 1) + 1
          WHERE id_usuario = ANY($1::uuid[])`,
        [lista],
      );
    }
  }

  return sesRes.rowCount ?? 0;
}

const PERMISOS_PROHIBIDOS_GESTOR_APOYO = new Set([
  'EXPEDIENTE_FIRMAR',
  'EXPEDIENTE_RESOLVER',
  'EXPEDIENTE_ASIGNAR',
  'EXPEDIENTE_REASIGNAR',
  'EXPEDIENTE_EVALUAR',
  'DOCENTE_EVALUAR',
  'ADMIN_USUARIOS',
  'FIRMA_FIRMAR',
  'REPORTE_LEER',
]);

/** El JWT identifica la cuenta; las facultades proceden del RBAC vigente.
 * Si se especifica idAsignacionContexto, los permisos se calculan exclusivamente
 * para ese contexto activo asignado (sin acumulación de roles).
 * Si no se especifica y la cuenta tiene múltiples roles activos, NO se acumulan
 * permisos y se exige la selección explícita de contexto.
 * CIUDADANO consulta sus expedientes por titularidad, no mediante lectura
 * institucional global. Otros roles de la misma cuenta conservan sus permisos.
 */
const VINCULOS_COMPATIBLES_M41: Readonly<Record<string, readonly string[]>> = {
  CIUDADANO: [],
  PERSONAL: [],
  ESTUDIANTE: ['ESTUDIANTE'],
  DOCENTE: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO'],
  DOCENTE_EVALUADOR: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO'],
  COORDINADOR_AREA: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'DIRECTIVO'],
  JEFE_UNIDAD_ACADEMICA: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'DIRECTIVO'],
  DIRECTOR: ['DIRECTIVO', 'DOCENTE_NOMBRADO', 'ADMINISTRATIVO'],
  SECRETARIO: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
  MESA_PARTES: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
  TESORERO: ['ADMINISTRATIVO', 'DIRECTIVO'],
  CAJERO: ['ADMINISTRATIVO', 'DIRECTIVO'],
  SUPERVISOR_TESORERIA: ['ADMINISTRATIVO', 'DIRECTIVO'],
  APROBADOR_DEVOLUCIONES: ['ADMINISTRATIVO', 'DIRECTIVO'],
  ADMINISTRADOR: ['ADMINISTRATIVO', 'DIRECTIVO'],
  SUPER_ADMIN: ['ADMINISTRATIVO', 'DIRECTIVO'],
  GESTOR_APOYO_AREA: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
  RECEPTOR_AREA: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
};

async function esquemaM41DisponibleParaGuard(pool: Pool): Promise<boolean> {
  if (!esModeloIdentidadActivado()) {
    return false;
  }
  try {
    const schemaRes = await pool.query<{ disponible: boolean }>(
      `SELECT (
         to_regclass('sigd_auth.vinculo_institucional') IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'sigd_auth' AND table_name = 'usuario_institucion' AND column_name = 'tipo_membresia'
         )
       ) AS disponible`,
    );
    return schemaRes.rows[0]?.disponible === true;
  } catch {
    return false;
  }
}

async function contextoCompatibleConVinculoM41(
  pool: Pool,
  idUsuario: string,
  codigoContexto: string,
  m41Preverificada?: boolean,
): Promise<boolean> {
  const codigo = codigoContexto.trim().toUpperCase();
  if (codigo === 'CIUDADANO' || codigo === 'PERSONAL') return true;
  const activado = esModeloIdentidadActivado();
  if (!activado) return true;

  const permitidos = VINCULOS_COMPATIBLES_M41[codigo];
  if (!permitidos || permitidos.length === 0) return false;
  try {
    const disponible = m41Preverificada !== undefined
      ? m41Preverificada
      : await esquemaM41DisponibleParaGuard(pool);
    // Regla Bloque A (Fail-Closed): cuando el modelo institucional ya está activado,
    // la indisponibilidad o falla del esquema NUNCA reactiva permisos antiguos.
    if (!disponible) return false;
    const vRes = await pool.query<{ compatible: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_auth.cuenta_usuario cu
           JOIN sigd_auth.vinculo_institucional v ON v.id_persona = cu.id_persona
          WHERE cu.id_usuario = $1::uuid
            AND cu.activo = TRUE
            AND v.estado = 'ACTIVO'
            AND v.validado_por IS NOT NULL
            AND v.validado_en IS NOT NULL
            AND v.fuente_validacion IS NOT NULL
            AND NULLIF(btrim(v.documento_sustento), '') IS NOT NULL
            AND v.evidencia_verificada = TRUE
            AND NULLIF(btrim(v.evidencia_referencia), '') IS NOT NULL
            AND v.evidencia_verificada_por IS NOT NULL
            AND v.evidencia_verificada_en IS NOT NULL
            AND v.fecha_inicio <= now()
            AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
            AND v.tipo_vinculo = ANY($2::text[])
       ) AS compatible`,
      [idUsuario, [...permitidos]],
    );
    return vRes.rows[0]?.compatible === true;
  } catch {
    return false;
  }
}

const FACULTADES_NO_DELEGABLES_GUARD = [
  'ADMIN_USUARIOS',
  'IDENTIDAD_VINCULO_VALIDAR',
  'FIRMA_FIRMAR',
  'RESOLUCION_FIRMAR',
  'EXPEDIENTE_DESCARGAR',
] as const;

export async function cargarPermisosDelegadosVigentes(
  pool: Pool,
  idUsuario: string,
  rolesContexto: readonly string[],
): Promise<PermisoInstitucional[]> {
  if (
    rolesContexto.includes('PERSONAL') ||
    rolesContexto.includes('CIUDADANO') ||
    rolesContexto.includes('ESTUDIANTE')
  ) {
    return [];
  }
  try {
    const res = await pool.query<{ codigo_facultad: string; area_id: string | null }>(
      `SELECT DISTINCT df.codigo_facultad, df.area_id::text AS area_id
         FROM sigd_org.delegacion_facultad df
        WHERE df.usuario_delegado_id = $1::uuid
          AND df.revocado_en IS NULL
          AND df.estado IN ('VIGENTE', 'PROGRAMADA')
          AND df.vigente_desde <= now()
          AND df.vigente_hasta > now()
          AND NOT (df.codigo_facultad = ANY($2::text[]))
          AND EXISTS (
            SELECT 1
              FROM sigd_auth.cuenta_usuario cu_del
              JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu_del.id_usuario
              JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
              JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
              JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
             WHERE cu_del.id_usuario = df.autoridad_delegante_id
               AND cu_del.activo = TRUE
               AND ur.vigente_desde <= now()
               AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
               AND p.codigo = df.codigo_facultad
               AND (
                 (p.ambito = 'GLOBAL' AND ur.area_id IS NULL)
                 OR (df.area_id IS NOT NULL AND ur.area_id = df.area_id)
               )
          )`,
      [idUsuario, [...FACULTADES_NO_DELEGABLES_GUARD]],
    );
    return res.rows.map((r) => ({
      codigo: r.codigo_facultad,
      ambito: 'AREA' as const,
      areaId: r.area_id,
    }));
  } catch {
    return [];
  }
}

export async function obtenerAutorizacionCuenta(
  pool: Pool,
  idUsuario: string,
  idAsignacionContexto?: string | null,
  sesionId?: string | null,
  tokenVersion?: number | null,
): Promise<AutorizacionCuenta | null> {
  if (!z.string().uuid().safeParse(idUsuario).success) return null;
  if (idAsignacionContexto && !z.string().uuid().safeParse(idAsignacionContexto).success) return null;

  if (sesionId) {
    if (!z.string().uuid().safeParse(sesionId).success) return null;
    const sesRes = await pool.query<{ revocado_en: Date | string | null; expira_en?: Date | string | null }>(
      `SELECT revocado_en, expira_en
         FROM sigd_auth.sesion_usuario
        WHERE id_sesion = $1::uuid AND id_usuario = $2::uuid
        LIMIT 1`,
      [sesionId, idUsuario],
    );
    const sesFila = sesRes.rows[0];
    if (!sesFila || sesFila.revocado_en !== null || (sesFila.expira_en && new Date(sesFila.expira_en) <= new Date())) {
      return null;
    }
  }

  if (idAsignacionContexto && idAsignacionContexto === idUsuario) {
    const resPersonal = await pool.query<{ id_usuario: string; token_version?: string | number | null }>(
      `SELECT id_usuario, to_jsonb(cuenta_usuario)->>'token_version' AS token_version
         FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid AND activo = TRUE`,
      [idUsuario],
    );
    if (resPersonal.rows.length !== 1) return null;
    if (resPersonal.rows[0].token_version !== undefined && resPersonal.rows[0].token_version !== null) {
      if (
        typeof tokenVersion !== 'number' ||
        !Number.isInteger(tokenVersion) ||
        Number(resPersonal.rows[0].token_version) !== tokenVersion
      ) {
        return null;
      }
    }
    if (await esDireccionGeneralEnEjercicio(pool, idUsuario)) {
      return null;
    }
    return {
      roles: ['PERSONAL'],
      permisos: [],
      unidadOrganicaId: null,
      contextoActivoId: idUsuario,
      requiereSeleccionContexto: false,
      contextoRevocado: false,
    };
  }

  const params: unknown[] = [idUsuario];
  let filtroContexto = '';
  if (idAsignacionContexto) {
    params.push(idAsignacionContexto);
    filtroContexto = ' AND ur.id_usuario_rol = $2::uuid';
  }

  const { rows } = await pool.query<{
    roles: string[];
    permisos: PermisoInstitucional[];
    unidad_organica_id?: string | null;
    token_version?: string | number | null;
  }>(`
    SELECT COALESCE(json_agg(DISTINCT r.codigo ORDER BY r.codigo)
             FILTER (WHERE r.codigo IS NOT NULL), '[]') AS roles,
           COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
             'codigo', p.codigo, 'ambito', p.ambito, 'areaId', CASE WHEN p.ambito = 'AREA' THEN ur.area_id ELSE NULL END))
             FILTER (WHERE p.codigo IS NOT NULL
               AND NOT (r.codigo = 'CIUDADANO' AND p.codigo = 'EXPEDIENTE_LEER')
               AND NOT (r.codigo = 'ESTUDIANTE' AND p.codigo = 'EXPEDIENTE_LEER')), '[]') AS permisos,
           MIN(ur.area_id::text) AS unidad_organica_id,
           to_jsonb(cu)->>'token_version' AS token_version
      FROM sigd_auth.cuenta_usuario cu
      LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())${filtroContexto}
      LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
      LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
      LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
     WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
     GROUP BY cu.id_usuario`, params);
  if (!rows[0]) return null;
  if (rows[0].token_version !== undefined && rows[0].token_version !== null) {
    if (
      typeof tokenVersion !== 'number' ||
      !Number.isInteger(tokenVersion) ||
      Number(rows[0].token_version) !== tokenVersion
    ) {
      return null;
    }
  }

  const rawRoles = rows[0].roles;
  const rawPermisos = rows[0].permisos;
  const roles: string[] = Array.isArray(rawRoles)
    ? rawRoles
    : (typeof rawRoles === 'string' ? JSON.parse(rawRoles) : []);
  const permisos: PermisoInstitucional[] = Array.isArray(rawPermisos)
    ? rawPermisos
    : (typeof rawPermisos === 'string' ? JSON.parse(rawPermisos) : []);

  // Si se envió idAsignacionContexto pero no se encontraron roles vigentes en usuario_rol:
  if (idAsignacionContexto && roles.length === 0) {
    try {
      const m41Disponible = await esquemaM41DisponibleParaGuard(pool);
      const capQuery = await pool.query<{
        id_asignacion: string;
        codigo: string;
        area_id: string | null;
        permisos: PermisoInstitucional[];
      }>(
        `SELECT uc.id_usuario_capacidad::text AS id_asignacion,
                cs.codigo AS codigo,
                uc.area_id::text AS area_id,
                COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                  'codigo', p.codigo,
                  'ambito', p.ambito,
                  'areaId', uc.area_id
                )) FILTER (WHERE p.codigo IS NOT NULL), '[]'::jsonb) AS permisos
           FROM sigd_org.usuario_capacidad uc
           JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad AND cs.vigente = TRUE
           LEFT JOIN sigd_org.capacidad_permiso cp ON cp.id_capacidad = cs.id_capacidad
           LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = cp.permiso_id
          WHERE uc.id_usuario = $1::uuid
            AND uc.id_usuario_capacidad = $2::uuid
            AND uc.activo = TRUE
            AND uc.vigente_desde <= now()
            AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
          GROUP BY uc.id_usuario_capacidad, cs.codigo, uc.area_id`,
        [idUsuario, idAsignacionContexto],
      );

      if (capQuery.rows.length === 1) {
        const cap = capQuery.rows[0];
        const compatibleM41 = await contextoCompatibleConVinculoM41(pool, idUsuario, cap.codigo, m41Disponible);
        if (!compatibleM41) {
          return {
            roles: [],
            permisos: [],
            unidadOrganicaId: null,
            contextoActivoId: null,
            requiereSeleccionContexto: true,
            contextoRevocado: true,
          };
        }
        const rawPerms = Array.isArray(cap.permisos)
          ? cap.permisos
          : (typeof cap.permisos === 'string' ? JSON.parse(cap.permisos) : []);
        const permsLimpios = rawPerms.filter((p: PermisoInstitucional) => !PERMISOS_PROHIBIDOS_GESTOR_APOYO.has(p.codigo));
        const permsAjustados = permsLimpios.map((p: PermisoInstitucional) => ({
          ...p,
          ambito: 'AREA' as const,
          areaId: cap.area_id,
        }));
        const permsFinales = permsAjustados.length > 0 ? permsAjustados : [
          { codigo: 'EXPEDIENTE_LEER', ambito: 'AREA' as const, areaId: cap.area_id },
          { codigo: 'EXPEDIENTE_RECEPCIONAR', ambito: 'AREA' as const, areaId: cap.area_id },
          { codigo: 'EXPEDIENTE_DERIVAR', ambito: 'AREA' as const, areaId: cap.area_id },
          { codigo: 'EXPEDIENTE_ADJUNTAR', ambito: 'AREA' as const, areaId: cap.area_id },
        ];
        return {
          roles: [cap.codigo],
          permisos: permsFinales,
          unidadOrganicaId: cap.area_id,
          contextoActivoId: idAsignacionContexto,
          requiereSeleccionContexto: false,
          contextoRevocado: false,
        };
      }
    } catch {
      // Tabla o estructura de capacidades no presente en el entorno de prueba
    }

    // El contexto fue REVOCADO o ya no se encuentra vigente para esta cuenta activa.
    return {
      roles: [],
      permisos: [],
      unidadOrganicaId: null,
      contextoActivoId: null,
      requiereSeleccionContexto: true,
      contextoRevocado: true,
    };
  }

  // Regla TSK-1.0A: Si no se especificó un contexto activo (idAsignacionContexto es null)
  // y la cuenta tiene múltiples roles asignados (o carece de roles y permisos acreditados), NO se conceden permisos.
  const sinRolesNiPermisos = roles.length === 0 && permisos.length === 0;
  if (!idAsignacionContexto && (roles.length > 1 || sinRolesNiPermisos)) {
    return {
      roles: [],
      permisos: [],
      unidadOrganicaId: null,
      contextoActivoId: null,
      requiereSeleccionContexto: true,
      identidadIncompleta: sinRolesNiPermisos,
      contextoRevocado: false,
    };
  }

  // Regla A4 + Bloque F: En M41 activa, validar compatibilidad de vínculo, asignación vigente en área y encargaturas sin conflicto,
  // tanto con contexto explícito como cuando la cuenta posee rol único sin ctx firmado.
  if (roles.length === 1) {
    const areaContexto = rows[0].unidad_organica_id ?? permisos?.find(p => p.areaId !== null)?.areaId ?? null;
    const compatibleM41 = await contextoCompatibleConVinculoM41(pool, idUsuario, roles[0]);
    const asignacionVigente = await tieneAsignacionVigenteEnAreaSiExigible(pool, idUsuario, areaContexto);
    let conflictoEncargatura = false;
    if (areaContexto && esModeloIdentidadActivado()) {
      const coord = await evaluarCoordinacionEncargaturasUnidad(pool, { areaId: areaContexto });
      conflictoEncargatura = coord.conflictoContradictorio;
    }
    if (!compatibleM41 || !asignacionVigente || conflictoEncargatura) {
      return {
        roles: [],
        permisos: [],
        unidadOrganicaId: null,
        contextoActivoId: null,
        requiereSeleccionContexto: true,
        contextoRevocado: Boolean(idAsignacionContexto),
      };
    }
  }

  return {
    roles,
    permisos,
    unidadOrganicaId: rows[0].unidad_organica_id ?? permisos?.find(p => p.areaId !== null)?.areaId ?? null,
    contextoActivoId: idAsignacionContexto ?? null,
    requiereSeleccionContexto: false,
    contextoRevocado: false,
    versionToken:
      rows[0].token_version !== undefined && rows[0].token_version !== null
        ? Number(rows[0].token_version)
        : null,
  };
}

export async function exigirContextoValido(
  pool: Pool,
  idUsuario: string,
  contextoId?: string | null,
  sesionId?: string | null,
  tokenVersion?: number | null,
): Promise<AutorizacionCuenta> {
  const autorizacion = await obtenerAutorizacionCuenta(pool, idUsuario, contextoId, sesionId, tokenVersion);
  if (!autorizacion) {
    throw new ForbiddenError({ message: 'Cuenta institucional inactiva o no autorizada.' });
  }
  if (autorizacion.versionToken !== null && autorizacion.versionToken !== undefined && !sesionId) {
    throw new ForbiddenError({ message: 'Se requiere una sesión activa válida para operar.' });
  }
  if (contextoId && autorizacion.contextoRevocado) {
    throw new AppError({
      status: 403,
      code: 'CONTEXT_REVOKED',
      message: 'El contexto activo ha sido revocado o no se encuentra vigente. Debe seleccionar un contexto vigente.',
    });
  }
  return autorizacion;
}

export function tienePermisoGlobal(permisos: readonly PermisoInstitucional[], codigo: string): boolean {
  return permisos.some(p => p.codigo === codigo && p.ambito === 'GLOBAL' && p.areaId === null);
}

export function tienePermisoArea(permisos: readonly PermisoInstitucional[], codigo: string, areaId: string): boolean {
  return permisos.some(p => p.codigo === codigo && (
    (p.ambito === 'GLOBAL') ||
    (p.ambito === 'AREA' && p.areaId === areaId)
  ));
}

/**
 * Verifica si el usuario posee facultades vigentes de Super Administrador de Plataforma (Platform RBAC).
 * Invoca la función rectora sigd_auth.fn_es_super_admin(UUID) de forma segura.
 */
export async function esSuperAdmin(pool: Pool, idUsuario: string): Promise<boolean> {
  if (!z.string().uuid().safeParse(idUsuario).success) return false;
  try {
    const res = await pool.query<{ es_super_admin: boolean }>(
      'SELECT sigd_auth.fn_es_super_admin($1::uuid) AS es_super_admin',
      [idUsuario],
    );
    return Boolean(res.rows[0]?.es_super_admin);
  } catch {
    return false;
  }
}

export const ROLES_FIRMA = ['DIRECTOR'] as const;

export interface FacultadFirma {
  puedeFirmar: boolean;
  roles: string[];
  facultadGlobal: boolean;
  tiposAutorizados: string[];
  motivo: string | null;
}

/**
 * Verifica las facultades legales de despacho del funcionario (Art. 5 del
 * Reglamento de Firmas): rol institucional DIRECTOR o facultad de
 * despacho vigente en `sigd_org.facultad_despacho`, incluidas las suplencias
 * registradas en `sigd_org.encargatura_despacho`.
 */
export async function verificarFacultadFirma(
  pool: Pool,
  idUsuario: string,
  _rolesDeclarados: string[] = [],
  contextoId?: string | null,
): Promise<FacultadFirma> {
  if ((contextoId && contextoId === idUsuario) || _rolesDeclarados.includes('PERSONAL')) {
    return {
      puedeFirmar: false,
      roles: [],
      facultadGlobal: false,
      tiposAutorizados: [],
      motivo: 'El contexto PERSONAL corresponde a actuaciones como solicitante y no habilita firma institucional.',
    };
  }

  let resultado: {
    rows: Array<{
      rol_codigo: string | null;
      rol_area_id: string | null;
      tipo_resolucion: string | null;
      vigente: boolean;
      motivo_no_habilitado: string | null;
    }>;
  };

  try {
    resultado = await pool.query<{
      rol_codigo: string | null;
      rol_area_id: string | null;
      tipo_resolucion: string | null;
      vigente: boolean;
      motivo_no_habilitado: string | null;
    }>(
      `SELECT r.codigo AS rol_codigo, ur.area_id AS rol_area_id, f.tipo_resolucion, f.vigente, f.motivo_no_habilitado
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario AND cu.activo = TRUE
         LEFT JOIN sigd_org.facultad_despacho f
                ON f.usuario_id = ur.id_usuario
               AND f.cargo_id IS NOT NULL
        WHERE ur.id_usuario = $1
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
       UNION ALL
       SELECT NULL AS rol_codigo, NULL::uuid AS rol_area_id, e.tipo_resolucion, e.vigente, e.motivo_no_habilitado
         FROM sigd_org.encargatura_despacho e
        WHERE e.usuario_id = $1
          AND EXISTS (SELECT 1 FROM sigd_auth.cuenta_usuario cu
                       WHERE cu.id_usuario = e.usuario_id AND cu.activo = TRUE)
          AND e.vigente
          AND e.revocado_en IS NULL
          AND e.titular_usuario_id IS DISTINCT FROM $1
          AND e.inicio <= now()
          AND (e.fin IS NULL OR e.fin > now())`,
      [idUsuario],
    );
  } catch (error: any) {
    if (error?.code === '42501') {
      const resRoles = await pool.query<{ rol_codigo: string; rol_area_id: string | null }>(
        `SELECT r.codigo AS rol_codigo, ur.area_id AS rol_area_id
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario AND cu.activo = TRUE
          WHERE ur.id_usuario = $1
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
        [idUsuario],
      );
      resultado = {
        rows: resRoles.rows.map((r) => ({
          rol_codigo: r.rol_codigo,
          rol_area_id: r.rol_area_id,
          tipo_resolucion: null,
          vigente: false,
          motivo_no_habilitado: 'Privilegios de almacenamiento insuficientes para verificar sigd_org.facultad_despacho / encargatura_despacho.',
        })),
      };
    } else {
      throw error;
    }
  }

  const roles = new Set<string>();
  const rolesGlobales = new Set<string>();
  const tipos = new Set<string>();
  let facultadGlobal = false;
  let motivo: string | null = null;

  for (const fila of resultado.rows) {
    if (fila.rol_codigo) {
      roles.add(fila.rol_codigo);
      if (fila.rol_area_id == null) rolesGlobales.add(fila.rol_codigo);
    }
    if (!fila.vigente) {
      motivo ??= fila.motivo_no_habilitado;
      continue;
    }
    if (fila.tipo_resolucion === null) facultadGlobal = true;
    else tipos.add(fila.tipo_resolucion);
  }

  const rolFirmante = [...rolesGlobales].some((rol) => (ROLES_FIRMA as readonly string[]).includes(rol));
  const tieneRolDirector = roles.has('DIRECTOR');
  const tieneFacultadDespacho = resultado.rows.some(
    (r) => r.rol_codigo !== null && r.rol_codigo !== 'ADMINISTRADOR' && r.vigente === true,
  );
  const tieneEncargatura = resultado.rows.some((r) => r.rol_codigo === null && r.vigente);

  // Segregación institucional: ADMINISTRADOR es un rol técnico de plataforma/usuarios sin facultades de firma.
  // La firma institucional de resoluciones/certificados requiere rol DIRECTOR, facultad_despacho o encargatura vigente.
  const habilitadoParaFirmar = tieneRolDirector || tieneFacultadDespacho || tieneEncargatura;
  const puedeFirmar = habilitadoParaFirmar && (rolFirmante || facultadGlobal || tipos.size > 0);

  if (!habilitadoParaFirmar && (roles.has('ADMINISTRADOR') || roles.size > 0)) {
    motivo ??= 'El usuario no posee rol DIRECTOR ni encargatura de despacho vigente para suscribir resoluciones.';
  }

  return {
    puedeFirmar,
    roles: [...roles],
    facultadGlobal: puedeFirmar && (facultadGlobal || rolFirmante),
    tiposAutorizados: puedeFirmar ? [...tipos] : [],
    motivo,
  };
}
