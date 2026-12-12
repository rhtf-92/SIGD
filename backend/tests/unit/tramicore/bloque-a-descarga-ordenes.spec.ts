import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contextMiddleware } from '../../../src/middleware/context-middleware.js';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';
import { firmarTokenAcceso } from '../../../src/core/auth/jwt.service.js';
import { crearRouterTramites } from '../../../src/domains/tramicore/tramites.controller.js';
import { crearRouterRadicacionPublica } from '../../../src/domains/tramicore/radicacionPublica.router.js';
import type { PublicSubmissionStore } from '../../../src/domains/tramicore/publicSubmission.store.js';

const UUIDS = {
  expTitular: '11111111-1111-4111-8111-111111111111',
  expOtro: '22222222-2222-4222-8222-222222222222',
  ordenTitular: '33333333-3333-4333-8333-333333333333',
  ordenCorrupta: '44444444-4444-4444-8444-444444444444',
  personaTitular: '55555555-5555-4555-8555-555555555555',
  personaOtro: '66666666-6666-4666-8666-666666666666',
  userTitular: '77777777-7777-4777-8777-777777777777',
  userOtro: '88888888-8888-4888-8888-888888888888',
  userOpSecAutorizado: '99999999-9999-4999-8999-999999999999',
  userOpMpNoAutorizado: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userDocenteNoAsignado: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  userDocenteAsignado: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  userTesorero: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  areaSec: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  areaMp: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  ctxSec: '12121212-1212-4121-8121-121212121212',
  ctxMp: '34343434-3434-4343-8343-343434343434',
  ctxRevocado: '56565656-5656-4565-8565-565656565656',
};

const CUT_TITULAR = 'EXP-2026-000239';
const CUT_OTRO = 'EXP-2026-000231';
const TOKEN_VALIDO = 'a'.repeat(64);
const TOKEN_OTRO_EXP = 'b'.repeat(64);
const TOKEN_VENCIDO = 'c'.repeat(64);
const TOKEN_REVOCADO = 'd'.repeat(64);
const SESION_PUBLICA = 'e'.repeat(64);

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

class MemStore implements PublicSubmissionStore {
  async leer() { return null; }
  async guardar() {}
  async consumir() { return null; }
  async cuota() { return true; }
}

