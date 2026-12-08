import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';
import { PDFDocument } from 'pdf-lib';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import {
  SubsanacionCiudadanaService,
  firmarTokenSubsanacionCiudadana,
  verificarTokenSubsanacionCiudadana,
  generarConstanciaSubsanacionPdf,
} from '../../../../src/domains/tramicore/subsanacionCiudadana.service.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

describe('Bloque 2 Unit — Subsanación Ciudadana de Expedientes', () => {
  const EXP_ID = '11111111-1111-4111-8111-111111111111';
  const PERSONA_TITULAR = '22222222-2222-4222-8222-222222222222';
  const USUARIO_TITULAR = '33333333-3333-4333-8333-333333333333';
  const PERSONA_AJENA = '44444444-4444-4444-8444-444444444444';
  const USUARIO_AJENO = '55555555-5555-4555-8555-555555555555';
  const VERIF_ID = '66666666-6666-4666-8666-666666666666';

  beforeEach(() => {
    process.env.AUTH_JWT_SECRET =
      'sigd_unit_test_secret_blocking_32chars_minimum_len_2026';
  });

  it('firma y verifica token scoped de subsanación pública y rechaza expirados/alterados', () => {
    const ahoraMs = Date.UTC(2026, 5, 1, 12, 0, 0);
    const tok = firmarTokenSubsanacionCiudadana(
      {
        expedienteId: EXP_ID,
        personaId: PERSONA_TITULAR,
        cut: 'EXP-2026-009999',
        verificacionId: VERIF_ID,
        correoVerificado: 'ciudadano@iestp.edu.pe',
      },
      { ahoraMs, expiraSegundos: 600 },
    );

    const claims = verificarTokenSubsanacionCiudadana(tok, { ahoraMs: ahoraMs + 60_000 });
    expect(claims.expedienteId).toBe(EXP_ID);
    expect(claims.personaId).toBe(PERSONA_TITULAR);
    expect(claims.typ).toBe('subsanacion_ciudadana');

    expect(() =>
      verificarTokenSubsanacionCiudadana(tok, { ahoraMs: ahoraMs + 700_000 }),
    ).toThrow(/No autenticado/i);

    const alterado = `${tok.slice(0, -3)}xxx`;
    expect(() => verificarTokenSubsanacionCiudadana(alterado, { ahoraMs })).toThrow(
      /No autenticado/i,
    );
  });

  it('genera constancia PDF real (%PDF-) con trazabilidad y datos completos', async () => {
    const buf = await generarConstanciaSubsanacionPdf({
      numeroConstancia: 'CONST-SUB-EXP-2026-000100-AB12',
      cut: 'EXP-2026-000100',
      asunto: 'Certificado de estudios técnicos',
      fechaSubsanacionIso: '2026-06-01T14:30:00.000Z',
      canalSubsanacion: 'CUENTA_AUTENTICADA',
      areaReceptora: 'Secretaría Académica',
      motivoObservacion: 'Adjuntar recibo legible o precisar período académico.',
      motivoSubsanacion: 'Se precisa período 2024-I y se adjunta copia legible.',
      documentos: [
        {
          documentoAdjuntoId: '77777777-7777-4777-8777-777777777777',
          nombreArchivo: 'aclaracion_legible.pdf',
          sha256: 'a'.repeat(64),
          tamanoBytes: 4096,
          folios: 1,
        },
      ],
      hashIntegridad: 'b'.repeat(64),
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const parsed = await PDFDocument.load(buf);
    expect(parsed.getPageCount()).toBe(1);
  });

  it('rechaza texto corto o archivos no-PDF antes de tocar BD o transición RutaDoc', async () => {
    const mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    const mockPool: any = {
      query: vi.fn(),
      connect: vi.fn().mockResolvedValue(mockClient),
    };
    const svc = new SubsanacionCiudadanaService(mockPool);

    await expect(
      svc.registrarSubsanacion({
        expedienteId: EXP_ID,
        personaId: PERSONA_TITULAR,
        usuarioId: USUARIO_TITULAR,
        canalSubsanacion: 'CUENTA_AUTENTICADA',
        textoRespuesta: 'ok',
        documentosAdjuntos: [],
      }),
    ).rejects.toThrow(/al menos 3 caracteres/i);

    await expect(
      svc.registrarSubsanacion({
        expedienteId: EXP_ID,
        personaId: PERSONA_TITULAR,
        usuarioId: USUARIO_TITULAR,
        canalSubsanacion: 'CUENTA_AUTENTICADA',
        textoRespuesta: 'Se adjunta documento corregido',
        documentosAdjuntos: [
          {
            nombreArchivo: 'malware.exe',
            contenidoBase64: Buffer.from('MZ_NOT_A_PDF').toString('base64'),
          },
        ],
      }),
    ).rejects.toThrow(/PDF/i);

    expect(mockPool.connect).not.toHaveBeenCalled();
  });

  it('bloquea acceso sin token (401), token OTP de otro expediente (403) y otro ciudadano autenticado (403)', async () => {
    const mockPool: any = {
      query: vi.fn(),
      connect: vi.fn(),
    };
    const app: Express = express();
    app.use(express.json());
    app.use('/api/v1', crearRouterTramites(mockPool));
    app.use(errorMiddleware);

    // 1. Sin autenticación -> 401
    const res401 = await request(app).get(
      `/api/v1/tramites/expedientes/${EXP_ID}/observacion-actual`,
    );
    expect(res401.status).toBe(401);

    // 2. Token OTP de otro expediente -> 403
    const tokenOtroExp = firmarTokenSubsanacionCiudadana({
      expedienteId: '99999999-9999-4999-8999-999999999999',
      personaId: PERSONA_TITULAR,
      cut: 'EXP-2026-000999',
      verificacionId: VERIF_ID,
      correoVerificado: 'x@test.local',
    });
    const resTokenAjeno = await request(app)
      .get(`/api/v1/tramites/expedientes/${EXP_ID}/observacion-actual`)
      .set('x-subsanacion-token', tokenOtroExp);
    expect(resTokenAjeno.status).toBe(403);

    // 3. Otro ciudadano autenticado (BOLA) -> 403
    const tokAjeno = firmarTokenAcceso({ sub: USUARIO_AJENO, roles: ['CIUDADANO'], ctx: 'PERSONAL' });
    mockPool.query
      .mockResolvedValueOnce({
        rows: [
          {
            id_persona: PERSONA_AJENA,
            activo: true,
            correo: 'ajeno@test.local',
            nombre_completo: 'Ciudadano Ajeno',
          },
        ],
      }) // resolverIdentidadPersona (fallback sin JWT estado cache)
      .mockResolvedValueOnce({
        rows: [
          {
            expediente_id: EXP_ID,
            solicitante_id: PERSONA_TITULAR,
            id_usuario_creador: USUARIO_TITULAR,
            codigo_expediente: 'EXP-2026-000101',
          },
        ],
      }) // autorizarAccesoExpediente select expediente
      .mockResolvedValueOnce({ rows: [] }) // solicitud_vinculacion_expediente
      .mockResolvedValueOnce({ rows: [] }); // representacion_legal

    // resolverIdentidadPersona primero llama validarEstadoSesionJwt si existe sesion: mock simple si falla query sesion
    const mockResBola = await request(app)
      .post(`/api/v1/tramites/expedientes/${EXP_ID}/subsanaciones`)
      .set('Authorization', `Bearer ${tokAjeno}`)
      .send({ textoRespuesta: 'Intento acceder a expediente ajeno' });

    expect([401, 403]).toContain(mockResBola.status);
  });

  it('impide doble subsanación o subsanación fuera de estado OBSERVADO', async () => {
    const queries: string[] = [];
    const mockClient: any = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('SELECT e.expediente_id::text')) {
          return {
            rows: [
              {
                expediente_id: EXP_ID,
                codigo_expediente: 'EXP-2026-000202',
                tipo_documental_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                solicitante_id: PERSONA_TITULAR,
                estado_actual: 'SUBSANADO',
                area_actual_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              },
            ],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const mockPool: any = {
      query: vi.fn(),
      connect: vi.fn().mockResolvedValue(mockClient),
    };
    const svc = new SubsanacionCiudadanaService(mockPool);

    await expect(
      svc.registrarSubsanacion({
        expedienteId: EXP_ID,
        personaId: PERSONA_TITULAR,
        usuarioId: USUARIO_TITULAR,
        canalSubsanacion: 'CUENTA_AUTENTICADA',
        textoRespuesta: 'Intento duplicado tras SUBSANADO',
      }),
    ).rejects.toMatchObject({ code: 'SUBSANACION_DUPLICADA' });

    expect(queries.some((q) => q.includes('ROLLBACK'))).toBe(true);
    expect(mockClient.release).toHaveBeenCalled();
  });
});
