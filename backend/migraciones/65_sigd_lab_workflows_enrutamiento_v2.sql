-- =============================================================================
-- SIGD - Migración M65 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Enrutamiento Institucional Versionado V2.0 en RutaDoc / Workflows TUPA
--
-- OBJETIVOS:
--   1. Agregar columna aditiva e instantánea `pasos_snapshot JSONB NULL` en
--      `sigd_rut.workflow_instancia` para congelar la ruta resuelta por TUPA
--      de cada expediente sin alterar instancias históricas `V1.0`.
--   2. Registrar versiones `V2.0` de los workflows (`WF_TUPA_DOC_SDA_DIR:V2.0`,
--      `WF_TUPA_DOC_SDA_SDA:V2.0`, `WF_TUPA_DOC_DIR_DIR:V2.0`) con pasos
--      parametrizados por rol de unidad (`rolUnidad`: RECEPTORA, FINANCIERA,
--      RESPONSABLE, RESOLUTIVA) sin referencias fijas a DIR/SDA cuando TUPA
--      designa otras unidades (`SEC_ACAD`, `CI`, `TES`).
--   3. Migrar `workflow_procedimiento_config` de los 18 procedimientos con
--      workflow hacia `V2.0` preservando intactas las versiones `V1.0`.
--      NO modifica los 54 procedimientos dinámicos ni la jerarquía `sigd_org.area`.
--   4. Ajustar permisos acotados a unidad (`scope = 'AREA'`) para que
--      `GESTOR_ADMINISTRATIVO` (`SEC_ACAD`) y `GESTOR_TESORERIA` (`TES`)
--      puedan registrar `EXPEDIENTE_ATENDER` donde TUPA los designa unidad
--      responsable (sin conceder `DOCUMENTO_PREPARAR_FIRMA` ni permisos globales).
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M65] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

-- 1. Columna aditiva de snapshot (nullable, sin table rewrite / lock prolongado)
ALTER TABLE sigd_rut.workflow_instancia
  ADD COLUMN IF NOT EXISTS pasos_snapshot JSONB NULL;

