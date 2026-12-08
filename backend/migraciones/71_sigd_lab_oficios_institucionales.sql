-- =============================================================================
-- SIGD - Migración M71 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 5B-1: Oficios Institucionales (`OFI` / `OFICIO_A4_V1`)
--
-- REGLAS DE INTEGRIDAD Y AISLAMIENTO:
--   - Exclusiva de `sigd_lab`: aborta inmediatamente en cualquier otra BD.
--   - NO modifica plantillas de memorandos, requerimientos, certificados ni resoluciones.
--   - NO crea áreas ni cargos nuevos en `sigd_org`, ni modifica el TUPA.
--   - NO otorga facultades de firma o emisión oficial ni confirma autoridades reales.
--   - Todos los índices en llaves foráneas se crean explícitamente.
--   - Las restricciones CHECK en documento_interno usan NOT VALID + VALIDATE
--     para evitar bloqueos prolongados.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M71] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Asegurar catálogo `OFI` operativo SOLO en laboratorio (aprobado_oficial = FALSE)
UPDATE sigd_doc.tipo_documento
   SET nombre = 'Oficio Institucional',
       exige_firma = TRUE,
       vigente = TRUE
 WHERE codigo = 'OFI';

UPDATE sigd_doc.configuracion_tipo_documento
   SET estado_implementacion = 'OPERATIVO',
       es_operativo = TRUE,
       plantilla_codigo = 'OFICIO_A4_V1',
       campos_requeridos = '["area_emisora_id", "destinatario", "asunto", "cuerpo"]'::jsonb,
       firma_requerida = TRUE,
       requiere_numeracion = TRUE,
       flujo_aprobacion = 'AUTORIDAD_UNIDAD',
       admite_autonomo = TRUE,
       requiere_expediente = FALSE,
       admite_expediente = TRUE,
       entrega_tipo = 'MIXTA',
       estados_permitidos = '["BORRADOR", "PENDIENTE_REVISION", "PENDIENTE_FIRMA", "FIRMADO", "EMITIDO", "ANULADO"]'::jsonb,
       formato_numeracion = 'OFICIO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
       prefijo_titulo_pdf = 'OFICIO',
       aprobado_oficial = FALSE,
       observaciones = 'Bloque 5B-1 sigd_lab: Oficios institucionales habilitados en laboratorio para preparación, revisión, emisión sintética exclusiva de lab y remisión preparada sin despacho externo real ni firma oficial.',
       actualizado_en = now()
 WHERE codigo = 'OFI';

UPDATE sigd_doc.plantilla_documental
   SET titulo_encabezado = 'OFICIO',
       subtitulo_encabezado = 'SIN VALIDEZ OFICIAL — LABORATORIO',
       esquema_campos = '{
         "laboratorio_solo": true,
         "provisional_bloque5b1": true,
         "formato": "OFICIO_A4_V1",
         "etiqueta_ui": "Oficio Institucional A4 — Provisional Laboratorio (v1)",
         "especialidad": "GENERAL",
         "multipagina": true,
         "admiteTablas": true,
         "admiteListas": true,
         "admiteDestinatarioInternoOExterno": true,
         "admiteAnexos": true,
         "firmaRequerida": true,
         "requiereNumeracion": true,
         "camposRequeridos": ["area_emisora_id", "destinatario", "asunto", "cuerpo"]
       }'::jsonb,
       vigente = TRUE,
       aprobado_oficial = FALSE,
       actualizado_en = now()
 WHERE codigo = 'OFICIO_A4_V1'
   AND version = 1;

-- 2. Ampliar estados permitidos de documento_interno incluyendo PENDIENTE_REVISION
--    manteniendo prohibición estricta de correlativo/número en BORRADOR y PENDIENTE_REVISION.
ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_estado;

ALTER TABLE sigd_doc.documento_interno
  ADD CONSTRAINT chk_doc_interno_estado CHECK (
    estado::text = ANY (ARRAY[
      'BORRADOR'::character varying,
      'PENDIENTE_REVISION'::character varying,
      'PENDIENTE_FIRMA'::character varying,
      'EMITIDO'::character varying,
      'FIRMADO'::character varying,
      'ANULADO'::character varying
    ]::text[])
  ) NOT VALID;

