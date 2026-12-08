-- =============================================================================
-- SIGD - Migración M73 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 5B-3 Fase 2A: Resoluciones Institucionales en DocuCore (`RES` / `RESOLUCION_A4_V1`)
--
-- REGLAS DE INTEGRIDAD Y AISLAMIENTO:
--   - Exclusiva de `sigd_lab`: aborta inmediatamente en cualquier otra BD.
--   - NO crea tablas inexistentes heredadas (`proyecto_resolucion`, `proyecto_resolucion_version`, `secuencia_anual_resolucion`).
--   - NO modifica `sigd_doc.resolucion`, `sigd_doc.firma_digital_documento` ni sus restricciones WORM.
--   - NO modifica el circuito histórico de firma ni `EN_FIRMA -> RESUELTO`.
--   - NO habilita firma digital, preparación oficial, emisión oficial ni correlativo oficial (`PREPARAR_FIRMA`/`FIRMAR`/`EMITIR` = []).
--   - Seguridad por defecto: `REDACTAR` y `REVISAR` autorizados únicamente a unidades/roles explícitos.
--   - Todos los índices en llaves foráneas se crean explícitamente.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M73] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Habilitar catálogo `RES` en modo borrador/revisión provisional de laboratorio (aprobado_oficial = FALSE)
UPDATE sigd_doc.tipo_documento
   SET nombre = 'Resolución Institucional',
       exige_firma = TRUE,
       vigente = TRUE
 WHERE codigo = 'RES';

UPDATE sigd_doc.configuracion_tipo_documento
   SET estado_implementacion = 'OPERATIVO',
       es_operativo = TRUE,
       plantilla_codigo = 'RESOLUCION_A4_V1',
       campos_requeridos = '["area_emisora_id", "datos_resolucion", "asunto", "vistos", "considerando", "resuelve"]'::jsonb,
       firma_requerida = TRUE,
       requiere_numeracion = TRUE,
       flujo_aprobacion = 'FIRMA_DIRECTIVA',
       admite_autonomo = TRUE,
       requiere_expediente = FALSE,
       admite_expediente = TRUE,
       entrega_tipo = 'MIXTA',
       estados_permitidos = '["BORRADOR", "PENDIENTE_REVISION", "ANULADO"]'::jsonb,
       formato_numeracion = 'RESOLUCIÓN N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
       prefijo_titulo_pdf = 'RESOLUCIÓN INSTITUCIONAL',
       aprobado_oficial = FALSE,
       observaciones = 'Bloque 5B-3 Fase 2A sigd_lab: Habilitado únicamente para preparación, edición, revisión interna y PDF A4 provisional sin validez oficial. Firma digital, correlativo oficial, emisión oficial e integración final RutaDoc reservados para Fase 2B.',
       actualizado_en = now()
 WHERE codigo = 'RES';

UPDATE sigd_doc.plantilla_documental
   SET titulo_encabezado = 'RESOLUCIÓN INSTITUCIONAL',
       subtitulo_encabezado = 'SIN VALIDEZ OFICIAL — LABORATORIO',
       esquema_campos = '{
         "laboratorio_solo": true,
         "provisional_bloque5b3_fase2a": true,
         "formato": "RESOLUCION_A4_V1",
         "etiqueta_ui": "Resolución Institucional A4 — Borrador Provisional Laboratorio (v1)",
         "tiposResolucion": ["DIRECTORAL_ADMINISTRATIVA", "DIRECTORAL_ACADEMICA", "DIRECTORAL_TITULACION", "DIRECTORAL_CONVALIDACION", "OTRA"],
         "firmaRequerida": true,
         "requiereNumeracion": true,
         "camposRequeridos": ["area_emisora_id", "datos_resolucion", "asunto", "vistos", "considerando", "resuelve"]
       }'::jsonb,
       vigente = TRUE,
       aprobado_oficial = FALSE,
       actualizado_en = now()
 WHERE codigo = 'RESOLUCION_A4_V1'
   AND version = 1;

