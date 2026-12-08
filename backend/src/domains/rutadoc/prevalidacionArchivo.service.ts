import type { Pool, PoolClient } from 'pg';
import { AppError } from '../../shared/domain/errors/app-error.js';
import { CLAUSULA_EXCLUIR_NOTIFICACIONES_INTERNAS_CASILLA } from '../identicore/cedulaAcuse.service.js';
import {
  tieneCustodiaEfectiva,
  verificarEvidenciaEtapaTecnica,
  verificarObservacionesInternasPendientes,
} from './derivaciones.service.js';
import type { ActorRutaDoc } from './rutadoc.types.js';

export type EstadoCondicionArchivo =
  | 'CUMPLIDA'
  | 'PENDIENTE'
  | 'NO_VERIFICABLE'
  | 'NO_APLICABLE';

export interface CondicionPrevalidacionArchivoDto {
  codigo: string;
  nombre: string;
  estado: EstadoCondicionArchivo;
  obligatoria: boolean;
  codigoBloqueo: string | null;
  motivoBloqueo: string | null;
  evidencia: string | null;
  accionPendiente: string | null;
}

export interface PrevalidacionArchivoDto {
  expedienteId: string;
  cut: string | null;
  estadoExpediente: string | null;
  elegible: boolean;
  codigoBloqueoPrincipal: string | null;
  motivoBloqueoPrincipal: string | null;
  fuenteVerificacion: 'CIRCUITO_HEREDADO' | 'DOCUCORE' | 'MIXTO' | 'INDETERMINADO';
  condiciones: CondicionPrevalidacionArchivoDto[];
}

export interface ParametrosPrevalidacionArchivo {
  expedienteId: string;
  actor: ActorRutaDoc;
  contextoOperacion: 'INSTITUCIONAL' | 'PERSONAL';
  idPersonaActor?: string | null;
  dbControl?: Pool | PoolClient;
}

