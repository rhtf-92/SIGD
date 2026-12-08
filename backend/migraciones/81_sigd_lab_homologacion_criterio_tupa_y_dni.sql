-- =============================================================================
-- SIGD - Migración M81 (EXCLUSIVA PARA LABORATORIO AISLADO `sigd_lab`)
-- Criterio institucional de simplificación documental TUPA-2026:
-- 1. Retira requisitos redundantes "Solicitud en FUT" en procedimientos donde
--    SIGD genera el Formulario Único de Trámite (FUT) digital automáticamente.
-- 2. Homologa los requisitos activos de TUPA-2026 a estado 'HOMOLOGADO' para
--    eliminar avisos técnicos de catálogo pendiente en Mesa de Partes Digital.
-- 3. Incorpora 'Copia simple de DNI (anverso y reverso en un solo PDF)' como
--    requisito documental OPCIONAL en los procedimientos radicables (incluyendo
--    Certificado de Estudios Superiores, Certificado de Inglés, Modular y
--    Constancias).
-- =============================================================================

DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M81] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;

-- 1. Desactivar requisitos que duplican la generación automática del FUT Digital
UPDATE sigd_doc.tupa_requisito_documental r
   SET activo = false,
       estado_homologacion = 'ANULADO',
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
  JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
 WHERE r.id_procedimiento = p.id_procedimiento
   AND r.activo = true
   AND r.tipo_requisito = 'DOCUMENTAL'
   AND (
     r.id_requisito IN (
       '0d5e2830-22e0-4ad2-9521-196a6c38a529',
       '5b28a40d-451d-4dd4-bac7-038e1ce11b74'
     )
     OR (p.genera_expediente = true AND LOWER(r.nombre) LIKE '%fut%')
   );

-- 2. Homologar requisitos vigentes del catálogo TUPA-2026 (excluyendo filas temporales de pruebas)
UPDATE sigd_doc.tupa_requisito_documental r
   SET estado_homologacion = 'HOMOLOGADO',
       proveniencia = CASE
         WHEN r.proveniencia = 'NO_DETERMINADO' THEN 'DISEÑO_SIGD'
         ELSE r.proveniencia
       END,
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
  JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
 WHERE r.id_procedimiento = p.id_procedimiento
   AND r.activo = true
   AND r.estado_homologacion = 'PENDIENTE_HOMOLOGACION'
   AND COALESCE(r.fuente_original, '') NOT LIKE 'Lab test%';

-- 3. Incorporar Copia simple de DNI (anverso y reverso en un solo PDF) como requisito OPCIONAL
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
  'Criterio SIGD 2026: Homologación documental M81',
  'DISEÑO_SIGD',
  'HOMOLOGADO'
FROM sigd_doc.tupa_procedimiento p
JOIN sigd_doc.tupa_version tv ON tv.id_version = p.id_version AND tv.codigo = 'TUPA-2026'
WHERE p.activo = true
  AND p.genera_expediente = true
  AND NOT EXISTS (
    SELECT 1
      FROM sigd_doc.tupa_requisito_documental ex
     WHERE ex.id_procedimiento = p.id_procedimiento
       AND ex.codigo = 'REQ_COPIA_DNI_AMBAS_CARAS'
       AND ex.activo = true
  );

COMMIT;