-- 2. Políticas documentales explícitas por unidad/rol para `RES` en `sigd_lab`
--    Principio obligatorio: DENEGACIÓN POR DEFECTO (no aplica a unidades sin política ni otorga todos los permisos por área).
--    - SEC_ACAD: solo `SECRETARIO` puede REDACTAR (NO REVISAR, NO FIRMAR, NO EMITIR).
--    - SDA: `ESPECIALISTA` puede REDACTAR; `DIRECTOR` (subdirector_lab) puede REVISAR (NO REDACTAR, NO FIRMAR, NO EMITIR).
--    - DIR: únicamente `DIRECTOR` puede REDACTAR/REVISAR (excluye ADMINISTRADOR / auditor_lab / admin_tech_lab; firma/emisión bloqueadas).
--    - TES, MP, CI, COORD_DSI, COORD_PAGR, COORD_MFOR: sin política habilitada (rechazo por defecto).
DELETE FROM sigd_doc.politica_documental_unidad
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b53915f'::uuid;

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
  'a373f0c7-8d3e-4328-aec1-78409b53915f'::uuid,
  pol.accion,
  pol.roles_json::jsonb,
  pol.req_firma,
  'PROPIA',
  FALSE,
  TRUE,
  pol.obs
FROM (VALUES
  ('SEC_ACAD', 'REDACTAR',       '["SECRETARIO"]',   FALSE, 'Bloque 5B-3 Fase 2A lab: SEC_ACAD (SECRETARIO) redacta y eleva a revisión borradores académicos de RES.'),
  ('SEC_ACAD', 'PREPARAR_FIRMA', '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: PREPARAR_FIRMA oficial bloqueado en SEC_ACAD.'),
  ('SEC_ACAD', 'FIRMAR',         '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: FIRMAR oficial bloqueado en SEC_ACAD.'),
  ('SEC_ACAD', 'EMITIR',         '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: EMITIR oficial bloqueado en SEC_ACAD.'),
  ('SDA',      'REDACTAR',       '["ESPECIALISTA"]', FALSE, 'Bloque 5B-3 Fase 2A lab: SDA (ESPECIALISTA) proyecta borradores técnicos de RES sin facultad de revisión/aprobación.'),
  ('SDA',      'REVISAR',        '["DIRECTOR"]',     FALSE, 'Bloque 5B-3 Fase 2A lab: Jefatura SDA (DIRECTOR/subdirector_lab) revisa, observa o devuelve borradores remitidos a SDA.'),
  ('SDA',      'PREPARAR_FIRMA', '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: PREPARAR_FIRMA oficial bloqueado en SDA.'),
  ('SDA',      'FIRMAR',         '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: FIRMAR oficial bloqueado en SDA.'),
  ('SDA',      'EMITIR',         '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: EMITIR oficial bloqueado en SDA.'),
  ('DIR',      'REDACTAR',       '["DIRECTOR"]',     FALSE, 'Bloque 5B-3 Fase 2A lab: DIR (DIRECTOR) proyecta borradores en Dirección sin otorgar permiso a administradores ni auditores.'),
  ('DIR',      'REVISAR',        '["DIRECTOR"]',     FALSE, 'Bloque 5B-3 Fase 2A lab: DIR (DIRECTOR) revisa, observa o devuelve borradores remitidos a DIR (con SoD creador != revisor).'),
  ('DIR',      'PREPARAR_FIRMA', '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: PREPARAR_FIRMA oficial bloqueado en DIR hasta Fase 2B / PKI RENIEC.'),
  ('DIR',      'FIRMAR',         '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: FIRMAR oficial bloqueado en DIR hasta Fase 2B / PKI RENIEC.'),
  ('DIR',      'EMITIR',         '[]',               TRUE,  'Bloque 5B-3 Fase 2A lab: EMITIR oficial bloqueado en DIR hasta Fase 2B / aprobación institucional.')
) AS pol(area_cod, accion, roles_json, req_firma, obs)
JOIN sigd_org.area a ON a.codigo = pol.area_cod
ON CONFLICT (area_id, tipo_documental_id, accion) DO UPDATE
  SET aplica_subarbol = FALSE,
      roles_permitidos = EXCLUDED.roles_permitidos,
      requiere_autoridad_firma = EXCLUDED.requiere_autoridad_firma,
      aprobado_oficial = FALSE,
      vigente = TRUE,
      observaciones = EXCLUDED.observaciones,
      actualizado_en = now();

