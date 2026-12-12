-- ============================================================================
-- SIGD RENATO - REVERSIÓN PROTEGIDA DE MIGRACIÓN 46
-- Bloquea reversión automática si existen responsables titulares o encargaturas
-- registradas en las nuevas tablas para impedir pérdida accidental de historial.
-- ============================================================================

DO $rev46$
DECLARE
  v_total_resp integer := 0;
  v_total_enc integer := 0;
BEGIN
  IF to_regclass('sigd_org.unidad_encargatura') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_total_enc FROM sigd_org.unidad_encargatura;
    IF v_total_enc > 0 THEN
      RAISE EXCEPTION 'REVERSION_46_BLOQUEADA: Existen % encargaturas registradas en sigd_org.unidad_encargatura.', v_total_enc;
    END IF;
    DROP TRIGGER IF EXISTS tr_unidad_encargatura_no_delete ON sigd_org.unidad_encargatura;
    DROP TABLE IF EXISTS sigd_org.unidad_encargatura RESTRICT;
  END IF;

  IF to_regclass('sigd_org.unidad_responsable') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_total_resp FROM sigd_org.unidad_responsable;
    IF v_total_resp > 0 THEN
      RAISE EXCEPTION 'REVERSION_46_BLOQUEADA: Existen % responsables formales registrados en sigd_org.unidad_responsable.', v_total_resp;
    END IF;
    DROP TRIGGER IF EXISTS tr_unidad_responsable_no_delete ON sigd_org.unidad_responsable;
    DROP TABLE IF EXISTS sigd_org.unidad_responsable RESTRICT;
  END IF;

  DROP TRIGGER IF EXISTS tr_asignacion_personal_no_delete ON sigd_org.asignacion_personal;
  DROP TRIGGER IF EXISTS tr_asignacion_personal_sincronizar ON sigd_org.asignacion_personal;
  DROP FUNCTION IF EXISTS sigd_org.fn_asignacion_personal_sincronizar();
  DROP FUNCTION IF EXISTS sigd_org.fn_org_bloquear_delete_historico();

  ALTER TABLE sigd_org.asignacion_personal
    DROP CONSTRAINT IF EXISTS ex_asignacion_personal_vigencia,
    DROP CONSTRAINT IF EXISTS chk_asignacion_rango_fechas,
    DROP CONSTRAINT IF EXISTS fk_asignacion_finalizado_por,
    DROP CONSTRAINT IF EXISTS fk_asignacion_registrado_por,
    DROP CONSTRAINT IF EXISTS fk_asignacion_cargo_institucion,
    DROP CONSTRAINT IF EXISTS fk_asignacion_area_institucion,
    DROP CONSTRAINT IF EXISTS fk_asignacion_institucion,
    DROP CONSTRAINT IF EXISTS uq_asignacion_id_institucion;

  ALTER TABLE sigd_org.asignacion_personal
    ADD CONSTRAINT ex_asignacion_personal_vigencia
    EXCLUDE USING gist (
      id_usuario WITH =,
      cargo_id WITH =,
      tstzrange(vigente_desde, COALESCE(vigente_hasta, 'infinity'::timestamptz), '[)') WITH &&
    );

  DROP INDEX IF EXISTS sigd_org.idx_asignacion_personal_inst_area_vigencia;
  DROP INDEX IF EXISTS sigd_org.idx_asignacion_personal_inst_usuario;

  ALTER TABLE sigd_org.asignacion_personal
    DROP COLUMN IF EXISTS actualizado_en,
    DROP COLUMN IF EXISTS creado_en,
    DROP COLUMN IF EXISTS motivo_finalizacion,
    DROP COLUMN IF EXISTS finalizado_en,
    DROP COLUMN IF EXISTS finalizado_por,
    DROP COLUMN IF EXISTS registrado_por,
    DROP COLUMN IF EXISTS observaciones,
    DROP COLUMN IF EXISTS documento_sustento,
    DROP COLUMN IF EXISTS institucion_id;
END
$rev46$;
