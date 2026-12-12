-- =============================================================================
-- SIGD IESTP SUIZA 2026 — PROPUESTA TÉCNICA DE REMEDIACIÓN DML FASE 2B
-- Archivo: scripts/propuesta_remediacion_tupa_fase2b.sql
-- Estado: PROPUESTA PARA REVISIÓN — NO EJECUTADA EN ESTA FASE
-- Objetivo: Configurar metadatos documentales para SUZ26-050, 051, 054
--           y preparar la alternativa institucional para SUZ26-066.
-- Base de datos objetivo: sigd_jacobo_demo (Puerto 5433)
-- =============================================================================

BEGIN;

-- 1. Límite de tiempo estricto para evitar bloqueos prolongados
SET LOCAL statement_timeout = '10s';

DO $remediacion_fase2b$
DECLARE
    v_db_actual text;
    v_tipo_doc_pago uuid;
    v_tipo_doc_fut uuid;
    
    -- UUIDs de los trámites TUPA
    v_tupa_050 uuid;
    v_tupa_051 uuid;
    v_tupa_054 uuid;
    v_tupa_066 uuid;
    
    -- UUIDs de requisitos (resueltos dinámicamente)
    v_req_050 uuid;
    v_req_051 uuid;
    v_req_054 uuid;
    v_req_066_fut uuid;
    
    -- Conteo de validación
    v_count integer;

    -- =========================================================================
    -- BANDERA DE DECISIÓN INSTITUCIONAL PARA SUZ26-066 (TRASLADO EXTERNO)
    -- Por defecto: FALSE. Preserva la relación de FUT intacta hasta contar con
    -- la aprobación formal de la Dirección (Opción A de homologación).
    -- Si se define TRUE: Desvincula la relación FUT en tipo_documento_requisito.
    -- =========================================================================
    v_aplicar_homologacion_fut_066 constant boolean := FALSE;

