-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 46:
-- Consolidación institucional de Asignaciones de Personal (Bloque A),
-- Responsables Formales de Unidad (Bloque B) y Encargaturas Temporales (Bloque C).
--
-- Reglas estructurales:
--   - Totalmente aditiva y no destructiva: conserva las 14 asignaciones históricas
--     sin convertirlas automáticamente en responsables titulares ni encargados.
--   - Aislamiento multi-institución mediante FK compuestas con institucion_id.
--   - Prevención de solapamientos incompatibles ante concurrencia vía EXCLUDE USING gist.
--   - Conservación histórica (WORM lógico): prohíbe DELETE físico; las bajas se
--     gestionan mediante cierre/finalización (vigente_hasta / revocado_en).
-- ============================================================================

-- 1. BLOQUE A: Extensión aditiva de sigd_org.asignacion_personal
ALTER TABLE sigd_org.asignacion_personal
  ADD COLUMN IF NOT EXISTS institucion_id uuid,
  ADD COLUMN IF NOT EXISTS documento_sustento varchar(160),
  ADD COLUMN IF NOT EXISTS observaciones text,
  ADD COLUMN IF NOT EXISTS registrado_por uuid,
  ADD COLUMN IF NOT EXISTS finalizado_por uuid,
  ADD COLUMN IF NOT EXISTS finalizado_en timestamptz,
  ADD COLUMN IF NOT EXISTS motivo_finalizacion text,
  ADD COLUMN IF NOT EXISTS creado_en timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS actualizado_en timestamptz NOT NULL DEFAULT now();

UPDATE sigd_org.asignacion_personal ap
   SET institucion_id = a.institucion_id
  FROM sigd_org.area a
 WHERE a.area_id = ap.area_id
   AND ap.institucion_id IS NULL;

