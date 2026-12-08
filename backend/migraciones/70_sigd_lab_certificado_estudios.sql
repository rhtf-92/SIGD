-- =============================================================================
-- SIGD - Migración M70 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 5A: Certificado de Estudios (TUPA `p4-fila-06`) e Integración
-- Documental Académica sin datos reales inventados ni firma oficial falsa.
--
-- REGLAS DE INTEGRIDAD:
--   - Exclusiva de `sigd_lab`: aborta inmediatamente en cualquier otra BD.
--   - NO modifica plantillas de memorandos ni resoluciones existentes.
--   - NO crea áreas ni cargos nuevos en `sigd_org`, ni modifica el TUPA.
--   - NO otorga permisos de firma ni emisión oficial sobre certificados.
--   - Todas las tablas y columnas nuevas incluyen índices en sus llaves foráneas.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M70] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Tipo documental provisional de laboratorio: CERT_ESTUDIOS + plantilla A4 V1 (NO oficial)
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
  'c5a740e1-912b-4d4a-9e81-51a0c4b5a001'::uuid,
  'CERT_ESTUDIOS',
  'Certificado de Estudios Superiores [Provisional Lab]',
  'pdf',
  'application/pdf',
  25,
  TRUE,
  TRUE
)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      exige_firma = TRUE,
      vigente = TRUE;

INSERT INTO sigd_doc.configuracion_tipo_documento (
  tipo_documental_id,
  codigo,
  estado_implementacion,
  es_operativo,
  plantilla_codigo,
  campos_requeridos,
  firma_requerida,
  requiere_numeracion,
  flujo_aprobacion,
  admite_autonomo,
  requiere_expediente,
  admite_expediente,
  entrega_tipo,
  estados_permitidos,
  formato_numeracion,
  prefijo_titulo_pdf,
  aprobado_oficial,
  observaciones
) VALUES (
  'c5a740e1-912b-4d4a-9e81-51a0c4b5a001'::uuid,
  'CERT_ESTUDIOS',
  'OPERATIVO',
  TRUE,
  'CERTIFICADO_ESTUDIOS_A4_V1',
  '["expediente_id", "area_emisora_id", "datos_estudiante", "programa_estudios"]'::jsonb,
  TRUE,
  TRUE,
  'FIRMA_DIRECTIVA',
  FALSE,
  TRUE,
  TRUE,
  'EXTERNA',
  '["BORRADOR", "ANULADO"]'::jsonb,
  'CERT-EST N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
  'CERTIFICADO DE ESTUDIOS SUPERIORES [PROVISIONAL LAB]',
  FALSE,
  'Configuración provisional Bloque 5A exclusiva sigd_lab para p4-fila-06. Formato oficial, datos académicos y firma institucional pendientes de homologación.'
)
ON CONFLICT (codigo) DO UPDATE
  SET estado_implementacion = 'OPERATIVO',
      es_operativo = TRUE,
      plantilla_codigo = 'CERTIFICADO_ESTUDIOS_A4_V1',
      firma_requerida = TRUE,
      requiere_expediente = TRUE,
      admite_expediente = TRUE,
      aprobado_oficial = FALSE,
      observaciones = EXCLUDED.observaciones;

INSERT INTO sigd_doc.plantilla_documental (
  plantilla_id,
  codigo,
  version,
  tipo_documental_id,
  titulo_encabezado,
  subtitulo_encabezado,
  esquema_campos,
  vigente,
  aprobado_oficial
) VALUES (
  'd5a740e1-912b-4d4a-9e81-51a0c4b5a002'::uuid,
  'CERTIFICADO_ESTUDIOS_A4_V1',
  1,
  'c5a740e1-912b-4d4a-9e81-51a0c4b5a001'::uuid,
  'CERTIFICADO DE ESTUDIOS SUPERIORES',
  'SIN VALIDEZ OFICIAL — LABORATORIO [SIGD_LAB — BORRADOR PROVISIONAL]',
  '{"laboratorio_solo": true, "provisional_bloque5a": true, "tupa_codigo": "p4-fila-06", "firmaRequerida": true, "requiereNumeracion": true, "campos_academicos_pendientes": ["periodo_academico", "semestres_y_unidades_didacticas", "calificaciones", "creditos_aprobados", "codigo_estudiante_registra"]}'::jsonb,
  TRUE,
  FALSE
)
ON CONFLICT (codigo, version) DO UPDATE
  SET subtitulo_encabezado = EXCLUDED.subtitulo_encabezado,
      esquema_campos = EXCLUDED.esquema_campos,
      vigente = TRUE,
      aprobado_oficial = FALSE;

-- Política documental para SEC_ACAD: ÚNICAMENTE REDACTAR borradores provisionales sobre CERT_ESTUDIOS.
-- PROHIBIDO conceder EMITIR, PREPARAR_FIRMA o FIRMAR hasta confirmación institucional.
INSERT INTO sigd_doc.politica_documental_unidad (
  area_id,
  aplica_subarbol,
  tipo_documental_id,
  accion,
  roles_permitidos,
  requiere_autoridad_firma,
  alcance,
  aprobado_oficial,
  vigente,
  observaciones
)
SELECT
  a.area_id,
  FALSE,
  'c5a740e1-912b-4d4a-9e81-51a0c4b5a001'::uuid,
  'REDACTAR',
  '["SECRETARIO", "DIRECTOR"]'::jsonb,
  FALSE,
  'PROPIA',
  FALSE,
  TRUE,
  'Bloque 5A sigd_lab: SEC_ACAD puede preparar borradores provisionales de Certificado de Estudios sin facultad de emisión oficial ni firma.'
