-- =============================================================================
-- Migración 60 · Asignaciones Internas, Observación/Devolución Documental y
--                Verificación de Documentos Físicos Digitalizados (FASE 1)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Aditiva e idempotente. Regla DDL > 21: sin BEGIN ni COMMIT de nivel superior.
-- Nunca sobrescribe ni modifica documentos ya emitidos o firmados.
-- =============================================================================

-- 1. Columnas aditivas en sigd_doc.comunicacion_destinatario para bandejas
--    Asignados, Observados y Subsanados
ALTER TABLE sigd_doc.comunicacion_destinatario
  ADD COLUMN IF NOT EXISTS asignado_a_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS asignado_a_nombre_snapshot VARCHAR(220) NULL,
  ADD COLUMN IF NOT EXISTS asignado_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS asignado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS asignacion_motivo TEXT NULL,
  ADD COLUMN IF NOT EXISTS observado_motivo TEXT NULL,
  ADD COLUMN IF NOT EXISTS observado_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS observado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS subsanado_documento_id UUID NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS subsanado_en TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_com_dest_asignado_usuario
  ON sigd_doc.comunicacion_destinatario (asignado_a_usuario_id, estado_destinatario, creado_en DESC)
  WHERE asignado_a_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_com_dest_observado
  ON sigd_doc.comunicacion_destinatario (area_destino_id, observado_en DESC)
  WHERE observado_en IS NOT NULL;

-- 2. Bitácora auditada de asignaciones internas dentro de cada área
CREATE TABLE IF NOT EXISTS sigd_doc.comunicacion_asignacion_interna (
  asignacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entrega_id UUID NOT NULL REFERENCES sigd_doc.comunicacion_destinatario(entrega_id) ON DELETE RESTRICT,
  comunicacion_id UUID NOT NULL REFERENCES sigd_doc.comunicacion_institucional(comunicacion_id) ON DELETE RESTRICT,
  area_id UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  asignado_por_usuario_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  asignado_por_nombre_snapshot VARCHAR(220) NOT NULL,
  asignado_por_cargo_snapshot VARCHAR(180) NOT NULL,
  asignado_a_usuario_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  asignado_a_nombre_snapshot VARCHAR(220) NOT NULL,
  asignado_a_cargo_snapshot VARCHAR(180) NOT NULL,
  motivo TEXT NOT NULL CHECK (length(trim(motivo)) >= 5),
  estado VARCHAR(20) NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA', 'REASIGNADA', 'COMPLETADA', 'REVOCADA')),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_com_asig_entrega
  ON sigd_doc.comunicacion_asignacion_interna (entrega_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_com_asig_usuario_activa
  ON sigd_doc.comunicacion_asignacion_interna (asignado_a_usuario_id, estado, creado_en DESC);

-- 3. Metadatos de verificación para documentos físicos digitalizados (extensión de documento_adjunto)
CREATE TABLE IF NOT EXISTS sigd_doc.documento_digitalizado_meta (
  documento_adjunto_id UUID PRIMARY KEY REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,
  expediente_id UUID NOT NULL REFERENCES sigd_doc.expediente(expediente_id) ON DELETE RESTRICT,
  modalidad_origen VARCHAR(30) NOT NULL DEFAULT 'FISICO_DIGITALIZADO' CHECK (
    modalidad_origen IN ('FISICO_DIGITALIZADO', 'COPIA_DIGITALIZADA', 'ELECTRONICO_SIGD')
  ),
  categoria_fisica VARCHAR(40) NOT NULL DEFAULT 'OTRO' CHECK (
    categoria_fisica IN (
      'REGISTRO_NOTAS',
      'EXAMEN_CORREGIDO',
      'ACTA_ACADEMICA',
      'CERTIFICADO',
      'CONSTANCIA',
      'MEMORANDO',
      'INFORME',
      'DOCUMENTO_FIRMADO_SELLADO',
      'OTRO'
    )
  ),
  procedencia VARCHAR(240) NOT NULL,
  paginas INTEGER NOT NULL DEFAULT 1 CHECK (paginas >= 1),
  incorporado_por_usuario_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  incorporado_por_nombre VARCHAR(220) NOT NULL,
  contiene_firma_manuscrita_fisica BOOLEAN NOT NULL DEFAULT FALSE,
  es_firma_digital_criptografica BOOLEAN NOT NULL DEFAULT FALSE CHECK (
    modalidad_origen = 'ELECTRONICO_SIGD' OR es_firma_digital_criptografica = FALSE
  ),
  es_sustento_obligatorio BOOLEAN NOT NULL DEFAULT FALSE,
  estado_revision VARCHAR(30) NOT NULL DEFAULT 'PENDIENTE_VERIFICACION' CHECK (
    estado_revision IN ('PENDIENTE_VERIFICACION', 'CONFORME', 'OBSERVADO', 'SUBSANADO')
  ),
  revisado_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  revisado_por_nombre VARCHAR(220) NULL,
  revisado_en TIMESTAMPTZ NULL,
  observacion_revision TEXT NULL,
  documento_subsanacion_de_id UUID NULL REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_doc_dig_meta_expediente
  ON sigd_doc.documento_digitalizado_meta (expediente_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_doc_dig_meta_revision
  ON sigd_doc.documento_digitalizado_meta (estado_revision, creado_en DESC);
