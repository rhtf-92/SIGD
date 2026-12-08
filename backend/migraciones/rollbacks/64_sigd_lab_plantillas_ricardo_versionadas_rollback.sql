-- =============================================================================
-- ROLLBACK Migración M64 (EXCLUSIVA DE LABORATORIO `sigd_lab`)
-- Revierte el registro de plantillas versionadas MEMORANDO_A4_V2 y
-- MEMORANDO_NSP_A4_V1 junto con las columnas agregadas a documento_interno.
-- =============================================================================

BEGIN;

DELETE FROM sigd_doc.plantilla_documental
 WHERE (codigo = 'MEMORANDO_A4_V2' AND version = 2)
    OR (codigo = 'MEMORANDO_NSP_A4_V1' AND version = 1);

DROP INDEX IF EXISTS sigd_doc.idx_doc_interno_plantilla;

ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_plantilla_version_pos,
  DROP COLUMN IF EXISTS plantilla_version,
  DROP COLUMN IF EXISTS plantilla_codigo;

DELETE FROM public.sigd_migraciones
 WHERE nombre_script = '64_sigd_lab_plantillas_ricardo_versionadas.sql';

COMMIT;
