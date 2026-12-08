/**
 * Endpoints #1, #2, #3, #4 del catálogo REST — Autenticación Centralizada y Perfil
 * Responsables: B_SEGUNDO (Segundo), B_TAPULLIMA (Tania), B_JAIR (Jair)
 * Subdominio: IdentiCore / Auth (sigd_auth)
 *
 *   #1  POST /api/v1/auth/login    — Autenticación con verificación de hash y emisión de JWT dual
 *   #2  POST /api/v1/auth/logout   — Cierre de sesión y revocación de refresh token
 *   #3  POST /api/v1/auth/refresh  — Rotación de tokens con validación de vigencia
 *   #4  GET  /api/v1/auth/me       — Perfil y facultades institucionales del usuario autenticado
 *       GET  /api/v1/auth/perfil   — Alias de compatibilidad frontend
 *
 * ALINEACIÓN DDL POSTGRESQL 18:
 * - sigd_auth.cuenta_usuario: usuario, correo (no username ni correo_institucional; sin bloqueado_hasta).
 * - sigd_auth.persona_natural: nombre_completo (no apellido_paterno / apellido_materno).
 * - sigd_org.usuario_rol: rol_id, (vigente_hasta IS NULL OR vigente_hasta > now()) (no id_rol ni estado).
 * - sigd_org.rol_sistema: rol_id (no id_rol).
 * - sigd_auth.sesion_usuario: propagación y log de errores sin .catch(() => null).
 */

import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { firmarTokenAcceso, extraerTokenBearer, verificarTokenAcceso } from '../../core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../core/auth/session-revocation.guard.js';
import { AppError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import { Argon2Service } from './argon2.service.js';
import { loginRateLimiter } from '../../middleware/rate-limiter.middleware.js';
import { actualizarPerfilSchema, cambiarPasswordSchema, PerfilCiudadanoService } from './perfilCiudadano.service.js';

const loginSchema = z.object({
  identificador: z.string().min(3).max(100),
  password: z.string().min(6).max(128),
  contexto: z.enum(['PERSONAL', 'INSTITUCIONAL']).optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20),
});

async function verificarHashPassword(passwordPlana: string, hashAlmacenado: string): Promise<boolean> {
  return Argon2Service.verify(hashAlmacenado, passwordPlana);
}

function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const ORDEN_JERARQUIA_ROL_SQL = `CASE r.codigo
  WHEN 'SUPERADMINISTRADOR' THEN 0 WHEN 'ADMINISTRADOR' THEN 1 WHEN 'DIRECTOR' THEN 2
  WHEN 'SECRETARIO' THEN 3 WHEN 'ESPECIALISTA' THEN 4
  WHEN 'TESORERIA' THEN 5 WHEN 'MESA_PARTES' THEN 5 WHEN 'CIUDADANO' THEN 6 ELSE 7 END`;

interface VinculoResumenAuth {
  idVinculo: string;
  codigo: string;
  nombre: string;
  categoriaActor: string;
  estado: string;
  verificado: boolean;
  fuenteVerificacion: string | null;
}

interface HabilitacionResumenAuth {
  habilitacionId: string;
  rolCodigo: string;
  areaId: string | null;
  facultades: string[];
  ambitoDelegado: Record<string, unknown>;
  fechaInicio: string;
  fechaFin: string | null;
  motivo: string;
}

interface CapacidadesContextoUsuario {
  condicionActor: 'EXTERNO' | 'INTERNO';
  tieneCapacidadInstitucional: boolean;
  rolInstitucional?: string;
  areaIdInstitucional?: string | null;
  perfiles: string[];
  permisos: string[];
  vinculos: VinculoResumenAuth[];
  habilitacionesActivas: HabilitacionResumenAuth[];
  ambitoDelegado: Record<string, unknown>;
  contextosDisponibles: Array<{
    tipo: 'PERSONAL' | 'INSTITUCIONAL';
    descripcion: string;
    rol?: string;
    areaId?: string;
    perfiles?: string[];
  }>;
}

/**
 * Resuelve condición del actor, vínculos institucionales verificados, habilitaciones
 * laborales/operativas vigentes, perfiles y delegaciones activas para descubrimiento
 * seguro de contextos y sincronización de sesión.
 */
