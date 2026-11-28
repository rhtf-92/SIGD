-- Rollback de Migración 12: Arquitectura de Versionado Independiente
-- Reversión limpia que restaura el esquema previo sin pérdida de integridad.

BEGIN;

-- 1. Eliminar publicaciones distintas a TUPA si existieran
ALTER TABLE sigd_doc.catalogo_publicacion DISABLE TRIGGER tr_catalogo_publicacion_inmutable;
DELETE FROM sigd_doc.catalogo_publicacion WHERE codigo_catalogo <> 'TUPA';
ALTER TABLE sigd_doc.catalogo_publicacion ENABLE TRIGGER tr_catalogo_publicacion_inmutable;

-- 2. Restaurar restricciones de unicidad anteriores
ALTER TABLE sigd_doc.catalogo_publicacion DROP CONSTRAINT IF EXISTS uq_catalogo_pub_catalogo_anio_version;
ALTER TABLE sigd_doc.catalogo_publicacion ADD CONSTRAINT uq_catalogo_pub_anio_version UNIQUE (anio, numero_version);

DROP INDEX IF EXISTS sigd_doc.uq_catalogo_publicacion_vigente;
CREATE UNIQUE INDEX uq_catalogo_publicacion_vigente ON sigd_doc.catalogo_publicacion (vigente) WHERE (vigente IS TRUE);

DROP INDEX IF EXISTS sigd_doc.ix_catalogo_pub_codigo_catalogo;

-- 3. Eliminar columnas añadidas
ALTER TABLE sigd_doc.catalogo_publicacion
  DROP COLUMN IF EXISTS codigo_catalogo,
  DROP COLUMN IF EXISTS estado_version;

COMMIT;
