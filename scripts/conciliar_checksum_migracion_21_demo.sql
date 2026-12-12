-- =============================================================================
-- SIGD: RECONCILIACIÓN OFICIAL DE CHECKSUM SHA-256 PARA MIGRACIÓN 21
-- Base de Datos Destino: sigd_jacobo_demo (PostgreSQL 18 - Puerto 5433)
-- Justificación: Corrección de metadato de control de versión DDL.
-- Archivo auditado: backend/migraciones/21_sigd_auth_actualizacion_ubigeo_2026.sql
-- Checksum real calculado: 1c98730ee4e9ee653705f84976aac18481d5397febee5154c0df3a66c708bb76
-- Checksum ficticio previo: a9b7405126830740a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef01
-- =============================================================================

BEGIN;

UPDATE public.sigd_migraciones
SET checksum_sha256 = '1c98730ee4e9ee653705f84976aac18481d5397febee5154c0df3a66c708bb76'
WHERE nombre_script = '21_sigd_auth_actualizacion_ubigeo_2026.sql'
  AND checksum_sha256 = 'a9b7405126830740a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef01';

-- Validación de seguridad: debe afectar exactamente 1 registro
DO $$
DECLARE
    afectados INTEGER;
BEGIN
    GET DIAGNOSTICS afectados = ROW_COUNT;
    IF afectados <> 1 THEN
        RAISE EXCEPTION 'RECONCILIACIÓN ABORTADA: se esperaba modificar 1 fila, pero se detectaron %', afectados;
    END IF;
END $$;

COMMIT;
