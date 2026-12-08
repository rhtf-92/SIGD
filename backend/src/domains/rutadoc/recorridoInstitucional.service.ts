import type { Pool, PoolClient } from 'pg';
import {
  resolverPasosWorkflowPorTupa,
  type ContextoUnidadesTupaWorkflow,
  type PasoWorkflow,
  type RolUnidadWorkflow,
} from './workflow.types.js';

export type ModoRecorridoInstitucional =
  | 'WORKFLOW_INSTANCIA_ACTIVA'
  | 'RUTA_PREVISTA_SIN_INICIO'
  | 'HISTORIAL_MOVIMIENTOS_RUTADOC'
  | 'ESTADO_INICIAL_SIN_MOVIMIENTOS';

export type EstadoEtapaRecorrido =
  | 'COMPLETADO'
  | 'ACTUAL'
  | 'PENDIENTE'
  | 'PREVISTA'
  | 'DESFAVORABLE'
  | 'OBSERVADO';

export interface EtapaRecorridoDto {
  orden: number;
  clave: string;
  titulo: string;
  descripcion: string;
  unidadResponsableNombre: string | null;
  unidadResponsableCodigo: string | null;
  responsableAsignadoNombre: string | null;
  estadoVisual: EstadoEtapaRecorrido;
  evidenciaPersistida: boolean;
  fechaEvidencia: string | null;
  eventoRelacionado: string | null;
  esPasoResolutivo: boolean;
  esPasoFinal: boolean;
}

export interface RecorridoInstitucionalDto {
  modo: ModoRecorridoInstitucional;
  fuenteDefinicion: string | null;
  procedimientoNombre: string | null;
  estadoActualExpediente: string;
  resultadoDesfavorable: boolean;
  motivoResultadoDesfavorable: string | null;
  pasoActual: number;
  totalPasosDefinidos: number;
  totalEtapasCompletadas: number;
  rutaPrevistaDistintaDeHistorial: boolean;
  etapas: EtapaRecorridoDto[];
  historialEjecutadoResumen: Array<{
    fechaHora: string;
    evento: string;
    estadoNuevo: string;
    areaNombre: string | null;
  }>;
}

interface PasoWorkflowDefinido {
  orden: number;
  rolUnidad?: RolUnidadWorkflow | null;
  areaId?: string | null;
  areaCodigo?: string | null;
  perfilRequerido?: string | null;
  nombre: string;
  esFinal?: boolean;
  esResolutivo?: boolean;
  accionRequerida?: string;
}

interface HistorialPasoWf {
  paso?: number;
  areaId?: string;
  evento?: string;
  detalle?: string;
  usuarioId?: string;
  completadoEn?: string;
}

const ETIQUETAS_PASO_WF: Record<string, { titulo: string; descripcion: string }> = {
  RECEPCION_DOCUMENTAL_MESA_PARTES: {
    titulo: 'Recepción y Registro Documental',
    descripcion: 'Ingreso formal del expediente, asignación de CUT y cotejo inicial de requisitos.',
  },
  VALIDACION_PAGO_TESORERIA: {
    titulo: 'Validación de Tasa TUPA',
    descripcion: 'Verificación de orden de pago o confirmación de pago en Tesorería.',
  },
  DERIVACION_DESPACHO: {
    titulo: 'Derivación y Despacho',
    descripcion: 'Pase del expediente hacia la unidad orgánica competente.',
  },
  DERIVACION_UNIDAD_RESPONSABLE: {
    titulo: 'Derivación a Unidad Responsable',
    descripcion: 'Pase del expediente hacia la unidad orgánica designada en el TUPA.',
  },
  ATENCION_ESPECIALISTA_ACADEMICO: {
    titulo: 'Evaluación y Atención Técnica',
    descripcion: 'Revisión técnica especializada, evaluación o emisión de informe correspondiente.',
  },
  ATENCION_UNIDAD_RESPONSABLE: {
    titulo: 'Evaluación y Atención Técnica',
    descripcion: 'Revisión técnica, validación o dictamen en la unidad responsable TUPA.',
  },
  ATENCION_GESTOR_ADMINISTRATIVO: {
    titulo: 'Evaluación y Atención Administrativa',
    descripcion: 'Atención técnica por el área administrativa competente.',
  },
  VERIFICACION_Y_ATENCION_TESORERIA: {
    titulo: 'Verificación y Atención Financiera',
    descripcion: 'Verificación contable de no adeudar y atención técnica en Tesorería.',
  },
  APROBACION_Y_FIRMA_DIRECCION: {
    titulo: 'Aprobación y Firma Directoral',
    descripcion: 'Emisión y suscripción formal del acto resolutivo en Dirección General.',
  },
  APROBACION_Y_FIRMA_SUBDIRECCION: {
    titulo: 'Aprobación y Firma Académica',
    descripcion: 'Emisión y suscripción resolutiva por Subdirección Académica.',
  },
  NOTIFICACION_Y_ARCHIVO: {
    titulo: 'Notificación y Archivo',
    descripcion: 'Puesta a disposición del resultado al titular y cierre en trazabilidad.',
  },
};

