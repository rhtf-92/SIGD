import { afterEach, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { construirApp } from '../../src/app.js';
import { firmarTokenAcceso } from '../../src/core/auth/jwt.service.js';

describe('App Routing & Health Verification', () => {
  const codigoCvdSembrado = 'CVD-2026-RD-000142-A4F2';
  const codigoCvdDemoSembrado = 'CVD-2026-RD-000412-892F';
  const codigoCvdDemoGenerado = 'CVD-2026-RD-000001-A3F2';
  const hashCvdDemoSembrado = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  let hashCvdDemoGenerado = '';
  const fakePool = {
    query: async (sql: string, valores?: unknown[]) => {
      if (sql.includes('INSERT INTO sigd_doc.firma_digital_demo')) {
        hashCvdDemoGenerado = String(valores?.[7] ?? '');
        return {
          rows: [{
            cvd: valores?.[0],
            sha256_firmado: hashCvdDemoGenerado,
            fecha_sello_tsa: new Date('2026-01-01T17:00:00.000Z'),
          }],
          rowCount: 1,
        };
      }
      if (
        sql.includes('WITH firmado AS') &&
        valores?.[0] === codigoCvdDemoGenerado
      ) {
        return {
          rows: [{
            cvd: codigoCvdDemoGenerado,
            sha256_firmado: hashCvdDemoGenerado,
            firmante: 'Firma simulada (solo desarrollo)',
            fecha_sello_tsa: new Date('2026-01-01T17:00:00.000Z'),
            estado: 'DEMO_SIN_VALIDEZ_LEGAL',
            s3_bucket: null,
            s3_key: null,
            numero_documento: 'RD N.° 000001-2026-DG-IESTP-SUIZA',
            asunto: 'Resolución de prueba',
            es_demo: true,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('WITH firmado AS') && valores?.[0] === codigoCvdDemoSembrado) {
        return {
          rows: [{
            cvd: codigoCvdDemoSembrado,
            sha256_firmado: hashCvdDemoSembrado,
            firmante: 'Firma simulada (solo desarrollo)',
            fecha_sello_tsa: new Date('2026-01-01T17:00:00.000Z'),
            estado: 'DEMO_SIN_VALIDEZ_LEGAL',
            s3_bucket: null,
            s3_key: null,
            numero_documento: 'RD N.° 0412-2026-DG-IESTP-SUIZA',
            asunto: 'Confiere título profesional técnico.',
            es_demo: true,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('WITH firmado AS') && valores?.[0] === codigoCvdSembrado) {
        return {
          rows: [{
            cvd: codigoCvdSembrado,
            sha256_firmado: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
            firmante: 'Dirección General IESTP Suiza',
            fecha_sello_tsa: new Date('2026-01-01T12:00:00.000Z'),
            estado: 'FIRMADO_DIGITALMENTE',
            s3_bucket: 'sigd-docs',
            s3_key: `notificaciones/${codigoCvdSembrado}.pdf`,
            numero_documento: 'RD N.° 0142-2026-DG-IESTP-SUIZA',
            asunto: 'Notificación de Resolución Directoral de Matrícula',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
  } as unknown as Pool;

  const app = construirApp(fakePool);
  const tokenAdministrador = firmarTokenAcceso({
    sub: '00000000-0000-4000-8000-000000000001',
    roles: ['ADMINISTRADOR'],
  });
  const conSesionAdministrador = (ruta: string) =>
    request(app).get(ruta).set('Authorization', `Bearer ${tokenAdministrador}`);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('GET /health responde 200 con estado UP', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('UP');
    expect(res.body).toHaveProperty('timestamp');
  });

  it('GET /ready responde 200 con estado READY', async () => {
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.estado).toBe('READY');
  });

  it('POST /api/v1/auth/login responde con error de validacion estructurado si falta body', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({});
    // No debe lanzar un 500 fatal de ruta no encontrada ni de sintaxis
    expect([400, 422]).toContain(res.status);
    expect(res.body).toHaveProperty('title');
  });

  it('GET /api/v1/admin/organigrama/arbol responde adecuadamente con 200', async () => {
    const res = await request(app).get('/api/v1/admin/organigrama/arbol');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET /api/v1/validador/cvd/:codigo responde ante formato CVD', async () => {
    const res = await request(app).get('/api/v1/validador/cvd/CVD-INEXISTENTE-123');
    // Puede responder 404 (no encontrado) o 400 pero no 500
    expect([400, 404]).toContain(res.status);
  });

  it('GET /api/v1/validador/cvd/:codigo verifica el CVD disponible en los datos de ejemplo', async () => {
    const res = await request(app).get(`/api/v1/validador/cvd/${codigoCvdSembrado}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      valido: true,
      esValido: true,
      cvd: codigoCvdSembrado,
      documento: {
        numeroDocumento: 'RD N.° 0142-2026-DG-IESTP-SUIZA',
        asunto: 'Notificación de Resolución Directoral de Matrícula',
      },
    });
  });

  it('POST de firma demo persiste el CVD y permite consultarlo sin declararlo legalmente válido', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('ENABLE_CVD_DEMO', 'true');

    const registro = await request(app)
      .post('/api/v1/firma/mock-completion')
      .send({
        documentoId: '1',
        anio: 2026,
        tipoActo: 'RD',
        numeroDocumento: 'RD N.° 000001-2026-DG-IESTP-SUIZA',
        asunto: 'Resolución de prueba',
        hashSha256: `a3f2${'0'.repeat(60)}`,
      });

    expect(registro.status).toBe(201);
    expect(registro.body).toMatchObject({
      cvd: codigoCvdDemoGenerado,
      esDemo: true,
      estado: 'DEMO_SIN_VALIDEZ_LEGAL',
    });
    expect(registro.body.sha256_firmado).toMatch(/^[a-f0-9]{64}$/);

    const verificacion = await request(app)
      .get(`/api/v1/validador/cvd/${codigoCvdDemoGenerado}`);

    expect(verificacion.status).toBe(200);
    expect(verificacion.body).toMatchObject({
      esValido: false,
      esDemo: true,
      cvd: codigoCvdDemoGenerado,
      documento: {
        numeroDocumento: 'RD N.° 000001-2026-DG-IESTP-SUIZA',
        asunto: 'Resolución de prueba',
        hashIntegridadSha256: registro.body.sha256_firmado,
      },
    });
  });

  it('POST de firma demo se rechaza en producción incluso con la bandera activada', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('ENABLE_CVD_DEMO', 'true');

    const res = await request(app)
      .post('/api/v1/firma/mock-completion')
      .send({
        documentoId: '1',
        anio: 2026,
        tipoActo: 'RD',
        numeroDocumento: 'RD N.° 000001-2026-DG-IESTP-SUIZA',
        asunto: 'Resolución de prueba',
        hashSha256: `a3f2${'0'.repeat(60)}`,
      });

    expect(res.status).toBe(403);
  });

  it('GET del ejemplo CVD-2026-RD-000412-892F lo identifica claramente como demo', async () => {
    const res = await request(app).get(`/api/v1/validador/cvd/${codigoCvdDemoSembrado}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      esValido: false,
      esDemo: true,
      cvd: codigoCvdDemoSembrado,
      documento: {
        numeroDocumento: 'RD N.° 0412-2026-DG-IESTP-SUIZA',
        asunto: 'Confiere título profesional técnico.',
        hashIntegridadSha256: hashCvdDemoSembrado,
      },
    });
  });

  it('GET /api/v1/admin/auditoria/bitacora responde con registros paginados', async () => {
    const res = await conSesionAdministrador('/api/v1/admin/auditoria/bitacora');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('total');
    expect(res.body).toHaveProperty('registros');
  });

  it('GET /api/v1/admin/roles-permisos responde con roles y permisos', async () => {
    const res = await conSesionAdministrador('/api/v1/admin/roles-permisos');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('roles');
  });

  it('PUT /api/v1/admin/roles-permisos exige sesión administrativa y acepta la matriz', async () => {
    const res = await request(app)
      .put('/api/v1/admin/roles-permisos')
      .set('Authorization', `Bearer ${tokenAdministrador}`)
      .send({
        rolId: '00000000-0000-4000-8000-000000000001',
        permisoIds: ['00000000-0000-4000-8000-000000000002'],
      });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
  });

  it('GET /api/v1/admin/maestras/sede responde con sedes institucionales', async () => {
    const res = await conSesionAdministrador('/api/v1/admin/maestras/sede');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('sedes');
  });

  it('GET /api/v1/admin/maestras/tipo-documento responde con tipos documentales', async () => {
    const res = await conSesionAdministrador('/api/v1/admin/maestras/tipo-documento');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('POST /api/v1/storage/presigned-url exige autenticación', async () => {
    const res = await request(app).post('/api/v1/storage/presigned-url').send({});
    expect(res.status).toBe(401);
  });

  it('PUT /api/v1/storage/upload-binario exige autenticación', async () => {
    const res = await request(app).put('/api/v1/storage/upload-binario').send(Buffer.from('%PDF-1.0'));
    expect(res.status).toBe(401);
  });

  it('OPTIONS /api/v1/storage/upload-binario permite X-SHA256 desde el frontend', async () => {
    const res = await request(app)
      .options('/api/v1/storage/upload-binario')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'PUT')
      .set('Access-Control-Request-Headers', 'authorization,content-type,x-sha256,x-correlation-id');
    expect(res.status).toBe(204);
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('x-sha256');
  });

  it('GET /api/v1/firmas/cola-firmantes responde protegiendo acceso sin autenticacion', async () => {
    const res = await request(app).get('/api/v1/firmas/cola-firmantes');
    expect([401, 403]).toContain(res.status);
  });
});
