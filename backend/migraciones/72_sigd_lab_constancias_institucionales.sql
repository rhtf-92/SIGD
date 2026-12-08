-- =============================================================================
-- SIGD - Migración M72 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Bloque 5B-2: Constancias Institucionales (`CONST` / `CONSTANCIA_A4_V1`)
-- Caso piloto: Procedimiento TUPA `p4-fila-02` (Constancia de No Adeudar)
--
-- REGLAS DE INTEGRIDAD Y AISLAMIENTO:
--   - Exclusiva de `sigd_lab`: aborta inmediatamente en cualquier otra BD.
--   - NO modifica plantillas ni formatos de MEM, INF, PROV, OFI, CERT_ESTUDIOS, REQ_INT ni RES.
--   - NO crea áreas ni cargos nuevos en `sigd_org`, ni modifica el TUPA.
--   - NO otorga facultades de firma ni emisión oficial (`PREPARAR_FIRMA`/`EMITIR` = []).
--   - NO inventa fuentes ni conformidades automáticas (Biblioteca/Laboratorios quedan NO_INTEGRADA).
--   - Todos los índices en llaves foráneas se crean explícitamente.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M72] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Habilitar catálogo `CONST` en modo laboratorio (aprobado_oficial = FALSE)
UPDATE sigd_doc.tipo_documento
   SET nombre = 'Constancia Institucional',
       exige_firma = TRUE,
       vigente = TRUE
 WHERE codigo = 'CONST';

UPDATE sigd_doc.configuracion_tipo_documento
   SET estado_implementacion = 'OPERATIVO',
       es_operativo = TRUE,
       plantilla_codigo = 'CONSTANCIA_A4_V1',
       campos_requeridos = '["area_emisora_id", "datos_constancia", "asunto", "cuerpo"]'::jsonb,
       firma_requerida = TRUE,
       requiere_numeracion = TRUE,
       flujo_aprobacion = 'AUTORIDAD_UNIDAD',
       admite_autonomo = TRUE,
       requiere_expediente = FALSE,
       admite_expediente = TRUE,
       entrega_tipo = 'EXTERNA',
       estados_permitidos = '["BORRADOR", "PENDIENTE_REVISION", "PENDIENTE_FIRMA", "FIRMADO", "EMITIDO", "ANULADO"]'::jsonb,
       formato_numeracion = 'CONSTANCIA N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
       prefijo_titulo_pdf = 'CONSTANCIA',
       aprobado_oficial = FALSE,
       observaciones = 'Bloque 5B-2 sigd_lab: Constancias institucionales habilitadas exclusivamente para preparación, registro de verificaciones por área y PDF provisional. Emisión oficial y firma permanecen bloqueadas mientras falten fuentes integradas y homologación.',
       actualizado_en = now()
 WHERE codigo = 'CONST';

UPDATE sigd_doc.plantilla_documental
   SET titulo_encabezado = 'CONSTANCIA',
       subtitulo_encabezado = 'SIN VALIDEZ OFICIAL — LABORATORIO',
       esquema_campos = '{
         "laboratorio_solo": true,
         "provisional_bloque5b2": true,
         "formato": "CONSTANCIA_A4_V1",
         "etiqueta_ui": "Constancia Institucional A4 — Provisional Laboratorio (v1)",
         "subtiposConstancia": ["NO_ADEUDAR", "ESTUDIOS", "EGRESADO", "OTRA"],
         "requiereVerificacionMultidependencia": true,
         "firmaRequerida": true,
         "requiereNumeracion": true,
         "camposRequeridos": ["area_emisora_id", "datos_constancia", "asunto", "cuerpo"]
       }'::jsonb,
       vigente = TRUE,
       aprobado_oficial = FALSE,
       actualizado_en = now()
 WHERE codigo = 'CONSTANCIA_A4_V1'
   AND version = 1;

