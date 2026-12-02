-- =============================================================================
-- Migración 27 · Tesorería institucional y tarifas TUPA 2026
-- Sistema Integral de Gestión Documentaria — IESTP "Suiza"
--
-- Aditiva: no altera expedientes, autenticación ni datos históricos.
-- Las tarifas se copian de backend/knowledge/asistente/tupa-2026.md.
-- ACA-39 y BIE-14 quedan bloqueados por contradicción en la fuente; BIE-05
-- exige monto y referencia contractual. Ningún pago se marca como verificado
-- al registrarse.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS sigd_tesoreria;

CREATE TABLE IF NOT EXISTS sigd_tesoreria.tarifa_tupa (
    tarifa_id          UUID          NOT NULL DEFAULT gen_random_uuid()
                                    CONSTRAINT pk_tarifa_tupa PRIMARY KEY,
    version_tupa       VARCHAR(32)   NOT NULL,
    codigo_interno     VARCHAR(20)   NOT NULL,
    variante           VARCHAR(80)   NOT NULL DEFAULT '',
    seccion            VARCHAR(40)   NOT NULL,
    concepto           VARCHAR(255)  NOT NULL,
    unidad             VARCHAR(40)   NOT NULL DEFAULT 'unidad',
    monto_unitario     NUMERIC(12,2) NULL,
    modo_importe       VARCHAR(20)   NOT NULL,
    vigente_desde      DATE          NOT NULL,
    vigente_hasta      DATE          NULL,
    fuente_documental  VARCHAR(255)  NOT NULL,
    observacion        VARCHAR(500)  NULL,
    creado_en          TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT uq_tarifa_tupa_version_codigo_variante
        UNIQUE (version_tupa, codigo_interno, variante),
    CONSTRAINT chk_tarifa_tupa_seccion
        CHECK (seccion IN ('ACADEMICO', 'PRODUCTIVO', 'BIENES')),
    CONSTRAINT chk_tarifa_tupa_importe
        CHECK (
          (modo_importe = 'FIJO' AND monto_unitario IS NOT NULL AND monto_unitario > 0)
          OR (modo_importe IN ('CONTRACTUAL', 'REVISION') AND monto_unitario IS NULL)
        ),
    CONSTRAINT chk_tarifa_tupa_modo
        CHECK (modo_importe IN ('FIJO', 'CONTRACTUAL', 'REVISION')),
    CONSTRAINT chk_tarifa_tupa_vigencia
        CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
);

CREATE INDEX IF NOT EXISTS idx_tarifa_tupa_vigencia
    ON sigd_tesoreria.tarifa_tupa (vigente_desde, vigente_hasta, seccion);
CREATE INDEX IF NOT EXISTS idx_tarifa_tupa_codigo
    ON sigd_tesoreria.tarifa_tupa (codigo_interno, version_tupa);

