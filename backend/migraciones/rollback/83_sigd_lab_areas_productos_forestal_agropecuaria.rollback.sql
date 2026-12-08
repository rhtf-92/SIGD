-- =============================================================================
-- SIGD - Rollback Migración M83 (`sigd_lab`)
-- Revierte las unidades responsables de p2-fila-09..p3-fila-07 hacia DIR.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M83 ROLLBACK] Script exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

UPDATE sigd_doc.tupa_procedimiento p
   SET unidad_responsable_id = a.area_id,
       actualizado_en = now()
  FROM sigd_doc.tupa_version tv,
       sigd_org.area a
 WHERE tv.id_version = p.id_version
   AND tv.codigo = 'TUPA-2026'
   AND tv.estado = 'VIGENTE'
   AND a.codigo = 'DIR'
   AND p.activo = true
   AND p.codigo_ref IN (
     'p2-fila-09',
     'p2-fila-10',
     'p3-fila-01',
     'p3-fila-02',
     'p3-fila-03',
     'p3-fila-04',
     'p3-fila-05',
     'p3-fila-06',
     'p3-fila-07'
   );

COMMIT;
