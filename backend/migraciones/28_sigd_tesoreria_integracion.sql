-- =============================================================================
-- Migración 28 · Integración segura de Tesorería con expediente y TUPA
--
-- Aditiva. Preserva pagos existentes, permite idempotencia y subsanación mediante
-- un nuevo asiento enlazado, y deja las rutas institucionales en borrador hasta
-- su aprobación expresa. No altera estados de expedientes ni ejecuta migraciones.
-- =============================================================================

BEGIN;

-- La Tesorería se incorpora como unidad dependiente de Dirección General y como
-- rol explícito. No se asigna el rol a cuentas existentes.
INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path)
VALUES (
    'TESORERIA', 'Tesorería',
    (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR'),
    'temporal'::ltree
)
ON CONFLICT (codigo) DO NOTHING;

ALTER TABLE sigd_org.rol_sistema DROP CONSTRAINT IF EXISTS chk_rol_codigo;
ALTER TABLE sigd_org.rol_sistema
    ADD CONSTRAINT chk_rol_codigo CHECK (codigo IN (
        'ADMINISTRADOR', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA',
        'MESA_PARTES', 'CIUDADANO', 'TESORERO'
    ));

INSERT INTO sigd_org.rol_sistema (codigo, nombre, descripcion)
VALUES ('TESORERO', 'Personal de Tesorería', 'Registro y validación de pagos institucionales con conciliación oficial.')
ON CONFLICT (codigo) DO NOTHING;

ALTER TABLE sigd_tesoreria.pago
    ADD COLUMN IF NOT EXISTS clave_idempotencia UUID NULL,
    ADD COLUMN IF NOT EXISTS hash_solicitud CHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS pago_reemplazado_id UUID NULL,
    ADD COLUMN IF NOT EXISTS documento_adjunto_id UUID NULL,
    ADD COLUMN IF NOT EXISTS cantidad_desglose JSONB NULL,
    ADD COLUMN IF NOT EXISTS adeudos_requiere_verificacion BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS adeudos_verificados BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS adeudos_verificados_por UUID NULL
        REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS adeudos_verificados_en TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS contrato_requiere_verificacion BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS contrato_verificado BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS contrato_verificado_por UUID NULL
        REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS contrato_verificado_en TIMESTAMPTZ NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tesoreria_pago_idempotencia
    ON sigd_tesoreria.pago (registrado_por, clave_idempotencia)
    WHERE clave_idempotencia IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tesoreria_pago_reemplazado
    ON sigd_tesoreria.pago (pago_reemplazado_id)
    WHERE pago_reemplazado_id IS NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'fk_tesoreria_pago_reemplazado'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT fk_tesoreria_pago_reemplazado
            FOREIGN KEY (pago_reemplazado_id)
            REFERENCES sigd_tesoreria.pago (pago_id)
            ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'fk_tesoreria_pago_adjunto'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT fk_tesoreria_pago_adjunto
            FOREIGN KEY (documento_adjunto_id)
            REFERENCES sigd_doc.documento_adjunto (documento_adjunto_id)
            ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'fk_tesoreria_pago_cut'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        -- NOT VALID mantiene compatibilidad con registros históricos; PostgreSQL
        -- valida los nuevos valores y no obliga a modificar datos anteriores.
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT fk_tesoreria_pago_cut
            FOREIGN KEY (referencia_expediente)
            REFERENCES sigd_tra.expediente (codigo_expediente)
            ON DELETE RESTRICT
            NOT VALID;
    END IF;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'chk_tesoreria_pago_cut_formato'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT chk_tesoreria_pago_cut_formato
            CHECK (referencia_expediente IS NULL OR referencia_expediente ~ '^EXP-[0-9]{4}-[0-9]{6}$')
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'chk_tesoreria_pago_idempotencia'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT chk_tesoreria_pago_idempotencia
            CHECK ((clave_idempotencia IS NULL AND hash_solicitud IS NULL)
                OR (clave_idempotencia IS NOT NULL AND hash_solicitud IS NOT NULL
                    AND hash_solicitud ~ '^[a-f0-9]{64}$'))
            NOT VALID;
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_tesoreria_pago_cut_fecha
    ON sigd_tesoreria.pago (referencia_expediente, fecha_pago DESC)
    WHERE referencia_expediente IS NOT NULL;

-- La asociación al adjunto es inmutable igual que los demás datos originales.
CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_proteger_integracion_pago()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF ROW(NEW.clave_idempotencia, NEW.hash_solicitud, NEW.pago_reemplazado_id, NEW.documento_adjunto_id,
           NEW.cantidad_desglose, NEW.adeudos_requiere_verificacion, NEW.adeudos_verificados,
           NEW.adeudos_verificados_por, NEW.adeudos_verificados_en,
           NEW.contrato_requiere_verificacion, NEW.contrato_verificado,
           NEW.contrato_verificado_por, NEW.contrato_verificado_en)
       IS DISTINCT FROM
       ROW(OLD.clave_idempotencia, OLD.hash_solicitud, OLD.pago_reemplazado_id, OLD.documento_adjunto_id,
           OLD.cantidad_desglose, OLD.adeudos_requiere_verificacion, OLD.adeudos_verificados,
           OLD.adeudos_verificados_por, OLD.adeudos_verificados_en,
           OLD.contrato_requiere_verificacion, OLD.contrato_verificado,
           OLD.contrato_verificado_por, OLD.contrato_verificado_en) THEN
        RAISE EXCEPTION 'La idempotencia, relación de subsanación y adjunto son inmutables.'
            USING ERRCODE = '23001';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_prevenir_autoverificacion_pago()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.estado = 'VERIFICADO' AND NEW.revisado_por = OLD.registrado_por THEN
        RAISE EXCEPTION 'Quien registró el comprobante no puede verificar su propio pago.'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_tesoreria_prevenir_autoverificacion_pago ON sigd_tesoreria.pago;
CREATE TRIGGER tr_tesoreria_prevenir_autoverificacion_pago
    BEFORE UPDATE OF estado, revisado_por ON sigd_tesoreria.pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_prevenir_autoverificacion_pago();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'chk_tesoreria_pago_desglose'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT chk_tesoreria_pago_desglose
            CHECK (cantidad_desglose IS NULL OR jsonb_typeof(cantidad_desglose) = 'object')
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname = 'chk_tesoreria_pago_verificaciones'
           AND conrelid = 'sigd_tesoreria.pago'::regclass
    ) THEN
        ALTER TABLE sigd_tesoreria.pago
            ADD CONSTRAINT chk_tesoreria_pago_verificaciones
            CHECK (
              (adeudos_requiere_verificacion = FALSE OR (codigo_concepto = 'ACA-17' AND adeudos_verificados
                AND adeudos_verificados_por IS NOT NULL AND adeudos_verificados_en IS NOT NULL))
              AND (contrato_requiere_verificacion = FALSE OR (codigo_concepto = 'BIE-05' AND contrato_verificado
                AND contrato_verificado_por IS NOT NULL AND contrato_verificado_en IS NOT NULL))
            ) NOT VALID;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_marcar_adeudos_requeridos()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.adeudos_requiere_verificacion := (NEW.codigo_concepto = 'ACA-17');
    NEW.contrato_requiere_verificacion := (NEW.codigo_concepto = 'BIE-05');
    IF NEW.adeudos_requiere_verificacion AND NOT NEW.adeudos_verificados THEN
        RAISE EXCEPTION 'ACA-17 requiere la consulta de adeudos previos en el registro institucional.'
            USING ERRCODE = '23514';
    END IF;
    IF NEW.contrato_requiere_verificacion AND NOT NEW.contrato_verificado THEN
        RAISE EXCEPTION 'BIE-05 requiere verificación del contrato y del importe autorizado.'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_tesoreria_marcar_adeudos_requeridos ON sigd_tesoreria.pago;
