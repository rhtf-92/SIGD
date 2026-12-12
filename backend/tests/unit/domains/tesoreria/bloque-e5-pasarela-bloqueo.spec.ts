import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import express from 'express';
import request from 'supertest';
import { PasarelaPagoService } from '../../../../src/domains/tesoreria/pasarelaPago.service.js';
import { crearRouterTesoreria } from '../../../../src/domains/tesoreria/tesoreria.router.js';
import { crearRouterRadicacionPublica } from '../../../../src/domains/tramicore/radicacionPublica.router.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

describe('Bloque E5 · Política de pago presencial obligatorio vs pasarela online simulada', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalTestFlag = process.env.PASARELA_TEST_ISOLATED_ENABLED;
  const ordenUuid = '3acb78b4-0524-412d-bc53-102e3e76763e';

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalTestFlag === undefined) {
      delete process.env.PASARELA_TEST_ISOLATED_ENABLED;
    } else {
      process.env.PASARELA_TEST_ISOLATED_ENABLED = originalTestFlag;
    }
    vi.restoreAllMocks();
  });

  it('bloquea iniciar() y procesar() en desarrollo/demo/producción sin tocar PostgreSQL', async () => {
    const query = vi.fn();
    const connect = vi.fn();
    const service = new PasarelaPagoService({ query, connect } as unknown as Pool);

    for (const env of ['development', 'production', 'test']) {
      process.env.NODE_ENV = env;
      delete process.env.PASARELA_TEST_ISOLATED_ENABLED;

      await expect(service.iniciar({ ordenId: ordenUuid })).rejects.toMatchObject({
        status: 503,
        code: 'PASARELA_EN_LINEA_DESHABILITADA',
      });

      await expect(
        service.procesar({
          ordenId: ordenUuid,
          metodo: 'TARJETA',
          titular: 'Ciudadano Demo',
          numeroTarjetaOYape: '4557880011223344',
        }),
      ).rejects.toMatchObject({
        status: 503,
        code: 'PASARELA_EN_LINEA_DESHABILITADA',
      });
    }

    expect(query).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('rechaza POST /pasarela/iniciar y POST /pasarela/procesar en tesorería y radicación pública con 503', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.PASARELA_TEST_ISOLATED_ENABLED;
    const pool = { query: vi.fn(), connect: vi.fn() } as unknown as Pool;
    const app = express();
    app.use(express.json());
    app.use('/api/v1/tesoreria', crearRouterTesoreria(pool));
    app.use('/api/v1/tramites/publico', crearRouterRadicacionPublica(pool));
    app.use(errorMiddleware);

    for (const base of ['/api/v1/tesoreria/pasarela', '/api/v1/tramites/publico/pasarela']) {
      const resInit = await request(app)
        .post(`${base}/iniciar`)
        .send({ ordenId: ordenUuid });
      expect(resInit.status).toBe(503);
      expect(resInit.body.code).toBe('PASARELA_EN_LINEA_DESHABILITADA');

      const resProc = await request(app)
        .post(`${base}/procesar`)
        .send({
          ordenId: ordenUuid,
          metodo: 'YAPE',
          titular: 'Ciudadano Demo',
          numeroTarjetaOYape: '999888777',
        });
      expect(resProc.status).toBe(503);
      expect(resProc.body.code).toBe('PASARELA_EN_LINEA_DESHABILITADA');
    }

    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('conserva ejecución aislada de iniciar() solo cuando NODE_ENV=test y PASARELA_TEST_ISOLATED_ENABLED=true', async () => {
    process.env.NODE_ENV = 'test';
    process.env.PASARELA_TEST_ISOLATED_ENABLED = 'true';

    const query = vi.fn().mockResolvedValueOnce({
      rows: [{
        id: ordenUuid,
        codigo: 'OP-TEST-001',
        importe: '100.00',
        moneda: 'PEN',
        concepto: 'Certificado de Inglés',
        procedimiento: 'SUZ26-006',
        cut: 'EXP-2026-000239',
        estado_pago: null,
      }],
    });
    const service = new PasarelaPagoService({ query } as unknown as Pool);
    const res = await service.iniciar({ ordenId: ordenUuid });

    expect(res.ordenId).toBe(ordenUuid);
    expect(res.esSandbox).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
