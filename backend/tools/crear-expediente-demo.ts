import 'dotenv/config';
import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const def = await pool.query("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname='chk_doc_expediente_cut' AND conrelid='sigd_doc.expediente'::regclass");
console.log('RESTRICCION:', def.rows[0]?.d);
const ej = await pool.query("SELECT codigo_expediente FROM sigd_doc.expediente LIMIT 3");
console.log('EJEMPLOS EN sigd_doc:', ej.rows.map(r => r.codigo_expediente));

const n = String(Date.now()).slice(-6);
const candidatos = [`CUT-2026-${n}`, `CUT-${n}-2026`, `CUT2026${n}`, `2026-${n}`, `CUT-${n}`, `EXP-2026-${n}`, `CUT-2026-0${n}`];
let creado: string | null = null;
for (const cod of candidatos) {
  try {
    const r = await pool.query(
      `INSERT INTO sigd_doc.expediente (tipo_tramite_id, codigo_expediente, asunto, solicitante_id)
       VALUES ('00000000-0000-0000-0000-000000000001', $1, 'Expediente demo para firma digital', '00000000-0000-0000-0000-0000000000aa') RETURNING expediente_id`, [cod]);
    console.log('OK con formato:', cod, '->', r.rows[0].expediente_id);
    creado = cod; break;
  } catch (e) { console.log('rechazado:', cod, '-', (e as Error).message); }
}
await pool.end();
process.exit(creado ? 0 : 1);