function buildMockPool(): Pool {
  const ordenBase = {
    id: UUIDS.ordenTitular,
    codigo: 'OP-3ACB78B4-TEST',
    persona_id: UUIDS.personaTitular,
    ciudadano_id: UUIDS.userTitular,
    sesion_publica_hash: sha256(SESION_PUBLICA),
    documento_solicitante: '78945111',
    nombre_solicitante: 'SOLICITANTE TITULAR DEMO',
    procedimiento_codigo: 'SUZ26-006',
    procedimiento_nombre: 'Certificado de Inglés',
    cut: CUT_TITULAR,
    expediente_id: UUIDS.expTitular,
    exp_solicitante_id: UUIDS.personaTitular,
    importe: '100.00',
    moneda: 'PEN',
    concepto: 'Certificado de Inglés',
    creado_en: new Date('2026-11-20T12:00:00Z'),
    fecha_vencimiento_pago: new Date('2026-12-10T12:00:00Z'),
  };

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM sigd_tes.orden_pago o') && sql.includes('t.codigo procedimiento_codigo')) {
      const id = String(params[0] ?? '');
      if (id === UUIDS.ordenCorrupta) {
        return {
          rows: [{
            ...ordenBase,
            id: UUIDS.ordenCorrupta,
            persona_id: UUIDS.personaOtro,
            exp_solicitante_id: UUIDS.personaTitular,
          }],
        };
      }
      if (id === UUIDS.expTitular || id === UUIDS.ordenTitular || id === CUT_TITULAR) {
        return { rows: [ordenBase] };
      }
      if (id === UUIDS.expOtro) {
        return {
          rows: [{
            ...ordenBase,
            id: UUIDS.ordenTitular,
            expediente_id: UUIDS.expOtro,
            cut: CUT_OTRO,
            persona_id: UUIDS.personaOtro,
            exp_solicitante_id: UUIDS.personaOtro,
          }],
        };
      }
      return { rows: [] };
    }

    if (sql.includes("to_regclass('sigd_tra.token_seguimiento_publico')")) {
      return { rows: [{ existe: 'sigd_tra.token_seguimiento_publico' }] };
    }

    if (sql.includes('FROM sigd_tra.token_seguimiento_publico t')) {
      const cut = String(params[0] ?? '');
      if (cut === CUT_TITULAR) {
        return {
          rows: [
            {
              id_token: '90000000-0000-4000-8000-000000000001',
              expediente_id: UUIDS.expTitular,
              token_hash: sha256(TOKEN_VALIDO),
              expira_en: new Date(Date.now() + 86400_000),
              revocado: false,
              motivo_revocacion: null,
            },
            {
              id_token: '90000000-0000-4000-8000-000000000002',
              expediente_id: UUIDS.expTitular,
              token_hash: sha256(TOKEN_VENCIDO),
              expira_en: new Date(Date.now() - 86400_000),
              revocado: false,
              motivo_revocacion: null,
            },
            {
              id_token: '90000000-0000-4000-8000-000000000003',
              expediente_id: UUIDS.expTitular,
              token_hash: sha256(TOKEN_REVOCADO),
              expira_en: new Date(Date.now() + 86400_000),
              revocado: true,
              motivo_revocacion: 'REVOCADO_TEST',
            },
          ],
        };
      }
      if (cut === CUT_OTRO) {
        return {
          rows: [{
            id_token: '90000000-0000-4000-8000-000000000004',
            expediente_id: UUIDS.expOtro,
            token_hash: sha256(TOKEN_OTRO_EXP),
            expira_en: new Date(Date.now() + 86400_000),
            revocado: false,
            motivo_revocacion: null,
          }],
        };
      }
      return { rows: [] };
    }

    if (sql.includes('UPDATE sigd_tra.token_seguimiento_publico')) {
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM sigd_tra.radicacion_publica r')) {
      return { rows: [{ sesion_hash: sha256(SESION_PUBLICA) }] };
    }

    if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('LEFT JOIN sigd_org.usuario_rol ur')) {
      const idUsuario = String(params[0] ?? '');
      const ctx = params[1] ? String(params[1]) : null;
      if (ctx === UUIDS.ctxRevocado) {
        return { rows: [{ roles: [], permisos: [], unidad_organica_id: null }] };
      }
      if (idUsuario === UUIDS.userOpSecAutorizado) {
        return {
          rows: [{
            roles: ['COORDINADOR_AREA'],
            permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: UUIDS.areaSec,
          }],
        };
      }
      if (idUsuario === UUIDS.userOpMpNoAutorizado) {
        return {
          rows: [{
            roles: ['COORDINADOR_AREA'],
            permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: UUIDS.areaMp,
          }],
        };
      }
      if (idUsuario === UUIDS.userDocenteNoAsignado || idUsuario === UUIDS.userDocenteAsignado) {
        return {
          rows: [{
            roles: ['DOCENTE'],
            permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: UUIDS.areaSec,
          }],
        };
      }
      if (idUsuario === UUIDS.userTesorero) {
        return {
          rows: [{
            roles: ['TESORERO'],
            permisos: [{ codigo: 'TESORERIA_LEER', ambito: 'GLOBAL', areaId: null }],
            unidad_organica_id: null,
          }],
        };
      }
      if (idUsuario === UUIDS.userTitular || idUsuario === UUIDS.userOtro) {
        return { rows: [{ roles: ['CIUDADANO'], permisos: [], unidad_organica_id: null }] };
      }
      return { rows: [] };
    }

    if (sql.includes("r.codigo = 'TESORERO' AND p.codigo = 'TESORERIA_LEER'")) {
      const idUsuario = String(params[0] ?? '');
      const expId = params[2] ? String(params[2]) : null;
      if (idUsuario === UUIDS.userTesorero) return { rows: [{ autorizado: true }] };
      if (idUsuario === UUIDS.userOpSecAutorizado && expId === UUIDS.expTitular) return { rows: [{ autorizado: true }] };
      if (idUsuario === UUIDS.userOpMpNoAutorizado) return { rows: [{ autorizado: false }] };
      if (idUsuario === UUIDS.userDocenteAsignado && expId === UUIDS.expTitular) return { rows: [{ autorizado: true }] };
      if (idUsuario === UUIDS.userDocenteNoAsignado) return { rows: [{ autorizado: false }] };
      return { rows: [{ autorizado: false }] };
    }

    if (sql.includes('FROM sigd_tra.expediente e') && sql.includes('vinculacion_expediente_cuenta')) {
      const idUsuario = String(params[1] ?? '');
      const expId = params[2] ? String(params[2]) : null;
      return {
        rows: [{
          autorizado: idUsuario === UUIDS.userTitular && expId === UUIDS.expTitular,
        }],
      };
    }

    if (sql.includes('AS coincide')) {
      const idUsuario = String(params[0] ?? '');
      const ordenPersona = String(params[1] ?? '');
      return {
        rows: [{
          coincide: idUsuario === UUIDS.userTitular && ordenPersona === UUIDS.personaTitular,
        }],
      };
    }

    return { rows: [] };
  });

  return { query } as unknown as Pool;
}

