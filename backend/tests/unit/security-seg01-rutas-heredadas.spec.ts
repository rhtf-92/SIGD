import http from 'node:http';
import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it, afterEach } from 'vitest';
import { construirApp } from '../../src/app.js';
import { firmarTokenAcceso } from '../../src/core/auth/jwt.service.js';

function crearMockPool() {
  const queries: string[] = [];

  const mockPool = {
    query: async (sql: unknown, params?: unknown[]) => {
      const s = String(sql);
      queries.push(s);

      if (s.includes('SELECT 1')) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }

      if (s.includes('sigd_auth.cuenta_usuario')) {
        const uid = params?.[0];
        if (uid === '11111111-1111-4111-8111-111111111111') {
          return {
            rows: [{ id_persona: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', area_id: 'a0000000-0000-0000-0000-000000000002' }],
            rowCount: 1,
          };
        }
        if (uid === '22222222-2222-4222-8222-222222222222') {
          return {
            rows: [{ id_persona: 'aaaa2222-aaaa-4aaa-8aaa-aaaaaaaaaaaa', area_id: 'a0000000-0000-0000-0000-000000000002' }],
            rowCount: 1,
          };
        }
        if (uid === '33333333-3333-4333-8333-333333333333') {
          return {
            rows: [{ id_persona: 'aaaa3333-aaaa-4aaa-8aaa-aaaaaaaaaaaa', area_id: null }],
            rowCount: 1,
          };
        }
        if (uid === '44444444-4444-4444-8444-444444444444') {
          return {
            rows: [{ id_persona: 'aaaa4444-aaaa-4aaa-8aaa-aaaaaaaaaaaa', area_id: 'a0000000-0000-0000-0000-000000000002' }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }

      // Consulta de estado/custodia en derivaciones canónicas
      if (s.includes('sigd_tra.expediente')) {
        return {
          rows: [
            {
              expediente_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
              solicitante_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              estado_actual_id: 'EN_CALIFICACION',
              area_contexto_id: 'a0000000-0000-0000-0000-000000000002',
            },
          ],
          rowCount: 1,
        };
      }

      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => undefined,
    }),
  } as unknown as Pool;

  return { mockPool, queries };
}

describe('SEG-01 · Cierre de rutas heredadas sin autenticación (/api/*)', () => {
  const servidoresActivos: http.Server[] = [];

  afterEach(async () => {
    while (servidoresActivos.length > 0) {
      const srv = servidoresActivos.pop();
      if (srv) {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    }
    delete process.env.ENABLE_LEGACY_ROUTES;
    delete process.env.ENABLE_REF_ROUTES;
    delete process.env.SIGD_ENABLE_REFERENCIA;
  });

  async function levantarServidorHttpReal(app: ReturnType<typeof construirApp>): Promise<string> {
    const server = http.createServer(app);
    servidoresActivos.push(server);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('No se pudo obtener el puerto efímero del servidor HTTP real.');
    }
    return `http://127.0.0.1:${address.port}`;
  }

  it('no expone las rutas heredadas en un servidor HTTP real (ni anónimo, ni con headers falsos, ni con JWT/variables de entorno)', async () => {
    // Asegurar que ninguna variable de entorno accidental reactiva el router heredado
    process.env.ENABLE_LEGACY_ROUTES = 'true';
    process.env.ENABLE_REF_ROUTES = 'true';
    process.env.SIGD_ENABLE_REFERENCIA = 'true';

    const { mockPool, queries } = crearMockPool();
    const app = construirApp(mockPool);
    const baseUrl = await levantarServidorHttpReal(app);

    const tokenAdmin = firmarTokenAcceso({
      sub: '11111111-1111-4111-8111-111111111111',
      roles: ['ADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenSuperAdmin = firmarTokenAcceso({
      sub: '22222222-2222-4222-8222-222222222222',
      roles: ['SUPERADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenCiudadano = firmarTokenAcceso({
      sub: '33333333-3333-4333-8333-333333333333',
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
    });

    const payloadArea = { nombre: 'Área Ficticia Bypass' };
    const payloadExp = {
      numero: 'EXP-999999',
      dni_solicitante: '12345678',
      numero_documento: 'DOC-999',
      folios: 1,
      tipo_documental_id: '11111111-1111-4111-8111-111111111111',
      solicitante_id: '22222222-2222-4222-8222-222222222222',
      area_destino_id: '33333333-3333-4333-8333-333333333333',
    };
    const payloadDerivar = {
      expediente_id: '44444444-4444-4444-8444-444444444444',
      area_destino_id: '33333333-3333-4333-8333-333333333333',
      proveido: 'Bypass heredado',
    };

    const intentos: Array<{
      method: string;
      path: string;
      body?: unknown;
      headers: Record<string, string>;
    }> = [
      { method: 'POST', path: '/api/areas', body: payloadArea, headers: {} },
      { method: 'POST', path: '/api/areas', body: payloadArea, headers: { Authorization: `Bearer ${tokenAdmin}` } },
      { method: 'POST', path: '/api/expedientes', body: payloadExp, headers: {} },
      {
        method: 'POST',
        path: '/api/expedientes',
        body: payloadExp,
        headers: { 'x-usuario-id': '11111111-1111-4111-8111-111111111111' },
      },
      { method: 'POST', path: '/api/expedientes/derivar', body: payloadDerivar, headers: {} },
      {
        method: 'POST',
        path: '/api/expedientes/derivar',
        body: payloadDerivar,
        headers: { Authorization: `Bearer ${tokenAdmin}` },
      },
      {
        method: 'POST',
        path: '/api/expedientes/derivar',
        body: payloadDerivar,
        headers: { Authorization: `Bearer ${tokenSuperAdmin}` },
      },
      {
        method: 'POST',
        path: '/api/expedientes/derivar',
        body: payloadDerivar,
        headers: { Authorization: `Bearer ${tokenCiudadano}` },
      },
      { method: 'GET', path: '/api/protegido', body: undefined, headers: { 'x-auth': 'token-falso' } },
      {
        method: 'POST',
        path: '/api/accion-admin',
        body: {},
        headers: { 'x-auth': 'token-falso', 'x-rol': 'admin' },
      },
      { method: 'GET', path: '/api/falla-critica', body: undefined, headers: {} },
    ];

    for (const intento of intentos) {
      const res = await fetch(`${baseUrl}${intento.path}`, {
        method: intento.method,
        headers: {
          'Content-Type': 'application/json',
          ...intento.headers,
        },
        ...(intento.body !== undefined ? { body: JSON.stringify(intento.body) } : {}),
      });
      expect(res.status).toBe(404);
    }

    // Confirmar que ninguna petición a rutas heredadas ejecutó SQL alguno contra la BD
    expect(queries).toHaveLength(0);
  });

  it('preserva autenticación, autorización RBAC y bloqueo de poder técnico en rutas canónicas /api/v1 y endpoints públicos', async () => {
    const { mockPool } = crearMockPool();
    const app = construirApp(mockPool);

    const tokenCiudadano = firmarTokenAcceso({
      sub: '33333333-3333-4333-8333-333333333333',
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
    });
    const tokenMesa = firmarTokenAcceso({
      sub: '44444444-4444-4444-8444-444444444444',
      roles: ['MESA_PARTES'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenAdmin = firmarTokenAcceso({
      sub: '11111111-1111-4111-8111-111111111111',
      roles: ['ADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
    });
    const tokenSuperAdmin = firmarTokenAcceso({
      sub: '22222222-2222-4222-8222-222222222222',
      roles: ['SUPERADMINISTRADOR'],
      ctx: 'INSTITUCIONAL',
    });

    // 1. OrganiCore áreas canónicas: 401 anónimo, 403 no admin
    const areaAnon = await request(app).post('/api/v1/admin/organigrama/areas').send({ nombre: 'X' });
    expect(areaAnon.status).toBe(401);

    const areaCiudadano = await request(app)
      .post('/api/v1/admin/organigrama/areas')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({ nombre: 'X' });
    expect(areaCiudadano.status).toBe(403);

    const areaMesa = await request(app)
      .post('/api/v1/admin/organigrama/areas')
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ nombre: 'X' });
    expect(areaMesa.status).toBe(403);

    // 2. RutaDoc canónico: 401 anónimo, 403 para CIUDADANO, ADMINISTRADOR y SUPERADMINISTRADOR
    const expId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const bodyDerivacion = {
      destinos: [{ area_destino_id: 'a0000000-0000-0000-0000-000000000001', es_copia: false }],
      proveido: 'Prueba autorización canónica',
    };
    const derivarAnon = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .send(bodyDerivacion);
    expect(derivarAnon.status).toBe(401);

    const derivarCiudadano = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send(bodyDerivacion);
    expect(derivarCiudadano.status).toBe(403);

    const derivarAdmin = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send(bodyDerivacion);
    expect(derivarAdmin.status).toBe(403);
    expect(derivarAdmin.body.code).toBe('PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO');

    const derivarSuper = await request(app)
      .post(`/api/v1/expedientes/${expId}/derivar`)
      .set('Authorization', `Bearer ${tokenSuperAdmin}`)
      .send(bodyDerivacion);
    expect(derivarSuper.status).toBe(403);
    expect(derivarSuper.body.code).toBe('PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO');

    // 3. Ventanilla presencial exige autenticación
    const ventAnon = await request(app).post('/api/v1/tramites/ventanilla-presencial').send({});
    expect(ventAnon.status).toBe(401);

    // 4. Endpoints públicos legítimos preservados
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/ready')).status).toBe(200);
    expect((await request(app).get('/api/v1/validador/cvd/CVD-INEXISTENTE-001')).status).toBe(404);
    expect((await request(app).get('/api/v1/tramites/consulta-publica/FORMATO_INVALIDO')).status).toBe(400);
  });
});
