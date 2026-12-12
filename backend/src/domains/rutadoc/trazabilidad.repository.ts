import type { Pool } from 'pg';
import type {
  RepositorioTrazabilidadRutaDoc,
  ResumenTrazabilidadExpediente,
  TipoActuacionTrazabilidad,
} from './trazabilidad.types.js';

interface FilaActuacion {
  movimiento_id: string;
  id_movimiento?: string;
  secuencia: string;
  fecha_hora: Date;
  estado_anterior: string;
  evento: string;
  estado_nuevo: string;
  usuario_operador_id: string;
  usuario_operador_nombre?: string | null;
  area_anterior_id: string | null;
  area_destino_id: string | null;
  remitente: string | null;
  destinatario: string | null;
  proveido: unknown | null;
  datos_asociados: Record<string, unknown>;
  tipo_actuacion: TipoActuacionTrazabilidad;
  origen?: string;
  unidad_organica?: string | null;
  rol?: string | null;
}

export class RepositorioPostgresTrazabilidadRutaDoc implements RepositorioTrazabilidadRutaDoc {
  constructor(private readonly pool: Pool) {}

  async existeExpediente(idExpediente: string): Promise<boolean> {
    const r = await this.pool.query<{ existe: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1::uuid) AS existe', [idExpediente]);
    return r.rows[0].existe;
  }

