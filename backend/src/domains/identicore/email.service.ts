import nodemailer, { type Transporter } from 'nodemailer';
import { AppError } from '../../shared/domain/errors/index.js';

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  from?: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
}

export type ModoEnvioEmail = 'GMAIL_API' | 'GMAIL_SMTP' | 'RESEND' | 'SIMULADO';
export type EmailProvider = 'gmail_api' | 'smtp' | 'resend' | 'auto';

export interface ResultadoEnvioEmail {
  messageId: string;
  response: string;
  accepted: string[];
  modoEnvio: ModoEnvioEmail;
  idempotencyKey: string;
  destinatarioFinal: string;
  destinatarioOriginal: string;
  omitidoPorIdempotencia?: boolean;
}

export interface CorreoEnviadoRegistro {
  to: string;
  originalTo?: string;
  subject: string;
  html: string;
  idempotencyKey: string;
  enviadoEn: Date;
  messageId?: string;
  response?: string;
  modoEnvio: ModoEnvioEmail;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  testOnly: boolean;
  testRecipient: string;
}

export interface GmailApiConfig {
  user: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fromName: string;
  testOnly: boolean;
  testRecipient: string;
}

export interface ResultadoVerificacionSmtp {
  ok: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  error?: string;
  detalle?: string;
}

export interface ResultadoVerificacionGmailApi {
  ok: boolean;
  provider: 'gmail_api';
  user: string;
  error?: string;
  detalle?: string;
}

