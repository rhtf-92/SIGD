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
  const expRes = await pool.query(`
    SELECT e.expediente_id, e.codigo_expediente, e.tipo_tramite_id, e.asunto, e.estado,
           tt.codigo as tupa_codigo, tt.denominacion as tupa_denominacion
    FROM sigd_doc.expediente e
    LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = e.tipo_tramite_id
    WHERE e.codigo_expediente = 'EXP-2026-000237'
  `);
  console.log('EXP-2026-000237 details:');
  console.table(expRes.rows);

  // Ver otros trámites con resolución directoral
  const tupasRD = await pool.query(`
    SELECT tipo_tramite_id, codigo, denominacion, unidad_organica, plazo_dias
    FROM sigd_doc.tipo_tramite_tupa
    WHERE denominacion ILIKE '%duplicado%' OR denominacion ILIKE '%titulo%' OR denominacion ILIKE '%convalid%' OR denominacion ILIKE '%rectific%' OR denominacion ILIKE '%estudios%'
    ORDER BY codigo
    LIMIT 10
  `);
  console.log('TUPAs recomendados:');
  console.table(tupasRD.rows);

  await pool.end();
}

main().catch(console.error);