  async obtenerResumen(idExpediente: string): Promise<ResumenTrazabilidadExpediente | null> {
    try {
      const r = await this.pool.query<{
        expediente_id: string;
        cut: string;
        procedimiento_codigo: string | null;
        procedimiento_nombre: string | null;
        estado_documentario: string | null;
        area_actual_nombre: string | null;
        orden_codigo: string | null;
        estado_pago_hab: string | null;
        pago_verificado: boolean | null;
        recibo_numero: string | null;
        recibo_referencia: string | null;
        tarifa_importe: string | null;
        ultimo_evento: string | null;
        ultima_recepcion_en: Date | string | null;
        area_destino_derivacion: string | null;
      }>(
        `SELECT e.expediente_id::text,
                e.codigo_expediente AS cut,
                COALESCE(t.codigo, 'TUPA') AS procedimiento_codigo,
                COALESCE(t.denominacion, doc_e.asunto, 'Trámite Institucional') AS procedimiento_nombre,
                COALESCE(eae.estado_nuevo, e.estado, 'No registrado') AS estado_documentario,
                COALESCE(a_act.nombre, 'No registrado') AS area_actual_nombre,
                op.codigo AS orden_codigo,
                eh.estado_pago AS estado_pago_hab,
                EXISTS (
                  SELECT 1 FROM sigd_tes.pago p
                  WHERE p.orden_id = op.id AND p.estado = 'VERIFICADO'
                ) AS pago_verificado,
                (
                  SELECT p.numero_recibo::text
                  FROM sigd_tes.pago p
                  WHERE p.orden_id = op.id AND p.estado = 'VERIFICADO'
                  ORDER BY p.fecha_operacion DESC LIMIT 1
                ) AS recibo_numero,
                (
                  SELECT p.referencia
                  FROM sigd_tes.pago p
                  WHERE p.orden_id = op.id AND p.estado = 'VERIFICADO'
                  ORDER BY p.fecha_operacion DESC LIMIT 1
                ) AS recibo_referencia,
                (
                  SELECT f.importe::numeric(14,2)::text
                  FROM sigd_tes.tarifa f
                  WHERE f.tipo_tramite_id = doc_e.tipo_tramite_id
                    AND f.estado = 'VALIDADA'
                  ORDER BY f.creado_en DESC LIMIT 1
                ) AS tarifa_importe,
                (
                  SELECT mt.evento
                  FROM sigd_rut.movimiento_tramite mt
                  WHERE mt.expediente_id = e.expediente_id
                  ORDER BY mt.secuencia DESC, mt.fecha_hora DESC LIMIT 1
                ) AS ultimo_evento,
                (
                  SELECT mt.fecha_hora
                  FROM sigd_rut.movimiento_tramite mt
                  WHERE mt.expediente_id = e.expediente_id
                    AND (mt.evento = 'RECEPCION' OR mt.estado_nuevo = 'RECEPCIONADO')
                  ORDER BY mt.secuencia DESC, mt.fecha_hora DESC LIMIT 1
                ) AS ultima_recepcion_en,
                (
                  SELECT a_dest.nombre
                  FROM sigd_rut.movimiento_tramite mt
                  LEFT JOIN sigd_org.area a_dest ON a_dest.area_id::text = COALESCE(NULLIF(mt.datos->>'areaDestinoId', ''), NULLIF(mt.datos->>'areaId', ''))
                  WHERE mt.expediente_id = e.expediente_id
                  ORDER BY mt.secuencia DESC, mt.fecha_hora DESC LIMIT 1
                ) AS area_destino_derivacion
           FROM sigd_tra.expediente e
           LEFT JOIN sigd_doc.expediente doc_e ON doc_e.expediente_id = e.expediente_id
           LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = doc_e.tipo_tramite_id
           LEFT JOIN sigd_rut.estado_actual_expediente eae ON eae.expediente_id = e.expediente_id
           LEFT JOIN sigd_org.area a_act ON a_act.area_id::text = NULLIF(eae.area_actual_id, '')
           LEFT JOIN sigd_tra.expediente_habilitacion eh ON eh.expediente_id = e.expediente_id
           LEFT JOIN sigd_tes.orden_pago op ON (
             op.id = eh.orden_id
             OR op.clave_solicitud = e.expediente_id
             OR EXISTS (SELECT 1 FROM sigd_tes.aplicacion_pago ap WHERE ap.orden_id = op.id AND ap.expediente_id = e.expediente_id)
           )
          WHERE e.expediente_id = $1::uuid
          ORDER BY op.creado_en DESC NULLS LAST
          LIMIT 1`,
        [idExpediente],
      );
      const row = r.rows[0];
      if (!row) return null;

      let estadoEconomico: ResumenTrazabilidadExpediente['estadoEconomico'] = 'NO_REGISTRADO';
      let detalleEstadoEconomico = 'No registrado';
      if (row.pago_verificado || row.estado_pago_hab === 'PAGADO' || row.recibo_numero) {
        estadoEconomico = 'PAGADO';
        detalleEstadoEconomico = `Pago verificado en Tesorería${row.recibo_numero ? ` (Recibo N.º ${row.recibo_numero})` : ''}. La confirmación económica no traslada custodia física a Tesorería.`;
      } else if (row.orden_codigo || (row.tarifa_importe !== null && Number(row.tarifa_importe) > 0)) {
        estadoEconomico = 'PENDIENTE_PAGO';
        detalleEstadoEconomico = 'Pendiente de pago en caja de Tesorería.';
      } else if (row.tarifa_importe !== null && Number(row.tarifa_importe) === 0) {
        estadoEconomico = 'GRATUITO';
        detalleEstadoEconomico = 'Procedimiento gratuito conforme al TUPA.';
      }

      const derivadoPendiente =
        (row.estado_documentario ?? '').toUpperCase() === 'DERIVADO'
        || (row.ultimo_evento ?? '').toUpperCase() === 'DERIVACION';

      return {
        expedienteId: row.expediente_id,
        cut: row.cut,
        procedimientoCodigo: row.procedimiento_codigo ?? 'TUPA',
        procedimientoNombre: row.procedimiento_nombre ?? 'No registrado',
        estadoDocumentario: row.estado_documentario ?? 'No registrado',
        estadoEconomico,
        detalleEstadoEconomico,
        ordenPagoCodigo: row.orden_codigo ?? null,
        reciboNumero: row.recibo_numero ?? null,
        reciboReferencia: row.recibo_referencia ?? null,
        tieneComprobante: Boolean(row.recibo_numero || row.pago_verificado),
        areaActualConfirmada: row.area_actual_nombre ?? 'No registrado',
        derivadoPendienteRecepcion: derivadoPendiente,
        areaDestinoPendienteRecepcion: derivadoPendiente ? (row.area_destino_derivacion ?? row.area_actual_nombre ?? null) : null,
        fechaUltimaRecepcionConfirmada: row.ultima_recepcion_en
          ? new Date(row.ultima_recepcion_en).toISOString()
          : null,
      };
    } catch {
      return null;
    }
  }

