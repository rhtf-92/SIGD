-- =============================================================================
-- Migración 61: Motor Documental Institucional Extensible e Integración RutaDoc
-- Proyecto: Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- Rama de Trabajo: B_GERIC
-- =============================================================================
-- INTENCIÓN TÉCNICA (IDD):
-- Generalizar DocuCore desde memorandos piloto hacia un Motor General de
-- Documentos Institucionales integrado con OrganiCore (jerarquía ltree) y
-- RutaDoc sin alterar tablas WORM históricas ni modificar sigd_rut.movimiento_tramite.
--
-- Nota transaccional: sin BEGIN/COMMIT propios para preservar atomicidad bajo migrate.ts.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Catálogo extensible de tipos documentales (sigd_doc.tipo_documento)
-- -----------------------------------------------------------------------------
-- Se conservan intactos MEM y SOL. Se incorporan tipos operativos verificados
-- (INF, PROV) y tipos en diseño para matriz de políticas (EN_DISENO).
INSERT INTO sigd_doc.tipo_documento (
  tipo_documental_id,
  codigo,
  nombre,
  extension,
  mime_type,
  tamano_maximo_mb,
  exige_firma,
  vigente
) VALUES
  ('a373f0c7-8d3e-4328-aec1-78409b539159', 'INF',      'Informe Institucional',          'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b53915a', 'PROV',     'Proveído Institucional',         'pdf', 'application/pdf', 25, false, true),
  ('a373f0c7-8d3e-4328-aec1-78409b53915b', 'MEM_MULT', 'Memorando Múltiple',             'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b53915c', 'INF_TEC',  'Informe Técnico Especializado',  'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b53915d', 'OFI',      'Oficio Institucional',           'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b53915e', 'CART',     'Carta Institucional',            'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b53915f', 'RES',      'Resolución Institucional',       'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b539160', 'ACTA',     'Acta Institucional',             'pdf', 'application/pdf', 25, true,  true),
  ('a373f0c7-8d3e-4328-aec1-78409b539161', 'CONST',    'Constancia Institucional',       'pdf', 'application/pdf', 25, true,  true)
ON CONFLICT (codigo) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  extension = EXCLUDED.extension,
  mime_type = EXCLUDED.mime_type,
  tamano_maximo_mb = EXCLUDED.tamano_maximo_mb,
  exige_firma = EXCLUDED.exige_firma,
  vigente = true;

