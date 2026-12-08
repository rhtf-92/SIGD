-- =============================================================================
-- SIGD - Rollback de Migración M72 (EXCLUSIVA PARA LABORATORIO `sigd_lab`)
-- Bloque 5B-2: Constancias Institucionales (`CONST` / `CONSTANCIA_A4_V1`)
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M72-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS sigd_doc.constancia_institucional_historial CASCADE;
DROP TABLE IF EXISTS sigd_doc.constancia_verificacion_area CASCADE;
DROP TABLE IF EXISTS sigd_doc.constancia_institucional_detalle CASCADE;

DELETE FROM sigd_doc.politica_documental_unidad
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b539161'::uuid;

UPDATE sigd_doc.plantilla_documental
   SET titulo_encabezado = 'CONSTANCIA',
       subtitulo_encabezado = 'DOCUMENTO INSTITUCIONAL EXTERNO',
       esquema_campos = '{"firmaRequerida": true, "camposRequeridos": ["area_emisora_id", "beneficiario", "asunto", "cuerpo"], "requiereNumeracion": true}'::jsonb,
       vigente = FALSE,
       aprobado_oficial = FALSE,
       actualizado_en = now()
 WHERE codigo = 'CONSTANCIA_A4_V1'
   AND version = 1;

UPDATE sigd_doc.configuracion_tipo_documento
   SET estado_implementacion = 'EN_DISENO',
       es_operativo = FALSE,
       plantilla_codigo = 'CONSTANCIA_A4_V1',
       campos_requeridos = '["area_emisora_id", "beneficiario", "asunto", "cuerpo"]'::jsonb,
       firma_requerida = TRUE,
       requiere_numeracion = TRUE,
       flujo_aprobacion = 'AUTORIDAD_UNIDAD',
       admite_autonomo = TRUE,
       requiere_expediente = FALSE,
       admite_expediente = TRUE,
       entrega_tipo = 'EXTERNA',
       estados_permitidos = '["BORRADOR", "PENDIENTE_FIRMA", "FIRMADO", "EMITIDO", "ANULADO"]'::jsonb,
       formato_numeracion = 'CONSTANCIA N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
       prefijo_titulo_pdf = 'CONSTANCIA',
       aprobado_oficial = FALSE,
       observaciones = 'Pendiente de formato de emisión al administrado y casilla',
       actualizado_en = now()
 WHERE codigo = 'CONST';