async function resolverCapacidadesUsuario(
  pool: Pool,
  idUsuario: string,
  idPersona: string | null,
  fallbackRol?: string | null,
  fallbackAreaId?: string | null,
  condicionCuentaDirecta?: string | null,
): Promise<CapacidadesContextoUsuario> {
  const safeQuery = async <T = any>(sql: string, params: any[]): Promise<{ rows: T[] }> => {
    try {
      const r = await pool.query(sql, params);
      return r && Array.isArray(r.rows) ? (r as { rows: T[] }) : { rows: [] };
    } catch {
      return { rows: [] };
    }
  };

  let condicionActor: 'EXTERNO' | 'INTERNO' =
    condicionCuentaDirecta === 'INTERNO' ? 'INTERNO' : 'EXTERNO';
  let vinculos: VinculoResumenAuth[] = [];
  let habilitacionesActivas: HabilitacionResumenAuth[] = [];
  let sistemaHabilitacionesActivo = false;
  let tieneHistorialHabilitacion = false;

  const { rows: rolesRows } = await safeQuery<{ codigo: string; area_id: string | null }>(
    `SELECT r.codigo, ur.area_id
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
      WHERE ur.id_usuario = $1::uuid
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      ORDER BY ${ORDEN_JERARQUIA_ROL_SQL}`,
    [idUsuario],
  );

  const { rows: perfilesRows } = await safeQuery<{
    codigo: string;
    area_id: string | null;
    scope: string;
    permisos: string[];
  }>(
    `SELECT p.codigo,
            ap.area_id,
            ap.scope,
            COALESCE(
              array_agg(ps.codigo) FILTER (WHERE ps.codigo IS NOT NULL),
              '{}'::text[]
            ) AS permisos
       FROM sigd_org.asignacion_perfil_operativo ap
       JOIN sigd_org.perfil_operativo p ON p.perfil_id = ap.perfil_id
       LEFT JOIN sigd_org.perfil_permiso pp ON pp.perfil_id = p.perfil_id
       LEFT JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = pp.permiso_id
      WHERE ap.id_usuario = $1::uuid
        AND ap.estado = 'ACTIVO'
        AND p.vigente = TRUE
        AND ap.vigente_desde <= now()
        AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
      GROUP BY ap.id_asignacion_perfil, p.codigo, ap.area_id, ap.scope`,
    [idUsuario],
  );

  const permisosSet = new Set<string>(perfilesRows.flatMap((p) => p.permisos ?? []));
  const { rows: delegRows } = await safeQuery<{ tipo_actuacion: string | null }>(
    `SELECT UPPER(COALESCE(rt.alcance->>'tipoActuacion', '')) AS tipo_actuacion
       FROM sigd_org.responsabilidad_temporal rt
      WHERE (rt.id_usuario = $1::uuid OR ($2::uuid IS NOT NULL AND rt.id_persona = $2::uuid))
        AND rt.estado = 'ACTIVO'
        AND rt.tipo_responsabilidad = 'DELEGACION'
        AND rt.vigente_desde <= now()
        AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > now())`,
    [idUsuario, idPersona],
  );

  for (const del of delegRows) {
    if (del.tipo_actuacion === 'DERIVACION' || del.tipo_actuacion === 'TODAS') {
      permisosSet.add('EXPEDIENTE_DERIVAR');
    }
    if (del.tipo_actuacion === 'FIRMA' || del.tipo_actuacion === 'TODAS') {
      permisosSet.add('FIRMA_FIRMAR');
    }
  }

  const { rows: asigRows } = await safeQuery<{ area_id: string }>(
    `SELECT a.area_id
       FROM sigd_org.asignacion_personal a
      WHERE (a.id_usuario = $1::uuid OR ($2::uuid IS NOT NULL AND a.id_persona = $2::uuid))
        AND a.estado = 'ACTIVO'
        AND a.vigente_desde <= now()
        AND (a.vigente_hasta IS NULL OR a.vigente_hasta > now())`,
    [idUsuario, idPersona],
  );

  if (idPersona) {
    const vincRes = await safeQuery<{
      id_vinculo: string;
      codigo: string;
      nombre: string;
      categoria_actor: string;
      estado: string;
      verificado: boolean;
      fuente_verificacion: string | null;
    }>(
      `SELECT vi.id_vinculo, tv.codigo, tv.nombre, tv.categoria_actor,
              vi.estado, COALESCE(vi.verificado, FALSE) AS verificado, vi.fuente_verificacion
         FROM sigd_auth.vinculo_institucional vi
         JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
        WHERE vi.id_persona = $1::uuid
          AND vi.estado = 'ACTIVO'
          AND (vi.vigente_hasta IS NULL OR vi.vigente_hasta > now())
        ORDER BY vi.verificado DESC, vi.creado_en DESC`,
      [idPersona],
    );
    vinculos = vincRes.rows.map((v) => ({
      idVinculo: v.id_vinculo,
      codigo: v.codigo,
      nombre: v.nombre,
      categoriaActor: v.categoria_actor,
      estado: v.estado,
      verificado: Boolean(v.verificado),
      fuenteVerificacion: v.fuente_verificacion ?? null,
    }));
  }

  const metaHabRes = await safeQuery<{
    sistema_habilitaciones_activo: boolean;
    tiene_historial_habilitacion: boolean;
  }>(
    `SELECT EXISTS (SELECT 1 FROM sigd_org.habilitacion_institucional) AS sistema_habilitaciones_activo,
            EXISTS (SELECT 1 FROM sigd_org.habilitacion_institucional WHERE id_usuario = $1::uuid) AS tiene_historial_habilitacion`,
    [idUsuario],
  );
  sistemaHabilitacionesActivo = Boolean(metaHabRes.rows[0]?.sistema_habilitaciones_activo);
  tieneHistorialHabilitacion = Boolean(metaHabRes.rows[0]?.tiene_historial_habilitacion);

  if (sistemaHabilitacionesActivo) {
    const habRes = await safeQuery<{
      habilitacion_id: string;
      rol_codigo: string;
      area_id: string | null;
      facultades: unknown;
      ambito_delegado: unknown;
      fecha_inicio: Date;
      fecha_fin: Date | null;
      motivo: string;
    }>(
      `SELECT h.habilitacion_id, r.codigo AS rol_codigo, h.area_id,
              h.facultades, h.ambito_delegado, h.fecha_inicio, h.fecha_fin, h.motivo
         FROM sigd_org.habilitacion_institucional h
         JOIN sigd_org.rol_sistema r ON r.rol_id = h.rol_id
        WHERE h.id_usuario = $1::uuid
          AND h.estado = 'ACTIVA'
          AND h.fecha_inicio <= clock_timestamp()
          AND (h.fecha_fin IS NULL OR h.fecha_fin > clock_timestamp())
        ORDER BY ${ORDEN_JERARQUIA_ROL_SQL}, h.creado_en DESC`,
      [idUsuario],
    );
    habilitacionesActivas = habRes.rows.map((h) => ({
      habilitacionId: h.habilitacion_id,
      rolCodigo: h.rol_codigo,
      areaId: h.area_id ?? null,
      facultades: Array.isArray(h.facultades) ? h.facultades.map((f) => String(f)) : [],
      ambitoDelegado:
        h.ambito_delegado && typeof h.ambito_delegado === 'object'
          ? (h.ambito_delegado as Record<string, unknown>)
          : {},
      fechaInicio: new Date(h.fecha_inicio).toISOString(),
      fechaFin: h.fecha_fin ? new Date(h.fecha_fin).toISOString() : null,
      motivo: h.motivo,
    }));
  }

  for (const hab of habilitacionesActivas) {
    for (const fac of hab.facultades) {
      permisosSet.add(fac);
    }
  }

  // Regla estricta cuando el sistema de habilitaciones está activo (BD real):
  // ser ESTUDIANTE, EGRESADO, TITULADO, POSTULANTE o DOCENTE sin habilitación institucional vigente
  // NO concede acceso institucional ni bandeja de expedientes.
  const capacidadPorTablaHabilitacion = habilitacionesActivas.length > 0;
  const capacidadLegacySinTablaHabilitacion =
    !sistemaHabilitacionesActivo &&
    !tieneHistorialHabilitacion &&
    (Boolean(fallbackRol && fallbackRol !== 'CIUDADANO') ||
      rolesRows.some((r) => r.codigo !== 'CIUDADANO') ||
      perfilesRows.length > 0 ||
      asigRows.length > 0);

  const tieneCapacidadInstitucional =
    capacidadPorTablaHabilitacion || capacidadLegacySinTablaHabilitacion;

  const rolInstitucional = tieneCapacidadInstitucional
    ? (habilitacionesActivas[0]?.rolCodigo ??
      rolesRows.find((r) => r.codigo !== 'CIUDADANO')?.codigo ??
      (fallbackRol && fallbackRol !== 'CIUDADANO' ? fallbackRol : undefined))
    : undefined;

  const areaIdInstitucional = tieneCapacidadInstitucional
    ? (habilitacionesActivas[0]?.areaId ??
      rolesRows.find((r) => r.codigo !== 'CIUDADANO')?.area_id ??
      fallbackAreaId ??
      perfilesRows.find((p) => p.area_id)?.area_id ??
      asigRows[0]?.area_id ??
      null)
    : null;

  const perfiles = tieneCapacidadInstitucional ? perfilesRows.map((p) => p.codigo) : [];
  const permisos = tieneCapacidadInstitucional ? Array.from(permisosSet) : [];
  const ambitoDelegado = habilitacionesActivas[0]?.ambitoDelegado ?? {};
  const contextosDisponibles: CapacidadesContextoUsuario['contextosDisponibles'] = [];

  if (tieneCapacidadInstitucional) {
    contextosDisponibles.push({
      tipo: 'INSTITUCIONAL',
      descripcion: 'Gestión institucional, despacho y operación funcional',
      rol: rolInstitucional ?? 'ESPECIALISTA',
      areaId: areaIdInstitucional ?? undefined,
      perfiles,
    });
  }

  contextosDisponibles.push({
    tipo: 'PERSONAL',
    descripcion: 'Trámites personales, consulta ciudadana y casilla electrónica',
    rol: 'CIUDADANO',
  });

  return {
    condicionActor,
    tieneCapacidadInstitucional,
    rolInstitucional,
    areaIdInstitucional,
    perfiles,
    permisos,
    vinculos,
    habilitacionesActivas,
    ambitoDelegado,
    contextosDisponibles,
  };
}

