-- =============================================================================
-- Migracion 25 - Rol canonico TESORERO y segregacion exclusiva de Tesoreria
-- Sistema Integral de Gestion Documentaria (SIGD) - IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Habilitar el codigo de rol 'TESORERO' en sigd_org.rol_sistema.
--   2. Registrar/actualizar el rol TESORERO en sigd_org.rol_sistema.
--   3. Restringir TESORERIA_CONFIGURAR y TESORERIA_VALIDAR exclusivamente a
--      TESORERO y ADMINISTRADOR en sigd_org.rol_permiso.
-- Sin BEGIN/COMMIT (gestionado por src/db/migrate.ts).
-- =============================================================================

ALTER TABLE sigd_org.rol_sistema
    DROP CONSTRAINT IF EXISTS chk_rol_codigo;

ALTER TABLE sigd_org.rol_sistema
    ADD CONSTRAINT chk_rol_codigo CHECK (codigo IN (
        'ADMINISTRADOR', 'DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'TESORERO', 'CIUDADANO'
    ));

INSERT INTO sigd_org.rol_sistema (codigo, nombre, descripcion, vigente)
VALUES (
    'TESORERO',
    'Tesorero',
    'Responsable exclusivo de Tesoreria, recaudacion, validacion de pagos y tarifas TUPA.',
    TRUE
)
ON CONFLICT (codigo) DO UPDATE
SET nombre = EXCLUDED.nombre,
    descripcion = EXCLUDED.descripcion,
    vigente = TRUE;

-- Garantiza que existan los permisos canonicos de Tesoreria
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES
    ('TESORERIA_CONFIGURAR', 'Configurar medios de pago, tarifas y enlace de flujo de Tesoreria', 'GLOBAL'),
    ('TESORERIA_VALIDAR',    'Validar, observar y anular pagos de tramites en Caja/Tesoreria',     'GLOBAL')
ON CONFLICT (codigo) DO UPDATE
SET nombre = EXCLUDED.nombre,
    ambito = EXCLUDED.ambito;

-- Segregacion de funciones: solo ADMINISTRADOR y TESORERO conservan permisos de Tesoreria
DELETE FROM sigd_org.rol_permiso rp
USING sigd_org.rol_sistema r,
      sigd_org.permiso_sistema p
WHERE rp.rol_id = r.rol_id
  AND rp.permiso_id = p.permiso_id
  AND p.codigo IN ('TESORERIA_CONFIGURAR', 'TESORERIA_VALIDAR')
  AND r.codigo NOT IN ('ADMINISTRADOR', 'TESORERO');

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON (
         r.codigo = 'TESORERO'
         AND p.codigo IN ('TESORERIA_CONFIGURAR', 'TESORERIA_VALIDAR', 'TRAMITE_CONSULTAR')
       )
    OR (
         r.codigo = 'ADMINISTRADOR'
         AND p.codigo IN ('TESORERIA_CONFIGURAR', 'TESORERIA_VALIDAR')
       )
ON CONFLICT (rol_id, permiso_id) DO NOTHING;
