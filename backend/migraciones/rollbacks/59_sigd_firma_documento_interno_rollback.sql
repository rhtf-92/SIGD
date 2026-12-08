-- =============================================================================
-- Rollback Migración 59: Evidencia Criptográfica WORM de Documentos Internos
-- Política: Fail-Closed si existen evidencias criptográficas registradas
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_total INTEGER := 0;
BEGIN
  IF to_regclass('sigd_doc.firma_documento_interno') IS NOT NULL THEN
    SELECT count(*) INTO v_total FROM sigd_doc.firma_documento_interno;
    IF v_total > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_M59_DENEGADO: Existen % registros WORM de firma en sigd_doc.firma_documento_interno. Reversión bloqueada para proteger trazabilidad criptográfica.', v_total;
    END IF;
  END IF;
END $$;

DROP TRIGGER IF EXISTS tr_proteger_firma_documento_interno_worm ON sigd_doc.firma_documento_interno;
DROP FUNCTION IF EXISTS sigd_doc.fn_proteger_firma_documento_interno_worm();
DROP TABLE IF EXISTS sigd_doc.firma_documento_interno;

COMMIT;