-- 2. Registrar versiones V2.0 parametrizadas (manteniendo V1.0 vigentes para históricos)
WITH areas_ref AS (
  SELECT
    (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP' LIMIT 1) AS id_mp,
    (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'TES' LIMIT 1) AS id_tes,
    (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SDA' LIMIT 1) AS id_sda,
    (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'DIR' LIMIT 1) AS id_dir
),
wf_defs AS (
  SELECT id_workflow, codigo FROM sigd_rut.workflow_definicion
   WHERE codigo IN ('WF_TUPA_DOC_SDA_DIR', 'WF_TUPA_DOC_SDA_SDA', 'WF_TUPA_DOC_DIR_DIR')
)
INSERT INTO sigd_rut.workflow_version (
  id_workflow,
  version,
  codigo_completo,
  descripcion,
  activo,
  proveniencia,
  fuente_original,
  estado_homologacion,
  pasos
)
SELECT
  d.id_workflow,
  '2.0',
  d.codigo || ':V2.0',
  CASE d.codigo
    WHEN 'WF_TUPA_DOC_SDA_DIR' THEN 'Workflow V2.0 parametrizado por TUPA (Recepción MP -> Tesorería TES -> Unidad Responsable TUPA -> Dirección DIR).'
    WHEN 'WF_TUPA_DOC_SDA_SDA' THEN 'Workflow V2.0 parametrizado por TUPA (Recepción MP -> Tesorería TES -> Unidad Responsable TUPA -> Subdirección SDA).'
    WHEN 'WF_TUPA_DOC_DIR_DIR' THEN 'Workflow V2.0 parametrizado por TUPA financiero/administrativo (Recepción MP -> Tesorería TES -> Unidad Responsable TES -> Dirección DIR).'
  END,
  true,
  'DISEÑO_SIGD',
  'M65 Reorganización Enrutamiento RutaDoc V2.0 (Bloque 1)',
  'PENDIENTE_HOMOLOGACION',
  CASE d.codigo
    WHEN 'WF_TUPA_DOC_SDA_DIR' THEN jsonb_build_array(
      jsonb_build_object('orden', 1, 'nombre', 'RECEPCION_DOCUMENTAL_MESA_PARTES', 'rolUnidad', 'RECEPTORA', 'areaId', a.id_mp, 'areaCodigo', 'MP', 'perfilRequerido', 'GESTOR_RECEPCION_DOCUMENTAL', 'accionRequerida', 'REVISION_REQUISITOS', 'permiteObservacion', true, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 2, 'nombre', 'VALIDACION_PAGO_TESORERIA', 'rolUnidad', 'FINANCIERA', 'areaId', a.id_tes, 'areaCodigo', 'TES', 'perfilRequerido', 'GESTOR_TESORERIA', 'accionRequerida', 'VALIDACION_PAGO', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 3, 'nombre', 'DERIVACION_UNIDAD_RESPONSABLE', 'rolUnidad', 'RECEPTORA', 'areaId', a.id_mp, 'areaCodigo', 'MP', 'perfilRequerido', 'GESTOR_RECEPCION_DOCUMENTAL', 'accionRequerida', 'DERIVACION_AREA', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 4, 'nombre', 'ATENCION_UNIDAD_RESPONSABLE', 'rolUnidad', 'RESPONSABLE', 'areaId', NULL, 'areaCodigo', NULL, 'perfilRequerido', NULL, 'accionRequerida', 'ATENCION_TECNICA', 'permiteObservacion', true, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 5, 'nombre', 'APROBACION_Y_FIRMA_DIRECCION', 'rolUnidad', 'RESOLUTIVA', 'areaId', a.id_dir, 'areaCodigo', 'DIR', 'perfilRequerido', 'APROBADOR_DIRECCION', 'accionRequerida', 'FIRMA', 'permiteObservacion', false, 'esResolutivo', true, 'esFinal', false),
      jsonb_build_object('orden', 6, 'nombre', 'NOTIFICACION_Y_ARCHIVO', 'rolUnidad', 'RESOLUTIVA', 'areaId', a.id_dir, 'areaCodigo', 'DIR', 'perfilRequerido', 'GESTOR_ADMINISTRATIVO', 'accionRequerida', 'ARCHIVO', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', true)
    )
    WHEN 'WF_TUPA_DOC_SDA_SDA' THEN jsonb_build_array(
      jsonb_build_object('orden', 1, 'nombre', 'RECEPCION_DOCUMENTAL_MESA_PARTES', 'rolUnidad', 'RECEPTORA', 'areaId', a.id_mp, 'areaCodigo', 'MP', 'perfilRequerido', 'GESTOR_RECEPCION_DOCUMENTAL', 'accionRequerida', 'REVISION_REQUISITOS', 'permiteObservacion', true, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 2, 'nombre', 'VALIDACION_PAGO_TESORERIA', 'rolUnidad', 'FINANCIERA', 'areaId', a.id_tes, 'areaCodigo', 'TES', 'perfilRequerido', 'GESTOR_TESORERIA', 'accionRequerida', 'VALIDACION_PAGO', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 3, 'nombre', 'DERIVACION_UNIDAD_RESPONSABLE', 'rolUnidad', 'RECEPTORA', 'areaId', a.id_mp, 'areaCodigo', 'MP', 'perfilRequerido', 'GESTOR_RECEPCION_DOCUMENTAL', 'accionRequerida', 'DERIVACION_AREA', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 4, 'nombre', 'ATENCION_UNIDAD_RESPONSABLE', 'rolUnidad', 'RESPONSABLE', 'areaId', NULL, 'areaCodigo', NULL, 'perfilRequerido', NULL, 'accionRequerida', 'ATENCION_TECNICA', 'permiteObservacion', true, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 5, 'nombre', 'APROBACION_Y_FIRMA_SUBDIRECCION', 'rolUnidad', 'RESOLUTIVA', 'areaId', a.id_sda, 'areaCodigo', 'SDA', 'perfilRequerido', 'SUBDIRECTOR_ACADEMICO', 'accionRequerida', 'FIRMA', 'permiteObservacion', false, 'esResolutivo', true, 'esFinal', false),
      jsonb_build_object('orden', 6, 'nombre', 'NOTIFICACION_Y_ARCHIVO', 'rolUnidad', 'RESOLUTIVA', 'areaId', a.id_sda, 'areaCodigo', 'SDA', 'perfilRequerido', 'SUBDIRECTOR_ACADEMICO', 'accionRequerida', 'ARCHIVO', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', true)
    )
    WHEN 'WF_TUPA_DOC_DIR_DIR' THEN jsonb_build_array(
      jsonb_build_object('orden', 1, 'nombre', 'RECEPCION_DOCUMENTAL_MESA_PARTES', 'rolUnidad', 'RECEPTORA', 'areaId', a.id_mp, 'areaCodigo', 'MP', 'perfilRequerido', 'GESTOR_RECEPCION_DOCUMENTAL', 'accionRequerida', 'REVISION_REQUISITOS', 'permiteObservacion', true, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 2, 'nombre', 'VALIDACION_PAGO_TESORERIA', 'rolUnidad', 'FINANCIERA', 'areaId', a.id_tes, 'areaCodigo', 'TES', 'perfilRequerido', 'GESTOR_TESORERIA', 'accionRequerida', 'VALIDACION_PAGO', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 3, 'nombre', 'DERIVACION_UNIDAD_RESPONSABLE', 'rolUnidad', 'RECEPTORA', 'areaId', a.id_mp, 'areaCodigo', 'MP', 'perfilRequerido', 'GESTOR_RECEPCION_DOCUMENTAL', 'accionRequerida', 'DERIVACION_AREA', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 4, 'nombre', 'VERIFICACION_Y_ATENCION_TESORERIA', 'rolUnidad', 'RESPONSABLE', 'areaId', a.id_tes, 'areaCodigo', 'TES', 'perfilRequerido', 'GESTOR_TESORERIA', 'accionRequerida', 'ATENCION_TECNICA', 'permiteObservacion', true, 'esResolutivo', false, 'esFinal', false),
      jsonb_build_object('orden', 5, 'nombre', 'APROBACION_Y_FIRMA_DIRECCION', 'rolUnidad', 'RESOLUTIVA', 'areaId', a.id_dir, 'areaCodigo', 'DIR', 'perfilRequerido', 'APROBADOR_DIRECCION', 'accionRequerida', 'FIRMA', 'permiteObservacion', false, 'esResolutivo', true, 'esFinal', false),
      jsonb_build_object('orden', 6, 'nombre', 'NOTIFICACION_Y_ARCHIVO', 'rolUnidad', 'RESOLUTIVA', 'areaId', a.id_dir, 'areaCodigo', 'DIR', 'perfilRequerido', 'GESTOR_ADMINISTRATIVO', 'accionRequerida', 'ARCHIVO', 'permiteObservacion', false, 'esResolutivo', false, 'esFinal', true)
    )
  END
FROM wf_defs d
CROSS JOIN areas_ref a
ON CONFLICT (codigo_completo) DO UPDATE
  SET pasos = EXCLUDED.pasos,
      descripcion = EXCLUDED.descripcion,
      activo = true;

-- 3. Migrar configuraciones de los 18 procedimientos con workflow de V1.0 -> V2.0 (desactivando solo el vínculo V1.0)
UPDATE sigd_rut.workflow_procedimiento_config wc
   SET activo = false,
       actualizado_en = now()
  FROM sigd_rut.workflow_version wv
 WHERE wc.id_version_workflow = wv.id_version
   AND wv.version = '1.0'
   AND wc.activo = true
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

INSERT INTO sigd_rut.workflow_procedimiento_config (id_procedimiento, id_version_workflow, activo)
SELECT
  tp.id_procedimiento,
  wv.id_version,
  true
FROM sigd_doc.tupa_procedimiento tp
JOIN sigd_rut.workflow_version wv
  ON wv.codigo_completo = CASE
    WHEN tp.codigo_ref = 'p4-fila-02' THEN 'WF_TUPA_DOC_DIR_DIR:V2.0'
    WHEN tp.codigo_ref IN ('p5-fila-06', 'p5-fila-11') THEN 'WF_TUPA_DOC_SDA_SDA:V2.0'
    ELSE 'WF_TUPA_DOC_SDA_DIR:V2.0'
  END
WHERE tp.codigo_ref IN (
  'p1-fila-05', 'p1-fila-06', 'p4-fila-02', 'p4-fila-05', 'p4-fila-06',
  'p4-fila-07', 'p4-fila-10', 'p4-fila-15', 'p5-fila-06', 'p5-fila-07',
  'p5-fila-09', 'p5-fila-10', 'p5-fila-11', 'p5-fila-18', 'p5-fila-19',
  'p5-fila-20', 'p5-fila-21', 'p6-fila-04'
)
ON CONFLICT (id_procedimiento, id_version_workflow) DO UPDATE
  SET activo = true,
      actualizado_en = now();

-- 4. Permisos acotados a unidad (scope='AREA') para atención técnica en SEC_ACAD y TES
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po
  JOIN sigd_org.permiso_sistema p ON p.codigo = 'EXPEDIENTE_ATENDER'
 WHERE po.codigo IN ('GESTOR_ADMINISTRATIVO', 'GESTOR_TESORERIA')
ON CONFLICT DO NOTHING;

-- 5. Políticas documentales provisionales acotadas en CI y TES (redacción de informe propio sin autoridad de firma)
INSERT INTO sigd_doc.politica_documental_unidad (
  area_id, tipo_documental_id, accion, roles_permitidos,
  requiere_autoridad_firma, alcance, aplica_subarbol, aprobado_oficial, vigente, observaciones
)
SELECT
  a.area_id,
  td.tipo_documental_id,
  'REDACTAR',
  '["DIRECTOR", "SECRETARIO", "ESPECIALISTA"]'::jsonb,
  false,
  'PROPIA',
  false,
  false,
  true,
  'Provisional Bloque 1 lab: informe técnico de Centro de Idiomas (sin facultad de firma).'
FROM sigd_org.area a
JOIN sigd_doc.tipo_documento td ON td.codigo = 'INF'
WHERE a.codigo = 'CI'
ON CONFLICT (area_id, tipo_documental_id, accion) DO NOTHING;

UPDATE sigd_doc.politica_documental_unidad p
   SET roles_permitidos = '["DIRECTOR", "SECRETARIO", "TESORERIA"]'::jsonb,
       actualizado_en = now()
  FROM sigd_org.area a, sigd_doc.tipo_documento td
 WHERE p.area_id = a.area_id
   AND p.tipo_documental_id = td.tipo_documental_id
   AND a.codigo = 'TES'
   AND td.codigo = 'INF'
   AND p.accion = 'REDACTAR';
