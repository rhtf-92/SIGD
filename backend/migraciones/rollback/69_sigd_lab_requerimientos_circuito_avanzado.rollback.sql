-- =============================================================================
-- ROLLBACK M69 (EXCLUSIVO PARA LABORATORIO AISLADO `sigd_lab`)
-- Revierte los cambios estructurales de Bloque 4B-1 de forma segura.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M69-ROLLBACK] Exclusivo de sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS sigd_doc.requerimiento_interno_entrega;

DROP INDEX IF EXISTS sigd_doc.idx_req_int_item_evidencia;
ALTER TABLE sigd_doc.requerimiento_interno_item
  DROP CONSTRAINT IF EXISTS chk_req_item_cant_aprob_nn,
  DROP CONSTRAINT IF EXISTS chk_req_item_disp_nn,
  DROP CONSTRAINT IF EXISTS chk_req_item_cant_atend_nn,
  DROP CONSTRAINT IF EXISTS chk_req_item_saldo_nn,
  DROP COLUMN IF EXISTS evidencia_sustento_id,
  DROP COLUMN IF EXISTS motivo_rechazo,
  DROP COLUMN IF EXISTS motivo_atencion_parcial,
  DROP COLUMN IF EXISTS saldo_pendiente,
  DROP COLUMN IF EXISTS disponibilidad_informada;

DROP INDEX IF EXISTS sigd_doc.idx_req_int_doc_conformidad_sustento;
ALTER TABLE sigd_doc.requerimiento_interno
  DROP CONSTRAINT IF EXISTS chk_req_int_estado,
  DROP COLUMN IF EXISTS documento_conformidad_sustento_id,
  DROP COLUMN IF EXISTS ultima_clave_idempotencia,
  DROP COLUMN IF EXISTS motivo_solicitud_correccion,
  DROP COLUMN IF EXISTS etapa_entrega_estado;

ALTER TABLE sigd_doc.requerimiento_interno
  ADD CONSTRAINT chk_req_int_estado CHECK (estado::text = ANY (ARRAY[
    'BORRADOR',
    'EMITIDO',
    'PENDIENTE_REVISION',
    'OBSERVADO',
    'APROBADO',
    'RECHAZADO',
    'ATENDIDO_PARCIAL',
    'ATENDIDO_TOTAL',
    'ENTREGADO',
    'CERRADO',
    'ANULADO'
  ]::text[])) NOT VALID;
ALTER TABLE sigd_doc.requerimiento_interno
  VALIDATE CONSTRAINT chk_req_int_estado;

DROP INDEX IF EXISTS sigd_doc.idx_cfg_req_circ_entrega;
DROP INDEX IF EXISTS sigd_doc.idx_cfg_req_circ_ejec;
DROP INDEX IF EXISTS sigd_doc.idx_cfg_req_circ_admin;
DROP INDEX IF EXISTS sigd_doc.idx_cfg_req_circ_almacen;
DROP INDEX IF EXISTS sigd_doc.idx_cfg_req_circ_abast;

ALTER TABLE sigd_doc.configuracion_requerimiento_circuito
  DROP COLUMN IF EXISTS permisos_por_transicion,
  DROP COLUMN IF EXISTS documentos_requeridos_por_actuacion,
  DROP COLUMN IF EXISTS conformidad_confirmada_institucional,
  DROP COLUMN IF EXISTS conformidad_perfil_codigo,
  DROP COLUMN IF EXISTS conformidad_cargo_codigo,
  DROP COLUMN IF EXISTS etapa_entrega_estado_defecto,
  DROP COLUMN IF EXISTS entrega_confirmada_institucional,
  DROP COLUMN IF EXISTS unidad_entrega_area_id,
  DROP COLUMN IF EXISTS unidad_ejecutora_area_id;
