-- ==============================================================================
-- Migración 55: Catálogo Oficial de Programas de Estudio (OrganiCore)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- OBJETIVO:
-- Crear y poblar la entidad canónica sigd_org.programa_estudio con los 11 programas
-- oficiales vigentes del IESTP "Suiza" y sus denominaciones históricas debidamente
-- verificadas con evidencia institucional, posibilitando el enrutamiento transversal
-- y la validación de expedientes sin suposiciones ni datos académicos ficticios.
--
-- REGLAS DE RIGOR INSTITUCIONAL (ANTI-SUPOSICIÓN):
-- 1. Los 11 programas corresponden estrictamente a la oferta institucional vigente del
--    portal oficial del IESTP "Suiza" (iestpsuiza.edu.pe).
-- 2. Denominaciones históricas: Se registran EXCLUSIVAMENTE aquellas acreditadas por
--    planes curriculares oficiales del MINEDU (DCBN anterior a la adecuación CNOF):
--    - DSI  <- "Computación e Informática" (Plan DCBN oficial histórico)
--    - MAUT <- "Mecánica Automotriz" (Plan DCBN oficial histórico)
--    - ASAD <- "Secretariado Ejecutivo" (Plan DCBN oficial histórico)
--    - AOT  <- "Guía Oficial de Turismo" (Denominación histórica en catálogo institucional)
--    - MFOR <- "Administración de Recursos Forestales" (Denominación histórica acreditada)
--    Para los 6 programas restantes (ADE, CONT, CCIV, EIND, ENF, PAGR), se deja '[]'::jsonb
--    dado que no existe resolución de cambio de nombre; no se registran alias informales.
-- 3. Nivel de formación: PROFESIONAL_TECNICO respaldado por Ley N.º 30512 (Art. 12 y 14).
-- 4. Duración: 6 periodos académicos semestrales (3 años lectivos) respaldado por Ley N.º 30512
--    y TUPA 2026 oficial (p. 4, "Certificado de Estudios Superiores (6 semestres)").
-- 5. codigo_modular: Permanece en NULL ("PENDIENTE DE VALIDACIÓN INSTITUCIONAL") por no contar
--    con las resoluciones ministeriales específicas de asignación de códigos modulares.
-- ==============================================================================

BEGIN;