function codificarBase64Url(buffer: Buffer): string {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export class EmailService {
  private correosEnviados: CorreoEnviadoRegistro[] = [];
  private llavesIdempotencia: Set<string> = new Set();
  private simularFalloActivo = false;
  private simularFalloError: Error | null = null;
  private smtpTransporter: Transporter | null = null;
  private mimeTransporter: Transporter | null = null;
  private gmailAccessTokenCache: { token: string; expiresAt: number } | null = null;
  private readonly emailProvider: EmailProvider;
  private readonly smtpConfig: SmtpConfig;
  private readonly gmailApiConfig: GmailApiConfig;

  constructor(
    private readonly apiKey: string = '',
    private readonly from: string = '',
    configPersonalizada?: Partial<SmtpConfig>,
    gmailConfigPersonalizada?: Partial<GmailApiConfig>,
    providerPersonalizado?: EmailProvider,
  ) {
    const rawProvider = (providerPersonalizado ?? process.env.EMAIL_PROVIDER ?? 'auto').trim().toLowerCase();
    this.emailProvider =
      rawProvider === 'gmail_api' || rawProvider === 'smtp' || rawProvider === 'resend'
        ? rawProvider
        : 'auto';

    const fromNameDefault =
      process.env.EMAIL_FROM_NAME ??
      process.env.SMTP_FROM_NAME ??
      'SIGD RENATO - IESTP Suiza';

    this.smtpConfig = {
      host: configPersonalizada?.host ?? process.env.SMTP_HOST ?? 'smtp.gmail.com',
      port: Number(configPersonalizada?.port ?? process.env.SMTP_PORT ?? 465),
      secure: configPersonalizada?.secure ?? (process.env.SMTP_SECURE !== 'false'),
      user: configPersonalizada?.user ?? process.env.SMTP_USER ?? 'institutoeducaconsuiza@gmail.com',
      pass: configPersonalizada?.pass ?? process.env.SMTP_PASS ?? '',
      fromName: configPersonalizada?.fromName ?? fromNameDefault,
      testOnly: configPersonalizada?.testOnly ?? (process.env.SMTP_TEST_ONLY !== 'false'),
      testRecipient: configPersonalizada?.testRecipient ?? process.env.SMTP_TEST_RECIPIENT ?? 'institutoeducaconsuiza@gmail.com',
    };

    const gmailTestOnlyEnv = process.env.EMAIL_TEST_ONLY ?? process.env.SMTP_TEST_ONLY;
    this.gmailApiConfig = {
      user: (gmailConfigPersonalizada?.user ?? process.env.GMAIL_USER ?? '').trim(),
      clientId: (gmailConfigPersonalizada?.clientId ?? process.env.GMAIL_CLIENT_ID ?? '').trim(),
      clientSecret: (gmailConfigPersonalizada?.clientSecret ?? process.env.GMAIL_CLIENT_SECRET ?? '').trim(),
      refreshToken: (gmailConfigPersonalizada?.refreshToken ?? process.env.GMAIL_REFRESH_TOKEN ?? '').trim(),
      fromName: gmailConfigPersonalizada?.fromName ?? fromNameDefault,
      testOnly: gmailConfigPersonalizada?.testOnly ?? (gmailTestOnlyEnv === 'true'),
      testRecipient:
        gmailConfigPersonalizada?.testRecipient ??
        process.env.EMAIL_TEST_RECIPIENT ??
        process.env.SMTP_TEST_RECIPIENT ??
        process.env.GMAIL_USER ??
        'institutoeducaconsuiza@gmail.com',
    };
  }

  private sanitizarError(mensaje: string): string {
    let limpio = mensaje;
    for (const secreto of [
      this.smtpConfig.pass,
      this.gmailApiConfig.clientSecret,
      this.gmailApiConfig.refreshToken,
      this.gmailAccessTokenCache?.token,
    ]) {
      if (secreto && secreto.length > 0) {
        limpio = limpio.split(secreto).join('***');
      }
    }
    return limpio;
  }

  obtenerProveedorActivo(): EmailProvider {
    return this.emailProvider;
  }

  obtenerConfiguracionSmtp(): Omit<SmtpConfig, 'pass'> {
    const { pass, ...publicConfig } = this.smtpConfig;
    return publicConfig;
  }

  obtenerConfiguracionGmailApi(): Omit<GmailApiConfig, 'clientSecret' | 'refreshToken'> & { configurado: boolean } {
    return {
      user: this.gmailApiConfig.user,
      clientId: this.gmailApiConfig.clientId,
      fromName: this.gmailApiConfig.fromName,
      testOnly: this.gmailApiConfig.testOnly,
      testRecipient: this.gmailApiConfig.testRecipient,
      configurado: this.estaConfiguradoGmailApi(),
    };
  }

  estaConfiguradoGmailApi(): boolean {
    return Boolean(
      this.gmailApiConfig.user &&
      this.gmailApiConfig.clientId &&
      this.gmailApiConfig.clientSecret &&
      this.gmailApiConfig.refreshToken
    );
  }

  estaConfiguradoSmtp(): boolean {
    return Boolean(this.smtpConfig.user && this.smtpConfig.pass && this.smtpConfig.pass.trim().length > 0);
  }

  private debeUsarGmailApi(): boolean {
    if (this.emailProvider === 'gmail_api') return true;
    if (this.emailProvider === 'auto') return this.estaConfiguradoGmailApi();
    return false;
  }

  private debeUsarSmtp(): boolean {
    if (this.emailProvider === 'gmail_api' || this.emailProvider === 'resend') return false;
    return this.estaConfiguradoSmtp();
  }

  private obtenerTransporter(): Transporter {
    if (!this.smtpTransporter) {
      if (!this.estaConfiguradoSmtp()) {
        throw new AppError({
          code: 'SMTP_CONFIG_INCOMPLETE',
          status: 500,
          message: 'Configuración SMTP incompleta: falta SMTP_USER o SMTP_PASS en el entorno privado.',
        });
      }

      this.smtpTransporter = nodemailer.createTransport({
        host: this.smtpConfig.host,
        port: this.smtpConfig.port,
        secure: this.smtpConfig.secure,
        auth: {
          user: this.smtpConfig.user,
          pass: this.smtpConfig.pass,
        },
        tls: {
          rejectUnauthorized: true,
        },
        connectionTimeout: 15000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
      });
    }
    return this.smtpTransporter;
  }

  private obtenerMimeTransporter(): Transporter {
    if (!this.mimeTransporter) {
      this.mimeTransporter = nodemailer.createTransport({
        streamTransport: true,
        newline: 'unix',
        buffer: true,
      });
    }
    return this.mimeTransporter;
  }

  private async obtenerGmailAccessToken(forzarRenovacion = false): Promise<string> {
    if (!this.estaConfiguradoGmailApi()) {
      throw new AppError({
        code: 'GMAIL_API_CONFIG_INCOMPLETE',
        status: 500,
        message: 'Configuración Gmail API incompleta: verifique GMAIL_USER, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET y GMAIL_REFRESH_TOKEN.',
      });
    }

    const ahora = Date.now();
    if (!forzarRenovacion && this.gmailAccessTokenCache && this.gmailAccessTokenCache.expiresAt - 60_000 > ahora) {
      return this.gmailAccessTokenCache.token;
    }

    const body = new URLSearchParams({
      client_id: this.gmailApiConfig.clientId,
      client_secret: this.gmailApiConfig.clientSecret,
      refresh_token: this.gmailApiConfig.refreshToken,
      grant_type: 'refresh_token',
    });

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const payload = (await resp.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!resp.ok || !payload.access_token) {
      const detalle = payload.error_description || payload.error || `HTTP ${resp.status}`;
      throw new AppError({
        code: 'GMAIL_OAUTH_TOKEN_FAILED',
        status: 502,
        message: `No se pudo renovar el token OAuth 2.0 de Gmail API: ${this.sanitizarError(detalle)}`,
      });
    }

    const expiresInSeg = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
    this.gmailAccessTokenCache = {
      token: payload.access_token,
      expiresAt: ahora + expiresInSeg * 1000,
    };
    return payload.access_token;
  }

  async verificarConexionGmailApi(): Promise<ResultadoVerificacionGmailApi> {
    if (!this.estaConfiguradoGmailApi()) {
      return {
        ok: false,
        provider: 'gmail_api',
        user: this.gmailApiConfig.user,
        error: 'GMAIL_API_CONFIG_INCOMPLETE',
        detalle: 'Faltan variables GMAIL_USER, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET o GMAIL_REFRESH_TOKEN.',
      };
    }

    try {
      await this.obtenerGmailAccessToken(true);
      return {
        ok: true,
        provider: 'gmail_api',
        user: this.gmailApiConfig.user,
        detalle: 'Token OAuth 2.0 de Gmail API verificado por HTTPS exitosamente.',
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        provider: 'gmail_api',
        user: this.gmailApiConfig.user,
        error: 'GMAIL_API_VERIFY_FAILED',
        detalle: this.sanitizarError(msg),
      };
    }
  }

  async verificarConexionSmtp(): Promise<ResultadoVerificacionSmtp> {
    const base: ResultadoVerificacionSmtp = {
      ok: false,
      host: this.smtpConfig.host,
      port: this.smtpConfig.port,
      secure: this.smtpConfig.secure,
      user: this.smtpConfig.user,
    };

    if (!this.estaConfiguradoSmtp()) {
      return {
        ...base,
        error: 'SMTP_PASS_FALTANTE',
        detalle: 'La contraseña de aplicación SMTP_PASS no está configurada en el entorno local.',
      };
    }

    try {
      const transporter = this.obtenerTransporter();
      await transporter.verify();
      return {
        ...base,
        ok: true,
        detalle: 'Conexión TLS y autenticación SMTP con Gmail verificadas exitosamente.',
      };
    } catch (err: unknown) {
      const mensaje = err instanceof Error ? err.message : String(err);
      return {
        ...base,
        ok: false,
        error: 'SMTP_VERIFY_FAILED',
        detalle: this.sanitizarError(mensaje),
      };
    }
  }

  simularFallo(activo: boolean, error?: Error): void {
    this.simularFalloActivo = activo;
    this.simularFalloError = error ?? new AppError({
      code: 'RESEND_NETWORK_ERROR',
      status: 503,
      message: 'Fallo simulado de transporte de correo electrónico.',
    });
  }

  obtenerCorreosEnviados(): CorreoEnviadoRegistro[] {
    return [...this.correosEnviados];
  }

  obtenerUltimoCorreo(): CorreoEnviadoRegistro | undefined {
    return this.correosEnviados[this.correosEnviados.length - 1];
  }

  limpiarHistorial(): void {
    this.correosEnviados = [];
    this.llavesIdempotencia.clear();
    this.simularFalloActivo = false;
    this.simularFalloError = null;
    this.smtpTransporter = null;
    this.gmailAccessTokenCache = null;
  }

  private aplicarPoliticaDestinatario(
    options: EmailOptions,
    testOnly: boolean,
    testRecipient: string,
    etiquetaLog: string,
  ): { destinatarioFinal: string; originalTo: string; htmlFinal: string } {
    const originalTo = options.to.trim();
    let destinatarioFinal = originalTo;
    let htmlFinal = options.html;

    if (testOnly && destinatarioFinal.toLowerCase() !== testRecipient.toLowerCase()) {
      console.log(`[${etiquetaLog} TEST-GUARD] Redirigiendo envío de ${destinatarioFinal} hacia ${testRecipient}`);
      destinatarioFinal = testRecipient;
      htmlFinal = `
        <div style="background-color: #fef3c7; border: 1px solid #f59e0b; padding: 10px 14px; font-size: 12px; color: #92400e; margin-bottom: 16px; border-radius: 6px;">
          <strong>[MODO DE PRUEBA INSTITUCIONAL ACTIVO]</strong><br>
          Destinatario original declarado: <code>${originalTo}</code>.<br>
          Redirigido a la cuenta institucional autorizada (<code>${destinatarioFinal}</code>) por política de protección de datos reales.
        </div>
        ${options.html}
      `;
    }

    return { destinatarioFinal, originalTo, htmlFinal };
  }

  private async construirMimeBase64Url(mailOptions: {
    from: string;
    to: string;
    subject: string;
    html: string;
    text?: string;
    attachments?: EmailAttachment[];
    headers: Record<string, string>;
  }): Promise<string> {
    const mimeTransporter = this.obtenerMimeTransporter();
    const compiled = await mimeTransporter.sendMail(mailOptions);
    const rawBuffer = Buffer.isBuffer(compiled.message)
      ? compiled.message
      : Buffer.from(String(compiled.message), 'utf-8');
    return codificarBase64Url(rawBuffer);
  }

  async enviar(options: EmailOptions, idempotencyKey: string): Promise<ResultadoEnvioEmail> {
    if (this.simularFalloActivo) {
      throw this.simularFalloError ?? new Error('Fallo simulado de transporte de correo electrónico.');
    }

    // Prevención estricta de duplicados / idempotencia por llave (Outbox event ID)
    if (this.llavesIdempotencia.has(idempotencyKey)) {
      console.log(`[EMAIL] Correo ya procesado para idempotencyKey ${idempotencyKey}, omitiendo envío duplicado.`);
      const existente = this.correosEnviados.find((c) => c.idempotencyKey === idempotencyKey);
      const modoDefault: ModoEnvioEmail = this.debeUsarGmailApi()
        ? 'GMAIL_API'
        : this.debeUsarSmtp()
          ? 'GMAIL_SMTP'
          : 'SIMULADO';
      return {
        messageId: existente?.messageId ?? `IDEMPOTENT_ALREADY_SENT_${idempotencyKey}`,
        response: existente?.response ?? '250 2.0.0 OK (Omitido por Idempotencia)',
        accepted: [options.to],
        modoEnvio: existente?.modoEnvio ?? modoDefault,
        idempotencyKey,
        destinatarioFinal: existente?.to ?? options.to,
        destinatarioOriginal: existente?.originalTo ?? options.to,
        omitidoPorIdempotencia: true,
      };
    }

    // -------------------------------------------------------------------------
    // VÍA 0: GMAIL API POR HTTPS (OAUTH 2.0 — COMPATIBLE CON RENDER GRATUITO)
    // -------------------------------------------------------------------------
    if (this.debeUsarGmailApi()) {
      const { destinatarioFinal, originalTo, htmlFinal } = this.aplicarPoliticaDestinatario(
        options,
        this.gmailApiConfig.testOnly,
        this.gmailApiConfig.testRecipient,
        'EMAIL GMAIL_API',
      );

      const remitenteFormateado = `"${this.gmailApiConfig.fromName}" <${this.gmailApiConfig.user}>`;

      try {
        const raw = await this.construirMimeBase64Url({
          from: remitenteFormateado,
          to: destinatarioFinal,
          subject: options.subject,
          html: htmlFinal,
          text: options.text,
          attachments: options.attachments,
          headers: {
            'X-SIGD-Idempotency-Key': idempotencyKey,
            'X-SIGD-Original-Recipient': originalTo,
            ...(options.headers ?? {}),
          },
        });

        const enviarPeticion = async (forzarToken: boolean) => {
          const accessToken = await this.obtenerGmailAccessToken(forzarToken);
          return fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ raw }),
            signal: AbortSignal.timeout(20_000),
          });
        };

        let response = await enviarPeticion(false);
        if (response.status === 401) {
          response = await enviarPeticion(true);
        }

        const data = (await response.json().catch(() => ({}))) as {
          id?: string;
          threadId?: string;
          error?: { message?: string; code?: number };
        };

        if (!response.ok || !data.id) {
          const detalle = data.error?.message || `HTTP ${response.status}`;
          throw new AppError({
            code: 'GMAIL_API_DISPATCH_FAILED',
            status: response.status >= 400 && response.status < 600 ? response.status : 502,
            message: `Fallo en Gmail API HTTPS: ${this.sanitizarError(detalle)}`,
          });
        }

        const messageId = `<gmail-api-${data.id}@gmail.com>`;
        const respTexto = `200 OK Gmail API (id=${data.id}${data.threadId ? `, thread=${data.threadId}` : ''})`;
        console.log(`[EMAIL GMAIL_API] Aceptado por Gmail API HTTPS. ID: ${data.id} | Para: ${destinatarioFinal} (Orig: ${originalTo})`);

        this.llavesIdempotencia.add(idempotencyKey);
        this.correosEnviados.push({
          to: destinatarioFinal,
          originalTo,
          subject: options.subject,
          html: htmlFinal,
          idempotencyKey,
          enviadoEn: new Date(),
          messageId,
          response: respTexto,
          modoEnvio: 'GMAIL_API',
        });

        return {
          messageId,
          response: respTexto,
          accepted: [destinatarioFinal],
          modoEnvio: 'GMAIL_API',
          idempotencyKey,
          destinatarioFinal,
          destinatarioOriginal: originalTo,
        };
      } catch (error: unknown) {
        if (error instanceof AppError) {
          throw error;
        }
        const msg = error instanceof Error ? error.message : String(error);
        const sanitizado = this.sanitizarError(msg);
        console.error(`[EMAIL GMAIL_API ERROR] Fallo al despachar correo a ${destinatarioFinal}:`, sanitizado);
        throw new AppError({
          code: 'GMAIL_API_DISPATCH_FAILED',
          status: 502,
          message: `Fallo de transporte Gmail API HTTPS: ${sanitizado}`,
        });
      }
    }

    // -------------------------------------------------------------------------
    // VÍA 1: GMAIL SMTP REAL (ALTERNATIVA LOCAL CONFIGURABLE)
    // -------------------------------------------------------------------------
    if (this.debeUsarSmtp()) {
      const transporter = this.obtenerTransporter();
      const { destinatarioFinal, originalTo, htmlFinal } = this.aplicarPoliticaDestinatario(
        options,
        this.smtpConfig.testOnly,
        this.smtpConfig.testRecipient,
        'EMAIL SMTP',
      );

      const remitenteFormateado = `"${this.smtpConfig.fromName}" <${this.smtpConfig.user}>`;

      try {
        const info = await transporter.sendMail({
          from: remitenteFormateado,
          to: destinatarioFinal,
          subject: options.subject,
          html: htmlFinal,
          text: options.text,
          attachments: options.attachments,
          headers: {
            'X-SIGD-Idempotency-Key': idempotencyKey,
            'X-SIGD-Original-Recipient': originalTo,
            ...(options.headers ?? {}),
          },
        });

        if (!info.accepted || info.accepted.length === 0) {
          throw new AppError({
            code: 'SMTP_MESSAGE_REJECTED',
            status: 502,
            message: `El servidor Gmail SMTP rechazó el destinatario ${destinatarioFinal}. Respuesta: ${info.response}`,
          });
        }

        console.log(`[EMAIL SMTP] Aceptado por Gmail SMTP. ID: ${info.messageId} | Para: ${destinatarioFinal} (Orig: ${originalTo}) | Respuesta: ${info.response}`);

        this.llavesIdempotencia.add(idempotencyKey);
        this.correosEnviados.push({
          to: destinatarioFinal,
          originalTo,
          subject: options.subject,
          html: htmlFinal,
          idempotencyKey,
          enviadoEn: new Date(),
          messageId: info.messageId,
          response: info.response,
          modoEnvio: 'GMAIL_SMTP',
        });
        return {
          messageId: info.messageId || '<unknown@smtp.gmail.com>',
          response: info.response || '250 2.0.0 OK',
          accepted: (Array.isArray(info.accepted) ? info.accepted : [destinatarioFinal]) as string[],
          modoEnvio: 'GMAIL_SMTP',
          idempotencyKey,
          destinatarioFinal,
          destinatarioOriginal: originalTo,
        };
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        const sanitizado = this.sanitizarError(msg);
        console.error(`[EMAIL SMTP ERROR] Fallo al despachar correo a ${destinatarioFinal}:`, sanitizado);
        throw new AppError({
          code: 'SMTP_DISPATCH_FAILED',
          status: 502,
          message: `Fallo de transporte Gmail SMTP: ${sanitizado}`,
        });
      }
    }

    // -------------------------------------------------------------------------
    // VÍA 2: RESEND API (Fallback legado si RESEND_ENABLED=true)
    // -------------------------------------------------------------------------
    if (process.env.RESEND_ENABLED === 'true' && this.apiKey) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey
        },
        body: JSON.stringify({
          from: this.from,
          to: options.to,
          subject: options.subject,
          html: options.html
        })
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new AppError({ code: 'RESEND_ERROR', status: response.status, message: `Error Resend: ${JSON.stringify(error)}` });
      }

      this.llavesIdempotencia.add(idempotencyKey);
      const resendData = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const resendId = typeof resendData.id === 'string' ? resendData.id : `RESEND_${Date.now()}`;
      this.correosEnviados.push({
        to: options.to,
        subject: options.subject,
        html: options.html,
        idempotencyKey,
        enviadoEn: new Date(),
        messageId: resendId,
        response: '250 2.0.0 Resend Accepted',
        modoEnvio: 'RESEND',
      });
      return {
        messageId: resendId,
        response: '250 2.0.0 Resend Accepted',
        accepted: [options.to],
        modoEnvio: 'RESEND',
        idempotencyKey,
        destinatarioFinal: options.to,
        destinatarioOriginal: options.to,
      };
    }

    // -------------------------------------------------------------------------
    // VÍA 3: MODO SIMULADO / TEST SANDBOX (Sin credenciales activas)
    // -------------------------------------------------------------------------
    console.log(`[EMAIL] Modo simulado (sin proveedor activo): ${options.to}`);
    this.llavesIdempotencia.add(idempotencyKey);
    const simulatedId = `<simulated-${Date.now()}-${idempotencyKey.substring(0, 8)}@iestpsuiza.local>`;
    this.correosEnviados.push({
      to: options.to,
      subject: options.subject,
      html: options.html,
      idempotencyKey,
      enviadoEn: new Date(),
      messageId: simulatedId,
      response: '250 2.0.0 OK (Simulado)',
      modoEnvio: 'SIMULADO',
    });
    return {
      messageId: simulatedId,
      response: '250 2.0.0 OK (Simulado)',
      accepted: [options.to],
      modoEnvio: 'SIMULADO',
      idempotencyKey,
      destinatarioFinal: options.to,
      destinatarioOriginal: options.to,
    };
  }
}
