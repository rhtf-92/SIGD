import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import type { TestProject } from 'vitest/node';
import { ejecutarMigraciones } from '../../src/db/migrate.js';
import { asegurarBaseTemporalAislada } from '../helpers/ephemeral-postgres.helper.js';
import { configuracionE2e, contextoE2e, type EntornoE2e } from '../helpers/e2e-isolation.helper.js';

/** Plantilla migrada real. Cada prueba recibe una copia independiente de esta base. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  if (process.env.MIGRATIONS_DIR || process.env.MIGRATIONS_EXCLUDE?.trim() ||
      process.env.USE_SCHEMA_FIXTURES === 'true') {
    throw new Error('E2E exige todas las migraciones canónicas, sin exclusiones ni esquemas sustitutos.');
  }
  const database = `sigd_tmp_${randomBytes(10).toString('hex')}`;
  const password = randomBytes(32).toString('base64url');
  // Sin reuse, bind mounts ni volúmenes existentes. No hay fallback a PostgreSQL local.
  const container = await new PostgreSqlContainer('postgres:18-alpine')
    .withDatabase(database)
    .withUsername('postgres')
    .withPassword(password)
    .start();
  let pool: Pool | undefined;
  try {
    const entorno: EntornoE2e = {
      connection: { host: container.getHost(), port: container.getPort(), user: 'postgres', password, database },
      isolationToken: randomUUID(),
      serverPort: 5432,
    };
    pool = new Pool(configuracionE2e(entorno));
    await pool.query(`CREATE TABLE public._sigd_ephemeral_isolation_marker (
      isolation_token uuid PRIMARY KEY, db_name text NOT NULL
    )`);
    await pool.query('INSERT INTO public._sigd_ephemeral_isolation_marker VALUES ($1::uuid, $2)',
      [entorno.isolationToken, database]);
    const cliente = await pool.connect();
    try {
      await asegurarBaseTemporalAislada(cliente, contextoE2e(entorno, database));
    } finally {
      cliente.release();
    }
    await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    // Runner oficial: aplica 06, 07, 11 y 22–24, con ledger y checksums intactos.
    await ejecutarMigraciones(pool);
    await pool.end();
    pool = undefined;
    project.provide('sigdE2e', entorno);
  } catch (error) {
    await pool?.end().catch(() => undefined);
    await container.stop();
    throw error;
  }
  // Solo se detiene el objeto creado por este setup, nunca contenedores ajenos.
  return async () => { await container.stop(); };
}
