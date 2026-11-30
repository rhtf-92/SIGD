-- =============================================================================
-- Rollback Migración 57 · Requisitos Documentales PDF Normativos
-- =============================================================================

BEGIN;

DELETE FROM sigd_doc.tupa_requisito_documental
 WHERE fuente_original = 'TUPA 2026 IESTP Suiza + D.S. 010-2017-MINEDU Cap. VIII';

COMMIT;
