import { createHash } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { crearFirmaRouter } from '../../../../src/domains/docucore/firma.controller.js';
import { ServicioFirmaService } from '../../../../src/domains/docucore/firma.service.js';
import { InMemoryFirmaSessionStore } from '../../../../src/domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from '../../../../src/domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from '../../../../src/domains/docucore/refirmaGateway.service.js';
import { generarVistaPreviaDocumentoPdf } from '../../../../src/domains/docucore/documentosEditor.service.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_DIRECTOR = '11111111-1111-4111-8111-111111111111';
const USER_TERCERO = '22222222-2222-4222-8222-222222222222';
const DOC_ID = '33333333-3333-4333-8333-333333333333';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';

describe('IMP-04 C1 — Integración inicial DocuCore M42 ↔ ReFirma / DNIe', () => {
  it('inicia sesión vinculada a documento/firmante/versión/hash, entrega PDF exacto, bloquea terceros y revoca al cancelar sin consumir correlativo', async () => {
    let ahoraMs = Date.now();
    const sesiones = new InMemoryFirmaSessionStore(() => ahoraMs);
    const almacen = new InMemoryAlmacenDocumentosFirmables(sesiones);
    const pasarela = new RefirmaGatewayService({
      hostsPermitidos: ['localhost', '127.0.0.1'],
      exigirHttps: false,
    });
    const servicio = new ServicioFirmaService({ sesiones, almacen, pasarela });

    const basePoolParaPdf = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: INST_ID, nombre: 'IESTP Suiza', abreviatura: 'IESTP SUIZA', ruc: '20493237123' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return { rows: [{ nombre: 'Director Demo', cargo: 'Director General', area_codigo: 'DG', area_nombre: 'Dirección General' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const numeroOficial = 'MEM-2099-DG-0001';
    const pdfEsperado = await generarVistaPreviaDocumentoPdf(
      basePoolParaPdf,
      {
        tipoCodigo: 'MEMORANDUM',
        areaEmisoraCodigo: 'DG',
        autoridadEmisoraId: USER_DIRECTOR,
        firmanteId: USER_DIRECTOR,
        destinatario: 'Secretaría Académica (SEC)',
        asunto: 'Memorándum C1 ReFirma',
        cuerpo: '<p>Contenido aprobado C1.</p>',
        fechaDocumento: '2026-11-28',
      },
      USER_DIRECTOR,
      { esBorrador: false, numeroOficial: `${numeroOficial} [PRUEBA TÉCNICA — PLANTILLA NO RATIFICADA]` },
    );

    const eventosRegistrados: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('AS permisos')) {
          const uid = String(params?.[0] ?? '');
          return {
            rows: [{
              roles: uid === USER_DIRECTOR ? ['DIRECTOR'] : ['MESA_PARTES'],
              permisos: uid === USER_DIRECTOR ? [{ codigo: 'FIRMA_FIRMAR', ambito: 'GLOBAL', areaId: null }] : [],
              unidad_organica_id: null,
              contexto_activo_id: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
          const uid = String(params?.[0] ?? '');
          return {
            rows: [{
              nombre: uid === USER_DIRECTOR ? 'Director Demo' : 'Tercero Operador',
              documento: uid === USER_DIRECTOR ? '00000001' : '00000002',
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('sigd_org.encargatura_despacho') || sql.includes('sigd_org.facultad_despacho')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('sigd_org.usuario_rol') && sql.includes("codigo = 'DIRECTOR'")) {
          const uid = String(params?.[0] ?? '');
          return { rows: uid === USER_DIRECTOR ? [{ ok: true }] : [], rowCount: uid === USER_DIRECTOR ? 1 : 0 };
        }
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_doc.documento_institucional')) {
          return {
            rows: [{
              documento_id: DOC_ID,
              institucion_id: INST_ID,
              tipo_codigo: 'MEMORANDUM',
              area_emisora_codigo: 'DG',
              creado_por: USER_DIRECTOR,
              autoridad_emisora_id: USER_DIRECTOR,
              emisor_nombre: 'Director Demo',
              emisor_cargo: 'Director General',
              destinatario: 'Secretaría Académica (SEC)',
              cargo_destinatario: null,
              destinatarios_multiples: [],
              asunto: 'Memorándum C1 ReFirma',
              referencia: null,
              cut_referencia: null,
              expediente_id: null,
              cuerpo: '<p>Contenido aprobado C1.</p>',
              antecedentes: null,
              conclusiones: null,
              estado: 'RESERVADO_PARA_FIRMA',
              numero_correlativo: 1,
              numero_oficial: numeroOficial,
              sha256_pdf: pdfEsperado.sha256,
              fecha_documento: '2026-11-28',
              version: 2,
              actualizado_en: '2026-11-28T18:00:00Z',
              estructura_json: JSON.stringify({ plantillaVersion: 1, firmanteId: USER_DIRECTOR }),
              preparacion_json: JSON.stringify({
                versionAprobada: 2,
                esPruebaSintetica: true,
                firmantes: [{ orden: 1, usuarioId: USER_DIRECTOR, nombre: 'Director Demo', cargo: 'Director General', areaCodigo: 'DG', obligatorio: true, estadoFirma: 'PENDIENTE' }],
              }),
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: INST_ID, nombre: 'IESTP Suiza', abreviatura: 'IESTP SUIZA', ruc: '20493237123' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
          return { rows: [{ nombre: 'Director Demo', cargo: 'Director General', area_codigo: 'DG', area_nombre: 'Dirección General' }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO sigd_doc.documento_institucional_evento')) {
          eventosRegistrados.push(sql);
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api/v1/firma', crearFirmaRouter(servicio, pool, { obtenerActor: vi.fn(async () => null) }));
    app.use(errorMiddleware);

    const tokDir = firmarTokenAcceso({ sub: USER_DIRECTOR, roles: ['DIRECTOR'] });
    const tokTercero = firmarTokenAcceso({ sub: USER_TERCERO, roles: ['MESA_PARTES'] });

    // 1. Tercero sin autorización no puede iniciar firma -> 403
    const resTercero = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`)
      .set('Authorization', `Bearer ${tokTercero}`)
      .send({ hostPublico: 'http://localhost:3008' });
    expect(resTercero.status).toBe(403);

    // 2. Director autorizado inicia sesión vinculada a documento, versión 2 y SHA-256 exacto
    const resIni = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ hostPublico: 'http://localhost:3008' });
    expect(resIni.status).toBe(200);
    expect(resIni.body.hashDocumento).toBe(pdfEsperado.sha256);
    expect(resIni.body.versionAprobada).toBe(2);
    expect(resIni.body.numeroOficial).toBe(numeroOficial);
    expect(resIni.body.uriProtocolar).toMatch(/^refirma:\/\/sign\?arguments=\[/);
    expect(resIni.body.emisionBloqueadaSinValidacionCriptografica).toBe(true);
    expect(resIni.body.validacionCriptografica).toBe(false);

    // 3. Descarga temporal entrega exactamente los bytes autorizados (SHA-256 bit-a-bit idéntico)
    const tokenSesion = String(resIni.body.token);
    const resDescarga = await request(app)
      .get(`/api/v1/firma/documento/${DOC_ID}?token=${encodeURIComponent(tokenSesion)}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(resDescarga.status).toBe(200);
    const shaDescargado = createHash('sha256').update(resDescarga.body as Buffer).digest('hex');
    expect(shaDescargado).toBe(pdfEsperado.sha256);

    // 4. Tercero no puede cancelar ni apropiarse de la sesión -> 403 y la sesión sigue viva
    const resCancelTercero = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/cancelar-sesion`)
      .set('Authorization', `Bearer ${tokTercero}`)
      .send({ token: tokenSesion });
    expect(resCancelTercero.status).toBe(403);
    expect(await servicio.sesionActiva(tokenSesion)).toBe(true);

    // 5. El propio firmante cancela la sesión -> token queda invalidado, descarga 404 y no consume correlativo
    const resCancelOk = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/cancelar-sesion`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ token: tokenSesion });
    expect(resCancelOk.status).toBe(200);
    expect(resCancelOk.body.correlativoPreservado).toBe(true);

    // 6. Reutilizar sesión cancelada (descarga o cancelación) es rechazado
    const resReusoDesc = await request(app).get(`/api/v1/firma/documento/${DOC_ID}?token=${encodeURIComponent(tokenSesion)}`);
    expect(resReusoDesc.status).toBe(404);
    const resReusoCancel = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/cancelar-sesion`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ token: tokenSesion });
    expect(resReusoCancel.status).toBe(409);
    expect(String(JSON.stringify(resReusoCancel.body))).toContain('ERR-FIR-409');

    // 7. Reintentar nueva sesión tras cancelar y probar expiración por TTL (> 300s)
    const resIni2 = await request(app)
      .post(`/api/v1/firma/docucore/${DOC_ID}/iniciar`)
      .set('Authorization', `Bearer ${tokDir}`)
      .send({ hostPublico: 'http://localhost:3008' });
    expect(resIni2.status).toBe(200);
    expect(resIni2.body.numeroOficial).toBe(numeroOficial);
    ahoraMs += 301_000;
    const resExpirada = await request(app).get(
      `/api/v1/firma/documento/${DOC_ID}?token=${encodeURIComponent(String(resIni2.body.token))}`,
    );
    expect(resExpirada.status).toBe(404);
    expect(eventosRegistrados.length).toBeGreaterThanOrEqual(3);
  });
});
