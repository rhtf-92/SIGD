-- =============================================================================
-- Migracion 20 - Politicas de Seguridad, Intentos de Acceso y Bloqueos de Cuenta
-- Sistema Integral de Gestion Documentaria (SIGD)
-- -----------------------------------------------------------------------------
-- Depende de: 01_sigd_audit.sql, 02_sigd_auth.sql, 03_sigd_org.sql
-- Notas     : Sin BEGIN/COMMIT (el runner src/db/migrate.ts gestiona la TX).
--             100% repetible/idempotente. Sin tildes.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sigd_auth.politica_seguridad (
    clave                 VARCHAR(30) PRIMARY KEY,
    max_intentos_fallidos SMALLINT    NOT NULL DEFAULT 5,
    minutos_bloqueo       SMALLINT    NOT NULL DEFAULT 30,
    minutos_sesion        SMALLINT    NOT NULL DEFAULT 60,
    actualizado_por       UUID        NULL
                                      REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE SET NULL,
    actualizado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_pol_max_intentos CHECK (max_intentos_fallidos BETWEEN 1 AND 50),
    CONSTRAINT chk_pol_min_bloqueo  CHECK (minutos_bloqueo BETWEEN 1 AND 1440),
    CONSTRAINT chk_pol_min_sesion   CHECK (minutos_sesion BETWEEN 5 AND 1440)
);

INSERT INTO sigd_auth.politica_seguridad (
    clave, max_intentos_fallidos, minutos_bloqueo, minutos_sesion
) VALUES ('GLOBAL', 5, 30, 60)
ON CONFLICT (clave) DO NOTHING;

CREATE TABLE IF NOT EXISTS sigd_auth.intento_acceso (
    intento_id    BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha_hora    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    identificador VARCHAR(160) NOT NULL,
    id_usuario    UUID         NULL
                               REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE SET NULL,
    ip_origen     INET         NULL,
    user_agent    VARCHAR(512) NULL,
    exitoso       BOOLEAN      NOT NULL,
    motivo        VARCHAR(160) NULL
);

CREATE INDEX IF NOT EXISTS ix_auth_intento_fecha
    ON sigd_auth.intento_acceso (fecha_hora DESC);
CREATE INDEX IF NOT EXISTS ix_auth_intento_usuario_fecha
    ON sigd_auth.intento_acceso (id_usuario, fecha_hora DESC);

CREATE TABLE IF NOT EXISTS sigd_auth.bloqueo_cuenta (
    bloqueo_id               UUID         NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    id_usuario               UUID         NOT NULL
                                          REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE CASCADE,
    motivo                   VARCHAR(255) NOT NULL,
    bloqueado_en             TIMESTAMPTZ  NOT NULL DEFAULT now(),
    bloqueado_hasta          TIMESTAMPTZ  NOT NULL,
    desbloqueado_en          TIMESTAMPTZ  NULL,
    desbloqueado_por         UUID         NULL
                                          REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE SET NULL,
    justificacion_desbloqueo VARCHAR(500) NULL
);

CREATE INDEX IF NOT EXISTS ix_auth_bloqueo_activo
    ON sigd_auth.bloqueo_cuenta (id_usuario, bloqueado_hasta DESC)
    WHERE desbloqueado_en IS NULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
        GRANT SELECT, INSERT, UPDATE ON sigd_auth.politica_seguridad, sigd_auth.bloqueo_cuenta TO sigd_app;
        GRANT SELECT, INSERT ON sigd_auth.intento_acceso TO sigd_app;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA sigd_auth TO sigd_app;
    END IF;
END
$$;
