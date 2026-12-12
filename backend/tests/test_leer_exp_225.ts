import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const cut = 'EXP-2026-000225';
  console.log('Probando query leerExpediente para:', cut);
  try {
    const res = await pool.query(`
      SELECT te.codigo_expediente AS cut,
              EXTRACT(YEAR FROM COALESCE(e.fecha_registro, te.fecha_radicacion))::integer AS anio_fiscal,
              COALESCE(
                estado_actual.estado_nuevo,
                (SELECT m.estado_nuevo FROM sigd_rut.movimiento_tramite m WHERE m.expediente_id = te.expediente_id ORDER BY m.secuencia DESC, m.fecha_hora DESC LIMIT 1),
                te.estado,
                'REGISTRADO'
              ) AS estado_tramite,
              COALESCE(tt.denominacion, 'Trámite General') AS tipo_tramite,
              COALESCE(a.asunto, e.asunto, 'Trámite Institucional') AS asunto,
              COALESCE(e.fecha_registro, a.fecha_ingreso, te.fecha_radicacion) AS fecha_envio_real,
              te.fecha_radicacion AS fecha_radicacion_legal,
              FALSE AS fuera_de_horario,
              COALESCE(a.canal_ingreso, 'MESA_VIRTUAL') AS canal_recepcion,
              COALESCE(f.total_folios, 0)::integer AS total_folios,
              COALESCE(td.nombre, td_te.nombre) AS tipo_documento,
              p.id_documento AS numero_documento,
              COALESCE(pn.nombres, pj.razon_social) AS nombres,
              pn.apellidos AS apellido_paterno,
              NULL::text AS apellido_materno,
              op.orden_id,
              op.orden_codigo,
              op.orden_importe,
              op.orden_moneda,
              op.orden_fecha,
              op.pago_verificado,
              op.estado_pago,
              tf.tarifa_importe
         FROM sigd_tra.expediente te
         LEFT JOIN sigd_doc.expediente e
           ON e.expediente_id = te.expediente_id
         LEFT JOIN sigd_rut.estado_actual_expediente estado_actual
           ON estado_actual.expediente_id = te.expediente_id
         LEFT JOIN sigd_doc.tipo_documento td_te
           ON td_te.tipo_documental_id = te.tipo_documental_id
         LEFT JOIN sigd_doc.expediente_tipo_tramite tt
                ON tt.expediente_id = e.expediente_id
         LEFT JOIN sigd_auth.persona p
                ON p.id_persona = COALESCE(te.solicitante_id, e.solicitante_id)
         LEFT JOIN sigd_auth.persona_natural pn
                ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj
                ON pj.id_persona = p.id_persona
         LEFT JOIN LATERAL (
              SELECT da.tipo_documental_id
                FROM sigd_doc.documento_adjunto da
               WHERE da.expediente_id = e.expediente_id
               ORDER BY da.creado_en, da.documento_adjunto_id
               LIMIT 1
         ) primer_documento ON TRUE
         LEFT JOIN sigd_doc.tipo_documento td
                ON td.tipo_documental_id = primer_documento.tipo_documental_id
         LEFT JOIN LATERAL (
              SELECT MAX(df.folio_fin) AS total_folios
                FROM sigd_tra.expediente_documento_folio df
               WHERE df.expediente_id = te.expediente_id
         ) f ON TRUE
         LEFT JOIN LATERAL (
              SELECT ar.canal_ingreso, ar.asunto, ar.fecha_ingreso
                FROM sigd_tra.asiento_registro ar
               WHERE ar.expediente_id = te.expediente_id
                 AND ar.anulado = FALSE
               ORDER BY ar.fecha_ingreso DESC, ar.numero_registro DESC
               LIMIT 1
         ) a ON TRUE
         LEFT JOIN LATERAL (
              SELECT
                o.id AS orden_id,
                o.codigo AS orden_codigo,
                o.importe::text AS orden_importe,
                o.moneda AS orden_moneda,
                o.creado_en AS orden_fecha,
                EXISTS(
                  SELECT 1 FROM sigd_tes.pago p
                  WHERE p.orden_id = o.id AND p.estado = 'VERIFICADO'
                    AND NOT EXISTS (SELECT 1 FROM sigd_tes.devolucion d WHERE d.pago_id = p.id AND d.estado <> 'RECHAZADA')
                ) AS pago_verificado,
                COALESCE(
                  (SELECT p.estado FROM sigd_tes.pago p WHERE p.orden_id = o.id ORDER BY p.creado_en DESC, p.id DESC LIMIT 1),
                  'PENDIENTE'
                ) AS estado_pago
              FROM sigd_tes.orden_pago o
              LEFT JOIN sigd_tes.aplicacion_pago ap ON ap.orden_id = o.id
              WHERE ap.expediente_id = te.expediente_id OR o.clave_solicitud = te.expediente_id
              ORDER BY o.creado_en DESC, o.id DESC
              LIMIT 1
         ) op ON TRUE
         LEFT JOIN LATERAL (
              SELECT f.importe::numeric(14,2) AS tarifa_importe
              FROM sigd_tes.tarifa f
              WHERE f.tipo_tramite_id = e.tipo_tramite_id
                AND f.estado = 'VALIDADA'
                AND f.vigente_desde <= (now() AT TIME ZONE 'America/Lima')::date
                AND (f.vigente_hasta IS NULL OR f.vigente_hasta >= (now() AT TIME ZONE 'America/Lima')::date)
              LIMIT 1
         ) tf ON TRUE
        WHERE te.codigo_expediente = $1
          AND te.estado <> 'ANULADO'
    `, [cut]);
    console.log('RESULTADO leerExpediente:');
    console.log(res.rows[0]);
  } catch (err) {
    console.error('ERROR en leerExpediente:', err);
  }
  await pool.end();
}

main().catch(console.error);
