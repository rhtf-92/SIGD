-- Migración 42 (B_JACOBO — sigd_jacobo_demo):
-- Base documental de plantillas extensibles, clasificación explícita en sigd_doc.tipo_documento,
-- borradores y documentos institucionales con ciclo de 14 estados, sustitución e inmutabilidad WORM,
-- actores diferenciados (redactor, autoridad emisora, revisor, aprobador, firmante) y correlativos
-- multi-serie configurables con reserva atómica sin reciclaje.
--
-- Regla DDL > 21: Sin BEGIN ni COMMIT explícitos en nivel superior.

-- 1. Clasificación explícita de tipos documentales en sigd_doc.tipo_documento (sin duplicar ni reclasificar históricos)
INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
VALUES
  ('RESOLUCION_DIRECTORAL', 'Resolución Directoral', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('MEMORANDUM', 'Memorándum', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('MEMORANDUM_MULTIPLE', 'Memorándum múltiple', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('OFICIO', 'Oficio', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('OFICIO_MULTIPLE', 'Oficio múltiple', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('INFORME', 'Informe', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('DICTAMEN', 'Dictamen', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('PROVEIDO_DERIVACION', 'Proveído de derivación', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('ACTA', 'Acta institucional', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CONSTANCIA', 'Constancia', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CERTIFICADO', 'Certificado institucional', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CONSTANCIA_EXPEDITO', 'Constancia de expedito', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('DOCUMENTO_ENTREGA', 'Documento de entrega', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('AUTORIZACION_ALQUILER', 'Autorización de alquiler', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('CERTIFICADO_IDIOMAS', 'Certificado de idiomas', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('PAPELETA_ENTREGA', 'Papeleta de entrega', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('ACUSE_RECEPCION', 'Acuse de recepción', 'pdf', 'application/pdf', 25, FALSE, TRUE)
ON CONFLICT (codigo) DO NOTHING;

-- 2. Catálogo extensible de plantillas documentales (diferenciado de sigd_doc.tipo_documento)
CREATE TABLE IF NOT EXISTS sigd_doc.plantilla_documento (
  plantilla_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo VARCHAR(60) NOT NULL UNIQUE,
  nombre VARCHAR(160) NOT NULL,
  categoria VARCHAR(60) NOT NULL,
  clase_documental VARCHAR(40) NOT NULL DEFAULT 'COMUNICACION_OFICIAL',
  estado_aprobacion VARCHAR(50) NOT NULL DEFAULT 'BORRADOR_TECNICO_PENDIENTE_APROBACION',
  es_oficial BOOLEAN NOT NULL DEFAULT FALSE,
  patron_nomenclatura VARCHAR(120) NOT NULL DEFAULT '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}',
  prefijo_serie VARCHAR(30) NOT NULL,
  campos_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_plantilla_estado CHECK (
    estado_aprobacion IN ('BORRADOR_TECNICO_PENDIENTE_APROBACION', 'APROBADA_OFICIAL', 'ARCHIVADA')
  ),
  CONSTRAINT chk_plantilla_clase_documental CHECK (
    clase_documental IN (
      'DOCUMENTO_TRABAJO',
      'BORRADOR',
      'REGISTRO_OPERATIVO',
      'ACUSE_AUTOMATICO',
      'COMUNICACION_OFICIAL',
      'ACTO_RESOLUTIVO',
      'CERTIFICACION_ACADEMICA'
    )
  )
);

-- 3. Registro multi-serie de correlativos oficiales por institución + tipo + área + año + prefijo
CREATE TABLE IF NOT EXISTS sigd_doc.correlativo_serie (
  serie_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  tipo_codigo VARCHAR(60) NOT NULL,
  area_codigo VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
  anio INTEGER NOT NULL CHECK (anio BETWEEN 2020 AND 2100),
  prefijo_serie VARCHAR(40) NOT NULL,
  patron_nomenclatura VARCHAR(120) NOT NULL DEFAULT '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}',
  ultimo_correlativo INTEGER NOT NULL DEFAULT 0 CHECK (ultimo_correlativo >= 0),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_correlativo_serie_compuesto UNIQUE (institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie)
);

-- 4. Documentos institucionales persistidos con ciclo completo, actores diferenciados y sustitución WORM
CREATE TABLE IF NOT EXISTS sigd_doc.documento_institucional (
  documento_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  tipo_codigo VARCHAR(60) NOT NULL,
  expediente_id UUID NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  cut_referencia VARCHAR(40) NULL,
  creado_por UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  autoridad_emisora_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  revisado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  aprobado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  aprobado_en TIMESTAMPTZ NULL,
  area_emisora_codigo VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
  emisor_nombre VARCHAR(220) NOT NULL,
  emisor_cargo VARCHAR(180) NULL,
  destinatario VARCHAR(300) NOT NULL,
  cargo_destinatario VARCHAR(180) NULL,
  destinatarios_multiples JSONB NOT NULL DEFAULT '[]'::jsonb,
  asunto VARCHAR(500) NOT NULL,
  referencia VARCHAR(250) NULL,
  cuerpo TEXT NOT NULL,
  antecedentes TEXT NULL,
  conclusiones TEXT NULL,
  estado VARCHAR(40) NOT NULL DEFAULT 'BORRADOR',
  -- Correlativo oficial NUNCA se asigna en estados pre-reserva: solo al reservar para emisión/firma.
  serie_id UUID NULL REFERENCES sigd_doc.correlativo_serie(serie_id) ON DELETE RESTRICT,
  numero_correlativo INTEGER NULL,
  numero_oficial VARCHAR(140) NULL,
  fecha_documento DATE NOT NULL DEFAULT CURRENT_DATE,
  reservado_en TIMESTAMPTZ NULL,
  emitido_en TIMESTAMPTZ NULL,
  entregado_en TIMESTAMPTZ NULL,
  archivado_en TIMESTAMPTZ NULL,
  firmado_en TIMESTAMPTZ NULL,
  firmado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  s3_bucket VARCHAR(120) NULL,
  s3_key VARCHAR(500) NULL,
  sha256_pdf CHAR(64) NULL,
  firmado_pdf_sha256 CHAR(64) NULL,
  anulado_en TIMESTAMPTZ NULL,
  motivo_anulacion TEXT NULL,
  documento_reemplazado_id UUID NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  motivo_sustitucion TEXT NULL,
  autoridad_sustitucion_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  sustituido_en TIMESTAMPTZ NULL,
  ultimo_fallo_firma TEXT NULL,
  fecha_ultimo_fallo TIMESTAMPTZ NULL,
  version INTEGER NOT NULL DEFAULT 1,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_doc_inst_estado CHECK (
    estado IN (
      'ELABORACION',
      'BORRADOR',
      'EN_REVISION',
      'OBSERVADO',
      'CORREGIDO',
      'APROBADO',
      'RESERVADO_PARA_FIRMA',
      'FALLO_FIRMA',
      'FIRMADO',
      'EMITIDO',
      'ENTREGADO',
      'ARCHIVADO',
      'ANULADO',
      'SUSTITUIDO'
    )
  ),
  CONSTRAINT chk_doc_inst_correlativo_no_borrador CHECK (
    (
      estado IN ('ELABORACION', 'BORRADOR', 'EN_REVISION', 'OBSERVADO', 'CORREGIDO', 'APROBADO')
      AND numero_correlativo IS NULL
      AND numero_oficial IS NULL
      AND serie_id IS NULL
    )
    OR (
      estado IN ('RESERVADO_PARA_FIRMA', 'FALLO_FIRMA', 'FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'ANULADO', 'SUSTITUIDO')
    )
  ),
  CONSTRAINT chk_doc_inst_no_autosustitucion CHECK (
    documento_reemplazado_id IS NULL OR documento_reemplazado_id <> documento_id
  ),
  CONSTRAINT chk_doc_inst_sustitucion_completa CHECK (
    documento_reemplazado_id IS NULL
    OR (
      motivo_sustitucion IS NOT NULL
      AND length(trim(motivo_sustitucion)) >= 10
      AND autoridad_sustitucion_id IS NOT NULL
    )
  )
);

-- Un correlativo oficial reservado en una serie jamás se duplica ni se recicla (incluso si el documento se anula).
CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_inst_correlativo_serie_numero
  ON sigd_doc.documento_institucional (serie_id, numero_correlativo)
  WHERE serie_id IS NOT NULL AND numero_correlativo IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_doc_inst_reemplaza_unico
  ON sigd_doc.documento_institucional (documento_reemplazado_id)
  WHERE documento_reemplazado_id IS NOT NULL AND estado <> 'ANULADO';

CREATE INDEX IF NOT EXISTS idx_doc_inst_bandeja
  ON sigd_doc.documento_institucional (creado_por, estado, actualizado_en DESC);

CREATE INDEX IF NOT EXISTS idx_doc_inst_expediente
  ON sigd_doc.documento_institucional (expediente_id)
  WHERE expediente_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doc_inst_reemplazado
  ON sigd_doc.documento_institucional (documento_reemplazado_id)
  WHERE documento_reemplazado_id IS NOT NULL;

-- 5. Bitácora inmutable de eventos y sustituciones del documento institucional
CREATE TABLE IF NOT EXISTS sigd_doc.documento_institucional_evento (
  evento_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_id UUID NOT NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  tipo_evento VARCHAR(60) NOT NULL,
  estado_anterior VARCHAR(40) NULL,
  estado_nuevo VARCHAR(40) NULL,
  detalle TEXT NOT NULL,
  actor_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_doc_inst_evento_doc
  ON sigd_doc.documento_institucional_evento (documento_id, creado_en DESC);

-- 6. Trigger de inmutabilidad WORM, integridad de sustitución (anti-ciclos y compatibilidad) y protección de PDF firmado
CREATE OR REPLACE FUNCTION sigd_doc.proteger_inmutabilidad_documento_emitido()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m42$
DECLARE
  v_orig_inst UUID;
  v_orig_tipo VARCHAR(60);
  v_hay_ciclo BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.estado IN ('ELABORACION', 'BORRADOR')
       AND OLD.numero_correlativo IS NULL
       AND OLD.numero_oficial IS NULL
       AND OLD.serie_id IS NULL
       AND OLD.documento_reemplazado_id IS NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Prohibido eliminar documentos institucionales en estado % o con correlativo/sustitución; utilice anulación o sustitución auditada.', OLD.estado;
  END IF;

  -- Validación de sustitución: compatibilidad institucional/documental y prohibición de ciclos
  IF NEW.documento_reemplazado_id IS NOT NULL THEN
    IF NEW.documento_reemplazado_id = NEW.documento_id THEN
      RAISE EXCEPTION 'Autosustitución prohibida para documento %.', NEW.documento_id;
    END IF;

    SELECT institucion_id, tipo_codigo
      INTO v_orig_inst, v_orig_tipo
      FROM sigd_doc.documento_institucional
     WHERE documento_id = NEW.documento_reemplazado_id;

    IF v_orig_inst IS NULL THEN
      RAISE EXCEPTION 'El documento reemplazado % no existe.', NEW.documento_reemplazado_id;
    END IF;

    IF v_orig_inst <> NEW.institucion_id OR v_orig_tipo <> NEW.tipo_codigo THEN
      RAISE EXCEPTION 'Incompatibilidad institucional o documental en sustitución: esperado (%, %), recibido (%, %).',
        v_orig_inst, v_orig_tipo, NEW.institucion_id, NEW.tipo_codigo;
    END IF;

    WITH RECURSIVE cadena(doc_id, prof) AS (
      SELECT NEW.documento_reemplazado_id, 1
      UNION ALL
      SELECT d.documento_reemplazado_id, c.prof + 1
        FROM sigd_doc.documento_institucional d
        JOIN cadena c ON d.documento_id = c.doc_id
       WHERE d.documento_reemplazado_id IS NOT NULL
         AND c.prof < 100
    )
    SELECT EXISTS (SELECT 1 FROM cadena WHERE doc_id = NEW.documento_id)
      INTO v_hay_ciclo;

    IF v_hay_ciclo THEN
      RAISE EXCEPTION 'Ciclo de sustitución documental detectado para documento %.', NEW.documento_id;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Un correlativo reservado no puede ser borrado ni alterado hacia atrás
    IF OLD.numero_correlativo IS NOT NULL AND (
      NEW.numero_correlativo IS DISTINCT FROM OLD.numero_correlativo
      OR NEW.numero_oficial IS DISTINCT FROM OLD.numero_oficial
      OR NEW.serie_id IS DISTINCT FROM OLD.serie_id
    ) THEN
      RAISE EXCEPTION 'Inmutabilidad de correlativo violada: un número oficial reservado (%) no puede modificarse ni reciclarse.', OLD.numero_oficial;
    END IF;

    -- Protección estricta de documentos firmados, emitidos, entregados, archivados, anulados o sustituidos
    IF OLD.estado IN ('FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'ANULADO', 'SUSTITUIDO') THEN
      IF NEW.asunto IS DISTINCT FROM OLD.asunto
         OR NEW.cuerpo IS DISTINCT FROM OLD.cuerpo
         OR NEW.destinatario IS DISTINCT FROM OLD.destinatario
         OR NEW.cargo_destinatario IS DISTINCT FROM OLD.cargo_destinatario
         OR NEW.destinatarios_multiples IS DISTINCT FROM OLD.destinatarios_multiples
         OR NEW.antecedentes IS DISTINCT FROM OLD.antecedentes
         OR NEW.conclusiones IS DISTINCT FROM OLD.conclusiones
         OR NEW.emisor_nombre IS DISTINCT FROM OLD.emisor_nombre
         OR NEW.emisor_cargo IS DISTINCT FROM OLD.emisor_cargo
         OR NEW.numero_oficial IS DISTINCT FROM OLD.numero_oficial
         OR NEW.numero_correlativo IS DISTINCT FROM OLD.numero_correlativo
         OR NEW.serie_id IS DISTINCT FROM OLD.serie_id
         OR (OLD.firmado_pdf_sha256 IS NOT NULL AND NEW.firmado_pdf_sha256 IS DISTINCT FROM OLD.firmado_pdf_sha256)
         OR (OLD.s3_key IS NOT NULL AND OLD.firmado_pdf_sha256 IS NOT NULL AND NEW.s3_key IS DISTINCT FROM OLD.s3_key)
         OR (OLD.firmado_en IS NOT NULL AND NEW.firmado_en IS DISTINCT FROM OLD.firmado_en)
         OR (OLD.firmado_por IS NOT NULL AND NEW.firmado_por IS DISTINCT FROM OLD.firmado_por)
         OR (OLD.documento_reemplazado_id IS NOT NULL AND NEW.documento_reemplazado_id IS DISTINCT FROM OLD.documento_reemplazado_id) THEN
        RAISE EXCEPTION 'Inmutabilidad documental violada: un documento % no admite modificación de contenido, correlativo ni PDF firmado.', OLD.estado;
      END IF;
    END IF;

    NEW.actualizado_en := now();
  END IF;

  RETURN NEW;
END;
$fn_m42$;

DROP TRIGGER IF EXISTS trg_proteger_inmutabilidad_documento_emitido ON sigd_doc.documento_institucional;
CREATE TRIGGER trg_proteger_inmutabilidad_documento_emitido
  BEFORE INSERT OR UPDATE OR DELETE ON sigd_doc.documento_institucional
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.proteger_inmutabilidad_documento_emitido();

-- Trigger WORM sobre eventos de documento institucional (conserva historial de sustituciones y auditoría)
CREATE OR REPLACE FUNCTION sigd_doc.proteger_evento_documento_institucional()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m42_evt$
BEGIN
  RAISE EXCEPTION 'sigd_doc.documento_institucional_evento es inmutable (WORM): operación % bloqueada.', TG_OP;
END;
$fn_m42_evt$;

DROP TRIGGER IF EXISTS trg_proteger_evento_documento_institucional ON sigd_doc.documento_institucional_evento;
CREATE TRIGGER trg_proteger_evento_documento_institucional
  BEFORE UPDATE OR DELETE ON sigd_doc.documento_institucional_evento
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.proteger_evento_documento_institucional();

-- 7. Semilla de las 18 plantillas base en estado BORRADOR_TECNICO_PENDIENTE_APROBACION (NO oficiales)
INSERT INTO sigd_doc.plantilla_documento (
  codigo, nombre, categoria, clase_documental, estado_aprobacion, es_oficial, patron_nomenclatura, prefijo_serie
)
VALUES
  ('MEMORANDUM', 'Memorándum', 'COMUNICACION_INTERNA', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'MEM-{ANIO}-{AREA}-{CORRELATIVO}', 'MEM'),
  ('MEMORANDUM_MULTIPLE', 'Memorándum múltiple', 'COMUNICACION_INTERNA', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'MEM-MULT-{ANIO}-{AREA}-{CORRELATIVO}', 'MEM-MULT'),
  ('OFICIO', 'Oficio', 'COMUNICACION_EXTERNA', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'OF-{ANIO}-{AREA}-{CORRELATIVO}', 'OF'),
  ('OFICIO_MULTIPLE', 'Oficio múltiple', 'COMUNICACION_EXTERNA', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'OF-MULT-{ANIO}-{AREA}-{CORRELATIVO}', 'OF-MULT'),
  ('INFORME', 'Informe', 'TECNICO_NORMATIVO', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'INF-{ANIO}-{AREA}-{CORRELATIVO}', 'INF'),
  ('DICTAMEN', 'Dictamen', 'TECNICO_NORMATIVO', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'DICT-{ANIO}-{AREA}-{CORRELATIVO}', 'DICT'),
  ('PROVEIDO_DERIVACION', 'Proveído de derivación', 'ADMINISTRATIVO', 'REGISTRO_OPERATIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'PROV-{ANIO}-{AREA}-{CORRELATIVO}', 'PROV'),
  ('ACTA', 'Acta', 'ADMINISTRATIVO', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'ACTA-{ANIO}-{AREA}-{CORRELATIVO}', 'ACTA'),
  ('CONSTANCIA', 'Constancia', 'ACADEMICO', 'CERTIFICACION_ACADEMICA', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'CONST-{ANIO}-{AREA}-{CORRELATIVO}', 'CONST'),
  ('RESOLUCION_DIRECTORAL', 'Resolución directoral', 'ACTO_RESOLUTIVO', 'ACTO_RESOLUTIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'RD-{ANIO}-DG-{CORRELATIVO}', 'RD'),
  ('CERTIFICADO', 'Certificado', 'ACADEMICO', 'CERTIFICACION_ACADEMICA', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'CERT-{ANIO}-{AREA}-{CORRELATIVO}', 'CERT'),
  ('CONSTANCIA_EXPEDITO', 'Constancia de expedito', 'ACADEMICO', 'CERTIFICACION_ACADEMICA', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'CEXP-{ANIO}-{AREA}-{CORRELATIVO}', 'CEXP'),
  ('DOCUMENTO_ENTREGA', 'Documento de entrega', 'ADMINISTRATIVO', 'REGISTRO_OPERATIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'ENT-{ANIO}-{AREA}-{CORRELATIVO}', 'ENT'),
  ('AUTORIZACION_ALQUILER', 'Autorización de alquiler', 'ACTO_RESOLUTIVO', 'ACTO_RESOLUTIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'AUT-ALQ-{ANIO}-DG-{CORRELATIVO}', 'AUT-ALQ'),
  ('CERTIFICADO_ESTUDIOS', 'Certificado de estudios', 'ACADEMICO', 'CERTIFICACION_ACADEMICA', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'CEST-{ANIO}-SEC-{CORRELATIVO}', 'CEST'),
  ('CERTIFICADO_IDIOMAS', 'Certificado de idiomas', 'ACADEMICO', 'CERTIFICACION_ACADEMICA', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'CIDI-{ANIO}-SEC-{CORRELATIVO}', 'CIDI'),
  ('PAPELETA_ENTREGA', 'Papeleta de entrega', 'ADMINISTRATIVO', 'REGISTRO_OPERATIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'PAP-ENT-{ANIO}-{AREA}-{CORRELATIVO}', 'PAP-ENT'),
  ('ACUSE_RECEPCION', 'Acuse de recepción', 'ADMINISTRATIVO', 'ACUSE_AUTOMATICO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'ACUSE-{ANIO}-{AREA}-{CORRELATIVO}', 'ACUSE')
ON CONFLICT (codigo) DO NOTHING;
