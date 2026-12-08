-- ==============================================================================
-- Rollback Seguro de Migración 57: Vinculación Canónica de Programa de Estudios con Expedientes
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- REGLAS DE SEGURIDAD DEFENSIVA Y FAIL-CLOSED:
-- 1. NO elimina la columna programa_estudios_id si existen expedientes que contengan
--    valores no nulos (programa_estudios_id IS NOT NULL). ABORTA con excepción descriptiva.
-- 2. Cero CASCADE: Utiliza RESTRICT para impedir la destrucción no advertida de
--    vistas, índices adicionales o dependencias estructurales.
-- 3. Orden estricto de reversión LIFO: Esta reversión debe ejecutarse ANTES de revertir
--    la Migración 55 (Catálogo de Programas de Estudio), preservando la integridad referencial.
-- 4. Atomicidad transaccional: Si se detectan datos académicos, la transacción aborta
--    completamente sin efectos parciales (el índice y la columna permanecen intactos).
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_col_existe BOOLEAN;
    v_count_vinculados INT := 0;
    v_ejemplos_codigos TEXT := '';
BEGIN
    -- 1. Verificar si la columna existe previamente
    SELECT EXISTS (
        SELECT 1
          FROM information_schema.columns
         WHERE table_schema = 'sigd_tra'
           AND table_name = 'expediente'
           AND column_name = 'programa_estudios_id'
    ) INTO v_col_existe;

    IF NOT v_col_existe THEN
        RAISE NOTICE 'La columna sigd_tra.expediente.programa_estudios_id no existe. Nada que revertir.';
        RETURN;
    END IF;

    -- 2. FAIL-CLOSED: Verificar si existen expedientes con programa de estudios vinculado
    SELECT count(*), COALESCE(string_agg(codigo_expediente, ', '), '')
      INTO v_count_vinculados, v_ejemplos_codigos
      FROM (
        SELECT codigo_expediente
          FROM sigd_tra.expediente
         WHERE programa_estudios_id IS NOT NULL
         ORDER BY codigo_expediente
         LIMIT 5
      ) sub;

    IF v_count_vinculados > 0 THEN
        -- Obtenemos el total exacto si hay más de 5
        SELECT count(*) INTO v_count_vinculados FROM sigd_tra.expediente WHERE programa_estudios_id IS NOT NULL;

        RAISE EXCEPTION 'ROLLBACK_57_BLOQUEADO: No se puede eliminar la columna programa_estudios_id porque existen % expedientes con vinculación académica activa (Ejemplos: %). Eliminar esta columna causaría pérdida irreversible de datos institucionales. Operación abortada.',
            v_count_vinculados, v_ejemplos_codigos;
    END IF;

    -- 3. Eliminar índice B-tree asociado
    DROP INDEX IF EXISTS sigd_tra.idx_tra_expediente_programa_estudios_id;

    -- 4. Eliminar columna con cláusula RESTRICT (falla si existiera alguna dependencia imprevista)
    ALTER TABLE sigd_tra.expediente
      DROP COLUMN programa_estudios_id RESTRICT;

    RAISE NOTICE 'Rollback de Migración 57 ejecutado exitosamente: columna programa_estudios_id e índice eliminados sin pérdida de datos.';
END $$;

COMMIT;
