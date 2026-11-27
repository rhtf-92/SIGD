import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { construirApp } from '../../src/app.js';
import { authHeader } from '../helpers/tokens.js';

describe('App Routing & Health Verification', () => {
  const fakePool = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
  } as unknown as Pool;

  const app = construirApp(fakePool);

  it('GET /health responde 200 con estado UP', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('UP');
    expect(res.body).toHaveProperty('timestamp');
  });

  it('GET /ready responde 200 con estado READY', async () => {
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('READY');
  });

  it('POST /api/v1/auth/login responde con error de validacion estructurado si falta body', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({});
    expect([400, 422]).toContain(res.status);
    expect(res.body).toHaveProperty('title');
  });

  it('GET /api/v1/admin/organigrama/arbol responde 200 con sesión', async () => {
    const res = await request(app)
      .get('/api/v1/admin/organigrama/arbol')
      .set(authHeader('ADMINISTRADOR'));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET /api/v1/admin/organigrama/arbol exige sesión (401)', async () => {
    const res = await request(app).get('/api/v1/admin/organigrama/arbol');
    expect(res.status).toBe(401);
  });

  it('GET /api/v1/validador/cvd/:codigo responde ante formato CVD', async () => {
    const res = await request(app).get('/api/v1/validador/cvd/CVD-INEXISTENTE-123');
    expect([400, 404]).toContain(res.status);
  });

  it('GET /api/v1/admin/auditoria/bitacora responde con registros paginados (admin)', async () => {
    const res = await request(app)
      .get('/api/v1/admin/auditoria/bitacora')
      .set(authHeader('ADMINISTRADOR'));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('registros');
  });

  it('GET /api/v1/admin/auditoria/bitacora niega a un rol no administrador (403)', async () => {
    const res = await request(app)
      .get('/api/v1/admin/auditoria/bitacora')
      .set(authHeader('CIUDADANO'));
    expect(res.status).toBe(403);
  });

  it('GET /api/v1/admin/roles-permisos responde con roles y permisos (con sesión)', async () => {
    const res = await request(app)
      .get('/api/v1/admin/roles-permisos')
      .set(authHeader('ADMINISTRADOR'));
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('roles');
  });

  it('PUT /api/v1/admin/roles-permisos exige rol administrador', async () => {
    const sinToken = await request(app).put('/api/v1/admin/roles-permisos').send({ roles: [] });
    expect(sinToken.status).toBe(401);

    const ciudadano = await request(app)
      .put('/api/v1/admin/roles-permisos')
      .set(authHeader('CIUDADANO'))
      .send({ roles: [] });
    expect(ciudadano.status).toBe(403);
  });

  it('GET /api/v1/admin/maestras/sede responde con sedes institucionales', async () => {
    const res = await request(app).get('/api/v1/admin/maestras/sede');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('sedes');
  });

  it('GET /api/v1/admin/maestras/tipo-documento responde con tipos documentales', async () => {
    const res = await request(app).get('/api/v1/admin/maestras/tipo-documento');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('POST /api/v1/storage/presigned-url responde con error de validacion si faltan datos (con sesión)', async () => {
    const res = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set(authHeader('SECRETARIO'))
      .send({});
    expect([400, 422]).toContain(res.status);
  });

  it('POST /api/v1/storage/presigned-url exige sesión (401)', async () => {
    const res = await request(app).post('/api/v1/storage/presigned-url').send({});
    expect(res.status).toBe(401);
  });

  it('GET /api/v1/firmas/cola-firmantes responde protegiendo acceso sin autenticacion', async () => {
    const res = await request(app).get('/api/v1/firmas/cola-firmantes');
    expect([401, 403]).toContain(res.status);
  });
});