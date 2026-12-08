-- Rollback M84: Restaura las etiquetas originales heredadas de M68 y M70
BEGIN;

UPDATE sigd_doc.tipo_documento
   SET nombre = CASE codigo
     WHEN 'REQ_INT' THEN 'Requerimiento Interno de Bienes y Servicios [Provisional Lab]'
     WHEN 'CERT_ESTUDIOS' THEN 'Certificado de Estudios Superiores [Provisional Lab]'
     ELSE nombre
   END
 WHERE codigo IN ('REQ_INT', 'CERT_ESTUDIOS');

UPDATE sigd_doc.configuracion_tipo_documento
   SET prefijo_titulo_pdf = CASE codigo
         WHEN 'REQ_INT' THEN 'REQUERIMIENTO INTERNO [PROVISIONAL LAB]'
         WHEN 'CERT_ESTUDIOS' THEN 'CERTIFICADO DE ESTUDIOS SUPERIORES [PROVISIONAL LAB]'
         ELSE prefijo_titulo_pdf
       END
 WHERE codigo IN ('REQ_INT', 'CERT_ESTUDIOS');

UPDATE sigd_doc.plantilla_documental
   SET subtitulo_encabezado = CASE codigo
         WHEN 'REQUERIMIENTO_INTERNO_A4_V1' THEN 'DOCUMENTO INTERNO PROVISIONAL [SIGD_LAB — NO OFICIAL]'
         WHEN 'CERTIFICADO_ESTUDIOS_A4_V1' THEN 'SIN VALIDEZ OFICIAL — LABORATORIO [SIGD_LAB — BORRADOR PROVISIONAL]'
         ELSE subtitulo_encabezado
       END
 WHERE codigo IN ('REQUERIMIENTO_INTERNO_A4_V1', 'CERTIFICADO_ESTUDIOS_A4_V1');

COMMIT;
