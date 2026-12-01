-- =============================================================================
-- MIGRACIÓN 58: CARRERAS PROFESIONALES DEL IESTP "SUIZA" Y UNIDADES OPERATIVAS TUPA 2026
-- Alineada a:
--   1. Ley N.° 30512 — Ley de Institutos y Escuelas de Educación Superior (Art. 29)
--   2. Licenciamiento Institucional MINEDU — Programas de Estudios del IESTP "Suiza" (Pucallpa)
--   3. TUPA 2026 del IESTP "Suiza" (tupac.pdf Págs. 2-5: Abastecimiento y Patrimonio,
--      Proyectos Productivos, Vigilancia y Programas de Estudios correspondientes)
-- =============================================================================

-- 1. Asegurar nodos padres requeridos (DIR, SDA, ADM, COORD)
INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, path, vigente)
VALUES
  ('a0000000-0000-0000-0000-000000000002', 'DIR',   'Dirección General', NULL, 'a.DIR'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000001', 'SDA',   'Subdirección Académica', 'a0000000-0000-0000-0000-000000000002', 'a.DIR.SDA'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000009', 'ADM',   'Área de Administración', 'a0000000-0000-0000-0000-000000000002', 'a.DIR.ADM'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000015', 'COORD', 'Coordinaciones de Programas de Estudios', 'a0000000-0000-0000-0000-000000000001', 'a.DIR.SDA.COORD'::ltree, TRUE)
ON CONFLICT (codigo) DO UPDATE
SET
  nombre = EXCLUDED.nombre,
  area_padre_id = EXCLUDED.area_padre_id,
  vigente = TRUE;

-- 2. Unidades operativas del flujo administrativo, abastecimiento y bienes productivos (tupac.pdf Págs. 2-3)
INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, path, vigente)
VALUES
  ('a0000000-0000-0000-0000-000000000014', 'PROD',  'Área de Proyectos Productivos y Servicios TUPA', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.PROD'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000016', 'ABAST', 'Unidad de Abastecimiento y Patrimonio', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.ABAST'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000017', 'VIG',   'Área de Seguridad y Vigilancia Institucional', 'a0000000-0000-0000-0000-000000000009', 'a.DIR.ADM.VIG'::ltree, TRUE)
ON CONFLICT (codigo) DO UPDATE
SET
  nombre = EXCLUDED.nombre,
  area_padre_id = EXCLUDED.area_padre_id,
  vigente = TRUE;

-- 3. Programas de Estudios (Carreras Profesionales Técnicas Oficiales) del IESTP "Suiza" de Pucallpa
INSERT INTO sigd_org.area (area_id, codigo, nombre, area_padre_id, path, vigente)
VALUES
  ('a0000000-0000-0000-0000-000000000021', 'PE_ADM',     'Programa de Estudios de Administración de Empresas', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_ADM'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000022', 'PE_TURISMO', 'Programa de Estudios de Administración de Operaciones Turísticas', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_TURISMO'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000023', 'PE_ASIST',   'Programa de Estudios de Asistencia Administrativa', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_ASIST'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000024', 'PE_CONT',    'Programa de Estudios de Contabilidad', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_CONT'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000025', 'PE_CONSTR',  'Programa de Estudios de Construcción Civil', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_CONSTR'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000026', 'PE_DSI',     'Programa de Estudios de Desarrollo de Sistemas de Información', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_DSI'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000027', 'PE_ELECT',   'Programa de Estudios de Electricidad Industrial', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_ELECT'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000028', 'PE_ENF',     'Programa de Estudios de Enfermería Técnica', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_ENF'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000029', 'PE_FOREST',  'Programa de Estudios de Manejo Forestal', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_FOREST'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000030', 'PE_MECAUT',  'Programa de Estudios de Mecatrónica Automotriz', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_MECAUT'::ltree, TRUE),
  ('a0000000-0000-0000-0000-000000000031', 'PE_AGRO',    'Programa de Estudios de Producción Agropecuaria', 'a0000000-0000-0000-0000-000000000015', 'a.DIR.SDA.COORD.PE_AGRO'::ltree, TRUE)
ON CONFLICT (codigo) DO UPDATE
SET
  nombre = EXCLUDED.nombre,
  area_padre_id = EXCLUDED.area_padre_id,
  vigente = TRUE;

-- 4. Tipos documentales oficiales para flujos de Bienes Productivos y Abastecimiento Interno
INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
VALUES
  ('PAP-SALIDA', 'Papeleta de Autorización de Salida de Bien Productivo (TUPA)', 'pdf', 'application/pdf', 25, true, true),
  ('PECOSA-INT', 'Pedido-Comprobante de Salida de Almacén (PECOSA / Abastecimiento)', 'pdf', 'application/pdf', 25, true, true),
  ('REQ-INTERNO', 'Requerimiento Interno entre Áreas / Programas de Estudios', 'pdf', 'application/pdf', 25, false, true)
ON CONFLICT (codigo) DO UPDATE
SET
  nombre = EXCLUDED.nombre,
  vigente = TRUE;
