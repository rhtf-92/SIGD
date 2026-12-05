import { Router } from 'express';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';

/**
 * GET /api/v1/tramites/tipos
 * Catalogo del wizard: tramites reales del TUPA vigente (sigd_tupa).
 * Conserva los nombres de campo del catalogo anterior e incluye tarifa y exencion documental.
 */
export function crearRouterTiposTupaReal(pool: Pool): Router {
  const router = Router();

  router.get('/tramites/tipos', async (_req: Request, res: Response) => {
    try {
      const resultado = await pool.query(
        `SELECT tv.tramite_version_id AS id,
                tv.tramite_version_id AS id_tipo_tramite,
                tv.codigo,
                tv.denominacion,
                tv.descripcion,
                tv.unidad_recibe AS unidad_organica,
                tv.plazo_dias_habiles AS plazo_dias,
                tv.plazo_dias_habiles,
                tv.silencio_administrativo,
                tv.calificacion,
                tv.base_legal,
                tv.derecho_texto,
                COALESCE(tt.monto, tv.derecho_monto, 0)::float8 AS derecho_monto,
                COALESCE(tt.es_gratuito, COALESCE(tt.monto, tv.derecho_monto, 0) = 0) AS es_gratuito,
                TRUE AS vigente,
                COUNT(r.requisito_id)::int AS total_requisitos,
                COALESCE(tv.requiere_adjuntos, TRUE) AS requiere_documentos,
                COALESCE(tv.requiere_adjuntos, TRUE) AS requiere_adjuntos
           FROM sigd_tupa.tramite_version tv
           JOIN sigd_tupa.version v ON v.version_id = tv.version_id
           LEFT JOIN sigd_tes.tarifa_tramite tt
             ON tt.tramite_version_id = tv.tramite_version_id
            AND tt.vigente = TRUE
           LEFT JOIN sigd_tupa.tramite_requisito r ON r.tramite_version_id = tv.tramite_version_id
          WHERE v.estado = 'VIGENTE'
          GROUP BY tv.tramite_version_id, tv.codigo, tv.denominacion, tv.descripcion,
                   tv.unidad_recibe, tv.plazo_dias_habiles, tv.silencio_administrativo,
                   tv.calificacion, tv.base_legal, tv.derecho_texto, tv.derecho_monto,
                   tv.requiere_adjuntos, tt.monto, tt.es_gratuito
          ORDER BY tv.codigo ASC`,
      );
      res.status(200).json(resultado.rows);
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== '42P01') {
        throw error;
      }
      const resultado = await pool.query(
        `SELECT tv.tramite_version_id AS id,
                tv.tramite_version_id AS id_tipo_tramite,
                tv.codigo,
                tv.denominacion,
                tv.descripcion,
                tv.unidad_recibe AS unidad_organica,
                tv.plazo_dias_habiles AS plazo_dias,
                tv.plazo_dias_habiles,
                tv.silencio_administrativo,
                tv.calificacion,
                tv.base_legal,
                tv.derecho_texto,
                COALESCE(tv.derecho_monto, 0)::float8 AS derecho_monto,
                (COALESCE(tv.derecho_monto, 0) = 0) AS es_gratuito,
                TRUE AS vigente,
                COUNT(r.requisito_id)::int AS total_requisitos,
                COALESCE(tv.requiere_adjuntos, TRUE) AS requiere_documentos,
                COALESCE(tv.requiere_adjuntos, TRUE) AS requiere_adjuntos
           FROM sigd_tupa.tramite_version tv
           JOIN sigd_tupa.version v ON v.version_id = tv.version_id
           LEFT JOIN sigd_tupa.tramite_requisito r ON r.tramite_version_id = tv.tramite_version_id
          WHERE v.estado = 'VIGENTE'
          GROUP BY tv.tramite_version_id, tv.codigo, tv.denominacion, tv.descripcion,
                   tv.unidad_recibe, tv.plazo_dias_habiles, tv.silencio_administrativo,
                   tv.calificacion, tv.base_legal, tv.derecho_texto, tv.derecho_monto,
                   tv.requiere_adjuntos
          ORDER BY tv.codigo ASC`,
      );
      res.status(200).json(resultado.rows);
    }
  });

  router.get('/tramites/tipos/:id/requisitos', async (req: Request, res: Response) => {
    const { id } = req.params;
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ) {
      res.status(400).json({
        code: 'ID_NO_VALIDO',
        title: 'El id del tramite no es valido.',
        detail: 'El id del tramite no es valido.',
      });
      return;
    }

    const resultado = await pool.query(
      `SELECT r.orden, r.texto
         FROM sigd_tupa.tramite_requisito r
         JOIN sigd_tupa.tramite_version tv ON tv.tramite_version_id = r.tramite_version_id
         JOIN sigd_tupa.version v ON v.version_id = tv.version_id
        WHERE r.tramite_version_id = $1
          AND v.estado = 'VIGENTE'
        ORDER BY r.orden ASC`,
      [id],
    );
    res.status(200).json(resultado.rows);
  });

  return router;
}
