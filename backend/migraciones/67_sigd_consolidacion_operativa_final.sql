-- =============================================================================
-- MIGRACIÓN 67 · CONSOLIDACIÓN OPERATIVA FINAL (VENTAS, ALQUILERES, CAJA,
-- HORARIOS ACADÉMICOS SEC Y DIFERENCIACIÓN DE DATOS DE PRUEBA CONTROLADOS)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- 100% aditiva e idempotente. Preserva íntegramente registros históricos.
-- =============================================================================

-- 1. Seguimiento de entrega efectiva y trazabilidad de pruebas en Pagos Directos en Caja
ALTER TABLE sigd_tes.pago_directo_registro
  ADD COLUMN IF NOT EXISTS entregado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS entregado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  ADD COLUMN IF NOT EXISTS observacion_entrega TEXT NULL,
  ADD COLUMN IF NOT EXISTS es_prueba_controlada BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Verificación formal de horarios académicos por Secretaría Académica (SEC) en alquileres
--    de ambientes académicos (Aulas SUZ26-013, Auditorio SUZ26-016, Laboratorios SUZ26-017)
ALTER TABLE sigd_tra.disponibilidad_tramite
  ADD COLUMN IF NOT EXISTS horarios_sec_verificados BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS horarios_sec_verificado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  ADD COLUMN IF NOT EXISTS horarios_sec_verificado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS horarios_sec_observacion TEXT NULL;

-- 3. Diferenciación explícita de recursos alquilables confirmados vs catálogo base de prueba
ALTER TABLE sigd_tra.recurso_alquilable
  ADD COLUMN IF NOT EXISTS origen_registro VARCHAR(30) NOT NULL DEFAULT 'CATALOGO_BASE_PRUEBA',
  ADD COLUMN IF NOT EXISTS observaciones TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_recurso_alquilable_origen_registro'
  ) THEN
    ALTER TABLE sigd_tra.recurso_alquilable
      ADD CONSTRAINT ck_recurso_alquilable_origen_registro
      CHECK (origen_registro IN ('INSTITUCIONAL_CONFIRMADO', 'CATALOGO_BASE_PRUEBA'));
  END IF;
END $$;
