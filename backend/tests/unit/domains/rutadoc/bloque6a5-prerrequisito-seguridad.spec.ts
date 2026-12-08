import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import express from 'express';
import request from 'supertest';
import {
  consultarReintentoIdempotenteDerivacion,
  evaluarCapacidadesExpediente,
  resolverOperadorBigInt,
  verificarObservacionesInternasPendientes,
} from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { consultarReintentoIdempotenteDevolucion } from '../../../../src/domains/rutadoc/observacionesInternas.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import { verificarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { validarEstadoSesionJwt } from '../../../../src/core/auth/session-revocation.guard.js';

vi.mock('../../../../src/core/auth/jwt.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/core/auth/jwt.service.js')>();
  return {
    ...actual,
    extraerTokenBearer: vi.fn((h?: string) => (h?.startsWith('Bearer ') ? h.slice(7) : null)),
    verificarTokenAcceso: vi.fn(() => ({
      sub: '11111111-1111-4111-8111-111111111099',
      roles: ['CIUDADANO', 'SECRETARIO'],
    })),
  };
});

vi.mock('../../../../src/core/auth/session-revocation.guard.js', () => ({
  validarEstadoSesionJwt: vi.fn(async () => undefined),
}));

const EXP_ID = '22222222-2222-4222-8222-222222222065';
const MOV_ID = '33333333-3333-4333-8333-333333333065';
const DOC_ID = '55555555-5555-4555-8555-555555555065';
const AREA_MP = 'a0000000-0000-4000-8000-000000000010';
const AREA_SEC = 'a0000000-0000-4000-8000-000000000012';
const AREA_SDA = 'a0000000-0000-4000-8000-000000000001';
const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const USER_DOBLE = '11111111-1111-4111-8111-111111111099';
const USER_ORIG = '11111111-1111-4111-8111-111111111012';
const USER_COLISION = '11111111-1111-4111-9999-999999999999';
const NOTIF_CIUD_ID = '77777777-7777-4777-8777-777777777001';
const NOTIF_INT_ID = '77777777-7777-4777-8777-777777777002';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

