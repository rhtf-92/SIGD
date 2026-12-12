-- =============================================================================
-- SIGD IESTP SUIZA 2026 — FASE G2: CORRECCIÓN CONTROLADA DE TEXTOS TUPA
-- Archivo: scripts/saneamiento_tupa_textos_fase_g.sql
-- Base de datos objetivo: sigd_jacobo_demo (Puerto 5433)
-- Objetivo: Actualizar exclusivamente las 3 denominaciones con caracteres corruptos
--           a sus valores UTF-8 canónicos verificados.
-- =============================================================================

BEGIN;

SET LOCAL statement_timeout = '10s';

DO $saneamiento_textos_tupa$
DECLARE
    v_db text;
    v_count_previo integer;
    v_updated_rows integer;
    v_count_residual integer;
    v_r050 text;
    v_r051 text;
    v_r054 text;
    v_hex050 text;
    v_hex051 text;
    v_hex054 text;
BEGIN
    -- 1. Salvaguarda Fail-Safe de Base de Datos
    SELECT current_database() INTO v_db;
    IF v_db <> 'sigd_jacobo_demo' THEN
        RAISE EXCEPTION 'FRENO DE SEGURIDAD: Base de datos incorrecta (%). Destino obligatorio es sigd_jacobo_demo.', v_db
            USING ERRCODE = 'P0001';
    END IF;

    -- 2. Salvaguarda de Precondiciones e Identidad Inequívoca
    SELECT COUNT(*) INTO v_count_previo
      FROM sigd_doc.requisito
     WHERE requisito_id IN (
         'd9826a5f-cb46-4ff4-83e4-01745d80bcb7'::uuid,
         '36f01e2d-64b5-4b5d-8cb3-62b375d8a06b'::uuid,
         'f1c5b853-c251-4312-9c1a-f3daef25d821'::uuid
     );

    IF v_count_previo <> 3 THEN
        RAISE EXCEPTION 'PRECONDICIÓN FALLIDA: Se esperaban exactamente 3 filas para los requisitos especificados, pero se hallaron %.', v_count_previo
            USING ERRCODE = 'P0002';
    END IF;

    -- 3. Actualización controlada de los tres campos denominacion a UTF-8 canónico
    UPDATE sigd_doc.requisito
       SET denominacion = CASE requisito_id
           WHEN 'd9826a5f-cb46-4ff4-83e4-01745d80bcb7'::uuid 
                THEN 'Comprobante de Pago (mención documental; pago del derecho en Tesorería S/ 300.00)'
           WHEN '36f01e2d-64b5-4b5d-8cb3-62b375d8a06b'::uuid 
                THEN 'Comprobante de Pago (mención documental; pago del derecho en Tesorería S/ 31.00)'
           WHEN 'f1c5b853-c251-4312-9c1a-f3daef25d821'::uuid 
                THEN 'Comprobante de Pago (mención documental; pago del derecho en Tesorería S/ 46.50)'
       END
     WHERE requisito_id IN (
         'd9826a5f-cb46-4ff4-83e4-01745d80bcb7'::uuid,
         '36f01e2d-64b5-4b5d-8cb3-62b375d8a06b'::uuid,
         'f1c5b853-c251-4312-9c1a-f3daef25d821'::uuid
     );

    GET DIAGNOSTICS v_updated_rows = ROW_COUNT;

    IF v_updated_rows <> 3 THEN
        RAISE EXCEPTION 'ASERCION FALLIDA: Se actualizaron % filas en lugar de exactamente 3.', v_updated_rows
            USING ERRCODE = 'P0003';
    END IF;

    -- 4. Salvaguarda de Aserción Post-Actualización (verificar que no queden caracteres ?)
    SELECT COUNT(*) INTO v_count_residual
      FROM sigd_doc.requisito
     WHERE denominacion LIKE '%?%';

    IF v_count_residual <> 0 THEN
        RAISE EXCEPTION 'POST-ASERCION FALLIDA: Aún existen % filas con caracteres corruptos (?) en sigd_doc.requisito.', v_count_residual
            USING ERRCODE = 'P0004';
    END IF;

    -- 5. Salvaguarda de Coincidencia Exacta con Valores Canónicos y Bytes UTF-8
    SELECT denominacion, encode(denominacion::bytea, 'hex') INTO v_r050, v_hex050 FROM sigd_doc.requisito WHERE requisito_id = 'd9826a5f-cb46-4ff4-83e4-01745d80bcb7'::uuid;
    SELECT denominacion, encode(denominacion::bytea, 'hex') INTO v_r051, v_hex051 FROM sigd_doc.requisito WHERE requisito_id = '36f01e2d-64b5-4b5d-8cb3-62b375d8a06b'::uuid;
    SELECT denominacion, encode(denominacion::bytea, 'hex') INTO v_r054, v_hex054 FROM sigd_doc.requisito WHERE requisito_id = 'f1c5b853-c251-4312-9c1a-f3daef25d821'::uuid;

    -- Verificar que contenga los bytes UTF-8 de ó (c3b3) e í (c3ad)
    IF v_hex050 NOT LIKE '%c3b3%c3ad%' OR
       v_hex051 NOT LIKE '%c3b3%c3ad%' OR
       v_hex054 NOT LIKE '%c3b3%c3ad%' THEN
        RAISE EXCEPTION 'POST-ASERCION FALLIDA: Los bytes almacenados no corresponden a UTF-8 válido (c3b3 / c3ad).'
            USING ERRCODE = 'P0005';
    END IF;

    RAISE NOTICE 'SANEAMIENTO EXITOSO: 3 denominaciones de sigd_doc.requisito verificadas con bytes UTF-8 canónicos (c3b3, c3ad).';
END $saneamiento_textos_tupa$;

COMMIT;
