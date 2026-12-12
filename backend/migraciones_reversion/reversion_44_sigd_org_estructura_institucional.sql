-- ============================================================================
-- SIGD RENATO - REVERSIÓN PROTEGIDA DE MIGRACIÓN 44:
-- Estructura Organizacional, Coordinaciones y Cargos Institucionales
-- Impide revertir si alguna unidad nueva o cargo nuevo ya registra uso operativo.
-- ============================================================================

DO $rev44$
DECLARE
  v_usos_areas bigint := 0;
  v_usos_cargos bigint := 0;
  v_codigos_nuevos text[] := ARRAY[
    'UA','UBE','UI','UFC','CAL','ADM',
    'COORD_AOT','COORD_ASAD','COORD_CCIV','COORD_CONT','COORD_DSI',
    'COORD_EIND','COORD_ENF','COORD_GAD','COORD_MAUT','COORD_MFOR','COORD_PAGR',
    'TES','CP','PAT','PER','TI','ABAST','SG'
  ];
  v_cargos_nuevos text[] := ARRAY[
    'JEFE_UA','JEFE_UBE','JEFE_UI','JEFE_UFC','COORD_CAL','JEFE_ADM',
    'TESORERO','RESP_CP','RESP_PAT','RESP_PER','RESP_TI','RESP_ABAST','RESP_SG'
  ];
BEGIN
  EXECUTE 'LOCK TABLE sigd_org.area IN ACCESS EXCLUSIVE MODE';
  EXECUTE 'LOCK TABLE sigd_org.cargo IN ACCESS EXCLUSIVE MODE';

  SELECT COUNT(*)
    INTO v_usos_areas
    FROM sigd_org.area a
   WHERE a.codigo = ANY(v_codigos_nuevos)
     AND (
       EXISTS (SELECT 1 FROM sigd_org.asignacion_personal ap WHERE ap.area_id = a.area_id)
       OR EXISTS (SELECT 1 FROM sigd_org.usuario_rol ur WHERE ur.area_id = a.area_id)
       OR EXISTS (SELECT 1 FROM sigd_tra.expediente e WHERE e.area_destino_id = a.area_id)
       OR EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite mt WHERE mt.datos::text LIKE '%' || a.area_id::text || '%')
     );

  IF v_usos_areas > 0 THEN
    RAISE EXCEPTION 'REVERSION_BLOQUEADA_M44: Existen % áreas nuevas de M44 en uso operativo.', v_usos_areas
      USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*)
    INTO v_usos_cargos
    FROM sigd_org.cargo c
   WHERE c.codigo = ANY(v_cargos_nuevos)
     AND (
       EXISTS (SELECT 1 FROM sigd_org.asignacion_personal ap WHERE ap.cargo_id = c.cargo_id)
       OR EXISTS (SELECT 1 FROM sigd_org.facultad_despacho fd WHERE fd.cargo_id = c.cargo_id)
       OR EXISTS (SELECT 1 FROM sigd_org.encargatura_despacho ed WHERE ed.cargo_id = c.cargo_id)
     );

  IF v_usos_cargos > 0 THEN
    RAISE EXCEPTION 'REVERSION_BLOQUEADA_M44: Existen % cargos nuevos de M44 asignados.', v_usos_cargos
      USING ERRCODE = '23514';
  END IF;

  UPDATE sigd_org.area
     SET area_padre_id = NULL
   WHERE codigo = 'SEC'
     AND area_padre_id = (SELECT area_id FROM sigd_org.area WHERE codigo = 'DG' LIMIT 1);

  DELETE FROM sigd_org.area WHERE codigo = ANY(v_codigos_nuevos);
  DELETE FROM sigd_org.cargo WHERE codigo = ANY(v_cargos_nuevos);

  DROP INDEX IF EXISTS sigd_org.ux_area_institucion_programa_id;
  ALTER TABLE sigd_org.area DROP CONSTRAINT IF EXISTS fk_area_programa_estudio_institucion;
  ALTER TABLE sigd_org.area DROP COLUMN IF EXISTS programa_id;
  ALTER TABLE sigd_org.programa_estudio DROP CONSTRAINT IF EXISTS uq_programa_estudio_id_institucion;

  DROP TRIGGER IF EXISTS tr_area_propagar_path_descendientes ON sigd_org.area;
  DROP FUNCTION IF EXISTS sigd_org.fn_area_propagar_path_descendientes();
END
$rev44$;
