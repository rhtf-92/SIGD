-- =============================================================================
-- MIGRACIÓN 71 · SUZ26-006 CERTIFICADO DE INGLÉS FÍSICO DIGITALIZADO
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- Adecúa SUZ26-006 (Certificado de Inglés) al mismo principio documentario de
-- SUZ26-035 para nuevos expedientes:
--   - Modalidad persistente en backend ('FISICO_DIGITALIZADO' vs 'ELECTRONICO_PADES_HISTORICO').
--   - Certificado físico elaborado, firmado manuscritamente y sellado fuera de SIGD
--     (gestión e incorporación PDF en Centro de Idiomas - CI).
--   - Revisión documental, conformidad y entrega formal en Secretaría Académica (SEC).
--   - Sin generación de calificaciones, sin historiales académicos sintéticos,
--     sin firma digital DNIe adicional ni intervención de Dirección General.
--   - Conserva intactos registros históricos y NO altera el procedimiento SUZ26-009.
-- 100% aditiva e idempotente.
-- =============================================================================

-- 1. Columnas aditivas en sigd_doc.certificado_ingles
ALTER TABLE sigd_doc.certificado_ingles
  ADD COLUMN IF NOT EXISTS modalidad_documento VARCHAR(35) NULL,
  ADD COLUMN IF NOT EXISTS referencia_certificado_fisico VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS fecha_emision_fisica DATE NULL,
  ADD COLUMN IF NOT EXISTS cvd VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS revisado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS revisado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS entregado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS entregado_en TIMESTAMPTZ NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_certificado_ingles_cvd
  ON sigd_doc.certificado_ingles (cvd)
  WHERE cvd IS NOT NULL;

-- Backfill íntegro de registros históricos preexistentes (incluye borradores, en firma, emitidos, notificados o anulados)
UPDATE sigd_doc.certificado_ingles
   SET modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
 WHERE modalidad_documento IS NULL;

ALTER TABLE sigd_doc.certificado_ingles
  ALTER COLUMN modalidad_documento SET DEFAULT 'FISICO_DIGITALIZADO',
  ALTER COLUMN modalidad_documento SET NOT NULL;

-- Backfill persistente en sigd_tra.expediente para expedientes SUZ26-006 existentes sin modalidad
UPDATE sigd_tra.expediente e
   SET modalidad_certificado = CASE
     WHEN EXISTS (
       SELECT 1
         FROM sigd_doc.certificado_ingles c
        WHERE c.expediente_id = e.expediente_id
          AND c.modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
     ) OR EXISTS (
       SELECT 1
         FROM sigd_doc.verificacion_academica_ingles v
        WHERE v.expediente_id = e.expediente_id
     )
       THEN 'ELECTRONICO_PADES_HISTORICO'
     ELSE 'FISICO_DIGITALIZADO'
   END
  FROM sigd_doc.expediente de
  JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = de.tipo_tramite_id
 WHERE de.expediente_id = e.expediente_id
   AND tt.codigo = 'SUZ26-006'
   AND e.modalidad_certificado IS NULL;

-- 2. Permitir NULL en campos académicos internos para la modalidad FISICO_DIGITALIZADO
ALTER TABLE sigd_doc.certificado_ingles
  ALTER COLUMN verificacion_id DROP NOT NULL,
  ALTER COLUMN nivel_estudios DROP NOT NULL,
  ALTER COLUMN horas_academicas DROP NOT NULL,
  ALTER COLUMN promedio_final DROP NOT NULL,
  ALTER COLUMN periodo_estudios DROP NOT NULL,
  ALTER COLUMN numero_acta DROP NOT NULL;

-- 3. Reemplazar restricciones CHECK previas por restricciones compatibles con ambas modalidades (idempotente)
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'sigd_doc.certificado_ingles'::regclass
       AND c.contype = 'c'
       AND c.conname IN (
         'chk_certificado_ingles_firma',
         'certificado_ingles_horas_academicas_check',
         'certificado_ingles_promedio_final_check',
         'certificado_ingles_estado_check',
         'chk_certificado_ingles_modalidad',
         'chk_certificado_ingles_estado',
         'chk_certificado_ingles_firma_o_digitalizado',
         'chk_certificado_ingles_metricas_opcionales'
       )
  LOOP
    EXECUTE format('ALTER TABLE sigd_doc.certificado_ingles DROP CONSTRAINT IF EXISTS %I', rec.conname);
  END LOOP;
