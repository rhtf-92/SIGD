-- =============================================================================
-- Migración 61 · Simplificación Digital de Solicitud FUT (Sin PDF Redundante)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- -----------------------------------------------------------------------------
-- Objetivo:
--   Alinea los requisitos heredados "Solicitud dirigida a Dirección en FUT"
--   (p6-fila-02 Acceso a la Información Pública y p5-fila-21 Traslado Externo)
--   con la regla institucional de FUT Digital automático (Art. 113 TUO Ley 27444
--   y D.S. 021-2019-JUS Art. 10), evitando exigir la subida redundante de un
--   FUT escaneado en PDF cuando el formulario web ya genera el Folio 1 oficial.
-- =============================================================================

BEGIN;

UPDATE sigd_doc.tupa_requisito_documental rd
   SET tipo_requisito = 'DECLARATIVO',
       es_anexo_digital = false,
       id_anexo = NULL,
       descripcion = 'Se cumple automáticamente al completar el formulario digital (FUT Digital — Art. 113 TUO Ley 27444). No requiere adjuntar PDF adicional.',
       estado_homologacion = 'HOMOLOGADO',
       actualizado_en = now()
  FROM sigd_doc.tupa_procedimiento p
 WHERE rd.id_procedimiento = p.id_procedimiento
   AND p.codigo_ref IN ('p6-fila-02', 'p5-fila-21')
   AND rd.codigo = 'REQ-01'
   AND rd.nombre ILIKE '%FUT%';

COMMIT;
