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
  const cols = await pool.query(`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'sigd_auth' AND table_name IN ('clave_sistema', 'cuenta_usuario')
  `);
  console.table(cols.rows);

  const cs = await pool.query(`SELECT * FROM sigd_auth.clave_sistema LIMIT 5`);
  console.log('Muestra clave_sistema:');
  console.table(cs.rows);

  await pool.end();
}

main().catch(console.error);
