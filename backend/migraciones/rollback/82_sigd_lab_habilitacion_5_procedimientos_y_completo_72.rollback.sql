-- =============================================================================
-- ROLLBACK M82 (exclusivo `sigd_lab`):
-- Revierte la habilitación de los 5 procedimientos y los devuelve a
-- PROCEDIMIENTO_PENDIENTE / genera_expediente = NULL.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M82 ROLLBACK] Exclusivo de sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

DELETE FROM sigd_doc.tupa_requisito_documental
 WHERE codigo = 'REQ_COPIA_DNI_AMBAS_CARAS'
   AND fuente_original = 'Criterio SIGD 2026: Habilitación M82';

UPDATE sigd_doc.tupa_requisito_documental r
   SET activo = true,
       estado_homologacion = 'HOMOLOGADO',
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
  JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
 WHERE r.id_procedimiento = p.id_procedimiento
   AND p.codigo_ref = 'p6-fila-03'
   AND r.tipo_requisito = 'AMBIGUO';

UPDATE sigd_doc.tupa_procedimiento p
   SET categoria = 'PROCEDIMIENTO_PENDIENTE',
       genera_expediente = NULL,
       unidad_receptora_id = COALESCE(
         (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR' AND vigente = true LIMIT 1),
         p.unidad_receptora_id
       ),
       unidad_responsable_id = CASE
         WHEN p.codigo_ref = 'p5-fila-08' THEN COALESCE(
           (SELECT area_id FROM sigd_org.area WHERE codigo = 'SDA' AND vigente = true LIMIT 1),
           p.unidad_responsable_id
         )
         ELSE p.unidad_responsable_id
       END,
       actualizado_en = now()
  FROM sigd_doc.tupa_version tv
 WHERE tv.id_version = p.id_version
   AND tv.codigo = 'TUPA-2026'
   AND p.codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03');

DELETE FROM public.sigd_migraciones
 WHERE nombre_script = '82_sigd_lab_habilitacion_5_procedimientos_y_completo_72.sql';

COMMIT;