ALTER TABLE sigd_doc.documento_interno
  VALIDATE CONSTRAINT chk_doc_interno_estado;

ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_borrador;

ALTER TABLE sigd_doc.documento_interno
  ADD CONSTRAINT chk_doc_interno_borrador CHECK (
    (
      estado::text IN ('BORRADOR'::text, 'PENDIENTE_REVISION'::text)
      AND numero_documento IS NULL
      AND numero_correlativo IS NULL
      AND emitido_en IS NULL
      AND emitido_por IS NULL
    )
    OR (
      estado::text = ANY (ARRAY['PENDIENTE_FIRMA'::character varying, 'FIRMADO'::character varying]::text[])
      AND numero_documento IS NOT NULL
      AND numero_correlativo > 0
      AND anio_fiscal IS NOT NULL
      AND sigla_emisor IS NOT NULL
    )
    OR (
      estado::text = 'EMITIDO'::text
      AND (numero_correlativo IS NULL OR numero_correlativo > 0)
    )
    OR (
      estado::text = 'ANULADO'::text
      AND motivo_anulacion IS NOT NULL
      AND anulado_en IS NOT NULL
      AND anulado_por IS NOT NULL
    )
  ) NOT VALID;

ALTER TABLE sigd_doc.documento_interno
  VALIDATE CONSTRAINT chk_doc_interno_borrador;

-- Índice único de correlativo por unidad, año y tipo (cuando está numerado)
CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_interno_numeracion_unidad
  ON sigd_doc.documento_interno (tipo_documental_id, anio_fiscal, area_emisora_id, numero_correlativo)
  WHERE numero_correlativo IS NOT NULL;

-- 3. Siglas documentales provisionales de laboratorio (aprobado_oficial = FALSE) para unidades operativas faltantes
INSERT INTO sigd_doc.sigla_documental_area (
  area_id,
  sigla_documental,
  aprobado_oficial,
  observaciones
)
SELECT a.area_id, v.sigla, FALSE, v.obs
  FROM (VALUES
    ('SEC_ACAD',   'SEC-ACAD',   'Sigla provisional Bloque 5B-1 sigd_lab; pendiente de aprobación institucional oficial.'),
    ('COORD_PAGR', 'COORD-PAGR', 'Sigla provisional Bloque 5B-1 sigd_lab; pendiente de aprobación institucional oficial.'),
    ('COORD_MFOR', 'COORD-MFOR', 'Sigla provisional Bloque 5B-1 sigd_lab; pendiente de aprobación institucional oficial.'),
    ('MP',         'MP',         'Sigla provisional Bloque 5B-1 sigd_lab; pendiente de aprobación institucional oficial.'),
    ('TES',        'TES',        'Sigla provisional Bloque 5B-1 sigd_lab; pendiente de aprobación institucional oficial.')
  ) AS v(area_cod, sigla, obs)
  JOIN sigd_org.area a ON a.codigo = v.area_cod
ON CONFLICT (area_id) DO NOTHING;

-- 4. Políticas documentales de unidad para `OFI` en `sigd_lab`
--    Permite redactar/revisar en unidades operativas (NO todo se asigna a DIR).
--    Emisión sintética restringida estrictamente a unidades/roles con autoridad explícita (DIR / SDA DIRECTOR).
--    La firma/emisión OFICIAL sigue bloqueada mientras aprobado_oficial = FALSE.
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
  'a373f0c7-8d3e-4328-aec1-78409b53915d'::uuid,
  pol.accion,
  pol.roles_json::jsonb,
  pol.req_firma,
  'PROPIA',
  FALSE,
  TRUE,
  pol.obs
