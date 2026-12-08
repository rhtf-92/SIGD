import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { resolverReglasProcedimientoTupa } from '../../../../src/domains/tramicore/tupa.catalogo-reglas.js';

describe('Habilitación Integral TUPA 2026 — Modalidades, Servicios, Anexos PDF y Seguridad', () => {
  const idUsuarioCiudadano = '11111111-1111-4111-8111-111111111111';
  const idPersonaCiudadano = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const idPersonaOtro = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const idUsuarioAdmin = '33333333-3333-4333-8333-333333333333';
  const idPersonaAdmin = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  let tokenCiudadano: string;
  let tokenOtro: string;
  let tokenAdmin: string;
  let mockPool: { query: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn> };
  let mockS3: { send: ReturnType<typeof vi.fn> };
  let app: express.Express;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTH_JWT_SECRET = 'unit-test-secret-not-for-production-min32chars';
    tokenCiudadano = firmarTokenAcceso({
      sub: idUsuarioCiudadano,
      roles: ['CIUDADANO'],
    });
    tokenOtro = firmarTokenAcceso({
      sub: '22222222-2222-4222-8222-222222222222',
      roles: ['CIUDADANO'],
    });
    tokenAdmin = firmarTokenAcceso({
      sub: idUsuarioAdmin,
      roles: ['ADMINISTRADOR'],
    });

    const mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [{ id_persona: idPersonaCiudadano }], rowCount: 1 }),
      release: vi.fn(),
    };
    mockPool = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      connect: vi.fn().mockResolvedValue(mockClient),
    };
    mockS3 = {
      send: vi.fn().mockResolvedValue({}),
    };

    app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/v1', crearRouterTramites(mockPool as any, undefined, mockS3 as any));
    app.use(errorMiddleware);
  });

  it('clasifica exactamente todas las modalidades de negocio sin plazos ni gratuidad falsos', () => {
    const cut = resolverReglasProcedimientoTupa({
      codigoRef: 'p1-fila-06',
      categoria: 'PROCEDIMIENTO_APROBADO',
      generaExpediente: true,
      monto: 100,
      plazoDias: 15,
    });
    expect(cut.modalidadAtencion).toBe('TRAMITE_CUT');
    expect(cut.habilitadoDigital).toBe(true);
    expect(cut.plazoTexto).toBe('Hasta 15 días hábiles');
    expect(cut.costoTexto).toBe('S/ 100.00');

    const acad = resolverReglasProcedimientoTupa({
      codigoRef: 'p1-fila-07',
      categoria: 'SERVICIO_ACADEMICO',
      generaExpediente: false,
      monto: 300,
      plazoDias: 30,
    });
    expect(acad.modalidadAtencion).toBe('SOLICITUD_ACADEMICA');
    expect(acad.habilitadoDigital).toBe(true);
    expect(acad.permiteSolicitudSinCuenta).toBe(true);
    expect(acad.plazoTexto).not.toMatch(/30 días hábiles/i);

    const comercial = resolverReglasProcedimientoTupa({
      codigoRef: 'p2-fila-06',
      categoria: 'SERVICIO_COMERCIAL',
      generaExpediente: false,
      monto: 300,
      plazoDias: 30,
    });
    expect(comercial.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(comercial.habilitadoDigital).toBe(true);
    expect(comercial.plazoTexto).toMatch(/disponibilidad/i);

    const ventaAgro = resolverReglasProcedimientoTupa({
      codigoRef: 'p3-fila-04',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 50,
      plazoDias: 30,
    });
    expect(ventaAgro.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(ventaAgro.habilitadoDigital).toBe(true);

    const bienDirecto = resolverReglasProcedimientoTupa({
      codigoRef: 'p3-fila-99-presencial',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 50,
      plazoDias: 30,
    });
    expect(bienDirecto.modalidadAtencion).toBe('PRESENCIAL_DIRECTO');
    expect(bienDirecto.habilitadoDigital).toBe(false);

    const mangosPiloto = resolverReglasProcedimientoTupa({
      codigoRef: 'p2-fila-09',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 15,
      plazoDias: 30,
    });
    expect(mangosPiloto.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(mangosPiloto.habilitadoDigital).toBe(true);
    expect(mangosPiloto.permiteSolicitudSinCuenta).toBe(true);

    const pendiente = resolverReglasProcedimientoTupa({
      codigoRef: 'p6-fila-02',
      categoria: 'PROCEDIMIENTO_PENDIENTE',
      generaExpediente: null,
      monto: 10.5,
      plazoDias: 10,
    });
    expect(pendiente.modalidadAtencion).toBe('NO_HABILITADO');
    expect(pendiente.motivoNoHabilitado).toMatch(/27806/);

    const sinTarifa = resolverReglasProcedimientoTupa({
      codigoRef: 'p9-custom',
      categoria: 'PROCEDIMIENTO_APROBADO',
      generaExpediente: true,
      monto: null,
      plazoDias: 7,
    });
    expect(sinTarifa.montoDefinido).toBe(false);
    expect(sinTarifa.costoTexto).not.toMatch(/Gratuito/i);

    const gratuitoHomologado = resolverReglasProcedimientoTupa({
      codigoRef: 'p9-gratis',
      categoria: 'PROCEDIMIENTO_APROBADO',
      generaExpediente: true,
      monto: 0,
      plazoDias: 7,
      calificacion: 'GRATUITO',
    });
    expect(gratuitoHomologado.montoDefinido).toBe(true);
    expect(gratuitoHomologado.costoTexto).toBe('Gratuito (S/ 0.00)');
  });

  it('permite solicitud académica de Centro de Idiomas (p1-fila-07) sin cuenta institucional previa y sin token', async () => {
    const clientInsert = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('INSERT INTO sigd_auth.persona')) {
          return { rows: [{ id_persona: idPersonaCiudadano }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    };
    mockPool.connect.mockResolvedValue(clientInsert);

    mockPool.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM sigd_doc.tupa_registro_version')) {
        return {
          rows: [
            {
              registro_version_id: 'reg-idiomas',
              denominacion_original: 'Centro de Idiomas: Inglés',
              monto_original: 'S/ 300.00',
              estado_validacion: 'PENDIENTE_VALIDACION',
              referencia_fila: 'p1-fila-07',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('nextval')) return { rows: [{ val: '301' }] };
      if (sql.includes('INSERT INTO sigd_doc.solicitud_tramite_dinamico')) {
        return {
          rows: [
            {
              id_solicitud: 'sol-301',
              codigo_solicitud: 'SOL-2026-000301',
              tipo_formulario: params[1],
              codigo_tupa: params[2],
              denominacion: params[3],
              id_persona: params[4],
              nombre_solicitante: params[5],
              correo: params[6],
              telefono: params[7],
              monto_total: params[8],
              datos_formulario: JSON.parse(String(params[9])),
              estado: 'SOLICITADO',
              observacion: params[10],
              fecha_solicitud: new Date(),
              fecha_actualizacion: new Date(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .send({
        tipoFormulario: 'ACADEMICO',
        codigoTupa: 'p1-fila-07',
        denominacion: 'Centro de Idiomas: Inglés',
        montoTotal: 300,
        solicitante: {
          tipoPersona: 'NATURAL',
          numeroDocumento: '74589632',
          nombreCompleto: 'María Torres Rengifo',
          correo: 'maria.torres@example.pe',
        },
        datosFormulario: {
          idioma: 'INGLES',
          nivel: 'Básico (4 meses)',
          turnoPreferido: 'Tarde',
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.codigoSolicitud).toBe('SOL-2026-000301');
    expect(res.body.montoTotal).toBe(300);
    expect(res.body.datosFormulario.idioma).toBe('INGLES');
  });

  it('permite a usuario en contexto PERSONAL/CIUDADANO solicitar servicio comercial (p2-fila-06) sin solicitud previa de acceso TUPA', async () => {
    mockPool.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return {
          rows: [{ id_persona: idPersonaCiudadano, activo: true, correo: 'juan@suiza.pe', nombre_completo: 'Juan Dual' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.tupa_registro_version')) {
        return {
          rows: [
            {
              registro_version_id: 'reg-auditorio',
              denominacion_original: 'Alquiler del Auditorio',
              monto_original: 'S/ 300.00',
              estado_validacion: 'PENDIENTE_VALIDACION',
              referencia_fila: 'p2-fila-06',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('nextval')) return { rows: [{ val: '302' }] };
      if (sql.includes('INSERT INTO sigd_doc.solicitud_tramite_dinamico')) {
        return {
          rows: [
            {
              id_solicitud: 'sol-302',
              codigo_solicitud: 'SOL-2026-000302',
              tipo_formulario: params[1],
              codigo_tupa: params[2],
              denominacion: params[3],
              id_persona: params[4],
              nombre_solicitante: params[5],
              correo: params[6],
              telefono: params[7],
              monto_total: params[8],
              datos_formulario: JSON.parse(String(params[9])),
              estado: 'SOLICITADO',
              observacion: params[10],
              fecha_solicitud: new Date(),
              fecha_actualizacion: new Date(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({
        tipoFormulario: 'ALQUILER',
        codigoTupa: 'p2-fila-06',
        denominacion: 'Alquiler del Auditorio',
        montoTotal: 300,
        datosFormulario: {
          fechaEvento: '2026-12-01',
          horaInicio: '09:00',
          horaFin: '12:00',
          cantidadPeriodos: 2,
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.codigoSolicitud).toBe('SOL-2026-000302');
    expect(res.body.montoTotal).toBe(600);
  });

  it('bloquea con 403 un procedimiento PENDIENTE (p5-fila-05)', async () => {
    mockPool.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return {
          rows: [{ id_persona: idPersonaCiudadano, activo: true, correo: 'juan@suiza.pe', nombre_completo: 'Juan' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.tupa_registro_version')) {
        return {
          rows: [
            {
              registro_version_id: 'reg-pend',
              denominacion_original: 'Derecho de Reincorporación (Reingreso)',
              monto_original: 'S/ 300.00',
              estado_validacion: 'PENDIENTE_VALIDACION',
              referencia_fila: 'p5-fila-05',
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({
        tipoFormulario: 'DOCUMENTARIO',
        codigoTupa: 'p5-fila-05',
        denominacion: 'Derecho de Reincorporación (Reingreso)',
        montoTotal: 300,
        datosFormulario: {},
      });

    expect(res.status).toBe(403);
    expect(res.body.detail).toMatch(/PROCEDIMIENTO_PENDIENTE_HOMOLOGACION/);
  });

  it('valida PDF auténtico y SHA-256 al adjuntar anexo en solicitud dinámica y rechaza archivo no PDF', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.addPage();
    const pdfBytes = Buffer.from(await pdfDoc.save());
    const shaPdf = crypto.createHash('sha256').update(pdfBytes).digest('hex');

    mockPool.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return {
          rows: [{ id_persona: idPersonaCiudadano, activo: true, correo: 'juan@suiza.pe', nombre_completo: 'Juan' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.tupa_registro_version')) {
        return {
          rows: [
            {
              registro_version_id: 'reg-auditorio',
              denominacion_original: 'Alquiler del Auditorio',
              monto_original: 'S/ 300.00',
              estado_validacion: 'PENDIENTE_VALIDACION',
              referencia_fila: 'p2-fila-06',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('nextval')) return { rows: [{ val: '305' }] };
      if (sql.includes('INSERT INTO sigd_doc.solicitud_tramite_dinamico')) {
        return {
          rows: [
            {
              id_solicitud: 'sol-305',
              codigo_solicitud: 'SOL-2026-000305',
              tipo_formulario: params[1],
              codigo_tupa: params[2],
              denominacion: params[3],
              id_persona: params[4],
              nombre_solicitante: params[5],
              correo: params[6],
              telefono: params[7],
              monto_total: params[8],
              datos_formulario: JSON.parse(String(params[9])),
              estado: 'SOLICITADO',
              observacion: params[10],
              fecha_solicitud: new Date(),
              fecha_actualizacion: new Date(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const resBad = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({
        tipoFormulario: 'ALQUILER',
        codigoTupa: 'p2-fila-06',
        denominacion: 'Alquiler del Auditorio',
        montoTotal: 300,
        datosFormulario: { cantidadPeriodos: 1 },
        anexosAdjuntos: [
          {
            nombreArchivo: 'malicioso.pdf',
            contenidoBase64: Buffer.from('NO_ES_PDF').toString('base64'),
          },
        ],
      });
    expect(resBad.status).toBe(400);

    const resOk = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${tokenCiudadano}`)
      .send({
        tipoFormulario: 'ALQUILER',
        codigoTupa: 'p2-fila-06',
        denominacion: 'Alquiler del Auditorio',
        montoTotal: 300,
        datosFormulario: { cantidadPeriodos: 1 },
        anexosAdjuntos: [
          {
            nombreArchivo: 'oficio-reserva.pdf',
            contenidoBase64: pdfBytes.toString('base64'),
            sha256: shaPdf,
          },
        ],
      });

    expect(resOk.status).toBe(201);
    expect(mockS3.send).toHaveBeenCalledTimes(1);
    expect(resOk.body.datosFormulario.anexosAdjuntos[0].sha256).toBe(shaPdf);
    expect(resOk.body.datosFormulario.anexosAdjuntos[0].folios).toBe(1);
  });

  it('GET /api/v1/tramites/tupa/anexos/:codigo/descargar retorna 404 honesto sin fabricar plantillas y protege descarga SOL contra BOLA', async () => {
    const res404 = await request(app).get('/api/v1/tramites/tupa/anexos/NO-EXISTE/descargar');
    expect(res404.status).toBe(404);
    expect(res404.body.error).toBe('ANEXO_SIN_ARCHIVO_OFICIAL');

    mockPool.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return {
          rows: [{ id_persona: idPersonaOtro, activo: true, correo: 'otro@suiza.pe', nombre_completo: 'Tercero' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_doc.solicitud_tramite_dinamico') && params[1] === idPersonaOtro) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const resBola = await request(app)
      .get('/api/v1/tramites/solicitudes-dinamicas/SOL-2026-000305/anexos/' + 'a'.repeat(64))
      .set('Authorization', `Bearer ${tokenOtro}`);
    expect(resBola.status).toBe(404);
  });

  it('impide modificar requisitos sobre versión VIGENTE (409)', async () => {
    mockPool.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return {
          rows: [{ id_persona: idPersonaAdmin, activo: true, correo: 'admin@suiza.pe', nombre_completo: 'Admin' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const clientVigente = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.tupa_procedimiento')) {
          return {
            rows: [
              {
                id_procedimiento: '55555555-5555-4555-8555-555555555555',
                id_version: '66666666-6666-4666-8666-666666666666',
                registro_version_id: null,
                estado_version: 'VIGENTE',
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    };
    mockPool.connect.mockResolvedValue(clientVigente);

    const res = await request(app)
      .post('/api/v1/admin/tupa/versiones/66666666-6666-4666-8666-666666666666/procedimientos/55555555-5555-4555-8555-555555555555/requisitos')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({
        nombre: 'Requisito en vigente',
        tipoRequisito: 'DOCUMENTAL',
      });

    expect(res.status).toBe(409);
  });
});
