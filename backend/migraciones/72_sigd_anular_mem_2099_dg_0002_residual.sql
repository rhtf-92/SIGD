-- =============================================================================
-- MIGRACIÓN 72 · ANULACIÓN TRAZABLE DEL REGISTRO RESIDUAL MEM-2099-DG-0002
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- Limpia de la bandeja operativa el memorándum residual MEM-2099-DG-0002 creado
-- antes de corregir el año fiscal de correlativos DocuCore (America/Lima 2026).
--
-- Garantías de integridad:
--   1. NO modifica MEM-2099-DG-0001 ni certificados históricos firmados (CEST-2099-*).
--   2. Solo actúa sobre MEM-2099-DG-0002 si no fue firmado ni emitido oficialmente.
--   3. Respeta trigger WORM e inserta evento trazable de forma 100% idempotente.
-- =============================================================================

DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT d.documento_id,
           d.numero_oficial,
           d.estado,
           d.creado_por
      FROM sigd_doc.documento_institucional d
     WHERE d.numero_oficial = 'MEM-2099-DG-0002'
       AND d.estado IN ('BORRADOR', 'EN_REVISION', 'OBSERVADO', 'APROBADO', 'RESERVADO_PARA_FIRMA')
       AND d.firmado_en IS NULL
       AND d.emitido_en IS NULL
  LOOP
    UPDATE sigd_doc.documento_institucional
       SET estado = 'ANULADO',
           actualizado_en = now()
     WHERE documento_id = rec.documento_id
       AND estado <> 'ANULADO';

    IF NOT EXISTS (
      SELECT 1
        FROM sigd_doc.documento_institucional_evento e
       WHERE e.documento_id = rec.documento_id
         AND e.estado_nuevo = 'ANULADO'
    ) THEN
      INSERT INTO sigd_doc.documento_institucional_evento
        (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
      VALUES (
        rec.documento_id,
        'ANULADO',
        rec.estado,
        'ANULADO',
        jsonb_build_object(
          'numeroOficial', rec.numero_oficial,
          'motivo', 'Depuración de registro residual con año 2099 previo a homologación America/Lima 2026 (Migración 72)'
        )::text,
        rec.creado_por
      );
    END IF;
  END LOOP;
END
$$;
