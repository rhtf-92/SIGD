import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizarEnlaceParaMovil,
  NotificadorInstitucionalService,
} from '../../../../src/core/email/notificador-institucional.service.js';
import { leerConfiguracionSmtp, type SmtpService } from '../../../../src/core/notifications/smtp.service.js';

describe('NotificadorInstitucionalService — Transporte HTTPS 443 para Render Free', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('normaliza enlaces de seguimiento y descarga usando RENDER_EXTERNAL_URL en la nube', () => {
    process.env.RENDER_EXTERNAL_URL = 'https://sigd-iestp-suiza.onrender.com';
    delete process.env.PUBLIC_APP_URL;

    expect(normalizarEnlaceParaMovil('http://localhost:5173/consulta/EXP-2026-000001?documento=44556677')).toBe(
      'https://sigd-iestp-suiza.onrender.com/consulta/EXP-2026-000001?documento=44556677',
    );
    expect(normalizarEnlaceParaMovil('https://sigd.iestp-suiza.edu.pe/validar-cvd?codigo=CVD-123')).toBe(
      'https://sigd-iestp-suiza.onrender.com/validar-cvd?codigo=CVD-123',
    );
  });

  it('envía correo con Cargo PDF adjunto por HTTPS 443 vía GOOGLE_SCRIPT_EMAIL_URL sin usar puertos SMTP bloqueados', async () => {
    process.env.RENDER = 'true';
    process.env.RENDER_EXTERNAL_URL = 'https://sigd-iestp-suiza.onrender.com';
    process.env.GOOGLE_SCRIPT_EMAIL_URL = 'https://script.google.com/macros/s/AKfycbTestRelay/exec';
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const servicio = new NotificadorInstitucionalService();
    expect(servicio.obtenerEstadoConfiguracion()).toMatchObject({
      canalActivo: 'GOOGLE_APPS_SCRIPT_HTTPS_443',
      listoParaEnviarEnNube: true,
    });

    const pdfDemo = Buffer.from('%PDF-1.4 cargo oficial demo');
    await servicio.notificarRadicacionDigital({
      correo: 'ciudadano@gmail.com',
      nombreSolicitante: 'Rosa Villacorta',
      cut: 'EXP-2026-000777',
      denominacionTupa: 'Certificado de Estudios',
      fechaHoraLegal: '2026-12-01T15:30:00.000Z',
      totalFolios: 2,
      trackingUrl: 'http://localhost:5173/consulta/EXP-2026-000777?documento=71234567',
      adjuntos: [
        {
          nombreArchivo: 'Cargo_Mesa_Digital_EXP-2026-000777.pdf',
          contenidoBuffer: pdfDemo,
          mimeType: 'application/pdf',
        },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('https://script.google.com/macros/s/AKfycbTestRelay/exec');
    const bodyJson = JSON.parse(calledInit.body as string);
    expect(bodyJson.to).toBe('ciudadano@gmail.com');
    expect(bodyJson.subject).toContain('EXP-2026-000777');
    expect(bodyJson.html).toContain('https://sigd-iestp-suiza.onrender.com/consulta/EXP-2026-000777?documento=71234567');
    expect(bodyJson.attachments).toHaveLength(1);
    expect(bodyJson.attachments[0]).toEqual({
      filename: 'Cargo_Mesa_Digital_EXP-2026-000777.pdf',
      mimeType: 'application/pdf',
      base64: pdfDemo.toString('base64'),
    });
  });

  it('reconoce SMTP_PASSWORD (sin espacios en Gmail) y delega el envío a SmtpService', async () => {
    delete process.env.GOOGLE_SCRIPT_EMAIL_URL;
    delete process.env.BREVO_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.RENDER;
    delete process.env.RENDER_EXTERNAL_URL;
    delete process.env.SMTP_PASS;
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_SECURE = 'true';
    process.env.SMTP_USER = 'sistemaestudiantil01@gmail.com';
    process.env.SMTP_PASSWORD = 'abcd efgh ijkl mnop';
    process.env.SMTP_FROM = 'SIGD IESTP SUIZA <sistemaestudiantil01@gmail.com>';

    const cfg = leerConfiguracionSmtp();
    expect(cfg?.password).toBe('abcdefghijklmnop');

    const enviarCorreoMock = vi.fn().mockResolvedValue({
      status: 'ACEPTADO_SMTP',
      messageId: '<msg-demo@gmail.com>',
      accepted: ['solicitante@iestpsuiza.edu.pe'],
    });
    const servicio = new NotificadorInstitucionalService(undefined, {
      enviarCorreo: enviarCorreoMock,
    } as unknown as SmtpService);

    expect(servicio.obtenerEstadoConfiguracion()).toMatchObject({
      canalActivo: 'SMTP_DIRECTO_LOCAL',
      tieneSmtp: true,
    });

    const enviado = await servicio.enviarCorreo({
      para: 'solicitante@iestpsuiza.edu.pe',
      asunto: 'Confirmación de trámite',
      cuerpoTexto: 'Su trámite fue registrado.',
      cuerpoHtml: '<p>Su trámite fue registrado.</p>',
    });

    expect(enviado).toBe(true);
    expect(enviarCorreoMock).toHaveBeenCalledTimes(1);
    expect(enviarCorreoMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'solicitante@iestpsuiza.edu.pe',
        subject: 'Confirmación de trámite',
      }),
    );
  });

  it('rechaza Gmail incompleto y retorna false cuando falla o no hay transporte SMTP', async () => {
    delete process.env.GOOGLE_SCRIPT_EMAIL_URL;
    delete process.env.BREVO_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_PASSWORD;
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_USER = 'sistemaestudiantil01@gmail.com';

    expect(leerConfiguracionSmtp()).toBeNull();

    const servicio = new NotificadorInstitucionalService(undefined, {
      enviarCorreo: vi.fn(),
    } as unknown as SmtpService);
    const enviado = await servicio.enviarCorreo({
      para: 'ciudadano@gmail.com',
      asunto: 'Sin transporte',
      cuerpoTexto: 'Prueba sin SMTP',
      cuerpoHtml: '<p>Prueba sin SMTP</p>',
    });
    expect(enviado).toBe(false);
  });
});
