-- =============================================================================
-- Migracion 19 - Esquema sigd_tes (Modulo de Tesoreria y Validacion de Pagos)
-- Sistema Integral de Gestion Documentaria (SIGD)
-- -----------------------------------------------------------------------------
-- Depende de: 01_sigd_audit.sql, 02_sigd_auth.sql, 03_sigd_org.sql,
--             05_sigd_tra.sql, 08_sigd_tupa_version.sql
-- Notas     : Sin BEGIN/COMMIT (el runner src/db/migrate.ts gestiona la TX).
--             100% repetible/idempotente. No modifica tablas existentes ni
--             inventa areas en sigd_org.area ni datos del instituto.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS sigd_tes;

-- -----------------------------------------------------------------------------
-- 19.1 medio_pago - Medios de pago configurables (dato, no codigo)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_tes.medio_pago (
    medio_pago_id             UUID         NOT NULL DEFAULT gen_random_uuid()
                                           CONSTRAINT pk_tes_medio_pago PRIMARY KEY,
    codigo                    VARCHAR(20)  NOT NULL UNIQUE,
    nombre                    VARCHAR(100) NOT NULL,
    activo                    BOOLEAN      NOT NULL DEFAULT FALSE,
    beneficiario              VARCHAR(180) NULL,
    entidad_financiera        VARCHAR(120) NULL,
    numero_cuenta_o_destino   VARCHAR(120) NULL,
    instrucciones             TEXT         NULL,
    requiere_numero_operacion BOOLEAN      NOT NULL DEFAULT TRUE,
    orden_visual              SMALLINT     NOT NULL DEFAULT 1,
    actualizado_por           UUID         NULL
                                           REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE SET NULL,
    creado_en                 TIMESTAMPTZ  NOT NULL DEFAULT now(),
    actualizado_en            TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_tes_medio_pago_codigo CHECK (codigo ~ '^[A-Z0-9_]{2,20}$'),
    CONSTRAINT chk_tes_medio_pago_orden  CHECK (orden_visual > 0)
);

COMMENT ON TABLE sigd_tes.medio_pago IS
    'Medios de pago configurables por Administracion/Tesoreria. Define a quien y como se paga.';

-- Semilla inicial idempotente (DO NOTHING preserva cambios posteriores del administrador).
-- Los tres medios nacen desactivados (activo = FALSE) y sin datos institucionales hasta que Administracion los cargue.
INSERT INTO sigd_tes.medio_pago (
    codigo, nombre, activo, beneficiario, entidad_financiera,
    numero_cuenta_o_destino, instrucciones, requiere_numero_operacion, orden_visual
) VALUES
    ('CAJA',  'Caja',  FALSE, NULL, NULL, NULL, NULL, TRUE, 1),
    ('BANCO', 'Banco', FALSE, NULL, NULL, NULL, NULL, TRUE, 2),
    ('YAPE',  'Yape',  FALSE, NULL, NULL, NULL, NULL, TRUE, 3)
ON CONFLICT (codigo) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 19.2 tarifa_tramite - Montos configurables por tramite del TUPA vigente
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_tes.tarifa_tramite (
    tarifa_id           UUID          NOT NULL DEFAULT gen_random_uuid()
                                      CONSTRAINT pk_tes_tarifa_tramite PRIMARY KEY,
    tramite_version_id  UUID          NOT NULL UNIQUE
                                      REFERENCES sigd_tupa.tramite_version (tramite_version_id) ON DELETE RESTRICT,
    monto               NUMERIC(10,2) NOT NULL,
    moneda              CHAR(3)       NOT NULL DEFAULT 'PEN',
    es_gratuito         BOOLEAN       NOT NULL DEFAULT FALSE,
    observacion         VARCHAR(300)  NULL,
    vigente             BOOLEAN       NOT NULL DEFAULT TRUE,
    actualizado_por     UUID          NULL
                                      REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE SET NULL,
    creado_en           TIMESTAMPTZ   NOT NULL DEFAULT now(),
    actualizado_en      TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT chk_tes_tarifa_monto    CHECK (monto >= 0),
    CONSTRAINT chk_tes_tarifa_moneda   CHECK (moneda = 'PEN'),
    CONSTRAINT chk_tes_tarifa_gratuita CHECK ((es_gratuito = TRUE AND monto = 0) OR es_gratuito = FALSE)
);

CREATE INDEX IF NOT EXISTS ix_tes_tarifa_vigente
    ON sigd_tes.tarifa_tramite (tramite_version_id) WHERE vigente = TRUE;

COMMENT ON TABLE sigd_tes.tarifa_tramite IS
    'Tarifario configurable por Tesoreria sobre tramites TUPA sin alterar la inmutabilidad de sigd_tupa.tramite_version.';

