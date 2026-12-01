-- =============================================================================
-- Migración 59 · Catálogo Oficial de Tipos de Documento de Identidad (sigd_auth.tipos_documento)
-- Resuelve error DOCUMENT_TYPE_NOT_CONFIGURED ("No está configurado el tipo de documento DNI.")
-- al registrar cuentas ciudadanas y crear Casilla Electrónica Institucional.
-- =============================================================================

INSERT INTO sigd_auth.tipos_documento (codigo, descripcion, requiere_ruc, largo, vigente)
VALUES
  ('DNI',       'Documento Nacional de Identidad', FALSE, 8,  TRUE),
  ('CE',        'Carné de Extranjería',            FALSE, 9,  TRUE),
  ('RUC',       'Registro Único de Contribuyentes', TRUE, 11, TRUE),
  ('PASAPORTE', 'Pasaporte',                       FALSE, 12, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET descripcion  = EXCLUDED.descripcion,
      requiere_ruc = EXCLUDED.requiere_ruc,
      largo        = EXCLUDED.largo,
      vigente      = TRUE;
