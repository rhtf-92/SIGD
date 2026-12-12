import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';
import { firmarTokenAcceso } from '../../../src/core/auth/jwt.service.js';
import {
  obtenerAutorizacionCuenta,
  verificarFacultadFirma,
} from '../../../src/core/auth/auth.guard.js';
import { evaluarAlcanceEfectivoMotor } from '../../../src/domains/organicore/matrizFacultades.service.js';
import { crearRouterDocuCore } from '../../../src/domains/docucore/docucore.router.js';
import {
  actualizarBorradorDocumento,
  anularDocumentoInstitucional,
  crearBorradorDocumento,
  reservarCorrelativoParaEmision,
} from '../../../src/domains/docucore/documentosEditor.service.js';
import { crearRouterResoluciones } from '../../../src/domains/docucore/resoluciones.controller.js';
import { crearFirmaRouter } from '../../../src/domains/docucore/firma.controller.js';
import { crearRouterFirma } from '../../../src/modules/firma/firma.routes.js';
import { OrganigramaService } from '../../../src/domains/organicore/organigrama.service.js';
import { crearRouterRutaDoc } from '../../../src/domains/rutadoc/rutadoc.router.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../../../src/domains/identicore/identidadInstitucional.service.js';
import { crearUsuariosAdminRouter } from '../../../src/domains/organicore/usuariosAdmin.routes.js';
import { AsignacionesResponsabilidadesService } from '../../../src/domains/organicore/asignacionesResponsabilidades.service.js';

const USER_1 = '11111111-1111-4111-8111-111111111111';
const USER_2 = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
const INST_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const INST_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AREA_A = '33333333-3333-4333-8333-333333333333';
const AREA_B = '44444444-4444-4444-8444-444444444444';
const EXP_ID = '55555555-5555-4555-8555-555555555555';
const DOC_ID = '66666666-6666-4666-8666-666666666666';
const RES_ID = '77777777-7777-4777-8777-777777777777';
const CTX_1 = '99999999-9999-4999-8999-999999999999';
const SES_1 = '88888888-8888-4888-8888-888888888888';

