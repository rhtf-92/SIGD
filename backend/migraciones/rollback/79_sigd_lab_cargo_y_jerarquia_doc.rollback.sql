-- Rollback seguro de Migración M79 (`sigd_lab` exclusivamente)
DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M79-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

DELETE FROM sigd_tra.entrega_registro_envio
 WHERE tipo_correo IN ('CARGO_RADICACION', 'ALERTA_ORDEN_CARGO');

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
    'ACTUALIZACION_SOLICITUD_COMERCIAL'
  ]::text[]));

COMMIT;
