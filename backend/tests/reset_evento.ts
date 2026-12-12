import path from 'path';
import dotenv from 'dotenv';
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import pkg from 'pg';
const { Pool } = pkg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const res = await pool.query(`
    UPDATE sigd_audit.evento_outbox
    SET estado = 'PENDIENTE', intentos = 0
    WHERE id_evento = '61c5e32d-769e-4679-9d8f-9d6b525a0b39'
  `);
  console.log('Filas actualizadas:', res.rowCount);
  await pool.end();
}

main().catch(console.error);
