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
import * as net from 'node:net';
import * as os from 'node:os';
import * as tls from 'node:tls';
import type { Pool } from 'pg';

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

export function normalizarEnlaceParaMovil(url?: string): string {
  if (!url) return '';
  const dominioPublico = (process.env.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (dominioPublico && /^https?:\/\//i.test(dominioPublico)) {
    return url
      .replace(/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?/i, dominioPublico)
      .replace(/^https?:\/\/sigd\.iestp-?suiza\.edu\.pe(:\d+)?/i, dominioPublico);
  }
  const ipLan = obtenerIpLanActiva();
  return url
    .replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, (_m, _h, port) => `http://${ipLan}${port || ':5173'}`)
    .replace(/^https?:\/\/sigd\.iestp-?suiza\.edu\.pe(:\d+)?/i, `http://${ipLan}:5173`);
}

function obtenerUrlLogoCorreo(): string {
  const dominioPublico = (
    process.env.PUBLIC_APP_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    process.env.FRONTEND_URL ||
    'https://sigd-iestp-suiza.onrender.com'
  )
    .trim()
    .replace(/\/+$/, '');
  const baseLimpiar = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/i.test(dominioPublico)
    ? 'https://sigd-iestp-suiza.onrender.com'
    : dominioPublico;
  return `${baseLimpiar}/logo-suiza.png`;
}

