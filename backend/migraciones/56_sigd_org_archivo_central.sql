-- =============================================================================
-- Migración 56: Garantizar unidad orgánica Archivo Central (AC) bajo SEC
-- =============================================================================
-- Propósito:
--   Asegurar de forma idempotente la existencia de la unidad orgánica
--   "Archivo Central" (codigo = 'AC', dependiente de Secretaría Académica 'SEC')
--   en el organigrama institucional de Render para conservar las asignaciones
--   originales del SIGD local (archivero.demo y tesorero.personal).
-- =============================================================================

DO $$
DECLARE
  v_inst_id UUID;
  v_sec_id  UUID;
BEGIN
  SELECT institucion_id INTO v_inst_id
    FROM sigd_org.institucion
   WHERE codigo = 'IESTP_SUIZA' AND activo = TRUE
   LIMIT 1;

  SELECT area_id INTO v_sec_id
    FROM sigd_org.area
   WHERE codigo = 'SEC'
     AND (v_inst_id IS NULL OR institucion_id = v_inst_id)
   LIMIT 1;

  IF NOT EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'AC') THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'sigd_org' AND table_name = 'area' AND column_name = 'institucion_id'
    ) AND v_inst_id IS NOT NULL THEN
      INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, vigente, institucion_id)
      VALUES ('AC', 'Archivo Central', v_sec_id, TRUE, v_inst_id);
    ELSE
      INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, vigente)
      VALUES ('AC', 'Archivo Central', v_sec_id, TRUE);
    END IF;
  END IF;
END $$;
