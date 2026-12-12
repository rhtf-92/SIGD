-- ============================================================================
-- SIGD RENATO - SCRIPT OPCIONAL DE RECONCILIACIÓN FSM (SEPARADO DE MIGRACIÓN 40)
-- Propósito: Corregir manualmente posibles derivas previas entre
-- sigd_rut.estado_actual_expediente y las tablas sigd_tra.expediente / sigd_doc.expediente.
-- No se ejecuta automáticamente con `npm run migrate`.
-- Ejecutar bajo supervisión operativa en ventana controlada si una auditoría
-- de solo lectura detecta discrepancias previas.
-- ============================================================================

UPDATE sigd_tra.expediente t
   SET estado = r.estado_nuevo
  FROM sigd_rut.estado_actual_expediente r
 WHERE t.expediente_id = r.expediente_id
   AND t.estado IS DISTINCT FROM r.estado_nuevo;

UPDATE sigd_doc.expediente d
   SET estado = v.estado_doc
  FROM (
      SELECT r.expediente_id,
             CASE
                 WHEN r.estado_nuevo IN ('RESUELTO', 'ARCHIVADO') THEN 'RESUELTO'
                 WHEN r.estado_nuevo = 'OBSERVADO' THEN 'OBSERVADO'
                 WHEN r.estado_nuevo = 'ANULADO' THEN 'ANULADO'
                 WHEN r.estado_nuevo = 'REGISTRADO' THEN 'REGISTRADO'
                 ELSE 'EN_TRAMITE'
             END AS estado_doc
        FROM sigd_rut.estado_actual_expediente r
  ) v
 WHERE d.expediente_id = v.expediente_id
   AND d.estado IS DISTINCT FROM v.estado_doc;