FROM (VALUES
  ('DIR',        'REDACTAR',       '["DIRECTOR", "SECRETARIO"]',                               FALSE, 'Bloque 5B-1 lab: DIR redacta borradores OFI.'),
  ('DIR',        'REVISAR',        '["DIRECTOR", "SECRETARIO"]',                               FALSE, 'Bloque 5B-1 lab: DIR revisa borradores OFI.'),
  ('DIR',        'PREPARAR_FIRMA', '["DIRECTOR"]',                                             TRUE,  'Bloque 5B-1 lab: Solo Director DIR prepara firma/emisión sintética lab OFI; firma oficial bloqueada.'),
  ('DIR',        'EMITIR',         '["DIRECTOR"]',                                             TRUE,  'Bloque 5B-1 lab: Solo Director DIR ejecuta emisión sintética lab OFI; emisión oficial bloqueada.'),
  ('SDA',        'REDACTAR',       '["DIRECTOR", "SUBDIRECTOR", "SECRETARIO", "ESPECIALISTA"]', FALSE, 'Bloque 5B-1 lab: SDA redacta borradores OFI.'),
  ('SDA',        'REVISAR',        '["DIRECTOR", "SUBDIRECTOR", "SECRETARIO", "ESPECIALISTA"]', FALSE, 'Bloque 5B-1 lab: SDA revisa borradores OFI.'),
  ('SDA',        'PREPARAR_FIRMA', '["DIRECTOR"]',                                             TRUE,  'Bloque 5B-1 lab: Subdirección SDA prepara emisión sintética lab OFI (especialista excluido).'),
  ('SDA',        'EMITIR',         '["DIRECTOR"]',                                             TRUE,  'Bloque 5B-1 lab: Subdirección SDA ejecuta emisión sintética lab OFI (especialista excluido).'),
  ('SEC_ACAD',   'REDACTAR',       '["SECRETARIO", "DIRECTOR"]',                               FALSE, 'Bloque 5B-1 lab: SEC_ACAD redacta borradores OFI.'),
  ('SEC_ACAD',   'REVISAR',        '["SECRETARIO", "DIRECTOR"]',                               FALSE, 'Bloque 5B-1 lab: SEC_ACAD revisa borradores OFI; emisión pendiente de autoridad confirmada.'),
  ('SEC_ACAD',   'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-1 lab: Autoridad de emisión OFI aún no confirmada para SEC_ACAD.'),
  ('SEC_ACAD',   'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI bloqueada en SEC_ACAD hasta confirmación institucional.'),
  ('COORD_DSI',  'REDACTAR',       '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: COORD_DSI redacta borradores OFI.'),
  ('COORD_DSI',  'REVISAR',        '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: COORD_DSI revisa borradores OFI.'),
  ('COORD_DSI',  'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI pendiente de autoridad confirmada para COORD_DSI.'),
  ('COORD_DSI',  'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI bloqueada en COORD_DSI hasta confirmación institucional.'),
  ('COORD_PAGR', 'REDACTAR',       '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: COORD_PAGR redacta borradores OFI.'),
  ('COORD_PAGR', 'REVISAR',        '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: COORD_PAGR revisa borradores OFI.'),
  ('COORD_PAGR', 'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI pendiente de autoridad confirmada para COORD_PAGR.'),
  ('COORD_PAGR', 'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI bloqueada en COORD_PAGR hasta confirmación institucional.'),
  ('COORD_MFOR', 'REDACTAR',       '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: COORD_MFOR redacta borradores OFI.'),
  ('COORD_MFOR', 'REVISAR',        '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: COORD_MFOR revisa borradores OFI.'),
  ('COORD_MFOR', 'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI pendiente de autoridad confirmada para COORD_MFOR.'),
  ('COORD_MFOR', 'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI bloqueada en COORD_MFOR hasta confirmación institucional.'),
  ('CI',         'REDACTAR',       '["SECRETARIO", "ESPECIALISTA", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: CI redacta borradores OFI.'),
  ('CI',         'REVISAR',        '["SECRETARIO", "ESPECIALISTA", "DIRECTOR"]',               FALSE, 'Bloque 5B-1 lab: CI revisa borradores OFI.'),
  ('CI',         'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI pendiente de autoridad confirmada para CI.'),
  ('CI',         'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-1 lab: Emisión OFI bloqueada en CI hasta confirmación institucional.')
) AS pol(area_cod, accion, roles_json, req_firma, obs)
JOIN sigd_org.area a ON a.codigo = pol.area_cod
ON CONFLICT (area_id, tipo_documental_id, accion) DO UPDATE
  SET roles_permitidos = EXCLUDED.roles_permitidos,
      requiere_autoridad_firma = EXCLUDED.requiere_autoridad_firma,
      aprobado_oficial = FALSE,
      vigente = TRUE,
      observaciones = EXCLUDED.observaciones,
      actualizado_en = now();

