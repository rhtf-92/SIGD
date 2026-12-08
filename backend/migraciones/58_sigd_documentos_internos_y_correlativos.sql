-- =============================================================================
-- Migración 58: Base de Emisión Documental Institucional (Memorandos Internos)
-- Proyecto: Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- Rama de Trabajo: B_GERIC
-- =============================================================================
-- INTENCIÓN TÉCNICA (IDD):
-- Proporcionar la infraestructura relacional de datos para la emisión, numeración
-- atómica y ciclo de vida de documentos internos formales del IESTP Suiza,
-- iniciando con memorandos (MEM), sin alterar la tabla de resoluciones, sin crear
-- sistemas paralelos y garantizando cero colisiones de numeración por concurrencia.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Reconocimiento de 'MEM' como tipo documental institucional
-- -----------------------------------------------------------------------------
INSERT INTO sigd_doc.tipo_documento (
  tipo_documental_id,
  codigo,
  nombre,
  extension,
  mime_type,
  tamano_maximo_mb,
  exige_firma,
  vigente
) VALUES (
  'a373f0c7-8d3e-4328-aec1-78409b539158',
  'MEM',
  'Memorando Institucional',
  'pdf',
  'application/pdf',
  25,
  true,
  true
)
ON CONFLICT (codigo) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  extension = EXCLUDED.extension,
  mime_type = EXCLUDED.mime_type,
  tamano_maximo_mb = EXCLUDED.tamano_maximo_mb,
  exige_firma = EXCLUDED.exige_firma,
  vigente = true;

