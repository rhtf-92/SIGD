-- Fixtures mínimos de la suite E2E (entregable 03).
-- Solo se garantizan los esquemas. Las TABLAS las crean las migraciones reales
-- (migraciones/02_sigd_auth.sql, 03_sigd_org.sql, 05_sigd_tra.sql, 06_sigd_rut.sql).
--
-- No se pre-crean tablas aquí: un CREATE TABLE IF NOT EXISTS "mínimo" hacía que
-- la migración omitiera su definición completa y fallaran sus sentencias
-- posteriores (columnas, índices, claves foráneas, error 42703).

CREATE SCHEMA IF NOT EXISTS sigd_auth;
CREATE SCHEMA IF NOT EXISTS sigd_org;
CREATE SCHEMA IF NOT EXISTS sigd_tra;
CREATE SCHEMA IF NOT EXISTS sigd_rut;