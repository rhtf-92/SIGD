import type { Pool } from 'pg';
import { esModeloIdentidadActivado } from '../../config/identidad.config.js';
import { PERMISO_VALIDACION_VINCULO_INSTITUCIONAL } from '../../domains/identicore/identidadInstitucional.service.js';

export type DbQuery = Pick<Pool, 'query'>;

export interface EncargaturaActivaCoordinada {
  origen: 'UNIDAD_ENCARGATURA' | 'ENCARGATURA_DESPACHO';
  registroId: string;
  areaId: string | null;
  cargoId: string;
  encargadoUsuarioId: string;
  titularUsuarioId: string | null;
  inicio: string;
  fin: string | null;
  autoridadAutorizaId: string | null;
}

export interface EvaluacionVigenciaContexto {
  valido: boolean;
  motivoBloqueo?: string;
  codigoBloqueo?:
    | 'CUENTA_INACTIVA'
    | 'ASIGNACION_FINALIZADA_O_INEXISTENTE'
    | 'AREA_INACTIVA'
    | 'CARGO_INACTIVO'
    | 'RESPONSABLE_NO_VIGENTE'
    | 'ENCARGATURA_NO_VIGENTE'
    | 'CONFLICTO_ENCARGATURAS_CONTRADICTORIAS'
    | 'SIN_FACULTAD_EXPRESA'
    | 'VINCULO_INSTITUCIONAL_NO_VALIDO';
}

export interface RequisitosActivacionIdentidadDTO {
  modeloActivadoActual: boolean;
  listoParaActivar: boolean;
  esquemaM41Disponible: boolean;
  esquemaM46Disponible: boolean;
  cuentasInternasActivas: number;
  personasInternasDistintasActivas: number;
  cuentasInternasConVinculoValidado: number;
  personasInternasConVinculoValidado: number;
  cuentasInternasPendientesValidacion: number;
  personasInternasPendientesValidacion: number;
  cuentasAdministrativasTecnicas: number;
  cuentasExternas: number;
  cuentasInactivas: number;
  asignacionesVigentes: number;
  asignacionesFinalizadas: number;
  responsablesFormalesVigentes: number;
  encargaturasVigentes: number;
  cuentasSinVinculoActivoValidado: number;
  areasTotales: number;
  areasSinResponsableTitularFormal: number;
  autoridadesValidacionConfiguradas: number;
  encargaturasContradictorias: number;
  requisitosBloqueantes: string[];
  observacionesInformativasNoBloqueantes: string[];
  pendientes: string[];
}

/**
 * Coordina sigd_org.unidad_encargatura (M46) con sigd_org.encargatura_despacho (DocuCore)
 * sin fusionar ni eliminar ningún mecanismo histórico.
 * Si ambos mecanismos designan encargados distintos simultáneos sobre la misma área/cargo,
 * actúa fail-closed reportando conflicto contradictorio.
 */
