-- =============================================================================
-- Migración 20 · Catálogos complementarios, permisos RBAC base y refresco MGD
-- =============================================================================
-- 1. Asegura cargos institucionales comunes para el alta de usuarios.
-- 2. Asigna permisos operativos base a los roles no administrativos para que
--    las cuentas recién creadas accedan a sus módulos autorizados tras login.
-- 3. Provee función SECURITY DEFINER para refrescar las vistas materializadas
--    MGD desde la cuenta de aplicación `sigd_app` e inicializa vistas vacías.
-- =============================================================================

INSERT INTO sigd_org.cargo (codigo, nombre, descripcion)
VALUES
    ('DIRECTOR_GENERAL', 'Director General', 'Titular de la Dirección General.'),
    ('SECRETARIO_ACADEMICO', 'Secretario Académico', 'Responsable de la Secretaría Académica.'),
    ('ESPECIALISTA', 'Especialista', 'Personal especialista de la institución.'),
    ('RESPONSABLE_MESA_PARTES', 'Responsable de Mesa de Partes', 'Personal de recepción y registro documental.'),
    ('ADMINISTRADOR_SISTEMA', 'Administrador del Sistema', 'Responsable técnico de la plataforma SIGD.'),
    ('PERSONAL_ADMINISTRATIVO', 'Personal Administrativo', 'Personal administrativo de soporte institucional.'),
    ('JEFE_AREA', 'Jefe de Área', 'Responsable o jefe de unidad orgánica.')
ON CONFLICT (codigo) DO NOTHING;

-- Permisos operativos mínimos por rol (sin conceder acceso administrativo).
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER')
 WHERE r.codigo IN ('SECRETARIO', 'ESPECIALISTA')
ON CONFLICT DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR')
 WHERE r.codigo = 'MESA_PARTES'
ON CONFLICT DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN ('EXPEDIENTE_LEER', 'REPORTE_LEER', 'FIRMA_FIRMAR', 'admin:acceso', 'calendario:leer', 'organigrama:leer')
 WHERE r.codigo = 'DIRECTOR'
ON CONFLICT DO NOTHING;

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
 CROSS JOIN sigd_org.permiso_sistema p
 WHERE r.codigo = 'ADMINISTRADOR'
ON CONFLICT DO NOTHING;

-- La función existe aun si las vistas están ausentes en un entorno parcial; al
-- invocarla omite las vistas que todavía no se crearon. Los nombres provienen de
-- una lista fija y no aceptan identificadores suministrados por usuarios.
CREATE OR REPLACE FUNCTION sigd_tra.fn_refrescar_vistas_mgd_v2()
RETURNS TABLE(vista TEXT, duracion_ms NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
    v_nombre TEXT;
    v_schema TEXT;
    v_rel    TEXT;
    v_pop    BOOLEAN;
    v_inicio TIMESTAMPTZ;
    v_fin    TIMESTAMPTZ;
BEGIN
    FOR v_nombre IN
        SELECT unnest(ARRAY[
            'sigd_tra.mv_kpis_mgd_mensual_v2',
            'sigd_tra.mv_tiempos_retencion_area_v2',
            'sigd_tra.mv_kpis_mgd_mensual',
            'sigd_tra.mv_tiempos_retencion_area'
        ])
    LOOP
        IF to_regclass(v_nombre) IS NULL THEN
            CONTINUE;
        END IF;
        v_schema := split_part(v_nombre, '.', 1);
        v_rel := split_part(v_nombre, '.', 2);
        SELECT m.ispopulated INTO v_pop
          FROM pg_matviews m
         WHERE m.schemaname = v_schema AND m.matviewname = v_rel;

        v_inicio := clock_timestamp();
        IF COALESCE(v_pop, FALSE) THEN
            EXECUTE format('REFRESH MATERIALIZED VIEW CONCURRENTLY %I.%I', v_schema, v_rel);
        ELSE
            EXECUTE format('REFRESH MATERIALIZED VIEW %I.%I', v_schema, v_rel);
        END IF;
        v_fin := clock_timestamp();
        vista := v_nombre;
        duracion_ms := EXTRACT(EPOCH FROM (v_fin - v_inicio)) * 1000;
        RETURN NEXT;
    END LOOP;
END;
$fn$;

DO $grant$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
        EXECUTE 'GRANT EXECUTE ON FUNCTION sigd_tra.fn_refrescar_vistas_mgd_v2() TO sigd_app';
    END IF;
END;
$grant$;
