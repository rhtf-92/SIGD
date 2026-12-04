CREATE TABLE IF NOT EXISTS sigd_auth.recuperacion_password (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    id_usuario UUID NOT NULL
        REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE CASCADE,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
    expira_en TIMESTAMPTZ NOT NULL,
    usado_en TIMESTAMPTZ NULL,
    CONSTRAINT chk_recuperacion_password_expiracion CHECK (expira_en > creado_en)
);

CREATE INDEX IF NOT EXISTS idx_recuperacion_password_usuario_reciente
    ON sigd_auth.recuperacion_password (id_usuario, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_recuperacion_password_expiracion
    ON sigd_auth.recuperacion_password (expira_en);
