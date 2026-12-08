-- =============================================================================
-- SIGD - Migración M82 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Habilita los 5 procedimientos ciudadanos de TUPA-2026 que figuraban en estado
-- PROCEDIMIENTO_PENDIENTE / genera_expediente = NULL para radicación completa en
-- Mesa de Partes Digital con FUT, CUT y Orden de Cargo:
--   - p4-fila-16: Derecho de duplicado de Título.
--   - p5-fila-05: Derecho de Reincorporación (Reingreso)
--   - p5-fila-08: Constancias (Otros: de Título, estudios, de Matrícula)
--   - p6-fila-02: Acceso a la Información Pública. S/. 10.00 por C/Hoja
--   - p6-fila-03: Búsqueda y Duplicados de Boletas (C/U) Síllabus (C/U) Otros Trámites
-- Total radicables con expediente CUT en TUPA-2026: 23 procedimientos (72 total).
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M82] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

-- 1. Habilitar radicación formal (Mesa de Partes -> área responsable) para los 5 procedimientos
UPDATE sigd_doc.tupa_procedimiento p
   SET categoria = 'PROCEDIMIENTO_APROBADO',
       genera_expediente = true,
       unidad_receptora_id = COALESCE(
         (SELECT area_id FROM sigd_org.area WHERE codigo = 'MP' AND vigente = true LIMIT 1),
         p.unidad_receptora_id
       ),
       unidad_responsable_id = CASE
         WHEN p.codigo_ref = 'p5-fila-08' THEN COALESCE(
           (SELECT area_id FROM sigd_org.area WHERE codigo = 'SEC_ACAD' AND vigente = true LIMIT 1),
           p.unidad_responsable_id
         )
         ELSE p.unidad_responsable_id
       END,
       actualizado_en = now()
  FROM sigd_doc.tupa_version tv
 WHERE tv.id_version = p.id_version
   AND tv.codigo = 'TUPA-2026'
   AND p.codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03');

-- 2. Retirar requisito ambiguo histórico "Otros Trámites Administrativos" de p6-fila-03
UPDATE sigd_doc.tupa_requisito_documental r
   SET activo = false,
       estado_homologacion = 'ANULADO',
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
  JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
 WHERE r.id_procedimiento = p.id_procedimiento
   AND p.codigo_ref = 'p6-fila-03'
   AND r.tipo_requisito = 'AMBIGUO'
   AND r.activo = true;

-- 3. Agregar Copia simple de DNI (anverso y reverso en un solo PDF) opcional y homologada
INSERT INTO sigd_doc.tupa_requisito_documental (
  id_requisito,
  id_procedimiento,
  registro_version_id,
  codigo,
  nombre,
  descripcion,
  tipo_requisito,
  es_anexo_digital,
  obligatorio,
  orden,
  formatos_permitidos,
  activo,
  fuente_original,
  proveniencia,
  estado_homologacion
)
SELECT
  gen_random_uuid(),
  p.id_procedimiento,
  p.registro_version_id,
  'REQ_COPIA_DNI_AMBAS_CARAS',
  'Copia simple de DNI (anverso y reverso en un solo PDF)',
  'Adjunte ambas caras de su DNI (anverso y reverso en una sola hoja / archivo PDF legible).',
  'DOCUMENTAL',
  true,
  false,
  1,
  'application/pdf',
  true,
  'Criterio SIGD 2026: Habilitación M82',
  'DISEÑO_SIGD',
  'HOMOLOGADO'
FROM sigd_doc.tupa_procedimiento p
JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
WHERE p.codigo_ref IN ('p4-fila-16', 'p5-fila-05', 'p5-fila-08', 'p6-fila-02', 'p6-fila-03')
  AND p.activo = true
  AND NOT EXISTS (
    SELECT 1
      FROM sigd_doc.tupa_requisito_documental ex
     WHERE ex.id_procedimiento = p.id_procedimiento
       AND ex.codigo = 'REQ_COPIA_DNI_AMBAS_CARAS'
       AND ex.activo = true
  );

COMMIT;
