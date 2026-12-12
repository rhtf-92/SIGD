-- PROPUESTA NO EJECUTADA. Requiere aprobación institucional y autorización
-- expresa para retirar UNA relación rol_permiso en sigd_jacobo_demo.
-- Ejecutar sólo tras respaldo y verificación de la conexión 127.0.0.1:5433.
-- No aplicar a sigd_prueba, no cambiar los permisos de otros roles.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
DO $validar$
BEGIN
  IF current_database() <> 'sigd_jacobo_demo' THEN
    RAISE EXCEPTION 'Base no autorizada';
  END IF;
END $validar$;
LOCK TABLE sigd_org.rol_permiso IN SHARE ROW EXCLUSIVE MODE;
DO $restringir$
DECLARE afectados integer;
BEGIN
  IF (SELECT count(*) FROM sigd_org.rol_sistema WHERE codigo='CIUDADANO' AND vigente) <> 1
     OR (SELECT count(*) FROM sigd_org.permiso_sistema WHERE codigo='EXPEDIENTE_LEER' AND ambito='GLOBAL') <> 1 THEN
    RAISE EXCEPTION 'Catálogos diferentes de los auditados';
  END IF;
  -- Estado previo esperado: una relación; cero permite una repetición idempotente.
  IF (SELECT count(*) FROM sigd_org.rol_permiso rp
      JOIN sigd_org.rol_sistema r USING(rol_id)
      JOIN sigd_org.permiso_sistema p USING(permiso_id)
      WHERE r.codigo='CIUDADANO' AND p.codigo='EXPEDIENTE_LEER' AND p.ambito='GLOBAL') > 1 THEN
    RAISE EXCEPTION 'Relaciones inesperadas';
  END IF;
  DELETE FROM sigd_org.rol_permiso rp
  USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
  WHERE rp.rol_id=r.rol_id AND rp.permiso_id=p.permiso_id
    AND r.codigo='CIUDADANO' AND r.vigente
    AND p.codigo='EXPEDIENTE_LEER' AND p.ambito='GLOBAL';
  GET DIAGNOSTICS afectados = ROW_COUNT;
  IF afectados > 1 THEN RAISE EXCEPTION 'Alcance excedido'; END IF;
  IF EXISTS (SELECT 1 FROM sigd_org.rol_permiso rp
      JOIN sigd_org.rol_sistema r USING(rol_id)
      JOIN sigd_org.permiso_sistema p USING(permiso_id)
      WHERE r.codigo='CIUDADANO' AND p.codigo='EXPEDIENTE_LEER' AND p.ambito='GLOBAL') THEN
    RAISE EXCEPTION 'La postcondición no se cumple';
  END IF;
  RAISE NOTICE 'Relaciones retiradas: %', afectados;
END $restringir$;
COMMIT;

-- Reversión EXCLUSIVAMENTE si se autoriza restablecer el alcance anterior:
-- BEGIN;
-- DO $$ BEGIN
--   IF current_database()<>'sigd_jacobo_demo' THEN RAISE EXCEPTION 'Base no autorizada'; END IF;
-- END $$;
-- INSERT INTO sigd_org.rol_permiso(rol_id,permiso_id)
-- SELECT r.rol_id,p.permiso_id FROM sigd_org.rol_sistema r
-- CROSS JOIN sigd_org.permiso_sistema p
-- WHERE r.codigo='CIUDADANO' AND r.vigente
--   AND p.codigo='EXPEDIENTE_LEER' AND p.ambito='GLOBAL'
-- ON CONFLICT(rol_id,permiso_id) DO NOTHING;
-- COMMIT;