-- 2. Políticas documentales por unidad para `CONST` en `sigd_lab`
--    Separa estrictamente REDACTAR/REVISAR de PREPARAR_FIRMA/EMITIR (bloqueados: []).
--    NO concede a TES facultades sobre otras unidades ni permisos de emisión oficial.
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
  'a373f0c7-8d3e-4328-aec1-78409b539161'::uuid,
  pol.accion,
  pol.roles_json::jsonb,
  pol.req_firma,
  'PROPIA',
  FALSE,
  TRUE,
  pol.obs
FROM (VALUES
  ('TES',        'REDACTAR',       '["TESORERIA", "SECRETARIO", "DIRECTOR"]',                  FALSE, 'Bloque 5B-2 lab: TES prepara borradores de constancia de su competencia (ej. p4-fila-02).'),
  ('TES',        'REVISAR',        '["TESORERIA", "SECRETARIO", "DIRECTOR"]',                  FALSE, 'Bloque 5B-2 lab: TES revisa borrador y registra únicamente verificación financiera propia.'),
  ('TES',        'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: TES no posee facultad de firma ni emisión oficial de constancias.'),
  ('TES',        'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada para TES.'),
  ('DIR',        'REDACTAR',       '["DIRECTOR", "SECRETARIO"]',                               FALSE, 'Bloque 5B-2 lab: DIR redacta borradores de constancia.'),
  ('DIR',        'REVISAR',        '["DIRECTOR", "SECRETARIO"]',                               FALSE, 'Bloque 5B-2 lab: DIR revisa constancias y evalúa validación final.'),
  ('DIR',        'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Firma oficial bloqueada hasta homologación e integración de fuentes.'),
  ('DIR',        'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial de constancias bloqueada en laboratorio.'),
  ('SDA',        'REDACTAR',       '["DIRECTOR", "SUBDIRECTOR", "SECRETARIO", "ESPECIALISTA"]', FALSE, 'Bloque 5B-2 lab: SDA redacta borradores de constancia.'),
  ('SDA',        'REVISAR',        '["DIRECTOR", "SUBDIRECTOR", "SECRETARIO", "ESPECIALISTA"]', FALSE, 'Bloque 5B-2 lab: SDA revisa borradores y verifica laboratorios generales si aplica.'),
  ('SDA',        'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión/firma de constancia bloqueada en SDA.'),
  ('SDA',        'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada en SDA.'),
  ('SEC_ACAD',   'REDACTAR',       '["SECRETARIO", "DIRECTOR"]',                               FALSE, 'Bloque 5B-2 lab: SEC_ACAD redacta borradores de constancias académicas.'),
  ('SEC_ACAD',   'REVISAR',        '["SECRETARIO", "DIRECTOR"]',                               FALSE, 'Bloque 5B-2 lab: SEC_ACAD revisa borradores de constancia.'),
  ('SEC_ACAD',   'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión/firma de constancia bloqueada en SEC_ACAD.'),
  ('SEC_ACAD',   'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada en SEC_ACAD.'),
  ('COORD_DSI',  'REDACTAR',       '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: COORD_DSI redacta borradores de constancia de su ámbito.'),
  ('COORD_DSI',  'REVISAR',        '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: COORD_DSI revisa y verifica laboratorios de su unidad.'),
  ('COORD_DSI',  'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión/firma bloqueada en COORD_DSI.'),
  ('COORD_DSI',  'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada en COORD_DSI.'),
  ('COORD_PAGR', 'REDACTAR',       '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: COORD_PAGR redacta borradores de constancia de su ámbito.'),
  ('COORD_PAGR', 'REVISAR',        '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: COORD_PAGR revisa y verifica talleres/unidades de producción.'),
  ('COORD_PAGR', 'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión/firma bloqueada en COORD_PAGR.'),
  ('COORD_PAGR', 'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada en COORD_PAGR.'),
  ('COORD_MFOR', 'REDACTAR',       '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: COORD_MFOR redacta borradores de constancia de su ámbito.'),
  ('COORD_MFOR', 'REVISAR',        '["ESPECIALISTA", "SECRETARIO", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: COORD_MFOR revisa y verifica talleres/laboratorios de su unidad.'),
  ('COORD_MFOR', 'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión/firma bloqueada en COORD_MFOR.'),
  ('COORD_MFOR', 'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada en COORD_MFOR.'),
  ('CI',         'REDACTAR',       '["SECRETARIO", "ESPECIALISTA", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: CI redacta borradores de constancia de su ámbito.'),
  ('CI',         'REVISAR',        '["SECRETARIO", "ESPECIALISTA", "DIRECTOR"]',               FALSE, 'Bloque 5B-2 lab: CI revisa borradores de constancia de su ámbito.'),
  ('CI',         'PREPARAR_FIRMA', '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión/firma bloqueada en CI.'),
  ('CI',         'EMITIR',         '[]',                                                       TRUE,  'Bloque 5B-2 lab: Emisión oficial bloqueada en CI.')
) AS pol(area_cod, accion, roles_json, req_firma, obs)
JOIN sigd_org.area a ON a.codigo = pol.area_cod
ON CONFLICT (area_id, tipo_documental_id, accion) DO UPDATE
  SET roles_permitidos = EXCLUDED.roles_permitidos,
      requiere_autoridad_firma = EXCLUDED.requiere_autoridad_firma,
      aprobado_oficial = FALSE,
      vigente = TRUE,
      observaciones = EXCLUDED.observaciones,
      actualizado_en = now();

