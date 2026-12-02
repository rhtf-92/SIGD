-- Corrige la restricción de códigos de rol estrechada por la migración 28.
-- Los roles personalizados siguen dependiendo de asignaciones RBAC explícitas.
ALTER TABLE sigd_org.rol_sistema DROP CONSTRAINT IF EXISTS chk_rol_codigo;
ALTER TABLE sigd_org.rol_sistema
  ADD CONSTRAINT chk_rol_codigo
  CHECK (codigo ~ '^[A-Z][A-Z0-9_]{1,29}$');