describe('IMP-01A.1-H — Autorización efectiva, objeto, aislamiento multiinstitucional y conflictos (simulada)', () => {
  const prevFlag = process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.SIGD_IDENTIDAD_MODELO_ACTIVO;
    else process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = prevFlag;
  });

  // H1 — Identidad, contexto y autoridad (12 casos esenciales + feature flag false/true)
  describe('H1 — Identidad, contexto y autoridad', () => {
    it('[H1.1] distingue cuenta sin roles/permisos (identidad incompleta), multi-rol sin ctx, y contexto revocado/ajeno', async () => {
      const pool = {
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          if (sql.includes('AS permisos')) {
            if (params[0] === USER_2) {
              return { rows: [{ roles: [], permisos: [], unidad_organica_id: null }], rowCount: 1 };
            }
            if (params[1]) {
              // Contexto revocado o ajeno -> 0 roles vigentes para ese ctx
              return { rows: [{ roles: [], permisos: [], unidad_organica_id: null }], rowCount: 1 };
            }
            // Múltiples roles sin contexto seleccionado
            return { rows: [{ roles: ['DOCENTE', 'COORDINADOR_AREA'], permisos: [], unidad_organica_id: null }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      // Identidad incompleta (sin roles ni permisos) -> requiere selección / sin facultades
      const incompleta = await obtenerAutorizacionCuenta(pool, USER_2);
      expect(incompleta?.requiereSeleccionContexto).toBe(true);
      expect(incompleta?.permisos).toEqual([]);

      // Multi-rol sin contexto -> requiereSeleccionContexto = true
      const multiRol = await obtenerAutorizacionCuenta(pool, USER_1);
      expect(multiRol?.requiereSeleccionContexto).toBe(true);
      expect(multiRol?.permisos).toEqual([]);

      // Contexto revocado o ajeno -> contextoRevocado = true
      const revocado = await obtenerAutorizacionCuenta(pool, USER_1, CTX_1);
      expect(revocado?.contextoRevocado).toBe(true);
      expect(revocado?.permisos).toEqual([]);

      // Error SQL en consulta de autorización falla cerrado
      const poolError = {
        query: vi.fn(async () => {
          throw new Error('DB timeout');
        }),
      } as unknown as Pool;
      await expect(obtenerAutorizacionCuenta(poolError, USER_1, CTX_1)).rejects.toThrow('DB timeout');
    });

    it('[H1.2] bloquea ADMINISTRADOR técnico intentando foliar documento o ejercer autoridad institucional, y valida alcance SUBARBOL_EXPRESO cerrado', async () => {
      expect(evaluarAlcanceEfectivoMotor('SUBARBOL_EXPRESO').permitido).toBe(false);

      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS permisos')) {
            return {
              rows: [{
                roles: ['ADMINISTRADOR'],
                permisos: [{ codigo: 'ADMIN_USUARIOS', ambito: 'GLOBAL', areaId: null }],
                unidad_organica_id: null,
              }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api', crearRouterDocuCore(pool));
      app.use(errorMiddleware);

      const tokenAdmin = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['ADMINISTRADOR'], ctx: CTX_1 });
      const res = await request(app)
        .post(`/api/v1/expedientes/${EXP_ID}/foliar-documento`)
        .set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ documento_id: DOC_ID, total_folios: 3 });

      expect(res.status).toBe(403);
    });

    it('[H1.3] evalúa ambos valores del feature flag SIGD_IDENTIDAD_MODELO_ACTIVO para rol único sin ctx', async () => {
      const makePool = () =>
        ({
          query: vi.fn(async (sql: string) => {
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
            if (sql.includes('to_regclass')) {
              return { rows: [{ v: 'sigd_auth.vinculo_institucional', e: 'sigd_org.unidad_encargatura', r: 'sigd_org.unidad_responsable' }], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }),
        }) as unknown as Pool;

      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'false';
      const flagOff = await obtenerAutorizacionCuenta(makePool(), USER_1);
      expect(flagOff?.roles).toEqual(['SECRETARIO']);
      expect(flagOff?.permisos).toHaveLength(1);

      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
      const flagOn = await obtenerAutorizacionCuenta(makePool(), USER_1);
      expect(flagOn?.requiereSeleccionContexto).toBe(true);
      expect(flagOn?.permisos).toEqual([]);
    });
  });

  // H2 — Acceso global y documentos institucionales
  describe('H2 — Acceso global no sustituye facultad institucional sobre documentos M42', () => {
    it('[H2.1] usuario con solo EXPEDIENTE_LEER GLOBAL no recibe accesoGlobal de edición/anulación ni puede mutar/anular documento ajeno', async () => {
      let updateEjecutado = false;
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS permisos')) {
            return {
              rows: [{
                roles: ['SECRETARIO'],
                permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'GLOBAL', areaId: null }],
                unidad_organica_id: AREA_A,
              }],
              rowCount: 1,
            };
          }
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
            if (sql.includes('UPDATE sigd_doc.documento_institucional')) {
              updateEjecutado = true;
            }
            if (sql.includes('FROM sigd_doc.documento_institucional')) {
              return {
                rows: [{
                  documento_id: DOC_ID,
                  institucion_id: INST_A,
                  estado: 'BORRADOR',
                  creado_por: USER_2,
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

      const app = express();
      app.use(express.json());
      app.use('/api', crearRouterDocuCore(pool));
      app.use(errorMiddleware);

      const tokenSoloLecturaGlobal = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_1 });

      const resPatch = await request(app)
        .patch(`/api/v1/docucore/documentos/borradores/${DOC_ID}`)
        .set('Authorization', `Bearer ${tokenSoloLecturaGlobal}`)
        .send({ tipoCodigo: 'MEMORANDUM', destinatario: 'Otro', asunto: 'Cambio no autorizado', cuerpo: 'Cuerpo de prueba válido' });
      expect(resPatch.status).toBe(403);

      const resAnular = await request(app)
        .post(`/api/v1/docucore/documentos/${DOC_ID}/anular`)
        .set('Authorization', `Bearer ${tokenSoloLecturaGlobal}`)
        .send({ motivo: 'Intento de anulación sin facultad expresa' });
      expect(resAnular.status).toBe(403);
      expect(updateEjecutado).toBe(false);
    });

    it('[H2.3] usuario con FIRMA_FIRMAR GLOBAL sin facultad de edición/emisión/anulación no puede crear, editar, reservar ni anular documentos M42', async () => {
      let mutacionEjecutada = false;
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS permisos')) {
            return {
              rows: [{
                roles: ['SECRETARIO'],
                permisos: [{ codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null }],
                unidad_organica_id: AREA_A,
              }],
              rowCount: 1,
            };
          }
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
            if (sql.includes('INSERT INTO') || sql.includes('UPDATE sigd_doc')) mutacionEjecutada = true;
            if (sql.includes('FROM sigd_doc.documento_institucional')) {
              return { rows: [{ documento_id: DOC_ID, institucion_id: INST_A, estado: 'BORRADOR', creado_por: USER_2, expediente_id: null }], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }),
          release: vi.fn(),
        })),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api', crearRouterDocuCore(pool));
      app.use(errorMiddleware);

      const tokSoloFirma = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_1 });

      const resCrear = await request(app)
        .post('/api/v1/docucore/documentos/borradores')
        .set('Authorization', `Bearer ${tokSoloFirma}`)
        .send({ tipoCodigo: 'MEMORANDUM', destinatario: 'Destino', asunto: 'Asunto prueba válido', cuerpo: 'Cuerpo de prueba suficientemente largo' });
      expect(resCrear.status).toBe(403);

      const resPatch = await request(app)
        .patch(`/api/v1/docucore/documentos/borradores/${DOC_ID}`)
        .set('Authorization', `Bearer ${tokSoloFirma}`)
        .send({ tipoCodigo: 'MEMORANDUM', destinatario: 'Destino', asunto: 'Asunto cambio válido', cuerpo: 'Cuerpo de prueba suficientemente largo' });
      expect(resPatch.status).toBe(403);

      const resReserva = await request(app)
        .post(`/api/v1/docucore/documentos/borradores/${DOC_ID}/emitir-reserva`)
        .set('Authorization', `Bearer ${tokSoloFirma}`)
        .send({});
      expect(resReserva.status).toBe(403);

      const resAnular = await request(app)
        .post(`/api/v1/docucore/documentos/${DOC_ID}/anular`)
        .set('Authorization', `Bearer ${tokSoloFirma}`)
        .send({ motivo: 'Intento de anulación sin facultad de anulación' });
      expect(resAnular.status).toBe(403);
      expect(mutacionEjecutada).toBe(false);
    });

    it('[H2.2] bloquea usuario de otra institución aunque tenga accesoGlobal, y bloquea edición sobre documento emitido/anulado/inexistente', async () => {
      const hacerPool = (estadoDoc: 'BORRADOR' | 'FIRMADO' | 'INEXISTENTE') =>
        ({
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
                if (estadoDoc === 'INEXISTENTE') return { rows: [], rowCount: 0 };
                return {
                  rows: [{
                    documento_id: DOC_ID,
                    institucion_id: INST_A,
                    estado: estadoDoc,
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
        }) as unknown as Pool;

      await expect(
        actualizarBorradorDocumento(
          hacerPool('BORRADOR'),
          DOC_ID,
          { tipoCodigo: 'MEMORANDUM', destinatario: 'DG', asunto: 'Cruce inst', cuerpo: 'Texto válido completo' },
          USER_2,
          { accesoGlobal: true, institucionId: INST_B },
        ),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        actualizarBorradorDocumento(
          hacerPool('FIRMADO'),
          DOC_ID,
          { tipoCodigo: 'MEMORANDUM', destinatario: 'DG', asunto: 'Mutación emitido', cuerpo: 'Texto válido completo' },
          USER_1,
          { accesoGlobal: true, institucionId: INST_A },
        ),
      ).rejects.toMatchObject({ status: 409, code: 'DOCUMENTO_INMUTABLE' });

      await expect(
        anularDocumentoInstitucional(hacerPool('INEXISTENTE'), DOC_ID, 'Motivo válido largo', USER_1, { accesoGlobal: true }),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  // H3 — Autorización por objeto (foliación canal VIRTUAL, manipulación de áreaEmisoraCodigo, expediente mismatch)
  describe('H3 — Autorización estricta por objeto y rechazo de parámetros manipulados', () => {
    it('[H3.1] POST /foliar-documento bloquea expediente VIRTUAL asignado a otra área', async () => {
      const pool = {
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          if (sql.includes('AS permisos')) {
            return {
              rows: [{
                roles: ['SECRETARIO'],
                permisos: [{ codigo: 'EXPEDIENTE_DERIVAR', ambito: 'AREA', areaId: AREA_A }],
                unidad_organica_id: AREA_A,
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_tra.expediente e')) {
            // Simula SQL real: el expediente es VIRTUAL pero está asignado en area_actual_id = AREA_B != AREA_A
            expect(sql).not.toMatch(/OR\s+ar\.canal_ingreso\s*=\s*'VIRTUAL'/i);
            const areasPermitidas = params[1] as string[];
            return { rows: [{ autorizado: areasPermitidas.includes(AREA_B) }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api', crearRouterDocuCore(pool));
      app.use(errorMiddleware);

      const tokenAreaA = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_1 });
      const res = await request(app)
        .post(`/api/v1/expedientes/${EXP_ID}/foliar-documento`)
        .set('Authorization', `Bearer ${tokenAreaA}`)
        .send({ documento_id: DOC_ID, total_folios: 5 });

      expect(res.status).toBe(403);
    });

    it('[H3.2] crearBorradorDocumento y reservarCorrelativoParaEmision bloquean areaCodigo manipulada fuera del área asignada', async () => {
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
          if (sql.includes('FROM sigd_org.institucion')) {
            return { rows: [{ institucion_id: INST_A, nombre: 'IESTP Suiza', abreviatura: 'SUIZA', ruc: '20123456789' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
            return { rows: [{ nombre: 'Sec Uno', cargo: 'Secretario', area_codigo: 'SEC', area_nombre: 'Secretaría' }], rowCount: 1 };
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
                  institucion_id: INST_A,
                  tipo_codigo: 'MEMORANDUM',
                  area_emisora_codigo: 'SEC',
                  creado_por: USER_1,
                  estado: 'BORRADOR',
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
        crearBorradorDocumento(
          pool,
          {
            tipoCodigo: 'MEMORANDUM',
            areaEmisoraCodigo: 'DG_SUPLANTADA',
            destinatario: 'Dirección General',
            asunto: 'Asunto prueba válido',
            cuerpo: 'Cuerpo suficientemente largo para prueba',
          },
          USER_1,
          { accesoGlobal: false, areaCodigo: 'SEC', institucionId: INST_A },
        ),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        reservarCorrelativoParaEmision(
          pool,
          DOC_ID,
          { areaCodigo: 'DG_SUPLANTADA', anio: 2026 },
          USER_1,
          { accesoGlobal: false, areaCodigo: 'SEC', institucionId: INST_A },
        ),
      ).rejects.toMatchObject({ status: 403 });
    });
  });

  // H4 — Aislamiento multiinstitucional en organigrama y RutaDoc /areas-destino
  describe('H4 — Aislamiento multiinstitucional y redacción de PII en consultas públicas', () => {
    it('[H4.1] consulta pública sin usuarioId redacta PII de trabajadores (responsables: []) y bloquea usuario con múltiples instituciones', async () => {
      const capturedSqls: string[] = [];
      const poolPublic = {
        query: vi.fn(async (sql: string) => {
          capturedSqls.push(sql);
          return {
            rows: [{
              id: AREA_A,
              sigla: 'SEC',
              codigo: 'SEC',
              nombre: 'Secretaría',
              padre_id: null,
              path: 'DG.SEC',
              nivel: 2,
              vigente: true,
              estado: true,
              institucion_id: INST_A,
              responsables: [],
            }],
          };
        }),
      } as unknown as Pool;

      const orgPublic = new OrganigramaService(poolPublic);
      const resPub = await orgPublic.obtenerOrganigrama(null, false);
      expect(resPub[0].responsables).toEqual([]);
      expect(capturedSqls[0]).toMatch(/WHEN\s+\$1::uuid\s+IS\s+NULL\s+THEN\s+'\[\]'::jsonb/i);

      // Usuario multi-institución rechazado con 403
      const poolMulti = {
        query: vi.fn(async () => ({ rows: [{ institucion_id: INST_A }, { institucion_id: INST_B }] })),
      } as unknown as Pool;
      await expect(new OrganigramaService(poolMulti).obtenerOrganigrama(USER_1)).rejects.toMatchObject({ status: 403 });
    });

    it('[H4.2] GET /expedientes/areas-destino aísla por institución del actor y rechaza usuario sin institución cuando flag=true', async () => {
      const paramsPasados: unknown[][] = [];
      const makePool = (instituciones: Array<{ institucion_id: string }>) =>
        ({
          query: vi.fn(async (sql: string, params: unknown[] = []) => {
            if (sql.includes('FROM sigd_auth.usuario_institucion')) {
              return { rows: instituciones, rowCount: instituciones.length };
            }
            if (sql.includes('FROM sigd_org.area a')) {
              paramsPasados.push(params);
              return { rows: [{ id: AREA_A, sigla: 'SEC', codigo: 'SEC', nombre: 'Secretaría', padre_id: null, path: 'SEC', nivel: 1, vigente: true, estado: true, institucion_id: instituciones[0]?.institucion_id ?? INST_A, responsables: [] }] };
            }
            return { rows: [], rowCount: 0 };
          }),
        }) as unknown as Pool;

      const montar = (pool: Pool) => {
        const app = express();
        app.use('/api/v1', crearRouterRutaDoc(pool, async () => ({
          id: USER_1,
          roles: ['SECRETARIO'],
          permisos: [{ codigo: 'EXPEDIENTE_DERIVAR', ambito: 'AREA', areaId: AREA_A }],
          unidadOrganicaId: AREA_A,
        })));
        app.use(errorMiddleware);
        return app;
      };

      const resInstA = await request(montar(makePool([{ institucion_id: INST_A }]))).get('/api/v1/expedientes/areas-destino');
      expect(resInstA.status).toBe(200);
      expect(paramsPasados[0][0]).toBe(INST_A);

      process.env.SIGD_IDENTIDAD_MODELO_ACTIVO = 'true';
      const resSinInstFlagOn = await request(montar(makePool([]))).get('/api/v1/expedientes/areas-destino');
      expect(resSinInstFlagOn.status).toBe(403);
    });
  });

  // H5 — Conflictos de intereses
  describe('H5 — Conflictos de intereses fail-closed y cobertura ampliada', () => {
    it('[H5.1] exigirNoAutoActuacionSobreExpedientePropio rechaza expediente inexistente, documento coincidente y persona distinta sin conflicto pasa', async () => {
      const poolInexistente = {
        query: vi.fn(async () => ({ rows: [{ cuenta_valida: true, expediente_existe: false, es_propio: false }] })),
      } as unknown as Pool;
      await expect(exigirNoAutoActuacionSobreExpedientePropio(poolInexistente, USER_1, EXP_ID, 'evaluar')).rejects.toMatchObject({ status: 404 });

      const poolPropio = {
        query: vi.fn(async () => ({ rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: true }] })),
      } as unknown as Pool;
      await expect(exigirNoAutoActuacionSobreExpedientePropio(poolPropio, USER_1, EXP_ID, 'evaluar')).rejects.toMatchObject({
        status: 403,
        code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
      });

      const poolTerceroSinConflicto = {
        query: vi.fn(async () => ({ rows: [{ cuenta_valida: true, expediente_existe: true, es_propio: false }] })),
      } as unknown as Pool;
      await expect(exigirNoAutoActuacionSobreExpedientePropio(poolTerceroSinConflicto, USER_1, EXP_ID, 'evaluar')).resolves.toBeUndefined();
    });

    it('[H5.2] designarResponsable bloquea autodesignación por id_usuario o misma id_persona sin escribir, y permite designación legítima a tercero distinto', async () => {
      let insertsEjecutados = 0;
      const crearMockSvc = (opts: { mismoUsuario: boolean; mismaPersona: boolean }) =>
        new AsignacionesResponsabilidadesService({
          connect: vi.fn(async () => ({
            query: vi.fn(async (sql: string) => {
              if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
              if (sql.includes('FROM sigd_org.area')) return { rows: [{ area_id: AREA_A, institucion_id: INST_A, vigente: true }] };
              if (sql.includes('FROM sigd_org.asignacion_personal')) {
                return {
                  rows: [{
                    id_asignacion: CTX_1,
                    institucion_id: INST_A,
                    area_id: AREA_A,
                    id_usuario: opts.mismoUsuario ? USER_1 : USER_2,
                    vigente_hasta: null,
                  }],
                };
              }
              if (sql.includes('AS misma_persona')) {
                return { rows: [{ misma_persona: opts.mismaPersona }] };
              }
              if (sql.includes('AS institucion_id')) return { rows: [{ institucion_id: INST_A }] };
              if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
                return { rows: [{ id_usuario: opts.mismoUsuario ? USER_1 : USER_2, activo: true, nombre_completo: 'Designado', tiene_misma_inst: true, tiene_otra_inst: false }] };
              }
              if (sql.includes('INSERT INTO sigd_org.unidad_responsable')) {
                insertsEjecutados += 1;
                return { rows: [{ responsable_id: DOC_ID }] };
              }
              if (sql.includes('FROM sigd_org.unidad_responsable')) {
                return {
                  rows: [{
                    responsableId: DOC_ID,
                    institucionId: INST_A,
                    areaId: AREA_A,
                    idAsignacion: CTX_1,
                    idUsuario: USER_2,
                    nombreCompleto: 'Designado Tercero',
                    username: 'tercero',
                    cargoId: RES_ID,
                    cargoNombre: 'Secretario Académico',
                    tipoResponsabilidad: 'TITULAR',
                    documentoSustento: 'RD-001-2026',
                    observaciones: null,
                    vigenteDesde: new Date(),
                    vigenteHasta: null,
                    revocadoEn: null,
                    motivoRevocacion: null,
                    registradoPor: USER_1,
                    registradoPorNombre: 'Actor',
                  }],
                };
              }
              return { rows: [] };
            }),
            release: vi.fn(),
          })),
        } as unknown as Pool);

      await expect(
        crearMockSvc({ mismoUsuario: true, mismaPersona: false }).designarResponsable(USER_1, {
          areaId: AREA_A,
          idAsignacion: CTX_1,
          tipoResponsabilidad: 'TITULAR',
          documentoSustento: 'RD-001-2026',
        }),
      ).rejects.toMatchObject({ status: 422, code: 'AUTODESIGNACION_PROHIBIDA' });

      await expect(
        crearMockSvc({ mismoUsuario: false, mismaPersona: true }).designarResponsable(USER_1, {
          areaId: AREA_A,
          idAsignacion: CTX_1,
          tipoResponsabilidad: 'TITULAR',
          documentoSustento: 'RD-001-2026',
        }),
      ).rejects.toMatchObject({ status: 422, code: 'AUTODESIGNACION_PROHIBIDA' });
      expect(insertsEjecutados).toBe(0);

      const legitimo = await crearMockSvc({ mismoUsuario: false, mismaPersona: false }).designarResponsable(USER_1, {
        areaId: AREA_A,
        idAsignacion: CTX_1,
        tipoResponsabilidad: 'TITULAR',
        documentoSustento: 'RD-001-2026',
      });
      expect(legitimo.idUsuario).toBe(USER_2);
      expect(insertsEjecutados).toBe(1);
    });
  });

  // H6 — Administración de usuarios mediante HTTP Supertest completo
  describe('H6 — Recorrido HTTP completo en usuariosAdmin.routes.ts', () => {
    const hacerAppAdmin = (pool: Pool) => {
      const app = express();
      app.use(express.json());
      app.use('/api/v1/admin/usuarios', crearUsuariosAdminRouter(pool));
      app.use(errorMiddleware);
      return app;
    };

    it('[H6.1] valida HTTP 401 sin auth, 403 sin permiso, 403 contexto PERSONAL, 403 sesión revocada, 405 DELETE autorizado y 500 ante error SQL', async () => {
      const pool = {
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario')) {
            return params[0] === SES_1 ? { rows: [{ revocado_en: new Date(), expira_en: null }], rowCount: 1 } : { rows: [], rowCount: 0 };
          }
          if (sql.includes('AS permisos')) {
            if (params[0] === ADMIN_ID) {
              return { rows: [{ roles: ['ADMINISTRADOR'], permisos: [{ codigo: 'ADMIN_USUARIOS', ambito: 'GLOBAL', areaId: null }], unidad_organica_id: null }], rowCount: 1 };
            }
            return { rows: [{ roles: ['SECRETARIO'], permisos: [{ codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: AREA_A }], unidad_organica_id: AREA_A }], rowCount: 1 };
          }
          if (sql.includes('sigd_auth.cuenta_usuario WHERE id_usuario')) {
            return { rows: [{ id_usuario: USER_1 }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = hacerAppAdmin(pool);

      // 1. Sin autenticación -> 401
      expect((await request(app).delete(`/api/v1/admin/usuarios/${USER_1}`)).status).toBe(401);

      // 2. Autenticado sin ADMIN_USUARIOS -> 403
      const tokSec = firmarTokenAcceso({ sub: USER_1, roles: ['SECRETARIO'], ctx: CTX_1 });
      expect((await request(app).delete(`/api/v1/admin/usuarios/${USER_1}`).set('Authorization', `Bearer ${tokSec}`)).status).toBe(403);

      // 3. Contexto PERSONAL -> 403
      const tokPersonal = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['PERSONAL'], ctx: ADMIN_ID });
      expect((await request(app).delete(`/api/v1/admin/usuarios/${USER_1}`).set('Authorization', `Bearer ${tokPersonal}`)).status).toBe(403);

      // 4. Sesión revocada -> 403
      const tokRevocado = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['ADMINISTRADOR'], ctx: CTX_1, sid: SES_1 });
      expect((await request(app).delete(`/api/v1/admin/usuarios/${USER_1}`).set('Authorization', `Bearer ${tokRevocado}`)).status).toBe(403);

      // 5. Autorizado con contexto operativo -> DELETE responde 405 METHOD_NOT_ALLOWED (no elimina)
      const tokAdmin = firmarTokenAcceso({ sub: ADMIN_ID, roles: ['ADMINISTRADOR'], ctx: CTX_1 });
      const resDel = await request(app).delete(`/api/v1/admin/usuarios/${USER_1}`).set('Authorization', `Bearer ${tokAdmin}`);
      expect(resDel.status).toBe(405);
      expect(resDel.body.code).toBe('METHOD_NOT_ALLOWED');

      // 6. Error DB durante autorización -> 500 (sin pasar al handler)
      const poolErr = {
        query: vi.fn(async () => {
          throw new Error('PG down');
        }),
      } as unknown as Pool;
      const resErr = await request(hacerAppAdmin(poolErr))
        .delete(`/api/v1/admin/usuarios/${USER_1}`)
        .set('Authorization', `Bearer ${tokAdmin}`);
      expect(resErr.status).toBe(500);
    });
  });

  // H7 — Vigencia, encargaturas y diferenciación titular / encargado / apoyo administrativo
  describe('H7 — Vigencia estricta y segregación entre titular, encargado y apoyo', () => {
    it('[H7.1] verifica que gestor de apoyo (CAPACIDAD) no adquiere FIRMA_FIRMAR ni EXPEDIENTE_RESOLVER y encargaturas mantienen revocado_en/titular distinto', async () => {
      const sqls: string[] = [];
      const poolCap = {
        query: vi.fn(async (sql: string) => {
          sqls.push(sql);
          if (sql.includes('FROM sigd_org.usuario_capacidad')) {
            return {
              rows: [{
                id_asignacion: CTX_1,
                codigo: 'GESTOR_APOYO_AREA',
                area_id: AREA_A,
                permisos: [
                  { codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null },
                  { codigo: 'EXPEDIENTE_RESOLVER', ambito: 'AREA', areaId: AREA_A },
                  { codigo: 'EXPEDIENTE_LEER', ambito: 'AREA', areaId: AREA_A },
                ],
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('AS permisos')) return { rows: [{ roles: [], permisos: [], unidad_organica_id: null }], rowCount: 1 };
          if (sql.includes('FROM sigd_org.usuario_rol')) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const authApoyo = await obtenerAutorizacionCuenta(poolCap, USER_1, CTX_1);
      expect(authApoyo?.roles).toEqual(['GESTOR_APOYO_AREA']);
      expect(authApoyo?.permisos.some((p) => p.codigo === 'FIRMA_FIRMAR')).toBe(false);
      expect(authApoyo?.permisos.some((p) => p.codigo === 'EXPEDIENTE_RESOLVER')).toBe(false);
      expect(authApoyo?.permisos.some((p) => p.codigo === 'EXPEDIENTE_LEER')).toBe(true);

      await verificarFacultadFirma(poolCap, USER_1, ['DIRECTOR'], CTX_1);
      const sqlEnc = sqls.find((s) => s.includes('sigd_org.encargatura_despacho')) ?? '';
      expect(sqlEnc).toMatch(/revocado_en\s+IS\s+NULL/i);
      expect(sqlEnc).toMatch(/inicio\s*<=\s*now\(\)/i);
      expect(sqlEnc).toMatch(/fin\s+IS\s+NULL\s+OR\s+e\.fin\s*>\s*now\(\)/i);
      expect(sqlEnc).toMatch(/titular_usuario_id\s+IS\s+DISTINCT\s+FROM/i);
    });
  });
});
