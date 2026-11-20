import type { Pool } from 'pg';

import type { FilaExpedienteBandeja, FilaSerieCcd } from './bandejaOperativa.types.js';

/**
 * Acceso de solo lectura a la proyección operativa.
 * No sustituye ni modifica los repositorios de RutaDoc: consulta directamente
 * las tablas reales (`sigd_tra`, `sigd_rut`, `sigd_org`, `sigd_auth`).
 */
export class RepositorioBandejaOperativa {
  constructor(private readonly pool: Pool) {}

  /** Áreas vigentes asignadas al usuario; vacío significa "sin alcance". */
  async obtenerAreasActor(usuarioId: string): Promise<string[]> {
    const resultado = await this.pool.query<{ area_id: string }>(
      `SELECT DISTINCT ap.area_id::text AS area_id
         FROM sigd_org.asignacion_personal ap
        WHERE ap.id_usuario = $1::uuid
          AND ap.vigente_desde <= now()
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())`,
      [usuarioId],
    );
    return resultado.rows.map((fila) => fila.area_id);
  }

  async listarExpedientes(areasPermitidas: readonly string[] | null): Promise<FilaExpedienteBandeja[]> {
    const resultado = await this.pool.query<FilaExpedienteBandeja>(
      `SELECT
          e.expediente_id::text                              AS id,
          e.codigo_expediente,
          COALESCE(e.asunto, '(sin asunto)')                 AS asunto,
          COALESCE(e.nombre_solicitante, pn.nombre_completo, 'Solicitante no registrado') AS nombre_solicitante,
          p.id_documento                                     AS numero_documento,
          COALESCE(pn.correo, e.correo_notificacion, '')     AS correo_notificacion,
          COALESCE(pn.telefono, '')                          AS telefono_contacto,
          p.tipo                                             AS tipo_persona,
          e.serie_ccd_codigo,
          e.serie_ccd_nombre,
          e.seccion_ccd_nombre,
          e.subserie_ccd_nombre,
          e.subserie_ccd_codigo,
          e.prioridad,
          e.fecha_radicacion,
          COALESCE(ea.fecha_hora, e.fecha_radicacion)        AS fecha_ultimo_movimiento,
          e.fecha_limite,
          e.total_folios,
          e.canal_recepcion,
          e.palabras_clave,
          td.codigo                                          AS tipo_documental_codigo,
          ao.nombre                                          AS area_origen,
          COALESCE(aa.nombre, ea.area_actual_id, 'Mesa de Partes') AS area_actual,
          COALESCE(ea.estado_nuevo, 'REGISTRADO')            AS estado_actual,
          u.usuario                                          AS responsable_nombre,
          u.id_usuario::text                                 AS responsable_id
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_tra.tramite t    ON t.expediente_id = e.expediente_id
       LEFT JOIN sigd_auth.persona p   ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
       LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = e.tipo_documental_id
       LEFT JOIN sigd_org.area ao      ON ao.area_id = e.area_origen_id
       LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
       LEFT JOIN sigd_org.area aa      ON aa.area_id::text = ea.area_actual_id
       LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ea.usuario_operador_id
      WHERE ($1::text[] IS NULL
             OR cardinality($1::text[]) = 0
             OR e.area_origen_id::text = ANY($1::text[])
             OR ea.area_actual_id = ANY($1::text[])
             -- Los expedientes recién radicados aún no tienen área asignada:
             -- deben ser visibles para todo el personal, no solo administradores.
             OR (e.area_origen_id IS NULL AND ea.area_actual_id IS NULL))
      ORDER BY e.fecha_radicacion DESC, e.expediente_id DESC`,
      [areasPermitidas],
    );
    return resultado.rows;
  }

  async listarSeriesCcd(): Promise<FilaSerieCcd[]> {
    const resultado = await this.pool.query<FilaSerieCcd>(
      `SELECT codigo, nombre, seccion_codigo, seccion_nombre
         FROM sigd_doc.serie_documental_ccd
        WHERE activo = TRUE
        ORDER BY seccion_codigo, codigo`,
    );
    return resultado.rows;
  }
}