ALTER TABLE sigd_org.asignacion_personal
  ALTER COLUMN institucion_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'uq_asignacion_id_institucion'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT uq_asignacion_id_institucion UNIQUE (id_asignacion, institucion_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'fk_asignacion_institucion'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT fk_asignacion_institucion
      FOREIGN KEY (institucion_id) REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'fk_asignacion_area_institucion'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT fk_asignacion_area_institucion
      FOREIGN KEY (area_id, institucion_id) REFERENCES sigd_org.area(area_id, institucion_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'fk_asignacion_cargo_institucion'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT fk_asignacion_cargo_institucion
      FOREIGN KEY (cargo_id, institucion_id) REFERENCES sigd_org.cargo(cargo_id, institucion_id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'fk_asignacion_registrado_por'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT fk_asignacion_registrado_por
      FOREIGN KEY (registrado_por) REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'fk_asignacion_finalizado_por'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT fk_asignacion_finalizado_por
      FOREIGN KEY (finalizado_por) REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_org.asignacion_personal'::regclass
       AND conname = 'chk_asignacion_rango_fechas'
  ) THEN
    ALTER TABLE sigd_org.asignacion_personal
      ADD CONSTRAINT chk_asignacion_rango_fechas
      CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde);
  END IF;
END
$$;

-- Permitir múltiples cargos o múltiples áreas legítimas para una misma persona
-- impidiendo únicamente duplicados simultáneos sobre (institucion_id, id_usuario, cargo_id, area_id).
ALTER TABLE sigd_org.asignacion_personal
  DROP CONSTRAINT IF EXISTS ex_asignacion_personal_vigencia;

ALTER TABLE sigd_org.asignacion_personal
  ADD CONSTRAINT ex_asignacion_personal_vigencia
  EXCLUDE USING gist (
    institucion_id WITH =,
    id_usuario WITH =,
    cargo_id WITH =,
    area_id WITH =,
    tstzrange(vigente_desde, COALESCE(vigente_hasta, 'infinity'::timestamptz), '[)') WITH &&
  );

CREATE INDEX IF NOT EXISTS idx_asignacion_personal_inst_area_vigencia
  ON sigd_org.asignacion_personal (institucion_id, area_id, vigente_desde, vigente_hasta);

CREATE INDEX IF NOT EXISTS idx_asignacion_personal_inst_usuario
  ON sigd_org.asignacion_personal (institucion_id, id_usuario, vigente_desde DESC);

CREATE OR REPLACE FUNCTION sigd_org.fn_asignacion_personal_sincronizar()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.institucion_id IS NULL THEN
    SELECT area.institucion_id
      INTO NEW.institucion_id
      FROM sigd_org.area
     WHERE area.area_id = NEW.area_id;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.actualizado_en := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_asignacion_personal_sincronizar ON sigd_org.asignacion_personal;
CREATE TRIGGER tr_asignacion_personal_sincronizar
  BEFORE INSERT OR UPDATE ON sigd_org.asignacion_personal
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_asignacion_personal_sincronizar();

CREATE OR REPLACE FUNCTION sigd_org.fn_org_bloquear_delete_historico()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'OPERACION_PROHIBIDA: No se permite eliminación física en %.%. Finalice o revoque el registro conservando su historial.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = '23501';
END;
$$;

DROP TRIGGER IF EXISTS tr_asignacion_personal_no_delete ON sigd_org.asignacion_personal;
CREATE TRIGGER tr_asignacion_personal_no_delete
  BEFORE DELETE ON sigd_org.asignacion_personal
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_org_bloquear_delete_historico();

-- 2. BLOQUE B: Responsables formales de unidad orgánica
CREATE TABLE IF NOT EXISTS sigd_org.unidad_responsable (
  responsable_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id       uuid NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  area_id              uuid NOT NULL,
  id_asignacion        uuid NOT NULL,
  id_usuario           uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  tipo_responsabilidad varchar(30) NOT NULL DEFAULT 'TITULAR' CHECK (tipo_responsabilidad IN ('TITULAR')),
  documento_sustento   varchar(160) NOT NULL CHECK (length(btrim(documento_sustento)) >= 3),
  observaciones        text NULL,
  vigente_desde        timestamptz NOT NULL DEFAULT now(),
  vigente_hasta        timestamptz NULL,
  revocado_en          timestamptz NULL,
  revocado_por         uuid NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  motivo_revocacion    text NULL,
  registrado_por       uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en            timestamptz NOT NULL DEFAULT now(),
  actualizado_en       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_unidad_responsable_id_inst UNIQUE (responsable_id, institucion_id),
  CONSTRAINT uq_unidad_responsable_id_area_inst UNIQUE (responsable_id, area_id, institucion_id),
  CONSTRAINT fk_unidad_responsable_area_inst FOREIGN KEY (area_id, institucion_id)
    REFERENCES sigd_org.area(area_id, institucion_id) ON DELETE RESTRICT,
  CONSTRAINT fk_unidad_responsable_asig_inst FOREIGN KEY (id_asignacion, institucion_id)
    REFERENCES sigd_org.asignacion_personal(id_asignacion, institucion_id) ON DELETE RESTRICT,
  CONSTRAINT chk_unidad_responsable_rango CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde),
  CONSTRAINT chk_unidad_responsable_revocacion CHECK (
    (revocado_en IS NULL AND revocado_por IS NULL)
    OR (revocado_en IS NOT NULL AND revocado_por IS NOT NULL)
  ),
  CONSTRAINT ex_unidad_responsable_vigencia EXCLUDE USING gist (
    institucion_id WITH =,
    area_id WITH =,
    tipo_responsabilidad WITH =,
    tstzrange(
      vigente_desde,
      GREATEST(vigente_desde, LEAST(COALESCE(revocado_en, 'infinity'::timestamptz), COALESCE(vigente_hasta, 'infinity'::timestamptz))),
      '[)'
    ) WITH &&
  )
);

CREATE INDEX IF NOT EXISTS idx_unidad_responsable_area_vigencia
  ON sigd_org.unidad_responsable (institucion_id, area_id, vigente_desde DESC);

