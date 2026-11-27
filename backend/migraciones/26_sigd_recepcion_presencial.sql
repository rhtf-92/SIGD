-- Recepción en papel: evidencia propia, sin crear un archivo digital inexistente.
-- cargo_digital conserva su contrato virtual. El cargo físico es un snapshot inmutable.
CREATE TABLE sigd_tra.cargo_fisico (
 expediente_id UUID PRIMARY KEY REFERENCES sigd_tra.expediente(expediente_id),
 id_asiento UUID NOT NULL UNIQUE REFERENCES sigd_tra.asiento_registro(id_asiento),
 operador_id UUID NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
 contenido TEXT NOT NULL CHECK (jsonb_typeof(contenido::jsonb) = 'object'),
 hash_sha256 CHAR(64) NOT NULL CHECK (hash_sha256 ~ '^[a-f0-9]{64}$'),
 ticket_texto TEXT NOT NULL,
 emitido_en TIMESTAMPTZ NOT NULL,
 CHECK (hash_sha256 = encode(public.digest(contenido, 'sha256'), 'hex'))
);

CREATE FUNCTION sigd_tra.proteger_cargo_fisico() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'El cargo físico emitido es inmutable' USING ERRCODE = '23001';
END $$;
CREATE TRIGGER trg_cargo_fisico_inmutable BEFORE UPDATE OR DELETE ON sigd_tra.cargo_fisico
 FOR EACH ROW EXECUTE FUNCTION sigd_tra.proteger_cargo_fisico();

-- Se consulta el estado FINAL de la transacción: las cabeceras se insertan antes
-- del asiento y del cargo. Una recepción sin canal, virtual o con canales mixtos
-- conserva la obligación documental de la migración 10.
CREATE FUNCTION sigd_tra.validar_evidencia_recepcion(p_expediente UUID) RETURNS void LANGUAGE plpgsql AS $$
DECLARE e sigd_tra.expediente%ROWTYPE;
BEGIN
 SELECT * INTO e FROM sigd_tra.expediente WHERE expediente_id = p_expediente FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF e.tipo_tramite_id IS NULL THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM sigd_tra.cargo_fisico c WHERE c.expediente_id = p_expediente) THEN
   IF NOT EXISTS (
     SELECT 1 FROM sigd_tra.cargo_fisico c
     JOIN sigd_tra.asiento_registro a ON a.id_asiento = c.id_asiento AND a.expediente_id = c.expediente_id
     JOIN sigd_doc.expediente d ON d.expediente_id = c.expediente_id
     JOIN sigd_tra.tramite t ON t.expediente_id = c.expediente_id
     WHERE c.expediente_id = p_expediente AND a.canal_ingreso = 'MESA_PRESENCIAL'
       AND a.remitente_id = e.solicitante_id AND d.solicitante_id = e.solicitante_id
       AND d.tipo_tramite_id = e.tipo_tramite_id AND d.codigo_expediente = e.codigo_expediente
       AND e.total_folios > 0
       AND (c.contenido::jsonb->>'folios')::integer = e.total_folios
       AND c.contenido::jsonb->>'cut' = e.codigo_expediente
       AND c.contenido::jsonb->>'operadorId' = c.operador_id::text
       AND NOT EXISTS (SELECT 1 FROM sigd_tra.asiento_registro v
                       WHERE v.expediente_id = p_expediente AND v.canal_ingreso = 'MESA_VIRTUAL')
   ) THEN
     RAISE EXCEPTION 'La recepción física exige cabeceras, asiento y cargo consistentes';
   END IF;
   RETURN;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM sigd_doc.documento_adjunto WHERE expediente_id = p_expediente) THEN
   RAISE EXCEPTION 'La radicacion virtual exige un adjunto confirmado';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION sigd_tra.exigir_adjunto_virtual() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM sigd_tra.validar_evidencia_recepcion(NEW.expediente_id);
 RETURN NEW;
END $$;

