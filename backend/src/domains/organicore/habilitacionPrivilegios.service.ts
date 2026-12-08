import type { Pool, PoolClient } from 'pg';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export interface SolicitanteAdmin {
  sub?: string;
  roles?: string[];
}

export interface PersonaIdentidadExistenteDto {
  encontrada: boolean;
  persona: {
    idPersona: string;
    tipo: string;
    numeroDocumento: string;
    nombres: string | null;
    apellidos: string | null;
    nombreCompleto: string | null;
    correo: string | null;
    telefono: string | null;
  } | null;
  cuenta: {
    idUsuario: string;
    usuario: string;
    correo: string;
    activo: boolean;
    condicionActor: 'EXTERNO' | 'INTERNO';
    estadoCuenta: string;
    tokenVersion: number;
  } | null;
  vinculos: Array<{
    idVinculo: string;
    codigo: string;
    nombre: string;
    categoriaActor: string;
    estado: string;
    verificado: boolean;
    fuenteVerificacion: string | null;
    vigenteDesde: string | null;
    vigenteHasta: string | null;
  }>;
  habilitaciones: Array<{
    habilitacionId: string;
    rolCodigo: string;
    rolNombre: string;
    areaId: string | null;
    areaNombre: string | null;
    estado: string;
    fechaInicio: string;
    fechaFin: string | null;
    motivo: string;
  }>;
}

const ROLES_EXCLUSIVOS_SUPERADMIN = new Set(['SUPERADMINISTRADOR', 'ADMINISTRADOR', 'DIRECTOR']);

async function registrarAuditoriaPrivilegio(
  q: { query: Pool['query'] },
  params: {
    habilitacionId?: string | null;
    idUsuarioAfectado: string;
    idPersonaAfectada: string;
    accion:
      | 'OTORGADA'
      | 'MODIFICADA'
      | 'SUSPENDIDA'
      | 'REACTIVADA'
      | 'REVOCADA'
      | 'CUENTA_SUSPENDIDA'
      | 'CUENTA_REACTIVADA'
      | 'VINCULO_VERIFICADO'
      | 'INTENTO_ESCALADA_BLOQUEADO';
    estadoAnterior?: string | null;
    estadoNuevo?: string | null;
    motivo: string;
    detalles?: Record<string, unknown>;
    actorUsuarioId?: string | null;
  },
): Promise<void> {
  await q
    .query(
      `INSERT INTO sigd_org.habilitacion_auditoria (
         habilitacion_id, id_usuario_afectado, id_persona_afectada,
         accion, estado_anterior, estado_nuevo, motivo, detalles, actor_usuario_id
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::jsonb, $9::uuid)`,
      [
        params.habilitacionId ?? null,
        params.idUsuarioAfectado,
        params.idPersonaAfectada,
        params.accion,
        params.estadoAnterior ?? null,
        params.estadoNuevo ?? null,
        params.motivo,
        JSON.stringify(params.detalles ?? {}),
        params.actorUsuarioId ?? null,
      ],
    )
    .catch(() => undefined);
}

/**
 * Valida en BD la jerarquía real entre SUPERADMINISTRADOR y ADMINISTRADOR (con ámbito delegado),
 * bloquea auto-modificación y registra cualquier intento indebido de escalada.
 */