DROP TRIGGER IF EXISTS tr_unidad_responsable_no_delete ON sigd_org.unidad_responsable;
CREATE TRIGGER tr_unidad_responsable_no_delete
  BEFORE DELETE ON sigd_org.unidad_responsable
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_org_bloquear_delete_historico();

-- 3. BLOQUE C: Encargaturas temporales por unidad orgánica
CREATE TABLE IF NOT EXISTS sigd_org.unidad_encargatura (
  encargatura_unidad_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id         uuid NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  area_id                uuid NOT NULL,
  responsable_titular_id uuid NULL,
  id_usuario_encargado   uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  id_asignacion_encargado uuid NULL,
  cargo_id               uuid NOT NULL,
  tipo_encargatura       varchar(30) NOT NULL CHECK (
    tipo_encargatura IN ('VACACIONES', 'LICENCIA', 'AUSENCIA_TEMPORAL', 'VACANCIA', 'SUSTITUCION_TEMPORAL')
  ),
  motivo_encargatura     text NOT NULL CHECK (length(btrim(motivo_encargatura)) >= 5),
  documento_sustento     varchar(160) NOT NULL CHECK (length(btrim(documento_sustento)) >= 3),
  autoridad_autoriza_id  uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  registrado_por         uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  fecha_inicio           timestamptz NOT NULL,
  fecha_fin              timestamptz NOT NULL,
  revocado_en            timestamptz NULL,
  revocado_por           uuid NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  motivo_finalizacion    text NULL,
  estado_registro        varchar(20) NOT NULL DEFAULT 'PROGRAMADA' CHECK (
    estado_registro IN ('PROGRAMADA', 'VIGENTE', 'FINALIZADA', 'REVOCADA')
  ),
  creado_en              timestamptz NOT NULL DEFAULT now(),
  actualizado_en         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_u_enc_area_inst FOREIGN KEY (area_id, institucion_id)
    REFERENCES sigd_org.area(area_id, institucion_id) ON DELETE RESTRICT,
  CONSTRAINT fk_u_enc_cargo_inst FOREIGN KEY (cargo_id, institucion_id)
    REFERENCES sigd_org.cargo(cargo_id, institucion_id) ON DELETE RESTRICT,
  CONSTRAINT fk_u_enc_titular_area_inst FOREIGN KEY (responsable_titular_id, area_id, institucion_id)
    REFERENCES sigd_org.unidad_responsable(responsable_id, area_id, institucion_id) ON DELETE RESTRICT,
  CONSTRAINT fk_u_enc_asig_inst FOREIGN KEY (id_asignacion_encargado, institucion_id)
    REFERENCES sigd_org.asignacion_personal(id_asignacion, institucion_id) ON DELETE RESTRICT,
  CONSTRAINT chk_u_enc_rango CHECK (fecha_fin > fecha_inicio),
  CONSTRAINT chk_u_enc_revocacion CHECK (
    (revocado_en IS NULL AND revocado_por IS NULL)
    OR (revocado_en IS NOT NULL AND revocado_por IS NOT NULL)
  ),
  CONSTRAINT ex_unidad_encargatura_vigencia EXCLUDE USING gist (
    institucion_id WITH =,
    area_id WITH =,
    tstzrange(
      fecha_inicio,
      GREATEST(fecha_inicio, LEAST(COALESCE(revocado_en, 'infinity'::timestamptz), fecha_fin)),
      '[)'
    ) WITH &&
  )
);

CREATE INDEX IF NOT EXISTS idx_unidad_encargatura_area_fechas
  ON sigd_org.unidad_encargatura (institucion_id, area_id, fecha_inicio DESC, fecha_fin);

DROP TRIGGER IF EXISTS tr_unidad_encargatura_no_delete ON sigd_org.unidad_encargatura;
CREATE TRIGGER tr_unidad_encargatura_no_delete
  BEFORE DELETE ON sigd_org.unidad_encargatura
  FOR EACH ROW
  EXECUTE FUNCTION sigd_org.fn_org_bloquear_delete_historico();
