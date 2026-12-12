import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const expId = 'd86e054d-e4b6-47e4-ab9b-174e7823b13d';
  const vec = await pool.query("SELECT * FROM sigd_tra.vinculacion_expediente_cuenta WHERE expediente_id = $1", [expId]);
  console.log('sigd_tra.vinculacion_expediente_cuenta:', vec.rows);

  const mut = await pool.query("SELECT * FROM sigd_aud.mutacion_entidad WHERE datos_despues::text LIKE $1 ORDER BY id DESC LIMIT 3", ['%' + expId + '%']);
  console.log('MUTACION ENTIDAD:', mut.rows.map(m => ({ tabla: m.tabla, actor: m.actor_id, datos: m.datos_despues })));

  await pool.end();
}

main().catch(console.error);
