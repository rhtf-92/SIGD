import request from 'supertest';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';

const USER_ADMIN = '11111111-1111-4111-8111-111111111111';
const USER_CIUDADANO = '22222222-2222-4222-8222-222222222222';
const USER_MP = '33333333-3333-4333-8333-333333333333';
const CTX_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CTX_MP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const RUTAS_ADMIN_SOLO_LECTURA = [
  '/api/v1/admin/organigrama',
  '/api/v1/admin/organigrama/arbol',
  '/api/v1/admin/tablas-maestras',
  '/api/v1/admin/calendario-laboral',
  '/api/v1/admin/calendario/feriados',
  '/api/v1/admin/tupa/versiones',
  '/api/v1/admin/tupa/versiones/TUPA-2026-V1/tramites',
  '/api/v1/admin/tupa/auditoria',
  '/api/v1/admin/maestras/sede',
  '/api/v1/admin/maestras/tipo-documento',
] as const;

function crearMockPool(): Pool {
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const first = String(params[0] ?? '');

    if (sql.includes('SELECT EXISTS') && sql.includes('AS autorizado')) {
      return { rows: [{ autorizado: first === USER_ADMIN }], rowCount: 1 };
    }

    if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('LEFT JOIN sigd_org.usuario_rol ur')) {
      const ctx = params[1] ? String(params[1]) : null;
      if (ctx === '99999999-9999-4999-8999-999999999999') {
        return { rows: [{ contexto_revocado: true, roles: [], permisos: [] }], rowCount: 1 };
      }
      if (first === USER_ADMIN) {
        return {
          rows: [{
            id_usuario: USER_ADMIN,
            roles: ['ADMINISTRADOR'],
            permisos: [{ codigo: 'ADMIN_USUARIOS', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: null,
          }],
          rowCount: 1,
        };
      }
      if (first === USER_MP) {
        return {
          rows: [{
            id_usuario: USER_MP,
            roles: ['MESA_PARTES'],
            permisos: [
              { codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: 'area-mp' },
              { codigo: 'EXPEDIENTE_DERIVAR', ambito: 'AREA', areaId: 'area-mp' },
            ],
            unidad_organica_id: 'area-mp',
          }],
          rowCount: 1,
        };
      }
      return {
        rows: [{
          id_usuario: USER_CIUDADANO,
          roles: ['CIUDADANO'],
          permisos: [],
          unidad_organica_id: null,
        }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_auth.usuario_institucion')) {
      return first === USER_ADMIN || first === USER_MP
        ? { rows: [{ institucion_id: '018f9805-51aa-7000-8111-2b00c3f00001' }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (sql.includes('FROM sigd_org.area') && sql.includes('area_padre_id')) {
      return {
        rows: [{
          id: '44444444-4444-4444-8444-444444444444',
          sigla: 'SEC',
          codigo: 'SEC',
          nombre: 'Secretaría Académica',
          padre_id: null,
          path: '01.02',
          nivel: 2,
          vigente: true,
          estado: true,
          institucion_id: '018f9805-51aa-7000-8111-2b00c3f00001',
        }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_doc.tipo_documento')) {
      return {
        rows: [{
          tipo_documental_id: '55555555-5555-4555-8555-555555555555',
          codigo: 'FUT',
          nombre: 'Formulario Único de Trámite',
          vigente: true,
        }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM sigd_doc.expediente')) {
      return { rows: [{ total: '10', vigentes: '10', historicos: '5', huerfanos: '0' }], rowCount: 1 };
    }
    if (sql.includes('FROM sigd_tra.expediente')) {
      return { rows: [{ total: '10' }], rowCount: 1 };
    }
    if (sql.includes('information_schema.tables')) {
      return { rows: [{ existe: false }], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  });

  return {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
  } as unknown as Pool;
}

describe('Bloque C · Protección integral de endpoints /api/v1/admin/*', () => {
  beforeEach(() => {
    process.env.AUTH_JWT_SECRET = 'supersecretjwtforisolatedtestingonly32chars!';
  });

  it('rechaza con 401 todas las rutas /api/v1/admin/* sin autenticación', async () => {
    const app = construirApp(crearMockPool());
    for (const ruta of RUTAS_ADMIN_SOLO_LECTURA) {
      const res = await request(app).get(ruta);
      expect(res.status, `Ruta ${ruta} sin token`).toBe(401);
    }
  });

  it('rechaza con 403 a CIUDADANO y MESA_PARTES sin permiso administrativo', async () => {
    const app = construirApp(crearMockPool());
    const jwtCiudadano = firmarTokenAcceso({ sub: USER_CIUDADANO, roles: ['CIUDADANO'] });
    const jwtMp = firmarTokenAcceso({ sub: USER_MP, roles: ['MESA_PARTES'], ctx: CTX_MP });

    for (const ruta of RUTAS_ADMIN_SOLO_LECTURA) {
      expect((await request(app).get(ruta).set('Authorization', `Bearer ${jwtCiudadano}`)).status, `Ciudadano en ${ruta}`).toBe(403);
      expect((await request(app).get(ruta).set('Authorization', `Bearer ${jwtMp}`)).status, `MP en ${ruta}`).toBe(403);
    }
  });

  it('rechaza con 403 si x-contexto-id no coincide o el contexto fue revocado', async () => {
    const app = construirApp(crearMockPool());
    const jwtAdmin = firmarTokenAcceso({ sub: USER_ADMIN, roles: ['ADMINISTRADOR'], ctx: CTX_ADMIN });
    const jwtRevocado = firmarTokenAcceso({
      sub: USER_ADMIN,
      roles: ['ADMINISTRADOR'],
      ctx: '99999999-9999-4999-8999-999999999999',
    });

    for (const ruta of ['/api/v1/admin/organigrama', '/api/v1/admin/tupa/versiones', '/api/v1/admin/tupa/auditoria']) {
      expect(
        (await request(app).get(ruta).set('Authorization', `Bearer ${jwtAdmin}`).set('x-contexto-id', CTX_MP)).status,
        `Mismatch en ${ruta}`,
      ).toBe(403);
      expect(
        (await request(app).get(ruta).set('Authorization', `Bearer ${jwtRevocado}`)).status,
        `Revocado en ${ruta}`,
      ).toBe(403);
    }
  });

  it('permite acceso (200) a ADMINISTRADOR vigente en las rutas administrativas protegidas', async () => {
    const app = construirApp(crearMockPool());
    const jwtAdmin = firmarTokenAcceso({ sub: USER_ADMIN, roles: ['ADMINISTRADOR'], ctx: CTX_ADMIN });

    for (const ruta of RUTAS_ADMIN_SOLO_LECTURA) {
      const res = await request(app).get(ruta).set('Authorization', `Bearer ${jwtAdmin}`);
      expect(res.status, `Admin autorizado en ${ruta}`).toBe(200);
    }
    const resMaestras = await request(app).get('/api/v1/admin/tablas-maestras').set('Authorization', `Bearer ${jwtAdmin}`);
    expect(resMaestras.headers['cache-control']).toBe('private, no-store');
  });

  it('separa catálogos públicos mínimos (/api/v1/catalogo/*) y áreas operativas (/api/v1/expedientes/areas-destino)', async () => {
    const app = construirApp(crearMockPool());

    const sedes = await request(app).get('/api/v1/catalogo/sedes');
    expect(sedes.status).toBe(200);
    expect(sedes.body.sedes).toHaveLength(2);

    const tiposDoc = await request(app).get('/api/v1/catalogo/tipos-documento');
    expect(tiposDoc.status).toBe(200);
    expect(tiposDoc.body[0].codigo).toBe('FUT');

    // Áreas operativas para derivación: rechaza anónimo (401) y ciudadano (403), permite operador MP (200)
    expect((await request(app).get('/api/v1/expedientes/areas-destino')).status).toBe(401);
    const jwtCiu = firmarTokenAcceso({ sub: USER_CIUDADANO, roles: ['CIUDADANO'] });
    expect((await request(app).get('/api/v1/expedientes/areas-destino').set('Authorization', `Bearer ${jwtCiu}`)).status).toBe(403);
    const jwtMp = firmarTokenAcceso({ sub: USER_MP, roles: ['MESA_PARTES'], ctx: CTX_MP });
    const resAreas = await request(app).get('/api/v1/expedientes/areas-destino').set('Authorization', `Bearer ${jwtMp}`);
    expect(resAreas.status).toBe(200);
    expect(resAreas.body[0].sigla).toBe('SEC');
  });
});
