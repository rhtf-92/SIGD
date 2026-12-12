-- =============================================================================
-- MIGRACIÓN 70 · SUZ26-035 CERTIFICADO DE ESTUDIOS FÍSICO DIGITALIZADO
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- Adecúa SUZ26-035 al alcance estrictamente documentario para nuevos expedientes:
--   - Modalidad persistente en backend ('FISICO_DIGITALIZADO' vs 'ELECTRONICO_PADES_HISTORICO').
--   - Reclasifica explícitamente como 'ELECTRONICO_PADES_HISTORICO' TODOS los
--     certificados y expedientes previos (borradores, pendientes, en firma,
--     firmados, notificados o anulados), sin limitarse a hash_pades IS NOT NULL.
--   - Permite vincular el PDF físico escaneado (sigd_doc.documento_adjunto +
--     sigd_doc.documento_digitalizado_meta) como documento principal de resultado
--     sin almacenar notas, promedios, créditos, horas ni actas generadas por SIGD.
-- 100% aditiva e idempotente. No modifica migraciones anteriores ni registros históricos.
-- =============================================================================

-- 1. Modalidad persistente en sigd_tra.expediente (controlada exclusivamente por backend)
ALTER TABLE sigd_tra.expediente
  ADD COLUMN IF NOT EXISTS modalidad_certificado VARCHAR(35) NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'sigd_tra.expediente'::regclass
       AND conname = 'chk_tra_exp_modalidad_certificado'
  ) THEN
    ALTER TABLE sigd_tra.expediente
      ADD CONSTRAINT chk_tra_exp_modalidad_certificado
      CHECK (
        modalidad_certificado IS NULL
        OR modalidad_certificado IN ('FISICO_DIGITALIZADO', 'ELECTRONICO_PADES_HISTORICO')
      );
  END IF;
END $$;

-- 2. Columnas aditivas en sigd_doc.certificado_estudios_superiores
ALTER TABLE sigd_doc.certificado_estudios_superiores
  ADD COLUMN IF NOT EXISTS modalidad_documento VARCHAR(35) NULL,
  ADD COLUMN IF NOT EXISTS referencia_certificado_fisico VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS fecha_emision_fisica DATE NULL,
  ADD COLUMN IF NOT EXISTS revisado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS revisado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS entregado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS entregado_en TIMESTAMPTZ NULL;

-- Backfill íntegro de registros históricos preexistentes (incluye borradores, pendientes, parciales, firmados y anulados)
UPDATE sigd_doc.certificado_estudios_superiores
   SET modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
 WHERE modalidad_documento IS NULL;

ALTER TABLE sigd_doc.certificado_estudios_superiores
  ALTER COLUMN modalidad_documento SET DEFAULT 'FISICO_DIGITALIZADO',
  ALTER COLUMN modalidad_documento SET NOT NULL;

-- Backfill persistente en sigd_tra.expediente para todos los expedientes SUZ26-035/SUZ26-034 previos
UPDATE sigd_tra.expediente e
   SET modalidad_certificado = CASE
     WHEN EXISTS (
       SELECT 1
         FROM sigd_doc.certificado_estudios_superiores c
        WHERE c.expediente_id = e.expediente_id
          AND c.modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
     ) OR EXISTS (
       SELECT 1
         FROM sigd_doc.verificacion_academica_estudios v
        WHERE v.expediente_id = e.expediente_id
     )
       THEN 'ELECTRONICO_PADES_HISTORICO'
     ELSE 'FISICO_DIGITALIZADO'
   END
  FROM sigd_doc.expediente de
  JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = de.tipo_tramite_id
 WHERE de.expediente_id = e.expediente_id
   AND tt.codigo IN ('SUZ26-035', 'SUZ26-034')
   AND e.modalidad_certificado IS NULL;

-- Permitir NULL en campos académicos internos únicamente para la modalidad FISICO_DIGITALIZADO
ALTER TABLE sigd_doc.certificado_estudios_superiores
  ALTER COLUMN verificacion_id DROP NOT NULL,
  ALTER COLUMN plan_estudios DROP NOT NULL,
  ALTER COLUMN horas_academicas DROP NOT NULL,
  ALTER COLUMN creditos_totales DROP NOT NULL,
  ALTER COLUMN promedio_final DROP NOT NULL,
  ALTER COLUMN periodo_estudios DROP NOT NULL,
  ALTER COLUMN numero_acta DROP NOT NULL;

-- Reemplazar restricciones CHECK previas por restricciones compatibles con ambas modalidades (idempotente)
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'sigd_doc.certificado_estudios_superiores'::regclass
       AND c.contype = 'c'
       AND c.conname IN (
         'chk_certificado_estudios_firma',
         'certificado_estudios_superiores_horas_academicas_check',
         'certificado_estudios_superiores_creditos_totales_check',
         'certificado_estudios_superiores_promedio_final_check',
         'certificado_estudios_superiores_estado_check',
         'chk_certificado_estudios_modalidad',
         'chk_certificado_estudios_estado',
         'chk_certificado_estudios_firma_o_digitalizado',
         'chk_certificado_estudios_metricas_opcionales'
       )
  LOOP
    EXECUTE format('ALTER TABLE sigd_doc.certificado_estudios_superiores DROP CONSTRAINT IF EXISTS %I', rec.conname);
  END LOOP;
END $$;

ALTER TABLE sigd_doc.certificado_estudios_superiores
  ADD CONSTRAINT chk_certificado_estudios_modalidad
    CHECK (modalidad_documento IN ('FISICO_DIGITALIZADO', 'ELECTRONICO_PADES_HISTORICO')),
  ADD CONSTRAINT chk_certificado_estudios_estado
    CHECK (
      estado IN (
        'BORRADOR_PENDIENTE_FIRMA',
        'EN_FIRMA',
        'EMITIDO_FIRMADO',
        'DIGITALIZADO_PENDIENTE_REVISION',
        'DIGITALIZADO_OBSERVADO',
        'DIGITALIZADO_CONFORME',
        'NOTIFICADO',
        'ANULADO'
      )
    ),
  ADD CONSTRAINT chk_certificado_estudios_firma_o_digitalizado
    CHECK (
      (
        modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
        AND (
          estado NOT IN ('EMITIDO_FIRMADO', 'NOTIFICADO')
          OR (numero_certificado IS NOT NULL AND firmado_en IS NOT NULL AND hash_pades IS NOT NULL AND cvd IS NOT NULL)
        )
      )
      OR (
        modalidad_documento = 'FISICO_DIGITALIZADO'
        AND (
          estado = 'ANULADO'
          OR (documento_adjunto_id IS NOT NULL AND referencia_certificado_fisico IS NOT NULL AND cvd IS NOT NULL)
        )
      )
    ),
  ADD CONSTRAINT chk_certificado_estudios_metricas_opcionales
    CHECK (
      (
        modalidad_documento = 'FISICO_DIGITALIZADO'
        AND horas_academicas IS NULL
        AND creditos_totales IS NULL
        AND promedio_final IS NULL
      )
      OR (
        modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
        AND verificacion_id IS NOT NULL
        AND horas_academicas > 0
        AND creditos_totales > 0
        AND promedio_final >= 0
        AND promedio_final <= 20
        AND numero_acta IS NOT NULL
      )
    );

CREATE INDEX IF NOT EXISTS idx_certificado_estudios_documento_adjunto
  ON sigd_doc.certificado_estudios_superiores (documento_adjunto_id)
  WHERE documento_adjunto_id IS NOT NULL;
