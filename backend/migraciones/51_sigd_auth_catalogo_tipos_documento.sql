-- =============================================================================
-- Migración 51 · Catálogo canónico sigd_auth.tipos_documento
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Garantiza que las bases de datos limpias cuenten con los 4 tipos de documento
-- civil requeridos por RegistroCiudadanoService (DNI, CE, RUC, PASAPORTE),
-- evitando HTTP 503 DOCUMENT_TYPE_NOT_CONFIGURED al registrar nuevos usuarios.
-- Idempotente (ON CONFLICT DO UPDATE SET vigente = TRUE).
-- =============================================================================

INSERT INTO sigd_auth.tipos_documento (codigo, descripcion, requiere_ruc, largo, vigente)
VALUES
  ('DNI', 'Documento Nacional de Identidad', FALSE, 8, TRUE),
  ('CE', 'Carné de Extranjería', FALSE, 12, TRUE),
  ('RUC', 'Registro Único de Contribuyentes', TRUE, 11, TRUE),
  ('PASAPORTE', 'Pasaporte', FALSE, 12, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET vigente = TRUE;
