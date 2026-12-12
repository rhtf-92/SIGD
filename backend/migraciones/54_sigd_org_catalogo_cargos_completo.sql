-- =============================================================================
-- MIGRACIÓN 54: CATÁLOGO COMPLETO DE CARGOS INSTITUCIONALES (sigd_org.cargo)
-- =============================================================================
-- La migración 44 sembró únicamente 13 cargos (JEFE_UA, JEFE_ADM, TESORERO,
-- RESP_TI, etc.), omitiendo 5 cargos operativos presentes en el entorno local
-- sigd_jacobo_demo: DIR_GEN, OP_MP, SEC_ACAD, COORDINADOR_ACADEMICO y
-- SECRETARIA_APOYO.
-- Sin DIR_GEN, sigd_org.facultad_despacho no puede vincular al Director General
-- y /api/v1/firma/pendientes devuelve 403 USER_CANNOT_SIGN.
-- Esta migración siembra idempotentemente los 18 cargos canónicos.
-- =============================================================================

DO $$
DECLARE
  v_institucion_id UUID;
BEGIN
  SELECT institucion_id
    INTO v_institucion_id
    FROM sigd_org.institucion
   WHERE codigo = 'IESTP_SUIZA'
     AND activo = TRUE
   LIMIT 1;

  IF v_institucion_id IS NULL THEN
    SELECT institucion_id
      INTO v_institucion_id
      FROM sigd_org.institucion
     ORDER BY creado_en ASC
     LIMIT 1;
  END IF;

  IF v_institucion_id IS NULL THEN
    RAISE EXCEPTION 'No existe institución activa en sigd_org.institucion para poblar sigd_org.cargo.';
  END IF;

  INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente, institucion_id)
  VALUES
    ('DIR_GEN', 'Director General', 'Máxima autoridad institucional y representante legal del IESTP Suiza', TRUE, v_institucion_id),
    ('SEC_ACAD', 'Secretario Académico', 'Responsable de Secretaría Académica, registros, actas y certificación de estudios', TRUE, v_institucion_id),
    ('OP_MP', 'Operador Mesa de Partes', 'Responsable de recepción, registro, foliación y derivación en Mesa de Partes', TRUE, v_institucion_id),
    ('COORDINADOR_ACADEMICO', 'Coordinador Académico', 'Coordinador de programa o área académica', TRUE, v_institucion_id),
    ('SECRETARIA_APOYO', 'Secretaria de Apoyo', 'Personal de apoyo administrativo y secretarial', TRUE, v_institucion_id),
    ('COORD_CAL', 'Coordinador de Área de Calidad', 'Responsable de aseguramiento de la calidad y mejora continua', TRUE, v_institucion_id),
    ('JEFE_ADM', 'Jefe de Unidad Administrativa', 'Responsable de gestión administrativa, recursos y soporte operativo', TRUE, v_institucion_id),
    ('JEFE_UA', 'Jefe de Unidad Académica', 'Responsable de conducción y articulación de la Unidad Académica', TRUE, v_institucion_id),
    ('JEFE_UBE', 'Jefe de Unidad de Bienestar y Empleabilidad', 'Responsable de bienestar estudiantil, seguimiento de egresados y empleabilidad', TRUE, v_institucion_id),
    ('JEFE_UFC', 'Jefe de Unidad de Formación Continua', 'Responsable de cursos de extensión y formación continua institucional', TRUE, v_institucion_id),
    ('JEFE_UI', 'Jefe de Unidad de Investigación', 'Responsable de gestión de investigación aplicada e innovación tecnológica', TRUE, v_institucion_id),
    ('RESP_ABAST', 'Responsable de Abastecimiento', 'Responsable de logística, adquisiciones y abastecimiento', TRUE, v_institucion_id),
    ('RESP_CP', 'Responsable de Contabilidad y Presupuesto', 'Responsable de ejecución presupuestal y contabilidad institucional', TRUE, v_institucion_id),
    ('RESP_PAT', 'Responsable de Patrimonio', 'Responsable de inventario, control y registro patrimonial', TRUE, v_institucion_id),
    ('RESP_PER', 'Responsable de Personal', 'Responsable de gestión de personal y legajos institucionales', TRUE, v_institucion_id),
    ('RESP_SG', 'Responsable de Servicios Generales', 'Responsable de mantenimiento, infraestructura física y servicios generales', TRUE, v_institucion_id),
    ('RESP_TI', 'Responsable de Soporte Informático', 'Responsable de infraestructura tecnológica y soporte informático', TRUE, v_institucion_id),
    ('TESORERO', 'Tesorero', 'Responsable de Tesorería, recaudación y custodia financiera', TRUE, v_institucion_id)
  ON CONFLICT (codigo) DO UPDATE
    SET nombre = EXCLUDED.nombre,
        descripcion = COALESCE(NULLIF(TRIM(sigd_org.cargo.descripcion), ''), EXCLUDED.descripcion),
        vigente = TRUE;
END $$;
