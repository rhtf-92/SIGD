-- =============================================================================
-- SIGD - Migración M68 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 4A: Requerimientos Internos de Bienes y Servicios (Piloto COORD_DSI)
--
-- REGLAS DE INTEGRIDAD:
--   - Exclusiva de `sigd_lab`: aborta si se intenta ejecutar en otra BD.
--   - Reutiliza DocuCore (`tipo_documento`, `configuracion_tipo_documento`,
--     `plantilla_documental`, `documento_interno`, `secuencia_documental_unidad`)
--     y OrganiCore (`sigd_org.area`, `sigd_auth.cuenta_usuario`).
--   - NO crea áreas oficiales inexistentes (Abastecimiento, Almacén, Unidad
--     Administrativa) ni asigna firmas ni cargos ficticios.
--   - Marca formatos, siglas y configuraciones nuevas con `aprobado_oficial = FALSE`
--     y etapas dependientes de autoridad no confirmada como
--     `PENDIENTE_CONFIGURACION_INSTITUCIONAL`.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M68] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Permitir documento_interno sin área destinataria definitiva cuando la unidad
--    competente (Abastecimiento / Unidad Administrativa) aún no existe en organigrama.
--    Operación únicamente de metadatos en PostgreSQL (sin table lock prolongado).
ALTER TABLE sigd_doc.documento_interno
  ALTER COLUMN area_destinataria_id DROP NOT NULL;

-- 2. Tipo documental provisional de laboratorio: REQ_INT + plantilla A4 V1 (NO oficial)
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
  'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid,
  'REQ_INT',
  'Requerimiento Interno de Bienes y Servicios [Provisional Lab]',
  'pdf',
  'application/pdf',
  25,
  FALSE,
  TRUE
)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      exige_firma = FALSE,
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
  'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid,
  'REQ_INT',
  'OPERATIVO',
  TRUE,
  'REQUERIMIENTO_INTERNO_A4_V1',
  '["area_solicitante_id", "asunto", "justificacion", "items"]'::jsonb,
  FALSE,
  TRUE,
  'AUTORIDAD_UNIDAD',
  TRUE,
  FALSE,
  FALSE,
  'INTERNA',
  '["BORRADOR", "EMITIDO", "ANULADO"]'::jsonb,
  'REQ-INT N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
  'REQUERIMIENTO INTERNO [PROVISIONAL LAB]',
  FALSE,
  'Configuración provisional Bloque 4A en sigd_lab; pendiente de homologación institucional.'
)
ON CONFLICT (codigo) DO UPDATE
  SET estado_implementacion = 'OPERATIVO',
      es_operativo = TRUE,
      plantilla_codigo = 'REQUERIMIENTO_INTERNO_A4_V1',
      firma_requerida = FALSE,
      requiere_numeracion = TRUE,
      aprobado_oficial = FALSE;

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
  'b473f0c7-8d3e-4328-aec1-78409b539162'::uuid,
  'REQUERIMIENTO_INTERNO_A4_V1',
  1,
  'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid,
  'REQUERIMIENTO INTERNO DE BIENES Y SERVICIOS',
  'DOCUMENTO INTERNO PROVISIONAL [SIGD_LAB — NO OFICIAL]',
  '{"laboratorio_solo": true, "provisional_bloque4a": true, "tabla_items_estructurada": true, "firmaRequerida": false, "requiereNumeracion": true}'::jsonb,
  TRUE,
  FALSE
)
ON CONFLICT (codigo, version) DO UPDATE
  SET subtitulo_encabezado = EXCLUDED.subtitulo_encabezado,
      esquema_campos = EXCLUDED.esquema_campos,
      vigente = TRUE,
      aprobado_oficial = FALSE;

-- Sigla provisional para COORD_DSI marcada explícitamente NO oficial (`aprobado_oficial = FALSE`)
INSERT INTO sigd_doc.sigla_documental_area (
  area_id,
  sigla_documental,
  aprobado_oficial,
  observaciones
)
SELECT
  a.area_id,
  'COORD-DSI',
  FALSE,
  'Sigla provisional Bloque 4A sigd_lab para REQ_INT; pendiente de aprobación institucional oficial.'
