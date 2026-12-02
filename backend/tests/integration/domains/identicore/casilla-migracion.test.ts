import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { abrirPostgresCasilla } from '../../../helpers/casilla-fixtures.js';

const directorio = new URL('../../../../migraciones/', import.meta.url);
const migracion = '27_sigd_auth_casilla_outbox.sql';

describe('migración 27 de Casilla en PostgreSQL 18 temporal', () => {
  let lab: Awaited<ReturnType<typeof abrirPostgresCasilla>>;

  beforeAll(async () => { lab = await abrirPostgresCasilla(); });
  afterAll(async () => { if (lab) await Promise.all([lab.workerPool.end(), lab.pool.end()]); });

  it('se instala en una base limpia e impide duplicar el identificador de evento', async () => {
    const registro = await lab.pool.query(
      'SELECT nombre_script FROM public.sigd_migraciones WHERE nombre_script = $1', [migracion],
    );
    expect(registro.rowCount).toBe(1);
    const id = randomUUID();
    const insertar = (asunto: string) => lab.pool.query(
      'INSERT INTO sigd_auth.notificacion_casilla (evento_outbox_id, asunto) VALUES ($1, $2)',
      [id, asunto],
    );
    await insertar('Depósito QA');
    await expect(insertar('Depósito duplicado')).rejects.toMatchObject({
      code: '23505', constraint: 'uq_notificacion_casilla_evento_outbox',
    });
  });

  it('actualiza desde la 26 sin cambiar las filas históricas y admite referencias S3 largas', async () => {
    // Base nueva en el mismo contenedor ya verificado. El globalSetup retira el contenedor al terminar.
    const nombre = `sigd_tmp_${randomBytes(10).toString('hex')}`;
    await lab.pool.query(`CREATE DATABASE "${nombre}"`);
    const url = new URL(lab.url);
    url.pathname = `/${nombre}`;
    const anterior = new Pool({ connectionString: url.href, max: 1 });
    const cliente = await anterior.connect();
    try {
      await cliente.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
      const scripts = (await readdir(directorio)).filter((archivo) => archivo.endsWith('.sql')).sort();
      const posicion = scripts.indexOf(migracion);
      expect(scripts[posicion - 1]).toBe('26_sigd_recepcion_presencial.sql');
      await cliente.query('BEGIN');
      for (const archivo of scripts.slice(0, posicion)) {
        await cliente.query(await readFile(new URL(archivo, directorio), 'utf8'));
      }
      await cliente.query('COMMIT');

      const pendiente = randomUUID();
      const notificada = randomUUID();
      await cliente.query(
        `INSERT INTO sigd_auth.notificacion_casilla
          (id, asunto, estado, cuerpo, fecha_lectura, id_acuse, acuse_hash_sha256, acuse_sellado_tiempo, documento_url)
         VALUES ($1, 'Histórica pendiente', 'PENDIENTE', '{"aviso":"fixture"}', NULL, NULL, NULL, NULL, NULL),
                ($2, 'Histórica con acuse', 'NOTIFICADO', '"Texto histórico"', '2026-01-01T10:00:00Z',
                 'ACU-QA-ANTERIOR', repeat('a', 64), '2026-01-01T10:01:00Z', 's3://qa/acto.pdf')`,
        [pendiente, notificada],
      );
      const filas = () => cliente.query(
        "SELECT to_jsonb(n) - 'evento_outbox_id' AS fila FROM sigd_auth.notificacion_casilla n ORDER BY id",
      );
      const antes = await filas();
      await cliente.query(await readFile(new URL(migracion, directorio), 'utf8'));
      expect((await filas()).rows).toEqual(antes.rows);
      const historicas = await cliente.query(
        'SELECT id FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id IS NOT NULL',
      );
      expect(historicas.rowCount).toBe(0);
      const referencia = `s3://qa/${'x'.repeat(300)}.pdf`;
      const larga = await cliente.query(
        "INSERT INTO sigd_auth.notificacion_casilla (asunto, documento_url) VALUES ('QA larga', $1) RETURNING documento_url",
        [referencia],
      );
      expect(larga.rows).toEqual([{ documento_url: referencia }]);
    } finally {
      cliente.release();
      await anterior.end();
    }
  }, 120_000);
});
