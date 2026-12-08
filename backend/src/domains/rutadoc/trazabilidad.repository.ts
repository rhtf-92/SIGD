import type { Pool } from 'pg';
import type { EventoTrazabilidad, RepositorioTrazabilidadRutaDoc } from './trazabilidad.types.js';
import type { EstadoRutaDoc } from './rutadoc.fsm.js';

interface FilaActuacion {
  movimiento_id: string;
  codigo_expediente: string | null;
  secuencia: string;
  fecha_hora: Date;
  estado_anterior: EstadoRutaDoc;
  evento: string;
  estado_nuevo: EstadoRutaDoc;
  usuario_operador_id: string;
  usuario_responsable_nombre: string | null;
  area_anterior_id: string | null;
  area_anterior_nombre: string | null;
  area_anterior_codigo: string | null;
  area_destino_id: string | null;
  remitente: string | null;
  destinatario: string | null;
  proveido: unknown | null;
  datos_asociados: Record<string, unknown>;
  tipo_actuacion: 'NORMAL' | 'COMPENSATORIA';
  area_destino_nombre: string | null;
  area_destino_codigo: string | null;
  documento_relacionado: string | null;
  documento_interno_id?: string | null;
  documento_interno_tipo?: string | null;
  documento_interno_numero?: string | null;
  documento_interno_asunto?: string | null;
  documento_interno_estado?: string | null;
  documento_interno_estado_historico?: string | null;
  documento_interno_estado_actual?: string | null;
  documento_interno_version?: number | null;
  documento_interno_version_actual?: number | null;
  documento_interno_sha256?: string | null;
  documento_interno_area_codigo?: string | null;
  documento_interno_estado_revision_historico?: string | null;
  documento_interno_estado_revision_actual?: string | null;
  siguiente_evento: string | null;
}

interface FilaEventoOrigen {
  tipo:
    | 'RADICACION'
    | 'ORDEN_PAGO'
    | 'PAGO_CONFIRMADO'
    | 'NOTIFICACION'
    | 'DEVOLUCION_SOLICITADA'
    | 'DEVOLUCION_APROBADA'
    | 'DEVOLUCION_PROCESADA';
  id: string;
  fecha_hora: Date;
  codigo: string;
  monto: string | null;
  metodo_pago: string | null;
  payment_provider: string | null;
}

export class RepositorioPostgresTrazabilidadRutaDoc implements RepositorioTrazabilidadRutaDoc {
  constructor(private readonly pool: Pool) {}

