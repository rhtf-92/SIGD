-- =============================================================================
-- Migración 59 · Catálogo complementario e índices de Trazabilidad Documental
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Incorpora de forma aditiva e idempotente los tipos documentales solicitados
-- para respaldar observaciones, subsanaciones, digitalización de documentos
-- físicos y actas de cierre/archivamiento, además de índices de consulta
-- cronológica por expediente/CUT.
-- Regla DDL > 21: sin BEGIN ni COMMIT de nivel superior.
-- =============================================================================

INSERT INTO sigd_doc.tipo_documento (
  codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente
) VALUES
  ('OBSERVACION_DOCUMENTAL', 'Observación documental / administrativa', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('SUBSANACION_DOCUMENTAL', 'Subsanación documental', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('DOCUMENTO_DIGITALIZADO', 'Documento físico digitalizado', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('ACTA_CIERRE_ARCHIVO', 'Documento de cierre y archivamiento', 'pdf', 'application/pdf', 25, TRUE, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET vigente = TRUE;

CREATE INDEX IF NOT EXISTS idx_com_inst_cut_referencia
  ON sigd_doc.comunicacion_institucional (UPPER(cut_referencia), enviado_en DESC)
  WHERE cut_referencia IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doc_inst_expediente_creado
  ON sigd_doc.documento_institucional (expediente_id, creado_en DESC)
  WHERE expediente_id IS NOT NULL;
