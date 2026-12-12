-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 40: Guardia de Concurrencia e Idempotencia FSM
-- Extrae como migración incremental el delta de endurecimiento sobre
-- sigd_rut.actualizar_estado_actual_expediente() para garantizar que solo
-- movimientos con la secuencia dominante más reciente propaguen estados
-- hacia sigd_tra.expediente y sigd_doc.expediente.
-- Compatible con bases existentes y con el pipeline DDL estricto (> 21).
-- ============================================================================

CREATE OR REPLACE FUNCTION sigd_rut.actualizar_estado_actual_expediente()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, sigd_rut, sigd_tra, sigd_doc AS $func$
DECLARE
    v_area_uuid uuid;
    v_estado_doc varchar;
    v_aplicado boolean := false;
BEGIN
    WITH upsert AS (
        INSERT INTO sigd_rut.estado_actual_expediente
            (expediente_id, secuencia, estado_nuevo, evento, area_actual_id,
             id_movimiento, fecha_hora, usuario_operador_id)
        VALUES (NEW.expediente_id, NEW.secuencia, NEW.estado_nuevo, NEW.evento,
                NEW.datos->>'areaId', NEW.id_movimiento, NEW.fecha_hora,
                NEW.usuario_operador_id)
        ON CONFLICT (expediente_id) DO UPDATE SET
            secuencia = EXCLUDED.secuencia,
            estado_nuevo = EXCLUDED.estado_nuevo,
            evento = EXCLUDED.evento,
            area_actual_id = EXCLUDED.area_actual_id,
            id_movimiento = EXCLUDED.id_movimiento,
            fecha_hora = EXCLUDED.fecha_hora,
            usuario_operador_id = EXCLUDED.usuario_operador_id
        WHERE sigd_rut.estado_actual_expediente.secuencia < EXCLUDED.secuencia
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM upsert) INTO v_aplicado;

    -- Concurrencia e idempotencia FSM: RETURNING sobre el UPSERT garantiza que solo
    -- un movimiento efectivamente insertado o promovido (secuencia estrictamente mayor)
    -- propague su estado hacia sigd_tra.expediente y sigd_doc.expediente.
    IF v_aplicado THEN
        -- 1. Sincronizar estado operativo en sigd_tra.expediente (FSM canónica)
        UPDATE sigd_tra.expediente
           SET estado = NEW.estado_nuevo
         WHERE expediente_id = NEW.expediente_id;

        -- 2. Sincronizar estado documental en sigd_doc.expediente
        v_estado_doc := CASE
            WHEN NEW.estado_nuevo IN ('RESUELTO', 'ARCHIVADO') THEN 'RESUELTO'
            WHEN NEW.estado_nuevo = 'OBSERVADO' THEN 'OBSERVADO'
            WHEN NEW.estado_nuevo = 'ANULADO' THEN 'ANULADO'
            WHEN NEW.estado_nuevo = 'REGISTRADO' THEN 'REGISTRADO'
            ELSE 'EN_TRAMITE'
        END;

        BEGIN
            v_area_uuid := NULLIF(NEW.datos->>'areaId', '')::uuid;
        EXCEPTION WHEN OTHERS THEN
            v_area_uuid := NULL;
        END;

        UPDATE sigd_doc.expediente
           SET estado = v_estado_doc,
               area_actual_id = COALESCE(v_area_uuid, area_actual_id)
         WHERE expediente_id = NEW.expediente_id;
    END IF;

    RETURN NULL;
END;
$func$;

-- Nota operativa: La reconciliación retroactiva masiva sobre sigd_tra.expediente y
-- sigd_doc.expediente fue separada a un script opcional independiente en:
-- backend/migraciones/pendientes/40_opcional_reconciliacion_fsm_estados.sql
