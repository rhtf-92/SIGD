-- =============================================================================
-- SIGD - Migración M67 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 3: Atención de Solicitudes Comerciales y Productivas (Pilotos P3-01 / P2-09)
--
-- OBJETIVOS:
--   1. Crear configuración operativa provisional versionada y exclusiva de lab
--      (`sigd_doc.configuracion_atencion_comercial`) para `p3-fila-01` -> `COORD_PAGR`
--      y `p2-fila-09` -> `COORD_MFOR`, sin alterar el TUPA ni el organigrama oficial.
--   2. Extender aditivamente `sigd_doc.solicitud_tramite_dinamico` (columnas nullable /
--      DEFAULT constante, cero locks/rewrites) para cantidades explícitas, unidad
--      asignada, concurrencia optimista, idempotencia y estados del ciclo comercial.
--   3. Crear bitácora auditable (`sigd_doc.solicitud_comercial_historial`) y vínculo de
--      autorizaciones internas (`sigd_doc.solicitud_comercial_autorizacion`).
--   4. Habilitar vinculación directa de `sigd_tra.orden_pago` a solicitudes dinámicas
--      (`solicitud_dinamica_id`) sin crear expedientes CUT artificiales, con índice
--      único parcial anti-duplicados.
--   5. Extender `sigd_tra.entrega_registro_envio` para auditar avisos SMTP comerciales.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M67] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Configuración operativa provisional versionada para procedimientos comerciales piloto
CREATE TABLE IF NOT EXISTS sigd_doc.configuracion_atencion_comercial (
  config_id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_tupa                       VARCHAR(50) NOT NULL,
  version                           INTEGER NOT NULL DEFAULT 1,
  area_atencion_id                  UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  producto_nombre                   VARCHAR(200) NOT NULL,
  unidad_medida                     VARCHAR(60) NOT NULL,
  precio_base                       NUMERIC(10,2) NULL,
  tiene_variantes                   BOOLEAN NOT NULL DEFAULT FALSE,
  requiere_pago                     BOOLEAN NOT NULL DEFAULT TRUE,
  requiere_autorizacion_salida      BOOLEAN NOT NULL DEFAULT TRUE,
  autorizacion_unidades_requeridas  JSONB NOT NULL DEFAULT '[]'::jsonb,
  es_provisional_lab                BOOLEAN NOT NULL DEFAULT TRUE,
  activo                            BOOLEAN NOT NULL DEFAULT TRUE,
  observacion_institucional         TEXT NULL,
  creado_en                         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_cfg_atencion_comercial_ver UNIQUE (codigo_tupa, version),
  CONSTRAINT chk_cfg_atencion_precio_base CHECK (precio_base IS NULL OR precio_base >= 0)
);

CREATE INDEX IF NOT EXISTS idx_cfg_comercial_area
  ON sigd_doc.configuracion_atencion_comercial (area_atencion_id);

CREATE INDEX IF NOT EXISTS idx_cfg_comercial_activo
  ON sigd_doc.configuracion_atencion_comercial (codigo_tupa, activo)
  WHERE activo = TRUE;

INSERT INTO sigd_doc.configuracion_atencion_comercial (
  codigo_tupa,
  version,
  area_atencion_id,
  producto_nombre,
  unidad_medida,
  precio_base,
  tiene_variantes,
  requiere_pago,
  requiere_autorizacion_salida,
  autorizacion_unidades_requeridas,
  es_provisional_lab,
  activo,
  observacion_institucional
) VALUES
(
  'p3-fila-01',
  1,
  'a0000000-0000-0000-0000-00000000002b'::uuid, -- COORD_PAGR
  'Patos Pichones (según tamaño)',
  'Unidad',
  NULL,
  TRUE,
  TRUE,
  TRUE,
  '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
  TRUE,
  TRUE,
  'Configuración provisional Bloque 3 en sigd_lab hasta confirmación institucional.'
),
(
  'p2-fila-09',
  1,
  'a0000000-0000-0000-0000-000000000029'::uuid, -- COORD_MFOR
  'Mangos (Ciento)',
  'Ciento',
  15.00,
  FALSE,
  TRUE,
  TRUE,
  '["UNIDAD_ADMINISTRATIVA", "PROYECTOS_PRODUCTIVOS", "ABASTECIMIENTO_PATRIMONIO"]'::jsonb,
  TRUE,
  TRUE,
  'Configuración provisional Bloque 3 en sigd_lab hasta confirmación institucional.'
)
ON CONFLICT (codigo_tupa, version) DO NOTHING;

