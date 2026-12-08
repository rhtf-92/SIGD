-- =============================================================================
-- SIGD - Migración M85
-- Asigna versiones de workflow V2.0 en `sigd_rut.workflow_procedimiento_config`
-- para los 5 procedimientos TUPA-2026 habilitados en M82 que quedaron sin mapeo
-- de circuito dinámico (p4-fila-16, p5-fila-05, p5-fila-08, p6-fila-02, p6-fila-03).
-- DML idempotente (sin bloqueos de tabla). Compatible con sigd_lab y producción.
-- =============================================================================

BEGIN;

INSERT INTO sigd_rut.workflow_procedimiento_config (id_procedimiento, id_version_workflow, activo)
SELECT
  tp.id_procedimiento,
  wv.id_version,
  true
FROM sigd_doc.tupa_procedimiento tp
JOIN sigd_doc.tupa_version tv
  ON tv.id_version = tp.id_version
 AND tv.codigo = 'TUPA-2026'
JOIN sigd_rut.workflow_version wv
  ON wv.codigo_completo = CASE
    WHEN tp.codigo_ref IN ('p4-fila-16', 'p5-fila-05') THEN 'WF_TUPA_DOC_SDA_DIR:V2.0'
    WHEN tp.codigo_ref IN ('p5-fila-08', 'p6-fila-03') THEN 'WF_TUPA_DOC_SDA_SDA:V2.0'
    WHEN tp.codigo_ref = 'p6-fila-02' THEN 'WF_TUPA_DOC_DIR_DIR:V2.0'
  END
 AND wv.activo = true
WHERE tp.codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
  AND tp.activo = true
ON CONFLICT (id_procedimiento, id_version_workflow) DO UPDATE
  SET activo = true,
      actualizado_en = now();

COMMIT;
