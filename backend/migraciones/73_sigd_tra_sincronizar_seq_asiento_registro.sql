-- =============================================================================
-- MIGRACIÓN 73 · SINCRONIZACIÓN DE SECUENCIAS DE ASIENTO Y RECIBO DE PAGO
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- Resuelve desfasajes en:
--   1. sigd_tra.seq_asiento_numero_registro frente a inserciones explícitas de
--      numero_registro en sigd_tra.asiento_registro (causaba SQLSTATE 23505 ->
--      HTTP 409 DUPLICATE_KEY al radicar nuevos expedientes).
--   2. La secuencia IDENTITY de sigd_tes.pago(numero_recibo) frente a recibos
--      registrados con número explícito.
--   3. sigd_tra.secuencia_anual_cut para el año fiscal 2026 frente al máximo
--      EXP-2026-XXXXXX existente.
-- Regla DDL > 21: aditiva, idempotente, sin BEGIN/COMMIT de nivel superior ni
-- registro manual en public.sigd_migraciones.
-- =============================================================================

DO $$
DECLARE
  v_max_asiento BIGINT;
  v_seq_asiento_last BIGINT;
  v_seq_asiento_called BOOLEAN;
  v_max_recibo BIGINT;
  v_seq_recibo TEXT;
  v_seq_recibo_last BIGINT;
  v_seq_recibo_called BOOLEAN;
  v_max_cut_2026 BIGINT;
BEGIN
  -- 1. Sincronizar sigd_tra.seq_asiento_numero_registro
  SELECT COALESCE(MAX(numero_registro), 10000)
    INTO v_max_asiento
    FROM sigd_tra.asiento_registro;

  SELECT last_value, is_called
    INTO v_seq_asiento_last, v_seq_asiento_called
    FROM sigd_tra.seq_asiento_numero_registro;

  IF v_seq_asiento_last < v_max_asiento
     OR (NOT v_seq_asiento_called AND v_seq_asiento_last = v_max_asiento) THEN
    PERFORM setval('sigd_tra.seq_asiento_numero_registro', v_max_asiento, true);
  END IF;

  -- 2. Sincronizar secuencia IDENTITY de sigd_tes.pago(numero_recibo)
  v_seq_recibo := pg_get_serial_sequence('sigd_tes.pago', 'numero_recibo');
  IF v_seq_recibo IS NOT NULL THEN
    SELECT COALESCE(MAX(numero_recibo), 0)
      INTO v_max_recibo
      FROM sigd_tes.pago;

    IF v_max_recibo > 0 THEN
      EXECUTE format('SELECT last_value, is_called FROM %s', v_seq_recibo)
         INTO v_seq_recibo_last, v_seq_recibo_called;

      IF v_seq_recibo_last < v_max_recibo
         OR (NOT v_seq_recibo_called AND v_seq_recibo_last = v_max_recibo) THEN
        PERFORM setval(v_seq_recibo::regclass, v_max_recibo, true);
      END IF;
    END IF;
  END IF;

  -- 3. Sincronizar sigd_tra.secuencia_anual_cut para 2026
  SELECT COALESCE(
           MAX(
             CASE
               WHEN codigo_expediente ~ '^EXP-2026-[0-9]+$'
               THEN substring(codigo_expediente FROM '^EXP-2026-([0-9]+)$')::BIGINT
               ELSE 0
             END
           ),
           0
         )
    INTO v_max_cut_2026
    FROM (
      SELECT codigo_expediente FROM sigd_tra.expediente
      UNION ALL
      SELECT codigo_expediente FROM sigd_doc.expediente
    ) u;

  INSERT INTO sigd_tra.secuencia_anual_cut (anio_fiscal, ultimo_correlativo)
  VALUES (2026, v_max_cut_2026)
  ON CONFLICT (anio_fiscal) DO UPDATE
    SET ultimo_correlativo = GREATEST(
      sigd_tra.secuencia_anual_cut.ultimo_correlativo,
      EXCLUDED.ultimo_correlativo
    );
END
$$;

CREATE OR REPLACE FUNCTION sigd_tra.fn_sync_seq_asiento_numero_registro()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_last BIGINT;
  v_called BOOLEAN;
BEGIN
  IF NEW.numero_registro IS NOT NULL THEN
    SELECT last_value, is_called
      INTO v_last, v_called
      FROM sigd_tra.seq_asiento_numero_registro;

    IF NEW.numero_registro > v_last
       OR (NOT v_called AND NEW.numero_registro = v_last) THEN
      PERFORM setval('sigd_tra.seq_asiento_numero_registro', NEW.numero_registro, true);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_asiento_sync_seq ON sigd_tra.asiento_registro;
CREATE TRIGGER trg_asiento_sync_seq
  AFTER INSERT ON sigd_tra.asiento_registro
  FOR EACH ROW EXECUTE FUNCTION sigd_tra.fn_sync_seq_asiento_numero_registro();

CREATE OR REPLACE FUNCTION sigd_tes.fn_sync_seq_pago_numero_recibo()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_seq TEXT;
  v_last BIGINT;
  v_called BOOLEAN;
BEGIN
  IF NEW.numero_recibo IS NOT NULL THEN
    v_seq := pg_get_serial_sequence('sigd_tes.pago', 'numero_recibo');
    IF v_seq IS NOT NULL THEN
      EXECUTE format('SELECT last_value, is_called FROM %s', v_seq)
         INTO v_last, v_called;

      IF NEW.numero_recibo > v_last
         OR (NOT v_called AND NEW.numero_recibo = v_last) THEN
        PERFORM setval(v_seq::regclass, NEW.numero_recibo, true);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pago_sync_seq_recibo ON sigd_tes.pago;
CREATE TRIGGER trg_pago_sync_seq_recibo
  AFTER INSERT ON sigd_tes.pago
  FOR EACH ROW EXECUTE FUNCTION sigd_tes.fn_sync_seq_pago_numero_recibo();
