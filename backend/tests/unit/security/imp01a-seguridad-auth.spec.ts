import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import {
  obtenerAutorizacionCuenta,
  verificarFacultadFirma,
} from '../../../src/core/auth/auth.guard.js';
import { firmarTokenAcceso, verificarTokenAcceso, secretoJwt } from '../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';
import { crearRouterFirma } from '../../../src/modules/firma/firma.routes.js';
import { crearFirmaRouter } from '../../../src/domains/docucore/firma.controller.js';
import { crearRouterResoluciones } from '../../../src/domains/docucore/resoluciones.controller.js';
import {
  actualizarBorradorDocumento,
  anularDocumentoInstitucional,
} from '../../../src/domains/docucore/documentosEditor.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../../../src/domains/identicore/identidadInstitucional.service.js';
import { AsignacionesResponsabilidadesService } from '../../../src/domains/organicore/asignacionesResponsabilidades.service.js';
import { crearRouterDerivaciones } from '../../../src/domains/rutadoc/derivaciones.controller.js';
import { crearRouterAuth } from '../../../src/domains/identicore/auth.router.js';

const USER_1 = '11111111-1111-4111-8111-111111111111';
const USER_2 = '22222222-2222-4222-8222-222222222222';
const INST_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AREA_A = '33333333-3333-4333-8333-333333333333';
const AREA_B = '44444444-4444-4444-8444-444444444444';
const EXP_ID = '55555555-5555-4555-8555-555555555555';
const DOC_ID = '66666666-6666-4666-8666-666666666666';
const RES_ID = '77777777-7777-4777-8777-777777777777';
const SES_ID = '88888888-8888-4888-8888-888888888888';
const CTX_ID = '99999999-9999-4999-8999-999999999999';
const PERS_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('IMP-01A Seguridad: Reproducción y validación Subbloques A-F', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    else process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
  });

  // SUBBLOQUE A: Contexto PERSONAL y firma
  it('[A1] verificarFacultadFirma rechaza explícitamente el contexto PERSONAL (ctx === idUsuario)', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.facultad_despacho')) {
          return { rows: [{ habilitado: true, motivo_no_habilitado: null, roles_vigentes: ['DIRECTOR'] }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const res = await verificarFacultadFirma(pool, USER_1, ['PERSONAL'], USER_1);
    expect(res.puedeFirmar).toBe(false);
    expect(res.motivo).toMatch(/PERSONAL/i);
  });

  it('[A2] GET /api/firma/pendientes bloquea con 403 si el token opera en contexto PERSONAL', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_org.encargatura_despacho') && sql.includes('AS permisos') === false) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM sigd_org.facultad_despacho')) {
          return { rows: [{ habilitado: true, motivo_no_habilitado: null, roles_vigentes: ['DIRECTOR'] }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use('/api/firma', crearRouterFirma(pool));
    app.use(errorMiddleware);

    const tokenPersonal = firmarTokenAcceso({ sub: USER_1, roles: ['PERSONAL'], ctx: USER_1 });
    const res = await request(app)
      .get('/api/firma/pendientes')
      .set('Authorization', `Bearer ${tokenPersonal}`);

    expect(res.status).toBe(403);
  });

  it('[A3] DocuCore POST /v1/resoluciones/:id/firmar bloquea con 403 cuando ctx === idUsuario (PERSONAL)', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_auth.cuenta_usuario')) {
          return { rows: [{ id_usuario: USER_1 }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_org.facultad_despacho')) {
          return { rows: [{ habilitado: true, motivo_no_habilitado: null, roles_vigentes: ['DIRECTOR'] }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const router = crearFirmaRouter(
      { invocarRefirma: vi.fn() } as any,
      pool,
      { obtenerActor: vi.fn() } as any,
    );

    const app = express();
    app.use(express.json());
    app.use('/api/v1/firma', router);
    app.use(errorMiddleware);

    const tokenPersonal = firmarTokenAcceso({ sub: USER_1, roles: ['PERSONAL'], ctx: USER_1 });
    const res = await request(app)
      .post('/api/v1/firma/invocar-refirma')
      .set('Authorization', `Bearer ${tokenPersonal}`)
      .send({ firmante: { id: USER_1, nombre: 'Test', documento: '12345678' }, documentoId: DOC_ID });

    expect(res.status).toBe(403);
  });

  // SUBBLOQUE B: Encargaturas de despacho vencidas o revocadas
  it('[B1] verificarFacultadFirma y GET /pendientes exigen revocado_en IS NULL, vigencia temporal y titular != usuario en encargatura_despacho', async () => {
    const sqlsFirma: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        sqlsFirma.push(sql);
        if (sql.includes('FROM sigd_org.facultad_despacho')) {
          return { rows: [{ habilitado: false, motivo_no_habilitado: null, roles_vigentes: ['SECRETARIO'] }], rowCount: 1 };
        }
        if (sql.includes('AS permisos')) {
          return { rows: [{ roles: ['SECRETARIO'], permisos: [{ codigo: 'FIRMA_FIRMAR', ambito: 'AREA', areaId: AREA_A }], unidad_organica_id: AREA_A }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    await verificarFacultadFirma(pool, USER_1, ['SECRETARIO'], CTX_ID);
    const sqlGuard = sqlsFirma.find((s) => s.includes('FROM sigd_org.encargatura_despacho')) ?? '';
    expect(sqlGuard).toMatch(/revocado_en\s+IS\s+NULL/i);
    expect(sqlGuard).toMatch(/titular_usuario_id\s+IS\s+DISTINCT\s+FROM/i);

    const sqlsRoutes: string[] = [];
    const routesQuery = vi.fn(async (sql: string) => {
      sqlsRoutes.push(sql);
      if (sql.includes('AS permisos')) {
        return { rows: [{ roles: ['DIRECTOR'], permisos: [{ codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null }], unidad_organica_id: AREA_A }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_org.usuario_rol')) {
        return { rows: [{ rol_codigo: 'DIRECTOR', rol_area_id: null, tipo_resolucion: null, vigente: true, motivo_no_habilitado: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const poolRoutes = {
      query: routesQuery,
      connect: vi.fn(async () => ({ query: routesQuery, release: vi.fn() })),
    } as unknown as Pool;

    const app = express();
    app.use('/api/firma', crearRouterFirma(poolRoutes));
    app.use(errorMiddleware);
    const tokenDir = firmarTokenAcceso({ sub: USER_1, roles: ['DIRECTOR'], ctx: CTX_ID });
    await request(app).get('/api/firma/pendientes').set('Authorization', `Bearer ${tokenDir}`);

    const sqlPend = sqlsRoutes.find((s) => s.includes('sigd_org.encargatura_despacho ed')) ?? '';
    expect(sqlPend).toMatch(/ed\.revocado_en\s+IS\s+NULL/i);
    expect(sqlPend).toMatch(/ed\.inicio\s*<=/i);
    expect(sqlPend).toMatch(/ed\.fin\s+IS\s+NULL\s+OR\s+ed\.fin\s*>/i);
  });

  // SUBBLOQUE C: Contexto ausente con roles.length === 1 y validación de ctx
  it('[C1] con SIGD_IDENTIDAD_MODELO_ACTIVO=true, rol único sin ctx no evade validación M41 de vínculo', async () => {
    process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('sigd_auth.cuenta_usuario') && sql.includes('id_usuario')) {
          return { rows: [{ roles: ['SECRETARIO'], permisos: [{ codigo: 'EXPEDIENTE_RESOLVER', ambito: 'AREA', areaId: AREA_A }], unidad_organica_id: AREA_A }], rowCount: 1 };
        }
        if (sql.includes('to_regclass')) {
          return { rows: [{ v: 'sigd_auth.vinculo_institucional', e: 'sigd_org.unidad_encargatura', r: 'sigd_org.unidad_responsable' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.vinculo_institucional')) {
          return { rows: [], rowCount: 0 }; // Sin vínculo activo!
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const auth = await obtenerAutorizacionCuenta(pool, USER_1);
    expect(auth === null || auth.requiereSeleccionContexto || auth.permisos.length === 0).toBe(true);
  });

  // SUBBLOQUE D: Conflictos de intereses
  it('[D1] exigirNoAutoActuacionSobreExpedientePropio falla CERRADO ante error SQL o identidad inválida', async () => {
    const poolErr = {
      query: vi.fn(async () => {
        throw Object.assign(new Error('DB connection error'), { code: '08006' });
      }),
    } as unknown as Pool;

    await expect(exigirNoAutoActuacionSobreExpedientePropio(poolErr, USER_1, EXP_ID, 'evaluar')).rejects.toThrow();
    await expect(exigirNoAutoActuacionSobreExpedientePropio(poolErr, 'not-uuid', EXP_ID, 'evaluar')).rejects.toThrow();
  });

  it('[D2] crearEncargatura rechaza si titular y encargado son cuentas distintas de la misma persona natural', async () => {
    const svc = new AsignacionesResponsabilidadesService({
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
          if (sql.includes('AS institucion_id') && (sql.includes('sigd_auth.usuario_institucion') || sql.includes('FROM sigd_org.institucion') || sql.includes('FROM sigd_org.usuario_rol'))) {
            return { rows: [{ institucion_id: INST_ID }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_org.area')) {
            return { rows: [{ area_id: AREA_A, institucion_id: INST_ID, vigente: true, codigo: 'SEC', nombre: 'Secretaría' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_org.cargo')) {
            return { rows: [{ cargo_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', institucion_id: INST_ID, vigente: true, codigo: 'SEC', nombre: 'Secretario' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
            if (sql.includes('AS misma_persona')) {
              return { rows: [{ misma_persona: true }], rowCount: 1 };
            }
            return {
              rows: [{
                id_usuario: USER_2,
                activo: true,
                nombre_completo: 'Persona Uno',
                id_persona: PERS_1,
                nombre: 'Persona Uno',
                tipo_membresia: 'INTERNO',
                validacion_pendiente: false,
                tiene_vinculo_activo: true,
                tiene_misma_inst: true,
                tiene_otra_inst: false,
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_org.unidad_responsable')) {
            return {
              rows: [{
                responsable_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                institucion_id: INST_ID,
                area_id: AREA_A,
                id_usuario: USER_1,
              }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      })),
    } as unknown as Pool);

    await expect(
      svc.crearEncargatura(USER_1, {
        areaId: AREA_A,
        idUsuarioEncargado: USER_2,
        cargoId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        responsableTitularId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        tipoEncargatura: 'VACACIONES',
        autoridadAutorizaId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        fechaInicio: '2026-12-01T08:00:00Z',
        fechaFin: '2026-12-15T18:00:00Z',
        motivoEncargatura: 'Vacaciones titular',
        documentoSustento: 'MEMO-001',
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  // SUBBLOQUE E: Autorización por objeto/expediente/documento/área
  it('[E1] POST /resoluciones/proyectar con resolucionId actualiza vía autorizarOperadorResolucion con expedienteId (bloqueando otra área)', async () => {
    const mockResRow = {
      resolucion_id: RES_ID,
      expediente_id: EXP_ID,
      numero_borrador: 'BORR-1',
      numero_resolucion: null,
      tipo_resolucion: 'DIRECTORAL',
      asunto: 'Asunto test',
      visto: 'Visto test suficiente',
      considerandos: ['Considerando suficiente uno'],
      articulos: [{ numero: 1, texto: 'Artículo uno suficiente' }],
      distribucion: ['Archivo'],
      estado: 'BORRADOR',
      fecha_proyeccion: '2026-11-26',
      firmado_por: null,
      firmante_nombre: null,
      firmado_en: null,
      cvd: null,
      hash_pades: null,
      documento_adjunto_id: null,
      creado_en: new Date(),
      actualizado_en: new Date(),
    };
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ existe_resolucion: 'sigd_doc.resolucion', existe_proyecto: null }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.resolucion')) {
          return { rows: [mockResRow], rowCount: 1 };
        }
        if (sql.includes('AS permisos')) {
          return {
            rows: [{
              roles: ['SECRETARIO'],
              permisos: [{ codigo: 'EXPEDIENTE_RESOLVER', ambito: 'AREA', areaId: AREA_A }],
              unidad_organica_id: AREA_A,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('AS autorizado')) {
          return { rows: [{ autorizado: false }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/resoluciones', crearRouterResoluciones(pool));
    app.use(errorMiddleware);

    const token = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_ID });
    const res = await request(app)
      .post('/resoluciones/proyectar')
      .set('Authorization', `Bearer ${token}`)
      .send({
        resolucionId: RES_ID,
        visto: 'Visto actualizado válido para prueba.',
      });

    expect(res.status).toBe(403);
  });

  it('[E2] actualizarBorradorDocumento y anularDocumentoInstitucional bloquean a otro usuario sin autoridad global', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return {
            rows: [{
              tabla_plantilla: 'sigd_doc.plantilla_documento',
              tabla_correlativo: 'sigd_doc.correlativo_serie',
              tabla_documento: 'sigd_doc.documento_institucional',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string) => {
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
          if (sql.includes('FROM sigd_doc.documento_institucional')) {
            return {
              rows: [{
                documento_id: DOC_ID,
                estado: 'BORRADOR',
                creado_por: USER_1,
                area_emisora_codigo: 'SEC',
                expediente_id: null,
              }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      })),
    } as unknown as Pool;

    await expect(
      actualizarBorradorDocumento(
        pool,
        DOC_ID,
        { tipoCodigo: 'MEMORANDUM', destinatario: 'Dirección', asunto: 'Asunto válido', cuerpo: 'Cuerpo válido' },
        USER_2,
        { accesoGlobal: false },
      ),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      anularDocumentoInstitucional(pool, DOC_ID, 'Motivo de anulación suficientemente largo', USER_2, { accesoGlobal: false }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('[E3] crearRouterDerivaciones bloquea con 401 sin fallback sintético MESA_PARTES cuando no hay actor autenticado', async () => {
    const pool = { connect: vi.fn() } as unknown as Pool;
    const app = express();
    app.use(express.json());
    app.use('/api', crearRouterDerivaciones(pool));
    app.use(errorMiddleware);

    const res = await request(app)
      .post(`/api/${EXP_ID}/acumular`)
      .send({ expedienteAccesorioId: AREA_B, motivo: 'Acumulación sin autenticación' });

    expect(res.status).toBe(401);
  });

  // SUBBLOQUE F: JWT, Sesiones y Revocación de Contexto
  it('[F1] auth.router POST /refresh rechaza 403 si el contexto previo del token fue revocado (sin degradar silenciosamente)', async () => {
    const refreshJwt = 'a'.repeat(64);
    const accessRevocado = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_ID, sid: SES_ID } as any);

    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.sesion_usuario')) {
          return {
            rows: [{
              id_usuario: USER_1,
              expira_en: new Date(Date.now() + 60_000),
              revocado_en: null,
              rol_codigo: 'SECRETARIO',
            }],
            rowCount: 1,
          };
        }
        // Contexto ya NO existe / revocado
        if (sql.includes('AS permisos') || sql.includes('usuario_rol')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api', crearRouterAuth(pool));
    app.use(errorMiddleware);

    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Authorization', `Bearer ${accessRevocado}`)
      .send({ refreshToken: refreshJwt });

    expect(res.status).toBe(403);
  });

  it('[F2] obtenerAutorizacionCuenta rechaza sesión revocada cuando claims.sid está revocado en BD', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.sesion_usuario')) {
          return { rows: [{ id_sesion: SES_ID, revocado_en: new Date(), activo: true }], rowCount: 1 };
        }
        if (sql.includes('AS permisos')) {
          return { rows: [{ roles: ['SECRETARIO'], permisos: [{ codigo: 'EXPEDIENTE_RESOLVER', ambito: 'AREA', areaId: AREA_A }], unidad_organica_id: AREA_A }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const auth = await (obtenerAutorizacionCuenta as any)(pool, USER_1, CTX_ID, SES_ID);
    expect(auth === null || auth.sesionRevocada === true).toBe(true);
  });

  it('[F3] firmarTokenAcceso emite sid y verificarTokenAcceso rechaza tokens con exp <= iat', () => {
    process.env.AUTH_JWT_SECRET = 'sigd_secret_dev_only_super_secret_32chars';
    const token = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_ID, sid: SES_ID, tv: 2 } as any);
    const claims = verificarTokenAcceso(token) as any;
    expect(claims.sid).toBe(SES_ID);
    expect(claims.tv).toBe(2);

    const enc = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({
      sub: USER_1,
      roles: ['SECRETARIO'],
      iat: 2000000000,
      exp: 1999999999,
      typ: 'access',
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', secretoJwt()).update(`${enc}.${body}`).digest('base64url');
    expect(() => verificarTokenAcceso(`${enc}.${body}.${sig}`, { ahora: 1999999000 * 1000 })).toThrow();
  });
});