FROM sigd_org.area a
WHERE a.codigo = 'SEC_ACAD'
ON CONFLICT (area_id, tipo_documental_id, accion) DO NOTHING;

-- 2. Entidad de preparación de Certificado de Estudios vinculada a DocuCore y TramiCore
CREATE TABLE IF NOT EXISTS sigd_doc.certificado_estudios_borrador (
  certificado_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expediente_id              UUID NOT NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  documento_interno_id       UUID NOT NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  area_emisora_id            UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  creado_por                 UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  actualizado_por            UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  programa_estudio_id        UUID NULL REFERENCES sigd_org.programa_estudio(programa_id) ON DELETE RESTRICT,
  estado_documental          VARCHAR(50) NOT NULL DEFAULT 'BORRADOR',
  fuente_datos_academicos    VARCHAR(40) NOT NULL DEFAULT 'NO_INTEGRADO',
  es_demo_sintetica          BOOLEAN NOT NULL DEFAULT FALSE,
  es_solo_laboratorio        BOOLEAN NOT NULL DEFAULT TRUE,
  formato_aprobado_oficial   BOOLEAN NOT NULL DEFAULT FALSE,
  firma_habilitada_oficial   BOOLEAN NOT NULL DEFAULT FALSE,
  datos_estudiante           JSONB NOT NULL DEFAULT '{}'::jsonb,
  datos_academicos           JSONB NOT NULL DEFAULT '{}'::jsonb,
  datos_faltantes            JSONB NOT NULL DEFAULT '[]'::jsonb,
  codigo_verificacion        VARCHAR(48) NOT NULL UNIQUE,
  version_documental         INTEGER NOT NULL DEFAULT 1,
  sha256_ultimo_pdf          CHAR(64) NULL,
  s3_key_ultimo_pdf          VARCHAR(300) NULL,
  observacion_revision       TEXT NULL,
  creado_en                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_cert_est_estado CHECK (estado_documental::text = ANY (ARRAY[
    'BORRADOR',
    'PENDIENTE_VALIDACION_INSTITUCIONAL',
    'REVISION_ACADEMICA_PENDIENTE',
    'ANULADO'
  ]::text[])),
  CONSTRAINT chk_cert_est_fuente CHECK (fuente_datos_academicos::text = ANY (ARRAY[
    'NO_INTEGRADO',
    'DEMO_SINTETICA_LAB',
    'SISTEMA_ACADEMICO_VERIFICADO'
  ]::text[])),
  CONSTRAINT chk_cert_est_sha CHECK (sha256_ultimo_pdf IS NULL OR sha256_ultimo_pdf ~ '^[0-9a-fA-F]{64}$'::text)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cert_est_exp_activo
  ON sigd_doc.certificado_estudios_borrador (expediente_id)
  WHERE estado_documental <> 'ANULADO';

CREATE INDEX IF NOT EXISTS idx_cert_est_exp
  ON sigd_doc.certificado_estudios_borrador (expediente_id);

CREATE INDEX IF NOT EXISTS idx_cert_est_doc
  ON sigd_doc.certificado_estudios_borrador (documento_interno_id);

CREATE INDEX IF NOT EXISTS idx_cert_est_area
  ON sigd_doc.certificado_estudios_borrador (area_emisora_id);

CREATE INDEX IF NOT EXISTS idx_cert_est_creado
  ON sigd_doc.certificado_estudios_borrador (creado_por);

CREATE INDEX IF NOT EXISTS idx_cert_est_act
  ON sigd_doc.certificado_estudios_borrador (actualizado_por)
  WHERE actualizado_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cert_est_prog
  ON sigd_doc.certificado_estudios_borrador (programa_estudio_id)
  WHERE programa_estudio_id IS NOT NULL;

-- 3. Historial versionado e inmutable de preparación y verificabilidad de certificados
CREATE TABLE IF NOT EXISTS sigd_doc.certificado_estudios_historial (
  historial_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  certificado_id      UUID NOT NULL REFERENCES sigd_doc.certificado_estudios_borrador(certificado_id) ON DELETE CASCADE,
  version_documental  INTEGER NOT NULL,
  tipo_evento         VARCHAR(60) NOT NULL,
  estado_anterior     VARCHAR(50) NULL,
  estado_posterior    VARCHAR(50) NOT NULL,
  actor_usuario_id    UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  sha256_pdf          CHAR(64) NULL,
  metadatos           JSONB NOT NULL DEFAULT '{}'::jsonb,
  creado_en           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cert_est_hist_cert
  ON sigd_doc.certificado_estudios_historial (certificado_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_cert_est_hist_actor
  ON sigd_doc.certificado_estudios_historial (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;