FROM sigd_org.area a
WHERE a.codigo = 'COORD_DSI'
ON CONFLICT (area_id) DO NOTHING;

-- Políticas documentales explícitas SOLO para COORD_DSI sobre REQ_INT (sin conceder FIRMAR a coordinadores)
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
  'a373f0c7-8d3e-4328-aec1-78409b539162'::uuid,
  v.accion,
  '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]'::jsonb,
  FALSE,
  'PROPIA',
  FALSE,
  TRUE,
  v.obs
FROM sigd_org.area a
CROSS JOIN (
  VALUES
    ('REDACTAR', 'Bloque 4A sigd_lab: COORD_DSI puede redactar borradores de requerimiento interno REQ_INT.'),
    ('EMITIR',   'Bloque 4A sigd_lab: COORD_DSI puede emitir su requerimiento interno REQ_INT sin inventar firma oficial.')
) AS v(accion, obs)
WHERE a.codigo = 'COORD_DSI'
ON CONFLICT DO NOTHING;

-- 3. Configuración explícita de circuito de autorización y futura integración Abastecimiento/Almacén
CREATE TABLE IF NOT EXISTS sigd_doc.configuracion_requerimiento_circuito (
  config_id                                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_circuito                             VARCHAR(60) NOT NULL,
  version                                     INTEGER NOT NULL DEFAULT 1,
  area_solicitante_id                         UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  tipo_documental_codigo                      VARCHAR(30) NOT NULL DEFAULT 'REQ_INT',
  unidad_revision_area_id                     UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  observacion_provisional_lab_habilitada      BOOLEAN NOT NULL DEFAULT FALSE,
  unidad_aprobadora_area_id                   UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  permiso_aprobacion_requerido                VARCHAR(60) NULL,
  autorizacion_confirmada_institucional       BOOLEAN NOT NULL DEFAULT FALSE,
  etapa_autorizacion_estado_defecto           VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  unidad_abastecimiento_area_id               UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  unidad_almacen_area_id                      UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  unidad_administrativa_area_id               UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  abastecimiento_confirmado_institucional     BOOLEAN NOT NULL DEFAULT FALSE,
  etapa_abastecimiento_estado_defecto         VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  es_provisional_lab                          BOOLEAN NOT NULL DEFAULT TRUE,
  aprobado_oficial                            BOOLEAN NOT NULL DEFAULT FALSE,
  activo                                      BOOLEAN NOT NULL DEFAULT TRUE,
  observacion_institucional                   TEXT NULL,
  creado_en                                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_cfg_req_circuito_ver UNIQUE (codigo_circuito, version)
);

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_area_sol
  ON sigd_doc.configuracion_requerimiento_circuito (area_solicitante_id)
  WHERE area_solicitante_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_rev
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_revision_area_id)
  WHERE unidad_revision_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_apr
  ON sigd_doc.configuracion_requerimiento_circuito (unidad_aprobadora_area_id)
  WHERE unidad_aprobadora_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cfg_req_circ_activo
  ON sigd_doc.configuracion_requerimiento_circuito (area_solicitante_id, activo)
  WHERE activo = TRUE;

-- Circuito piloto Bloque 4A para COORD_DSI:
--   - Observación técnica habilitada de forma explícita y provisional para laboratorio
--     sobre SDA (sin asumir SDA/DIR como aprobador oficial ni otorgar aprobación).
--   - Aprobación y Abastecimiento/Almacén quedan en PENDIENTE_CONFIGURACION_INSTITUCIONAL.
INSERT INTO sigd_doc.configuracion_requerimiento_circuito (
  codigo_circuito,
  version,
  area_solicitante_id,
  tipo_documental_codigo,
  unidad_revision_area_id,
  observacion_provisional_lab_habilitada,
  unidad_aprobadora_area_id,
  permiso_aprobacion_requerido,
  autorizacion_confirmada_institucional,
  etapa_autorizacion_estado_defecto,
  unidad_abastecimiento_area_id,
  unidad_almacen_area_id,
  unidad_administrativa_area_id,
  abastecimiento_confirmado_institucional,
  etapa_abastecimiento_estado_defecto,
  es_provisional_lab,
  aprobado_oficial,
  activo,
  observacion_institucional
)
SELECT
  'REQ_INT_COORD_DSI_PILOTO',
  1,
  dsi.area_id,
  'REQ_INT',
  sda.area_id,
  TRUE,
  NULL, -- Autoridad de aprobación pendiente de confirmación institucional
  'DOCUMENTO_FIRMAR',
  FALSE,
  'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  NULL, -- Abastecimiento y Patrimonio pendiente de creación/confirmación oficial
  NULL, -- Almacén pendiente de creación/confirmación oficial
  NULL, -- Unidad Administrativa pendiente de creación/confirmación oficial
  FALSE,
  'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  TRUE,
  FALSE,
  TRUE,
  'Circuito Bloque 4A en sigd_lab: COORD_DSI emite requerimiento interno con DocuCore REQ_INT. Aprobación y Abastecimiento/Almacén permanecen bloqueados en PENDIENTE_CONFIGURACION_INSTITUCIONAL.'
