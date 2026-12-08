-- ============================================================================
-- ROLLBACK MIGRACIÓN 76 (EXCLUSIVA sigd_lab): Reglas opcionales ARCHIVAR
-- Remueve únicamente las reglas globales insertadas por M76 si no existen
-- vínculos formales ARCHIVAR que dependan de ellas (tabla reglas no tiene FKs entrantes).
-- ============================================================================

DELETE FROM sigd_doc.regla_actuacion_documental_rutadoc r
USING sigd_doc.tipo_documento td
WHERE r.tipo_documental_id = td.tipo_documental_id
  AND r.accion_rutadoc = 'ARCHIVAR'
  AND r.area_origen_id IS NULL
  AND td.codigo IN ('PROV', 'MEM', 'INF')
  AND r.aprobado_oficial = false;

DELETE FROM public.sigd_migraciones
WHERE nombre_script = '76_sigd_lab_regla_archivo_sustento.sql';
