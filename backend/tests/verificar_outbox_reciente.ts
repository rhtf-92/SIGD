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
  console.log('=== EVENTOS RECIENTES EN SIGD_AUDIT.EVENTO_OUTBOX ===');
  const res = await pool.query(`
    SELECT id_evento, agregado, tipo_evento, estado, intentos, creado_en, payload
    FROM sigd_audit.evento_outbox
    ORDER BY creado_en DESC
    LIMIT 10
  `);
  
  for (const row of res.rows) {
    console.log(`\nID: ${row.id_evento} | Agregado: ${row.agregado} | Tipo: ${row.tipo_evento} | Estado: ${row.estado} | Creado: ${row.creado_en}`);
    const pl = row.payload || {};
    console.log(`  Payload: cut=${pl.cut || pl.codigo_expediente || pl.identidad?.cut}, email=${pl.correo || pl.email || pl.correoDeclarado || pl.cuerpo?.correoDeclarado || pl.identidad?.correo}`);
  }

  // Ver si hay bitácora de auditoría o envíos
  const bitacora = await pool.query(`
    SELECT id_log, accion, detalles, creado_en
    FROM sigd_audit.bitacora_auditoria
    ORDER BY creado_en DESC
    LIMIT 5
  `).catch(e => ({ rows: [] }));
  console.log('\nBitácora de auditoría reciente:');
  console.table(bitacora.rows);

  await pool.end();
}

main().catch(console.error);
