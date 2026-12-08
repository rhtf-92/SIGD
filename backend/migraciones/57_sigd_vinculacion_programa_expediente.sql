-- ==============================================================================
-- Migración 57: Vinculación Canónica de Programa de Estudios con Expedientes
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- OBJETIVO:
-- Establecer la relación relacional estricta entre los 11 programas de estudio
-- oficiales vigentes (sigd_org.programa_estudio, Migración 55) y los expedientes
-- del SIGD (sigd_tra.expediente) mediante una clave foránea canónica nullable.
--
-- PRINCIPIOS DE RIGOR TÉCNICO E INSTITUCIONAL:
-- 1. Compatibilidad Retroactiva Inalterable: Los expedientes preexistentes e históricos
--    conservan 'programa_estudios_id = NULL', garantizando cero disrupción en WORM.
-- 2. Integridad Referencial Estricta: ON DELETE RESTRICT previene la eliminación
--    involuntaria de programas de estudio que cuenten con expedientes asociados.
-- 3. Rendimiento en Producción: Se crea índice B-tree sobre la clave foránea para
--    optimizar consultas de bandejas por carrera y derivaciones a coordinaciones.
-- 4. Seguridad Operativa: Sentencia DDL aditiva sin default que no provoca reescritura
--    de tabla ni bloqueos de tabla ("Table Lock") prolongados en PostgreSQL.
-- 5. No Duplicación: sigd_tra.expediente es la fuente única canónica de la relación.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_tabla_prog_existe BOOLEAN;
    v_tabla_exp_existe  BOOLEAN;
BEGIN
    -- 1. PRECONDICIONES: Validar existencia de sigd_org.programa_estudio (Migración 55)
    SELECT EXISTS (
        SELECT 1
          FROM information_schema.tables
         WHERE table_schema = 'sigd_org'
           AND table_name = 'programa_estudio'
    ) INTO v_tabla_prog_existe;

    IF NOT v_tabla_prog_existe THEN
        RAISE EXCEPTION 'MIGRACION_57_ERROR: La tabla sigd_org.programa_estudio no existe. Aplique primero la Migración 55.';
    END IF;

    -- 2. PRECONDICIONES: Validar existencia de sigd_tra.expediente
    SELECT EXISTS (
        SELECT 1
          FROM information_schema.tables
         WHERE table_schema = 'sigd_tra'
           AND table_name = 'expediente'
    ) INTO v_tabla_exp_existe;

    IF NOT v_tabla_exp_existe THEN
        RAISE EXCEPTION 'MIGRACION_57_ERROR: La tabla sigd_tra.expediente no existe.';
    END IF;

    -- 3. DDL: Incorporar columna canónica nullable programa_estudios_id
    IF NOT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'sigd_tra'
           AND table_name = 'expediente'
           AND column_name = 'programa_estudios_id'
    ) THEN
        ALTER TABLE sigd_tra.expediente
          ADD COLUMN programa_estudios_id UUID REFERENCES sigd_org.programa_estudio(programa_id) ON DELETE RESTRICT;

        COMMENT ON COLUMN sigd_tra.expediente.programa_estudios_id IS
          'Clave foránea canónica al programa de estudios oficial vigente del IESTP Suiza (sigd_org.programa_estudio). NULL en trámites generales y expedientes históricos.';
    END IF;

    -- 4. ÍNDICE: Optimización B-tree sobre la clave foránea
    CREATE INDEX IF NOT EXISTS idx_tra_expediente_programa_estudios_id
      ON sigd_tra.expediente (programa_estudios_id);

END $$;

COMMIT;
