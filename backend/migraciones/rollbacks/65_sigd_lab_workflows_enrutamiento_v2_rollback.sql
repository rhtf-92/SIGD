-- =============================================================================
-- ROLLBACK Migración M65 (EXCLUSIVA DE LABORATORIO `sigd_lab`)
-- Revierte configuraciones V2.0 -> V1.0, columna pasos_snapshot y ajustes M65.
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M65-ROLLBACK] Rollback exclusivo de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Reactivar configuración V1.0 y eliminar vínculos V2.0
DELETE FROM sigd_rut.workflow_procedimiento_config wc
 USING sigd_rut.workflow_version wv
 WHERE wc.id_version_workflow = wv.id_version
   AND wv.version = '2.0'
   AND wv.codigo_completo IN (
     'WF_TUPA_DOC_SDA_DIR:V2.0',
     'WF_TUPA_DOC_SDA_SDA:V2.0',
     'WF_TUPA_DOC_DIR_DIR:V2.0'
   );

UPDATE sigd_rut.workflow_procedimiento_config wc
   SET activo = true,
       actualizado_en = now()
  FROM sigd_rut.workflow_version wv
 WHERE wc.id_version_workflow = wv.id_version
   AND wv.version = '1.0'
   AND wc.id_procedimiento IN (
     SELECT tp.id_procedimiento
       FROM sigd_doc.tupa_procedimiento tp
      WHERE tp.codigo_ref IN (
        'p1-fila-05', 'p1-fila-06', 'p4-fila-02', 'p4-fila-05', 'p4-fila-06',
        'p4-fila-07', 'p4-fila-10', 'p4-fila-15', 'p5-fila-06', 'p5-fila-07',
        'p5-fila-09', 'p5-fila-10', 'p5-fila-11', 'p5-fila-18', 'p5-fila-19',
        'p5-fila-20', 'p5-fila-21', 'p6-fila-04'
      )
   );

-- 2. Eliminar versiones V2.0 si no tienen instancias huérfanas
DELETE FROM sigd_rut.workflow_version
 WHERE codigo_completo IN (
   'WF_TUPA_DOC_SDA_DIR:V2.0',
   'WF_TUPA_DOC_SDA_SDA:V2.0',
   'WF_TUPA_DOC_DIR_DIR:V2.0'
 );

-- 3. Quitar columna pasos_snapshot
ALTER TABLE sigd_rut.workflow_instancia
  DROP COLUMN IF EXISTS pasos_snapshot;

-- 4. Revertir permisos agregados en M65
DELETE FROM sigd_org.perfil_permiso pp
 USING sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE pp.perfil_id = po.perfil_id
   AND pp.permiso_id = p.permiso_id
   AND po.codigo IN ('GESTOR_ADMINISTRATIVO', 'GESTOR_TESORERIA')
   AND p.codigo = 'EXPEDIENTE_ATENDER';

-- 5. Revertir registro de migración M65
DELETE FROM public.sigd_migraciones
 WHERE nombre_script = '65_sigd_lab_workflows_enrutamiento_v2.sql';
