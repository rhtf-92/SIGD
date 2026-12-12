import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const expId = 'd86e054d-e4b6-47e4-ab9b-174e7823b13d';
  const radPublica = await pool.query("SELECT * FROM sigd_tra.radicacion_publica WHERE expediente_id = $1", [expId]);
  console.log('sigd_tra.radicacion_publica:', radPublica.rows);

  const radPubAll = await pool.query("SELECT id, expediente_id, cut, sesion_hash, respuesta IS NOT NULL as tiene_respuesta FROM sigd_tra.radicacion_publica ORDER BY id DESC LIMIT 5");
  console.log('Ultimas radicaciones publicas:', radPubAll.rows);

  await pool.end();
}

main().catch(console.error);
