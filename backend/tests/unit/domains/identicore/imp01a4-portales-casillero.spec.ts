import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { crearRouterTramites, clasificarBandejaExpediente } from '../../../../src/domains/tramicore/tramites.controller.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_EXT = '11111111-1111-4111-8111-111111111111';
const USER_INT = '22222222-2222-4222-8222-222222222222';
const PERSONA_INT = '33333333-3333-4333-8333-333333333333';

function poolConM41(opts: {
  vinculos?: Array<{ tipo_vinculo: string; estado: string }>;
  membresia?: string;
} = {}) {
  const vinculos = opts.vinculos ?? [];
  const membresia = opts.membresia ?? (vinculos.some((v) => v.estado === 'ACTIVO') ? 'INTERNO_VALIDADO' : 'EXTERNO_PORTAL');
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
        return { rows: [{ id_usuario: USER_INT, activo: true }], rowCount: 1 };
      }
      if (sql.includes('AS tabla_vinculo')) {
        return { rows: [{ tabla_vinculo: 'sigd_auth.vinculo_institucional', col_membresia: true, col_persona: true }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu') && sql.includes('id_persona::text')) {
        return {
          rows: [{ id_usuario: USER_INT, id_persona: PERSONA_INT, activo: true, institucion_id: '018f9805-51aa-7000-8111-2b00c3f00001' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_auth.usuario_institucion')) {
        return { rows: [{ tipo_membresia: membresia, clasificado_en: null, motivo_clasificacion: null }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.institucion')) {
        return { rows: [{ institucion_id: '018f9805-51aa-7000-8111-2b00c3f00001' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_auth.vinculo_institucional')) {
        return {
          rows: vinculos.map((v, idx) => ({
            vinculo_id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
            id_persona: PERSONA_INT,
            institucion_id: '018f9805-51aa-7000-8111-2b00c3f00001',
            tipo_vinculo: v.tipo_vinculo,
            estado: v.estado,
            programa_codigo: 'DSI',
            codigo_matricula_o_modular: null,
            fecha_inicio: '2026-01-01T00:00:00Z',
            fecha_fin: null,
            fecha_cese: null,
            motivo_cese: null,
            validado_por: '99999999-9999-4999-8999-999999999999',
            validado_en: '2026-02-01T00:00:00Z',
            fuente_validacion: 'SECRETARIA_ACADEMICA',
            documento_sustento: 'Nómina',
            evidencia_verificada: true,
            evidencia_referencia: 'Constancia',
            evidencia_verificada_por: '99999999-9999-4999-8999-999999999999',
            evidencia_verificada_en: '2026-01-30T00:00:00Z',
            observaciones: null,
          })),
          rowCount: vinculos.length,
        };
      }
      if (sql.includes('SELECT COUNT(*)::text as total')) return { rows: [{ total: '0' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;
}

describe('IMP-01A.4 — Separación definitiva de portales, seguridad del casillero y trámites propios', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
  });

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    else process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
  });

  it('7 & 8: Externo registrado y manipulación de PERSONAL sin vínculo institucional reciben 403 en Casillero aun con flag desactivado', async () => {
    const pool = poolConM41({ vinculos: [], membresia: 'EXTERNO_PORTAL' });
    const app = express();
    app.use('/api/v1', crearRouterCasilla(pool));
    app.use(errorMiddleware);

    const tokenExterno = firmarTokenAcceso({ sub: USER_EXT, roles: ['CIUDADANO'], tv: 1 });
    const resExt = await request(app).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${tokenExterno}`);
    expect(resExt.status).toBe(403);
    expect(resExt.body.code ?? resExt.body.problemDetails?.code).toBe('CASILLA_SOLO_INTERNO_VALIDADO');

    const tokenPersonalSinVinculo = firmarTokenAcceso({ sub: USER_EXT, roles: ['PERSONAL'], ctx: USER_EXT, rol: 'PERSONAL', tv: 1 });
    const resPersonal = await request(app).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${tokenPersonalSinVinculo}`);
    expect(resPersonal.status).toBe(403);
    expect(resPersonal.body.code ?? resPersonal.body.problemDetails?.code).toBe('CASILLA_SOLO_INTERNO_VALIDADO');
  });

  it('9 & 10: Interno con vínculo ACTIVO accede al Casillero (200); vínculo PENDIENTE o CESADO es denegado (403)', async () => {
    const token = firmarTokenAcceso({ sub: USER_INT, roles: ['ESTUDIANTE'], tv: 1 });

    const appActivo = express();
    appActivo.use('/api/v1', crearRouterCasilla(poolConM41({ vinculos: [{ tipo_vinculo: 'ESTUDIANTE', estado: 'ACTIVO' }], membresia: 'INTERNO_VALIDADO' })));
    appActivo.use(errorMiddleware);
    const resOk = await request(appActivo).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
    expect(resOk.status).toBe(200);

    for (const estadoInvalido of ['PENDIENTE_VALIDACION', 'CESADO']) {
      const appNo = express();
      appNo.use('/api/v1', crearRouterCasilla(poolConM41({ vinculos: [{ tipo_vinculo: 'ESTUDIANTE', estado: estadoInvalido }], membresia: 'EXTERNO_PORTAL' })));
      appNo.use(errorMiddleware);
      const resNo = await request(appNo).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token}`);
      expect(resNo.status).toBe(403);
      expect(resNo.body.code ?? resNo.body.problemDetails?.code).toBe('CASILLA_SOLO_INTERNO_VALIDADO');
    }
  });

  it('2, 3 & 5: Mis Expedientes separa en proceso y finalizados (favorables y desfavorables), exige autenticación y excluye radicaciones públicas no vinculadas', async () => {
    expect(clasificarBandejaExpediente('EN_EVALUACION')).toEqual({ categoriaBandeja: 'EN_PROCESO', resultadoTipo: 'EN_TRAMITE' });
    expect(clasificarBandejaExpediente('ATENDIDO')).toEqual({ categoriaBandeja: 'FINALIZADO', resultadoTipo: 'SIN_CONFIRMAR' });
    expect(clasificarBandejaExpediente('ATENDIDO', 'APROBADO')).toEqual({ categoriaBandeja: 'FINALIZADO', resultadoTipo: 'FAVORABLE' });
    expect(clasificarBandejaExpediente('RECHAZADO')).toEqual({ categoriaBandeja: 'FINALIZADO', resultadoTipo: 'DESFAVORABLE' });
    expect(clasificarBandejaExpediente('IMPROCEDENTE')).toEqual({ categoriaBandeja: 'FINALIZADO', resultadoTipo: 'DESFAVORABLE' });

    const queries: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('AS permisos')) return { rows: [{ roles: ['CIUDADANO'], permisos: [] }], rowCount: 1 };
        if (sql.includes('FROM sigd_auth.cuenta_usuario cuenta')) {
          return {
            rows: [
              { id: 'e1', cut: 'EXP-2026-000101', estado: 'EN_EVALUACION', asunto: 'En curso', procedimiento: 'Certificado', fecha_radicacion: '2026-11-01T10:00:00Z' },
              { id: 'e2', cut: 'EXP-2026-000102', estado: 'ATENDIDO', decision_documentada: 'APROBADO', asunto: 'Aprobado', procedimiento: 'Constancia', fecha_radicacion: '2026-10-20T10:00:00Z' },
              { id: 'e3', cut: 'EXP-2026-000103', estado: 'RECHAZADO', asunto: 'Improcedente', procedimiento: 'Traslado', fecha_radicacion: '2026-10-15T10:00:00Z' },
            ],
            rowCount: 3,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use('/api/v1', crearRouterTramites(pool));
    app.use(errorMiddleware);

    // 5: Externo sin cuenta no dispone de bandeja personal (401)
    const resAnon = await request(app).get('/api/v1/tramites/mis-expedientes');
    expect(resAnon.status).toBe(401);

    // 2 & 3: Externo registrado consulta trámites en proceso y finalizados (incluyendo desfavorables)
    const tokenExt = firmarTokenAcceso({ sub: USER_EXT, roles: ['CIUDADANO'] });
    const res = await request(app).get('/api/v1/tramites/mis-expedientes').set('Authorization', `Bearer ${tokenExt}`);
    expect(res.status).toBe(200);
    expect(res.body.resumen).toEqual({ total: 3, enProceso: 1, finalizados: 2, favorables: 1, desfavorables: 1 });
    expect(res.body.items[2]).toMatchObject({ cut: 'EXP-2026-000103', categoriaBandeja: 'FINALIZADO', resultadoTipo: 'DESFAVORABLE' });

    const sqlHistorial = queries.find((q) => q.includes('FROM sigd_auth.cuenta_usuario cuenta')) ?? '';
    expect(sqlHistorial).toContain('LEFT JOIN sigd_tra.radicacion_publica');
    expect(sqlHistorial).toContain('rp.expediente_id IS NULL');
    expect(sqlHistorial).toContain("ar_tc.motivo_anulacion = 'TEST_CLEANUP'");
    expect(sqlHistorial).toContain("vec_clean.motivo_resolucion = 'LIMPIEZA_PRUEBAS_E2E'");
    expect(sqlHistorial).toContain("vec_ok2.estado = 'APROBADA'");
  });
});
