-- Migración 11: Versionado Completo del Catálogo Institucional TUPA
-- Snapshots inmutables de catálogos publicados, comparación e historial.

CREATE SCHEMA IF NOT EXISTS sigd_doc;

-- 1. Ampliación de operaciones de auditoría para catálogo completo
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'sigd_doc' AND t.typname = 'catalogo_operacion_auditoria' AND e.enumlabel = 'PUBLICAR_CATALOGO_COMPLETO'
  ) THEN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE 'PUBLICAR_CATALOGO_COMPLETO';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'sigd_doc' AND t.typname = 'catalogo_operacion_auditoria' AND e.enumlabel = 'ESTABLECER_CATALOGO_VIGENTE'
  ) THEN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE 'ESTABLECER_CATALOGO_VIGENTE';
  END IF;
END $$;

-- 2. Tabla cabecera de publicación completa del catálogo institucional
CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_publicacion (
  publicacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  denominacion VARCHAR(255) NOT NULL CHECK (btrim(denominacion) <> ''),
  anio INTEGER NOT NULL CHECK (anio >= 2000 AND anio <= 2100),
  numero_version INTEGER NOT NULL CHECK (numero_version > 0),
  fecha_publicacion TIMESTAMPTZ NOT NULL DEFAULT now(),
  vigente BOOLEAN NOT NULL DEFAULT FALSE,
  total_conceptos INTEGER NOT NULL CHECK (total_conceptos >= 0),
  motivo TEXT NOT NULL CHECK (btrim(motivo) <> ''),
  resolucion TEXT,
  publicado_por UUID,
  usuario_nombre TEXT,
  metadatos JSONB NOT NULL DEFAULT '{}'::jsonb,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_catalogo_pub_anio_version UNIQUE (anio, numero_version)
);

-- Restricción de unicidad: solo una versión puede ser vigente a nivel institucional
CREATE UNIQUE INDEX IF NOT EXISTS uq_catalogo_publicacion_vigente
ON sigd_doc.catalogo_publicacion (vigente)
WHERE (vigente IS TRUE);

-- 3. Tabla de ítems (fotografía/snapshot completa de cada concepto en esa publicación)
CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_publicacion_item (
  item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publicacion_id UUID NOT NULL REFERENCES sigd_doc.catalogo_publicacion(publicacion_id) ON DELETE RESTRICT,
  catalogo_id UUID REFERENCES sigd_doc.catalogo_institucional(catalogo_id) ON DELETE RESTRICT,
  version_id UUID REFERENCES sigd_doc.catalogo_institucional_version(version_id) ON DELETE RESTRICT,
  codigo VARCHAR(40) NOT NULL CHECK (btrim(codigo) <> ''),
  nombre VARCHAR(300) NOT NULL CHECK (btrim(nombre) <> ''),
  tipo_catalogo sigd_doc.catalogo_tipo NOT NULL,
  rubro TEXT,
  sub_rubro TEXT,
  dependencia TEXT,
  autoridad TEXT,
  plazo TEXT,
  numero_version_concepto INTEGER NOT NULL DEFAULT 1 CHECK (numero_version_concepto > 0),
  requisitos JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(requisitos) = 'array'),
  tarifas JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tarifas) = 'array'),
  monto_texto TEXT,
  base_legal TEXT,
  fuente TEXT,
  estado_en_catalogo VARCHAR(30) NOT NULL DEFAULT 'ACTIVO',
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_catalogo_pub_item UNIQUE (publicacion_id, codigo)
);

CREATE INDEX IF NOT EXISTS ix_catalogo_pub_item_publicacion ON sigd_doc.catalogo_publicacion_item(publicacion_id);
CREATE INDEX IF NOT EXISTS ix_catalogo_pub_item_codigo ON sigd_doc.catalogo_publicacion_item(codigo);
CREATE INDEX IF NOT EXISTS ix_catalogo_pub_anio_version ON sigd_doc.catalogo_publicacion(anio DESC, numero_version DESC);

