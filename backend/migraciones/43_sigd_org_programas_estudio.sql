-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 43:
-- Catálogo Institucional de Programas de Estudio y Denominaciones Históricas
--
-- Reglas aplicadas:
--   1. Idempotente, aditiva y transaccional (compatible con runner DDL > 21).
--   2. Reutiliza sigd_org.institucion y sigd_auth.cuenta_usuario sin modificar M40/M41/M42.
--   3. Consolida los 11 programas vigentes del IESTP «Suiza» y sus 5 alias históricos.
--   4. ADE no se registra como programa vigente independiente; queda asociado
--      históricamente a GAD (Gestión Administrativa).
--   5. Protege contra eliminación física cuando existan referencias históricas.
-- ============================================================================

CREATE TABLE IF NOT EXISTS sigd_org.programa_estudio (
  programa_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  codigo VARCHAR(20) NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  descripcion TEXT NULL,
  vigente BOOLEAN NOT NULL DEFAULT TRUE,
  creado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_programa_estudio_institucion_codigo UNIQUE (institucion_id, codigo),
  CONSTRAINT uq_programa_estudio_institucion_nombre UNIQUE (institucion_id, nombre),
  CONSTRAINT chk_programa_estudio_codigo CHECK (codigo ~ '^[A-Z0-9_]{2,20}$'),
  CONSTRAINT chk_programa_estudio_nombre CHECK (length(btrim(nombre)) >= 3)
);

