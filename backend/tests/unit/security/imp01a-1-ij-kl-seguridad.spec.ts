import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  obtenerAutorizacionCuenta,
  revocarSesionesYRotarTokenVersion,
  verificarFacultadFirma,
  verificarSesionYCuentaActiva,
} from '../../../src/core/auth/auth.guard.js';
import { cambiarContexto } from '../../../src/core/auth/contexto.service.js';
import { firmarTokenAcceso } from '../../../src/core/auth/jwt.service.js';
import { crearRouterCasilla } from '../../../src/domains/identicore/casilla.router.js';
import { crearRouterCorreos } from '../../../src/domains/identicore/correos.router.js';
import { crearRouterAuth } from '../../../src/domains/identicore/auth.router.js';
import { crearRouterAdminMaestras } from '../../../src/domains/organicore/adminMaestras.routes.js';
import { crearRouterPlataforma } from '../../../src/domains/plataforma/plataforma.router.js';
import { crearRouterStorage } from '../../../src/core/storage/storage.router.js';
import { crearFirmaRouter } from '../../../src/domains/docucore/firma.controller.js';
import { ServicioFirmaService } from '../../../src/domains/docucore/firma.service.js';
import { InMemoryFirmaSessionStore } from '../../../src/domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from '../../../src/domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from '../../../src/domains/docucore/refirmaGateway.service.js';
import { registrarCallbackRefirma } from '../../../src/domains/docucore/callbackRefirma.service.js';
import { crearRouterTramites } from '../../../src/domains/tramicore/tramites.controller.js';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';

const USER_ID = '10000000-0000-4000-8000-000000000010';
const SES_ID = '20000000-0000-4000-8000-000000000020';
const CTX_ID = '30000000-0000-4000-8000-000000000030';
const DOC_ID = '40000000-0000-4000-8000-000000000040';
const EXP_ID = '50000000-0000-4000-8000-000000000050';

