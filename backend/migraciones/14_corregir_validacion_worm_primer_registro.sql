-- =============================================================================
-- 14_corregir_validacion_worm_primer_registro.sql
-- =============================================================================
-- Segunda corrección de fn_validar_cadena_worm().
-- El trigger fn_asignar_hash_worm() guarda hash_anterior = NULL en el primer
-- registro de la cadena (no hay fila previa), mientras el validador inicializaba
-- v_hash_anterior = '' (CHAR(64) relleno de espacios). Eso hacía que el primer
-- registro se marcara como "cadena rota" aunque su hash fuera correcto.
-- Se inicializa en NULL y se acepta NULL/vacío únicamente para el primer orden.
-- No altera el cálculo del hash: fn_calcular_hash_bitacora ya aplica COALESCE.
-- =============================================================================

CREATE OR REPLACE FUNCTION sigd_audit.fn_validar_cadena_worm()
RETURNS TABLE (
    id_auditoria UUID,
    orden INTEGER,
    valido BOOLEAN,
    hash_esperado CHAR(64),
    hash_almacenado CHAR(64),
    detalle TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_fila RECORD;
    v_hash_anterior CHAR(64) := NULL;
    v_hash_esperado CHAR(64);
    v_orden INTEGER := 0;
BEGIN
    FOR v_fila IN
        SELECT b.id_auditoria, b.correlation_id, b.usuario_id, b.ip_origen, b.user_agent,
               b.esquema, b.tabla, b.operacion, b.datos_antes, b.datos_despues,
               b.fecha_hora, b.hash_registro, b.hash_anterior
        FROM sigd_audit.bitacora_auditoria b
        ORDER BY b.fecha_hora, b.id_auditoria
    LOOP
        v_orden := v_orden + 1;

        v_hash_esperado := sigd_audit.fn_calcular_hash_bitacora(
            v_fila.id_auditoria,
            v_fila.correlation_id,
            v_fila.usuario_id,
            v_fila.ip_origen,
            v_fila.user_agent,
            v_fila.esquema,
            v_fila.tabla,
            v_fila.operacion,
            v_fila.datos_antes,
            v_fila.datos_despues,
            v_fila.fecha_hora,
            v_hash_anterior
        );

        IF v_fila.hash_registro IS DISTINCT FROM v_hash_esperado THEN
            RETURN QUERY SELECT
                v_fila.id_auditoria, v_orden, FALSE, v_hash_esperado, v_fila.hash_registro,
                'Hash de registro no coincide (fila alterada o corrupta).';
        ELSIF v_fila.hash_anterior IS DISTINCT FROM v_hash_anterior
              AND NOT (
                v_orden = 1
                AND (v_fila.hash_anterior IS NULL OR btrim(v_fila.hash_anterior) = '')
              ) THEN
            RETURN QUERY SELECT
                v_fila.id_auditoria, v_orden, FALSE, v_hash_esperado, v_fila.hash_registro,
                'Hash anterior no coincide con el hash del registro previo (cadena rota).';
        ELSE
            RETURN QUERY SELECT
                v_fila.id_auditoria, v_orden, TRUE, v_hash_esperado, v_fila.hash_registro,
                NULL::TEXT;
        END IF;

        v_hash_anterior := v_fila.hash_registro;
    END LOOP;

    RETURN;
END;
$$;
