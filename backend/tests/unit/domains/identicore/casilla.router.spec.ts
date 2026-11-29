import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_1 = '11111111-1111-4111-8111-111111111111';
const USER_2 = '22222222-2222-4222-8222-222222222222';
const NOTIF_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SECRETO = 'secreto-de-prueba-para-jwt-casilla-123456';

function crearFilaBase(overrides: Record<string, unknown> = {}) {
  return {
    id: NOTIF_1,
    usuario_id: USER_1,
    correo_destinatario: 'ciudadano@iestpsuiza.edu.pe',
    cut: 'EXP-2026-000010',
    asunto: 'Resolución Directoral de Prueba',
    tipo_acto: 'Resolución Directoral',
    numero_documento: 'RD N° 015-2026-DG',
    cuerpo: {
      tipo: 'RESOLUCION',
      prioridad: 'ALTA',
      unidadEmisora: 'Dirección General',
      entidadEmisora: 'IESTP Suiza',
      resumenLegal: 'Se resuelve aprobar la solicitud presentada.',
      plazoImpugnacionDiasHabiles: 15,
      nombreArchivoPdf: 'rd-015-2026.pdf',
      tamanoArchivo: '42 KB',
      firmantes: [
        {
          nombre: 'Director General',
          cargo: 'Director',
          fechaFirma: '2026-11-29T10:00:00.000Z',
        },
      ],
    },
    referencia: null,
    estado: 'NO_LEIDO',
    fecha_deposito: '2026-11-29T10:00:00.000Z',
    fecha_lectura: null,
    hash_sha256: 'a'.repeat(64),
    cvd: null,
    id_acuse: null,
    acuse_hash_sha256: null,
    acuse_sellado_tiempo: null,
    documento_url: null,
    creado_en: '2026-11-29T10:00:00.000Z',
    ...overrides,
  };
}

function construirAppPrueba(queryMock: ReturnType<typeof vi.fn>) {
  process.env.AUTH_JWT_SECRET = SECRETO;
  const app = express();
  app.use(express.json());
  app.use('/api/v1', crearRouterCasilla({ query: queryMock } as unknown as Pool));
  app.use(errorMiddleware);
  return app;
}

