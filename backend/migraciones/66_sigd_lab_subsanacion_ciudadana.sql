-- =============================================================================
-- SIGD - Migración M66 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 2: Subsanación Ciudadana de Expedientes (Trazabilidad, Constancias y Avisos)
--
-- OBJETIVOS:
--   1. Agregar columnas aditivas instantáneas (nullable / DEFAULT const) a
--      `sigd_rut.expediente_observacion` sin reescritura de tabla ni locks prolongados:
--        - `numero_constancia` (código trazable de subsanación)
--        - `canal_subsanacion` (CUENTA_AUTENTICADA | CONSULTA_VERIFICADA_OTP | VENTANILLA_MESA_PARTES)
--        - `documentos_subsanacion` (metadatos JSONB de PDFs presentados al subsanar)
--        - `fecha_limite_subsanacion` (plazo referencial LPAG Art. 136 / observación)
--   2. Ampliar `entrega_registro_envio_tipo_correo_check` para auditar envíos SMTP
--      idempotentes de observación, confirmación de subsanación y alerta interna.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M66] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Columnas aditivas e idempotentes en sigd_rut.expediente_observacion
ALTER TABLE sigd_rut.expediente_observacion
  ADD COLUMN IF NOT EXISTS numero_constancia VARCHAR(60),
  ADD COLUMN IF NOT EXISTS canal_subsanacion VARCHAR(40),
  ADD COLUMN IF NOT EXISTS documentos_subsanacion JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS fecha_limite_subsanacion TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_exp_obs_constancia
  ON sigd_rut.expediente_observacion (numero_constancia)
  WHERE numero_constancia IS NOT NULL;

-- 2. Ampliar tipos de correo auditables en sigd_tra.entrega_registro_envio
ALTER TABLE sigd_tra.entrega_registro_envio
  DROP CONSTRAINT IF EXISTS entrega_registro_envio_tipo_correo_check;

ALTER TABLE sigd_tra.entrega_registro_envio
  ADD CONSTRAINT entrega_registro_envio_tipo_correo_check
  CHECK (tipo_correo::text = ANY (ARRAY[
    'VERIFICACION_CONTACTO',
    'RESULTADO_DISPONIBLE',
    'TICKET_PRESENCIAL',
    'AVISO_OBSERVACION',
    'CONFIRMACION_SUBSANACION',
    'ALERTA_INTERNA_SUBSANACION'
  ]::text[]));
