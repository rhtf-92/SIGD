-- Migración 50 (B_JACOBO — sigd_jacobo_demo — Etapa 5B Bloque 05):
-- Modelo relacional integral de Comunicación Interna Institucional:
--   1. sigd_doc.comunicacion_institucional (envío institucional, trazabilidad y aislamiento académico)
--   2. sigd_doc.comunicacion_destinatario (entregas independientes por dependencia/usuario, rol PRINCIPAL/COPIA y finalidad)
--   3. sigd_doc.comunicacion_actuacion (bitácora WORM inmutable de recepción, atención, conformidad, cierre y sustitución)
--   4. sigd_doc.documento_relacion (grafo estructurado de continuidad documental anti-ciclos)
--   5. sigd_doc.documento_institucional_adjunto (anexos binarios en MinIO/S3 con bloqueo post-firma/envío)
--   6. sigd_doc.documento_item_solicitud (ítems estructurados inmutables para solicitudes de bienes/materiales)
--   7. sigd_doc.comunicacion_item_atencion (atención por ítem con control de cantidades acumuladas y conformidad)
--   8. Propuesta de tipos y plantillas preliminares (CARTA, SOLICITUD_INTERNA, REQUERIMIENTO_MATERIALES) con es_oficial = FALSE
--
-- Regla DDL > 21: Sin BEGIN ni COMMIT explícitos en nivel superior.
-- Nunca utiliza DROP CASCADE ni modifica migraciones o plantillas históricas aplicadas.

