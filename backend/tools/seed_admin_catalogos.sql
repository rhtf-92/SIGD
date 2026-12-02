-- Migración idempotente de datos semilla para el panel de Administración SIGD
-- No modifica contraseñas, hashes ni registros existentes en sigd_migraciones.

-- 1. Áreas institucionales mínimas (sigd_org.area)
INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'DIRECCION', 'Dirección General', NULL, 'a.DIRECCION'::ltree, 1, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'DIRECCION');

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'SECRETARIA_ACADEMICA', 'Secretaría Académica',
       (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIRECCION' LIMIT 1),
       'a.DIRECCION.SECRETARIA_ACADEMICA'::ltree, 2, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'SECRETARIA_ACADEMICA');

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'ADMIN_SISTEMAS', 'Administración y Sistemas',
       (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIRECCION' LIMIT 1),
       'a.DIRECCION.ADMIN_SISTEMAS'::ltree, 2, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'ADMIN_SISTEMAS');

-- 2. Cargos institucionales mínimos (sigd_org.cargo)
INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente)
SELECT 'DIRECTOR_GENERAL', 'Director General', 'Máxima autoridad institucional', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.cargo WHERE codigo = 'DIRECTOR_GENERAL');

INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente)
SELECT 'SECRETARIO_ACADEMICO', 'Secretario Académico', 'Responsable de actas, resoluciones y expedientes académicos', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.cargo WHERE codigo = 'SECRETARIO_ACADEMICO');

INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente)
SELECT 'ESPECIALISTA_TI', 'Especialista de TI / Administrador', 'Administrador técnico de la plataforma SIGD', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.cargo WHERE codigo = 'ESPECIALISTA_TI');

INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente)
SELECT 'OPERADOR_MESA_PARTES', 'Operador de Mesa de Partes', 'Recepción, radicación y foliación de documentos', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.cargo WHERE codigo = 'OPERADOR_MESA_PARTES');

-- 3. Asignación inicial de permisos RBAC (sigd_org.rol_permiso)
-- ADMINISTRADOR: todos los permisos vigentes
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
FROM sigd_org.rol_sistema r
CROSS JOIN sigd_org.permiso_sistema p
WHERE r.codigo = 'ADMINISTRADOR'
ON CONFLICT DO NOTHING;

-- DIRECTOR: lectura, derivación, resolución, firma y reportes
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
FROM sigd_org.rol_sistema r
JOIN sigd_org.permiso_sistema p ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR', 'REPORTE_LEER')
WHERE r.codigo = 'DIRECTOR'
ON CONFLICT DO NOTHING;

-- SECRETARIO / ESPECIALISTA: lectura, derivación, resolución y reportes
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
FROM sigd_org.rol_sistema r
JOIN sigd_org.permiso_sistema p ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER', 'REPORTE_LEER')
WHERE r.codigo IN ('SECRETARIO', 'ESPECIALISTA')
ON CONFLICT DO NOTHING;

-- MESA_PARTES: lectura y derivación
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
FROM sigd_org.rol_sistema r
JOIN sigd_org.permiso_sistema p ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR')
WHERE r.codigo = 'MESA_PARTES'
ON CONFLICT DO NOTHING;

-- 4. Feriados nacionales 2026 complementarios (sigd_org.calendario_laboral)
INSERT INTO sigd_org.calendario_laboral (fecha, tipo_feriado, descripcion, unidad_territorial, es_laborable, base_legal, activo)
SELECT '2026-01-01'::date, 'NACIONAL', 'Año Nuevo', 'NACIONAL', FALSE, 'D.Leg. N° 713', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.calendario_laboral WHERE fecha = '2026-01-01'::date AND unidad_territorial = 'NACIONAL');

INSERT INTO sigd_org.calendario_laboral (fecha, tipo_feriado, descripcion, unidad_territorial, es_laborable, base_legal, activo)
SELECT '2026-07-28'::date, 'NACIONAL', 'Fiestas Patrias - Proclamación de la Independencia', 'NACIONAL', FALSE, 'D.Leg. N° 713', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.calendario_laboral WHERE fecha = '2026-07-28'::date AND unidad_territorial = 'NACIONAL');

INSERT INTO sigd_org.calendario_laboral (fecha, tipo_feriado, descripcion, unidad_territorial, es_laborable, base_legal, activo)
SELECT '2026-12-25'::date, 'NACIONAL', 'Navidad', 'NACIONAL', FALSE, 'D.Leg. N° 713', TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.calendario_laboral WHERE fecha = '2026-12-25'::date AND unidad_territorial = 'NACIONAL');
