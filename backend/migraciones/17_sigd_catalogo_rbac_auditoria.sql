-- Migración 17: Permiso RBAC de auditoría TUPA y compatibilidad con rol SUPER_ADMIN
-- Idempotente. No modifica ni elimina registros o permisos existentes.

INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES (
  'CATALOGO_AUDITORIA_LEER',
  'Consultar trazabilidad y auditoría WORM de catálogos institucionales',
  'GLOBAL'
)
ON CONFLICT (codigo) DO NOTHING;

WITH asignaciones(rol, permiso) AS (
  VALUES
    ('ADMINISTRADOR', 'CATALOGO_AUDITORIA_LEER'),
    ('DIRECTOR',      'CATALOGO_AUDITORIA_LEER'),
    ('SUPER_ADMIN',   'CATALOGO_ADMIN_LEER'),
    ('SUPER_ADMIN',   'CATALOGO_CONCEPTO_CREAR'),
    ('SUPER_ADMIN',   'CATALOGO_METADATOS_EDITAR'),
    ('SUPER_ADMIN',   'CATALOGO_VERSION_CREAR'),
    ('SUPER_ADMIN',   'CATALOGO_PUBLICACION_GESTIONAR'),
    ('SUPER_ADMIN',   'CATALOGO_ESTADO_GESTIONAR'),
    ('SUPER_ADMIN',   'CATALOGO_AUDITORIA_LEER')
)
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
FROM asignaciones a
JOIN sigd_org.rol_sistema r ON r.codigo = a.rol AND r.vigente
JOIN sigd_org.permiso_sistema p ON p.codigo = a.permiso
ON CONFLICT (rol_id, permiso_id) DO NOTHING;
