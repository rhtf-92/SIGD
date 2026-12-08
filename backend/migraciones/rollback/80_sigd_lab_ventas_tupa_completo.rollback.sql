-- Rollback seguro de Migración M80 (`sigd_lab` exclusivamente)
DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M80-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

UPDATE sigd_doc.configuracion_atencion_comercial
   SET activo = FALSE
 WHERE codigo_tupa IN ('p2-fila-10', 'p3-fila-02', 'p3-fila-03', 'p3-fila-04', 'p3-fila-05', 'p3-fila-06', 'p3-fila-07')
    OR (codigo_tupa = 'p2-fila-09' AND version = 3);

DELETE FROM sigd_doc.configuracion_atencion_comercial cac
 WHERE (
         cac.codigo_tupa IN ('p2-fila-10', 'p3-fila-02', 'p3-fila-03', 'p3-fila-04', 'p3-fila-05', 'p3-fila-06', 'p3-fila-07')
         OR (cac.codigo_tupa = 'p2-fila-09' AND cac.version = 3)
       )
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_doc.solicitud_tramite_dinamico s
      WHERE s.config_comercial_id = cac.config_id
   );

UPDATE sigd_doc.configuracion_atencion_comercial
   SET activo = TRUE
 WHERE codigo_tupa = 'p2-fila-09'
   AND version = 2;

COMMIT;
