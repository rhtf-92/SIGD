-- =============================================================================
-- Migración 55: Roles Institucionales Dinámicos + Respaldo/Control de Sync Auth
-- =============================================================================
-- Propósito:
--   1. Habilitar creación de roles institucionales personalizados desde Gestión
--      de Roles y Permisos (reemplazando la lista fija chk_rol_codigo por una
--      validación segura de formato canónico, manteniendo bloqueados los códigos
--      eliminados/prohibidos: SUPER_ADMIN, ESPECIALISTA, COORDINADOR_ACADEMICO).
--   2. Crear tablas idempotentes de respaldo recuperable y control de versión
--      para la sincronización segura de cuentas DEMO hacia Render, sin sobrescribir
--      cambios posteriores de contraseña ni afectar cuentas fuera del inventario.
--   3. Indexar LOWER(usuario) en sigd_auth.cuenta_usuario para autenticación
--      case-insensitive eficiente (e.g. Tania / tania, admin / Admin).
-- =============================================================================

-- 1. Ampliación segura de chk_rol_codigo para soportar roles personalizados en BD
ALTER TABLE sigd_org.rol_sistema
  DROP CONSTRAINT IF EXISTS chk_rol_codigo;

ALTER TABLE sigd_org.rol_sistema
  ADD CONSTRAINT chk_rol_codigo CHECK (
    codigo ~ '^[A-Z][A-Z0-9_]{2,29}$'
    AND codigo NOT IN ('SUPER_ADMIN', 'ESPECIALISTA', 'COORDINADOR_ACADEMICO')
  );

-- 2. Respaldo recuperable previo a sincronización controlada de cuentas DEMO
CREATE TABLE IF NOT EXISTS sigd_auth.demo_sync_respaldo (
  respaldo_id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  sync_version           VARCHAR(40)  NOT NULL,
  id_usuario             UUID         NOT NULL,
  usuario                VARCHAR(60)  NOT NULL,
  correo_anterior        VARCHAR(160) NOT NULL,
  password_hash_anterior VARCHAR(255) NOT NULL,
  activo_anterior        BOOLEAN      NOT NULL,
  roles_anteriores       JSONB        NOT NULL DEFAULT '[]'::jsonb,
  respaldado_en          TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_demo_sync_respaldo_usuario_ver
  ON sigd_auth.demo_sync_respaldo (usuario, sync_version);

-- 3. Registro idempotente de versión aplicada por cuenta (evita sobrescribir cambios futuros)
CREATE TABLE IF NOT EXISTS sigd_auth.demo_sync_control (
  usuario      VARCHAR(60) NOT NULL,
  sync_version VARCHAR(40) NOT NULL,
  id_usuario   UUID        NOT NULL,
  aplicado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_demo_sync_control PRIMARY KEY (usuario, sync_version)
);

-- 4. Índice funcional para normalización case-insensitive del nombre de usuario en login
CREATE INDEX IF NOT EXISTS idx_cuenta_usuario_usuario_lower
  ON sigd_auth.cuenta_usuario (LOWER(usuario));

-- 5. Persistencia de objetos binarios para modo STORAGE_MODE=local_demo (evita pérdida tras reinicios/redespliegues en Render)
CREATE TABLE IF NOT EXISTS sigd_doc.local_demo_objeto (
  bucket         VARCHAR(63)  NOT NULL,
  clave          TEXT         NOT NULL,
  content_type   VARCHAR(120) NOT NULL DEFAULT 'application/pdf',
  content_length INTEGER      NOT NULL,
  etag           VARCHAR(120) NOT NULL,
  sha256         CHAR(64)     NOT NULL,
  contenido      BYTEA        NOT NULL,
  actualizado_en TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT pk_local_demo_objeto PRIMARY KEY (bucket, clave)
);
