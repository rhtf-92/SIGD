import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { ejecutarMigraciones } from '../../src/db/migrate.js';

/**
 * Todas las suites de integración usan un PostgreSQL 18 recién creado por
 * esta ejecución. No se leen DATABASE_URL ni bases locales como fallback.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  if (process.env.MIGRATIONS_DIR || process.env.MIGRATIONS_EXCLUDE?.trim() ||
      process.env.USE_SCHEMA_FIXTURES === 'true') {
    throw new Error('Integración exige migraciones canónicas completas, sin fixtures de esquema ni exclusiones.');
  }

  const database = `sigd_tmp_${randomBytes(10).toString('hex')}`;
  const password = randomBytes(32).toString('base64url');
  const testUrlAnterior = process.env.TEST_DATABASE_URL;
  const container = await new PostgreSqlContainer('postgres:18-alpine')
    .withDatabase(database)
    .withUsername('postgres')
    .withPassword(password)
    .start();

  const connectionString = container.getConnectionUri();
  const pool = new Pool({ connectionString, application_name: 'sigd-integration-test' });
  try {
    const identidad = await pool.query<{ database: string; puerto: number; version: string }>(
      'SELECT current_database() AS database, inet_server_port() AS puerto, current_setting(\'server_version_num\') AS version',
    );
    const servidor = identidad.rows[0];
    if (servidor.database !== database || servidor.puerto !== 5432 || !servidor.version.startsWith('18')) {
      throw new Error('La suite de integración no recibió su PostgreSQL 18 temporal esperado.');
    }

    await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await pool.query(`CREATE TABLE public._sigd_integration_identity (
      token uuid PRIMARY KEY, database_name text NOT NULL
    )`);
    await pool.query('INSERT INTO public._sigd_integration_identity VALUES ($1::uuid, $2)',
      [randomUUID(), database]);
    process.env.TEST_DATABASE_URL = connectionString;
    await ejecutarMigraciones(pool);
    return async () => {
      await pool.end();
      if (testUrlAnterior === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = testUrlAnterior;
      await container.stop();
    };
  } catch (error) {
    await pool.end().catch(() => undefined);
    if (testUrlAnterior === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = testUrlAnterior;
    await container.stop();
    throw error;
  }
}
