-- =============================================================================
-- ROLLBACK M81 (exclusivo `sigd_lab`):
-- Revierte la simplificación documental M81, elimina 'REQ_COPIA_DNI_AMBAS_CARAS',
-- restaura los requisitos FUT previos y devuelve el estado a PENDIENTE_HOMOLOGACION.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M81 ROLLBACK] Exclusivo de sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

DELETE FROM sigd_doc.tupa_requisito_documental
 WHERE codigo = 'REQ_COPIA_DNI_AMBAS_CARAS'
   AND fuente_original = 'Criterio SIGD 2026: Homologación documental M81';

UPDATE sigd_doc.tupa_requisito_documental
   SET activo = true,
       estado_homologacion = 'PENDIENTE_HOMOLOGACION',
       actualizado_en = now()
 WHERE id_requisito IN (
   '0d5e2830-22e0-4ad2-9521-196a6c38a529',
   '5b28a40d-451d-4dd4-bac7-038e1ce11b74'
 );

UPDATE sigd_doc.tupa_requisito_documental r
   SET estado_homologacion = 'PENDIENTE_HOMOLOGACION',
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
  JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
 WHERE r.id_procedimiento = p.id_procedimiento
   AND r.activo = true
   AND r.estado_homologacion = 'HOMOLOGADO'
   AND COALESCE(r.fuente_original, '') NOT LIKE 'Lab test%';

DELETE FROM public.sigd_migraciones
 WHERE nombre_script = '81_sigd_lab_homologacion_criterio_tupa_y_dni.sql';

COMMIT;
