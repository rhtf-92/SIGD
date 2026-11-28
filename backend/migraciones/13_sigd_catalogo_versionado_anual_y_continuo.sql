-- Migración 13: Transformación Integral del Módulo Catálogos Institucionales
-- Implementa Versionado Anual y Continuo para SUIZA-BSP y TUPA:
-- 1. Niveles: Edición Anual (2026, 2027...) y Revisión/Versión dentro del año (V1, V2, V3...).
-- 2. Borradores independientes para agrupar modificaciones por revisión.
-- 3. Registro persistente de preparación con hash SHA-256 / HMAC para control de concurrencia.
-- 4. Inmutabilidad estricta de publicaciones y snapshots históricos.
-- 5. Enums de auditoría institucionales: EXPORTAR_PDF, EXPORTAR_EXCEL, CREAR_EDICION_ANUAL, CREAR_REVISION, PREPARAR_PUBLICACION.

CREATE SCHEMA IF NOT EXISTS sigd_doc;

-- 1. Ampliar operaciones de auditoría
DO $$
BEGIN
  BEGIN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE IF NOT EXISTS 'EXPORTAR_PDF';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE IF NOT EXISTS 'EXPORTAR_EXCEL';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE IF NOT EXISTS 'CREAR_EDICION_ANUAL';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE IF NOT EXISTS 'CREAR_REVISION';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER TYPE sigd_doc.catalogo_operacion_auditoria ADD VALUE IF NOT EXISTS 'PREPARAR_PUBLICACION';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;

-- 2. Ampliar estados en catalogo_publicacion para soportar ciclo completo
ALTER TABLE sigd_doc.catalogo_publicacion DROP CONSTRAINT IF EXISTS catalogo_publicacion_estado_version_check;
ALTER TABLE sigd_doc.catalogo_publicacion 
  ADD CONSTRAINT catalogo_publicacion_estado_version_check 
  CHECK (estado_version IN ('BORRADOR', 'EN_REVISION', 'PENDIENTE_APROBACION', 'PUBLICADO', 'HISTORICO'));

-- Columnas complementarias para validación resolutiva y vigencia temporal en publicaciones
ALTER TABLE sigd_doc.catalogo_publicacion
  ADD COLUMN IF NOT EXISTS fecha_resolucion DATE NULL,
  ADD COLUMN IF NOT EXISTS autoridad_emisora TEXT NULL,
  ADD COLUMN IF NOT EXISTS verificado_por TEXT NULL,
  ADD COLUMN IF NOT EXISTS fecha_verificacion TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS estado_documental VARCHAR(40) NOT NULL DEFAULT 'VALIDADO',
  ADD COLUMN IF NOT EXISTS vigente_desde DATE NULL,
  ADD COLUMN IF NOT EXISTS vigente_hasta DATE NULL,
  ADD COLUMN IF NOT EXISTS hash_integridad TEXT NULL;

-- 3. Tabla de Borradores de Edición / Revisión (agrupa modificaciones continuas antes de publicar)
CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_borrador (
  borrador_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_catalogo VARCHAR(20) NOT NULL CHECK (codigo_catalogo IN ('TUPA', 'SUIZA-BSP')),
  anio INTEGER NOT NULL CHECK (anio >= 2000 AND anio <= 2100),
  numero_version INTEGER NOT NULL CHECK (numero_version > 0),
  denominacion VARCHAR(255) NOT NULL,
  tipo_edicion VARCHAR(30) NOT NULL DEFAULT 'NUEVA_VERSION' CHECK (tipo_edicion IN ('NUEVA_EDICION_ANUAL', 'NUEVA_VERSION')),
  origen_publicacion_id UUID NULL REFERENCES sigd_doc.catalogo_publicacion(publicacion_id) ON DELETE SET NULL,
  estado VARCHAR(30) NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR', 'EN_REVISION', 'PENDIENTE_APROBACION', 'PUBLICADO', 'DESCARTADO')),
  motivo TEXT NOT NULL,
  observaciones TEXT NULL,
  creado_por UUID NULL,
  usuario_nombre TEXT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_catalogo_borrador UNIQUE (codigo_catalogo, anio, numero_version)
);

