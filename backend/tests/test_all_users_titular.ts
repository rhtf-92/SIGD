import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const cut = 'EXP-2026-000225';
  const allUsers = await pool.query('SELECT id_usuario, correo, id_persona FROM sigd_auth.cuenta_usuario');
  console.log(`Probando ${allUsers.rows.length} usuarios para ${cut}...`);

  let encontrados = 0;
  for (const u of allUsers.rows) {
    const titular = await pool.query(`
      SELECT EXISTS (
        SELECT 1 FROM sigd_tra.expediente e
        JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
        WHERE e.codigo_expediente = $1 AND c.id_usuario = $2::uuid AND c.activo = TRUE
        UNION ALL
        SELECT 1 FROM sigd_tra.expediente e
        WHERE e.codigo_expediente = $1 AND e.solicitante_id = $2::uuid
        UNION ALL
        SELECT 1 FROM sigd_doc.expediente de
        JOIN sigd_auth.cuenta_usuario c ON c.id_persona = de.solicitante_id
        WHERE de.codigo_expediente = $1 AND c.id_usuario = $2::uuid AND c.activo = TRUE
        UNION ALL
        SELECT 1 FROM sigd_doc.expediente de
        WHERE de.codigo_expediente = $1 AND de.solicitante_id = $2::uuid
        UNION ALL
        SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
        JOIN sigd_tra.expediente e ON e.expediente_id = vec.expediente_id
        WHERE e.codigo_expediente = $1 AND vec.id_usuario = $2::uuid AND vec.estado = 'APROBADA'
      ) AS autorizado
    `, [cut, u.id_usuario]);

    if (titular.rows[0].autorizado) {
      console.log(`TITULAR ENCONTRADO: ${u.correo} (id_usuario: ${u.id_usuario}, id_persona: ${u.id_persona})`);
      encontrados++;
    }
  }

  if (encontrados === 0) {
    console.log('NINGUN USUARIO ES TITULAR DE EXP-2026-000225 SEGUN ESTA QUERY!');
  }

  await pool.end();
}

main().catch(console.error);