export async function evaluarCoordinacionEncargaturasUnidad(
  db: DbQuery,
  params: { areaId: string; institucionId?: string | null; ahora?: Date },
): Promise<{
  conflictoContradictorio: boolean;
  motivoConflicto?: string;
  encargaturaActiva: EncargaturaActivaCoordinada | null;
}> {
  const ahoraIso = (params.ahora ?? new Date()).toISOString();

  const [unidadRes, despachoRes] = await Promise.all([
    db.query<{
      encargatura_unidad_id: string;
      area_id: string;
      cargo_id: string;
      id_usuario_encargado: string;
      titular_usuario_id: string | null;
      fecha_inicio: Date;
      fecha_fin: Date;
      autoridad_autoriza_id: string;
    }>(
      `SELECT ue.encargatura_unidad_id::text,
              ue.area_id::text,
              ue.cargo_id::text,
              ue.id_usuario_encargado::text,
              ur.id_usuario::text AS titular_usuario_id,
              ue.fecha_inicio,
              ue.fecha_fin,
              ue.autoridad_autoriza_id::text
         FROM sigd_org.unidad_encargatura ue
         LEFT JOIN sigd_org.unidad_responsable ur ON ur.responsable_id = ue.responsable_titular_id
        WHERE ue.area_id = $1::uuid
          AND ($2::uuid IS NULL OR ue.institucion_id = $2::uuid)
          AND ue.revocado_en IS NULL
          AND ue.estado_registro IN ('PROGRAMADA', 'VIGENTE')
          AND ue.fecha_inicio <= $3::timestamptz
          AND ue.fecha_fin > $3::timestamptz
        ORDER BY ue.fecha_inicio DESC`,
      [params.areaId, params.institucionId ?? null, ahoraIso],
    ).catch(() => ({ rows: [] })),
    db.query<{
      encargatura_id: string;
      area_despacho_id: string | null;
      cargo_id: string;
      usuario_id: string;
      titular_usuario_id: string;
      inicio: Date;
      fin: Date | null;
      autoridad_designante_id: string | null;
    }>(
      `SELECT ed.encargatura_id::text,
              ed.area_despacho_id::text,
              ed.cargo_id::text,
              ed.usuario_id::text,
              ed.titular_usuario_id::text,
              ed.inicio,
              ed.fin,
              ed.autoridad_designante_id::text
         FROM sigd_org.encargatura_despacho ed
        WHERE ed.area_despacho_id = $1::uuid
          AND ($2::uuid IS NULL OR ed.institucion_id = $2::uuid)
          AND ed.vigente = TRUE
          AND ed.revocado_en IS NULL
          AND ed.inicio <= $3::timestamptz
          AND (ed.fin IS NULL OR ed.fin > $3::timestamptz)
        ORDER BY ed.inicio DESC`,
      [params.areaId, params.institucionId ?? null, ahoraIso],
    ).catch(() => ({ rows: [] })),
  ]);

  const encUnidad = unidadRes.rows[0];
  const encDesp = despachoRes.rows[0];

  if (encUnidad && encDesp && encUnidad.id_usuario_encargado !== encDesp.usuario_id) {
    return {
      conflictoContradictorio: true,
      motivoConflicto:
        'Contradicción detectada entre sigd_org.unidad_encargatura y sigd_org.encargatura_despacho para la misma unidad orgánica.',
      encargaturaActiva: null,
    };
  }

  if (encUnidad) {
    return {
      conflictoContradictorio: false,
      encargaturaActiva: {
        origen: 'UNIDAD_ENCARGATURA',
        registroId: encUnidad.encargatura_unidad_id,
        areaId: encUnidad.area_id,
        cargoId: encUnidad.cargo_id,
        encargadoUsuarioId: encUnidad.id_usuario_encargado,
        titularUsuarioId: encUnidad.titular_usuario_id,
        inicio: encUnidad.fecha_inicio.toISOString(),
        fin: encUnidad.fecha_fin.toISOString(),
        autoridadAutorizaId: encUnidad.autoridad_autoriza_id,
      },
    };
  }

  if (encDesp) {
    return {
      conflictoContradictorio: false,
      encargaturaActiva: {
        origen: 'ENCARGATURA_DESPACHO',
        registroId: encDesp.encargatura_id,
        areaId: encDesp.area_despacho_id,
        cargoId: encDesp.cargo_id,
        encargadoUsuarioId: encDesp.usuario_id,
        titularUsuarioId: encDesp.titular_usuario_id,
        inicio: encDesp.inicio.toISOString(),
        fin: encDesp.fin ? encDesp.fin.toISOString() : null,
        autoridadAutorizaId: encDesp.autoridad_designante_id,
      },
    };
  }

  return { conflictoContradictorio: false, encargaturaActiva: null };
}

/**
 * Evalúa la cadena completa de vigencia institucional requerida para derivar o sostener
 * un contexto operativo en el modelo integrado (cuenta -> área -> cargo -> asignación -> designación/encargatura).
 * Nunca mantiene vigente una designación cuya asignación de origen ya finalizó.
 */