-- Las modificaciones relacionadas también revalidan al COMMIT. No se permite
-- cambiar el canal para convertir una recepción virtual en una excepción física.
CREATE FUNCTION sigd_tra.revalidar_recepcion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
   PERFORM sigd_tra.validar_evidencia_recepcion(OLD.expediente_id);
 END IF;
 IF TG_OP <> 'DELETE' THEN
   PERFORM sigd_tra.validar_evidencia_recepcion(NEW.expediente_id);
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_asiento_evidencia AFTER INSERT OR UPDATE OR DELETE ON sigd_tra.asiento_registro
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sigd_tra.revalidar_recepcion();
CREATE CONSTRAINT TRIGGER trg_adjunto_evidencia AFTER DELETE OR UPDATE ON sigd_doc.documento_adjunto
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sigd_tra.revalidar_recepcion();
CREATE CONSTRAINT TRIGGER trg_cargo_evidencia AFTER INSERT ON sigd_tra.cargo_fisico
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sigd_tra.revalidar_recepcion();
CREATE CONSTRAINT TRIGGER trg_doc_evidencia AFTER UPDATE OR DELETE ON sigd_doc.expediente
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sigd_tra.revalidar_recepcion();
CREATE CONSTRAINT TRIGGER trg_tramite_evidencia AFTER UPDATE OR DELETE ON sigd_tra.tramite
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sigd_tra.revalidar_recepcion();

CREATE FUNCTION sigd_tra.proteger_identidad_asiento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.canal_ingreso IS DISTINCT FROM OLD.canal_ingreso OR NEW.expediente_id IS DISTINCT FROM OLD.expediente_id THEN
   RAISE EXCEPTION 'El canal y expediente del asiento son inmutables' USING ERRCODE = '23001';
 END IF;
 IF EXISTS (SELECT 1 FROM sigd_tra.cargo_fisico WHERE id_asiento = OLD.id_asiento)
    AND ROW(NEW.id_asiento,NEW.fecha_ingreso,NEW.asunto,NEW.remitente_id)
        IS DISTINCT FROM ROW(OLD.id_asiento,OLD.fecha_ingreso,OLD.asunto,OLD.remitente_id) THEN
   RAISE EXCEPTION 'La identidad del asiento con cargo está sellada' USING ERRCODE = '23001';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_asiento_identidad BEFORE UPDATE ON sigd_tra.asiento_registro
 FOR EACH ROW EXECUTE FUNCTION sigd_tra.proteger_identidad_asiento();

CREATE FUNCTION sigd_tra.proteger_recepcion_sellada() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM sigd_tra.cargo_fisico WHERE expediente_id = OLD.expediente_id)
    AND ROW(NEW.expediente_id,NEW.codigo_expediente,NEW.solicitante_id,NEW.tipo_tramite_id,
            NEW.dni_solicitante,NEW.total_folios,NEW.fecha_envio_real,NEW.fecha_radicacion,
            NEW.nombre_solicitante,NEW.correo_notificacion,NEW.fuera_de_horario)
        IS DISTINCT FROM
        ROW(OLD.expediente_id,OLD.codigo_expediente,OLD.solicitante_id,OLD.tipo_tramite_id,
            OLD.dni_solicitante,OLD.total_folios,OLD.fecha_envio_real,OLD.fecha_radicacion,
            OLD.nombre_solicitante,OLD.correo_notificacion,OLD.fuera_de_horario) THEN
   RAISE EXCEPTION 'Los datos de recepción del cargo físico están sellados' USING ERRCODE = '23001';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_recepcion_sellada BEFORE UPDATE ON sigd_tra.expediente
 FOR EACH ROW EXECUTE FUNCTION sigd_tra.proteger_recepcion_sellada();

-- Conservar la cuenta de aplicación limitada cuando ya está aprovisionada.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
   GRANT SELECT, INSERT ON sigd_tra.cargo_fisico TO sigd_app;
 END IF;
END $$;
