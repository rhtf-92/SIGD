-- =============================================================================
-- SIGD - Migración M84 (Portable para Producción y Laboratorio)
-- Limpia las etiquetas heredadas `[Provisional Lab]` y `[PROVISIONAL LAB]` en
-- el catálogo de tipos documentales (`REQ_INT`, `CERT_ESTUDIOS`) para su uso
-- institucional limpio en producción.
-- =============================================================================

BEGIN;

UPDATE sigd_doc.tipo_documento
   SET nombre = CASE codigo
     WHEN 'REQ_INT' THEN 'Requerimiento Interno de Bienes y Servicios'
     WHEN 'CERT_ESTUDIOS' THEN 'Certificado de Estudios Superiores'
     ELSE nombre
   END
 WHERE codigo IN ('REQ_INT', 'CERT_ESTUDIOS');

UPDATE sigd_doc.configuracion_tipo_documento
   SET prefijo_titulo_pdf = CASE codigo
         WHEN 'REQ_INT' THEN 'REQUERIMIENTO INTERNO'
         WHEN 'CERT_ESTUDIOS' THEN 'CERTIFICADO DE ESTUDIOS SUPERIORES'
         ELSE prefijo_titulo_pdf
       END
 WHERE codigo IN ('REQ_INT', 'CERT_ESTUDIOS');

UPDATE sigd_doc.plantilla_documental
   SET subtitulo_encabezado = CASE codigo
         WHEN 'REQUERIMIENTO_INTERNO_A4_V1' THEN 'DOCUMENTO INTERNO INSTITUCIONAL'
         WHEN 'CERTIFICADO_ESTUDIOS_A4_V1' THEN 'DOCUMENTO ACADÉMICO INSTITUCIONAL'
         ELSE subtitulo_encabezado
       END
 WHERE codigo IN ('REQUERIMIENTO_INTERNO_A4_V1', 'CERTIFICADO_ESTUDIOS_A4_V1');

COMMIT;
