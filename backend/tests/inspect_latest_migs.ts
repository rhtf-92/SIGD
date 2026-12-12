import { Client } from 'pg';

const DB_URL = 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';

async function checkLatestMigrations() {
  const client = new Client({
    connectionString: DB_URL,
    options: '-c default_transaction_read_only=on'
  });
  await client.connect();
  try {
    const res = await client.query(`SELECT id, nombre_script, ejecutado_en FROM public.sigd_migraciones ORDER BY id DESC LIMIT 20`);
    console.log(JSON.stringify(res.rows, null, 2));
  } finally {
    await client.end();
  }
}

checkLatestMigrations().catch(console.error);
