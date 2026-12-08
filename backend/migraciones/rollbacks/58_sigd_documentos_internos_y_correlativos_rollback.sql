-- =============================================================================
-- Rollback Seguro: Migración 58 (Base de Emisión Documental Institucional)
-- Proyecto: Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- Rama de Trabajo: B_GERIC
-- =============================================================================
-- SALVAGUARDAS CRÍTICAS FAIL-CLOSED:
-- 1. Si existen documentos internos en sigd_doc.documento_interno (incluyendo
--    borradores, emitidos, firmados o anulados), el rollback ABORTA inmediatamente.
--    Queda prohibido eliminar automáticamente registros institucionales.
-- 2. Si existen correlativos reservados o consumidos en
--    sigd_doc.secuencia_documental_unidad (ultimo_correlativo > 0), el rollback ABORTA.
-- 3. Si existen tablas externas con claves foráneas apuntando a
--    sigd_doc.documento_interno, el rollback ABORTA inmediatamente.
-- 4. Si existen archivos en sigd_doc.documento_adjunto referenciando el tipo 'MEM',
--    el rollback ABORTA inmediatamente.
-- 5. Cero uso de DROP TABLE ... CASCADE. Reversión limpia con RESTRICT solo ante
--    estructuras completamente vacías.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_count_docs INTEGER := 0;
  v_count_secuencias_usadas INTEGER := 0;
  v_count_fk_externas INTEGER := 0;
  v_count_adjuntos_mem INTEGER := 0;
  v_ejemplos_docs TEXT;
  v_tablas_dependientes TEXT;
BEGIN
  -- 1. Protección fail-closed: Comprobar presencia de CUALQUIER documento interno existente
  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'documento_interno'
  ) THEN
    SELECT count(*), COALESCE(string_agg(COALESCE(numero_documento, documento_interno_id::text), ', '), '')
      INTO v_count_docs, v_ejemplos_docs
      FROM (
        SELECT numero_documento, documento_interno_id
          FROM sigd_doc.documento_interno 
         LIMIT 5
      ) sub;

    IF v_count_docs > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_58_BLOQUEADO: Existen % documentos en sigd_doc.documento_interno (incluyendo borradores, emitidos o anulados; Ejemplos: %). No se permite eliminar automáticamente registros institucionales.',
        v_count_docs, v_ejemplos_docs;
    END IF;
  END IF;

  -- 2. Protección fail-closed: Comprobar si existen correlativos ya reservados o consumidos
  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'secuencia_documental_unidad'
  ) THEN
    SELECT count(*)
      INTO v_count_secuencias_usadas
      FROM sigd_doc.secuencia_documental_unidad
     WHERE ultimo_correlativo > 0;

    IF v_count_secuencias_usadas > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_58_BLOQUEADO: Existen % series de correlativos ya reservadas o utilizadas en sigd_doc.secuencia_documental_unidad. No se puede revertir la migración sin destruir series numéricas institucionales.',
        v_count_secuencias_usadas;
    END IF;
  END IF;

  -- 3. Protección fail-closed: Comprobar dependencias externas (claves foráneas hacia documento_interno)
  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'documento_interno'
  ) THEN
    SELECT count(*), COALESCE(string_agg(conrelid::regclass::text, ', '), '')
      INTO v_count_fk_externas, v_tablas_dependientes
      FROM pg_constraint
     WHERE confrelid = 'sigd_doc.documento_interno'::regclass
       AND contype = 'f';

    IF v_count_fk_externas > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_58_BLOQUEADO: Existen % restricciones de clave foránea externas que referencian a sigd_doc.documento_interno (Tablas dependientes: %). Revierta primero las dependencias.',
        v_count_fk_externas, v_tablas_dependientes;
    END IF;
  END IF;

  -- 4. Protección fail-closed: Comprobar referencias desde documento_adjunto al tipo MEM
  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'documento_adjunto'
  ) THEN
    SELECT count(*)
      INTO v_count_adjuntos_mem
      FROM sigd_doc.documento_adjunto da
      JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
     WHERE td.codigo = 'MEM';

    IF v_count_adjuntos_mem > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_58_BLOQUEADO: Existen % documentos adjuntos en sigd_doc.documento_adjunto que hacen referencia al tipo documental MEM.',
        v_count_adjuntos_mem;
    END IF;
  END IF;

  -- 5. Eliminación segura de estructuras vacías con RESTRICT (CERO CASCADE)
  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'documento_interno'
  ) THEN
    DROP TABLE sigd_doc.documento_interno RESTRICT;
  END IF;

  DROP FUNCTION IF EXISTS sigd_doc.fn_asignar_siguiente_correlativo_documental(UUID, SMALLINT, UUID);

  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'secuencia_documental_unidad'
  ) THEN
    DROP TABLE sigd_doc.secuencia_documental_unidad RESTRICT;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables 
     WHERE table_schema = 'sigd_doc' AND table_name = 'sigla_documental_area'
  ) THEN
    DROP TABLE sigd_doc.sigla_documental_area RESTRICT;
  END IF;

  DELETE FROM sigd_doc.tipo_documento WHERE codigo = 'MEM';

  RAISE NOTICE 'Rollback 58 ejecutado con éxito: estructuras de emisión documental revertidas limpiamente.';
END;
$$;

COMMIT;