END $$;

ALTER TABLE sigd_doc.certificado_ingles
  ADD CONSTRAINT chk_certificado_ingles_modalidad
    CHECK (modalidad_documento IN ('FISICO_DIGITALIZADO', 'ELECTRONICO_PADES_HISTORICO')),
  ADD CONSTRAINT chk_certificado_ingles_estado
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
  ADD CONSTRAINT chk_certificado_ingles_firma_o_digitalizado
    CHECK (
      (
        modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
        AND (
          estado NOT IN ('EMITIDO_FIRMADO', 'NOTIFICADO')
          OR (numero_certificado IS NOT NULL AND firmado_en IS NOT NULL AND hash_pades IS NOT NULL)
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
  ADD CONSTRAINT chk_certificado_ingles_metricas_opcionales
    CHECK (
      (
        modalidad_documento = 'FISICO_DIGITALIZADO'
        AND horas_academicas IS NULL
        AND promedio_final IS NULL
      )
      OR (
        modalidad_documento = 'ELECTRONICO_PADES_HISTORICO'
        AND verificacion_id IS NOT NULL
        AND horas_academicas > 0
        AND promedio_final >= 0
        AND promedio_final <= 20
        AND numero_acta IS NOT NULL
      )
    );

CREATE INDEX IF NOT EXISTS idx_certificado_ingles_documento_adjunto
  ON sigd_doc.certificado_ingles (documento_adjunto_id)
  WHERE documento_adjunto_id IS NOT NULL;

-- 4. Actualizar regla de cierre operativo de SUZ26-006 en Secretaría Académica (sin DG ni DNIe; sin alterar SUZ26-009)
WITH proc AS (
  SELECT tipo_tramite_id
    FROM sigd_doc.tipo_tramite_tupa
   WHERE codigo = 'SUZ26-006' AND vigente = TRUE
   LIMIT 1
),
area_dg AS (
  SELECT area_id FROM sigd_org.area WHERE codigo = 'DG' AND vigente = TRUE LIMIT 1
)
UPDATE sigd_doc.procedimiento_cierre_regla c
   SET vigente = FALSE,
       actualizado_en = now()
  FROM proc, area_dg
 WHERE c.tipo_tramite_id = proc.tipo_tramite_id
   AND c.area_responsable_id = area_dg.area_id
   AND c.vigente = TRUE;

WITH proc AS (
  SELECT tipo_tramite_id
    FROM sigd_doc.tipo_tramite_tupa
   WHERE codigo = 'SUZ26-006' AND vigente = TRUE
   LIMIT 1
),
area_sec AS (
  SELECT area_id FROM sigd_org.area WHERE codigo = 'SEC' AND vigente = TRUE LIMIT 1
)
INSERT INTO sigd_doc.procedimiento_cierre_regla (
  tipo_tramite_id,
  area_responsable_id,
  etapa_habilitante,
  rol_cierre_codigo,
  permiso_requerido_codigo,
  requiere_atencion_tecnica,
  requiere_resolucion_aprobada,
  requiere_firma_director,
  requiere_notificacion_previa,
  requiere_pago_verificado,
  requiere_documento_final,
  permite_reapertura,
  vigente
)
SELECT
  proc.tipo_tramite_id,
  area_sec.area_id,
  'RESUELTO',
  'SECRETARIO',
  'EXPEDIENTE_CERRAR',
  FALSE,
  FALSE,
  FALSE,
  TRUE,
  TRUE,
  TRUE,
  TRUE,
  TRUE
FROM proc, area_sec
WHERE NOT EXISTS (
  SELECT 1 FROM sigd_doc.procedimiento_cierre_regla c
   WHERE c.tipo_tramite_id = proc.tipo_tramite_id
     AND c.area_responsable_id = area_sec.area_id
     AND c.vigente = TRUE
);
