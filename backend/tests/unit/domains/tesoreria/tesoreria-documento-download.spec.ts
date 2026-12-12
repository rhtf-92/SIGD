import express from 'express';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import { crearRouterTesoreria } from '../../../../src/domains/tesoreria/tesoreria.router.js';
import { registrarComprobantePagoDocumento } from '../../../../src/domains/tesoreria/comprobantePagoPdf.service.js';

const secreto = 'solo-prueba-unitaria-descarga-tesoreria-clave-larga';
const tesoreroId = '11111111-1111-4111-8111-111111111111';
const personaId = '22222222-2222-4222-8222-222222222222';
const docId = '33333333-3333-4333-8333-333333333333';

function montarAppTesoreria(docRow: Record<string, unknown> | null, roles = ['TESORERO'], permisos = ['TESORERIA_LEER']) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('sigd_auth.cuenta_usuario cu')) {
      return { rows: [{ roles, permisos: permisos.map((codigo) => ({ codigo, ambito: 'GLOBAL', areaId: null })), unidad_organica_id: null }] };
    }
    if (sql.includes('json_agg(DISTINCT r.codigo')) {
      return { rows: [{ roles, permisos: permisos.map((codigo) => ({ codigo, ambito: 'GLOBAL', areaId: null })) }] };
    }
    if (sql.includes('SELECT id_persona FROM sigd_auth.cuenta_usuario')) {
      return { rows: [{ id_persona: personaId }] };
    }
    if (sql.includes('to_regclass')) {
      return { rows: [{ tabla: 'sigd_tes.orden_pago' }] };
    }
    if (sql.includes('FROM sigd_tes.documento d')) {
      return { rows: docRow ? [docRow] : [] };
    }
    return { rows: [] };
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/tesoreria', crearRouterTesoreria({ query, connect: vi.fn() } as unknown as Pool));
  app.use(errorMiddleware);
  const token = firmarTokenAcceso({ sub: tesoreroId, roles, expiraSegundos: 900, secreto });
  return { app, token, query };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Bloque 5 · Integridad MinIO y manejo de errores en descargas de Tesorería', () => {
  it('mantiene 404/403 antes de sondear MinIO cuando el documento no pertenece o no está autorizado', async () => {
    vi.stubEnv('AUTH_JWT_SECRET', secreto);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { app, token } = montarAppTesoreria(null);

    const res = await request(app)
      .get(`/api/v1/tesoreria/documentos/${docId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NO_ENCONTRADO');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('devuelve 404 DOCUMENTO_NO_DISPONIBLE_EN_STORAGE cuando el objeto falta físicamente en MinIO', async () => {
    vi.stubEnv('AUTH_JWT_SECRET', secreto);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    const { app, token } = montarAppTesoreria({
      id: docId,
      nombre: 'DEMO-RC-2026-000209.pdf',
      bucket: 'sigd-expedientes',
      clave: 'tesoreria/recibos/DEMO-RC-2026-000209.pdf',
      sha256: 'a'.repeat(64),
    });

    const res = await request(app)
      .get(`/api/v1/tesoreria/documentos/${docId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('DOCUMENTO_NO_DISPONIBLE_EN_STORAGE');
    expect(res.body.detail).toContain('archivo físico no se encuentra disponible');
  });

  it('devuelve 503 STORAGE_NO_DISPONIBLE cuando MinIO no responde o devuelve error 5xx', async () => {
    vi.stubEnv('AUTH_JWT_SECRET', secreto);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    const { app, token } = montarAppTesoreria({
      id: docId,
      nombre: 'RC-2026-000239.pdf',
      bucket: 'sigd-expedientes',
      clave: 'tesoreria/recibos/real.pdf',
      sha256: 'b'.repeat(64),
    });

    const res = await request(app)
      .get(`/api/v1/tesoreria/documentos/${docId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STORAGE_NO_DISPONIBLE');
  });

  it('emite URL firmada cuando MinIO confirma existencia vía HEAD 200', async () => {
    vi.stubEnv('AUTH_JWT_SECRET', secreto);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.method).toBe('HEAD');
      return new Response(null, { status: 200 });
    }));
    const { app, token } = montarAppTesoreria({
      id: docId,
      nombre: 'RC-EXP-2026-000239.pdf',
      bucket: 'sigd-expedientes',
      clave: 'tesoreria/recibos/real.pdf',
      sha256: 'c'.repeat(64),
    });

    const res = await request(app)
      .get(`/api/v1/tesoreria/documentos/${docId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.nombre).toBe('RC-EXP-2026-000239.pdf');
    expect(String(res.body.url)).toContain('X-Amz-Signature=');
  });

  it('registrarComprobantePagoDocumento rechaza con 503 sin insertar fila huérfana si falla PUT en MinIO', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('error', { status: 500 })));
    const clientQuery = vi.fn();
    const client = { query: clientQuery } as unknown as PoolClient;

    await expect(
      registrarComprobantePagoDocumento(client, tesoreroId, {
        numeroRecibo: '32',
        referencia: 'REC-000032',
        codigoOrden: 'OP-EXP-2026-000239',
        cut: 'EXP-2026-000239',
        procedimiento: 'SUZ26-006 - Certificado de Inglés',
        concepto: 'Derecho de trámite',
        solicitanteNombre: 'Ciudadano Prueba',
        solicitanteDocumento: '78945111',
        importe: '100.00',
        moneda: 'PEN',
        medio: 'CAJA',
        medioDetalle: 'Caja Tesorería',
        estado: 'VERIFICADO',
        fechaOperacion: new Date('2026-11-24T12:00:00Z'),
        demostracion: true,
      }),
    ).rejects.toMatchObject({ status: 503, code: 'STORAGE_NO_DISPONIBLE' });

    expect(clientQuery).not.toHaveBeenCalled();
  });

  it('registrarComprobantePagoDocumento registra la fila en sigd_tes.documento tras PUT 200', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const clientQuery = vi.fn(async () => ({ rows: [{ id: docId }] }));
    const client = { query: clientQuery } as unknown as PoolClient;

    const resultado = await registrarComprobantePagoDocumento(client, tesoreroId, {
      numeroRecibo: '32',
      referencia: 'REC-000032',
      codigoOrden: 'OP-EXP-2026-000239',
      cut: 'EXP-2026-000239',
      procedimiento: 'SUZ26-006 - Certificado de Inglés',
      concepto: 'Derecho de trámite',
      solicitanteNombre: 'Ciudadano Prueba',
      solicitanteDocumento: '78945111',
      importe: '100.00',
      moneda: 'PEN',
      medio: 'CAJA',
      medioDetalle: 'Caja Tesorería',
      estado: 'VERIFICADO',
      fechaOperacion: new Date('2026-11-24T12:00:00Z'),
      demostracion: true,
    });

    expect(resultado.documentoId).toBe(docId);
    expect(resultado.sha256).toHaveLength(64);
    expect(resultado.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(clientQuery).toHaveBeenCalledOnce();
  });
});
