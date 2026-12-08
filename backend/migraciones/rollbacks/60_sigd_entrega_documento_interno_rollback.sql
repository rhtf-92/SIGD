-- =============================================================================
-- Rollback Migración 60: Entrega Institucional y Trazabilidad de Documentos Internos
-- Política: Fail-Closed si existen entregas o eventos registrados
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_entregas INTEGER := 0;
  v_eventos  INTEGER := 0;
BEGIN
  IF to_regclass('sigd_doc.entrega_documento_interno') IS NOT NULL THEN
    SELECT count(*) INTO v_entregas FROM sigd_doc.entrega_documento_interno;
    IF v_entregas > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_M60_DENEGADO: Existen % entregas registradas en sigd_doc.entrega_documento_interno.', v_entregas;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.entrega_documento_interno_evento') IS NOT NULL THEN
    SELECT count(*) INTO v_eventos FROM sigd_doc.entrega_documento_interno_evento;
    IF v_eventos > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_M60_DENEGADO: Existen % eventos WORM de entrega en sigd_doc.entrega_documento_interno_evento.', v_eventos;
    END IF;
  END IF;
END $$;

DROP TRIGGER IF EXISTS tr_proteger_entrega_doc_interno_evento_worm ON sigd_doc.entrega_documento_interno_evento;
DROP FUNCTION IF EXISTS sigd_doc.fn_proteger_entrega_doc_interno_evento_worm();
DROP TABLE IF EXISTS sigd_doc.entrega_documento_interno_evento;
DROP TABLE IF EXISTS sigd_doc.entrega_documento_interno;

COMMIT;
