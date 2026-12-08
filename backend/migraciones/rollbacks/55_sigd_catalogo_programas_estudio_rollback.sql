-- ==============================================================================
-- Rollback Seguro de Migración 55: Catálogo de Programas de Estudio
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- REGLAS DE SEGURIDAD DEFENSIVA:
-- 1. NO utiliza DROP TABLE ... CASCADE para impedir la destrucción no advertida
--    de dependencias futuras o tablas operativas.
-- 2. Inspecciona el catálogo de claves foráneas activas y ABORTA con excepción
--    si existen tablas o registros dependientes (comportamiento fail-closed).
-- 3. Orden estricto de reversión: La Migración 55 debe revertirse ANTES que la
--    Migración 54 (orden LIFO), preservando la integridad de coordinaciones en sigd_org.area.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_fk_count INT := 0;
    v_tablas_dep TEXT := '';
BEGIN
    -- 1. Verificar si la tabla existe previamente
    IF to_regclass('sigd_org.programa_estudio') IS NULL THEN
        RAISE NOTICE 'La tabla sigd_org.programa_estudio no existe. Nada que revertir.';
        RETURN;
    END IF;

    -- 2. Comprobar dependencias de claves foráneas externas hacia sigd_org.programa_estudio
    SELECT count(*), COALESCE(string_agg(cl.relname || '.' || a.attname, ', '), '')
      INTO v_fk_count, v_tablas_dep
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
      JOIN pg_attribute a ON a.attnum = ANY(c.conkey) AND a.attrelid = c.conrelid
     WHERE c.confrelid = 'sigd_org.programa_estudio'::regclass
       AND c.contype = 'f'
       AND cl.relname != 'programa_estudio';

    IF v_fk_count > 0 THEN
        RAISE EXCEPTION 'ROLLBACK_55_BLOQUEADO: No se puede eliminar sigd_org.programa_estudio porque existen dependencias foráneas activas en: % (Total: %). Revierta primero las migraciones o tablas dependientes.',
            v_tablas_dep, v_fk_count;
    END IF;

    -- 3. Eliminar índices dedicados si existieran
    DROP INDEX IF EXISTS sigd_org.idx_programa_denominaciones_gin;
    DROP INDEX IF EXISTS sigd_org.idx_programa_estado;
    DROP INDEX IF EXISTS sigd_org.idx_programa_area_coord;

    -- 4. Eliminar la tabla con RESTRICT estricto (garantía de integridad sin borrado en cascada)
    DROP TABLE sigd_org.programa_estudio RESTRICT;

    RAISE NOTICE 'Rollback de Migración 55 ejecutado de forma segura y verificada (RESTRICT).';
END $$;

COMMIT;