CREATE TABLE IF NOT EXISTS sigd_org.programa_denominacion_historica (
  denominacion_historica_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  programa_id UUID NOT NULL REFERENCES sigd_org.programa_estudio(programa_id) ON DELETE RESTRICT,
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  codigo_historico VARCHAR(20) NULL,
  nombre_historico VARCHAR(160) NOT NULL,
  observaciones VARCHAR(250) NULL,
  vigente BOOLEAN NOT NULL DEFAULT TRUE,
  creado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_programa_hist_codigo CHECK (codigo_historico IS NULL OR codigo_historico ~ '^[A-Z0-9_]{2,20}$'),
  CONSTRAINT chk_programa_hist_nombre CHECK (length(btrim(nombre_historico)) >= 3)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_programa_hist_institucion_nombre_norm
  ON sigd_org.programa_denominacion_historica (institucion_id, upper(btrim(nombre_historico)));

CREATE UNIQUE INDEX IF NOT EXISTS ux_programa_hist_institucion_codigo_norm
  ON sigd_org.programa_denominacion_historica (institucion_id, upper(btrim(codigo_historico)))
  WHERE codigo_historico IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_programa_estudio_institucion_vigente
  ON sigd_org.programa_estudio (institucion_id, vigente, nombre);

CREATE INDEX IF NOT EXISTS ix_programa_hist_programa_vigente
  ON sigd_org.programa_denominacion_historica (programa_id, vigente);

CREATE OR REPLACE FUNCTION sigd_org.fn_proteger_programa_estudio_no_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, sigd_org, sigd_auth
AS $func$
DECLARE
  v_usos_vinculo bigint := 0;
BEGIN
  IF to_regclass('sigd_auth.vinculo_institucional') IS NOT NULL THEN
    EXECUTE 'SELECT COUNT(*) FROM sigd_auth.vinculo_institucional WHERE institucion_id = $1 AND programa_codigo = $2'
       INTO v_usos_vinculo
      USING OLD.institucion_id, OLD.codigo;

    IF v_usos_vinculo > 0 THEN
      RAISE EXCEPTION
        'PROGRAMA_EN_USO_HISTORICO: No se permite eliminar físicamente el programa % porque registra % vínculo(s) institucionales asociados.',
        OLD.codigo, v_usos_vinculo
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RAISE EXCEPTION
    'BORRADO_FISICO_PROHIBIDO_PROGRAMA: No se permite eliminar físicamente registros de sigd_org.programa_estudio (%). Utilice vigente = FALSE.',
    OLD.codigo
    USING ERRCODE = '23514';
END;
$func$;

DROP TRIGGER IF EXISTS tr_proteger_programa_estudio_no_delete ON sigd_org.programa_estudio;
CREATE TRIGGER tr_proteger_programa_estudio_no_delete
  BEFORE DELETE ON sigd_org.programa_estudio
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_proteger_programa_estudio_no_delete();

DO $seed43$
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
    RAISE EXCEPTION 'MIGRACION_43_INSTITUCION_NO_ENCONTRADA: No existe institución activa IESTP_SUIZA en sigd_org.institucion.';
  END IF;

  INSERT INTO sigd_org.programa_estudio (institucion_id, codigo, nombre, descripcion, vigente)
  VALUES
    (v_institucion_id, 'AOT',  'Administración de Operaciones Turísticas', 'Hotelería, turismo amazónico y gestión de servicios', TRUE),
    (v_institucion_id, 'ASAD', 'Asistencia Administrativa',                'Gestión documental, archivo institucional y soporte ejecutivo', TRUE),
    (v_institucion_id, 'CONT', 'Contabilidad',                             'Tributación, auditoría y estados financieros', TRUE),
    (v_institucion_id, 'CCIV', 'Construcción Civil',                       'Topografía, edificaciones, obras viales y saneamiento', TRUE),
    (v_institucion_id, 'DSI',  'Desarrollo de Sistemas de Información',    'Desarrollo de software, bases de datos y redes informáticas', TRUE),
    (v_institucion_id, 'EIND', 'Electricidad Industrial',                  'Sistemas electrotécnicos, automatización y mantenimiento industrial', TRUE),
    (v_institucion_id, 'ENF',  'Enfermería Técnica',                       'Salud pública, atención integral y cuidados comunitarios', TRUE),
    (v_institucion_id, 'GAD',  'Gestión Administrativa',                   'Gestión empresarial, finanzas y emprendimiento', TRUE),
    (v_institucion_id, 'MFOR', 'Manejo Forestal',                          'Conservación ambiental, silvicultura e industrias madereras', TRUE),
    (v_institucion_id, 'MAUT', 'Mecatrónica Automotriz',                   'Diagnóstico electrónico, motores térmicos y electromovilidad', TRUE),
    (v_institucion_id, 'PAGR', 'Producción Agropecuaria',                  'Cultivos tropicales, zootecnia y sanidad agropecuaria', TRUE)
  ON CONFLICT (institucion_id, codigo) DO NOTHING;

  INSERT INTO sigd_org.programa_denominacion_historica (programa_id, institucion_id, codigo_historico, nombre_historico, observaciones, vigente)
  SELECT pe.programa_id,
         pe.institucion_id,
         h.codigo_historico,
         h.nombre_historico,
         h.observaciones,
         TRUE
    FROM (
      VALUES
        ('AOT',  NULL,  'Guía Oficial de Turismo',     'Denominación histórica asociada a Administración de Operaciones Turísticas'),
        ('ASAD', NULL,  'Secretariado Ejecutivo',      'Denominación histórica asociada a Asistencia Administrativa'),
        ('DSI',  NULL,  'Computación e Informática',   'Denominación histórica asociada a Desarrollo de Sistemas de Información'),
        ('GAD',  'ADE', 'Administración de Empresas',  'Denominación y código técnico histórico ADE asociado a Gestión Administrativa'),
        ('MAUT', NULL,  'Mecánica Automotriz',         'Denominación histórica asociada a Mecatrónica Automotriz')
    ) AS h(codigo_programa, codigo_historico, nombre_historico, observaciones)
    JOIN sigd_org.programa_estudio pe
      ON pe.institucion_id = v_institucion_id
     AND pe.codigo = h.codigo_programa
  ON CONFLICT DO NOTHING;
END
$seed43$;