CREATE TABLE IF NOT EXISTS sigd_tesoreria.pago (
    pago_id                  UUID          NOT NULL DEFAULT gen_random_uuid()
                                           CONSTRAINT pk_tesoreria_pago PRIMARY KEY,
    tarifa_id                UUID          NOT NULL
                                           REFERENCES sigd_tesoreria.tarifa_tupa (tarifa_id)
                                           ON DELETE RESTRICT,
    version_tupa             VARCHAR(32)   NOT NULL,
    codigo_concepto          VARCHAR(20)   NOT NULL,
    variante_concepto        VARCHAR(80)   NOT NULL DEFAULT '',
    concepto_snapshot        VARCHAR(255)  NOT NULL,
    unidad_snapshot          VARCHAR(40)   NOT NULL,
    documento_pagador        VARCHAR(20)   NOT NULL,
    nombre_pagador           VARCHAR(180)  NOT NULL,
    referencia_expediente    VARCHAR(80)   NULL,
    cantidad                 NUMERIC(10,3) NOT NULL DEFAULT 1,
    importe_unitario         NUMERIC(12,2) NOT NULL,
    importe_total            NUMERIC(12,2) NOT NULL,
    referencia_contrato      VARCHAR(120)  NULL,
    medio_pago               VARCHAR(24)   NOT NULL,
    referencia_pago          VARCHAR(100)  NOT NULL,
    fecha_pago               DATE          NOT NULL,
    estado                   VARCHAR(28)   NOT NULL DEFAULT 'PENDIENTE_VALIDACION',
    nota_revision            VARCHAR(500)  NULL,
    registrado_por           UUID          NOT NULL
                                           REFERENCES sigd_auth.cuenta_usuario (id_usuario)
                                           ON DELETE RESTRICT,
    revisado_por             UUID          NULL
                                           REFERENCES sigd_auth.cuenta_usuario (id_usuario)
                                           ON DELETE RESTRICT,
    registrado_en            TIMESTAMPTZ   NOT NULL DEFAULT now(),
    revisado_en              TIMESTAMPTZ   NULL,
    CONSTRAINT uq_tesoreria_medio_referencia UNIQUE (medio_pago, referencia_pago),
    CONSTRAINT chk_tesoreria_pago_documento
        CHECK (documento_pagador ~ '^[A-Za-z0-9-]{5,20}$'),
    CONSTRAINT chk_tesoreria_pago_nombre
        CHECK (length(btrim(nombre_pagador)) BETWEEN 3 AND 180),
    CONSTRAINT chk_tesoreria_pago_cantidad CHECK (cantidad > 0 AND cantidad <= 100000),
    CONSTRAINT chk_tesoreria_pago_importe
        CHECK (importe_unitario > 0 AND importe_total = round(importe_unitario * cantidad, 2)),
    CONSTRAINT chk_tesoreria_medio_pago
        CHECK (medio_pago IN ('BANCO_NACION', 'TRANSFERENCIA', 'CAJA', 'OTRO')),
    CONSTRAINT chk_tesoreria_pago_estado
        CHECK (estado IN ('PENDIENTE_VALIDACION', 'VERIFICADO', 'RECHAZADO', 'ANULADO')),
    CONSTRAINT chk_tesoreria_pago_revision
        CHECK (
          (estado = 'PENDIENTE_VALIDACION' AND revisado_por IS NULL AND revisado_en IS NULL)
          OR (estado <> 'PENDIENTE_VALIDACION' AND revisado_por IS NOT NULL AND revisado_en IS NOT NULL)
        ),
    CONSTRAINT chk_tesoreria_contrato
        CHECK (referencia_contrato IS NULL OR length(btrim(referencia_contrato)) BETWEEN 3 AND 120)
);

CREATE INDEX IF NOT EXISTS idx_tesoreria_pago_estado_fecha
    ON sigd_tesoreria.pago (estado, fecha_pago DESC, registrado_en DESC);
CREATE INDEX IF NOT EXISTS idx_tesoreria_pago_documento_fecha
    ON sigd_tesoreria.pago (documento_pagador, fecha_pago DESC);
CREATE INDEX IF NOT EXISTS idx_tesoreria_pago_concepto
    ON sigd_tesoreria.pago (codigo_concepto, fecha_pago DESC);

CREATE TABLE IF NOT EXISTS sigd_tesoreria.pago_evento (
    evento_id       UUID         NOT NULL DEFAULT gen_random_uuid()
                                  CONSTRAINT pk_tesoreria_pago_evento PRIMARY KEY,
    pago_id         UUID         NOT NULL REFERENCES sigd_tesoreria.pago (pago_id)
                                  ON DELETE RESTRICT,
    estado_anterior VARCHAR(28)  NULL,
    estado_nuevo    VARCHAR(28)  NOT NULL,
    motivo          VARCHAR(500) NULL,
    actor_id        UUID         NOT NULL REFERENCES sigd_auth.cuenta_usuario (id_usuario)
                                  ON DELETE RESTRICT,
    ocurrido_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_tesoreria_evento_estado
        CHECK (estado_nuevo IN ('PENDIENTE_VALIDACION', 'VERIFICADO', 'RECHAZADO', 'ANULADO'))
);

CREATE INDEX IF NOT EXISTS idx_tesoreria_evento_pago_fecha
    ON sigd_tesoreria.pago_evento (pago_id, ocurrido_en);

CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_proteger_pago_evento()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'sigd_tesoreria.pago_evento es append-only: % rechazado', TG_OP
        USING ERRCODE = '23001',
              HINT = 'Registre un nuevo evento; no modifique ni elimine la trazabilidad de un pago.';
END;
$$;

DROP TRIGGER IF EXISTS tr_tesoreria_pago_evento_append_only
    ON sigd_tesoreria.pago_evento;
CREATE TRIGGER tr_tesoreria_pago_evento_append_only
    BEFORE UPDATE OR DELETE ON sigd_tesoreria.pago_evento
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_proteger_pago_evento();

CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_proteger_pago()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Los pagos no se eliminan; use el flujo de anulación.'
            USING ERRCODE = '23001';
    END IF;

    IF ROW(
        NEW.tarifa_id, NEW.version_tupa, NEW.codigo_concepto, NEW.variante_concepto,
        NEW.concepto_snapshot, NEW.unidad_snapshot, NEW.documento_pagador,
        NEW.nombre_pagador, NEW.referencia_expediente, NEW.cantidad,
        NEW.importe_unitario, NEW.importe_total, NEW.referencia_contrato,
        NEW.medio_pago, NEW.referencia_pago, NEW.fecha_pago, NEW.registrado_por,
        NEW.registrado_en
    ) IS DISTINCT FROM ROW(
        OLD.tarifa_id, OLD.version_tupa, OLD.codigo_concepto, OLD.variante_concepto,
        OLD.concepto_snapshot, OLD.unidad_snapshot, OLD.documento_pagador,
        OLD.nombre_pagador, OLD.referencia_expediente, OLD.cantidad,
        OLD.importe_unitario, OLD.importe_total, OLD.referencia_contrato,
        OLD.medio_pago, OLD.referencia_pago, OLD.fecha_pago, OLD.registrado_por,
        OLD.registrado_en
    ) THEN
        RAISE EXCEPTION 'Los datos financieros originales son inmutables.'
            USING ERRCODE = '23001';
    END IF;

    IF NOT (
        (OLD.estado = 'PENDIENTE_VALIDACION' AND NEW.estado IN ('VERIFICADO', 'RECHAZADO'))
        OR (OLD.estado = 'VERIFICADO' AND NEW.estado = 'ANULADO')
    ) THEN
        RAISE EXCEPTION 'Transición de pago no permitida: % -> %', OLD.estado, NEW.estado
            USING ERRCODE = '23514';
    END IF;
    IF NEW.estado IN ('RECHAZADO', 'ANULADO')
       AND (NEW.nota_revision IS NULL OR length(btrim(NEW.nota_revision)) < 3) THEN
        RAISE EXCEPTION 'El rechazo o la anulación requiere un motivo.'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_tesoreria_proteger_pago ON sigd_tesoreria.pago;
CREATE TRIGGER tr_tesoreria_proteger_pago
    BEFORE UPDATE OR DELETE ON sigd_tesoreria.pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_proteger_pago();

CREATE OR REPLACE FUNCTION sigd_tesoreria.fn_validar_pago_tupa()
RETURNS trigger
LANGUAGE plpgsql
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

DROP TRIGGER IF EXISTS tr_tesoreria_validar_pago_tupa ON sigd_tesoreria.pago;
CREATE TRIGGER tr_tesoreria_validar_pago_tupa
    BEFORE INSERT ON sigd_tesoreria.pago
    FOR EACH ROW EXECUTE FUNCTION sigd_tesoreria.fn_validar_pago_tupa();

-- Conceder al rol de aplicación solo lectura de tarifas, alta de pagos,
-- actualización de estado y escritura append-only de eventos. Sin DELETE.
GRANT USAGE ON SCHEMA sigd_tesoreria TO sigd_app;
GRANT SELECT ON sigd_tesoreria.tarifa_tupa TO sigd_app;
GRANT SELECT, INSERT ON sigd_tesoreria.pago TO sigd_app;
REVOKE UPDATE, DELETE ON sigd_tesoreria.pago FROM sigd_app;
GRANT UPDATE (estado, nota_revision, revisado_por, revisado_en)
    ON sigd_tesoreria.pago TO sigd_app;
GRANT SELECT, INSERT ON sigd_tesoreria.pago_evento TO sigd_app;
REVOKE UPDATE, DELETE ON sigd_tesoreria.pago_evento FROM sigd_app;

-- Permisos de Tesorería. El Administrador tiene la matriz completa; el Director
-- puede consultar. Los demás roles se habilitan explícitamente desde RBAC.
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES
    ('tesoreria:leer', 'Consultar Tesorería, tarifario y pagos', 'GLOBAL'),
    ('tesoreria:registrar', 'Registrar comprobantes para validación', 'GLOBAL'),
    ('tesoreria:validar', 'Verificar, rechazar o anular pagos', 'GLOBAL')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'ADMINISTRADOR'
   AND p.codigo IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')
ON CONFLICT DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p ON p.codigo = 'tesoreria:leer'
 WHERE r.codigo = 'DIRECTOR'
ON CONFLICT DO NOTHING;

