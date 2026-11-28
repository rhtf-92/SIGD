import { Pool } from 'pg';

export function crearPool(databaseUrl: string): Pool {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 20,
  });

  // Garantizar codificación UTF-8 estricta en cada conexión del cliente PostgreSQL
  pool.on('connect', (client) => {
    client.query("SET client_encoding TO 'UTF8'").catch(() => {});
  });

  return pool;
}
