-- =============================================================================
-- Migración 59: Evidencia Criptográfica WORM de Firma Digital para Documentos Internos
-- Proyecto: Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- Rama de Trabajo: B_GERIC
-- =============================================================================
-- INTENCIÓN TÉCNICA (IDD):
-- Resolver la restricción estructural detectada en Fase 5C.2 sobre
-- sigd_doc.documento_adjunto (chk_documento_adjunto_expediente_unico exige
-- exactamente un expediente vinculado), habilitando una extensión aditiva
-- dedicada (sigd_doc.firma_documento_interno) compatible con memorandos y
-- documentos internos con o sin expediente, protegida por inmutabilidad WORM.
-- No altera sigd_doc.documento_adjunto ni sigd_doc.firma_digital_documento.
-- Nota transaccional: sin BEGIN/COMMIT propios para preservar atomicidad bajo migrate.ts.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sigd_doc.firma_documento_interno (
  firma_documento_interno_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id       UUID NOT NULL,
  cvd                        VARCHAR(40) NOT NULL,
  persona_id                 UUID NOT NULL,
  cuenta_usuario_id          UUID NOT NULL,
  firmante_nombre            TEXT NOT NULL,
  firmante_dni               VARCHAR(20) NOT NULL,
  certificado_emisor         TEXT NOT NULL,
  certificado_serial         VARCHAR(128) NOT NULL,
  certificado_thumbprint     CHAR(64) NOT NULL,
  certificado_valido_desde   TIMESTAMPTZ NOT NULL,
  certificado_valido_hasta   TIMESTAMPTZ NOT NULL,
  certificado_publico_pem    TEXT NOT NULL,
  algoritmo_firma            VARCHAR(32) NOT NULL,
  proveedor_firma            VARCHAR(32) NOT NULL,
  nivel_confianza            VARCHAR(32) NOT NULL,
  naturaleza_firma           VARCHAR(32) NOT NULL,
  estado_verificacion        VARCHAR(40) NOT NULL,
  estado_revocacion          VARCHAR(40) NOT NULL DEFAULT 'REVOCACION_NO_VERIFICABLE',
  sha256_preparado           CHAR(64) NOT NULL,
  sha256_firmado             CHAR(64) NOT NULL,
  sha256_byte_range          CHAR(64),
  firma_b64                  TEXT NOT NULL,
  s3_bucket                  VARCHAR(120) NOT NULL,
  s3_key                     VARCHAR(500) NOT NULL,
  clave_idempotencia         VARCHAR(100),
  correlation_id             UUID NOT NULL,
  fecha_sello_firma          TIMESTAMPTZ NOT NULL DEFAULT now(),
  creado_en                  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_firma_doc_interno_doc FOREIGN KEY (documento_interno_id)
    REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  CONSTRAINT fk_firma_doc_interno_persona FOREIGN KEY (persona_id)
    REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  CONSTRAINT fk_firma_doc_interno_usuario FOREIGN KEY (cuenta_usuario_id)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,

  CONSTRAINT uq_firma_doc_interno_documento UNIQUE (documento_interno_id),
  CONSTRAINT uq_firma_doc_interno_cvd UNIQUE (cvd),

  CONSTRAINT chk_firma_doc_interno_hashes CHECK (
    certificado_thumbprint ~ '^[0-9a-fA-F]{64}$'
    AND sha256_preparado ~ '^[0-9a-fA-F]{64}$'
    AND sha256_firmado ~ '^[0-9a-fA-F]{64}$'
    AND (sha256_byte_range IS NULL OR sha256_byte_range ~ '^[0-9a-fA-F]{64}$')
  ),
  CONSTRAINT chk_firma_doc_interno_algoritmo CHECK (
    algoritmo_firma IN ('SHA256withRSA', 'SHA384withRSA', 'SHA512withRSA', 'ECDSAwithSHA256')
  ),
  CONSTRAINT chk_firma_doc_interno_nivel CHECK (
    nivel_confianza IN ('OFICIAL_RENIEC', 'LABORATORIO_NO_OFICIAL')
  ),
  CONSTRAINT chk_firma_doc_interno_naturaleza CHECK (
    naturaleza_firma IN ('PADES_PDF', 'DETACHED_CMS')
  ),
  CONSTRAINT chk_firma_doc_interno_estado_verif CHECK (
    estado_verificacion IN (
      'VERIFICADA_LABORATORIO',
      'VERIFICADA_OFICIAL_SIN_OCSP',
      'VERIFICADA_OFICIAL_CON_REVOCACION'
    )
  )
);

-- Índices en todas las llaves foráneas y claves de consulta/idempotencia
CREATE INDEX IF NOT EXISTS idx_firma_doc_interno_persona
  ON sigd_doc.firma_documento_interno(persona_id);

CREATE INDEX IF NOT EXISTS idx_firma_doc_interno_usuario
  ON sigd_doc.firma_documento_interno(cuenta_usuario_id);

CREATE INDEX IF NOT EXISTS idx_firma_doc_interno_thumbprint
  ON sigd_doc.firma_documento_interno(certificado_thumbprint);

CREATE INDEX IF NOT EXISTS idx_firma_doc_interno_sha_firmado
  ON sigd_doc.firma_documento_interno(sha256_firmado);

CREATE UNIQUE INDEX IF NOT EXISTS idx_firma_doc_interno_idempotencia
  ON sigd_doc.firma_documento_interno(clave_idempotencia) WHERE clave_idempotencia IS NOT NULL;

-- Protección WORM estricta (prohíbe UPDATE y DELETE de evidencias asentadas)
CREATE OR REPLACE FUNCTION sigd_doc.fn_proteger_firma_documento_interno_worm()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'sigd_doc.firma_documento_interno es inmutable (WORM): % prohibido sobre documento_interno_id %',
    TG_OP, OLD.documento_interno_id
    USING ERRCODE = '23001',
          HINT = 'La evidencia criptográfica de firma digital de documentos internos no puede modificarse ni eliminarse.';
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_firma_documento_interno_worm ON sigd_doc.firma_documento_interno;
CREATE TRIGGER tr_proteger_firma_documento_interno_worm
  BEFORE UPDATE OR DELETE ON sigd_doc.firma_documento_interno
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.fn_proteger_firma_documento_interno_worm();

-- Privilegios mínimos para rol operativo sigd_app (solo lectura e inserción append-only)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT, INSERT ON TABLE sigd_doc.firma_documento_interno TO sigd_app;
  END IF;
END $$;
