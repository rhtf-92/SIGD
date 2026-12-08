-- =============================================================================
-- Migración 60: Entrega Institucional, Recepción y Trazabilidad de Documentos Internos
-- Proyecto: Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- Rama de Trabajo: B_GERIC
-- =============================================================================
-- INTENCIÓN TÉCNICA (IDD):
-- Incorporar las estructuras aditivas necesarias para registrar la entrega
-- formal entre unidades orgánicas (piloto SDA -> CI), bandeja de recepción,
-- puesta a disposición durable con Outbox, confirmación de recepción y acuse
-- de recibo trazable para documentos internos emitidos (MEM).
-- No altera sigd_rut.movimiento_tramite ni tablas históricas existentes.
-- Nota transaccional: sin BEGIN/COMMIT propios para preservar atomicidad bajo migrate.ts.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sigd_doc.entrega_documento_interno (
  entrega_id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id      UUID NOT NULL,
  area_emisora_id           UUID NOT NULL,
  area_destinataria_id      UUID NOT NULL,
  estado_entrega            VARCHAR(32) NOT NULL DEFAULT 'PUESTO_A_DISPOSICION',
  enviado_por               UUID NOT NULL,
  enviado_en                TIMESTAMPTZ NOT NULL DEFAULT now(),
  puesto_a_disposicion_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
  recibido_por              UUID,
  recibido_en               TIMESTAMPTZ,
  acuse_por                 UUID,
  acuse_en                  TIMESTAMPTZ,
  observacion_recepcion     TEXT,
  outbox_evento_id          UUID,
  clave_idempotencia        VARCHAR(100),
  correlation_id            UUID NOT NULL,
  creado_en                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_entrega_doc_interno_doc FOREIGN KEY (documento_interno_id)
    REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_doc_interno_emisora FOREIGN KEY (area_emisora_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_doc_interno_destinataria FOREIGN KEY (area_destinataria_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_doc_interno_enviado_por FOREIGN KEY (enviado_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_doc_interno_recibido_por FOREIGN KEY (recibido_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_doc_interno_acuse_por FOREIGN KEY (acuse_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,

  CONSTRAINT uq_entrega_doc_interno_documento UNIQUE (documento_interno_id),

  CONSTRAINT chk_entrega_doc_interno_estado CHECK (
    estado_entrega IN ('PUESTO_A_DISPOSICION', 'RECIBIDO', 'ACUSADO')
  ),
  CONSTRAINT chk_entrega_doc_interno_recepcion CHECK (
    estado_entrega = 'PUESTO_A_DISPOSICION'
    OR (
      (recibido_en IS NOT NULL AND recibido_por IS NOT NULL)
      OR (estado_entrega = 'ACUSADO' AND acuse_en IS NOT NULL AND acuse_por IS NOT NULL)
    )
  ),
  CONSTRAINT chk_entrega_doc_interno_acuse CHECK (
    estado_entrega <> 'ACUSADO' OR (acuse_en IS NOT NULL AND acuse_por IS NOT NULL)
  )
);

-- Índices B-tree en todas las llaves foráneas y rutas de consulta de bandeja
CREATE INDEX IF NOT EXISTS idx_entrega_doc_interno_emisora
  ON sigd_doc.entrega_documento_interno(area_emisora_id);

CREATE INDEX IF NOT EXISTS idx_entrega_doc_interno_destinataria
  ON sigd_doc.entrega_documento_interno(area_destinataria_id);

CREATE INDEX IF NOT EXISTS idx_entrega_doc_interno_bandeja_recibidos
  ON sigd_doc.entrega_documento_interno(area_destinataria_id, estado_entrega, enviado_en DESC);

CREATE INDEX IF NOT EXISTS idx_entrega_doc_interno_enviado_por
  ON sigd_doc.entrega_documento_interno(enviado_por);

CREATE INDEX IF NOT EXISTS idx_entrega_doc_interno_recibido_por
  ON sigd_doc.entrega_documento_interno(recibido_por) WHERE recibido_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entrega_doc_interno_acuse_por
  ON sigd_doc.entrega_documento_interno(acuse_por) WHERE acuse_por IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_entrega_doc_interno_idempotencia
  ON sigd_doc.entrega_documento_interno(clave_idempotencia) WHERE clave_idempotencia IS NOT NULL;

-- Bitácora inmutable append-only de trazabilidad de entrega, lectura y acuse
CREATE TABLE IF NOT EXISTS sigd_doc.entrega_documento_interno_evento (
  evento_entrega_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entrega_id           UUID NOT NULL,
  documento_interno_id UUID NOT NULL,
  tipo_evento          VARCHAR(40) NOT NULL,
  actor_usuario_id     UUID NOT NULL,
  area_actor_id        UUID,
  detalle              JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id       UUID NOT NULL,
  registrado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_entrega_evento_entrega FOREIGN KEY (entrega_id)
    REFERENCES sigd_doc.entrega_documento_interno(entrega_id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_evento_doc FOREIGN KEY (documento_interno_id)
    REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_evento_actor FOREIGN KEY (actor_usuario_id)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_entrega_evento_area FOREIGN KEY (area_actor_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,

  CONSTRAINT chk_entrega_evento_tipo CHECK (
    tipo_evento IN (
      'EMISION_Y_ENVIO',
      'PUESTA_A_DISPOSICION',
      'LECTURA_DESTINATARIO',
      'RECEPCION_CONFIRMADA',
      'ACUSE_RECIBO',
      'REINTENTO_NOTIFICACION'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_entrega_evento_entrega
  ON sigd_doc.entrega_documento_interno_evento(entrega_id, registrado_en ASC);

CREATE INDEX IF NOT EXISTS idx_entrega_evento_doc
  ON sigd_doc.entrega_documento_interno_evento(documento_interno_id, registrado_en ASC);

CREATE INDEX IF NOT EXISTS idx_entrega_evento_actor
  ON sigd_doc.entrega_documento_interno_evento(actor_usuario_id);

CREATE INDEX IF NOT EXISTS idx_entrega_evento_area
  ON sigd_doc.entrega_documento_interno_evento(area_actor_id) WHERE area_actor_id IS NOT NULL;

-- Protección WORM sobre eventos históricos de entrega/recepción/acuse
CREATE OR REPLACE FUNCTION sigd_doc.fn_proteger_entrega_doc_interno_evento_worm()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'sigd_doc.entrega_documento_interno_evento es inmutable (WORM): % prohibido sobre evento %',
    TG_OP, OLD.evento_entrega_id
    USING ERRCODE = '23001',
          HINT = 'Los eventos de trazabilidad de entrega institucional no pueden modificarse ni eliminarse.';
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_entrega_doc_interno_evento_worm ON sigd_doc.entrega_documento_interno_evento;
CREATE TRIGGER tr_proteger_entrega_doc_interno_evento_worm
  BEFORE UPDATE OR DELETE ON sigd_doc.entrega_documento_interno_evento
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.fn_proteger_entrega_doc_interno_evento_worm();

-- Privilegios mínimos para rol operativo sigd_app
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE sigd_doc.entrega_documento_interno TO sigd_app;
    GRANT SELECT, INSERT ON TABLE sigd_doc.entrega_documento_interno_evento TO sigd_app;
  END IF;
END $$;
