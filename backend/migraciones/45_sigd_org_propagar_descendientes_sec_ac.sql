-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 45:
-- Propagación de Trigger Jerárquico de Áreas y Sincronización de Archivo Central
--
-- Causa raíz resuelta:
--   PostgreSQL dispara triggers AFTER UPDATE OF col únicamente cuando col aparece
--   en el SET de la sentencia SQL externa, no cuando col es modificada por un
--   trigger BEFORE. Por ello, tr_area_propagar_path_descendientes debe escuchar
--   AFTER UPDATE OF area_padre_id, codigo (misma lista que tr_area_set_path).
-- ============================================================================

DROP TRIGGER IF EXISTS tr_area_propagar_path_descendientes ON sigd_org.area;
CREATE TRIGGER tr_area_propagar_path_descendientes
  AFTER UPDATE OF area_padre_id, codigo ON sigd_org.area
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_area_propagar_path_descendientes();

-- Recalcular path y nivel de Archivo Central (AC) bajo SEC (a.DG.a.SEC -> a.DG.a.SEC.a.AC, nivel 3)
-- disparando el trigger estándar tr_area_set_path sin alterar UUID ni relaciones de expedientes.
UPDATE sigd_org.area
   SET area_padre_id = area_padre_id
 WHERE codigo = 'AC'
   AND path = 'a.SEC.a.AC'::ltree;