export async function validarJerarquiaYDelegacion(
  q: { query: Pool['query'] },
  params: {
    solicitante?: SolicitanteAdmin;
    idUsuarioObjetivo?: string;
    idPersonaObjetivo?: string;
    rolObjetivoCodigo?: string | null;
    areaObjetivoId?: string | null;
    esCambioSuperadmin?: boolean;
    auditTarget?: { query: Pool['query'] };
  },
): Promise<{ esSuperAdmin: boolean; actorId: string | null }> {
  const actorId = params.solicitante?.sub ?? null;
  const rolesToken = (params.solicitante?.roles ?? []).map((r) => r.toUpperCase());
  let esSuperAdmin = rolesToken.includes('SUPERADMINISTRADOR');
  let ambitoActor: { rolesPermitidos?: string[]; areasPermitidas?: string[] } = {};

  if (actorId) {
    const resActor = await q.query<{
      id_persona: string;
      habilitaciones: Array<{ rol_codigo: string; ambito_delegado: any }>;
    }>(
      `SELECT c.id_persona,
              COALESCE((
                SELECT json_agg(json_build_object('rol_codigo', r.codigo, 'ambito_delegado', h.ambito_delegado))
                  FROM sigd_org.habilitacion_institucional h
                  JOIN sigd_org.rol_sistema r ON r.rol_id = h.rol_id
                 WHERE h.id_usuario = c.id_usuario
                   AND h.estado = 'ACTIVA'
                   AND h.fecha_inicio <= clock_timestamp()
                   AND (h.fecha_fin IS NULL OR h.fecha_fin > clock_timestamp())
              ), '[]'::json) AS habilitaciones
         FROM sigd_auth.cuenta_usuario c
        WHERE c.id_usuario = $1::uuid
        LIMIT 1`,
      [actorId],
    );

    const actorRow = resActor.rows[0];
    if (actorRow) {
      if (params.idUsuarioObjetivo && params.idUsuarioObjetivo === actorId) {
        throw new ForbiddenError({
          code: 'AUTO_ESCALACION_PROHIBIDA',
          message: 'Un usuario no puede auto-otorgarse ni modificar sus propios privilegios institucionales.',
        });
      }
      if (params.idPersonaObjetivo && params.idPersonaObjetivo === actorRow.id_persona) {
        throw new ForbiddenError({
          code: 'AUTO_ESCALACION_PROHIBIDA',
          message: 'Un usuario no puede alterar o elevar privilegios asociados a su propia identidad física.',
        });
      }
      const habs = Array.isArray(actorRow.habilitaciones) ? actorRow.habilitaciones : [];
      if (habs.some((h) => String(h.rol_codigo).toUpperCase() === 'SUPERADMINISTRADOR')) {
        esSuperAdmin = true;
      } else if (habs.length > 0) {
        esSuperAdmin = false;
        const habAdmin = habs.find((h) => String(h.rol_codigo).toUpperCase() === 'ADMINISTRADOR') ?? habs[0];
        if (habAdmin?.ambito_delegado && typeof habAdmin.ambito_delegado === 'object') {
          ambitoActor = habAdmin.ambito_delegado;
        }
      }
    }
  }

  const rolObj = params.rolObjetivoCodigo?.toUpperCase() ?? null;
  if (!esSuperAdmin && rolObj && ROLES_EXCLUSIVOS_SUPERADMIN.has(rolObj)) {
    const err = new ForbiddenError({
      code: 'PRIVILEGIO_INSUFICIENTE_JERARQUIA',
      message: `Acceso denegado: solo el SUPERADMINISTRADOR puede asignar o modificar cuentas o habilitaciones con rol ${rolObj}.`,
    });
    (err as any).__auditoriaEscalada = {
      idUsuarioAfectado: params.idUsuarioObjetivo,
      idPersonaAfectada: params.idPersonaObjetivo,
      motivo: `Intento no autorizado de gestionar rol reservado (${rolObj}) por usuario sin jerarquía SUPERADMINISTRADOR`,
      detalles: { rolObjetivo: rolObj },
      actorUsuarioId: actorId,
    };
    throw err;
  }

  if (!esSuperAdmin && params.esCambioSuperadmin) {
    throw new ForbiddenError({
      code: 'PRIVILEGIO_INSUFICIENTE_JERARQUIA',
      message: 'Solo el SUPERADMINISTRADOR puede definir alcances globales o delegaciones de administración.',
    });
  }

  if (!esSuperAdmin && rolObj && Array.isArray(ambitoActor.rolesPermitidos) && ambitoActor.rolesPermitidos.length > 0) {
    const permitidos = ambitoActor.rolesPermitidos.map((r) => String(r).toUpperCase());
    if (!permitidos.includes(rolObj)) {
      const err = new ForbiddenError({
        code: 'ROL_FUERA_DE_AMBITO_DELEGADO',
        message: `El rol ${rolObj} excede las competencias delegadas a su perfil de administración.`,
      });
      (err as any).__auditoriaEscalada = {
        idUsuarioAfectado: params.idUsuarioObjetivo,
        idPersonaAfectada: params.idPersonaObjetivo,
        motivo: `Rol ${rolObj} fuera del ámbito delegado del administrador`,
        detalles: { rolObjetivo: rolObj, rolesPermitidos: permitidos },
        actorUsuarioId: actorId,
      };
      throw err;
    }
  }

  if (
    !esSuperAdmin &&
    params.areaObjetivoId &&
    Array.isArray(ambitoActor.areasPermitidas) &&
    ambitoActor.areasPermitidas.length > 0
  ) {
    if (!ambitoActor.areasPermitidas.includes(params.areaObjetivoId)) {
      throw new ForbiddenError({
        code: 'AREA_FUERA_DE_AMBITO_DELEGADO',
        message: 'La unidad orgánica seleccionada no pertenece a su ámbito delegado de administración.',
      });
    }
  }

  return { esSuperAdmin, actorId };
}

export class HabilitacionPrivilegiosService {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async buscarPersonaPorDocumento(documentoRaw: string): Promise<PersonaIdentidadExistenteDto> {
    const doc = documentoRaw.trim().replace(/[-\s]/g, '');
    const pRes = await this.pool.query<any>(
      `SELECT p.id_persona, p.tipo, p.id_documento,
              pn.nombres, pn.apellidos, pn.nombre_completo, pn.correo, pn.telefono
         FROM sigd_auth.persona p
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
        WHERE p.id_documento = $1
        LIMIT 1`,
      [doc],
    );

    const pers = pRes.rows[0];
    if (!pers) {
      return {
        encontrada: false,
        persona: null,
        cuenta: null,
        vinculos: [],
        habilitaciones: [],
      };
    }

