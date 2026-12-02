-- Migración incremental idempotente: Catálogo TUPA IESTP "Suiza" 2026 con tarifas en soles.
-- Conserva intactos TUPA-01, TUPA-02 y TUPA-03 (04_sigd_doc.sql) e incorpora
-- los procedimientos TUPA institucionales vigentes con su derecho de pago.

ALTER TABLE IF EXISTS sigd_doc.tipo_tramite_tupa
  ADD COLUMN IF NOT EXISTS monto_soles NUMERIC(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS derecho_pago_texto VARCHAR(120) NULL;

UPDATE sigd_doc.tipo_tramite_tupa
   SET monto_soles = 124.00,
       derecho_pago_texto = 'S/. 124.00'
 WHERE codigo = 'TUPA-01' AND monto_soles IS NULL;

UPDATE sigd_doc.tipo_tramite_tupa
   SET monto_soles = 105.00,
       derecho_pago_texto = 'S/. 105.00'
 WHERE codigo = 'TUPA-02' AND monto_soles IS NULL;

UPDATE sigd_doc.tipo_tramite_tupa
   SET monto_soles = 46.50,
       derecho_pago_texto = 'S/. 46.50'
 WHERE codigo = 'TUPA-03' AND monto_soles IS NULL;

INSERT INTO sigd_doc.tipo_tramite_tupa (
  codigo, denominacion, descripcion, unidad_organica, plazo_dias,
  silencio_administrativo, base_legal, vigente, monto_soles, derecho_pago_texto
) VALUES
  ('ACA-01', 'Formulario Único de Trámite (FUT)', 'Solicitud administrativa general mediante FUT', 'Mesa de Partes / Tesorería', 7, 'POSITIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 4.00, 'S/. 4.00'),
  ('ACA-02', 'Constancia de no adeudar para fines de titulación', 'Acreditación de no mantener deudas institucionales', 'Tesorería / Secretaría Académica', 5, 'POSITIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 16.50, 'S/. 16.50'),
  ('ACA-03', 'Trabajo de Aplicación Profesional (examen teórico práctico)', 'Evaluación de Trabajo de Aplicación Profesional para titulación', 'Jefatura de Unidad Académica', 15, 'NEGATIVO', 'Ley N° 30512 · TUPA 2026', TRUE, 57.00, 'S/. 57.00'),
  ('ACA-04', 'Examen de Suficiencia Profesional (examen teórico práctico)', 'Evaluación por examen de suficiencia profesional', 'Jefatura de Unidad Académica', 15, 'NEGATIVO', 'Ley N° 30512 · TUPA 2026', TRUE, 57.00, 'S/. 57.00'),
  ('ACA-05', 'Expedición de título profesional técnico', 'Tramitación integral para emisión de título profesional técnico', 'Dirección General', 30, 'NEGATIVO', 'Ley N° 30512 · TUPA 2026', TRUE, 105.00, 'S/. 105.00'),
  ('ACA-06', 'Certificado de estudios superiores (6 semestres)', 'Certificado oficial de notas de los seis semestres académicos', 'Secretaría Académica', 7, 'POSITIVO', 'RVM N° 277-2019-MINEDU · TUPA 2026', TRUE, 124.00, 'S/. 124.00'),
  ('ACA-07', 'Visación de certificado de estudios superiores', 'Visación y autenticación oficial de certificado de estudios', 'Secretaría Académica', 7, 'POSITIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 16.00, 'S/. 16.00'),
  ('ACA-10', 'Inscripción de título', 'Registro e inscripción oficial de título profesional', 'Secretaría Académica', 15, 'NEGATIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 120.00, 'S/. 120.00'),
  ('ACA-16', 'Derecho de duplicado de título', 'Emisión de duplicado de título por pérdida o deterioro', 'Dirección General', 30, 'NEGATIVO', 'Ley N° 30512 · TUPA 2026', TRUE, 309.00, 'S/. 309.00'),
  ('ACA-17', 'Matrícula semestral', 'Derecho de matrícula ordinaria en programa de estudios', 'Secretaría Académica', 5, 'POSITIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 200.00, 'S/. 200.00'),
  ('ACA-18', 'Admisión 2026', 'Inscripción al proceso de admisión institucional', 'Comisión de Admisión', 7, 'NEGATIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 250.00, 'S/. 250.00'),
  ('ACA-22', 'Constancia de egresado', 'Constancia oficial de culminación de plan de estudios', 'Secretaría Académica', 5, 'POSITIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 31.00, 'S/. 31.00'),
  ('ACA-23', 'Certificado de bachillerato técnico', 'Certificado de grado de bachiller técnico', 'Secretaría Académica', 15, 'POSITIVO', 'Ley N° 30512 · TUPA 2026', TRUE, 42.00, 'S/. 42.00'),
  ('ACA-25', 'Convalidación entre planes de estudios', 'Reconocimiento y convalidación de unidades didácticas', 'Jefatura de Unidad Académica', 15, 'POSITIVO', 'RVM N° 277-2019-MINEDU · TUPA 2026', TRUE, 46.50, 'S/. 46.50'),
  ('ACA-29', 'Evaluación extraordinaria (RM 069)', 'Solicitud de evaluación académica extraordinaria', 'Jefatura de Unidad Académica', 10, 'NEGATIVO', 'RM 069 · TUPA 2026', TRUE, 70.00, 'S/. 70.00'),
  ('ACA-30', 'Examen de recuperación', 'Derecho de evaluación de recuperación académica', 'Secretaría Académica', 7, 'NEGATIVO', 'TUPA IESTP "Suiza" 2026', TRUE, 70.00, 'S/. 70.00'),
  ('PRO-05', 'Certificado modular (por módulo)', 'Emisión de certificado de competencia modular (I, II, III o IV)', 'Secretaría Académica', 10, 'POSITIVO', 'RVM N° 277-2019-MINEDU · TUPA 2026', TRUE, 100.00, 'S/. 100.00 por módulo')
ON CONFLICT (codigo) DO UPDATE
   SET monto_soles = COALESCE(sigd_doc.tipo_tramite_tupa.monto_soles, EXCLUDED.monto_soles),
       derecho_pago_texto = COALESCE(sigd_doc.tipo_tramite_tupa.derecho_pago_texto, EXCLUDED.derecho_pago_texto);
