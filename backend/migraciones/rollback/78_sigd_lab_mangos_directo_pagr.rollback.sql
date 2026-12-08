-- Rollback seguro de Migración M78 (`sigd_lab` exclusivamente)
DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M78-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

UPDATE sigd_doc.configuracion_atencion_comercial
   SET activo = FALSE
 WHERE codigo_tupa = 'p2-fila-09'
   AND version = 2;

DELETE FROM sigd_doc.configuracion_atencion_comercial cac
 WHERE cac.codigo_tupa = 'p2-fila-09'
   AND cac.version = 2
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_doc.solicitud_tramite_dinamico s
      WHERE s.config_comercial_id = cac.config_id
   );

UPDATE sigd_doc.configuracion_atencion_comercial
   SET activo = TRUE,
       observacion_institucional = 'Configuración provisional Bloque 3 en sigd_lab hasta confirmación institucional.'
 WHERE codigo_tupa = 'p2-fila-09'
   AND version = 1;

COMMIT;