export function crearRouterAuth(pool: Pool): Router {
  const router = Router();

  // #1 — POST /auth/login (con rate limiting contra ataques de fuerza bruta SEC-10)
  router.post('/auth/login', loginRateLimiter, async (req: Request, res: Response) => {
    const datos = loginSchema.parse(req.body);

    const query = `
      SELECT c.id_usuario, c.id_persona, c.usuario, c.correo,
             c.password_hash, c.activo,
             COALESCE(c.token_version, 1) AS token_version,
             COALESCE(c.condicion_actor, 'EXTERNO') AS condicion_actor,
             COALESCE(c.estado_cuenta, CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
             COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo,
             COALESCE(r.codigo, 'CIUDADANO') AS rol_codigo,
             COALESCE(ur.area_id, p.area_id) AS area_id
        FROM sigd_auth.cuenta_usuario c
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
       WHERE (c.usuario = $1 OR c.correo = $1)
       ORDER BY ${ORDEN_JERARQUIA_ROL_SQL}
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [datos.identificador.trim()]);
    const usuario = resultado.rows[0];

    if (!usuario) {
      throw new UnauthorizedError({
        detail: 'Credenciales inválidas. Verifique su usuario o contraseña institucional.',
      });
    }

    if (usuario.activo === false || (typeof usuario.estado_cuenta === 'string' && usuario.estado_cuenta !== 'ACTIVA')) {
      throw new AppError({
        status: 403,
        code: 'ACCOUNT_DISABLED',
        message: 'Cuenta deshabilitada.',
        detail: 'Su cuenta institucional se encuentra suspendida o deshabilitada.',
      });
    }

    const passwordValida = await verificarHashPassword(datos.password, usuario.password_hash);
    if (!passwordValida) {
      throw new UnauthorizedError({
        detail: 'Credenciales inválidas. Verifique su usuario o contraseña institucional.',
      });
    }

    const rol = usuario.rol_codigo ?? 'CIUDADANO';
    const capacidadesLogin = await resolverCapacidadesUsuario(
      pool,
      usuario.id_usuario,
      usuario.id_persona,
      rol,
      usuario.area_id,
      usuario.condicion_actor,
    );
    const {
      condicionActor,
      tieneCapacidadInstitucional,
      rolInstitucional,
      areaIdInstitucional,
      perfiles: perfilesInstitucionales,
      permisos: permisosInstitucionales,
      vinculos,
      habilitacionesActivas,
      ambitoDelegado,
      contextosDisponibles,
    } = capacidadesLogin;

    // Selección de contexto legítimo y seguro
    const contextoSolicitado = datos.contexto;
    let contextoEfectivo: 'PERSONAL' | 'INSTITUCIONAL';
    let rolEfectivo: string;
    let areaIdEfectivo: string | undefined;

    if (contextoSolicitado === 'PERSONAL') {
      contextoEfectivo = 'PERSONAL';
      rolEfectivo = 'CIUDADANO';
      areaIdEfectivo = undefined;
    } else if (contextoSolicitado === 'INSTITUCIONAL') {
      if (!tieneCapacidadInstitucional) {
        throw new AppError({
          status: 403,
          code: 'INSTITUTIONAL_CONTEXT_NOT_AVAILABLE',
          message: 'Contexto institucional no disponible.',
          detail: 'La cuenta no posee una habilitación institucional activa ni facultades operativas vigentes.',
        });
      }
      contextoEfectivo = 'INSTITUCIONAL';
      rolEfectivo = rolInstitucional ?? 'ESPECIALISTA';
      areaIdEfectivo = areaIdInstitucional ?? undefined;
    } else {
      if (tieneCapacidadInstitucional) {
        contextoEfectivo = 'INSTITUCIONAL';
        rolEfectivo = rolInstitucional ?? 'ESPECIALISTA';
        areaIdEfectivo = areaIdInstitucional ?? undefined;
      } else {
        contextoEfectivo = 'PERSONAL';
        rolEfectivo = 'CIUDADANO';
        areaIdEfectivo = undefined;
      }
    }

    const tokenVersion = Number(usuario.token_version ?? 1);
    const accessToken = firmarTokenAcceso({
      sub: usuario.id_usuario,
      roles: [rolEfectivo],
      expiraSegundos: 900,
      tv: tokenVersion,
      ctx: contextoEfectivo,
    });

    const refreshToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashRefreshToken(refreshToken);
    const expiraEn = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    try {
      await pool.query(
        `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, ip_origen, user_agent, expira_en)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (refresh_token) DO NOTHING;`,
        [usuario.id_usuario, tokenHash, req.ip ?? null, req.get('user-agent') ?? null, expiraEn],
      );
    } catch (error) {
      console.error('[AUTH] Error al persistir sesión de usuario en sigd_auth.sesion_usuario:', error);
      throw error;
    }

    res.status(200).json({
      accessToken,
      refreshToken,
      contextoActivo: contextoEfectivo,
      contextos: contextosDisponibles,
      usuario: {
        id: usuario.id_usuario,
        idPersona: usuario.id_persona,
        nombreCompleto: usuario.nombre_completo,
        correo: usuario.correo ?? `${usuario.usuario}@iestp-suiza.edu.pe`,
        rol: rolEfectivo,
        contexto: contextoEfectivo,
        areaId: areaIdEfectivo,
        condicionActor,
        vinculos,
        habilitacionesActivas: contextoEfectivo === 'INSTITUCIONAL' ? habilitacionesActivas : [],
        ambitoDelegado: contextoEfectivo === 'INSTITUCIONAL' ? ambitoDelegado : {},
        perfiles: contextoEfectivo === 'INSTITUCIONAL' ? perfilesInstitucionales : [],
        permisos: contextoEfectivo === 'INSTITUCIONAL' ? permisosInstitucionales : [],
      },
    });
  });

  // #1.1 — POST /auth/contexto (cambio explícito de contexto operativo)
  router.post('/auth/contexto', async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });
    }
    const claims = verificarTokenAcceso(token);
    await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });

    const schema = z.object({
      contexto: z.enum(['PERSONAL', 'INSTITUCIONAL']),
    });
    const { contexto } = schema.parse(req.body);

    const { rows: uRows } = await pool.query<{
      id_usuario: string;
      id_persona: string;
      usuario: string;
      correo: string;
      activo: boolean;
      estado_cuenta: string;
      token_version: number;
      nombre_completo: string;
    }>(
      `SELECT c.id_usuario, c.id_persona, c.usuario, c.correo, c.activo,
              COALESCE(c.estado_cuenta, CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
              COALESCE(c.token_version, 1) AS token_version,
              COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo
         FROM sigd_auth.cuenta_usuario c
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        WHERE c.id_usuario = $1::uuid`,
      [claims.sub]
    );
    const user = uRows[0];
    if (!user || user.activo === false || (typeof user.estado_cuenta === 'string' && user.estado_cuenta !== 'ACTIVA')) {
      throw new AppError({
        status: 403,
        code: 'ACCOUNT_DISABLED',
        message: 'Cuenta deshabilitada.',
      });
    }

    const tokenVersion = Number(user.token_version ?? 1);
    const capacidades = await resolverCapacidadesUsuario(
      pool,
      user.id_usuario,
      user.id_persona,
    );

    if (contexto === 'PERSONAL') {
      const nuevoToken = firmarTokenAcceso({
        sub: user.id_usuario,
        roles: ['CIUDADANO'],
        expiraSegundos: 900,
        tv: tokenVersion,
        ctx: 'PERSONAL',
      });
      res.status(200).json({
        ok: true,
        accessToken: nuevoToken,
        contextoActivo: 'PERSONAL',
        contextos: capacidades.contextosDisponibles,
        usuario: {
          id: user.id_usuario,
          idPersona: user.id_persona,
          nombreCompleto: user.nombre_completo,
          rol: 'CIUDADANO',
          contexto: 'PERSONAL',
          areaId: null,
          cargoId: null,
          condicionActor: capacidades.condicionActor,
          vinculos: capacidades.vinculos,
          habilitacionesActivas: [],
          ambitoDelegado: {},
          perfiles: [],
          permisos: [],
        },
      });
      return;
    }

    if (!capacidades.tieneCapacidadInstitucional) {
      throw new AppError({
        status: 403,
        code: 'INSTITUTIONAL_CONTEXT_NOT_AVAILABLE',
        message: 'No posee habilitación ni facultades institucionales activas.',
      });
    }

    const rolInst = capacidades.rolInstitucional ?? 'ESPECIALISTA';
    const areaInst = capacidades.areaIdInstitucional;

    const nuevoToken = firmarTokenAcceso({
      sub: user.id_usuario,
      roles: [rolInst],
      expiraSegundos: 900,
      tv: tokenVersion,
      ctx: 'INSTITUCIONAL',
    });

    res.status(200).json({
      ok: true,
      accessToken: nuevoToken,
      contextoActivo: 'INSTITUCIONAL',
      contextos: capacidades.contextosDisponibles,
      usuario: {
        id: user.id_usuario,
        idPersona: user.id_persona,
        nombreCompleto: user.nombre_completo,
        rol: rolInst,
        contexto: 'INSTITUCIONAL',
        areaId: areaInst ?? undefined,
        condicionActor: capacidades.condicionActor,
        vinculos: capacidades.vinculos,
        habilitacionesActivas: capacidades.habilitacionesActivas,
        ambitoDelegado: capacidades.ambitoDelegado,
        perfiles: capacidades.perfiles,
        permisos: capacidades.permisos,
      },
    });
  });

  // #2 — POST /auth/logout
  router.post('/auth/logout', async (req: Request, res: Response) => {
    const { refreshToken } = refreshSchema.parse(req.body);
    const tokenHash = hashRefreshToken(refreshToken);

    try {
      await pool.query(
        `UPDATE sigd_auth.sesion_usuario
            SET revocado_en = now()
          WHERE (refresh_token = $1 OR refresh_token = $2) AND revocado_en IS NULL;`,
        [tokenHash, refreshToken],
      );
    } catch (error) {
      console.error('[AUTH] Error al revocar sesión en sigd_auth.sesion_usuario:', error);
      throw error;
    }

    res.status(200).json({ ok: true, mensaje: 'Sesión cerrada correctamente' });
  });

  // #3 — POST /auth/refresh
  router.post('/auth/refresh', async (req: Request, res: Response) => {
    const { refreshToken } = refreshSchema.parse(req.body);
    const tokenHash = hashRefreshToken(refreshToken);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const query = `
        SELECT s.id_usuario, s.expira_en, s.revocado_en, c.activo, c.id_persona,
               COALESCE(c.token_version, 1) AS token_version,
               COALESCE(c.estado_cuenta, CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
               COALESCE(r.codigo, 'CIUDADANO') AS rol_codigo
          FROM sigd_auth.sesion_usuario s
          JOIN sigd_auth.cuenta_usuario c ON c.id_usuario = s.id_usuario
          LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = s.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
         WHERE (s.refresh_token = $1 OR s.refresh_token = $2)
         ORDER BY ${ORDEN_JERARQUIA_ROL_SQL}
         FOR UPDATE OF s
         LIMIT 1;
      `;

      const resultado = await cliente.query(query, [tokenHash, refreshToken]);
      const sesion = resultado.rows[0];

      if (!sesion || sesion.revocado_en !== null || new Date(sesion.expira_en) < new Date()) {
        await cliente.query('ROLLBACK');
        throw new UnauthorizedError({
          detail: 'El token de refresco es inválido o ha expirado. Inicie sesión nuevamente.',
        });
      }

      if (sesion.activo === false || (sesion.estado_cuenta && sesion.estado_cuenta !== 'ACTIVA')) {
        await cliente.query('ROLLBACK');
        throw new AppError({
          status: 403,
          code: 'ACCOUNT_DISABLED',
          message: 'Cuenta deshabilitada.',
          detail: 'Su cuenta institucional se encuentra suspendida o deshabilitada.',
        });
      }

      const capacidadesRefresh = await resolverCapacidadesUsuario(
        pool,
        sesion.id_usuario,
        sesion.id_persona ?? null,
        sesion.rol_codigo,
      );
      const ctxRefresh: 'PERSONAL' | 'INSTITUCIONAL' =
        capacidadesRefresh.tieneCapacidadInstitucional ? 'INSTITUCIONAL' : 'PERSONAL';
      const rolRefresh =
        ctxRefresh === 'INSTITUCIONAL'
          ? (capacidadesRefresh.rolInstitucional ?? sesion.rol_codigo ?? 'CIUDADANO')
          : 'CIUDADANO';

      const nuevoAccessToken = firmarTokenAcceso({
        sub: sesion.id_usuario,
        roles: [rolRefresh],
        expiraSegundos: 900,
        tv: Number(sesion.token_version ?? 1),
        ctx: ctxRefresh,
      });

      const nuevoRefreshToken = crypto.randomBytes(32).toString('hex');
      const nuevoHash = hashRefreshToken(nuevoRefreshToken);
      const nuevaExpira = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      // Rotación atómica de refresh token bajo lock exclusivo (SEC-07)
      await cliente.query(
        `UPDATE sigd_auth.sesion_usuario
            SET revocado_en = now()
          WHERE (refresh_token = $1 OR refresh_token = $2);`,
        [tokenHash, refreshToken],
      );

      await cliente.query(
        `INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, ip_origen, user_agent, expira_en)
         VALUES ($1, $2, $3, $4, $5);`,
        [sesion.id_usuario, nuevoHash, req.ip ?? null, req.get('user-agent') ?? null, nuevaExpira],
      );

      await cliente.query('COMMIT');

      res.status(200).json({
        accessToken: nuevoAccessToken,
        refreshToken: nuevoRefreshToken,
      });
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      cliente.release();
    }
  });

  // #4 — GET /auth/me & alias /auth/perfil
  const handlerPerfil = async (req: Request, res: Response) => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) {
      throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });
    }

    const claims = verificarTokenAcceso(token);
    await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });

    const query = `
      SELECT c.id_usuario, c.id_persona, c.usuario, c.correo, c.activo,
             COALESCE(c.estado_cuenta, CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
             COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo,
             pers.id_documento AS numero_documento,
             CASE WHEN pers.tipo = 'JURIDICA' THEN 'RUC'
                  WHEN pers.id_documento ~ '^[0-9]{8}$' THEN 'DNI'
                  ELSE 'CE' END AS tipo_documento,
             COALESCE(pn.nombres, pj.razon_social) AS nombres,
             pn.apellidos,
             pers.direccion,
             COALESCE(r.codigo, 'CIUDADANO') AS rol_codigo,
             COALESCE(ur.area_id, p.area_id) AS area_id,
             p.cargo_id, COALESCE(pn.telefono, p.telefono) AS telefono
        FROM sigd_auth.cuenta_usuario c
        JOIN sigd_auth.persona pers ON pers.id_persona = c.id_persona
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = c.id_persona
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = c.id_persona
        LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
        LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
       WHERE c.id_usuario = $1
       ORDER BY ${ORDEN_JERARQUIA_ROL_SQL}
       LIMIT 1;
    `;

    const resultado = await pool.query(query, [claims.sub]);
    const usuario = resultado.rows[0];

    if (!usuario || usuario.activo === false || (typeof usuario.estado_cuenta === 'string' && usuario.estado_cuenta !== 'ACTIVA')) {
      throw new UnauthorizedError({ detail: 'Usuario no encontrado, suspendido o sesión caducada.' });
    }

    const capacidades = await resolverCapacidadesUsuario(
      pool,
      usuario.id_usuario,
      usuario.id_persona,
      usuario.rol_codigo,
      usuario.area_id,
    );

    const tokenEnPersonal =
      (claims.roles ?? []).length > 0 &&
      claims.roles.every((r) => r.toUpperCase() === 'CIUDADANO');
    const contextoActivo: 'PERSONAL' | 'INSTITUCIONAL' =
      tokenEnPersonal || !capacidades.tieneCapacidadInstitucional ? 'PERSONAL' : 'INSTITUCIONAL';

    res.status(200).json({
      id: usuario.id_usuario,
      idPersona: usuario.id_persona,
      usuario: usuario.usuario,
      username: usuario.usuario,
      usernameConfigurado: Boolean(usuario.usuario && usuario.usuario !== usuario.numero_documento),
      nombreCompleto: usuario.nombre_completo,
      correo: usuario.correo,
      rol: contextoActivo === 'INSTITUCIONAL' ? (capacidades.rolInstitucional ?? usuario.rol_codigo) : 'CIUDADANO',
      areaId: tokenEnPersonal || !capacidades.tieneCapacidadInstitucional ? null : (capacidades.areaIdInstitucional ?? usuario.area_id),
      cargoId: tokenEnPersonal || !capacidades.tieneCapacidadInstitucional ? null : usuario.cargo_id,
      telefono: usuario.telefono,
      tipoDocumento: usuario.tipo_documento,
      numeroDocumento: usuario.numero_documento,
      nombres: usuario.nombres,
      apellidos: usuario.apellidos ?? '',
      direccion: usuario.direccion,
      condicionActor: capacidades.condicionActor,
      vinculos: capacidades.vinculos,
      habilitacionesActivas: contextoActivo === 'INSTITUCIONAL' ? capacidades.habilitacionesActivas : [],
      ambitoDelegado: contextoActivo === 'INSTITUCIONAL' ? capacidades.ambitoDelegado : {},
      contextoActivo,
      contextos: capacidades.contextosDisponibles,
      perfiles: tokenEnPersonal || !capacidades.tieneCapacidadInstitucional ? [] : capacidades.perfiles,
      permisos: tokenEnPersonal || !capacidades.tieneCapacidadInstitucional ? [] : capacidades.permisos,
    });
  };

  router.get('/auth/me', handlerPerfil);
  router.get('/auth/perfil', handlerPerfil);

  const perfilCiudadano = new PerfilCiudadanoService(pool);
  const idUsuarioAutenticado = async (req: Request): Promise<string> => {
    const token = extraerTokenBearer(req.get('authorization'));
    if (!token) throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });
    const claims = verificarTokenAcceso(token);
    if (!z.uuid().safeParse(claims.sub).success) throw new UnauthorizedError({ detail: 'La sesión no identifica una cuenta válida.' });
    await validarEstadoSesionJwt(pool, claims, { exigirInstitucional: false });
    return claims.sub;
  };

  router.patch('/auth/me', async (req: Request, res: Response, next) => {
    try {
      const idUsuario = await idUsuarioAutenticado(req);
      await perfilCiudadano.actualizar(idUsuario, actualizarPerfilSchema.parse(req.body));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.patch('/auth/me/password', async (req: Request, res: Response, next) => {
    try {
      const idUsuario = await idUsuarioAutenticado(req);
      await perfilCiudadano.cambiarPassword(idUsuario, cambiarPasswordSchema.parse(req.body));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export default crearRouterAuth;