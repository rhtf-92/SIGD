import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo',
});

async function main() {
  const users = await pool.query(`
    SELECT cu.id_usuario, cu.correo, cu.id_persona, p.id_documento, p.tipo,
           COALESCE(pn.nombre_completo, pj.razon_social) as nombre,
           array_agg(r.codigo) as roles
    FROM sigd_auth.cuenta_usuario cu
    LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = cu.id_persona
    LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
    LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
    GROUP BY cu.id_usuario, cu.correo, cu.id_persona, p.id_documento, p.tipo, pn.nombre_completo, pj.razon_social
    LIMIT 20
  `);
  console.log('USUARIOS REGISTRADOS:');
  for (const u of users.rows) {
    console.log(`- ${u.id_usuario} | ${u.correo} | DNI:${u.id_documento} | Roles:${u.roles.join(',')} | ${u.nombre}`);
  }

  // Check titular query for EXP-2026-000225 with all citizen users
  console.log('\n--- PRUEBA TITULAR QUERY PARA EXP-2026-000225 ---');
  for (const u of users.rows) {
    const q = await pool.query(`
      SELECT EXISTS (
        SELECT 1 FROM sigd_tra.expediente e
        JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
        WHERE e.codigo_expediente = 'EXP-2026-000225' AND c.id_usuario = $1::uuid AND c.activo = TRUE
        UNION ALL
        SELECT 1 FROM sigd_tra.expediente e
        WHERE e.codigo_expediente = 'EXP-2026-000225' AND e.solicitante_id = $1::uuid
        UNION ALL
        SELECT 1 FROM sigd_doc.expediente de
        JOIN sigd_auth.cuenta_usuario c ON c.id_persona = de.solicitante_id
        WHERE de.codigo_expediente = 'EXP-2026-000225' AND c.id_usuario = $1::uuid AND c.activo = TRUE
        UNION ALL
        SELECT 1 FROM sigd_doc.expediente de
        WHERE de.codigo_expediente = 'EXP-2026-000225' AND de.solicitante_id = $1::uuid
        UNION ALL
        SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
        JOIN sigd_tra.expediente e ON e.expediente_id = vec.expediente_id
        WHERE e.codigo_expediente = 'EXP-2026-000225' AND vec.id_usuario = $1::uuid AND vec.estado = 'APROBADA'
      ) AS autorizado
    `, [u.id_usuario]);
    if (q.rows[0].autorizado) {
      console.log(`>>> AUTORIZADO COMO TITULAR: ${u.correo} (${u.id_usuario})`);
    }
  }

  // Also check if any user has solicitante_id or id_persona matching EXP-2026-000225
  const expRow = (await pool.query("SELECT * FROM sigd_tra.expediente WHERE codigo_expediente = 'EXP-2026-000225'")).rows[0];
  console.log('\nEXP-2026-000225 solicitante_id:', expRow.solicitante_id);
  const matchPersona = await pool.query("SELECT * FROM sigd_auth.persona WHERE id_persona = $1", [expRow.solicitante_id]);
  console.log('Match in sigd_auth.persona:', matchPersona.rows);
  const matchCuenta = await pool.query("SELECT * FROM sigd_auth.cuenta_usuario WHERE id_persona = $1 OR id_usuario = $1", [expRow.solicitante_id]);
  console.log('Match in sigd_auth.cuenta_usuario:', matchCuenta.rows);

  await pool.end();
}

main().catch(console.error);