-- 3. Metadatos estructurados de Constancias Institucionales
CREATE TABLE IF NOT EXISTS sigd_doc.constancia_institucional_detalle (
  documento_interno_id         UUID PRIMARY KEY REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE CASCADE,
  codigo_trazabilidad          VARCHAR(48) NOT NULL UNIQUE,
  subtipo_constancia           VARCHAR(40) NOT NULL DEFAULT 'NO_ADEUDAR',
  estado_constancia            VARCHAR(40) NOT NULL DEFAULT 'BORRADOR',
  solicitante_persona_id       UUID NULL REFERENCES sigd_auth.persona(id_persona) ON DELETE RESTRICT,
  solicitante_nombre           VARCHAR(220) NOT NULL,
  solicitante_tipo_doc         VARCHAR(30) NOT NULL DEFAULT 'DNI',
  solicitante_num_doc          VARCHAR(30) NOT NULL,
  programa_estudio_id          UUID NULL REFERENCES sigd_org.programa_estudio(programa_id) ON DELETE RESTRICT,
  programa_estudio_nombre      VARCHAR(200) NULL,
  motivo                       TEXT NOT NULL,
  fecha_documento              DATE NOT NULL DEFAULT CURRENT_DATE,
  autoridad_validadora_area_id UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  autoridad_validadora_cargo   VARCHAR(180) NOT NULL DEFAULT 'Dirección General (pendiente confirmación oficial)',
  codigo_procedimiento_tupa    VARCHAR(40) NULL,
  evidencias_adjuntas          JSONB NOT NULL DEFAULT '[]'::jsonb,
  consulta_tesoreria_resumen   JSONB NOT NULL DEFAULT '{}'::jsonb,
  version_documental           INTEGER NOT NULL DEFAULT 1,
  es_solo_laboratorio          BOOLEAN NOT NULL DEFAULT TRUE,
  autoridad_confirmada_oficial BOOLEAN NOT NULL DEFAULT FALSE,
  motivo_bloqueo_emision       TEXT NULL,
  actualizado_por              UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_const_subtipo CHECK (subtipo_constancia IN ('NO_ADEUDAR', 'ESTUDIOS', 'EGRESADO', 'OTRA')),
  CONSTRAINT chk_const_estado CHECK (estado_constancia IN (
    'BORRADOR',
    'PENDIENTE_VERIFICACION',
    'VERIFICACION_INCOMPLETA',
    'VERIFICACION_COMPLETA',
    'PENDIENTE_AUTORIZACION',
    'ANULADO'
  )),
  CONSTRAINT chk_const_evidencias_arr CHECK (jsonb_typeof(evidencias_adjuntas) = 'array'),
  CONSTRAINT chk_const_consulta_tes_obj CHECK (jsonb_typeof(consulta_tesoreria_resumen) = 'object'),
  CONSTRAINT chk_const_version_pos CHECK (version_documental >= 1)
);

