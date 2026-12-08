-- Rollback Migración 75 (exclusiva sigd_lab): Observaciones y Devoluciones Internas
DROP TRIGGER IF EXISTS tr_proteger_obs_interna_resp_worm ON sigd_rut.observacion_interna_respuesta;
DROP FUNCTION IF EXISTS sigd_rut.fn_proteger_obs_interna_resp_worm();
DROP TABLE IF EXISTS sigd_rut.observacion_interna_respuesta;
DROP TABLE IF EXISTS sigd_rut.observacion_interna_expediente;