-- ============================================================================
-- 1. Comunicaciones institucionales (cabecera de envío/distribución documental)
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.comunicacion_institucional (
  comunicacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  documento_id UUID NOT NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  version_documento INTEGER NOT NULL CHECK (version_documento >= 1),
  sha256_documento CHAR(64) NOT NULL CHECK (sha256_documento ~ '^[a-fA-F0-9]{64}$'),
  anexos_snapshot_sha256 CHAR(64) NULL CHECK (anexos_snapshot_sha256 IS NULL OR anexos_snapshot_sha256 ~ '^[a-fA-F0-9]{64}$'),
  area_emisora_id UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  area_emisora_codigo VARCHAR(40) NOT NULL,
  area_emisora_nombre_snapshot VARCHAR(220) NOT NULL,
  enviado_por_usuario_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  enviado_por_nombre_snapshot VARCHAR(220) NOT NULL,
  enviado_por_cargo_snapshot VARCHAR(180) NOT NULL,
  nivel_actuacion VARCHAR(20) NOT NULL CHECK (nivel_actuacion IN ('OPERATIVO', 'TECNICO', 'DIRECTIVO')),
  tipo_respaldo_emision VARCHAR(40) NOT NULL CHECK (
    tipo_respaldo_emision IN (
      'CONFIRMACION_AUTENTICADA',
      'APROBACION_INSTITUCIONAL',
      'FIRMA_DIGITAL_DNIE_DEMO',
      'FIRMA_DIGITAL_DNIE_OFICIAL'
    )
  ),
  expediente_id UUID NULL REFERENCES sigd_tra.expediente(expediente_id) ON DELETE RESTRICT,
  cut_referencia VARCHAR(40) NULL,
  asunto_snapshot VARCHAR(500) NOT NULL,
  estado_comunicacion VARCHAR(30) NOT NULL DEFAULT 'ENVIADA' CHECK (
    estado_comunicacion IN (
      'ENVIADA',
      'EN_CURSO',
      'ATENDIDA_PARCIALMENTE',
      'ATENDIDA',
      'FINALIZADA',
      'ARCHIVADA',
      'SUSTITUIDA',
      'DEJADA_SIN_EFECTO'
    )
  ),
  es_demostracion_academica BOOLEAN NOT NULL DEFAULT TRUE,
  emision_oficial BOOLEAN NOT NULL DEFAULT FALSE,
  idempotency_key VARCHAR(120) NOT NULL,
  idempotency_payload_sha256 CHAR(64) NOT NULL CHECK (idempotency_payload_sha256 ~ '^[a-fA-F0-9]{64}$'),
  observacion_envio TEXT NULL,
  enviado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  finalizada_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  finalizada_en TIMESTAMPTZ NULL,
  archivada_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  archivada_en TIMESTAMPTZ NULL,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_com_inst_idempotency UNIQUE (institucion_id, idempotency_key),
  CONSTRAINT chk_com_inst_demo_no_oficial CHECK (
    NOT (es_demostracion_academica = TRUE AND emision_oficial = TRUE)
  ),
  CONSTRAINT chk_com_inst_respaldo_oficial CHECK (
    emision_oficial = FALSE OR tipo_respaldo_emision = 'FIRMA_DIGITAL_DNIE_OFICIAL'
  ),
  CONSTRAINT chk_com_inst_cierre_coherente CHECK (
    (estado_comunicacion <> 'FINALIZADA' OR finalizada_en IS NOT NULL)
    AND (estado_comunicacion <> 'ARCHIVADA' OR archivada_en IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_com_inst_documento
  ON sigd_doc.comunicacion_institucional (documento_id, enviado_en DESC);

CREATE INDEX IF NOT EXISTS idx_com_inst_area_emisora
  ON sigd_doc.comunicacion_institucional (area_emisora_id, estado_comunicacion, enviado_en DESC);

CREATE INDEX IF NOT EXISTS idx_com_inst_enviado_por
  ON sigd_doc.comunicacion_institucional (enviado_por_usuario_id, enviado_en DESC);

CREATE INDEX IF NOT EXISTS idx_com_inst_expediente
  ON sigd_doc.comunicacion_institucional (expediente_id)
  WHERE expediente_id IS NOT NULL;

-- ============================================================================
-- 2. Destinatarios y entregas individuales por comunicación
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.comunicacion_destinatario (
  entrega_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  comunicacion_id UUID NOT NULL REFERENCES sigd_doc.comunicacion_institucional(comunicacion_id) ON DELETE RESTRICT,
  area_destino_id UUID NOT NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  area_destino_codigo VARCHAR(40) NOT NULL,
  area_destino_nombre_snapshot VARCHAR(220) NOT NULL,
  usuario_destino_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  usuario_destino_nombre_snapshot VARCHAR(220) NULL,
  usuario_destino_cargo_snapshot VARCHAR(180) NULL,
  es_envio_nominado BOOLEAN NOT NULL DEFAULT FALSE,
  rol_destinatario VARCHAR(15) NOT NULL CHECK (rol_destinatario IN ('PRINCIPAL', 'COPIA')),
  finalidad VARCHAR(30) NOT NULL CHECK (
    finalidad IN (
      'PARA_CONOCIMIENTO',
      'PARA_ATENCION',
      'PARA_RESPUESTA',
      'PARA_APROBACION',
      'PARA_COORDINACION',
      'PARA_CUMPLIMIENTO'
    )
  ),
  requiere_respuesta_documental BOOLEAN NOT NULL DEFAULT FALSE,
  requiere_conformidad_remitente BOOLEAN NOT NULL DEFAULT FALSE,
  estado_destinatario VARCHAR(40) NOT NULL DEFAULT 'ENTREGADO' CHECK (
    estado_destinatario IN (
      'ENTREGADO',
      'LEIDO',
      'RECEPCION_CONFIRMADA',
      'EN_ATENCION',
      'PENDIENTE_INFO_COMPLEMENTARIA',
      'ATENCION_PARCIAL',
      'RESPONDIDO',
      'ATENDIDO_CONFORME',
      'CERRADO_CONOCIMIENTO',
      'CERRADO_DESFAVORABLE',
      'DEVUELTO',
      'ARCHIVADO',
      'SUSTITUIDO_O_SIN_EFECTO'
    )
  ),
  resultado_atencion VARCHAR(25) NOT NULL DEFAULT 'PENDIENTE' CHECK (
    resultado_atencion IN (
      'NO_APLICA',
      'PENDIENTE',
      'PARCIAL',
      'FAVORABLE',
      'DESFAVORABLE',
      'DEVUELTO'
    )
  ),
  fecha_limite TIMESTAMPTZ NULL,
  leido_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  leido_en TIMESTAMPTZ NULL,
  recibido_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  recibido_por_nombre_snapshot VARCHAR(220) NULL,
  recibido_por_cargo_snapshot VARCHAR(180) NULL,
  recibido_en TIMESTAMPTZ NULL,
  documento_respuesta_principal_id UUID NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  atendido_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  atendido_en TIMESTAMPTZ NULL,
  conformidad_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  conformidad_en TIMESTAMPTZ NULL,
  motivo_devolucion_o_cierre TEXT NULL,
  cerrado_en TIMESTAMPTZ NULL,
  version_concurrencia INTEGER NOT NULL DEFAULT 1 CHECK (version_concurrencia >= 1),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_com_dest_nominado_coherente CHECK (
    es_envio_nominado = (usuario_destino_id IS NOT NULL)
  ),
  CONSTRAINT chk_com_dest_copia_finalidad CHECK (
    rol_destinatario <> 'COPIA' OR finalidad = 'PARA_CONOCIMIENTO'
  ),
  CONSTRAINT chk_com_dest_recepcion_coherente CHECK (
    estado_destinatario IN ('ENTREGADO', 'LEIDO', 'SUSTITUIDO_O_SIN_EFECTO')
    OR (recibido_en IS NOT NULL AND recibido_por_usuario_id IS NOT NULL)
  ),
  CONSTRAINT chk_com_dest_desfavorable_coherente CHECK (
    estado_destinatario <> 'CERRADO_DESFAVORABLE'
    OR (
      resultado_atencion = 'DESFAVORABLE'
      AND (documento_respuesta_principal_id IS NOT NULL OR (motivo_devolucion_o_cierre IS NOT NULL AND length(trim(motivo_devolucion_o_cierre)) >= 10))
    )
  ),
  CONSTRAINT chk_com_dest_devuelto_coherente CHECK (
    estado_destinatario <> 'DEVUELTO'
    OR (
      resultado_atencion = 'DEVUELTO'
      AND motivo_devolucion_o_cierre IS NOT NULL
      AND length(trim(motivo_devolucion_o_cierre)) >= 10
    )
  )
);

-- Previene duplicar entregas al mismo destinatario (dependencia + persona opcional) dentro de la misma comunicación
CREATE UNIQUE INDEX IF NOT EXISTS uq_com_dest_unico_por_envio
  ON sigd_doc.comunicacion_destinatario (
    comunicacion_id,
    area_destino_id,
    COALESCE(usuario_destino_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

CREATE INDEX IF NOT EXISTS idx_com_dest_bandeja_area
  ON sigd_doc.comunicacion_destinatario (area_destino_id, estado_destinatario, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_com_dest_comunicacion
  ON sigd_doc.comunicacion_destinatario (comunicacion_id, rol_destinatario, estado_destinatario);

CREATE INDEX IF NOT EXISTS idx_com_dest_usuario_nominado
  ON sigd_doc.comunicacion_destinatario (usuario_destino_id, estado_destinatario, creado_en DESC)
  WHERE usuario_destino_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_com_dest_plazo_pendiente
  ON sigd_doc.comunicacion_destinatario (fecha_limite)
  WHERE fecha_limite IS NOT NULL AND cerrado_en IS NULL;

-- ============================================================================
-- 3. Bitácora inmutable (WORM) de actuaciones de comunicación
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.comunicacion_actuacion (
  actuacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  comunicacion_id UUID NOT NULL REFERENCES sigd_doc.comunicacion_institucional(comunicacion_id) ON DELETE RESTRICT,
  entrega_id UUID NULL REFERENCES sigd_doc.comunicacion_destinatario(entrega_id) ON DELETE RESTRICT,
  tipo_actuacion VARCHAR(45) NOT NULL CHECK (
    tipo_actuacion IN (
      'ENVIO_REGISTRADO',
      'LECTURA_REGISTRADA',
      'RECEPCION_CONFIRMADA',
      'ATENCION_INICIADA',
      'SOLICITUD_INFO_COMPLEMENTARIA',
      'SUBSANACION_RECIBIDA',
      'ATENCION_PARCIAL_REGISTRADA',
      'RESPUESTA_DOCUMENTAL_VINCULADA',
      'CUMPLIMIENTO_REGISTRADO',
      'CONFORMIDAD_CONFIRMADA',
      'NO_CONFORMIDAD_REGISTRADA',
      'RESPUESTA_DESFAVORABLE_REGISTRADA',
      'DEVOLUCION_ERROR_DESTINO',
      'CIERRE_CONOCIMIENTO',
      'COMUNICACION_FINALIZADA',
      'COMUNICACION_ARCHIVADA',
      'SUSTITUCION_NOTIFICADA',
      'DEJADA_SIN_EFECTO_NOTIFICADA',
      'GESTION_POR_VACANCIA_POSTERIOR'
    )
  ),
  estado_anterior VARCHAR(40) NULL,
  estado_nuevo VARCHAR(40) NOT NULL,
  documento_sustento_id UUID NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  actor_usuario_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  actor_nombre_snapshot VARCHAR(220) NOT NULL,
  actor_cargo_snapshot VARCHAR(180) NOT NULL,
  actor_area_id UUID NULL REFERENCES sigd_org.area(area_id) ON DELETE RESTRICT,
  detalle TEXT NOT NULL,
  metadatos JSONB NOT NULL DEFAULT '{}'::jsonb,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_com_act_comunicacion
  ON sigd_doc.comunicacion_actuacion (comunicacion_id, creado_en ASC);

CREATE INDEX IF NOT EXISTS idx_com_act_entrega
  ON sigd_doc.comunicacion_actuacion (entrega_id, creado_en ASC)
  WHERE entrega_id IS NOT NULL;

-- ============================================================================
-- 4. Grafo de relaciones y continuidad documental (anti-ciclos)
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.documento_relacion (
  relacion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  documento_origen_id UUID NOT NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  documento_destino_id UUID NOT NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  comunicacion_origen_id UUID NULL REFERENCES sigd_doc.comunicacion_institucional(comunicacion_id) ON DELETE RESTRICT,
  entrega_origen_id UUID NULL REFERENCES sigd_doc.comunicacion_destinatario(entrega_id) ON DELETE RESTRICT,
  tipo_relacion VARCHAR(35) NOT NULL CHECK (
    tipo_relacion IN (
      'RESPUESTA',
      'DISPOSICION',
      'DERIVACION_SUSTENTADA',
      'OBSERVACION',
      'SOLICITUD_INFO_COMPLEMENTARIA',
      'SUBSANACION',
      'CUMPLIMIENTO',
      'CONFORMIDAD',
      'REFERENCIA',
      'SUSTITUCION'
    )
  ),
  es_continuidad_formal BOOLEAN NOT NULL DEFAULT TRUE,
  observacion TEXT NULL,
  creado_por UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_doc_rel_no_autoreferencia CHECK (documento_origen_id <> documento_destino_id),
  CONSTRAINT chk_doc_rel_referencia_no_formal CHECK (
    tipo_relacion <> 'REFERENCIA' OR es_continuidad_formal = FALSE
  ),
  CONSTRAINT uq_doc_rel_par_tipo UNIQUE (documento_origen_id, documento_destino_id, tipo_relacion)
);

CREATE INDEX IF NOT EXISTS idx_doc_rel_origen
  ON sigd_doc.documento_relacion (documento_origen_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_doc_rel_destino
  ON sigd_doc.documento_relacion (documento_destino_id, creado_en DESC);

CREATE INDEX IF NOT EXISTS idx_doc_rel_entrega
  ON sigd_doc.documento_relacion (entrega_origen_id)
  WHERE entrega_origen_id IS NOT NULL;

-- ============================================================================
-- 5. Adjuntos binarios de documentos institucionales (custodia en MinIO/S3)
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.documento_institucional_adjunto (
  adjunto_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id UUID NOT NULL REFERENCES sigd_org.institucion(institucion_id) ON DELETE RESTRICT,
  documento_id UUID NOT NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  version_documento INTEGER NOT NULL CHECK (version_documento >= 1),
  nombre_original VARCHAR(260) NOT NULL,
  mime_type_validado VARCHAR(120) NOT NULL,
  magic_bytes VARCHAR(64) NOT NULL,
  categoria_adjunto VARCHAR(40) NOT NULL DEFAULT 'EVIDENCIA_DOCUMENTAL' CHECK (
    categoria_adjunto IN (
      'PDF_DOCUMENTAL',
      'IMAGEN',
      'INFORME_TECNICO',
      'COTIZACION',
      'FOTOGRAFIA',
      'INVENTARIO',
      'EVIDENCIA_DOCUMENTAL',
      'OTRO_AUTORIZADO'
    )
  ),
  tamano_bytes BIGINT NOT NULL CHECK (tamano_bytes > 0 AND tamano_bytes <= 26214400),
  s3_bucket VARCHAR(120) NOT NULL,
  s3_key VARCHAR(500) NOT NULL,
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-fA-F0-9]{64}$'),
  descripcion VARCHAR(300) NULL,
  bloqueado_por_firma_o_envio BOOLEAN NOT NULL DEFAULT FALSE,
  subido_por UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  eliminado_en TIMESTAMPTZ NULL,
  eliminado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  CONSTRAINT uq_doc_inst_adjunto_s3_key UNIQUE (s3_key),
  CONSTRAINT chk_doc_inst_adjunto_eliminado_coherente CHECK (
    (eliminado_en IS NULL AND eliminado_por IS NULL)
    OR (eliminado_en IS NOT NULL AND eliminado_por IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_doc_inst_adjunto_doc_ver
  ON sigd_doc.documento_institucional_adjunto (documento_id, version_documento, creado_en ASC)
  WHERE eliminado_en IS NULL;

-- ============================================================================
-- 6. Ítems estructurados en solicitudes internas de bienes o materiales
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.documento_item_solicitud (
  item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_id UUID NOT NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  version_documento INTEGER NOT NULL CHECK (version_documento >= 1),
  numero_item INTEGER NOT NULL CHECK (numero_item >= 1),
  codigo_bien VARCHAR(60) NULL,
  descripcion VARCHAR(300) NOT NULL,
  unidad_medida VARCHAR(40) NOT NULL,
  cantidad_solicitada NUMERIC(12, 3) NOT NULL CHECK (cantidad_solicitada > 0),
  justificacion TEXT NOT NULL,
  observaciones TEXT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_doc_item_solicitud_num UNIQUE (documento_id, version_documento, numero_item)
);

CREATE INDEX IF NOT EXISTS idx_doc_item_solicitud_doc
  ON sigd_doc.documento_item_solicitud (documento_id, version_documento, numero_item ASC);

-- ============================================================================
-- 7. Atención por ítem (trazabilidad de entregas parciales/totales y conformidad)
-- ============================================================================
CREATE TABLE IF NOT EXISTS sigd_doc.comunicacion_item_atencion (
  item_atencion_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actuacion_id UUID NOT NULL REFERENCES sigd_doc.comunicacion_actuacion(actuacion_id) ON DELETE RESTRICT,
  entrega_id UUID NOT NULL REFERENCES sigd_doc.comunicacion_destinatario(entrega_id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES sigd_doc.documento_item_solicitud(item_id) ON DELETE RESTRICT,
  cantidad_atendida NUMERIC(12, 3) NOT NULL CHECK (cantidad_atendida >= 0),
  cantidad_pendiente_snapshot NUMERIC(12, 3) NOT NULL CHECK (cantidad_pendiente_snapshot >= 0),
  fecha_entrega TIMESTAMPTZ NOT NULL DEFAULT now(),
  responsable_entrega_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  responsable_entrega_nombre_snapshot VARCHAR(220) NOT NULL,
  evidencia_adjunto_id UUID NULL REFERENCES sigd_doc.documento_institucional_adjunto(adjunto_id) ON DELETE RESTRICT,
  documento_entrega_id UUID NULL REFERENCES sigd_doc.documento_institucional(documento_id) ON DELETE RESTRICT,
  resultado_item VARCHAR(25) NOT NULL CHECK (
    resultado_item IN (
      'ATENDIDO_TOTAL',
      'ATENDIDO_PARCIAL',
      'SIN_DISPONIBILIDAD',
      'NO_ATENDIBLE',
      'PENDIENTE'
    )
  ),
  es_actuacion_adicional_justificada BOOLEAN NOT NULL DEFAULT FALSE,
  justificacion_excedente TEXT NULL,
  conformidad_solicitante VARCHAR(20) NOT NULL DEFAULT 'PENDIENTE' CHECK (
    conformidad_solicitante IN ('PENDIENTE', 'CONFORME', 'NO_CONFORME')
  ),
  conformidad_por_usuario_id UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  conformidad_en TIMESTAMPTZ NULL,
  observaciones TEXT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_com_item_atencion_excedente CHECK (
    es_actuacion_adicional_justificada = FALSE
    OR (justificacion_excedente IS NOT NULL AND length(trim(justificacion_excedente)) >= 10)
  ),
  CONSTRAINT chk_com_item_atencion_conformidad CHECK (
    conformidad_solicitante = 'PENDIENTE'
    OR (conformidad_por_usuario_id IS NOT NULL AND conformidad_en IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_com_item_atencion_entrega_item
  ON sigd_doc.comunicacion_item_atencion (entrega_id, item_id, creado_en ASC);

-- ============================================================================
-- 8. Triggers de integridad, anti-ciclos, inmutabilidad WORM y control de ítems
-- ============================================================================

-- 8.1. WORM estricto sobre sigd_doc.comunicacion_actuacion
CREATE OR REPLACE FUNCTION sigd_doc.proteger_comunicacion_actuacion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m50_act$
BEGIN
  RAISE EXCEPTION 'sigd_doc.comunicacion_actuacion es inmutable (WORM): operación % bloqueada.', TG_OP;
END;
$fn_m50_act$;

DROP TRIGGER IF EXISTS trg_proteger_comunicacion_actuacion ON sigd_doc.comunicacion_actuacion;
CREATE TRIGGER trg_proteger_comunicacion_actuacion
  BEFORE UPDATE OR DELETE ON sigd_doc.comunicacion_actuacion
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.proteger_comunicacion_actuacion();

-- 8.2. Anti-ciclos, compatibilidad institucional e inmutabilidad en sigd_doc.documento_relacion
CREATE OR REPLACE FUNCTION sigd_doc.validar_documento_relacion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m50_rel$
DECLARE
  v_inst_origen UUID;
  v_inst_destino UUID;
  v_hay_ciclo BOOLEAN;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'sigd_doc.documento_relacion es inmutable: no se admite % sobre vínculos documentales registrados.', TG_OP;
  END IF;

  SELECT institucion_id INTO v_inst_origen
    FROM sigd_doc.documento_institucional
   WHERE documento_id = NEW.documento_origen_id;

  SELECT institucion_id INTO v_inst_destino
    FROM sigd_doc.documento_institucional
   WHERE documento_id = NEW.documento_destino_id;

  IF v_inst_origen IS NULL OR v_inst_destino IS NULL THEN
    RAISE EXCEPTION 'Ambos documentos de la relación deben existir en sigd_doc.documento_institucional.';
  END IF;

  IF v_inst_origen <> NEW.institucion_id OR v_inst_destino <> NEW.institucion_id THEN
    RAISE EXCEPTION 'Incompatibilidad institucional en relación documental: todos los documentos deben pertenecer a la institución %.', NEW.institucion_id;
  END IF;

  IF NEW.es_continuidad_formal = TRUE THEN
    WITH RECURSIVE ancestros(doc_id, prof) AS (
      SELECT NEW.documento_origen_id, 1
      UNION ALL
      SELECT r.documento_origen_id, a.prof + 1
        FROM sigd_doc.documento_relacion r
        JOIN ancestros a ON r.documento_destino_id = a.doc_id
       WHERE r.es_continuidad_formal = TRUE
         AND a.prof < 100
    )
    SELECT EXISTS (SELECT 1 FROM ancestros WHERE doc_id = NEW.documento_destino_id)
      INTO v_hay_ciclo;

    IF v_hay_ciclo THEN
      RAISE EXCEPTION 'Ciclo indebido detectado en continuidad documental formal (% -> %).', NEW.documento_origen_id, NEW.documento_destino_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$fn_m50_rel$;

DROP TRIGGER IF EXISTS trg_validar_documento_relacion ON sigd_doc.documento_relacion;
CREATE TRIGGER trg_validar_documento_relacion
  BEFORE INSERT OR UPDATE OR DELETE ON sigd_doc.documento_relacion
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.validar_documento_relacion();

-- 8.3. Protección de adjuntos binarios frente a sustitución silenciosa tras firma o envío
CREATE OR REPLACE FUNCTION sigd_doc.proteger_adjunto_institucional()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m50_adj$
DECLARE
  v_estado_doc VARCHAR(40);
  v_enviado BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Prohibido eliminar físicamente registros de sigd_doc.documento_institucional_adjunto; utilice baja lógica únicamente antes de firma o envío.';
  END IF;

  SELECT estado INTO v_estado_doc
    FROM sigd_doc.documento_institucional
   WHERE documento_id = COALESCE(NEW.documento_id, OLD.documento_id);

  SELECT EXISTS (
    SELECT 1 FROM sigd_doc.comunicacion_institucional ci
     WHERE ci.documento_id = COALESCE(NEW.documento_id, OLD.documento_id)
       AND ci.version_documento = COALESCE(NEW.version_documento, OLD.version_documento)
  ) INTO v_enviado;

  IF TG_OP = 'INSERT' THEN
    IF v_estado_doc IN ('RESERVADO_PARA_FIRMA', 'FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'ANULADO', 'SUSTITUIDO') OR v_enviado THEN
      RAISE EXCEPTION 'No se pueden incorporar adjuntos a un documento en estado % o ya distribuido.', v_estado_doc;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: metadatos binarios son siempre inmutables
  IF NEW.documento_id IS DISTINCT FROM OLD.documento_id
     OR NEW.version_documento IS DISTINCT FROM OLD.version_documento
     OR NEW.nombre_original IS DISTINCT FROM OLD.nombre_original
     OR NEW.mime_type_validado IS DISTINCT FROM OLD.mime_type_validado
     OR NEW.magic_bytes IS DISTINCT FROM OLD.magic_bytes
     OR NEW.tamano_bytes IS DISTINCT FROM OLD.tamano_bytes
     OR NEW.s3_bucket IS DISTINCT FROM OLD.s3_bucket
     OR NEW.s3_key IS DISTINCT FROM OLD.s3_key
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256 THEN
    RAISE EXCEPTION 'Prohibida la sustitución silenciosa de archivos o huellas SHA-256 en sigd_doc.documento_institucional_adjunto.';
  END IF;

  IF OLD.bloqueado_por_firma_o_envio = TRUE OR v_estado_doc IN ('RESERVADO_PARA_FIRMA', 'FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'ANULADO', 'SUSTITUIDO') OR v_enviado THEN
    IF NEW.eliminado_en IS DISTINCT FROM OLD.eliminado_en
       OR NEW.bloqueado_por_firma_o_envio = FALSE THEN
      RAISE EXCEPTION 'Adjunto bloqueado por firma o envío: no puede eliminarse ni desbloquearse.';
    END IF;
  END IF;

  RETURN NEW;
END;
$fn_m50_adj$;

DROP TRIGGER IF EXISTS trg_proteger_adjunto_institucional ON sigd_doc.documento_institucional_adjunto;
CREATE TRIGGER trg_proteger_adjunto_institucional
  BEFORE INSERT OR UPDATE OR DELETE ON sigd_doc.documento_institucional_adjunto
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.proteger_adjunto_institucional();

-- 8.4. Protección de ítems de solicitud tras firma o distribución
CREATE OR REPLACE FUNCTION sigd_doc.proteger_item_solicitud_inmutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m50_item$
DECLARE
  v_doc_id UUID := COALESCE(NEW.documento_id, OLD.documento_id);
  v_ver INTEGER := COALESCE(NEW.version_documento, OLD.version_documento);
  v_estado_doc VARCHAR(40);
  v_enviado BOOLEAN;
BEGIN
  SELECT estado INTO v_estado_doc
    FROM sigd_doc.documento_institucional
   WHERE documento_id = v_doc_id;

  SELECT EXISTS (
    SELECT 1 FROM sigd_doc.comunicacion_institucional ci
     WHERE ci.documento_id = v_doc_id
       AND ci.version_documento = v_ver
  ) INTO v_enviado;

  IF v_estado_doc IN ('RESERVADO_PARA_FIRMA', 'FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'ANULADO', 'SUSTITUIDO') OR v_enviado THEN
    RAISE EXCEPTION 'Los ítems solicitados son inmutables tras la preparación para firma o distribución del documento (estado: %).', v_estado_doc;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$fn_m50_item$;

DROP TRIGGER IF EXISTS trg_proteger_item_solicitud_inmutable ON sigd_doc.documento_item_solicitud;
CREATE TRIGGER trg_proteger_item_solicitud_inmutable
  BEFORE INSERT OR UPDATE OR DELETE ON sigd_doc.documento_item_solicitud
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.proteger_item_solicitud_inmutable();

-- 8.5. Control de cantidades atendidas acumuladas e inmutabilidad en sigd_doc.comunicacion_item_atencion
CREATE OR REPLACE FUNCTION sigd_doc.validar_comunicacion_item_atencion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m50_iat$
DECLARE
  v_item_doc_id UUID;
  v_cant_solicitada NUMERIC(12, 3);
  v_com_doc_id UUID;
  v_acumulado NUMERIC(12, 3);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'sigd_doc.comunicacion_item_atencion no permite eliminación física.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.actuacion_id IS DISTINCT FROM OLD.actuacion_id
       OR NEW.entrega_id IS DISTINCT FROM OLD.entrega_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.cantidad_atendida IS DISTINCT FROM OLD.cantidad_atendida
       OR NEW.cantidad_pendiente_snapshot IS DISTINCT FROM OLD.cantidad_pendiente_snapshot
       OR NEW.fecha_entrega IS DISTINCT FROM OLD.fecha_entrega
       OR NEW.responsable_entrega_id IS DISTINCT FROM OLD.responsable_entrega_id
       OR NEW.resultado_item IS DISTINCT FROM OLD.resultado_item
       OR NEW.es_actuacion_adicional_justificada IS DISTINCT FROM OLD.es_actuacion_adicional_justificada THEN
      RAISE EXCEPTION 'Los datos de entrega en sigd_doc.comunicacion_item_atencion son inmutables; solo se admite registrar la conformidad del solicitante.';
    END IF;
    RETURN NEW;
  END IF;

  -- Bloqueo de fila sobre el ítem original para serializar inserciones concurrentes
  -- y garantizar que el acumulado jamás supere la cantidad solicitada bajo concurrencia.
  SELECT documento_id, cantidad_solicitada
    INTO v_item_doc_id, v_cant_solicitada
    FROM sigd_doc.documento_item_solicitud
   WHERE item_id = NEW.item_id
   FOR UPDATE;

  SELECT ci.documento_id
    INTO v_com_doc_id
    FROM sigd_doc.comunicacion_destinatario cd
    JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
   WHERE cd.entrega_id = NEW.entrega_id;

  IF v_item_doc_id IS NULL OR v_com_doc_id IS NULL OR v_item_doc_id <> v_com_doc_id THEN
    RAISE EXCEPTION 'Inconsistencia referencial: el ítem % no pertenece al documento de la entrega %.', NEW.item_id, NEW.entrega_id;
  END IF;

  SELECT COALESCE(SUM(cantidad_atendida), 0)
    INTO v_acumulado
    FROM sigd_doc.comunicacion_item_atencion
   WHERE entrega_id = NEW.entrega_id
     AND item_id = NEW.item_id;

  IF (v_acumulado + NEW.cantidad_atendida) > v_cant_solicitada
     AND NEW.es_actuacion_adicional_justificada = FALSE THEN
    RAISE EXCEPTION 'Cantidad atendida acumulada (%) excede la cantidad solicitada (%) para el ítem % sin actuación adicional justificada.',
      (v_acumulado + NEW.cantidad_atendida), v_cant_solicitada, NEW.item_id;
  END IF;

  RETURN NEW;
END;
$fn_m50_iat$;

DROP TRIGGER IF EXISTS trg_validar_comunicacion_item_atencion ON sigd_doc.comunicacion_item_atencion;
CREATE TRIGGER trg_validar_comunicacion_item_atencion
  BEFORE INSERT OR UPDATE OR DELETE ON sigd_doc.comunicacion_item_atencion
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.validar_comunicacion_item_atencion();

-- 8.6. Protección de inmutabilidad en cabecera de comunicación (no reescribir documento/hash/remitente/bandera académica)
CREATE OR REPLACE FUNCTION sigd_doc.proteger_comunicacion_institucional()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $fn_m50_com$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Prohibido eliminar registros de sigd_doc.comunicacion_institucional; utilice sustitución o dejado sin efecto auditado.';
  END IF;

  IF NEW.institucion_id IS DISTINCT FROM OLD.institucion_id
     OR NEW.documento_id IS DISTINCT FROM OLD.documento_id
     OR NEW.version_documento IS DISTINCT FROM OLD.version_documento
     OR NEW.sha256_documento IS DISTINCT FROM OLD.sha256_documento
     OR NEW.area_emisora_id IS DISTINCT FROM OLD.area_emisora_id
     OR NEW.enviado_por_usuario_id IS DISTINCT FROM OLD.enviado_por_usuario_id
     OR NEW.es_demostracion_academica IS DISTINCT FROM OLD.es_demostracion_academica
     OR NEW.emision_oficial IS DISTINCT FROM OLD.emision_oficial
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.idempotency_payload_sha256 IS DISTINCT FROM OLD.idempotency_payload_sha256
     OR NEW.enviado_en IS DISTINCT FROM OLD.enviado_en THEN
    RAISE EXCEPTION 'Inmutabilidad violada en sigd_doc.comunicacion_institucional: documento, versión, huella, remitente y condición académica/oficial no son modificables.';
  END IF;

  NEW.actualizado_en := now();
  RETURN NEW;
END;
$fn_m50_com$;

DROP TRIGGER IF EXISTS trg_proteger_comunicacion_institucional ON sigd_doc.comunicacion_institucional;
CREATE TRIGGER trg_proteger_comunicacion_institucional
  BEFORE UPDATE OR DELETE ON sigd_doc.comunicacion_institucional
  FOR EACH ROW
  EXECUTE FUNCTION sigd_doc.proteger_comunicacion_institucional();

-- ============================================================================
-- 9. Semilla preliminar de nuevos tipos/plantillas (NO oficiales, sin alterar las 18 históricas)
--    Nota: REQUERIMIENTO_MATERIALES es código técnico provisional sujeto a confirmación
--    institucional de la denominación exacta utilizada por Abastecimiento en el IESTP Suiza.
-- ============================================================================
INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
VALUES
  ('CARTA', 'Carta institucional', 'pdf', 'application/pdf', 25, TRUE, TRUE),
  ('SOLICITUD_INTERNA', 'Solicitud interna', 'pdf', 'application/pdf', 25, FALSE, TRUE),
  ('REQUERIMIENTO_MATERIALES', 'Requerimiento interno de bienes y materiales (denominación provisional)', 'pdf', 'application/pdf', 25, FALSE, TRUE)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_doc.plantilla_documento (
  codigo, nombre, categoria, clase_documental, estado_aprobacion, es_oficial, patron_nomenclatura, prefijo_serie
)
VALUES
  ('CARTA', 'Carta institucional', 'COMUNICACION_INTERNA', 'COMUNICACION_OFICIAL', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'CARTA-{ANIO}-{AREA}-{CORRELATIVO}', 'CARTA'),
  ('SOLICITUD_INTERNA', 'Solicitud interna', 'COMUNICACION_INTERNA', 'REGISTRO_OPERATIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'SOL-INT-{ANIO}-{AREA}-{CORRELATIVO}', 'SOL-INT'),
  ('REQUERIMIENTO_MATERIALES', 'Requerimiento de materiales', 'ADMINISTRATIVO', 'REGISTRO_OPERATIVO', 'BORRADOR_TECNICO_PENDIENTE_APROBACION', FALSE, 'REQ-MAT-{ANIO}-{AREA}-{CORRELATIVO}', 'REQ-MAT')
ON CONFLICT (codigo) DO NOTHING;
