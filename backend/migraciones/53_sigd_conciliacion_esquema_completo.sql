-- =============================================================================
-- Migración 53 · Conciliación integral de esquema con sigd_jacobo_demo
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Incorpora de forma 100% idempotente las 3 tablas y 7 columnas que existían en
-- la base local de desarrollo sigd_jacobo_demo pero faltaban en migraciones 01..52:
--   1. sigd_auth.operador_identidad
--   2. sigd_auth.notificacion_whatsapp
--   3. sigd_tra.disponibilidad_tramite
--   4. sigd_doc.expediente.programa_id
--   5. sigd_tra.expediente.programa_id
--   6. sigd_tra.expediente_habilitacion (fecha_radicacion, fecha_vencimiento_pago,
--      estado_plazo, motivo_cierre, cerrado_por_falta_pago_en)
-- =============================================================================

CREATE TABLE IF NOT EXISTS sigd_auth.operador_identidad (
    id_usuario  UUID   NOT NULL PRIMARY KEY,
    operador_id BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sigd_auth.notificacion_whatsapp (
    id                      UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    expediente_id           UUID        NULL REFERENCES sigd_tra.expediente (expediente_id),
    cut                     VARCHAR(50) NOT NULL,
    telefono                VARCHAR(20) NOT NULL,
    mensaje                 TEXT        NOT NULL,
    tipo_cierre             VARCHAR(50) NOT NULL,
    proveedor               VARCHAR(50) NULL DEFAULT 'SANDBOX_WHATSAPP_CLOUD_API',
    message_id              VARCHAR(100) NULL,
    estado_envio            VARCHAR(30) NULL DEFAULT 'ENVIADO',
    autorizado_por_titular  BOOLEAN     NULL DEFAULT TRUE,
    creado_en               TIMESTAMPTZ NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sigd_tra.disponibilidad_tramite (
    id                      UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    expediente_id           UUID          NOT NULL UNIQUE REFERENCES sigd_doc.expediente (expediente_id) ON DELETE CASCADE,
    tipo_tramite_id         UUID          NOT NULL,
    area_responsable_id     UUID          NOT NULL REFERENCES sigd_org.area (area_id),
    tipo_operacion          VARCHAR(30)   NOT NULL,
    recurso_solicitado      VARCHAR(150)  NOT NULL,
    fecha_solicitada        DATE          NULL,
    hora_inicio             TIME          NULL,
    hora_fin                TIME          NULL,
    cantidad_solicitada     NUMERIC(10,2) NULL DEFAULT 1,
    estado_disponibilidad   VARCHAR(30)   NOT NULL DEFAULT 'PENDIENTE',
    stock_actual            NUMERIC(10,2) NULL,
    motivo_rechazo          TEXT          NULL,
    confirmado_por          UUID          NULL REFERENCES sigd_auth.cuenta_usuario (id_usuario),
    confirmado_en           TIMESTAMPTZ   NULL,
    creado_en               TIMESTAMPTZ   NOT NULL DEFAULT now()
);

ALTER TABLE sigd_doc.expediente
    ADD COLUMN IF NOT EXISTS programa_id UUID NULL REFERENCES sigd_org.programa_estudio (programa_id);

ALTER TABLE sigd_tra.expediente
    ADD COLUMN IF NOT EXISTS programa_id UUID NULL REFERENCES sigd_org.programa_estudio (programa_id);

ALTER TABLE sigd_tra.expediente_habilitacion
    ADD COLUMN IF NOT EXISTS fecha_radicacion           TIMESTAMPTZ  NULL,
    ADD COLUMN IF NOT EXISTS fecha_vencimiento_pago     DATE         NULL,
    ADD COLUMN IF NOT EXISTS estado_plazo               VARCHAR(30)  NULL DEFAULT 'EN_PLAZO',
    ADD COLUMN IF NOT EXISTS motivo_cierre              VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS cerrado_por_falta_pago_en  TIMESTAMPTZ  NULL;
