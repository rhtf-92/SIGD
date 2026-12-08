import { describe, expect, it, vi, beforeEach } from 'vitest';
import zlib from 'node:zlib';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { construirApp } from '../../../src/app.js';
import { firmarTokenAcceso } from '../../../src/core/auth/jwt.service.js';
import { crearVerificadorCvd } from '../../../src/domains/docucore/validadorCvd.controller.js';
import { ConsultaPublicaService } from '../../../src/domains/tramicore/consultaPublica.service.js';
import { crearRouterTramites } from '../../../src/domains/tramicore/tramites.controller.js';
import { generarCertificadoOficialIestpSuizaBuffer } from '../../../src/domains/docucore/resoluciones.service.js';
import { AtenderExpedienteSchema } from '../../../src/domains/rutadoc/dto/atenderExpediente.dto.js';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';

describe('Endurecimiento de Seguridad Crítica — B_RICARDO + B_GERIC', () => {
  let mockPool: Pool;

  beforeEach(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'sigd-test-secret-key-min-32-chars-0001';
    mockPool = {
      connect: vi.fn().mockResolvedValue({
        query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
        release: vi.fn(),
      }),
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    } as unknown as Pool;
  });

  it('1. restringe correos-salida y estado-correo exclusivamente a rol administrativo', async () => {
    const app = construirApp(mockPool);

    expect((await request(app).get('/api/v1/sistema/correos-salida')).status).toBe(401);
    expect((await request(app).get('/api/v1/sistema/estado-correo')).status).toBe(401);

    const tokenCiudadano = firmarTokenAcceso({
      sub: '00000000-0000-0000-0000-000000000001',
      roles: ['CIUDADANO'],
    });
    expect(
      (
        await request(app)
          .get('/api/v1/sistema/correos-salida')
          .set('Authorization', `Bearer ${tokenCiudadano}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/sistema/estado-correo')
          .set('Authorization', `Bearer ${tokenCiudadano}`)
      ).status,
    ).toBe(403);

    const tokenAdmin = firmarTokenAcceso({
      sub: '00000000-0000-0000-0000-000000000006',
      roles: ['ADMINISTRADOR'],
    });
    const resSalida = await request(app)
      .get('/api/v1/sistema/correos-salida')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(resSalida.status).toBe(200);
    expect(resSalida.body.ok).toBe(true);

    const resEstado = await request(app)
      .get('/api/v1/sistema/estado-correo')
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(resEstado.status).toBe(200);
    expect(resEstado.body.ok).toBe(true);
  });

  it('2. protege /api/v1/firma/dnie/* bajo arquitectura fail-closed B_GERIC y no permite firmas simuladas ni acceso sin facultad', async () => {
    const app = construirApp(mockPool);

    expect(
      (
        await request(app)
          .post('/api/v1/firma/dnie/preparar')
          .send({ expedienteId: '22222222-2222-4222-8222-222222222222' })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/v1/firma/dnie/verificar-y-registrar')
          .send({})
      ).status,
    ).toBe(401);

    const tokenCiudadano = firmarTokenAcceso({
      sub: '00000000-0000-0000-0000-000000000001',
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
    });
    expect(
      (
        await request(app)
          .post('/api/v1/firma/dnie/preparar')
          .set('Authorization', `Bearer ${tokenCiudadano}`)
          .send({ expedienteId: '22222222-2222-4222-8222-222222222222' })
      ).status,
    ).toBe(403);

    // Las rutas simuladas heredadas de firma-con-pin / leer-tarjeta ya no están expuestas
    const tokenDirector = firmarTokenAcceso({
      sub: '00000000-0000-0000-0000-000000000005',
      roles: ['DIRECTOR'],
      ctx: 'INSTITUCIONAL',
    });
    const resPinLegado = await request(app)
      .post('/api/v1/firma/dnie/firmar-con-pin')
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ pinReniec: '123456' });
    expect([403, 404]).toContain(resPinLegado.status);
  });

  it('3. consulta pública exige documento y no permite bypass con ?qr=1 o X-Origen-Qr: 1', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1', crearRouterTramites(mockPool));
    app.use(errorMiddleware);

    const resBypass = await request(app)
      .get('/api/v1/tramites/consulta-publica/EXP-2026-000030?qr=1')
      .set('X-Origen-Qr', '1');
    expect(resBypass.status).toBe(400);

    const svc = new ConsultaPublicaService(mockPool);
    await expect(svc.consultarPorCut({ cut: 'EXP-2026-000030' })).rejects.toThrow();
  });

  it('4. POST /api/v1/tramites/bienes-servicios-tupa rechaza Authorization Bearer inválido en lugar de degradar a público', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1', crearRouterTramites(mockPool));
    app.use(errorMiddleware);

    const resInvalidJwt = await request(app)
      .post('/api/v1/tramites/bienes-servicios-tupa')
      .set('Authorization', 'Bearer token.invalido.firmamala')
      .send({
        tipoPersona: 'NATURAL',
        tipoDocumento: 'DNI',
        numeroDocumento: '12345678',
        correo: 'persona@iestp-suiza.edu.pe',
        celular: '961000000',
        asunto: 'Adquisición de bien productivo',
      });
    expect(resInvalidJwt.status).toBe(401);
  });

  it('5. validador CVD rechaza órdenes no pagadas y no devuelve SHA-256 constante ni FIRMA_DIGITAL falsa en recibos', async () => {
    const queryMock = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_doc.firma_digital_documento')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM sigd_tra.orden_pago')) {
        if (!sql.includes("op.estado IN ('CONFIRMADO', 'PAGADO')")) {
          return {
            rowCount: 1,
            rows: [{ codigo_recibo: 'REC-2026-000001', codigo_pago: 'PAG-2026-000001', estado: 'PENDIENTE', monto: '100.00' }],
          };
        }
        return {
          rowCount: 1,
          rows: [
            {
              codigo_recibo: 'REC-2026-000001',
              codigo_pago: 'PAG-2026-000001',
              concepto: 'Certificado de Inglés',
              monto: '100.00',
              estado: 'CONFIRMADO',
              fecha_pago: '2026-11-30T10:00:00Z',
              codigo_expediente: 'EXP-2026-000030',
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const app = express();
    app.get('/cvd/:cvd', (req, res, next) => {
      crearVerificadorCvd({ query: queryMock } as unknown as Pool)(req, res).catch(next);
    });
    app.use(errorMiddleware);

    const res = await request(app).get('/cvd/REC-2026-000001');
    expect(res.status).toBe(200);
    expect(res.body.esValido).toBe(true);
    expect(res.body.estado).toBe('CONFIRMADO');
    expect(res.body.estado).not.toBe('FIRMADO_DIGITALMENTE');
    expect(res.body.sha256_firmado).toBeNull();
    expect(res.body.recibo?.codigoRecibo).toBe('REC-2026-000001');

    const queryNoPagada = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] });
    const appNoPagada = express();
    appNoPagada.get('/cvd/:cvd', (req, res, next) => {
      crearVerificadorCvd({ query: queryNoPagada } as unknown as Pool)(req, res).catch(next);
    });
    appNoPagada.use(errorMiddleware);

    const resPend = await request(appNoPagada).get('/cvd/PAG-2026-000099');
    expect(resPend.status).toBe(404);
  });

  it('6. documentos demostrativos PDF se rotulan como demostrativos sin DNIs ficticios 99000005 ni firma PAdES RENIEC', async () => {
    const pdfBuf = await generarCertificadoOficialIestpSuizaBuffer({
      codigoExpediente: 'EXP-2026-000040',
      numeroResolucion: 'RD-2026-000040',
      cvd: 'CVD-2026-AABBCCDD11223344',
      nombreProcedimiento: 'Certificado de Estudios',
      solicitanteNombre: 'ESTUDIANTE DEMO SIGD',
      solicitanteTipoDoc: 'DNI',
      solicitanteNumDoc: '12345678',
      autoridadNombre: 'DIRECCIÓN GENERAL (DEMO)',
      autoridadDni: '',
      esDemostrativo: true,
    });
    expect(pdfBuf.subarray(0, 4).toString('ascii')).toBe('%PDF');
    const rawLatin = pdfBuf.toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let streamDecoded = rawLatin;
    for (const match of rawLatin.matchAll(streamRegex)) {
      try {
        streamDecoded += '\n' + zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
      } catch {
        // Ignorar flujos no comprimidos con zlib
      }
    }
    const hexLiterals = [...streamDecoded.matchAll(/<([0-9A-Fa-f]{4,})>/g)]
      .map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
      .join('\n');
    const allText = `${streamDecoded}\n${hexLiterals}`;
    expect(allText).not.toContain('99000005');
    expect(allText).not.toContain('Certificado Digital RENIEC PKI');
    expect(allText).toContain('DOCUMENTO DEMOSTRATIVO');
    expect(allText).toContain('SIN FIRMA DIGITAL RENIEC PAdES');
  });

  it('7. AtenderExpedienteSchema soporta bandera explícita es_inasistencia_nsp sin depender de texto libre', () => {
    const soloTexto = AtenderExpedienteSchema.parse({
      resultado_resumen: 'Se evalúa inasistencia previa justificada y procede trámite.',
      es_inasistencia_nsp: false,
    });
    expect(soloTexto.es_inasistencia_nsp).toBe(false);

    const nspExplicito = AtenderExpedienteSchema.parse({
      resultado_resumen: 'El administrado no asistió a la fecha programada.',
      es_inasistencia_nsp: true,
    });
    expect(nspExplicito.es_inasistencia_nsp).toBe(true);
  });
});
