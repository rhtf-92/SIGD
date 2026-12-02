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

-- 5. Tipos documentales base (sigd_doc.tipo_documento) requeridos por TramiCore
INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
SELECT 'SOLICITUD', 'Solicitud', 'pdf', 'application/pdf', 25, FALSE, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_doc.tipo_documento WHERE codigo = 'SOLICITUD');

INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
SELECT 'OFICIO', 'Oficio', 'pdf', 'application/pdf', 25, TRUE, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_doc.tipo_documento WHERE codigo = 'OFICIO');

INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente)
SELECT 'INFORME', 'Informe Técnico', 'pdf', 'application/pdf', 25, FALSE, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_doc.tipo_documento WHERE codigo = 'INFORME');

-- 6. Área Mesa de Partes y asignación idempotente de área base para usuarios operativos sin área
INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, nivel, vigente)
SELECT 'MESA_PARTES', 'Mesa de Partes', NULL, 'a.MESA_PARTES'::ltree, 1, TRUE
WHERE NOT EXISTS (SELECT 1 FROM sigd_org.area WHERE codigo = 'MESA_PARTES');

INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id, actualizado_en)
SELECT ur.id_usuario, a.area_id, now()
  FROM sigd_org.usuario_rol ur
  JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
  JOIN sigd_org.area a ON a.codigo = CASE r.codigo
    WHEN 'MESA_PARTES' THEN 'MESA_PARTES'
    WHEN 'SECRETARIO' THEN 'SECRETARIA_ACADEMICA'
    WHEN 'ESPECIALISTA' THEN 'SECRETARIA_ACADEMICA'
    WHEN 'DIRECTOR' THEN 'DIRECCION'
    WHEN 'ADMINISTRADOR' THEN 'ADMIN_SISTEMAS'
    ELSE NULL
  END
 WHERE (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
   AND ur.area_id IS NULL
ON CONFLICT (id_usuario) DO UPDATE
  SET area_id = COALESCE(sigd_auth.perfil_usuario.area_id, EXCLUDED.area_id),
      actualizado_en = now();

UPDATE sigd_org.usuario_rol ur
   SET area_id = a.area_id
  FROM sigd_org.rol_sistema r,
       sigd_org.area a
 WHERE ur.rol_id = r.rol_id
   AND ur.area_id IS NULL
   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
   AND a.codigo = CASE r.codigo
     WHEN 'MESA_PARTES' THEN 'MESA_PARTES'
     WHEN 'SECRETARIO' THEN 'SECRETARIA_ACADEMICA'
     WHEN 'ESPECIALISTA' THEN 'SECRETARIA_ACADEMICA'
     WHEN 'DIRECTOR' THEN 'DIRECCION'
     WHEN 'ADMINISTRADOR' THEN 'ADMIN_SISTEMAS'
     ELSE NULL
   END
   AND NOT EXISTS (
     SELECT 1
       FROM sigd_org.usuario_rol ur2
      WHERE ur2.id_usuario = ur.id_usuario
        AND ur2.rol_id = ur.rol_id
        AND ur2.area_id = a.area_id
        AND (ur2.vigente_hasta IS NULL OR ur2.vigente_hasta > now())
   );
