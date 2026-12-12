-- =============================================================================
-- Migración 61 · FUT Automático, Evidencia de Declaración de Veracidad y
--                Registro Auditado de Envíos de Correo Electrónico (FASE 2)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Justificación:
--   1. Persiste de forma 1:1 e idempotente el Formulario Único de Trámite (FUT)
--      generado automáticamente en cada radicación (externa o interna), junto
--      con su documento_adjunto_id, huella SHA-256, folios, datos dinámicos del
--      procedimiento TUPA y evidencia auditable de la Declaración de Veracidad
--      aceptada (identidad, fecha/hora, versión del texto y SHA-256 del texto).
--   2. Persiste en bitácora append-only (sigd_tra.fut_envio_correo) cada
--      intento y reintento de envío de correo con el FUT PDF adjunto,
--      registrando destinatario, fecha/hora, proveedor, resultado real,
--      message_id y detalle de error sin simular envíos ni duplicar expedientes.
-- Regla DDL > 21: aditiva, idempotente, sin BEGIN ni COMMIT de nivel superior.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sigd_tra.fut_expediente (
  fut_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id UUID NOT NULL UNIQUE REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  cut VARCHAR(20) NOT NULL,
  numero_expediente VARCHAR(30) NOT NULL,
  documento_adjunto_id UUID NOT NULL REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,
  tipo_tramite_id UUID NOT NULL REFERENCES sigd_doc.tipo_tramite_tupa(tipo_tramite_id) ON DELETE RESTRICT,
  procedimiento_codigo VARCHAR(30) NOT NULL,
  procedimiento_nombre VARCHAR(300) NOT NULL,
  canal_radicacion VARCHAR(30) NOT NULL CHECK (
    canal_radicacion IN ('MESA_VIRTUAL_PUBLICA', 'MESA_VIRTUAL_AUTENTICADA', 'MESA_PRESENCIAL')
  ),
  solicitante_tipo_doc VARCHAR(15) NOT NULL,
  solicitante_numero_doc VARCHAR(20) NOT NULL,
  solicitante_nombre VARCHAR(220) NOT NULL,
  solicitante_correo VARCHAR(160) NOT NULL,
  solicitante_telefono VARCHAR(30) NULL,
  solicitante_domicilio VARCHAR(300) NULL,
  asunto VARCHAR(500) NOT NULL,
  descripcion_solicitud TEXT NULL,
  datos_procedimiento JSONB NOT NULL DEFAULT '{}'::jsonb,
  anexos_declarados JSONB NOT NULL DEFAULT '[]'::jsonb,
  veracidad_aceptada BOOLEAN NOT NULL CHECK (veracidad_aceptada = TRUE),
  veracidad_version VARCHAR(60) NOT NULL,
  veracidad_texto_sha256 CHAR(64) NOT NULL CHECK (veracidad_texto_sha256 ~ '^[a-fA-F0-9]{64}$'),
  veracidad_aceptada_en TIMESTAMPTZ NOT NULL,
  veracidad_ip_hash CHAR(64) NULL,
  s3_bucket VARCHAR(120) NOT NULL,
  s3_key VARCHAR(500) NOT NULL,
  sha256_pdf CHAR(64) NOT NULL CHECK (sha256_pdf ~ '^[a-fA-F0-9]{64}$'),
  tamano_bytes BIGINT NOT NULL CHECK (tamano_bytes > 0),
  paginas INTEGER NOT NULL DEFAULT 1 CHECK (paginas >= 1),
  folio_inicio INTEGER NULL CHECK (folio_inicio IS NULL OR folio_inicio >= 1),
  folio_fin INTEGER NULL CHECK (folio_fin IS NULL OR folio_fin >= folio_inicio),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fut_expediente_cut
  ON sigd_tra.fut_expediente (UPPER(cut));

CREATE INDEX IF NOT EXISTS idx_fut_expediente_procedimiento
  ON sigd_tra.fut_expediente (tipo_tramite_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_fut_expediente_solicitante_doc
  ON sigd_tra.fut_expediente (solicitante_numero_doc, creado_en DESC);

CREATE TABLE IF NOT EXISTS sigd_tra.fut_envio_correo (
  envio_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fut_id UUID NOT NULL REFERENCES sigd_tra.fut_expediente(fut_id) ON DELETE RESTRICT,
  expediente_id UUID NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  intento_numero INTEGER NOT NULL CHECK (intento_numero >= 1),
  destinatario VARCHAR(160) NOT NULL,
  destinatario_efectivo VARCHAR(160) NULL,
  estado VARCHAR(30) NOT NULL CHECK (estado IN ('ENVIADO', 'FALLIDO', 'NO_CONFIGURADO')),
  proveedor VARCHAR(30) NULL CHECK (proveedor IS NULL OR proveedor IN ('GMAIL_API', 'GMAIL_SMTP', 'RESEND', 'NINGUNO')),
  message_id VARCHAR(255) NULL,
  estado_entrega_proveedor TEXT NULL,
  error_detalle TEXT NULL,
  idempotency_key VARCHAR(160) NOT NULL,
  solicitado_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  intentado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_fut_envio_intento UNIQUE (fut_id, intento_numero)
);

CREATE INDEX IF NOT EXISTS idx_fut_envio_expediente
  ON sigd_tra.fut_envio_correo (expediente_id, intento_numero DESC);

CREATE INDEX IF NOT EXISTS idx_fut_envio_estado
  ON sigd_tra.fut_envio_correo (estado, intentado_en DESC);
