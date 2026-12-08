-- =============================================================================
-- SIGD - Migración M69 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 4B-1: Preparación técnica del circuito de autorización,
-- abastecimiento, entrega y conformidad sobre requerimientos internos.
--
-- REGLAS DE INTEGRIDAD:
--   - Exclusiva de `sigd_lab`: aborta inmediatamente en cualquier otra BD.
--   - NO crea áreas oficiales inexistentes en `sigd_org.area`.
--   - NO asigna autoridades institucionales de aprobación, Abastecimiento,
--     Almacén, Unidad Administrativa ni Conformidad hasta confirmación real.
--   - Todas las alteraciones sobre tablas existentes usan columnas NULL o
--     con DEFAULT constante e índices en llaves foráneas para evitar table locks.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M69] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Ampliar configuración versionada de competencias, documentos y permisos por transición
ALTER TABLE sigd_doc.configuracion_requerimiento_circuito
  ADD COLUMN IF NOT EXISTS unidad_ejecutora_area_id               UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS unidad_entrega_area_id                 UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS entrega_confirmada_institucional       BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS etapa_entrega_estado_defecto           VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  ADD COLUMN IF NOT EXISTS conformidad_cargo_codigo               VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS conformidad_perfil_codigo              VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS conformidad_confirmada_institucional   BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS documentos_requeridos_por_actuacion    JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS permisos_por_transicion                JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_abast
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_abastecimiento_area_id)
  WHERE unidad_abastecimiento_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_almacen
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_almacen_area_id)
  WHERE unidad_almacen_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_admin
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_administrativa_area_id)
  WHERE unidad_administrativa_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_ejec
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_ejecutora_area_id)
  WHERE unidad_ejecutora_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_entrega
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_entrega_area_id)
  WHERE unidad_entrega_area_id IS NOT NULL;

UPDATE sigd_doc.configuracion_requerimiento_circuito
SET
  documentos_requeridos_por_actuacion = jsonb_build_object(
    'EMITIR', jsonb_build_array('REQ_INT'),
    'OBSERVAR', jsonb_build_array(),
    'RESPONDER_OBSERVACION', jsonb_build_array(),
    'SOLICITAR_CORRECCION', jsonb_build_array(),
    'APROBAR', jsonb_build_array('REQ_INT'),
    'RECHAZAR', jsonb_build_array(),
    'ATENDER_ABASTECIMIENTO', jsonb_build_array('REQ_INT'),
    'ENTREGAR', jsonb_build_array('REQ_INT'),
    'CONFORMIDAD', jsonb_build_array()
  ),
  permisos_por_transicion = jsonb_build_object(
    'REDACTAR', 'DOCUMENTO_REDACTAR',
    'EMITIR', 'DOCUMENTO_EMITIR',
    'OBSERVAR', 'EXPEDIENTE_OBSERVAR',
    'RESPONDER_OBSERVACION', 'DOCUMENTO_EMITIR',
    'SOLICITAR_CORRECCION', 'EXPEDIENTE_OBSERVAR',
    'APROBAR', 'DOCUMENTO_FIRMAR',
    'RECHAZAR', 'EXPEDIENTE_RESOLVER',
    'ATENDER_ABASTECIMIENTO', 'EXPEDIENTE_RESOLVER',
    'ENTREGAR', 'DOCUMENTO_RECEPCIONAR',
    'CONFORMIDAD', 'DOCUMENTO_ACUSAR'
  ),
  entrega_confirmada_institucional = FALSE,
  conformidad_confirmada_institucional = FALSE,
  etapa_entrega_estado_defecto = 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'
WHERE codigo_circuito = 'REQ_INT_COORD_DSI_PILOTO'
  AND version = 1;

