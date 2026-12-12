-- ============================================================================
-- SIGD RENATO - REVERSIÓN DE MIGRACIÓN 45
-- ============================================================================

DO $rev45$
BEGIN
  DROP TRIGGER IF EXISTS tr_area_propagar_path_descendientes ON sigd_org.area;
  CREATE TRIGGER tr_area_propagar_path_descendientes
    AFTER UPDATE OF path, nivel ON sigd_org.area
    FOR EACH ROW
    EXECUTE FUNCTION sigd_org.fn_area_propagar_path_descendientes();
END
$rev45$;
