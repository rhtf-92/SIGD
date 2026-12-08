import nodemailer, { type Transporter } from 'nodemailer';

export interface ConfiguracionSmtp {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
}

export interface AdjuntoCorreo {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface SolicitudCorreoSmtp {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: AdjuntoCorreo[];
  headers?: Record<string, string>;
}

export type ResultadoEnvioSmtp =
  | { status: 'NO_CONFIGURADO'; error: string }
  | { status: 'ACEPTADO_SMTP'; messageId: string; accepted: string[] }
  | { status: 'FALLIDO'; error: string };

export interface ProveedorTransporteSmtp {
  verify(): Promise<unknown>;
  sendMail(opciones: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
    attachments?: AdjuntoCorreo[];
    headers?: Record<string, string>;
  }): Promise<{ messageId?: string; accepted?: Array<string | { address?: string }> }>;
}

export function leerConfiguracionSmtp(): ConfiguracionSmtp | null {
  const host = (process.env.SMTP_HOST ?? '').trim();
  const user = (process.env.SMTP_USER ?? '').trim();
  const rawPassword = process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS ?? '';
  const esGmail = host.toLowerCase().includes('gmail.com');
  const password = esGmail ? rawPassword.replace(/\s+/g, '') : rawPassword;
  const from = (process.env.SMTP_FROM ?? user).trim();
  const portRaw = Number(process.env.SMTP_PORT ?? '587');
  const port = Number.isInteger(portRaw) && portRaw > 0 ? portRaw : 587;
  const secure =
    String(process.env.SMTP_SECURE ?? '').toLowerCase() === 'true' || port === 465;

  if (!host || !from) {
    return null;
  }
  if (esGmail && (!user || !password.trim())) {
    return null;
  }

  return {
    host,
    port,
    secure,
    user,
    password,
    from,
  };
}

export function smtpEstaConfigurado(): boolean {
  return leerConfiguracionSmtp() !== null;
}

function sanitizarMensajeErrorSmtp(err: unknown, cfg: ConfiguracionSmtp | null): string {
  const crudo = err instanceof Error ? err.message : String(err ?? 'Error SMTP desconocido');
  let limpio = crudo;
  if (cfg?.password) {
    limpio = limpio.split(cfg.password).join('[REDACTED]');
  }
  if (cfg?.user) {
    limpio = limpio.split(cfg.user).join('[SMTP_USER]');
  }
  return limpio.slice(0, 400);
}

export class SmtpService {
  private readonly crearTransporteCustom?: (cfg: ConfiguracionSmtp) => ProveedorTransporteSmtp;

  constructor(crearTransporteCustom?: (cfg: ConfiguracionSmtp) => ProveedorTransporteSmtp) {
    this.crearTransporteCustom = crearTransporteCustom;
  }

  private instanciarTransporte(cfg: ConfiguracionSmtp): ProveedorTransporteSmtp {
    if (this.crearTransporteCustom) {
      return this.crearTransporteCustom(cfg);
    }

    const transporter: Transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth:
        cfg.user && cfg.password
          ? { user: cfg.user, pass: cfg.password }
          : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    return transporter;
  }

  async verificarConexion(): Promise<{ configured: boolean; ok: boolean; error?: string }> {
    const cfg = leerConfiguracionSmtp();
    if (!cfg) {
      return { configured: false, ok: false, error: 'EMAIL_PROVIDER_NO_CONFIGURADO' };
    }
    try {
      const transport = this.instanciarTransporte(cfg);
      await transport.verify();
      return { configured: true, ok: true };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        error: sanitizarMensajeErrorSmtp(err, cfg),
      };
    }
  }

  async enviarCorreo(solicitud: SolicitudCorreoSmtp): Promise<ResultadoEnvioSmtp> {
    const cfg = leerConfiguracionSmtp();
    if (!cfg) {
      return { status: 'NO_CONFIGURADO', error: 'EMAIL_PROVIDER_NO_CONFIGURADO' };
    }

    try {
      const transport = this.instanciarTransporte(cfg);
      const info = await transport.sendMail({
        from: cfg.from,
        to: solicitud.to,
        subject: solicitud.subject,
        text: solicitud.text,
        html: solicitud.html,
        attachments: solicitud.attachments,
        headers: solicitud.headers,
      });

      const acceptedList = Array.isArray(info.accepted)
        ? info.accepted.map((item) => (typeof item === 'string' ? item : item.address ?? '')).filter(Boolean)
        : [solicitud.to];

      return {
        status: 'ACEPTADO_SMTP',
        messageId: info.messageId ?? `smtp-${Date.now()}`,
        accepted: acceptedList,
      };
    } catch (err) {
      return {
        status: 'FALLIDO',
        error: sanitizarMensajeErrorSmtp(err, cfg),
      };
    }
  }
}
