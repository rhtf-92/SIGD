-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 44:
-- Integración Definida de Estructura Organizacional, Coordinaciones de
-- Programas de Estudio y Cargos Institucionales (Configuración Inicial SIGD)
--
-- Reglas aplicadas:
--   1. Aditiva, idempotente y transaccional (compatible con runner DDL > 21).
--   2. Conserva intactos los UUID, referencias y expedientes de DG, MP, SEC y AC.
--   3. Propaga path y nivel a descendientes (AC) al integrar SEC bajo DG sin
--      deshabilitar triggers.
--   4. Vincula las 11 coordinaciones con sigd_org.programa_estudio garantizando
--      aislamiento multi-institucional mediante FK compuesta.
--   5. Preserva los 5 cargos y 14 asignaciones existentes; agrega 13 cargos nuevos
--      sin crear personas, roles ni asignaciones ficticias.
-- ============================================================================

DO $m44_fk_prep$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'sigd_org.programa_estudio'::regclass
       AND conname = 'uq_programa_estudio_id_institucion'
  ) THEN
    ALTER TABLE sigd_org.programa_estudio
      ADD CONSTRAINT uq_programa_estudio_id_institucion UNIQUE (programa_id, institucion_id);
  END IF;
END
$m44_fk_prep$;

ALTER TABLE sigd_org.area
  ADD COLUMN IF NOT EXISTS programa_id UUID NULL;

DO $m44_area_fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'sigd_org.area'::regclass
       AND conname = 'fk_area_programa_estudio_institucion'
  ) THEN
    ALTER TABLE sigd_org.area
      ADD CONSTRAINT fk_area_programa_estudio_institucion
      FOREIGN KEY (programa_id, institucion_id)
      REFERENCES sigd_org.programa_estudio(programa_id, institucion_id)
      ON DELETE RESTRICT;
  END IF;
END
$m44_area_fk$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_area_institucion_programa_id
  ON sigd_org.area (institucion_id, programa_id)
  WHERE programa_id IS NOT NULL;

CREATE OR REPLACE FUNCTION sigd_org.fn_area_propagar_path_descendientes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, sigd_org, public
AS $func$
BEGIN
  IF NEW.path IS DISTINCT FROM OLD.path OR NEW.nivel IS DISTINCT FROM OLD.nivel THEN
    UPDATE sigd_org.area d
       SET path = NEW.path || subpath(d.path, nlevel(OLD.path)),
           nivel = NEW.nivel + (d.nivel - OLD.nivel)
     WHERE d.institucion_id = NEW.institucion_id
       AND d.area_id <> NEW.area_id
       AND d.path <@ OLD.path;
  END IF;
  RETURN NULL;
END;
$func$;

DROP TRIGGER IF EXISTS tr_area_propagar_path_descendientes ON sigd_org.area;
CREATE TRIGGER tr_area_propagar_path_descendientes
  AFTER UPDATE OF path, nivel ON sigd_org.area
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_area_propagar_path_descendientes();

DO $seed44$
DECLARE
  v_institucion_id UUID;
  v_dg_id UUID;
  v_sec_id UUID;
  v_ua_id UUID;
  v_adm_id UUID;
