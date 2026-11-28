-- Migración 12: Arquitectura de Versionado Independiente de Catálogos Institucionales (TUPA y SUIZA-BSP)
-- Permite numeración, historial, snapshots, comparación e inmutabilidad separada por catálogo.

CREATE SCHEMA IF NOT EXISTS sigd_doc;

-- 1. Agregar identificación de catálogo institucional y estados de ciclo de vida de versión
ALTER TABLE sigd_doc.catalogo_publicacion
  ADD COLUMN IF NOT EXISTS codigo_catalogo VARCHAR(20) NOT NULL DEFAULT 'TUPA' CHECK (codigo_catalogo IN ('TUPA', 'SUIZA-BSP')),
  ADD COLUMN IF NOT EXISTS estado_version VARCHAR(30) NOT NULL DEFAULT 'PUBLICADO' CHECK (estado_version IN ('BORRADOR', 'PENDIENTE_APROBACION', 'PUBLICADO'));

-- 2. Restricciones de unicidad independientes por catálogo
ALTER TABLE sigd_doc.catalogo_publicacion DROP CONSTRAINT IF EXISTS uq_catalogo_pub_anio_version;
ALTER TABLE sigd_doc.catalogo_publicacion DROP CONSTRAINT IF EXISTS uq_catalogo_pub_catalogo_anio_version;
ALTER TABLE sigd_doc.catalogo_publicacion ADD CONSTRAINT uq_catalogo_pub_catalogo_anio_version UNIQUE (codigo_catalogo, anio, numero_version);

DROP INDEX IF EXISTS sigd_doc.uq_catalogo_publicacion_vigente;
CREATE UNIQUE INDEX uq_catalogo_publicacion_vigente ON sigd_doc.catalogo_publicacion (codigo_catalogo, vigente) WHERE (vigente IS TRUE);

CREATE INDEX IF NOT EXISTS ix_catalogo_pub_codigo_catalogo ON sigd_doc.catalogo_publicacion (codigo_catalogo, anio DESC, numero_version DESC);

-- 3. Corrección de codificación de caracteres en la publicación oficial TUPA 2026-V1 existente
UPDATE sigd_doc.catalogo_publicacion
SET denominacion = 'Catálogo Institucional TUPA 2026',
    resolucion = 'R.D. N.° 048-2026-IESTP-SUIZA',
    usuario_nombre = 'Dirección General',
    codigo_catalogo = 'TUPA',
    estado_version = 'PUBLICADO'
WHERE anio = 2026 AND numero_version = 1;

-- 4. Actualización del disparador de inmutabilidad con soporte para catálogo independiente
CREATE OR REPLACE FUNCTION sigd_doc.fn_catalogo_publicacion_inmutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los catálogos publicados son inmutables y no admiten borrado físico' USING ERRCODE = '23001';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.publicacion_id IS DISTINCT FROM OLD.publicacion_id
       OR NEW.codigo_catalogo IS DISTINCT FROM OLD.codigo_catalogo
       OR NEW.anio IS DISTINCT FROM OLD.anio
       OR NEW.numero_version IS DISTINCT FROM OLD.numero_version
       OR NEW.total_conceptos IS DISTINCT FROM OLD.total_conceptos
       OR NEW.fecha_publicacion IS DISTINCT FROM OLD.fecha_publicacion
       OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
      RAISE EXCEPTION 'Los datos estructurales de una publicación son inmutables. Solo se permite actualizar vigencia, estado resolutivo y metadatos.' USING ERRCODE = '23001';
    END IF;
  END IF;

  RETURN NEW;
END $$;
