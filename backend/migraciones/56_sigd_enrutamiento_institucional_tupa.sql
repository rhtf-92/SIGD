-- ==============================================================================
-- Migración 56: Enrutamiento Institucional TUPA (OrganiCore - TramiCore)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- OBJETIVO:
-- Asignar las unidades institucionales canónicas normalizadas en la Migración 54
-- (Mesa de Partes, Tesorería, Secretaría Académica, Centro de Idiomas, Dirección
-- General y Subdirección Académica) a los procedimientos del TUPA 2026 oficial
-- en sigd_doc.tupa_procedimiento, corrigiendo la sobreasignación de Mesa de Partes
-- y distinguiendo formalmente:
--   1. Procedimientos administrativos con expediente formal (18) -> Receptor: MP
--   2. Servicios académicos y evaluaciones directas (21) -> Receptor: SDA / CI / SEC_ACAD
--   3. Operaciones comerciales, alquileres y bienes agropecuarios (18) -> Receptor: DIR / TES
--   4. Componentes arancelarios y compras de mostrador (10) -> Receptor: TES
--   5. Procedimientos pendientes de validación institucional (5) -> Intactos (genera_expediente = NULL)
--
-- REGLAS DE RIGOR INSTITUCIONAL (ANTI-SUPOSICIÓN):
-- 1. Unidad Receptora MP: Se reserva EXCLUSIVAMENTE para los 18 procedimientos
--    administrativos que legalmente inician con solicitud formal, CUT y expediente.
-- 2. Unidad Receptora TES: Asignada a operaciones de caja directa, mostrador,
--    compra de bienes productivos agropecuarios (D.S. Nº 028-2007-ED) y tasas complementarias.
-- 3. Unidad Receptora SDA / CI / SEC_ACAD: Asignada a trámites y servicios académicos
--    que se gestionan en las unidades académicas sin requerir radicación burocrática en MP.
-- 4. Unidad Receptora DIR: Asignada a CEPRETEC y contratos de alquiler de infraestructura mayor.
-- 5. Unidad Financiera TES: Toda intervención arancelaria (REQUIERE_PAGO) liquida en Tesorería.
-- 6. Procedimientos Pendientes (5): p4-fila-16, p5-fila-05, p5-fila-08, p6-fila-02, p6-fila-03
--    permanecen en su estado actual sin mutación (fail-closed, genera_expediente = NULL).
-- 7. Cero Afectación: No altera aranceles, plazos, requisitos, ni tablas históricas WORM.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
    v_version_id          UUID;
    v_dir_id              UUID;
    v_sda_id              UUID;
    v_mp_id               UUID;
    v_tes_id              UUID;
    v_sec_acad_id         UUID;
    v_ci_id               UUID;
    v_total_proc          INT;
    v_mapping_count       INT;
    v_updated_count       INT;
    v_pendientes_count    INT;
    v_null_units_count    INT;
