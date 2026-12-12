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
  const expId = 'cfa66d37-679b-4931-b4c3-10ab8b773def';
  
  const rut = await pool.query("SELECT estado_nuevo FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1", [expId]);
  console.log("Estado en sigd_rut:", rut.rows[0]?.estado_nuevo);

  const tra = await pool.query("SELECT estado FROM sigd_tra.expediente WHERE expediente_id = $1", [expId]);
  console.log("Estado en sigd_tra:", tra.rows[0]?.estado);

  const doc = await pool.query("SELECT estado FROM sigd_doc.expediente WHERE expediente_id = $1", [expId]);
  console.log("Estado en sigd_doc:", doc.rows[0]?.estado);

  const firma = await pool.query("SELECT estado, cvd, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key FROM sigd_doc.firma_digital_documento WHERE cvd LIKE '%7587F4D789C30EC3%'");
  console.log("Firma digital registrada:");
  console.table(firma.rows);

  const res = await pool.query("SELECT resolucion_id, numero_resolucion, estado, firmado_en, hash_pades FROM sigd_doc.resolucion WHERE expediente_id = $1", [expId]);
  console.log("Resolución en sigd_doc.resolucion:");
  console.table(res.rows);

  await pool.end();
}

main().catch(console.error);
