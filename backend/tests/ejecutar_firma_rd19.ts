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
  const colRes = await pool.query(`
    SELECT column_name FROM information_schema.columns WHERE table_schema = 'sigd_doc' AND table_name = 'resolucion'
  `);
  console.log('Columnas de sigd_doc.resolucion:');
  console.log(colRes.rows.map(r => r.column_name).join(', '));

  const docs = await pool.query(`
    SELECT a.documento_adjunto_id, a.expediente_id, a.nombre_archivo, a.s3_key, a.sha256,
           rut.estado_nuevo
    FROM sigd_doc.documento_adjunto a
    JOIN sigd_rut.estado_actual_expediente rut ON rut.expediente_id = a.expediente_id
    WHERE a.nombre_archivo LIKE '%RD-2026-000019%' OR a.s3_key LIKE '%RD-2026-000019%'
  `);
  console.log('\nDocumentos encontrados:');
  console.table(docs.rows);

  await pool.end();
}

main().catch(console.error);