-- -----------------------------------------------------------------------------
-- 2. Tabla de Siglas Documentales de Áreas (Desacopladas del Organigrama)
-- -----------------------------------------------------------------------------
-- Desacopla las siglas documentales de emisión de los códigos estructurales
-- del organigrama (OrganiCore) sin mutar masivamente la tabla sigd_org.area.
CREATE TABLE IF NOT EXISTS sigd_doc.sigla_documental_area (
  area_id            UUID NOT NULL,
  sigla_documental   VARCHAR(20) NOT NULL,
  aprobado_oficial   BOOLEAN NOT NULL DEFAULT false,
  observaciones      TEXT,
  creado_en          TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_sigla_documental_area PRIMARY KEY (area_id),
  CONSTRAINT fk_sigla_doc_area FOREIGN KEY (area_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT uq_sigla_documental_codigo UNIQUE (sigla_documental)
);

CREATE INDEX IF NOT EXISTS idx_sigla_doc_area_sigla
  ON sigd_doc.sigla_documental_area(sigla_documental);

-- Registro de áreas del piloto inicial estrictamente como propuesta técnica (aprobado_oficial = false)
INSERT INTO sigd_doc.sigla_documental_area (area_id, sigla_documental, aprobado_oficial, observaciones)
VALUES 
  ('a0000000-0000-0000-0000-000000000001', 'SDA', false, 'Propuesta técnica piloto — Subdirección Académica'),
  ('a0000000-0000-0000-0000-000000000013', 'CI',  false, 'Propuesta técnica piloto — Centro de Idiomas'),
  ('a0000000-0000-0000-0000-000000000002', 'DIR', false, 'Propuesta técnica piloto — Dirección General')
ON CONFLICT (area_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Tabla de Control de Secuencias Documentales por Unidad y Año
-- -----------------------------------------------------------------------------
-- Gobierna correlativos independientes por (tipo_documental_id, anio_fiscal, area_id).
CREATE TABLE IF NOT EXISTS sigd_doc.secuencia_documental_unidad (
  tipo_documental_id UUID NOT NULL,
  anio_fiscal        SMALLINT NOT NULL,
  area_id            UUID NOT NULL,
  ultimo_correlativo INTEGER NOT NULL DEFAULT 0,
  actualizado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pk_secuencia_documental_unidad PRIMARY KEY (tipo_documental_id, anio_fiscal, area_id),
  CONSTRAINT fk_secuencia_doc_tipo FOREIGN KEY (tipo_documental_id)
    REFERENCES sigd_doc.tipo_documento(tipo_documental_id) ON DELETE RESTRICT,
  CONSTRAINT fk_secuencia_doc_area FOREIGN KEY (area_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT chk_secuencia_correlativo_positivo CHECK (ultimo_correlativo >= 0),
  CONSTRAINT chk_secuencia_anio_valido CHECK (anio_fiscal >= 2026 AND anio_fiscal <= 2100)
);

CREATE INDEX IF NOT EXISTS idx_secuencia_doc_area
  ON sigd_doc.secuencia_documental_unidad(area_id);

CREATE INDEX IF NOT EXISTS idx_secuencia_doc_tipo
  ON sigd_doc.secuencia_documental_unidad(tipo_documental_id);

-- -----------------------------------------------------------------------------
-- 4. Función Atómica de Asignación de Correlativo (Blindada)
-- -----------------------------------------------------------------------------
-- Diseñada para evitar condiciones de carrera mediante bloqueo pesimista de fila.
-- Incluye search_path seguro, validación de existencia de claves y revocación de PUBLIC.
CREATE OR REPLACE FUNCTION sigd_doc.fn_asignar_siguiente_correlativo_documental(
  p_tipo_documental_id UUID,
  p_anio_fiscal SMALLINT,
  p_area_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, sigd_doc, pg_temp
AS $$
DECLARE
  v_correlativo INTEGER;
  v_tipo_valido BOOLEAN;
  v_area_valida BOOLEAN;
BEGIN
  -- A. Validar rango normativo del año fiscal
  IF p_anio_fiscal < 2026 OR p_anio_fiscal > 2100 THEN
    RAISE EXCEPTION 'AÑO_FISCAL_INVALIDO: % debe estar comprendido entre 2026 y 2100', p_anio_fiscal;
  END IF;

  -- B. Validar existencia y vigencia del tipo documental
  SELECT vigente INTO v_tipo_valido
    FROM sigd_doc.tipo_documento
   WHERE tipo_documental_id = p_tipo_documental_id;

  IF v_tipo_valido IS NULL OR v_tipo_valido = false THEN
    RAISE EXCEPTION 'TIPO_DOCUMENTAL_INVALIDO_O_INACTIVO: ID % no existe o no está vigente', p_tipo_documental_id;
  END IF;

  -- C. Validar existencia y vigencia del área emisora
  SELECT vigente INTO v_area_valida
    FROM sigd_org.area
   WHERE area_id = p_area_id;

  IF v_area_valida IS NULL OR v_area_valida = false THEN
    RAISE EXCEPTION 'AREA_EMISORA_INVALIDA_O_INACTIVA: ID % no existe o no está vigente', p_area_id;
  END IF;

  -- 1. Insertar fila inicial de secuencia si no existe para la serie (idempotente)
  INSERT INTO sigd_doc.secuencia_documental_unidad (
    tipo_documental_id,
    anio_fiscal,
    area_id,
    ultimo_correlativo
  ) VALUES (
    p_tipo_documental_id,
    p_anio_fiscal,
    p_area_id,
    0
  )
  ON CONFLICT (tipo_documental_id, anio_fiscal, area_id) DO NOTHING;

  -- 2. Incrementar con bloqueo exclusivo de fila (FOR UPDATE implícito en UPDATE)
  UPDATE sigd_doc.secuencia_documental_unidad
     SET ultimo_correlativo = ultimo_correlativo + 1,
         actualizado_en = now()
   WHERE tipo_documental_id = p_tipo_documental_id
     AND anio_fiscal = p_anio_fiscal
     AND area_id = p_area_id
  RETURNING ultimo_correlativo INTO v_correlativo;

  RETURN v_correlativo;
END;
$$;

-- Restricción de privilegios: Revocar ejecución pública para impedir numeración arbitraria
REVOKE ALL ON FUNCTION sigd_doc.fn_asignar_siguiente_correlativo_documental(UUID, SMALLINT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sigd_doc.fn_asignar_siguiente_correlativo_documental(UUID, SMALLINT, UUID) TO CURRENT_USER;

-- -----------------------------------------------------------------------------
-- 5. Tabla de Gestión de Documentos Internos Institucionales
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_doc.documento_interno (
  documento_interno_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo_documental_id   UUID NOT NULL,
  area_emisora_id      UUID NOT NULL,
  area_destinataria_id UUID NOT NULL,
  expediente_id        UUID,
  asunto               VARCHAR(500) NOT NULL,
  referencia           VARCHAR(255),
  creado_por           UUID NOT NULL,
  emitido_por          UUID,
  estado               VARCHAR(30) NOT NULL DEFAULT 'BORRADOR',
  creado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  emitido_en           TIMESTAMPTZ,
  firmado_en           TIMESTAMPTZ,
  documento_adjunto_id UUID,
  anio_fiscal          SMALLINT,
  numero_correlativo   INTEGER,
  sigla_emisor         VARCHAR(20),
  numero_documento     VARCHAR(80),
  motivo_anulacion     TEXT,
  anulado_por          UUID,
  anulado_en           TIMESTAMPTZ,
  clave_idempotencia   VARCHAR(100),
  sha256_preliminar    CHAR(64),
  sha256_firmado       CHAR(64),
  cvd                  VARCHAR(40),

  CONSTRAINT fk_doc_interno_tipo FOREIGN KEY (tipo_documental_id)
    REFERENCES sigd_doc.tipo_documento(tipo_documental_id) ON DELETE RESTRICT,
  CONSTRAINT fk_doc_interno_area_emisora FOREIGN KEY (area_emisora_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT fk_doc_interno_area_destinataria FOREIGN KEY (area_destinataria_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT fk_doc_interno_expediente FOREIGN KEY (expediente_id)
    REFERENCES sigd_tra.expediente(expediente_id) ON DELETE SET NULL,
  CONSTRAINT fk_doc_interno_creado_por FOREIGN KEY (creado_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_doc_interno_emitido_por FOREIGN KEY (emitido_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_doc_interno_anulado_por FOREIGN KEY (anulado_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_doc_interno_adjunto FOREIGN KEY (documento_adjunto_id)
    REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,

  CONSTRAINT chk_doc_interno_estado CHECK (
    estado IN ('BORRADOR', 'PENDIENTE_FIRMA', 'EMITIDO', 'FIRMADO', 'ANULADO')
  ),
  CONSTRAINT chk_doc_interno_borrador CHECK (
    (estado = 'BORRADOR' AND numero_documento IS NULL AND numero_correlativo IS NULL AND emitido_en IS NULL AND emitido_por IS NULL)
    OR
    (estado IN ('PENDIENTE_FIRMA', 'EMITIDO', 'FIRMADO') AND numero_documento IS NOT NULL AND numero_correlativo > 0 AND anio_fiscal IS NOT NULL AND sigla_emisor IS NOT NULL)
    OR
    (estado = 'ANULADO' AND motivo_anulacion IS NOT NULL AND anulado_en IS NOT NULL AND anulado_por IS NOT NULL)
  ),
  CONSTRAINT chk_doc_interno_anulacion CHECK (
    estado <> 'ANULADO' OR (motivo_anulacion IS NOT NULL AND anulado_en IS NOT NULL AND anulado_por IS NOT NULL)
  ),
  CONSTRAINT chk_doc_interno_hash_sha256 CHECK (
    (sha256_preliminar IS NULL OR sha256_preliminar ~ '^[0-9a-fA-F]{64}$')
    AND
    (sha256_firmado IS NULL OR sha256_firmado ~ '^[0-9a-fA-F]{64}$')
  )
);

-- Índices B-tree en todas las llaves foráneas para evitar bloqueos
CREATE INDEX IF NOT EXISTS idx_doc_interno_tipo_documental
  ON sigd_doc.documento_interno(tipo_documental_id);

CREATE INDEX IF NOT EXISTS idx_doc_interno_area_emisora
  ON sigd_doc.documento_interno(area_emisora_id);

CREATE INDEX IF NOT EXISTS idx_doc_interno_area_destinataria
  ON sigd_doc.documento_interno(area_destinataria_id);

CREATE INDEX IF NOT EXISTS idx_doc_interno_expediente
  ON sigd_doc.documento_interno(expediente_id) WHERE expediente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doc_interno_creado_por
  ON sigd_doc.documento_interno(creado_por);

CREATE INDEX IF NOT EXISTS idx_doc_interno_emitido_por
  ON sigd_doc.documento_interno(emitido_por) WHERE emitido_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doc_interno_anulado_por
  ON sigd_doc.documento_interno(anulado_por) WHERE anulado_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doc_interno_adjunto
  ON sigd_doc.documento_interno(documento_adjunto_id) WHERE documento_adjunto_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doc_interno_estado
  ON sigd_doc.documento_interno(estado);

CREATE INDEX IF NOT EXISTS idx_doc_interno_cvd
  ON sigd_doc.documento_interno(cvd) WHERE cvd IS NOT NULL;

-- Índices únicos parciales (Idempotencia y Unicidad de Número)
CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_interno_numero_oficial
  ON sigd_doc.documento_interno(numero_documento) WHERE numero_documento IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_interno_serie_correlativo
  ON sigd_doc.documento_interno(tipo_documental_id, anio_fiscal, area_emisora_id, numero_correlativo)
  WHERE numero_correlativo IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_interno_idempotencia
  ON sigd_doc.documento_interno(clave_idempotencia) WHERE clave_idempotencia IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 6. Concesión de privilegios mínimos al rol institucional de aplicación (sigd_app)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT USAGE ON SCHEMA sigd_doc TO sigd_app;
    GRANT EXECUTE ON FUNCTION sigd_doc.fn_asignar_siguiente_correlativo_documental(UUID, SMALLINT, UUID) TO sigd_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE sigd_doc.documento_interno TO sigd_app;
    GRANT SELECT ON TABLE sigd_doc.sigla_documental_area TO sigd_app;
    GRANT SELECT ON TABLE sigd_doc.secuencia_documental_unidad TO sigd_app;
  END IF;
END $$;

COMMIT;
