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
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'sigd_tes' AND table_name IN ('orden_pago', 'pago')
  `);
  console.table(cols.rows);

  const ops = await pool.query(`
    SELECT * FROM sigd_tes.orden_pago ORDER BY creado_en DESC LIMIT 3
  `);
  console.log('Ultimas órdenes de pago:');
  console.table(ops.rows);

  await pool.end();
}

main().catch(console.error);
