import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import {
  consolidarAutoridadesEfectivas,
  esDireccionGeneralEnEjercicio,
  validarYResolverContexto,
} from '../../../../src/core/auth/contexto.service.js';
import type { ContextoUsuario } from '../../../../src/core/auth/contexto.types.js';
import { obtenerAutorizacionCuenta } from '../../../../src/core/auth/auth.guard.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const DIR_USER = '00000000-0000-4000-8000-000000000020';
const ENC_USER = '00000000-0000-4000-8000-000000000021';
const SEC_USER = '00000000-0000-4000-8000-000000000022';
const EXP_ID = '00000000-0000-4000-8000-000000000099';
const ASIG_DIR_GLOBAL = '1c23b133-59ff-42e2-8fbb-5d1a7b3e7d02';
const ASIG_DIR_DG = '5e390f80-e5c4-4679-8f77-b2a215a2b016';
const ASIG_DOCENTE = '66666666-6666-4666-8666-666666666666';
const AREA_DG = '05f2ee8f-c90f-4239-898c-3ac113afc424';

function mkCtx(partial: Partial<ContextoUsuario> & Pick<ContextoUsuario, 'idAsignacion' | 'codigo'>): ContextoUsuario {
  return {
    tipo: 'ROL',
    nombre: partial.codigo,
    areaId: null,
    areaCodigo: null,
    areaNombre: null,
    permisos: [],
    vigenteDesde: '2026-01-01T00:00:00Z',
    vigenteHasta: null,
    activo: true,
    ...partial,
  };
}

