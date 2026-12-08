-- =============================================================================
-- SIGD - Migración M79 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Amplía tipos auditables de correo en `sigd_tra.entrega_registro_envio` para
-- registrar trazabilidad de Cargo / Orden de Cargo en radicación (ciudadano y
-- área receptora), preservando compatibilidad con M67 sin bloqueos de tabla.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M79] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

ALTER TABLE sigd_tra.entrega_registro_envio
  DROP CONSTRAINT IF EXISTS entrega_registro_envio_tipo_correo_check;

ALTER TABLE sigd_tra.entrega_registro_envio
  ADD CONSTRAINT entrega_registro_envio_tipo_correo_check
  CHECK (tipo_correo::text = ANY (ARRAY[
    'VERIFICACION_CONTACTO',
    'RESULTADO_DISPONIBLE',
    'TICKET_PRESENCIAL',
    'AVISO_OBSERVACION',
    'CONFIRMACION_SUBSANACION',
    'ALERTA_INTERNA_SUBSANACION',
    'ACTUALIZACION_SOLICITUD_COMERCIAL',
    'CARGO_RADICACION',
    'ALERTA_ORDEN_CARGO'
  ]::text[]));

COMMIT;
