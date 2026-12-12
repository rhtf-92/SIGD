-- =============================================================================
-- Migración Candidata 47 (PENDIENTE DE APROBACIÓN HUMANA — NO APLICAR SIN AUTORIZACIÓN)
-- Bloque: IMP-01A Subbloque F (Sesiones, JWT y Revocación Estricta)
-- Objetivo: Incorporar versión de token (`token_version`) y metadatos de revocación
--           sobre `sigd_auth.cuenta_usuario` y `sigd_auth.sesion_usuario` de forma
--           100% aditiva e idempotente para invalidación inmediata de access tokens.
-- =============================================================================

ALTER TABLE IF EXISTS sigd_auth.cuenta_usuario
  ADD COLUMN IF NOT EXISTS token_version BIGINT NOT NULL DEFAULT 1;

ALTER TABLE IF EXISTS sigd_auth.sesion_usuario
  ADD COLUMN IF NOT EXISTS motivo_revocacion TEXT;

CREATE INDEX IF NOT EXISTS idx_sesion_usuario_activa_usuario
  ON sigd_auth.sesion_usuario (id_usuario, id_sesion)
  WHERE revocado_en IS NULL;
