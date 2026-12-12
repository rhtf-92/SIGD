import type { Pool } from 'pg';
import { z } from 'zod';
import { AppError, ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { firmarTokenAcceso } from './jwt.service.js';
import type { PermisoInstitucional } from './auth.guard.js';
import type { ContextoUsuario, CambioContextoResult } from './contexto.types.js';
import { filtrarContextosPorIdentidad } from '../../domains/identicore/identidadInstitucional.service.js';
import { tieneAsignacionVigenteEnAreaSiExigible } from './vigenciaInstitucional.service.js';

export function construirContextoPersonal(idUsuario: string): ContextoUsuario {
  return {
    idAsignacion: idUsuario,
    tipo: 'PERSONAL',
    codigo: 'PERSONAL',
    nombre: 'Contexto Personal (Mis Trámites)',
    areaId: null,
    areaCodigo: null,
    areaNombre: null,
    permisos: [],
    vigenteDesde: new Date(0).toISOString(),
    vigenteHasta: null,
    activo: true,
  };
}

function esContextoDireccionGeneralArea(ctx: Pick<ContextoUsuario, 'areaId' | 'areaCodigo' | 'areaNombre'>): boolean {
  if (!ctx.areaId) return false;
  const codigo = (ctx.areaCodigo ?? '').trim().toUpperCase();
  if (codigo === 'DG') return true;
  const nombre = (ctx.areaNombre ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  return nombre === 'DIRECCION GENERAL' || nombre.startsWith('DIRECCION GENERAL ');
}

/**
 * Regla A1 (Dirección General):
 * Colapsa asignaciones redundantes de DIRECTOR (Global + Dirección General) que representan
 * la misma autoridad efectiva en una sola autoridad canónica (prefiriendo Global para preservar
 * facultades globales de firma y despacho), sin eliminar ni alterar filas persistidas en BD.
 */
export function consolidarAutoridadesEfectivas(contextos: ContextoUsuario[]): ContextoUsuario[] {
  const directores = contextos.filter((c) => c.tipo === 'ROL' && c.codigo === 'DIRECTOR' && c.activo);
  if (directores.length <= 1) {
    return contextos;
  }

  const directorGlobal = directores.find((c) => c.areaId === null);
  const directoresDG = directores.filter((c) => esContextoDireccionGeneralArea(c));
  if (!directorGlobal || directoresDG.length === 0) {
    return contextos;
  }

  const idsColapsados = new Set(directoresDG.map((c) => c.idAsignacion));
  return contextos.filter((c) => !idsColapsados.has(c.idAsignacion));
}

/**
 * Regla A1 (Dirección General):
 * Determina en backend si la cuenta ejerce actualmente Dirección General, ya sea como titular
 * (rol DIRECTOR vigente) o mediante encargatura vigente de despacho / unidad DG.
 */
export async function esDireccionGeneralEnEjercicio(
  pool: Pool,
  idUsuario: string,
  contextosPrecalculados?: readonly ContextoUsuario[],
): Promise<boolean> {
  if (contextosPrecalculados?.some((c) => c.activo && c.codigo === 'DIRECTOR')) {
    return true;
  }
  if (!z.string().uuid().safeParse(idUsuario).success) {
    return false;
  }

  try {
    const rolDir = await pool.query<{ ejerce: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
          WHERE ur.id_usuario = $1::uuid
            AND r.codigo = 'DIRECTOR'
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
       ) AS ejerce`,
      [idUsuario],
    );
    if (rolDir.rows[0]?.ejerce === true) return true;
  } catch {
    // Entornos mock o sin tablas org
  }

  try {
    const encDespacho = await pool.query<{ ejerce: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_org.encargatura_despacho ed
          WHERE ed.encargado_usuario_id = $1::uuid
            AND ed.vigente = TRUE
            AND ed.revocado_en IS NULL
            AND ed.inicio <= now()
            AND (ed.fin IS NULL OR ed.fin > now())
       ) AS ejerce`,
      [idUsuario],
    );
    if (encDespacho.rows[0]?.ejerce === true) return true;
  } catch {
    // Tabla encargatura_despacho puede no existir en entornos mock
  }

  try {
    const encUnidadDG = await pool.query<{ ejerce: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_org.unidad_encargatura ue
           JOIN sigd_org.area a ON a.area_id = ue.area_id
          WHERE ue.usuario_encargado_id = $1::uuid
            AND UPPER(a.codigo) = 'DG'
            AND ue.revocado_en IS NULL
            AND ue.fecha_inicio <= now()
            AND ue.fecha_fin > now()
       ) AS ejerce`,
      [idUsuario],
    );
    if (encUnidadDG.rows[0]?.ejerce === true) return true;
  } catch {
    // Tabla unidad_encargatura puede no existir en entornos mock
  }

  return false;
}

const PERMISOS_PERMITIDOS_GESTOR_APOYO = new Set([
  'EXPEDIENTE_LEER',
  'EXPEDIENTE_RECEPCIONAR',
  'EXPEDIENTE_DERIVAR',
  'EXPEDIENTE_ADJUNTAR',
]);

const PERMISOS_PROHIBIDOS_GESTOR_APOYO = new Set([
  'EXPEDIENTE_FIRMAR',
  'EXPEDIENTE_RESOLVER',
  'DOCENTE_EVALUAR',
  'ADMIN_USUARIOS',
  'FIRMA_FIRMAR',
  'REPORTE_LEER',
]);

export async function listarContextosDisponibles(pool: Pool, idUsuario: string): Promise<ContextoUsuario[]> {
  if (!z.string().uuid().safeParse(idUsuario).success) {
    return [];
  }

  const contextos: ContextoUsuario[] = [];

  // 1. Roles institucionales asignados y vigentes
  try {
    const { rows: rolesRows } = await pool.query<{
      id_asignacion: string;
      codigo: string;
      nombre: string;
      area_id: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
      vigente_desde: string;
      vigente_hasta: string | null;
      activo: boolean;
      permisos: PermisoInstitucional[];
    }>(
      `SELECT ur.id_usuario_rol::text AS id_asignacion,
              r.codigo,
              r.nombre,
              ur.area_id::text AS area_id,
              a.codigo AS area_codigo,
              a.nombre AS area_nombre,
              ur.vigente_desde::text AS vigente_desde,
              ur.vigente_hasta::text AS vigente_hasta,
              (ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())) AS activo,
              COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                'codigo', p.codigo,
                'ambito', p.ambito,
                'areaId', CASE WHEN p.ambito = 'AREA' THEN ur.area_id ELSE NULL END
              )) FILTER (WHERE p.codigo IS NOT NULL AND NOT (r.codigo = 'CIUDADANO' AND p.codigo = 'EXPEDIENTE_LEER')), '[]'::jsonb) AS permisos
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
         LEFT JOIN sigd_org.area a ON a.area_id = ur.area_id
         LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
         LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
        WHERE cu.id_usuario = $1::uuid
          AND cu.activo = TRUE
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        GROUP BY ur.id_usuario_rol, r.codigo, r.nombre, ur.area_id, a.codigo, a.nombre, ur.vigente_desde, ur.vigente_hasta
        ORDER BY r.codigo ASC, a.nombre ASC NULLS FIRST`,
      [idUsuario],
    );

    for (const fila of rolesRows) {
      contextos.push({
        idAsignacion: fila.id_asignacion,
        tipo: 'ROL',
        codigo: fila.codigo,
        nombre: fila.nombre,
        areaId: fila.area_id,
        areaCodigo: fila.area_codigo,
        areaNombre: fila.area_nombre,
        permisos: fila.permisos || [],
        vigenteDesde: fila.vigente_desde,
        vigenteHasta: fila.vigente_hasta,
        activo: fila.activo,
      });
    }
  } catch (error) {
    console.error('[CONTEXTO] Error al listar roles para contexto:', error);
  }

  // 2. Capacidades operativas normalizadas (relacional con sigd_org.permiso_sistema)
  try {
    const { rows: capacidadesRows } = await pool.query<{
      id_asignacion: string;
      codigo: string;
      nombre: string;
      area_id: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
      vigente_desde: string;
      vigente_hasta: string | null;
      activo: boolean;
      permisos: PermisoInstitucional[];
    }>(
      `SELECT uc.id_usuario_capacidad::text AS id_asignacion,
              cs.codigo,
              cs.nombre,
              uc.area_id::text AS area_id,
              a.codigo AS area_codigo,
              a.nombre AS area_nombre,
              uc.vigente_desde::text AS vigente_desde,
              uc.vigente_hasta::text AS vigente_hasta,
              (uc.activo AND uc.vigente_desde <= now() AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())) AS activo,
              COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                'codigo', p.codigo,
                'ambito', p.ambito,
                'areaId', uc.area_id
              )) FILTER (WHERE p.codigo IS NOT NULL), '[]'::jsonb) AS permisos
         FROM sigd_org.usuario_capacidad uc
         JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad AND cs.vigente = TRUE
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = uc.id_usuario AND cu.activo = TRUE
         LEFT JOIN sigd_org.area a ON a.area_id = uc.area_id
         LEFT JOIN sigd_org.capacidad_permiso cp ON cp.id_capacidad = cs.id_capacidad
         LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = cp.permiso_id
        WHERE uc.id_usuario = $1::uuid
          AND uc.activo = TRUE
          AND uc.vigente_desde <= now()
          AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())
        GROUP BY uc.id_usuario_capacidad, cs.codigo, cs.nombre, uc.area_id, a.codigo, a.nombre, uc.vigente_desde, uc.vigente_hasta
        ORDER BY uc.creado_en DESC`,
      [idUsuario],
    );

    for (const cap of capacidadesRows) {
      // Filtrar proactivamente cualquier permiso prohibido para soporte operativo
      const permisosLimpios = (cap.permisos || []).filter(
        (p) => !PERMISOS_PROHIBIDOS_GESTOR_APOYO.has(p.codigo),
      );

      contextos.push({
        idAsignacion: cap.id_asignacion,
        tipo: 'CAPACIDAD',
        codigo: cap.codigo,
        nombre: cap.nombre || 'Gestor de Apoyo de Área',
        areaId: cap.area_id,
        areaCodigo: cap.area_codigo,
        areaNombre: cap.area_nombre,
        permisos: permisosLimpios,
        vigenteDesde: cap.vigente_desde,
        vigenteHasta: cap.vigente_hasta,
        activo: cap.activo,
      });
    }
  } catch (_normalizedTableErr) {
    // Si la estructura con agregación jsonb no devuelve o falla en entornos de prueba, intentar sin agrupación
    try {
      const { rows: legacyCapacidades } = await pool.query<{
        id_asignacion: string;
        codigo: string;
        area_id: string | null;
        area_codigo: string | null;
        area_nombre: string | null;
        vigente_desde: string;
        vigente_hasta: string | null;
        activo: boolean;
      }>(
        `SELECT uc.id_usuario_capacidad::text AS id_asignacion,
                COALESCE(cs.codigo, 'GESTOR_APOYO_AREA') AS codigo,
                uc.area_id::text AS area_id,
                a.codigo AS area_codigo,
                a.nombre AS area_nombre,
                uc.vigente_desde::text AS vigente_desde,
                uc.vigente_hasta::text AS vigente_hasta,
                (uc.activo AND uc.vigente_desde <= now() AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())) AS activo
           FROM sigd_org.usuario_capacidad uc
           LEFT JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad AND cs.vigente = TRUE
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = uc.id_usuario AND cu.activo = TRUE
           LEFT JOIN sigd_org.area a ON a.area_id = uc.area_id
          WHERE uc.id_usuario = $1::uuid
            AND uc.activo = TRUE
            AND uc.vigente_desde <= now()
            AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > now())`,
        [idUsuario],
      );

      for (const cap of legacyCapacidades) {
        const areaId = cap.area_id;
        contextos.push({
          idAsignacion: cap.id_asignacion,
          tipo: 'CAPACIDAD',
          codigo: cap.codigo,
          nombre: cap.codigo === 'GESTOR_APOYO_AREA' ? 'Gestor de Apoyo de Área' : cap.codigo,
          areaId,
          areaCodigo: cap.area_codigo,
          areaNombre: cap.area_nombre,
          permisos: [
            { codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId },
            { codigo: 'EXPEDIENTE_RECEPCIONAR', ambito: 'AREA', areaId },
            { codigo: 'EXPEDIENTE_DERIVAR', ambito: 'AREA', areaId },
            { codigo: 'EXPEDIENTE_ADJUNTAR', ambito: 'AREA', areaId },
          ],
          vigenteDesde: cap.vigente_desde,
          vigenteHasta: cap.vigente_hasta,
          activo: cap.activo,
        });
      }
    } catch {
      // Tabla no creada aún en base sin migrar
    }
  }

  const contextosPorIdentidad = await filtrarContextosPorIdentidad(pool, idUsuario, contextos);
  const contextosConAsignacion: ContextoUsuario[] = [];
  for (const ctx of contextosPorIdentidad) {
    if (ctx.codigo === 'CIUDADANO' || ctx.codigo === 'PERSONAL' || !ctx.areaId) {
      contextosConAsignacion.push(ctx);
      continue;
    }
    const okAsignacion = await tieneAsignacionVigenteEnAreaSiExigible(pool, idUsuario, ctx.areaId);
    if (okAsignacion) {
      contextosConAsignacion.push(ctx);
    }
  }
  return consolidarAutoridadesEfectivas(contextosConAsignacion);
}

export async function validarYResolverContexto(
  pool: Pool,
  idUsuario: string,
  idAsignacion: string,
): Promise<ContextoUsuario> {
  if (!z.string().uuid().safeParse(idUsuario).success || !z.string().uuid().safeParse(idAsignacion).success) {
    throw new ForbiddenError({ message: 'Identificadores inválidos para resolución de contexto.' });
  }

  if (idAsignacion === idUsuario) {
    const cuenta = await pool.query<{ activo: boolean }>(
      `SELECT activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid AND activo = TRUE`,
      [idUsuario],
    );
    if (cuenta.rows.length !== 1) {
      throw new ForbiddenError({ message: 'Cuenta institucional inactiva o inexistente para contexto personal.' });
    }
    if (await esDireccionGeneralEnEjercicio(pool, idUsuario)) {
      throw new AppError({
        status: 403,
        code: 'CONTEXTO_PERSONAL_PROHIBIDO_DIRECCION',
        message: 'El Director General en ejercicio opera exclusivamente mediante su contexto institucional y no dispone de contexto PERSONAL.',
      });
    }
    return construirContextoPersonal(idUsuario);
  }

  const contextos = await listarContextosDisponibles(pool, idUsuario);
  const contexto = contextos.find((c) => c.idAsignacion === idAsignacion);

  if (!contexto) {
    // Mitigación BOLA/IDOR: Verificar si la asignación existe pero pertenece a otro usuario o está vencida
    const existeEnOtro = await pool.query(
      `SELECT id_usuario FROM sigd_org.usuario_rol WHERE id_usuario_rol = $1::uuid
       UNION
       SELECT id_usuario FROM sigd_org.usuario_capacidad WHERE id_usuario_capacidad = $1::uuid`,
      [idAsignacion],
    ).catch(() => ({ rows: [] }));

    if (existeEnOtro.rows.length > 0) {
      throw new ForbiddenError({
        message: 'Acceso denegado: el contexto solicitado no pertenece a esta cuenta o no se encuentra activo.',
      });
    }

    throw new ForbiddenError({
      message: 'El contexto de autorización no existe o no se encuentra vigente.',
    });
  }

  if (!contexto.activo) {
    throw new ForbiddenError({
      message: 'El contexto solicitado se encuentra inactivo o fuera de su vigencia.',
    });
  }

  return contexto;
}

export async function cambiarContexto(
  pool: Pool,
  idUsuario: string,
  idAsignacion: string,
  ipOrigen?: string,
  userAgent?: string,
  sesionContexto?: { sid?: string; tv?: number },
): Promise<CambioContextoResult> {
  if (sesionContexto?.sid) {
    if (!z.string().uuid().safeParse(sesionContexto.sid).success) {
      throw new ForbiddenError({ message: 'Identificador de sesión inválido.' });
    }
    const sesRes = await pool.query<{ revocado_en: Date | string | null; expira_en?: Date | string | null }>(
      `SELECT revocado_en, expira_en
         FROM sigd_auth.sesion_usuario
        WHERE id_sesion = $1::uuid AND id_usuario = $2::uuid
        LIMIT 1`,
      [sesionContexto.sid, idUsuario],
    );
    const sesFila = sesRes.rows[0];
    if (!sesFila || sesFila.revocado_en !== null || (sesFila.expira_en && new Date(sesFila.expira_en) <= new Date())) {
      throw new ForbiddenError({ message: 'La sesión actual fue revocada o es inválida y no permite cambiar de contexto.' });
    }
  }
  let tokenVersionActual = sesionContexto?.tv;
  try {
    const tvRes = await pool.query<{ token_version?: number | string | null }>(
      `SELECT token_version FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid AND activo = TRUE`,
      [idUsuario],
    );
    if (tvRes.rows[0]?.token_version !== undefined && tvRes.rows[0]?.token_version !== null) {
      const dbTv = Number(tvRes.rows[0].token_version);
      if (typeof sesionContexto?.tv !== 'number' || !Number.isInteger(sesionContexto.tv) || sesionContexto.tv !== dbTv) {
        throw new ForbiddenError({ message: 'El token de sesión no coincide con la versión vigente de la cuenta.' });
      }
      tokenVersionActual = dbTv;
    }
  } catch (err: any) {
    if (err instanceof ForbiddenError) throw err;
    if (err?.code !== '42703' && err?.code !== '42P01') throw err;
  }
  const nuevoContexto = await validarYResolverContexto(pool, idUsuario, idAsignacion);

  // Registrar auditoría WORM del cambio de contexto
  try {
    await registrarMutacion(pool, {
      esquema: 'sigd_auth',
      tabla: 'sesion_contexto',
      operacion: 'UPDATE',
      datos_antes: null,
      datos_despues: {
        idUsuario,
        idAsignacion: nuevoContexto.idAsignacion,
        tipo: nuevoContexto.tipo,
        codigo: nuevoContexto.codigo,
        areaId: nuevoContexto.areaId,
      },
      usuario_id: idUsuario,
    });
  } catch (auditErr) {
    console.error('[CONTEXTO] Error al registrar bitácora de cambio de contexto:', auditErr);
  }

  const nuevoAccessToken = firmarTokenAcceso({
    sub: idUsuario,
    roles: [nuevoContexto.codigo],
    ctx: nuevoContexto.idAsignacion,
    rol: nuevoContexto.codigo,
    sid: sesionContexto?.sid,
    tv: tokenVersionActual,
    expiraSegundos: 900,
  });

  return {
    ok: true,
    contextoActivo: nuevoContexto,
    accessToken: nuevoAccessToken,
    mensaje: `Contexto cambiado exitosamente a ${nuevoContexto.nombre}${
      nuevoContexto.areaNombre ? ` (${nuevoContexto.areaNombre})` : ''
    }.`,
  };
}

export async function verificarEvaluadorExpediente(
  pool: Pool,
  idUsuario: string,
  expedienteId: string,
): Promise<boolean> {
  if (!z.string().uuid().safeParse(idUsuario).success || !z.string().uuid().safeParse(expedienteId).success) {
    return false;
  }

  try {
    const res = await pool.query<{ asignado: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_rut.expediente_evaluador
          WHERE expediente_id = $1::uuid
            AND id_usuario_docente = $2::uuid
            AND activo = TRUE
       ) AS asignado`,
      [expedienteId, idUsuario],
    );
    return res.rows[0]?.asignado === true;
  } catch {
    return false;
  }
}