-- 3. Tabla estructurada de borradores de Resolución Institucional (ligada 1:1 a documento_interno)
CREATE TABLE IF NOT EXISTS sigd_doc.resolucion_institucional_detalle (
  documento_interno_id         UUID PRIMARY KEY REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE CASCADE,
  codigo_trazabilidad          VARCHAR(48) NOT NULL UNIQUE,
  tipo_resolucion              VARCHAR(50) NOT NULL DEFAULT 'DIRECTORAL_ADMINISTRATIVA',
  unidad_proyectista_area_id   UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  unidad_revision_area_id      UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  estado_resolucion            VARCHAR(40) NOT NULL DEFAULT 'BORRADOR',
  vistos                       TEXT NOT NULL,
  considerandos                JSONB NOT NULL DEFAULT '[]'::jsonb,
  articulos                    JSONB NOT NULL DEFAULT '[]'::jsonb,
  disposiciones_finales        JSONB NOT NULL DEFAULT '[]'::jsonb,
  referencias_documentales     JSONB NOT NULL DEFAULT '[]'::jsonb,
  distribucion                 JSONB NOT NULL DEFAULT '[]'::jsonb,
  fecha_borrador               DATE NOT NULL DEFAULT CURRENT_DATE,
  version_documental           INTEGER NOT NULL DEFAULT 1,
  expediente_custodia_area_id  UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  expediente_custodia_estado   VARCHAR(40) NULL,
  vinculado_expediente_en      TIMESTAMPTZ NULL,
  ultima_observacion           TEXT NULL,
  ultima_clave_idempotencia    VARCHAR(100) NULL,
  es_solo_laboratorio          BOOLEAN NOT NULL DEFAULT TRUE,
  autoridad_confirmada_oficial BOOLEAN NOT NULL DEFAULT FALSE,
  motivo_bloqueo_emision       TEXT NULL,
  actualizado_por              UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  revisado_por                 UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  revisado_en                  TIMESTAMPTZ NULL,
  creado_en                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en               TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_res_inst_tipo CHECK (
    tipo_resolucion IN (
      'DIRECTORAL_ADMINISTRATIVA',
      'DIRECTORAL_ACADEMICA',
      'DIRECTORAL_TITULACION',
      'DIRECTORAL_CONVALIDACION',
      'OTRA'
    )
  ),
  CONSTRAINT chk_res_inst_estado CHECK (
    estado_resolucion IN (
      'BORRADOR',
      'PENDIENTE_REVISION',
      'OBSERVADA',
      'REVISION_CONFORME',
      'ANULADO'
    )
  ),
  CONSTRAINT chk_res_inst_considerandos_arr CHECK (
    jsonb_typeof(considerandos) = 'array' AND jsonb_array_length(considerandos) >= 1
  ),
  CONSTRAINT chk_res_inst_articulos_arr CHECK (
    jsonb_typeof(articulos) = 'array' AND jsonb_array_length(articulos) >= 1
  ),
  CONSTRAINT chk_res_inst_disposiciones_arr CHECK (jsonb_typeof(disposiciones_finales) = 'array'),
  CONSTRAINT chk_res_inst_referencias_arr CHECK (jsonb_typeof(referencias_documentales) = 'array'),
  CONSTRAINT chk_res_inst_distribucion_arr CHECK (jsonb_typeof(distribucion) = 'array'),
  CONSTRAINT chk_res_inst_version_pos CHECK (version_documental >= 1),
  CONSTRAINT chk_res_inst_solo_lab CHECK (es_solo_laboratorio = TRUE AND autoridad_confirmada_oficial = FALSE)
);

CREATE INDEX IF NOT EXISTS idx_res_inst_det_estado_tipo
  ON sigd_doc.resolucion_institucional_detalle (estado_resolucion, tipo_resolucion);

