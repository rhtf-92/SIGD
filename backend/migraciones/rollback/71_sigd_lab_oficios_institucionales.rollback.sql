-- =============================================================================
-- ROLLBACK Migración M71 (EXCLUSIVO PARA `sigd_lab`)
-- Revierte tablas, índices, políticas, constraints y configuración `OFI`
-- restaurando el estado previo a Bloque 5B-1.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M71-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

DROP TABLE IF EXISTS sigd_doc.oficio_institucional_historial;
DROP TABLE IF EXISTS sigd_doc.oficio_institucional_detalle;

DROP INDEX IF EXISTS sigd_doc.uq_doc_interno_numeracion_unidad;

DELETE FROM sigd_doc.politica_documental_unidad
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b53915d'::uuid;

-- Restaurar estado previo de configuracion_tipo_documento y plantilla_documental para OFI
UPDATE sigd_doc.configuracion_tipo_documento
   SET estado_implementacion = 'EN_DISENO',
       es_operativo = FALSE,
       campos_requeridos = '["area_emisora_id", "destinatario_externo", "asunto", "cuerpo"]'::jsonb,
       flujo_aprobacion = 'FIRMA_DIRECTIVA',
       entrega_tipo = 'EXTERNA',
       estados_permitidos = '["BORRADOR", "PENDIENTE_FIRMA", "FIRMADO", "EMITIDO", "ANULADO"]'::jsonb,
       prefijo_titulo_pdf = 'OFICIO INSTITUCIONAL',
       aprobado_oficial = FALSE,
       observaciones = 'Pendiente de directorio externo, canal de salida externa y aprobación oficial',
       actualizado_en = now()
 WHERE codigo = 'OFI';

UPDATE sigd_doc.plantilla_documental
   SET titulo_encabezado = 'OFICIO INSTITUCIONAL',
       subtitulo_encabezado = 'DOCUMENTO INSTITUCIONAL EXTERNO',
       esquema_campos = '{
         "firmaRequerida": true,
         "camposRequeridos": ["area_emisora_id", "destinatario_externo", "asunto", "cuerpo"],
         "requiereNumeracion": true
       }'::jsonb,
       vigente = FALSE,
       aprobado_oficial = FALSE,
       actualizado_en = now()
 WHERE codigo = 'OFICIO_A4_V1'
   AND version = 1;

-- Limpiar cualquier registro OFI de laboratorio antes de restaurar constraint si hubiese quedado alguno en PENDIENTE_REVISION
DELETE FROM sigd_doc.documento_interno
 WHERE tipo_documental_id = 'a373f0c7-8d3e-4328-aec1-78409b53915d'::uuid;

ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_borrador;

ALTER TABLE sigd_doc.documento_interno
  ADD CONSTRAINT chk_doc_interno_borrador CHECK (
    (
      estado::text = 'BORRADOR'::text
      AND numero_documento IS NULL
      AND numero_correlativo IS NULL
      AND emitido_en IS NULL
      AND emitido_por IS NULL
    )
    OR (
      estado::text = ANY (ARRAY['PENDIENTE_FIRMA'::character varying, 'FIRMADO'::character varying]::text[])
      AND numero_documento IS NOT NULL
      AND numero_correlativo > 0
      AND anio_fiscal IS NOT NULL
      AND sigla_emisor IS NOT NULL
    )
    OR (
      estado::text = 'EMITIDO'::text
      AND (numero_correlativo IS NULL OR numero_correlativo > 0)
    )
    OR (
      estado::text = 'ANULADO'::text
      AND motivo_anulacion IS NOT NULL
      AND anulado_en IS NOT NULL
      AND anulado_por IS NOT NULL
    )
  );

ALTER TABLE sigd_doc.documento_interno
  DROP CONSTRAINT IF EXISTS chk_doc_interno_estado;

ALTER TABLE sigd_doc.documento_interno
  ADD CONSTRAINT chk_doc_interno_estado CHECK (
    estado::text = ANY (ARRAY[
      'BORRADOR'::character varying,
      'PENDIENTE_FIRMA'::character varying,
      'EMITIDO'::character varying,
      'FIRMADO'::character varying,
      'ANULADO'::character varying
    ]::text[])
  );

DELETE FROM sigd_doc.sigla_documental_area
 WHERE observaciones LIKE 'Sigla provisional Bloque 5B-1 sigd_lab%';

DELETE FROM public.sigd_migraciones
 WHERE nombre_script = '71_sigd_lab_oficios_institucionales.sql';