    const [ctaRes, vincRes, habRes] = await Promise.all([
      this.pool.query<any>(
        `SELECT id_usuario, usuario, correo, activo,
                COALESCE(condicion_actor, 'EXTERNO') AS condicion_actor,
                COALESCE(estado_cuenta, CASE WHEN activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
                COALESCE(token_version, 1) AS token_version
           FROM sigd_auth.cuenta_usuario
          WHERE id_persona = $1::uuid
          ORDER BY creado_en DESC
          LIMIT 1`,
        [pers.id_persona],
      ),
      this.pool.query<any>(
        `SELECT vi.id_vinculo, tv.codigo, tv.nombre, tv.categoria_actor,
                vi.estado, COALESCE(vi.verificado, FALSE) AS verificado,
                vi.fuente_verificacion, vi.vigente_desde, vi.vigente_hasta
           FROM sigd_auth.vinculo_institucional vi
           JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
          WHERE vi.id_persona = $1::uuid
          ORDER BY vi.creado_en DESC`,
        [pers.id_persona],
      ),
      this.pool.query<any>(
        `SELECT h.habilitacion_id, r.codigo AS rol_codigo, r.nombre AS rol_nombre,
                h.area_id, a.nombre AS area_nombre, h.estado, h.fecha_inicio, h.fecha_fin, h.motivo
           FROM sigd_org.habilitacion_institucional h
           JOIN sigd_org.rol_sistema r ON r.rol_id = h.rol_id
           LEFT JOIN sigd_org.area a ON a.area_id = h.area_id
          WHERE h.id_persona = $1::uuid
          ORDER BY h.creado_en DESC`,
        [pers.id_persona],
      ),
    ]);

    const c = ctaRes.rows[0] ?? null;
    return {
      encontrada: true,
      persona: {
        idPersona: pers.id_persona,
        tipo: pers.tipo,
        numeroDocumento: pers.id_documento,
        nombres: pers.nombres ?? null,
        apellidos: pers.apellidos ?? null,
        nombreCompleto: pers.nombre_completo ?? null,
        correo: pers.correo ?? null,
        telefono: pers.telefono ?? null,
      },
      cuenta: c
        ? {
            idUsuario: c.id_usuario,
            usuario: c.usuario,
            correo: c.correo,
            activo: Boolean(c.activo),
            condicionActor: c.condicion_actor === 'INTERNO' ? 'INTERNO' : 'EXTERNO',
            estadoCuenta: c.estado_cuenta,
            tokenVersion: Number(c.token_version ?? 1),
          }
        : null,
      vinculos: vincRes.rows.map((v) => ({
        idVinculo: v.id_vinculo,
        codigo: v.codigo,
        nombre: v.nombre,
        categoriaActor: v.categoria_actor,
        estado: v.estado,
        verificado: Boolean(v.verificado),
        fuenteVerificacion: v.fuente_verificacion ?? null,
        vigenteDesde: v.vigente_desde ? new Date(v.vigente_desde).toISOString() : null,
        vigenteHasta: v.vigente_hasta ? new Date(v.vigente_hasta).toISOString() : null,
      })),
      habilitaciones: habRes.rows.map((h) => ({
        habilitacionId: h.habilitacion_id,
        rolCodigo: h.rol_codigo,
        rolNombre: h.rol_nombre,
        areaId: h.area_id ?? null,
        areaNombre: h.area_nombre ?? null,
        estado: h.estado,
        fechaInicio: new Date(h.fecha_inicio).toISOString(),
        fechaFin: h.fecha_fin ? new Date(h.fecha_fin).toISOString() : null,
        motivo: h.motivo,
      })),
    };
  }

