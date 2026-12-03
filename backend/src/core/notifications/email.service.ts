import nodemailer, { type Transporter } from 'nodemailer';

export interface DatosCorreoTramite {
  cut: string | null;
  correoDestinatario: string;
  correosAdicionales?: Array<string | null | undefined>;
  asunto: string;
  tituloEtapa: string;
  mensajePrincipal: string;
  porcentajeAvance: number;
  nombreSolicitante?: string | null;
  tipoTramite?: string | null;
  areaActual?: string | null;
  detalle?: string | null;
}

let transporterCache: Transporter | null | undefined;
let avisoSinProveedorEmitido = false;

function obtenerTransporterSmtp(): Transporter | null {
  if (transporterCache !== undefined) return transporterCache;

  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    transporterCache = null;
    return null;
  }

  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  transporterCache = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
  return transporterCache;
}

function normalizarDestinatarios(
  principal: string,
  adicionales: Array<string | null | undefined> = [],
): string[] {
  const correosIng = (process.env.NOTIFY_ING_EMAIL || process.env.CORREO_ING_NOTIFICACIONES || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const unicos = new Set<string>();
  for (const correo of [principal, ...adicionales, ...correosIng]) {
    const limpio = correo?.trim().toLowerCase();
    if (limpio && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpio)) {
      unicos.add(limpio);
    }
  }
  return Array.from(unicos);
}

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function construirContenidoCorreo(datos: DatosCorreoTramite): { html: string; text: string } {
  const porcentaje = Math.max(0, Math.min(100, Math.round(datos.porcentajeAvance)));
  const colorBarra = porcentaje >= 100 ? '#059669' : '#2563eb';
  const cutTexto = datos.cut ?? 'En asignación';
  const solicitante = datos.nombreSolicitante?.trim() || 'Estimado(a) usuario(a)';

  const filasMeta = [
    datos.tipoTramite ? `Trámite: ${datos.tipoTramite}` : null,
    datos.areaActual ? `Área actual / destino: ${datos.areaActual}` : null,
    datos.detalle ? `Detalle / Proveído: ${datos.detalle}` : null,
  ].filter((item): item is string => Boolean(item));

  const text = [
    `IESTP "Suiza" - Sistema Integral de Gestión Documentaria (SIGD)`,
    ``,
    `${datos.tituloEtapa} (${porcentaje}%)`,
    `Expediente (CUT): ${cutTexto}`,
    `Solicitante: ${solicitante}`,
    ``,
    datos.mensajePrincipal,
    ...filasMeta,
    ``,
    `Puede consultar el estado de su trámite en línea usando su código CUT: ${cutTexto}.`,
  ].join('\n');

  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#f8fafc;padding:24px;color:#0f172a;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;color:#ffffff;padding:18px 24px;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#93c5fd;">IESTP "Suiza" · SIGD</div>
        <h2 style="margin:6px 0 0;font-size:18px;">${escaparHtml(datos.tituloEtapa)}</h2>
      </div>
      <div style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;">Hola, <strong>${escaparHtml(solicitante)}</strong>:</p>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#334155;">${escaparHtml(datos.mensajePrincipal)}</p>

        <div style="margin:18px 0;padding:14px;background:#f1f5f9;border-radius:8px;">
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:bold;margin-bottom:6px;">
            <span>Avance del trámite</span>
            <span>${porcentaje}%</span>
          </div>
          <div style="width:100%;height:10px;background:#cbd5e1;border-radius:999px;overflow:hidden;">
            <div style="width:${porcentaje}%;height:100%;background:${colorBarra};"></div>
          </div>
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:12px;">
          <tr>
            <td style="padding:6px 0;color:#64748b;width:160px;">Código CUT:</td>
            <td style="padding:6px 0;font-weight:bold;color:#0f172a;">${escaparHtml(cutTexto)}</td>
          </tr>
          ${datos.tipoTramite ? `<tr><td style="padding:6px 0;color:#64748b;">Tipo de trámite:</td><td style="padding:6px 0;">${escaparHtml(datos.tipoTramite)}</td></tr>` : ''}
          ${datos.areaActual ? `<tr><td style="padding:6px 0;color:#64748b;">Área:</td><td style="padding:6px 0;font-weight:600;">${escaparHtml(datos.areaActual)}</td></tr>` : ''}
          ${datos.detalle ? `<tr><td style="padding:6px 0;color:#64748b;">Detalle:</td><td style="padding:6px 0;">${escaparHtml(datos.detalle)}</td></tr>` : ''}
        </table>
      </div>
      <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:12px 24px;font-size:11px;color:#64748b;">
        Notificación automática de Casilla Electrónica y Correo · IESTP "Suiza".
      </div>
    </div>
  </div>`.trim();

  return { html, text };
}

/**
 * Envía el correo de notificación de etapa del trámite usando SMTP (nodemailer)
 * o Resend API si está configurado. Nunca lanza error hacia el flujo principal.
 */
export async function enviarCorreoNotificacionTramite(datos: DatosCorreoTramite): Promise<boolean> {
  const destinatarios = normalizarDestinatarios(datos.correoDestinatario, datos.correosAdicionales);
  if (destinatarios.length === 0) return false;

  const { html, text } = construirContenidoCorreo(datos);
  const asuntoCompleto = datos.cut ? `[${datos.cut}] ${datos.asunto}` : datos.asunto;

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const smtp = obtenerTransporterSmtp();

  if (resendApiKey) {
    try {
      const from = process.env.RESEND_FROM?.trim()
        || process.env.SMTP_FROM?.trim()
        || 'SIGD IESTP Suiza <onboarding@resend.dev>';
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: destinatarios,
          subject: asuntoCompleto,
          html,
          text,
        }),
      });
      if (!resp.ok) {
        const cuerpoError = await resp.text().catch(() => '');
        console.error('[EMAIL][RESEND] Error al enviar correo:', resp.status, cuerpoError);
        return false;
      }
      return true;
    } catch (error) {
      console.error('[EMAIL][RESEND] Excepción al enviar correo:', error);
      return false;
    }
  }

  if (smtp) {
    try {
      const from = process.env.SMTP_FROM?.trim()
        || `SIGD IESTP Suiza <${process.env.SMTP_USER?.trim()}>`;
      await smtp.sendMail({
        from,
        to: destinatarios.join(', '),
        subject: asuntoCompleto,
        text,
        html,
      });
      return true;
    } catch (error) {
      console.error('[EMAIL][SMTP] Error al enviar correo:', error);
      return false;
    }
  }

  if (!avisoSinProveedorEmitido) {
    avisoSinProveedorEmitido = true;
    console.info(
      '[EMAIL] Sin proveedor configurado (SMTP_HOST/SMTP_USER/SMTP_PASS o RESEND_API_KEY). Las notificaciones se guardan en Casilla Electrónica y se registran en log.',
    );
  }
  console.info(`[EMAIL][SIMULADO] Para=${destinatarios.join(',')} | Asunto=${asuntoCompleto}`);
  return false;
}