BEGIN
    -- -------------------------------------------------------------------------
    -- PASO 1: FRENO FAIL-SAFE DE BASE DE DATOS
    -- -------------------------------------------------------------------------
    SELECT current_database() INTO v_db_actual;
    IF v_db_actual <> 'sigd_jacobo_demo' THEN
        RAISE EXCEPTION 'FRENO DE SEGURIDAD ACTIVADO: La base conectada es "%", pero el destino obligatorio es "sigd_jacobo_demo". Transacción abortada.', v_db_actual
            USING ERRCODE = 'P0001';
    END IF;

    -- -------------------------------------------------------------------------
    -- PASO 2: COMPROBACIÓN DE PRECONDICIONES (TIPOS DOCUMENTALES CANÓNICOS)
    -- -------------------------------------------------------------------------
    SELECT tipo_documental_id INTO v_tipo_doc_pago 
      FROM sigd_doc.tipo_documento 
     WHERE codigo = 'COMPROBANTE_PAGO' AND vigente = TRUE;

    IF v_tipo_doc_pago IS NULL THEN
        RAISE EXCEPTION 'PRECONDICIÓN FALLIDA: No existe tipo documental COMPROBANTE_PAGO activo en sigd_doc.tipo_documento.'
            USING ERRCODE = 'P0002';
    END IF;

    SELECT tipo_documental_id INTO v_tipo_doc_fut 
      FROM sigd_doc.tipo_documento 
     WHERE codigo = 'FUT' AND vigente = TRUE;

    IF v_tipo_doc_fut IS NULL THEN
        RAISE EXCEPTION 'PRECONDICIÓN FALLIDA: No existe tipo documental FUT activo en sigd_doc.tipo_documento.'
            USING ERRCODE = 'P0002';
    END IF;

    -- -------------------------------------------------------------------------
    -- PASO 3: COMPROBACIÓN DE PRECONDICIONES (TRÁMITES TUPA EN CATÁLOGO)
    -- -------------------------------------------------------------------------
    SELECT tipo_tramite_id INTO v_tupa_050 FROM sigd_doc.tipo_tramite_tupa WHERE codigo = 'SUZ26-050';
    SELECT tipo_tramite_id INTO v_tupa_051 FROM sigd_doc.tipo_tramite_tupa WHERE codigo = 'SUZ26-051';
    SELECT tipo_tramite_id INTO v_tupa_054 FROM sigd_doc.tipo_tramite_tupa WHERE codigo = 'SUZ26-054';
    SELECT tipo_tramite_id INTO v_tupa_066 FROM sigd_doc.tipo_tramite_tupa WHERE codigo = 'SUZ26-066';

    IF v_tupa_050 IS NULL OR v_tupa_051 IS NULL OR v_tupa_054 IS NULL OR v_tupa_066 IS NULL THEN
        RAISE EXCEPTION 'PRECONDICIÓN FALLIDA: Uno o más trámites (SUZ26-050, SUZ26-051, SUZ26-054, SUZ26-066) no existen en sigd_doc.tipo_tramite_tupa.'
            USING ERRCODE = 'P0003';
    END IF;

    -- -------------------------------------------------------------------------
    -- PASO 4: REMEDIACIÓN SUZ26-050 (Derecho de Reincorporación)
    -- -------------------------------------------------------------------------
    -- 4.1 Identificar o crear requisito
    SELECT requisito_id INTO v_req_050 
      FROM sigd_doc.requisito 
     WHERE tipo_tramite_id = v_tupa_050 AND codigo = 'COMPROBANTE_PAGO';

    IF v_req_050 IS NULL THEN
        INSERT INTO sigd_doc.requisito (
            requisito_id, tipo_tramite_id, codigo, denominacion, obligatorio, orden
        ) VALUES (
            gen_random_uuid(),
            v_tupa_050,
            'COMPROBANTE_PAGO',
            'Comprobante de Pago (mención documental; pago del derecho en Tesorería S/ 300.00)',
            FALSE,
            0
        ) RETURNING requisito_id INTO v_req_050;
    END IF;

    -- 4.2 Enlace documental (idempotente)
    INSERT INTO sigd_doc.tipo_documento_requisito (
        id_relacion, requisito_id, tipo_documental_id, condicion_json_pointer
    ) VALUES (
        gen_random_uuid(), v_req_050, v_tipo_doc_pago, NULL
    ) ON CONFLICT (requisito_id, tipo_documental_id) DO NOTHING;

    -- -------------------------------------------------------------------------
    -- PASO 5: REMEDIACIÓN SUZ26-051 (Constancia de Egresado)
    -- -------------------------------------------------------------------------
    SELECT requisito_id INTO v_req_051 
      FROM sigd_doc.requisito 
     WHERE tipo_tramite_id = v_tupa_051 AND codigo = 'COMPROBANTE_PAGO';

    IF v_req_051 IS NULL THEN
        INSERT INTO sigd_doc.requisito (
            requisito_id, tipo_tramite_id, codigo, denominacion, obligatorio, orden
        ) VALUES (
            gen_random_uuid(),
            v_tupa_051,
            'COMPROBANTE_PAGO',
            'Comprobante de Pago (mención documental; pago del derecho en Tesorería S/ 31.00)',
            FALSE,
            0
        ) RETURNING requisito_id INTO v_req_051;
    END IF;

    INSERT INTO sigd_doc.tipo_documento_requisito (
        id_relacion, requisito_id, tipo_documental_id, condicion_json_pointer
    ) VALUES (
        gen_random_uuid(), v_req_051, v_tipo_doc_pago, NULL
    ) ON CONFLICT (requisito_id, tipo_documental_id) DO NOTHING;

    -- -------------------------------------------------------------------------
    -- PASO 6: REMEDIACIÓN SUZ26-054 (Convalidación entre Planes de Estudios)
    -- -------------------------------------------------------------------------
    SELECT requisito_id INTO v_req_054 
      FROM sigd_doc.requisito 
     WHERE tipo_tramite_id = v_tupa_054 AND codigo = 'COMPROBANTE_PAGO';

    IF v_req_054 IS NULL THEN
        INSERT INTO sigd_doc.requisito (
            requisito_id, tipo_tramite_id, codigo, denominacion, obligatorio, orden
        ) VALUES (
            gen_random_uuid(),
            v_tupa_054,
            'COMPROBANTE_PAGO',
            'Comprobante de Pago (mención documental; pago del derecho en Tesorería S/ 46.50)',
            FALSE,
            0
        ) RETURNING requisito_id INTO v_req_054;
    END IF;

    INSERT INTO sigd_doc.tipo_documento_requisito (
        id_relacion, requisito_id, tipo_documental_id, condicion_json_pointer
    ) VALUES (
        gen_random_uuid(), v_req_054, v_tipo_doc_pago, NULL
    ) ON CONFLICT (requisito_id, tipo_documental_id) DO NOTHING;

    -- -------------------------------------------------------------------------
    -- PASO 7: TRATAMIENTO CONDICIONAL DE SUZ26-066 (Traslado Externo)
    -- -------------------------------------------------------------------------
    IF v_aplicar_homologacion_fut_066 THEN
        -- Opción A autorizada: Se desvincula la relación del FUT para unificar adjunto a comprobante
        SELECT requisito_id INTO v_req_066_fut 
          FROM sigd_doc.requisito 
         WHERE tipo_tramite_id = v_tupa_066 AND codigo = 'FUT';

        IF v_req_066_fut IS NOT NULL THEN
            DELETE FROM sigd_doc.tipo_documento_requisito 
             WHERE requisito_id = v_req_066_fut AND tipo_documental_id = v_tipo_doc_fut;
            RAISE NOTICE 'SUZ26-066: Relación documental FUT desvinculada conforme a Opción A (homologación virtual).';
        END IF;
    ELSE
        -- Opción por defecto: Se preserva la relación de FUT intacta
        RAISE NOTICE 'SUZ26-066: Relación de FUT preservada. Se mantiene estado de ambigüedad a la espera de decisión institucional.';
    END IF;

    -- -------------------------------------------------------------------------
    -- PASO 8: VALIDACIONES POSTERIORES (ASSERTIONS EN TIEMPO DE EJECUCIÓN)
    -- -------------------------------------------------------------------------
    -- Verificar que SUZ26-050 tenga exactamente 1 tipo documental asociado
    SELECT COUNT(DISTINCT tdr.tipo_documental_id) INTO v_count
      FROM sigd_doc.requisito r
      JOIN sigd_doc.tipo_documento_requisito tdr ON tdr.requisito_id = r.requisito_id
     WHERE r.tipo_tramite_id = v_tupa_050;
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'POST-VALIDACIÓN FALLIDA: SUZ26-050 quedó con % tipos asociados (se esperaba exactamente 1).', v_count;
    END IF;

    -- Verificar que SUZ26-051 tenga exactamente 1 tipo documental asociado
    SELECT COUNT(DISTINCT tdr.tipo_documental_id) INTO v_count
      FROM sigd_doc.requisito r
      JOIN sigd_doc.tipo_documento_requisito tdr ON tdr.requisito_id = r.requisito_id
     WHERE r.tipo_tramite_id = v_tupa_051;
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'POST-VALIDACIÓN FALLIDA: SUZ26-051 quedó con % tipos asociados (se esperaba exactamente 1).', v_count;
    END IF;

    -- Verificar que SUZ26-054 tenga exactamente 1 tipo documental asociado
    SELECT COUNT(DISTINCT tdr.tipo_documental_id) INTO v_count
      FROM sigd_doc.requisito r
      JOIN sigd_doc.tipo_documento_requisito tdr ON tdr.requisito_id = r.requisito_id
     WHERE r.tipo_tramite_id = v_tupa_054;
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'POST-VALIDACIÓN FALLIDA: SUZ26-054 quedó con % tipos asociados (se esperaba exactamente 1).', v_count;
    END IF;

    RAISE NOTICE 'PROPUESTA DML FASE 2B: Todas las precondiciones, operaciones y post-validaciones superadas satisfactoriamente.';
END $remediacion_fase2b$;

COMMIT;