-- 2. Ampliar estado de entrega, corrección e idempotencia en requerimiento_interno
ALTER TABLE sigd_doc.requerimiento_interno
  ADD COLUMN IF NOT EXISTS etapa_entrega_estado              VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  ADD COLUMN IF NOT EXISTS motivo_solicitud_correccion       TEXT NULL,
  ADD COLUMN IF NOT EXISTS ultima_clave_idempotencia         VARCHAR(160) NULL,
  ADD COLUMN IF NOT EXISTS documento_conformidad_sustento_id UUID NULL REFERENCES sigd_doc.requerimiento_interno_sustento(sustento_id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_req_int_doc_conformidad_sustento
  ON sigd_doc.requerimiento_interno (documento_conformidad_sustento_id)
  WHERE documento_conformidad_sustento_id IS NOT NULL;

ALTER TABLE sigd_doc.requerimiento_interno
  DROP CONSTRAINT IF EXISTS chk_req_int_estado;

ALTER TABLE sigd_doc.requerimiento_interno
  ADD CONSTRAINT chk_req_int_estado CHECK (estado::text = ANY (ARRAY[
    'BORRADOR',
    'EMITIDO',
    'PENDIENTE_REVISION',
    'OBSERVADO',
    'CORRECCION_SOLICITADA',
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

-- 3. Ampliar requerimiento_interno_item con cantidades separadas por etapa y trazabilidad
ALTER TABLE sigd_doc.requerimiento_interno_item
  ADD COLUMN IF NOT EXISTS disponibilidad_informada NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS saldo_pendiente          NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS motivo_atencion_parcial  TEXT NULL,
  ADD COLUMN IF NOT EXISTS motivo_rechazo           TEXT NULL,
  ADD COLUMN IF NOT EXISTS evidencia_sustento_id    UUID NULL REFERENCES sigd_doc.requerimiento_interno_sustento(sustento_id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_req_int_item_evidencia
  ON sigd_doc.requerimiento_interno_item (evidencia_sustento_id)
  WHERE evidencia_sustento_id IS NOT NULL;

ALTER TABLE sigd_doc.requerimiento_interno_item
  DROP CONSTRAINT IF EXISTS chk_req_item_cant_aprob_nn,
  DROP CONSTRAINT IF EXISTS chk_req_item_disp_nn,
  DROP CONSTRAINT IF EXISTS chk_req_item_cant_atend_nn,
  DROP CONSTRAINT IF EXISTS chk_req_item_saldo_nn;

ALTER TABLE sigd_doc.requerimiento_interno_item
  ADD CONSTRAINT chk_req_item_cant_aprob_nn CHECK (cantidad_aprobada IS NULL OR cantidad_aprobada >= 0) NOT VALID,
  ADD CONSTRAINT chk_req_item_disp_nn CHECK (disponibilidad_informada IS NULL OR disponibilidad_informada >= 0) NOT VALID,
  ADD CONSTRAINT chk_req_item_cant_atend_nn CHECK (cantidad_atendida IS NULL OR cantidad_atendida >= 0) NOT VALID,
  ADD CONSTRAINT chk_req_item_saldo_nn CHECK (saldo_pendiente IS NULL OR saldo_pendiente >= 0) NOT VALID;

ALTER TABLE sigd_doc.requerimiento_interno_item
  VALIDATE CONSTRAINT chk_req_item_cant_aprob_nn,
  VALIDATE CONSTRAINT chk_req_item_disp_nn,
  VALIDATE CONSTRAINT chk_req_item_cant_atend_nn,
  VALIDATE CONSTRAINT chk_req_item_saldo_nn;

-- 4. Entidad estructural para entrega y conformidad interna (sin inventar constancias oficiales)
CREATE TABLE IF NOT EXISTS sigd_doc.requerimiento_interno_entrega (
  entrega_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requerimiento_id          UUID NOT NULL REFERENCES sigd_doc.requerimiento_interno(requerimiento_id) ON DELETE CASCADE,
  responsable_entrega_id    UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  responsable_recepcion_id  UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  unidad_entrega_area_id    UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  fecha_entrega             TIMESTAMPTZ NOT NULL DEFAULT now(),
  detalle_items             JSONB NOT NULL DEFAULT '[]'::jsonb,
  observaciones             TEXT NULL,
  estado_bien               VARCHAR(30) NOT NULL DEFAULT 'CONFORME',
  conformidad_estado        VARCHAR(30) NOT NULL DEFAULT 'PENDIENTE',
  conformidad_actor_id      UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  conformidad_fecha         TIMESTAMPTZ NULL,
  conformidad_observacion   TEXT NULL,
  evidencia_sustento_id     UUID NULL REFERENCES sigd_doc.requerimiento_interno_sustento(sustento_id) ON DELETE RESTRICT,
  clave_idempotencia        VARCHAR(160) NOT NULL,
  cantidades_inmutables     BOOLEAN NOT NULL DEFAULT TRUE,
  cerrado_en                TIMESTAMPTZ NULL,
  cerrado_por               UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_req_entrega_idemp UNIQUE (requerimiento_id, clave_idempotencia),
  CONSTRAINT chk_req_ent_estado_bien CHECK (estado_bien::text = ANY (ARRAY['CONFORME', 'PARCIAL', 'OBSERVADO', 'NO_CONFORME']::text[])),
  CONSTRAINT chk_req_ent_conformidad CHECK (conformidad_estado::text = ANY (ARRAY['PENDIENTE', 'OTORGADA', 'DISCONFORME']::text[]))
);

CREATE INDEX IF NOT EXISTS idx_req_ent_req
  ON sigd_doc.requerimiento_interno_entrega (requerimiento_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_req_ent_resp_entrega
  ON sigd_doc.requerimiento_interno_entrega (responsable_entrega_id);

CREATE INDEX IF NOT EXISTS idx_req_ent_resp_recepcion
  ON sigd_doc.requerimiento_interno_entrega (responsable_recepcion_id);

CREATE INDEX IF NOT EXISTS idx_req_ent_unidad_area
  ON sigd_doc.requerimiento_interno_entrega (unidad_entrega_area_id)
  WHERE unidad_entrega_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_ent_conformidad_actor
  ON sigd_doc.requerimiento_interno_entrega (conformidad_actor_id)
  WHERE conformidad_actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_ent_evidencia
  ON sigd_doc.requerimiento_interno_entrega (evidencia_sustento_id)
  WHERE evidencia_sustento_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_ent_cerrado_por
  ON sigd_doc.requerimiento_interno_entrega (cerrado_por)
  WHERE cerrado_por IS NOT NULL;
