CREATE TABLE IF NOT EXISTS sigd_tra.cargo_digital (
    cargo_id       UUID         NOT NULL DEFAULT gen_random_uuid()
                                CONSTRAINT pk_tra_cargo_digital PRIMARY KEY,
    expediente_id  UUID         NOT NULL UNIQUE
                                REFERENCES sigd_tra.expediente (expediente_id) ON DELETE RESTRICT,
    codigo         VARCHAR(40)  NOT NULL UNIQUE,
    canal_ingreso  VARCHAR(30)  NOT NULL,
    payload        JSONB        NOT NULL,
    hash_sha256    VARCHAR(64)  NOT NULL,
    qr_contenido   TEXT         NOT NULL,
    emitido_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_cargo_digital_codigo CHECK (codigo ~ '^CARGO-[A-F0-9]{12}$'),
    CONSTRAINT chk_cargo_digital_canal CHECK (canal_ingreso IN ('MESA_VIRTUAL', 'MESA_PRESENCIAL')),
    CONSTRAINT chk_cargo_digital_hash CHECK (hash_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_tra_cargo_digital_emitido
    ON sigd_tra.cargo_digital (emitido_en DESC);
