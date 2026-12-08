-- ============================================================================
-- MIGRACIÓN 75 (EXCLUSIVA sigd_lab): Observaciones y Devoluciones Internas
-- Bloque 6A-4 — Circuito B (entre unidades institucionales) sobre RutaDoc/DocuCore.
-- No altera sigd_rut.expediente_observacion (reservado a subsanación ciudadana C)
-- ni muta catálogos FSM WORM ni toca sigd_prueba.
-- ============================================================================

CREATE TABLE IF NOT EXISTS sigd_rut.observacion_interna_expediente (
  observacion_interna_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id uuid NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  numero_observacion integer NOT NULL CHECK (numero_observacion > 0),
  estado varchar(40) NOT NULL CHECK (
    estado IN (
      'PENDIENTE_ATENCION',
      'RESPONDIDA_PENDIENTE_VERIFICACION',
      'VERIFICADA_CONFORME',
      'RECHAZADA_INSUFICIENTE'
    )
  ),
  area_emisora_id uuid NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  area_destino_id uuid NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  usuario_emisor_id uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  persona_emisor_id uuid NOT NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  estado_expediente_al_observar varchar(40) NOT NULL,
  motivo text NOT NULL,
  documentos_faltantes jsonb NOT NULL DEFAULT '[]'::jsonb,
  anexos_referencias jsonb NOT NULL DEFAULT '[]'::jsonb,
  documento_sustento_id uuid NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  documento_sustento_version integer NULL,
  documento_sustento_sha256 varchar(64) NULL,
  movimiento_origen_id uuid NULL,
  es_con_devolucion boolean NOT NULL DEFAULT false,
  movimiento_devolucion_id uuid NULL,
  movimiento_devolucion_fecha_hora timestamptz NULL,
  fecha_limite timestamptz NULL,
  clave_idempotencia varchar(128) NULL UNIQUE,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_obs_interna_exp_num UNIQUE (expediente_id, numero_observacion),
  CONSTRAINT chk_obs_interna_areas_distintas CHECK (area_emisora_id <> area_destino_id),
  CONSTRAINT chk_obs_interna_mov_dev_par CHECK ((movimiento_devolucion_id IS NULL) = (movimiento_devolucion_fecha_hora IS NULL)),
  CONSTRAINT chk_obs_interna_sha CHECK (documento_sustento_sha256 IS NULL OR documento_sustento_sha256 ~ '^[0-9a-fA-F]{64}$')
);

CREATE INDEX IF NOT EXISTS ix_obs_interna_exp_num
  ON sigd_rut.observacion_interna_expediente (expediente_id, numero_observacion DESC);
CREATE INDEX IF NOT EXISTS ix_obs_interna_destino_estado
  ON sigd_rut.observacion_interna_expediente (area_destino_id, estado);
CREATE INDEX IF NOT EXISTS ix_obs_interna_emisora
  ON sigd_rut.observacion_interna_expediente (area_emisora_id);
CREATE INDEX IF NOT EXISTS ix_obs_interna_doc_sustento
  ON sigd_rut.observacion_interna_expediente (documento_sustento_id);

CREATE TABLE IF NOT EXISTS sigd_rut.observacion_interna_respuesta (
  respuesta_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  observacion_interna_id uuid NOT NULL REFERENCES sigd_rut.observacion_interna_expediente(observacion_interna_id) ON DELETE RESTRICT,
  expediente_id uuid NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  numero_secuencia integer NOT NULL CHECK (numero_secuencia > 0),
  tipo_actuacion varchar(35) NOT NULL CHECK (
    tipo_actuacion IN ('RESPUESTA_INTERNA', 'VERIFICACION_CONFORME', 'VERIFICACION_RECHAZADA')
  ),
  area_actor_id uuid NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  usuario_actor_id uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  persona_actor_id uuid NOT NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  detalle text NOT NULL,
  documento_respuesta_id uuid NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  documento_respuesta_version integer NULL,
  documento_respuesta_sha256 varchar(64) NULL,
  anexos jsonb NOT NULL DEFAULT '[]'::jsonb,
  movimiento_retorno_id uuid NULL,
  movimiento_retorno_fecha_hora timestamptz NULL,
  clave_idempotencia varchar(128) NULL UNIQUE,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_obs_interna_resp_seq UNIQUE (observacion_interna_id, numero_secuencia),
  CONSTRAINT chk_obs_interna_resp_mov_par CHECK ((movimiento_retorno_id IS NULL) = (movimiento_retorno_fecha_hora IS NULL)),
  CONSTRAINT chk_obs_interna_resp_sha CHECK (documento_respuesta_sha256 IS NULL OR documento_respuesta_sha256 ~ '^[0-9a-fA-F]{64}$')
);

CREATE INDEX IF NOT EXISTS ix_obs_interna_resp_obs_seq
  ON sigd_rut.observacion_interna_respuesta (observacion_interna_id, numero_secuencia ASC);
CREATE INDEX IF NOT EXISTS ix_obs_interna_resp_exp
  ON sigd_rut.observacion_interna_respuesta (expediente_id);
CREATE INDEX IF NOT EXISTS ix_obs_interna_resp_doc
  ON sigd_rut.observacion_interna_respuesta (documento_respuesta_id);

CREATE OR REPLACE FUNCTION sigd_rut.fn_proteger_obs_interna_resp_worm()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'TABLA_WORM_INMUTABLE: sigd_rut.observacion_interna_respuesta es solo de inserción (WORM).';
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_obs_interna_resp_worm ON sigd_rut.observacion_interna_respuesta;
CREATE TRIGGER tr_proteger_obs_interna_resp_worm
  BEFORE UPDATE OR DELETE ON sigd_rut.observacion_interna_respuesta
  FOR EACH ROW
  EXECUTE FUNCTION sigd_rut.fn_proteger_obs_interna_resp_worm();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT, INSERT, UPDATE ON sigd_rut.observacion_interna_expediente TO sigd_app;
    GRANT SELECT, INSERT ON sigd_rut.observacion_interna_respuesta TO sigd_app;
  END IF;
END $$;