-- 4. Triggers de inmutabilidad y prohibición de borrado físico
CREATE OR REPLACE FUNCTION sigd_doc.fn_catalogo_publicacion_inmutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los catálogos publicados son inmutables y no admiten borrado físico' USING ERRCODE = '23001';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.publicacion_id IS DISTINCT FROM OLD.publicacion_id
       OR NEW.anio IS DISTINCT FROM OLD.anio
       OR NEW.numero_version IS DISTINCT FROM OLD.numero_version
       OR NEW.total_conceptos IS DISTINCT FROM OLD.total_conceptos
       OR NEW.fecha_publicacion IS DISTINCT FROM OLD.fecha_publicacion
       OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
      RAISE EXCEPTION 'Los datos de una publicación son inmutables. Solo se permite actualizar el estado vigente.' USING ERRCODE = '23001';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tr_catalogo_publicacion_inmutable ON sigd_doc.catalogo_publicacion;
CREATE TRIGGER tr_catalogo_publicacion_inmutable
BEFORE UPDATE OR DELETE ON sigd_doc.catalogo_publicacion
FOR EACH ROW EXECUTE FUNCTION sigd_doc.fn_catalogo_publicacion_inmutable();

CREATE OR REPLACE FUNCTION sigd_doc.fn_catalogo_publicacion_item_inmutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Los ítems de un catálogo publicado son inmutables' USING ERRCODE = '23001';
END $$;

DROP TRIGGER IF EXISTS tr_catalogo_publicacion_item_inmutable ON sigd_doc.catalogo_publicacion_item;
CREATE TRIGGER tr_catalogo_publicacion_item_inmutable
BEFORE UPDATE OR DELETE ON sigd_doc.catalogo_publicacion_item
FOR EACH ROW EXECUTE FUNCTION sigd_doc.fn_catalogo_publicacion_item_inmutable();

-- 5. Permisos de seguridad para el rol de aplicación sigd_app
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sigd_app') THEN
    GRANT USAGE ON SCHEMA sigd_doc TO sigd_app;
    GRANT SELECT, INSERT, UPDATE(vigente) ON sigd_doc.catalogo_publicacion TO sigd_app;
    GRANT SELECT, INSERT ON sigd_doc.catalogo_publicacion_item TO sigd_app;
  END IF;
END $$;

-- 6. Creación automática del Catálogo 2026 - Versión 1 si existen conceptos activos y la tabla está vacía
DO $$
DECLARE
  v_pub_id UUID;
  v_total INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sigd_doc.catalogo_publicacion) THEN
    SELECT count(*) INTO v_total
    FROM sigd_doc.catalogo_institucional c
    WHERE c.vigente AND c.version_publicada_id IS NOT NULL;

    IF v_total > 0 THEN
      INSERT INTO sigd_doc.catalogo_publicacion (
        denominacion, anio, numero_version, fecha_publicacion, vigente, total_conceptos, motivo, resolucion, usuario_nombre
      ) VALUES (
        'Catálogo Institucional TUPA 2026',
        2026,
        1,
        now(),
        TRUE,
        v_total,
        'Aprobación y publicación oficial del Catálogo Institucional TUPA 2026',
        'R.D. N.° 048-2026-IESTP-SUIZA',
        'Dirección General'
      ) RETURNING publicacion_id INTO v_pub_id;

      INSERT INTO sigd_doc.catalogo_publicacion_item (
        publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
        rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
        requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo
      )
      SELECT
        v_pub_id,
        c.catalogo_id,
        v.version_id,
        c.codigo,
        c.nombre,
        c.tipo_catalogo,
        c.rubro,
        c.sub_rubro,
        c.dependencia,
        c.autoridad,
        v.fuente,
        v.numero_version,
        v.requisitos,
        v.tarifas,
        v.monto_texto,
        v.base_legal,
        v.fuente,
        'ACTIVO'
      FROM sigd_doc.catalogo_institucional c
      JOIN sigd_doc.catalogo_institucional_version v ON v.version_id = c.version_publicada_id
      WHERE c.vigente;
    END IF;
  END IF;
END $$;