-- 1. TABLA: sigd_org.programa_estudio
CREATE TABLE IF NOT EXISTS sigd_org.programa_estudio (
    programa_id              UUID NOT NULL DEFAULT gen_random_uuid()
                             CONSTRAINT pk_org_programa_estudio PRIMARY KEY,
    codigo                   VARCHAR(20) NOT NULL
                             CONSTRAINT uq_org_programa_codigo UNIQUE,
    nombre_oficial           VARCHAR(160) NOT NULL
                             CONSTRAINT uq_org_programa_nombre UNIQUE,
    nombre_corto             VARCHAR(80) NULL,
    denominaciones_historicas JSONB NOT NULL DEFAULT '[]'::jsonb,
    area_coordinacion_id     UUID NULL
                             CONSTRAINT fk_org_programa_area_coord
                             REFERENCES sigd_org.area (area_id) ON DELETE SET NULL,
    nivel_formacion          VARCHAR(30) NOT NULL DEFAULT 'PROFESIONAL_TECNICO'
                             CONSTRAINT chk_org_programa_nivel
                             CHECK (nivel_formacion IN ('PROFESIONAL_TECNICO', 'TECNICO', 'AUXILIAR_TECNICO')),
    duracion_periodos        SMALLINT NOT NULL DEFAULT 6
                             CONSTRAINT chk_org_programa_duracion
                             CHECK (duracion_periodos > 0),
    codigo_modular           VARCHAR(20) NULL,
    estado                   VARCHAR(20) NOT NULL DEFAULT 'VIGENTE'
                             CONSTRAINT chk_org_programa_estado
                             CHECK (estado IN ('VIGENTE', 'EN_LIQUIDACION', 'CERRADO', 'HISTORICO')),
    observacion              TEXT NULL,
    creado_en                TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en           TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE sigd_org.programa_estudio IS
    'Catálogo canónico de programas de estudio del IESTP Suiza. Base para enrutamiento TUPA y pertenencia académica.';
COMMENT ON COLUMN sigd_org.programa_estudio.codigo IS
    'Código corto mnemotécnico interno en SIGD (ej. DSI, ENF, MAUT).';
COMMENT ON COLUMN sigd_org.programa_estudio.nombre_oficial IS
    'Denominación vigente oficial aprobada por MINEDU/IESTP Suiza (portal oficial iestpsuiza.edu.pe).';
COMMENT ON COLUMN sigd_org.programa_estudio.denominaciones_historicas IS
    'Array JSONB de nombres históricos oficialmente acreditados (DCBN previo a adecuación CNOF).';
COMMENT ON COLUMN sigd_org.programa_estudio.codigo_modular IS
    'Código modular oficial MINEDU. Mantenido en NULL hasta obtener resoluciones de autorización.';
COMMENT ON COLUMN sigd_org.programa_estudio.nivel_formacion IS
    'Nivel formativo según Ley N.º 30512 (por defecto PROFESIONAL_TECNICO para carreras de 3 años).';
COMMENT ON COLUMN sigd_org.programa_estudio.duracion_periodos IS
    'Duración regular en semestres académicos (6 periodos conforme a Ley 30512 y TUPA 2026).';

-- 2. ÍNDICES DE RENDIMIENTO Y CLAVES FORÁNEAS
CREATE INDEX IF NOT EXISTS idx_programa_area_coord
    ON sigd_org.programa_estudio (area_coordinacion_id);

CREATE INDEX IF NOT EXISTS idx_programa_estado
    ON sigd_org.programa_estudio (estado);

CREATE INDEX IF NOT EXISTS idx_programa_denominaciones_gin
    ON sigd_org.programa_estudio USING GIN (denominaciones_historicas);

-- 3. POBLACIÓN CANÓNICA DE LOS 11 PROGRAMAS VIGENTES
DO $$
DECLARE
    v_ade_id   CONSTANT UUID := 'b0000000-0000-0000-0000-000000000001';
    v_aot_id   CONSTANT UUID := 'b0000000-0000-0000-0000-000000000002';
    v_asad_id  CONSTANT UUID := 'b0000000-0000-0000-0000-000000000003';
    v_cont_id  CONSTANT UUID := 'b0000000-0000-0000-0000-000000000004';
    v_cciv_id  CONSTANT UUID := 'b0000000-0000-0000-0000-000000000005';
    v_dsi_id   CONSTANT UUID := 'b0000000-0000-0000-0000-000000000006';
    v_eind_id  CONSTANT UUID := 'b0000000-0000-0000-0000-000000000007';
    v_enf_id   CONSTANT UUID := 'b0000000-0000-0000-0000-000000000008';
    v_mfor_id  CONSTANT UUID := 'b0000000-0000-0000-0000-000000000009';
    v_maut_id  CONSTANT UUID := 'b0000000-0000-0000-0000-00000000000a';
    v_pagr_id  CONSTANT UUID := 'b0000000-0000-0000-0000-00000000000b';
BEGIN
    -- 1. Administración de Empresas
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_ade_id, 'ADE', 'Administración de Empresas', 'Adm. de Empresas',
        '[]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_ADE'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación vigente oficial (portal IESTP Suiza). Diferenciada expresamente del órgano Gestión Administrativa.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 2. Administración de Operaciones Turísticas
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_aot_id, 'AOT', 'Administración de Operaciones Turísticas', 'Adm. Operaciones Turísticas',
        '["Guía Oficial de Turismo"]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_AOT'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente adaptada al CNOF. Incluye denominación histórica acreditada: Guía Oficial de Turismo.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 3. Asistencia Administrativa
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_asad_id, 'ASAD', 'Asistencia Administrativa', 'Asistencia Administrativa',
        '["Secretariado Ejecutivo"]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_ASAD'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente adaptada al CNOF. Incluye denominación histórica acreditada: Secretariado Ejecutivo.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 4. Contabilidad
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_cont_id, 'CONT', 'Contabilidad', 'Contabilidad',
        '[]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_CONT'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente y continua en el IESTP Suiza.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 5. Construcción Civil
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_cciv_id, 'CCIV', 'Construcción Civil', 'Construcción Civil',
        '[]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_CCIV'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente y continua en el IESTP Suiza.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 6. Desarrollo de Sistemas de Información
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_dsi_id, 'DSI', 'Desarrollo de Sistemas de Información', 'Des. Sistemas Información',
        '["Computación e Informática"]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_DSI'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente adaptada al CNOF. Incluye denominación histórica acreditada: Computación e Informática.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 7. Electricidad Industrial
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_eind_id, 'EIND', 'Electricidad Industrial', 'Electricidad Industrial',
        '[]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_EIND'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente y continua en el IESTP Suiza.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 8. Enfermería Técnica
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_enf_id, 'ENF', 'Enfermería Técnica', 'Enfermería Técnica',
        '[]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_ENF'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente y continua en el IESTP Suiza.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 9. Manejo Forestal
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_mfor_id, 'MFOR', 'Manejo Forestal', 'Manejo Forestal',
        '["Administración de Recursos Forestales"]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_MFOR'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente. Incluye denominación histórica acreditada: Administración de Recursos Forestales.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 10. Mecatrónica Automotriz
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_maut_id, 'MAUT', 'Mecatrónica Automotriz', 'Mecatrónica Automotriz',
        '["Mecánica Automotriz"]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_MAUT'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente adaptada al CNOF. Incluye denominación histórica acreditada: Mecánica Automotriz.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

    -- 11. Producción Agropecuaria
    INSERT INTO sigd_org.programa_estudio (
        programa_id, codigo, nombre_oficial, nombre_corto, denominaciones_historicas,
        area_coordinacion_id, nivel_formacion, duracion_periodos, estado, observacion
    ) VALUES (
        v_pagr_id, 'PAGR', 'Producción Agropecuaria', 'Producción Agropecuaria',
        '[]'::jsonb,
        (SELECT area_id FROM sigd_org.area WHERE codigo = 'COORD_PAGR'),
        'PROFESIONAL_TECNICO', 6, 'VIGENTE',
        'Denominación oficial vigente y continua en el IESTP Suiza.'
    ) ON CONFLICT (codigo) DO UPDATE
        SET nombre_oficial = EXCLUDED.nombre_oficial,
            nombre_corto = EXCLUDED.nombre_corto,
            denominaciones_historicas = EXCLUDED.denominaciones_historicas,
            area_coordinacion_id = EXCLUDED.area_coordinacion_id,
            estado = EXCLUDED.estado,
            actualizado_en = now();

END $$;

COMMIT;
