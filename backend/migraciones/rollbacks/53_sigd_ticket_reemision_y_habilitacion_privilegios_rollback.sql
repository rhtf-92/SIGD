-- ==============================================================================
-- Rollback Migración 53: Ticket Reemisión/Auditoría y Habilitación/Privilegios
-- ==============================================================================

DROP TABLE IF EXISTS sigd_org.habilitacion_auditoria;
DROP INDEX IF EXISTS sigd_org.uq_habilitacion_activa_usuario_rol_area;
DROP TABLE IF EXISTS sigd_org.habilitacion_institucional;

DROP INDEX IF EXISTS sigd_auth.idx_vinculo_verificado_por;
ALTER TABLE sigd_auth.vinculo_institucional
  DROP COLUMN IF EXISTS motivo_registro,
  DROP COLUMN IF EXISTS fuente_verificacion,
  DROP COLUMN IF EXISTS verificado_en,
  DROP COLUMN IF EXISTS verificado_por,
  DROP COLUMN IF EXISTS verificado;

DROP INDEX IF EXISTS sigd_auth.idx_cuenta_condicion_estado;
DROP INDEX IF EXISTS sigd_auth.idx_cuenta_suspendida_por;
ALTER TABLE sigd_auth.cuenta_usuario
  DROP COLUMN IF EXISTS suspendida_por,
  DROP COLUMN IF EXISTS suspendida_en,
  DROP COLUMN IF EXISTS motivo_suspension,
  DROP COLUMN IF EXISTS estado_cuenta,
  DROP COLUMN IF EXISTS condicion_actor,
  DROP COLUMN IF EXISTS token_version;

DROP TABLE IF EXISTS sigd_tra.ticket_recojo_auditoria;
DROP INDEX IF EXISTS sigd_tra.idx_ticket_recojo_reemplaza;
DROP INDEX IF EXISTS sigd_tra.idx_ticket_recojo_anulado_por;
ALTER TABLE sigd_tra.ticket_recojo_presencial
  DROP COLUMN IF EXISTS carta_poder_referencia,
  DROP COLUMN IF EXISTS ticket_reemplaza_id,
  DROP COLUMN IF EXISTS anulado_por_usuario_id,
  DROP COLUMN IF EXISTS anulado_en,
  DROP COLUMN IF EXISTS motivo_estado;

DROP INDEX IF EXISTS sigd_tra.uq_ticket_recojo_activo_expediente;
