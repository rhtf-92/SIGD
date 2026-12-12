import { Client } from 'pg';

const DB_URL = 'postgres://postgres:postgres_password@127.0.0.1:5433/sigd_jacobo_demo';

async function auditPostgresDetails() {
  const client = new Client({
    connectionString: DB_URL,
    options: '-c default_transaction_read_only=on'
  });

  await client.connect();

  try {
    await client.query('BEGIN READ ONLY');

    // 1. Detalle de public.sigd_migraciones
    const migs = await client.query(`SELECT id, nombre_script, checksum_sha256, ejecutado_en FROM public.sigd_migraciones ORDER BY id ASC`);

    // 2. Detalle de sigd_tra.token_seguimiento_publico
    const tokenCols = await client.query(`
      SELECT column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'sigd_tra' AND table_name = 'token_seguimiento_publico'
      ORDER BY ordinal_position ASC
    `);
    const totalTokens = await client.query(`SELECT count(*) as total FROM sigd_tra.token_seguimiento_publico`);
    const tokensRecientes = await client.query(`SELECT id_token, expediente_id, expira_en, revocado, creado_en FROM sigd_tra.token_seguimiento_publico ORDER BY creado_en DESC LIMIT 5`);

    // 3. Detalle de EXP-2026-000225, 228 y 229 en sigd_tra.expediente
    const exps = await client.query(`
      SELECT *
      FROM sigd_tra.expediente
      WHERE codigo_expediente IN ('EXP-2026-000225', 'EXP-2026-000228', 'EXP-2026-000229')
      ORDER BY codigo_expediente ASC
    `);

    // 4. Buscar órdenes de pago asociadas
    const ordenes = await client.query(`
      SELECT op.id, op.codigo, op.importe, op.concepto, op.creado_en, op.solicitante_declarado
      FROM sigd_tes.orden_pago op
      ORDER BY op.creado_en DESC LIMIT 10
    `);

    // 5. Inspeccionar outbox en sigd_audit.evento_outbox
    const outboxCounts = await client.query(`
      SELECT estado, count(*) as cantidad,
             min(creado_en) as mas_antiguo,
             max(creado_en) as mas_reciente
      FROM sigd_audit.evento_outbox
      GROUP BY estado
    `);

    const ultimosEventos = await client.query(`
      SELECT id_evento, tipo_evento, estado, intentos, creado_en, procesado_en
      FROM sigd_audit.evento_outbox
      ORDER BY creado_en DESC LIMIT 10
    `);

    console.log(JSON.stringify({
      migraciones: migs.rows,
      tokenColumnas: tokenCols.rows,
      tokenTotal: totalTokens.rows[0].total,
      tokensRecientes: tokensRecientes.rows,
      expedientes: exps.rows,
      ultimasOrdenesPago: ordenes.rows,
      outboxResumen: outboxCounts.rows,
      ultimosEventosOutbox: ultimosEventos.rows
    }, null, 2));

    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
}

auditPostgresDetails().catch(console.error);
