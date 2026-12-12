import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const resExp = await pool.query('SELECT * FROM sigd_tra.expediente WHERE codigo_expediente = $1', ['EXP-2026-000225']);
  console.log('EXPEDIENTE ROW in sigd_tra.expediente:', JSON.stringify(resExp.rows[0], null, 2));

  if (resExp.rows.length > 0) {
    const exp = resExp.rows[0];
    const expId = exp.expediente_id;
    const resTokens = await pool.query('SELECT * FROM sigd_tra.token_seguimiento_publico WHERE expediente_id = $1', [expId]);
    console.log('TOKENS:', JSON.stringify(resTokens.rows, null, 2));

    const resSol = await pool.query('SELECT * FROM sigd_auth.persona WHERE id_persona = $1', [exp.solicitante_id]);
    console.log('PERSONA solicitante:', JSON.stringify(resSol.rows[0], null, 2));

    const resUsuarios = await pool.query('SELECT id_usuario, correo, activo FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1', [exp.solicitante_id]);
    console.log('USUARIO (id_usuario = solicitante_id):', JSON.stringify(resUsuarios.rows[0], null, 2));

    const resDocExp = await pool.query('SELECT * FROM sigd_doc.expediente WHERE expediente_id = $1', [expId]);
    console.log('sigd_doc.expediente:', JSON.stringify(resDocExp.rows[0], null, 2));
  } else {
    console.log('EXP-2026-000225 NO existe en sigd_tra.expediente. Buscando en sigd_doc.expediente...');
    const resDoc = await pool.query('SELECT * FROM sigd_doc.expediente WHERE codigo_expediente = $1', ['EXP-2026-000225']);
    console.log('sigd_doc.expediente:', JSON.stringify(resDoc.rows[0], null, 2));

    console.log('Buscando últimos 5 expedientes en sigd_tra.expediente:');
    const ultimos = await pool.query('SELECT expediente_id, codigo_expediente, solicitante_id, estado, creado_en FROM sigd_tra.expediente ORDER BY creado_en DESC LIMIT 5');
    console.log(ultimos.rows);
  }

  await pool.end();
}

main().catch(console.error);
