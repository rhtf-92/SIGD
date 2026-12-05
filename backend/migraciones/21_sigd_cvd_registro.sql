-- =============================================================================
-- Migración 21 · Registro y Emisión de Documentos con CVD (sigd_doc.registro_cvd)
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS sigd_doc;

CREATE SEQUENCE IF NOT EXISTS sigd_doc.seq_registro_cvd START 1;

CREATE TABLE IF NOT EXISTS sigd_doc.registro_cvd (
    cvd_id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    cvd                   VARCHAR(40)  NOT NULL UNIQUE,
    numero_documento      VARCHAR(120) NOT NULL,
    tipo_documento        VARCHAR(20)  NOT NULL DEFAULT 'RD'
                                       CONSTRAINT chk_registro_cvd_tipo CHECK (
                                           tipo_documento IN ('RD', 'CERT', 'CONST', 'OFICIO', 'MEMO', 'INF', 'ACTA', 'OTRO')
                                       ),
    asunto                TEXT         NOT NULL,
    codigo_expediente     VARCHAR(30)  NULL,
    firmante_nombre       VARCHAR(200) NOT NULL,
    firmante_cargo        VARCHAR(160) NOT NULL,
    entidad_certificadora VARCHAR(160) NOT NULL DEFAULT 'Emision Digital Institucional',
    sha256_documento      CHAR(64)     NOT NULL
                                       CONSTRAINT chk_registro_cvd_sha256 CHECK (sha256_documento ~ '^[0-9a-fA-F]{64}$'),
    nombre_archivo        VARCHAR(255) NULL,
    tamano_bytes          INTEGER      NULL,
    pdf_estampado         BYTEA        NULL,
    fecha_emision         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    fecha_sello_tsa       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    estado                VARCHAR(30)  NOT NULL DEFAULT 'VIGENTE'
                                       CONSTRAINT chk_registro_cvd_estado CHECK (
                                           estado IN ('VIGENTE', 'ANULADO', 'REVOCADO')
                                       ),
    motivo_estado         TEXT         NULL,
    emitido_por           UUID         NULL,
    creado_en             TIMESTAMPTZ  NOT NULL DEFAULT now(),
    actualizado_en        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_registro_cvd_cvd
    ON sigd_doc.registro_cvd (cvd);

CREATE INDEX IF NOT EXISTS idx_registro_cvd_sha256
    ON sigd_doc.registro_cvd (sha256_documento);

CREATE INDEX IF NOT EXISTS idx_registro_cvd_expediente
    ON sigd_doc.registro_cvd (codigo_expediente);

CREATE INDEX IF NOT EXISTS idx_registro_cvd_estado
    ON sigd_doc.registro_cvd (estado);

CREATE INDEX IF NOT EXISTS idx_registro_cvd_creado_en
    ON sigd_doc.registro_cvd (creado_en DESC);
