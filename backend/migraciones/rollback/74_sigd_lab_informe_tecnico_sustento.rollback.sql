-- =============================================================================
-- SIGD — Rollback Migración 74 (`sigd_lab`)
-- Bloque 6A-1: Sustento Documental de Atención Técnica (INF)
-- =============================================================================

BEGIN;

DELETE FROM sigd_doc.politica_documental_unidad p
USING sigd_org.area a, sigd_doc.tipo_documento td
WHERE p.area_id = a.area_id
  AND p.tipo_documental_id = td.tipo_documental_id
  AND td.codigo = 'INF'
  AND p.accion = 'REVISAR'
  AND a.codigo IN ('SEC_ACAD', 'SDA', 'DIR')
  AND COALESCE(p.observaciones, '') LIKE '%Bloque 6A-1 lab%';

DROP TRIGGER IF EXISTS tr_proteger_informe_hist_worm ON sigd_doc.informe_tecnico_historial;
DROP FUNCTION IF EXISTS sigd_doc.fn_proteger_informe_hist_worm();
DROP TABLE IF EXISTS sigd_doc.informe_tecnico_historial;
DROP TABLE IF EXISTS sigd_doc.informe_tecnico_detalle;

DELETE FROM public.sigd_migraciones
WHERE nombre_script = '74_sigd_lab_informe_tecnico_sustento.sql';

COMMIT;
