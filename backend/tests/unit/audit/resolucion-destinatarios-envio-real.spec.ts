import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';
import { DestinoEmail } from '../../../src/audit/despachador-notificaciones.js';
import { EmailService } from '../../../src/domains/identicore/email.service.js';
import type { EventoPendiente } from '../../../src/audit/outbox-worker.js';

describe('NIVEL 1: PRUEBAS UNITARIAS DE RESOLUCIÓN DE DESTINATARIOS Y ENVÍO REAL (SIGD RENATO)', () => {
  let pool: Pool;
  let emailService: EmailService;
  let destinoEmail: DestinoEmail;
  let queryMock: ReturnType<typeof vi.fn>;
  let enviarMock: ReturnType<typeof vi.fn>;

  const idUsuarioCiudadano = '11111111-1111-4111-8111-111111111111';
  const idPersonaCiudadano = '22222222-2222-4222-8222-222222222222';
  const idExpediente = '33333333-3333-4333-8333-333333333333';
  const idDocenteNuevo = '44444444-4444-4444-8444-444444444444';
  const idDocenteAnterior = '55555555-5555-4555-8555-555555555555';
  const cutTest = 'EXP-2026-000100';

  beforeEach(() => {
    vi.clearAllMocks();
    queryMock = vi.fn().mockResolvedValue({ rows: [] });
    pool = { query: queryMock } as unknown as Pool;

    emailService = new EmailService('', '', { testOnly: false });
    enviarMock = vi.fn().mockImplementation(async (opts, key) => ({
      messageId: `<mock-${key}@smtp.gmail.com>`,
      response: '250 2.0.0 OK',
      accepted: [opts.to],
      modoEnvio: 'GMAIL_SMTP',
      idempotencyKey: key,
      destinatarioFinal: opts.to,
      destinatarioOriginal: opts.to,
    }));
    emailService.enviar = enviarMock;

    destinoEmail = new DestinoEmail(pool, emailService);
  });

  // 1. Ciudadano Registrado: Correo Principal vs Adicional Preferido y Verificado
  it('1.1 Ciudadano Registrado: Resuelve correo principal de la cuenta institucional cuando no hay correos adicionales', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id_usuario: idUsuarioCiudadano,
          id_persona: idPersonaCiudadano,
          correo: 'juan.perez@iestpsuiza.edu.pe',
          titular_nombre: 'Juan Pérez Silva',
          activo: true,
        },
      ],
    });
    // Titularidad
    queryMock.mockResolvedValueOnce({ rows: [{ es_titular: true }] });
    // Bitácora
    queryMock.mockResolvedValueOnce({ rows: [] });

    const evento: EventoPendiente = {
      id_evento: 'e1000000-0000-0000-0000-000000000001',
      correlation_id: 'c1000000-0000-0000-0000-000000000001',
      agregado: 'Expediente',
      tipo_evento: 'calificacion_iniciada',
      payload: {
        usuario_id: idUsuarioCiudadano,
        expediente_id: idExpediente,
        cut: cutTest,
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destinoEmail.despachar(evento);

    expect(enviarMock).toHaveBeenCalledTimes(1);
    expect(enviarMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'juan.perez@iestpsuiza.edu.pe',
        subject: expect.stringContaining(cutTest),
      }),
      evento.id_evento,
    );
  });

  it('1.2 Ciudadano Registrado: Prioriza correo adicional preferido y verificado sobre el principal', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id_usuario: idUsuarioCiudadano,
          id_persona: idPersonaCiudadano,
          correo: 'juan.personal.verificado@gmail.com', // Resuelto por COALESCE(ca.correo, cu.correo)
          titular_nombre: 'Juan Pérez Silva',
          activo: true,
        },
      ],
    });
    queryMock.mockResolvedValueOnce({ rows: [{ es_titular: true }] });
    queryMock.mockResolvedValueOnce({ rows: [] });

    const evento: EventoPendiente = {
      id_evento: 'e1000000-0000-0000-0000-000000000002',
      correlation_id: 'c1000000-0000-0000-0000-000000000002',
      agregado: 'Expediente',
      tipo_evento: 'conformidad_documental',
      payload: {
        usuario_id: idUsuarioCiudadano,
        expediente_id: idExpediente,
        cut: cutTest,
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destinoEmail.despachar(evento);

    expect(enviarMock).toHaveBeenCalledTimes(1);
    expect(enviarMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'juan.personal.verificado@gmail.com',
      }),
      evento.id_evento,
    );
  });

  it('1.3 Ciudadano Registrado: Falla si el usuario registrado NO es titular legítimo del expediente', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id_usuario: idUsuarioCiudadano,
          id_persona: idPersonaCiudadano,
          correo: 'usurpador@iestpsuiza.edu.pe',
          titular_nombre: 'Usuario No Titular',
          activo: true,
        },
      ],
    });
    // Titularidad = false
    queryMock.mockResolvedValueOnce({ rows: [{ es_titular: false }] });

    const evento: EventoPendiente = {
      id_evento: 'e1000000-0000-0000-0000-000000000003',
      correlation_id: 'c1000000-0000-0000-0000-000000000003',
      agregado: 'Expediente',
      tipo_evento: 'calificacion_iniciada',
      payload: {
        usuario_id: idUsuarioCiudadano,
        expediente_id: idExpediente,
        cut: cutTest,
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await expect(destinoEmail.despachar(evento)).rejects.toThrow('no es titular legítimo del expediente');
    expect(enviarMock).not.toHaveBeenCalled();
  });

  // 2. Ciudadano Externo sin Cuenta (Radicación Pública)
  it('2.1 Ciudadano Externo: Resuelve correo declarado en sigd_tra.radicacion_publica mediante expediente_id y CUT', async () => {
    // 1. Titularidad expediente cuente (no tiene cuenta registrada)
    queryMock.mockResolvedValueOnce({ rows: [] });
    // 2. Consulta a sigd_tra.radicacion_publica
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          correo: 'ciudadano.externo@gmail.com',
          titular_nombre: 'Carlos Mendoza Ruiz',
        },
      ],
    });
    // 3. Bitácora de auditoría
    queryMock.mockResolvedValueOnce({ rows: [] });

    const evento: EventoPendiente = {
      id_evento: 'e2000000-0000-0000-0000-000000000001',
      correlation_id: 'c2000000-0000-0000-0000-000000000001',
      agregado: 'Expediente',
      tipo_evento: 'orden_pago_generada',
      payload: {
        expediente_id: idExpediente,
        cut: cutTest,
        cuerpo: {
          fechaRadicacionLegal: '2026-11-23',
        },
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destinoEmail.despachar(evento);

    expect(enviarMock).toHaveBeenCalledTimes(1);
    expect(enviarMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ciudadano.externo@gmail.com',
        subject: expect.stringContaining('Orden de Pago'),
      }),
      evento.id_evento,
    );
  });

  // 3. Funcionario Asignado (Asignación Inicial)
  it('3.1 Funcionario: Despacha notificación de asignación al nuevo evaluador institucional sin notificar al ciudadano', async () => {
    // 1. Consulta a cuenta_usuario del funcionario
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          correo: 'docente.evaluador@iestpsuiza.edu.pe',
          titular_nombre: 'Ing. Marco Ríos Ríos',
        },
      ],
    });
    // 2. Bitácora de auditoría
    queryMock.mockResolvedValueOnce({ rows: [] });

    const evento: EventoPendiente = {
      id_evento: 'e3000000-0000-0000-0000-000000000001',
      correlation_id: 'c3000000-0000-0000-0000-000000000001',
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteEvaluadorAsignado',
      payload: {
        identidad: { expediente_id: idExpediente, cut: cutTest },
        contexto: { id_usuario_docente: idDocenteNuevo },
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destinoEmail.despachar(evento);

    expect(enviarMock).toHaveBeenCalledTimes(1);
    expect(enviarMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'docente.evaluador@iestpsuiza.edu.pe',
        subject: expect.stringContaining('Asignación de Expediente para Atención'),
        html: expect.stringContaining('/bandeja/expedientes'),
      }),
      `${evento.id_evento}-asignacion`,
    );
  });

  // 4. Reasignaciones Diferenciadas (Ciudadano y Nuevo Funcionario)
  it('4.1 Reasignación: Genera dos notificaciones diferenciadas (al ciudadano y al nuevo docente, excluyendo al anterior)', async () => {
    // 1. Ciudadano: búsqueda en radicacion_publica (o cuenta)
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id_usuario: idUsuarioCiudadano,
          id_persona: idPersonaCiudadano,
          correo: 'administrado.titular@gmail.com',
          titular_nombre: 'María Elena Lozano',
          activo: true,
        },
      ],
    });
    // Titularidad
    queryMock.mockResolvedValueOnce({ rows: [{ es_titular: true }] });
    // Bitácora ciudadano
    queryMock.mockResolvedValueOnce({ rows: [] });

    // 2. Funcionario nuevo: búsqueda en cuenta_usuario
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          correo: 'nuevo.docente@iestpsuiza.edu.pe',
          titular_nombre: 'Dra. Carmen Vásquez',
        },
      ],
    });
    // Bitácora funcionario
    queryMock.mockResolvedValueOnce({ rows: [] });

    const evento: EventoPendiente = {
      id_evento: 'e4000000-0000-0000-0000-000000000001',
      correlation_id: 'c4000000-0000-0000-0000-000000000001',
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteEvaluadorReasignado',
      payload: {
        usuario_id: idUsuarioCiudadano,
        expediente_id: idExpediente,
        cut: cutTest,
        contexto: {
          evaluador_anterior_id: idDocenteAnterior,
          nuevo_evaluador_id: idDocenteNuevo,
        },
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destinoEmail.despachar(evento);

    expect(enviarMock).toHaveBeenCalledTimes(2);

    // Primer despacho: Ciudadano (sin datos internos)
    expect(enviarMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        to: 'administrado.titular@gmail.com',
        subject: expect.stringContaining('Actualización de Trámite'),
      }),
      `${evento.id_evento}-ciudadano`,
    );

    // Segundo despacho: Nuevo Funcionario (con acceso interno)
    expect(enviarMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        to: 'nuevo.docente@iestpsuiza.edu.pe',
        subject: expect.stringContaining('Asignación de Expediente'),
        html: expect.stringContaining('/bandeja/expedientes'),
      }),
      `${evento.id_evento}-funcionario`,
    );
  });

  // 5. Manejo de Correos Inválidos o Inexistentes (Fallo Seguro y Bitácora)
  it('5.1 Omite el envío y asienta en bitácora cuando el correo es inválido o no tiene formato RFC 5322', async () => {
    // Consulta titular no devuelve correo
    queryMock.mockResolvedValueOnce({ rows: [] });
    queryMock.mockResolvedValueOnce({ rows: [] }); // radicacion publica
    queryMock.mockResolvedValueOnce({ rows: [] }); // persona

    // Bitácora de omisión
    queryMock.mockResolvedValueOnce({ rows: [] });

    const evento: EventoPendiente = {
      id_evento: 'e5000000-0000-0000-0000-000000000001',
      correlation_id: 'c5000000-0000-0000-0000-000000000001',
      agregado: 'Expediente',
      tipo_evento: 'expediente_habilitado_recepcion',
      payload: {
        expediente_id: idExpediente,
        cut: cutTest,
        correoDeclarado: 'formato-invalido-sin-arroba',
      },
      intentos: 0,
      creado_en: new Date().toISOString(),
    };

    await destinoEmail.despachar(evento);

    // No se debe llamar a enviar
    expect(enviarMock).not.toHaveBeenCalled();

    // Se verifica el asiento de omisión justificada en bitácora
    const llamadaAuditoria = queryMock.mock.calls.find(([sql]) =>
      typeof sql === 'string' && sql.includes('OMISION_CORREO_INVALIDO_O_NO_HABILITADO'),
    );
    expect(llamadaAuditoria).toBeDefined();
  });

  // 6. Modo de Pruebas vs Modo Real en EmailService
  it('6.1 Modo de Pruebas (SMTP_TEST_ONLY=true): Redirige a la cuenta institucional autorizada', async () => {
    const emailTest = new EmailService('', '', {
      testOnly: true,
      testRecipient: 'institutoeducaconsuiza@gmail.com',
      user: 'institutoeducaconsuiza@gmail.com',
      pass: 'test-pass-1234',
    });

    // Simulamos transporter
    const sendMailMock = vi.fn().mockResolvedValue({
      messageId: '<test-msg-01@gmail.com>',
      response: '250 2.0.0 OK',
      accepted: ['institutoeducaconsuiza@gmail.com'],
    });
    (emailTest as unknown as { smtpTransporter: unknown }).smtpTransporter = {
      sendMail: sendMailMock,
    };

    const res = await emailTest.enviar(
      {
        to: 'ciudadano.real@gmail.com',
        subject: 'Notificación de Trámite',
        html: '<p>Contenido</p>',
      },
      'idemp-test-01',
    );

    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'institutoeducaconsuiza@gmail.com', // Redirigido
        headers: expect.objectContaining({
          'X-SIGD-Original-Recipient': 'ciudadano.real@gmail.com',
        }),
      }),
    );
    expect(res.destinatarioFinal).toBe('institutoeducaconsuiza@gmail.com');
    expect(res.destinatarioOriginal).toBe('ciudadano.real@gmail.com');
  });

  it('6.2 Modo Real (SMTP_TEST_ONLY=false): Envía directamente al destinatario resuelto sin sustituir por la cuenta emisora', async () => {
    const emailReal = new EmailService('', '', {
      testOnly: false,
      user: 'institutoeducaconsuiza@gmail.com',
      pass: 'test-pass-1234',
    });

    const sendMailMock = vi.fn().mockResolvedValue({
      messageId: '<real-msg-01@gmail.com>',
      response: '250 2.0.0 OK',
      accepted: ['ciudadano.destinatario@gmail.com'],
    });
    (emailReal as unknown as { smtpTransporter: unknown }).smtpTransporter = {
      sendMail: sendMailMock,
    };

    const res = await emailReal.enviar(
      {
        to: 'ciudadano.destinatario@gmail.com',
        subject: 'Notificación Real',
        html: '<p>Contenido Real</p>',
      },
      'idemp-real-01',
    );

    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ciudadano.destinatario@gmail.com', // Conserva el destinatario real
      }),
    );
    expect(res.destinatarioFinal).toBe('ciudadano.destinatario@gmail.com');
    expect(res.destinatarioOriginal).toBe('ciudadano.destinatario@gmail.com');
  });

  // 7. Idempotencia y Protección de Duplicados
  it('7.1 Idempotencia: No reenvía un correo si la clave de idempotencia ya fue procesada', async () => {
    const emailReal = new EmailService('', '', {
      testOnly: false,
      user: 'institutoeducaconsuiza@gmail.com',
      pass: 'test-pass-1234',
    });

    const sendMailMock = vi.fn().mockResolvedValue({
      messageId: '<msg-idemp-01@gmail.com>',
      response: '250 2.0.0 OK',
      accepted: ['docente@iestpsuiza.edu.pe'],
    });
    (emailReal as unknown as { smtpTransporter: unknown }).smtpTransporter = {
      sendMail: sendMailMock,
    };

    // Primer envío
    const res1 = await emailReal.enviar(
      { to: 'docente@iestpsuiza.edu.pe', subject: 'Asignación', html: '<p>Hola</p>' },
      'idemp-key-unica-01',
    );
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(res1.omitidoPorIdempotencia).toBeUndefined();

    // Segundo envío con misma clave
    const res2 = await emailReal.enviar(
      { to: 'docente@iestpsuiza.edu.pe', subject: 'Asignación', html: '<p>Hola</p>' },
      'idemp-key-unica-01',
    );
    expect(sendMailMock).toHaveBeenCalledTimes(1); // No incrementa
    expect(res2.omitidoPorIdempotencia).toBe(true);
    expect(res2.messageId).toBe('<msg-idemp-01@gmail.com>');
  });

  // 8. Punto de Corte Temporal de Outbox
  it('8.1 Protección de Corte Outbox: Omite el despacho de correo si el evento fue creado antes de la fecha de corte', async () => {
    process.env.OUTBOX_FECHA_CORTE = '2026-11-23T20:00:00.000Z';
    queryMock.mockResolvedValueOnce({ rows: [] }); // auditoría

    const eventoHistorico: EventoPendiente = {
      id_evento: 'e8000000-0000-0000-0000-000000000001',
      correlation_id: 'c8000000-0000-0000-0000-000000000001',
      agregado: 'Expediente',
      tipo_evento: 'radicacion_exitosa',
      payload: {
        cut: cutTest,
        correoDeclarado: 'historico@gmail.com',
      },
      intentos: 0,
      creado_en: '2026-10-25T12:00:00.000Z', // Previo a la fecha de corte
    };

    await destinoEmail.despachar(eventoHistorico);

    expect(enviarMock).not.toHaveBeenCalled();

    const llamadaAuditoria = queryMock.mock.calls.find(([sql]) =>
      typeof sql === 'string' && sql.includes('OMISION_CORREO_INVALIDO_O_NO_HABILITADO'),
    );
    expect(llamadaAuditoria).toBeDefined();

    delete process.env.OUTBOX_FECHA_CORTE;
  });
});