-- 2. Columnas aditivas en sigd_doc.solicitud_tramite_dinamico
ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  ADD COLUMN IF NOT EXISTS area_asignada_id UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS config_comercial_id UUID NULL REFERENCES sigd_doc.configuracion_atencion_comercial(config_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS variante_codigo VARCHAR(30) NULL,
  ADD COLUMN IF NOT EXISTS precio_unitario_aplicado NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_solicitada NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_disponible NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_ofrecida NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_aceptada NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS cantidad_entregada NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS version_concurrencia INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS idempotency_key_radicacion VARCHAR(160) NULL,
  ADD COLUMN IF NOT EXISTS autorizacion_salida_estado VARCHAR(40) NULL,
  ADD COLUMN IF NOT EXISTS autorizacion_salida_ref VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS papeleta_doc_interno_id UUID NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS observacion_operativa TEXT NULL,
  ADD COLUMN IF NOT EXISTS fecha_entrega TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_sol_dinamica_area_estado
  ON sigd_doc.solicitud_tramite_dinamico (area_asignada_id, estado)
  WHERE area_asignada_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sol_dinamica_cfg_comercial
  ON sigd_doc.solicitud_tramite_dinamico (config_comercial_id)
  WHERE config_comercial_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sol_dinamica_papeleta_doc
  ON sigd_doc.solicitud_tramite_dinamico (papeleta_doc_interno_id)
  WHERE papeleta_doc_interno_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sol_dinamica_idemp_radicacion
  ON sigd_doc.solicitud_tramite_dinamico (idempotency_key_radicacion)
  WHERE idempotency_key_radicacion IS NOT NULL;

ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  DROP CONSTRAINT IF EXISTS chk_solicitud_dinamica_estado;

ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  ALTER COLUMN estado TYPE VARCHAR(50);

ALTER TABLE sigd_doc.solicitud_tramite_dinamico
  ADD CONSTRAINT chk_solicitud_dinamica_estado
  CHECK (estado::text = ANY (ARRAY[
    'SOLICITADO',
    'SOLICITADA',
    'EN_REVISION',
    'APROBADO',
    'RECHAZADO',
    'ATENDIDO',
    'CANCELADO',
    'DISPONIBILIDAD_CONFIRMADA',
    'SIN_STOCK',
    'PENDIENTE_CONFIRMACION_CIUDADANO',
    'PENDIENTE_PAGO',
    'PAGADA',
    'PENDIENTE_AUTORIZACION_SALIDA',
    'LISTA_PARA_ENTREGA',
    'ENTREGADA',
    'CERRADA',
    'CANCELADA'
  ]::text[]));

-- 3. Bitácora auditable de eventos, cantidades y transiciones comerciales
CREATE TABLE IF NOT EXISTS sigd_doc.solicitud_comercial_historial (
  historial_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_solicitud              UUID NOT NULL REFERENCES sigd_doc.solicitud_tramite_dinamico(id_solicitud) ON DELETE CASCADE,
  actor_usuario_id          UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE SET NULL,
  actor_persona_id          UUID NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE SET NULL,
  actor_area_id             UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE SET NULL,
  tipo_evento               VARCHAR(50) NOT NULL,
  estado_anterior           VARCHAR(50) NULL,
  estado_posterior          VARCHAR(50) NOT NULL,
  cantidad_disponible_snap  NUMERIC(10,2) NULL,
  cantidad_ofrecida_snap    NUMERIC(10,2) NULL,
  cantidad_aceptada_snap    NUMERIC(10,2) NULL,
  cantidad_entregada_snap   NUMERIC(10,2) NULL,
  detalle                   TEXT NULL,
  metadatos                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key           VARCHAR(160) NULL,
  creado_en                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sol_com_hist_sol
  ON sigd_doc.solicitud_comercial_historial (id_solicitud, creado_en DESC);

ALTER TABLE sigd_doc.solicitud_comercial_historial
  ALTER COLUMN estado_anterior TYPE VARCHAR(50),
  ALTER COLUMN estado_posterior TYPE VARCHAR(50);

CREATE INDEX IF NOT EXISTS idx_sol_com_hist_actor
  ON sigd_doc.solicitud_comercial_historial (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sol_com_hist_persona
  ON sigd_doc.solicitud_comercial_historial (actor_persona_id)
  WHERE actor_persona_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sol_com_hist_area
  ON sigd_doc.solicitud_comercial_historial (actor_area_id)
  WHERE actor_area_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sol_com_hist_idempotency
  ON sigd_doc.solicitud_comercial_historial (id_solicitud, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 4. Registro de autorizaciones de salida / vínculo documental DocuCore
CREATE TABLE IF NOT EXISTS sigd_doc.solicitud_comercial_autorizacion (
  autorizacion_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_solicitud                 UUID NOT NULL REFERENCES sigd_doc.solicitud_tramite_dinamico(id_solicitud) ON DELETE CASCADE,
  tipo_actuacion               VARCHAR(50) NOT NULL,
  rol_unidad_tupa              VARCHAR(60) NOT NULL,
  unidad_area_id               UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  estado                       VARCHAR(40) NOT NULL,
  es_actuacion_sintetica_lab   BOOLEAN NOT NULL DEFAULT FALSE,
  documento_interno_id         UUID NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE SET NULL,
  actor_usuario_id             UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE SET NULL,
  observacion                  TEXT NULL,
  creado_en                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_sol_com_aut_rol UNIQUE (id_solicitud, tipo_actuacion, rol_unidad_tupa)
);

CREATE INDEX IF NOT EXISTS idx_sol_com_aut_sol
  ON sigd_doc.solicitud_comercial_autorizacion (id_solicitud);

CREATE INDEX IF NOT EXISTS idx_sol_com_aut_area
  ON sigd_doc.solicitud_comercial_autorizacion (unidad_area_id)
  WHERE unidad_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sol_com_aut_doc
  ON sigd_doc.solicitud_comercial_autorizacion (documento_interno_id)
  WHERE documento_interno_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sol_com_aut_actor
  ON sigd_doc.solicitud_comercial_autorizacion (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

-- 5. Vinculación de Tesorería (sigd_tra.orden_pago) a solicitudes dinámicas sin expediente CUT
ALTER TABLE sigd_tra.orden_pago
  ALTER COLUMN expediente_id DROP NOT NULL;

ALTER TABLE sigd_tra.orden_pago
  ADD COLUMN IF NOT EXISTS solicitud_dinamica_id UUID NULL REFERENCES sigd_doc.solicitud_tramite_dinamico(id_solicitud) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_tra_orden_pago_solicitud
  ON sigd_tra.orden_pago (solicitud_dinamica_id)
  WHERE solicitud_dinamica_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tra_orden_pago_sol_principal_activa
  ON sigd_tra.orden_pago (solicitud_dinamica_id)
  WHERE solicitud_dinamica_id IS NOT NULL
    AND tipo_orden::text = 'PRINCIPAL'::text
    AND estado::text = ANY (ARRAY['PENDIENTE'::character varying, 'CONFIRMADO'::character varying]::text[]);

ALTER TABLE sigd_tra.orden_pago
  DROP CONSTRAINT IF EXISTS chk_tra_orden_pago_origen;

ALTER TABLE sigd_tra.orden_pago
  ADD CONSTRAINT chk_tra_orden_pago_origen
  CHECK (expediente_id IS NOT NULL OR solicitud_dinamica_id IS NOT NULL) NOT VALID;

ALTER TABLE sigd_tra.orden_pago
  VALIDATE CONSTRAINT chk_tra_orden_pago_origen;

-- 6. Auditoría de correos SMTP comerciales (Mailpit en lab)
ALTER TABLE sigd_tra.entrega_registro_envio
  ADD COLUMN IF NOT EXISTS solicitud_dinamica_id UUID NULL REFERENCES sigd_doc.solicitud_tramite_dinamico(id_solicitud) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_entrega_envio_sol
  ON sigd_tra.entrega_registro_envio (solicitud_dinamica_id)
  WHERE solicitud_dinamica_id IS NOT NULL;

ALTER TABLE sigd_tra.entrega_registro_envio
  DROP CONSTRAINT IF EXISTS entrega_registro_envio_tipo_correo_check;

ALTER TABLE sigd_tra.entrega_registro_envio
  ADD CONSTRAINT entrega_registro_envio_tipo_correo_check
  CHECK (tipo_correo::text = ANY (ARRAY[
    'VERIFICACION_CONTACTO',
    'RESULTADO_DISPONIBLE',
    'TICKET_PRESENCIAL',
    'AVISO_OBSERVACION',
    'CONFIRMACION_SUBSANACION',
    'ALERTA_INTERNA_SUBSANACION',
    'ACTUALIZACION_SOLICITUD_COMERCIAL'
  ]::text[]));
