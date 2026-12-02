-- =============================================================================
-- Rollback Migración 61 · Simplificación Digital de Solicitud FUT
-- =============================================================================

BEGIN;

UPDATE sigd_doc.tupa_requisito_documental rd
   SET tipo_requisito = 'DOCUMENTAL',
       es_anexo_digital = true,
       descripcion = 'Documento o anexo probatorio requerido en formato PDF.',
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
 WHERE rd.id_procedimiento = p.id_procedimiento
   AND p.codigo_ref IN ('p6-fila-02', 'p5-fila-21')
   AND rd.codigo = 'REQ-01'
   AND rd.nombre ILIKE '%FUT%';

COMMIT;