BEGIN
    -- 1. PRECONDICIONES: Validar existencia de versión TUPA-2026 vigente
    SELECT id_version INTO v_version_id
      FROM sigd_doc.tupa_version
     WHERE codigo = 'TUPA-2026' AND estado = 'VIGENTE';

    IF v_version_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: No se encontró la versión TUPA-2026 con estado VIGENTE.';
    END IF;

    -- 2. PRECONDICIONES: Validar existencia y vigencia de las áreas de OrganiCore (Migración 54)
    SELECT area_id INTO v_dir_id FROM sigd_org.area WHERE codigo = 'DIR' AND vigente = true;
    IF v_dir_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Área canónica DIR no existe o no está vigente.';
    END IF;

    SELECT area_id INTO v_sda_id FROM sigd_org.area WHERE codigo = 'SDA' AND vigente = true;
    IF v_sda_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Área canónica SDA no existe o no está vigente.';
    END IF;

    SELECT area_id INTO v_mp_id FROM sigd_org.area WHERE codigo = 'MP' AND vigente = true;
    IF v_mp_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Área normalizada MP (Mesa de Partes) no existe. Aplique primero la Migración 54.';
    END IF;

    SELECT area_id INTO v_tes_id FROM sigd_org.area WHERE codigo = 'TES' AND vigente = true;
    IF v_tes_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Área normalizada TES (Tesorería) no existe. Aplique primero la Migración 54.';
    END IF;

    SELECT area_id INTO v_sec_acad_id FROM sigd_org.area WHERE codigo = 'SEC_ACAD' AND vigente = true;
    IF v_sec_acad_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Área normalizada SEC_ACAD (Secretaría Académica) no existe. Aplique primero la Migración 54.';
    END IF;

    SELECT area_id INTO v_ci_id FROM sigd_org.area WHERE codigo = 'CI' AND vigente = true;
    IF v_ci_id IS NULL THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Área normalizada CI (Centro de Idiomas) no existe. Aplique primero la Migración 54.';
    END IF;

    -- 3. PRECONDICIONES: Validar total de 72 procedimientos en TUPA-2026
    SELECT COUNT(*) INTO v_total_proc
      FROM sigd_doc.tupa_procedimiento
     WHERE id_version = v_version_id;

    IF v_total_proc <> 72 THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Se esperaban 72 procedimientos en TUPA-2026, pero se encontraron %.', v_total_proc;
    END IF;

    -- 4. Crear tabla temporal determinista con la matriz de asignaciones aprobadas (67 procedimientos)
    DROP TABLE IF EXISTS tmp_tupa_enrutamiento_56;
    CREATE TEMP TABLE tmp_tupa_enrutamiento_56 (
        codigo_ref     VARCHAR(50) PRIMARY KEY,
        rec_cod        VARCHAR(20) NOT NULL,
        resp_cod       VARCHAR(20) NOT NULL,
        resol_cod      VARCHAR(20) NOT NULL,
        fin_cod        VARCHAR(20) NOT NULL,
        perfil_cod     VARCHAR(30) NOT NULL
    ) ON COMMIT DROP;

    INSERT INTO tmp_tupa_enrutamiento_56 (codigo_ref, rec_cod, resp_cod, resol_cod, fin_cod, perfil_cod)
    VALUES
        -- PÁGINA 1
        ('p1-fila-01', 'SDA', 'SDA', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-02', 'SDA', 'SDA', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-03', 'SDA', 'SDA', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-04', 'SDA', 'SDA', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-05', 'MP',  'SDA', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-06', 'MP',  'CI',  'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-07', 'CI',  'CI',  'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-08', 'CI',  'CI',  'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-09', 'CI',  'CI',  'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p1-fila-10', 'DIR', 'DIR', 'DIR', 'TES', 'GESTOR_ADMINISTRATIVO'),

        -- PÁGINA 2
        ('p2-fila-01', 'DIR', 'DIR', 'DIR', 'TES', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-02', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p2-fila-03', 'DIR', 'DIR', 'DIR', 'TES', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-04', 'DIR', 'DIR', 'DIR', 'TES', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-05', 'DIR', 'DIR', 'DIR', 'TES', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-06', 'DIR', 'DIR', 'DIR', 'TES', 'GESTOR_ADMINISTRATIVO'),
        ('p2-fila-07', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p2-fila-08', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p2-fila-09', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p2-fila-10', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),

        -- PÁGINA 3
        ('p3-fila-01', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-02', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-03', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-04', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-05', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-06', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-07', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p3-fila-08', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),

        -- PÁGINA 4
        ('p4-fila-01', 'TES', 'TES',      'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-02', 'MP',  'TES',      'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-03', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-04', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-05', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-06', 'MP',  'SEC_ACAD', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-07', 'MP',  'SEC_ACAD', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-08', 'TES', 'SEC_ACAD', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-09', 'TES', 'SEC_ACAD', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-10', 'MP',  'SEC_ACAD', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-11', 'TES', 'DIR',      'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-12', 'TES', 'SEC_ACAD', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-13', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p4-fila-14', 'TES', 'SDA',      'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p4-fila-15', 'MP',  'SEC_ACAD', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        -- p4-fila-16: PENDIENTE DE VALIDACIÓN INSTITUCIONAL (intacto)

        -- PÁGINA 5
        ('p5-fila-01', 'SEC_ACAD', 'SEC_ACAD', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-02', 'SDA',      'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-03', 'TES',      'SDA',      'DIR', 'TES', 'GESTOR_TESORERIA'),
        ('p5-fila-04', 'SDA',      'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        -- p5-fila-05: PENDIENTE DE VALIDACIÓN INSTITUCIONAL (intacto)
        ('p5-fila-06', 'MP',  'SEC_ACAD', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-07', 'MP',  'SEC_ACAD', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        -- p5-fila-08: PENDIENTE DE VALIDACIÓN INSTITUCIONAL (intacto)
        ('p5-fila-09', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-10', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-11', 'MP',  'SEC_ACAD', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-12', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-13', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-14', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-15', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-16', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-17', 'SDA', 'SDA',      'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-18', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-19', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-20', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p5-fila-21', 'MP',  'SDA',      'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),

        -- PÁGINA 6
        ('p6-fila-01', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA'),
        -- p6-fila-02: PENDIENTE DE VALIDACIÓN INSTITUCIONAL (intacto)
        -- p6-fila-03: PENDIENTE DE VALIDACIÓN INSTITUCIONAL (intacto)
        ('p6-fila-04', 'MP',  'SDA', 'DIR', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-05', 'SDA', 'SDA', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-06', 'SDA', 'SDA', 'SDA', 'TES', 'GESTOR_AREA_ACADEMICA'),
        ('p6-fila-07', 'TES', 'DIR', 'DIR', 'TES', 'GESTOR_TESORERIA');

    SELECT COUNT(*) INTO v_mapping_count FROM tmp_tupa_enrutamiento_56;
    IF v_mapping_count <> 67 THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: La matriz temporal contiene % filas (esperadas: 67).', v_mapping_count;
    END IF;

    -- 5. ACTUALIZACIÓN ATÓMICA DE LOS 67 PROCEDIMIENTOS CON ASIGNACIÓN VERIFICADA
    UPDATE sigd_doc.tupa_procedimiento p
       SET unidad_receptora_id     = rec.area_id,
           unidad_responsable_id   = resp.area_id,
           unidad_resolutiva_id    = resol.area_id,
           unidad_financiera_id    = fin.area_id,
           perfil_responsable_id   = po.perfil_id,
           actualizado_en          = now()
      FROM tmp_tupa_enrutamiento_56 m
      JOIN sigd_org.area rec ON rec.codigo = m.rec_cod
      JOIN sigd_org.area resp ON resp.codigo = m.resp_cod
      JOIN sigd_org.area resol ON resol.codigo = m.resol_cod
      JOIN sigd_org.area fin ON fin.codigo = m.fin_cod
      JOIN sigd_org.perfil_operativo po ON po.codigo = m.perfil_cod
     WHERE p.id_version = v_version_id
       AND p.codigo_ref = m.codigo_ref;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    IF v_updated_count <> 67 THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Se actualizaron % filas en lugar de 67.', v_updated_count;
    END IF;

    -- 6. VERIFICACIÓN DE LOS 5 PROCEDIMIENTOS PENDIENTES DE VALIDACIÓN INSTITUCIONAL
    SELECT COUNT(*) INTO v_pendientes_count
      FROM sigd_doc.tupa_procedimiento
     WHERE id_version = v_version_id
       AND codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
       AND genera_expediente IS NULL;

    IF v_pendientes_count <> 5 THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Los 5 procedimientos pendientes de validación institucional fueron modificados incorrectamente.';
    END IF;

    -- 7. POSTCONDICIONES: Certificar que ningún procedimiento tenga unidades inválidas
    SELECT COUNT(*) INTO v_null_units_count
      FROM sigd_doc.tupa_procedimiento
     WHERE id_version = v_version_id
       AND (
           unidad_receptora_id IS NULL OR
           unidad_responsable_id IS NULL OR
           unidad_resolutiva_id IS NULL OR
           unidad_financiera_id IS NULL OR
           perfil_responsable_id IS NULL
       );

    IF v_null_units_count > 0 THEN
        RAISE EXCEPTION 'MIGRACION_56_ERROR: Quedaron % procedimientos con unidades en NULL.', v_null_units_count;
    END IF;

    RAISE NOTICE 'Migración 56 ejecutada con éxito: 67 procedimientos enrutados con precisión funcional, 5 pendientes conservados.';
END $$;

COMMIT;