-- -----------------------------------------------------------------------------
-- 19.3 configuracion_flujo - Enlace configurable a areas reales (ej. Subdireccion)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_tes.configuracion_flujo (
    clave           VARCHAR(60)  CONSTRAINT pk_tes_configuracion_flujo PRIMARY KEY,
    area_id         UUID         NULL
                                 REFERENCES sigd_org.area (area_id) ON DELETE RESTRICT,
    descripcion     VARCHAR(255) NOT NULL,
    actualizado_por UUID         NULL
                                 REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE SET NULL,
    actualizado_en  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Enlaza ARE_SUBDIR solo si ya existe en sigd_org.area; si no existe, queda NULL sin inventar areas.
INSERT INTO sigd_tes.configuracion_flujo (clave, area_id, descripcion)
VALUES (
    'AREA_SUBDIRECCION',
    (SELECT area_id FROM sigd_org.area WHERE codigo = 'ARE_SUBDIR' AND vigente = TRUE LIMIT 1),
    'Unidad organica de paso obligatorio/sugerido (Subdireccion) entre Mesa de Partes y el area resolutiva.'
)
ON CONFLICT (clave) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 19.4 orden_pago - Obligacion de pago vinculada 1:1 con cada expediente
-- -----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS sigd_tes.seq_orden_pago START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS sigd_tes.orden_pago (
    orden_pago_id      UUID          NOT NULL DEFAULT gen_random_uuid()
                                     CONSTRAINT pk_tes_orden_pago PRIMARY KEY,
    codigo_orden       VARCHAR(30)   NOT NULL UNIQUE,
    expediente_id      UUID          NOT NULL UNIQUE
                                     REFERENCES sigd_tra.expediente (expediente_id) ON DELETE RESTRICT,
    tramite_version_id UUID          NULL
                                     REFERENCES sigd_tupa.tramite_version (tramite_version_id) ON DELETE RESTRICT,
    monto_requerido    NUMERIC(10,2) NOT NULL,
    moneda             CHAR(3)       NOT NULL DEFAULT 'PEN',
    estado             VARCHAR(25)   NOT NULL DEFAULT 'PENDIENTE_PAGO',
    medio_pago_id      UUID          NULL
                                     REFERENCES sigd_tes.medio_pago (medio_pago_id) ON DELETE RESTRICT,
    numero_comprobante VARCHAR(80)   NULL,
    monto_pagado       NUMERIC(10,2) NULL,
    fecha_pago         TIMESTAMPTZ   NULL,
    validado_por       UUID          NULL
                                     REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    validado_en        TIMESTAMPTZ   NULL,
    motivo_observacion VARCHAR(300)  NULL,
    creado_en          TIMESTAMPTZ   NOT NULL DEFAULT now(),
    actualizado_en     TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT chk_tes_orden_monto_req   CHECK (monto_requerido >= 0),
    CONSTRAINT chk_tes_orden_monto_pag   CHECK (monto_pagado IS NULL OR monto_pagado >= 0),
    CONSTRAINT chk_tes_orden_moneda      CHECK (moneda = 'PEN'),
    CONSTRAINT chk_tes_orden_estado      CHECK (estado IN (
        'EXONERADO', 'PENDIENTE_PAGO', 'EN_VERIFICACION', 'VALIDADO', 'RECHAZADO', 'ANULADO'
    )),
    CONSTRAINT chk_tes_orden_exonerado   CHECK (estado <> 'EXONERADO' OR monto_requerido = 0),
    CONSTRAINT chk_tes_orden_validado    CHECK (
        estado <> 'VALIDADO' OR (
            medio_pago_id IS NOT NULL
            AND numero_comprobante IS NOT NULL
            AND btrim(numero_comprobante) <> ''
            AND monto_pagado IS NOT NULL
            AND monto_pagado >= monto_requerido
            AND validado_por IS NOT NULL
            AND validado_en IS NOT NULL
        )
    )
);

CREATE INDEX IF NOT EXISTS ix_tes_orden_estado_fecha
    ON sigd_tes.orden_pago (estado, creado_en DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tes_orden_comprobante_validado
    ON sigd_tes.orden_pago (medio_pago_id, upper(btrim(numero_comprobante)))
    WHERE estado = 'VALIDADO' AND numero_comprobante IS NOT NULL;

CREATE OR REPLACE FUNCTION sigd_tes.fn_proteger_orden_pago()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, sigd_tes
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'sigd_tes.orden_pago no admite eliminacion fisica: use estado ANULADO'
            USING ERRCODE = '23001';
    END IF;

    IF OLD.codigo_orden IS DISTINCT FROM NEW.codigo_orden
       OR OLD.expediente_id IS DISTINCT FROM NEW.expediente_id THEN
        RAISE EXCEPTION 'codigo_orden y expediente_id son inmutables en sigd_tes.orden_pago'
            USING ERRCODE = '23001';
    END IF;

    IF OLD.estado = 'VALIDADO' AND NEW.estado <> 'ANULADO' THEN
        RAISE EXCEPTION 'Una orden de pago VALIDADA no puede modificarse; solo puede pasar a ANULADO'
            USING ERRCODE = '23001';
    END IF;

    IF OLD.estado = 'ANULADO' THEN
        RAISE EXCEPTION 'Una orden de pago ANULADA es inmutable'
            USING ERRCODE = '23001';
    END IF;

    NEW.actualizado_en := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_tes_proteger_orden_pago ON sigd_tes.orden_pago;
CREATE TRIGGER tr_tes_proteger_orden_pago
    BEFORE UPDATE OR DELETE ON sigd_tes.orden_pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tes.fn_proteger_orden_pago();

-- -----------------------------------------------------------------------------
-- 19.5 evento_pago - Historial forense de solo insercion (WORM, sin PII)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_tes.evento_pago (
    evento_pago_id      BIGINT        GENERATED ALWAYS AS IDENTITY
                                      CONSTRAINT pk_tes_evento_pago PRIMARY KEY,
    orden_pago_id       UUID          NOT NULL
                                      REFERENCES sigd_tes.orden_pago (orden_pago_id) ON DELETE RESTRICT,
    expediente_id       UUID          NOT NULL
                                      REFERENCES sigd_tra.expediente (expediente_id) ON DELETE RESTRICT,
    accion              VARCHAR(30)   NOT NULL,
    estado_anterior     VARCHAR(25)   NULL,
    estado_nuevo        VARCHAR(25)   NOT NULL,
    medio_pago_codigo   VARCHAR(20)   NULL,
    monto               NUMERIC(10,2) NOT NULL,
    numero_comprobante  VARCHAR(80)   NULL,
    usuario_operador_id UUID          NULL
                                      REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    correlation_id      UUID          NULL,
    detalle             JSONB         NOT NULL DEFAULT '{}'::jsonb,
    fecha_hora          TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT chk_tes_evento_accion  CHECK (accion IN (
        'ORDEN_GENERADA', 'EXONERADA', 'COMPROBANTE_REGISTRADO',
        'PAGO_VALIDADO', 'PAGO_RECHAZADO', 'ORDEN_ANULADA'
    )),
    CONSTRAINT chk_tes_evento_monto   CHECK (monto >= 0),
    CONSTRAINT chk_tes_evento_detalle CHECK (jsonb_typeof(detalle) = 'object')
);

CREATE INDEX IF NOT EXISTS ix_tes_evento_orden_fecha
    ON sigd_tes.evento_pago (orden_pago_id, fecha_hora DESC);
CREATE INDEX IF NOT EXISTS ix_tes_evento_expediente_fecha
    ON sigd_tes.evento_pago (expediente_id, fecha_hora DESC);

CREATE OR REPLACE FUNCTION sigd_tes.fn_evento_pago_inmutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'sigd_tes.evento_pago es de solo insercion (WORM): % rechazado', TG_OP
        USING ERRCODE = '23001';
END;
$$;

DROP TRIGGER IF EXISTS tr_tes_evento_pago_inmutable ON sigd_tes.evento_pago;
CREATE TRIGGER tr_tes_evento_pago_inmutable
    BEFORE UPDATE OR DELETE ON sigd_tes.evento_pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tes.fn_evento_pago_inmutable();

DROP TRIGGER IF EXISTS tr_tes_evento_pago_no_truncar ON sigd_tes.evento_pago;
CREATE TRIGGER tr_tes_evento_pago_no_truncar
    BEFORE TRUNCATE ON sigd_tes.evento_pago
    FOR EACH STATEMENT EXECUTE FUNCTION sigd_tes.fn_evento_pago_inmutable();

-- -----------------------------------------------------------------------------
-- 19.6 Permisos RBAC de Tesoreria y privilegios del rol sigd_app
-- -----------------------------------------------------------------------------
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES
    ('TESORERIA_CONFIGURAR', 'Configurar medios de pago, tarifas y enlace de flujo de Tesoreria', 'GLOBAL'),
    ('TESORERIA_VALIDAR',    'Validar, observar y anular pagos de tramites en Caja/Tesoreria',     'GLOBAL')
ON CONFLICT (codigo) DO UPDATE
SET nombre = EXCLUDED.nombre,
    ambito = EXCLUDED.ambito;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON (r.codigo = 'ADMINISTRADOR' AND p.codigo IN ('TESORERIA_CONFIGURAR', 'TESORERIA_VALIDAR'))
    OR (r.codigo IN ('DIRECTOR', 'MESA_PARTES') AND p.codigo = 'TESORERIA_VALIDAR')
ON CONFLICT (rol_id, permiso_id) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
        GRANT USAGE ON SCHEMA sigd_tes TO sigd_app;
        GRANT USAGE, SELECT ON SEQUENCE sigd_tes.seq_orden_pago TO sigd_app;
        GRANT SELECT, INSERT, UPDATE ON sigd_tes.medio_pago, sigd_tes.tarifa_tramite,
              sigd_tes.configuracion_flujo, sigd_tes.orden_pago TO sigd_app;
        GRANT SELECT, INSERT ON sigd_tes.evento_pago TO sigd_app;
        REVOKE UPDATE, DELETE ON sigd_tes.evento_pago FROM sigd_app;
        REVOKE DELETE ON sigd_tes.orden_pago FROM sigd_app;
    END IF;
END
$$;