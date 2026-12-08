import type { Pool, PoolClient } from 'pg';
import { esModoEstrictoAutorizacion } from '../../core/auth/authorization.service.js';
import type { ActorDocuCore } from './docucore.auth.js';

export type AccionDocumentalMemorando =
  | 'REDACTAR'
  | 'REVISAR'
  | 'PREPARAR_FIRMA'
  | 'FIRMAR'
  | 'EMITIR'
  | 'RECEPCIONAR'
  | 'ACUSAR';

export interface ResultadoCompetenciaDocumental {
  autorizado: boolean;
  motivoDenegacion: string | null;
  codigoDenegacion: string | null;
  fuenteAutoridad: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cumpleFiltroTipoDocumental(alcance: unknown, tipoDocumentalCodigo: string): boolean {
  if (!alcance || typeof alcance !== 'object' || Array.isArray(alcance)) {
    return true;
  }
  const obj = alcance as Record<string, unknown>;
  const tipos = obj.tiposDocumentales;
  if (!Array.isArray(tipos)) {
    return true;
  }
  return tipos.some((t) => String(t).trim().toUpperCase() === tipoDocumentalCodigo.toUpperCase());
}

/**
 * Evalúa de forma estricta (fail-closed) las competencias documentales institucionales
 * de un actor sobre un área emisora y un tipo documental específico ('MEM').
 *
 * Distingue explícitamente:
 *  - REDACTAR: personal operativo institucional adscrito al área emisora.
 *  - REVISAR: personal del área emisora (en borrador/pendiente) o destinataria (solo tras emisión),
 *             o autoridad con alcance jerárquico/firma sobre la unidad emisora.
 *  - PREPARAR_FIRMA: funcionario con evidencia vigente en BD de facultad de firma/despacho
 *             específica para el área emisora y tipo documental 'MEM'.
 *  - EMITIR: reservado para la Fase 5C.3 tras firma digital física DNIe y aprobación de siglas.
 */
export async function obtenerUnidadesVigentesActor(
  db: Pool | PoolClient,
  actor: ActorDocuCore,
): Promise<Set<string>> {
  const resultado = new Set<string>(actor.areasActivas);
  if (actor.esMockUnitarioSinBd || !UUID_RE.test(actor.idUsuario)) {
    return resultado;
  }
  const res = await db.query<{ area_id: string }>(
    `SELECT DISTINCT area_id::text AS area_id FROM (
       SELECT ap.area_id
         FROM sigd_org.asignacion_personal ap
        WHERE ap.id_usuario = $1::uuid AND ap.estado = 'ACTIVO'
          AND ap.vigente_desde <= clock_timestamp()
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
       UNION ALL
       SELECT rt.area_id
         FROM sigd_org.responsabilidad_temporal rt
        WHERE rt.id_usuario = $1::uuid AND rt.estado = 'ACTIVO'
          AND rt.vigente_desde <= clock_timestamp()
          AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
       UNION ALL
       SELECT ur.area_id
         FROM sigd_org.usuario_rol ur
        WHERE ur.id_usuario = $1::uuid
          AND ur.vigente_desde <= clock_timestamp()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
       UNION ALL
       SELECT hi.area_id
         FROM sigd_org.habilitacion_institucional hi
        WHERE hi.id_usuario = $1::uuid AND hi.estado = 'ACTIVA'
          AND hi.fecha_inicio <= clock_timestamp()
          AND (hi.fecha_fin IS NULL OR hi.fecha_fin > clock_timestamp())
       UNION ALL
       SELECT COALESCE(a_sub.area_id, apo.area_id) AS area_id
         FROM sigd_org.asignacion_perfil_operativo apo
    LEFT JOIN sigd_org.area a_a ON a_a.area_id = apo.area_id AND apo.scope = 'SUBARBOL' AND a_a.vigente = true
    LEFT JOIN sigd_org.area a_sub ON a_sub.vigente = true AND a_sub.path <@ a_a.path
        WHERE apo.id_usuario = $1::uuid AND apo.estado = 'ACTIVO'
          AND apo.vigente_desde <= clock_timestamp()
          AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
          AND (apo.area_id IS NOT NULL OR apo.scope = 'SUBARBOL')
     ) u
     WHERE area_id IS NOT NULL`,
    [actor.idUsuario],
  );
  for (const r of res.rows) {
    resultado.add(r.area_id);
  }
  return resultado;
}

async function consultarPertenenciaUnidad(
  db: Pool | PoolClient,
  idUsuario: string,
  areaId: string,
  permisoRequerido?: 'DOCUMENTO_REDACTAR' | 'DOCUMENTO_VER',
): Promise<string | null> {
  const modoEstricto = esModoEstrictoAutorizacion();
  const resPertenencia = await db.query<{ fuente: string }>(
    `SELECT fuente FROM (
       SELECT 'ASIGNACION_PERSONAL' AS fuente
         FROM sigd_org.asignacion_personal ap
        WHERE ap.id_usuario = $1::uuid
          AND ap.area_id = $2::uuid
          AND ap.estado = 'ACTIVO'
          AND ap.vigente_desde <= clock_timestamp()
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
       UNION ALL
       SELECT 'RESPONSABILIDAD_TEMPORAL' AS fuente
         FROM sigd_org.responsabilidad_temporal rt
        WHERE rt.id_usuario = $1::uuid
          AND rt.area_id = $2::uuid
          AND rt.estado = 'ACTIVO'
          AND rt.vigente_desde <= clock_timestamp()
          AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
       UNION ALL
       SELECT 'USUARIO_ROL' AS fuente
         FROM sigd_org.usuario_rol ur
        WHERE ur.id_usuario = $1::uuid
          AND ur.area_id = $2::uuid
          AND ur.vigente_desde <= clock_timestamp()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
       UNION ALL
       SELECT 'HABILITACION_INSTITUCIONAL' AS fuente
         FROM sigd_org.habilitacion_institucional hi
        WHERE hi.id_usuario = $1::uuid
          AND hi.area_id = $2::uuid
          AND hi.estado = 'ACTIVA'
          AND hi.fecha_inicio <= clock_timestamp()
          AND (hi.fecha_fin IS NULL OR hi.fecha_fin > clock_timestamp())
       UNION ALL
       SELECT 'PERFIL_OPERATIVO_' || apo.scope AS fuente
         FROM sigd_org.asignacion_perfil_operativo apo
         JOIN sigd_org.perfil_operativo po ON po.perfil_id = apo.perfil_id
    LEFT JOIN sigd_org.area a_a ON a_a.area_id = apo.area_id
    LEFT JOIN sigd_org.area a_e ON a_e.area_id = $2::uuid
        WHERE apo.id_usuario = $1::uuid
          AND apo.estado = 'ACTIVO'
          AND po.vigente = true
          AND apo.vigente_desde <= clock_timestamp()
          AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
          AND ($3::boolean = false OR po.codigo NOT IN ('ADMINISTRADOR_SIGD', 'CIUDADANO_PORTAL'))
          AND (
            $4::text IS NULL
            OR EXISTS (
              SELECT 1
                FROM sigd_org.perfil_permiso pp
                JOIN sigd_org.permiso_sistema p ON p.permiso_id = pp.permiso_id
               WHERE pp.perfil_id = po.perfil_id
                 AND p.codigo = $4::text
            )
          )
          AND (
            apo.scope = 'INSTITUCIONAL'
            OR (apo.scope = 'AREA' AND apo.area_id = $2::uuid)
            OR (apo.scope = 'SUBARBOL' AND a_a.vigente = true AND a_e.vigente = true AND a_e.path <@ a_a.path)
          )
     ) q
     LIMIT 1`,
    [idUsuario, areaId, modoEstricto, modoEstricto ? (permisoRequerido ?? null) : null],
  );
  return resPertenencia.rows[0]?.fuente ?? null;
}

export async function evaluarCompetenciaDocumental(
  db: Pool | PoolClient,
  actor: ActorDocuCore,
  params: {
    areaEmisoraId: string;
    areaDestinatariaId?: string | null;
    estadoDocumento?: string | null;
    creadoPor?: string | null;
    tipoDocumentalCodigo?: string;
    accion: AccionDocumentalMemorando;
  },
): Promise<ResultadoCompetenciaDocumental> {
  const tipoCodigo = (params.tipoDocumentalCodigo ?? 'MEM').toUpperCase();

  if (actor.esMockUnitarioSinBd || !UUID_RE.test(actor.idUsuario) || !UUID_RE.test(params.areaEmisoraId)) {
    return {
      autorizado: false,
      codigoDenegacion: 'SIN_EVIDENCIA_COMPETENCIA_BD',
      motivoDenegacion: 'No es posible verificar la competencia institucional del actor en base de datos.',
      fuenteAutoridad: null,
    };
  }

  const modoEstricto = esModoEstrictoAutorizacion();
  if (modoEstricto && (params.accion !== 'REVISAR' || tipoCodigo === 'RES' || tipoCodigo === 'INF')) {
    const esSoloAuditor =
      actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR');
    if (esSoloAuditor) {
      return {
        autorizado: false,
        codigoDenegacion: 'PERFIL_SOLO_LECTURA_AUDITORIA',
        motivoDenegacion: 'El perfil AUDITOR_INSTITUCIONAL es estrictamente de solo lectura y no puede redactar, recepcionar ni firmar documentos.',
        fuenteAutoridad: null,
      };
    }
  }

  // RECEPCIONAR / ACUSAR: exige documento EMITIDO y pertenencia real y vigente en la unidad destinataria
  if (params.accion === 'RECEPCIONAR' || params.accion === 'ACUSAR') {
    if (params.estadoDocumento !== 'EMITIDO') {
      return {
        autorizado: false,
        codigoDenegacion: 'DOCUMENTO_NO_EMITIDO',
        motivoDenegacion: 'Solo se puede recepcionar o acusar recibo de memorandos emitidos oficialmente.',
        fuenteAutoridad: null,
      };
    }
    if (!params.areaDestinatariaId || !UUID_RE.test(params.areaDestinatariaId)) {
      return {
        autorizado: false,
        codigoDenegacion: 'AREA_DESTINATARIA_INVALIDA',
        motivoDenegacion: 'El documento carece de una unidad orgánica destinataria válida.',
        fuenteAutoridad: null,
      };
    }
    const fuenteDestino = actor.areasActivas.has(params.areaDestinatariaId)
      ? 'ADSCRIPCION_DESTINATARIA'
      : await consultarPertenenciaUnidad(db, actor.idUsuario, params.areaDestinatariaId);
    if (fuenteDestino !== null) {
      return {
        autorizado: true,
        codigoDenegacion: null,
        motivoDenegacion: null,
        fuenteAutoridad: `UNIDAD_DESTINATARIA:${fuenteDestino}`,
      };
    }
    return {
      autorizado: false,
      codigoDenegacion: 'RECEPTOR_AREA_NO_AUTORIZADA',
      motivoDenegacion:
        'El usuario no posee adscripción o habilitación vigente en la unidad orgánica destinataria para recepcionar/acusar este memorando.',
      fuenteAutoridad: null,
    };
  }

  // Verificar si el usuario tiene adscripción/vínculo operativo directo vigente en el área emisora
  const permisoConsultar =
    params.accion === 'REDACTAR'
      ? 'DOCUMENTO_REDACTAR'
      : params.accion === 'REVISAR'
        ? 'DOCUMENTO_VER'
        : undefined;
  const fuenteEmisora = await consultarPertenenciaUnidad(db, actor.idUsuario, params.areaEmisoraId, permisoConsultar);
  const perteneceAreaEmisora = fuenteEmisora !== null;

  if (params.accion === 'REDACTAR') {
    if (modoEstricto && actor.permisosActivos && !actor.permisosActivos.has('DOCUMENTO_REDACTAR')) {
      return {
        autorizado: false,
        codigoDenegacion: 'SIN_PERMISO_DOCUMENTO_REDACTAR',
        motivoDenegacion: 'El usuario no posee el permiso vigente DOCUMENTO_REDACTAR en sus perfiles operativos.',
        fuenteAutoridad: null,
      };
    }
    if (perteneceAreaEmisora || actor.areasActivas.has(params.areaEmisoraId)) {
      return {
        autorizado: true,
        codigoDenegacion: null,
        motivoDenegacion: null,
        fuenteAutoridad: fuenteEmisora ?? 'ADSCRIPCION_AREA',
      };
    }
    return {
      autorizado: false,
      codigoDenegacion: 'AREA_EMISORA_NO_AUTORIZADA',
      motivoDenegacion:
        'El usuario no posee asignación, encargatura o perfil vigente sobre el área emisora para redactar borradores.',
      fuenteAutoridad: null,
    };
  }

  if (params.accion === 'REVISAR') {
    const estado = params.estadoDocumento ?? 'BORRADOR';
    if (estado !== 'EMITIDO') {
      if ((tipoCodigo === 'RES' || tipoCodigo === 'INF') && params.areaDestinatariaId && UUID_RE.test(params.areaDestinatariaId)) {
        const fuenteDestinoRev = actor.areasActivas.has(params.areaDestinatariaId)
          ? 'ADSCRIPCION_REVISION'
          : await consultarPertenenciaUnidad(db, actor.idUsuario, params.areaDestinatariaId, permisoConsultar);
        if (fuenteDestinoRev !== null) {
          return {
            autorizado: true,
            codigoDenegacion: null,
            motivoDenegacion: null,
            fuenteAutoridad: `UNIDAD_REVISION:${fuenteDestinoRev}`,
          };
        }
      }
      if (perteneceAreaEmisora || actor.areasActivas.has(params.areaEmisoraId) || (tipoCodigo !== 'RES' && estado === 'BORRADOR' && params.creadoPor === actor.idUsuario)) {
        return {
          autorizado: true,
          codigoDenegacion: null,
          motivoDenegacion: null,
          fuenteAutoridad: fuenteEmisora ?? 'CREADOR_BORRADOR',
        };
      }
      return {
        autorizado: false,
        codigoDenegacion: 'BORRADOR_RESTRINGIDO_UNIDAD',
        motivoDenegacion:
          'El documento interno aún no ha sido emitido oficialmente y solo es accesible dentro de la unidad emisora.',
        fuenteAutoridad: null,
      };
    }

    // Estado EMITIDO habilita lectura tanto al emisor como al área destinataria
    if (perteneceAreaEmisora || actor.areasActivas.has(params.areaEmisoraId)) {
      return {
        autorizado: true,
        codigoDenegacion: null,
        motivoDenegacion: null,
        fuenteAutoridad: 'UNIDAD_EMISORA',
      };
    }
    if (params.areaDestinatariaId && UUID_RE.test(params.areaDestinatariaId)) {
      const fuenteDestino = actor.areasActivas.has(params.areaDestinatariaId)
        ? 'ADSCRIPCION_DESTINATARIA'
        : await consultarPertenenciaUnidad(db, actor.idUsuario, params.areaDestinatariaId);
      if (fuenteDestino !== null) {
        return {
          autorizado: true,
          codigoDenegacion: null,
          motivoDenegacion: null,
          fuenteAutoridad: 'UNIDAD_DESTINATARIA',
        };
      }
    }
    return {
      autorizado: false,
      codigoDenegacion: 'DOCUMENTO_FUERA_DE_ALCANCE',
      motivoDenegacion: 'No posee competencia institucional sobre el área emisora ni destinataria de este documento.',
      fuenteAutoridad: null,
    };
  }

  // ---------------------------------------------------------------------------
  // ACCIÓN: PREPARAR_FIRMA | FIRMAR (Requiere evidencia estricta de facultad de firma
  // específica para (usuario, área emisora, tipo documental MEM)).
  // ---------------------------------------------------------------------------
  // 1. Evaluar Perfiles Operativos con permiso DOCUMENTO_FIRMAR / FIRMA_FIRMAR (o DOCUMENTO_PREPARAR_FIRMA al preparar en RBAC-02)
  // En modo estricto RBAC-02, el alcance jerárquico SUBARBOL NO hereda firma automática hacia unidades subordinadas.
  const permisosFirmaPermitidos =
    modoEstricto && params.accion === 'PREPARAR_FIRMA'
      ? ['FIRMA_FIRMAR', 'DOCUMENTO_FIRMAR', 'DOCUMENTO_PREPARAR_FIRMA']
      : ['FIRMA_FIRMAR', 'DOCUMENTO_FIRMAR'];
  const resPerfilesFirma = await db.query<{ codigo_perfil: string; scope: string; alcance: unknown }>(
    `SELECT po.codigo AS codigo_perfil, apo.scope, apo.alcance
       FROM sigd_org.asignacion_perfil_operativo apo
       JOIN sigd_org.perfil_operativo po ON po.perfil_id = apo.perfil_id
       JOIN sigd_org.perfil_permiso pp ON pp.perfil_id = po.perfil_id
       JOIN sigd_org.permiso_sistema p ON p.permiso_id = pp.permiso_id
  LEFT JOIN sigd_org.area a_a ON a_a.area_id = apo.area_id
  LEFT JOIN sigd_org.area a_e ON a_e.area_id = $2::uuid
      WHERE apo.id_usuario = $1::uuid
        AND apo.estado = 'ACTIVO'
        AND po.vigente = true
        AND p.codigo = ANY($4::text[])
        AND apo.vigente_desde <= clock_timestamp()
        AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
        AND (
          apo.scope = 'INSTITUCIONAL'
          OR (apo.scope = 'AREA' AND apo.area_id = $2::uuid)
          OR (
            apo.scope = 'SUBARBOL'
            AND (
              apo.area_id = $2::uuid
              OR ($3::boolean = false AND a_a.vigente = true AND a_e.vigente = true AND a_e.path <@ a_a.path)
            )
          )
        )`,
    [actor.idUsuario, params.areaEmisoraId, modoEstricto, permisosFirmaPermitidos],
  );

  for (const fila of resPerfilesFirma.rows) {
    if (cumpleFiltroTipoDocumental(fila.alcance, tipoCodigo)) {
      return {
        autorizado: true,
        codigoDenegacion: null,
        motivoDenegacion: null,
        fuenteAutoridad: `PERFIL_OPERATIVO:${fila.codigo_perfil}:${fila.scope}`,
      };
    }
  }

  // 2. Evaluar Responsabilidad Temporal (Encargatura / Delegación / Suplencia) vigente con facultad explícita sobre el área emisora
  const resRespFirma = await db.query<{ id_responsabilidad: string; tipo_responsabilidad: string; alcance: unknown }>(
    `SELECT rt.id_responsabilidad::text, rt.tipo_responsabilidad, rt.alcance
       FROM sigd_org.responsabilidad_temporal rt
  LEFT JOIN sigd_org.area a_rt ON a_rt.area_id = rt.area_id
  LEFT JOIN sigd_org.area a_e ON a_e.area_id = $2::uuid
      WHERE rt.id_usuario = $1::uuid
        AND rt.estado = 'ACTIVO'
        AND rt.vigente_desde <= clock_timestamp()
        AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
        AND (
          rt.area_id = $2::uuid
          OR (
            $3::boolean = false
            AND COALESCE(rt.alcance->>'scope', '') = 'SUBARBOL'
            AND a_rt.vigente = true
            AND a_e.vigente = true
            AND a_e.path <@ a_rt.path
          )
        )
        AND (
          (rt.alcance->>'facultaFirma')::boolean IS TRUE
          OR (rt.alcance->>'facultaPrepararFirma')::boolean IS TRUE
        )`,
    [actor.idUsuario, params.areaEmisoraId, modoEstricto],
  );

  for (const fila of resRespFirma.rows) {
    if (cumpleFiltroTipoDocumental(fila.alcance, tipoCodigo)) {
      return {
        autorizado: true,
        codigoDenegacion: null,
        motivoDenegacion: null,
        fuenteAutoridad: `RESPONSABILIDAD_TEMPORAL:${fila.tipo_responsabilidad}`,
      };
    }
  }

  // 3. Evaluar Facultad de Despacho vigente vinculada a cargo dentro de la unidad emisora
  const resFacultadDespacho = await db.query<{ facultad_id: string; tipo_resolucion: string | null }>(
    `SELECT fd.facultad_id::text, fd.tipo_resolucion
       FROM sigd_org.facultad_despacho fd
      WHERE fd.usuario_id = $1::uuid
        AND fd.vigente = true
        AND (fd.tipo_resolucion IS NULL OR UPPER(fd.tipo_resolucion) = $3)
        AND (
          EXISTS (
            SELECT 1 FROM sigd_org.asignacion_personal ap
             WHERE ap.id_usuario = $1::uuid
               AND ap.cargo_id = fd.cargo_id
               AND ap.area_id = $2::uuid
               AND ap.estado = 'ACTIVO'
               AND ap.vigente_desde <= clock_timestamp()
               AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
          )
          OR EXISTS (
            SELECT 1 FROM sigd_org.responsabilidad_temporal rt
             WHERE rt.id_usuario = $1::uuid
               AND rt.cargo_id = fd.cargo_id
               AND rt.area_id = $2::uuid
               AND rt.estado = 'ACTIVO'
               AND rt.vigente_desde <= clock_timestamp()
               AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
          )
        )
      LIMIT 1`,
    [actor.idUsuario, params.areaEmisoraId, tipoCodigo],
  );

  if ((resFacultadDespacho.rowCount ?? 0) > 0) {
    return {
      autorizado: true,
      codigoDenegacion: null,
      motivoDenegacion: null,
      fuenteAutoridad: 'FACULTAD_DESPACHO_CARGO_AREA',
    };
  }

  // 4. Evaluar Encargatura de Despacho vigente sobre cargo cuyo titular pertenece al área emisora
  const resEncargaturaDespacho = await db.query<{ encargatura_id: string }>(
    `SELECT ed.encargatura_id::text
       FROM sigd_org.encargatura_despacho ed
      WHERE ed.usuario_id = $1::uuid
        AND ed.vigente = true
        AND ed.inicio <= clock_timestamp()
        AND (ed.fin IS NULL OR ed.fin > clock_timestamp())
        AND (ed.tipo_resolucion IS NULL OR UPPER(ed.tipo_resolucion) = $3)
        AND EXISTS (
          SELECT 1 FROM sigd_org.asignacion_personal ap_titular
           WHERE ap_titular.id_usuario = ed.titular_usuario_id
             AND ap_titular.cargo_id = ed.cargo_id
             AND ap_titular.area_id = $2::uuid
             AND ap_titular.estado = 'ACTIVO'
        )
      LIMIT 1`,
    [actor.idUsuario, params.areaEmisoraId, tipoCodigo],
  );

  if ((resEncargaturaDespacho.rowCount ?? 0) > 0) {
    return {
      autorizado: true,
      codigoDenegacion: null,
      motivoDenegacion: null,
      fuenteAutoridad: 'ENCARGATURA_DESPACHO_TITULAR_AREA',
    };
  }

  // 5. Evaluar permiso explícito FIRMA_FIRMAR asignado al rol dentro del área emisora
  const resRolPermisoFirma = await db.query<{ rol_codigo: string }>(
    `SELECT r.codigo AS rol_codigo
       FROM sigd_org.habilitacion_institucional hi
       JOIN sigd_org.rol_sistema r ON r.rol_id = hi.rol_id
       JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
       JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
      WHERE hi.id_usuario = $1::uuid
        AND hi.area_id = $2::uuid
        AND hi.estado = 'ACTIVA'
        AND hi.fecha_inicio <= clock_timestamp()
        AND (hi.fecha_fin IS NULL OR hi.fecha_fin > clock_timestamp())
        AND p.codigo IN ('FIRMA_FIRMAR', 'DOCUMENTO_FIRMAR')
     UNION ALL
     SELECT r.codigo AS rol_codigo
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
       JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
       JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
      WHERE ur.id_usuario = $1::uuid
        AND ur.area_id = $2::uuid
        AND ur.vigente_desde <= clock_timestamp()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
        AND p.codigo IN ('FIRMA_FIRMAR', 'DOCUMENTO_FIRMAR')
      LIMIT 1`,
    [actor.idUsuario, params.areaEmisoraId],
  );

  if ((resRolPermisoFirma.rowCount ?? 0) > 0) {
    return {
      autorizado: true,
      codigoDenegacion: null,
      motivoDenegacion: null,
      fuenteAutoridad: `ROL_PERMISO_AREA:${resRolPermisoFirma.rows[0].rol_codigo}`,
    };
  }

  // Fail-closed determinista: el rol por sí solo NO autoriza la preparación/numeración para firma
  return {
    autorizado: false,
    codigoDenegacion: 'SIN_COMPETENCIA_FIRMA_UNIDAD',
    motivoDenegacion:
      'El usuario no acredita facultad de firma, perfil de despacho, encargatura o permiso FIRMA_FIRMAR vigente para el área emisora y tipo documental MEM.',
    fuenteAutoridad: null,
  };
}
