-- ============================================================================
-- MIGRACIÓN 76 (EXCLUSIVA sigd_lab): Reglas opcionales de sustento documental
-- para la actuación ARCHIVAR en RutaDoc/DocuCore (Bloque 6A-5, Fase 2B).
-- Aditiva, sin bloqueo de tablas ni alteración de sigd_prueba o FSM WORM.
-- ============================================================================

INSERT INTO sigd_doc.regla_actuacion_documental_rutadoc (
  accion_rutadoc,
  tipo_documental_id,
  area_origen_id,
  modo_sustento,
  exige_estado_minimo,
  vigente,
  aprobado_oficial,
  observaciones
)
SELECT
  'ARCHIVAR',
  td.tipo_documental_id,
  NULL::uuid,
  'OPCIONAL',
  'EMITIDO',
  true,
  false,
  r.obs
FROM (VALUES
  ('PROV', 'Proveído emitido opcional como sustento administrativo de archivamiento (lab)'),
  ('MEM',  'Memorando emitido opcional como sustento administrativo de archivamiento (lab)'),
  ('INF',  'Informe institucional emitido o revisado conforme opcional como sustento de archivamiento (lab)')
) AS r(tipo_codigo, obs)
JOIN sigd_doc.tipo_documento td ON td.codigo = r.tipo_codigo
ON CONFLICT (
  accion_rutadoc,
  tipo_documental_id,
  COALESCE(area_origen_id, '00000000-0000-0000-0000-000000000000'::uuid)
) DO NOTHING;