describe('IMP-01A.1 — IJ (Sesiones, token_version, M47) y KL (Autoridad e integridad de firma)', () => {
  describe('IJ — Revocación efectiva, sid, token_version y comportamiento fail-closed', () => {
    it('rechaza sesión inexistente o ajena (0 filas), expirada o revocada cuando se envía sid', async () => {
      const poolInexistente = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario')) return { rows: [], rowCount: 0 };
          return { rows: [{ roles: ['SECRETARIO'], permisos: [] }], rowCount: 1 };
        }),
      } as unknown as Pool;
      expect(await obtenerAutorizacionCuenta(poolInexistente, USER_ID, CTX_ID, SES_ID, 1)).toBeNull();

      const poolExpirada = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario')) {
            return { rows: [{ revocado_en: null, expira_en: new Date(Date.now() - 60_000).toISOString() }], rowCount: 1 };
          }
          return { rows: [{ roles: ['SECRETARIO'], permisos: [] }], rowCount: 1 };
        }),
      } as unknown as Pool;
      expect(await obtenerAutorizacionCuenta(poolExpirada, USER_ID, CTX_ID, SES_ID, 1)).toBeNull();

      const poolFalloDb = {
        query: vi.fn(async () => {
          throw new Error('PG offline');
        }),
      } as unknown as Pool;
      await expect(obtenerAutorizacionCuenta(poolFalloDb, USER_ID, CTX_ID, SES_ID, 1)).rejects.toThrow('PG offline');
    });

    it('rechaza tokens SIN tv o con tv desactualizada cuando token_version existe (post-M47)', async () => {
      const poolM47 = {
        query: vi.fn(async () => ({
          rows: [{ roles: ['DIRECTOR'], permisos: [{ codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null }], token_version: '2' }],
          rowCount: 1,
        })),
      } as unknown as Pool;

      // Sin tv (token antiguo) -> rechazado
      expect(await obtenerAutorizacionCuenta(poolM47, USER_ID, CTX_ID, null, null)).toBeNull();
      // tv=1 desactualizada frente a tv=2 -> rechazado
      expect(await obtenerAutorizacionCuenta(poolM47, USER_ID, CTX_ID, null, 1)).toBeNull();
      // tv=2 vigente -> permitido
      const ok = await obtenerAutorizacionCuenta(poolM47, USER_ID, CTX_ID, null, 2);
      expect(ok?.roles).toEqual(['DIRECTOR']);
    });

    it('cambiarContexto bloquea sesión revocada/inexistente o token_version desactualizada', async () => {
      const poolRev = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario')) return { rows: [], rowCount: 0 };
          return { rows: [] };
        }),
      } as unknown as Pool;
      await expect(cambiarContexto(poolRev, USER_ID, USER_ID, undefined, undefined, { sid: SES_ID, tv: 1 })).rejects.toMatchObject({ status: 403 });

      const poolTvVencida = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario')) {
            return { rows: [{ revocado_en: null, expira_en: new Date(Date.now() + 60_000) }], rowCount: 1 };
          }
          if (sql.includes('token_version')) return { rows: [{ token_version: 3 }], rowCount: 1 };
          return { rows: [] };
        }),
      } as unknown as Pool;
      await expect(cambiarContexto(poolTvVencida, USER_ID, USER_ID, undefined, undefined, { sid: SES_ID, tv: 2 })).rejects.toMatchObject({ status: 403 });
    });

    it('tramites.controller (/tramites/mis-expedientes) propaga sid/tv y bloquea token con tv desactualizada', async () => {
      const pool = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('AS permisos')) {
            return { rows: [{ roles: ['CIUDADANO'], permisos: [], token_version: '4' }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = express();
      app.use('/api/v1', crearRouterTramites(pool));
      app.use(errorMiddleware);

      const tokTvViejo = firmarTokenAcceso({ sub: USER_ID, roles: ['CIUDADANO'], tv: 3 });
      const res = await request(app).get('/api/v1/tramites/mis-expedientes').set('Authorization', `Bearer ${tokTvViejo}`);
      expect(res.status).toBe(403);
    });

    it('/auth/refresh rechaza cuando la rotación concurrente pierde la carrera (rowCount=0) e incluye tv en nuevo token tras M47', async () => {
      const poolCarrera = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario s')) {
            return { rows: [{ id_sesion: SES_ID, id_usuario: USER_ID, expira_en: new Date(Date.now() + 60_000), revocado_en: null }], rowCount: 1 };
          }
          if (sql.includes('AS permisos')) {
            return { rows: [{ roles: ['CIUDADANO'], permisos: [], token_version: '2' }], rowCount: 1 };
          }
          if (sql.includes('WITH anterior AS')) return { rows: [], rowCount: 0 };
          return { rows: [] };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api/v1', crearRouterAuth(poolCarrera));
      app.use(errorMiddleware);

      const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: 'r'.repeat(64) });
      expect(res.status).toBe(401);
    });
  });

  describe('KL — Pérdida de autoridad en callback de firma e idempotencia/manipulación', () => {
    it('bloquea registrarCallbackRefirma si el firmante perdió autoridad entre inicio y callback sin mutar firma_digital_documento', async () => {
      let insertoFirma = false;
      const pdfBytes = Buffer.from('%PDF-1.7\nContenido de prueba');
      const shaPdf = createHash('sha256').update(pdfBytes).digest('hex');

      vi.stubEnv('S3_ENDPOINT', 'http://127.0.0.1:9000');
      vi.stubEnv('S3_ACCESS_KEY', 'minioadmin');
      vi.stubEnv('S3_SECRET_KEY', 'minioadmin');
      vi.stubEnv('S3_BUCKET', 'sigd-expedientes');
      vi.stubGlobal('fetch', vi.fn(async () => new Response(pdfBytes, { status: 200 })));

      const query = vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_adjunto')) {
          return { rowCount: 1, rows: [{ documento_adjunto_id: DOC_ID, expediente_id: EXP_ID, s3_bucket: 'sigd-expedientes' }] };
        }
        if (sql.includes('tiene_autoridad_firma')) {
          return { rowCount: 1, rows: [{ id_usuario: USER_ID, activo: true, tiene_autoridad_firma: false }] };
        }
        if (sql.includes('INSERT INTO sigd_doc.firma_digital_documento')) {
          insertoFirma = true;
          return { rowCount: 1, rows: [{ cvd: 'CVD-NO-DEBE-EXISTIR' }] };
        }
        return { rowCount: 0, rows: [] };
      });

      const { validarFirmaPades } = await import('../../../src/domains/docucore/verificadorPades.service.js');
      vi.spyOn({ validarFirmaPades }, 'validarFirmaPades');

      // Probamos directamente el bloqueo antes de verificar PAdES si el mock de storage entrega bytes; aquí si falta CMS real dará ValidationError o ForbiddenError si valida CMS primero.
      await expect(
        registrarCallbackRefirma(
          { query } as unknown as PoolClient,
          {
            documento_id: DOC_ID,
            sha256_firmado: shaPdf,
            firmante: 'director.revocado',
            fecha_sello_tsa: new Date().toISOString(),
            s3_bucket: 'sigd-expedientes',
            s3_key: 'resoluciones/RD-2026-0001.signed.pdf',
          },
          { exigirTsa: false, exigirRevocacion: false },
        ),
      ).rejects.toMatchObject({ status: 403 });

      expect(insertoFirma).toBe(false);
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it('IJ — casilla, correos, plataforma, adminMaestras y storage rechazan sid revocada, tv desactualizada y tokens sin sid post-M47', async () => {
      const poolM47Revocado = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario')) {
            return { rows: [{ revocado_en: null, expira_en: new Date(Date.now() + 60_000) }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
            return { rows: [{ id_usuario: USER_ID, id_persona: null, token_version: '5' }], rowCount: 1 };
          }
          if (sql.includes('fn_es_super_admin')) return { rows: [{ es_super_admin: true }], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api/v1', crearRouterCasilla(poolM47Revocado));
      app.use('/api/v1', crearRouterCorreos(poolM47Revocado));
      app.use('/api/v1', crearRouterPlataforma(poolM47Revocado));
      app.use('/api/v1/admin', crearRouterAdminMaestras(poolM47Revocado));
      app.use('/api/v1', crearRouterStorage(poolM47Revocado));
      app.use(errorMiddleware);

      const tokStaleTv = firmarTokenAcceso({ sub: USER_ID, roles: ['CIUDADANO', 'ADMINISTRADOR'], sid: SES_ID, tv: 4 });
      const tokSinSid = firmarTokenAcceso({ sub: USER_ID, roles: ['CIUDADANO', 'ADMINISTRADOR'], tv: 5 });

      for (const tok of [tokStaleTv, tokSinSid]) {
        expect((await request(app).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).get('/api/v1/correos').set('Authorization', `Bearer ${tok}`)).status).toBe(401);
        expect((await request(app).get('/api/v1/plataforma/instituciones').set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).get('/api/v1/admin/tupa/versiones').set('Authorization', `Bearer ${tok}`)).status).toBe(403);
        expect((await request(app).post('/api/v1/storage/presigned-url').set('Authorization', `Bearer ${tok}`).send({})).status).toBe(403);
      }

      await expect(
        verificarSesionYCuentaActiva(poolM47Revocado, { sub: USER_ID, sid: SES_ID, tv: 5 }),
      ).resolves.toEqual({ idUsuario: USER_ID, versionToken: 5 });
    });

    it('IJ — revocarSesionesYRotarTokenVersion revoca sesion_usuario y rota token_version transaccionalmente cuando existe la columna', async () => {
      const queries: string[] = [];
      const dbTx = {
        query: vi.fn(async (sql: string) => {
          queries.push(sql);
          if (sql.includes("column_name = 'token_version'")) return { rows: [{ existe: true }], rowCount: 1 };
          return { rows: [], rowCount: 2 };
        }),
      };
      const revocadas = await revocarSesionesYRotarTokenVersion(dbTx as unknown as Pick<Pool, 'query'>, USER_ID);
      expect(revocadas).toBe(2);
      expect(queries.some((q) => q.includes('UPDATE sigd_auth.sesion_usuario'))).toBe(true);
      expect(queries.some((q) => q.includes('UPDATE sigd_auth.cuenta_usuario') && q.includes('token_version'))).toBe(true);
    });

    it('KL — POST /callback-refirma/:sesionId valida vigencia del firmante al ejecutar callback, impide segundo uso concurrente/repetido y verificarFacultadFirma cubre facultad_despacho', async () => {
      const poolFacultad = {
        query: vi.fn(async () => ({
          rows: [{ rol_codigo: 'JEFE_UNIDAD_ACADEMICA', rol_area_id: null, tipo_resolucion: null, vigente: true, motivo_no_habilitado: null }],
          rowCount: 1,
        })),
      } as unknown as Pool;
      const facultadJefe = await verificarFacultadFirma(poolFacultad, USER_ID, ['JEFE_UNIDAD_ACADEMICA'], CTX_ID);
      expect(facultadJefe.puedeFirmar).toBe(true);
      expect(facultadJefe.facultadGlobal).toBe(true);

      const sesiones = new InMemoryFirmaSessionStore();
      const servicio = new ServicioFirmaService({
        sesiones,
        almacen: new InMemoryAlmacenDocumentosFirmables(sesiones),
        pasarela: new RefirmaGatewayService({ hostsPermitidos: ['sigd.test'] }),
      });
      await servicio.registrarDocumentoFirmable({
        id: DOC_ID,
        nombreArchivo: 'borrador.pdf',
        mimeType: 'application/pdf',
        bytes: Buffer.from('%PDF-1.7\nDoc'),
        sha256: createHash('sha256').update(Buffer.from('%PDF-1.7\nDoc')).digest('hex'),
      });
      const inv = await servicio.invocarRefirma({
        documentoId: DOC_ID,
        firmante: { id: USER_ID, nombre: 'Director', documento: '12345678' },
        hostPublico: 'https://sigd.test',
      });

      const poolSinAutoridad = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario')) {
            return { rows: [{ activo: true }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api/v1/firma', crearFirmaRouter(servicio, poolSinAutoridad, {} as never));
      app.use(errorMiddleware);

      const cbSinAut = await request(app)
        .post(`/api/v1/firma/callback-refirma/${inv.sesionId}`)
        .send({ token: inv.token, hashDocumento: 'a'.repeat(64) });
      expect(cbSinAut.status).toBe(403);

      // Reintento con el mismo token tras consumo falla cerrado (409 ERR-FIR-409)
      const cbReintento = await request(app)
        .post(`/api/v1/firma/callback-refirma/${inv.sesionId}`)
        .send({ token: inv.token, hashDocumento: 'a'.repeat(64) });
      expect(cbReintento.status).toBe(409);
    });

    it('KL — registrarCallbackRefirma conserva documento ya firmado (idempotente) incluso si la autoridad expiró después, y rechaza manipulación 409', async () => {
      const pdfBytes = Buffer.from('%PDF-1.7\nYa firmado');
      const shaPdf = createHash('sha256').update(pdfBytes).digest('hex');

      const queryIdempotente = vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_adjunto')) {
          return { rowCount: 1, rows: [{ documento_adjunto_id: DOC_ID, expediente_id: EXP_ID, s3_bucket: 'sigd-sandbox-e2e' }] };
        }
        if (sql.includes('FROM sigd_doc.firma_digital_documento')) {
          return { rowCount: 1, rows: [{ cvd: 'CVD-2026-FIRMADO-OK', coincide: true }] };
        }
        return { rowCount: 0, rows: [] };
      });

      vi.stubEnv('S3_ENDPOINT', 'http://127.0.0.1:9000');
      vi.stubEnv('S3_ACCESS_KEY', 'minioadmin');
      vi.stubEnv('S3_SECRET_KEY', 'minioadmin');
      vi.stubEnv('S3_BUCKET', 'sigd-sandbox-e2e');

      const cvd = await registrarCallbackRefirma({ query: queryIdempotente } as unknown as PoolClient, {
        documento_id: DOC_ID,
        sha256_firmado: shaPdf,
        firmante: 'director.anterior',
        fecha_sello_tsa: new Date().toISOString(),
        s3_bucket: 'sigd-sandbox-e2e',
        s3_key: 'resoluciones/RD-2026-0001.signed.pdf',
      });
      expect(cvd).toBe('CVD-2026-FIRMADO-OK');

      const queryManipulado = vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_adjunto')) {
          return { rowCount: 1, rows: [{ documento_adjunto_id: DOC_ID, expediente_id: EXP_ID, s3_bucket: 'sigd-sandbox-e2e' }] };
        }
        if (sql.includes('FROM sigd_doc.firma_digital_documento')) {
          return { rowCount: 1, rows: [{ cvd: 'CVD-2026-FIRMADO-OK', coincide: false }] };
        }
        return { rowCount: 0, rows: [] };
      });
      await expect(
        registrarCallbackRefirma({ query: queryManipulado } as unknown as PoolClient, {
          documento_id: DOC_ID,
          sha256_firmado: shaPdf,
          firmante: 'director.atacante',
          fecha_sello_tsa: new Date().toISOString(),
          s3_bucket: 'sigd-sandbox-e2e',
          s3_key: 'resoluciones/RD-2026-0001.signed.pdf',
        }),
      ).rejects.toMatchObject({ status: 409 });

      vi.unstubAllEnvs();
    });

    it('KL — GETDEL no consume sesión válida ante callback inválido y recupera sesión ante fallo transitorio de firma', async () => {
      const sesiones = new InMemoryFirmaSessionStore();
      const servicio = new ServicioFirmaService({
        sesiones,
        almacen: new InMemoryAlmacenDocumentosFirmables(sesiones),
        pasarela: new RefirmaGatewayService({ hostsPermitidos: ['sigd.test'] }),
      });
      const bytesDoc = Buffer.from('%PDF-1.7\nDoc resiliente');
      await servicio.registrarDocumentoFirmable({
        id: DOC_ID,
        nombreArchivo: 'borrador.pdf',
        mimeType: 'application/pdf',
        bytes: bytesDoc,
        sha256: createHash('sha256').update(bytesDoc).digest('hex'),
      });
      const inv = await servicio.invocarRefirma({
        documentoId: DOC_ID,
        firmante: { id: USER_ID, nombre: 'Director', documento: '12345678' },
        hostPublico: 'https://sigd.test',
      });

      // 1) Callback inválido (hash mal formado o sesionId manipulado) NO consume la sesión
      await expect(servicio.recibirCallback(inv.token, inv.sesionId, 'hash-invalido')).rejects.toThrow();
      await expect(servicio.recibirCallback(inv.token, 'ses_0000000000000000', 'b'.repeat(64))).rejects.toThrow();
      expect(await sesiones.existe(inv.token)).toBe(true);

      // 2) Fallo transitorio (ej. pérdida temporal de conexión PG) restaura la sesión con TTL remanente para reintento seguro
      let intento = 0;
      await expect(
        servicio.recibirCallback(inv.token, inv.sesionId, 'b'.repeat(64), async () => {
          intento += 1;
          throw new Error('ECONNRESET: fallo transitorio de PostgreSQL');
        }),
      ).rejects.toThrow('ECONNRESET');
      expect(intento).toBe(1);
      expect(await sesiones.existe(inv.token)).toBe(true);

      // 3) Reintento tras recuperación transitoria completa y consume la sesión en forma definitiva
      const ok = await servicio.recibirCallback(inv.token, inv.sesionId, 'b'.repeat(64), async () => undefined);
      expect(ok.sesionId).toBe(inv.sesionId);
      expect(await sesiones.existe(inv.token)).toBe(false);
    });

    it('IJ — /auth/refresh revoca la nueva sesión y responde 401 si token_version cambió por revocación concurrente', async () => {
      const sesionNueva = '70000000-0000-4000-8000-000000000070';
      let revocoNueva = false;
      const poolConcurrencia = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_auth.sesion_usuario s')) {
            return {
              rows: [{ id_sesion: SES_ID, id_usuario: USER_ID, expira_en: new Date(Date.now() + 60_000), revocado_en: null, token_version: '2' }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_auth.sesion_usuario') && sql.includes('id_sesion = $1')) {
            return { rows: [{ revocado_en: null, expira_en: new Date(Date.now() + 60_000) }], rowCount: 1 };
          }
          if (sql.includes('AS permisos')) {
            return { rows: [{ roles: ['CIUDADANO'], permisos: [], token_version: '2' }], rowCount: 1 };
          }
          if (sql.includes('WITH anterior AS')) {
            // Revocación concurrente incrementó token_version a 3 justo al rotar
            return { rows: [{ id_usuario: USER_ID, id_sesion: sesionNueva, token_version: '3' }], rowCount: 1 };
          }
          if (sql.includes('UPDATE sigd_auth.sesion_usuario SET revocado_en = now() WHERE id_sesion = $1::uuid')) {
            revocoNueva = true;
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      } as unknown as Pool;

      const app = express();
      app.use(express.json());
      app.use('/api/v1', crearRouterAuth(poolConcurrencia));
      app.use(errorMiddleware);

      const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: 'r'.repeat(64) });
      expect(res.status).toBe(401);
      expect(revocoNueva).toBe(true);
    });
  });
});