describe('Bloque 6A-5 Prerrequisito Seguridad — Fail-Closed, Idempotencia y Aislamiento Casillero', () => {
  const prevDbUrl = process.env.DATABASE_URL;
  const prevPgDb = process.env.PGDATABASE;
  const prevLabDb = process.env.LAB_DATABASE;

  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.PGDATABASE;
    delete process.env.LAB_DATABASE;
  });

  afterEach(() => {
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    else delete process.env.DATABASE_URL;
    if (prevPgDb !== undefined) process.env.PGDATABASE = prevPgDb;
    else delete process.env.PGDATABASE;
    if (prevLabDb !== undefined) process.env.LAB_DATABASE = prevLabDb;
    else delete process.env.LAB_DATABASE;
  });

  describe('A. Fail-closed de verificarObservacionesInternasPendientes y compuertas ENVIAR_A_FIRMA / RESOLVER / Capacidades', () => {
    it('0 observaciones permite continuar y >=1 mantiene bloqueo OBSERVACION_INTERNA_PENDIENTE', async () => {
      const dbCero = {
        query: vi.fn(async () => ({ rows: [{ pendientes: '0' }], rowCount: 1 })),
      } as unknown as Pool;
      expect(await verificarObservacionesInternasPendientes(dbCero, EXP_ID)).toEqual({ pendientes: 0 });

      const dbPend = {
        query: vi.fn(async () => ({ rows: [{ pendientes: '2' }], rowCount: 1 })),
      } as unknown as Pool;
      expect(await verificarObservacionesInternasPendientes(dbPend, EXP_ID)).toEqual({ pendientes: 2 });
    });

    it('rechaza fail-closed ante timeout PG, fallo de conexión y errores SQL/transacción abortada (503)', async () => {
      const errores = [
        Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }),
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
        Object.assign(new Error('current transaction is aborted, commands ignored'), { code: '25P02' }),
        Object.assign(new Error('permission denied for table observacion_interna_expediente'), { code: '42501' }),
      ];

      for (const errSim of errores) {
        const dbFalla = { query: vi.fn().mockRejectedValue(errSim) } as unknown as Pool;
        await expect(verificarObservacionesInternasPendientes(dbFalla, EXP_ID)).rejects.toMatchObject({
          status: 503,
          code: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE',
        });
      }
    });

    it('en sigd_lab o con M75 registrada, 42P01 inesperado falla cerrado; en esquema antiguo simulado sin M75 preserva compatibilidad', async () => {
      // 1. Entorno sigd_lab detectado por sigd_migraciones / current_database -> NO autoriza
      const dbLabDrift = {
        query: vi
          .fn()
          .mockRejectedValueOnce(
            Object.assign(new Error('relation "sigd_rut.observacion_interna_expediente" does not exist'), {
              code: '42P01',
            }),
          )
          .mockResolvedValueOnce({ rows: [{ db: 'sigd_lab', tiene_m75: true }], rowCount: 1 }),
      } as unknown as Pool;
      await expect(verificarObservacionesInternasPendientes(dbLabDrift, EXP_ID)).rejects.toMatchObject({
        status: 503,
        code: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE',
      });

      // 2. Entorno sigd_lab detectado por DATABASE_URL aunque meta falle -> NO autoriza
      process.env.DATABASE_URL = 'postgresql://postgres:x@localhost:5432/sigd_lab';
      const dbLabUrl = {
        query: vi.fn().mockRejectedValueOnce(
          Object.assign(new Error('relation "sigd_rut.observacion_interna_expediente" does not exist'), {
            code: '42P01',
          }),
        ),
      } as unknown as Pool;
      await expect(verificarObservacionesInternasPendientes(dbLabUrl, EXP_ID)).rejects.toMatchObject({
        status: 503,
        code: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE',
      });

      // 3. Esquema antiguo simulado (sigd_prueba sin M75) -> retorna 0 sin mutar sigd_prueba
      delete process.env.DATABASE_URL;
      const dbLegacy = {
        query: vi
          .fn()
          .mockRejectedValueOnce(
            Object.assign(new Error('relation "sigd_rut.observacion_interna_expediente" does not exist'), {
              code: '42P01',
            }),
          )
          .mockResolvedValueOnce({ rows: [{ db: 'sigd_prueba', tiene_m75: false }], rowCount: 1 }),
      } as unknown as Pool;
      await expect(verificarObservacionesInternasPendientes(dbLegacy, EXP_ID)).resolves.toEqual({ pendientes: 0 });
    });

    it('ENVIAR_A_FIRMA, RESOLVER y evaluarCapacidadesExpediente no interpretan error de infraestructura ni pendientes como autorización', async () => {
      const construirDbControlador = (modoObs: 'PENDIENTE' | 'ERROR_PG') => {
        const handlerSql = async (sql: string) => {
          if (sql.includes('FROM sigd_rut.observacion_interna_expediente')) {
            if (modoObs === 'ERROR_PG') {
              throw Object.assign(new Error('pool exhausted / connection timeout'), { code: '57014' });
            }
            return { rows: [{ pendientes: '1' }], rowCount: 1 };
          }
          if (sql.includes('sigd_auth.cuenta_usuario')) {
            return { rows: [{ id_persona: 'pers-dir', area_id: AREA_DIR }], rowCount: 1 };
          }
          if (sql.includes('sigd_tra.expediente')) {
            return {
              rows: [
                {
                  expediente_id: EXP_ID,
                  solicitante_id: 'sol-externo',
                  estado_actual_id: 'EN_REVISION',
                  estado_actual: 'EN_REVISION',
                  area_contexto_id: AREA_DIR,
                  area_actual_id: AREA_DIR,
                  codigo_expediente: 'EXP-2026-000065',
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
            return { rows: [{ cfg: null, pol: null, reg: null, vinc: null }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_org.responsabilidad_temporal')) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('FROM sigd_org.usuario_rol')) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        };
        const clientMock = { query: vi.fn(handlerSql), release: vi.fn() } as unknown as PoolClient;
        return {
          query: vi.fn(handlerSql),
          connect: vi.fn(async () => clientMock),
        } as unknown as Pool;
      };

      for (const modo of ['PENDIENTE', 'ERROR_PG'] as const) {
        const db = construirDbControlador(modo);
        const actorDir = {
          id: USER_ORIG,
          idPersona: 'pers-dir',
          roles: ['DIRECTOR'],
          unidadOrganicaId: AREA_DIR,
          contextoOperacion: 'INSTITUCIONAL' as const,
        };

        const app = express();
        app.use(express.json());
        app.use(
          '/api/v1/expedientes',
          crearRouterDerivaciones(db, { obtenerActor: vi.fn().mockResolvedValue(actorDir) } as any),
        );
        app.use(errorMiddleware);

        const expectedStatus = modo === 'PENDIENTE' ? 409 : 503;
        const expectedCode =
          modo === 'PENDIENTE'
            ? 'OBSERVACION_INTERNA_PENDIENTE'
            : 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE';

        const resFirma = await request(app)
          .post(`/api/v1/expedientes/${EXP_ID}/enviar-a-firma`)
          .send({ resultado_resumen: 'Intento de elevar a firma' });
        expect(resFirma.status).toBe(expectedStatus);
        expect(resFirma.body.code).toBe(expectedCode);

        const resResolver = await request(app)
          .post(`/api/v1/expedientes/${EXP_ID}/resolver`)
          .send({ resultado_resumen: 'Intento de resolver' });
        expect(resResolver.status).toBe(expectedStatus);
        expect(resResolver.body.code).toBe(expectedCode);

        const caps = await evaluarCapacidadesExpediente(db, EXP_ID, actorDir, 'INSTITUCIONAL', {
          estadoActual: 'EN_REVISION',
          areaActualId: AREA_DIR,
          solicitanteId: 'sol-externo',
          elegibilidad: {
            puedeDerivar: true,
            requisitosConformes: true,
            pagoConforme: true,
            bloqueos: [],
            totalRequisitosDocumentalesObligatorios: 0,
            totalRequisitosDocumentalesConformes: 0,
            montoRequerido: 0,
            pagoRegistrado: true,
          },
          etapaTecnica: {
            requiereEvaluacionTecnica: false,
            tieneAsignacion: true,
            tieneDictamenTecnico: true,
            etapaCompletada: true,
            areaResponsableId: AREA_DIR,
            areaResolutivaId: AREA_DIR,
            areaActualId: AREA_DIR,
          },
        });
        expect(caps.enviarAFirma.habilitado).toBe(false);
        expect(caps.enviarAFirma.codigo).toBe(expectedCode);
        expect(caps.resolver.habilitado).toBe(false);
        expect(caps.resolver.codigo).toBe(expectedCode);
      }
    });
  });

  describe('B. Endurecimiento de idempotencia en derivaciones y devoluciones ante fallas de infraestructura', () => {
    const baseDatos = {
      clave_idempotencia: 'idem-sec-1',
      destinos: [{ area_destino_id: AREA_SDA, es_copia: false }],
      proveido: 'Pase técnico',
      documento_interno_id: DOC_ID,
      version_documental_esperada: 1,
      sha256_documento_esperado: SHA_A,
    };

    const filaBase = {
      id_movimiento: MOV_ID,
      expediente_id: EXP_ID,
      evento: 'DERIVACION',
      estado_anterior: 'EN_REVISION',
      usuario_operador_id: resolverOperadorBigInt(USER_ORIG),
      datos: {
        areaId: AREA_SDA,
        areaOrigenId: AREA_SEC,
        proveido: 'Pase técnico',
        es_copia: false,
        documento_interno_id: DOC_ID,
        version_documental_sustento: 1,
        sha256_documento_sustento: SHA_A,
      },
    };

    it('conserva idempotencia legítima y rechaza 409 por otro actor, versión, SHA-256 o copias distintas', async () => {
      const makeClient = (opts?: {
        actorOutbox?: string;
        conCopia?: boolean;
        rowsCopia?: Array<{ clave_idempotencia: string; datos: any }>;
      }) =>
        ({
          query: vi.fn(async (sql: string) => {
            if (sql.includes('WHERE clave_idempotencia = $1')) return { rowCount: 1, rows: [filaBase] };
            if (sql.includes('FROM sigd_audit.evento_outbox')) {
              return { rowCount: 1, rows: [{ usuario_actor_id: opts?.actorOutbox ?? USER_ORIG }] };
            }
            if (sql.includes('AS existe')) return { rowCount: 1, rows: [{ existe: Boolean(opts?.conCopia) }] };
            if (sql.includes('clave_idempotencia LIKE $2')) {
              return {
                rowCount: opts?.rowsCopia?.length ?? 0,
                rows: opts?.rowsCopia ?? [],
              };
            }
            return { rowCount: 0, rows: [] };
          }),
        }) as unknown as PoolClient;

      await expect(
        consultarReintentoIdempotenteDerivacion(makeClient(), EXP_ID, USER_ORIG, baseDatos),
      ).resolves.toMatchObject({ id_movimiento: MOV_ID });

      await expect(
        consultarReintentoIdempotenteDerivacion(makeClient({ actorOutbox: USER_ORIG }), EXP_ID, USER_COLISION, baseDatos),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

      await expect(
        consultarReintentoIdempotenteDerivacion(makeClient(), EXP_ID, USER_ORIG, {
          ...baseDatos,
          version_documental_esperada: 2,
        }),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

      await expect(
        consultarReintentoIdempotenteDerivacion(makeClient(), EXP_ID, USER_ORIG, {
          ...baseDatos,
          sha256_documento_esperado: SHA_B,
        }),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

      // Original tenía copia, reintento omitió copia (1 destino vs :copia:1) -> 409
      await expect(
        consultarReintentoIdempotenteDerivacion(
          makeClient({
            conCopia: true,
            rowsCopia: [{ clave_idempotencia: 'idem-sec-1:copia:1', datos: { areaId: AREA_MP, es_copia: true } }],
          }),
          EXP_ID,
          USER_ORIG,
          baseDatos,
        ),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    });

    it('falla cerrado (503 VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE) ante fallo en outbox, existeDerivacionConCopias o consulta de copias', async () => {
      const errorDb = new Error('connection terminated unexpectedly');

      // 1. Fallo en outbox de derivación
      const clientFallaOutbox = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('WHERE clave_idempotencia = $1')) return { rowCount: 1, rows: [filaBase] };
          if (sql.includes('FROM sigd_audit.evento_outbox')) throw errorDb;
          return { rowCount: 0, rows: [] };
        }),
      } as unknown as PoolClient;
      await expect(
        consultarReintentoIdempotenteDerivacion(clientFallaOutbox, EXP_ID, USER_ORIG, baseDatos),
      ).rejects.toMatchObject({ status: 503, code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE' });

      // 2. Fallo en existeDerivacionConCopias (1 destino solicitando reintento)
      const clientFallaExisteCopia = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('WHERE clave_idempotencia = $1')) return { rowCount: 1, rows: [filaBase] };
          if (sql.includes('FROM sigd_audit.evento_outbox')) return { rowCount: 1, rows: [{ usuario_actor_id: USER_ORIG }] };
          if (sql.includes('AS existe')) throw errorDb;
          return { rowCount: 0, rows: [] };
        }),
      } as unknown as PoolClient;
      await expect(
        consultarReintentoIdempotenteDerivacion(clientFallaExisteCopia, EXP_ID, USER_ORIG, baseDatos),
      ).rejects.toMatchObject({ status: 503, code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE' });

      // 3. Fallo en SELECT de :copia:% cuando sí existen copias (no debe quedar [] ni validar falsamente)
      const clientFallaSelectCopias = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('WHERE clave_idempotencia = $1')) return { rowCount: 1, rows: [filaBase] };
          if (sql.includes('FROM sigd_audit.evento_outbox')) return { rowCount: 1, rows: [{ usuario_actor_id: USER_ORIG }] };
          if (sql.includes('AS existe')) return { rowCount: 1, rows: [{ existe: true }] };
          if (sql.includes('clave_idempotencia LIKE $2')) throw errorDb;
          return { rowCount: 0, rows: [] };
        }),
      } as unknown as PoolClient;
      await expect(
        consultarReintentoIdempotenteDerivacion(clientFallaSelectCopias, EXP_ID, USER_ORIG, baseDatos),
      ).rejects.toMatchObject({ status: 503, code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE' });

      // 4. Fallo en outbox de devolución controlada (consultarReintentoIdempotenteDevolucion)
      const clientFallaOutboxDev = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('WHERE clave_idempotencia = $1')) {
            return {
              rowCount: 1,
              rows: [
                {
                  id_movimiento: MOV_ID,
                  expediente_id: EXP_ID,
                  evento: 'DERIVACION',
                  usuario_operador_id: resolverOperadorBigInt(USER_ORIG),
                  datos: { es_devolucion_interna: true, areaId: AREA_MP, motivo: 'Devolución' },
                },
              ],
            };
          }
          if (sql.includes('FROM sigd_audit.evento_outbox')) throw errorDb;
          return { rowCount: 0, rows: [] };
        }),
      } as unknown as PoolClient;
      await expect(
        consultarReintentoIdempotenteDevolucion(clientFallaOutboxDev, EXP_ID, USER_ORIG, {
          clave_idempotencia: 'dev-idem-1',
          area_destino_id: AREA_MP,
          motivo: 'Devolución',
        }),
      ).rejects.toMatchObject({ status: 503, code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE' });
    });
  });

  describe('C. Aislamiento de las 5 rutas directas de Casillero ante ciudadano y doble perfil', () => {
    it('permite notificaciones ciudadanas legítimas y bloquea (404 sin filtrar existencia ni mutar) las 5 rutas para categorías internas', async () => {
      const filasSimuladas = [
        {
          id: NOTIF_CIUD_ID,
          usuario_id: USER_DOBLE,
          persona_id: 'pers-doble',
          correo_destinatario: 'doble@sigd.local',
          cut: 'EXP-2026-000065',
          asunto: 'Resolución Directoral emitida',
          tipo_acto: 'RESOLUCION',
          numero_documento: 'RD-001',
          cuerpo: { expediente_id: EXP_ID },
          referencia: EXP_ID,
          estado: 'NO_LEIDO',
          fecha_deposito: new Date('2026-11-28T09:00:00Z'),
          fecha_lectura: null,
          fecha_descarga: null,
          hash_sha256: SHA_A,
          cvd: null,
          id_acuse: 'ACU-2026-1111',
          acuse_hash_sha256: SHA_A,
          acuse_sellado_tiempo: new Date('2026-11-28T09:01:00Z'),
          documento_url: 'https://storage.local/resoluciones/rd-001.pdf',
          creado_en: new Date('2026-11-28T09:00:00Z'),
        },
        {
          id: NOTIF_INT_ID,
          usuario_id: USER_DOBLE, // Simula cuenta con doble perfil donde usuario_id coincide
          persona_id: 'pers-doble',
          correo_destinatario: 'doble@sigd.local',
          cut: 'EXP-2026-000065',
          asunto: 'Observación interna #1 entre unidades',
          tipo_acto: 'OBSERVACION_INTERNA_EXPEDIENTE',
          numero_documento: null,
          cuerpo: { expedienteId: EXP_ID, detalle: 'Secreto interno entre áreas' },
          referencia: EXP_ID,
          estado: 'PUESTA_A_DISPOSICION',
          fecha_deposito: new Date('2026-11-28T09:05:00Z'),
          fecha_lectura: null,
          fecha_descarga: null,
          hash_sha256: SHA_B,
          cvd: null,
          id_acuse: 'ACU-INT-9999',
          acuse_hash_sha256: SHA_B,
          acuse_sellado_tiempo: new Date('2026-11-28T09:05:00Z'),
          documento_url: 'https://storage.local/internos/obs-1.pdf',
          creado_en: new Date('2026-11-28T09:05:00Z'),
        },
      ];

      let mutacionesInternas = 0;
      const queriesCasilla: string[] = [];

      const poolMock = {
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          queriesCasilla.push(sql);

          if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
            return {
              rowCount: 1,
              rows: [{ nombre_completo: 'Usuario Doble Perfil', id_documento: '12345678', tipo: 'NATURAL' }],
            };
          }

          if (sql.includes('sigd_auth.notificacion_casilla')) {
            // Verificar filtro obligatorio en TODA consulta/mutación sobre notificacion_casilla
            const tieneExclusionInterna =
              sql.includes("'OBSERVACION_INTERNA_EXPEDIENTE'") &&
              sql.includes("'DEVOLUCION_INTERNA_EXPEDIENTE'") &&
              sql.includes("'RESPUESTA_OBSERVACION_INTERNA'") &&
              sql.includes("'VERIFICACION_OBSERVACION_INTERNA'") &&
              sql.includes("'REQUERIMIENTO_INTERNO%'");

            const visibles = filasSimuladas.filter((f) => {
              if (!tieneExclusionInterna) return true;
              return (
                ![
                  'OBSERVACION_INTERNA_EXPEDIENTE',
                  'DEVOLUCION_INTERNA_EXPEDIENTE',
                  'RESPUESTA_OBSERVACION_INTERNA',
                  'VERIFICACION_OBSERVACION_INTERNA',
                ].includes(f.tipo_acto) && !f.tipo_acto.startsWith('REQUERIMIENTO_INTERNO')
              );
            });

            if (sql.includes('COUNT(*) FILTER')) {
              return {
                rowCount: 1,
                rows: [{ total: String(visibles.length), no_leidas: String(visibles.length), con_acuse: '1' }],
              };
            }
            if (sql.includes('SELECT COUNT(*)::text as total')) {
              return { rowCount: 1, rows: [{ total: String(visibles.length) }] };
            }

            const idBuscado = typeof params[0] === 'string' ? params[0] : null;
            const coincidencia = idBuscado && idBuscado !== USER_DOBLE
              ? visibles.filter((f) => f.id === idBuscado)
              : visibles;

            if ((sql.trim().startsWith('UPDATE') || sql.trim().startsWith('INSERT')) && coincidencia.some((f) => f.id === NOTIF_INT_ID)) {
              mutacionesInternas += 1;
            }
            return { rowCount: coincidencia.length, rows: coincidencia };
          }

          return { rowCount: 0, rows: [] };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api/v1', crearRouterCasilla(poolMock));
      app.use(errorMiddleware);

      // 1. Ciudadano/bandeja y estadísticas legítimas funcionan y excluyen internas
      const [resLista, resStats, resDetalleCiud] = await Promise.all([
        request(app).get('/api/v1/casilla/notificaciones').set('Authorization', 'Bearer token'),
        request(app).get('/api/v1/casilla/estadisticas').set('Authorization', 'Bearer token'),
        request(app).get(`/api/v1/casilla/notificaciones/${NOTIF_CIUD_ID}`).set('Authorization', 'Bearer token'),
      ]);
      expect(resLista.status).toBe(200);
      expect(resLista.body.total).toBe(1);
      expect(resLista.body.notificaciones[0].id).toBe(NOTIF_CIUD_ID);
      expect(resStats.status).toBe(200);
      expect(resStats.body.total).toBe(1);
      expect(resDetalleCiud.status).toBe(200);

      // 2. Las 5 rutas directas + detalle deben devolver 404 genérico (sin delatar existencia ni mutar) sobre UUID interno
      const rutasDirectas = [
        () => request(app).get(`/api/v1/casilla/notificaciones/${NOTIF_INT_ID}`).set('Authorization', 'Bearer token'),
        () => request(app).patch(`/api/v1/casilla/notificaciones/${NOTIF_INT_ID}/lectura`).set('Authorization', 'Bearer token'),
        () => request(app).post(`/api/v1/casilla/notificaciones/${NOTIF_INT_ID}/acuse`).set('Authorization', 'Bearer token'),
        () =>
          request(app)
            .get(`/api/v1/casilla/notificaciones/${NOTIF_INT_ID}/documento/descargar`)
            .set('Authorization', 'Bearer token'),
        () => request(app).post(`/api/v1/casilla/notificaciones/${NOTIF_INT_ID}/descarga`).set('Authorization', 'Bearer token'),
        () =>
          request(app)
            .get(`/api/v1/casilla/notificaciones/${NOTIF_INT_ID}/acuse/descargar`)
            .set('Authorization', 'Bearer token'),
      ];

      for (const invocar of rutasDirectas) {
        const resp = await invocar();
        expect(resp.status).toBe(404);
        expect(JSON.stringify(resp.body)).not.toContain('OBSERVACION_INTERNA_EXPEDIENTE');
        expect(JSON.stringify(resp.body)).not.toContain('Secreto interno');
      }

      // Cero mutaciones sobre notificaciones internas y TODA consulta SQL a notificacion_casilla incluyó exclusión
      expect(mutacionesInternas).toBe(0);
      expect(
        queriesCasilla
          .filter((q) => q.includes('sigd_auth.notificacion_casilla'))
          .every((q) => q.includes('OBSERVACION_INTERNA_EXPEDIENTE') && q.includes('REQUERIMIENTO_INTERNO%')),
      ).toBe(true);
      expect(verificarTokenAcceso).toHaveBeenCalled();
      expect(validarEstadoSesionJwt).toHaveBeenCalled();
    });
  });
});