  async obtenerFichaPrivilegiosUsuario(usuarioId: string) {
    const cuentaRes = await this.pool.query<any>(
      `SELECT c.id_usuario, c.id_persona, c.usuario, c.correo, c.activo,
              COALESCE(c.condicion_actor, 'EXTERNO') AS condicion_actor,
              COALESCE(c.estado_cuenta, CASE WHEN c.activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
              c.motivo_suspension, c.suspendida_en, COALESCE(c.token_version, 1) AS token_version,
              p.id_documento, p.tipo AS tipo_persona,
              COALESCE(pn.nombre_completo, pj.razon_social, c.usuario) AS nombre_completo
         FROM sigd_auth.cuenta_usuario c
         JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
        WHERE c.id_usuario = $1::uuid
        LIMIT 1`,
      [usuarioId],
    );
    const cuenta = cuentaRes.rows[0];
    if (!cuenta) {
      throw new NotFoundError({ message: 'Cuenta de usuario no encontrada.' });
    }

    const [vincRes, habRes, permsRolRes, permsHabRes, audRes] = await Promise.all([
      this.pool.query<any>(
        `SELECT vi.id_vinculo, tv.codigo, tv.nombre, tv.categoria_actor,
                vi.estado, COALESCE(vi.verificado, FALSE) AS verificado,
                vi.fuente_verificacion, vi.verificado_en, vi.vigente_desde, vi.vigente_hasta
           FROM sigd_auth.vinculo_institucional vi
           JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
          WHERE vi.id_persona = $1::uuid
          ORDER BY vi.creado_en DESC`,
        [cuenta.id_persona],
      ),
      this.pool.query<any>(
        `SELECT h.*, r.codigo AS rol_codigo, r.nombre AS rol_nombre, a.nombre AS area_nombre,
                COALESCE(pn_ot.nombre_completo, cu_ot.usuario) AS otorgado_por_nombre
           FROM sigd_org.habilitacion_institucional h
           JOIN sigd_org.rol_sistema r ON r.rol_id = h.rol_id
           LEFT JOIN sigd_org.area a ON a.area_id = h.area_id
           LEFT JOIN sigd_auth.cuenta_usuario cu_ot ON cu_ot.id_usuario = h.otorgado_por
           LEFT JOIN sigd_auth.persona_natural pn_ot ON pn_ot.id_persona = cu_ot.id_persona
          WHERE h.id_usuario = $1::uuid
          ORDER BY CASE WHEN h.estado = 'ACTIVA' THEN 0 ELSE 1 END, h.creado_en DESC`,
        [usuarioId],
      ),
      this.pool.query<{ codigo: string }>(
        `SELECT DISTINCT ps.codigo
           FROM sigd_org.habilitacion_institucional h
           JOIN sigd_org.rol_permiso rp ON rp.rol_id = h.rol_id
           JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
          WHERE h.id_usuario = $1::uuid
            AND h.estado = 'ACTIVA'
            AND h.fecha_inicio <= clock_timestamp()
            AND (h.fecha_fin IS NULL OR h.fecha_fin > clock_timestamp())`,
        [usuarioId],
      ),
      this.pool.query<{ facultades: unknown }>(
        `SELECT facultades
           FROM sigd_org.habilitacion_institucional
          WHERE id_usuario = $1::uuid
            AND estado = 'ACTIVA'
            AND fecha_inicio <= clock_timestamp()
            AND (fecha_fin IS NULL OR fecha_fin > clock_timestamp())`,
        [usuarioId],
      ),
      this.pool.query<any>(
        `SELECT ah.*, COALESCE(pn_ac.nombre_completo, cu_ac.usuario, 'SISTEMA') AS actor_nombre
           FROM sigd_org.habilitacion_auditoria ah
           LEFT JOIN sigd_auth.cuenta_usuario cu_ac ON cu_ac.id_usuario = ah.actor_usuario_id
           LEFT JOIN sigd_auth.persona_natural pn_ac ON pn_ac.id_persona = cu_ac.id_persona
          WHERE ah.id_usuario_afectado = $1::uuid
          ORDER BY ah.creado_en DESC
          LIMIT 50`,
        [usuarioId],
      ),
    ]);

    const permisosSet = new Set<string>(permsRolRes.rows.map((p) => p.codigo));
    for (const row of permsHabRes.rows) {
      if (Array.isArray(row.facultades)) {
        for (const f of row.facultades) permisosSet.add(String(f));
      }
    }

    const habActiva = habRes.rows.find(
      (h) =>
        h.estado === 'ACTIVA' &&
        new Date(h.fecha_inicio) <= new Date() &&
        (!h.fecha_fin || new Date(h.fecha_fin) > new Date()),
    );

    return {
      cuenta: {
        idUsuario: cuenta.id_usuario,
        idPersona: cuenta.id_persona,
        usuario: cuenta.usuario,
        correo: cuenta.correo,
        nombreCompleto: cuenta.nombre_completo,
        numeroDocumento: cuenta.id_documento,
        tipoPersona: cuenta.tipo_persona,
        activo: Boolean(cuenta.activo),
        condicionActor: cuenta.condicion_actor,
        estadoCuenta: cuenta.estado_cuenta,
        motivoSuspension: cuenta.motivo_suspension ?? null,
        suspendidaEn: cuenta.suspendida_en ? new Date(cuenta.suspendida_en).toISOString() : null,
        tokenVersion: Number(cuenta.token_version ?? 1),
      },
      vinculos: vincRes.rows.map((v) => ({
        idVinculo: v.id_vinculo,
        codigo: v.codigo,
        nombre: v.nombre,
        categoriaActor: v.categoria_actor,
        estado: v.estado,
        verificado: Boolean(v.verificado),
        fuenteVerificacion: v.fuente_verificacion ?? null,
        verificadoEn: v.verificado_en ? new Date(v.verificado_en).toISOString() : null,
        vigenteDesde: v.vigente_desde ? new Date(v.vigente_desde).toISOString() : null,
        vigenteHasta: v.vigente_hasta ? new Date(v.vigente_hasta).toISOString() : null,
      })),
      habilitaciones: habRes.rows.map((h) => ({
        habilitacionId: h.habilitacion_id,
        rolId: h.rol_id,
        rolCodigo: h.rol_codigo,
        rolNombre: h.rol_nombre,
        areaId: h.area_id ?? null,
        areaNombre: h.area_nombre ?? null,
        facultades: Array.isArray(h.facultades) ? h.facultades : [],
        ambitoDelegado: h.ambito_delegado ?? {},
        estado: h.estado,
        fechaInicio: new Date(h.fecha_inicio).toISOString(),
        fechaFin: h.fecha_fin ? new Date(h.fecha_fin).toISOString() : null,
        motivo: h.motivo,
        motivoCambioEstado: h.motivo_cambio_estado ?? null,
        otorgadoPorNombre: h.otorgado_por_nombre ?? null,
        creadoEn: new Date(h.creado_en).toISOString(),
      })),
      permisosEfectivos: Array.from(permisosSet),
      tieneCapacidadInstitucionalActiva: Boolean(habActiva && cuenta.activo && cuenta.estado_cuenta === 'ACTIVA'),
      auditoria: audRes.rows.map((a) => ({
        auditoriaId: a.auditoria_hab_id,
        accion: a.accion,
        estadoAnterior: a.estado_anterior,
        estadoNuevo: a.estado_nuevo,
        motivo: a.motivo,
        actorNombre: a.actor_nombre,
        detalles: a.detalles ?? {},
        creadoEn: new Date(a.creado_en).toISOString(),
      })),
    };
  }