describe('Cierre 01A.3 — Dirección General (A1), Contextos (A2) y Seguridad Pendiente (A3)', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
  });

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    else process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
  });

  it('A1: consolidarAutoridadesEfectivas colapsa DIRECTOR Global + DIRECTOR DG en una sola autoridad canónica', () => {
    const lista: ContextoUsuario[] = [
      mkCtx({ idAsignacion: ASIG_DIR_GLOBAL, codigo: 'DIRECTOR', nombre: 'Director', areaId: null, areaCodigo: null, areaNombre: null }),
      mkCtx({ idAsignacion: ASIG_DIR_DG, codigo: 'DIRECTOR', nombre: 'Director', areaId: AREA_DG, areaCodigo: 'DG', areaNombre: 'Dirección General' }),
    ];

    const consolidados = consolidarAutoridadesEfectivas(lista);
    expect(consolidados).toHaveLength(1);
    expect(consolidados[0].idAsignacion).toBe(ASIG_DIR_GLOBAL);
    expect(consolidados[0].areaId).toBeNull();
  });

  it('A2: consolidarAutoridadesEfectivas conserva autoridades genuinamente distintas (ej. DIRECTOR + DOCENTE)', () => {
    const lista: ContextoUsuario[] = [
      mkCtx({ idAsignacion: ASIG_DIR_GLOBAL, codigo: 'DIRECTOR', areaId: null }),
      mkCtx({ idAsignacion: ASIG_DIR_DG, codigo: 'DIRECTOR', areaId: AREA_DG, areaCodigo: 'DG', areaNombre: 'Dirección General' }),
      mkCtx({ idAsignacion: ASIG_DOCENTE, codigo: 'DOCENTE', areaId: '11111111-1111-4111-8111-111111111111', areaCodigo: 'DSI', areaNombre: 'DSI' }),
    ];

    const consolidados = consolidarAutoridadesEfectivas(lista);
    expect(consolidados).toHaveLength(2);
    expect(consolidados.map((c) => c.codigo)).toEqual(['DIRECTOR', 'DOCENTE']);
  });

  it('A1: rechaza activar contexto PERSONAL e invalida JWT PERSONAL previo para Director General titular', async () => {
    const poolDirector = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: DIR_USER, activo: true, token_version: 1 }], rowCount: 1 };
        }
        if (sql.includes("r.codigo = 'DIRECTOR'")) {
          return { rows: [{ ejerce: true }], rowCount: 1 };
        }
        return { rows: [{ ejerce: false }], rowCount: 1 };
      }),
    } as unknown as Pool;

    await expect(validarYResolverContexto(poolDirector, DIR_USER, DIR_USER)).rejects.toMatchObject({
      status: 403,
      code: 'CONTEXTO_PERSONAL_PROHIBIDO_DIRECCION',
    });

    const authPrevio = await obtenerAutorizacionCuenta(poolDirector, DIR_USER, DIR_USER, null, 1);
    expect(authPrevio).toBeNull();
  });

  it('A1: aplica exactamente la misma restricción PERSONAL a quien ejerce encargatura vigente de Dirección General', async () => {
    const poolEncargatura = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: ENC_USER, activo: true, token_version: 2 }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_org.encargatura_despacho')) {
          return { rows: [{ ejerce: true }], rowCount: 1 };
        }
        return { rows: [{ ejerce: false }], rowCount: 1 };
      }),
    } as unknown as Pool;

    expect(await esDireccionGeneralEnEjercicio(poolEncargatura, ENC_USER)).toBe(true);
    await expect(validarYResolverContexto(poolEncargatura, ENC_USER, ENC_USER)).rejects.toMatchObject({
      status: 403,
      code: 'CONTEXTO_PERSONAL_PROHIBIDO_DIRECCION',
    });
    expect(await obtenerAutorizacionCuenta(poolEncargatura, ENC_USER, ENC_USER, null, 2)).toBeNull();
  });

  it('A2: usuario no Director mantiene contexto PERSONAL legítimo sin bloqueo', async () => {
    const poolSec = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: SEC_USER, activo: true, token_version: 1 }], rowCount: 1 };
        }
        return { rows: [{ ejerce: false }], rowCount: 1 };
      }),
    } as unknown as Pool;

    const ctx = await validarYResolverContexto(poolSec, SEC_USER, SEC_USER);
    expect(ctx.tipo).toBe('PERSONAL');
    expect(ctx.codigo).toBe('PERSONAL');

    const auth = await obtenerAutorizacionCuenta(poolSec, SEC_USER, SEC_USER, null, 1);
    expect(auth?.roles).toEqual(['PERSONAL']);
  });

  it('A1 + A3: Casilla rechaza JWT PERSONAL forjado de Director General incluso con ctx === sub', async () => {
    const tokenForjadoPersonalDG = firmarTokenAcceso({
      sub: DIR_USER,
      roles: ['PERSONAL'],
      ctx: DIR_USER,
      rol: 'PERSONAL',
      tv: 1,
    });
    const poolDir = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
          return { rows: [{ id_usuario: DIR_USER, activo: true, token_version: 1 }], rowCount: 1 };
        }
        if (sql.includes("r.codigo = 'DIRECTOR'")) {
          return { rows: [{ ejerce: true }], rowCount: 1 };
        }
        return { rows: [{ ejerce: false }], rowCount: 1 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use('/api/v1', crearRouterCasilla(poolDir));
    app.use(errorMiddleware);

    const res = await request(app)
      .get('/api/v1/casilla/notificaciones')
      .set('Authorization', `Bearer ${tokenForjadoPersonalDG}`);
    expect(res.status).toBe(403);
  });

  it('A3: bloquea autoevaluación, autoaprobación y autofirma por identidad de persona natural (id_persona / id_documento)', async () => {
    const poolMismoDni = {
      query: vi.fn(async () => ({
        rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: true }],
        rowCount: 1,
      })),
    } as unknown as Pool;

    for (const accion of ['evaluar', 'aprobar', 'firmar digitalmente']) {
      await expect(
        exigirNoAutoActuacionSobreExpedientePropio(poolMismoDni, SEC_USER, EXP_ID, accion),
      ).rejects.toMatchObject({
        status: 403,
        code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
      });
    }
  });
});