FROM sigd_org.area dsi
LEFT JOIN sigd_org.area sda ON sda.codigo = 'SDA'
WHERE dsi.codigo = 'COORD_DSI'
ON CONFLICT (codigo_circuito, version) DO NOTHING;

-- 4. Entidad principal de requerimiento interno + ítems estructurados + sustentos + historial
CREATE TABLE IF NOT EXISTS sigd_doc.requerimiento_interno (
  requerimiento_id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_borrador                  VARCHAR(40) NOT NULL UNIQUE,
  documento_interno_id             UUID NOT NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  config_circuito_id               UUID NOT NULL REFERENCES sigd_doc.configuracion_requerimiento_circuito(config_id) ON DELETE RESTRICT,
  area_solicitante_id              UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  area_destinataria_id             UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  responsable_solicitante_id       UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_por                       UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  emitido_por                      UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  autoridad_aprobadora_id          UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  estado                           VARCHAR(40) NOT NULL DEFAULT 'BORRADOR',
  etapa_autorizacion_estado        VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  etapa_abastecimiento_estado      VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
  asunto                           VARCHAR(500) NOT NULL,
  justificacion                    TEXT NOT NULL,
  prioridad                        VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
  observaciones                    TEXT NULL,
  observacion_revision_actual      TEXT NULL,
  respuesta_observacion_actual     TEXT NULL,
  disponibilidad_informada         NUMERIC(10,2) NULL,
  cantidad_aprobada                NUMERIC(10,2) NULL,
  cantidad_atendida                NUMERIC(10,2) NULL,
  motivo_rechazo                   TEXT NULL,
  fecha_entrega                    TIMESTAMPTZ NULL,
  recibido_por_id                  UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  conformidad_observacion          TEXT NULL,
  version_concurrencia             INTEGER NOT NULL DEFAULT 1,
  idempotency_key_creacion         VARCHAR(160) NULL,
  emitido_en                       TIMESTAMPTZ NULL,
  creado_en                        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_req_int_estado CHECK (estado::text = ANY (ARRAY[
    'BORRADOR',
    'EMITIDO',
    'PENDIENTE_REVISION',
    'OBSERVADO',
    'APROBADO',
    'RECHAZADO',
    'ATENDIDO_PARCIAL',
    'ATENDIDO_TOTAL',
    'ENTREGADO',
    'CERRADO',
    'ANULADO'
  ]::text[])),
  CONSTRAINT chk_req_int_prioridad CHECK (prioridad::text = ANY (ARRAY[
    'BAJA',
    'NORMAL',
    'ALTA',
    'URGENTE'
  ]::text[]))
);

CREATE INDEX IF NOT EXISTS idx_req_int_doc_interno
  ON sigd_doc.requerimiento_interno (documento_interno_id);

CREATE INDEX IF NOT EXISTS idx_req_int_cfg_circuito
  ON sigd_doc.requerimiento_interno (config_circuito_id);

CREATE INDEX IF NOT EXISTS idx_req_int_area_sol_estado
  ON sigd_doc.requerimiento_interno (area_solicitante_id, estado, actualizado_en DESC);

CREATE INDEX IF NOT EXISTS idx_req_int_area_dest_estado
  ON sigd_doc.requerimiento_interno (area_destinataria_id, estado)
  WHERE area_destinataria_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_int_responsable
  ON sigd_doc.requerimiento_interno (responsable_solicitante_id);

