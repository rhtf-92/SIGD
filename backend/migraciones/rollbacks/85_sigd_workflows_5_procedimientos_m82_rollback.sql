-- =============================================================================
-- Rollback Migración M85
-- Elimina los vínculos de workflow V2.0 asignados a los 5 procedimientos M82.
-- =============================================================================

BEGIN;

DELETE FROM sigd_rut.workflow_procedimiento_config wc
 USING sigd_doc.tupa_procedimiento tp,
       sigd_doc.tupa_version tv,
       sigd_rut.workflow_version wv
 WHERE wc.id_procedimiento = tp.id_procedimiento
   AND tv.id_version = tp.id_version
   AND tv.codigo = 'TUPA-2026'
   AND wc.id_version_workflow = wv.id_version
   AND tp.codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
   AND wv.codigo_completo IN (
     'WF_TUPA_DOC_SDA_DIR:V2.0',
     'WF_TUPA_DOC_SDA_SDA:V2.0',
     'WF_TUPA_DOC_DIR_DIR:V2.0'
   );

COMMIT;
