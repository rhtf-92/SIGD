import { afterEach, describe, expect, it } from 'vitest';
import { normalizarSqlPortableProduccion, MANIFIESTO_PRODUCCION_ADITIVO } from '../../../src/db/production-bootstrap.js';
import { requiereSslPostgres } from '../../../src/database.js';
import { obtenerConfiguracionS3 } from '../../../src/config/s3.config.js';

describe('Fase 2 — Bootstrap Productivo M01..M84 y Hardening Cloud', () => {
  const envOriginal = { ...process.env };

  afterEach(() => {
    process.env = { ...envOriginal };
  });

  it('normalizarSqlPortableProduccion remueve únicamente la guarda sigd_lab y BEGIN/COMMIT preservando triggers WORM', () => {
    const sqlConGuarda = `
-- M83
DO $$
BEGIN
  IF current_database() <> 'sigd_lab' THEN
    RAISE EXCEPTION '[M83] Migración exclusiva de laboratorio sigd_lab. Base conectada: %', current_database();
  END IF;
END $$;

BEGIN;
DO $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'TABLA_WORM_INMUTABLE: prohibido borrar';
  END IF;
END $$;
COMMIT;
`;
    const salida = normalizarSqlPortableProduccion(sqlConGuarda);
    expect(salida).not.toContain("current_database() <> 'sigd_lab'");
    expect(salida).not.toMatch(/^\s*BEGIN\s*;/im);
    expect(salida).not.toMatch(/^\s*COMMIT\s*;/im);
    expect(salida).toContain("RAISE EXCEPTION 'TABLA_WORM_INMUTABLE: prohibido borrar'");
  });

  it('MANIFIESTO_PRODUCCION_ADITIVO incluye M62..M84 en secuencia exacta', () => {
    expect(MANIFIESTO_PRODUCCION_ADITIVO[0]).toBe('62_sigd_rbac02_catalogo_permisos.sql');
    expect(MANIFIESTO_PRODUCCION_ADITIVO[MANIFIESTO_PRODUCCION_ADITIVO.length - 1]).toBe(
      '84_sigd_produccion_catalogo_limpio.sql',
    );
    expect(MANIFIESTO_PRODUCCION_ADITIVO).toHaveLength(23);
  });

  it('requiereSslPostgres habilita SSL en Neon, Supabase, Render y sslmode=require', () => {
    expect(requiereSslPostgres('postgresql://user:pass@ep-cool.us-east-2.aws.neon.tech/neondb', {})).toBe(true);
    expect(requiereSslPostgres('postgres://u:p@db.xyz.supabase.co:5432/postgres', {})).toBe(true);
    expect(requiereSslPostgres('postgres://u:p@host:5432/db?sslmode=require', {})).toBe(true);
    expect(requiereSslPostgres('postgres://postgres:postgres@localhost:5432/sigd', {})).toBe(false);
    expect(requiereSslPostgres('postgres://postgres:postgres@localhost:5432/sigd', { DB_SSL: 'true' })).toBe(true);
  });

  it('obtenerConfiguracionS3 falla cerrado en producción con credenciales default y permite credenciales reales o modo local', () => {
    expect(() =>
      obtenerConfiguracionS3({
        NODE_ENV: 'production',
        STORAGE_DRIVER: 's3',
        DISABLE_S3: 'false',
      }),
    ).toThrow(/S3_CREDENTIALS_REQUIRED_IN_PRODUCTION/);

    expect(() =>
      obtenerConfiguracionS3({
        NODE_ENV: 'production',
        STORAGE_DRIVER: 'local',
        DISABLE_S3: 'true',
      }),
    ).not.toThrow();

    const cfgProd = obtenerConfiguracionS3({
      NODE_ENV: 'production',
      STORAGE_DRIVER: 's3',
      DISABLE_S3: 'false',
      S3_ENDPOINT: 'https://proj.supabase.co/storage/v1/s3',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'sigd-expedientes',
      S3_ACCESS_KEY: 'real_access_key_prod',
      S3_SECRET_KEY: 'real_secret_key_prod',
    });
    expect(cfgProd.endpoint).toBe('https://proj.supabase.co/storage/v1/s3');
    expect(cfgProd.bucket).toBe('sigd-expedientes');
  });
});