CREATE INDEX IF NOT EXISTS idx_const_det_estado_subtipo
  ON sigd_doc.constancia_institucional_detalle (estado_constancia, subtipo_constancia);

CREATE INDEX IF NOT EXISTS idx_const_det_persona
  ON sigd_doc.constancia_institucional_detalle (solicitante_persona_id)
  WHERE solicitante_persona_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_const_det_programa
  ON sigd_doc.constancia_institucional_detalle (programa_estudio_id)
  WHERE programa_estudio_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_const_det_aut_area
  ON sigd_doc.constancia_institucional_detalle (autoridad_validadora_area_id)
  WHERE autoridad_validadora_area_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_const_det_actualizado_por
  ON sigd_doc.constancia_institucional_detalle (actualizado_por)
  WHERE actualizado_por IS NOT NULL;

-- 4. Verificaciones por área / dependencia para Constancias (sin asumir inexistencia = conformidad)
CREATE TABLE IF NOT EXISTS sigd_doc.constancia_verificacion_area (
  verificacion_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id   UUID NOT NULL REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE CASCADE,
  codigo_dependencia     VARCHAR(50) NOT NULL,
  nombre_dependencia     VARCHAR(180) NOT NULL,
  area_competente_id     UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  fuente_integrada       BOOLEAN NOT NULL DEFAULT FALSE,
  estado_verificacion    VARCHAR(40) NOT NULL DEFAULT 'PENDIENTE',
  resultado_detalle      TEXT NULL,
  evidencia_tipo         VARCHAR(60) NULL,
  evidencia_referencia   VARCHAR(250) NULL,
  documento_adjunto_id   UUID NULL REFERENCES sigd_doc.documento_adjunto(documento_adjunto_id) ON DELETE RESTRICT,
  responsable_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  responsable_nombre     VARCHAR(220) NULL,
  verificado_en          TIMESTAMPTZ NULL,
  orden                  SMALLINT NOT NULL DEFAULT 1,
  creado_en              TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_const_verif_doc_dep UNIQUE (documento_interno_id, codigo_dependencia),
  CONSTRAINT chk_const_verif_estado CHECK (estado_verificacion IN (
    'PENDIENTE',
    'NO_INTEGRADA',
    'CONFORME',
    'CON_OBSERVACION',
    'NO_CONFORME'
  ))
);

CREATE INDEX IF NOT EXISTS idx_const_verif_doc
  ON sigd_doc.constancia_verificacion_area (documento_interno_id, orden);

CREATE INDEX IF NOT EXISTS idx_const_verif_area
  ON sigd_doc.constancia_verificacion_area (area_competente_id)
  WHERE area_competente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_const_verif_adjunto
  ON sigd_doc.constancia_verificacion_area (documento_adjunto_id)
  WHERE documento_adjunto_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_const_verif_resp
  ON sigd_doc.constancia_verificacion_area (responsable_usuario_id)
  WHERE responsable_usuario_id IS NOT NULL;

-- 5. Historial inmutable y versionado de Constancias Institucionales
CREATE TABLE IF NOT EXISTS sigd_doc.constancia_institucional_historial (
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
  CONSTRAINT chk_const_hist_sha CHECK (sha256_pdf IS NULL OR sha256_pdf ~ '^[0-9a-fA-F]{64}$'::text)
);

CREATE INDEX IF NOT EXISTS idx_const_hist_doc
  ON sigd_doc.constancia_institucional_historial (documento_interno_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_const_hist_actor
  ON sigd_doc.constancia_institucional_historial (actor_usuario_id)
  WHERE actor_usuario_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_const_hist_area
  ON sigd_doc.constancia_institucional_historial (area_actor_id)
  WHERE area_actor_id IS NOT NULL;
