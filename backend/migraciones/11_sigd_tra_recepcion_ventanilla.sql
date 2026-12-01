-- ============================================================================
-- SIGD - Migración 11: Recepción física en Ventanilla Presencial
-- Esquema: sigd_tra
--
-- Propósito: conservar los datos de la recepción física que no caben en
-- sigd_tra.expediente ni en el Libro General (sigd_tra.asiento_registro):
--   * documento de identidad completo del administrado (DNI, CE o RUC),
--   * datos de contacto declarados en ventanilla (correo / teléfono),
--   * tipo de documento presentado y folios físicos,
--   * requisitos TUPA verificados por el operador (Art. 136 TUO LPAG),
--   * operador de Mesa de Partes que recibió y sede,
--   * fecha física de recepción y fecha de efectos legales (Art. 138 LPAG),
--   * hash SHA-256 del cargo entregado al administrado.
--
-- Es una tabla 1:1 con sigd_tra.expediente. Es inmutable: el cargo ya fue
-- entregado al ciudadano, por lo que no admite UPDATE ni DELETE.
-- ============================================================================

CREATE TABLE IF NOT EXISTS sigd_tra.recepcion_ventanilla (
    expediente_id              UUID         NOT NULL
                                            CONSTRAINT pk_recepcion_ventanilla PRIMARY KEY
                                            REFERENCES sigd_tra.expediente (expediente_id) ON DELETE RESTRICT,
    tipo_persona               VARCHAR(10)  NOT NULL,
    tipo_documento_identidad   VARCHAR(10)  NOT NULL,
    numero_documento_identidad VARCHAR(20)  NOT NULL,
    remitente                  VARCHAR(255) NOT NULL,
    correo_contacto            VARCHAR(160) NULL,
    telefono_contacto          VARCHAR(20)  NULL,
    tipo_documento_presentado  VARCHAR(30)  NOT NULL DEFAULT 'SOLICITUD',
    folios                     INT          NOT NULL,
    codigo_tupa                VARCHAR(20)  NULL,
    requisitos_verificados     JSONB        NOT NULL DEFAULT '[]'::jsonb,
    requisitos_totales         INT          NOT NULL DEFAULT 0,
    con_observaciones          BOOLEAN      NOT NULL DEFAULT FALSE,
    operador_id                UUID         NULL
                                            REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
    operador_nombre            VARCHAR(255) NULL,
    sede                       VARCHAR(255) NULL,
    fecha_recepcion_fisica     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    fecha_efecto_legal         TIMESTAMPTZ  NOT NULL,
    diferido_por_corte         BOOLEAN      NOT NULL DEFAULT FALSE,
    hash_sha256                CHAR(64)     NOT NULL,
    CONSTRAINT chk_recepcion_tipo_persona CHECK (tipo_persona IN ('NATURAL', 'JURIDICA')),
    CONSTRAINT chk_recepcion_tipo_doc CHECK (tipo_documento_identidad IN ('DNI', 'CE', 'RUC')),
    CONSTRAINT chk_recepcion_num_doc CHECK (
        (tipo_documento_identidad = 'DNI' AND numero_documento_identidad ~ '^[0-9]{8}$')
     OR (tipo_documento_identidad = 'RUC' AND numero_documento_identidad ~ '^(10|15|17|20)[0-9]{9}$')
     OR (tipo_documento_identidad = 'CE'  AND numero_documento_identidad ~ '^[A-Z0-9]{9,12}$')
    ),
    CONSTRAINT chk_recepcion_tipo_doc_presentado CHECK (
        tipo_documento_presentado IN ('SOLICITUD', 'OFICIO', 'CARTA', 'EXPEDIENTE_EXTERNO', 'INFORME')
    ),
    CONSTRAINT chk_recepcion_folios CHECK (folios BETWEEN 1 AND 5000),
    CONSTRAINT chk_recepcion_requisitos CHECK (requisitos_totales >= 0),
    CONSTRAINT chk_recepcion_efecto_legal CHECK (fecha_efecto_legal >= date_trunc('day', fecha_recepcion_fisica))
);

COMMENT ON TABLE sigd_tra.recepcion_ventanilla IS
    'Datos de la recepción física en Ventanilla Presencial (1:1 con sigd_tra.expediente). Inmutable.';
COMMENT ON COLUMN sigd_tra.recepcion_ventanilla.fecha_efecto_legal IS
    'Inicio del cómputo de plazos según Art. 138 TUO LPAG (corte 16:30, días hábiles).';
COMMENT ON COLUMN sigd_tra.recepcion_ventanilla.con_observaciones IS
    'TRUE si se recibió con requisitos TUPA incompletos (Art. 136 TUO LPAG).';

CREATE OR REPLACE FUNCTION sigd_tra.fn_rechazar_mutacion_recepcion_ventanilla()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'La recepción en ventanilla es inmutable: el cargo ya fue entregado al administrado.'
        USING ERRCODE = '23001';
END;
$$;

DROP TRIGGER IF EXISTS trg_recepcion_ventanilla_inmutable ON sigd_tra.recepcion_ventanilla;
CREATE TRIGGER trg_recepcion_ventanilla_inmutable
    BEFORE UPDATE OR DELETE ON sigd_tra.recepcion_ventanilla
    FOR EACH ROW EXECUTE FUNCTION sigd_tra.fn_rechazar_mutacion_recepcion_ventanilla();

CREATE INDEX IF NOT EXISTS idx_recepcion_ventanilla_documento
    ON sigd_tra.recepcion_ventanilla (tipo_documento_identidad, numero_documento_identidad);
CREATE INDEX IF NOT EXISTS idx_recepcion_ventanilla_operador_fecha
    ON sigd_tra.recepcion_ventanilla (operador_id, fecha_recepcion_fisica DESC);