CREATE TRIGGER tr_tesoreria_marcar_adeudos_requeridos
    BEFORE INSERT ON sigd_tesoreria.pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_marcar_adeudos_requeridos();

-- La validación de tarifa bloquea su fila durante el INSERT. Al ser SECURITY
-- DEFINER con search_path fijo, sigd_app no necesita privilegio UPDATE sobre
-- el tarifario para obtener el bloqueo que protege el snapshot.
CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_validar_pago_tupa()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, sigd_tesoreria
AS $$
DECLARE
    v_tarifa sigd_tesoreria.tarifa_tupa%ROWTYPE;
BEGIN
    SELECT * INTO v_tarifa
      FROM sigd_tesoreria.tarifa_tupa
     WHERE tarifa_id = NEW.tarifa_id
     FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La tarifa TUPA asociada al pago no existe.'
            USING ERRCODE = '23503';
    END IF;
    IF NEW.version_tupa <> v_tarifa.version_tupa
       OR NEW.codigo_concepto <> v_tarifa.codigo_interno
       OR NEW.variante_concepto <> v_tarifa.variante
       OR NEW.concepto_snapshot <> v_tarifa.concepto
       OR NEW.unidad_snapshot <> v_tarifa.unidad THEN
        RAISE EXCEPTION 'El snapshot del concepto no coincide con la tarifa TUPA.'
            USING ERRCODE = '23514';
    END IF;
    IF NEW.fecha_pago < v_tarifa.vigente_desde
       OR (v_tarifa.vigente_hasta IS NOT NULL AND NEW.fecha_pago > v_tarifa.vigente_hasta) THEN
        RAISE EXCEPTION 'La tarifa no estaba vigente en la fecha del pago.'
            USING ERRCODE = '23514';
    END IF;
    IF NEW.fecha_pago > (now() AT TIME ZONE 'America/Lima')::date THEN
        RAISE EXCEPTION 'La fecha del pago no puede ser futura.'
            USING ERRCODE = '23514';
    END IF;
    IF v_tarifa.modo_importe = 'REVISION' THEN
        RAISE EXCEPTION 'El concepto TUPA está bloqueado por revisión institucional.'
            USING ERRCODE = '23514';
    END IF;
    IF v_tarifa.modo_importe = 'FIJO' AND NEW.importe_unitario <> v_tarifa.monto_unitario THEN
        RAISE EXCEPTION 'El importe unitario debe coincidir con la tarifa TUPA vigente.'
            USING ERRCODE = '23514';
    END IF;
    IF v_tarifa.modo_importe = 'CONTRACTUAL'
       AND (NEW.referencia_contrato IS NULL OR length(btrim(NEW.referencia_contrato)) < 3) THEN
        RAISE EXCEPTION 'El concepto requiere referencia de contrato y monto pactado.'
            USING ERRCODE = '23514';
    END IF;
    IF NEW.estado <> 'PENDIENTE_VALIDACION'
       OR NEW.revisado_por IS NOT NULL
       OR NEW.revisado_en IS NOT NULL THEN
        RAISE EXCEPTION 'Todo comprobante debe iniciar pendiente de validación.'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_tesoreria_proteger_integracion_pago ON sigd_tesoreria.pago;
