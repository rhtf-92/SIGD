-- ==============================================================================
-- Rollback Seguro de Migración 54: Normalización Controlada de Áreas
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_dir_id CONSTANT UUID := 'a0000000-0000-0000-0000-000000000002';
  v_sda_id CONSTANT UUID := 'a0000000-0000-0000-0000-000000000001';
BEGIN
  -- 1. Eliminar coordinaciones académicas añadidas
  DELETE FROM sigd_org.area
   WHERE area_id IN (
     'a0000000-0000-0000-0000-000000000021', -- COORD_ADE
     'a0000000-0000-0000-0000-000000000022', -- COORD_AOT
     'a0000000-0000-0000-0000-000000000023', -- COORD_ASAD
     'a0000000-0000-0000-0000-000000000024', -- COORD_CONT
     'a0000000-0000-0000-0000-000000000025', -- COORD_CCIV
     'a0000000-0000-0000-0000-000000000026', -- COORD_DSI
     'a0000000-0000-0000-0000-000000000027', -- COORD_EIND
     'a0000000-0000-0000-0000-000000000028', -- COORD_ENF
     'a0000000-0000-0000-0000-000000000029', -- COORD_MFOR
     'a0000000-0000-0000-0000-00000000002a', -- COORD_MAUT
     'a0000000-0000-0000-0000-00000000002b'  -- COORD_PAGR
   )
   OR codigo IN (
     'COORD_ADE', 'COORD_AOT', 'COORD_ASAD', 'COORD_CONT', 'COORD_CCIV',
     'COORD_DSI', 'COORD_EIND', 'COORD_ENF', 'COORD_MFOR', 'COORD_MAUT', 'COORD_PAGR'
   );

  -- 2. Eliminar unidades transversales y operativas añadidas
  DELETE FROM sigd_org.area
   WHERE area_id IN (
     'a0000000-0000-0000-0000-000000000010', -- MP
     'a0000000-0000-0000-0000-000000000011', -- TES
     'a0000000-0000-0000-0000-000000000012', -- SEC_ACAD
     'a0000000-0000-0000-0000-000000000013'  -- CI
   )
   OR codigo IN ('MP', 'TES', 'SEC_ACAD', 'CI');

  -- 3. Restaurar Subdirección Académica a Nivel 1 (sin padre)
  -- El trigger tr_area_set_path recalcula automáticamente path = 'a.SDA' y nivel = 1
  UPDATE sigd_org.area
     SET area_padre_id = NULL,
         tipo_unidad = 'AREA',
         nombre = 'Subdirección Académica',
         vigente = true
   WHERE area_id = v_sda_id;

  -- 4. Restaurar Dirección General
  UPDATE sigd_org.area
     SET area_padre_id = NULL,
         tipo_unidad = 'AREA',
         nombre = 'Dirección General',
         vigente = true
   WHERE area_id = v_dir_id;

END $$;

COMMIT;