  async listar(idExpediente: string) {
    const r = await this.pool.query<FilaActuacion>(`
      WITH raw_hitos AS (
        -- 1. Radicación Ciudadana / Asiento Registral
        SELECT 
          ar.id_asiento::uuid AS id_movimiento,
          ar.fecha_ingreso AS fecha_hora,
          'INICIO'::text AS estado_anterior,
          'RADICACION_ASIENTO_REGISTRAL'::text AS evento,
          'REGISTRADO'::text AS estado_nuevo,
          COALESCE(e.solicitante_id::text, 'CIUDADANO') AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), ''),
            NULLIF(TRIM(pj.razon_social), ''),
            CASE WHEN COALESCE(e.dni_solicitante, '') <> '' THEN 'Solicitante (Doc. ' || e.dni_solicitante || ')' ELSE 'Solicitante registrado' END
          ) AS usuario_operador_nombre,
          e.area_destino_id::text AS area_destino_id,
          COALESCE(
            NULLIF(TRIM(pn.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), ''),
            NULLIF(TRIM(pj.razon_social), ''),
            e.dni_solicitante
          ) AS remitente,
          COALESCE(a_ar.nombre, 'Mesa de Partes') AS destinatario,
          to_jsonb(ar.asunto) AS proveido,
          jsonb_build_object(
            'cut', e.codigo_expediente,
            'numeroRegistro', ar.numero_registro,
            'canalIngreso', ar.canal_ingreso,
            'dniSolicitante', e.dni_solicitante,
            'asunto', ar.asunto
          ) AS datos,
          'REGISTRAL'::text AS tipo_actuacion,
          'TRAMICORE'::text AS origen,
          COALESCE(a_ar.nombre, 'Mesa de Partes') AS unidad_organica,
          NULL::text AS rol,
          1 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_tra.asiento_registro ar
        JOIN sigd_tra.expediente e ON e.expediente_id = ar.expediente_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
        LEFT JOIN sigd_org.area a_ar ON a_ar.area_id = e.area_destino_id
        WHERE e.expediente_id = $1::uuid

        UNION ALL

        -- 2. Orden de Pago (si existe en Tesorería)
        SELECT
          op.id::uuid AS id_movimiento,
          op.creado_en AS fecha_hora,
          'REGISTRADO'::text AS estado_anterior,
          'ORDEN_PAGO_GENERADA'::text AS evento,
          'PENDIENTE_PAGO'::text AS estado_nuevo,
          op.persona_id::text AS usuario_operador_id,
          'Sistema de Tesorería'::text AS usuario_operador_nombre,
          NULL::text AS area_destino_id,
          'Tesorería'::text AS remitente,
          COALESCE(
            NULLIF(TRIM(pn.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), ''),
            NULLIF(TRIM(pj.razon_social), ''),
            'Administrado'
          ) AS destinatario,
          to_jsonb('Emisión de orden de pago por tasa de tramitación TUPA'::text) AS proveido,
          jsonb_build_object(
            'ordenCodigo', op.codigo,
            'concepto', op.concepto,
            'importe', op.importe,
            'moneda', op.moneda
          ) AS datos,
          'FINANCIERO'::text AS tipo_actuacion,
          'TESORERIA'::text AS origen,
          'Unidad de Tesorería'::text AS unidad_organica,
          NULL::text AS rol,
          2 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_tra.expediente_habilitacion eh
        JOIN sigd_tes.orden_pago op ON op.id = eh.orden_id
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = op.persona_id
        LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = op.persona_id
        WHERE eh.expediente_id = $1::uuid AND eh.orden_id IS NOT NULL

        UNION ALL

        -- 3. Confirmación de Pago en Caja
        SELECT
          COALESCE(p.id, eh.pago_id, eh.expediente_id) AS id_movimiento,
          COALESCE(p.fecha_operacion, eh.fecha_confirmacion_pago, eh.creado_en) AS fecha_hora,
          'PENDIENTE_PAGO'::text AS estado_anterior,
          'PAGO_CONFIRMADO'::text AS evento,
          'REGISTRADO'::text AS estado_nuevo,
          COALESCE(p.registrado_por::text, 'SISTEMA_TESORERIA') AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn_reg.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_reg.nombres, '') || ' ' || COALESCE(pn_reg.apellidos, '')), ''),
            CASE WHEN cu_reg.usuario IS NOT NULL THEN 'Operador ' || cu_reg.usuario ELSE 'Operador de Caja (Tesorería)' END
          ) AS usuario_operador_nombre,
          NULL::text AS area_destino_id,
          'Tesorería (caja de recaudo)'::text AS remitente,
          'Habilitación económica del trámite (sin traslado de custodia física)'::text AS destinatario,
          to_jsonb(COALESCE('Recibo N.º ' || p.numero_recibo || ' (sin traslado de custodia a Tesorería)', 'Confirmación económica en Tesorería')) AS proveido,
          jsonb_build_object(
            'numeroRecibo', p.numero_recibo,
            'medioPago', p.medio,
            'importeAplicado', p.importe_aplicado,
            'estadoPago', eh.estado_pago
          ) AS datos,
          'FINANCIERO'::text AS tipo_actuacion,
          'TESORERIA'::text AS origen,
          'Unidad de Tesorería'::text AS unidad_organica,
          NULL::text AS rol,
          3 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_tra.expediente_habilitacion eh
        LEFT JOIN sigd_tes.pago p ON p.id = eh.pago_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_reg ON cu_reg.id_usuario = p.registrado_por
        LEFT JOIN sigd_auth.persona_natural pn_reg ON pn_reg.id_persona = cu_reg.id_persona
        WHERE eh.expediente_id = $1::uuid AND (eh.fecha_confirmacion_pago IS NOT NULL OR p.id IS NOT NULL)

        UNION ALL

        -- 4. Habilitación Formal del Expediente (Cómputo Art. 143 LPAG en instante real de habilitación)
        SELECT
          md5(eh.expediente_id::text || '-habilitacion')::uuid AS id_movimiento,
          COALESCE(p_hab.fecha_operacion, eh.fecha_confirmacion_pago, eh.actualizado_en, eh.fecha_habilitacion::timestamp with time zone) AS fecha_hora,
          'REGISTRADO'::text AS estado_anterior,
          'EXPEDIENTE_HABILITADO'::text AS evento,
          'HABILITADO'::text AS estado_nuevo,
          'SISTEMA_TRAMICORE'::text AS usuario_operador_id,
          'Motor de Habilitación (TramiCore)'::text AS usuario_operador_nombre,
          NULL::text AS area_destino_id,
          'Tesorería / TramiCore'::text AS remitente,
          'Mesa de Partes'::text AS destinatario,
          to_jsonb(
            'Habilitación formal registrada para fecha ' ||
            to_char(eh.fecha_habilitacion, 'YYYY-MM-DD') ||
            CASE WHEN eh.fecha_confirmacion_pago IS NOT NULL THEN ' tras verificación de pago en Tesorería' ELSE ' (cómputo de plazo legal)' END
          ) AS proveido,
          jsonb_build_object(
            'fechaInicioComputo', eh.fecha_inicio_computo,
            'fechaHabilitacion', eh.fecha_habilitacion,
            'diasHabilesRegla', eh.dias_habiles_regla,
            'habilitado', eh.habilitado
          ) AS datos,
          'HABILITACION'::text AS tipo_actuacion,
          'TRAMICORE'::text AS origen,
          'Mesa de Partes'::text AS unidad_organica,
          NULL::text AS rol,
          4 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_tra.expediente_habilitacion eh
        LEFT JOIN sigd_tes.pago p_hab ON p_hab.id = eh.pago_id
        WHERE eh.expediente_id = $1::uuid AND eh.habilitado = TRUE

        UNION ALL

        -- 5. Movimientos FSM RutaDoc (Mesa de Partes, Calificación, Derivación, Revisión, Atención, Firma)
        SELECT 
          mt.id_movimiento::uuid,
          mt.fecha_hora,
          mt.estado_anterior::text,
          mt.evento::text,
          mt.estado_nuevo::text,
          mt.usuario_operador_id::text,
          COALESCE(
            NULLIF(TRIM(pn_op.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_op.nombres, '') || ' ' || COALESCE(pn_op.apellidos, '')), ''),
            CASE WHEN cu_op.usuario IS NOT NULL THEN 'Cuenta ' || cu_op.usuario ELSE 'Operador histórico #' || mt.usuario_operador_id::text END
          ) AS usuario_operador_nombre,
          mt.datos->>'areaId' AS area_destino_id,
          COALESCE(NULLIF(mt.datos->>'remitente', ''), a_ori.nombre) AS remitente,
          COALESCE(NULLIF(mt.datos->>'destinatario', ''), a_des.nombre) AS destinatario,
          CASE
            WHEN r_res.numero_resolucion IS NOT NULL
              AND r_res.numero_borrador IS NOT NULL
              AND r_res.numero_resolucion <> r_res.numero_borrador
              AND mt.datos->'proveido' IS NOT NULL
              AND (mt.datos->'proveido')::text LIKE '%' || r_res.numero_borrador || '%'
            THEN replace((mt.datos->'proveido')::text, r_res.numero_borrador, r_res.numero_resolucion)::jsonb
            ELSE mt.datos->'proveido'
          END AS proveido,
          CASE
            WHEN r_res.numero_resolucion IS NOT NULL
              AND r_res.numero_borrador IS NOT NULL
              AND r_res.numero_resolucion <> r_res.numero_borrador
              AND mt.datos::text LIKE '%' || r_res.numero_borrador || '%'
            THEN replace(mt.datos::text, r_res.numero_borrador, r_res.numero_resolucion)::jsonb
            ELSE mt.datos
          END AS datos,
          'NORMAL'::text AS tipo_actuacion,
          'RUTADOC'::text AS origen,
          COALESCE(a.nombre, a_des.nombre, NULLIF(mt.datos->>'unidadOrganica', '')) AS unidad_organica,
          NULLIF(TRIM(mt.datos->>'rol'), '') AS rol,
          10 AS orden_causal,
          mt.secuencia::bigint AS seq_fsm
        FROM sigd_rut.movimiento_tramite mt
        LEFT JOIN sigd_org.area a ON a.area_id::text = mt.datos->>'areaId'
        LEFT JOIN sigd_org.area a_ori ON a_ori.area_id::text = mt.datos->>'areaOrigenId'
        LEFT JOIN sigd_org.area a_des ON a_des.area_id::text = COALESCE(NULLIF(mt.datos->>'areaDestinoId', ''), NULLIF(mt.datos->>'areaId', ''))
        LEFT JOIN LATERAL (
          SELECT r2.numero_borrador, r2.numero_resolucion
            FROM sigd_doc.resolucion r2
           WHERE r2.expediente_id = mt.expediente_id
             AND r2.numero_resolucion IS NOT NULL
             AND r2.numero_borrador IS NOT NULL
             AND r2.numero_resolucion <> r2.numero_borrador
           ORDER BY r2.creado_en DESC
           LIMIT 1
        ) r_res ON TRUE
        LEFT JOIN sigd_auth.operador_identidad oi ON oi.operador_id = mt.usuario_operador_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_op ON cu_op.id_usuario = COALESCE(
          CASE
            WHEN (mt.datos->>'usuarioActorUuid') ~ '^[0-9a-fA-F-]{36}$' THEN (mt.datos->>'usuarioActorUuid')::uuid
            WHEN (mt.datos->>'observadorId') ~ '^[0-9a-fA-F-]{36}$' THEN (mt.datos->>'observadorId')::uuid
            ELSE NULL
          END,
          oi.id_usuario
        )
        LEFT JOIN sigd_auth.persona_natural pn_op ON pn_op.id_persona = cu_op.id_persona
        WHERE mt.expediente_id = $1::uuid
          AND NOT (mt.evento = 'CIERRE' AND EXISTS (SELECT 1 FROM sigd_rut.expediente_cierre_historial ech WHERE ech.expediente_id = mt.expediente_id))

        UNION ALL

        -- 5. Movimientos Compensatorios (si existen)
        SELECT
          mc.id_movimiento::uuid,
          mc.fecha_hora,
          mc.estado_anterior::text,
          mc.evento::text,
          mc.estado_nuevo::text,
          mc.usuario_operador_id::text,
          COALESCE(
            NULLIF(TRIM(pn_mc.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_mc.nombres, '') || ' ' || COALESCE(pn_mc.apellidos, '')), ''),
            CASE WHEN cu_mc.usuario IS NOT NULL THEN 'Cuenta ' || cu_mc.usuario ELSE 'Operador histórico #' || mc.usuario_operador_id::text END
          ) AS usuario_operador_nombre,
          mc.datos->>'areaId' AS area_destino_id,
          COALESCE(NULLIF(mc.datos->>'remitente', ''), a_mc_ori.nombre) AS remitente,
          COALESCE(NULLIF(mc.datos->>'destinatario', ''), a_mc_des.nombre) AS destinatario,
          mc.datos->'proveido' AS proveido,
          mc.datos,
          'COMPENSATORIA'::text AS tipo_actuacion,
          'RUTADOC'::text AS origen,
          COALESCE(a_mc.nombre, a_mc_des.nombre, 'Administración Central') AS unidad_organica,
          NULLIF(TRIM(mc.datos->>'rol'), '') AS rol,
          11 AS orden_causal,
          mc.secuencia::bigint AS seq_fsm
        FROM sigd_rut.movimiento_compensatorio mc
        LEFT JOIN sigd_org.area a_mc ON a_mc.area_id::text = mc.datos->>'areaId'
        LEFT JOIN sigd_org.area a_mc_ori ON a_mc_ori.area_id::text = mc.datos->>'areaOrigenId'
        LEFT JOIN sigd_org.area a_mc_des ON a_mc_des.area_id::text = COALESCE(NULLIF(mc.datos->>'areaDestinoId', ''), NULLIF(mc.datos->>'areaId', ''))
        LEFT JOIN sigd_auth.operador_identidad oi_mc ON oi_mc.operador_id = mc.usuario_operador_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_mc ON cu_mc.id_usuario = oi_mc.id_usuario
        LEFT JOIN sigd_auth.persona_natural pn_mc ON pn_mc.id_persona = cu_mc.id_persona
        WHERE mc.expediente_id = $1::uuid

        UNION ALL

        -- 6. Asignación de Evaluador Docente
        SELECT
          ee.id_asignacion::uuid AS id_movimiento,
          ee.asignado_en AS fecha_hora,
          'EN_REVISION'::text AS estado_anterior,
          'ASIGNACION_EVALUADOR_DOCENTE'::text AS evento,
          'EN_EVALUACION'::text AS estado_nuevo,
          ee.asignado_por::text AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn_asig.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_asig.nombres, '') || ' ' || COALESCE(pn_asig.apellidos, '')), ''),
            CASE WHEN cu_asig.usuario IS NOT NULL THEN 'Cuenta ' || cu_asig.usuario ELSE 'Operador asignador' END
          ) AS usuario_operador_nombre,
          ee.area_id::text AS area_destino_id,
          COALESCE(a_ee.nombre, 'Unidad Académica') AS remitente,
          COALESCE(
            NULLIF(TRIM(pn_doc.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_doc.nombres, '') || ' ' || COALESCE(pn_doc.apellidos, '')), ''),
            CASE WHEN cu_doc.usuario IS NOT NULL THEN 'Docente (' || cu_doc.usuario || ')' ELSE 'Docente Evaluador asignado' END
          ) AS destinatario,
          to_jsonb(ee.motivo_asignacion) AS proveido,
          jsonb_build_object(
            'docenteId', ee.id_usuario_docente,
            'docenteNombre', COALESCE(NULLIF(TRIM(pn_doc.nombre_completo), ''), cu_doc.usuario),
            'esReasignacion', ee.es_reasignacion,
            'estadoEvaluacion', ee.estado_evaluacion
          ) AS datos,
          'EVALUACION_ACADEMICA'::text AS tipo_actuacion,
          'RUTADOC'::text AS origen,
          COALESCE(a_ee.nombre, 'Unidad Académica') AS unidad_organica,
          NULL::text AS rol,
          15 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_rut.expediente_evaluador ee
        LEFT JOIN sigd_org.area a_ee ON a_ee.area_id = ee.area_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_asig ON cu_asig.id_usuario = ee.asignado_por
        LEFT JOIN sigd_auth.persona_natural pn_asig ON pn_asig.id_persona = cu_asig.id_persona
        LEFT JOIN sigd_auth.cuenta_usuario cu_doc ON cu_doc.id_usuario = ee.id_usuario_docente
        LEFT JOIN sigd_auth.persona_natural pn_doc ON pn_doc.id_persona = cu_doc.id_persona
        WHERE ee.expediente_id = $1::uuid

        UNION ALL

        -- 7. Proyecto de Resolución (Borrador elaborado)
        SELECT
          r.resolucion_id::uuid AS id_movimiento,
          r.creado_en AS fecha_hora,
          'ATENDIDO'::text AS estado_anterior,
          'PROYECTO_RESOLUCION_ELABORADO'::text AS evento,
          r.estado::text AS estado_nuevo,
          COALESCE(r.proyectado_por::text, 'SECRETARIA_GENERAL') AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn_proy.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_proy.nombres, '') || ' ' || COALESCE(pn_proy.apellidos, '')), ''),
            CASE WHEN cu_proy.usuario IS NOT NULL THEN 'Cuenta ' || cu_proy.usuario ELSE 'Secretaría Académica' END
          ) AS usuario_operador_nombre,
          NULL::text AS area_destino_id,
          'Secretaría Académica'::text AS remitente,
          'Dirección General'::text AS destinatario,
          to_jsonb(r.asunto) AS proveido,
          jsonb_build_object(
            'numeroBorrador', COALESCE(NULLIF(r.numero_resolucion, ''), r.numero_borrador),
            'numeroResolucion', r.numero_resolucion,
            'tipoResolucion', r.tipo_resolucion,
            'asunto', r.asunto
          ) AS datos,
          'PROYECCION_RESOLUTIVA'::text AS tipo_actuacion,
          'DOCUCORE'::text AS origen,
          'Secretaría Académica'::text AS unidad_organica,
          NULL::text AS rol,
          18 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_doc.resolucion r
        LEFT JOIN sigd_auth.cuenta_usuario cu_proy ON cu_proy.id_usuario = r.proyectado_por
        LEFT JOIN sigd_auth.persona_natural pn_proy ON pn_proy.id_persona = cu_proy.id_persona
        WHERE r.expediente_id = $1::uuid

        UNION ALL

        -- 9. Depósito de Notificación en Casilla Electrónica
        SELECT
          nc.id::uuid AS id_movimiento,
          nc.fecha_deposito AS fecha_hora,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'OBSERVADO' ELSE 'RESUELTO' END AS estado_anterior,
          'NOTIFICACION_DEPOSITADA_CASILLA'::text AS evento,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'OBSERVADO' ELSE 'RESUELTO' END AS estado_nuevo,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'SECRETARIA_ACADEMICA' ELSE 'DIRECCION_GENERAL' END AS usuario_operador_id,
          'Notificador Institucional (Casilla Electrónica)'::text AS usuario_operador_nombre,
          NULL::text AS area_destino_id,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'Área Notificadora' ELSE 'Dirección General' END AS remitente,
          nc.correo_destinatario AS destinatario,
          to_jsonb(
            CASE
              WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%'
                THEN 'Depósito de notificación de observación en Casilla Electrónica'::text
              ELSE 'Depósito de acto resolutivo en Casilla Electrónica Ciudadana'::text
            END
          ) AS proveido,
          jsonb_build_object(
            'tipoActo', nc.tipo_acto,
            'numeroDocumento', nc.numero_documento,
            'fechaDeposito', nc.fecha_deposito
          ) AS datos,
          'NOTIFICACION'::text AS tipo_actuacion,
          'CASILLA_ELECTRONICA'::text AS origen,
          'Casilla Electrónica'::text AS unidad_organica,
          NULL::text AS rol,
          20 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_auth.notificacion_casilla nc
        JOIN sigd_tra.expediente exp ON exp.codigo_expediente = nc.cut
        WHERE exp.expediente_id = $1::uuid AND nc.fecha_deposito IS NOT NULL

        UNION ALL

        -- 10. Acuse Digital en Casilla Electrónica
        SELECT
          md5(nc.id::text || '-acuse')::uuid AS id_movimiento,
          COALESCE(nc.acuse_sellado_tiempo, nc.fecha_lectura) AS fecha_hora,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'OBSERVADO' ELSE 'RESUELTO' END AS estado_anterior,
          'ACUSE_DIGITAL_GENERADO'::text AS evento,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'OBSERVADO' ELSE 'RESUELTO' END AS estado_nuevo,
          nc.usuario_id::text AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn_acuse.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_acuse.nombres, '') || ' ' || COALESCE(pn_acuse.apellidos, '')), ''),
            nc.correo_destinatario
          ) AS usuario_operador_nombre,
          NULL::text AS area_destino_id,
          CASE WHEN UPPER(COALESCE(nc.tipo_acto, '')) LIKE '%OBSERV%' THEN 'Área Notificadora' ELSE 'Dirección General' END AS remitente,
          nc.correo_destinatario AS destinatario,
          to_jsonb('Acuse Notificatorio Digital emitido por el administrado'::text) AS proveido,
          jsonb_build_object(
            'idAcuse', nc.id_acuse,
            'hashSha256', COALESCE(nc.acuse_hash_sha256, nc.hash_sha256),
            'tipoActo', nc.tipo_acto,
            'numeroDocumento', nc.numero_documento,
            'selladoTiempo', nc.acuse_sellado_tiempo
          ) AS datos,
          'ACUSE_DIGITAL'::text AS tipo_actuacion,
          'CASILLA_ELECTRONICA'::text AS origen,
          'Casilla Electrónica'::text AS unidad_organica,
          NULL::text AS rol,
          22 AS orden_causal,
          0::bigint AS seq_fsm
        FROM sigd_auth.notificacion_casilla nc
        JOIN sigd_tra.expediente exp ON exp.codigo_expediente = nc.cut
        LEFT JOIN sigd_auth.cuenta_usuario cu_acuse ON cu_acuse.id_usuario = nc.usuario_id
        LEFT JOIN sigd_auth.persona_natural pn_acuse ON pn_acuse.id_persona = cu_acuse.id_persona
        WHERE exp.expediente_id = $1::uuid
          AND (nc.id_acuse IS NOT NULL OR nc.fecha_lectura IS NOT NULL)

        UNION ALL

        -- 11. Cierre Formal del Procedimiento Administrativo (Deduplicado)
        SELECT
          ech.id_cierre::uuid AS id_movimiento,
          ech.fecha_hora AS fecha_hora,
          ech.estado_anterior::text AS estado_anterior,
          'CIERRE_ADMINISTRATIVO'::text AS evento,
          ech.estado_posterior::text AS estado_nuevo,
          ech.usuario_id::text AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn_cierre.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_cierre.nombres, '') || ' ' || COALESCE(pn_cierre.apellidos, '')), ''),
            CASE WHEN cu_cierre.usuario IS NOT NULL THEN 'Cuenta ' || cu_cierre.usuario ELSE 'Operador de Cierre' END
          ) AS usuario_operador_nombre,
          ech.unidad_area_id::text AS area_destino_id,
          COALESCE(a_cierre.nombre, 'Unidad de Cierre') AS remitente,
          'Archivo Central'::text AS destinatario,
          to_jsonb(ech.justificacion) AS proveido,
          jsonb_build_object(
            'tipoActuacion', ech.tipo_actuacion,
            'permisoUtilizado', ech.permiso_utilizado,
            'condiciones', ech.condiciones_verificadas
          ) AS datos,
          'CIERRE'::text AS tipo_actuacion,
          'RUTADOC'::text AS origen,
          COALESCE(a_cierre.nombre, 'Archivo Central') AS unidad_organica,
          NULL::text AS rol,
          25 AS orden_causal,
          0::bigint AS seq_fsm
        FROM (
          SELECT DISTINCT ON (expediente_id) *
          FROM sigd_rut.expediente_cierre_historial
          WHERE expediente_id = $1::uuid
          ORDER BY expediente_id, fecha_hora ASC
        ) ech
        LEFT JOIN sigd_org.area a_cierre ON a_cierre.area_id = ech.unidad_area_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_cierre ON cu_cierre.id_usuario = ech.usuario_id
        LEFT JOIN sigd_auth.persona_natural pn_cierre ON pn_cierre.id_persona = cu_cierre.id_persona

        UNION ALL

        -- 12. Custodia Física en Archivo Central (Deduplicada)
        SELECT
          ec.id_custodia::uuid AS id_movimiento,
          ec.desde AS fecha_hora,
          'ARCHIVADO'::text AS estado_anterior,
          'CUSTODIA_ARCHIVO_CENTRAL'::text AS evento,
          'EN_CUSTODIA'::text AS estado_nuevo,
          ec.custodio_usuario_id::text AS usuario_operador_id,
          COALESCE(
            NULLIF(TRIM(pn_cust.nombre_completo), ''),
            NULLIF(TRIM(COALESCE(pn_cust.nombres, '') || ' ' || COALESCE(pn_cust.apellidos, '')), ''),
            CASE WHEN cu_cust.usuario IS NOT NULL THEN 'Cuenta ' || cu_cust.usuario ELSE 'Custodio Archivo Central' END
          ) AS usuario_operador_nombre,
          ec.area_custodia_id::text AS area_destino_id,
          'Unidad Remitente'::text AS remitente,
          COALESCE(a_cust.nombre, 'Archivo Central') AS destinatario,
          to_jsonb(ec.motivo_custodia) AS proveido,
          jsonb_build_object(
            'ubicacionFisica', ec.ubicacion_fisica,
            'activo', ec.activo
          ) AS datos,
          'CUSTODIA'::text AS tipo_actuacion,
          'ARCHIVO_CENTRAL'::text AS origen,
          COALESCE(a_cust.nombre, 'Archivo Central') AS unidad_organica,
          NULL::text AS rol,
          30 AS orden_causal,
          0::bigint AS seq_fsm
        FROM (
          SELECT DISTINCT ON (expediente_id) *
          FROM sigd_rut.expediente_custodia
          WHERE expediente_id = $1::uuid AND activo = TRUE
          ORDER BY expediente_id, desde ASC
        ) ec
        LEFT JOIN sigd_org.area a_cust ON a_cust.area_id = ec.area_custodia_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_cust ON cu_cust.id_usuario = ec.custodio_usuario_id
        LEFT JOIN sigd_auth.persona_natural pn_cust ON pn_cust.id_persona = cu_cust.id_persona
      ), ordenado AS (
        SELECT 
          *,
          ROW_NUMBER() OVER (ORDER BY fecha_hora ASC, orden_causal ASC, COALESCE(seq_fsm, 0) ASC, id_movimiento ASC) AS secuencia_num,
          lag(area_destino_id) OVER (ORDER BY fecha_hora ASC, orden_causal ASC, COALESCE(seq_fsm, 0) ASC, id_movimiento ASC) AS area_anterior_id
        FROM raw_hitos
      )
      SELECT
        id_movimiento::text AS movimiento_id,
        secuencia_num::text AS secuencia,
        fecha_hora,
        estado_anterior,
        evento,
        estado_nuevo,
        usuario_operador_id,
        usuario_operador_nombre,
        area_anterior_id,
        area_destino_id,
        remitente,
        destinatario,
        proveido,
        datos AS datos_asociados,
        tipo_actuacion,
        origen,
        unidad_organica,
        rol
      FROM ordenado
      ORDER BY fecha_hora ASC, orden_causal ASC, COALESCE(seq_fsm, 0) ASC, id_movimiento ASC`, [idExpediente]);

    return r.rows
      .filter((fila) => Boolean(fila.movimiento_id || fila.id_movimiento))
      .map((fila) => ({
      movimientoId: (fila.movimiento_id || fila.id_movimiento) as string,
      secuencia: fila.secuencia,
      fechaHora: fila.fecha_hora ? (fila.fecha_hora instanceof Date ? fila.fecha_hora.toISOString() : new Date(fila.fecha_hora).toISOString()) : new Date().toISOString(),
      estadoAnterior: fila.estado_anterior,
      evento: fila.evento,
      estadoNuevo: fila.estado_nuevo,
      usuarioOperadorId: fila.usuario_operador_id,
      ...(fila.usuario_operador_nombre !== undefined ? { usuarioOperadorNombre: fila.usuario_operador_nombre } : {}),
      areaAnteriorId: fila.area_anterior_id,
      areaDestinoId: fila.area_destino_id,
      remitente: fila.remitente,
      destinatario: fila.destinatario,
      proveido: fila.proveido,
      datosAsociados: fila.datos_asociados,
      tipoActuacion: fila.tipo_actuacion,
      origen: fila.origen,
      unidadOrganica: fila.unidad_organica,
      rol: fila.rol,
    }));
  }
}
