CREATE SEQUENCE IF NOT EXISTS sigd_doc.firma_digital_cvd_seq
    START WITH 1
    INCREMENT BY 1;

ALTER TABLE sigd_doc.firma_digital_documento
    ALTER COLUMN cvd SET DEFAULT (
        'CVD-' ||
        to_char(current_date, 'YYYY') ||
        '-RD-' ||
        lpad(nextval('sigd_doc.firma_digital_cvd_seq')::text, 6, '0') ||
        '-' ||
        upper(substr(md5(gen_random_uuid()::text), 1, 4))
    );

CREATE TABLE IF NOT EXISTS sigd_doc.firma_digital_demo (
    cvd                 VARCHAR(64) PRIMARY KEY,
    documento_id        VARCHAR(128) NOT NULL,
    anio                SMALLINT NOT NULL,
    tipo_acto           VARCHAR(6) NOT NULL,
    numero_documento    VARCHAR(100) NOT NULL,
    asunto              VARCHAR(255) NOT NULL,
    sha256_origen       CHAR(64) NOT NULL,
    sha256_firmado      CHAR(64) NOT NULL,
    firmante            VARCHAR(255) NOT NULL DEFAULT 'Firma simulada (solo desarrollo)',
    fecha_sello_tsa     TIMESTAMPTZ NOT NULL DEFAULT now(),
    estado              VARCHAR(32) NOT NULL DEFAULT 'DEMO_SIN_VALIDEZ_LEGAL',
    creado_en           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_firma_digital_demo_cvd
        CHECK (cvd ~ '^CVD-[0-9]{4}-[A-Z]{2,6}-[0-9]{6}-[A-Z0-9]{4}$'),
    CONSTRAINT chk_firma_digital_demo_hashes
        CHECK (sha256_origen ~ '^[0-9a-f]{64}$' AND sha256_firmado ~ '^[0-9a-f]{64}$'),
    CONSTRAINT chk_firma_digital_demo_estado
        CHECK (estado = 'DEMO_SIN_VALIDEZ_LEGAL'),
    CONSTRAINT chk_firma_digital_demo_datos_cvd
        CHECK (
            split_part(cvd, '-', 2) = anio::text
            AND split_part(cvd, '-', 3) = tipo_acto
            AND split_part(cvd, '-', 4) = lpad(documento_id, 6, '0')
            AND split_part(cvd, '-', 5) = upper(substr(sha256_origen, 1, 4))
        )
);

INSERT INTO sigd_doc.firma_digital_demo (
    cvd,
    documento_id,
    anio,
    tipo_acto,
    numero_documento,
    asunto,
    sha256_origen,
    sha256_firmado,
    firmante,
    fecha_sello_tsa,
    estado
) VALUES (
    'CVD-2026-RD-000412-892F',
    '412',
    2026,
    'RD',
    'RD N.° 0412-2026-DG-IESTP-SUIZA',
    'Confiere título profesional técnico.',
    '892f000000000000000000000000000000000000000000000000000000000000',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'Firma simulada (solo desarrollo)',
    '2026-01-01T12:00:00-05:00',
    'DEMO_SIN_VALIDEZ_LEGAL'
) ON CONFLICT (cvd) DO NOTHING;
