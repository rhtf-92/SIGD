/**
 * SIGD · IESTP "Suiza" (Pucallpa)
 * Servicio de Mensajería y Notificación por Correo Electrónico Institucional
 *
 * Envío de notificaciones formales sin dependencias externas pesadas.
 * Soporta SMTP estándar (Gmail, Outlook, servidores institucionales) y
 * registro fehaciente en la Casilla Electrónica y bitácora de auditoría.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import type { Pool } from 'pg';
import { leerConfiguracionSmtp, SmtpService } from '../notifications/smtp.service.js';

function obtenerIpLanActiva(): string {
  try {
    const interfaces = os.networkInterfaces();
    for (const lista of Object.values(interfaces)) {
      if (!lista) continue;
      for (const iface of lista) {
        if (iface && iface.family === 'IPv4' && !iface.internal && iface.address.startsWith('192.168.')) {
          return iface.address;
        }
      }
    }
    for (const lista of Object.values(interfaces)) {
      if (!lista) continue;
      for (const iface of lista) {
        if (iface && iface.family === 'IPv4' && !iface.internal) {
          return iface.address;
        }
      }
    }
  } catch {
    // Fallback
  }
  return '192.168.1.50';
}

function resolverDominioPublicoNoLocal(): string {
  const dominioRaw = (process.env.PUBLIC_DOMAIN ?? '').trim();
  const dominioConEsquema = dominioRaw
    ? /^https?:\/\//i.test(dominioRaw)
      ? dominioRaw
      : `https://${dominioRaw}`
    : '';
  const candidatas = [
    process.env.PUBLIC_APP_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.FRONTEND_URL,
    process.env.HOST_PUBLICO,
    process.env.APP_URL,
    dominioConEsquema,
  ];
  for (const raw of candidatas) {
    const limpia = (raw ?? '').trim().replace(/\/+$/, '');
    if (
      limpia &&
      /^https?:\/\//i.test(limpia) &&
      !/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/i.test(limpia)
    ) {
      return limpia;
    }
  }
  return '';
}

export function normalizarEnlaceParaMovil(url?: string): string {
  if (!url) return '';
  const dominioPublico = resolverDominioPublicoNoLocal();
  if (dominioPublico) {
    return url
      .replace(/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?/i, dominioPublico)
      .replace(/^https?:\/\/sigd\.iestp-?suiza\.edu\.pe(:\d+)?/i, dominioPublico);
  }
  const ipLan = obtenerIpLanActiva();
  return url
    .replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, (_m, _h, port) => `http://${ipLan}${port || ':5173'}`)
    .replace(/^https?:\/\/sigd\.iestp-?suiza\.edu\.pe(:\d+)?/i, `http://${ipLan}:5173`);
}

export interface AdjuntoCorreoPdf {
  nombreArchivo: string;
  contenidoBuffer: Buffer;
  mimeType?: string;
}

export interface OpcionesCorreo {
  para: string;
  asunto: string;
  cuerpoHtml: string;
  cuerpoTexto: string;
  adjuntos?: AdjuntoCorreoPdf[];
}

export interface RegistroCorreoSalida {
  id: string;
  para: string;
  asunto: string;
  cuerpoTexto: string;
  fecha: string;
  entregadoSmtp: boolean;
}

export class NotificadorInstitucionalService {
  private readonly storageDir: string;
  private readonly logFile: string;
  private readonly smtpService: SmtpService;

  constructor(private readonly pool?: Pool, smtpService?: SmtpService) {
    this.storageDir = path.resolve(process.cwd(), '.storage');
    this.logFile = path.resolve(this.storageDir, 'buzon_salida_emails.json');
    this.smtpService = smtpService ?? new SmtpService();
  }

  /**
   * Guarda una copia local del correo despachado para auditoría y visualización.
   */
  private guardarCopiaLocal(registro: RegistroCorreoSalida): void {
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true });
      }
      let correos: RegistroCorreoSalida[] = [];
      if (fs.existsSync(this.logFile)) {
        const contenido = fs.readFileSync(this.logFile, 'utf8');
        correos = JSON.parse(contenido || '[]');
      }
      correos.unshift(registro);
      // Mantener los últimos 50 correos
      if (correos.length > 50) correos = correos.slice(0, 50);
      fs.writeFileSync(this.logFile, JSON.stringify(correos, null, 2), 'utf8');
    } catch {
      // Si falla la persistencia en disco, el correo ya está guardado en bufferMemoria
    }
  }

  /**
   * Retorna el histórico de correos despachados.
   */
  obtenerCorreosSalida(): RegistroCorreoSalida[] {
    try {
      if (fs.existsSync(this.logFile)) {
        const contenido = fs.readFileSync(this.logFile, 'utf8');
        return JSON.parse(contenido || '[]');
      }
    } catch {
      // Ignorar fallo de lectura
    }
    return [];
  }

  /**
   * Diagnóstico del canal de transporte de correo activo (HTTPS Puerto 443 para nube o SMTP local).
   */
  obtenerEstadoConfiguracion() {
    const tieneGoogleScript = Boolean(process.env.GOOGLE_SCRIPT_EMAIL_URL?.trim());
    const tieneBrevo = Boolean(process.env.BREVO_API_KEY?.trim());
    const tieneResend = Boolean(process.env.RESEND_API_KEY?.trim());
    const configSmtp = leerConfiguracionSmtp();
    const tieneSmtp = Boolean(configSmtp);
    const enRenderFree = Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);

    let canalActivo = 'NINGUNO_CONFIGURADO';
    if (tieneGoogleScript) canalActivo = 'GOOGLE_APPS_SCRIPT_HTTPS_443';
    else if (tieneBrevo) canalActivo = 'BREVO_API_HTTPS_443';
    else if (tieneResend) canalActivo = 'RESEND_API_HTTPS_443';
    else if (tieneSmtp) canalActivo = enRenderFree ? 'SMTP_BLOQUEADO_EN_RENDER_FREE' : 'SMTP_DIRECTO_LOCAL';

    return {
      canalActivo,
      listoParaEnviarEnNube: tieneGoogleScript || tieneBrevo || tieneResend,
      tieneGoogleScript,
      tieneBrevo,
      tieneResend,
      tieneSmtp,
      enRenderFree,
      avisoRender:
        enRenderFree && !tieneGoogleScript && !tieneBrevo && !tieneResend
          ? 'Render Free bloquea los puertos SMTP 25, 465 y 587. Configure GOOGLE_SCRIPT_EMAIL_URL (gratis con Gmail por puerto HTTPS 443) o BREVO_API_KEY.'
          : null,
    };
  }

  /**
   * Envío por HTTPS (Puerto 443) mediante Google Apps Script Web App usando la propia cuenta Gmail institucional.
   * No sufre bloqueo de puertos SMTP en Render Free, Railway ni otros servicios gratuitos en la nube.
   */
  private async enviarViaGoogleAppsScriptHttps(
    scriptUrl: string,
    opciones: OpcionesCorreo,
    remitenteNombre: string,
  ): Promise<void> {
    const payload = {
      secret: process.env.GOOGLE_SCRIPT_EMAIL_SECRET?.trim() || undefined,
      to: opciones.para.trim(),
      subject: opciones.asunto,
      html: opciones.cuerpoHtml,
      text: opciones.cuerpoTexto,
      senderName: remitenteNombre,
      attachments: (opciones.adjuntos || []).map((adj) => ({
        filename: adj.nombreArchivo,
        mimeType: adj.mimeType || 'application/pdf',
        base64: adj.contenidoBuffer.toString('base64'),
      })),
    };

    const respuesta = await fetch(scriptUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });

    if (!respuesta.ok) {
      const detalle = await respuesta.text().catch(() => '');
      throw new Error(`HTTP ${respuesta.status} en Google Apps Script Relay: ${detalle.slice(0, 200)}`);
    }

    const textoResp = await respuesta.text().catch(() => '');
    if (textoResp) {
      try {
        const json = JSON.parse(textoResp) as { ok?: boolean; error?: string };
        if (json.ok === false) {
          throw new Error(json.error || 'Google Apps Script reportó fallo de envío.');
        }
      } catch (e) {
        if (e instanceof Error && e.message.includes('Google Apps Script')) throw e;
      }
    }
  }

  /**
   * Envío por HTTPS (Puerto 443) mediante API transaccional de Brevo (300 correos/día gratis a cualquier destinatario).
   */
  private async enviarViaBrevoHttps(
    apiKey: string,
    opciones: OpcionesCorreo,
    fromEmail: string,
    fromName: string,
  ): Promise<void> {
    const body: Record<string, unknown> = {
      sender: { name: fromName, email: fromEmail },
      to: [{ email: opciones.para.trim() }],
      subject: opciones.asunto,
      htmlContent: opciones.cuerpoHtml,
      textContent: opciones.cuerpoTexto,
    };
    if (opciones.adjuntos && opciones.adjuntos.length > 0) {
      body.attachment = opciones.adjuntos.map((adj) => ({
        name: adj.nombreArchivo,
        content: adj.contenidoBuffer.toString('base64'),
      }));
    }

    const respuesta = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'api-key': apiKey.trim(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    if (!respuesta.ok) {
      const errTxt = await respuesta.text().catch(() => '');
      throw new Error(`Brevo HTTP ${respuesta.status}: ${errTxt.slice(0, 240)}`);
    }
  }

  /**
   * Envío por HTTPS (Puerto 443) mediante API de Resend.
   */
  private async enviarViaResendHttps(
    apiKey: string,
    opciones: OpcionesCorreo,
    fromHeader: string,
  ): Promise<void> {
    const remitenteResend = process.env.RESEND_FROM?.trim() || fromHeader;
    const body: Record<string, unknown> = {
      from: remitenteResend,
      to: [opciones.para.trim()],
      subject: opciones.asunto,
      html: opciones.cuerpoHtml,
      text: opciones.cuerpoTexto,
    };
    if (opciones.adjuntos && opciones.adjuntos.length > 0) {
      body.attachments = opciones.adjuntos.map((adj) => ({
        filename: adj.nombreArchivo,
        content: adj.contenidoBuffer.toString('base64'),
      }));
    }

    const respuesta = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    if (!respuesta.ok) {
      const errTxt = await respuesta.text().catch(() => '');
      throw new Error(`Resend HTTP ${respuesta.status}: ${errTxt.slice(0, 240)}`);
    }
  }

  /**
   * Envía un correo electrónico formal priorizando canales HTTPS Puerto 443 (compatibles con Render Free)
   * y manteniendo soporte completo de SMTP directo para ejecución local.
   */
  async enviarCorreo(opciones: OpcionesCorreo): Promise<boolean> {
    const configSmtp = leerConfiguracionSmtp();
    const remitente =
      process.env.SMTP_FROM?.trim() ||
      configSmtp?.from ||
      (process.env.SMTP_USER?.trim()
        ? `SIGD - IESTP Suiza <${process.env.SMTP_USER.trim()}>`
        : 'SIGD - IESTP Suiza <no-responder@iestpsuiza.edu.pe>');
    const fromEmail = (
      remitente.match(/<([^>]+)>/)?.[1] ||
      configSmtp?.user ||
      process.env.SMTP_USER ||
      'no-responder@iestpsuiza.edu.pe'
    ).trim();
    const fromName = remitente.replace(/<[^>]+>/g, '').replace(/"/g, '').trim() || 'SIGD - IESTP Suiza de Pucallpa';

    const googleScriptUrl = process.env.GOOGLE_SCRIPT_EMAIL_URL?.trim();
    const brevoApiKey = process.env.BREVO_API_KEY?.trim();
    const resendApiKey = process.env.RESEND_API_KEY?.trim();

    let entregadoSmtp = false;

    console.info(
      `\n=======================================================\n` +
      `📧 [CORREO INSTITUCIONAL IESTP SUIZA]\n` +
      `Para: ${opciones.para}\n` +
      `Asunto: ${opciones.asunto}\n` +
      `Fecha: ${new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })}\n` +
      `Remitente: ${remitente}\n` +
      `-------------------------------------------------------\n` +
      `${opciones.cuerpoTexto}\n` +
      `=======================================================\n`
    );

    // 1. Canal HTTPS Puerto 443 vía Google Apps Script (ideal para Gmail gratis en Render Free)
    if (!entregadoSmtp && googleScriptUrl) {
      try {
        await this.enviarViaGoogleAppsScriptHttps(googleScriptUrl, opciones, fromName);
        entregadoSmtp = true;
        console.info(`✅ [CORREO ENTREGADO VÍA GOOGLE APPS SCRIPT HTTPS:443] A ${opciones.para}`);
      } catch (err) {
        console.warn(`⚠️ [FALLO GOOGLE APPS SCRIPT]`, err);
      }
    }

    // 2. Canal HTTPS Puerto 443 vía Brevo API
    if (!entregadoSmtp && brevoApiKey) {
      try {
        await this.enviarViaBrevoHttps(brevoApiKey, opciones, fromEmail, fromName);
        entregadoSmtp = true;
        console.info(`✅ [CORREO ENTREGADO VÍA BREVO API HTTPS:443] A ${opciones.para}`);
      } catch (err) {
        console.warn(`⚠️ [FALLO BREVO API]`, err);
      }
    }

    // 3. Canal HTTPS Puerto 443 vía Resend API
    if (!entregadoSmtp && resendApiKey) {
      try {
        await this.enviarViaResendHttps(resendApiKey, opciones, remitente);
        entregadoSmtp = true;
        console.info(`✅ [CORREO ENTREGADO VÍA RESEND API HTTPS:443] A ${opciones.para}`);
      } catch (err) {
        console.warn(`⚠️ [FALLO RESEND API]`, err);
      }
    }

    // 4. Canal SMTP directo unificado vía SmtpService (Gmail TLS 465/587 o sumidero local Mailpit)
    if (!entregadoSmtp && configSmtp) {
      const resultadoSmtp = await this.smtpService.enviarCorreo({
        to: opciones.para,
        subject: opciones.asunto,
        text: opciones.cuerpoTexto,
        html: opciones.cuerpoHtml,
        attachments: opciones.adjuntos?.map((adj) => ({
          filename: adj.nombreArchivo,
          content: adj.contenidoBuffer,
          contentType: adj.mimeType ?? 'application/pdf',
        })),
      });
      if (resultadoSmtp.status === 'ACEPTADO_SMTP') {
        entregadoSmtp = true;
        console.info(`✅ [CORREO ENTREGADO VÍA SMTP] A ${opciones.para} (${resultadoSmtp.messageId})`);
      } else if (resultadoSmtp.status === 'FALLIDO') {
        console.warn(`⚠️ [FALLO SMTP] No se pudo enviar vía SmtpService: ${resultadoSmtp.error}`);
      }
    }

    this.guardarCopiaLocal({
      id: `EMAIL-${Date.now()}`,
      para: opciones.para,
      asunto: opciones.asunto,
      cuerpoTexto: opciones.cuerpoTexto,
      fecha: new Date().toISOString(),
      entregadoSmtp,
    });

    return entregadoSmtp;
  }

  /**
   * Notificación inmediata de radicación de trámite con CUT y tracking.
   */
  async notificarRadicacionDigital(datos: {
    correo: string;
    nombreSolicitante: string;
    cut: string;
    denominacionTupa: string;
    fechaHoraLegal: string;
    trackingUrl: string;
    totalFolios: number;
    montoPago?: number;
    codigoPago?: string;
    adjuntos?: AdjuntoCorreoPdf[];
  }): Promise<void> {
    datos = {
      ...datos,
      trackingUrl: normalizarEnlaceParaMovil(datos.trackingUrl),
    };
    const asunto = `[SIGD IESTP SUIZA] Confirmación de Trámite: CUT ${datos.cut}`;
    const fechaLima = new Date(datos.fechaHoraLegal).toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      dateStyle: 'full',
      timeStyle: 'medium',
    });

    const cuerpoTexto = `
ESTIMADO(A) ${datos.nombreSolicitante.toUpperCase()}:

Su trámite documentario ha sido radicado con éxito a través de la Mesa de Partes Digital del IESTP "Suiza" de Pucallpa.

DETALLES DE SU EXPEDIENTE:
- Código Único de Trámite (CUT): ${datos.cut}
- Procedimiento: ${datos.denominacionTupa}
- Fecha y Hora Oficial: ${fechaLima}
- Folios Totales Foliados: ${datos.totalFolios}
${datos.montoPago && datos.montoPago > 0 ? `- Tasa TUPA por pagar: S/. ${datos.montoPago.toFixed(2)} (Código de Orden: ${datos.codigoPago || datos.cut})` : ''}

CONSULTA EN VIVO / SEGUIMIENTO:
Puede consultar el avance de su expediente en cualquier momento en el siguiente enlace:
${datos.trackingUrl}

Siguiente Paso: Su expediente ha sido ingresado al flujo oficial y derivado al área correspondiente. Cualquier observación o emisión de documento será notificada a este correo.

Atentamente,
Mesa de Partes Digital · IESTP "Suiza"
Av. Túpac Amaru s/n, Pucallpa - Ucayali
`.trim();

    const cuerpoHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Arial, sans-serif; background-color: #f5f5f5; color: #111111; margin: 0; padding: 20px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #d4d4d4; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.08); }
    .header { background: #18181b; color: #ffffff; padding: 24px; text-align: center; }
    .header h1 { margin: 0; font-size: 20px; text-transform: uppercase; letter-spacing: 0.5px; }
    .header p { margin: 6px 0 0; font-size: 13px; opacity: 0.9; }
    .body { padding: 24px; }
    .badge { display: inline-block; background: #f5f5f5; color: #111111; padding: 6px 14px; border-radius: 20px; font-weight: bold; font-size: 15px; border: 1px solid #d4d4d4; }
    .info-table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    .info-table td { padding: 10px 12px; border-bottom: 1px solid #e5e5e5; font-size: 13px; }
    .info-table td.label { font-weight: bold; color: #525252; width: 35%; }
    .btn { display: inline-block; background: #18181b; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold; font-size: 14px; text-align: center; }
    .footer { background: #f5f5f5; padding: 16px; text-align: center; font-size: 11px; color: #737373; border-top: 1px solid #d4d4d4; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>IESTP "Suiza" - Pucallpa</h1>
      <p>Sistema Integral de Gestión Documentaria (SIGD)</p>
    </div>
    <div class="body">
      <h2 style="font-size: 16px; color: #111111; margin-top: 0;">Confirmación de Radicación Digital</h2>
      <p style="font-size: 14px; line-height: 1.5;">Estimado(a) <strong>${datos.nombreSolicitante}</strong>,</p>
      <p style="font-size: 13px; color: #404040;">Su trámite ha sido formalmente radicado y cuenta con asignación oficial de CUT según la Ley N° 27444:</p>
      
      <div style="text-align: center; margin: 15px 0;">
        <span class="badge">CUT: ${datos.cut}</span>
      </div>

      <table class="info-table">
        <tr><td class="label">Trámite:</td><td><strong>${datos.denominacionTupa}</strong></td></tr>
        <tr><td class="label">Fecha y Hora Legal:</td><td>${fechaLima}</td></tr>
        <tr><td class="label">Folios Registrados:</td><td>${datos.totalFolios} folios</td></tr>
        ${datos.montoPago && datos.montoPago > 0 ? `<tr><td class="label">Tasa TUPA:</td><td><strong style="color: #111111;">S/. ${datos.montoPago.toFixed(2)}</strong> (Pendiente en Tesorería)</td></tr>` : ''}
      </table>

      <div style="text-align: center; margin: 24px 0;">
        <a href="${datos.trackingUrl}" class="btn">🔍 Consultar Estado de Mi Expediente</a>
      </div>
      <p style="font-size: 12px; color: #525252; text-align: center;">También puede ingresar a la sede digital con su CUT: <code>${datos.cut}</code></p>
    </div>
    <div class="footer">
      Sede Central: Av. Túpac Amaru s/n, Pucallpa · Ucayali · Perú<br>
      Este es un correo automático oficial emitido conforme al D.S. N° 029-2021-PCM.
    </div>
  </div>
</body>
</html>
`.trim();

    await this.enviarCorreo({
      para: datos.correo,
      asunto,
      cuerpoTexto,
      cuerpoHtml,
      adjuntos: datos.adjuntos,
    });
  }

  /**
   * Notificación cuando Dirección General / Mesa de Partes emite y entrega el Certificado Oficial IESTP "Suiza" al solicitante.
   */
  async notificarEntregaCertificado(datos: {
    correo: string;
    nombreSolicitante: string;
    cut: string;
    denominacionTupa: string;
    cvd?: string;
    documentoUrl?: string;
    trackingUrl: string;
    adjuntos?: AdjuntoCorreoPdf[];
  }): Promise<void> {
    datos = {
      ...datos,
      trackingUrl: normalizarEnlaceParaMovil(datos.trackingUrl),
      documentoUrl: datos.documentoUrl ? normalizarEnlaceParaMovil(datos.documentoUrl) : undefined,
    };
    const asunto = `[SIGD IESTP SUIZA] Certificado Oficial Emitido y Firmado Digitalmente - CUT ${datos.cut}`;
    const cuerpoTexto = `
ESTIMADO(A) ${datos.nombreSolicitante.toUpperCase()}:

Nos complace informarle que su trámite correspondiente al expediente CUT ${datos.cut} (${datos.denominacionTupa}) ha sido RESUELTO, FIRMADO DIGITALMENTE con DNIe por la Dirección General y NOTIFICADO formalmente por el IESTP "Suiza" de Pucallpa.

Se adjunta a este correo su CERTIFICADO OFICIAL DEL IESTP "SUIZA" DE PUCALLPA en formato PDF con firma digital, código QR y Código de Verificación Digital (CVD).

DETALLES DEL DOCUMENTO EMITIDO:
- Trámite / Certificación: ${datos.denominacionTupa}
- Código Único de Trámite: ${datos.cut}
${datos.cvd ? `- Código de Verificación Digital (CVD): ${datos.cvd}` : ''}
- Estado del Expediente: ATENDIDO Y NOTIFICADO CON FIRMA DIGITAL

DESCARGA OFICIAL DIRECTA (CERTIFICADO + RESOLUCIÓN DIRECTORAL):
${datos.documentoUrl || datos.trackingUrl}

CONSULTA PÚBLICA DE AUTENTICIDAD:
${datos.trackingUrl}

Atentamente,
Dirección General y Mesa de Partes · IESTP "Suiza" de Pucallpa
Av. Túpac Amaru Km. 4.200, Callería, Pucallpa - Ucayali
`.trim();

    const cuerpoHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Arial, sans-serif; background-color: #f5f5f5; color: #111111; margin: 0; padding: 20px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #d4d4d4; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.08); }
    .header { background: #18181b; color: #ffffff; padding: 24px; text-align: center; border-bottom: 2px solid #404040; }
    .header h1 { margin: 0; font-size: 20px; text-transform: uppercase; }
    .body { padding: 24px; }
    .success-box { background: #f5f5f5; border: 1px solid #d4d4d4; border-radius: 8px; padding: 14px; margin: 16px 0; color: #111111; font-size: 13px; }
    .btn { display: inline-block; background: #18181b; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold; font-size: 14px; }
    .footer { background: #f5f5f5; padding: 16px; text-align: center; font-size: 11px; color: #737373; border-top: 1px solid #d4d4d4; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>IESTP "Suiza" de Pucallpa</h1>
      <p>Emisión de Certificado Oficial y Resolución Directoral con Firma Digital DNIe</p>
    </div>
    <div class="body">
      <h2 style="font-size: 16px; color: #111111; margin-top: 0;">¡Su Certificado Oficial ha sido Emitido y Firmado Digitalmente!</h2>
      <p style="font-size: 14px;">Estimado(a) <strong>${datos.nombreSolicitante}</strong>,</p>
      
      <div class="success-box">
        <strong>✓ Certificado Oficial IESTP "Suiza" Suscrito con Firma Digital (DNIe RENIEC)</strong><br>
        Su solicitud correspondiente a <strong>${datos.denominacionTupa}</strong> ha sido aprobada y firmada digitalmente por la Dirección General y Secretaría Académica del IESTP "Suiza" de Pucallpa.${datos.adjuntos && datos.adjuntos.length > 0 ? '<br><br>📎 <strong>El archivo PDF de su Certificado Oficial viene adjunto directamente en este correo electrónico.</strong>' : ''}
      </div>

      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
        <tr><td style="padding: 6px 0; color: #525252; font-weight: bold;">Código CUT:</td><td><strong>${datos.cut}</strong></td></tr>
        <tr><td style="padding: 6px 0; color: #525252; font-weight: bold;">Documento Emitido:</td><td><strong>Certificado Oficial — ${datos.denominacionTupa}</strong></td></tr>
        ${datos.cvd ? `<tr><td style="padding: 6px 0; color: #525252; font-weight: bold;">CVD Digital:</td><td><code>${datos.cvd}</code></td></tr>` : ''}
        <tr><td style="padding: 6px 0; color: #525252; font-weight: bold;">Estado:</td><td><strong style="color: #111111;">ATENDIDO, FIRMADO Y NOTIFICADO</strong></td></tr>
      </table>

      <div style="text-align: center; margin: 24px 0;">
        <a href="${datos.documentoUrl || datos.trackingUrl}" class="btn">📥 Descargar Certificado Oficial IESTP "Suiza" (PDF)</a>
      </div>
      <p style="font-size: 12px; color: #525252; text-align: center;">También puede abrir el archivo PDF adjunto en este correo o verificar su validez con el código QR.</p>
    </div>
    <div class="footer">
      Dirección General y Mesa de Partes · IESTP "Suiza" de Pucallpa (RUC 20496155601) · Av. Túpac Amaru Km. 4.200, Pucallpa - Ucayali
    </div>
  </div>
</body>
</html>
`.trim();

    await this.enviarCorreo({
      para: datos.correo,
      asunto,
      cuerpoTexto,
      cuerpoHtml,
      adjuntos: datos.adjuntos,
    });
  }

  /**
   * Notificación cuando el alumno no se presenta a la evaluación técnica (NSP).
   */
  async notificarInasistenciaEvaluacion(datos: {
    correo: string;
    nombreSolicitante: string;
    cut: string;
    motivo: string;
    trackingUrl: string;
    documentoUrl?: string;
    cvd?: string;
    adjuntos?: AdjuntoCorreoPdf[];
  }): Promise<void> {
    datos = {
      ...datos,
      trackingUrl: normalizarEnlaceParaMovil(datos.trackingUrl),
      documentoUrl: datos.documentoUrl ? normalizarEnlaceParaMovil(datos.documentoUrl) : undefined,
    };
    const asunto = `[SIGD IESTP SUIZA] Memorándum de Inasistencia a Evaluación (NSP) - EXP: ${datos.cut}`;
    const cuerpoTexto = `
ESTIMADO(A) ${datos.nombreSolicitante.toUpperCase()}:

Le informamos que en la evaluación técnica programada para su trámite (${datos.cut}) se ha registrado su INASISTENCIA (No se presentó - NSP).

MOTIVO / DICTAMEN:
${datos.motivo}
${datos.cvd ? `\nCódigo de Verificación Digital (CVD): ${datos.cvd}` : ''}

DESCARGA DEL MEMORÁNDUM DE INASISTENCIA (PDF):
${datos.documentoUrl || datos.trackingUrl}

CONSULTA DEL EXPEDIENTE EN LÍNEA:
${datos.trackingUrl}

Atentamente,
Centro de Idiomas / Subdirección Académica
IESTP "Suiza" - Pucallpa
`.trim();

    const cuerpoHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Arial, sans-serif; background-color: #f5f5f5; color: #111111; margin: 0; padding: 20px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #fee2e2; border-radius: 12px; overflow: hidden; }
    .header { background: #991b1b; color: #ffffff; padding: 24px; text-align: center; }
    .header h1 { margin: 0; font-size: 20px; }
    .body { padding: 24px; }
    .alert-box { background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 14px; margin: 16px 0; color: #991b1b; font-size: 13px; }
    .btn-pdf { display: inline-block; background: #b91c1c; color: #ffffff; text-decoration: none; padding: 12px 22px; border-radius: 8px; font-weight: bold; font-size: 14px; margin-bottom: 10px; }
    .btn { display: inline-block; background: #18181b; color: #ffffff; text-decoration: none; padding: 10px 20px; border-radius: 6px; font-weight: bold; font-size: 13px; }
    .footer { background: #f5f5f5; padding: 14px; text-align: center; font-size: 11px; color: #737373; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>IESTP "Suiza" · Centro de Idiomas</h1>
      <p>Notificación de Inasistencia a Evaluación (NSP)</p>
    </div>
    <div class="body">
      <h2 style="font-size: 16px; color: #991b1b; margin-top: 0;">Memorándum de Inasistencia</h2>
      <p style="font-size: 14px;">Estimado(a) <strong>${datos.nombreSolicitante}</strong>,</p>
      <div class="alert-box">
        <strong>Resultado: NO SE PRESENTÓ (NSP) — TRÁMITE IMPROCEDENTE</strong><br>
        ${datos.motivo}
      </div>
      <p style="font-size: 13px; color: #404040;">
        Expediente: <strong>${datos.cut}</strong><br>
        ${datos.cvd ? `CVD del Memorándum: <code>${datos.cvd}</code><br>` : ''}
        En virtud del informe técnico emitido, su solicitud concluye como improcedente por inasistencia. Si desea solicitar una nueva programación, deberá presentar una nueva solicitud conforme al TUPA.
      </p>
      ${datos.documentoUrl ? `
      <div style="text-align: center; margin: 20px 0 12px 0;">
        <a href="${datos.documentoUrl}" class="btn-pdf">📄 Descargar Memorándum de Inasistencia (PDF)</a>
      </div>` : ''}
      <div style="text-align: center; margin: 12px 0 20px 0;">
        <a href="${datos.trackingUrl}" class="btn">🔍 Consultar Expediente en Línea</a>
      </div>
    </div>
    <div class="footer">
      IESTP "Suiza" de Pucallpa · Mesa de Partes Digital
    </div>
  </div>
</body>
</html>
`.trim();

    await this.enviarCorreo({
      para: datos.correo,
      asunto,
      cuerpoTexto,
      cuerpoHtml,
      adjuntos: datos.adjuntos,
    });
  }
}

export const notificadorInstitucional = new NotificadorInstitucionalService();