describe('casilla.router', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filtra por usuario_id, tipo, estado, fechaInicio, fechaFin y busqueda en la bandeja', async () => {
    const fila = crearFilaBase();
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ total: '1' }] })
      .mockResolvedValueOnce({ rows: [fila] });
    const app = construirAppPrueba(query);
    const token = firmarTokenAcceso({ sub: USER_1, roles: ['CIUDADANO'], secreto: SECRETO });

    const res = await request(app)
      .get('/api/v1/casilla/notificaciones')
      .set('Authorization', `Bearer ${token}`)
      .query({
        tipo: 'RESOLUCION',
        estado: 'NO_LEIDO',
        fechaInicio: '2026-11-01',
        fechaFin: '2026-11-30',
        busqueda: 'Directoral',
        page: 1,
        limit: 5,
      });

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].tipo).toBe('RESOLUCION');
    expect(res.body.data[0].prioridad).toBe('ALTA');
    expect(res.body.data[0].actoAdministrativo.firmantes).toHaveLength(1);

    const sqlCount = String(query.mock.calls[0]?.[0] ?? '');
    expect(sqlCount).toContain('usuario_id = $1::uuid');
    expect(sqlCount).not.toContain('usuario_id IS NULL');
    expect(sqlCount).toContain("cuerpo->>'tipo' =");
    expect(sqlCount).toContain('fecha_deposito >=');
    expect(sqlCount).toContain('fecha_deposito <');
  });

  it('rechaza con 403 cuando otro usuario intenta leer, emitir acuse o descargar una notificación ajena', async () => {
    const filaAjena = crearFilaBase({ usuario_id: USER_1 });
    const query = vi.fn().mockResolvedValue({ rows: [filaAjena] });
    const app = construirAppPrueba(query);
    const tokenAjeno = firmarTokenAcceso({ sub: USER_2, roles: ['CIUDADANO'], secreto: SECRETO });

    const resGet = await request(app)
      .get(`/api/v1/casilla/notificaciones/${NOTIF_1}`)
      .set('Authorization', `Bearer ${tokenAjeno}`);
    expect(resGet.status).toBe(403);

    const resAcuse = await request(app)
      .post(`/api/v1/casilla/notificaciones/${NOTIF_1}/acuse`)
      .set('Authorization', `Bearer ${tokenAjeno}`)
      .send({ confirmacionAdministrado: true });
    expect(resAcuse.status).toBe(403);

    const resDoc = await request(app)
      .get(`/api/v1/casilla/notificaciones/${NOTIF_1}/documento/descargar`)
      .set('Authorization', `Bearer ${tokenAjeno}`);
    expect(resDoc.status).toBe(403);
  });

  it('emite el acuse cambiando estado a NOTIFICADO y responde de forma idempotente si ya existe', async () => {
    const filaInicial = crearFilaBase();
    const filaConAcuse = crearFilaBase({
      estado: 'NOTIFICADO',
      fecha_lectura: '2026-11-29T10:05:00.000Z',
      id_acuse: 'ACU-2026-AAAAAAAA',
      acuse_hash_sha256: 'b'.repeat(64),
      acuse_sellado_tiempo: '2026-11-29T10:05:00.000Z',
    });
    const destinatarioRow = {
      nombre_completo: 'María Pérez Quispe',
      id_documento: '74561238',
      tipo_documento: 'DNI',
      correo: 'maria@example.com',
    };

    const query = vi
      .fn()
      // Primera emisión: obtenerNotificacionPropia, obtenerDestinatario, UPDATE
      .mockResolvedValueOnce({ rows: [filaInicial] })
      .mockResolvedValueOnce({ rows: [destinatarioRow] })
      .mockResolvedValueOnce({ rows: [filaConAcuse] })
      // Segunda emisión (idempotente): obtenerNotificacionPropia, obtenerDestinatario
      .mockResolvedValueOnce({ rows: [filaConAcuse] })
      .mockResolvedValueOnce({ rows: [destinatarioRow] });

    const app = construirAppPrueba(query);
    const token = firmarTokenAcceso({ sub: USER_1, roles: ['CIUDADANO'], secreto: SECRETO });

    const res1 = await request(app)
      .post(`/api/v1/casilla/notificaciones/${NOTIF_1}/acuse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmacionAdministrado: true });

    expect(res1.status).toBe(201);
    expect(res1.body.notificacionActualizada.estado).toBe('NOTIFICADO');
    expect(res1.body.data.idAcuse).toBe('ACU-2026-AAAAAAAA');
    expect(res1.body.data.destinatario?.nombresCompletos).toBe('María Pérez Quispe');

    const res2 = await request(app)
      .post(`/api/v1/casilla/notificaciones/${NOTIF_1}/acuse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmacionAdministrado: true });

    expect(res2.status).toBe(200);
    expect(res2.body.data.selladoTiempo).toBe('2026-11-29T10:05:00.000Z');
    expect(res2.body.data.hashSha256Acuse).toBe('b'.repeat(64));
  });

  it('genera PDFs binarios reales (%PDF-) para el documento notificado y para la cédula de acuse', async () => {
    const filaConAcuse = crearFilaBase({
      estado: 'NOTIFICADO',
      id_acuse: 'ACU-2026-AAAAAAAA',
      acuse_hash_sha256: 'b'.repeat(64),
      acuse_sellado_tiempo: '2026-11-29T10:05:00.000Z',
    });
    const destinatarioRow = {
      nombre_completo: 'María Pérez Quispe',
      id_documento: '74561238',
      tipo_documento: 'DNI',
      correo: 'maria@example.com',
    };

    const query = vi
      .fn()
      // documento/descargar: obtenerNotificacionPropia, obtenerDestinatario
      .mockResolvedValueOnce({ rows: [filaConAcuse] })
      .mockResolvedValueOnce({ rows: [destinatarioRow] })
      // acuse/descargar: obtenerNotificacionPropia, obtenerDestinatario
      .mockResolvedValueOnce({ rows: [filaConAcuse] })
      .mockResolvedValueOnce({ rows: [destinatarioRow] });

    const app = construirAppPrueba(query);
    const token = firmarTokenAcceso({ sub: USER_1, roles: ['CIUDADANO'], secreto: SECRETO });

    const resDoc = await request(app)
      .get(`/api/v1/casilla/notificaciones/${NOTIF_1}/documento/descargar`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(resDoc.status).toBe(200);
    expect(resDoc.headers['content-type']).toContain('application/pdf');
    expect((resDoc.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const resAcuse = await request(app)
      .get(`/api/v1/casilla/notificaciones/${NOTIF_1}/acuse/descargar`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(resAcuse.status).toBe(200);
    expect(resAcuse.headers['content-type']).toContain('application/pdf');
    expect((resAcuse.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });
});