-- 5. Tabla extendida para metadatos propios de Oficios Institucionales
CREATE TABLE IF NOT EXISTS sigd_doc.oficio_institucional_detalle (
  documento_interno_id         UUID PRIMARY KEY REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE CASCADE,
  codigo_trazabilidad          VARCHAR(48) NOT NULL UNIQUE,
  tipo_destinatario            VARCHAR(20) NOT NULL DEFAULT 'EXTERNO',
  destinatario_entidad         VARCHAR(250) NULL,
  destinatario_cargo           VARCHAR(180) NULL,
  destinatario_nombre          VARCHAR(180) NULL,
  destinatario_direccion       VARCHAR(250) NULL,
  anexos                       JSONB NOT NULL DEFAULT '[]'::jsonb,
  referencias_documentales     JSONB NOT NULL DEFAULT '[]'::jsonb,
  fecha_documento              DATE NOT NULL DEFAULT CURRENT_DATE,
  version_documental           INTEGER NOT NULL DEFAULT 1,
  es_solo_laboratorio          BOOLEAN NOT NULL DEFAULT TRUE,
  emision_sintetica_lab        BOOLEAN NOT NULL DEFAULT FALSE,
  autoridad_confirmada_oficial BOOLEAN NOT NULL DEFAULT FALSE,
  estado_remision              VARCHAR(40) NOT NULL DEFAULT 'NO_PREPARADA',
  canal_remision_previsto      VARCHAR(60) NULL,
  observacion_remision         TEXT NULL,
  remision_preparada_por       UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  remision_preparada_en        TIMESTAMPTZ NULL,
  revisado_por                 UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  revisado_en                  TIMESTAMPTZ NULL,
  observacion_revision         TEXT NULL,
  creado_en                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_ofi_tipo_destinatario CHECK (tipo_destinatario IN ('INTERNO', 'EXTERNO')),
  CONSTRAINT chk_ofi_estado_remision CHECK (estado_remision IN ('NO_PREPARADA', 'PREPARADA_INTERNA', 'PREPARADA_EXTERNA')),
  CONSTRAINT chk_ofi_anexos_array CHECK (jsonb_typeof(anexos) = 'array'),
  CONSTRAINT chk_ofi_refs_array CHECK (jsonb_typeof(referencias_documentales) = 'array'),
  CONSTRAINT chk_ofi_version_pos CHECK (version_documental >= 1)
);

CREATE INDEX IF NOT EXISTS idx_ofi_det_tipo_dest
  ON sigd_doc.oficio_institucional_detalle (tipo_destinatario, estado_remision);

CREATE INDEX IF NOT EXISTS idx_ofi_det_remision_por
  ON sigd_doc.oficio_institucional_detalle (remision_preparada_por)
  WHERE remision_preparada_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ofi_det_revisado_por
  ON sigd_doc.oficio_institucional_detalle (revisado_por)
  WHERE revisado_por IS NOT NULL;

-- 6. Historial versionado e inmutable de oficios institucionales
CREATE TABLE IF NOT EXISTS sigd_doc.oficio_institucional_historial (
  historial_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id  UUID NOT NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE CASCADE,
  version_documental    INTEGER NOT NULL,
  tipo_evento           VARCHAR(60) NOT NULL,
  estado_anterior       VARCHAR(40) NULL,
  estado_posterior      VARCHAR(40) NOT NULL,
  actor_usuario_id      UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  area_actor_id         UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  sha256_pdf            CHAR(64) NULL,
  snapshot_datos        JSONB NOT NULL DEFAULT '{}'::jsonb,
  detalle               TEXT NULL,
  creado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_ofi_hist_sha CHECK (sha256_pdf IS NULL OR sha256_pdf ~ '^[0-9a-fA-F]{64}$'::text)
);

CREATE INDEX IF NOT EXISTS idx_ofi_hist_doc
  ON sigd_doc.oficio_institucional_historial (documento_interno_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_ofi_hist_actor
  ON sigd_doc.oficio_institucional_historial (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ofi_hist_area
  ON sigd_doc.oficio_institucional_historial (area_actor_id)
  WHERE area_actor_id IS NOT NULL;