const TITULOS_EVENTO_RUTADOC: Record<string, { titulo: string; descripcion: string }> = {
  RECEPCION: {
    titulo: 'Recepción en Unidad Orgánica',
    descripcion: 'El expediente fue recepcionado formalmente por la unidad de destino.',
  },
  DERIVACION: {
    titulo: 'Derivación Institucional',
    descripcion: 'Pase formal de custodia entre unidades orgánicas.',
  },
  INICIAR_CALIFICACION: {
    titulo: 'Inicio de Calificación',
    descripcion: 'Evaluación formal de admisibilidad y requisitos del expediente.',
  },
  INICIAR_REVISION: {
    titulo: 'Revisión Sustantiva',
    descripcion: 'Análisis técnico del contenido y actuados del procedimiento.',
  },
  ATENCION: {
    titulo: 'Atención Técnica Registrada',
    descripcion: 'Registro de dictamen o atención técnica en el expediente.',
  },
  ATENCION_TECNICA: {
    titulo: 'Dictamen Técnico Emitido',
    descripcion: 'Atención técnica concluida y documentada para la siguiente etapa.',
  },
  ENVIAR_A_FIRMA: {
    titulo: 'Pase a Firma y Aprobación',
    descripcion: 'Expediente elevado a despacho resolutivo para suscripción formal.',
  },
  OBSERVACION: {
    titulo: 'Observación Formulada',
    descripcion: 'Se registraron observaciones pendientes de subsanación.',
  },
  CORRECCION: {
    titulo: 'Subsanación Presentada',
    descripcion: 'El administrado ingresó subsanación documental al expediente.',
  },
  FIRMA: {
    titulo: 'Resolución y Firma Registrada',
    descripcion: 'Acto resolutivo emitido y registrado en RutaDoc.',
  },
  CIERRE: {
    titulo: 'Cierre de Actuación',
    descripcion: 'Etapa formalmente cerrada en trazabilidad.',
  },
  ARCHIVAR: {
    titulo: 'Archivo del Expediente',
    descripcion: 'Custodia definitiva en Archivo Central.',
  },
};

const CODIGOS_RESULTADO_DESFAVORABLE = new Set([
  'IMPROCEDENTE',
  'INADMISIBLE',
  'RECHAZADO',
  'DESESTIMADO',
  'INASISTENCIA_NSP',
  'DESFAVORABLE',
]);

const ESTADOS_DESFAVORABLES_EXP = new Set([
  'RECHAZADO',
  'IMPROCEDENTE',
  'DESESTIMADO',
  'ANULADO',
]);

function tituloAmigablePaso(paso: PasoWorkflowDefinido): { titulo: string; descripcion: string } {
  const pre = ETIQUETAS_PASO_WF[paso.nombre];
  if (pre) return pre;
  const legible = paso.nombre
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    titulo: legible,
    descripcion: paso.accionRequerida
      ? `Acción configurada: ${paso.accionRequerida.replace(/_/g, ' ').toLowerCase()}.`
      : 'Etapa definida en la versión vigente del procedimiento.',
  };
}

function esFechaValida(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && Number.isFinite(Date.parse(v));
}

function detectarDesfavorableEnMovimiento(
  evento: string,
  datos: Record<string, unknown> | null,
): { desfavorable: boolean; motivo: string | null } {
  const evNorm = (evento || '').toUpperCase();
  const codResultado =
    typeof datos?.codigoResultado === 'string'
      ? datos.codigoResultado.trim().toUpperCase()
      : typeof datos?.tipoResultado === 'string'
        ? datos.tipoResultado.trim().toUpperCase()
        : '';

  if (CODIGOS_RESULTADO_DESFAVORABLE.has(evNorm) || CODIGOS_RESULTADO_DESFAVORABLE.has(codResultado)) {
    const detalle =
      (typeof datos?.motivo === 'string' && datos.motivo.trim()) ||
      (typeof datos?.resultado_resumen === 'string' && datos.resultado_resumen.trim()) ||
      'Resultado desfavorable o improcedencia registrada en el procedimiento.';
    return { desfavorable: true, motivo: detalle };
  }
  return { desfavorable: false, motivo: null };
}

/**
 * Construye el recorrido institucional real de un expediente usando únicamente
 * evidencia persistida en PostgreSQL (RutaDoc, workflow_version, workflow_instancia,
 * asignaciones, pagos, resoluciones y notificaciones). No impone 6 etapas ni infiere
 * inasistencias mediante búsquedas de texto libres (ILIKE).
 */
