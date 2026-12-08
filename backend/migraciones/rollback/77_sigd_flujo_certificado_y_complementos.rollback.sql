-- Rollback seguro de Migración 77
BEGIN;

DROP TRIGGER IF EXISTS tr_flujo_historial_no_truncar ON sigd_rut.expediente_flujo_historial;
DROP TRIGGER IF EXISTS tr_flujo_historial_inmutable ON sigd_rut.expediente_flujo_historial;
DROP FUNCTION IF EXISTS sigd_rut.fn_rechazar_mutacion_flujo_historial();

DROP INDEX IF EXISTS sigd_rut.idx_flujo_hist_usuario_actor;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_hist_mov_rutadoc;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_hist_expediente;
DROP TABLE IF EXISTS sigd_rut.expediente_flujo_historial;

DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_firmado_dig_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_visto_bueno_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_cert_emitido_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_informe_emitido_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_calificado_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_eval_prog_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_derivado_esp_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_validado_mp_por;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_recojo_vencimiento;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_especialista_persona;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_coordinador;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_especialista;
DROP INDEX IF EXISTS sigd_rut.idx_flujo_cert_estado;
DROP TABLE IF EXISTS sigd_rut.expediente_flujo_certificado;

COMMIT;
