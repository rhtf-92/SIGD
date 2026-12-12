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
  console.log('=== AUDITORIA DETALLADA: TUPA, REGLAS DE CIERRE Y FSM ===\n');

  // 1. Muestra de procedimientos TUPA
  const tupas = await pool.query(`
    SELECT tipo_tramite_id, codigo, denominacion, unidad_organica, plazo_dias, silencio_administrativo, vigente
    FROM sigd_doc.tipo_tramite_tupa
    ORDER BY codigo
    LIMIT 25
  `);
  console.log(`Procedimientos TUPA encontrados: ${tupas.rows.length}`);
  console.table(tupas.rows);

  // 2. Reglas de cierre por procedimiento (sigd_doc.procedimiento_cierre_regla)
  const colCierre = await pool.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'sigd_doc' AND table_name = 'procedimiento_cierre_regla'
    ORDER BY ordinal_position
  `);
  console.log('\nColumnas de sigd_doc.procedimiento_cierre_regla:');
  console.table(colCierre.rows);

  const reglasCierre = await pool.query(`
    SELECT *
    FROM sigd_doc.procedimiento_cierre_regla
  `);
  console.log('\nReglas de cierre configuradas:');
  console.table(reglasCierre.rows);

  // 3. Áreas institucionales (sigd_org.area)
  const colArea = await pool.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'sigd_org' AND table_name = 'area'
    ORDER BY ordinal_position
  `);
  console.log('\nColumnas de sigd_org.area:');
  console.table(colArea.rows);

  const areas = await pool.query(`
    SELECT *
    FROM sigd_org.area
    ORDER BY nombre_area
  `).catch(async () => {
    return await pool.query(`SELECT * FROM sigd_org.area LIMIT 10`);
  });
  console.log('\nÁreas Institucionales en sigd_org.area:');
  console.table(areas.rows);

  // 4. Revisar estados y transiciones en sigd_rut
  const colEstado = await pool.query(`
    SELECT column_name, data_type 
    FROM information_schema.columns 
    WHERE table_schema = 'sigd_rut' AND table_name = 'estado_tramite'
    ORDER BY ordinal_position
  `);
  console.log('\nColumnas de sigd_rut.estado_tramite:');
  console.table(colEstado.rows);

  const estados = await pool.query(`
    SELECT *
    FROM sigd_rut.estado_tramite
  `).catch(e => ({ rows: [] }));
  console.log('\nEstados de trámite en sigd_rut.estado_tramite:');
  console.table(estados.rows);

  // 5. Transición estado trámite
  const trans = await pool.query(`
    SELECT *
    FROM sigd_rut.transicion_estado_tramite
    LIMIT 30
  `).catch(e => ({ rows: [] }));
  console.log('\nTransiciones en sigd_rut.transicion_estado_tramite (muestra):');
  console.table(trans.rows);

  await pool.end();
}

main().catch(console.error);