export async function construirRecorridoInstitucional(
  db: Pool | PoolClient,
  expedienteId: string,
  opciones: { paraPublico?: boolean } = {},
): Promise<RecorridoInstitucionalDto> {
  const paraPublico = opciones.paraPublico === true;

  const resBase = await db.query<{
    expediente_id: string;
    estado_actual: string;
    fecha_radicacion: Date;
    area_actual_id: string | null;
    area_actual_nombre: string | null;
    area_actual_codigo: string | null;
    id_procedimiento: string | null;
    procedimiento_nombre: string | null;
    tupa_monto: string | null;
    tupa_calificacion: string | null;
    unidad_receptora_id: string | null;
    unidad_financiera_id: string | null;
    unidad_responsable_id: string | null;
    unidad_resolutiva_id: string | null;
    perfil_responsable_codigo: string | null;
  }>(
    `SELECT e.expediente_id::text,
            COALESCE(rut.estado_nuevo, e.estado)::text AS estado_actual,
            COALESCE(ar.fecha_ingreso, e.fecha_radicacion) AS fecha_radicacion,
            COALESCE(rut.area_actual_id, e.area_destino_id::text) AS area_actual_id,
            aa.nombre AS area_actual_nombre,
            aa.codigo AS area_actual_codigo,
            tp.id_procedimiento::text AS id_procedimiento,
            COALESCE(tp.denominacion, v.denominacion_snapshot) AS procedimiento_nombre,
            COALESCE(tp.monto::text, v.monto_efectivo::text) AS tupa_monto,
            tp.calificacion AS tupa_calificacion,
            COALESCE(v.unidad_receptora_id, tp.unidad_receptora_id)::text AS unidad_receptora_id,
            tp.unidad_financiera_id::text AS unidad_financiera_id,
            COALESCE(v.unidad_responsable_id, tp.unidad_responsable_id)::text AS unidad_responsable_id,
            COALESCE(v.unidad_resolutiva_id, tp.unidad_resolutiva_id)::text AS unidad_resolutiva_id,
            po.codigo AS perfil_responsable_codigo
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_rut.estado_actual_expediente rut ON rut.expediente_id = e.expediente_id
  LEFT JOIN sigd_org.area aa ON aa.area_id::text = COALESCE(rut.area_actual_id, e.area_destino_id::text)
  LEFT JOIN LATERAL (
    SELECT a.fecha_ingreso
      FROM sigd_tra.asiento_registro a
     WHERE a.expediente_id = e.expediente_id
       AND COALESCE(a.anulado, false) = false
     ORDER BY a.fecha_ingreso ASC
     LIMIT 1
  ) ar ON TRUE
  LEFT JOIN LATERAL (
    SELECT etv.registro_version_id,
           etv.denominacion_snapshot,
           etv.monto_efectivo,
           etv.unidad_receptora_id,
           etv.unidad_responsable_id,
           etv.unidad_resolutiva_id,
           etv.perfil_responsable_id
      FROM sigd_doc.expediente_tupa_vinculo etv
     WHERE etv.expediente_id = e.expediente_id
       AND etv.reemplaza_vinculo_id IS NULL
     ORDER BY etv.vinculado_en DESC
     LIMIT 1
  ) v ON TRUE
  LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
  LEFT JOIN sigd_org.perfil_operativo po ON po.perfil_id = COALESCE(v.perfil_responsable_id, tp.perfil_responsable_id)
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );

  if (resBase.rowCount === 0) {
    return {
      modo: 'ESTADO_INICIAL_SIN_MOVIMIENTOS',
      fuenteDefinicion: null,
      procedimientoNombre: null,
      estadoActualExpediente: 'DESCONOCIDO',
      resultadoDesfavorable: false,
      motivoResultadoDesfavorable: null,
      pasoActual: 1,
      totalPasosDefinidos: 0,
      totalEtapasCompletadas: 0,
      rutaPrevistaDistintaDeHistorial: false,
      etapas: [],
      historialEjecutadoResumen: [],
    };
  }

  const base = resBase.rows[0];
  const estadoActual = base.estado_actual.toUpperCase();

  // Consultas paralelas de evidencia persistida en RutaDoc, OrganiCore, Tesorería y DocuCore
  const [
    resInstancia,
    resMovimientos,
    resAsignacion,
    resPago,
    resResolucion,
    resNotif,
    resAreas,
  ] = await Promise.all([
    db.query<{
      id_instancia: string;
      paso_actual: number;
      total_pasos: number;
      estado_instancia: string;
      historial_pasos: unknown;
      wf_codigo: string;
      wf_pasos: unknown;
      wf_pasos_snapshot: unknown;
    }>(
      `SELECT wi.id_instancia::text,
              wi.paso_actual,
              wi.total_pasos,
              wi.estado_instancia,
              wi.historial_pasos,
              wd.codigo AS wf_codigo,
              wv.pasos AS wf_pasos,
              to_jsonb(wi)->'pasos_snapshot' AS wf_pasos_snapshot
         FROM sigd_rut.workflow_instancia wi
         JOIN sigd_rut.workflow_version wv ON wv.id_version = wi.id_version_workflow
         JOIN sigd_rut.workflow_definicion wd ON wd.id_workflow = wv.id_workflow
        WHERE wi.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    ),
    db.query<{
      movimiento_id: string;
      secuencia: string;
      fecha_hora: Date;
      evento: string;
      estado_nuevo: string;
      area_destino_id: string | null;
      area_destino_nombre: string | null;
      area_destino_codigo: string | null;
      responsable_nombre: string | null;
      datos: Record<string, unknown> | null;
    }>(
      `SELECT mt.id_movimiento::text AS movimiento_id,
              mt.secuencia::text,
              mt.fecha_hora,
              mt.evento,
              mt.estado_nuevo,
              COALESCE(mt.datos->>'area_destino_id', mt.datos->>'areaDestinoId', mt.datos->>'areaId') AS area_destino_id,
              ad.nombre AS area_destino_nombre,
              ad.codigo AS area_destino_codigo,
              COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos)) AS responsable_nombre,
              mt.datos
         FROM sigd_rut.movimiento_tramite mt
    LEFT JOIN sigd_org.area ad ON ad.area_id::text = COALESCE(mt.datos->>'area_destino_id', mt.datos->>'areaDestinoId', mt.datos->>'areaId')
    LEFT JOIN sigd_auth.cuenta_usuario cu ON (('x' || substr(replace(cu.id_usuario::text, '-', ''), 1, 15))::bit(60)::bigint & 9223372036854775807) = mt.usuario_operador_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
        WHERE mt.expediente_id = $1::uuid
        ORDER BY mt.secuencia ASC, mt.fecha_hora ASC`,
      [expedienteId],
    ),
    db.query<{
      id_area: string;
      area_nombre: string;
      responsable_nombre: string | null;
      activo: boolean;
      asignado_en: Date;
    }>(
      `SELECT ea.id_area::text,
              a.nombre AS area_nombre,
              COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos)) AS responsable_nombre,
              ea.activo,
              ea.asignado_en
         FROM sigd_rut.expediente_asignacion ea
         JOIN sigd_org.area a ON a.area_id = ea.id_area
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = ea.id_persona
        WHERE ea.expediente_id = $1::uuid
        ORDER BY ea.activo DESC, ea.asignado_en DESC
        LIMIT 1`,
      [expedienteId],
    ),
    db.query<{
      estado: string;
      fecha_pago: Date | null;
      fecha_creacion: Date;
      monto: string;
    }>(
      `SELECT estado, fecha_pago, fecha_creacion, monto::text
         FROM sigd_tra.orden_pago
        WHERE expediente_id = $1::uuid
        ORDER BY CASE WHEN estado IN ('CONFIRMADO', 'PAGADO') THEN 0 ELSE 1 END,
                 fecha_creacion DESC
        LIMIT 1`,
      [expedienteId],
    ),
    db.query<{
      estado: string;
      firmado_en: Date | null;
      creado_en: Date;
      numero_resolucion: string | null;
    }>(
      `SELECT estado, firmado_en, creado_en, numero_resolucion
         FROM sigd_doc.resolucion
        WHERE expediente_tra_id = $1::uuid
        ORDER BY creado_en DESC
        LIMIT 1`,
      [expedienteId],
    ),
    db.query<{ fecha_evento: Date | null }>(
      `SELECT COALESCE(
                MAX(nc.acuse_sellado_tiempo),
                MAX(nc.fecha_descarga),
                MAX(nc.fecha_lectura),
                MAX(nc.fecha_deposito)
              ) AS fecha_evento
         FROM sigd_auth.notificacion_casilla nc
        WHERE nc.cut = (SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid LIMIT 1)`,
      [expedienteId],
    ),
    db.query<{ area_id: string; codigo: string; nombre: string }>(
      `SELECT area_id::text, codigo, nombre FROM sigd_org.area WHERE vigente = true`,
    ),
  ]);

  const areasPorId = new Map(resAreas.rows.map((a) => [a.area_id, a]));
  const areasPorCodigo = new Map(resAreas.rows.map((a) => [a.codigo.toUpperCase(), a]));

  const contextoUnidadesTupa: ContextoUnidadesTupaWorkflow | null = base.id_procedimiento
    ? {
        unidadReceptoraId: base.unidad_receptora_id,
        unidadReceptoraCodigo: base.unidad_receptora_id
          ? (areasPorId.get(base.unidad_receptora_id)?.codigo ?? null)
          : null,
        unidadFinancieraId: base.unidad_financiera_id,
        unidadFinancieraCodigo: base.unidad_financiera_id
          ? (areasPorId.get(base.unidad_financiera_id)?.codigo ?? null)
          : null,
        unidadResponsableId: base.unidad_responsable_id,
        unidadResponsableCodigo: base.unidad_responsable_id
          ? (areasPorId.get(base.unidad_responsable_id)?.codigo ?? null)
          : null,
        unidadResolutivaId: base.unidad_resolutiva_id,
        unidadResolutivaCodigo: base.unidad_resolutiva_id
          ? (areasPorId.get(base.unidad_resolutiva_id)?.codigo ?? null)
          : null,
        perfilResponsableCodigo: base.perfil_responsable_codigo,
      }
    : null;

  const movimientos = resMovimientos.rows;
  const asignacion = resAsignacion.rows[0] ?? null;
  const pago = resPago.rows[0] ?? null;
  const resolucion = resResolucion.rows[0] ?? null;
  const fechaNotif = resNotif.rows[0]?.fecha_evento ?? null;

  // Evaluar si existe resultado desfavorable acreditado por estado o evento estructurado (sin ILIKE)
  let resultadoDesfavorable = ESTADOS_DESFAVORABLES_EXP.has(estadoActual);
  let motivoDesfavorable: string | null = resultadoDesfavorable
    ? `Expediente en estado ${estadoActual}.`
    : null;

  for (const m of movimientos) {
    const det = detectarDesfavorableEnMovimiento(m.evento, m.datos);
    if (det.desfavorable) {
      resultadoDesfavorable = true;
      motivoDesfavorable = det.motivo;
    }
  }

  const historialEjecutadoResumen = movimientos.map((m) => ({
    fechaHora: m.fecha_hora.toISOString(),
    evento: m.evento,
    estadoNuevo: m.estado_nuevo,
    areaNombre: m.area_destino_nombre,
  }));

  const instancia = resInstancia.rows[0] ?? null;

  // Buscar definición prevista aplicable cuando no hay workflow_instancia todavía
  let definicionPrevista: { wf_codigo: string; wf_pasos: unknown } | null = null;
  if (!instancia && base.id_procedimiento) {
    const resConfig = await db.query<{ wf_codigo: string; wf_pasos: unknown }>(
      `SELECT wd.codigo AS wf_codigo, wv.pasos AS wf_pasos
         FROM sigd_rut.workflow_procedimiento_config wpc
         JOIN sigd_rut.workflow_version wv ON wv.id_version = wpc.id_version_workflow
         JOIN sigd_rut.workflow_definicion wd ON wd.id_workflow = wv.id_workflow
        WHERE wpc.id_procedimiento = $1::uuid
          AND wpc.activo = true
          AND wv.activo = true
        ORDER BY wpc.creado_en DESC
        LIMIT 1`,
      [base.id_procedimiento],
    );
    definicionPrevista = resConfig.rows[0] ?? null;
  }

  if (instancia?.estado_instancia === 'CANCELADO') {
    resultadoDesfavorable = true;
    motivoDesfavorable = motivoDesfavorable ?? 'Instancia de trámite cancelada o concluida desfavorablemente.';
  }

  // ---------------------------------------------------------------------------
  // MODO 1: WORKFLOW_INSTANCIA_ACTIVA (definición real + evidencia real por paso)
  // ---------------------------------------------------------------------------
  if (instancia && Array.isArray(instancia.wf_pasos) && instancia.wf_pasos.length > 0) {
    const pasosBaseInstancia =
      Array.isArray(instancia.wf_pasos_snapshot) && instancia.wf_pasos_snapshot.length > 0
        ? (instancia.wf_pasos_snapshot as PasoWorkflow[])
        : resolverPasosWorkflowPorTupa(instancia.wf_pasos as PasoWorkflow[], contextoUnidadesTupa);
    const pasosDef = [...(pasosBaseInstancia as PasoWorkflowDefinido[])].sort(
      (a, b) => Number(a.orden) - Number(b.orden),
    );
    const historialPasos: HistorialPasoWf[] = Array.isArray(instancia.historial_pasos)
      ? (instancia.historial_pasos as HistorialPasoWf[])
      : [];

    const costoNum = Number(String(base.tupa_monto ?? '').replace(/[^0-9.]/g, '')) || 0;
    const esGratuito =
      costoNum <= 0 &&
      (!pago || String(base.tupa_calificacion ?? '').toUpperCase().includes('GRATUITO'));
    const pagoConfirmado =
      esGratuito || Boolean(pago && (pago.estado === 'CONFIRMADO' || pago.estado === 'PAGADO'));
    const resolucionEmitida = Boolean(
      resolucion && ['FIRMADA', 'NOTIFICADA'].includes(resolucion.estado.toUpperCase()),
    );
    const esConcluidoPositivo =
      !resultadoDesfavorable &&
      (estadoActual === 'ARCHIVADO' || instancia.estado_instancia === 'COMPLETADO');

    const etapas: EtapaRecorridoDto[] = pasosDef.map((paso) => {
      const areaMeta =
        (paso.areaId ? areasPorId.get(paso.areaId) : undefined) ??
        (paso.areaCodigo ? areasPorCodigo.get(paso.areaCodigo.toUpperCase()) : undefined);
      const info = tituloAmigablePaso(paso);

      // Evidencia real específica de este paso en historial_pasos o tablas canónicas
      const regHistorial = historialPasos
        .filter((h) => Number(h.paso) === Number(paso.orden))
        .sort((a, b) => (esFechaValida(b.completadoEn) ? Date.parse(b.completadoEn) : 0) - (esFechaValida(a.completadoEn) ? Date.parse(a.completadoEn) : 0))[0];

      let evidencia = false;
      let fechaEvidencia: string | null = null;
      let eventoRelacionado: string | null = regHistorial?.evento ?? null;

      if (
        paso.nombre === 'RECEPCION_DOCUMENTAL_MESA_PARTES' ||
        paso.accionRequerida === 'REVISION_REQUISITOS'
      ) {
        evidencia =
          Boolean(regHistorial) ||
          movimientos.length > 0 ||
          ['EN_REVISION', 'EN_TRAMITE', 'DERIVADO', 'EN_FIRMA', 'RESUELTO', 'ARCHIVADO', 'OBSERVADO', 'SUBSANADO'].includes(estadoActual);
        fechaEvidencia =
          (esFechaValida(regHistorial?.completadoEn) ? regHistorial?.completadoEn : null) ??
          base.fecha_radicacion.toISOString();
        eventoRelacionado = eventoRelacionado ?? 'RADICACION';
      } else if (
        paso.nombre === 'VALIDACION_PAGO_TESORERIA' ||
        paso.accionRequerida === 'VALIDACION_PAGO'
      ) {
        evidencia = Boolean(regHistorial) || pagoConfirmado;
        fechaEvidencia =
          (esFechaValida(regHistorial?.completadoEn) ? regHistorial?.completadoEn : null) ??
          (pago?.fecha_pago ? pago.fecha_pago.toISOString() : null);
        eventoRelacionado = eventoRelacionado ?? (esGratuito ? 'EXENTO_GRATUITO' : pago?.estado ?? null);
      } else if (
        paso.nombre === 'DERIVACION_DESPACHO' ||
        paso.nombre === 'DERIVACION_UNIDAD_RESPONSABLE' ||
        paso.accionRequerida === 'DERIVACION_AREA'
      ) {
        const movDeriv = movimientos.find((m) => m.evento === 'DERIVACION');
        evidencia = Boolean(regHistorial) || Boolean(movDeriv) || Number(instancia.paso_actual) > Number(paso.orden);
        fechaEvidencia =
          (esFechaValida(regHistorial?.completadoEn) ? regHistorial?.completadoEn : null) ??
          (movDeriv ? movDeriv.fecha_hora.toISOString() : null);
        eventoRelacionado = eventoRelacionado ?? (movDeriv?.evento ?? null);
      } else if (
        paso.accionRequerida === 'ATENCION_TECNICA' ||
        paso.nombre.startsWith('ATENCION_') ||
        paso.nombre.startsWith('VERIFICACION_')
      ) {
        const movAt = movimientos.find((m) => ['ATENCION', 'ATENCION_TECNICA', 'CIERRE'].includes(m.evento));
        evidencia = Boolean(regHistorial) || Boolean(movAt);
        fechaEvidencia =
          (esFechaValida(regHistorial?.completadoEn) ? regHistorial?.completadoEn : null) ??
          (movAt ? movAt.fecha_hora.toISOString() : null);
        eventoRelacionado = eventoRelacionado ?? (movAt?.evento ?? null);
      } else if (paso.esResolutivo || paso.accionRequerida === 'FIRMA' || paso.nombre.startsWith('APROBACION_')) {
        const movFirma = movimientos.find((m) => m.evento === 'FIRMA');
        evidencia = Boolean(regHistorial) || resolucionEmitida || Boolean(movFirma);
        fechaEvidencia =
          (esFechaValida(regHistorial?.completadoEn) ? regHistorial?.completadoEn : null) ??
          (resolucion?.firmado_en ? resolucion.firmado_en.toISOString() : null) ??
          (movFirma ? movFirma.fecha_hora.toISOString() : null);
        eventoRelacionado = eventoRelacionado ?? (movFirma?.evento ?? (resolucionEmitida ? 'RESOLUCION_FIRMADA' : null));
      } else if (paso.esFinal || paso.accionRequerida === 'ARCHIVO') {
        const movArchivo = movimientos.find((m) => ['ARCHIVAR', 'CIERRE'].includes(m.evento) && estadoActual === 'ARCHIVADO');
        const pasoAlcanzado = Number(instancia.paso_actual) >= Number(paso.orden) || esConcluidoPositivo;
        evidencia =
          esConcluidoPositivo ||
          Boolean(movArchivo) ||
          (Boolean(fechaNotif) && pasoAlcanzado);
        fechaEvidencia =
          (fechaNotif && pasoAlcanzado ? fechaNotif.toISOString() : null) ??
          (movArchivo ? movArchivo.fecha_hora.toISOString() : null) ??
          (esFechaValida(regHistorial?.completadoEn) ? regHistorial?.completadoEn : null);
        eventoRelacionado = eventoRelacionado ?? (fechaNotif && pasoAlcanzado ? 'NOTIFICACION' : movArchivo?.evento ?? null);
      } else {
        evidencia = Boolean(regHistorial);
        fechaEvidencia = esFechaValida(regHistorial?.completadoEn) ? regHistorial!.completadoEn! : null;
      }

      let estadoVisual: EstadoEtapaRecorrido = 'PENDIENTE';
      const esPasoActual = Number(paso.orden) === Number(instancia.paso_actual);
      const estaDetrasOIgual = Number(paso.orden) <= Number(instancia.paso_actual) || esConcluidoPositivo;
      if (resultadoDesfavorable && (esPasoActual || (Number(paso.orden) === 1 && movimientos.length === 0))) {
        estadoVisual = 'DESFAVORABLE';
      } else if (estadoActual === 'OBSERVADO' && esPasoActual) {
        estadoVisual = 'OBSERVADO';
      } else if (evidencia && estaDetrasOIgual && (esConcluidoPositivo || !esPasoActual || paso.esFinal)) {
        // Un paso es COMPLETADO solo cuando tiene evidencia real persistida, no está adelante del paso actual y no está pendiente de cierre
        estadoVisual = esPasoActual && !esConcluidoPositivo && paso.esFinal && !fechaNotif ? 'ACTUAL' : 'COMPLETADO';
      } else if (esPasoActual) {
        estadoVisual = 'ACTUAL';
      }

      const mostrarResponsable =
        !paraPublico &&
        asignacion &&
        areaMeta &&
        asignacion.id_area === areaMeta.area_id
          ? asignacion.responsable_nombre
          : null;

      return {
        orden: Number(paso.orden),
        clave: paso.nombre,
        titulo: info.titulo,
        descripcion: info.descripcion,
        unidadResponsableNombre: areaMeta?.nombre ?? base.area_actual_nombre ?? null,
        unidadResponsableCodigo: areaMeta?.codigo ?? paso.areaCodigo ?? null,
        responsableAsignadoNombre: mostrarResponsable,
        estadoVisual,
        evidenciaPersistida: evidencia,
        fechaEvidencia,
        eventoRelacionado,
        esPasoResolutivo: Boolean(paso.esResolutivo),
        esPasoFinal: Boolean(paso.esFinal),
      };
    });

    return {
      modo: 'WORKFLOW_INSTANCIA_ACTIVA',
      fuenteDefinicion: instancia.wf_codigo,
      procedimientoNombre: base.procedimiento_nombre,
      estadoActualExpediente: estadoActual,
      resultadoDesfavorable,
      motivoResultadoDesfavorable: motivoDesfavorable,
      pasoActual: Number(instancia.paso_actual),
      totalPasosDefinidos: etapas.length,
      totalEtapasCompletadas: etapas.filter((e) => e.estadoVisual === 'COMPLETADO').length,
      rutaPrevistaDistintaDeHistorial: false,
      etapas,
      historialEjecutadoResumen,
    };
  }

  // ---------------------------------------------------------------------------
  // MODO 2: RUTA_PREVISTA_SIN_INICIO (tiene definición TUPA aplicable pero SIN instancia)
  // Distingue expresamente historial ejecutado (solo hechos) vs ruta prevista
  // ---------------------------------------------------------------------------
  if (definicionPrevista && Array.isArray(definicionPrevista.wf_pasos) && definicionPrevista.wf_pasos.length > 0) {
    const pasosResueltosPrevistos = resolverPasosWorkflowPorTupa(
      definicionPrevista.wf_pasos as PasoWorkflow[],
      contextoUnidadesTupa,
    );
    const pasosDef = [...(pasosResueltosPrevistos as PasoWorkflowDefinido[])].sort(
      (a, b) => Number(a.orden) - Number(b.orden),
    );
    const etapas: EtapaRecorridoDto[] = pasosDef.map((paso, idx) => {
      const areaMeta =
        (paso.areaId ? areasPorId.get(paso.areaId) : undefined) ??
        (paso.areaCodigo ? areasPorCodigo.get(paso.areaCodigo.toUpperCase()) : undefined);
      const info = tituloAmigablePaso(paso);
      const esPrimero = idx === 0;
      const tieneRadicacion = esPrimero;
      const estadoVisual: EstadoEtapaRecorrido =
        resultadoDesfavorable && esPrimero
          ? 'DESFAVORABLE'
          : estadoActual === 'OBSERVADO' && esPrimero
            ? 'OBSERVADO'
            : esPrimero && movimientos.length === 0
              ? 'ACTUAL'
              : 'PREVISTA';

      return {
        orden: Number(paso.orden),
        clave: paso.nombre,
        titulo: info.titulo,
        descripcion: info.descripcion,
        unidadResponsableNombre: areaMeta?.nombre ?? null,
        unidadResponsableCodigo: areaMeta?.codigo ?? paso.areaCodigo ?? null,
        responsableAsignadoNombre:
          !paraPublico && asignacion && areaMeta && asignacion.id_area === areaMeta.area_id
            ? asignacion.responsable_nombre
            : null,
        estadoVisual,
        evidenciaPersistida: tieneRadicacion && movimientos.length > 0,
        fechaEvidencia: tieneRadicacion ? base.fecha_radicacion.toISOString() : null,
        eventoRelacionado: tieneRadicacion ? 'RADICACION' : null,
        esPasoResolutivo: Boolean(paso.esResolutivo),
        esPasoFinal: Boolean(paso.esFinal),
      };
    });

    return {
      modo: 'RUTA_PREVISTA_SIN_INICIO',
      fuenteDefinicion: definicionPrevista.wf_codigo,
      procedimientoNombre: base.procedimiento_nombre,
      estadoActualExpediente: estadoActual,
      resultadoDesfavorable,
      motivoResultadoDesfavorable: motivoDesfavorable,
      pasoActual: 1,
      totalPasosDefinidos: etapas.length,
      totalEtapasCompletadas: 0,
      rutaPrevistaDistintaDeHistorial: true,
      etapas,
      historialEjecutadoResumen,
    };
  }

  // ---------------------------------------------------------------------------
  // MODO 3: HISTORIAL_MOVIMIENTOS_RUTADOC (sin definición WF, pero con movimientos reales)
  // ---------------------------------------------------------------------------
  if (movimientos.length > 0) {
    const etapas: EtapaRecorridoDto[] = [
      {
        orden: 1,
        clave: 'RADICACION_INICIAL',
        titulo: 'Radicación del Expediente',
        descripcion: 'Ingreso oficial registrado en SIGD.',
        unidadResponsableNombre: 'Mesa de Partes',
        unidadResponsableCodigo: 'MP',
        responsableAsignadoNombre: null,
        estadoVisual: 'COMPLETADO',
        evidenciaPersistida: true,
        fechaEvidencia: base.fecha_radicacion.toISOString(),
        eventoRelacionado: 'RADICACION',
        esPasoResolutivo: false,
        esPasoFinal: false,
      },
      ...movimientos.map((m, idx) => {
        const esUltimo = idx === movimientos.length - 1;
        const meta = TITULOS_EVENTO_RUTADOC[m.evento] ?? {
          titulo: m.evento.replace(/_/g, ' '),
          descripcion: `Estado alcanzado: ${m.estado_nuevo}.`,
        };
        const desfMov = detectarDesfavorableEnMovimiento(m.evento, m.datos).desfavorable;
        const esFinalCerrado = ['RESUELTO', 'ARCHIVADO'].includes(estadoActual);
        const estadoVisual: EstadoEtapaRecorrido =
          desfMov || (esUltimo && resultadoDesfavorable)
            ? 'DESFAVORABLE'
            : esUltimo && estadoActual === 'OBSERVADO'
              ? 'OBSERVADO'
              : esUltimo && !esFinalCerrado
                ? 'ACTUAL'
                : 'COMPLETADO';

        return {
          orden: idx + 2,
          clave: `${m.evento}_${m.secuencia}`,
          titulo: meta.titulo,
          descripcion: meta.descripcion,
          unidadResponsableNombre: m.area_destino_nombre ?? base.area_actual_nombre ?? null,
          unidadResponsableCodigo: m.area_destino_codigo ?? base.area_actual_codigo ?? null,
          responsableAsignadoNombre: !paraPublico ? m.responsable_nombre : null,
          estadoVisual,
          evidenciaPersistida: true,
          fechaEvidencia: m.fecha_hora.toISOString(),
          eventoRelacionado: m.evento,
          esPasoResolutivo: m.evento === 'FIRMA' || m.estado_nuevo === 'RESUELTO',
          esPasoFinal: m.estado_nuevo === 'ARCHIVADO' || m.estado_nuevo === 'RESUELTO',
        };
      }),
    ];

    return {
      modo: 'HISTORIAL_MOVIMIENTOS_RUTADOC',
      fuenteDefinicion: null,
      procedimientoNombre: base.procedimiento_nombre,
      estadoActualExpediente: estadoActual,
      resultadoDesfavorable,
      motivoResultadoDesfavorable: motivoDesfavorable,
      pasoActual: etapas.length,
      totalPasosDefinidos: etapas.length,
      totalEtapasCompletadas: etapas.filter((e) => e.estadoVisual === 'COMPLETADO').length,
      rutaPrevistaDistintaDeHistorial: false,
      etapas,
      historialEjecutadoResumen,
    };
  }

  // ---------------------------------------------------------------------------
  // MODO 4: ESTADO_INICIAL_SIN_MOVIMIENTOS (ej. expediente sin workflow ni movimientos)
  // Muestra únicamente el estado inicial/actual persistido sin fabricar 6 etapas.
  // ---------------------------------------------------------------------------
  const estadoInicialVisual: EstadoEtapaRecorrido = resultadoDesfavorable
    ? 'DESFAVORABLE'
    : estadoActual === 'OBSERVADO'
      ? 'OBSERVADO'
      : ['RESUELTO', 'ARCHIVADO'].includes(estadoActual)
        ? 'COMPLETADO'
        : 'ACTUAL';

  return {
    modo: 'ESTADO_INICIAL_SIN_MOVIMIENTOS',
    fuenteDefinicion: null,
    procedimientoNombre: base.procedimiento_nombre,
    estadoActualExpediente: estadoActual,
    resultadoDesfavorable,
    motivoResultadoDesfavorable: motivoDesfavorable,
    pasoActual: 1,
    totalPasosDefinidos: 1,
    totalEtapasCompletadas: estadoInicialVisual === 'COMPLETADO' ? 1 : 0,
    rutaPrevistaDistintaDeHistorial: false,
    etapas: [
      {
        orden: 1,
        clave: `ESTADO_${estadoActual}`,
        titulo: `Situación actual registrada: ${estadoActual.replace(/_/g, ' ')}`,
        descripcion:
          'Expediente radicado sin movimientos adicionales ni circuito predefinido activo en RutaDoc.',
        unidadResponsableNombre: base.area_actual_nombre ?? 'Por definir en recepción',
        unidadResponsableCodigo: base.area_actual_codigo ?? null,
        responsableAsignadoNombre:
          !paraPublico && asignacion ? asignacion.responsable_nombre : null,
        estadoVisual: estadoInicialVisual,
        evidenciaPersistida: true,
        fechaEvidencia: base.fecha_radicacion.toISOString(),
        eventoRelacionado: 'RADICACION',
        esPasoResolutivo: false,
        esPasoFinal: ['RESUELTO', 'ARCHIVADO'].includes(estadoActual) || resultadoDesfavorable,
      },
    ],
    historialEjecutadoResumen: [],
  };
}