export async function validarCadenaVigenciaContextoInstitucional(
  db: DbQuery,
  params: {
    idUsuario: string;
    areaId?: string | null;
    idAsignacionPersonal?: string | null;
    responsableId?: string | null;
    encargaturaUnidadId?: string | null;
    requiereFacultadExpresa?: boolean;
    tienePermisosExpresos?: boolean;
    ahora?: Date;
  },
): Promise<EvaluacionVigenciaContexto> {
  const ahoraIso = (params.ahora ?? new Date()).toISOString();

  const cuentaRes = await db.query<{ activo: boolean }>(
    `SELECT activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid`,
    [params.idUsuario],
  );
  if (cuentaRes.rows.length !== 1 || cuentaRes.rows[0].activo !== true) {
    return {
      valido: false,
      codigoBloqueo: 'CUENTA_INACTIVA',
      motivoBloqueo: 'La cuenta de usuario se encuentra inactiva o no existe.',
    };
  }

  if (params.requiereFacultadExpresa && !params.tienePermisosExpresos) {
    return {
      valido: false,
      codigoBloqueo: 'SIN_FACULTAD_EXPRESA',
      motivoBloqueo: 'No existen permisos o facultades expresamente concedidas para este contexto.',
    };
  }

  if (params.responsableId) {
    const respRes = await db.query<{
      responsable_vigente: boolean;
      asig_vigente: boolean;
      area_vigente: boolean;
      cargo_vigente: boolean;
      id_usuario: string;
    }>(
      `SELECT (ur.revocado_en IS NULL AND ur.vigente_desde <= $2::timestamptz AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > $2::timestamptz)) AS responsable_vigente,
              (ap.vigente_desde <= $2::timestamptz AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > $2::timestamptz)) AS asig_vigente,
              a.vigente AS area_vigente,
              c.vigente AS cargo_vigente,
              ur.id_usuario::text AS id_usuario
         FROM sigd_org.unidad_responsable ur
         JOIN sigd_org.asignacion_personal ap ON ap.id_asignacion = ur.id_asignacion
         JOIN sigd_org.area a ON a.area_id = ur.area_id
         JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE ur.responsable_id = $1::uuid`,
      [params.responsableId, ahoraIso],
    );
    const fila = respRes.rows[0];
    if (!fila || fila.id_usuario !== params.idUsuario || !fila.responsable_vigente) {
      return {
        valido: false,
        codigoBloqueo: 'RESPONSABLE_NO_VIGENTE',
        motivoBloqueo: 'La designación formal de responsable no existe, fue revocada o se encuentra fuera de vigencia.',
      };
    }
    if (!fila.asig_vigente) {
      return {
        valido: false,
        codigoBloqueo: 'ASIGNACION_FINALIZADA_O_INEXISTENTE',
        motivoBloqueo: 'La asignación de origen de la designación ya finalizó o aún no inicia.',
      };
    }
    if (!fila.area_vigente) {
      return { valido: false, codigoBloqueo: 'AREA_INACTIVA', motivoBloqueo: 'El área orgánica se encuentra inactiva.' };
    }
    if (!fila.cargo_vigente) {
      return { valido: false, codigoBloqueo: 'CARGO_INACTIVO', motivoBloqueo: 'El cargo institucional se encuentra inactivo.' };
    }
  }

  if (params.encargaturaUnidadId) {
    const encRes = await db.query<{
      enc_vigente: boolean;
      area_id: string;
      institucion_id: string;
      area_vigente: boolean;
      cargo_vigente: boolean;
      id_usuario_encargado: string;
      asig_vigente: boolean | null;
    }>(
      `SELECT (ue.revocado_en IS NULL
               AND ue.estado_registro IN ('PROGRAMADA', 'VIGENTE')
               AND ue.fecha_inicio <= $2::timestamptz
               AND ue.fecha_fin > $2::timestamptz) AS enc_vigente,
              ue.area_id::text,
              ue.institucion_id::text,
              a.vigente AS area_vigente,
              c.vigente AS cargo_vigente,
              ue.id_usuario_encargado::text,
              CASE WHEN ue.id_asignacion_encargado IS NULL THEN NULL
                   ELSE EXISTS (
                     SELECT 1 FROM sigd_org.asignacion_personal ap
                      WHERE ap.id_asignacion = ue.id_asignacion_encargado
                        AND ap.vigente_desde <= $2::timestamptz
                        AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > $2::timestamptz)
                   )
              END AS asig_vigente
         FROM sigd_org.unidad_encargatura ue
         JOIN sigd_org.area a ON a.area_id = ue.area_id
         JOIN sigd_org.cargo c ON c.cargo_id = ue.cargo_id
        WHERE ue.encargatura_unidad_id = $1::uuid`,
      [params.encargaturaUnidadId, ahoraIso],
    );
    const enc = encRes.rows[0];
    if (!enc || enc.id_usuario_encargado !== params.idUsuario || !enc.enc_vigente) {
      return {
        valido: false,
        codigoBloqueo: 'ENCARGATURA_NO_VIGENTE',
        motivoBloqueo: 'La encargatura temporal es futura, vencida o revocada.',
      };
    }
    if (enc.asig_vigente === false) {
      return {
        valido: false,
        codigoBloqueo: 'ASIGNACION_FINALIZADA_O_INEXISTENTE',
        motivoBloqueo: 'La asignación vinculada a la encargatura ya finalizó.',
      };
    }
    if (!enc.area_vigente) {
      return { valido: false, codigoBloqueo: 'AREA_INACTIVA', motivoBloqueo: 'El área orgánica encargada está inactiva.' };
    }
    if (!enc.cargo_vigente) {
      return { valido: false, codigoBloqueo: 'CARGO_INACTIVO', motivoBloqueo: 'El cargo encargado está inactivo.' };
    }

    const coord = await evaluarCoordinacionEncargaturasUnidad(db, {
      areaId: enc.area_id,
      institucionId: enc.institucion_id,
      ahora: params.ahora,
    });
    if (coord.conflictoContradictorio) {
      return {
        valido: false,
        codigoBloqueo: 'CONFLICTO_ENCARGATURAS_CONTRADICTORIAS',
        motivoBloqueo: coord.motivoConflicto,
      };
    }
  }

  if (params.idAsignacionPersonal) {
    const asigRes = await db.query<{
      id_usuario: string;
      asig_vigente: boolean;
      area_vigente: boolean;
      cargo_vigente: boolean;
    }>(
      `SELECT ap.id_usuario::text,
              (ap.vigente_desde <= $2::timestamptz AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > $2::timestamptz)) AS asig_vigente,
              a.vigente AS area_vigente,
              c.vigente AS cargo_vigente
         FROM sigd_org.asignacion_personal ap
         JOIN sigd_org.area a ON a.area_id = ap.area_id
         JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE ap.id_asignacion = $1::uuid`,
      [params.idAsignacionPersonal, ahoraIso],
    );
    const asig = asigRes.rows[0];
    if (!asig || asig.id_usuario !== params.idUsuario || !asig.asig_vigente) {
      return {
        valido: false,
        codigoBloqueo: 'ASIGNACION_FINALIZADA_O_INEXISTENTE',
        motivoBloqueo: 'La asignación de personal de origen ha finalizado o no se encuentra vigente.',
      };
    }
    if (!asig.area_vigente) {
      return { valido: false, codigoBloqueo: 'AREA_INACTIVA', motivoBloqueo: 'El área orgánica de la asignación está inactiva.' };
    }
    if (!asig.cargo_vigente) {
      return { valido: false, codigoBloqueo: 'CARGO_INACTIVO', motivoBloqueo: 'El cargo de la asignación está inactivo.' };
    }
  } else if (params.areaId) {
    const areaRes = await db.query<{ vigente: boolean }>(
      `SELECT vigente FROM sigd_org.area WHERE area_id = $1::uuid`,
      [params.areaId],
    );
    if (areaRes.rows.length === 1 && !areaRes.rows[0].vigente) {
      return {
        valido: false,
        codigoBloqueo: 'AREA_INACTIVA',
        motivoBloqueo: 'El área orgánica asociada al contexto está inactiva.',
      };
    }
  }

  return { valido: true };
}

