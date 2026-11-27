import request from 'supertest';
import { Pool } from 'pg';
import { construirApp } from '../../src/app.js';
import { obtenerPool, cerrarPool } from './database.helper.js';

type Agente = ReturnType<typeof request.agent>;

let agente: Agente | null = null;

export function obtenerAgente(): Agente {
  agente ??= request.agent(construirApp(obtenerPool()));
  return agente;
}

/**
 * Vacía las tablas de trabajo de la suite E2E.
 *
 * Las migraciones reales protegen con triggers WORM (p. ej. BEFORE TRUNCATE en
 * sigd_rut.movimiento_compensatorio). Por eso la limpieza se hace en UNA transacción
 * con `session_replication_role = replica` (SET LOCAL): solo dentro de ella no se
 * disparan triggers de usuario. No cambia ninguna migración ni el trigger real.
 * Requiere que el usuario de BD de pruebas sea superusuario (lo es en el contenedor).
 */
export async function limpiarAmbiente(pool: Pool = obtenerPool()): Promise<void> {
  const { rows } = await pool.query<{ schemaname: string; tablename: string }>(
    `SELECT schemaname, tablename
       FROM pg_tables
      WHERE schemaname IN ('sigd_audit', 'sigd_rut', 'sigd_tra', 'sigd_org')
        AND tablename IN ('evento_outbox', 'bitacora_auditoria', 'movimiento_tramite',
                          'movimiento_compensatorio', 'asiento_registro', 'expediente',
                          'tramite', 'area')
      ORDER BY schemaname, tablename`,
  );

  if (rows.length === 0) return;

  const lista = rows.map((f) => `${f.schemaname}.${f.tablename}`).join(', ');

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query('SET LOCAL session_replication_role = replica');
    await cliente.query(`TRUNCATE TABLE ${lista} RESTART IDENTITY CASCADE`);
    await cliente.query('COMMIT');
  } catch (error) {
    await cliente.query('ROLLBACK');
    throw error;
  } finally {
    cliente.release();
  }
}

export async function cerrarAmbiente(): Promise<void> {
  await cerrarPool();
}