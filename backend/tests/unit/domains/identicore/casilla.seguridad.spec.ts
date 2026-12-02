import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { crearRouterCasilla } from '../../../../src/domains/identicore/casilla.router.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USUARIO_A = '11111111-1111-4111-8111-111111111111';
const USUARIO_B = '22222222-2222-4222-8222-222222222222';
const ID_PROPIO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_AJENO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FILA = {
  id: ID_PROPIO,
  usuario_id: USUARIO_B,
  correo_destinatario: 'b@example.test',
  cut: 'EXP-2026-000001',
  asunto: 'Notificación privada',
  tipo_acto: 'RESOLUCION',
  tipo_casilla: 'RESOLUCION',
  numero_documento: 'RD-1',
  cuerpo: 'Contenido privado' as unknown,
  referencia: null,
  estado: 'NO_LEIDO',
  fecha_deposito: new Date('2026-01-01T00:00:00Z'),
  fecha_lectura: null,
  hash_sha256: null,
  cvd: null,
  id_acuse: null as string | null,
  acuse_hash_sha256: null as string | null,
  acuse_sellado_tiempo: null as Date | null,
  documento_url: 's3://private/documento.pdf' as string | null,
  creado_en: new Date('2026-01-01T00:00:00Z'),
};

function token(sub: string) {
  return firmarTokenAcceso({ sub, sid: `${sub}-session-token`, roles: ['ESTUDIANTE'] });
}