CREATE TRIGGER tr_tesoreria_proteger_integracion_pago
    BEFORE UPDATE ON sigd_tesoreria.pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_proteger_integracion_pago();

-- Configuración explícita de la ruta por tarifa/variante. Ninguna fila queda
-- habilitada para enrutar expedientes hasta que una autoridad institucional
-- autorizada revise y apruebe la secuencia.
CREATE TABLE IF NOT EXISTS sigd_tesoreria.ruta_atencion_tupa (
    tarifa_id          UUID         NOT NULL
                                   REFERENCES sigd_tesoreria.tarifa_tupa (tarifa_id)
                                   ON DELETE RESTRICT,
    estado             VARCHAR(28)  NOT NULL DEFAULT 'PENDIENTE_APROBACION',
    etapas             JSONB        NOT NULL DEFAULT '[]'::jsonb,
    observacion        VARCHAR(500) NULL,
    actualizado_por    UUID         NULL REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    actualizado_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    aprobado_por       UUID         NULL REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    aprobado_en        TIMESTAMPTZ  NULL,
    CONSTRAINT pk_tesoreria_ruta_atencion PRIMARY KEY (tarifa_id),
    CONSTRAINT chk_tesoreria_ruta_estado
        CHECK (estado IN ('PENDIENTE_APROBACION', 'APROBADA')),
    CONSTRAINT chk_tesoreria_ruta_etapas_array
        CHECK (jsonb_typeof(etapas) = 'array'),
    CONSTRAINT chk_tesoreria_ruta_aprobacion
        CHECK ((estado = 'PENDIENTE_APROBACION' AND aprobado_por IS NULL AND aprobado_en IS NULL)
            OR (estado = 'APROBADA' AND aprobado_por IS NOT NULL AND aprobado_en IS NOT NULL))
);

