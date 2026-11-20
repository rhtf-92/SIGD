import { randomBytes } from 'node:crypto';
import { Client, Pool } from 'pg';
import { inject } from 'vitest';
import { asegurarBaseTemporalAislada } from './ephemeral-postgres.helper.js';
import { configuracionE2e, contextoE2e, verificarPlantillaE2e, type EntornoE2e } from './e2e-isolation.helper.js';

let pool: Pool | null = null;
let basePropia: { entorno: EntornoE2e; database: string } | null = null;

export function obtenerPool(): Pool {
  if (!pool) throw new Error('La prueba debe preparar su base E2E aislada antes de obtener el pool.');
  return pool;
}

export async function prepararBaseE2e(): Promise<void> {
  await cerrarPool();
  const entorno = inject('sigdE2e');
  if (!entorno) throw new Error('Falta el setup E2E aislado. No se permite usar TEST_DATABASE_URL como alternativa.');
  await verificarPlantillaE2e(entorno);
  const database = `sigd_tmp_${randomBytes(10).toString('hex')}`;
  const config = configuracionE2e(entorno, database);
  const admin = new Client(configuracionE2e(entorno, 'postgres'));
  try {
    await admin.connect();
    // Ambos identificadores fueron generados/validados con el prefijo y alfabeto hex.
    await admin.query(`CREATE DATABASE "${database}" TEMPLATE "${entorno.connection.database}"`);
    basePropia = { entorno, database };
  } finally {
    await admin.end();
  }
  const candidato = new Pool(config);
  try {
    const cliente = await candidato.connect();
    try {
      const { rows } = await cliente.query<{ db: string; port: number; token: string; db_name: string }>(
        `SELECT current_database() AS db, inet_server_port() AS port,
                isolation_token::text AS token, db_name FROM public._sigd_ephemeral_isolation_marker`,
      );
      if (rows.length !== 1 || rows[0].db !== database || rows[0].port !== entorno.serverPort ||
          rows[0].token !== entorno.isolationToken || rows[0].db_name !== entorno.connection.database) {
        throw new Error('La copia E2E no conserva la identidad de la plantilla aislada.');
      }
      await cliente.query('UPDATE public._sigd_ephemeral_isolation_marker SET db_name = $1', [database]);
      await asegurarBaseTemporalAislada(cliente, contextoE2e(entorno, database));
    } finally {
      cliente.release();
    }
    pool = candidato;
  } catch (error) {
    await candidato.end();
    // Si no se pudo comprobar la identidad, solo el teardown del contenedor propio limpia.
    throw error;
  }
}

export async function cerrarPool(): Promise<void> {
  const anterior = pool;
  pool = null;
  await anterior?.end();
  if (!basePropia) return;
  const { entorno, database } = basePropia;
  await verificarPlantillaE2e(entorno);
  const verificador = new Client(configuracionE2e(entorno, database));
  try {
    await verificador.connect();
    await asegurarBaseTemporalAislada(verificador, contextoE2e(entorno, database));
  } finally {
    await verificador.end();
  }
  const admin = new Client(configuracionE2e(entorno, 'postgres'));
  try {
    await admin.connect();
    // Sin FORCE: una conexión olvidada debe fallar visiblemente, no ser terminada.
    await admin.query(`DROP DATABASE "${database}"`);
    basePropia = null;
  } finally {
    await admin.end();
  }
}
