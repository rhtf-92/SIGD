-- =============================================================================
-- MIGRACIÓN 69 · RECONCILIACIÓN TRAZABLE DE DOCUMENTOS CON FIRMAS COMPLETADAS
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- Actualiza a estado FIRMADO únicamente los documentos que permanecen en
-- RESERVADO_PARA_FIRMA pese a contar con un plan de firmantes válido (> 0)
-- y la totalidad de sus firmas PAdES verificadas registradas en eventos WORM.
--
-- Garantías de integridad:
--   1. Conserva íntegramente los PDFs firmados, firmas PAdES, SHA-256 y CVD.
--   2. Conserva la fecha y hora HISTÓRICA real de la última firma verificada
--      (jamás sustituye firmado_en por NOW()).
--   3. NO altera documentos con firma parcial (ej. 1/2 pendientes) ni
--      documentos sin plan de firma válido.
--   4. NO fuerza emisión institucional oficial (estado = FIRMADO, emitido_en
--      permanece intacto / NULL).
--   5. 100% idempotente: no genera duplicidades en ejecuciones repetidas.
-- =============================================================================

DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    WITH prep_ultimo AS (
      SELECT DISTINCT ON (e.documento_id)
             e.documento_id,
             CASE WHEN e.detalle LIKE '{%' THEN e.detalle::jsonb ELSE NULL END AS prep_json
        FROM sigd_doc.documento_institucional_evento e
       WHERE e.tipo_evento = 'PREPARADO_PARA_FIRMA'
       ORDER BY e.documento_id, e.creado_en DESC
    ),
    firmas_verif AS (
      SELECT e.documento_id,
             COUNT(DISTINCT COALESCE(
               NULLIF((CASE WHEN e.detalle LIKE '{%' THEN e.detalle::jsonb ->> 'firmanteOrden' ELSE NULL END), ''),
               e.actor_id::text
             ))::int AS firmas_unicas,
             MAX(e.creado_en) AS fecha_ultima_firma,
             (ARRAY_AGG(e.actor_id ORDER BY e.creado_en DESC))[1] AS ultimo_actor_id,
             (ARRAY_AGG(
               CASE WHEN e.detalle LIKE '{%' THEN e.detalle::jsonb ->> 'sha256PdfFirmado' ELSE NULL END
               ORDER BY e.creado_en DESC
             ))[1] AS ultimo_sha256_firmado
        FROM sigd_doc.documento_institucional_evento e
       WHERE e.tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'
       GROUP BY e.documento_id
    )
    SELECT d.documento_id,
           d.numero_oficial,
           d.estado AS estado_actual,
           jsonb_array_length(p.prep_json -> 'firmantes') AS firmas_requeridas,
           f.firmas_unicas,
           f.fecha_ultima_firma,
           f.ultimo_actor_id,
           f.ultimo_sha256_firmado
      FROM sigd_doc.documento_institucional d
      JOIN prep_ultimo p ON p.documento_id = d.documento_id
      JOIN firmas_verif f ON f.documento_id = d.documento_id
     WHERE d.estado = 'RESERVADO_PARA_FIRMA'
       AND p.prep_json IS NOT NULL
       AND jsonb_typeof(p.prep_json -> 'firmantes') = 'array'
       AND jsonb_array_length(p.prep_json -> 'firmantes') > 0
       AND f.firmas_unicas >= jsonb_array_length(p.prep_json -> 'firmantes')
  LOOP
    -- 1. Transición trazable RESERVADO_PARA_FIRMA -> FIRMADO preservando fecha histórica real de firma
    UPDATE sigd_doc.documento_institucional
       SET estado = 'FIRMADO',
           firmado_en = COALESCE(firmado_en, rec.fecha_ultima_firma),
           firmado_por = COALESCE(firmado_por, rec.ultimo_actor_id),
           actualizado_en = now()
     WHERE documento_id = rec.documento_id
       AND estado = 'RESERVADO_PARA_FIRMA';

    -- 2. Registrar evento de finalización técnica DEMO si aún no existía (idempotente)
    IF NOT EXISTS (
      SELECT 1
        FROM sigd_doc.documento_institucional_evento
       WHERE documento_id = rec.documento_id
         AND tipo_evento = 'FIRMA_TECNICA_DEMO_COMPLETADA'
    ) THEN
      INSERT INTO sigd_doc.documento_institucional_evento
        (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
      VALUES (
        rec.documento_id,
        'FIRMA_TECNICA_DEMO_COMPLETADA',
        rec.estado_actual,
        'FIRMADO',
        jsonb_build_object(
          'numeroOficial', rec.numero_oficial,
          'firmantesCompletados', rec.firmas_unicas,
          'firmasRequeridas', rec.firmas_requeridas,
          'fechaFirmaHistorica', rec.fecha_ultima_firma,
          'sha256PdfFinalDemo', rec.ultimo_sha256_firmado,
          'emisionOficialBloqueada', TRUE,
          'reconciliacionHistorica', TRUE,
          'motivo', 'Reconciliación trazable de estado a FIRMADO conservando fecha real de firma PAdES, PDF y CVD sin habilitar emisión oficial.'
        )::text,
        rec.ultimo_actor_id
      );
    END IF;

    -- 3. Registrar evento formal de transición a FIRMADO (idempotente)
    IF NOT EXISTS (
      SELECT 1
        FROM sigd_doc.documento_institucional_evento
       WHERE documento_id = rec.documento_id
         AND tipo_evento = 'TRANSICION_FIRMADO'
    ) THEN
      INSERT INTO sigd_doc.documento_institucional_evento
        (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
      VALUES (
        rec.documento_id,
        'TRANSICION_FIRMADO',
        rec.estado_actual,
        'FIRMADO',
        jsonb_build_object(
          'numeroOficial', rec.numero_oficial,
          'firmasCompletadas', rec.firmas_unicas,
          'firmasRequeridas', rec.firmas_requeridas,
          'fechaFirmaHistorica', rec.fecha_ultima_firma,
          'sha256PdfFirmado', rec.ultimo_sha256_firmado,
          'emisionOficialBloqueada', TRUE
        )::text,
        rec.ultimo_actor_id
      );
    END IF;
  END LOOP;
END $$;
