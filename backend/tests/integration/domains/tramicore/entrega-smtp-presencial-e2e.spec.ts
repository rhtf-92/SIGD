import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import supertest from 'supertest';
import type { Express } from 'express';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { DestinoEmail } from '../../../../src/audit/despachador-notificaciones.js';
import { SmtpService } from '../../../../src/core/notifications/smtp.service.js';

interface MensajeSmtpRecibido {
  to: string[];
  raw: string;
}

/**
 * Servidor SMTP TCP real mínimo (RFC 5321) en loopback 127.0.0.1 para probar
 * Nodemailer end-to-end sin inventar credenciales externas ni simular el protocolo.
 */
function iniciarServidorSmtpPrueba(): Promise<{
  port: number;
  mensajes: MensajeSmtpRecibido[];
  setForzarFallo: (fallar: boolean) => void;
  cerrar: () => Promise<void>;
}> {
  const mensajes: MensajeSmtpRecibido[] = [];
  let forzarFallo = false;

  const server = net.createServer((socket) => {
    let buffer = '';
    let enData = false;
    let currentTo: string[] = [];
    let dataBuffer = '';

    socket.write('220 sigd-smtp-test.local ESMTP\r\n');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');

      while (true) {
        if (enData) {
          const endIdx = buffer.indexOf('\r\n.\r\n');
          if (endIdx === -1) break;
          dataBuffer += buffer.slice(0, endIdx);
          buffer = buffer.slice(endIdx + 5);
          enData = false;

          if (forzarFallo) {
            socket.write('451 Requested action aborted: temporary SMTP failure\r\n');
          } else {
            mensajes.push({ to: currentTo, raw: dataBuffer });
            socket.write('250 2.0.0 Ok: queued as smtp-test-msg\r\n');
          }
          dataBuffer = '';
          currentTo = [];
          continue;
        }

        const lineIdx = buffer.indexOf('\r\n');
        if (lineIdx === -1) break;
        const line = buffer.slice(0, lineIdx);
        buffer = buffer.slice(lineIdx + 2);
        const upper = line.toUpperCase();

        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-sigd-smtp-test.local\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        } else if (upper.startsWith('AUTH')) {
          socket.write('235 2.7.0 Authentication successful\r\n');
        } else if (upper.startsWith('MAIL FROM:')) {
          if (forzarFallo) socket.write('421 Service temporarily unavailable\r\n');
          else socket.write('250 2.1.0 Ok\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          const m = line.match(/<([^>]+)>/);
          if (m) currentTo.push(m[1]);
          socket.write('250 2.1.5 Ok\r\n');
        } else if (upper === 'DATA') {
          enData = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        mensajes,
        setForzarFallo: (v: boolean) => {
          forzarFallo = v;
        },
        cerrar: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

describe('Fase 7 (1–13) — Entrega Final SMTP Verificado y Recojo Presencial (PostgreSQL + MinIO + SMTP Loopback Real)', () => {
  let basePool: Pool;
  let txClient: PoolClient;
  let pool: Pool;
  let s3: S3Client;
  let app: Express;
  let bucket: string;
  let smtpServer: Awaited<ReturnType<typeof iniciarServidorSmtpPrueba>>;
  let s3Disponible = false;

  const secret = process.env.AUTH_JWT_SECRET || 'int_secret_smtp_presencial_32_chars!';
  process.env.AUTH_JWT_SECRET = secret;

  const anteriorEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    SMTP_FROM: process.env.SMTP_FROM,
    FRONTEND_URL: process.env.FRONTEND_URL,
  };

  const tag = Date.now().toString().slice(-6);
  const rand4 = tag.slice(-4);
  const dniEmail = `71${tag}`;
  const dniPresencial = `72${tag}`;
  const dniTercero = `73${tag}`;
  const correoVerificado = `externo.${tag}@iestp-test.pe`;
  const correoIncorrecto = `otro.${tag}@iestp-test.pe`;

  const cutEmail = `EXP-2099-71${rand4}`;
  const cutPresencial = `EXP-2099-72${rand4}`;

  const expEmailId = crypto.randomUUID();
  const expPresencialId = crypto.randomUUID();
  const resEmailId = crypto.randomUUID();
  const resPresencialId = crypto.randomUUID();
  const personaEmailId = crypto.randomUUID();
  const personaPresencialId = crypto.randomUUID();
  const personaOperadorId = crypto.randomUUID();
  const operadorId = crypto.randomUUID();
  const personaOpSinHabId = crypto.randomUUID();
  const opSinHabId = crypto.randomUUID();
  const terceroId = crypto.randomUUID();
  const personaTerceroId = crypto.randomUUID();

  const cvdEmail = `CVD-2099-EM${tag}01`;
  const cvdPres = `CVD-2099-PR${tag}02`;
  const s3KeyEmail = `firmados/it-smtp-email-${tag}.pdf`;
  const s3KeyPres = `firmados/it-smtp-pres-${tag}.pdf`;

  const loadEnvIfMissing = () => {
    if (process.env.DATABASE_URL && process.env.S3_ACCESS_KEY) return;
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m && !process.env[m[1]]) {
          process.env[m[1]] = m[2].trim();
        }
      }
    }
  };

  beforeAll(async () => {
    loadEnvIfMissing();
    smtpServer = await iniciarServidorSmtpPrueba();
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(smtpServer.port);
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'notificador@iestp-suiza.local';
    process.env.SMTP_PASSWORD = 'loopback-only-test-key';
    process.env.SMTP_FROM = 'SIGD IESTP Suiza <notificador@iestp-suiza.local>';
    process.env.FRONTEND_URL = 'http://localhost:5173';

    basePool = new Pool({ connectionString: process.env.DATABASE_URL! });
    txClient = await basePool.connect();
    await txClient.query('BEGIN');

    let qChain: Promise<any> = Promise.resolve();
    const runSerialized = (text: any, values?: any) => {
      const next = qChain.then(() => txClient.query(text, values));
      qChain = next.catch(() => undefined);
      return next;
    };

    pool = {
      query: (text: any, values?: any) => runSerialized(text, values),
      connect: async () => ({
        query: (text: any, values?: any) => runSerialized(text, values),
        release: () => undefined,
      }),
    } as unknown as Pool;

    const cfg = obtenerConfiguracionS3();
    bucket = cfg.bucket;
    s3 = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
      forcePathStyle: cfg.forcePathStyle,
    });

    const pdfMinimal = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
    );
    try {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: s3KeyEmail, Body: pdfMinimal, ContentType: 'application/pdf' }));
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: s3KeyPres, Body: pdfMinimal, ContentType: 'application/pdf' }));
      s3Disponible = true;
    } catch {
      s3Disponible = false;
    }

    app = construirApp(pool, { s3Client: s3 });

    const tdRes = await pool.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento LIMIT 1`,
    );
    const tipoDocId = tdRes.rows[0].tipo_documental_id;
    const hashPdf = crypto.createHash('sha256').update(pdfMinimal).digest('hex');

    // Personas externas (sin cuenta) + operador institucional habilitado + trabajador sin habilitación + tercero ciudadano
    await pool.query(
      `INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
       VALUES ($1::uuid, 'NATURAL', $2),
              ($3::uuid, 'NATURAL', $4),
              ($5::uuid, 'NATURAL', $6),
              ($7::uuid, 'NATURAL', $8),
              ($9::uuid, 'NATURAL', $10)`,
      [
        personaEmailId, dniEmail,
        personaPresencialId, dniPresencial,
        personaOperadorId, `61${tag}`,
        personaOpSinHabId, `62${tag}`,
        personaTerceroId, dniTercero,
      ],
    );
    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
       VALUES ($1::uuid, 'Externo', 'Email', 'Externo Email', $2),
              ($3::uuid, 'Externo', 'Presencial', 'Externo Presencial', $4),
              ($5::uuid, 'Operador', 'Mesa Partes', 'Operador Mesa Partes', $6),
              ($7::uuid, 'Operador', 'Sin Habilitacion', 'Operador Sin Habilitacion', $8),
              ($9::uuid, 'Tercero', 'No Autorizado', 'Tercero No Autorizado', $10)`,
      [
        personaEmailId, correoVerificado,
        personaPresencialId, `pres.${tag}@iestp-test.pe`,
        personaOperadorId, `op.${tag}@iestp-suiza.edu.pe`,
        personaOpSinHabId, `opsinh.${tag}@iestp-suiza.edu.pe`,
        personaTerceroId, `ter.${tag}@iestp-test.pe`,
      ],
    );
    await pool.query(
      `INSERT INTO sigd_auth.cuenta_usuario (
         id_usuario, id_persona, usuario, correo, password_hash, activo, condicion_actor, estado_cuenta, token_version
       )
       VALUES ($1::uuid, $2::uuid, $3, $4, '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TRUE, 'INTERNO', 'ACTIVA', 1),
              ($5::uuid, $6::uuid, $7, $8, '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TRUE, 'INTERNO', 'ACTIVA', 1),
              ($9::uuid, $10::uuid, $11, $12, '$argon2id$v=19$m=65536,t=3,p=4$c2lnZHRlc3RzYWx0$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TRUE, 'EXTERNO', 'ACTIVA', 1)`,
      [
        operadorId, personaOperadorId, `op_${tag}`, `op.${tag}@iestp-suiza.edu.pe`,
        opSinHabId, personaOpSinHabId, `opsinh_${tag}`, `opsinh.${tag}@iestp-suiza.edu.pe`,
        terceroId, personaTerceroId, `ter_${tag}`, `ter.${tag}@iestp-test.pe`,
      ],
    );

    const tvRes = await pool.query<{ id_tipo_vinculo: number }>(
      `SELECT id_tipo_vinculo FROM sigd_auth.tipo_vinculo_institucional WHERE codigo = 'ADMINISTRATIVO' LIMIT 1`,
    );
    let idVinculoOperador: string | null = null;
    if (tvRes.rows[0]) {
      const vOp = await pool.query<{ id_vinculo: string }>(
        `INSERT INTO sigd_auth.vinculo_institucional (
           id_persona, id_tipo_vinculo, estado, vigente_desde, verificado, verificado_en, fuente_verificacion
         ) VALUES ($1::uuid, $2, 'ACTIVO', now(), TRUE, now(), 'E2E_SMTP_PRESENCIAL') RETURNING id_vinculo`,
        [personaOperadorId, tvRes.rows[0].id_tipo_vinculo],
      );
      idVinculoOperador = vOp.rows[0]?.id_vinculo ?? null;
    }

    const rolMpRes = await pool.query<{ rol_id: string }>(
      `SELECT rol_id FROM sigd_org.rol_sistema WHERE codigo = 'MESA_PARTES' LIMIT 1`,
    );
    const areaMpRes = await pool.query<{ area_id: string }>(
      `SELECT area_id FROM sigd_org.area WHERE codigo IN ('MP', 'SDA') ORDER BY CASE WHEN codigo = 'MP' THEN 0 ELSE 1 END LIMIT 1`,
    );
    const rolMpId = rolMpRes.rows[0].rol_id;
    const areaMpId = areaMpRes.rows[0]?.area_id ?? null;

    await pool.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde)
       VALUES ($1::uuid, $2::uuid, $3::uuid, now()),
              ($4::uuid, $2::uuid, $3::uuid, now())`,
      [operadorId, rolMpId, areaMpId, opSinHabId],
    );
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, id_vinculo_origen, rol_id, area_id, ambito_delegado, estado, fecha_inicio, motivo
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, '{}'::jsonb, 'ACTIVA', now() - interval '1 minute', 'Habilitación E2E recojo presencial')`,
      [personaOperadorId, operadorId, idVinculoOperador, rolMpId, areaMpId],
    );

    // Dos expedientes externos sin cuenta (uno DIGITAL_EMAIL, otro RECOJO_PRESENCIAL)
    for (const item of [
      { id: expEmailId, cut: cutEmail, pid: personaEmailId, dni: dniEmail, num: '710001' },
      { id: expPresencialId, cut: cutPresencial, pid: personaPresencialId, dni: dniPresencial, num: '720002' },
    ]) {
      await pool.query(
        `INSERT INTO sigd_tra.expediente (
           expediente_id, codigo_expediente, numero, dni_solicitante,
           tipo_documental_id, solicitante_id, id_usuario_creador, estado, fecha_radicacion
         ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, NULL, 'RESUELTO', now())`,
        [item.id, item.cut, `${tag}${item.num}`, item.dni, tipoDocId, item.pid],
      );
      await pool.query(
        `INSERT INTO sigd_tra.tramite (expediente_id, asunto) VALUES ($1::uuid, $2)`,
        [item.id, `Certificado externo ${item.cut}`],
      );
      await pool.query(
        `INSERT INTO sigd_tra.orden_pago (
           expediente_id, codigo_pago, solicitante_id, concepto, monto, moneda,
           estado, metodo_pago, codigo_recibo, fecha_vencimiento, fecha_pago
         ) VALUES ($1::uuid, $2, $3::uuid, 'Certificado de Inglés', 100.00, 'PEN', 'CONFIRMADO', 'EFECTIVO', $4, now() + interval '7 days', now())`,
        [item.id, `PAG-2099-${tag}-${item.num}`, item.pid, `REC-2099-${tag}-${item.num}`],
      );
    }

    // Resoluciones firmadas + adjuntos + firma digital para ambos expedientes
    await pool.query(
      `INSERT INTO sigd_doc.resolucion (
         resolucion_id, expediente_tra_id, numero_borrador, numero_resolucion, tipo_resolucion, asunto, estado, fecha_proyeccion, firmado_en
       ) VALUES
         ($1::uuid, $2::uuid, $3, $4, 'DIRECTORAL_ADMINISTRATIVA', 'Resolución Email Externo', 'NOTIFICADA', CURRENT_DATE, now()),
         ($5::uuid, $6::uuid, $7, $8, 'DIRECTORAL_ADMINISTRATIVA', 'Resolución Recojo Presencial', 'NOTIFICADA', CURRENT_DATE, now())`,
      [
        resEmailId, expEmailId, `BORR-EM-${tag}`, `RD-2099-EM${tag}`,
        resPresencialId, expPresencialId, `BORR-PR-${tag}`, `RD-2099-PR${tag}`,
      ],
    );
    await pool.query(
      `INSERT INTO sigd_doc.documento_adjunto (
         documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
         s3_bucket, s3_key, sha256, tamano_bytes, mime_type
       ) VALUES
         ($1::uuid, $2::uuid, $3::uuid, 'res-em.pdf', $4, $5, $6, $7, 'application/pdf'),
         ($8::uuid, $9::uuid, $3::uuid, 'res-pr.pdf', $4, $10, $6, $7, 'application/pdf')`,
      [resEmailId, expEmailId, tipoDocId, bucket, s3KeyEmail, hashPdf, pdfMinimal.length, resPresencialId, expPresencialId, s3KeyPres],
    );
    await pool.query(
      `INSERT INTO sigd_doc.firma_digital_documento (
         documento_id, cvd, sha256_firmado, firmante, s3_bucket, s3_key, estado, proveedor_firma, fecha_sello_tsa
       ) VALUES
         ($1::uuid, $2, $3, 'DIRECTOR TEST', $4, $5, 'FIRMADO_DIGITALMENTE', 'MOCK_TEST', now()),
         ($6::uuid, $7, $3, 'DIRECTOR TEST', $4, $8, 'FIRMADO_DIGITALMENTE', 'MOCK_TEST', now())`,
      [resEmailId, cvdEmail, hashPdf, bucket, s3KeyEmail, resPresencialId, cvdPres, s3KeyPres],
    );
  });

  afterAll(async () => {
    try {
      if (s3Disponible) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3KeyEmail })).catch(() => undefined);
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3KeyPres })).catch(() => undefined);
      }
      if (txClient) {
        await txClient.query('ROLLBACK').catch(() => undefined);
        txClient.release();
      }
      await smtpServer?.cerrar();
    } finally {
      Object.entries(anteriorEnv).forEach(([k, v]) => {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      });
      await basePool?.end().catch(() => undefined);
    }
  });

  it('cubre flujo completo SMTP verificado, enlace seguro/caducado, fallo/reintento, recojo presencial, duplicado y control de acceso', async () => {
    if (!s3Disponible) {
      throw new Error('MinIO requerido para la prueba de integración.');
    }

    // 1. Verificar conexión SMTP real (contra servidor TCP loopback)
    const smtp = new SmtpService();
    const verifConn = await smtp.verificarConexion();
    expect(verifConn).toEqual({ configured: true, ok: true });

    // 2. Correo de confirmación de contacto (OTP real enviado por SMTP y validado)
    const resOtp = await supertest(app)
      .post('/api/v1/tramites/contacto/correo/solicitar-codigo')
      .send({ correo: correoVerificado, documentoIdentidad: dniEmail });
    expect(resOtp.status).toBe(200);
    expect(resOtp.body.smtpAceptado).toBe(true);
    expect(resOtp.body.verificacionId).toBeTruthy();

    const msgOtp = smtpServer.mensajes.find((m) => m.to.includes(correoVerificado));
    expect(msgOtp).toBeDefined();
    // Extraer OTP de 6 dígitos del cuerpo del correo (no de headers MIME)
    const bodySolo = msgOtp!.raw.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/=\r\n/g, '');
    const otpMatch = bodySolo.match(/^\s*(\d{6})\s*$/m) ?? bodySolo.match(/>(\d{6})</);
    expect(otpMatch).not.toBeNull();
    const codigoOtp = otpMatch![1];

    // Código incorrecto rechazado
    const resOtpBad = await supertest(app)
      .post('/api/v1/tramites/contacto/correo/confirmar-codigo')
      .send({
        verificacionId: resOtp.body.verificacionId,
        correo: correoVerificado,
        documentoIdentidad: dniEmail,
        codigo: '000000',
      });
    expect(resOtpBad.status).toBe(400);

    // Código correcto confirmado
    const resOtpOk = await supertest(app)
      .post('/api/v1/tramites/contacto/correo/confirmar-codigo')
      .send({
        verificacionId: resOtp.body.verificacionId,
        correo: correoVerificado,
        documentoIdentidad: dniEmail,
        codigo: codigoOtp,
      });
    expect(resOtpOk.status).toBe(200);
    expect(resOtpOk.body.verificado).toBe(true);
    expect(resOtpOk.body.tokenVerificacion).toBeTruthy();

    // Configurar modalidades en BD (equivalente a lo que persiste radicarDigital al radicar)
    await pool.query(
      `INSERT INTO sigd_tra.expediente_entrega_configuracion (
         expediente_id, modalidad, correo_destino, correo_verificado, verificacion_id
       ) VALUES
         ($1::uuid, 'DIGITAL_EMAIL', $2, TRUE, $3::uuid),
         ($4::uuid, 'RECOJO_PRESENCIAL', $5, FALSE, NULL)`,
      [expEmailId, correoVerificado, resOtp.body.verificacionId, expPresencialId, `pres.${tag}@iestp-test.pe`],
    );

    // 8. SMTP fallido -> DestinoEmail propaga error, registra FALLIDO, y al reintentar tiene éxito sin duplicar
    const destinoEmail = new DestinoEmail(pool, smtp, s3);
    const evtEmail = {
      id_evento: crypto.randomUUID(),
      correlation_id: crypto.randomUUID(),
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteAtendido',
      payload: { expediente_id: expEmailId, cut: cutEmail, asunto: 'Certificado de Inglés' },
      intentos: 1,
    };

    smtpServer.setForzarFallo(true);
    await expect(destinoEmail.despachar(evtEmail)).rejects.toThrow(/SMTP_DELIVERY_FAILED/);
    const regFallido = await pool.query<{ estado_envio: string; intentos: number }>(
      `SELECT estado_envio, intentos FROM sigd_tra.entrega_registro_envio WHERE expediente_id = $1::uuid`,
      [expEmailId],
    );
    expect(regFallido.rows[0].estado_envio).toBe('FALLIDO');
    expect(regFallido.rows[0].intentos).toBe(1);

    // 3. Reintento con SMTP recuperado -> envío exitoso e idempotencia (segundo despacho no duplica)
    smtpServer.setForzarFallo(false);
    const countAntes = smtpServer.mensajes.length;
    await expect(destinoEmail.despachar(evtEmail)).resolves.toBeUndefined();
    expect(smtpServer.mensajes.length).toBe(countAntes + 1);

    // Segundo intento del mismo evento -> estrictamente idempotente (0 envíos extra)
    await expect(destinoEmail.despachar(evtEmail)).resolves.toBeUndefined();
    expect(smtpServer.mensajes.length).toBe(countAntes + 1);

    // Extraer token del correo enviado (normalizando line wraps SMTP)
    const msgResultado = smtpServer.mensajes[smtpServer.mensajes.length - 1];
    const textoLimpio = msgResultado.raw.replace(/=\r\n/g, '').replace(/\r\n/g, '');
    const tokenMatch = textoLimpio.match(/\/entrega-segura\/([a-f0-9]{64})/i);
    expect(tokenMatch).not.toBeNull();
    const tokenEnlace = tokenMatch![1];
    expect(textoLimpio).not.toContain(dniEmail);
    expect(textoLimpio).not.toContain('firmados/');

    // Consulta CUT muestra aceptado por SMTP SIN confirmar lectura y pago confirmado (no "Gratuito")
    const consultaEmail = await supertest(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutEmail, documento: dniEmail });
    expect(consultaEmail.status).toBe(200);
    expect(consultaEmail.body.estadoPago).toBe('CONFIRMADO');
    expect(consultaEmail.body.resultadoPublico.modalidadEntrega).toBe('DIGITAL_EMAIL');
    expect(consultaEmail.body.resultadoPublico.estadoEnvioSmtp).toBe('ACEPTADO_SMTP');
    expect(consultaEmail.body.resultadoPublico.estadoNotificacion).toBe('ENVIADO_SMTP_SIN_CONFIRMAR_LECTURA');
    expect(consultaEmail.body.resultadoPublico.entregaEfectivaAcreditada).toBe(false);

    // 6. Correo incorrecto o DNI incorrecto bloqueado en enlace temporal (403)
    const descCorreoMal = await supertest(app)
      .post(`/api/v1/entrega-segura/${tokenEnlace}/descargar`)
      .send({ documentoIdentidad: dniEmail, correo: correoIncorrecto });
    expect(descCorreoMal.status).toBe(403);

    const descDniMal = await supertest(app)
      .post(`/api/v1/entrega-segura/${tokenEnlace}/descargar`)
      .send({ documentoIdentidad: dniTercero, correo: correoVerificado });
    expect(descDniMal.status).toBe(403);

    // 4. Descarga autorizada por enlace temporal (verifica MinIO + registra descarga)
    const infoEnlace = await supertest(app).get(`/api/v1/entrega-segura/${tokenEnlace}`);
    expect(infoEnlace.status).toBe(200);
    expect(infoEnlace.body.cut).toBe(cutEmail);

    const descOk = await supertest(app)
      .post(`/api/v1/entrega-segura/${tokenEnlace}/descargar`)
      .send({ documentoIdentidad: dniEmail, correo: correoVerificado });
    expect(descOk.status).toBe(200);
    expect(descOk.body.downloadUrl).toContain(s3KeyEmail);
    expect(descOk.body.cvd).toBe(cvdEmail);

    // 5. Enlace caducado -> 410 ENLACE_CADUCADO
    await pool.query(
      `UPDATE sigd_tra.entrega_enlace_temporal SET expira_en = now() - interval '1 minute' WHERE expediente_id = $1::uuid`,
      [expEmailId],
    );
    const infoCaducada = await supertest(app).get(`/api/v1/entrega-segura/${tokenEnlace}`);
    expect(infoCaducada.status).toBe(410);
    expect(infoCaducada.body.code).toBe('ENLACE_CADUCADO');

    // 9, 10 y 13. Recojo presencial: generar ticket -> no ENTREGADO aún -> tercero rechazado -> operador registra entrega -> duplicado rechazado
    const evtPres = {
      id_evento: crypto.randomUUID(),
      correlation_id: crypto.randomUUID(),
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteAtendido',
      payload: { expediente_id: expPresencialId, cut: cutPresencial, asunto: 'Certificado Presencial' },
      intentos: 1,
    };
    await expect(destinoEmail.despachar(evtPres)).resolves.toBeUndefined();

    const consultaPresAntes = await supertest(app)
      .post('/api/v1/tramites/consulta-publica')
      .send({ cut: cutPresencial, documento: dniPresencial });
    expect(consultaPresAntes.status).toBe(200);
    expect(consultaPresAntes.body.resultadoPublico.modalidadEntrega).toBe('RECOJO_PRESENCIAL');
    expect(consultaPresAntes.body.resultadoPublico.ticketRecojo.estado).toBe('DISPONIBLE_RECOJO');
    expect(consultaPresAntes.body.resultadoPublico.entregaEfectivaAcreditada).toBe(false);
    const codigoRecojo = consultaPresAntes.body.resultadoPublico.ticketRecojo.codigoRecojo;

    const tokenTercero = firmarTokenAcceso({
      sub: terceroId,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
      tv: 1,
      secreto: secret,
    });
    const tokenOpSinHab = firmarTokenAcceso({
      sub: opSinHabId,
      roles: ['MESA_PARTES'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: secret,
    });
    const tokenOperador = firmarTokenAcceso({
      sub: operadorId,
      roles: ['MESA_PARTES'],
      ctx: 'INSTITUCIONAL',
      tv: 1,
      secreto: secret,
    });

    // 13. Usuario no autorizado (CIUDADANO, contexto PERSONAL, o trabajador sin habilitación / revocado) bloqueado
    const entregaNoAuth = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenTercero}`)
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Intruso',
        receptorDocumento: dniTercero,
      });
    expect(entregaNoAuth.status).toBe(403);

    const entregaSinHabilitacion = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenOpSinHab}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL')
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Externo Presencial',
        receptorDocumento: dniPresencial,
      });
    expect(entregaSinHabilitacion.status).toBe(403);

    // Con token_version revocado en cuenta -> 401 aunque conserve firma criptográfica válida
    await pool.query(
      `UPDATE sigd_auth.cuenta_usuario SET token_version = token_version + 1 WHERE id_usuario = $1::uuid`,
      [opSinHabId],
    );
    const entregaTokenRevocado = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenOpSinHab}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL')
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Externo Presencial',
        receptorDocumento: dniPresencial,
      });
    expect(entregaTokenRevocado.status).toBe(401);

    // Con habilitación institucional explícitamente REVOCADA y tv actualizado -> 403
    const tokenOpHabRevocada = firmarTokenAcceso({
      sub: opSinHabId,
      roles: ['MESA_PARTES'],
      ctx: 'INSTITUCIONAL',
      tv: 2,
      secreto: secret,
    });
    await pool.query(
      `INSERT INTO sigd_org.habilitacion_institucional (
         id_persona, id_usuario, rol_id, estado, fecha_inicio, fecha_fin, motivo
       )
       SELECT $1::uuid, $2::uuid, rol_id, 'REVOCADA', now() - interval '2 days', now() - interval '1 hour', 'Revocada en prueba'
         FROM sigd_org.rol_sistema WHERE codigo = 'MESA_PARTES' LIMIT 1`,
      [personaOpSinHabId, opSinHabId],
    );
    const entregaHabRevocada = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenOpHabRevocada}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL')
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Externo Presencial',
        receptorDocumento: dniPresencial,
      });
    expect(entregaHabRevocada.status).toBe(403);

    const entregaCtxPersonal = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenOperador}`)
      .set('x-contexto-operacion', 'PERSONAL')
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Externo Presencial',
        receptorDocumento: dniPresencial,
      });
    expect(entregaCtxPersonal.status).toBe(403);

    // 9. Entrega física autorizada por funcionario -> ENTREGADO
    const entregaOk = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenOperador}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL')
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Externo Presencial',
        receptorDocumento: dniPresencial,
        observacion: 'DNI original validado en ventanilla',
      });
    expect(entregaOk.status).toBe(200);
    expect(entregaOk.body.estado).toBe('ENTREGADO');
    expect(entregaOk.body.evidenciaRecepcion).toContain('ACTA-ENT-');

    // 10. Intento de recojo duplicado -> 409 TICKET_YA_ENTREGADO
    const entregaDup = await supertest(app)
      .post(`/api/v1/tramites/expedientes/${expPresencialId}/recojo-presencial/entregar`)
      .set('Authorization', `Bearer ${tokenOperador}`)
      .set('x-contexto-operacion', 'INSTITUCIONAL')
      .send({
        codigoRecojo,
        receptorTipo: 'TITULAR',
        receptorNombre: 'Externo Presencial',
        receptorDocumento: dniPresencial,
      });
    expect(entregaDup.status).toBe(409);
    expect(entregaDup.body.code).toBe('TICKET_YA_ENTREGADO');

    // 7. SMTP no configurado -> registra NO_CONFIGURADO sin romper
    delete process.env.SMTP_HOST;
    const resSinSmtp = await supertest(app)
      .post('/api/v1/tramites/contacto/correo/solicitar-codigo')
      .send({ correo: correoVerificado, documentoIdentidad: dniEmail });
    expect(resSinSmtp.status).toBe(200);
    expect(resSinSmtp.body.estadoEnvio).toBe('NO_CONFIGURADO');
    expect(resSinSmtp.body.smtpAceptado).toBe(false);
  });
});