function crearApp(overrides: Partial<typeof FILA> = {}) {
  const fila = { ...FILA, ...overrides };
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('UPDATE sigd_auth.notificacion_casilla') && sql.includes('SET estado')) {
      const autorizada = params[0] === fila.id && params[1] === fila.usuario_id;
      return { rows: autorizada ? [{ ...fila, estado: 'LEIDO', fecha_lectura: new Date('2026-01-02T00:00:00Z') }] : [], rowCount: autorizada ? 1 : 0 };
    }
    if (sql.includes('UPDATE sigd_auth.notificacion_casilla') && sql.includes('SET id_acuse')) {
      if (fila.id_acuse) return { rows: [], rowCount: 0 };
      fila.id_acuse = String(params[0]);
      fila.acuse_hash_sha256 = String(params[1]);
      fila.acuse_sellado_tiempo = new Date(String(params[2]));
      return { rows: [fila], rowCount: 1 };
    }
    if (sql.includes('notificacion_casilla') && sql.includes('COUNT(*)')) {
      return { rows: [{ total: '0', no_leidas: '0' }], rowCount: 1 };
    }
    if (sql.includes('notificacion_casilla')) {
      const scopedId = sql.includes('WHERE id = $1 AND usuario_id = $2');
      const userId = String(params[scopedId ? 1 : 0] ?? '');
      const notificationId = scopedId ? String(params[0] ?? '') : '';
      const authorized = userId === fila.usuario_id && (!notificationId || notificationId === fila.id);
      return { rows: authorized ? [fila] : [], rowCount: authorized ? 1 : 0 };
    }
    if (sql.includes('sesion_usuario')) {
      const sid = String(params[0] ?? '');
      const userId = sid.replace('-session-token', '');
      return { rows: [{ id_usuario: userId, expira_en: new Date(Date.now() + 60_000), revocado_en: null, activo: true, bloqueado_hasta: null }], rowCount: 1 };
    }
    if (sql.includes('usuario_rol')) return { rows: [{ rol_codigo: 'CIUDADANO', vigente: true, permiso_codigo: null }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1', crearRouterCasilla({ query } as unknown as Pool));
  app.use(errorMiddleware);
  return { app, query };
}

describe('seguridad de Casilla Electrónica', () => {
  it('rechaza ausencia de JWT e ignora la identidad indicada por el cliente', async () => {
    const { app, query } = crearApp();
    const response = await request(app).get('/api/v1/casilla/notificaciones').set('x-usuario-id', USUARIO_B);
    expect(response.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('filtra bandeja y estadísticas por propietario y excluye filas sin dueño', async () => {
    const { app, query } = crearApp();
    await request(app).get('/api/v1/casilla/notificaciones').set('Authorization', `Bearer ${token(USUARIO_A)}`);
    await request(app).get('/api/v1/casilla/estadisticas').set('Authorization', `Bearer ${token(USUARIO_A)}`);
    const calls = query.mock.calls.filter(([sql]) => String(sql).includes('notificacion_casilla'));
    expect(calls.length).toBeGreaterThan(0);
    for (const [sql, params] of calls) {
      expect(String(sql)).toContain('usuario_id =');
      expect(String(sql)).not.toContain('usuario_id IS NULL');
      expect(params?.[0]).toBe(USUARIO_A);
    }
  });

  it('aplica filtros de estado, tipo y fechas en la consulta del propietario', async () => {
    const { app, query } = crearApp();
    const response = await request(app).get('/api/v1/casilla/notificaciones')
      .query({ estado: 'NOTIFICADO', tipo: 'RESOLUCION', fechaInicio: '2026-01-01', fechaFin: '2026-01-31' })
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(200);
    const consulta = query.mock.calls.find(([sql]) => String(sql).includes('FROM sigd_auth.notificacion_casilla') && String(sql).includes('COUNT(*)'));
    expect(String(consulta?.[0])).toContain('id_acuse IS NOT NULL');
    expect(String(consulta?.[0])).toContain("THEN 'RESOLUCION'");
    expect(String(consulta?.[0])).toContain("ELSE 'OTRO' END = $2");
    expect(String(consulta?.[0])).toContain('fecha_deposito >=');
    expect(String(consulta?.[0])).toContain('fecha_deposito <');
    expect(consulta?.[1]).toEqual([USUARIO_B, 'RESOLUCION', '2026-01-01', '2026-01-31']);
  });

  it.each([
    ['get', '/no-es-uuid'],
    ['patch', '/no-es-uuid/lectura'],
    ['post', '/no-es-uuid/acuse'],
    ['get', '/no-es-uuid/documento/descargar'],
    ['get', '/no-es-uuid/acuse/descargar'],
    ['get', '/id%ZZ'],
  ] as const)('rechaza un identificador inválido en %s %s sin consultar PostgreSQL', async (method, sufijo) => {
    const { app, query } = crearApp();
    const response = await request(app)[method](`/api/v1/casilla/notificaciones${sufijo}`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      invalidParams: [{ name: 'id', reason: expect.any(String) }],
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('usa la misma clasificación en la proyección y el filtro y parametriza el número documental', async () => {
    const { app, query } = crearApp({ tipo_acto: 'Notificación Observación', tipo_casilla: 'NOTIFICACION_OBSERVACION' });
    const response = await request(app).get('/api/v1/casilla/notificaciones')
      .query({ tipo: 'NOTIFICACION_OBSERVACION', busqueda: 'RD-1' }).set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(200);
    expect(response.body.data[0]).toMatchObject({ tipo: 'NOTIFICACION_OBSERVACION', numeroDocumento: 'RD-1' });
    const [[conteo, params], [listado]] = query.mock.calls.filter(([sql]) => sql.includes('notificacion_casilla'));
    expect(conteo).toContain('numero_documento ILIKE $3');
    expect(listado).toContain('numero_documento ILIKE $3');
    expect(params).toEqual([USUARIO_B, 'NOTIFICACION_OBSERVACION', '%RD-1%']);
    const clasificacion = conteo.match(/CASE [\s\S]+?ELSE 'OTRO' END/)?.[0];
    expect(clasificacion).toContain("ARRAY['NOTIFICACION DE OBSERVACION%', 'NOTIFICACION OBSERVACION%']");
    expect(listado).toContain(`${clasificacion} AS tipo_casilla`);
  });

  it.each([
    ['detalle', 'get', `/api/v1/casilla/notificaciones/${ID_AJENO}`],
    ['lectura', 'patch', `/api/v1/casilla/notificaciones/${ID_AJENO}/lectura`],
    ['acuse', 'post', `/api/v1/casilla/notificaciones/${ID_AJENO}/acuse`],
    ['descarga de documento', 'get', `/api/v1/casilla/notificaciones/${ID_AJENO}/documento/descargar`],
    ['descarga de acuse', 'get', `/api/v1/casilla/notificaciones/${ID_AJENO}/acuse/descargar`],
  ])('rechaza acceso ajeno al %s', async (_name, method, path) => {
    const { app, query } = crearApp();
    const client = request(app);
    const response = await (method === 'patch' ? client.patch(path) : method === 'post' ? client.post(path) : client.get(path))
      .set('Authorization', `Bearer ${token(USUARIO_A)}`);
    expect(response.status).toBe(404);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('usuario_id ='))).toBe(true);
  });

  it('no crea una URL de descarga antes de comprobar propietario y documento real', async () => {
    const { app, query } = crearApp({ documento_url: 'https://external.test/private.pdf' });
    const response = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}/documento/descargar`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(404);
    expect(response.body.downloadUrl).toBeUndefined();
    expect(query.mock.calls.some(([sql]) => String(sql).includes('usuario_id ='))).toBe(true);
  });

  it('permite al propietario ver su notificación y obtener la URL del documento registrado', async () => {
    const { app, query } = crearApp();
    const detalle = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    const descarga = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}/documento/descargar`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);

    expect(detalle.status).toBe(200);
    expect(detalle.headers['cache-control']).toBe('no-store, private');
    expect(detalle.body.actoAdministrativo.hashIntegridadSha256).toBe('');
    expect(detalle.body.actoAdministrativo.cvd).toBe('');
    expect(detalle.body.actoAdministrativo.firmantes).toEqual([]);
    expect(descarga.status).toBe(200);
    expect(descarga.body.downloadUrl).toBe('/api/v1/storage/download/private/documento.pdf');
    expect(query.mock.calls.filter(([sql]) => String(sql).includes('notificacion_casilla'))
      .every(([sql]) => String(sql).includes('usuario_id ='))).toBe(true);
  });

  it('devuelve la notificación completa tras marcar lectura para mantener el modal sincronizado', async () => {
    const { app } = crearApp();
    const response = await request(app).patch(`/api/v1/casilla/notificaciones/${ID_PROPIO}/lectura`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(200);
    expect(response.body.id).toBe(ID_PROPIO);
    expect(response.body.estado).toBe('LEIDO');
    expect(response.body.actoAdministrativo.numeroDocumento).toBe(FILA.numero_documento);
    expect(response.body.acuse).toBeNull();
  });

  it('genera el PDF del acuse existente solo para el propietario', async () => {
    const { app } = crearApp({
      id_acuse: 'ACU-2026-A1B2C3D4',
      acuse_hash_sha256: 'a'.repeat(64),
      acuse_sellado_tiempo: new Date('2026-01-02T00:00:00Z'),
    });
    const propio = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}/acuse/descargar`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    const ajeno = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}/acuse/descargar`)
      .set('Authorization', `Bearer ${token(USUARIO_A)}`);

    expect(propio.status).toBe(200);
    expect(propio.headers['content-type']).toContain('application/pdf');
    expect(propio.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(ajeno.status).toBe(404);
  });

  it('no inventa identidad ni CVD para un acuse persistido sin esos metadatos', async () => {
    const { app } = crearApp({ id_acuse: 'ACU-REAL', acuse_hash_sha256: 'a'.repeat(64) });
    const response = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(200);
    expect(response.body.acuse.destinatario.numeroDocumento).toBe('No registrado');
    expect(response.body.acuse.destinatario.direccionCasilla).toBe(FILA.correo_destinatario);
    expect(response.body.acuse.cvdAcuse).toBe('');
  });

  it('clasifica una resolución con su nombre documental completo', async () => {
    const { app } = crearApp({ tipo_acto: 'Resolución Directoral' });
    const response = await request(app).get(`/api/v1/casilla/notificaciones/${ID_PROPIO}`)
      .set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(response.status).toBe(200);
    expect(response.body.tipo).toBe('RESOLUCION');
  });

  it('lista un PENDIENTE histórico y lo incluye en el conteo de no leídas con la misma condición', async () => {
    const { app, query } = crearApp({
      estado: 'PENDIENTE', tipo_acto: 'NOTIFICACION_OBSERVACION',
      tipo_casilla: 'NOTIFICACION_OBSERVACION',
      cuerpo: { cuerpo: 'Texto histórico de la observación' },
    });
    const auth = `Bearer ${token(USUARIO_B)}`;
    const listado = await request(app).get('/api/v1/casilla/notificaciones')
      .query({ estado: 'NO_LEIDO' }).set('Authorization', auth);
    const stats = await request(app).get('/api/v1/casilla/estadisticas').set('Authorization', auth);

    expect(listado.body.data[0]).toMatchObject({
      estado: 'NO_LEIDO', tipo: 'NOTIFICACION_OBSERVACION',
      actoAdministrativo: { resumenLegal: 'Texto histórico de la observación' },
    });
    expect(stats.status).toBe(200);
    const consultas = query.mock.calls.filter(([sql]) => sql.includes('notificacion_casilla'));
    expect(consultas).toHaveLength(3);
    for (const [sql] of consultas) {
      expect(sql).toContain("estado IN ('NO_LEIDO', 'PENDIENTE', 'NOTIFICADO') AND id_acuse IS NULL");
    }
  });

  it.each([{ body: {} }, { body: { confirmacionAdministrado: false } }, { body: { confirmacionAdministrado: 'true' } }])(
    'rechaza la primera emisión sin confirmación booleana afirmativa ($body)', async ({ body }) => {
      const { app, query } = crearApp();
      const response = await request(app).post(`/api/v1/casilla/notificaciones/${ID_PROPIO}/acuse`)
        .set('Authorization', `Bearer ${token(USUARIO_B)}`).send(body);
      expect(response.status).toBe(400);
      expect(response.body.invalidParams).toEqual([
        { name: 'confirmacionAdministrado', reason: expect.any(String) },
      ]);
      expect(query.mock.calls.some(([sql]) => sql.includes('SET id_acuse'))).toBe(false);
    },
  );

  it('devuelve el mismo acuse al repetir la solicitud sin cuerpo y sin volver a escribir', async () => {
    const { app, query } = crearApp();
    const endpoint = `/api/v1/casilla/notificaciones/${ID_PROPIO}/acuse`;
    const primero = await request(app).post(endpoint).set('Authorization', `Bearer ${token(USUARIO_B)}`)
      .send({ confirmacionAdministrado: true, notificacionId: ID_PROPIO, metadataCliente: { navegador: 'test' } });
    const segundo = await request(app).post(endpoint).set('Authorization', `Bearer ${token(USUARIO_B)}`);
    expect(primero.status).toBe(201);
    expect(segundo.status).toBe(200);
    expect(segundo.body.data.idAcuse).toBe(primero.body.data.idAcuse);
    expect(segundo.body.data.hashSha256Acuse).toBe(primero.body.data.hashSha256Acuse);
    expect(segundo.body.data.timestampGeneracionIso).toBe(primero.body.data.timestampGeneracionIso);
    expect(segundo.body.data.cvdAcuse).toBe('');
    expect(segundo.body.data.selladoTiempo).toBe(segundo.body.data.timestampGeneracionIso);
    expect(segundo.body.data.hashSha256).toBe(segundo.body.data.hashSha256Acuse);
    expect(segundo.body.notificacionActualizada).toMatchObject({
      id: ID_PROPIO, estado: 'NOTIFICADO', acuse: { idNotificacion: ID_PROPIO, fechaEfectoLegal: 'No registrada' },
    });
    expect(query.mock.calls.filter(([sql]) => sql.includes('SET id_acuse'))).toHaveLength(1);
  });
});
