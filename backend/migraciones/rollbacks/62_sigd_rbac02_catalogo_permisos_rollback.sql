-- =============================================================================
-- Rollback Migración 62 · Catálogo de Permisos (RBAC-02)
-- Seguro y reversible sin destruir permisos históricos usados en FK previas.
-- =============================================================================

BEGIN;

DELETE FROM sigd_org.permiso_sistema
 WHERE codigo IN (
     'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
     'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_FIRMAR', 'DOCUMENTO_EMITIR',
     'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR', 'DOCUMENTO_ANULAR',
     'EXPEDIENTE_RADICAR', 'EXPEDIENTE_CALIFICAR', 'EXPEDIENTE_REVERTIR',
     'PAGO_VALIDAR', 'PERMISO_COMPARAR_VER',
     'CIUDADANO_TRAMITE_INICIAR', 'CIUDADANO_EXPEDIENTE_VER'
 );

ALTER TABLE sigd_org.permiso_sistema
    DROP CONSTRAINT IF EXISTS chk_permiso_estado_catalogo,
    DROP COLUMN IF EXISTS descripcion,
    DROP COLUMN IF EXISTS es_privilegio_critico,
    DROP COLUMN IF EXISTS codigo_reemplazo,
    DROP COLUMN IF EXISTS estado_catalogo,
    DROP COLUMN IF EXISTS categoria;

COMMIT;
