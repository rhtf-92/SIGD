-- =============================================================================
-- SIGD - Rollback de Migración M73 (EXCLUSIVA PARA LABORATORIO `sigd_lab`)
-- Bloque 5B-3 Fase 2A: Resoluciones Institucionales (`RES` / `RESOLUCION_A4_V1`)
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M73-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP TRIGGER IF EXISTS tr_proteger_resolucion_hist_worm ON sigd_doc.resolucion_institucional_historial;
DROP FUNCTION IF EXISTS sigd_doc.fn_proteger_resolucion_hist_worm();

DROP TABLE IF EXISTS sigd_doc.resolucion_institucional_historial CASCADE;
DROP TABLE IF EXISTS sigd_doc.resolucion_institucional_detalle CASCADE;

DELETE FROM sigd_doc.politica_documental_unidad
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b53915f'::uuid;

UPDATE sigd_doc.plantilla_documental
   SET titulo_encabezado = 'RESOLUCIÓN INSTITUCIONAL',
       subtitulo_encabezado = 'DOCUMENTO INTERNO INSTITUCIONAL',
       esquema_campos = '{"firmaRequerida": true, "camposRequeridos": ["area_emisora_id", "asunto", "vistos", "considerando", "resuelve"], "requiereNumeracion": true}'::jsonb,
       vigente = FALSE,
       aprobado_oficial = FALSE,
       actualizado_en = now()
 WHERE codigo = 'RESOLUCION_A4_V1'
   AND version = 1;

UPDATE sigd_doc.configuracion_tipo_documento
   SET estado_implementacion = 'EN_DISENO',
       es_operativo = FALSE,
       plantilla_codigo = 'RESOLUCION_A4_V1',
       campos_requeridos = '["area_emisora_id", "asunto", "vistos", "considerando", "resuelve"]'::jsonb,
       firma_requerida = TRUE,
       requiere_numeracion = TRUE,
       flujo_aprobacion = 'FIRMA_DIRECTIVA',
       admite_autonomo = TRUE,
       requiere_expediente = FALSE,
       admite_expediente = TRUE,
       entrega_tipo = 'MIXTA',
       estados_permitidos = '["BORRADOR", "PENDIENTE_FIRMA", "FIRMADO", "EMITIDO", "ANULADO"]'::jsonb,
       formato_numeracion = 'RESOLUCIÓN N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
       prefijo_titulo_pdf = 'RESOLUCIÓN INSTITUCIONAL',
       aprobado_oficial = FALSE,
       observaciones = 'En RutaDoc los actos resolutivos de expediente usan POST /api/v1/expedientes/:id/resolver (sigd_doc.resolucion); unificación DocuCore en diseño',
       actualizado_en = now()
 WHERE codigo = 'RES';
