-- ============================================================================
-- MIGRACIÓN 58: Vinculación relacional general de historiales académicos
--               con programas de estudios y separación explícita DEMO/REAL
-- ============================================================================
-- Reglas estrictas:
--   * 100% aditiva e idempotente.
--   * NO altera notas, créditos, horas, semestres ni historiales existentes.
--   * NO inventa antecedentes académicos reales.
-- ============================================================================

ALTER TABLE sigd_doc.registro_estudios_superiores
  ADD COLUMN IF NOT EXISTS programa_id uuid REFERENCES sigd_org.programa_estudio(programa_id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS es_sintetico_demo boolean NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN sigd_doc.registro_estudios_superiores.programa_id IS
  'Referencia relacional al programa de estudios oficial en sigd_org.programa_estudio.';

COMMENT ON COLUMN sigd_doc.registro_estudios_superiores.es_sintetico_demo IS
  'TRUE únicamente para antecedentes sintéticos de demostración; FALSE para registros académicos reales.';

UPDATE sigd_doc.registro_estudios_superiores r
   SET programa_id = COALESCE(
         (
           SELECT pe.programa_id
             FROM sigd_org.programa_estudio pe
            WHERE LOWER(TRIM(pe.nombre)) = LOWER(TRIM(r.programa_estudios))
               OR UPPER(TRIM(pe.codigo)) = UPPER(TRIM(r.programa_estudios))
            ORDER BY pe.vigente DESC
            LIMIT 1
         ),
         (
           SELECT pdh.programa_id
             FROM sigd_org.programa_denominacion_historica pdh
            WHERE LOWER(TRIM(pdh.nombre_historico)) = LOWER(TRIM(r.programa_estudios))
               OR (pdh.codigo_historico IS NOT NULL AND UPPER(TRIM(pdh.codigo_historico)) = UPPER(TRIM(r.programa_estudios)))
            ORDER BY pdh.vigente DESC
            LIMIT 1
         )
       )
 WHERE r.programa_id IS NULL;

UPDATE sigd_doc.registro_estudios_superiores
   SET es_sintetico_demo = TRUE
 WHERE es_sintetico_demo = FALSE
   AND (
     apellidos_nombres ILIKE '%demo%'
     OR COALESCE(observaciones, '') ILIKE '%sintetico%'
     OR COALESCE(observaciones, '') ILIKE '%sintético%'
     OR COALESCE(observaciones, '') ILIKE '%demostracion%'
     OR COALESCE(observaciones, '') ILIKE '%demostración%'
     OR COALESCE(observaciones, '') ILIKE '%control negativo%'
     OR COALESCE(codigo_matricula, '') ILIKE '%DEMO%'
   );

CREATE INDEX IF NOT EXISTS idx_registro_estudios_superiores_programa_id
    ON sigd_doc.registro_estudios_superiores (programa_id);

CREATE INDEX IF NOT EXISTS idx_registro_estudios_superiores_matricula
    ON sigd_doc.registro_estudios_superiores (UPPER(TRIM(codigo_matricula)))
 WHERE codigo_matricula IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_registro_estudios_superiores_dni_digitos
    ON sigd_doc.registro_estudios_superiores ((regexp_replace(numero_documento_identidad, '[^0-9]', '', 'g')));
