-- =============================================================================
-- ROLLBACK M70 (EXCLUSIVO PARA LABORATORIO AISLADO `sigd_lab`)
-- Revierte de forma segura el esquema documental provisional del Certificado de Estudios.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M70-ROLLBACK] Exclusivo de sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS sigd_doc.certificado_estudios_historial;
DROP TABLE IF EXISTS sigd_doc.certificado_estudios_borrador;

DELETE FROM sigd_doc.politica_documental_unidad
 WHERE tipo_documental_id = 'c5a740e1-912b-4d4a-9e81-51a0c4b5a001'::uuid;

DELETE FROM sigd_doc.plantilla_documental
 WHERE codigo = 'CERTIFICADO_ESTUDIOS_A4_V1';

DELETE FROM sigd_doc.configuracion_tipo_documento
 WHERE codigo = 'CERT_ESTUDIOS';

DELETE FROM sigd_doc.tipo_documento
 WHERE codigo = 'CERT_ESTUDIOS';
