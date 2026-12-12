import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearRouterRadicacionPublica, publicHash } from '../../../../src/domains/tramicore/radicacionPublica.router.js';
import { RadicacionVirtualService } from '../../../../src/domains/tramicore/radicacionVirtual.service.js';
import type { PublicSubmissionStore } from '../../../../src/domains/tramicore/publicSubmission.store.js';
import { contextMiddleware } from '../../../../src/middleware/context-middleware.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

class TestStore implements PublicSubmissionStore {
  values = new Map<string, string>();
  counters = new Map<string, number>();
  async leer(k: string) { return this.values.get(k) ?? null; }
  async guardar(k: string, v: string) { this.values.set(k, v); }
  async consumir(k: string) { const v = await this.leer(k); this.values.delete(k); return v; }
  async cuota(k: string, max: number, _ttl: number, amount = 1) {
    const n = (this.counters.get(k) ?? 0) + amount;
    this.counters.set(k, n);
    return n <= max;
  }
}

async function crearSesion(app: express.Express) {
  const challenge = await request(app).post('/publico/reto').send({});
  expect(challenge.status).toBe(200);
  let nonce = 0;
  while (!publicHash(`${challenge.body.challenge}:${nonce}`).startsWith('000')) nonce++;
  const issued = await request(app).post('/publico/sesion').send({ id: challenge.body.id, nonce });
  expect(issued.status).toBe(201);
  return issued.body.token as string;
}

describe('POST /publico/verificar-identidad (Paso 1 sin exposición de PII)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('devuelve requiereVerificacion=false para DNI nuevo y true con mensaje neutro si tiene cuenta activa o nombre distinto', async () => {
    const mockPool = {
      query: vi.fn(async (_sql: string, params?: unknown[]) => {
        const dni = String(params?.[0] ?? '');
        if (dni === '79999999') return { rows: [], rowCount: 0 };
        if (dni === '71111111') {
          return {
            rows: [{ id_persona: 'p-1', nombre_completo: 'Usuario Con Cuenta Activa', tiene_cuenta_activa: true }],
            rowCount: 1,
          };
        }
        return {
          rows: [{ id_persona: 'p-2', nombre_completo: 'Lucía Fernanda Morales Chávez', tiene_cuenta_activa: false }],
          rowCount: 1,
        };
      }),
    } as unknown as Pool;

    const service = new RadicacionVirtualService(mockPool);
    const app = express();
    app.use(express.json());
    app.use(contextMiddleware);
    app.use('/publico', crearRouterRadicacionPublica(mockPool, new TestStore(), service));
    app.use(errorMiddleware);

    const token = await crearSesion(app);

    const nuevo = await request(app)
      .post('/publico/verificar-identidad')
      .set('X-SIGD-Public-Session', token)
      .send({ tipoDocumento: 'DNI', numeroDocumento: '79999999', nombres: 'Valeria', apellidos: 'Quispe' });
    expect(nuevo.status).toBe(200);
    expect(nuevo.body).toEqual({ requiereVerificacion: false });

    const cuentaActiva = await request(app)
      .post('/publico/verificar-identidad')
      .set('X-SIGD-Public-Session', token)
      .send({ tipoDocumento: 'DNI', numeroDocumento: '71111111', nombres: 'Otro', apellidos: 'Nombre' });
    expect(cuentaActiva.status).toBe(200);
    expect(cuentaActiva.body.requiereVerificacion).toBe(true);
    expect(cuentaActiva.body.code).toBe('VERIFICACION_IDENTIDAD_REQUERIDA');
    expect(JSON.stringify(cuentaActiva.body)).not.toContain('Usuario Con Cuenta Activa');

    const recurrenteCoincidente = await request(app)
      .post('/publico/verificar-identidad')
      .set('X-SIGD-Public-Session', token)
      .send({ tipoDocumento: 'DNI', numeroDocumento: '74829103', nombres: 'Lucia Fernanda', apellidos: 'Morales Chavez' });
    expect(recurrenteCoincidente.status).toBe(200);
    expect(recurrenteCoincidente.body).toEqual({ requiereVerificacion: false });

    const recurrenteDistinto = await request(app)
      .post('/publico/verificar-identidad')
      .set('X-SIGD-Public-Session', token)
      .send({ tipoDocumento: 'DNI', numeroDocumento: '74829103', nombres: 'Persona', apellidos: 'Distinta' });
    expect(recurrenteDistinto.status).toBe(200);
    expect(recurrenteDistinto.body.requiereVerificacion).toBe(true);
    expect(JSON.stringify(recurrenteDistinto.body)).not.toContain('Lucía Fernanda');
  });
});
