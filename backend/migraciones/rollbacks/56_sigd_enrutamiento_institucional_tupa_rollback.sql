-- ==============================================================================
-- Rollback Seguro de Migración 56: Enrutamiento Institucional TUPA
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- REGLAS DE SEGURIDAD DEFENSIVA:
-- 1. NO utiliza DROP TABLE ni TRUNCATE.
-- 2. Restaura exactamente las asignaciones previas de unidades (Migración 46/48)
--    reconvirtiendo unidad_receptora_id, unidad_financiera_id, unidad_responsable_id
--    y unidad_resolutiva_id a las áreas base DIR y SDA.
-- 3. Libera todas las claves foráneas hacia MP, TES, SEC_ACAD y CI, permitiendo
--    que la posterior reversión de la Migración 54 (orden LIFO) se ejecute sin
--    bloqueos por dependencias referenciales.
-- 4. No altera expedientes, resoluciones ni tablas históricas WORM.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_version_id        UUID;
    v_dir_id            UUID;
    v_sda_id            UUID;
    v_updated_count     INT;
    v_subunidades_count INT;
BEGIN
    -- 1. PRECONDICIONES: Validar existencia de versión TUPA-2026
    SELECT id_version INTO v_version_id
      FROM sigd_doc.tupa_version
     WHERE codigo = 'TUPA-2026' AND estado = 'VIGENTE';

    IF v_version_id IS NULL THEN
        RAISE EXCEPTION 'ROLLBACK_56_ERROR: No se encontró la versión TUPA-2026 con estado VIGENTE.';
    END IF;

    -- 2. PRECONDICIONES: Validar existencia de áreas DIR y SDA
    SELECT area_id INTO v_dir_id FROM sigd_org.area WHERE codigo = 'DIR';
    IF v_dir_id IS NULL THEN
        RAISE EXCEPTION 'ROLLBACK_56_ERROR: Área canónica DIR no existe.';
    END IF;

    SELECT area_id INTO v_sda_id FROM sigd_org.area WHERE codigo = 'SDA';
    IF v_sda_id IS NULL THEN
        RAISE EXCEPTION 'ROLLBACK_56_ERROR: Área canónica SDA no existe.';
    END IF;

    -- 3. Crear tabla temporal determinista con las asignaciones previas (Migraciones 46 y 48)
    DROP TABLE IF EXISTS tmp_tupa_enrutamiento_56_rollback;
    CREATE TEMP TABLE tmp_tupa_enrutamiento_56_rollback (
        codigo_ref     VARCHAR(50) PRIMARY KEY,
        rec_cod        VARCHAR(20) NOT NULL,
        resp_cod       VARCHAR(20) NOT NULL,
        resol_cod      VARCHAR(20) NOT NULL,
        fin_cod        VARCHAR(20) NOT NULL,
        perfil_cod     VARCHAR(30) NOT NULL
    ) ON COMMIT DROP;

    INSERT INTO tmp_tupa_enrutamiento_56_rollback (codigo_ref, rec_cod, resp_cod, resol_cod, fin_cod, perfil_cod)
    VALUES
        ('p1-fila-01', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-02', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-03', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-04', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-05', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-06', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-07', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-08', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-09', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-10', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-01', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-02', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-03', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-04', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-05', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-06', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-07', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-08', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-09', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-10', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-01', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-02', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-03', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-04', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-05', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-06', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-07', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p3-fila-08', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p4-fila-01', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p4-fila-02', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p4-fila-03', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-04', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-05', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-06', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-07', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-08', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-09', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-10', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-11', 'DIR', 'DIR', 'SDA', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p4-fila-12', 'DIR', 'DIR', 'SDA', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p4-fila-13', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-14', 'DIR', 'DIR', 'SDA', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p4-fila-15', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-01', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-02', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-03', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p5-fila-04', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-06', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-07', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-09', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-10', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-11', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-12', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-13', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-14', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-15', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-16', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-17', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-18', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-19', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-20', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-21', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-01', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO'),
        ('p6-fila-04', 'DIR', 'SDA', 'DIR', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-05', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-06', 'DIR', 'SDA', 'SDA', 'DIR', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-07', 'DIR', 'DIR', 'DIR', 'DIR', 'GESTOR_ADMINISTRATIVO');

    -- 4. RESTAURACIÓN ATÓMICA DE ASIGNACIONES PREVIAS
    UPDATE sigd_doc.tupa_procedimiento p
       SET unidad_receptora_id     = rec.area_id,
           unidad_responsable_id   = resp.area_id,
           unidad_resolutiva_id    = resol.area_id,
           unidad_financiera_id    = fin.area_id,
           perfil_responsable_id   = po.perfil_id,
           actualizado_en          = now()
      FROM tmp_tupa_enrutamiento_56_rollback m
      JOIN sigd_org.area rec ON rec.codigo = m.rec_cod
      JOIN sigd_org.area resp ON resp.codigo = m.resp_cod
      JOIN sigd_org.area resol ON resol.codigo = m.resol_cod
      JOIN sigd_org.area fin ON fin.codigo = m.fin_cod
      JOIN sigd_org.perfil_operativo po ON po.codigo = m.perfil_cod
     WHERE p.id_version = v_version_id
       AND p.codigo_ref = m.codigo_ref;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    IF v_updated_count <> 67 THEN
        RAISE EXCEPTION 'ROLLBACK_56_ERROR: Se restauraron % filas en lugar de 67.', v_updated_count;
    END IF;

    -- 5. VERIFICACIÓN DE INDEPENDENCIA REFERENCIAL
    -- Validar que ningún procedimiento siga apuntando a las subunidades de Migración 54
    SELECT COUNT(*) INTO v_subunidades_count
      FROM sigd_doc.tupa_procedimiento p
      JOIN sigd_org.area a ON a.area_id IN (p.unidad_receptora_id, p.unidad_responsable_id, p.unidad_resolutiva_id, p.unidad_financiera_id)
     WHERE p.id_version = v_version_id
       AND a.codigo IN ('MP', 'TES', 'SEC_ACAD', 'CI');

    IF v_subunidades_count > 0 THEN
        RAISE EXCEPTION 'ROLLBACK_56_ERROR: Quedaron % referencias hacia áreas secundarias (MP, TES, SEC_ACAD, CI).', v_subunidades_count;
    END IF;

    RAISE NOTICE 'Rollback de Migración 56 ejecutado con éxito: 67 procedimientos restaurados a sus asignaciones previas.';
END $$;

COMMIT;