interface EsquemaPrevalidacionMeta {
  db: string | null;
  obsCiudadana: boolean;
  reqInterno: boolean;
  resolucion: boolean;
  firmaDigital: boolean;
  firmaDocInterno: boolean;
  docInterno: boolean;
  tipoDocumento: boolean;
  resInstDetalle: boolean;
  vinculoAct: boolean;
  entregaConfig: boolean;
  notificacionCasilla: boolean;
  notifTraza: boolean;
  cuentaUsuario: boolean;
  solVinculacion: boolean;
  entregaEnvio: boolean;
  ticketPresencial: boolean;
  outbox: boolean;
  workflowInst: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUT_REGEX = /^EXP-\d{4}-\d{6}$/;

function esLaboratorioEnv(): boolean {
  const fuentes = `${process.env.DATABASE_URL ?? ''} ${process.env.PGDATABASE ?? ''} ${process.env.LAB_DATABASE ?? ''}`;
  return /\bsigd_lab\b/i.test(fuentes);
}

function esEsquemaLab(meta: EsquemaPrevalidacionMeta | null): boolean {
  if (meta?.db === 'sigd_lab') return true;
  if (meta?.db && meta.db !== 'sigd_lab') return false;
  return esLaboratorioEnv();
}

function crearCondicion(
  codigo: string,
  nombre: string,
  estado: EstadoCondicionArchivo,
  opts: {
    obligatoria?: boolean;
    codigoBloqueo?: string | null;
    motivoBloqueo?: string | null;
    evidencia?: string | null;
    accionPendiente?: string | null;
  } = {},
): CondicionPrevalidacionArchivoDto {
  return {
    codigo,
    nombre,
    estado,
    obligatoria: opts.obligatoria ?? true,
    codigoBloqueo: estado === 'PENDIENTE' || estado === 'NO_VERIFICABLE' ? (opts.codigoBloqueo ?? codigo) : null,
    motivoBloqueo: estado === 'PENDIENTE' || estado === 'NO_VERIFICABLE' ? (opts.motivoBloqueo ?? null) : null,
    evidencia: opts.evidencia ?? null,
    accionPendiente: estado === 'PENDIENTE' || estado === 'NO_VERIFICABLE' ? (opts.accionPendiente ?? null) : null,
  };
}

async function consultarMetadatosEsquema(db: Pool | PoolClient): Promise<EsquemaPrevalidacionMeta> {
  const res = await db.query<{
    db: string | null;
    obs_ciudadana: string | null;
    req_interno: string | null;
    resolucion: string | null;
    firma_digital: string | null;
    firma_doc_interno: string | null;
    doc_interno: string | null;
    tipo_documento: string | null;
    res_inst_detalle: string | null;
    vinculo_act: string | null;
    entrega_config: string | null;
    notificacion_casilla: string | null;
    notif_traza: string | null;
    cuenta_usuario: string | null;
    sol_vinculacion: string | null;
    entrega_envio: string | null;
    ticket_presencial: string | null;
    outbox: string | null;
    workflow_inst: string | null;
  }>(
    `SELECT current_database()::text AS db,
            to_regclass('sigd_rut.expediente_observacion')::text AS obs_ciudadana,
            to_regclass('sigd_doc.requerimiento_interno')::text AS req_interno,
            to_regclass('sigd_doc.resolucion')::text AS resolucion,
            to_regclass('sigd_doc.firma_digital_documento')::text AS firma_digital,
            to_regclass('sigd_doc.firma_documento_interno')::text AS firma_doc_interno,
            to_regclass('sigd_doc.documento_interno')::text AS doc_interno,
            to_regclass('sigd_doc.tipo_documento')::text AS tipo_documento,
            to_regclass('sigd_doc.resolucion_institucional_detalle')::text AS res_inst_detalle,
            to_regclass('sigd_doc.documento_interno_actuacion_vinculo')::text AS vinculo_act,
            to_regclass('sigd_tra.expediente_entrega_configuracion')::text AS entrega_config,
            to_regclass('sigd_auth.notificacion_casilla')::text AS notificacion_casilla,
            to_regclass('sigd_auth.notificacion_trazabilidad_evento')::text AS notif_traza,
            to_regclass('sigd_auth.cuenta_usuario')::text AS cuenta_usuario,
            to_regclass('sigd_tra.solicitud_vinculacion_expediente')::text AS sol_vinculacion,
            to_regclass('sigd_tra.entrega_registro_envio')::text AS entrega_envio,
            to_regclass('sigd_tra.ticket_recojo_presencial')::text AS ticket_presencial,
            to_regclass('sigd_audit.evento_outbox')::text AS outbox,
            to_regclass('sigd_rut.workflow_instancia')::text AS workflow_inst`,
  );

  if (!res || !Array.isArray(res.rows)) {
    throw new AppError({
      status: 503,
      code: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
      message: 'No fue posible validar los metadatos de esquema para prevalidación de archivamiento.',
    });
  }

  const r = res.rows[0];
  if (!r || !('db' in r)) {
    // Entorno unitario simplificado con mock sin to_regclass explícito: exigir todas las comprobaciones activas
    return {
      db: null,
      obsCiudadana: true,
      reqInterno: true,
      resolucion: true,
      firmaDigital: true,
      firmaDocInterno: true,
      docInterno: true,
      tipoDocumento: true,
      resInstDetalle: true,
      vinculoAct: true,
      entregaConfig: true,
      notificacionCasilla: true,
      notifTraza: true,
      cuentaUsuario: true,
      solVinculacion: true,
      entregaEnvio: true,
      ticketPresencial: true,
      outbox: true,
      workflowInst: true,
    };
  }

  return {
    db: r.db ?? null,
    obsCiudadana: Boolean(r.obs_ciudadana),
    reqInterno: Boolean(r.req_interno),
    resolucion: Boolean(r.resolucion),
    firmaDigital: Boolean(r.firma_digital),
    firmaDocInterno: Boolean(r.firma_doc_interno),
    docInterno: Boolean(r.doc_interno),
    tipoDocumento: Boolean(r.tipo_documento),
    resInstDetalle: Boolean(r.res_inst_detalle),
    vinculoAct: Boolean(r.vinculo_act),
    entregaConfig: Boolean(r.entrega_config),
    notificacionCasilla: Boolean(r.notificacion_casilla),
    notifTraza: Boolean(r.notif_traza),
    cuentaUsuario: Boolean(r.cuenta_usuario),
    solVinculacion: Boolean(r.sol_vinculacion),
    entregaEnvio: Boolean(r.entrega_envio),
    ticketPresencial: Boolean(r.ticket_presencial),
    outbox: Boolean(r.outbox),
    workflowInst: Boolean(r.workflow_inst),
  };
}

function construirResultado(
  expedienteId: string,
  cut: string | null,
  estadoExpediente: string | null,
  fuenteVerificacion: PrevalidacionArchivoDto['fuenteVerificacion'],
  condiciones: CondicionPrevalidacionArchivoDto[],
): PrevalidacionArchivoDto {
  const bloqueantes = condiciones.filter(
    (c) => c.obligatoria && (c.estado === 'PENDIENTE' || c.estado === 'NO_VERIFICABLE'),
  );
  const principal = bloqueantes[0] ?? null;

  return {
    expedienteId,
    cut,
    estadoExpediente,
    elegible: bloqueantes.length === 0,
    codigoBloqueoPrincipal: principal?.codigoBloqueo ?? null,
    motivoBloqueoPrincipal: principal?.motivoBloqueo ?? null,
    fuenteVerificacion,
    condiciones,
  };
}

/**
 * Evaluador centralizado y estrictamente de solo lectura (fail-closed) para prevalidar si un
 * expediente reúne todas las condiciones normativas, operativas, documentales y notificatorias
 * antes de ejecutar el archivamiento (`CIERRE -> ARCHIVADO`). Nunca muta datos ni fabrica evidencias.
 */
export async function prevalidacionArchivo(
  db: Pool | PoolClient,
  params: ParametrosPrevalidacionArchivo,
): Promise<PrevalidacionArchivoDto> {
  const { expedienteId, actor, contextoOperacion } = params;
  const dbControl = params.dbControl ?? db;
  const condiciones: CondicionPrevalidacionArchivoDto[] = [];

  let meta: EsquemaPrevalidacionMeta;
  try {
    meta = await consultarMetadatosEsquema(db);
  } catch (err: any) {
    return construirResultado(expedienteId, null, null, 'INDETERMINADO', [
      crearCondicion('ERROR_INFRAESTRUCTURA', 'Disponibilidad de base de datos', 'NO_VERIFICABLE', {
        codigoBloqueo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
        motivoBloqueo:
          err instanceof Error && err.message
            ? `No fue posible comprobar condiciones de archivo por fallo de base de datos: ${err.message}`
            : 'No fue posible comprobar condiciones de archivo por fallo de base de datos.',
        accionPendiente: 'Reintentar cuando el servicio de base de datos se encuentre estable.',
      }),
    ]);
  }

  const enLab = esEsquemaLab(meta);

  // 1. Expediente existente + estado actual + referencias base
  let expRow:
    | {
        expediente_id: string;
        codigo_expediente: string;
        estado_tabla: string | null;
        estado_proyeccion: string | null;
        estado_actual: string;
        area_actual_id: string | null;
        solicitante_id: string | null;
        id_usuario_creador: string | null;
      }
    | undefined;

  try {
    const resExp = await db.query<{
      expediente_id: string;
      codigo_expediente: string;
      estado_tabla: string | null;
      estado_proyeccion: string | null;
      estado_actual: string;
      area_actual_id: string | null;
      solicitante_id: string | null;
      id_usuario_creador: string | null;
    }>(
      `SELECT e.expediente_id::text,
              e.codigo_expediente,
              e.estado AS estado_tabla,
              u.estado_nuevo AS estado_proyeccion,
              CASE
                WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO'
                ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO')
              END AS estado_actual,
              COALESCE(u.area_actual_id::text, e.area_destino_id::text, '') AS area_actual_id,
              e.solicitante_id::text AS solicitante_id,
              e.id_usuario_creador::text AS id_usuario_creador
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );
    if (!resExp || !Array.isArray(resExp.rows)) {
      throw new AppError({
        status: 503,
        code: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
        message: 'Respuesta inválida al consultar el expediente.',
      });
    }
    expRow = resExp.rows[0];
  } catch (err: any) {
    condiciones.push(
      crearCondicion('EXPEDIENTE_EXISTENTE', 'Expediente existente en RutaDoc', 'NO_VERIFICABLE', {
        codigoBloqueo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
        motivoBloqueo: `Error al consultar el expediente: ${err?.message ?? 'fallo SQL'}.`,
        accionPendiente: 'Verificar conectividad de base de datos antes de intentar archivar.',
      }),
    );
    return construirResultado(expedienteId, null, null, 'INDETERMINADO', condiciones);
  }

  if (!expRow) {
    condiciones.push(
      crearCondicion('EXPEDIENTE_EXISTENTE', 'Expediente existente en RutaDoc', 'PENDIENTE', {
        codigoBloqueo: 'EXPEDIENTE_NO_ENCONTRADO',
        motivoBloqueo: `No existe el expediente ${expedienteId}.`,
        accionPendiente: 'Verificar el identificador del expediente.',
      }),
    );
    return construirResultado(expedienteId, null, null, 'INDETERMINADO', condiciones);
  }

  const cut = expRow.codigo_expediente ?? null;
  const estadoActual = (expRow.estado_actual ?? 'REGISTRADO').toUpperCase();
  const areaActualId = expRow.area_actual_id || null;
  const solicitanteId = expRow.solicitante_id ?? null;

  condiciones.push(
    crearCondicion('EXPEDIENTE_EXISTENTE', 'Expediente existente en RutaDoc', 'CUMPLIDA', {
      evidencia: `${cut ?? expedienteId}`,
    }),
  );

  // 2. Estado actual RESUELTO
  if (estadoActual === 'ARCHIVADO') {
    condiciones.push(
      crearCondicion('ESTADO_RESUELTO', 'Estado terminal previo RESUELTO', 'PENDIENTE', {
        codigoBloqueo: 'ESTADO_CONCLUIDO',
        motivoBloqueo: 'El expediente ya se encuentra archivado en estado ARCHIVADO.',
        evidencia: `Estado actual: ${estadoActual}`,
        accionPendiente: 'No requiere un segundo archivamiento.',
      }),
    );
  } else if (estadoActual !== 'RESUELTO') {
    condiciones.push(
      crearCondicion('ESTADO_RESUELTO', 'Estado actual RESUELTO', 'PENDIENTE', {
        codigoBloqueo: 'ESTADO_INVALIDO',
        motivoBloqueo: `Solo se pueden archivar expedientes en estado RESUELTO (estado actual: ${estadoActual}).`,
        evidencia: `Estado actual: ${estadoActual}`,
        accionPendiente: 'Completar las etapas previas hasta alcanzar la resolución del expediente.',
      }),
    );
  } else {
    condiciones.push(
      crearCondicion('ESTADO_RESUELTO', 'Estado actual RESUELTO', 'CUMPLIDA', {
        evidencia: 'RESUELTO',
      }),
    );
  }

  // 6 & 5. Facultad institucional para archivar y custodia efectiva (con no-autoatención)
  const roles = actor.roles ?? [];
  const esPersonal = contextoOperacion === 'PERSONAL' || roles.some((r) => ['CIUDADANO', 'ESTUDIANTE'].includes(r) && !roles.some((x) => ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES', 'ESPECIALISTA', 'TESORERIA'].includes(x)));
  const tieneRolArchivo = roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES'].includes(r));
  const rolesNegocio = ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'TESORERIA'];
  const esSoloTecnicoFinanciero =
    !roles.some((r) => rolesNegocio.includes(r)) &&
    roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR', 'SUPER_ADMIN', 'AUDITOR_INSTITUCIONAL', 'AUDITOR'].includes(r));

  if (esPersonal) {
    condiciones.push(
      crearCondicion('FACULTAD_ARCHIVAR', 'Facultad institucional para archivar', 'PENDIENTE', {
        codigoBloqueo: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
        motivoBloqueo: 'En contexto personal el usuario no dispone de facultades para archivar expedientes.',
        accionPendiente: 'Cambiar a sesión con rol institucional habilitado para archivamiento.',
      }),
    );
  } else if (esSoloTecnicoFinanciero) {
    condiciones.push(
      crearCondicion('FACULTAD_ARCHIVAR', 'Facultad institucional para archivar', 'PENDIENTE', {
        codigoBloqueo: 'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
        motivoBloqueo: 'Los perfiles administrativos o de auditoría no poseen autoridad funcional de archivo.',
        accionPendiente: 'Solicitar la actuación a Dirección, Secretaría o Mesa de Partes en custodia.',
      }),
    );
  } else if (!tieneRolArchivo) {
    condiciones.push(
      crearCondicion('FACULTAD_ARCHIVAR', 'Facultad institucional para archivar', 'PENDIENTE', {
        codigoBloqueo: 'SIN_FACULTAD_ARCHIVO',
        motivoBloqueo: 'El rol activo no posee facultades para el archivado formal.',
        accionPendiente: 'Actuar mediante Dirección, Secretaría o Mesa de Partes competente.',
      }),
    );
  } else {
    condiciones.push(
      crearCondicion('FACULTAD_ARCHIVAR', 'Facultad institucional para archivar', 'CUMPLIDA', {
        evidencia: `Roles activos: ${roles.filter((r) => ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES'].includes(r)).join(', ')}`,
      }),
    );
  }

  let idPersonaActor = params.idPersonaActor ?? actor.idPersona ?? null;
  if (!idPersonaActor && UUID_REGEX.test(actor.id)) {
    try {
      const resPer = await db.query<{ id_persona: string | null }>(
        'SELECT id_persona::text AS id_persona FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1',
        [actor.id],
      );
      idPersonaActor = resPer?.rows?.[0]?.id_persona ?? null;
    } catch {
      idPersonaActor = null;
    }
  }

  const esAutoatencion = Boolean(
    solicitanteId &&
      ((idPersonaActor && idPersonaActor === solicitanteId) ||
        (actor.idPersona && actor.idPersona === solicitanteId) ||
        actor.id === solicitanteId),
  );
  if (esAutoatencion) {
    condiciones.push(
      crearCondicion('CUSTODIA_EFECTIVA', 'Custodia vigente e independencia del titular', 'PENDIENTE', {
        codigoBloqueo: 'AUTOATENCION_PROHIBIDA',
        motivoBloqueo: 'El solicitante titular no puede archivar su propio expediente.',
        accionPendiente: 'Derivar a otro operador institucional autorizado.',
      }),
    );
  } else {
    try {
      const tieneCustodia = await tieneCustodiaEfectiva(db, actor, areaActualId, {
        permitirMesaEnAreaInicial: true,
        idPersonaActor,
        propagarErrores: true,
      });
      if (!tieneCustodia) {
        condiciones.push(
          crearCondicion('CUSTODIA_EFECTIVA', 'Custodia efectiva de la unidad', 'PENDIENTE', {
            codigoBloqueo: 'BOLA_VIOLATION_CUSTODIA_AJENA',
            motivoBloqueo: 'No tiene custodia efectiva en el área actual del expediente para archivarlo.',
            evidencia: areaActualId ? `Área actual: ${areaActualId}` : null,
            accionPendiente: 'Solo el área con custodia vigente o encargatura activa puede archivar.',
          }),
        );
      } else {
        condiciones.push(
          crearCondicion('CUSTODIA_EFECTIVA', 'Custodia efectiva de la unidad', 'CUMPLIDA', {
            evidencia: areaActualId ? `Custodia verificada en área ${areaActualId}` : 'Custodia verificada',
          }),
        );
      }
    } catch (err: any) {
      condiciones.push(
        crearCondicion('CUSTODIA_EFECTIVA', 'Custodia efectiva de la unidad', 'NO_VERIFICABLE', {
          codigoBloqueo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
          motivoBloqueo: `No se pudo verificar custodia efectiva: ${err?.message ?? 'error SQL'}.`,
          accionPendiente: 'Reintentar validación cuando se restablezca la consulta de custodia.',
        }),
      );
    }
  }

  // 3. Correspondencia con procedimiento TUPA (etapa técnica y pago cuando corresponda)
  try {
    const resTupa = await db.query<{
      codigo_ref: string | null;
      denominacion: string | null;
      unidad_responsable_id: string | null;
      unidad_resolutiva_id: string | null;
      intervencion_financiera: string | null;
      monto_efectivo: string | null;
      monto_proc: string | null;
    }>(
      `SELECT tp.codigo_ref,
              tp.denominacion,
              COALESCE(tp.unidad_responsable_id, v.unidad_responsable_id)::text AS unidad_responsable_id,
              COALESCE(tp.unidad_resolutiva_id, v.unidad_resolutiva_id)::text AS unidad_resolutiva_id,
              tp.intervencion_financiera,
              v.monto_efectivo::text AS monto_efectivo,
              tp.monto::text AS monto_proc
         FROM sigd_doc.expediente_tupa_vinculo v
         JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
        WHERE v.expediente_id = $1::uuid
          AND v.reemplaza_vinculo_id IS NULL
        ORDER BY v.vinculado_en DESC NULLS LAST
        LIMIT 1`,
      [expedienteId],
    );
    const tupa = resTupa?.rows?.[0];
    if (!tupa) {
      condiciones.push(
        crearCondicion('PROCEDIMIENTO_TUPA', 'Correspondencia con procedimiento TUPA', 'NO_APLICABLE', {
          obligatoria: false,
          evidencia: 'Expediente sin vínculo TUPA dinámico registrado.',
        }),
      );
    } else {
      const bloqueosTupa: string[] = [];
      const evidenciasTupa: string[] = [`${tupa.codigo_ref ?? 'TUPA'}`];

      const requiereTecnica =
        Boolean(tupa.unidad_responsable_id && tupa.unidad_resolutiva_id) &&
        tupa.unidad_responsable_id !== tupa.unidad_resolutiva_id;

      if (requiereTecnica) {
        const evTecnica = await verificarEvidenciaEtapaTecnica(db, expedienteId);
        if (!evTecnica.completada) {
          bloqueosTupa.push('falta asignación formal o dictamen técnico en unidad responsable');
        } else {
          evidenciasTupa.push('Etapa técnica completada');
        }
      }

      const monto = Number(tupa.monto_efectivo ?? tupa.monto_proc ?? 0);
      if (tupa.intervencion_financiera === 'REQUIERE_PAGO' && monto > 0) {
        const resPago = await db.query<{ orden_pago_id: string }>(
          `SELECT orden_pago_id::text
             FROM sigd_tra.orden_pago
            WHERE expediente_id = $1::uuid
              AND estado = 'CONFIRMADO'
            LIMIT 1`,
          [expedienteId],
        );
        if (!resPago || !Array.isArray(resPago.rows)) {
          throw new Error('Respuesta inválida al validar pago TUPA');
        }
        if ((resPago.rowCount ?? resPago.rows.length) === 0) {
          bloqueosTupa.push('orden de pago TUPA sin confirmación en Tesorería');
        } else {
          evidenciasTupa.push('Pago confirmado');
        }
      }

      if (bloqueosTupa.length > 0) {
        condiciones.push(
          crearCondicion('PROCEDIMIENTO_TUPA', 'Correspondencia con procedimiento TUPA', 'PENDIENTE', {
            codigoBloqueo: bloqueosTupa[0].includes('pago') ? 'PAGO_PENDIENTE' : 'ATENCION_TECNICA_REQUERIDA',
            motivoBloqueo: `El procedimiento ${tupa.codigo_ref ?? 'TUPA'} presenta requisitos pendientes: ${bloqueosTupa.join('; ')}.`,
            evidencia: evidenciasTupa.join(' · '),
            accionPendiente: 'Completar la etapa TUPA pendiente antes de archivar.',
          }),
        );
      } else {
        condiciones.push(
          crearCondicion('PROCEDIMIENTO_TUPA', 'Correspondencia con procedimiento TUPA', 'CUMPLIDA', {
            evidencia: evidenciasTupa.join(' · '),
          }),
        );
      }
    }
  } catch (err: any) {
    condiciones.push(
      crearCondicion('PROCEDIMIENTO_TUPA', 'Correspondencia con procedimiento TUPA', 'NO_VERIFICABLE', {
        codigoBloqueo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
        motivoBloqueo: `No se pudo verificar la correspondencia TUPA: ${err?.message ?? 'error SQL'}.`,
        accionPendiente: 'Verificar conectividad de base de datos.',
      }),
    );
  }

  // 4. Paso de workflow compatible con archivamiento
  if (!meta.workflowInst) {
    condiciones.push(
      enLab
        ? crearCondicion('WORKFLOW_COMPATIBLE_ARCHIVO', 'Paso de workflow compatible con archivo', 'NO_VERIFICABLE', {
            codigoBloqueo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
            motivoBloqueo: 'No existe la tabla sigd_rut.workflow_instancia en laboratorio.',
            accionPendiente: 'Verificar integridad del esquema workflow.',
          })
        : crearCondicion('WORKFLOW_COMPATIBLE_ARCHIVO', 'Paso de workflow compatible con archivo', 'NO_APLICABLE', {
            obligatoria: false,
            evidencia: 'Esquema anterior sin workflow_instancia.',
          }),
    );
  } else {
    try {
      const resWf = await db.query<{
        estado_instancia: string;
        paso_actual: number;
        total_pasos: number;
        pasos: Array<{ orden?: number; nombre?: string; accionRequerida?: string; esFinal?: boolean }> | null;
      }>(
        `SELECT wi.estado_instancia,
                wi.paso_actual,
                wi.total_pasos,
                COALESCE(wv.pasos, wi.pasos_snapshot) AS pasos
           FROM sigd_rut.workflow_instancia wi
           LEFT JOIN sigd_rut.workflow_version wv ON wv.id_version = wi.id_version_workflow
          WHERE wi.expediente_id = $1::uuid
          ORDER BY wi.iniciado_en DESC
          LIMIT 1`,
        [expedienteId],
      );
      const wf = resWf?.rows?.[0];
      if (!wf) {
        condiciones.push(
          crearCondicion('WORKFLOW_COMPATIBLE_ARCHIVO', 'Paso de workflow compatible con archivo', 'NO_APLICABLE', {
            obligatoria: false,
            evidencia: 'Expediente sin instancia de workflow asignada.',
          }),
        );
      } else {
        const pasos = Array.isArray(wf.pasos) ? wf.pasos : [];
        const pasoArchivo = pasos.find(
          (p) => p.accionRequerida === 'ARCHIVO' || p.accionRequerida === 'CIERRE' || p.esFinal === true,
        );
        const compatible =
          wf.estado_instancia === 'COMPLETADO' ||
          wf.paso_actual >= wf.total_pasos ||
          (pasoArchivo?.orden !== undefined && wf.paso_actual + 1 >= Number(pasoArchivo.orden));
        if (!compatible) {
          condiciones.push(
            crearCondicion('WORKFLOW_COMPATIBLE_ARCHIVO', 'Paso de workflow compatible con archivo', 'PENDIENTE', {
              codigoBloqueo: 'WORKFLOW_NO_LISTO_PARA_ARCHIVO',
              motivoBloqueo: `El workflow se encuentra en el paso ${wf.paso_actual}/${wf.total_pasos} (${wf.estado_instancia}) y aún no habilita el paso de archivo.`,
              evidencia: `Paso ${wf.paso_actual} de ${wf.total_pasos}`,
              accionPendiente: 'Completar la etapa resolutiva previa en el workflow.',
            }),
          );
        } else {
          condiciones.push(
            crearCondicion('WORKFLOW_COMPATIBLE_ARCHIVO', 'Paso de workflow compatible con archivo', 'CUMPLIDA', {
              evidencia: `Paso ${wf.paso_actual}/${wf.total_pasos} · ${pasoArchivo?.nombre ?? 'CIERRE'}`,
            }),
          );
        }
      }
    } catch (err: any) {
      condiciones.push(
        crearCondicion('WORKFLOW_COMPATIBLE_ARCHIVO', 'Paso de workflow compatible con archivo', 'NO_VERIFICABLE', {
          codigoBloqueo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
          motivoBloqueo: `Error al verificar el workflow del expediente: ${err?.message ?? 'error SQL'}.`,
          accionPendiente: 'Reintentar cuando la consulta de workflow esté disponible.',
        }),
      );
    }
  }

  // 7. Ausencia de observaciones internas pendientes (fail-closed)
  try {
    const { pendientes } = await verificarObservacionesInternasPendientes(dbControl, expedienteId);
    if (pendientes > 0) {
      condiciones.push(
        crearCondicion('SIN_OBSERVACIONES_INTERNAS_PENDIENTES', 'Sin observaciones internas pendientes', 'PENDIENTE', {
          codigoBloqueo: 'OBSERVACION_INTERNA_PENDIENTE',
          motivoBloqueo: `Existen ${pendientes} observación(es) interna(s) sin verificación conforme.`,
          evidencia: `${pendientes} observación(es) interna(s) abierta(s)`,
          accionPendiente: 'Responder y verificar conforme todas las observaciones internas.',
        }),
      );
    } else {
      condiciones.push(
        crearCondicion('SIN_OBSERVACIONES_INTERNAS_PENDIENTES', 'Sin observaciones internas pendientes', 'CUMPLIDA', {
          evidencia: '0 observaciones internas abiertas',
        }),
      );
    }
  } catch (err: any) {
    condiciones.push(
      crearCondicion(
        'SIN_OBSERVACIONES_INTERNAS_PENDIENTES',
        'Sin observaciones internas pendientes',
        'NO_VERIFICABLE',
        {
          codigoBloqueo: err?.code ?? 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE',
          motivoBloqueo:
            err?.message ?? 'No fue posible verificar si existen observaciones internas pendientes.',
          accionPendiente: 'Restablecer el servicio de verificación de observaciones internas.',
        },
      ),
    );
  }

  // 8. Ausencia de subsanaciones ciudadanas pendientes
  if (!meta.obsCiudadana) {
    condiciones.push(
      enLab
        ? crearCondicion('SIN_SUBSANACIONES_CIUDADANAS_PENDIENTES', 'Sin subsanaciones ciudadanas pendientes', 'NO_VERIFICABLE', {
            codigoBloqueo: 'OBSERVACION_CIUDADANA_NO_VERIFICABLE',
            motivoBloqueo: 'La tabla sigd_rut.expediente_observacion no está disponible en laboratorio.',
            accionPendiente: 'Verificar esquema RutaDoc.',
          })
        : crearCondicion('SIN_SUBSANACIONES_CIUDADANAS_PENDIENTES', 'Sin subsanaciones ciudadanas pendientes', 'NO_APLICABLE', {
            obligatoria: false,
            evidencia: 'Esquema anterior sin tabla expediente_observacion.',
          }),
    );
  } else {
    try {
      const resObsCiud = await db.query<{ pendientes: string }>(
        `SELECT count(*)::text AS pendientes
           FROM sigd_rut.expediente_observacion
          WHERE expediente_id = $1::uuid
            AND estado_observacion IN ('OBSERVADO', 'SUBSANADO')`,
        [expedienteId],
      );
      if (!resObsCiud || !Array.isArray(resObsCiud.rows)) {
        throw new Error('Resultado inválido al consultar observaciones ciudadanas');
      }
      const pendCiud = Number(resObsCiud.rows[0]?.pendientes ?? 0);
      if (pendCiud > 0) {
        condiciones.push(
          crearCondicion('SIN_SUBSANACIONES_CIUDADANAS_PENDIENTES', 'Sin subsanaciones ciudadanas pendientes', 'PENDIENTE', {
            codigoBloqueo: 'OBSERVACION_CIUDADANA_PENDIENTE',
            motivoBloqueo: `Existen ${pendCiud} observación(es) ciudadana(s) pendiente(s) de subsanación o revisión.`,
            evidencia: `${pendCiud} observación(es) en estado OBSERVADO/SUBSANADO`,
            accionPendiente: 'Concluir la revisión de la subsanación ciudadana antes de archivar.',
          }),
        );
      } else {
        condiciones.push(
          crearCondicion('SIN_SUBSANACIONES_CIUDADANAS_PENDIENTES', 'Sin subsanaciones ciudadanas pendientes', 'CUMPLIDA', {
            evidencia: '0 subsanaciones ciudadanas abiertas',
          }),
        );
      }
    } catch (err: any) {
      condiciones.push(
        crearCondicion('SIN_SUBSANACIONES_CIUDADANAS_PENDIENTES', 'Sin subsanaciones ciudadanas pendientes', 'NO_VERIFICABLE', {
          codigoBloqueo: 'OBSERVACION_CIUDADANA_NO_VERIFICABLE',
          motivoBloqueo: `No se pudieron verificar las observaciones ciudadanas: ${err?.message ?? 'error SQL'}.`,
          accionPendiente: 'Reintentar verificación de observaciones ciudadanas.',
        }),
      );
    }
  }

  // 9. Ausencia de requerimientos internos bloqueantes vinculados al expediente
  if (!meta.reqInterno || !meta.docInterno) {
    condiciones.push(
      enLab
        ? crearCondicion('SIN_REQUERIMIENTOS_INTERNOS_BLOQUEANTES', 'Sin requerimientos internos bloqueantes', 'NO_VERIFICABLE', {
            codigoBloqueo: 'REQUERIMIENTO_INTERNO_NO_VERIFICABLE',
            motivoBloqueo: 'No está disponible la tabla de requerimientos internos en laboratorio.',
            accionPendiente: 'Verificar esquema DocuCore de requerimientos internos.',
          })
        : crearCondicion('SIN_REQUERIMIENTOS_INTERNOS_BLOQUEANTES', 'Sin requerimientos internos bloqueantes', 'NO_APLICABLE', {
            obligatoria: false,
            evidencia: 'Esquema anterior sin tabla requerimiento_interno.',
          }),
    );
  } else {
    try {
      const resReq = await db.query<{ abiertos: string }>(
        `SELECT count(*)::text AS abiertos
           FROM sigd_doc.requerimiento_interno ri
           JOIN sigd_doc.documento_interno di ON di.documento_interno_id = ri.documento_interno_id
          WHERE di.expediente_id = $1::uuid
            AND ri.estado NOT IN ('RECHAZADO', 'ATENDIDO_TOTAL', 'ENTREGADO', 'CERRADO', 'ANULADO')`,
        [expedienteId],
      );
      if (!resReq || !Array.isArray(resReq.rows)) {
        throw new Error('Resultado inválido en requerimientos internos');
      }
      const abiertos = Number(resReq.rows[0]?.abiertos ?? 0);
      if (abiertos > 0) {
        condiciones.push(
          crearCondicion('SIN_REQUERIMIENTOS_INTERNOS_BLOQUEANTES', 'Sin requerimientos internos bloqueantes', 'PENDIENTE', {
            codigoBloqueo: 'REQUERIMIENTO_INTERNO_PENDIENTE',
            motivoBloqueo: `Existen ${abiertos} requerimiento(s) interno(s) abierto(s) vinculado(s) al expediente.`,
            evidencia: `${abiertos} requerimiento(s) abierto(s)`,
            accionPendiente: 'Atender o cerrar los requerimientos internos vinculados antes de archivar.',
          }),
        );
      } else {
        condiciones.push(
          crearCondicion('SIN_REQUERIMIENTOS_INTERNOS_BLOQUEANTES', 'Sin requerimientos internos bloqueantes', 'CUMPLIDA', {
            evidencia: '0 requerimientos internos abiertos',
          }),
        );
      }
    } catch (err: any) {
      condiciones.push(
        crearCondicion('SIN_REQUERIMIENTOS_INTERNOS_BLOQUEANTES', 'Sin requerimientos internos bloqueantes', 'NO_VERIFICABLE', {
          codigoBloqueo: 'REQUERIMIENTO_INTERNO_NO_VERIFICABLE',
          motivoBloqueo: `No fue posible comprobar requerimientos internos: ${err?.message ?? 'error SQL'}.`,
          accionPendiente: 'Verificar disponibilidad de requerimientos internos en BD.',
        }),
      );
    }
  }

  // 10. Evidencia válida de decisión resolutiva y firma + compatibilidad histórica / DocuCore
  let fuenteVerificacion: PrevalidacionArchivoDto['fuenteVerificacion'] = 'INDETERMINADO';
  let resolucionesHeredadas: Array<{
    resolucion_id: string;
    numero_resolucion: string | null;
    estado: string;
    firmado_en: Date | string | null;
  }> = [];
  let firmasDigitalesValidas: Array<{
    documento_id: string;
    cvd: string | null;
    sha256_firmado: string | null;
    s3_key: string | null;
    fecha_sello_tsa: Date | string | null;
  }> = [];
  let borradoresResDocucore: Array<{
    documento_interno_id: string;
    codigo_trazabilidad: string;
    estado: string;
    estado_resolucion: string | null;
    estado_firma: string | null;
    nivel_confianza: string | null;
  }> = [];

  try {
    if (meta.resolucion) {
      const rRes = await db.query<{
        resolucion_id: string;
        numero_resolucion: string | null;
        estado: string;
        firmado_en: Date | string | null;
      }>(
        `SELECT resolucion_id::text, numero_resolucion, estado, firmado_en
           FROM sigd_doc.resolucion
          WHERE expediente_id = $1::uuid OR expediente_tra_id = $1::uuid
          ORDER BY creado_en DESC`,
        [expedienteId],
      );
      if (!rRes || !Array.isArray(rRes.rows)) throw new Error('Respuesta inválida en sigd_doc.resolucion');
      resolucionesHeredadas = rRes.rows;
    }

    if (meta.firmaDigital) {
      const rFirma = await db.query<{
        documento_id: string;
        cvd: string | null;
        sha256_firmado: string | null;
        s3_key: string | null;
        fecha_sello_tsa: Date | string | null;
      }>(
        `SELECT f.documento_id::text, f.cvd, f.sha256_firmado, f.s3_key, f.fecha_sello_tsa
           FROM sigd_doc.firma_digital_documento f
           JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = f.documento_id
          WHERE (a.expediente_id = $1::uuid OR a.expediente_tra_id = $1::uuid)
            AND f.estado = 'FIRMADO_DIGITALMENTE'
            AND a.id_requisito IS NULL
            AND NOT (a.s3_key LIKE 'expedientes/%')
          ORDER BY f.fecha_registro DESC`,
        [expedienteId],
      );
      if (!rFirma || !Array.isArray(rFirma.rows)) throw new Error('Respuesta inválida en firma_digital_documento');
      firmasDigitalesValidas = rFirma.rows;
    }

    if (meta.docInterno) {
      const rDoc = await db.query<{
        documento_interno_id: string;
        codigo_trazabilidad: string;
        estado: string;
        estado_resolucion: string | null;
        estado_firma: string | null;
        nivel_confianza: string | null;
      }>(
        `SELECT di.documento_interno_id::text,
                ${meta.resInstDetalle ? 'COALESCE(rid.codigo_trazabilidad, di.numero_documento, di.documento_interno_id::text)' : 'COALESCE(di.numero_documento, di.documento_interno_id::text)'} AS codigo_trazabilidad,
                di.estado,
                ${meta.resInstDetalle ? 'rid.estado_resolucion' : 'NULL::text AS estado_resolucion'},
                ${meta.firmaDocInterno ? 'fdi.estado_verificacion AS estado_firma, fdi.nivel_confianza' : 'NULL::text AS estado_firma, NULL::text AS nivel_confianza'}
           FROM sigd_doc.documento_interno di
           ${meta.tipoDocumento ? 'LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id' : ''}
           ${meta.resInstDetalle ? 'LEFT JOIN sigd_doc.resolucion_institucional_detalle rid ON rid.documento_interno_id = di.documento_interno_id' : ''}
           ${meta.firmaDocInterno ? 'LEFT JOIN sigd_doc.firma_documento_interno fdi ON fdi.documento_interno_id = di.documento_interno_id' : ''}
          WHERE di.expediente_id = $1::uuid
            AND COALESCE(di.estado, '') <> 'ANULADO'
            AND (${meta.tipoDocumento ? "td.codigo = 'RES'" : 'false'} OR ${meta.resInstDetalle ? 'rid.documento_interno_id IS NOT NULL' : 'false'})
          ORDER BY di.creado_en DESC`,
        [expedienteId],
      );
      if (!rDoc || !Array.isArray(rDoc.rows)) throw new Error('Respuesta inválida en documento_interno RES');
      borradoresResDocucore = rDoc.rows;
    }

    const resHeredadaFirmada = resolucionesHeredadas.find(
      (r) => ['FIRMADA', 'NOTIFICADA'].includes((r.estado ?? '').toUpperCase()) && r.firmado_en !== null,
    );
    const resHeredadaSinFirma = resolucionesHeredadas.find(
      (r) => !['FIRMADA', 'NOTIFICADA'].includes((r.estado ?? '').toUpperCase()) || r.firmado_en === null,
    );
    const firmaAdjuntaValida = firmasDigitalesValidas.find(
      (f) => Boolean(f.sha256_firmado?.trim()) && Boolean(f.s3_key?.trim()),
    );
    const docResDocucorePendiente = borradoresResDocucore.find(
      (d) => !d.estado_firma || d.estado_firma !== 'VALIDO' || d.nivel_confianza === 'SINTETICO',
    );

    if (resHeredadaFirmada && firmaAdjuntaValida) {
      fuenteVerificacion = docResDocucorePendiente ? 'MIXTO' : 'CIRCUITO_HEREDADO';
      condiciones.push(
        crearCondicion('EVIDENCIA_DECISION_RESOLUTIVA', 'Evidencia válida de decisión resolutiva y firma', 'CUMPLIDA', {
          evidencia: `${resHeredadaFirmada.numero_resolucion ?? resHeredadaFirmada.resolucion_id} · CVD ${firmaAdjuntaValida.cvd ?? 'N/D'}`,
        }),
      );
    } else if (firmaAdjuntaValida) {
      fuenteVerificacion = 'CIRCUITO_HEREDADO';
      condiciones.push(
        crearCondicion('EVIDENCIA_DECISION_RESOLUTIVA', 'Evidencia válida de decisión resolutiva y firma', 'CUMPLIDA', {
          evidencia: `Documento firmado ${firmaAdjuntaValida.documento_id} · CVD ${firmaAdjuntaValida.cvd ?? 'N/D'}`,
        }),
      );
    } else if (resHeredadaFirmada) {
      fuenteVerificacion = 'CIRCUITO_HEREDADO';
      condiciones.push(
        crearCondicion('EVIDENCIA_DECISION_RESOLUTIVA', 'Evidencia válida de decisión resolutiva y firma', 'CUMPLIDA', {
          evidencia: `Resolución histórica ${resHeredadaFirmada.numero_resolucion ?? resHeredadaFirmada.resolucion_id} (${resHeredadaFirmada.estado})`,
        }),
      );
    } else if (resHeredadaSinFirma || docResDocucorePendiente || firmasDigitalesValidas.length > 0) {
      fuenteVerificacion = docResDocucorePendiente ? 'DOCUCORE' : 'CIRCUITO_HEREDADO';
      condiciones.push(
        crearCondicion('EVIDENCIA_DECISION_RESOLUTIVA', 'Evidencia válida de firma resolutiva', 'NO_VERIFICABLE', {
          codigoBloqueo: 'EVIDENCIA_FIRMA_NO_VERIFICABLE',
          motivoBloqueo: docResDocucorePendiente
            ? `El acto RES DocuCore (${docResDocucorePendiente.codigo_trazabilidad}) no cuenta con firma digital oficial verificada o usa evidencia sintética/pendiente.`
            : 'Existe un acto resolutivo registrado cuya firma digital no es verificable o carece de sellado.',
          evidencia: docResDocucorePendiente?.codigo_trazabilidad ?? resHeredadaSinFirma?.resolucion_id ?? null,
          accionPendiente: 'Contar con firma digital institucional verificable conforme al circuito aplicable.',
        }),
      );
    } else {
      condiciones.push(
        crearCondicion('EVIDENCIA_DECISION_RESOLUTIVA', 'Evidencia válida de decisión resolutiva', 'PENDIENTE', {
          codigoBloqueo: 'EVIDENCIA_RESOLUTIVA_AUSENTE',
          motivoBloqueo: 'No existe resolución emitida ni acto firmado asociado al expediente para respaldar el archivo.',
          accionPendiente: 'Emitir y suscribir formalmente el acto resolutivo antes de archivar.',
        }),
      );
    }

    // 12. Ausencia de incompatibilidades documentales
    const multiplesResolucionesHeredadas = resolucionesHeredadas.length > 1;
    const conflictoHeredadoYDocucore =
      Boolean(resHeredadaFirmada) && Boolean(docResDocucorePendiente);
    if (multiplesResolucionesHeredadas || conflictoHeredadoYDocucore) {
      condiciones.push(
        crearCondicion('COMPATIBILIDAD_DOCUMENTAL', 'Compatibilidad documental sin actos superpuestos', 'PENDIENTE', {
          codigoBloqueo: 'INCOMPATIBILIDAD_DOCUMENTAL_ARCHIVO',
          motivoBloqueo: conflictoHeredadoYDocucore
            ? 'Coexisten una resolución heredada y un borrador RES DocuCore sin reconciliar en el mismo expediente.'
            : 'Existen múltiples registros resolutivos para el mismo expediente que requieren depuración antes de archivar.',
          accionPendiente: 'Resolver o anular el borrador/acto duplicado antes del cierre definitivo.',
        }),
      );
    } else {
      condiciones.push(
        crearCondicion('COMPATIBILIDAD_DOCUMENTAL', 'Compatibilidad documental sin actos superpuestos', 'CUMPLIDA', {
          evidencia: 'Sin conflictos entre circuito heredado y DocuCore',
        }),
      );
    }
  } catch (err: any) {
    condiciones.push(
      crearCondicion('EVIDENCIA_DECISION_RESOLUTIVA', 'Evidencia válida de decisión resolutiva', 'NO_VERIFICABLE', {
        codigoBloqueo: 'EVIDENCIA_FIRMA_NO_VERIFICABLE',
        motivoBloqueo: `Error al verificar evidencia resolutiva y firma: ${err?.message ?? 'error SQL'}.`,
        accionPendiente: 'Verificar disponibilidad de registros documentales y firmas.',
      }),
    );
    condiciones.push(
      crearCondicion('COMPATIBILIDAD_DOCUMENTAL', 'Compatibilidad documental', 'NO_VERIFICABLE', {
        codigoBloqueo: 'INCOMPATIBILIDAD_DOCUMENTAL_ARCHIVO',
        motivoBloqueo: 'No se pudo comprobar la compatibilidad documental tras fallo de lectura resolutiva.',
        accionPendiente: 'Reintentar prevalidación documental.',
      }),
    );
  }

  // 11. Verificación real de notificación según canal (NUNCA asumir RESUELTO / NOTIFICADA / outbox pendiente / interna)
  if (!meta.notificacionCasilla) {
    condiciones.push(
      crearCondicion('EVIDENCIA_NOTIFICACION_CANAL', 'Notificación del resultado verificable por canal', 'NO_VERIFICABLE', {
        codigoBloqueo: 'NOTIFICACION_NO_VERIFICABLE',
        motivoBloqueo: 'No existe repositorio sigd_auth.notificacion_casilla para acreditar notificación ciudadana.',
        accionPendiente: 'Verificar estructura de Casilla Electrónica.',
      }),
    );
  } else {
    try {
      let modalidadConfigurada: string | null = null;
      if (meta.entregaConfig) {
        const resCanal = await db.query<{ modalidad: string | null }>(
          `SELECT modalidad
             FROM sigd_tra.expediente_entrega_configuracion
            WHERE expediente_id = $1::uuid
            LIMIT 1`,
          [expedienteId],
        );
        modalidadConfigurada = resCanal?.rows?.[0]?.modalidad ?? null;
      }

      let outboxPendiente = 0;
      let outboxFallido = 0;
      if (meta.outbox) {
        const resOutbox = await db.query<{ estado: string; total: string }>(
          `SELECT estado, count(*)::text AS total
             FROM sigd_audit.evento_outbox
            WHERE tipo_evento IN ('ExpedienteAtendido', 'expediente_resuelto', 'resolucion_emitida')
              AND (payload->>'expediente_id' = $1 OR payload->'identidad'->>'expediente_id' = $1)
            GROUP BY estado`,
          [expedienteId],
        );
        if (!resOutbox || !Array.isArray(resOutbox.rows)) {
          throw new Error('Respuesta inválida en evento_outbox');
        }
        for (const r of resOutbox.rows) {
          if (r.estado === 'PENDIENTE') outboxPendiente += Number(r.total ?? 0);
          if (r.estado === 'ERROR' || r.estado === 'FALLIDO') outboxFallido += Number(r.total ?? 0);
        }
      }

      // Notificaciones ciudadanas reales (excluyendo categorías internas de RutaDoc y cruces de expediente/persona)
      const resNotifsCiud = await db.query<{
        id: string;
        usuario_id: string | null;
        persona_id: string | null;
        cut: string | null;
        tipo_acto: string;
        estado: string;
        fecha_deposito: Date | string | null;
        fecha_lectura: Date | string | null;
        fecha_descarga: Date | string | null;
        id_acuse: string | null;
      }>(
        `SELECT id::text,
                usuario_id::text,
                persona_id::text,
                cut,
                tipo_acto,
                estado,
                fecha_deposito,
                fecha_lectura,
                fecha_descarga,
                id_acuse
           FROM sigd_auth.notificacion_casilla
          WHERE (cut = $1 OR referencia = $2)
            AND ${CLAUSULA_EXCLUIR_NOTIFICACIONES_INTERNAS_CASILLA}
            AND COALESCE(tipo_acto, '') IN ('RESOLUCION', 'ACTA', 'RESULTADO', 'NOTIFICACION_RESOLUCION', 'ENTREGA_RESULTADO', 'CONSTANCIA')
          ORDER BY fecha_deposito DESC NULLS LAST`,
        [cut ?? '', expedienteId],
      );
      if (!resNotifsCiud || !Array.isArray(resNotifsCiud.rows)) {
        throw new Error('Respuesta inválida en notificacion_casilla');
      }

      const solicitanteExp = expRow.solicitante_id ?? null;
      const notifsCiud = resNotifsCiud.rows.filter((n) => {
        const cutCoincide = !n.cut || !cut || n.cut === cut;
        const personaCoincide = Boolean(solicitanteExp) && (!n.persona_id || n.persona_id === solicitanteExp);
        return cutCoincide && personaCoincide;
      });

      const conPuestaADisposicionTrazada = new Set<string>();
      const conRecepcionEfectivaTrazada = new Set<string>();
      if (notifsCiud.length > 0 && meta.notifTraza) {
        const notifIds = notifsCiud.map((n) => n.id);
        const resTraza = await db.query<{
          notificacion_id: string;
          tipo_evento: string;
          estado: string;
        }>(
          `SELECT notificacion_id::text, tipo_evento, estado
             FROM sigd_auth.notificacion_trazabilidad_evento
            WHERE notificacion_id = ANY($1::uuid[])
              AND (
                (tipo_evento = 'PUESTA_A_DISPOSICION' AND canal = 'CASILLA' AND estado IN ('REGISTRADO', 'EXITOSO'))
                OR (tipo_evento IN ('VISUALIZADA', 'ACUSE_GENERADO', 'ENLACE_DE_DESCARGA_GENERADO') AND estado = 'EXITOSO')
              )`,
          [notifIds],
        );
        if (!resTraza || !Array.isArray(resTraza.rows)) {
          throw new Error('Respuesta inválida en notificacion_trazabilidad_evento');
        }
        for (const tr of resTraza.rows) {
          if (tr.tipo_evento === 'PUESTA_A_DISPOSICION' && (tr.estado === 'REGISTRADO' || tr.estado === 'EXITOSO')) {
            conPuestaADisposicionTrazada.add(tr.notificacion_id);
          } else if (
            ['VISUALIZADA', 'ACUSE_GENERADO', 'ENLACE_DE_DESCARGA_GENERADO'].includes(tr.tipo_evento) &&
            tr.estado === 'EXITOSO'
          ) {
            conRecepcionEfectivaTrazada.add(tr.notificacion_id);
          }
        }
      }

      let casillaVerificada = false;
      let casillaVerificadaPorRecepcion = false;
      let tieneDepositoTrazadoPeroInaccesible = false;
      let motivoInaccesibleEspecifico: string | null = null;

      if (notifsCiud.length > 0) {
        if (!meta.cuentaUsuario || !meta.solVinculacion) {
          throw new Error('Faltan repositorios de identidad o vinculación para acreditar accesibilidad de Casilla.');
        }

        const resVincExp = await db.query<{
          id_usuario: string;
          persona_id: string | null;
          expediente_id: string;
          estado: string;
        }>(
          `SELECT id_usuario::text, persona_id::text, expediente_id::text, estado
             FROM sigd_tra.solicitud_vinculacion_expediente
            WHERE expediente_id = $1::uuid`,
          [expedienteId],
        );
        if (!resVincExp || !Array.isArray(resVincExp.rows)) {
          throw new Error('Respuesta inválida en solicitud_vinculacion_expediente');
        }

        const vinculosExpediente = resVincExp.rows.filter((v) => v.expediente_id === expedienteId);
        const vinculosAprobados = vinculosExpediente.filter(
          (v) => v.estado === 'APROBADA' && Boolean(solicitanteExp) && v.persona_id === solicitanteExp,
        );
        const vinculosNoAprobados = vinculosExpediente.filter((v) => v.estado !== 'APROBADA');

        const idsCuentaAConsultar = Array.from(
          new Set(
            [
              ...notifsCiud.map((n) => n.usuario_id).filter((u): u is string => Boolean(u)),
              ...vinculosAprobados.map((v) => v.id_usuario).filter((u): u is string => Boolean(u)),
              expRow.id_usuario_creador,
            ].filter((u): u is string => Boolean(u)),
          ),
        );

        const cuentasPorId = new Map<
          string,
          {
            id_usuario: string;
            id_persona: string | null;
            activo: boolean;
            estado_cuenta: string;
            condicion_actor: string;
          }
        >();

        if (idsCuentaAConsultar.length > 0) {
          const resCuentas = await db.query<{
            id_usuario: string;
            id_persona: string | null;
            activo: boolean;
            estado_cuenta: string | null;
            condicion_actor: string | null;
          }>(
            `SELECT id_usuario::text,
                    id_persona::text,
                    activo,
                    COALESCE(estado_cuenta, CASE WHEN activo THEN 'ACTIVA' ELSE 'SUSPENDIDA' END) AS estado_cuenta,
                    COALESCE(condicion_actor, 'EXTERNO') AS condicion_actor
               FROM sigd_auth.cuenta_usuario
              WHERE id_usuario = ANY($1::uuid[])`,
            [idsCuentaAConsultar],
          );
          if (!resCuentas || !Array.isArray(resCuentas.rows)) {
            throw new Error('Respuesta inválida en cuenta_usuario');
          }
          for (const c of resCuentas.rows) {
            cuentasPorId.set(c.id_usuario, {
              id_usuario: c.id_usuario,
              id_persona: c.id_persona,
              activo: Boolean(c.activo),
              estado_cuenta: (c.estado_cuenta ?? 'ACTIVA').toUpperCase(),
              condicion_actor: (c.condicion_actor ?? 'EXTERNO').toUpperCase(),
            });
          }
        }

        const esCuentaCiudadanaHabilitada = (uid: string | null | undefined): boolean => {
          if (!uid || !solicitanteExp) return false;
          const cu = cuentasPorId.get(uid);
          if (!cu) return false;
          return (
            cu.activo &&
            cu.estado_cuenta === 'ACTIVA' &&
            cu.condicion_actor === 'EXTERNO' &&
            cu.id_persona === solicitanteExp
          );
        };

        for (const n of notifsCiud) {
          const depositoTrazado = Boolean(n.fecha_deposito) && conPuestaADisposicionTrazada.has(n.id);
          const recepcionConfirmada =
            Boolean(n.fecha_deposito) &&
            (conRecepcionEfectivaTrazada.has(n.id) ||
              Boolean(n.fecha_lectura) ||
              Boolean(n.fecha_descarga) ||
              Boolean(n.id_acuse) ||
              n.estado === 'LEIDO' ||
              n.estado === 'NOTIFICADO');

          if (!depositoTrazado && !recepcionConfirmada) {
            continue;
          }

          let accesiblePorDestinatario = false;
          if (n.usuario_id) {
            const cuentaValida = esCuentaCiudadanaHabilitada(n.usuario_id);
            const relacionExpediente =
              expRow.id_usuario_creador === n.usuario_id ||
              vinculosAprobados.some((v) => v.id_usuario === n.usuario_id);
            accesiblePorDestinatario = cuentaValida && relacionExpediente;
            if (!accesiblePorDestinatario && !motivoInaccesibleEspecifico) {
              const cu = cuentasPorId.get(n.usuario_id);
              if (!cu || !cu.activo || cu.estado_cuenta !== 'ACTIVA') {
                motivoInaccesibleEspecifico =
                  'La cuenta asociada a la notificación en Casilla no se encuentra activa.';
              } else if (cu.condicion_actor !== 'EXTERNO') {
                motivoInaccesibleEspecifico =
                  'La notificación apunta a una cuenta institucional y no a una cuenta ciudadana habilitada.';
              } else if (cu.id_persona !== solicitanteExp) {
                motivoInaccesibleEspecifico =
                  'La cuenta asociada a la notificación en Casilla corresponde a una persona distinta al solicitante.';
              } else {
                motivoInaccesibleEspecifico =
                  vinculosNoAprobados.length > 0
                    ? `La vinculación del expediente en Casilla se encuentra en estado ${vinculosNoAprobados[0].estado} y no habilita consulta.`
                    : 'La cuenta ciudadana de la notificación no está formalmente vinculada al expediente.';
              }
            }
          } else {
            const tieneCut = Boolean(n.cut && cut && n.cut === cut);
            accesiblePorDestinatario =
              tieneCut && vinculosAprobados.some((v) => esCuentaCiudadanaHabilitada(v.id_usuario));
            if (!accesiblePorDestinatario && !motivoInaccesibleEspecifico) {
              motivoInaccesibleEspecifico =
                vinculosNoAprobados.length > 0
                  ? `Depósito en Casilla sin titular asignado (usuario_id NULL) y solicitud de vinculación en estado ${vinculosNoAprobados[0].estado}.`
                  : 'Depósito en Casilla registrado sin cuenta ciudadana vinculada ni acceso aprobado para el destinatario.';
            }
          }

          if (accesiblePorDestinatario) {
            casillaVerificada = true;
            if (recepcionConfirmada) {
              casillaVerificadaPorRecepcion = true;
            }
            break;
          } else {
            tieneDepositoTrazadoPeroInaccesible = true;
          }
        }
      }

      let smtpAceptado = false;
      if (meta.entregaEnvio) {
        const resSmtp = await db.query<{ existe: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM sigd_tra.entrega_registro_envio
              WHERE expediente_id = $1::uuid
                AND estado_envio = 'ACEPTADO_SMTP'
                AND smtp_message_id IS NOT NULL
                AND COALESCE(tipo_correo, 'RESULTADO_DISPONIBLE') = 'RESULTADO_DISPONIBLE'
           ) AS existe`,
          [expedienteId],
        );
        if (!resSmtp || !Array.isArray(resSmtp.rows)) {
          throw new Error('Respuesta inválida en entrega_registro_envio');
        }
        smtpAceptado = Boolean(resSmtp.rows[0]?.existe);
      }

      let presencialEntregado = false;
      if (meta.ticketPresencial) {
        const resPres = await db.query<{ existe: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM sigd_tra.ticket_recojo_presencial
              WHERE expediente_id = $1::uuid
                AND estado = 'ENTREGADO'
                AND fecha_entrega IS NOT NULL
           ) AS existe`,
          [expedienteId],
        );
        if (!resPres || !Array.isArray(resPres.rows)) {
          throw new Error('Respuesta inválida en ticket_recojo_presencial');
        }
        presencialEntregado = Boolean(resPres.rows[0]?.existe);
      }

      const canalNorm = (modalidadConfigurada ?? '').toUpperCase();
      let notifCumplida = false;
      let motivoNotif: string | null = null;
      let codigoNotif = 'NOTIFICACION_NO_VERIFICABLE';
      let accionNotif = 'Esperar confirmación real de entrega/puesta a disposición por el canal autorizado.';

      if (canalNorm === 'PRESENCIAL' || canalNorm === 'VENTANILLA' || canalNorm === 'RECOJO_PRESENCIAL') {
        if (presencialEntregado) {
          notifCumplida = true;
        } else {
          codigoNotif = 'NOTIFICACION_NO_VERIFICABLE';
          motivoNotif = 'La modalidad presencial requiere registro de ticket en estado ENTREGADO con fecha de entrega.';
          accionNotif = 'Registrar la entrega presencial del documento en Ventanilla.';
        }
      } else if (
        canalNorm === 'CORREO_VERIFICADO' ||
        canalNorm === 'CORREO_ELECTRONICO' ||
        canalNorm === 'EMAIL' ||
        canalNorm === 'DIGITAL_EMAIL'
      ) {
        if (smtpAceptado || casillaVerificada) {
          notifCumplida = true;
        } else if (outboxPendiente > 0) {
          codigoNotif = 'NOTIFICACION_OUTBOX_PENDIENTE';
          motivoNotif = 'El evento de notificación en el outbox aún está PENDIENTE de despacho.';
        } else {
          codigoNotif = 'NOTIFICACION_NO_VERIFICABLE';
          motivoNotif =
            motivoInaccesibleEspecifico ??
            'No existe registro ACEPTADO_SMTP ni constancia de envío electrónico verificable.';
        }
      } else {
        // CASILLA_CUENTA o canal no explícito
        if (casillaVerificada || smtpAceptado || presencialEntregado) {
          notifCumplida = true;
        } else if (outboxPendiente > 0) {
          codigoNotif = 'NOTIFICACION_OUTBOX_PENDIENTE';
          motivoNotif =
            'Existe evento de resolución pendiente en outbox; la transición a RESUELTO no acredita despacho completado.';
        } else if (outboxFallido > 0) {
          codigoNotif = 'NOTIFICACION_NO_VERIFICABLE';
          motivoNotif = 'El evento de notificación en outbox registró error y no acredita puesta a disposición ciudadana.';
        } else if (tieneDepositoTrazadoPeroInaccesible) {
          codigoNotif = 'NOTIFICACION_NO_VERIFICABLE';
          motivoNotif =
            motivoInaccesibleEspecifico ??
            'Depósito en Casilla registrado sin cuenta ciudadana vinculada ni acceso aprobado para el destinatario.';
        } else {
          codigoNotif = 'NOTIFICACION_NO_VERIFICABLE';
          motivoNotif =
            notifsCiud.length > 0
              ? 'Existe depósito en Casilla sin evento de trazabilidad ni confirmación verificable de entrega.'
              : 'No se encontró notificación ciudadana verificable en Casilla Electrónica, SMTP ni entrega presencial.';
        }
      }

      if (notifCumplida) {
        const detalles: string[] = [];
        if (casillaVerificada) {
          detalles.push(
            casillaVerificadaPorRecepcion
              ? 'Casilla Electrónica verificada (recepción ciudadana)'
              : 'Casilla Electrónica: puesta a disposición trazada y accesibilidad ciudadana comprobada',
          );
        }
        if (smtpAceptado) detalles.push('Correo ACEPTADO_SMTP');
        if (presencialEntregado) detalles.push('Entrega presencial confirmada');
        condiciones.push(
          crearCondicion('EVIDENCIA_NOTIFICACION_CANAL', 'Notificación del resultado verificable por canal', 'CUMPLIDA', {
            evidencia: detalles.join(' · '),
          }),
        );
      } else {
        condiciones.push(
          crearCondicion('EVIDENCIA_NOTIFICACION_CANAL', 'Notificación del resultado verificable por canal', 'NO_VERIFICABLE', {
            codigoBloqueo: codigoNotif,
            motivoBloqueo: motivoNotif,
            evidencia: canalNorm ? `Modalidad: ${canalNorm}` : 'Sin evidencia de despacho ciudadano',
            accionPendiente: accionNotif,
          }),
        );
      }
    } catch (err: any) {
      condiciones.push(
        crearCondicion('EVIDENCIA_NOTIFICACION_CANAL', 'Notificación del resultado verificable por canal', 'NO_VERIFICABLE', {
          codigoBloqueo: 'NOTIFICACION_NO_VERIFICABLE',
          motivoBloqueo: `Error al verificar evidencia de notificación ciudadana: ${err?.message ?? 'error SQL'}.`,
          accionPendiente: 'Reintentar validación del canal de notificación.',
        }),
      );
    }
  }

