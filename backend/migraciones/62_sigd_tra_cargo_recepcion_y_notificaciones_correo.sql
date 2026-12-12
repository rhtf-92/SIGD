-- =============================================================================
-- Migración 62 · Cargo de Recepción Independiente (PDF) y Control Idempotente
--                de Notificaciones de Correo (Radicación FUT y Recepción)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Alcance (100% aditivo, compatible con migraciones 01..61 y expedientes históricos):
--   1. Registra el tipo documental oficial CARGO_RECEPCION (exige_firma = FALSE).
--   2. Agrega plantilla_version y es_demo a sigd_tra.fut_expediente.
--   3. Crea sigd_tra.cargo_recepcion_expediente (1:1 por expediente) vinculando
--      movimiento_tramite, documento_adjunto, datos reales del operador autenticado
--      (nombre completo, cargo institucional y área de atención), PDF, SHA-256 y folios.
--   4. Crea sigd_tra.notificacion_correo_evento con máquina de estados auditable
--      (PENDIENTE, ENVIANDO, ACEPTADO_GMAIL, FALLIDO, REINTENTO_AUTORIZADO,
--      NO_CONFIGURADO), diferenciación explícita entre aceptación de Gmail y lectura,
--      y restricción UNIQUE parcial anti-duplicados concurrentes por evento.
-- Regla DDL > 21: aditiva, idempotente, sin BEGIN ni COMMIT de nivel superior.
-- =============================================================================

INSERT INTO sigd_doc.tipo_documento (
  codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente
) VALUES (
  'CARGO_RECEPCION',
  'Cargo de Recepción Formal — Mesa de Partes',
  'pdf',
  'application/pdf',
  25,
  FALSE,
  TRUE
) ON CONFLICT (codigo) DO NOTHING;

ALTER TABLE sigd_tra.fut_expediente
  ADD COLUMN IF NOT EXISTS plantilla_version VARCHAR(60) NOT NULL DEFAULT 'FUT-IESTP-SUIZA-2026-V2';

ALTER TABLE sigd_tra.fut_expediente
  ADD COLUMN IF NOT EXISTS es_demo BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS sigd_tra.cargo_recepcion_expediente (
  cargo_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id UUID NOT NULL UNIQUE REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  movimiento_id UUID NULL,
  documento_adjunto_id UUID NOT NULL REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,
  numero_cargo VARCHAR(40) NOT NULL UNIQUE,
  cut VARCHAR(20) NOT NULL,
  numero_expediente VARCHAR(30) NOT NULL,
  procedimiento_codigo VARCHAR(30) NULL,
  procedimiento_nombre VARCHAR(300) NOT NULL,
  solicitante_nombre VARCHAR(220) NOT NULL,
  solicitante_documento VARCHAR(40) NULL,
  solicitante_correo VARCHAR(160) NULL,
  canal_recepcion VARCHAR(30) NOT NULL DEFAULT 'MESA_VIRTUAL',
  estado_recepcion VARCHAR(40) NOT NULL DEFAULT 'RECEPCIONADO',
  operador_usuario_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  operador_nombre_completo VARCHAR(220) NOT NULL,
  operador_cargo VARCHAR(180) NOT NULL,
  area_atencion_id UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  area_atencion_nombre VARCHAR(200) NOT NULL,
  observaciones TEXT NULL,
  plantilla_version VARCHAR(60) NOT NULL DEFAULT 'CARGO-RECEPCION-IESTP-SUIZA-2026-V1',
  es_demo BOOLEAN NOT NULL DEFAULT FALSE,
  s3_bucket VARCHAR(120) NOT NULL,
  s3_key VARCHAR(500) NOT NULL,
  sha256_pdf CHAR(64) NOT NULL CHECK (sha256_pdf ~ '^[a-fA-F0-9]{64}$'),
  tamano_bytes BIGINT NOT NULL CHECK (tamano_bytes > 0),
  paginas INTEGER NOT NULL DEFAULT 1 CHECK (paginas >= 1),
  folio_inicio INTEGER NULL CHECK (folio_inicio IS NULL OR folio_inicio >= 1),
  folio_fin INTEGER NULL CHECK (folio_fin IS NULL OR folio_fin >= folio_inicio),
  fecha_recepcion TIMESTAMPTZ NOT NULL DEFAULT now(),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cargo_recepcion_cut
  ON sigd_tra.cargo_recepcion_expediente (UPPER(cut));

CREATE INDEX IF NOT EXISTS idx_cargo_recepcion_operador
  ON sigd_tra.cargo_recepcion_expediente (operador_usuario_id, fecha_recepcion DESC);

CREATE TABLE IF NOT EXISTS sigd_tra.notificacion_correo_evento (
  notificacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id UUID NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  tipo_evento VARCHAR(40) NOT NULL CHECK (tipo_evento IN ('RADICACION_FUT', 'RECEPCION_CARGO')),
  clave_evento_unica VARCHAR(160) NOT NULL,
  intento_numero INTEGER NOT NULL CHECK (intento_numero >= 1),
  estado VARCHAR(30) NOT NULL CHECK (
    estado IN (
      'PENDIENTE',
      'ENVIANDO',
      'ACEPTADO_GMAIL',
      'FALLIDO',
      'REINTENTO_AUTORIZADO',
      'NO_CONFIGURADO'
    )
  ),
  confirmacion_lectura_disponible BOOLEAN NOT NULL DEFAULT FALSE,
  documento_adjunto_id UUID NULL REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,
  documento_sha256 CHAR(64) NULL CHECK (documento_sha256 IS NULL OR documento_sha256 ~ '^[a-fA-F0-9]{64}$'),
  destinatario VARCHAR(160) NOT NULL,
  destinatario_efectivo VARCHAR(160) NULL,
  asunto VARCHAR(300) NOT NULL,
  proveedor VARCHAR(30) NULL CHECK (
    proveedor IS NULL OR proveedor IN ('GMAIL_API', 'GMAIL_SMTP', 'RESEND', 'NINGUNO')
  ),
  message_id VARCHAR(255) NULL,
  estado_entrega_proveedor TEXT NULL,
  error_detalle TEXT NULL,
  idempotency_key VARCHAR(180) NOT NULL,
  solicitado_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  autorizado_reintento_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_notif_correo_evento_intento UNIQUE (clave_evento_unica, intento_numero)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notif_correo_evento_activo
  ON sigd_tra.notificacion_correo_evento (clave_evento_unica)
  WHERE estado IN ('ENVIANDO', 'ACEPTADO_GMAIL');

CREATE INDEX IF NOT EXISTS idx_notif_correo_expediente
  ON sigd_tra.notificacion_correo_evento (expediente_id, tipo_evento, intento_numero DESC);

CREATE INDEX IF NOT EXISTS idx_notif_correo_estado
  ON sigd_tra.notificacion_correo_evento (estado, actualizado_en DESC);
