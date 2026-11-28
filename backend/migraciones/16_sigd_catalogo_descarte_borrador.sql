-- Migración 16: Soporte Estructurado y Auditoría WORM para Descarte Lógico de Borradores
-- Aditiva e idempotente. No modifica ni elimina registros existentes.

CREATE SCHEMA IF NOT EXISTS sigd_doc;

-- 1. Incorporar operación específica en el ENUM de auditoría fuera de bloques que la usen
ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE IF NOT EXISTS 'DESCARTAR_BORRADOR';

-- 2. Columnas auditables de descarte lógico en sigd_doc.catalogo_borrador
ALTER TABLE sigd_doc.catalogo_borrador
  ADD COLUMN IF NOT EXISTS descartado_por UUID NULL,
  ADD COLUMN IF NOT EXISTS descartado_por_nombre TEXT NULL,
  ADD COLUMN IF NOT EXISTS descartado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS motivo_descarte TEXT NULL;

CREATE INDEX IF NOT EXISTS ix_catalogo_borrador_descartado_en
  ON sigd_doc.catalogo_borrador (codigo_catalogo, descartado_en DESC)
  WHERE estado = 'DESCARTADO';