-- Catálogo del documento fuente (códigos ACA/PRO/BIE internos, no oficiales).
-- Los precios se congelan en cada pago como snapshot; no se actualizan en sitio.
INSERT INTO sigd_tesoreria.tarifa_tupa (
    version_tupa, codigo_interno, variante, seccion, concepto, unidad,
    monto_unitario, modo_importe, vigente_desde, fuente_documental, observacion
)
VALUES
    ('TUPA-2026', 'ACA-01', '', 'ACADEMICO', 'FUT', 'unidad', 4.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-02', '', 'ACADEMICO', 'Constancia de no adeudar para fines de titulación', 'unidad', 16.50, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-03', '', 'ACADEMICO', 'Trabajo de Aplicación Profesional (examen teórico práctico)', 'unidad', 57.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-04', '', 'ACADEMICO', 'Examen de Suficiencia Profesional (examen teórico práctico)', 'unidad', 57.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-05', '', 'ACADEMICO', 'Expedición de título', 'unidad', 105.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-06', '', 'ACADEMICO', 'Certificado de estudios superiores (6 semestres)', 'unidad', 124.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-07', '', 'ACADEMICO', 'Visación de certificado de estudios superiores', 'unidad', 16.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-08', '', 'ACADEMICO', 'Caligrafiado de título', 'unidad', 26.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-09', '', 'ACADEMICO', 'Derecho de formato de título', 'unidad', 42.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-10', '', 'ACADEMICO', 'Inscripción de título', 'unidad', 120.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-11', '', 'ACADEMICO', 'Medallas', 'unidad', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-12', '', 'ACADEMICO', 'Protector de título', 'unidad', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-13', '', 'ACADEMICO', 'Colación', 'unidad', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-14', '', 'ACADEMICO', 'Protector de certificado modular', 'unidad', 50.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-15', '', 'ACADEMICO', 'Modificación de datos del título', 'unidad', 269.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-16', '', 'ACADEMICO', 'Derecho de duplicado de título', 'unidad', 309.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-17', '', 'ACADEMICO', 'Matrículas', 'unidad', 200.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-18', '', 'ACADEMICO', 'Admisión 2026', 'unidad', 250.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-19', '', 'ACADEMICO', 'Guías del postulante', 'unidad', 50.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-20', '', 'ACADEMICO', 'Ingreso de admisión 2026 - titulados', 'unidad', 500.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-21', '', 'ACADEMICO', 'Derecho de reincorporación (reingreso)', 'unidad', 300.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-22', '', 'ACADEMICO', 'Constancia de egresado', 'unidad', 31.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-23', '', 'ACADEMICO', 'Certificado de bachillerato', 'unidad', 42.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-24', '', 'ACADEMICO', 'Constancias (otros: de título, estudios y matrícula)', 'unidad', 23.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-25', '', 'ACADEMICO', 'Convalidación entre planes de estudios', 'unidad', 46.50, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-26', '', 'ACADEMICO', 'Convalidación por unidades de competencia', 'unidad', 46.50, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-27', '', 'ACADEMICO', 'Devolución de expediente', 'unidad', 21.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-28', '', 'ACADEMICO', 'Evaluación extraordinaria (A)', 'unidad', 93.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-29', '', 'ACADEMICO', 'Evaluación extraordinaria (RM 069)', 'unidad', 70.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-30', '', 'ACADEMICO', 'Examen de recuperación', 'unidad', 70.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-31', '', 'ACADEMICO', 'Examen de cargo', 'unidad', 70.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-32', '', 'ACADEMICO', 'Repitencia de unidad didáctica', 'unidad', 86.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-33', '', 'ACADEMICO', 'Repitencia de semestre', 'unidad', 80.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-34', '', 'ACADEMICO', 'Reserva de matrícula - ingresantes', 'unidad', 66.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-35', '', 'ACADEMICO', 'Licencia de estudios - estudiantes antiguos', 'unidad', 66.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-36', '', 'ACADEMICO', 'Traslado interno', 'unidad', 309.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-37', '', 'ACADEMICO', 'Traslado externo', 'unidad', 412.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-38', '', 'ACADEMICO', 'Demora en devolución de libro de biblioteca', 'día', 10.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-39', '', 'ACADEMICO', 'Acceso a la información pública', 'hoja', NULL, 'REVISION', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', 'La tabla indica S/ 10.50 y la descripción S/ 10.00 por hoja. No permite registrar cobros hasta validar.'),
    ('TUPA-2026', 'ACA-40', '', 'ACADEMICO', 'Búsqueda y duplicados de boletas (C/U), sílabos (C/U) y otros trámites', 'unidad', 10.50, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-41', '', 'ACADEMICO', 'Titulación de otros institutos tecnológicos', 'unidad', 515.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-42', '', 'ACADEMICO', 'Examen de subsanación con jurado', 'unidad', 33.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-43', '', 'ACADEMICO', 'Prueba de suficiencia académica', 'unidad', 105.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'ACA-44', '', 'ACADEMICO', 'Carnets, insignia y distintivos', 'unidad', 50.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-01', '', 'PRODUCTIVO', 'Prácticas iniciales', 'unidad', 35.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-02', '', 'PRODUCTIVO', 'Prácticas intermedias', 'unidad', 45.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-03', '', 'PRODUCTIVO', 'Prácticas finales', 'unidad', 60.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-04', '', 'PRODUCTIVO', 'Experiencias formativas en situaciones reales de trabajo (I, II, III y IV), por cada módulo', 'módulo', 46.50, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-05', '', 'PRODUCTIVO', 'Certificado modular (I, II, III y IV), por cada módulo', 'módulo', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-06', '', 'PRODUCTIVO', 'Certificado de inglés', 'unidad', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-07', '', 'PRODUCTIVO', 'Centro de idiomas: inglés, portugués y japonés; nivel básico, paquete de 4 meses para alumnos del IESTP Suiza', 'paquete', 300.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-08', '', 'PRODUCTIVO', 'Centro de idiomas: inglés, portugués y japonés; nivel básico, paquete de 4 meses para alumnos externos del IESTP Suiza', 'paquete', 350.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-09', '', 'PRODUCTIVO', 'Examen de suficiencia de inglés y/o portugués', 'unidad', 300.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-10', '', 'PRODUCTIVO', 'Matrícula CEPRETEC 2026', 'unidad', 400.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-11', '', 'PRODUCTIVO', 'Matrícula CEPRETEC 2026 - último mes', 'unidad', 200.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-12', '', 'PRODUCTIVO', 'Matrícula CEPRETEC 2026 - última semana', 'unidad', 60.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-13', '', 'PRODUCTIVO', 'Solo simulacro (C/U)', 'unidad', 50.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-14', '', 'PRODUCTIVO', 'Venta de guías', 'unidad', 40.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'PRO-15', '', 'PRODUCTIVO', 'Cambio de carrera antes del simulacro', 'unidad', 10.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-01', '', 'BIENES', 'Alquiler del galpón agrícola para crianza de pollos', 'campaña', 500.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-02', '', 'BIENES', 'Alquiler de retroproyector', 'unidad', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-03', '', 'BIENES', 'Alquiler de aulas', 'día', 150.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-04', '', 'BIENES', 'Alquiler de cancha de fútbol', 'día', 100.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-05', '', 'BIENES', 'Alquiler de ambientes para servicio de alimentación', 'contrato', NULL, 'CONTRACTUAL', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', 'La fuente incluye S/ 1,000 y precios contractuales de S/ 50 a S/ 350. Se exige referencia de contrato y monto pactado.'),
    ('TUPA-2026', 'BIE-06', '', 'BIENES', 'Alquiler del auditorio', 'día', 300.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-07', '', 'BIENES', 'Alquiler de laboratorio de cómputo a terceros', 'hora-equipo', 20.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-08', '', 'BIENES', 'Venta ambulatoria diaria', 'día', 20.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-09', '', 'BIENES', 'Mangos', 'ciento', 15.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-10', '', 'BIENES', 'Patos BB', 'unidad', 15.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-11', 'HEMBRA', 'BIENES', 'Patos pichones, de acuerdo con el tamaño', 'unidad', 30.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-11', 'MACHO', 'BIENES', 'Patos pichones, de acuerdo con el tamaño', 'unidad', 40.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-12', '', 'BIENES', 'Patí pollos', 'unidad', 15.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-13', '', 'BIENES', 'Patos adultos hembras', 'unidad', 40.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-14', '', 'BIENES', 'Patos adultos machos', 'unidad', NULL, 'REVISION', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', 'La fuente muestra S/ 50 y S/ 55 sin explicar la diferencia. No permite registrar cobros hasta validar.'),
    ('TUPA-2026', 'BIE-15', '', 'BIENES', 'Porcino para consumo', 'kg', 20.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-16', 'REPRODUCTOR', 'BIENES', 'Porcino en pie', 'kg', 25.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-16', 'CARNE', 'BIENES', 'Porcino en pie', 'kg', 15.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-17', 'CARCASA', 'BIENES', 'Ganado vacuno', 'kg', 20.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-17', 'EN_PIE', 'BIENES', 'Ganado vacuno', 'kg', 15.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL),
    ('TUPA-2026', 'BIE-18', '', 'BIENES', 'Servicio de empadre', 'servicio', 50.00, 'FIJO', DATE '2026-01-01', 'DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf', NULL)
ON CONFLICT (version_tupa, codigo_interno, variante) DO NOTHING;
