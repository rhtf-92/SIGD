-- ============================================================================
-- SIGD RENATO - REVERSIÓN SEGURA DE MIGRACIÓN 43:
-- Catálogo de Programas de Estudio y Denominaciones Históricas
-- Impide reversión si existen referencias históricas activas o dependencias externas.
-- ============================================================================

DO $rev43$
DECLARE
  v_usos bigint := 0;
  v_extra_programas bigint := 0;
BEGIN
  IF to_regclass('sigd_org.programa_estudio') IS NOT NULL THEN
    EXECUTE 'LOCK TABLE sigd_org.programa_estudio IN ACCESS EXCLUSIVE MODE';
    IF to_regclass('sigd_org.programa_denominacion_historica') IS NOT NULL THEN
      EXECUTE 'LOCK TABLE sigd_org.programa_denominacion_historica IN ACCESS EXCLUSIVE MODE';
    END IF;

    IF to_regclass('sigd_auth.vinculo_institucional') IS NOT NULL THEN
      EXECUTE 'SELECT COUNT(*) FROM sigd_auth.vinculo_institucional WHERE programa_codigo IS NOT NULL' INTO v_usos;
      IF v_usos > 0 THEN
        RAISE EXCEPTION 'REVERSION_BLOQUEADA_M43: Existen % vínculos institucionales referenciando programas de estudio.', v_usos
          USING ERRCODE = '23514';
      END IF;
    END IF;

    EXECUTE 'SELECT COUNT(*) FROM sigd_org.programa_estudio WHERE creado_por IS NOT NULL OR actualizado_por IS NOT NULL' INTO v_extra_programas;
    IF v_extra_programas > 0 THEN
      RAISE EXCEPTION 'REVERSION_BLOQUEADA_M43: Existen % programas mantenidos administrativamente posteriores a la migración.', v_extra_programas
        USING ERRCODE = '23514';
    END IF;

    EXECUTE 'DROP TRIGGER IF EXISTS tr_proteger_programa_estudio_no_delete ON sigd_org.programa_estudio;';
    EXECUTE 'DROP FUNCTION IF EXISTS sigd_org.fn_proteger_programa_estudio_no_delete();';
    EXECUTE 'DROP TABLE IF EXISTS sigd_org.programa_denominacion_historica RESTRICT;';
    EXECUTE 'DROP TABLE IF EXISTS sigd_org.programa_estudio RESTRICT;';
  END IF;
END
$rev43$;
