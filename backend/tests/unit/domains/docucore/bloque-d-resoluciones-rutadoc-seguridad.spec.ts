import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import { crearRouterResoluciones } from '../../../../src/domains/docucore/resoluciones.controller.js';
import { registrarVerificacionAcademicaEstudios } from '../../../../src/domains/docucore/certificadoEstudios.service.js';

const USER_CIUDADANO = '11111111-1111-4111-8111-111111111111';
const USER_ADMIN = '22222222-2222-4222-8222-222222222222';
const USER_SEC = '33333333-3333-4333-8333-333333333333';
const USER_DIRECTOR = '44444444-4444-4444-8444-444444444444';
const EXP_ID = '55555555-5555-4555-8555-555555555555';
const AREA_SEC = '66666666-6666-4666-8666-666666666666';
const CTX_REV = '99999999-9999-4999-8999-999999999999';

function buildMockPool(): { pool: Pool; queries: string[] } {
  const queries: string[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push(sql);
    const uid = String(params[0] ?? '');
    const ctx = params[1] ? String(params[1]) : null;

    if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('LEFT JOIN sigd_org.usuario_rol ur')) {
      if (ctx === CTX_REV) {
        return { rows: [{ contexto_revocado: true, roles: [], permisos: [], unidad_organica_id: null }], rowCount: 1 };
      }
      if (uid === USER_CIUDADANO) {
        return { rows: [{ roles: ['CIUDADANO'], permisos: [], unidad_organica_id: null }], rowCount: 1 };
      }
      if (uid === USER_ADMIN) {
        return {
          rows: [{
            roles: ['ADMINISTRADOR'],
            permisos: [{ codigo: 'ADMIN_USUARIOS', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: null,
          }],
          rowCount: 1,
        };
      }
      if (uid === USER_SEC) {
        return {
          rows: [{
            roles: ['SECRETARIO'],
            permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: AREA_SEC }],
            unidad_organica_id: AREA_SEC,
          }],
          rowCount: 1,
        };
      }
      if (uid === USER_DIRECTOR) {
        return {
          rows: [{
            roles: ['DIRECTOR'],
            permisos: [{ codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: null,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('FROM sigd_doc.resolucion r')) {
      if (sql.includes('count(*)::text AS total')) {
        return { rows: [{ total: '1' }], rowCount: 1 };
      }
      return {
        rows: [{
          resolucion_id: '77777777-7777-4777-8777-777777777777',
          expediente_id: EXP_ID,
          numero_borrador: 'RD-BORRADOR-001',
          numero_resolucion: null,
          tipo_resolucion: 'DIRECTORAL_ADMINISTRATIVA',
          asunto: 'Asunto restringido',
          estado: 'BORRADOR',
          fecha_proyeccion: '2026-11-24',
          creado_en: '2026-11-24T10:00:00Z',
          codigo_expediente: 'EXP-2026-000239',
        }],
        rowCount: 1,
      };
    }

    return { rows: [], rowCount: 0 };
  });

  const pool = {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
  } as unknown as Pool;
  return { pool, queries };
}

describe('Bloque D · Seguridad backend de resoluciones, firma y flujos documentales', () => {
  beforeEach(() => {
    process.env.AUTH_JWT_SECRET = 'supersecretjwtforisolatedtestingonly32chars!';
  });

  it('GET /api/v1/resoluciones rechaza anónimo, CIUDADANO, ADMINISTRADOR y CONTEXT_REVOKED; filtra ámbito AREA para SEC y permite DIRECTOR', async () => {
    const { pool, queries } = buildMockPool();
    const app = express();
    app.use(express.json());
    app.use('/api/v1/resoluciones', crearRouterResoluciones(pool));
    app.use(errorMiddleware);

    const jwtCiu = firmarTokenAcceso({ sub: USER_CIUDADANO, roles: ['CIUDADANO'] });
    const jwtAdmin = firmarTokenAcceso({ sub: USER_ADMIN, roles: ['ADMINISTRADOR'] });
    const jwtSec = firmarTokenAcceso({ sub: USER_SEC, roles: ['SECRETARIO'] });
    const jwtDir = firmarTokenAcceso({ sub: USER_DIRECTOR, roles: ['DIRECTOR'] });
    const jwtRev = firmarTokenAcceso({ sub: USER_DIRECTOR, roles: ['DIRECTOR'], ctx: CTX_REV });

    expect((await request(app).get('/api/v1/resoluciones')).status).toBe(401);
    expect((await request(app).get('/api/v1/resoluciones').set('Authorization', `Bearer ${jwtCiu}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/resoluciones').set('Authorization', `Bearer ${jwtAdmin}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/resoluciones').set('Authorization', `Bearer ${jwtRev}`)).status).toBe(403);

    const rSec = await request(app).get('/api/v1/resoluciones').set('Authorization', `Bearer ${jwtSec}`);
    expect(rSec.status).toBe(200);
    expect(queries.some((q) => q.includes('NULLIF(ea.area_actual_id'))).toBe(true);

    const rDir = await request(app).get('/api/v1/resoluciones').set('Authorization', `Bearer ${jwtDir}`);
    expect(rDir.status).toBe(200);
    expect(rDir.body.items).toHaveLength(1);
  });

  it('rutas de conformidad, rechazo y archivo en RutaDoc deniegan CIUDADANO y ADMINISTRADOR sin permiso operativo', async () => {
    const app = construirApp(buildMockPool().pool);
    const jwtCiu = firmarTokenAcceso({ sub: USER_CIUDADANO, roles: ['CIUDADANO'] });
    const jwtAdmin = firmarTokenAcceso({ sub: USER_ADMIN, roles: ['ADMINISTRADOR'] });

    for (const path of [
      `/api/v1/expedientes/${EXP_ID}/declarar-conformidad`,
      `/api/v1/expedientes/${EXP_ID}/rechazar`,
      `/api/v1/expedientes/${EXP_ID}/archivar`,
    ]) {
      expect((await request(app).post(path).set('Authorization', `Bearer ${jwtCiu}`).send({})).status).toBe(403);
      expect((await request(app).post(path).set('Authorization', `Bearer ${jwtAdmin}`).send({})).status).toBe(403);
    }
  });

  it('certificadoEstudios rechaza evaluación académica si intenta ejecutarla ADMINISTRADOR', async () => {
    const client = { query: vi.fn() } as unknown as PoolClient;
    await expect(
      registrarVerificacionAcademicaEstudios(client, EXP_ID, USER_ADMIN, ['ADMINISTRADOR'], {
        registroEstudioId: null,
        resultado: 'FAVORABLE',
        observacionesAcademicas: 'Evaluación no autorizada para rol técnico.',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
