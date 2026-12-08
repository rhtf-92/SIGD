-- =============================================================================
-- SIGD - Rollback M67 (EXCLUSIVO PARA `sigd_lab`)
-- Revierte los objetos aditivos de atención comercial y vinculación de pagos SOL.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M67-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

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
    'ALERTA_INTERNA_SUBSANACION'
  ]::text[]));

DROP INDEX IF EXISTS sigd_tra.idx_entrega_envio_sol;
ALTER TABLE sigd_tra.entrega_registro_envio
  DROP COLUMN IF EXISTS solicitud_dinamica_id;

ALTER TABLE sigd_tra.orden_pago
  DROP CONSTRAINT IF EXISTS chk_tra_orden_pago_origen;
DROP INDEX IF EXISTS sigd_tra.uq_tra_orden_pago_sol_principal_activa;
DROP INDEX IF EXISTS sigd_tra.idx_tra_orden_pago_solicitud;
ALTER TABLE sigd_tra.orden_pago
  DROP COLUMN IF EXISTS solicitud_dinamica_id;

DROP TABLE IF EXISTS sigd_doc.solicitud_comercial_autorizacion;
DROP TABLE IF EXISTS sigd_doc.solicitud_comercial_historial;

DROP INDEX IF EXISTS sigd_doc.uq_sol_dinamica_idemp_radicacion;
DROP INDEX IF EXISTS sigd_doc.idx_sol_dinamica_papeleta_doc;
DROP INDEX IF EXISTS sigd_doc.idx_sol_dinamica_cfg_comercial;
DROP INDEX IF EXISTS sigd_doc.idx_sol_dinamica_area_estado;

ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  DROP COLUMN IF EXISTS fecha_entrega,
  DROP COLUMN IF EXISTS observacion_operativa,
  DROP COLUMN IF EXISTS papeleta_doc_interno_id,
  DROP COLUMN IF EXISTS autorizacion_salida_ref,
  DROP COLUMN IF EXISTS autorizacion_salida_estado,
  DROP COLUMN IF EXISTS idempotency_key_radicacion,
  DROP COLUMN IF EXISTS version_concurrencia,
  DROP COLUMN IF EXISTS cantidad_entregada,
  DROP COLUMN IF EXISTS cantidad_aceptada,
  DROP COLUMN IF EXISTS cantidad_ofrecida,
  DROP COLUMN IF EXISTS cantidad_disponible,
  DROP COLUMN IF EXISTS cantidad_solicitada,
  DROP COLUMN IF EXISTS precio_unitario_aplicado,
  DROP COLUMN IF EXISTS variante_codigo,
  DROP COLUMN IF EXISTS config_comercial_id,
  DROP COLUMN IF EXISTS area_asignada_id;

ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  DROP CONSTRAINT IF EXISTS chk_solicitud_dinamica_estado;

ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  ADD CONSTRAINT chk_solicitud_dinamica_estado
  CHECK (estado::text = ANY (ARRAY[
    'SOLICITADO',
    'EN_REVISION',
    'APROBADO',
    'RECHAZADO',
    'ATENDIDO',
    'CANCELADO'
  ]::text[]));

DROP TABLE IF EXISTS sigd_doc.configuracion_atencion_comercial;
