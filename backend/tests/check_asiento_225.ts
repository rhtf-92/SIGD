import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const asiento = await pool.query("SELECT * FROM sigd_tra.asiento_registro WHERE expediente_id = 'd86e054d-e4b6-47e4-ab9b-174e7823b13d'");
  console.log('ASIENTO:', asiento.rows);

  const radVirtual = await pool.query("SELECT * FROM sigd_tra.radicacion_virtual WHERE expediente_id = 'd86e054d-e4b6-47e4-ab9b-174e7823b13d'");
  console.log('RAD_VIRTUAL:', radVirtual.rows);

  const radPublica = await pool.query("SELECT * FROM sigd_tra.radicacion_publica WHERE expediente_id = 'd86e054d-e4b6-47e4-ab9b-174e7823b13d'");
  console.log('RAD_PUBLICA:', radPublica.rows);

  const outbox = await pool.query("SELECT * FROM sigd_aud.outbox WHERE payload::text LIKE '%EXP-2026-000225%'");
  console.log('OUTBOX rows:', outbox.rows.map(r => ({ id: r.id, event: r.tipo_evento, payload: r.payload })));

  const audit = await pool.query("SELECT * FROM sigd_aud.mutacion_entidad WHERE datos_despues::text LIKE '%EXP-2026-000225%' OR datos_antes::text LIKE '%EXP-2026-000225%' ORDER BY id DESC LIMIT 5");
  console.log('AUDIT mutaciones:', audit.rows.map(r => ({ tabla: r.tabla, op: r.operacion, actor: r.actor_id })));

  await pool.end();
}

main().catch(console.error);
