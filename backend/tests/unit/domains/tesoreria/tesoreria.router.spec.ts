import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearRouterTesoreria } from '../../../../src/domains/tesoreria/tesoreria.router.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const ADMIN_ID = '11111111-1111-1111-1111-111111111111';
const MESA_ID = '22222222-2222-2222-2222-222222222222';
const CIUDADANO_ID = '33333333-3333-3333-3333-333333333333';
const TRAMITE_ID = '44444444-4444-4444-4444-444444444444';
const ORDEN_ID = '55555555-5555-5555-5555-555555555555';

function crearAppDePrueba() {
  const clientQuery = vi.fn(async (): Promise<{ rows: unknown[]; rowCount: number }> => ({ rows: [], rowCount: 0 }));
  const poolQuery = vi.fn(async (): Promise<{ rows: unknown[]; rowCount: number }> => ({ rows: [], rowCount: 0 }));
  const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
  const pool = { query: poolQuery, connect: vi.fn(async () => client) } as unknown as Pool;

  const app = express();
  app.use(express.json());
  app.use('/api/v1/tesoreria', crearRouterTesoreria(pool));
  app.use(errorMiddleware);
  return { app, poolQuery, clientQuery };
}

describe('tesoreria.router (control de acceso y contratos HTTP)', () => {
  const tokenAdmin = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['ADMINISTRADOR'] });
  const tokenMesa = firmarTokenAcceso({ sub: MESA_ID, roles: ['MESA_PARTES'] });
  const tokenCiudadano = firmarTokenAcceso({ sub: CIUDADANO_ID, roles: ['CIUDADANO'] });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /medios-pago/activos es publico y devuelve medios activos', async () => {
    const { app, poolQuery } = crearAppDePrueba();
    poolQuery.mockResolvedValueOnce({
      rows: [
        {
          medio_pago_id: 'm1',
          codigo: 'CAJA',
          nombre: 'Caja',
          activo: true,
          beneficiario: null,
          entidad_financiera: null,
          numero_cuenta_o_destino: null,
          instrucciones: null,
          requiere_numero_operacion: true,
          orden_visual: 1,
          actualizado_en: new Date('2026-11-28T12:00:00Z'),
        },
      ],
      rowCount: 1,
    });

    const res = await request(app).get('/api/v1/tesoreria/medios-pago/activos');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].codigo).toBe('CAJA');
  });

  it('exige autenticacion (401) y rol ADMINISTRADOR (403) en rutas administrativas', async () => {
    const { app } = crearAppDePrueba();

    const sinAuth = await request(app).get('/api/v1/tesoreria/admin/medios-pago');
    expect(sinAuth.status).toBe(401);

    const ciudadano = await request(app)
      .get('/api/v1/tesoreria/admin/medios-pago')
      .set('Authorization', `Bearer ${tokenCiudadano}`);
    expect(ciudadano.status).toBe(403);

    const mesaPut = await request(app)
      .put('/api/v1/tesoreria/admin/medios-pago/YAPE')
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ activo: true });
    expect(mesaPut.status).toBe(403);
  });

  it('permite consultar la liquidacion puntual de un tramite sin autenticacion y tambien como CIUDADANO en Paso 4', async () => {
    const { app, poolQuery } = crearAppDePrueba();
    poolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            tramite_version_id: TRAMITE_ID,
            codigo: '01',
            denominacion: 'Certificado de estudios',
            monto_efectivo: '11.00',
            es_gratuito: false,
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({
        rows: [
          {
            tramite_version_id: TRAMITE_ID,
            codigo: '01',
            denominacion: 'Certificado de estudios',
            monto_efectivo: '11.00',
            es_gratuito: false,
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const resPublica = await request(app).get(`/api/v1/tesoreria/tramites/${TRAMITE_ID}/liquidacion`);
    expect(resPublica.status).toBe(200);
    expect(resPublica.body).toMatchObject({
      tramiteVersionId: TRAMITE_ID,
      monto: 11,
      requierePago: true,
    });

    const resCiudadano = await request(app)
      .get(`/api/v1/tesoreria/tramites/${TRAMITE_ID}/liquidacion`)
      .set('Authorization', `Bearer ${tokenCiudadano}`);
    expect(resCiudadano.status).toBe(200);
    expect(resCiudadano.body).toMatchObject({
      tramiteVersionId: TRAMITE_ID,
      monto: 11,
      requierePago: true,
    });
  });

  it('rechaza CIUDADANO en Caja (403) y permite a MESA_PARTES consultar ordenes', async () => {
    const { app, poolQuery } = crearAppDePrueba();

    const ciudadanoCaja = await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ORDEN_ID}/validar`)
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({ medioPagoCodigo: 'CAJA', numeroComprobante: 'REC-001', montoPagado: 11 });
    expect(ciudadanoCaja.status).toBe(403);

    poolQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const mesaCaja = await request(app)
      .get('/api/v1/tesoreria/ordenes')
      .set('Authorization', `Bearer ${tokenMesa}`);
    expect(mesaCaja.status).toBe(200);
    expect(mesaCaja.body).toEqual({ items: [], total: 0, pagina: 1, limite: 20 });

    const adminFlujo = await request(app)
      .put('/api/v1/tesoreria/admin/flujo/subdireccion')
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ areaId: null });
    expect(adminFlujo.status).toBe(403);

    expect(tokenAdmin).toBeTruthy();
  });
});
