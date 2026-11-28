import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { CutService, REGEX_CUT } from '../../../../src/domains/tramicore/cut.service.js';

const ANIO = 2098;
const TOTAL_LLAMADAS = 100;
const CONEXIONES_CONCURRENTES = 20;

function urlPostgresTemporal(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('La concurrencia CUT exige el PostgreSQL 18 temporal del setup de integración.');
  return url;
}

describe('T-BE-TC-01 · Concurrencia CUT en PostgreSQL 18', () => {
  it('emite 100 CUT únicos desde fn_generar_cut', async () => {
    const pool = new Pool({ connectionString: urlPostgresTemporal(), max: CONEXIONES_CONCURRENTES });
    try {
      const servicio = new CutService(pool);
      const resultados = await Promise.all(
        Array.from({ length: TOTAL_LLAMADAS }, () => servicio.generar(ANIO)),
      );
      const cuts = resultados.map((resultado) => resultado.cut);
      expect(cuts).toHaveLength(TOTAL_LLAMADAS);
      expect(new Set(cuts).size).toBe(TOTAL_LLAMADAS);
      expect(cuts.every((cut) => REGEX_CUT.test(cut))).toBe(true);
    } finally {
      await pool.end();
    }
  });

  it('no repite correlativo entre conexiones y transacciones distintas', async () => {
    const pool = new Pool({ connectionString: urlPostgresTemporal(), max: CONEXIONES_CONCURRENTES });
    try {
      const servicio = new CutService(pool);
      const rondas = Math.ceil(TOTAL_LLAMADAS / CONEXIONES_CONCURRENTES);
      const cortes = await Promise.all(
        Array.from({ length: CONEXIONES_CONCURRENTES }, async () => {
          const cliente = await pool.connect();
          const asignado: string[] = [];
          try {
            for (let i = 0; i < rondas; i += 1) {
              await cliente.query('BEGIN');
              const { cut } = await servicio.generar(ANIO, cliente);
              await cliente.query('COMMIT');
              asignado.push(cut);
            }
          } finally {
            cliente.release();
          }
          return asignado;
        }),
      );
      const todos = cortes.flat();
      expect(todos).toHaveLength(CONEXIONES_CONCURRENTES * rondas);
      expect(new Set(todos).size).toBe(todos.length);
      expect(todos.every((cut) => REGEX_CUT.test(cut))).toBe(true);
    } finally {
      await pool.end();
    }
  });
});
