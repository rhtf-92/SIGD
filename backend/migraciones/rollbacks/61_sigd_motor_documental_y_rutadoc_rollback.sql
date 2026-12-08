-- =============================================================================
-- Rollback Migración 61: Motor Documental Institucional Extensible e Integración RutaDoc
-- Política: Fail-Closed si existen vínculos de actuación o documentos de nuevos tipos
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_vinculos INTEGER := 0;
  v_docs_nuevos INTEGER := 0;
BEGIN
  IF to_regclass('sigd_doc.documento_interno_actuacion_vinculo') IS NOT NULL THEN
    SELECT count(*) INTO v_vinculos FROM sigd_doc.documento_interno_actuacion_vinculo;
    IF v_vinculos > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_M61_DENEGADO: Existen % vínculos documento-actuación en sigd_doc.documento_interno_actuacion_vinculo.', v_vinculos;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.documento_interno') IS NOT NULL THEN
    SELECT count(*) INTO v_docs_nuevos
      FROM sigd_doc.documento_interno d
      JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = d.tipo_documental_id
     WHERE td.codigo NOT IN ('MEM');
    IF v_docs_nuevos > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_M61_DENEGADO: Existen % documentos internos no MEM en sigd_doc.documento_interno.', v_docs_nuevos;
    END IF;
  END IF;
END $$;

DROP TRIGGER IF EXISTS tr_validar_regla_numeracion_doc_interno ON sigd_doc.documento_interno;
DROP FUNCTION IF EXISTS sigd_doc.fn_validar_regla_numeracion_documento_interno();

ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_borrador;

ALTER TABLE sigd_doc.documento_interno
  ADD CONSTRAINT chk_doc_interno_borrador CHECK (
    (estado = 'BORRADOR' AND numero_documento IS NULL AND numero_correlativo IS NULL AND emitido_en IS NULL AND emitido_por IS NULL)
    OR
    (estado IN ('PENDIENTE_FIRMA', 'EMITIDO', 'FIRMADO') AND numero_documento IS NOT NULL AND numero_correlativo > 0 AND anio_fiscal IS NOT NULL AND sigla_emisor IS NOT NULL)
    OR
    (estado = 'ANULADO' AND motivo_anulacion IS NOT NULL AND anulado_en IS NOT NULL AND anulado_por IS NOT NULL)
  );

DROP TRIGGER IF EXISTS tr_proteger_vinculo_actuacion_worm ON sigd_doc.documento_interno_actuacion_vinculo;
DROP FUNCTION IF EXISTS sigd_doc.fn_proteger_vinculo_actuacion_worm();

DROP TABLE IF EXISTS sigd_doc.documento_interno_actuacion_vinculo;
DROP TABLE IF EXISTS sigd_doc.regla_actuacion_documental_rutadoc;
DROP TABLE IF EXISTS sigd_doc.politica_documental_unidad;
DROP TABLE IF EXISTS sigd_doc.plantilla_documental;
DROP TABLE IF EXISTS sigd_doc.configuracion_tipo_documento;

DELETE FROM sigd_doc.tipo_documento
 WHERE codigo IN ('INF', 'PROV', 'MEM_MULT', 'INF_TEC', 'OFI', 'CART', 'RES', 'ACTA', 'CONST')
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.documento_adjunto da WHERE da.tipo_documental_id = sigd_doc.tipo_documento.tipo_documental_id
   )
   AND NOT EXISTS (
     SELECT 1 FROM sigd_tra.expediente ex WHERE ex.tipo_documental_id = sigd_doc.tipo_documento.tipo_documental_id
   );

COMMIT;
