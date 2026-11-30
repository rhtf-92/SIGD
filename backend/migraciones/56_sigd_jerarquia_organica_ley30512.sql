-- =============================================================================
-- MIGRACIÓN 56: JERARQUÍA ORGÁNICA INSTITUCIONAL DEL IESTP "SUIZA"
-- Alineada a:
--   1. Ley N.° 30512 — Ley de Institutos y Escuelas de Educación Superior (Art. 29)
--   2. D.S. N.° 010-2017-MINEDU — Reglamento de la Ley N.° 30512
--   3. RVM N.° 103-2022-MINEDU — Condiciones Básicas de Calidad (CBC I, MV1 y MV5)
--   4. D.S. N.° 011-2012-ED — Reglamento de la Ley N.° 28044 (Art. 137)
--   5. TUPA 2026 del IESTP "Suiza" de Pucallpa (tupac.pdf — UIT S/ 5,500.00)
-- =============================================================================
-- Preserva íntegramente los UUIDs canónicos existentes:
--   DIR: a0000000-0000-0000-0000-000000000002 (Dirección General)
--   SDA: a0000000-0000-0000-0000-000000000001 (Subdirección Académica / Unidad Académica)
--   CI : a0000000-0000-0000-0000-000000000003 (Centro de Idiomas)
-- =============================================================================

-- 1. Asegurar los 3 órganos base canónicos y su dependencia jerárquica bajo Dirección General
INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, path, vigente)
VALUES
  ('a0000000-0000-0000-0000-000000000002', 'DIR', 'Dirección General', NULL, 'a.DIR'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000001', 'SDA', 'Subdirección Académica', 'a0000000-0000-0000-0000-000000000002', 'a.DIR.SDA'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000003', 'CI',  'Centro de Idiomas', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.CI'::ltree, TRUE)
ON CONFLICT (area_id) DO UPDATE
SET
  nombre = EXCLUDED.nombre,
  area_padre_id = EXCLUDED.area_padre_id,
  vigente = TRUE;

-- 2. Incorporar los órganos de gobierno, asesoramiento, línea académica y soporte TUPA 2026
INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, path, vigente)
VALUES
  -- Nivel 2: Órganos dependientes de Dirección General (Ley N.° 30512 Art. 29 incs. b, h, i)
  ('a0000000-0000-0000-0000-000000000010', 'CA',  'Consejo Asesor Institucional', 'a0000000-0000-0000-0000-000000000002', 'a.DIR.CA'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000008', 'AC',  'Área de Calidad Institucional', 'a0000000-0000-0000-0000-000000000002', 'a.DIR.AC'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000009', 'ADM', 'Área de Administración', 'a0000000-0000-0000-0000-000000000002', 'a.DIR.ADM'::ltree, TRUE),

  -- Nivel 3: Unidades Académicas dependientes de Subdirección Académica (SDA) (Ley 30512 Art. 29 y TUPA 2026)
  ('a0000000-0000-0000-0000-000000000004', 'SA',    'Secretaría Académica', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.SA'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000015', 'COORD', 'Coordinaciones de Programas de Estudios (10 Carreras Licenciadas)', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.COORD'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000005', 'UI',    'Unidad de Investigación e Innovación', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.UI'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000006', 'UFC',   'Unidad de Formación Continua', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.UFC'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000007', 'UBE',   'Unidad de Bienestar y Empleabilidad (EFSRT)', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.UBE'::ltree, TRUE),

  -- Nivel 3: Unidades Operativas dependientes del Área de Administración (ADM) según TUPA 2026 (tupac.pdf)
  ('a0000000-0000-0000-0000-000000000011', 'MP',   'Unidad de Trámite Documentario y Mesa de Partes', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.MP'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000012', 'TES',  'Unidad de Tesorería y Caja', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.TES'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000013', 'BIB',  'Unidad de Biblioteca y Centro de Recursos', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.BIB'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000014', 'PROD', 'Centros de Producción de Bienes y Servicios TUPA', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.PROD'::ltree, TRUE)
ON CONFLICT (codigo) DO UPDATE
SET
  nombre = EXCLUDED.nombre,
  area_padre_id = EXCLUDED.area_padre_id,
  vigente = TRUE;