CREATE INDEX IF NOT EXISTS idx_req_int_creado_por
  ON sigd_doc.requerimiento_interno (creado_por);

CREATE INDEX IF NOT EXISTS idx_req_int_emitido_por
  ON sigd_doc.requerimiento_interno (emitido_por)
  WHERE emitido_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_int_autoridad_aprob
  ON sigd_doc.requerimiento_interno (autoridad_aprobadora_id)
  WHERE autoridad_aprobadora_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_int_recibido_por
  ON sigd_doc.requerimiento_interno (recibido_por_id)
  WHERE recibido_por_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_req_int_idemp_creacion
  ON sigd_doc.requerimiento_interno (idempotency_key_creacion)
  WHERE idempotency_key_creacion IS NOT NULL;

CREATE TABLE IF NOT EXISTS sigd_doc.requerimiento_interno_item (
  item_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requerimiento_id      UUID NOT NULL REFERENCES sigd_doc.requerimiento_interno(requerimiento_id) ON DELETE CASCADE,
  orden                 SMALLINT NOT NULL DEFAULT 1,
  tipo_item             VARCHAR(20) NOT NULL DEFAULT 'BIEN',
  nombre_bien_servicio  VARCHAR(200) NOT NULL,
  descripcion           TEXT NOT NULL,
  cantidad              NUMERIC(10,2) NOT NULL,
  unidad_medida         VARCHAR(60) NOT NULL,
  cantidad_aprobada     NUMERIC(10,2) NULL,
  cantidad_atendida     NUMERIC(10,2) NULL,
  observacion           TEXT NULL,
  creado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_req_item_tipo CHECK (tipo_item::text = ANY (ARRAY['BIEN', 'SERVICIO']::text[])),
  CONSTRAINT chk_req_item_cantidad_pos CHECK (cantidad > 0)
);

CREATE INDEX IF NOT EXISTS idx_req_int_item_req
  ON sigd_doc.requerimiento_interno_item (requerimiento_id, orden);

CREATE TABLE IF NOT EXISTS sigd_doc.requerimiento_interno_sustento (
  sustento_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requerimiento_id      UUID NOT NULL REFERENCES sigd_doc.requerimiento_interno(requerimiento_id) ON DELETE CASCADE,
  nombre_archivo        VARCHAR(255) NOT NULL,
  mime_type             VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
  tamano_bytes          INTEGER NOT NULL,
  sha256                CHAR(64) NOT NULL,
  s3_bucket             VARCHAR(120) NOT NULL,
  s3_key                VARCHAR(300) NOT NULL,
  subido_por            UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_req_sustento_tam CHECK (tamano_bytes > 0)
);

CREATE INDEX IF NOT EXISTS idx_req_int_sustento_req
  ON sigd_doc.requerimiento_interno_sustento (requerimiento_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_req_int_sustento_subido_por
  ON sigd_doc.requerimiento_interno_sustento (subido_por);

CREATE TABLE IF NOT EXISTS sigd_doc.requerimiento_interno_historial (
  historial_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requerimiento_id          UUID NOT NULL REFERENCES sigd_doc.requerimiento_interno(requerimiento_id) ON DELETE CASCADE,
  actor_usuario_id          UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE SET NULL,
  actor_area_id             UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE SET NULL,
  tipo_evento               VARCHAR(60) NOT NULL,
  estado_anterior           VARCHAR(40) NULL,
  estado_posterior          VARCHAR(40) NOT NULL,
  etapa_autorizacion_snap   VARCHAR(50) NULL,
  detalle                   TEXT NULL,
  metadatos                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key           VARCHAR(160) NULL,
  creado_en                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_req_int_hist_req
  ON sigd_doc.requerimiento_interno_historial (requerimiento_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_req_int_hist_actor
  ON sigd_doc.requerimiento_interno_historial (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_req_int_hist_area
  ON sigd_doc.requerimiento_interno_historial (actor_area_id)
  WHERE actor_area_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_req_int_hist_idempotency
  ON sigd_doc.requerimiento_interno_historial (requerimiento_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