CREATE INDEX IF NOT EXISTS ix_catalogo_borrador_estado ON sigd_doc.catalogo_borrador (codigo_catalogo, estado);
CREATE INDEX IF NOT EXISTS ix_catalogo_borrador_anio ON sigd_doc.catalogo_borrador (codigo_catalogo, anio, numero_version DESC);

-- 4. Tabla de Conceptos dentro del Borrador (modificaciones acumulables sin sobrescribir histórico)
CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_borrador_item (
  item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  borrador_id UUID NOT NULL REFERENCES sigd_doc.catalogo_borrador(borrador_id) ON DELETE CASCADE,
  catalogo_id UUID NULL REFERENCES sigd_doc.catalogo_institucional(catalogo_id) ON DELETE SET NULL,
  version_id_origen UUID NULL REFERENCES sigd_doc.catalogo_institucional_version(version_id) ON DELETE SET NULL,
  codigo VARCHAR(40) NOT NULL,
  nombre VARCHAR(300) NOT NULL,
  tipo_catalogo sigd_doc.catalogo_tipo NOT NULL,
  rubro TEXT NULL,
  sub_rubro TEXT NULL,
  dependencia TEXT NULL,
  autoridad TEXT NULL,
  plazo TEXT NULL,
  unidad_cobro TEXT NULL DEFAULT 'Unidad',
  tarifas JSONB NOT NULL DEFAULT '[]'::jsonb,
  monto_texto TEXT NULL,
  requisitos JSONB NOT NULL DEFAULT '[]'::jsonb,
  base_legal TEXT NULL,
  fuente TEXT NULL,
  estado_concepto VARCHAR(30) NOT NULL DEFAULT 'ACTIVO' CHECK (estado_concepto IN ('ACTIVO', 'RETIRADO')),
  numero_version_concepto INTEGER NOT NULL DEFAULT 1 CHECK (numero_version_concepto > 0),
  es_nuevo BOOLEAN NOT NULL DEFAULT false,
  observaciones TEXT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_borrador_item_codigo UNIQUE (borrador_id, codigo)
);

CREATE INDEX IF NOT EXISTS ix_borrador_item_borrador ON sigd_doc.catalogo_borrador_item (borrador_id);
CREATE INDEX IF NOT EXISTS ix_borrador_item_codigo ON sigd_doc.catalogo_borrador_item (codigo);

-- 5. Tabla de Registro Persistente de Preparación (para control estricto de concurrencia y firma criptográfica)
CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_preparacion_registro (
  preparacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  borrador_id UUID NULL REFERENCES sigd_doc.catalogo_borrador(borrador_id) ON DELETE SET NULL,
  codigo_catalogo VARCHAR(20) NOT NULL CHECK (codigo_catalogo IN ('TUPA', 'SUIZA-BSP')),
  anio INTEGER NOT NULL,
  numero_version INTEGER NOT NULL,
  hash_integridad VARCHAR(128) NOT NULL,
  firma_hmac VARCHAR(128) NOT NULL,
  total_conceptos INTEGER NOT NULL,
  snapshot_data JSONB NOT NULL,
  usuario_id UUID NULL,
  usuario_nombre TEXT NULL,
  fecha_preparacion TIMESTAMPTZ NOT NULL DEFAULT now(),
  fecha_expiracion TIMESTAMPTZ NOT NULL,
  utilizado BOOLEAN NOT NULL DEFAULT false,
  fecha_utilizado TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS ix_catalogo_prep_hash ON sigd_doc.catalogo_preparacion_registro (hash_integridad);
CREATE INDEX IF NOT EXISTS ix_catalogo_prep_borrador ON sigd_doc.catalogo_preparacion_registro (borrador_id, utilizado);
CREATE INDEX IF NOT EXISTS ix_catalogo_auditoria_creado_en ON sigd_doc.catalogo_institucional_auditoria (creado_en DESC);
