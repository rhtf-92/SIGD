-- =============================================================================
-- SIGD - Rollback M68 (EXCLUSIVO PARA `sigd_lab`)
-- Revierte las tablas de requerimientos internos y la configuración REQ_INT.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M68-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS sigd_doc.requerimiento_interno_historial;
DROP TABLE IF EXISTS sigd_doc.requerimiento_interno_sustento;
DROP TABLE IF EXISTS sigd_doc.requerimiento_interno_item;
DROP TABLE IF EXISTS sigd_doc.requerimiento_interno;
DROP TABLE IF EXISTS sigd_doc.configuracion_requerimiento_circuito;

DELETE FROM sigd_doc.documento_interno
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid;

DELETE FROM sigd_doc.secuencia_documental_unidad
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid;

DELETE FROM sigd_doc.politica_documental_unidad
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid;

DELETE FROM sigd_doc.plantilla_documental
 WHERE codigo = 'REQUERIMIENTO_INTERNO_A4_V1';

DELETE FROM sigd_doc.configuracion_tipo_documento
 WHERE codigo = 'REQ_INT';

DELETE FROM sigd_doc.tipo_documento
 WHERE codigo = 'REQ_INT';

DELETE FROM sigd_doc.sigla_documental_area
 WHERE area_id = (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_DSI' LIMIT 1)
   AND sigla_documental = 'COORD-DSI'
   AND aprobado_oficial = FALSE;

ALTER TABLE sigd_doc.documento_interno
  ALTER COLUMN area_destinataria_id SET NOT NULL;