function escaparHtmlCorreo(texto?: string | null): string {
  return (texto || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

  constructor(private readonly pool?: Pool) {
    this.storageDir = path.resolve(process.cwd(), '.storage');
    this.logFile = path.resolve(this.storageDir, 'buzon_salida_emails.json');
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
    const tieneSmtp = Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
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
    const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
    const smtpPort = Number(process.env.SMTP_PORT || 465);
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const remitente = process.env.SMTP_FROM || 'SIGD - IESTP Suiza <arevalovillacortar@gmail.com>';
    const fromEmail = (remitente.match(/<([^>]+)>/)?.[1] || smtpUser || 'arevalovillacortar@gmail.com').trim();
    const fromName = (remitente.replace(/<[^>]+>/g, '').replace(/"/g, '').trim()) || 'SIGD - IESTP Suiza de Pucallpa';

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

    // 4. Canal SMTP directo (funciona en PC local o VPS sin bloqueo de puerto 465/587)
    if (!entregadoSmtp && smtpHost && smtpUser && smtpPass) {
      try {
        await this.enviarViaSmtpSocket({
          host: smtpHost,
          port: smtpPort,
          user: smtpUser,
          pass: smtpPass,
          from: remitente,
          to: opciones.para,
          subject: opciones.asunto,
          html: opciones.cuerpoHtml,
          text: opciones.cuerpoTexto,
          adjuntos: opciones.adjuntos,
        });
        entregadoSmtp = true;
        console.info(`✅ [CORREO ENTREGADO VÍA SMTP] A ${opciones.para}`);
      } catch (error) {
        console.warn(`⚠️ [FALLO SMTP] No se pudo enviar directamente vía socket SMTP:`, error);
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

    return true;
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
Mesa de Partes Digital · IESTP "Suiza" de Pucallpa
Carretera Federico Basadre Km. 5.700, Callería, Pucallpa - Ucayali · Tel. (061) 280665
Correo: mesadepartes@iestpsuiza.edu.pe
`.trim();

    const logoUrl = obtenerUrlLogoCorreo();
    const cuerpoHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Arial, sans-serif; background-color: #f8fafc; color: #1e293b; margin: 0; padding: 20px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); }
    .header { background: #052c65; color: #ffffff; padding: 22px 24px; text-align: center; border-bottom: 4px solid #eab308; }
    .header h1 { margin: 8px 0 0; font-size: 19px; text-transform: uppercase; letter-spacing: 0.5px; }
    .header p { margin: 5px 0 0; font-size: 12.5px; color: #dbeafe; }
    .body { padding: 24px; }
    .badge { display: inline-block; background: #eff6ff; color: #1d4ed8; padding: 6px 14px; border-radius: 20px; font-weight: bold; font-size: 15px; border: 1px solid #bfdbfe; }
    .info-table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    .info-table td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; font-size: 13px; }
    .info-table td.label { font-weight: bold; color: #64748b; width: 35%; }
    .btn { display: inline-block; background: #059669; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold; font-size: 14px; text-align: center; }
    .footer { background: #f8fafc; padding: 16px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <img src="${logoUrl}" alt="Logo Oficial IESTP Suiza" width="60" height="60" style="display:inline-block; background:#ffffff; border-radius:50%; padding:4px; border:2px solid #eab308;" />
      <h1>IESTP "Suiza" de Pucallpa</h1>
      <p>Sistema Integral de Gestión Documentaria (SIGD 2026) · RUC 20496155601</p>
    </div>
    <div class="body">
      <h2 style="font-size: 16px; color: #052c65; margin-top: 0;">Confirmación de Radicación Digital</h2>
      <p style="font-size: 14px; line-height: 1.5;">Estimado(a) <strong>${escaparHtmlCorreo(datos.nombreSolicitante)}</strong>,</p>
      <p style="font-size: 13px; color: #475569;">Su trámite ha sido formalmente radicado y cuenta con asignación oficial de CUT según el TUO de la Ley N° 27444:</p>
      
      <div style="text-align: center; margin: 15px 0;">
        <span class="badge">CUT: ${escaparHtmlCorreo(datos.cut)}</span>
      </div>

      <table class="info-table">
        <tr><td class="label">Trámite:</td><td><strong>${escaparHtmlCorreo(datos.denominacionTupa)}</strong></td></tr>
        <tr><td class="label">Fecha y Hora Legal:</td><td>${escaparHtmlCorreo(fechaLima)}</td></tr>
        <tr><td class="label">Folios Registrados:</td><td>${datos.totalFolios} folios</td></tr>
        ${datos.montoPago && datos.montoPago > 0 ? `<tr><td class="label">Tasa TUPA:</td><td><strong style="color: #047857;">S/. ${datos.montoPago.toFixed(2)}</strong> (Pendiente en Tesorería)</td></tr>` : ''}
      </table>

      <div style="text-align: center; margin: 24px 0;">
        <a href="${datos.trackingUrl}" class="btn">🔍 Consultar Estado de Mi Expediente</a>
      </div>
      <p style="font-size: 12px; color: #64748b; text-align: center;">También puede ingresar a la sede digital con su CUT: <code>${escaparHtmlCorreo(datos.cut)}</code></p>
    </div>
    <div class="footer">
      Carretera Federico Basadre Km. 5.700, Callería, Pucallpa · Ucayali · Tel. (061) 280665 · mesadepartes@iestpsuiza.edu.pe<br>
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
    firmanteNombre?: string;
    firmanteDni?: string;
    fechaFirma?: string;
    documentoUrl?: string;
    trackingUrl: string;
    adjuntos?: AdjuntoCorreoPdf[];
  }): Promise<void> {
    datos = {
      ...datos,
      trackingUrl: normalizarEnlaceParaMovil(datos.trackingUrl),
      documentoUrl: datos.documentoUrl ? normalizarEnlaceParaMovil(datos.documentoUrl) : undefined,
    };
    const logoUrl = obtenerUrlLogoCorreo();
    const firmanteMostrar = (datos.firmanteNombre || 'DIRECCIÓN GENERAL IESTP «SUIZA»').trim().toUpperCase();
    const dniFirmanteMostrar = (datos.firmanteDni || '').trim();
    const fechaFirmaMostrar =
      datos.fechaFirma ||
      `${new Date().toLocaleString('es-PE', {
        timeZone: 'America/Lima',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })} -0500`;

    const asunto = `[SIGD IESTP SUIZA] Certificado Oficial Emitido y Firmado Digitalmente - CUT ${datos.cut}`;
    const cuerpoTexto = `
ESTIMADO(A) ${datos.nombreSolicitante.toUpperCase()}:

Nos complace informarle que su trámite correspondiente al expediente CUT ${datos.cut} (${datos.denominacionTupa}) ha sido RESUELTO, FIRMADO DIGITALMENTE con DNIe por ${firmanteMostrar}${dniFirmanteMostrar ? ` (DNI ${dniFirmanteMostrar})` : ''} y NOTIFICADO formalmente por el IESTP "Suiza" de Pucallpa.

Se adjunta a este correo su CERTIFICADO OFICIAL DEL IESTP "SUIZA" DE PUCALLPA en formato PDF con firma digital, código QR y Código de Verificación Digital (CVD).

DETALLES DEL DOCUMENTO EMITIDO:
- Trámite / Certificación: ${datos.denominacionTupa}
- Código Único de Trámite: ${datos.cut}
- Firmado Digitalmente por: ${firmanteMostrar}${dniFirmanteMostrar ? ` (DNI ${dniFirmanteMostrar})` : ''}
- Fecha y Hora de Firma: ${fechaFirmaMostrar}
${datos.cvd ? `- Código de Verificación Digital (CVD): ${datos.cvd}` : ''}
- Estado del Expediente: ATENDIDO Y NOTIFICADO CON FIRMA DIGITAL

DESCARGA OFICIAL DIRECTA (CERTIFICADO + RESOLUCIÓN DIRECTORAL):
${datos.documentoUrl || datos.trackingUrl}

CONSULTA PÚBLICA DE AUTENTICIDAD:
${datos.trackingUrl}

Atentamente,
Dirección General y Mesa de Partes · IESTP "Suiza" de Pucallpa
Carretera Federico Basadre Km. 5.700, Callería, Pucallpa - Ucayali · Tel. (061) 280665
Correo: mesadepartes@iestpsuiza.edu.pe
`.trim();

    const cuerpoHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Arial, sans-serif; background-color: #f8fafc; color: #1e293b; margin: 0; padding: 20px; }
    .card { max-width: 620px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); }
    .header { background: #052c65; color: #ffffff; padding: 22px 24px; text-align: center; border-bottom: 4px solid #eab308; }
    .header h1 { margin: 8px 0 0; font-size: 19px; text-transform: uppercase; letter-spacing: 0.4px; }
    .header p { margin: 4px 0 0; font-size: 12.5px; color: #dbeafe; }
    .body { padding: 24px; }
    .success-box { background: #f0fdf4; border: 1px solid #86efac; border-radius: 8px; padding: 14px; margin: 16px 0; color: #166534; font-size: 13px; line-height: 1.5; }
    .btn { display: inline-block; background: #059669; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold; font-size: 14px; }
    .footer { background: #f8fafc; padding: 16px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <img src="${logoUrl}" alt="Logo Oficial IESTP Suiza" width="64" height="64" style="display:inline-block; background:#ffffff; border-radius:50%; padding:4px; border:2px solid #eab308;" />
      <h1>IESTP "Suiza" de Pucallpa</h1>
      <p>Emisión de Certificado Oficial y Resolución Directoral con Firma Digital DNIe</p>
    </div>
    <div class="body">
      <h2 style="font-size: 16px; color: #052c65; margin-top: 0;">¡Su Certificado Oficial ha sido Emitido y Firmado Digitalmente!</h2>
      <p style="font-size: 14px;">Estimado(a) <strong>${escaparHtmlCorreo(datos.nombreSolicitante)}</strong>,</p>
      
      <div class="success-box">
        <strong>✓ Certificado Oficial IESTP "Suiza" Suscrito con Firma Digital (DNIe RENIEC)</strong><br>
        Su solicitud correspondiente a <strong>${escaparHtmlCorreo(datos.denominacionTupa)}</strong> ha sido aprobada y firmada digitalmente con certificado DNIe.${datos.adjuntos && datos.adjuntos.length > 0 ? '<br><br>📎 <strong>El archivo PDF de su Certificado Oficial viene adjunto directamente en este correo electrónico.</strong>' : ''}
      </div>

      <table style="width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 13px;">
        <tr><td style="padding: 6px 0; color: #64748b; font-weight: bold; width: 34%;">Código CUT:</td><td><strong>${escaparHtmlCorreo(datos.cut)}</strong></td></tr>
        <tr><td style="padding: 6px 0; color: #64748b; font-weight: bold;">Documento Emitido:</td><td><strong>Certificado Oficial — ${escaparHtmlCorreo(datos.denominacionTupa)}</strong></td></tr>
        ${datos.cvd ? `<tr><td style="padding: 6px 0; color: #64748b; font-weight: bold;">CVD Digital:</td><td><code>${escaparHtmlCorreo(datos.cvd)}</code></td></tr>` : ''}
        <tr><td style="padding: 6px 0; color: #64748b; font-weight: bold;">Estado:</td><td><strong style="color: #059669;">ATENDIDO, FIRMADO Y NOTIFICADO</strong></td></tr>
      </table>

      <!-- Estampa visual de Firma Digital (espejo del sello oficial PDF con logo IESTP Suiza) -->
      <div style="margin: 18px auto; max-width: 440px; border: 2px solid #052c65; border-left: 6px solid #a3141c; border-radius: 6px; background: #ffffff; padding: 10px 12px;">
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="width: 72px; vertical-align: middle; text-align: center; padding-right: 10px; border-right: 1px solid #cbd5e1; background: #f8fafc;">
              <img src="${logoUrl}" alt="Escudo IESTP Suiza" width="58" height="58" style="display:inline-block;" />
            </td>
            <td style="vertical-align: middle; padding-left: 12px; font-size: 11px; line-height: 1.38; color: #0f172a;">
              <div style="font-size: 12px; font-weight: 900; color: #052c65; letter-spacing: 0.4px;">FIRMA DIGITAL <span style="font-size: 9px; background:#dcfce7; color:#166534; padding:1px 5px; border-radius:3px; border:1px solid #86efac; margin-left:4px;">LEY 27269</span></div>
              <div style="font-size: 10px; color: #475569;">Firmado digitalmente por:</div>
              <div style="font-size: 11.5px; font-weight: 800; color: #0f172a; text-transform: uppercase;">${escaparHtmlCorreo(firmanteMostrar)}</div>
              ${dniFirmanteMostrar ? `<div style="font-size: 10.5px; font-weight: 700; color: #052c65;">DNI: ${escaparHtmlCorreo(dniFirmanteMostrar)}</div>` : ''}
              <div style="font-size: 10px; color: #334155;">Fecha: ${escaparHtmlCorreo(fechaFirmaMostrar)}</div>
              <div style="font-size: 10px; color: #334155;">Motivo: Soy el autor del documento</div>
              <div style="font-size: 10px; font-weight: 700; color: #a3141c;">Entidad: IESTP "Suiza" · RENIEC</div>
            </td>
          </tr>
        </table>
      </div>

      <div style="text-align: center; margin: 22px 0;">
        <a href="${datos.documentoUrl || datos.trackingUrl}" class="btn">📥 Descargar Certificado Oficial IESTP "Suiza" (PDF)</a>
      </div>
      <p style="font-size: 12px; color: #64748b; text-align: center;">También puede abrir el archivo PDF adjunto en este correo o verificar su validez con el código QR.</p>
    </div>
    <div class="footer">
      Dirección General y Mesa de Partes · IESTP "Suiza" de Pucallpa (RUC 20496155601)<br>
      Carretera Federico Basadre Km. 5.700, Callería, Pucallpa · Tel. (061) 280665 · mesadepartes@iestpsuiza.edu.pe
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

    const logoUrl = obtenerUrlLogoCorreo();
    const cuerpoHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Arial, sans-serif; background-color: #f8fafc; color: #1e293b; margin: 0; padding: 20px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #fee2e2; border-radius: 12px; overflow: hidden; }
    .header { background: #991b1b; color: #ffffff; padding: 22px 24px; text-align: center; border-bottom: 4px solid #eab308; }
    .header h1 { margin: 8px 0 0; font-size: 19px; }
    .body { padding: 24px; }
    .alert-box { background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 14px; margin: 16px 0; color: #991b1b; font-size: 13px; }
    .btn-pdf { display: inline-block; background: #b91c1c; color: #ffffff; text-decoration: none; padding: 12px 22px; border-radius: 8px; font-weight: bold; font-size: 14px; margin-bottom: 10px; }
    .btn { display: inline-block; background: #1e3a8a; color: #ffffff; text-decoration: none; padding: 10px 20px; border-radius: 6px; font-weight: bold; font-size: 13px; }
    .footer { background: #f8fafc; padding: 14px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <img src="${logoUrl}" alt="Logo Oficial IESTP Suiza" width="56" height="56" style="display:inline-block; background:#ffffff; border-radius:50%; padding:4px; border:2px solid #eab308;" />
      <h1>IESTP "Suiza" · Centro de Idiomas</h1>
      <p>Notificación de Inasistencia a Evaluación (NSP)</p>
    </div>
    <div class="body">
      <h2 style="font-size: 16px; color: #991b1b; margin-top: 0;">Memorándum de Inasistencia</h2>
      <p style="font-size: 14px;">Estimado(a) <strong>${escaparHtmlCorreo(datos.nombreSolicitante)}</strong>,</p>
      <div class="alert-box">
        <strong>Resultado: NO SE PRESENTÓ (NSP) — TRÁMITE IMPROCEDENTE</strong><br>
        ${escaparHtmlCorreo(datos.motivo)}
      </div>
      <p style="font-size: 13px; color: #475569;">
        Expediente: <strong>${escaparHtmlCorreo(datos.cut)}</strong><br>
        ${datos.cvd ? `CVD del Memorándum: <code>${escaparHtmlCorreo(datos.cvd)}</code><br>` : ''}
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
      IESTP "Suiza" de Pucallpa · Carretera Federico Basadre Km. 5.700, Callería, Pucallpa · mesadepartes@iestpsuiza.edu.pe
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
   * Implementación de socket SMTP simple RFC 5321 (sin módulos externos).
   * Compatible con TLS directo en puerto 465 (Gmail) y extracción segura de remitente.
   */
  private enviarViaSmtpSocket(cfg: {
    host: string;
    port: number;
    user: string;
    pass: string;
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
    adjuntos?: AdjuntoCorreoPdf[];
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      // Extraer email puro para comandos SMTP (ej: "Nombre <correo@gmail.com>" -> "correo@gmail.com")
      const fromEmail = (cfg.from.match(/<([^>]+)>/)?.[1] || cfg.from).trim();
      const toEmail = (cfg.to.match(/<([^>]+)>/)?.[1] || cfg.to).trim();

      const isSecure = cfg.port === 465;
      const socket = isSecure
        ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host, rejectUnauthorized: false })
        : net.connect({ host: cfg.host, port: cfg.port });

      let paso = 0;
      let bufferRecibido = '';
      const mixedBoundary = `----=_Mixed_${Date.now()}`;
      const altBoundary = `----=_Alt_${Date.now()}`;

      socket.setTimeout(12000, () => {
        socket.destroy();
        reject(new Error('Timeout de conexión SMTP (12s)'));
      });

      socket.on('error', (err) => {
        socket.destroy();
        reject(err);
      });

      socket.on('data', (chunk) => {
        bufferRecibido += chunk.toString();

        // En SMTP las respuestas pueden ser multilínea (250-linea1 \n 250 lineaFinal)
        // Solo procesamos cuando la última línea tiene formato "XYZ Mensaje" (código + espacio)
        const lineas = bufferRecibido.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lineas.length === 0) return;

        const ultimaLinea = lineas[lineas.length - 1];
        const matchFin = ultimaLinea.match(/^(\d{3})\s/);
        if (!matchFin) {
          // Aún hay líneas pendientes del servidor (ej. 250-...)
          return;
        }

        const codigo = parseInt(matchFin[1], 10);
        bufferRecibido = ''; // Limpiar buffer para la siguiente respuesta

        if (codigo >= 400) {
          socket.destroy();
          reject(new Error(`Error SMTP ${codigo}: ${ultimaLinea.trim()}`));
          return;
        }

        try {
          if (paso === 0 && (codigo === 220 || codigo === 250)) {
            socket.write(`EHLO iestp-suiza.edu.pe\r\n`);
            paso = 1;
          } else if (paso === 1 && codigo === 250) {
            socket.write(`AUTH LOGIN\r\n`);
            paso = 2;
          } else if (paso === 2 && codigo === 334) {
            socket.write(`${Buffer.from(cfg.user.trim()).toString('base64')}\r\n`);
            paso = 3;
          } else if (paso === 3 && codigo === 334) {
            // Eliminar espacios de app password de Google
            const cleanPass = cfg.pass.replace(/\s+/g, '');
            socket.write(`${Buffer.from(cleanPass).toString('base64')}\r\n`);
            paso = 4;
          } else if (paso === 4 && codigo === 235) {
            socket.write(`MAIL FROM:<${fromEmail}>\r\n`);
            paso = 5;
          } else if (paso === 5 && codigo === 250) {
            socket.write(`RCPT TO:<${toEmail}>\r\n`);
            paso = 6;
          } else if (paso === 6 && codigo === 250) {
            socket.write(`DATA\r\n`);
            paso = 7;
          } else if (paso === 7 && codigo === 354) {
            const tieneAdjuntos = Array.isArray(cfg.adjuntos) && cfg.adjuntos.length > 0;
            const bloquesAdjuntos: string[] = [];
            if (tieneAdjuntos && cfg.adjuntos) {
              for (const adj of cfg.adjuntos) {
                const b64 = adj.contenidoBuffer.toString('base64').replace(/(.{76})/g, '$1\r\n');
                bloquesAdjuntos.push(
                  `--${mixedBoundary}`,
                  `Content-Type: ${adj.mimeType || 'application/pdf'}; name="${adj.nombreArchivo}"`,
                  `Content-Disposition: attachment; filename="${adj.nombreArchivo}"`,
                  `Content-Transfer-Encoding: base64`,
                  ``,
                  b64,
                );
              }
            }

            const rawEmail = tieneAdjuntos
              ? [
                  `From: ${cfg.from.includes('<') ? cfg.from : `"Mesa de Partes - IESTP Suiza" <${fromEmail}>`}`,
                  `To: <${toEmail}>`,
                  `Subject: =?UTF-8?B?${Buffer.from(cfg.subject).toString('base64')}?=`,
                  `MIME-Version: 1.0`,
                  `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
                  ``,
                  `--${mixedBoundary}`,
                  `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
                  ``,
                  `--${altBoundary}`,
                  `Content-Type: text/plain; charset=utf-8`,
                  `Content-Transfer-Encoding: 8bit`,
                  ``,
                  cfg.text,
                  ``,
                  `--${altBoundary}`,
                  `Content-Type: text/html; charset=utf-8`,
                  `Content-Transfer-Encoding: 8bit`,
                  ``,
                  cfg.html,
                  ``,
                  `--${altBoundary}--`,
                  ...bloquesAdjuntos,
                  `--${mixedBoundary}--`,
                  `.`,
                  ``,
                ].join('\r\n')
              : [
                  `From: ${cfg.from.includes('<') ? cfg.from : `"Mesa de Partes - IESTP Suiza" <${fromEmail}>`}`,
                  `To: <${toEmail}>`,
                  `Subject: =?UTF-8?B?${Buffer.from(cfg.subject).toString('base64')}?=`,
                  `MIME-Version: 1.0`,
                  `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
                  ``,
                  `--${altBoundary}`,
                  `Content-Type: text/plain; charset=utf-8`,
                  `Content-Transfer-Encoding: 8bit`,
                  ``,
                  cfg.text,
                  ``,
                  `--${altBoundary}`,
                  `Content-Type: text/html; charset=utf-8`,
                  `Content-Transfer-Encoding: 8bit`,
                  ``,
                  cfg.html,
                  ``,
                  `--${altBoundary}--`,
                  `.`,
                  ``,
                ].join('\r\n');

            socket.write(rawEmail);
            paso = 8;
          } else if (paso === 8 && codigo === 250) {
            socket.write(`QUIT\r\n`);
            paso = 9;
            socket.end();
            resolve();
          }
        } catch (e) {
          socket.destroy();
          reject(e);
        }
      });
    });
  }
}

export const notificadorInstitucional = new NotificadorInstitucionalService();