-- -----------------------------------------------------------------------------
-- 2. Configuración tipológica del Motor Documental
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_doc.configuracion_tipo_documento (
  tipo_documental_id    UUID PRIMARY KEY,
  codigo                VARCHAR(30) NOT NULL UNIQUE,
  estado_implementacion VARCHAR(30) NOT NULL DEFAULT 'EN_DISENO',
  es_operativo          BOOLEAN NOT NULL DEFAULT false,
  plantilla_codigo      VARCHAR(60) NOT NULL,
  campos_requeridos     JSONB NOT NULL DEFAULT '[]'::jsonb,
  firma_requerida       BOOLEAN NOT NULL DEFAULT true,
  requiere_numeracion   BOOLEAN NOT NULL DEFAULT true,
  flujo_aprobacion      VARCHAR(40) NOT NULL DEFAULT 'AUTORIDAD_UNIDAD',
  admite_autonomo       BOOLEAN NOT NULL DEFAULT true,
  requiere_expediente   BOOLEAN NOT NULL DEFAULT false,
  admite_expediente     BOOLEAN NOT NULL DEFAULT true,
  entrega_tipo          VARCHAR(20) NOT NULL DEFAULT 'INTERNA',
  estados_permitidos    JSONB NOT NULL DEFAULT '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]'::jsonb,
  formato_numeracion    VARCHAR(140),
  prefijo_titulo_pdf    VARCHAR(120) NOT NULL,
  aprobado_oficial      BOOLEAN NOT NULL DEFAULT false,
  observaciones         TEXT,
  creado_en             TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_cfg_tipo_doc FOREIGN KEY (tipo_documental_id)
    REFERENCES sigd_doc.tipo_documento(tipo_documental_id) ON DELETE RESTRICT,
  CONSTRAINT chk_cfg_estado_impl CHECK (
    estado_implementacion IN ('OPERATIVO', 'EN_DISENO', 'SOLO_EXPEDIENTE')
  ),
  CONSTRAINT chk_cfg_flujo_aprob CHECK (
    flujo_aprobacion IN ('AUTORIDAD_UNIDAD', 'DIRECTO_CON_CUSTODIA', 'FIRMA_DIRECTIVA', 'MULTIFIRMA', 'NO_APLICA')
  ),
  CONSTRAINT chk_cfg_entrega_tipo CHECK (
    entrega_tipo IN ('INTERNA', 'EXTERNA', 'MIXTA')
  ),
  CONSTRAINT chk_cfg_operativo_coherencia CHECK (
    NOT es_operativo OR estado_implementacion = 'OPERATIVO'
  ),
  CONSTRAINT chk_cfg_campos_array CHECK (jsonb_typeof(campos_requeridos) = 'array'),
  CONSTRAINT chk_cfg_estados_array CHECK (jsonb_typeof(estados_permitidos) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_cfg_tipo_doc_operativo
  ON sigd_doc.configuracion_tipo_documento(es_operativo, estado_implementacion);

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
)
SELECT td.tipo_documental_id,
       vals.codigo,
       vals.estado_implementacion,
       vals.es_operativo,
       vals.plantilla_codigo,
       vals.campos_requeridos::jsonb,
       vals.firma_requerida,
       vals.requiere_numeracion,
       vals.flujo_aprobacion,
       vals.admite_autonomo,
       vals.requiere_expediente,
       vals.admite_expediente,
       vals.entrega_tipo,
       vals.estados_permitidos::jsonb,
       vals.formato_numeracion,
       vals.prefijo_titulo_pdf,
       false,
       vals.observaciones
  FROM (VALUES
    ('MEM',      'OPERATIVO',       true,  'MEMORANDO_A4_V1',      '["area_emisora_id","area_destinataria_id","asunto","cuerpo"]', true,  true,  'AUTORIDAD_UNIDAD',     true,  false, true,  'INTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'MEMORANDO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}', 'MEMORANDO',                'Operativo para coordinación interna y sustento de actuaciones'),
    ('INF',      'OPERATIVO',       true,  'INFORME_A4_V1',        '["area_emisora_id","area_destinataria_id","asunto","cuerpo"]', true,  true,  'AUTORIDAD_UNIDAD',     true,  false, true,  'INTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'INFORME N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',   'INFORME INSTITUCIONAL',    'Operativo para informes ordinarios con numeración y firma institucional'),
    ('PROV',     'OPERATIVO',       true,  'PROVEIDO_A4_V1',       '["area_emisora_id","area_destinataria_id","asunto","cuerpo","expediente_id"]', false, false, 'DIRECTO_CON_CUSTODIA', false, true,  true,  'INTERNA', '["BORRADOR","EMITIDO","ANULADO"]',                           NULL,                                                      'PROVEÍDO INSTITUCIONAL',   'Operativo sin firma criptográfica ni numeración correlativa; sustenta actuaciones de expediente'),
    ('MEM_MULT', 'EN_DISENO',       false, 'MEM_MULTIPLE_A4_V1',   '["area_emisora_id","destinatarios_multiples","asunto","cuerpo"]', true, true, 'AUTORIDAD_UNIDAD',    true,  false, true,  'INTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'MEMORANDO MÚLTIPLE N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}', 'MEMORANDO MÚLTIPLE', 'Pendiente de tabla multi-destinatario e historial de entregas múltiples'),
    ('INF_TEC',  'EN_DISENO',       false, 'INFORME_TECNICO_A4_V1','["area_emisora_id","area_destinataria_id","asunto","cuerpo","conclusiones"]', true, true, 'AUTORIDAD_UNIDAD', true, false, true, 'INTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'INFORME TÉCNICO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}', 'INFORME TÉCNICO', 'Pendiente de esquema estructurado de dictamen técnico y anexos'),
    ('OFI',      'EN_DISENO',       false, 'OFICIO_A4_V1',         '["area_emisora_id","destinatario_externo","asunto","cuerpo"]', true,  true,  'FIRMA_DIRECTIVA',      true,  false, true,  'EXTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'OFICIO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',    'OFICIO INSTITUCIONAL',     'Pendiente de directorio externo, canal de salida externa y aprobación oficial'),
    ('CART',     'EN_DISENO',       false, 'CARTA_A4_V1',          '["area_emisora_id","destinatario_externo","asunto","cuerpo"]', true,  true,  'FIRMA_DIRECTIVA',      true,  false, true,  'EXTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'CARTA N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',     'CARTA INSTITUCIONAL',      'Pendiente de directorio externo y flujo de notificación externa'),
    ('RES',      'EN_DISENO',       false, 'RESOLUCION_A4_V1',     '["area_emisora_id","asunto","vistos","considerando","resuelve"]', true, true, 'FIRMA_DIRECTIVA',     true,  false, true,  'MIXTA',   '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'RESOLUCIÓN N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}', 'RESOLUCIÓN INSTITUCIONAL', 'En RutaDoc los actos resolutivos de expediente usan POST /api/v1/expedientes/:id/resolver (sigd_doc.resolucion); unificación DocuCore en diseño'),
    ('ACTA',     'EN_DISENO',       false, 'ACTA_A4_V1',           '["area_emisora_id","asunto","participantes","acuerdos"]',        true,  true,  'MULTIFIRMA',           true,  false, true,  'INTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'ACTA N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',      'ACTA INSTITUCIONAL',       'Pendiente de flujo multifirma y registro de asistentes'),
    ('CONST',    'EN_DISENO',       false, 'CONSTANCIA_A4_V1',     '["area_emisora_id","beneficiario","asunto","cuerpo"]',         true,  true,  'AUTORIDAD_UNIDAD',     true,  false, true,  'EXTERNA', '["BORRADOR","PENDIENTE_FIRMA","FIRMADO","EMITIDO","ANULADO"]', 'CONSTANCIA N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}','CONSTANCIA',               'Pendiente de formato de emisión al administrado y casilla'),
    ('SOL',      'SOLO_EXPEDIENTE', false, 'SOLICITUD_EXTERNA_V1', '["asunto"]',                                                   false, false, 'NO_APLICA',            false, true,  true,  'EXTERNA', '["BORRADOR","EMITIDO"]',                                     NULL,                                                      'SOLICITUD',                'Documento de ingreso ciudadano en Mesa de Partes / TramiCore')
  ) AS vals(
    codigo, estado_implementacion, es_operativo, plantilla_codigo, campos_requeridos,
    firma_requerida, requiere_numeracion, flujo_aprobacion, admite_autonomo,
    requiere_expediente, admite_expediente, entrega_tipo, estados_permitidos,
    formato_numeracion, prefijo_titulo_pdf, observaciones
  )
  JOIN sigd_doc.tipo_documento td ON td.codigo = vals.codigo
ON CONFLICT (tipo_documental_id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Plantillas documentales versionadas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_doc.plantilla_documental (
  plantilla_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo               VARCHAR(60) NOT NULL,
  version              INTEGER NOT NULL DEFAULT 1,
  tipo_documental_id   UUID NOT NULL,
  titulo_encabezado    VARCHAR(120) NOT NULL,
  subtitulo_encabezado VARCHAR(160) NOT NULL,
  esquema_campos       JSONB NOT NULL DEFAULT '{}'::jsonb,
  vigente              BOOLEAN NOT NULL DEFAULT true,
  aprobado_oficial     BOOLEAN NOT NULL DEFAULT false,
  creado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_plantilla_tipo_doc FOREIGN KEY (tipo_documental_id)
    REFERENCES sigd_doc.tipo_documento(tipo_documental_id) ON DELETE RESTRICT,
  CONSTRAINT uq_plantilla_codigo_version UNIQUE (codigo, version),
  CONSTRAINT chk_plantilla_version_pos CHECK (version >= 1),
  CONSTRAINT chk_plantilla_esquema_obj CHECK (jsonb_typeof(esquema_campos) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_plantilla_doc_tipo
  ON sigd_doc.plantilla_documental(tipo_documental_id, vigente);

INSERT INTO sigd_doc.plantilla_documental (
  codigo, version, tipo_documental_id, titulo_encabezado, subtitulo_encabezado, esquema_campos, vigente, aprobado_oficial
)
SELECT c.plantilla_codigo,
       1,
       c.tipo_documental_id,
       c.prefijo_titulo_pdf,
       CASE
         WHEN c.codigo = 'PROV' THEN 'ACTUACIÓN INTERNA DE IMPULSO PROCEDIMENTAL'
         WHEN c.entrega_tipo = 'EXTERNA' THEN 'DOCUMENTO INSTITUCIONAL EXTERNO'
         ELSE 'DOCUMENTO INTERNO INSTITUCIONAL'
       END,
       jsonb_build_object(
         'camposRequeridos', c.campos_requeridos,
         'requiereNumeracion', c.requiere_numeracion,
         'firmaRequerida', c.firma_requerida
       ),
       c.es_operativo,
       false
  FROM sigd_doc.configuracion_tipo_documento c
 WHERE c.estado_implementacion <> 'SOLO_EXPEDIENTE'
ON CONFLICT (codigo, version) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Matriz de políticas documentales por unidad orgánica (ltree consciente)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_doc.politica_documental_unidad (
  politica_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id                  UUID NOT NULL,
  aplica_subarbol          BOOLEAN NOT NULL DEFAULT false,
  tipo_documental_id       UUID NOT NULL,
  accion                   VARCHAR(30) NOT NULL,
  roles_permitidos         JSONB NOT NULL DEFAULT '[]'::jsonb,
  requiere_autoridad_firma BOOLEAN NOT NULL DEFAULT false,
  alcance                  VARCHAR(30) NOT NULL DEFAULT 'PROPIA',
  aprobado_oficial         BOOLEAN NOT NULL DEFAULT false,
  vigente                  BOOLEAN NOT NULL DEFAULT true,
  observaciones            TEXT,
  creado_en                TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en           TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_politica_doc_area FOREIGN KEY (area_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT fk_politica_doc_tipo FOREIGN KEY (tipo_documental_id)
    REFERENCES sigd_doc.tipo_documento(tipo_documental_id) ON DELETE RESTRICT,
  CONSTRAINT uq_politica_area_tipo_accion UNIQUE (area_id, tipo_documental_id, accion),
  CONSTRAINT chk_politica_accion CHECK (
    accion IN ('REDACTAR', 'REVISAR', 'PREPARAR_FIRMA', 'FIRMAR', 'EMITIR', 'ENVIAR', 'RECEPCIONAR', 'CONSULTAR')
  ),
  CONSTRAINT chk_politica_alcance CHECK (
    alcance IN ('PROPIA', 'SUBARBOL', 'INTER_AREA', 'INSTITUCIONAL')
  ),
  CONSTRAINT chk_politica_roles_array CHECK (jsonb_typeof(roles_permitidos) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_politica_doc_area
  ON sigd_doc.politica_documental_unidad(area_id) WHERE vigente = true;

CREATE INDEX IF NOT EXISTS idx_politica_doc_tipo
  ON sigd_doc.politica_documental_unidad(tipo_documental_id) WHERE vigente = true;

-- Propuesta técnica base (aprobado_oficial = false) para áreas clave y jerarquía SDA -> subáreas.
-- Nunca convierte adscripción en facultad de firma: preparar/firmar/emitir sigue exigiendo autoridad explícita.
WITH politicas_seed(area_codigo, tipo_codigo, aplica_subarbol, accion, roles_json, req_firma, alcance, obs) AS (
  VALUES
    -- Dirección General (DIR): cobertura directa y supervisión de lectura en subárbol si aplica
    ('DIR', 'MEM',  false, 'REDACTAR',       '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'INTER_AREA',    'Propuesta técnica pendiente de aprobación oficial'),
    ('DIR', 'MEM',  false, 'PREPARAR_FIRMA', '["DIRECTOR","SECRETARIO"]',                true,  'PROPIA',        'Requiere facultad explícita de firma/despacho en DIR'),
    ('DIR', 'MEM',  false, 'FIRMAR',         '["DIRECTOR"]',                             true,  'PROPIA',        'Requiere facultad explícita de firma'),
    ('DIR', 'MEM',  false, 'EMITIR',         '["DIRECTOR","SECRETARIO"]',                true,  'INTER_AREA',    'Emisión oficial tras firma válida'),
    ('DIR', 'MEM',  false, 'RECEPCIONAR',    '["DIRECTOR","SECRETARIO"]',                false, 'INTER_AREA',    'Recepción institucional en DIR'),
    ('DIR', 'MEM',  true,  'CONSULTAR',      '["DIRECTOR","SECRETARIO"]',                false, 'SUBARBOL',      'Supervisión explícita en subárbol ltree solo lectura'),
    ('DIR', 'INF',  false, 'REDACTAR',       '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'INTER_AREA',    'Propuesta técnica pendiente de aprobación oficial'),
    ('DIR', 'INF',  false, 'PREPARAR_FIRMA', '["DIRECTOR","SECRETARIO"]',                true,  'PROPIA',        'Requiere facultad de firma en DIR'),
    ('DIR', 'INF',  false, 'FIRMAR',         '["DIRECTOR"]',                             true,  'PROPIA',        'Requiere facultad explícita de firma'),
    ('DIR', 'INF',  false, 'EMITIR',         '["DIRECTOR","SECRETARIO"]',                true,  'INTER_AREA',    'Emisión oficial tras firma válida'),
    ('DIR', 'INF',  false, 'RECEPCIONAR',    '["DIRECTOR","SECRETARIO"]',                false, 'INTER_AREA',    'Recepción en DIR'),
    ('DIR', 'PROV', false, 'REDACTAR',       '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'PROPIA',        'Proveído sin firma criptográfica en actuación de expediente'),
    ('DIR', 'PROV', false, 'EMITIR',         '["DIRECTOR","SECRETARIO"]',                false, 'PROPIA',        'Consolidación directa con custodia activa'),

    -- Subdirección Académica (SDA): aplica_subarbol = true SOLO para redacción/consulta/recepción donde explícitamente se habilite;
    -- preparar/firmar/emitir NO se heredan por defecto hacia subáreas (aplica_subarbol = false).
    ('SDA', 'MEM',  false, 'REDACTAR',       '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'INTER_AREA',    'Piloto SDA; propuesta pendiente de aprobación oficial'),
    ('SDA', 'MEM',  false, 'PREPARAR_FIRMA', '["DIRECTOR","SECRETARIO"]',                true,  'PROPIA',        'Requiere facultad de firma/despacho específica en SDA'),
    ('SDA', 'MEM',  false, 'FIRMAR',         '["DIRECTOR","SECRETARIO"]',                true,  'PROPIA',        'Requiere autoridad explícita en BD'),
    ('SDA', 'MEM',  false, 'EMITIR',         '["DIRECTOR","SECRETARIO"]',                true,  'INTER_AREA',    'Emisión oficial tras firma válida'),
    ('SDA', 'MEM',  true,  'RECEPCIONAR',    '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'SUBARBOL',      'Recepción habilitada explícitamente en SDA y subunidades académicas'),
    ('SDA', 'MEM',  true,  'CONSULTAR',      '["DIRECTOR","SECRETARIO"]',                false, 'SUBARBOL',      'Consulta jerárquica explícita de jefatura SDA sobre subárbol'),
    ('SDA', 'INF',  true,  'REDACTAR',       '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'SUBARBOL',      'Redacción de informes en SDA y coordinaciones dependientes'),
    ('SDA', 'INF',  false, 'PREPARAR_FIRMA', '["DIRECTOR","SECRETARIO"]',                true,  'PROPIA',        'Solo jefatura/despacho acreditado en SDA'),
    ('SDA', 'INF',  false, 'FIRMAR',         '["DIRECTOR","SECRETARIO"]',                true,  'PROPIA',        'Requiere autoridad explícita en BD'),
    ('SDA', 'INF',  false, 'EMITIR',         '["DIRECTOR","SECRETARIO"]',                true,  'INTER_AREA',    'Emisión oficial desde SDA'),
    ('SDA', 'INF',  true,  'RECEPCIONAR',    '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'SUBARBOL',      'Recepción en SDA y subunidades'),
    ('SDA', 'PROV', true,  'REDACTAR',       '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'SUBARBOL',      'Proveído de pase en SDA y coordinaciones'),
    ('SDA', 'PROV', true,  'EMITIR',         '["DIRECTOR","SECRETARIO"]',                false, 'SUBARBOL',      'Consolidación de proveído con custodia activa'),

    -- Centro de Idiomas (CI): SIN jefatura inventada; puede recibir y redactar si se habilita personal, firma estricta
    ('CI',  'MEM',  false, 'REDACTAR',       '["SECRETARIO","ESPECIALISTA"]',            false, 'PROPIA',        'Sin jefatura designada en sigd_org; firma bloqueada sin autoridad explícita'),
    ('CI',  'MEM',  false, 'RECEPCIONAR',    '["DIRECTOR","SECRETARIO","ESPECIALISTA"]', false, 'PROPIA',        'Unidad destinataria piloto SDA -> CI'),
    ('CI',  'PROV', false, 'REDACTAR',       '["SECRETARIO","ESPECIALISTA"]',            false, 'PROPIA',        'Proveído interno si posee custodia activa'),

    -- Secretaría Académica, Mesa de Partes y Tesorería
    ('SEC_ACAD', 'MEM',  false, 'REDACTAR',  '["SECRETARIO","ESPECIALISTA"]',            false, 'PROPIA',        'Propuesta técnica pendiente de aprobación oficial'),
    ('SEC_ACAD', 'INF',  false, 'REDACTAR',  '["SECRETARIO","ESPECIALISTA"]',            false, 'PROPIA',        'Propuesta técnica pendiente de aprobación oficial'),
    ('SEC_ACAD', 'PROV', false, 'REDACTAR',  '["SECRETARIO","ESPECIALISTA"]',            false, 'PROPIA',        'Propuesta técnica pendiente de aprobación oficial'),
    ('MP',       'PROV', false, 'REDACTAR',  '["MESA_PARTES","SECRETARIO"]',             false, 'PROPIA',        'Proveído de derivación desde Mesa de Partes'),
    ('MP',       'PROV', false, 'EMITIR',    '["MESA_PARTES","SECRETARIO"]',             false, 'PROPIA',        'Consolidación de proveído de Mesa de Partes'),
    ('TES',      'INF',  false, 'REDACTAR',  '["DIRECTOR","SECRETARIO"]',                false, 'PROPIA',        'Informes de recaudación/devolución solo personal administrativo autorizado')
)
INSERT INTO sigd_doc.politica_documental_unidad (
  area_id, aplica_subarbol, tipo_documental_id, accion, roles_permitidos, requiere_autoridad_firma, alcance, aprobado_oficial, vigente, observaciones
)
SELECT a.area_id,
       ps.aplica_subarbol,
       td.tipo_documental_id,
       ps.accion,
       ps.roles_json::jsonb,
       ps.req_firma,
       ps.alcance,
       false,
       true,
       ps.obs
  FROM politicas_seed ps
  JOIN sigd_org.area a ON a.codigo = ps.area_codigo AND a.vigente = true
  JOIN sigd_doc.tipo_documento td ON td.codigo = ps.tipo_codigo AND td.vigente = true
ON CONFLICT (area_id, tipo_documental_id, accion) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Reglas de sustento documental para actuaciones RutaDoc
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sigd_doc.regla_actuacion_documental_rutadoc (
  regla_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  accion_rutadoc       VARCHAR(40) NOT NULL,
  tipo_documental_id   UUID NOT NULL,
  area_origen_id       UUID,
  modo_sustento        VARCHAR(20) NOT NULL DEFAULT 'OPCIONAL',
  exige_estado_minimo  VARCHAR(30) NOT NULL DEFAULT 'EMITIDO',
  vigente              BOOLEAN NOT NULL DEFAULT true,
  aprobado_oficial     BOOLEAN NOT NULL DEFAULT false,
  observaciones        TEXT,
  creado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_regla_rutadoc_tipo FOREIGN KEY (tipo_documental_id)
    REFERENCES sigd_doc.tipo_documento(tipo_documental_id) ON DELETE RESTRICT,
  CONSTRAINT fk_regla_rutadoc_area FOREIGN KEY (area_origen_id)
    REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  CONSTRAINT chk_regla_accion_rutadoc CHECK (
    accion_rutadoc IN ('DERIVAR', 'ENVIAR_A_FIRMA', 'ATENDER', 'OBSERVAR', 'RESOLVER', 'ARCHIVAR')
  ),
  CONSTRAINT chk_regla_modo_sustento CHECK (
    modo_sustento IN ('OBLIGATORIO', 'OPCIONAL', 'NO_REQUIERE')
  ),
  CONSTRAINT chk_regla_estado_minimo CHECK (
    exige_estado_minimo IN ('BORRADOR', 'PENDIENTE_FIRMA', 'FIRMADO', 'EMITIDO')
  )
);

CREATE INDEX IF NOT EXISTS idx_regla_rutadoc_tipo
  ON sigd_doc.regla_actuacion_documental_rutadoc(tipo_documental_id) WHERE vigente = true;

CREATE INDEX IF NOT EXISTS idx_regla_rutadoc_area
  ON sigd_doc.regla_actuacion_documental_rutadoc(area_origen_id) WHERE area_origen_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_regla_rutadoc_accion_tipo_area
  ON sigd_doc.regla_actuacion_documental_rutadoc (
    accion_rutadoc,
    tipo_documental_id,
    COALESCE(area_origen_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

-- Por defecto OPCIONAL para DERIVAR / ENVIAR_A_FIRMA / ATENDER para no romper
-- actuaciones simples vigentes mientras la gobernanza institucional aprueba obligatoriedad.
INSERT INTO sigd_doc.regla_actuacion_documental_rutadoc (
  accion_rutadoc, tipo_documental_id, area_origen_id, modo_sustento, exige_estado_minimo, vigente, aprobado_oficial, observaciones
)
SELECT r.accion_rutadoc, td.tipo_documental_id, NULL::uuid, r.modo_sustento, r.exige_estado_minimo, true, false, r.obs
  FROM (VALUES
    ('DERIVAR',        'MEM',  'OPCIONAL',    'EMITIDO',  'Memorando emitido opcional como sustento de derivación inter-áreas'),
    ('DERIVAR',        'INF',  'OPCIONAL',    'EMITIDO',  'Informe emitido opcional como sustento de derivación'),
    ('DERIVAR',        'PROV', 'OPCIONAL',    'EMITIDO',  'Proveído consolidado opcional de pase inter-áreas'),
    ('ENVIAR_A_FIRMA', 'INF',  'OPCIONAL',    'EMITIDO',  'Informe emitido opcional para elevar expediente a Despacho de Dirección'),
    ('ENVIAR_A_FIRMA', 'MEM',  'OPCIONAL',    'EMITIDO',  'Memorando emitido opcional para elevar expediente a Despacho de Dirección'),
    ('ENVIAR_A_FIRMA', 'PROV', 'OPCIONAL',    'EMITIDO',  'Proveído de elevación opcional para enviar a firma'),
    ('ATENDER',        'INF',  'OPCIONAL',    'EMITIDO',  'Informe emitido opcional adjunto al dictamen técnico'),
    ('OBSERVAR',       'MEM',  'NO_REQUIERE', 'BORRADOR', 'Observación TUPA opera con pliego directo sin documento interno obligatorio')
  ) AS r(accion_rutadoc, tipo_codigo, modo_sustento, exige_estado_minimo, obs)
  JOIN sigd_doc.tipo_documento td ON td.codigo = r.tipo_codigo
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- 6. Vínculo formal Documento Interno <-> Expediente <-> Actuación RutaDoc
-- -----------------------------------------------------------------------------
-- Enlaza documentos internos con movimientos inmutables de sigd_rut.movimiento_tramite
-- mediante FK compuesta (movimiento_fecha_hora, movimiento_id) sin alterar la tabla WORM.
CREATE TABLE IF NOT EXISTS sigd_doc.documento_interno_actuacion_vinculo (
  vinculo_actuacion_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_interno_id         UUID NOT NULL,
  expediente_id                UUID NOT NULL,
  accion_rutadoc               VARCHAR(40) NOT NULL,
  movimiento_id                UUID,
  movimiento_fecha_hora        TIMESTAMPTZ(3),
  estado_documento_al_vincular VARCHAR(30) NOT NULL,
  sha256_documento             CHAR(64),
  clave_idempotencia           VARCHAR(100),
  observacion                  TEXT,
  creado_por                   UUID NOT NULL,
  creado_en                    TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT fk_vinculo_act_doc FOREIGN KEY (documento_interno_id)
    REFERENCES sigd_doc.documento_interno(documento_interno_id) ON DELETE RESTRICT,
  CONSTRAINT fk_vinculo_act_exp FOREIGN KEY (expediente_id)
    REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  CONSTRAINT fk_vinculo_act_usuario FOREIGN KEY (creado_por)
    REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT fk_vinculo_act_movimiento FOREIGN KEY (movimiento_fecha_hora, movimiento_id)
    REFERENCES sigd_rut.movimiento_tramite(fecha_hora, id_movimiento) ON DELETE RESTRICT,
  CONSTRAINT chk_vinculo_act_accion CHECK (
    accion_rutadoc IN ('VINCULACION_BORRADOR', 'DERIVAR', 'ENVIAR_A_FIRMA', 'ATENDER', 'OBSERVAR', 'RESOLVER', 'ARCHIVAR')
  ),
  CONSTRAINT chk_vinculo_act_mov_par CHECK (
    (movimiento_id IS NULL) = (movimiento_fecha_hora IS NULL)
  ),
  CONSTRAINT chk_vinculo_act_sha256 CHECK (
    sha256_documento IS NULL OR sha256_documento ~ '^[0-9a-fA-F]{64}$'
  )
);

CREATE INDEX IF NOT EXISTS idx_vinculo_act_doc
  ON sigd_doc.documento_interno_actuacion_vinculo(documento_interno_id);

CREATE INDEX IF NOT EXISTS idx_vinculo_act_exp_fecha
  ON sigd_doc.documento_interno_actuacion_vinculo(expediente_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_vinculo_act_usuario
  ON sigd_doc.documento_interno_actuacion_vinculo(creado_por);

CREATE INDEX IF NOT EXISTS idx_vinculo_act_movimiento
  ON sigd_doc.documento_interno_actuacion_vinculo(movimiento_fecha_hora, movimiento_id)
  WHERE movimiento_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_vinculo_act_mov_unico
  ON sigd_doc.documento_interno_actuacion_vinculo(documento_interno_id, accion_rutadoc, movimiento_id)
  WHERE movimiento_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_vinculo_act_idempotencia
  ON sigd_doc.documento_interno_actuacion_vinculo(clave_idempotencia)
  WHERE clave_idempotencia IS NOT NULL;

-- Protección WORM para vínculos consolidados con un movimiento RutaDoc
CREATE OR REPLACE FUNCTION sigd_doc.fn_proteger_vinculo_actuacion_worm()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.movimiento_id IS NOT NULL THEN
    RAISE EXCEPTION 'sigd_doc.documento_interno_actuacion_vinculo es inmutable cuando está asociado al movimiento %: % prohibido',
      OLD.movimiento_id, TG_OP
      USING ERRCODE = '23001',
            HINT = 'Los vínculos documentales de actuaciones ejecutadas en RutaDoc no pueden modificarse ni eliminarse.';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_vinculo_actuacion_worm ON sigd_doc.documento_interno_actuacion_vinculo;
CREATE TRIGGER tr_proteger_vinculo_actuacion_worm
  BEFORE UPDATE OR DELETE ON sigd_doc.documento_interno_actuacion_vinculo
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.fn_proteger_vinculo_actuacion_worm();

-- -----------------------------------------------------------------------------
-- 7. Adaptación segura de regla de numeración por tipo documental en documento_interno
-- -----------------------------------------------------------------------------
-- Permite tipos sin numeración correlativa (ej. PROV) manteniendo obligatoriedad
-- estricta de número y correlativo para tipos numerados (MEM, INF) mediante trigger.
ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_borrador;

ALTER TABLE sigd_doc.documento_interno
  ADD CONSTRAINT chk_doc_interno_borrador CHECK (
    (estado = 'BORRADOR' AND numero_documento IS NULL AND numero_correlativo IS NULL AND emitido_en IS NULL AND emitido_por IS NULL)
    OR
    (estado IN ('PENDIENTE_FIRMA', 'FIRMADO') AND numero_documento IS NOT NULL AND numero_correlativo > 0 AND anio_fiscal IS NOT NULL AND sigla_emisor IS NOT NULL)
    OR
    (estado = 'EMITIDO' AND (numero_correlativo IS NULL OR numero_correlativo > 0))
    OR
    (estado = 'ANULADO' AND motivo_anulacion IS NOT NULL AND anulado_en IS NOT NULL AND anulado_por IS NOT NULL)
  ) NOT VALID;

ALTER TABLE sigd_doc.documento_interno
  VALIDATE CONSTRAINT chk_doc_interno_borrador;

CREATE OR REPLACE FUNCTION sigd_doc.fn_validar_regla_numeracion_documento_interno()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, sigd_doc, pg_temp
AS $$
DECLARE
  v_req_num BOOLEAN := true;
BEGIN
  SELECT COALESCE(c.requiere_numeracion, true)
    INTO v_req_num
    FROM sigd_doc.configuracion_tipo_documento c
   WHERE c.tipo_documental_id = NEW.tipo_documental_id;

  v_req_num := COALESCE(v_req_num, true);

  IF NEW.estado = 'EMITIDO' AND v_req_num THEN
    IF NEW.numero_documento IS NULL OR NEW.numero_correlativo IS NULL OR NEW.numero_correlativo <= 0
       OR NEW.anio_fiscal IS NULL OR NEW.sigla_emisor IS NULL THEN
      RAISE EXCEPTION 'NUMERACION_OBLIGATORIA_TIPO_DOCUMENTAL: El tipo % exige número oficial, correlativo, año fiscal y sigla al emitirse.',
        NEW.tipo_documental_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.estado = 'EMITIDO' AND NOT v_req_num THEN
    IF NEW.emitido_en IS NULL OR NEW.emitido_por IS NULL THEN
      RAISE EXCEPTION 'EMISION_SIN_ACTOR_O_FECHA: Todo documento consolidado/emitido requiere emitido_por y emitido_en.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_validar_regla_numeracion_doc_interno ON sigd_doc.documento_interno;
CREATE TRIGGER tr_validar_regla_numeracion_doc_interno
  BEFORE INSERT OR UPDATE OF estado, tipo_documental_id, numero_documento, numero_correlativo, anio_fiscal, sigla_emisor, emitido_por, emitido_en
  ON sigd_doc.documento_interno
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.fn_validar_regla_numeracion_documento_interno();

-- -----------------------------------------------------------------------------
-- 8. Privilegios mínimos al rol operativo sigd_app
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT ON TABLE sigd_doc.configuracion_tipo_documento TO sigd_app;
    GRANT SELECT ON TABLE sigd_doc.plantilla_documental TO sigd_app;
    GRANT SELECT ON TABLE sigd_doc.politica_documental_unidad TO sigd_app;
    GRANT SELECT ON TABLE sigd_doc.regla_actuacion_documental_rutadoc TO sigd_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE sigd_doc.documento_interno_actuacion_vinculo TO sigd_app;
  END IF;
END $$;
