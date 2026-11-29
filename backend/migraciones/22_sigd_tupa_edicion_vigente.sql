-- =============================================================================
-- Migración 22 · Edición controlada y auditada de trámites en TUPA vigente
-- =============================================================================

CREATE OR REPLACE FUNCTION sigd_tupa.fn_proteger_tramite_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'sigd_tupa'
AS $function$
DECLARE
    v_version UUID;
    v_estado  VARCHAR(20);
    v_habilitado TEXT;
BEGIN
    v_version := CASE WHEN TG_OP = 'DELETE' THEN OLD.version_id ELSE NEW.version_id END;
    SELECT estado INTO v_estado FROM sigd_tupa.version WHERE version_id = v_version;
    v_habilitado := current_setting('sigd.tupa_correccion_vigente', true);

    IF v_estado = 'VIGENTE' AND TG_OP = 'UPDATE' AND v_habilitado = 'on' THEN
        IF NEW.version_id <> OLD.version_id THEN
            RAISE EXCEPTION 'Un trámite no puede cambiar de versión' USING ERRCODE = '23001';
        END IF;
        RETURN NEW;
    END IF;

    IF v_estado IS DISTINCT FROM 'BORRADOR' THEN
        RAISE EXCEPTION 'Los trámites de una versión % del TUPA no se pueden % (solo en BORRADOR)',
            COALESCE(v_estado, 'inexistente'), TG_OP USING ERRCODE = '23001';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.version_id <> OLD.version_id THEN
        RAISE EXCEPTION 'Un trámite no puede cambiar de versión' USING ERRCODE = '23001';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

CREATE OR REPLACE FUNCTION sigd_tupa.fn_proteger_tramite_requisito()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'sigd_tupa'
AS $function$
DECLARE
    v_tramite UUID;
    v_estado  VARCHAR(20);
    v_habilitado TEXT;
BEGIN
    v_tramite := CASE WHEN TG_OP = 'DELETE' THEN OLD.tramite_version_id ELSE NEW.tramite_version_id END;
    SELECT v.estado INTO v_estado
      FROM sigd_tupa.tramite_version t
      JOIN sigd_tupa.version v ON v.version_id = t.version_id
     WHERE t.tramite_version_id = v_tramite;
    v_habilitado := current_setting('sigd.tupa_correccion_vigente', true);

    IF v_estado = 'VIGENTE' AND v_habilitado = 'on' THEN
        IF TG_OP = 'UPDATE' AND NEW.tramite_version_id <> OLD.tramite_version_id THEN
            RAISE EXCEPTION 'Un requisito no puede cambiar de trámite' USING ERRCODE = '23001';
        END IF;
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;

    IF v_estado IS DISTINCT FROM 'BORRADOR' THEN
        RAISE EXCEPTION 'Los requisitos de una versión % del TUPA no se pueden % (solo en BORRADOR)',
            COALESCE(v_estado, 'inexistente'), TG_OP USING ERRCODE = '23001';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.tramite_version_id <> OLD.tramite_version_id THEN
        RAISE EXCEPTION 'Un requisito no puede cambiar de trámite' USING ERRCODE = '23001';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;