  async existeExpediente(idExpediente: string): Promise<boolean> {
    const r = await this.pool.query<{ existe: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1::uuid) AS existe',
      [idExpediente],
    );
    return r.rows[0].existe;
  }

  async listarEventosOrigen(idExpediente: string): Promise<readonly EventoTrazabilidad[]> {
    const resultado = await this.pool.query<FilaEventoOrigen>(
      `
      WITH eventos AS (
      SELECT 'RADICACION'::text AS tipo, a.id_asiento::text AS id,
             a.fecha_ingreso AS fecha_hora, e.codigo_expediente::text AS codigo,
             NULL::text AS monto, NULL::text AS metodo_pago,
             NULL::text AS payment_provider
        FROM sigd_tra.asiento_registro a
        JOIN sigd_tra.expediente e ON e.expediente_id = a.expediente_id
       WHERE a.expediente_id = $1::uuid
      UNION ALL
      SELECT 'ORDEN_PAGO'::text, o.orden_pago_id::text, o.fecha_creacion,
             o.codigo_pago::text, o.monto::text, NULL::text, o.payment_provider::text
        FROM sigd_tra.orden_pago o WHERE o.expediente_id = $1::uuid
      UNION ALL
      SELECT 'PAGO_CONFIRMADO'::text, o.orden_pago_id::text, o.fecha_pago,
             o.codigo_recibo::text, o.monto::text, o.metodo_pago::text,
             o.payment_provider::text
        FROM sigd_tra.orden_pago o
       WHERE o.expediente_id = $1::uuid
         AND o.fecha_pago IS NOT NULL AND o.codigo_recibo IS NOT NULL
      UNION ALL
      SELECT 'DEVOLUCION_SOLICITADA'::text, d.solicitud_devolucion_id::text, d.fecha_solicitud AS fecha_hora,
             d.codigo_dev::text AS codigo, d.monto_solicitado::text AS monto, NULL::text AS metodo_pago,
             NULL::text AS payment_provider
        FROM sigd_tra.solicitud_devolucion d
       WHERE d.expediente_id = $1::uuid
      UNION ALL
      SELECT 'DEVOLUCION_APROBADA'::text, d.solicitud_devolucion_id::text, d.fecha_aprobacion AS fecha_hora,
             d.codigo_dev::text AS codigo, d.monto_autorizado::text AS monto, NULL::text AS metodo_pago,
             NULL::text AS payment_provider
        FROM sigd_tra.solicitud_devolucion d
       WHERE d.expediente_id = $1::uuid AND d.fecha_aprobacion IS NOT NULL
      UNION ALL
      SELECT 'DEVOLUCION_PROCESADA'::text, d.solicitud_devolucion_id::text, d.fecha_devolucion AS fecha_hora,
             COALESCE(d.constancia_devolucion_codigo, d.codigo_dev)::text AS codigo,
             d.monto_devuelto::text AS monto, d.metodo_devolucion::text AS metodo_pago,
             NULL::text AS payment_provider
        FROM sigd_tra.solicitud_devolucion d
       WHERE d.expediente_id = $1::uuid
         AND d.fecha_devolucion IS NOT NULL
         AND d.constancia_devolucion_codigo IS NOT NULL
      UNION ALL
      SELECT 'NOTIFICACION'::text, nc.id::text, nc.fecha_deposito AS fecha_hora,
             COALESCE(nc.numero_documento, nc.asunto)::text AS codigo,
             NULL::text AS monto, NULL::text AS metodo_pago,
             NULL::text AS payment_provider
        FROM sigd_auth.notificacion_casilla nc
        JOIN sigd_tra.expediente e ON e.codigo_expediente = nc.cut
       WHERE e.expediente_id = $1::uuid
      )
      SELECT * FROM eventos
      ORDER BY fecha_hora ASC,
        CASE tipo
          WHEN 'RADICACION' THEN 1
          WHEN 'ORDEN_PAGO' THEN 2
          WHEN 'PAGO_CONFIRMADO' THEN 3
          WHEN 'DEVOLUCION_SOLICITADA' THEN 4
          WHEN 'DEVOLUCION_APROBADA' THEN 5
          WHEN 'DEVOLUCION_PROCESADA' THEN 6
          WHEN 'NOTIFICACION' THEN 7
          ELSE 8
        END,
        id ASC`,
      [idExpediente],
    );
    return resultado.rows.map((fila) => ({
      id: `${fila.tipo}:${fila.id}`,
      tipo: fila.tipo,
      fechaHora: fila.fecha_hora.toISOString(),
      titulo:
        fila.tipo === 'RADICACION'
          ? 'Solicitud radicada'
          : fila.tipo === 'ORDEN_PAGO'
            ? 'Orden de pago generada'
            : fila.tipo === 'PAGO_CONFIRMADO'
              ? 'Pago confirmado'
              : fila.tipo === 'DEVOLUCION_SOLICITADA'
                ? 'Solicitud de devolución registrada'
                : fila.tipo === 'DEVOLUCION_APROBADA'
                  ? 'Devolución autorizada por Mesa de Partes'
                  : fila.tipo === 'DEVOLUCION_PROCESADA'
                    ? 'Devolución ejecutada por Tesorería'
                    : 'Notificación en Casilla Electrónica',
      detalle:
        fila.tipo === 'RADICACION'
          ? fila.codigo
          : fila.tipo === 'ORDEN_PAGO'
            ? `${fila.codigo} · S/ ${Number(fila.monto).toFixed(2)}`
            : fila.tipo === 'PAGO_CONFIRMADO'
              ? `${fila.codigo} · S/ ${Number(fila.monto).toFixed(2)} · ${
                  fila.payment_provider === 'DEMO_QR'
                    ? 'QR automático — Simulador (sin dinero real)'
                    : fila.payment_provider === 'TAYPI'
                      ? 'QR automático — TAYPI Sandbox'
                      : fila.metodo_pago === 'EFECTIVO'
                        ? 'Efectivo'
                        : fila.metodo_pago === 'YAPE'
                          ? 'Yape asistido'
                          : 'Pago registrado'
                }`
              : fila.tipo === 'DEVOLUCION_SOLICITADA'
                ? `${fila.codigo} · Solicitado: S/ ${Number(fila.monto).toFixed(2)}`
                : fila.tipo === 'DEVOLUCION_APROBADA'
                  ? `${fila.codigo} · Autorizado: S/ ${Number(fila.monto).toFixed(2)}`
                  : fila.tipo === 'DEVOLUCION_PROCESADA'
                    ? `${fila.codigo} · Devuelto: S/ ${Number(fila.monto).toFixed(2)} · ${fila.metodo_pago ?? 'Procesado'}`
                    : `${fila.codigo} · Depositado formalmente en casilla electrónica`,
    }));
  }

  private construirQueryListar(conTablasExtendidas: boolean): string {
    const versionActualExpr = conTablasExtendidas
      ? 'COALESCE(infd.version_documental, ofid.version_documental, constd.version_documental, resd.version_documental, certb.version_documental)'
      : 'NULL::int';
    const estadoRevisionHistExpr = conTablasExtendidas
      ? `CASE
           WHEN td_di.codigo = 'INF' THEN COALESCE(
             (
               SELECT ith.estado_posterior
                 FROM sigd_doc.informe_tecnico_historial ith
                WHERE ith.documento_interno_id = di.documento_interno_id
                  AND ith.creado_en <= en.fecha_hora
                  AND (
                    NULLIF(en.datos->>'version_documental_sustento', '') IS NULL
                    OR ith.version_documental <= NULLIF(en.datos->>'version_documental_sustento', '')::int
                  )
                ORDER BY ith.creado_en DESC, ith.version_documental DESC
                LIMIT 1
             ),
             'NO DETERMINADO'
           )
           ELSE NULL
         END`
      : 'NULL::text';
    const estadoRevisionActualExpr = conTablasExtendidas ? 'infd.estado_revision' : 'NULL::text';
    const joinsTablasExtendidas = conTablasExtendidas
      ? `LEFT JOIN sigd_doc.informe_tecnico_detalle infd ON infd.documento_interno_id = di.documento_interno_id
            LEFT JOIN sigd_doc.oficio_institucional_detalle ofid ON ofid.documento_interno_id = di.documento_interno_id
            LEFT JOIN sigd_doc.constancia_institucional_detalle constd ON constd.documento_interno_id = di.documento_interno_id
            LEFT JOIN sigd_doc.resolucion_institucional_detalle resd ON resd.documento_interno_id = di.documento_interno_id
            LEFT JOIN sigd_doc.certificado_estudios_borrador certb ON certb.documento_interno_id = di.documento_interno_id`
      : '';

    return `
      WITH historial AS (
        SELECT id_movimiento, secuencia, fecha_hora, estado_anterior, evento, estado_nuevo,
               usuario_operador_id, datos, 'NORMAL'::text AS tipo_actuacion
          FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid
        UNION ALL
        SELECT id_movimiento, secuencia, fecha_hora, estado_anterior, evento, estado_nuevo,
               usuario_operador_id, datos, 'COMPENSATORIA'::text AS tipo_actuacion
          FROM sigd_rut.movimiento_compensatorio WHERE expediente_id = $1::uuid
      ), enriquecido AS (
        SELECT h.*,
          COALESCE(NULLIF(h.datos->>'areaOrigenId', ''), lag(h.datos->>'areaId') OVER (ORDER BY h.secuencia, h.fecha_hora, h.id_movimiento)) AS area_anterior_calc_id,
          lead(h.evento) OVER (ORDER BY h.secuencia, h.fecha_hora, h.id_movimiento) AS siguiente_evento
        FROM historial h
      )
      SELECT en.id_movimiento::text AS movimiento_id,
             exp.codigo_expediente,
             en.secuencia::text,
             en.fecha_hora,
             en.estado_anterior,
             en.evento,
             en.estado_nuevo,
             en.usuario_operador_id::text,
             COALESCE(pn_op.nombre_completo, cu_op.usuario, NULLIF(en.datos->>'usuarioNombre', '')) AS usuario_responsable_nombre,
             en.area_anterior_calc_id AS area_anterior_id,
             area_ori.nombre AS area_anterior_nombre,
             area_ori.codigo AS area_anterior_codigo,
             en.datos->>'areaId' AS area_destino_id,
             en.datos->>'remitente' AS remitente,
             en.datos->>'destinatario' AS destinatario,
             en.datos->'proveido' AS proveido,
             en.datos AS datos_asociados,
             en.tipo_actuacion,
             area_dest.nombre AS area_destino_nombre,
             area_dest.codigo AS area_destino_codigo,
             COALESCE(
               res.numero_resolucion,
               da.nombre_archivo,
               CASE
                 WHEN di_vinc.documento_interno_id IS NOT NULL
                   THEN '[' || di_vinc.tipo_codigo || '] ' || COALESCE(di_vinc.numero_documento, di_vinc.asunto)
                 ELSE NULL
               END,
               NULLIF(en.datos->>'numero_resolucion', ''),
               NULLIF(en.datos->>'nombre_archivo', '')
             ) AS documento_relacionado,
             di_vinc.documento_interno_id,
             di_vinc.tipo_codigo AS documento_interno_tipo,
             di_vinc.numero_documento AS documento_interno_numero,
             di_vinc.asunto AS documento_interno_asunto,
             di_vinc.estado_historico AS documento_interno_estado,
             di_vinc.estado_historico AS documento_interno_estado_historico,
             di_vinc.estado_actual AS documento_interno_estado_actual,
             COALESCE(NULLIF(en.datos->>'version_documental_sustento', '')::int, di_vinc.version_documental) AS documento_interno_version,
             di_vinc.version_actual AS documento_interno_version_actual,
             COALESCE(di_vinc.sha256_documento, NULLIF(en.datos->>'sha256_documento_sustento', '')) AS documento_interno_sha256,
             di_vinc.area_emisora_codigo AS documento_interno_area_codigo,
             di_vinc.estado_revision_historico AS documento_interno_estado_revision_historico,
             di_vinc.estado_revision_actual AS documento_interno_estado_revision_actual,
             en.siguiente_evento
        FROM enriquecido en
        JOIN sigd_tra.expediente exp ON exp.expediente_id = $1::uuid
        LEFT JOIN sigd_org.area area_dest ON area_dest.area_id::text = en.datos->>'areaId'
        LEFT JOIN sigd_org.area area_ori ON area_ori.area_id::text = en.area_anterior_calc_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_op ON (('x' || substr(replace(cu_op.id_usuario::text, '-', ''), 1, 15))::bit(60)::bigint & 9223372036854775807) = en.usuario_operador_id
        LEFT JOIN sigd_auth.persona_natural pn_op ON pn_op.id_persona = cu_op.id_persona
        LEFT JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id::text = en.datos->>'documento_respuesta_id'
        LEFT JOIN sigd_doc.resolucion res ON res.resolucion_id::text = en.datos->>'documento_respuesta_id'
        LEFT JOIN LATERAL (
          SELECT di.documento_interno_id::text AS documento_interno_id,
                 td_di.codigo AS tipo_codigo,
                 di.numero_documento,
                 di.asunto,
                 COALESCE(NULLIF(cand.estado_documento_al_vincular, ''), 'NO DETERMINADO') AS estado_historico,
                 di.estado AS estado_actual,
                 cand.sha256_documento,
                 ae_di.codigo AS area_emisora_codigo,
                 NULL::int AS version_documental,
                 ${versionActualExpr} AS version_actual,
                 ${estadoRevisionHistExpr} AS estado_revision_historico,
                 ${estadoRevisionActualExpr} AS estado_revision_actual
            FROM (
              SELECT diav.documento_interno_id,
                     diav.estado_documento_al_vincular,
                     diav.sha256_documento,
                     diav.creado_en,
                     1 AS prioridad
                FROM sigd_doc.documento_interno_actuacion_vinculo diav
               WHERE diav.movimiento_id = en.id_movimiento
              UNION ALL
              SELECT (en.datos->>'documento_interno_id')::uuid AS documento_interno_id,
                     NULL::varchar AS estado_documento_al_vincular,
                     NULL::varchar AS sha256_documento,
                     NULL::timestamptz AS creado_en,
                     2 AS prioridad
                FROM (SELECT 1) AS _u
               WHERE COALESCE(en.datos->>'documento_interno_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            ) cand
            JOIN sigd_doc.documento_interno di ON di.documento_interno_id = cand.documento_interno_id
            JOIN sigd_doc.tipo_documento td_di ON td_di.tipo_documental_id = di.tipo_documental_id
            JOIN sigd_org.area ae_di ON ae_di.area_id = di.area_emisora_id
            ${joinsTablasExtendidas}
           ORDER BY cand.prioridad ASC, cand.creado_en DESC NULLS LAST
           LIMIT 1
        ) di_vinc ON TRUE
       ORDER BY en.secuencia ASC, en.fecha_hora ASC, en.id_movimiento ASC`;
  }

  async listar(idExpediente: string) {
    let r;
    try {
      r = await this.pool.query<FilaActuacion>(this.construirQueryListar(true), [idExpediente]);
    } catch (err: any) {
      if (err?.code === '42P01') {
        r = await this.pool.query<FilaActuacion>(this.construirQueryListar(false), [idExpediente]);
      } else {
        throw err;
      }
    }
    return r.rows.map((fila) => {
      const datos = fila.datos_asociados ?? {};
      const motivoRaw =
        (typeof datos.motivo === 'string' && datos.motivo.trim()) ||
        (typeof datos.proveido === 'string' && datos.proveido.trim()) ||
        (typeof datos.resultado_resumen === 'string' && datos.resultado_resumen.trim()) ||
        (typeof datos.detalle === 'string' && datos.detalle.trim()) ||
        (typeof datos.observacion_interna === 'string' && datos.observacion_interna.trim()) ||
        null;
      const estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION' | 'RECIBIDO' | 'NO_APLICA' =
        fila.estado_nuevo === 'DERIVADO'
          ? fila.siguiente_evento === 'RECEPCION'
            ? 'RECIBIDO'
            : 'EN_TRANSITO_PENDIENTE_RECEPCION'
          : fila.evento === 'RECEPCION' || fila.estado_nuevo === 'EN_REVISION' || fila.estado_nuevo === 'RECEPCIONADO'
            ? 'RECIBIDO'
            : 'NO_APLICA';
      const esRecepcion =
        fila.evento === 'RECEPCION' ||
        fila.estado_nuevo === 'EN_REVISION' ||
        fila.estado_nuevo === 'RECEPCIONADO';

      // Priorizar el snapshot histórico persistido en datos JSONB para que cambios futuros
      // de rol, cargo o área del trabajador no reescriban actuaciones ya ocurridas.
      const actorNombreHistorico = esRecepcion
        ? (typeof datos.receptor_nombre === 'string' && datos.receptor_nombre.trim()) ||
          (typeof datos.usuarioNombre === 'string' && datos.usuarioNombre.trim()) ||
          fila.usuario_responsable_nombre ||
          null
        : (typeof datos.remitente_nombre === 'string' && datos.remitente_nombre.trim()) ||
          (typeof datos.usuarioNombre === 'string' && datos.usuarioNombre.trim()) ||
          fila.usuario_responsable_nombre ||
          null;

      const actorRolHistorico = esRecepcion
        ? (typeof datos.receptor_rol === 'string' && datos.receptor_rol.trim()) || null
        : (typeof datos.remitente_rol === 'string' && datos.remitente_rol.trim()) || null;

      const actorCargoHistorico = esRecepcion
        ? (typeof datos.receptor_cargo === 'string' && datos.receptor_cargo.trim()) || null
        : (typeof datos.remitente_cargo === 'string' && datos.remitente_cargo.trim()) || null;

      const areaAnteriorNombreHistorica =
        (typeof datos.area_origen_nombre === 'string' && datos.area_origen_nombre.trim()) ||
        fila.area_anterior_nombre ||
        null;

      const areaAnteriorCodigoHistorica =
        (typeof datos.area_origen_codigo === 'string' && datos.area_origen_codigo.trim()) ||
        fila.area_anterior_codigo ||
        null;

      const areaDestinoNombreHistorica = esRecepcion
        ? (typeof datos.area_recepcion_nombre === 'string' && datos.area_recepcion_nombre.trim()) ||
          (typeof datos.area_destino_nombre === 'string' && datos.area_destino_nombre.trim()) ||
          fila.area_destino_nombre ||
          null
        : (typeof datos.area_destino_nombre === 'string' && datos.area_destino_nombre.trim()) ||
          fila.area_destino_nombre ||
          null;

      const areaDestinoCodigoHistorica = esRecepcion
        ? (typeof datos.area_recepcion_codigo === 'string' && datos.area_recepcion_codigo.trim()) ||
          (typeof datos.area_destino_codigo === 'string' && datos.area_destino_codigo.trim()) ||
          fila.area_destino_codigo ||
          null
        : (typeof datos.area_destino_codigo === 'string' && datos.area_destino_codigo.trim()) ||
          fila.area_destino_codigo ||
          null;

      const custodiaActual =
        fila.estado_nuevo === 'ARCHIVADO'
          ? 'Archivo Central'
          : areaDestinoNombreHistorica ?? areaAnteriorNombreHistorica ?? 'Mesa de Partes';

      const estadoHistoricoDoc =
        fila.documento_interno_estado_historico ?? fila.documento_interno_estado ?? null;

      return {
        movimientoId: fila.movimiento_id,
        codigoExpediente: fila.codigo_expediente ?? null,
        secuencia: fila.secuencia,
        fechaHora: fila.fecha_hora.toISOString(),
        estadoAnterior: fila.estado_anterior,
        evento: fila.evento,
        estadoNuevo: fila.estado_nuevo,
        usuarioOperadorId: fila.usuario_operador_id,
        usuarioResponsableNombre: actorNombreHistorico,
        actorRol: actorRolHistorico,
        actorCargo: actorCargoHistorico,
        codigoVerificacionProveido:
          (typeof datos.codigo_verificacion_proveido === 'string' && datos.codigo_verificacion_proveido) || null,
        acuseRecepcionCodigo:
          (typeof datos.acuse_codigo === 'string' && datos.acuse_codigo) || null,
        acuseRecepcionFechaHora:
          (typeof datos.fecha_hora_recepcion === 'string' && datos.fecha_hora_recepcion) ||
          (esRecepcion ? fila.fecha_hora.toISOString() : null),
        receptorNombre:
          (typeof datos.receptor_nombre === 'string' && datos.receptor_nombre.trim()) || null,
        receptorRol:
          (typeof datos.receptor_rol === 'string' && datos.receptor_rol.trim()) || null,
        receptorCargo:
          (typeof datos.receptor_cargo === 'string' && datos.receptor_cargo.trim()) || null,
        areaAnteriorId: fila.area_anterior_id,
        areaAnteriorNombre: areaAnteriorNombreHistorica,
        areaAnteriorCodigo: areaAnteriorCodigoHistorica,
        areaDestinoId: fila.area_destino_id,
        areaDestinoCodigo: areaDestinoCodigoHistorica,
        custodiaActual,
        estadoRecepcion,
        motivo: motivoRaw,
        documentoRelacionado: fila.documento_relacionado ?? null,
        documentoInternoId: fila.documento_interno_id ?? null,
        documentoInternoTipo: fila.documento_interno_tipo ?? null,
        documentoInternoNumero: fila.documento_interno_numero ?? null,
        documentoInternoAsunto: fila.documento_interno_asunto ?? null,
        documentoInternoEstado: estadoHistoricoDoc,
        documentoInternoEstadoHistorico: estadoHistoricoDoc,
        documentoInternoEstadoActual: fila.documento_interno_estado_actual ?? null,
        documentoInternoVersion: fila.documento_interno_version ?? null,
        documentoInternoVersionActual: fila.documento_interno_version_actual ?? null,
        documentoInternoSha256: fila.documento_interno_sha256 ?? null,
        documentoInternoAreaCodigo: fila.documento_interno_area_codigo ?? null,
        documentoInternoEstadoRevisionHistorico: fila.documento_interno_estado_revision_historico ?? null,
        documentoInternoEstadoRevisionActual: fila.documento_interno_estado_revision_actual ?? null,
        remitente: fila.remitente,
        destinatario: fila.destinatario,
        proveido: fila.proveido,
        datosAsociados: fila.datos_asociados,
        tipoActuacion: fila.tipo_actuacion,
        areaDestinoNombre: areaDestinoNombreHistorica,
      };
    });
  }
}
