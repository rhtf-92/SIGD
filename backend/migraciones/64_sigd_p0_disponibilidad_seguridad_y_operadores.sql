-- =============================================================================
-- MIGRACIÓN 64 · BLOQUE P0: OPERADORES CI/UFC, SEGURIDAD DE DISPONIBILIDAD
-- Y PERSISTENCIA ESTRUCTURADA DE DATOS PARTICULARES TUPA
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- 100% aditiva e idempotente. No modifica expedientes, pagos ni FUT históricos.
-- =============================================================================

-- 1. Asegurar cargo RESP_CI y áreas operativas UFC / CI sin duplicar nodos
DO $$
DECLARE
  v_institucion_id UUID;
  v_ua_id          UUID;
  v_dg_id          UUID;
  v_ufc_id         UUID;
BEGIN
  SELECT institucion_id
    INTO v_institucion_id
    FROM sigd_org.institucion
   WHERE codigo = 'IESTP_SUIZA'
     AND activo = TRUE
   LIMIT 1;

  IF v_institucion_id IS NULL THEN
    SELECT institucion_id
      INTO v_institucion_id
      FROM sigd_org.institucion
     ORDER BY creado_en ASC
     LIMIT 1;
  END IF;

  IF v_institucion_id IS NOT NULL THEN
    INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente, institucion_id)
    VALUES (
      'RESP_CI',
      'Responsable del Centro de Idiomas',
      'Responsable académico y operativo del Centro de Idiomas (cursos, verificación académica y exámenes de suficiencia)',
      TRUE,
      v_institucion_id
    )
    ON CONFLICT (codigo) DO UPDATE
      SET nombre = EXCLUDED.nombre,
          descripcion = COALESCE(NULLIF(TRIM(sigd_org.cargo.descripcion), ''), EXCLUDED.descripcion),
          vigente = TRUE;

    SELECT area_id INTO v_dg_id
      FROM sigd_org.area
     WHERE codigo = 'DG' AND vigente = TRUE
     LIMIT 1;

    SELECT area_id INTO v_ua_id
      FROM sigd_org.area
     WHERE codigo = 'UA' AND vigente = TRUE
     LIMIT 1;

    INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
    VALUES ('UFC', 'Unidad de Formación Continua', COALESCE(v_ua_id, v_dg_id), v_institucion_id, TRUE)
    ON CONFLICT (codigo) DO UPDATE
      SET vigente = TRUE;

    SELECT area_id INTO v_ufc_id
      FROM sigd_org.area
     WHERE codigo = 'UFC'
     LIMIT 1;

    INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
    VALUES ('CI', 'Centro de Idiomas', COALESCE(v_ufc_id, v_ua_id, v_dg_id), v_institucion_id, TRUE)
    ON CONFLICT (codigo) DO UPDATE
      SET vigente = TRUE;
  END IF;
END $$;

-- 2. Ampliar sigd_tra.disponibilidad_tramite con datos particulares estructurados
ALTER TABLE sigd_tra.disponibilidad_tramite
  ADD COLUMN IF NOT EXISTS producto_nombre             VARCHAR(180)  NULL,
  ADD COLUMN IF NOT EXISTS variante_tarifaria          VARCHAR(120)  NULL,
  ADD COLUMN IF NOT EXISTS peso_estimado_kg            NUMERIC(10,3) NULL,
  ADD COLUMN IF NOT EXISTS peso_confirmado_kg          NUMERIC(10,3) NULL,
  ADD COLUMN IF NOT EXISTS recurso_individual_codigo   VARCHAR(80)   NULL,
  ADD COLUMN IF NOT EXISTS duracion_horas              NUMERIC(6,2)  NULL,
  ADD COLUMN IF NOT EXISTS unidad_cobro                VARCHAR(40)   NULL,
  ADD COLUMN IF NOT EXISTS cantidad_confirmada         NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS precio_unitario_confirmado  NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS importe_liquidado           NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS motivo_decision             TEXT          NULL,
  ADD COLUMN IF NOT EXISTS actualizado_en              TIMESTAMPTZ   NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_disponibilidad_recurso_fecha
  ON sigd_tra.disponibilidad_tramite (tipo_operacion, recurso_individual_codigo, fecha_solicitada)
  WHERE estado_disponibilidad IN ('DISPONIBLE', 'PARCIAL', 'RESERVADO');

-- 3. Trazabilidad del área verificadora (CI o SEC) en Certificado de Inglés (SUZ26-006)
ALTER TABLE sigd_doc.verificacion_academica_ingles
  ADD COLUMN IF NOT EXISTS area_verificadora_codigo VARCHAR(30) NULL;
