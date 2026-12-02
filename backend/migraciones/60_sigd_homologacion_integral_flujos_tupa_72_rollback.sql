-- Rollback de Migración 60: Homologación Integral de los 72 Procedimientos y Flujos TUPA-2026
BEGIN;

UPDATE sigd_doc.tupa_procedimiento
   SET categoria = 'PROCEDIMIENTO_PENDIENTE',
       genera_expediente = NULL,
       actualizado_en = now()
 WHERE codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03');

UPDATE sigd_doc.tupa_procedimiento
   SET categoria = 'ACTUACION_INTERNA',
       tipo_formulario = 'ACTUACION_INTERNA',
       actualizado_en = now()
 WHERE codigo_ref IN ('p1-fila-01', 'p1-fila-02', 'p1-fila-03', 'p1-fila-04', 'p4-fila-13');

COMMIT;
