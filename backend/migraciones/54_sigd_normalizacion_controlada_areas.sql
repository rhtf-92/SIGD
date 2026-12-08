-- ==============================================================================
-- Migración 54: Normalización Controlada de Áreas Institucionales (OrganiCore)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================
-- OBJETIVO:
-- Normalizar la estructura jerárquica de unidades orgánicas en sigd_org.area,
-- preservando estrictamente los UUIDs históricos canónicos de Dirección General (DIR)
-- y Subdirección Académica (SDA), articulando dependencias padre-hijo mediante ltree.
--
-- REGLAS DE INTEGRIDAD:
-- 1. NO modifica datos de expedientes, resoluciones, órdenes de pago ni movimientos.
-- 2. NO altera claves foráneas existentes ni rompe referencias históricas.
-- 3. Diseño técnico provisional para enrutamiento transversal y TUPA institucional.
--    NO constituye el ROF oficial del IESTP "Suiza" (PENDIENTE DE VALIDACIÓN INSTITUCIONAL).
-- 4. No inventa funcionarios, cargos CAP ni roles RBAC adicionales.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_dir_id CONSTANT UUID := 'a0000000-0000-0000-0000-000000000002';
  v_sda_id CONSTANT UUID := 'a0000000-0000-0000-0000-000000000001';
  v_count_dir INT;
  v_count_sda INT;
BEGIN
  -- 1. PRECONDICIONES: Verificar existencia inalterada de unidades canónicas DIR y SDA
  SELECT count(*) INTO v_count_dir FROM sigd_org.area WHERE area_id = v_dir_id;
  SELECT count(*) INTO v_count_sda FROM sigd_org.area WHERE area_id = v_sda_id;

  IF v_count_dir = 0 THEN
    RAISE EXCEPTION 'MIGRACION_54_ERROR: Dirección General (DIR) con UUID % no existe.', v_dir_id;
  END IF;

  IF v_count_sda = 0 THEN
    RAISE EXCEPTION 'MIGRACION_54_ERROR: Subdirección Académica (SDA) con UUID % no existe.', v_sda_id;
  END IF;

  -- 2. ALINEACIÓN TAXONÓMICA DE DIRECCIÓN GENERAL (Nivel 1 Raíz)
  UPDATE sigd_org.area
     SET nombre = 'Dirección General',
         tipo_unidad = 'DIRECCION',
         area_padre_id = NULL,
         vigente = true
   WHERE area_id = v_dir_id;

  -- 3. VINCULACIÓN JERÁRQUICA DE SUBDIRECCIÓN ACADÉMICA (Nivel 2 bajo DIR)
  -- El trigger tr_area_set_path recalcula automáticamente path = 'a.DIR.a.SDA' y nivel = 2
  UPDATE sigd_org.area
     SET nombre = 'Subdirección Académica',
         tipo_unidad = 'DIRECCION',
         area_padre_id = v_dir_id,
         vigente = true
   WHERE area_id = v_sda_id;

  -- 4. UNIDADES ADSCRITAS A DIRECCIÓN GENERAL (Nivel 2)
  -- 4.1 Mesa de Partes
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000010', 'MP', 'Mesa de Partes', v_dir_id, 'UNIDAD', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 4.2 Tesorería
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000011', 'TES', 'Tesorería', v_dir_id, 'OFICINA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 5. UNIDADES TRANSVERSALES ADSCRITAS A SUBDIRECCIÓN ACADÉMICA (Nivel 3)
  -- 5.1 Secretaría Académica
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000012', 'SEC_ACAD', 'Secretaría Académica', v_sda_id, 'SECRETARIA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 5.2 Centro de Idiomas
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000013', 'CI', 'Centro de Idiomas', v_sda_id, 'UNIDAD', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6. COORDINACIONES DE LOS 11 PROGRAMAS DE ESTUDIOS (Adscritas a SDA, Nivel 3)
  -- 6.1 Administración de Empresas
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000021', 'COORD_ADE', 'Coordinación de Administración de Empresas', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.2 Administración de Operaciones Turísticas
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000022', 'COORD_AOT', 'Coordinación de Administración de Operaciones Turísticas', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.3 Asistencia Administrativa
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000023', 'COORD_ASAD', 'Coordinación de Asistencia Administrativa', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.4 Contabilidad
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000024', 'COORD_CONT', 'Coordinación de Contabilidad', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.5 Construcción Civil
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000025', 'COORD_CCIV', 'Coordinación de Construcción Civil', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.6 Desarrollo de Sistemas de Información
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000026', 'COORD_DSI', 'Coordinación de Desarrollo de Sistemas de Información', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.7 Electricidad Industrial
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000027', 'COORD_EIND', 'Coordinación de Electricidad Industrial', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.8 Enfermería Técnica
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000028', 'COORD_ENF', 'Coordinación de Enfermería Técnica', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.9 Manejo Forestal
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-000000000029', 'COORD_MFOR', 'Coordinación de Manejo Forestal', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.10 Mecatrónica Automotriz
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-00000000002a', 'COORD_MAUT', 'Coordinación de Mecatrónica Automotriz', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

  -- 6.11 Producción Agropecuaria
  INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, tipo_unidad, vigente)
  VALUES ('a0000000-0000-0000-0000-00000000002b', 'COORD_PAGR', 'Coordinación de Producción Agropecuaria', v_sda_id, 'AREA', true)
  ON CONFLICT (codigo) DO UPDATE
    SET area_padre_id = EXCLUDED.area_padre_id,
        nombre = EXCLUDED.nombre,
        tipo_unidad = EXCLUDED.tipo_unidad,
        vigente = true;

END $$;

COMMIT;
