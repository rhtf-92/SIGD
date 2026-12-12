-- =============================================================================
-- Migración 52 · Catálogo canónico completo sigd_doc.tipo_documento (26 tipos)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Garantiza que bases de datos limpias cuenten con todos los tipos documentales
-- institucionales requeridos por radicación virtual/pública (FUT, ANEXO,
-- COMPROBANTE_PAGO), certificaciones (CERTIFICADO_ESTUDIOS, CERTIFICADO_INGLES)
-- y gestión documental (RESOLUCION_DIRECTORAL, INFORME, MEMORANDUM, OFICIO, etc.).
-- Idempotente (ON CONFLICT (codigo) DO UPDATE SET vigente = TRUE).
-- =============================================================================

INSERT INTO sigd_doc.tipo_documento (
  codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente
) VALUES
  ('ACTA', 'Acta institucional', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('ACUSE_RECEPCION', 'Acuse de recepción', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('ANEXO', 'Anexo documental complementario', 'pdf', 'application/pdf', 20, FALSE, TRUE),
  ('AUTORIZACION_ALQUILER', 'Autorización de alquiler', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CARTA', 'Carta institucional', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CERTIFICADO', 'Certificado institucional', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CERTIFICADO_ESTUDIOS', 'Certificado Oficial de Estudios Superiores (6 semestres) — IESTP Suiza', 'pdf', 'application/pdf', 20, TRUE, TRUE),
  ('CERTIFICADO_IDIOMAS', 'Certificado de idiomas', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CERTIFICADO_INGLES', 'Certificado Oficial de Idioma Inglés — IESTP Suiza', 'pdf', 'application/pdf', 20, TRUE, TRUE),
  ('COMPROBANTE_PAGO', 'Comprobante de Pago', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('CONSTANCIA', 'Constancia', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CONSTANCIA_EXPEDITO', 'Constancia de expedito', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('DICTAMEN', 'Dictamen', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('DOCUMENTO_ENTREGA', 'Documento de entrega', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('FUT', 'FUT', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('INFORME', 'Informe', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('MEMORANDUM', 'Memorándum', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('MEMORANDUM_MULTIPLE', 'Memorándum múltiple', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('OFICIO', 'Oficio', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('OFICIO_MULTIPLE', 'Oficio múltiple', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('PAPELETA_ENTREGA', 'Papeleta de entrega', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('PROVEIDO_DERIVACION', 'Proveído de derivación', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('REQUERIMIENTO_MATERIALES', 'Requerimiento interno de bienes y materiales (denominación provisional)', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('RESOLUCION_DIRECTORAL', 'Resolución Directoral', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('SOLICITUD_INTERNA', 'Solicitud interna', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('SUSTENTO_DEVOLUCION', 'Documento de sustento de solicitud de devolución', 'pdf', 'application/pdf', 20, FALSE, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET vigente = TRUE;