  // 13. Integridad de referencias necesarias para archivar
  const cutValido = Boolean(cut && CUT_REGEX.test(cut));
  const areaValida = Boolean(areaActualId && UUID_REGEX.test(areaActualId));
  const proyeccionCoherente =
    !expRow.estado_tabla ||
    !expRow.estado_proyeccion ||
    expRow.estado_tabla === expRow.estado_proyeccion;

  if (!cutValido || !areaValida || !proyeccionCoherente) {
    condiciones.push(
      crearCondicion('INTEGRIDAD_REFERENCIAS_ARCHIVO', 'Integridad de referencias para archivar', 'NO_VERIFICABLE', {
        codigoBloqueo: 'INTEGRIDAD_REFERENCIAS_ARCHIVO',
        motivoBloqueo: !proyeccionCoherente
          ? `Inconsistencia entre estado de expediente (${expRow.estado_tabla}) y proyección RutaDoc (${expRow.estado_proyeccion}).`
          : 'Faltan referencias íntegras de CUT o unidad de custodia actual para archivar.',
        accionPendiente: 'Conciliar referencias operativas del expediente antes de archivar.',
      }),
    );
  } else {
    condiciones.push(
      crearCondicion('INTEGRIDAD_REFERENCIAS_ARCHIVO', 'Integridad de referencias para archivar', 'CUMPLIDA', {
        evidencia: `CUT ${cut} · Área ${areaActualId}`,
      }),
    );
  }

  return construirResultado(expedienteId, cut, estadoActual, fuenteVerificacion, condiciones);
}
