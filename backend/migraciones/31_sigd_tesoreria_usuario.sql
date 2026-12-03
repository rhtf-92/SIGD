-- Catálogo necesario para altas institucionales de personal de Tesorería.
BEGIN;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path)
SELECT 'TESORERIA', 'Tesorería', padre.area_id, 'temporal'::ltree
  FROM sigd_org.area padre
 WHERE padre.codigo = 'DIR'
ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, vigente = TRUE;

INSERT INTO sigd_org.rol_sistema (codigo, nombre, descripcion, vigente)
VALUES ('TESORERO', 'Personal de Tesorería', 'Registro y validación de pagos institucionales.', TRUE)
ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, vigente = TRUE;

INSERT INTO sigd_org.cargo (codigo, nombre, descripcion)
VALUES ('TESORERO', 'Personal de Tesorería', 'Registro y validación de pagos institucionales.')
ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, descripcion = EXCLUDED.descripcion, vigente = TRUE;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'TESORERO'
   AND p.codigo IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')
ON CONFLICT DO NOTHING;

COMMIT;