  async otorgarHabilitacion(params: {
    usuarioId: string;
    rolId: string;
    areaId?: string | null;
    idVinculoOrigen?: string | null;
    facultades?: string[];
    fechaInicio?: string;
    fechaFin?: string | null;
    motivo: string;
    ambitoDelegado?: Record<string, unknown>;
    solicitante?: SolicitanteAdmin;
  }) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const cuentaRes = await cliente.query<{
        id_usuario: string;
        id_persona: string;
        activo: boolean;
        estado_cuenta: string;
      }>(
        `SELECT id_usuario, id_persona, activo, estado_cuenta
           FROM sigd_auth.cuenta_usuario
          WHERE id_usuario = $1::uuid
          FOR UPDATE`,
        [params.usuarioId],
      );
      const cuenta = cuentaRes.rows[0];
      if (!cuenta) throw new NotFoundError({ message: 'Cuenta de usuario no encontrada.' });
      if (!cuenta.activo || cuenta.estado_cuenta !== 'ACTIVA') {
        throw new ConflictError({
          code: 'CUENTA_SUSPENDIDA',
          message: 'No se puede habilitar institucionalmente una cuenta suspendida. Reactive la cuenta primero.',
        });
      }

      const rolEsUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.rolId.trim());
      const rolRes = await cliente.query<{ rol_id: string; codigo: string; nombre: string }>(
        rolEsUuid
          ? `SELECT rol_id, codigo, nombre FROM sigd_org.rol_sistema WHERE rol_id = $1::uuid LIMIT 1`
          : `SELECT rol_id, codigo, nombre FROM sigd_org.rol_sistema WHERE UPPER(codigo) = $1 LIMIT 1`,
        [rolEsUuid ? params.rolId.trim() : params.rolId.trim().toUpperCase()],
      );
      const rol = rolRes.rows[0];
      if (!rol) throw new NotFoundError({ message: `Rol no encontrado: ${params.rolId}` });
      if (rol.codigo.toUpperCase() === 'CIUDADANO') {
        throw new ValidationError({
          invalidParams: [{ name: 'rolId', reason: 'El rol CIUDADANO pertenece al contexto personal y no es una habilitación laboral.' }],
        });
      }

      const { actorId } = await validarJerarquiaYDelegacion(cliente, {
        solicitante: params.solicitante,
        idUsuarioObjetivo: cuenta.id_usuario,
        idPersonaObjetivo: cuenta.id_persona,
        rolObjetivoCodigo: rol.codigo,
        areaObjetivoId: params.areaId ?? null,
        esCambioSuperadmin: Boolean(params.ambitoDelegado && Object.keys(params.ambitoDelegado).length > 0),
        auditTarget: this.pool,
      });

      const fechaInicioDate = params.fechaInicio ? new Date(params.fechaInicio) : null;
      const fechaFin = params.fechaFin ? new Date(params.fechaFin) : null;
      const fechaBase = fechaInicioDate ?? new Date();
      if (fechaFin && fechaFin <= fechaBase) {
        throw new ValidationError({
          invalidParams: [{ name: 'fechaFin', reason: 'La fecha de fin debe ser posterior a la fecha de inicio.' }],
        });
      }

      // Cerrar usuario_rol institucional anterior si se asigna uno nuevo vigente o mantener coherencia
      const insHab = await cliente.query<{ habilitacion_id: string }>(
        `INSERT INTO sigd_org.habilitacion_institucional (
           id_persona, id_usuario, id_vinculo_origen, rol_id, area_id,
           facultades, ambito_delegado, estado, fecha_inicio, fecha_fin,
           motivo, otorgado_por, actualizado_por
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
           $6::jsonb, $7::jsonb, 'ACTIVA', COALESCE($8::timestamptz, now()), $9::timestamptz,
           $10, $11::uuid, $11::uuid
         )
         RETURNING habilitacion_id`,
        [
          cuenta.id_persona,
          cuenta.id_usuario,
          params.idVinculoOrigen ?? null,
          rol.rol_id,
          params.areaId ?? null,
          JSON.stringify(params.facultades ?? []),
          JSON.stringify(
            params.ambitoDelegado ??
              (rol.codigo === 'ADMINISTRADOR'
                ? { rolesPermitidos: ['MESA_PARTES', 'ESPECIALISTA', 'SECRETARIO', 'TESORERIA'] }
                : {}),
          ),
          fechaInicioDate ? fechaInicioDate.toISOString() : null,
          fechaFin ? fechaFin.toISOString() : null,
          params.motivo.trim(),
          actorId,
        ],
      );

      // Sincronizar usuario_rol con fecha de inicio/fin
      await cliente.query(
        `UPDATE sigd_org.usuario_rol
            SET vigente_desde = LEAST(vigente_desde, clock_timestamp() - interval '2 milliseconds'),
                vigente_hasta = clock_timestamp() - interval '1 millisecond'
          WHERE id_usuario = $1::uuid
            AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
        [cuenta.id_usuario],
      );
      await cliente.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde, vigente_hasta)
         VALUES ($1::uuid, $2::uuid, $3::uuid, COALESCE($4::timestamptz, clock_timestamp()), $5::timestamptz)`,
        [cuenta.id_usuario, rol.rol_id, params.areaId ?? null, fechaInicioDate ? fechaInicioDate.toISOString() : null, fechaFin ? fechaFin.toISOString() : null],
      );

      await cliente.query(
        `UPDATE sigd_auth.cuenta_usuario
            SET condicion_actor = 'INTERNO',
                token_version = COALESCE(token_version, 1) + 1
          WHERE id_usuario = $1::uuid`,
        [cuenta.id_usuario],
      );

      await registrarAuditoriaPrivilegio(cliente, {
        habilitacionId: insHab.rows[0].habilitacion_id,
        idUsuarioAfectado: cuenta.id_usuario,
        idPersonaAfectada: cuenta.id_persona,
        accion: 'OTORGADA',
        estadoAnterior: null,
        estadoNuevo: 'ACTIVA',
        motivo: params.motivo.trim(),
        detalles: { rolCodigo: rol.codigo, areaId: params.areaId ?? null, fechaFin: fechaFin?.toISOString() ?? null },
        actorUsuarioId: actorId,
      });

      await cliente.query('COMMIT');
      return this.obtenerFichaPrivilegiosUsuario(cuenta.id_usuario);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      const audMeta = (err as any)?.__auditoriaEscalada;
      if (audMeta?.idUsuarioAfectado && audMeta?.idPersonaAfectada) {
        await registrarAuditoriaPrivilegio(this.pool, {
          idUsuarioAfectado: audMeta.idUsuarioAfectado,
          idPersonaAfectada: audMeta.idPersonaAfectada,
          accion: 'INTENTO_ESCALADA_BLOQUEADO',
          motivo: audMeta.motivo,
          detalles: audMeta.detalles,
          actorUsuarioId: audMeta.actorUsuarioId,
        });
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  async cambiarEstadoHabilitacion(params: {
    usuarioId: string;
    habilitacionId: string;
    estado: 'ACTIVA' | 'SUSPENDIDA' | 'REVOCADA';
    motivo: string;
    solicitante?: SolicitanteAdmin;
  }) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const habRes = await cliente.query<{
        habilitacion_id: string;
        id_usuario: string;
        id_persona: string;
        rol_id: string;
        rol_codigo: string;
        area_id: string | null;
        estado: string;
      }>(
        `SELECT h.habilitacion_id, h.id_usuario, h.id_persona, h.rol_id, r.codigo AS rol_codigo,
                h.area_id, h.estado
           FROM sigd_org.habilitacion_institucional h
           JOIN sigd_org.rol_sistema r ON r.rol_id = h.rol_id
          WHERE h.habilitacion_id = $1::uuid
            AND h.id_usuario = $2::uuid
          FOR UPDATE OF h`,
        [params.habilitacionId, params.usuarioId],
      );
      const hab = habRes.rows[0];
      if (!hab) {
        throw new NotFoundError({ message: 'Habilitación institucional no encontrada.' });
      }

      const { actorId } = await validarJerarquiaYDelegacion(cliente, {
        solicitante: params.solicitante,
        idUsuarioObjetivo: hab.id_usuario,
        idPersonaObjetivo: hab.id_persona,
        rolObjetivoCodigo: hab.rol_codigo,
        areaObjetivoId: hab.area_id,
        auditTarget: this.pool,
      });

      await cliente.query(
        `UPDATE sigd_org.habilitacion_institucional
            SET estado = $2,
                motivo_cambio_estado = $3,
                actualizado_por = $4::uuid,
                actualizado_en = now()
          WHERE habilitacion_id = $1::uuid`,
        [hab.habilitacion_id, params.estado, params.motivo.trim(), actorId],
      );

      if (params.estado === 'REVOCADA' || params.estado === 'SUSPENDIDA') {
        await cliente.query(
          `UPDATE sigd_org.usuario_rol
              SET vigente_desde = LEAST(vigente_desde, clock_timestamp() - interval '2 milliseconds'),
                  vigente_hasta = clock_timestamp() - interval '1 millisecond'
            WHERE id_usuario = $1::uuid
              AND rol_id = $2::uuid
              AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [hab.id_usuario, hab.rol_id],
        );

        // Revocar sesiones activas e invalidar inmediatamente cualquier JWT emitido con permisos previos
        await cliente.query(
          `UPDATE sigd_auth.sesion_usuario
              SET revocado_en = now(),
                  motivo_revocacion = $2,
                  revocado_por = $3::uuid
            WHERE id_usuario = $1::uuid AND revocado_en IS NULL`,
          [hab.id_usuario, `Habilitación ${params.estado}: ${params.motivo.trim()}`, actorId],
        );
      } else if (params.estado === 'ACTIVA') {
        await cliente.query(
          `UPDATE sigd_org.usuario_rol
              SET vigente_desde = LEAST(vigente_desde, clock_timestamp() - interval '2 milliseconds'),
                  vigente_hasta = clock_timestamp() - interval '1 millisecond'
            WHERE id_usuario = $1::uuid
              AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [hab.id_usuario],
        );
        await cliente.query(
          `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
           VALUES ($1::uuid, $2::uuid, $3::uuid, clock_timestamp())`,
          [hab.id_usuario, hab.rol_id, hab.area_id],
        );
      }

      await cliente.query(
        `UPDATE sigd_auth.cuenta_usuario
            SET token_version = COALESCE(token_version, 1) + 1
          WHERE id_usuario = $1::uuid`,
        [hab.id_usuario],
      );

      const accionAud =
        params.estado === 'REVOCADA'
          ? 'REVOCADA'
          : params.estado === 'SUSPENDIDA'
            ? 'SUSPENDIDA'
            : 'REACTIVADA';

      await registrarAuditoriaPrivilegio(cliente, {
        habilitacionId: hab.habilitacion_id,
        idUsuarioAfectado: hab.id_usuario,
        idPersonaAfectada: hab.id_persona,
        accion: accionAud,
        estadoAnterior: hab.estado,
        estadoNuevo: params.estado,
        motivo: params.motivo.trim(),
        detalles: {
          rolCodigo: hab.rol_codigo,
          conservaCuentaPersonal: true,
          conservaVinculos: true,
        },
        actorUsuarioId: actorId,
      });

      await cliente.query('COMMIT');
      return this.obtenerFichaPrivilegiosUsuario(hab.id_usuario);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  async cambiarEstadoCuentaSeparado(params: {
    usuarioId: string;
    accion: 'SUSPENDER' | 'REACTIVAR';
    motivo: string;
    solicitante?: SolicitanteAdmin;
  }) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const cuentaRes = await cliente.query<{
        id_usuario: string;
        id_persona: string;
        activo: boolean;
        estado_cuenta: string;
        rol_maximo: string | null;
      }>(
        `SELECT c.id_usuario, c.id_persona, c.activo, c.estado_cuenta,
                (
                  SELECT r.codigo
                    FROM sigd_org.usuario_rol ur
                    JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
                   WHERE ur.id_usuario = c.id_usuario
                   ORDER BY CASE r.codigo WHEN 'SUPERADMINISTRADOR' THEN 0 WHEN 'ADMINISTRADOR' THEN 1 WHEN 'DIRECTOR' THEN 2 ELSE 3 END
                   LIMIT 1
                ) AS rol_maximo
           FROM sigd_auth.cuenta_usuario c
          WHERE c.id_usuario = $1::uuid
          FOR UPDATE OF c`,
        [params.usuarioId],
      );
      const cuenta = cuentaRes.rows[0];
      if (!cuenta) throw new NotFoundError({ message: 'Cuenta de usuario no encontrada.' });

      const { actorId } = await validarJerarquiaYDelegacion(cliente, {
        solicitante: params.solicitante,
        idUsuarioObjetivo: cuenta.id_usuario,
        idPersonaObjetivo: cuenta.id_persona,
        rolObjetivoCodigo: cuenta.rol_maximo,
        auditTarget: this.pool,
      });

      const esSuspender = params.accion === 'SUSPENDER';
      const nuevoEstado = esSuspender ? 'SUSPENDIDA' : 'ACTIVA';

      await cliente.query(
        `UPDATE sigd_auth.cuenta_usuario
            SET activo = $2,
                estado_cuenta = $3,
                motivo_suspension = $4,
                suspendida_en = CASE WHEN $2 THEN NULL ELSE now() END,
                suspendida_por = CASE WHEN $2 THEN NULL ELSE $5::uuid END,
                token_version = COALESCE(token_version, 1) + 1
          WHERE id_usuario = $1::uuid`,
        [cuenta.id_usuario, !esSuspender, nuevoEstado, esSuspender ? params.motivo.trim() : null, actorId],
      );

      if (esSuspender) {
        await cliente.query(
          `UPDATE sigd_auth.sesion_usuario
              SET revocado_en = now(),
                  motivo_revocacion = $2,
                  revocado_por = $3::uuid
            WHERE id_usuario = $1::uuid AND revocado_en IS NULL`,
          [cuenta.id_usuario, `Cuenta suspendida: ${params.motivo.trim()}`, actorId],
        );
      }

      await registrarAuditoriaPrivilegio(cliente, {
        idUsuarioAfectado: cuenta.id_usuario,
        idPersonaAfectada: cuenta.id_persona,
        accion: esSuspender ? 'CUENTA_SUSPENDIDA' : 'CUENTA_REACTIVADA',
        estadoAnterior: cuenta.estado_cuenta,
        estadoNuevo: nuevoEstado,
        motivo: params.motivo.trim(),
        detalles: { operacionIndependienteDeHabilitacion: true },
        actorUsuarioId: actorId,
      });

      await cliente.query('COMMIT');
      return this.obtenerFichaPrivilegiosUsuario(cuenta.id_usuario);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  async verificarVinculoPersona(params: {
    usuarioId: string;
    vinculoId: string;
    fuenteVerificacion?: string;
    motivo?: string;
    solicitante?: SolicitanteAdmin;
  }) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const vRes = await cliente.query<{ id_vinculo: string; id_persona: string; codigo: string }>(
        `SELECT vi.id_vinculo, vi.id_persona, tv.codigo
           FROM sigd_auth.vinculo_institucional vi
           JOIN sigd_auth.tipo_vinculo_institucional tv ON tv.id_tipo_vinculo = vi.id_tipo_vinculo
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = vi.id_persona AND cu.id_usuario = $2::uuid
          WHERE vi.id_vinculo = $1::uuid
          FOR UPDATE OF vi`,
        [params.vinculoId, params.usuarioId],
      );
      const vinc = vRes.rows[0];
      if (!vinc) throw new NotFoundError({ message: 'Vínculo institucional no encontrado para el usuario.' });

      const { actorId } = await validarJerarquiaYDelegacion(cliente, {
        solicitante: params.solicitante,
        idUsuarioObjetivo: params.usuarioId,
        idPersonaObjetivo: vinc.id_persona,
      });

      const fuente = params.fuenteVerificacion?.trim() || 'VERIFICACION_ADMINISTRATIVA_SIGD';
      await cliente.query(
        `UPDATE sigd_auth.vinculo_institucional
            SET verificado = TRUE,
                verificado_por = $2::uuid,
                verificado_en = now(),
                fuente_verificacion = $3,
                actualizado_en = now()
          WHERE id_vinculo = $1::uuid`,
        [vinc.id_vinculo, actorId, fuente],
      );

      await registrarAuditoriaPrivilegio(cliente, {
        idUsuarioAfectado: params.usuarioId,
        idPersonaAfectada: vinc.id_persona,
        accion: 'VINCULO_VERIFICADO',
        estadoAnterior: 'NO_VERIFICADO',
        estadoNuevo: 'VERIFICADO',
        motivo: params.motivo?.trim() || `Verificación de vínculo ${vinc.codigo}`,
        detalles: { vinculoId: vinc.id_vinculo, codigo: vinc.codigo, fuente },
        actorUsuarioId: actorId,
      });

      await cliente.query('COMMIT');
      return this.obtenerFichaPrivilegiosUsuario(params.usuarioId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  async listarAuditoriaGlobal(limite = 60) {
    const res = await this.pool.query<any>(
      `SELECT ah.*,
              COALESCE(pn_af.nombre_completo, cu_af.usuario) AS usuario_afectado_nombre,
              p_af.id_documento AS usuario_afectado_documento,
              COALESCE(pn_ac.nombre_completo, cu_ac.usuario, 'SISTEMA') AS actor_nombre
         FROM sigd_org.habilitacion_auditoria ah
         JOIN sigd_auth.cuenta_usuario cu_af ON cu_af.id_usuario = ah.id_usuario_afectado
         JOIN sigd_auth.persona p_af ON p_af.id_persona = ah.id_persona_afectada
         LEFT JOIN sigd_auth.persona_natural pn_af ON pn_af.id_persona = p_af.id_persona
         LEFT JOIN sigd_auth.cuenta_usuario cu_ac ON cu_ac.id_usuario = ah.actor_usuario_id
         LEFT JOIN sigd_auth.persona_natural pn_ac ON pn_ac.id_persona = cu_ac.id_persona
        ORDER BY ah.creado_en DESC
        LIMIT $1`,
      [Math.min(Math.max(1, limite), 200)],
    );
    return res.rows.map((a) => ({
      auditoriaId: a.auditoria_hab_id,
      habilitacionId: a.habilitacion_id,
      idUsuarioAfectado: a.id_usuario_afectado,
      usuarioAfectadoNombre: a.usuario_afectado_nombre,
      usuarioAfectadoDocumento: a.usuario_afectado_documento,
      accion: a.accion,
      estadoAnterior: a.estado_anterior,
      estadoNuevo: a.estado_nuevo,
      motivo: a.motivo,
      actorNombre: a.actor_nombre,
      detalles: a.detalles ?? {},
      creadoEn: new Date(a.creado_en).toISOString(),
    }));
  }
}