describe('Bloque A · Protección estricta de rutas de descarga de Órdenes de Pago PDF', () => {
  beforeEach(() => {
    process.env.AUTH_JWT_SECRET = 'supersecretjwtforisolatede2etestingonly32chars!';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function buildApp() {
    const pool = buildMockPool();
    const app = express();
    app.use(express.json());
    app.use(contextMiddleware);
    app.use('/api/v1', crearRouterTramites(pool));
    app.use('/api/v1/tramites/publico', crearRouterRadicacionPublica(pool, new MemStore()));
    app.use(errorMiddleware);
    return app;
  }

  it('1. Rechaza (403) usuario sin autenticación ni token en las 3 rutas de orden PDF', async () => {
    const app = buildApp();
    expect((await request(app).get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/tramites/publico/expedientes/${UUIDS.expTitular}/orden-pago/pdf`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/tramites/ordenes/00000000-0000-4000-8000-000000000099/pdf`)).status).toBe(403);
  });

  it('2. Rechaza (403) cuando un usuario autenticado solicita UUID de otro solicitante', async () => {
    const app = buildApp();
    const jwtOtro = firmarTokenAcceso({ sub: UUIDS.userOtro, roles: ['CIUDADANO'], expiraSegundos: 600 });
    const r1 = await request(app)
      .get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`)
      .set('Authorization', `Bearer ${jwtOtro}`);
    const r2 = await request(app)
      .get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`)
      .set('Authorization', `Bearer ${jwtOtro}`);
    expect(r1.status).toBe(403);
    expect(r2.status).toBe(403);
  });

  it('3. Rechaza (403) token de seguimiento correspondiente a otro expediente', async () => {
    const app = buildApp();
    const res = await request(app)
      .get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`)
      .set('X-SIGD-Public-Tracking-Token', TOKEN_OTRO_EXP);
    expect(res.status).toBe(403);
  });

  it('4. Rechaza (403) token vencido y token revocado', async () => {
    const app = buildApp();
    const resVencido = await request(app)
      .get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf?token=${TOKEN_VENCIDO}`);
    const resRevocado = await request(app)
      .get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`)
      .set('X-SIGD-Public-Tracking-Token', TOKEN_REVOCADO);
    expect(resVencido.status).toBe(403);
    expect(resRevocado.status).toBe(403);
  });

  it('5. Permite (200 PDF) al titular legítimo y rechaza (403) si orden-solicitante no corresponden', async () => {
    const app = buildApp();
    const jwtTitular = firmarTokenAcceso({ sub: UUIDS.userTitular, roles: ['CIUDADANO'], expiraSegundos: 600 });
    const r1 = await request(app)
      .get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`)
      .set('Authorization', `Bearer ${jwtTitular}`);
    const r2 = await request(app)
      .get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`)
      .set('Authorization', `Bearer ${jwtTitular}`);
    expect(r1.status).toBe(200);
    expect(r1.headers['content-type']).toContain('application/pdf');
    expect(r2.status).toBe(200);
    expect(r2.headers['content-type']).toContain('application/pdf');

    const rCorrupto = await request(app)
      .get(`/api/v1/tramites/ordenes/${UUIDS.ordenCorrupta}/pdf`)
      .set('Authorization', `Bearer ${jwtTitular}`);
    expect(rCorrupto.status).toBe(403);
  });

  it('6. Permite (200 PDF) a solicitante anónimo con token válido o sesión de radicación válida', async () => {
    const app = buildApp();
    const rToken = await request(app)
      .get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf?token=${TOKEN_VALIDO}`);
    const rSesion = await request(app)
      .get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`)
      .set('X-SIGD-Public-Session', SESION_PUBLICA);
    expect(rToken.status).toBe(200);
    expect(rToken.headers['content-type']).toContain('application/pdf');
    expect(rSesion.status).toBe(200);
    expect(rSesion.headers['content-type']).toContain('application/pdf');
  });

  it('7. Permite (200 PDF) a operadores autorizados (Tesorero, Operador SEC actual y Docente evaluador asignado)', async () => {
    const app = buildApp();
    const jwtTes = firmarTokenAcceso({ sub: UUIDS.userTesorero, roles: ['TESORERO'], expiraSegundos: 600 });
    const jwtSec = firmarTokenAcceso({ sub: UUIDS.userOpSecAutorizado, roles: ['COORDINADOR_AREA'], ctx: UUIDS.ctxSec, expiraSegundos: 600 });
    const jwtDoc = firmarTokenAcceso({ sub: UUIDS.userDocenteAsignado, roles: ['DOCENTE'], expiraSegundos: 600 });

    expect((await request(app).get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`).set('Authorization', `Bearer ${jwtTes}`)).status).toBe(200);
    expect((await request(app).get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`).set('Authorization', `Bearer ${jwtSec}`)).status).toBe(200);
    expect((await request(app).get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`).set('Authorization', `Bearer ${jwtDoc}`)).status).toBe(200);
  });

  it('8. Rechaza (403) a operador de ámbito no autorizado, docente no asignado y contexto revocado/suplantado', async () => {
    const app = buildApp();
    const jwtMp = firmarTokenAcceso({ sub: UUIDS.userOpMpNoAutorizado, roles: ['COORDINADOR_AREA'], ctx: UUIDS.ctxMp, expiraSegundos: 600 });
    const jwtDocNo = firmarTokenAcceso({ sub: UUIDS.userDocenteNoAsignado, roles: ['DOCENTE'], expiraSegundos: 600 });
    const jwtRev = firmarTokenAcceso({ sub: UUIDS.userOpSecAutorizado, roles: ['COORDINADOR_AREA'], ctx: UUIDS.ctxRevocado, expiraSegundos: 600 });
    const jwtSpoof = firmarTokenAcceso({ sub: UUIDS.userOpMpNoAutorizado, roles: ['COORDINADOR_AREA'], ctx: UUIDS.ctxMp, expiraSegundos: 600 });

    expect((await request(app).get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`).set('Authorization', `Bearer ${jwtMp}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/tramites/ordenes/${UUIDS.ordenTitular}/pdf`).set('Authorization', `Bearer ${jwtDocNo}`)).status).toBe(403);
    expect((await request(app).get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`).set('Authorization', `Bearer ${jwtRev}`)).status).toBe(403);
    expect((await request(app)
      .get(`/api/v1/tramites/${UUIDS.expTitular}/orden-pago/pdf`)
      .set('Authorization', `Bearer ${jwtSpoof}`)
      .set('x-contexto-id', UUIDS.ctxSec)).status).toBe(403);
  });
});
