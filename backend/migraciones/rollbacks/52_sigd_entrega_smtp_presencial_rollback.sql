-- Rollback seguro de Migración 52
DROP TABLE IF EXISTS sigd_tra.ticket_recojo_presencial;
DROP TABLE IF EXISTS sigd_tra.entrega_registro_envio;
DROP TABLE IF EXISTS sigd_tra.entrega_enlace_temporal;
DROP TABLE IF EXISTS sigd_tra.expediente_entrega_configuracion;
DROP TABLE IF EXISTS sigd_tra.verificacion_correo_contacto;
