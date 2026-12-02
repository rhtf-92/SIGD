-- Los depósitos históricos conservan sus datos y quedan sin ID de evento.
ALTER TABLE sigd_auth.notificacion_casilla
    ADD COLUMN evento_outbox_id UUID,
    ALTER COLUMN documento_url TYPE TEXT;

CREATE UNIQUE INDEX uq_notificacion_casilla_evento_outbox
    ON sigd_auth.notificacion_casilla (evento_outbox_id);

COMMENT ON COLUMN sigd_auth.notificacion_casilla.evento_outbox_id IS
    'Identificador de entrega del outbox. NULL si el origen histórico no consta.';

-- El rol del outbox resuelve titularidad, verifica el documento y deposita.
-- No accede a credenciales, sesiones ni puede actualizar acuses.
GRANT USAGE ON SCHEMA sigd_auth, sigd_tra, sigd_doc TO sigd_worker;
GRANT SELECT (id_usuario, id_persona, correo, activo)
    ON sigd_auth.cuenta_usuario TO sigd_worker;
GRANT SELECT (expediente_id, solicitante_id, codigo_expediente)
    ON sigd_tra.expediente TO sigd_worker;
GRANT SELECT (documento_adjunto_id, expediente_id, s3_bucket, s3_key, sha256)
    ON sigd_doc.documento_adjunto TO sigd_worker;
GRANT SELECT (documento_id, s3_bucket, s3_key, sha256_firmado, cvd)
    ON sigd_doc.firma_digital_documento TO sigd_worker;
GRANT SELECT (evento_outbox_id, id, usuario_id),
      INSERT (evento_outbox_id, usuario_id, correo_destinatario, asunto, cut, tipo_acto,
              numero_documento, cuerpo, referencia, estado, documento_url, hash_sha256, cvd)
    ON sigd_auth.notificacion_casilla TO sigd_worker;