CREATE INDEX IF NOT EXISTS idx_res_inst_det_proyectista
  ON sigd_doc.resolucion_institucional_detalle (unidad_proyectista_area_id);

CREATE INDEX IF NOT EXISTS idx_res_inst_det_revision
  ON sigd_doc.resolucion_institucional_detalle (unidad_revision_area_id)
  WHERE unidad_revision_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_res_inst_det_custodia_area
  ON sigd_doc.resolucion_institucional_detalle (expediente_custodia_area_id)
  WHERE expediente_custodia_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_res_inst_det_actualizado_por
  ON sigd_doc.resolucion_institucional_detalle (actualizado_por)
  WHERE actualizado_por IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_res_inst_det_revisado_por
  ON sigd_doc.resolucion_institucional_detalle (revisado_por)
  WHERE revisado_por IS NOT NULL;

-- 4. Historial y snapshots inmutables (WORM) de versiones y revisiones
CREATE TABLE IF NOT EXISTS sigd_doc.resolucion_institucional_historial (
  historial_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id  UUID NOT NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE CASCADE,
  version_documental    INTEGER NOT NULL,
  tipo_evento           VARCHAR(60) NOT NULL,
  estado_anterior       VARCHAR(40) NULL,
  estado_posterior      VARCHAR(40) NOT NULL,
  actor_usuario_id      UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  area_actor_id         UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  sha256_pdf            CHAR(64) NULL,
  clave_idempotencia    VARCHAR(100) NULL,
  snapshot_datos        JSONB NOT NULL DEFAULT '{}'::jsonb,
  detalle               TEXT NULL,
  creado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_res_hist_version_pos CHECK (version_documental >= 1),
  CONSTRAINT chk_res_hist_sha CHECK (sha256_pdf IS NULL OR sha256_pdf ~ '^[0-9a-fA-F]{64}$'::text),
  CONSTRAINT chk_res_hist_snapshot_obj CHECK (jsonb_typeof(snapshot_datos) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_res_hist_doc_ver
  ON sigd_doc.resolucion_institucional_historial (documento_interno_id, version_documental DESC, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_res_hist_actor
  ON sigd_doc.resolucion_institucional_historial (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_res_hist_area
  ON sigd_doc.resolucion_institucional_historial (area_actor_id)
  WHERE area_actor_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_res_hist_idempotencia
  ON sigd_doc.resolucion_institucional_historial (documento_interno_id, tipo_evento, clave_idempotencia)
  WHERE clave_idempotencia IS NOT NULL;

-- Protección contra alteración o eliminación de versiones/eventos históricos (sin bloquear cascada DDL de rollback)
CREATE OR REPLACE FUNCTION sigd_doc.fn_proteger_resolucion_hist_worm()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'sigd_doc.resolucion_institucional_historial es inmutable (WORM): UPDATE prohibido sobre versión % de %',
      OLD.version_documental, OLD.documento_interno_id
      USING ERRCODE = '23001',
            HINT = 'Cree una nueva versión del borrador en lugar de alterar versiones o revisiones previas.';
  END IF;
  IF EXISTS (SELECT 1 FROM sigd_doc.resolucion_institucional_detalle d WHERE d.documento_interno_id = OLD.documento_interno_id) THEN
    RAISE EXCEPTION 'sigd_doc.resolucion_institucional_historial es inmutable (WORM): DELETE prohibido sobre versión % de %',
      OLD.version_documental, OLD.documento_interno_id
      USING ERRCODE = '23001';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_resolucion_hist_worm ON sigd_doc.resolucion_institucional_historial;
CREATE TRIGGER tr_proteger_resolucion_hist_worm
  BEFORE UPDATE OR DELETE ON sigd_doc.resolucion_institucional_historial
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.fn_proteger_resolucion_hist_worm();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE sigd_doc.resolucion_institucional_detalle TO sigd_app;
    GRANT SELECT, INSERT ON TABLE sigd_doc.resolucion_institucional_historial TO sigd_app;
  END IF;
END $$;
