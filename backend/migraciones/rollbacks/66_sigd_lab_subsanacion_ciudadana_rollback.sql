-- =============================================================================
-- SIGD - Rollback M66 (`sigd_lab`)
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M66-ROLLBACK] Exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP INDEX IF EXISTS sigd_rut.idx_exp_obs_constancia;

ALTER TABLE sigd_rut.expediente_observacion
  DROP COLUMN IF EXISTS fecha_limite_subsanacion,
  DROP COLUMN IF EXISTS documentos_subsanacion,
  DROP COLUMN IF EXISTS canal_subsanacion,
  DROP COLUMN IF EXISTS numero_constancia;

DELETE FROM sigd_tra.entrega_registro_envio
 WHERE tipo_correo IN ('AVISO_OBSERVACION', 'CONFIRMACION_SUBSANACION', 'ALERTA_INTERNA_SUBSANACION');

ALTER TABLE sigd_tra.entrega_registro_envio
  DROP CONSTRAINT IF EXISTS entrega_registro_envio_tipo_correo_check;

ALTER TABLE sigd_tra.entrega_registro_envio
  ADD CONSTRAINT entrega_registro_envio_tipo_correo_check
  CHECK (tipo_correo::text = ANY (ARRAY[
    'VERIFICACION_CONTACTO',
    'RESULTADO_DISPONIBLE',
    'TICKET_PRESENCIAL'
  ]::text[]));
