-- Reversión controlada de Migración 49 (DEC-003B)
-- Elimina únicamente los objetos aditivos introducidos por 49_sigd_auth_vinculo_practicante_modalidad.sql.
-- Protección explícita contra pérdida silenciosa de información: aborta si existen registros poblados.
-- NO toca M41, M48 ni elimina filas de sigd_auth.vinculo_institucional.

BEGIN;

DO $$
DECLARE
  v_poblados bigint;
BEGIN
  SELECT COUNT(*)
    INTO v_poblados
    FROM sigd_auth.vinculo_institucional
   WHERE modalidad_practica IS NOT NULL
      OR area_receptora_id IS NOT NULL
      OR supervisor_id IS NOT NULL;

  IF v_poblados > 0 THEN
    RAISE EXCEPTION 'REVERSION_49_BLOQUEADA_DATOS_POBLADOS: existen % registro(s) con modalidad_practica, area_receptora_id o supervisor_id poblados. Exporte/respalde y migre los datos antes de revertir M49.', v_poblados;
  END IF;
END $$;

DROP INDEX IF EXISTS sigd_auth.idx_vinculo_practicante_modalidad;

ALTER TABLE sigd_auth.vinculo_institucional
  DROP CONSTRAINT IF EXISTS chk_vinculo_modalidad_solo_practicante,
  DROP CONSTRAINT IF EXISTS chk_vinculo_modalidad_practica_valores;

ALTER TABLE sigd_auth.vinculo_institucional
  DROP COLUMN IF EXISTS supervisor_id,
  DROP COLUMN IF EXISTS area_receptora_id,
  DROP COLUMN IF EXISTS modalidad_practica;

COMMIT;
