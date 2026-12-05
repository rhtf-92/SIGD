import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearRouterSeguridadAuditoria } from '../../../../src/domains/organicore/seguridadAuditoria.routes.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const ADMIN_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = '22222222-2222-2222-2222-222222222222';
const BLOQ_ID = '33333333-3333-3333-3333-333333333333';
const DOC_ID = '44444444-4444-4444-4444-444444444444';

function crearAppPrueba() {
  const clientQuery = vi.fn(async (): Promise<{ rows: unknown[]; rowCount: number }> => ({ rows: [], rowCount: 0 }));
  const poolQuery = vi.fn(async (): Promise<{ rows: unknown[]; rowCount: number }> => ({ rows: [], rowCount: 0 }));
  const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
  const pool = { query: poolQuery, connect: vi.fn(async () => client) } as unknown as Pool;

  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin', crearRouterSeguridadAuditoria(pool));
  app.use(errorMiddleware);
  return { app, poolQuery, clientQuery };
}

describe('seguridadAuditoria.routes (Auditoria, Seguridad y Tablas Maestras)', () => {
  const tokenAdmin = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['ADMINISTRADOR'] });
  const tokenCiudadano = firmarTokenAcceso({ sub: USER_ID, roles: ['CIUDADANO'] });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /auditoria/bitacora exige rol y devuelve registros reales con datos_antes y datos_despues', async () => {
    const { app, poolQuery } = crearAppPrueba();

    const denegado = await request(app)
      .get('/api/v1/admin/auditoria/bitacora')
      .set('Authorization', `Bearer ${tokenCiudadano}`);
    expect(denegado.status).toBe(403);

    poolQuery
      .mockResolvedValueOnce({ rows: [{ total: 1 }], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [
          {
            id_auditoria: 'aud-1',
            correlation_id: 'corr-1',
            usuario_id: ADMIN_ID,
            nombre_usuario: 'Admin Test',
            usuario: 'admin.test',
            rol: 'Administrador',
            area: 'Administración',
            ip_origen: '127.0.0.1',
            esquema: 'sigd_auth',
            tabla: 'politica_seguridad',
            operacion: 'UPDATE',
            datos_antes: { maxIntentosFallidos: 5 },
            datos_despues: { maxIntentosFallidos: 3 },
            creado_en: '2026-11-28T20:00:00.000Z',
          },
        ],
        rowCount: 1,
      });

    const ok = await request(app)
      .get('/api/v1/admin/auditoria/bitacora')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(ok.status).toBe(200);
    expect(ok.body.total).toBe(1);
    expect(ok.body.registros[0]).toMatchObject({
      id_auditoria: 'aud-1',
      nombre_usuario: 'Admin Test',
      esquema: 'sigd_auth',
      datos_despues: { maxIntentosFallidos: 3 },
    });
  });

  it('GET/PUT /seguridad/politicas y POST /seguridad/desbloquear persisten y registran auditoria WORM', async () => {
    const { app, poolQuery, clientQuery } = crearAppPrueba();

    poolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            max_intentos_fallidos: 5,
            minutos_bloqueo: 30,
            minutos_sesion: 60,
            actualizado_en: new Date('2026-11-28T20:00:00Z'),
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const getRes = await request(app)
      .get('/api/v1/admin/seguridad')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.politicas.maxIntentosFallidos).toBe(5);

    clientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ max_intentos_fallidos: 5, minutos_bloqueo: 30, minutos_sesion: 60 }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            max_intentos_fallidos: 4,
            minutos_bloqueo: 15,
            minutos_sesion: 45,
            actualizado_en: new Date('2026-11-28T20:05:00Z'),
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // audit
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    const putRes = await request(app)
      .put('/api/v1/admin/seguridad/politicas')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ maxIntentosFallidos: 4, minutosBloqueo: 15, minutosSesion: 45 });
    expect(putRes.status).toBe(200);
    expect(putRes.body).toMatchObject({ maxIntentosFallidos: 4, minutosBloqueo: 15, minutosSesion: 45 });

    clientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({
        rows: [{ bloqueo_id: BLOQ_ID, id_usuario: USER_ID, motivo: 'Exceso' }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // audit
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    const desbloq = await request(app)
      .post(`/api/v1/admin/seguridad/desbloquear/${BLOQ_ID}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ justificacion: 'Verificado con usuario por telefono institucional' });
    expect(desbloq.status).toBe(200);
    expect(desbloq.body.ok).toBe(true);
  });

  it('POST /maestras/tipo-documento y PATCH estado persisten y auditan', async () => {
    const { app, clientQuery } = crearAppPrueba();

    clientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            id: DOC_ID,
            codigo: 'DICTAMEN',
            nombre: 'Dictamen Legal',
            extension: 'pdf',
            mime_type: 'application/pdf',
            tamano_maximo_mb: 25,
            exige_firma: true,
            vigente: true,
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // audit
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    const creado = await request(app)
      .post('/api/v1/admin/maestras/tipo-documento')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ codigo: 'dictamen', nombre: 'Dictamen Legal', exigeFirma: true, tamanoMaximoMb: 25 });
    expect(creado.status).toBe(201);
    expect(creado.body.codigo).toBe('DICTAMEN');

    clientQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            id: DOC_ID,
            codigo: 'DICTAMEN',
            nombre: 'Dictamen Legal',
            tamano_maximo_mb: 25,
            exige_firma: true,
            vigente: false,
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // audit
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    const toggle = await request(app)
      .patch(`/api/v1/admin/maestras/tipo-documento/${DOC_ID}/estado`)
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(toggle.status).toBe(200);
    expect(toggle.body.vigente).toBe(false);
  });
});
