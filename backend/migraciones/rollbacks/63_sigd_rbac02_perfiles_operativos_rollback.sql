-- =============================================================================
-- Rollback Migración 63 · Normalización de Perfiles Operativos (RBAC-02)
-- =============================================================================

BEGIN;

DELETE FROM sigd_org.perfil_operativo
 WHERE codigo IN (
     'COORDINADOR_UNIDAD',
     'SUBDIRECTOR_ACADEMICO',
     'AUDITOR_INSTITUCIONAL',
     'CIUDADANO_PORTAL'
 );

ALTER TABLE sigd_org.perfil_operativo
    DROP COLUMN IF EXISTS es_administracion_tecnica,
    DROP COLUMN IF EXISTS solo_lectura,
    DROP COLUMN IF EXISTS categoria_funcional;

COMMIT;