/**
 * Cuando la asignación de personal requerida (cuando existe asignación vinculada al usuario y área)
 * fue finalizada y NO queda otra asignación vigente en esa área para el mismo usuario,
 * el modelo integrado invalida contextos derivados de esa asignación.
 * Mientras SIGD_IDENTIDAD_MODELO_ACTIVO=false, los contextos legados de compatibilidad sin
 * bloqueo explícito continúan operando sin interrupción.
 */
export async function tieneAsignacionVigenteEnAreaSiExigible(
  db: DbQuery,
  idUsuario: string,
  areaId: string | null,
): Promise<boolean> {
  if (!esModeloIdentidadActivado() || !areaId) {
    return true;
  }
  try {
    const { rows } = await db.query<{ tiene: boolean; existen_asigs_historicas: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_org.asignacion_personal ap
           JOIN sigd_org.area a ON a.area_id = ap.area_id AND a.vigente = TRUE
           JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id AND c.vigente = TRUE
          WHERE ap.id_usuario = $1::uuid
            AND ap.area_id = $2::uuid
            AND ap.vigente_desde <= now()
            AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
       ) AS tiene,
       EXISTS (
         SELECT 1 FROM sigd_org.asignacion_personal ap2
          WHERE ap2.id_usuario = $1::uuid AND ap2.area_id = $2::uuid
       ) AS existen_asigs_historicas`,
      [idUsuario, areaId],
    );
    return rows[0]?.tiene === true;
  } catch {
    return false;
  }
}

export async function diagnosticarRequisitosActivacionIdentidad(
  db: DbQuery,
): Promise<RequisitosActivacionIdentidadDTO> {
  const modeloActivadoActual = esModeloIdentidadActivado();

  const schemaRes = await db.query<{ m41: boolean; m46: boolean }>(`
    SELECT (to_regclass('sigd_auth.vinculo_institucional') IS NOT NULL) AS m41,
           (to_regclass('sigd_org.unidad_responsable') IS NOT NULL
            AND to_regclass('sigd_org.unidad_encargatura') IS NOT NULL) AS m46
  `);
  const esquemaM41Disponible = schemaRes.rows[0]?.m41 === true;
  const esquemaM46Disponible = schemaRes.rows[0]?.m46 === true;

  const statsRes = await db.query<{
    cuentas_internas_activas: number;
    personas_internas_distintas_activas: number;
    cuentas_internas_con_vinculo: number;
    personas_internas_con_vinculo: number;
    cuentas_internas_sin_vinculo: number;
    personas_internas_sin_vinculo: number;
    cuentas_admin_tecnicas: number;
    cuentas_externas: number;
    cuentas_inactivas: number;
    asignaciones_vigentes: number;
    asignaciones_finalizadas: number;
    responsables_vigentes: number;
    encargaturas_vigentes: number;
    areas_totales: number;
    areas_sin_titular: number;
    autoridades_validacion: number;
    encargaturas_contradictorias: number;
  }>(
    `SELECT
       (SELECT COUNT(DISTINCT cu.id_usuario)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo NOT IN ('CIUDADANO', 'ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE) AS cuentas_internas_activas,
       (SELECT COUNT(DISTINCT cu.id_persona)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo NOT IN ('CIUDADANO', 'ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE) AS personas_internas_distintas_activas,
       (SELECT COUNT(DISTINCT cu.id_usuario)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo NOT IN ('CIUDADANO', 'ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE
           AND EXISTS (
             SELECT 1 FROM sigd_auth.vinculo_institucional v
              WHERE v.id_persona = cu.id_persona
                AND v.estado = 'ACTIVO'
                AND v.validado_por IS NOT NULL
                AND v.evidencia_verificada = TRUE
                AND v.fecha_inicio <= now()
                AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
           )) AS cuentas_internas_con_vinculo,
       (SELECT COUNT(DISTINCT cu.id_persona)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo NOT IN ('CIUDADANO', 'ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE
           AND EXISTS (
             SELECT 1 FROM sigd_auth.vinculo_institucional v
              WHERE v.id_persona = cu.id_persona
                AND v.estado = 'ACTIVO'
                AND v.validado_por IS NOT NULL
                AND v.evidencia_verificada = TRUE
                AND v.fecha_inicio <= now()
                AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
           )) AS personas_internas_con_vinculo,
       (SELECT COUNT(DISTINCT cu.id_usuario)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo NOT IN ('CIUDADANO', 'ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM sigd_auth.vinculo_institucional v
              WHERE v.id_persona = cu.id_persona
                AND v.estado = 'ACTIVO'
                AND v.validado_por IS NOT NULL
                AND v.evidencia_verificada = TRUE
                AND v.fecha_inicio <= now()
                AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
           )) AS cuentas_internas_sin_vinculo,
       (SELECT COUNT(DISTINCT cu.id_persona)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo NOT IN ('CIUDADANO', 'ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM sigd_auth.vinculo_institucional v
              WHERE v.id_persona = cu.id_persona
                AND v.estado = 'ACTIVO'
                AND v.validado_por IS NOT NULL
                AND v.evidencia_verificada = TRUE
                AND v.fecha_inicio <= now()
                AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
           )) AS personas_internas_sin_vinculo,
       (SELECT COUNT(DISTINCT cu.id_usuario)::int
          FROM sigd_auth.cuenta_usuario cu
          JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
            AND rs.codigo IN ('ADMINISTRADOR', 'SUPER_ADMIN')
         WHERE cu.activo = TRUE) AS cuentas_admin_tecnicas,
       (SELECT COUNT(DISTINCT cu.id_usuario)::int
          FROM sigd_auth.cuenta_usuario cu
         WHERE cu.activo = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM sigd_org.usuario_rol ur
             JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
              WHERE ur.id_usuario = cu.id_usuario
                AND ur.vigente_desde <= now() AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                AND rs.codigo <> 'CIUDADANO'
           )) AS cuentas_externas,
       (SELECT COUNT(*)::int FROM sigd_auth.cuenta_usuario WHERE activo = FALSE) AS cuentas_inactivas,
       (SELECT COUNT(*)::int FROM sigd_org.asignacion_personal WHERE vigente_desde <= now() AND (vigente_hasta IS NULL OR vigente_hasta > now())) AS asignaciones_vigentes,
       (SELECT COUNT(*)::int FROM sigd_org.asignacion_personal WHERE vigente_hasta IS NOT NULL AND vigente_hasta <= now()) AS asignaciones_finalizadas,
       (SELECT COUNT(*)::int FROM sigd_org.unidad_responsable WHERE revocado_en IS NULL AND vigente_desde <= now() AND (vigente_hasta IS NULL OR vigente_hasta > now())) AS responsables_vigentes,
       (SELECT COUNT(*)::int FROM sigd_org.unidad_encargatura WHERE revocado_en IS NULL AND estado_registro IN ('PROGRAMADA', 'VIGENTE') AND fecha_inicio <= now() AND fecha_fin > now()) AS encargaturas_vigentes,
       (SELECT COUNT(*)::int FROM sigd_org.area WHERE vigente = TRUE) AS areas_totales,
       (SELECT COUNT(*)::int FROM sigd_org.area a
         WHERE a.vigente = TRUE
           AND NOT EXISTS (
             SELECT 1 FROM sigd_org.unidad_responsable ur
              WHERE ur.area_id = a.area_id
                AND ur.revocado_en IS NULL
                AND ur.vigente_desde <= now()
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
           )) AS areas_sin_titular,
       (SELECT COUNT(DISTINCT ur.id_usuario)::int
          FROM sigd_org.usuario_rol ur
          JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
          JOIN sigd_org.rol_permiso rp ON rp.rol_id = rs.rol_id
          JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
         WHERE p.codigo = $1
           AND ur.vigente_desde <= now()
           AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())) AS autoridades_validacion,
       (SELECT COUNT(*)::int
          FROM sigd_org.unidad_encargatura ue
          JOIN sigd_org.encargatura_despacho ed
            ON ed.area_despacho_id = ue.area_id
           AND ed.institucion_id = ue.institucion_id
         WHERE ue.revocado_en IS NULL AND ue.fecha_inicio <= now() AND ue.fecha_fin > now()
           AND ed.vigente = TRUE AND ed.revocado_en IS NULL AND ed.inicio <= now() AND (ed.fin IS NULL OR ed.fin > now())
           AND ue.id_usuario_encargado <> ed.usuario_id) AS encargaturas_contradictorias`,
    [PERMISO_VALIDACION_VINCULO_INSTITUCIONAL],
  );

  const s = statsRes.rows[0];
  const requisitosBloqueantes: string[] = [];
  const observacionesInformativasNoBloqueantes: string[] = [];

  if (!esquemaM41Disponible) requisitosBloqueantes.push('Aplicar esquema M41.');
  if (!esquemaM46Disponible) requisitosBloqueantes.push('Aplicar esquema M46.');
  if (s.autoridades_validacion === 0) {
    requisitosBloqueantes.push(
      `Autorizar y asignar formalmente al menos una autoridad institucional con ${PERMISO_VALIDACION_VINCULO_INSTITUCIONAL} (Secretaría Académica / RRHH / Autoridad designada).`,
    );
  }
  if (s.cuentas_internas_sin_vinculo > 0) {
    requisitosBloqueantes.push(
      `Validar el vínculo institucional de ${s.cuentas_internas_sin_vinculo} cuenta(s) interna(s) operativa(s) (${s.personas_internas_sin_vinculo} persona(s) distinta(s)) antes de activar SIGD_IDENTIDAD_MODELO_ACTIVO=true.`,
    );
  }
  if (s.encargaturas_contradictorias > 0) {
    requisitosBloqueantes.push(`Resolver ${s.encargaturas_contradictorias} conflicto(s) entre encargaturas de unidad y despacho.`);
  }

  // H2: No exigir 28 titulares ni bloquear sistema por observaciones no bloqueantes
  if (s.areas_sin_titular > 0) {
    observacionesInformativasNoBloqueantes.push(
      `Observación informativa (NO bloqueante): ${s.areas_sin_titular} de ${s.areas_totales} unidades vigentes operan sin responsable titular formal; las actuaciones reservadas a jefatura permanecen bloqueadas en esas unidades.`,
    );
  }
  if (s.cuentas_admin_tecnicas > 0) {
    observacionesInformativasNoBloqueantes.push(
      `Observación informativa (NO bloqueante): ${s.cuentas_admin_tecnicas} cuenta(s) administrativa(s) técnica(s) no se asumen automáticamente como vínculo laboral institucional ni autoridad de validación.`,
    );
  }
  observacionesInformativasNoBloqueantes.push(
    'Políticas de egresados, titulados y practicantes internos permanecen pendientes de aprobación expresa.',
  );

  return {
    modeloActivadoActual,
    listoParaActivar: requisitosBloqueantes.length === 0,
    esquemaM41Disponible,
    esquemaM46Disponible,
    cuentasInternasActivas: s.cuentas_internas_activas,
    personasInternasDistintasActivas: s.personas_internas_distintas_activas,
    cuentasInternasConVinculoValidado: s.cuentas_internas_con_vinculo,
    personasInternasConVinculoValidado: s.personas_internas_con_vinculo,
    cuentasInternasPendientesValidacion: s.cuentas_internas_sin_vinculo,
    personasInternasPendientesValidacion: s.personas_internas_sin_vinculo,
    cuentasAdministrativasTecnicas: s.cuentas_admin_tecnicas,
    cuentasExternas: s.cuentas_externas,
    cuentasInactivas: s.cuentas_inactivas,
    asignacionesVigentes: s.asignaciones_vigentes,
    asignacionesFinalizadas: s.asignaciones_finalizadas,
    responsablesFormalesVigentes: s.responsables_vigentes,
    encargaturasVigentes: s.encargaturas_vigentes,
    cuentasSinVinculoActivoValidado: s.cuentas_internas_sin_vinculo,
    areasTotales: s.areas_totales,
    areasSinResponsableTitularFormal: s.areas_sin_titular,
    autoridadesValidacionConfiguradas: s.autoridades_validacion,
    encargaturasContradictorias: s.encargaturas_contradictorias,
    requisitosBloqueantes,
    observacionesInformativasNoBloqueantes,
    pendientes: requisitosBloqueantes,
  };
}
