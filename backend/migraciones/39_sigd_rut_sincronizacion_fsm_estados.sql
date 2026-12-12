-- ============================================================================
-- SIGD RENATO - MIGRACIÓN 39: Sincronización Canónica FSM de Estados
-- Consolida la propagación reactiva entre RutaDoc (sigd_rut), Trámites (sigd_tra)
-- y Gestión Documental (sigd_doc) para garantizar coherencia multi-esquema.
-- Compatible con bases existentes (incluye backfill retroactivo idempotente).
-- ============================================================================

CREATE OR REPLACE FUNCTION sigd_rut.actualizar_estado_actual_expediente()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, sigd_rut, sigd_tra, sigd_doc AS $func$
DECLARE
    v_area_uuid uuid;
    v_estado_doc varchar;
BEGIN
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
    WHERE sigd_rut.estado_actual_expediente.secuencia < EXCLUDED.secuencia;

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

    RETURN NULL;
END;
$func$;

-- ============================================================================
-- BACKFILL RETROACTIVO IDEMPOTENTE PARA BASES DE DATOS EXISTENTES
-- ============================================================================
UPDATE sigd_tra.expediente t
   SET estado = r.estado_nuevo
  FROM sigd_rut.estado_actual_expediente r
 WHERE t.expediente_id = r.expediente_id
   AND t.estado IS DISTINCT FROM r.estado_nuevo;

UPDATE sigd_doc.expediente d
   SET estado = CASE
           WHEN r.estado_nuevo IN ('RESUELTO', 'ARCHIVADO') THEN 'RESUELTO'
           WHEN r.estado_nuevo = 'OBSERVADO' THEN 'OBSERVADO'
           WHEN r.estado_nuevo = 'ANULADO' THEN 'ANULADO'
           WHEN r.estado_nuevo = 'REGISTRADO' THEN 'REGISTRADO'
           ELSE 'EN_TRAMITE'
       END
  FROM sigd_rut.estado_actual_expediente r
 WHERE d.expediente_id = r.expediente_id;