BEGIN
  SELECT institucion_id
    INTO v_institucion_id
    FROM sigd_org.institucion
   WHERE codigo = 'IESTP_SUIZA'
     AND activo = TRUE
   LIMIT 1;

  IF v_institucion_id IS NULL THEN
    RAISE EXCEPTION 'MIGRACION_44_INSTITUCION_NO_ENCONTRADA: No existe institución activa IESTP_SUIZA.';
  END IF;

  -- Garantizar áreas base en despliegues sobre base nueva (idempotente)
  INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
  VALUES
    ('DG',  'Dirección General',    NULL, v_institucion_id, TRUE),
    ('SEC', 'Secretaría Académica', NULL, v_institucion_id, TRUE),
    ('MP',  'Mesa de Partes',       NULL, v_institucion_id, TRUE)
  ON CONFLICT (codigo) DO NOTHING;

  SELECT area_id INTO v_dg_id
    FROM sigd_org.area
   WHERE institucion_id = v_institucion_id AND codigo = 'DG'
   LIMIT 1;

  SELECT area_id INTO v_sec_id
    FROM sigd_org.area
   WHERE institucion_id = v_institucion_id AND codigo = 'SEC'
   LIMIT 1;

  IF v_dg_id IS NULL OR v_sec_id IS NULL THEN
    RAISE EXCEPTION 'MIGRACION_44_AREAS_BASE_FALTANTES: Se requieren DG y SEC vigentes en sigd_org.area.';
  END IF;

  -- 1. Integrar SEC bajo DG preservando UUID y propagando path y nivel a AC via trigger
  UPDATE sigd_org.area
     SET area_padre_id = v_dg_id
   WHERE area_id = v_sec_id
     AND institucion_id = v_institucion_id
     AND area_padre_id IS NULL;

  -- 2. Unidades académicas directas bajo DG
  INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
  VALUES
    ('UA',  'Unidad Académica',                    v_dg_id, v_institucion_id, TRUE),
    ('UBE', 'Unidad de Bienestar y Empleabilidad', v_dg_id, v_institucion_id, TRUE),
    ('UI',  'Unidad de Investigación',             v_dg_id, v_institucion_id, TRUE),
    ('UFC', 'Unidad de Formación Continua',        v_dg_id, v_institucion_id, TRUE),
    ('CAL', 'Área de Calidad',                     v_dg_id, v_institucion_id, TRUE),
    ('ADM', 'Unidad Administrativa',               v_dg_id, v_institucion_id, TRUE)
  ON CONFLICT (codigo) DO NOTHING;

  SELECT area_id INTO v_ua_id
    FROM sigd_org.area
   WHERE institucion_id = v_institucion_id AND codigo = 'UA'
   LIMIT 1;

  SELECT area_id INTO v_adm_id
    FROM sigd_org.area
   WHERE institucion_id = v_institucion_id AND codigo = 'ADM'
   LIMIT 1;

  -- 3. 11 Coordinaciones académicas bajo UA vinculadas referencialmente a sigd_org.programa_estudio
  INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, programa_id, vigente)
  SELECT c.codigo_area,
         c.nombre_area,
         v_ua_id,
         v_institucion_id,
         pe.programa_id,
         TRUE
    FROM (
      VALUES
        ('COORD_AOT',  'Coordinación de Administración de Operaciones Turísticas', 'AOT'),
        ('COORD_ASAD', 'Coordinación de Asistencia Administrativa',                'ASAD'),
        ('COORD_CCIV', 'Coordinación de Construcción Civil',                       'CCIV'),
        ('COORD_CONT', 'Coordinación de Contabilidad',                             'CONT'),
        ('COORD_DSI',  'Coordinación de Desarrollo de Sistemas de Información',    'DSI'),
        ('COORD_EIND', 'Coordinación de Electricidad Industrial',                  'EIND'),
        ('COORD_ENF',  'Coordinación de Enfermería Técnica',                       'ENF'),
        ('COORD_GAD',  'Coordinación de Gestión Administrativa',                   'GAD'),
        ('COORD_MAUT', 'Coordinación de Mecatrónica Automotriz',                   'MAUT'),
        ('COORD_MFOR', 'Coordinación de Manejo Forestal',                          'MFOR'),
        ('COORD_PAGR', 'Coordinación de Producción Agropecuaria',                  'PAGR')
    ) AS c(codigo_area, nombre_area, codigo_programa)
    JOIN sigd_org.programa_estudio pe
      ON pe.institucion_id = v_institucion_id
     AND pe.codigo = c.codigo_programa
     AND pe.vigente = TRUE
  ON CONFLICT (codigo) DO NOTHING;

  -- 4. 7 Unidades administrativas bajo ADM
  INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
  VALUES
    ('TES',   'Tesorería',                  v_adm_id, v_institucion_id, TRUE),
    ('CP',    'Contabilidad y Presupuesto', v_adm_id, v_institucion_id, TRUE),
    ('PAT',   'Patrimonio',                 v_adm_id, v_institucion_id, TRUE),
    ('PER',   'Área de Personal',           v_adm_id, v_institucion_id, TRUE),
    ('TI',    'Soporte Informático',        v_adm_id, v_institucion_id, TRUE),
    ('ABAST', 'Abastecimiento',             v_adm_id, v_institucion_id, TRUE),
    ('SG',    'Servicios Generales',        v_adm_id, v_institucion_id, TRUE)
  ON CONFLICT (codigo) DO NOTHING;

  -- 5. 13 Cargos institucionales nuevos (preservando los 5 existentes sin duplicados)
  INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente, institucion_id)
  VALUES
    ('JEFE_UA',    'Jefe de Unidad Académica',                  'Responsable de conducción y articulación de la Unidad Académica', TRUE, v_institucion_id),
    ('JEFE_UBE',   'Jefe de Unidad de Bienestar y Empleabilidad','Responsable de bienestar estudiantil, seguimiento de egresados y empleabilidad', TRUE, v_institucion_id),
    ('JEFE_UI',    'Jefe de Unidad de Investigación',           'Responsable de gestión de investigación aplicada e innovación tecnológica', TRUE, v_institucion_id),
    ('JEFE_UFC',   'Jefe de Unidad de Formación Continua',      'Responsable de cursos de extensión y formación continua institucional', TRUE, v_institucion_id),
    ('COORD_CAL',  'Coordinador de Área de Calidad',            'Responsable de aseguramiento de la calidad y mejora continua', TRUE, v_institucion_id),
    ('JEFE_ADM',   'Jefe de Unidad Administrativa',             'Responsable de gestión administrativa, recursos y soporte operativo', TRUE, v_institucion_id),
    ('TESORERO',   'Tesorero',                                  'Responsable de Tesorería, recaudación y custodia financiera', TRUE, v_institucion_id),
    ('RESP_CP',    'Responsable de Contabilidad y Presupuesto', 'Responsable de ejecución presupuestal y contabilidad institucional', TRUE, v_institucion_id),
    ('RESP_PAT',   'Responsable de Patrimonio',                 'Responsable de inventario, control y registro patrimonial', TRUE, v_institucion_id),
    ('RESP_PER',   'Responsable de Personal',                   'Responsable de gestión de personal y legajos institucionales', TRUE, v_institucion_id),
    ('RESP_TI',    'Responsable de Soporte Informático',        'Responsable de infraestructura tecnológica y soporte informático', TRUE, v_institucion_id),
    ('RESP_ABAST', 'Responsable de Abastecimiento',             'Responsable de logística, adquisiciones y abastecimiento', TRUE, v_institucion_id),
    ('RESP_SG',    'Responsable de Servicios Generales',        'Responsable de mantenimiento, infraestructura física y servicios generales', TRUE, v_institucion_id)
  ON CONFLICT (codigo) DO NOTHING;
END
$seed44$;