INSERT INTO sigd_tesoreria.ruta_atencion_tupa (tarifa_id)
SELECT tarifa_id FROM sigd_tesoreria.tarifa_tupa
ON CONFLICT (tarifa_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS sigd_tesoreria.ruta_atencion_evento (
    evento_id      UUID        NOT NULL DEFAULT gen_random_uuid()
                               CONSTRAINT pk_tesoreria_ruta_evento PRIMARY KEY,
    tarifa_id      UUID        NOT NULL REFERENCES sigd_tesoreria.tarifa_tupa (tarifa_id) ON DELETE RESTRICT,
    accion         VARCHAR(24) NOT NULL CHECK (accion IN ('BORRADOR', 'APROBACION')),
    estado         VARCHAR(28) NOT NULL CHECK (estado IN ('PENDIENTE_APROBACION', 'APROBADA')),
    etapas         JSONB       NOT NULL,
    observacion    VARCHAR(500) NULL,
    actor_id       UUID        NOT NULL REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    ocurrido_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tesoreria_ruta_evento_tarifa_fecha
    ON sigd_tesoreria.ruta_atencion_evento (tarifa_id, ocurrido_en DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notificacion_tesoreria_evento
    ON sigd_auth.notificacion_casilla (referencia)
    WHERE referencia LIKE 'TESORERIA:%';

CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_proteger_ruta_evento()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'La trazabilidad de rutas TUPA es append-only.'
        USING ERRCODE = '23001';
END;
$$;

DROP TRIGGER IF EXISTS tr_tesoreria_ruta_evento_append_only
    ON sigd_tesoreria.ruta_atencion_evento;
CREATE TRIGGER tr_tesoreria_ruta_evento_append_only
    BEFORE UPDATE OR DELETE ON sigd_tesoreria.ruta_atencion_evento
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_proteger_ruta_evento();

INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES
    ('tesoreria:resultado', 'Consultar solo el resultado de validación de Tesorería', 'GLOBAL'),
    ('tesoreria:rutas:configurar', 'Preparar rutas TUPA para revisión institucional', 'GLOBAL'),
    ('tesoreria:rutas:aprobar', 'Aprobar rutas institucionales por concepto TUPA', 'GLOBAL')
ON CONFLICT (codigo) DO NOTHING;

-- Secretaría y Dirección consultan el resultado mínimo; el administrador puede
-- mantener borradores. La aprobación se asigna después mediante RBAC institucional.
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo IN ('ADMINISTRADOR', 'DIRECTOR', 'SECRETARIO')
   AND p.codigo = 'tesoreria:resultado'
ON CONFLICT DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'TESORERO'
   AND p.codigo IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')
ON CONFLICT DO NOTHING;

-- El administrador técnico conserva consulta y configuración de borradores,
-- pero la verificación contable queda en el rol operativo de Tesorería.
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'ADMINISTRADOR'
   AND p.codigo IN ('tesoreria:registrar', 'tesoreria:validar');

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'ADMINISTRADOR'
   AND p.codigo = 'tesoreria:rutas:configurar'
ON CONFLICT DO NOTHING;

-- Dirección deja de recibir la bandeja completa que la migración 27 le había
-- dado; Secretaría y Dirección conservan una consulta mínima por CUT.
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'DIRECTOR'
   AND p.codigo = 'tesoreria:leer';

GRANT USAGE ON SCHEMA sigd_tesoreria TO sigd_app;
GRANT SELECT, INSERT, UPDATE ON sigd_tesoreria.ruta_atencion_tupa TO sigd_app;
GRANT SELECT, INSERT ON sigd_tesoreria.ruta_atencion_evento TO sigd_app;
REVOKE UPDATE, DELETE ON sigd_tesoreria.ruta_atencion_evento FROM sigd_app;
GRANT SELECT (
    documento_adjunto_id, expediente_id, nombre_archivo, s3_bucket,
    s3_key, sha256, tamano_bytes, mime_type, creado_en
) ON sigd_doc.documento_adjunto TO sigd_app;
GRANT SELECT (expediente_id, codigo_expediente) ON sigd_tra.expediente TO sigd_app;

COMMIT;
