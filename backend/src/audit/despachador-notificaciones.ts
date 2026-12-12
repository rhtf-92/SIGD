import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import type { BusSse } from '../modules/corelink/sseStream.service.js';
import type { BridgeNotificacion } from '../core/realtime/bridge-notificacion.js';
import type { EventoPendiente } from './outbox-worker.js';
import { EmailService, type EmailAttachment, type ResultadoEnvioEmail } from '../domains/identicore/email.service.js';
import { obtenerConfiguracionS3 } from '../config/s3.config.js';
import { generarUrlPresigned, validarMagicBytes } from '../core/storage/s3-storage.service.js';
import { descifrarTokenPayload, sanitizarObjetoParaLog } from '../core/security/cifrado-payload.js';
import { descifrarSecreto } from '../shared/crypto/cifradoOutbox.js';
import { WhatsAppNotificacionesService, type TipoCierreWhatsApp } from './whatsapp-notificaciones.service.js';
import { verificarElegibilidadCasillaM41 } from '../domains/identicore/identidadInstitucional.service.js';
import { esModeloIdentidadActivado } from '../config/identidad.config.js';
import { formatearFechaHoraPeru } from '../shared/utils/fechaPeru.js';

export interface DestinoNotificacion {
  readonly nombre: string;
  despachar(evento: EventoPendiente): Promise<void>;
}

export const EVENTOS_SENSIBLES_BLOQUEADOS_SSE = new Set([
  'verificacion_correo_solicitada',
]);

export const EVENTOS_INTERNOS_PROHIBIDOS = new Set([
  'EvaluacionIniciadaDocente',
  'EvaluacionReanudadaDocente',
  'anotacion_interna_registrada',
  'pase_area_interno',
  'DictamenDocenteEmitido',
]);

export const EVENTOS_EMAIL = new Set([
  'radicacion_exitosa',
  'orden_pago_generada',
  'pago_confirmado',
  'recordatorio_pago_pendiente',
  'orden_pago_recordatorio',
  'expediente_habilitado_recepcion',
  'ExpedienteRecepcionado',
  'recepcion_formal_mesa_partes',
  'calificacion_iniciada',
  'conformidad_documental',
  'tesoreria_notificacion',
  'ExpedienteDerivado',
  'recepcion_destino',
  'expediente_observado',
  'ExpedienteObservadoDocente',
  'solicitud_subsanacion',
  'subsanacion_requerida',
  'TramiteSubsanado',
  'TramiteSubsanadoEstudiante',
  'evaluacion_iniciada',
  'evaluacion_concluida',
  'ExpedienteEvaluadorAsignado',
  'expediente_asignado',
  'expediente_reasignado',
  'ExpedienteEvaluadorReasignado',
  'ExpedienteResponsableReasignado',
  'vinculacion_cuenta_aprobada',
  'vinculacion_cuenta_rechazada',
  'resolucion_emitida',
  'expediente_resuelto',
  'certificado_emitido',
  'cuenta_activada',
  'verificacion_correo_solicitada',
  'casilla_notificacion',
  'expediente_archivado_falta_pago',
  'expediente_archivado',
  'ExpedienteArchivado',
  'expediente_cerrado',
  'ExpedienteRechazado',
  'ExpedienteEnviadoAFirma',
  'expediente_en_firma',
]);

export interface PlantillaCorreo {
  subject: string;
  html: string;
}

export function obtenerFrontendUrl(): string {
  const fallback = process.env.NODE_ENV === 'test' ? 'http://localhost:5178' : 'https://sigd-renato.onrender.com';
  const url =
    process.env.PUBLIC_APP_URL ||
    process.env.FRONTEND_URL ||
    process.env.SIGD_PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    process.env.APP_URL ||
    fallback;
  return url.replace(/\/+$/, '');
}

export function envolverPlantillaInstitucional(
  titulo: string,
  contenidoHtml: string,
  enlaceAccion?: { texto: string; url: string },
): string {
  const urlPortal = enlaceAccion?.url ?? `${obtenerFrontendUrl()}/tramites/consulta-publica`;
  const textoBoton = enlaceAccion?.texto ?? 'Ver Trámite en SIGD RENATO';

  // Regla 8: Protección estricta contra enlaces localhost / 127.0.0.1 en correos a ciudadanos
  // En producción y operaciones reales, si no hay dominio público HTTPS o la URL apunta a localhost/127.0.0.1,
  // se suprime el botón para evitar enlaces rotos o inaccesibles desde el cliente de correo.
  // En entorno de pruebas unitarias (NODE_ENV === 'test'), se permite inspeccionar la ruta inyectada.
  const permitirEnTestUnitario = process.env.NODE_ENV === 'test';
  const esUrlPublicaValida = Boolean(
    urlPortal && (
      permitirEnTestUnitario ||
      (urlPortal.startsWith('https://') && !urlPortal.includes('localhost') && !urlPortal.includes('127.0.0.1'))
    )
  );

  const bloqueAccionOInstruccion = esUrlPublicaValida
    ? `
              <!-- Botón de Acción Seguro -->
              <div style="margin: 28px 0; text-align: center;">
                <a href="${urlPortal}" style="display: inline-block; background-color: #1e3a8a; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; box-shadow: 0 2px 4px rgba(30, 58, 138, 0.25);">
                  ${textoBoton}
                </a>
              </div>
    `
    : `
              <!-- Instrucción Presencial y Digital Sin Enlace Local (Regla 8) -->
              <div style="margin: 24px 0; padding: 14px 18px; background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; text-align: left;">
                <p style="margin: 0 0 6px 0; font-size: 13px; font-weight: 700; color: #1e293b;">
                  CANALES OFICIALES DE ATENCIÓN Y SEGUIMIENTO:
                </p>
                <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.6;">
                  Puede realizar el seguimiento de su expediente citando su <strong>Código Único de Trámite (CUT)</strong> en la Mesa de Partes presencial del IESTP «Suiza» (Jr. Guillermo Sisley N° 450, Pucallpa) o a través de los canales institucionales oficiales autorizados.
                </p>
              </div>
    `;

  return `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${titulo}</title>
</head>
<body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; color: #1e293b; -webkit-text-size-adjust: 100%;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f1f5f9; padding: 20px 12px; width: 100%; table-layout: fixed;">
    <tr>
      <td align="center" style="padding: 0;">
        <table role="presentation" width="100%" style="max-width: 600px; width: 100%; background-color: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08); word-break: break-word; overflow-wrap: anywhere;">
          <!-- Header Institucional -->
          <tr>
            <td style="background-color: #0f172a; padding: 22px 24px; text-align: center; border-bottom: 3px solid #1e3a8a;">
              <h1 style="color: #ffffff; margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase;">
                IESTP «SUIZA» — PUCALLPA
              </h1>
              <p style="color: #94a3b8; margin: 6px 0 0 0; font-size: 13px; font-weight: 500;">
                SIGD RENATO — Sistema Integral de Gestión Documentaria
              </p>
            </td>
          </tr>

          <!-- Contenido Principal -->
          <tr>
            <td style="padding: 26px 22px; overflow-wrap: anywhere; word-break: break-word;">
              ${contenidoHtml}

              ${bloqueAccionOInstruccion}

              <!-- Aviso Legal TUO Ley 27444 -->
              <div style="margin-top: 28px; padding: 14px 16px; background-color: #f8fafc; border-left: 4px solid #3b82f6; border-radius: 4px;">
                <p style="margin: 0; font-size: 11px; line-height: 1.5; color: #475569;">
                  <strong>AVISO LEGAL OBLIGATORIO:</strong> El presente correo electrónico tiene carácter estrictamente informativo y no sustituye la notificación legal. De conformidad con el Texto Único Ordenado de la Ley N° 27444 (Ley del Procedimiento Administrativo General), la notificación formal de actos administrativos y el cómputo de plazos procesales se rigen exclusivamente por el depósito del documento en su <strong>Casilla Electrónica institucional</strong>.
                </p>
              </div>
            </td>
          </tr>

          <!-- Footer Institucional -->
          <tr>
            <td style="background-color: #f8fafc; padding: 20px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b;">
              <p style="margin: 0 0 4px 0;">Instituto de Educación Superior Tecnológico Público «Suiza»</p>
              <p style="margin: 0 0 8px 0;">Jr. Guillermo Sisley N° 450, Pucallpa, Ucayali — Perú</p>
              <p style="margin: 0; font-size: 11px; color: #94a3b8;">
                Este es un mensaje automático del SIGD RENATO. Por favor, no responda a este correo.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

export function resolverEnlaceAccionRadicacion(
  payload: Record<string, unknown>,
  cuerpo: Record<string, unknown>,
  codigoCut: string,
): { texto: string; url: string } {
  const cifrado =
    (typeof cuerpo.enlaceSeguroCifrado === 'string' && cuerpo.enlaceSeguroCifrado) ||
    (typeof payload.enlaceSeguroCifrado === 'string' && payload.enlaceSeguroCifrado);

  if (cifrado) {
    let enlaceDescifrado: string;
    try {
      enlaceDescifrado = descifrarSecreto(cifrado);
    } catch {
      // Regla de seguridad: Cero exposición de tokens, payloads o secretos en logs
      console.error('[Seguridad Notificaciones] Fallo crítico al descifrar el enlace seguro para CUT:', codigoCut);
      throw new Error(`FALLO_DESCIFRADO_ENLACE_SEGURO: No se pudo descifrar el enlace de seguimiento para el CUT ${codigoCut}.`);
    }

    try {
      const frontendUrl = obtenerFrontendUrl();
      const urlObj = new URL(enlaceDescifrado, frontendUrl);
      const frontendBase = new URL(frontendUrl);

      // Validación estricta de seguridad:
      // 1. Origen idéntico al frontend configurado (prevenir Open Redirect / enlaces maliciosos)
      if (urlObj.origin !== frontendBase.origin) {
        throw new Error('ORIGEN_NO_AUTORIZADO');
      }

      // 2. Ruta debe apuntar a la consulta pública
      if (!urlObj.pathname.startsWith('/tramites/consulta-publica/')) {
        throw new Error('RUTA_NO_AUTORIZADA');
      }

      // 3. Fragmento debe contener el token de seguimiento (#token=[0-9a-f]{64})
      if (!/#token=[0-9a-f]{64}$/i.test(urlObj.hash)) {
        throw new Error('FORMATO_TOKEN_INVALIDO');
      }

      return {
        texto: 'Consultar Estado del Trámite',
        url: enlaceDescifrado,
      };
    } catch {
      console.error('[Seguridad Notificaciones] Fallo crítico de validación del enlace seguro descifrado para CUT:', codigoCut);
      throw new Error('ENLACE_SEGURO_INVALIDO: El enlace de seguimiento descifrado no cumple con las políticas de seguridad institucional.');
    }
  }

  // Si no se proporcionó enlace cifrado en el payload:
  // Determinar si es ciudadano sin cuenta (radicación pública) o usuario con cuenta activa
  const esCiudadanoSinCuenta =
    payload.tipo_acto === 'RADICACION_PUBLICO' ||
    (!payload.usuario_id && !payload.idUsuario && Boolean(payload.correoDeclarado || cuerpo.correoDeclarado));

  if (esCiudadanoSinCuenta) {
    // REGLA INSTITUCIONAL DE FALLO SEGURO (MESA DE PARTES / LEY 27444):
    // La notificación de radicación ciudadana sin cuenta exige OBLIGATORIAMENTE
    // un enlace seguro con token criptográfico (#token=...).
    // Está terminantemente PROHIBIDO sustituir el token inexistente por una URL
    // pública sin autenticación (/tramites/consulta-publica/CUT) que termine en
    // HTTP 404 al ciudadano, o enviar un enlace roto.
    // Si falta el token, se falla de manera cerrada para impedir que el outbox
    // marque como entregada una notificación carente de credenciales.
    console.error(
      '[Seguridad Notificaciones] Fallo seguro: Se denegó la notificación para CUT %s. Falta el enlace seguro obligatorio con token de seguimiento para radicación pública sin cuenta.',
      codigoCut,
    );
    throw new Error(
      `TOKEN_SEGUIMIENTO_REQUERIDO: No se puede generar la notificación de radicación pública para el expediente ${codigoCut} sin el enlace seguro obligatorio con token de seguimiento.`,
    );
  }

  // Usuario registrado y autenticado -> enlace funcional público por CUT
  return {
    texto: 'Consultar Estado del Trámite',
    url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${encodeURIComponent(codigoCut)}`,
  };
}

export function resolverEnlacePublicoOpcional(
  payload: Record<string, unknown>,
  cuerpo: Record<string, unknown>,
  codigoCut: string,
): string {
  const cifrado =
    (typeof cuerpo.enlaceSeguroCifrado === 'string' && cuerpo.enlaceSeguroCifrado) ||
    (typeof payload.enlaceSeguroCifrado === 'string' && payload.enlaceSeguroCifrado);
  if (cifrado) {
    try {
      const descifrado = descifrarSecreto(cifrado);
      if (/#token=[0-9a-f]{64}$/i.test(descifrado)) {
        return descifrado;
      }
    } catch {
      // Fallback al enlace por CUT si el token cifrado corresponde a otra clave
    }
  }
  return `${obtenerFrontendUrl()}/tramites/consulta-publica/${encodeURIComponent(codigoCut)}`;
}

export function generarPlantillaNotificacionEmail(
  tipoEvento: string,
  payload: Record<string, unknown>,
  titularNombre: string,
  cut?: string | null,
): PlantillaCorreo {
  const codigoCut = cut ?? (payload.cut as string) ?? 'No especificado';
  const cuerpo = (payload.cuerpo ?? payload.datos_especificos ?? {}) as Record<string, unknown>;
  const enlaceConsultaPublicaCut = resolverEnlacePublicoOpcional(payload, cuerpo, codigoCut);

  switch (tipoEvento) {
    case 'ExpedienteRecepcionado':
    case 'recepcion_formal_mesa_partes': {
      // Si el evento ExpedienteRecepcionado corresponde a recepción en unidad de destino (EN_REVISION):
      if (cuerpo.etapa === 'EN_REVISION' || cuerpo.area_nombre) {
        const destino = (cuerpo.area_nombre as string) ?? 'Secretaría Académica';
        const proveido = (cuerpo.proveido as string) ?? '';
        const subject = `[SIGD] Expediente en Revisión Técnica por ${destino} — CUT: ${codigoCut}`;
        const html = envolverPlantillaInstitucional(
          subject,
          `
          <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Expediente Recepcionado en ${destino}</h2>
          <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
          <p>Le comunicamos que su expediente CUT <strong>${codigoCut}</strong> ha sido formalmente recepcionado por la unidad competente (<strong>${destino}</strong>) e ingresado a la etapa de <strong>REVISIÓN TÉCNICA</strong> para la evaluación de los requisitos y formulación del pronunciamiento correspondiente.</p>
          ${proveido ? `<div style="background-color: #f1f5f9; padding: 12px 16px; border-radius: 6px; margin: 14px 0;"><p style="margin: 0; font-size: 13px;"><strong>Proveído Registrado:</strong> ${proveido}</p></div>` : ''}
          <p>El procedimiento se desarrolla dentro del plazo estipulado en el TUPA institucional.</p>
          `,
          { texto: 'Seguimiento de Trámite', url: enlaceConsultaPublicaCut },
        );
        return { subject, html };
      }

      const subject = `[SIGD] Expediente Recepcionado en Mesa de Partes — CUT: ${codigoCut}`;
      const fechaRecRaw = (cuerpo.fechaRecepcion as string) ?? (payload.fecha_hora as string) ?? new Date().toISOString();
      const fechaRec = formatearFechaHoraPeru(fechaRecRaw);
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Expediente Recepcionado en Mesa de Partes</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que Mesa de Partes ha recepcionado formalmente su expediente para su derivación y atención institucional.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Código Único de Trámite (CUT):</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Fecha y Hora de Recepción:</strong> ${fechaRec}</li>
          </ul>
        </div>
        <p>Puede consultar el estado de su trámite en todo momento desde la plataforma institucional.</p>
        `,
        { texto: 'Consultar Estado del Trámite', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'radicacion_exitosa': {
      const subject = `[SIGD] Trámite Radicado Exitosamente — CUT: ${codigoCut}`;
      const folios = cuerpo.totalFolios ?? payload.totalFolios ?? '1';
      const fechaRadRaw = (cuerpo.fechaRadicacionLegal as string) ?? (payload.fechaRadicacionLegal as string) ?? new Date().toISOString();
      const fechaRad = formatearFechaHoraPeru(fechaRadRaw);
      const enlaceAccion = resolverEnlaceAccionRadicacion(payload, cuerpo, codigoCut);
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Trámite Registrado Formalmente</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que su solicitud ha sido formalmente radicada ante el IESTP «Suiza». Se ha generado el expediente institucional con los siguientes datos:</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Código Único de Trámite (CUT):</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Fecha y Hora Legal de Radicación:</strong> ${fechaRad}</li>
            <li><strong>Folios Registrados:</strong> ${folios}</li>
          </ul>
        </div>
        <p>Puede consultar el estado de su trámite en todo momento desde la plataforma institucional.</p>
        `,
        enlaceAccion,
      );
      return { subject, html };
    }

    case 'orden_pago_generada': {
      const subject = `[SIGD] Orden de Pago Generada — Plazo de 15 Días Hábiles — CUT: ${codigoCut}`;
      const fechaRadRaw = (cuerpo.fechaRadicacionLegal as string) ?? (payload.fechaRadicacionLegal as string) ?? new Date().toISOString();
      const fechaRad = formatearFechaHoraPeru(fechaRadRaw);
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Orden de Pago TUPA Emitida</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Se ha generado la orden de pago por concepto de tasa TUPA para su expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Fecha de Radicación:</strong> ${fechaRad}</li>
            <li><strong>Plazo Legal para Pago (LPAG Art. 143):</strong> 15 días hábiles.</li>
          </ul>
        </div>
        <div style="background-color: #eff6ff; border-left: 4px solid #3b82f6; padding: 12px 16px; margin: 16px 0; border-radius: 4px; color: #1e40af;">
          <strong>Habilitación Inmediata:</strong> Al confirmar su pago en Tesorería dentro del plazo, su expediente se habilitará <strong>inmediatamente</strong> para la calificación formal en Mesa de Partes sin esperar a que transcurran los 15 días.
        </div>
        `,
        { texto: 'Consultar Estado y Pago', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'pago_confirmado': {
      const subject = `[SIGD] Pago Verificado — Expediente Habilitado para Mesa de Partes — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #15803d; margin-top: 0; font-size: 20px;">Pago Verificado Satisfactoriamente</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>La Unidad de Tesorería ha verificado el abono de la tasa correspondiente a su expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #166534;">
          <strong>Habilitación Inmediata Concedida:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px;">El expediente ha sido derivado a la bandeja de calificación formal de la Mesa de Partes para la verificación de sus requisitos TUPA.</p>
        </div>
        `,
        { texto: 'Ver Trámite Habilitado', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'recordatorio_pago_pendiente':
    case 'orden_pago_recordatorio': {
      const diasHabiles = cuerpo.diasHabilesRestantes ?? payload.diasHabilesRestantes ?? 'pocos';
      const fechaVencimiento = cuerpo.fechaVencimiento ?? payload.fechaVencimiento ?? 'según plazo legal';
      const subject = `[SIGD] Recordatorio: Pago Pendiente de Tasa TUPA — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #b45309; margin-top: 0; font-size: 20px;">Recordatorio de Pago de Tasa TUPA</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le recordamos que se encuentra pendiente el pago de la tasa correspondiente a su expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #fffbeb; border-left: 4px solid #f59e0b; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #92400e;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Días Hábiles Restantes:</strong> ${diasHabiles} días hábiles (Corte legal 16:30 hrs).</li>
            <li><strong>Fecha Límite Estimada:</strong> ${fechaVencimiento}</li>
          </ul>
        </div>
        <p style="font-size: 13px; color: #475569;">Conforme al Art. 143 del TUO de la Ley N° 27444, de no acreditarse el pago dentro del plazo de 15 días hábiles computados con corte a las 16:30 hrs, el expediente será archivado automáticamente.</p>
        `,
        { texto: 'Consultar Estado y Pago', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'expediente_habilitado_recepcion': {
      const subject = `[SIGD] Trámite Habilitado para Mesa de Partes — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Expediente Listo para Calificación</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Su expediente CUT <strong>${codigoCut}</strong> se encuentra formalmente habilitado en la Mesa de Partes para el inicio de su calificación administrativa.</p>
        `,
        { texto: 'Consultar Estado', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'calificacion_iniciada': {
      const subject = `[SIGD] Calificación Documental Iniciada — Mesa de Partes — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Calificación de Requisitos Iniciada</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que la Mesa de Partes del IESTP «Suiza» ha iniciado la calificación formal de los requisitos documentales presentados en su expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <p style="margin: 0; font-size: 14px; line-height: 1.6;">El personal encargado se encuentra verificando los requisitos de admisibilidad conforme al TUPA institucional.</p>
        </div>
        `,
        { texto: 'Consultar Estado', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'conformidad_documental': {
      const subject = `[SIGD] Conformidad Documental Aprobada — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #15803d; margin-top: 0; font-size: 20px;">Conformidad de Requisitos TUPA Aprobada</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>La Mesa de Partes ha calificado y otorgado la <strong>conformidad documental</strong> a los requisitos presentados para el expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #166534;">
          <p style="margin: 0; font-size: 14px;">El trámite queda formalmente admitido y expedito para su derivación a la unidad orgánica correspondiente.</p>
        </div>
        `,
        { texto: 'Consultar Expediente', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'recepcion_destino': {
      const subject = `[SIGD] Expediente Recepcionado en Área Competente — CUT: ${codigoCut}`;
      const destino = (cuerpo.areaDestino as string) ?? (payload.area_destino as string) ?? 'Área de Destino';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Expediente Recepcionado por ${destino}</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le comunicamos que su expediente CUT <strong>${codigoCut}</strong> ha sido formalmente recepcionado por la unidad competente (<strong>${destino}</strong>) para la emisión del pronunciamiento técnico correspondiente.</p>
        `,
        { texto: 'Seguimiento de Trámite', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    case 'evaluacion_iniciada': {
      const subject = `[SIGD] Evaluación Técnica en Curso — CUT: ${codigoCut}`;
      const destino = (cuerpo.areaDestino as string) ?? (payload.area_destino as string) ?? 'Unidad Competente';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Evaluación Técnica en Curso</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que la unidad orgánica encargada (<strong>${destino}</strong>) ha iniciado formalmente la evaluación sustantiva y técnica de su expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #eff6ff; border-left: 4px solid #3b82f6; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #1e40af;">
          <p style="margin: 0; font-size: 14px;">El procedimiento se desarrolla dentro de los plazos reglamentarios previstos en la normativa institucional vigente.</p>
        </div>
        `,
        { texto: 'Ver Estado del Trámite', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    case 'evaluacion_concluida': {
      const subject = `[SIGD] Evaluación Técnica Concluida — Favorable — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #15803d; margin-top: 0; font-size: 20px;">Evaluación Técnica Concluida</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>La unidad orgánica encargada ha concluido favorablemente la evaluación técnica de su solicitud con CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <p style="margin: 0; font-size: 14px; line-height: 1.6;">El expediente pasa al Despacho de Dirección General para la expedición y suscripción del acto administrativo oficial.</p>
        </div>
        `,
        { texto: 'Ver Estado del Trámite', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    case 'ExpedienteEvaluadorAsignado':
    case 'expediente_asignado':
    case 'expediente_reasignado':
    case 'ExpedienteEvaluadorReasignado':
    case 'ExpedienteResponsableReasignado': {
      const esFuncionario = Boolean(payload.esNotificacionInternaFuncionario);
      if (esFuncionario) {
        const subject = `[SIGD] Asignación de Expediente para Atención — CUT: ${codigoCut}`;
        const html = envolverPlantillaInstitucional(
          subject,
          `
          <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Expediente Asignado a su Bandeja Institucional</h2>
          <p>Estimado(a) servidor(a) institucional <strong>${titularNombre}</strong>,</p>
          <p>Se le ha asignado la responsabilidad de atención y evaluación técnica del expediente CUT <strong>${codigoCut}</strong>.</p>
          <div style="background-color: #eff6ff; border-left: 4px solid #3b82f6; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #1e40af;">
            <p style="margin: 0; font-size: 14px;">Por favor, ingrese a su bandeja de gestión documental para calificar y emitir el pronunciamiento técnico correspondiente dentro del plazo legal.</p>
          </div>
          `,
          { texto: 'Gestionar en Bandeja Institucional', url: `${obtenerFrontendUrl()}/bandeja/expedientes` },
        );
        return { subject, html };
      }

      // Notificación al ciudadano (protección de privacidad interna: sin datos personales del funcionario o notas internas)
      const subject = `[SIGD] Actualización de Trámite — Continuación de Atención — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Actualización de su Expediente</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que su expediente CUT <strong>${codigoCut}</strong> ha sido reasignado para continuar con su debida atención y evaluación institucional en la unidad correspondiente.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <p style="margin: 0; font-size: 14px; line-height: 1.6;">Su trámite continúa dentro de los plazos reglamentarios previstos en el TUPA institucional. No requiere realizar ninguna acción adicional en este momento.</p>
        </div>
        `,
        { texto: 'Consultar Estado del Trámite', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    case 'expediente_archivado_falta_pago': {
      const subject = `[SIGD] Trámite Archivado por Falta de Pago — Plazo Vencido — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #b91c1c; margin-top: 0; font-size: 20px;">Trámite Archivado por Falta de Pago</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le notificamos formalmente que su expediente CUT <strong>${codigoCut}</strong> ha sido <strong>ARCHIVADO</strong> por causal de falta de pago, al haber transcurrido el plazo perentorio de 15 días hábiles previsto en el Art. 143 del TUO de la Ley N° 27444 sin haberse acreditado el pago de la tasa TUPA.</p>
        <div style="background-color: #fee2e2; border-left: 4px solid #ef4444; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #991b1b;">
          <strong>Efectos del Cierre:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px; line-height: 1.5;">La orden de pago ha caducado y las actuaciones han sido archivadas. Su CUT y documentos originales se preservan en custodia institucional con fines probatorios.</p>
        </div>
        <p>Si aún desea gestionar el procedimiento, puede radicar una nueva solicitud en cualquier momento.</p>
        `,
        { texto: 'Consultar Constancia de Archivo', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    case 'ExpedienteArchivado':
    case 'expediente_archivado':
    case 'expediente_cerrado': {
      const subject = `[SIGD] Trámite Concluido y Transferido a Archivo Central — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Trámite Concluido y Custodiado en Archivo Central</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que el expediente CUT <strong>${codigoCut}</strong> ha completado la totalidad de sus etapas procedimentales y normativas.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Ubicación Custodia:</strong> Archivo Central — IESTP «Suiza»</li>
            <li><strong>Estado Final:</strong> CONCLUIDO / CUSTODIADO DEFINITIVO</li>
          </ul>
        </div>
        <p>Sus resoluciones y constancias permanecen accesibles en su Casilla Electrónica institucional.</p>
        `,
        { texto: 'Ver Constancia en Casilla', url: `${obtenerFrontendUrl()}/casilla/inbox` },
      );
      return { subject, html };
    }

    case 'ExpedienteRechazado': {
      const subject = `[SIGD] Trámite Concluido — Rechazo Administrativo — CUT: ${codigoCut}`;
      const motivo = (cuerpo.motivo as string) ?? (payload.motivo as string) ?? 'No cumple con las condiciones administrativas requeridas.';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #b91c1c; margin-top: 0; font-size: 20px;">Trámite Rechazado Administrativamente</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que su expediente CUT <strong>${codigoCut}</strong> ha concluido con pronunciamiento de rechazo administrativo emitido por la Mesa de Partes.</p>
        <div style="background-color: #fee2e2; border-left: 4px solid #ef4444; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #991b1b;">
          <strong>Motivo del Rechazo:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px; line-height: 1.5;">${motivo}</p>
        </div>
        <p>Los actuados y la motivación legal se encuentran depositados en su Casilla Electrónica institucional.</p>
        `,
        { texto: 'Consultar Expediente', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    case 'tesoreria_notificacion': {
      const refOrden = (payload.referencia_orden as string) ?? codigoCut;
      const asuntoNotif = (payload.asunto as string) ?? 'Actualización de Orden Financiera';
      const subject = `[SIGD] Actualización de Tesorería — ${refOrden}`;
      const accion = (cuerpo.accion as string) ?? 'Gestión de Tesorería';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Actualización de Tesorería</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>La Unidad de Tesorería ha registrado una actualización respecto a su trámite:</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Referencia Financiera:</strong> ${refOrden}</li>
            <li><strong>Detalle:</strong> ${asuntoNotif}</li>
            <li><strong>Operación:</strong> ${accion}</li>
          </ul>
        </div>
        <p>Para ver el estado de su orden o gestionar pagos y devoluciones, ingrese a la plataforma institucional.</p>
        `,
        { texto: 'Ver Detalle en SIGD RENATO', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'ExpedienteDerivado': {
      const subject = `[SIGD] Trámite Derivado — CUT: ${codigoCut}`;
      const motivo = (cuerpo.motivo as string) ?? 'Pase por competencia funcional';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Trámite Derivado</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le comunicamos que su expediente con CUT <strong>${codigoCut}</strong> ha sido derivado internamente a la unidad competente para continuar con su atención institucional.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Motivo / Proveído:</strong> ${motivo}</li>
          </ul>
        </div>
        <p>El flujo procesal continúa según los plazos establecidos en el TUPA institucional.</p>
        `,
        { texto: 'Ver Historial de Derivación', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'expediente_observado':
    case 'ExpedienteObservadoDocente': {
      const subject = `[SIGD] Observación Formulada — Plazo de Subsanación — CUT: ${codigoCut}`;
      const motivo = (cuerpo.contenido as string) ?? (cuerpo.motivo as string) ?? (payload.asunto as string) ?? 'Requisitos documentales o técnicos pendientes de subsanación.';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #b91c1c; margin-top: 0; font-size: 20px;">Observación Formulada en su Expediente</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Durante la evaluación técnica de su expediente CUT <strong>${codigoCut}</strong>, el evaluador asignado ha emitido una observación técnica que requiere su subsanación:</p>
        <div style="background-color: #fee2e2; border-left: 4px solid #ef4444; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #991b1b;">
          <strong>Detalle de la Observación:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px; line-height: 1.5;">${motivo}</p>
        </div>
        <p><strong>Plazo legal de subsanación:</strong> Dispone de un plazo perentorio de <strong>cinco (5) días hábiles</strong> para adjuntar la subsanación correspondiente en la plataforma.</p>
        `,
        { texto: 'Subsanar Expediente Ahora', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'solicitud_subsanacion':
    case 'subsanacion_requerida': {
      const subject = `[SIGD] Requerimiento Formal de Subsanación — Plazo 5 Días — CUT: ${codigoCut}`;
      const detalleObs = (cuerpo.contenido as string) ?? (cuerpo.motivo as string) ?? (payload.asunto as string) ?? 'Se requiere subsanar requisitos documentales u observaciones técnicas.';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #b91c1c; margin-top: 0; font-size: 20px;">Requerimiento Formal de Subsanación</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Se ha emitido un requerimiento formal de subsanación documental para su expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #fee2e2; border-left: 4px solid #ef4444; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #991b1b;">
          <strong>Detalle de los Requisitos Observados:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px; line-height: 1.5;">${detalleObs}</p>
        </div>
        <p>Dispone de un plazo perentorio de <strong>cinco (5) días hábiles</strong> para registrar su subsanación a través de la plataforma institucional.</p>
        `,
        { texto: 'Subsanar Expediente', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'TramiteSubsanado':
    case 'TramiteSubsanadoEstudiante': {
      const subject = `[SIGD] Constancia de Subsanación Recibida — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Subsanación Registrada con Éxito</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Confirmamos que su documentación de subsanación para el expediente CUT <strong>${codigoCut}</strong> ha sido recibida satisfactoriamente por el sistema.</p>
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #166534;">
          <strong>Estado Procesal:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px;">El expediente reanuda su evaluación técnica por el área y evaluador competente.</p>
        </div>
        `,
        { texto: 'Ver Expediente Subsanado', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'vinculacion_cuenta_aprobada': {
      const subject = `[SIGD] Vinculación de Expediente APROBADA — CUT: ${codigoCut}`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #15803d; margin-top: 0; font-size: 20px;">Solicitud de Vinculación Aprobada</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Su solicitud para vincular el expediente CUT <strong>${codigoCut}</strong> a su cuenta ciudadana ha sido <strong>APROBADA</strong> por la Mesa de Partes.</p>
        <div style="background-color: #f0fdf4; border-left: 4px solid #22c55e; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #166534;">
          <p style="margin: 0; font-size: 14px;">A partir de este momento, podrá visualizar el expediente, recibir notificaciones y gestionar actuaciones desde su sección «Mis Expedientes».</p>
        </div>
        `,
        { texto: 'Ir a Mis Expedientes', url: `${obtenerFrontendUrl()}/mis-expedientes` },
      );
      return { subject, html };
    }

    case 'vinculacion_cuenta_rechazada': {
      const subject = `[SIGD] Solicitud de Vinculación RECHAZADA — CUT: ${codigoCut}`;
      const motivo = (payload.motivo as string) ?? 'No se acreditó la titularidad documental requerida.';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #b91c1c; margin-top: 0; font-size: 20px;">Solicitud de Vinculación Rechazada</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le comunicamos que su solicitud para vincular el expediente CUT <strong>${codigoCut}</strong> ha sido <strong>RECHAZADA</strong> por la Mesa de Partes.</p>
        <div style="background-color: #fee2e2; border-left: 4px solid #ef4444; padding: 14px 18px; margin: 18px 0; border-radius: 4px; color: #991b1b;">
          <strong>Motivo del Rechazo:</strong><br>
          <p style="margin: 6px 0 0 0; font-size: 14px; line-height: 1.5;">${motivo}</p>
        </div>
        <p>Si considera que se trata de un error o dispone de documentación adicional, puede presentar una nueva solicitud con sustento.</p>
        `,
        { texto: 'Consultar Trámites', url: enlaceConsultaPublicaCut },
      );
      return { subject, html };
    }

    case 'certificado_emitido': {
      const esFisicoDigitalizado =
        payload.modalidad_documento === 'FISICO_DIGITALIZADO' ||
        payload.tipo_acto === 'certificado_fisico_digitalizado';
      const esIngles =
        payload.codigo_procedimiento === 'SUZ26-006' ||
        /ingl[eé]s|idioma/i.test(String(payload.asunto ?? payload.referencia_certificado_fisico ?? payload.observacion_entrega ?? ''));
      const numCertificado =
        (payload.referencia_certificado_fisico as string) ??
        (payload.numero_certificado as string) ??
        (payload.numero_documento as string) ??
        (esIngles ? 'Certificado de Idioma Inglés' : 'Certificado de Estudios Superiores');
      const cvdCert = (payload.cvd as string) ?? '';
      const sha256Cert =
        (payload.sha256_archivo as string) ??
        (payload.sha256_firmado as string) ??
        '';
      const esEstudios =
        !esIngles &&
        (esFisicoDigitalizado ||
          (typeof payload.s3_key === 'string' && payload.s3_key.startsWith('certificados-estudios/')));
      const nombreDocDig = esIngles
        ? 'Certificado de Idioma Inglés'
        : 'Certificado de Estudios Superiores';
      const tituloCert = esFisicoDigitalizado
        ? `${nombreDocDig} Digitalizado Disponible`
        : esEstudios
          ? 'Certificado Oficial de Estudios Superiores Emitido'
          : 'Certificado Oficial Emitido';
      const subject = `[SIGD] ${tituloCert} (${numCertificado}) — CUT: ${codigoCut}`;
      const parrafoEntrega = esFisicoDigitalizado
        ? `<p>Le informamos que su trámite ha sido atendido por Secretaría Académica y adjuntamos la <strong>copia digitalizada del ${nombreDocDig} físico</strong> emitido por el IESTP «Suiza» (las firmas manuscritas y sellos obran en el documento físico original).</p>`
        : `<p>Le informamos que su trámite ha sido atendido y el documento definitivo ha sido suscrito con <strong>firma digital PAdES</strong>. Adjuntamos el archivo PDF oficial firmado a este correo electrónico para su descarga directa.</p>`;
      const labelSha = esFisicoDigitalizado ? 'Huella SHA-256 (PDF Digitalizado):' : 'Huella SHA-256 (PDF Firmado):';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">${tituloCert}</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        ${parrafoEntrega}
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>${esFisicoDigitalizado ? 'Referencia del Certificado Físico:' : 'Número de Certificado:'}</strong> <span style="font-weight: 700;">${numCertificado}</span></li>
            ${cvdCert ? `<li><strong>Código de Verificación de Custodia (CVD):</strong> <span style="font-family: monospace; font-weight: 700;">${cvdCert}</span></li>` : ''}
            ${sha256Cert ? `<li><strong>${labelSha}</strong> <span style="font-family: monospace; font-size: 12px;">${sha256Cert}</span></li>` : ''}
          </ul>
        </div>
        <p>También puede consultar nuevamente el resultado de su trámite y descargar su certificado en el portal ciudadano del SIGD IESTP «Suiza» utilizando su número <strong>CUT (${codigoCut})</strong>${cvdCert ? `, así como verificar su integridad en custodia en el <strong>Validador CVD</strong> con el código <strong>${cvdCert}</strong>` : ''}.</p>
        `,
        { texto: 'Consultar y Descargar Certificado', url: `${obtenerFrontendUrl()}/consulta/${encodeURIComponent(codigoCut)}#seguimiento` },
      );
      return { subject, html };
    }

    case 'resolucion_emitida':
    case 'expediente_resuelto': {
      const subject = `[SIGD] Resolución Emitida Disponible en Casilla — CUT: ${codigoCut}`;
      const numResolucion = (payload.numero_resolucion as string) ?? (payload.numero_documento as string) ?? 'Resolución Directoral';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Resolución Oficial Emitida</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que la autoridad institucional ha emitido y suscrito digitalmente el acto administrativo resolutivo que concluye su trámite:</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Acto Administrativo:</strong> ${numResolucion}</li>
          </ul>
        </div>
        <p>El documento oficial con firma digital verificable y Código de Verificación Digital (CVD) se encuentra formalmente depositado en su <strong>Casilla Electrónica</strong> institucional.</p>
        `,
        { texto: 'Ingresar a Casilla Electrónica', url: `${obtenerFrontendUrl()}/casilla/inbox` },
      );
      return { subject, html };
    }

    case 'cuenta_activada': {
      const subject = `[SIGD] Bienvenido a SIGD RENATO — Casilla Electrónica Activada`;
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #15803d; margin-top: 0; font-size: 20px;">¡Bienvenido(a) al SIGD RENATO!</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Su cuenta de usuario y su <strong>Casilla Electrónica institucional</strong> en el IESTP «Suiza» han sido activadas exitosamente.</p>
        <p>Desde su cuenta podrá gestionar trámites académicos y administrativos, radicar solicitudes virtuales 24x7 y recibir notificaciones formales con plena validez legal.</p>
        `,
        { texto: 'Ingresar a su Casilla', url: `${obtenerFrontendUrl()}/casilla/inbox` },
      );
      return { subject, html };
    }

    case 'verificacion_correo_solicitada': {
      const subject = `[SIGD] Verificación de Dirección de Correo Electrónico`;
      let token = '';
      if (payload.tokenCifrado) {
        token = descifrarTokenPayload(payload.tokenCifrado);
      } else if (typeof payload.token === 'string') {
        token = payload.token;
      }
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Verificación de Correo Electrónico</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Hemos recibido una solicitud de verificación para su dirección de correo institucional en el SIGD RENATO.</p>
        ${token ? `<p>Su código de verificación es: <strong style="font-size: 18px; color: #1e3a8a; letter-spacing: 2px;">${token}</strong></p>` : ''}
        <p>Si usted no realizó esta solicitud, puede desestimar este mensaje.</p>
        `,
        { texto: 'Completar Verificación', url: `${obtenerFrontendUrl()}/login` },
      );
      return { subject, html };
    }

    case 'casilla_notificacion': {
      const subject = `[SIGD] Notificación Formal de Acto Administrativo en Casilla — CUT: ${codigoCut}`;
      const asuntoDoc = (payload.asunto as string) ?? (cuerpo.asunto as string) ?? 'Acto Administrativo Depositado';
      const numDoc = (payload.numero_documento as string) ?? (cuerpo.numero_documento as string) ?? 'Documento Oficial';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Notificación de Acto Administrativo en Casilla Electrónica</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Se le notifica que se ha depositado un acto administrativo formal en su <strong>Casilla Electrónica institucional</strong> correspondiente al expediente CUT <strong>${codigoCut}</strong>.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Documento Notificado:</strong> ${numDoc}</li>
            <li><strong>Asunto / Contenido:</strong> ${asuntoDoc}</li>
          </ul>
        </div>
        <p>De conformidad con la Ley N° 27444, el cómputo de plazos procesales inicia formalmente con el depósito de este acto en su Casilla Electrónica.</p>
        `,
        { texto: 'Ingresar a Casilla Electrónica', url: `${obtenerFrontendUrl()}/casilla/inbox` },
      );
      return { subject, html };
    }

    case 'ExpedienteEnviadoAFirma':
    case 'expediente_en_firma': {
      const subject = `[SIGD] Expediente Elevado a Dirección General para Firma Digital — CUT: ${codigoCut}`;
      const tipoActo = (cuerpo.tipo_acto as string) ?? (payload.tipo_acto as string) ?? 'Acto Resolutivo';
      const numBorrador = (cuerpo.numero_borrador as string) ?? (payload.numero_borrador as string) ?? 'En despacho';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Expediente Elevado a Despacho de Dirección</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>Le informamos que la evaluación técnica de su expediente CUT <strong>${codigoCut}</strong> ha culminado con proyecto favorable, y ha sido elevado formalmente al Despacho de la Dirección General para la suscripción digital del acto administrativo correspondiente.</p>
        <div style="background-color: #f1f5f9; padding: 14px 18px; border-radius: 6px; margin: 18px 0;">
          <ul style="margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.8;">
            <li><strong>Expediente CUT:</strong> <span style="color: #1e3a8a; font-weight: 700;">${codigoCut}</span></li>
            <li><strong>Trámite:</strong> ${tipoActo} (${numBorrador})</li>
            <li><strong>Etapa Actual:</strong> EN DESPACHO / SUSCRIPCIÓN DIGITAL</li>
          </ul>
        </div>
        <p>Una vez suscrito digitalmente, el documento oficial con su Código de Verificación Digital (CVD) será notificado a su Casilla Electrónica.</p>
        `,
        { texto: 'Consultar Estado del Trámite', url: `${obtenerFrontendUrl()}/tramites/consulta-publica/${codigoCut}` },
      );
      return { subject, html };
    }

    default: {
      const subject = `[SIGD] Actualización de Trámite — CUT: ${codigoCut}`;
      const asuntoNotif = (payload.asunto as string) ?? 'Tiene una nueva notificación en su casilla institucional.';
      const html = envolverPlantillaInstitucional(
        subject,
        `
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px;">Actualización Institucional</h2>
        <p>Estimado(a) <strong>${titularNombre}</strong>,</p>
        <p>${asuntoNotif}</p>
        <p>Consulte los detalles en su Casilla Electrónica o en la sección «Mis Expedientes».</p>
        `,
        { texto: 'Acceder a SIGD RENATO', url: `${obtenerFrontendUrl()}/casilla/inbox` },
      );
      return { subject, html };
    }
  }
}

export class DestinoEmail implements DestinoNotificacion {
  readonly nombre = 'email';
  constructor(private readonly pool: Pool, private readonly emailService: EmailService) {}

  async despachar(evento: EventoPendiente): Promise<void> {
    // 1. Prohibición estricta: eventos operativos internos NUNCA se notifican al ciudadano
    if (EVENTOS_INTERNOS_PROHIBIDOS.has(evento.tipo_evento)) {
      return;
    }

    // 2. Filtrar únicamente eventos institucionales destinados a correo
    if (!EVENTOS_EMAIL.has(evento.tipo_evento)) {
      return;
    }

    const payload = (evento.payload ?? {}) as Record<string, unknown>;
    const cuerpo = (payload.cuerpo ?? payload.datos_especificos ?? {}) as Record<string, unknown>;
    const identidad = (payload.identidad ?? {}) as Record<string, unknown>;

    // Protección anti-duplicados FASE 2: si el correo con PDF adjunto (FUT o Cargo de Recepción)
    // ya es gobernado por el canal transaccional/idempotente de sigd_tra.notificacion_correo_evento,
    // no reenviar un segundo correo genérico sin adjunto desde el Outbox Worker.
    if (
      payload.notificadoPorCanalFut === true ||
      cuerpo.notificadoPorCanalFut === true ||
      payload.notificadoPorCanalCargo === true ||
      cuerpo.notificadoPorCanalCargo === true
    ) {
      return;
    }

    let usuarioId = typeof payload.usuario_id === 'string' ? payload.usuario_id :
                    (typeof payload.idUsuario === 'string' ? payload.idUsuario : null);
    let expedienteId = typeof payload.expediente_id === 'string' ? payload.expediente_id :
                      (typeof identidad.expediente_id === 'string' ? identidad.expediente_id : null);
    let cut = typeof payload.cut === 'string' ? payload.cut :
              (typeof identidad.cut === 'string' ? identidad.cut :
              (typeof payload.numero_documento === 'string' ? payload.numero_documento : null));

    // Si se tiene CUT pero no expediente_id, resolver expediente_id desde la base de datos
    if (!expedienteId && cut) {
      const qProm = this.pool.query<{ expediente_id: string; solicitante_id: string }>(
        `SELECT expediente_id, solicitante_id FROM sigd_doc.expediente WHERE codigo_expediente = $1 LIMIT 1`,
        [cut],
      );
      const expRes = qProm && typeof qProm.catch === 'function' ? await qProm.catch(() => ({ rows: [] })) : { rows: [] };
      if (expRes.rows[0]) {
        expedienteId = expRes.rows[0].expediente_id;
      }
    }

    // Protección incondicional de corte temporal: impide enviar correos de eventos históricos previos
    const fechaCorteEnv = process.env.OUTBOX_FECHA_CORTE ? new Date(process.env.OUTBOX_FECHA_CORTE) : null;
    if (fechaCorteEnv && evento.creado_en) {
      const fechaEvento = new Date(evento.creado_en);
      if (fechaEvento.getTime() < fechaCorteEnv.getTime()) {
        console.log(`[DestinoEmail] Omitiendo despacho de correo para evento histórico ${evento.id_evento} previo al corte (${fechaEvento.toISOString()} < ${fechaCorteEnv.toISOString()})`);
        await this.registrarOmisionCorreo(
          evento,
          expedienteId,
          cut,
          null,
          `Evento histórico omitido por punto de corte temporal (${fechaEvento.toISOString()} < ${fechaCorteEnv.toISOString()})`,
        );
        return;
      }
    }

    const RFC5322_EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

    // 3.0 Tratamiento de Asignación Inicial de Funcionario Responsable / Evaluador
    if (
      evento.tipo_evento === 'ExpedienteEvaluadorAsignado' ||
      evento.tipo_evento === 'expediente_asignado'
    ) {
      const contexto = (payload.contexto ?? {}) as Record<string, unknown>;
      const funcionarioId =
        (typeof contexto.id_usuario_docente === 'string' && contexto.id_usuario_docente) ||
        (typeof contexto.nuevo_evaluador_id === 'string' && contexto.nuevo_evaluador_id) ||
        (typeof payload.id_usuario_docente === 'string' && payload.id_usuario_docente) ||
        (typeof payload.nuevo_responsable_id === 'string' && payload.nuevo_responsable_id) ||
        (typeof payload.responsable_id === 'string' && payload.responsable_id) ||
        (typeof payload.evaluador_id === 'string' && payload.evaluador_id) ||
        (typeof cuerpo.id_usuario_docente === 'string' && cuerpo.id_usuario_docente) ||
        (typeof cuerpo.nuevo_responsable_id === 'string' && cuerpo.nuevo_responsable_id) ||
        usuarioId;

      let correoFuncionario =
        (typeof payload.correo_responsable === 'string' && payload.correo_responsable) ||
        (typeof payload.correoEvaluador === 'string' && payload.correoEvaluador) ||
        (typeof cuerpo.correo_responsable === 'string' && cuerpo.correo_responsable) ||
        null;
      let nombreFuncionario = (typeof payload.nombre_responsable === 'string' && payload.nombre_responsable) || 'Servidor(a) Institucional';

      if (!correoFuncionario && funcionarioId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(funcionarioId)) {
        const funcionarioRes = await this.pool.query<{ correo: string; titular_nombre: string }>(
          `SELECT cu.correo,
                  COALESCE(pn.nombre_completo, CONCAT(pn.nombres, ' ', pn.apellidos), 'Servidor Institucional') AS titular_nombre
             FROM sigd_auth.cuenta_usuario cu
             LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
            WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE LIMIT 1`,
          [funcionarioId],
        ).catch(() => ({ rows: [] }));

        if (funcionarioRes.rows[0]?.correo) {
          correoFuncionario = funcionarioRes.rows[0].correo;
          nombreFuncionario = funcionarioRes.rows[0].titular_nombre;
        }
      }

      if (correoFuncionario && RFC5322_EMAIL_REGEX.test(correoFuncionario.trim())) {
        const plantillaFuncionario = generarPlantillaNotificacionEmail(
          evento.tipo_evento,
          { ...payload, esNotificacionInternaFuncionario: true },
          nombreFuncionario,
          cut,
        );
        const resFuncionario = await this.emailService.enviar(
          {
            to: correoFuncionario.trim(),
            subject: plantillaFuncionario.subject,
            html: plantillaFuncionario.html,
          },
          `${evento.id_evento}-asignacion`,
        );
        await this.registrarBitacoraDespachoSmtp(evento, correoFuncionario.trim(), resFuncionario, cut);
      } else {
        await this.registrarOmisionCorreo(
          evento,
          expedienteId,
          cut,
          correoFuncionario,
          'Funcionario asignado no cuenta con dirección de correo electrónico institucional válida',
        );
      }
      return;
    }

    let destinatarioCorreo: string | null = null;
    let titularNombre = 'Ciudadano';

    // 3. Resolución del destinatario: Ciudadano Registrado vs Ciudadano Externo sin Cuenta
    // 3.A. Ciudadano con cuenta registrada activa
    if (usuarioId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(usuarioId)) {
      const userRes = await this.pool.query<{
        id_usuario: string;
        correo: string;
        titular_nombre: string;
        activo: boolean;
        id_persona: string | null;
      }>(
        `SELECT cu.id_usuario,
                cu.id_persona,
                COALESCE(ca.correo, cu.correo) AS correo,
                COALESCE(pn.nombre_completo, pj.razon_social, 'Ciudadano') AS titular_nombre,
                cu.activo
           FROM sigd_auth.cuenta_usuario cu
           LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
           LEFT JOIN LATERAL (
             SELECT correo FROM sigd_auth.correos_adicionales
              WHERE id_usuario = cu.id_usuario AND verificado = TRUE
              ORDER BY preferido DESC, creado_en ASC
              LIMIT 1
           ) ca ON TRUE
          WHERE cu.id_usuario = $1::uuid`,
        [usuarioId],
      );

      const userRow = userRes.rows[0];
      if (userRow && userRow.activo) {
        // Si el evento está ligado a un expediente, comprobar titularidad legítima
        if (expedienteId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expedienteId)) {
          const titularCheck = await this.pool.query<{ es_titular: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM sigd_doc.expediente e
                WHERE e.expediente_id = $1::uuid
                  AND (
                    e.solicitante_id = $2::uuid
                    OR EXISTS (
                      SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
                       WHERE vec.expediente_id = e.expediente_id
                         AND vec.id_usuario = $3::uuid
                         AND vec.estado = 'APROBADA'
                    )
                  )
             ) AS es_titular`,
            [expedienteId, userRow.id_persona, usuarioId],
          );

          if (!titularCheck.rows[0]?.es_titular) {
            throw new Error(`El destinatario ${usuarioId} no es titular legítimo del expediente ${expedienteId}.`);
          }
        }

        destinatarioCorreo = userRow.correo;
        titularNombre = userRow.titular_nombre;
      }
    }

    // 3.B. Resolución por titularidad del expediente (si no se resolvió por usuario_id directo)
    if (!destinatarioCorreo && expedienteId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expedienteId)) {
      const titularExpRes = await this.pool.query<{
        id_usuario: string;
        correo: string;
        titular_nombre: string;
        cut: string;
      }>(
        `SELECT cu.id_usuario,
                COALESCE(ca.correo, cu.correo) AS correo,
                COALESCE(pn.nombre_completo, pj.razon_social, 'Ciudadano') AS titular_nombre,
                e.codigo_expediente AS cut
           FROM sigd_doc.expediente e
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id AND cu.activo = TRUE
           LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
           LEFT JOIN LATERAL (
             SELECT correo FROM sigd_auth.correos_adicionales
              WHERE id_usuario = cu.id_usuario AND verificado = TRUE
              ORDER BY preferido DESC, creado_en ASC
              LIMIT 1
           ) ca ON TRUE
          WHERE e.expediente_id = $1::uuid
          UNION
         SELECT cu.id_usuario,
                COALESCE(ca.correo, cu.correo) AS correo,
                COALESCE(pn.nombre_completo, pj.razon_social, 'Ciudadano') AS titular_nombre,
                e.codigo_expediente AS cut
           FROM sigd_doc.expediente e
           JOIN sigd_tra.vinculacion_expediente_cuenta vec ON vec.expediente_id = e.expediente_id AND vec.estado = 'APROBADA'
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = vec.id_usuario AND cu.activo = TRUE
           LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
           LEFT JOIN LATERAL (
             SELECT correo FROM sigd_auth.correos_adicionales
              WHERE id_usuario = cu.id_usuario AND verificado = TRUE
              ORDER BY preferido DESC, creado_en ASC
              LIMIT 1
           ) ca ON TRUE
          WHERE e.expediente_id = $1::uuid`,
        [expedienteId],
      );

      const titularValido = titularExpRes.rows.find((r) => Boolean(r.correo));
      if (titularValido) {
        destinatarioCorreo = titularValido.correo;
        titularNombre = titularValido.titular_nombre;
        cut = cut ?? titularValido.cut;
      } else {
        // Fallback 1: Administrados externos sin cuenta (Mesa de Partes Virtual / radicacion_publica por expediente_id o CUT)
        const radRes = await this.pool.query<{
          correo: string | null;
          titular_nombre: string | null;
        }>(
          `SELECT datos_declarados->>'correo' AS correo,
                  COALESCE(
                    NULLIF(TRIM(CONCAT(datos_declarados->>'nombres', ' ', datos_declarados->>'apellidos')), ''),
                    NULLIF(datos_declarados->>'razonSocial', ''),
                    'Ciudadano'
                  ) AS titular_nombre
             FROM sigd_tra.radicacion_publica
            WHERE ($1::uuid IS NOT NULL AND expediente_id = $1::uuid)
               OR ($2::text IS NOT NULL AND respuesta->>'cut' = $2)
            LIMIT 1`,
          [expedienteId, cut],
        ).catch(() => ({ rows: [] }));

        if (radRes.rows[0]?.correo) {
          destinatarioCorreo = radRes.rows[0].correo;
          titularNombre = radRes.rows[0].titular_nombre || 'Ciudadano';
        } else {
          // Fallback 2: Consultar persona_natural o jurídica directamente
          const personaRes = await this.pool.query<{
            correo: string | null;
            titular_nombre: string;
            cut: string;
          }>(
            `SELECT pn.correo,
                    COALESCE(pn.nombre_completo, CONCAT(pn.nombres, ' ', pn.apellidos), pj.razon_social, 'Ciudadano') AS titular_nombre,
                    e.codigo_expediente AS cut
               FROM sigd_doc.expediente e
               LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
               LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
              WHERE e.expediente_id = $1::uuid
              LIMIT 1`,
            [expedienteId],
          );
          if (personaRes.rows[0]?.correo) {
            destinatarioCorreo = personaRes.rows[0].correo;
            titularNombre = personaRes.rows[0].titular_nombre;
            cut = cut ?? personaRes.rows[0].cut;
          }
        }
      }
    }

    // 3.C. Fallback a datos declarados directamente en el payload o cuerpo del evento
    if (!destinatarioCorreo) {
      const correoCandidato =
        (typeof payload.correo_destinatario === 'string' && payload.correo_destinatario) ||
        (typeof payload.correoDeclarado === 'string' && payload.correoDeclarado) ||
        (typeof cuerpo.correoDeclarado === 'string' && cuerpo.correoDeclarado) ||
        (typeof payload.correo === 'string' && payload.correo) ||
        (typeof payload.email === 'string' && payload.email) ||
        (typeof cuerpo.correo === 'string' && cuerpo.correo) ||
        null;

      if (correoCandidato) {
        destinatarioCorreo = correoCandidato;
        titularNombre =
          (typeof payload.nombreDeclarado === 'string' && payload.nombreDeclarado) ||
          (typeof cuerpo.nombreDeclarado === 'string' && cuerpo.nombreDeclarado) ||
          (typeof payload.titular === 'string' && payload.titular) ||
          (typeof payload.nombre_completo === 'string' && payload.nombre_completo) ||
          (typeof cuerpo.titular === 'string' && cuerpo.titular) ||
          titularNombre;
      }
    }

    // 4. Validación sintáctica estricta (RFC 5322 básico) y política de fallo seguro
    const correoLimpio = destinatarioCorreo ? destinatarioCorreo.trim() : '';
    const esCorreoValido = Boolean(correoLimpio && RFC5322_EMAIL_REGEX.test(correoLimpio));

    if (!esCorreoValido) {
      await this.registrarOmisionCorreo(
        evento,
        expedienteId,
        cut,
        destinatarioCorreo,
        'Dirección de correo electrónico ausente o con formato RFC 5322 no conforme',
      );
      return;
    }

    // En modo real (SMTP_TEST_ONLY === 'false'), no permitir el despacho a dominios reservados RFC 2606
    if (process.env.SMTP_TEST_ONLY === 'false') {
      const dominio = correoLimpio.toLowerCase().split('@')[1] || '';
      if (dominio.endsWith('.invalid') || dominio.endsWith('.test') || dominio.endsWith('.example') || dominio === 'localhost') {
        await this.registrarOmisionCorreo(
          evento,
          expedienteId,
          cut,
          correoLimpio,
          `Dominio reservado/sandbox (@${dominio}) omitido por política de envío real`,
        );
        return;
      }
    }

    destinatarioCorreo = correoLimpio;

    // 5. Tratamiento especial: Reasignación individual de responsable
    if (
      evento.tipo_evento === 'expediente_reasignado' ||
      evento.tipo_evento === 'ExpedienteEvaluadorReasignado' ||
      evento.tipo_evento === 'ExpedienteResponsableReasignado'
    ) {
      // 5.1 Despacho al ciudadano (sin datos internos confidenciales)
      const plantillaCiudadano = generarPlantillaNotificacionEmail(
        evento.tipo_evento,
        { ...payload, esNotificacionInternaFuncionario: false },
        titularNombre,
        cut,
      );
      const resCiudadano = await this.emailService.enviar(
        {
          to: destinatarioCorreo,
          subject: plantillaCiudadano.subject,
          html: plantillaCiudadano.html,
        },
        `${evento.id_evento}-ciudadano`,
      );
      await this.registrarBitacoraDespachoSmtp(evento, destinatarioCorreo, resCiudadano, cut);

      // 5.2 Despacho al nuevo funcionario responsable (con CUT y acceso a bandeja interna)
      const contexto = (payload.contexto ?? {}) as Record<string, unknown>;
      const evaluadorAnteriorId = typeof contexto.evaluador_anterior_id === 'string' ? contexto.evaluador_anterior_id : null;
      const nuevoResponsableId =
        (typeof contexto.nuevo_evaluador_id === 'string' && contexto.nuevo_evaluador_id) ||
        (typeof contexto.id_usuario_docente === 'string' && contexto.id_usuario_docente) ||
        (typeof payload.nuevo_responsable_id === 'string' && payload.nuevo_responsable_id) ||
        (typeof payload.id_nuevo_responsable === 'string' && payload.id_nuevo_responsable) ||
        (typeof payload.evaluador_id === 'string' && payload.evaluador_id) ||
        (typeof cuerpo.nuevo_responsable_id === 'string' && cuerpo.nuevo_responsable_id);

      // No enviar la asignación al funcionario anterior
      if (nuevoResponsableId && nuevoResponsableId !== evaluadorAnteriorId) {
        let correoFuncionario =
          (typeof payload.correo_responsable === 'string' && payload.correo_responsable) ||
          (typeof payload.correoEvaluador === 'string' && payload.correoEvaluador) ||
          (typeof cuerpo.correo_responsable === 'string' && cuerpo.correo_responsable) ||
          null;
        let nombreFuncionario = (typeof payload.nombre_responsable === 'string' && payload.nombre_responsable) || 'Servidor(a) Institucional';

        if (!correoFuncionario && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nuevoResponsableId)) {
          const funcionarioRes = await this.pool.query<{ correo: string; titular_nombre: string }>(
            `SELECT cu.correo,
                    COALESCE(pn.nombre_completo, CONCAT(pn.nombres, ' ', pn.apellidos), 'Servidor Institucional') AS titular_nombre
               FROM sigd_auth.cuenta_usuario cu
               LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
               LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
              WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE LIMIT 1`,
            [nuevoResponsableId],
          ).catch(() => ({ rows: [] }));

          if (funcionarioRes.rows[0]?.correo) {
            correoFuncionario = funcionarioRes.rows[0].correo;
            nombreFuncionario = funcionarioRes.rows[0].titular_nombre;
          }
        }

        if (correoFuncionario && RFC5322_EMAIL_REGEX.test(correoFuncionario.trim())) {
          const plantillaFuncionario = generarPlantillaNotificacionEmail(
            evento.tipo_evento,
            { ...payload, esNotificacionInternaFuncionario: true },
            nombreFuncionario,
            cut,
          );
          const resFuncionario = await this.emailService.enviar(
            {
              to: correoFuncionario.trim(),
              subject: plantillaFuncionario.subject,
              html: plantillaFuncionario.html,
            },
            `${evento.id_evento}-funcionario`,
          );
          await this.registrarBitacoraDespachoSmtp(evento, correoFuncionario.trim(), resFuncionario, cut);
        }
      }
      return;
    }

    // 6. Enriquecer enlace seguro cifrado (#token=) desde radicacion_exitosa si el evento posterior no lo trae
    let payloadPlantilla = payload;
    const cuerpoActual = (payload.cuerpo ?? payload.datos_especificos ?? {}) as Record<string, unknown>;
    const expIdStr = typeof payload.expediente_id === 'string'
      ? payload.expediente_id
      : (typeof (payload.identidad as Record<string, unknown> | undefined)?.expediente_id === 'string'
          ? String((payload.identidad as Record<string, unknown>).expediente_id)
          : '');
    if (
      !cuerpoActual.enlaceSeguroCifrado &&
      !payload.enlaceSeguroCifrado &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expIdStr)
    ) {
      const tokRes = await this.pool.query<{ enlace_cifrado: string | null }>(
        `SELECT payload->'cuerpo'->>'enlaceSeguroCifrado' AS enlace_cifrado
           FROM sigd_audit.evento_outbox
          WHERE tipo_evento = 'radicacion_exitosa'
            AND payload->>'expediente_id' = $1
            AND payload->'cuerpo'->>'enlaceSeguroCifrado' IS NOT NULL
          ORDER BY creado_en DESC
          LIMIT 1`,
        [expIdStr],
      ).catch(() => ({ rows: [] as Array<{ enlace_cifrado: string | null }> }));
      const enlaceCifradoRecuperado = tokRes.rows[0]?.enlace_cifrado;
      if (enlaceCifradoRecuperado) {
        payloadPlantilla = { ...payload, enlaceSeguroCifrado: enlaceCifradoRecuperado };
      }
    }

    // 6.1 Generar plantilla institucional con aviso legal TUO Ley 27444
    const plantilla = generarPlantillaNotificacionEmail(evento.tipo_evento, payloadPlantilla, titularNombre, cut);

    // 6.1 Adjuntar PDF firmado íntegro para entrega obligatoria de certificados emitidos
    const attachments: EmailAttachment[] = [];
    if (
      evento.tipo_evento === 'certificado_emitido' &&
      typeof payload.s3_bucket === 'string' &&
      typeof payload.s3_key === 'string' &&
      payload.s3_bucket.trim().length > 0 &&
      payload.s3_key.trim().length > 0 &&
      process.env.NODE_ENV !== 'test'
    ) {
      try {
        const cfgS3 = { ...obtenerConfiguracionS3(), bucket: payload.s3_bucket.trim() };
        const getUrl = generarUrlPresigned(payload.s3_key.trim(), cfgS3, {
          metodo: 'GET',
          expiraSegundos: 60,
        });
        const respPdf = await fetch(getUrl, { signal: AbortSignal.timeout(12000), redirect: 'error' });
        if (respPdf.ok) {
          const pdfBuf = Buffer.from(await respPdf.arrayBuffer());
          const shaEsperado =
            typeof payload.sha256_firmado === 'string' ? payload.sha256_firmado.trim().toLowerCase() : '';
          const shaReal = createHash('sha256').update(pdfBuf).digest('hex');
          if (validarMagicBytes(pdfBuf, 'PDF') && (!shaEsperado || shaReal === shaEsperado)) {
            const nombreCert = String(
              payload.numero_certificado ?? payload.numero_documento ?? 'Certificado_Estudios_Firmado',
            ).replace(/[^A-Za-z0-9._-]/g, '_');
            attachments.push({
              filename: `${nombreCert}.pdf`,
              content: pdfBuf,
              contentType: 'application/pdf',
            });
          } else {
            console.warn(
              `[DestinoEmail] Advertencia: PDF de ${payload.s3_key} no pasó verificación de integridad (shaReal=${shaReal}, shaEsperado=${shaEsperado}); se omite adjunto.`,
            );
          }
        }
      } catch (errPdf) {
        console.warn(
          '[DestinoEmail] No se pudo descargar PDF firmado para adjuntar:',
          errPdf instanceof Error ? errPdf.message : String(errPdf),
        );
      }
    }

    // 6.9 Idempotencia persistente en PostgreSQL: no duplicar envíos para el mismo evento o doble radicación
    const yaDespachadoEnBd = await this.pool
      .query<{ existe: boolean }>(
        `SELECT (
           EXISTS (
             SELECT 1
               FROM sigd_audit.bitacora_auditoria
              WHERE datos_despues->>'operacion' = 'DESPACHO_EMAIL_SMTP_ACEPTADO'
                AND datos_antes->>'id_evento' = $1
           )
           OR (
             $2::text = 'radicacion_exitosa' AND $3::text IS NOT NULL AND EXISTS (
               SELECT 1
                 FROM sigd_audit.bitacora_auditoria
                WHERE datos_despues->>'operacion' = 'DESPACHO_EMAIL_SMTP_ACEPTADO'
                  AND datos_antes->>'tipo_evento' = 'radicacion_exitosa'
                  AND datos_antes->>'cut' = $3::text
             )
           )
         ) AS existe`,
        [evento.id_evento, evento.tipo_evento, cut ?? null],
      )
      .then((r) => Boolean(r?.rows?.[0]?.existe))
      .catch(() => false);
    if (yaDespachadoEnBd) {
      return;
    }

    // 7. Envío mediante EmailService con clave de idempotencia del evento outbox
    const resultadoEnvio = await this.emailService.enviar(
      {
        to: destinatarioCorreo,
        subject: plantilla.subject,
        html: plantilla.html,
        ...(attachments.length > 0 ? { attachments } : {}),
      },
      evento.id_evento,
    );

    // 8. Registro permanente del despacho SMTP y Message-ID en bitácora de auditoría
    await this.registrarBitacoraDespachoSmtp(evento, destinatarioCorreo, resultadoEnvio, cut);
  }

  private async registrarOmisionCorreo(
    evento: EventoPendiente,
    expedienteId: string | null,
    cut: string | null,
    correoRecibido: string | null,
    motivo: string,
  ): Promise<void> {
    await Promise.resolve(
      this.pool.query(
        `INSERT INTO sigd_audit.bitacora_auditoria /* OMISION_CORREO_INVALIDO_O_NO_HABILITADO */
           (correlation_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
         VALUES ($1::uuid, 'sigd_auth', 'cuenta_usuario', 'INSERT', $2::jsonb, $3::jsonb, clock_timestamp())`,
        [
          evento.correlation_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evento.correlation_id)
            ? evento.correlation_id
            : '00000000-0000-0000-0000-000000000000',
          JSON.stringify({ id_evento: evento.id_evento, expediente_id: expedienteId, cut: cut ?? null, correo_recibido: correoRecibido }),
          JSON.stringify({
            operacion_detalle: 'OMISION_CORREO_INVALIDO_O_NO_HABILITADO',
            motivo,
          }),
        ],
      )
    ).catch(() => null);
  }

  private async registrarBitacoraDespachoSmtp(
    evento: EventoPendiente,
    destinatarioDeclarado: string,
    resultado: ResultadoEnvioEmail,
    cut: string | null,
  ): Promise<void> {
    const correlationId =
      evento.correlation_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evento.correlation_id)
        ? evento.correlation_id
        : '00000000-0000-0000-0000-000000000000';

    const datosAntes = {
      id_evento: evento.id_evento,
      tipo_evento: evento.tipo_evento,
      cut: cut ?? null,
      destinatario_declarado: destinatarioDeclarado,
    };

    const datosDespues = {
      operacion: 'DESPACHO_EMAIL_SMTP_ACEPTADO',
      operacion_detalle: 'DESPACHO_EMAIL_SMTP_ACEPTADO',
      modo_envio: resultado.modoEnvio,
      message_id: resultado.messageId,
      smtp_response: resultado.response,
      destinatario_final: resultado.destinatarioFinal,
      destinatario_original: resultado.destinatarioOriginal,
      idempotency_key: resultado.idempotencyKey,
      fecha_entrega: new Date().toISOString(),
      omitido_idempotencia: Boolean(resultado.omitidoPorIdempotencia),
    };

    await this.pool.query(
      `INSERT INTO sigd_audit.bitacora_auditoria
         (correlation_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
       VALUES ($1::uuid, 'sigd_audit', 'evento_outbox', 'INSERT', $2::jsonb, $3::jsonb, clock_timestamp())`,
      [correlationId, JSON.stringify(datosAntes), JSON.stringify(datosDespues)],
    ).catch((err) => {
      console.error('[DestinoEmail] Advertencia: no se pudo asentar bitácora de auditoría SMTP:', err instanceof Error ? err.message : String(err));
    });
  }
}

const EVENTOS_CASILLA = new Set([
  'casilla_notificacion',
  'expediente_observado',
  'expediente_resuelto',
  'resolucion_emitida',
  'certificado_emitido',
]);

export interface DestinoSseOptions {
  publicarFueraDeTransaccion?: (evento: string, datos: unknown) => Promise<void>;
}

export class DestinoSse implements DestinoNotificacion {
  readonly nombre = 'sse';
  private readonly bus: BusSse;
  private readonly publicar?: (evento: string, datos: unknown) => Promise<void>;

  constructor(bus: BusSse, bridge?: BridgeNotificacion | null) {
    this.bus = bus;
    this.publicar = bridge?.publicar.bind(bridge) ?? undefined;
  }

  async despachar(evento: EventoPendiente): Promise<void> {
    // 1. Prohibición estricta: eventos sensibles o internos jamás se transmiten por SSE
    if (EVENTOS_SENSIBLES_BLOQUEADOS_SSE.has(evento.tipo_evento) || EVENTOS_INTERNOS_PROHIBIDOS.has(evento.tipo_evento)) {
      return;
    }

    if (evento.tipo_evento === 'tesoreria_notificacion') {
      const aviso = { tipoEvento: 'tesoreria_notificacion', actualizar: true };
      this.bus.emitirEvento('casilla_notificacion', aviso);
      await this.publicar?.('casilla_notificacion', aviso);
      return;
    }

    // Sanitizar datos para el transporte SSE por defensa en profundidad
    const payloadSanitizado = sanitizarObjetoParaLog(evento.payload) as Record<string, unknown>;
    const datos = {
      ...payloadSanitizado,
      idEvento: evento.id_evento,
      correlationId: evento.correlation_id,
      tipoEvento: evento.tipo_evento,
    };
    this.bus.emitirEvento(evento.tipo_evento, datos);
    await this.publicar?.(evento.tipo_evento, datos);
  }
}

export interface DestinoCasillaOptions {
  tabla?: string;
}

export class DestinoCasilla implements DestinoNotificacion {
  readonly nombre = 'casilla';
  private readonly pool: Pool;
  private readonly tabla: string;
  private verificado: boolean | null = null;
  private esquemaM41Activo = false;

  constructor(pool: Pool, opciones: DestinoCasillaOptions = {}) {
    this.pool = pool;
    this.tabla = opciones.tabla ?? 'sigd_auth.notificacion_casilla';
  }

  async disponible(): Promise<boolean> {
    if (this.verificado === true) return true;
    const resultado = await this.pool
      .query<{ existe: string | null; m41_vinculo?: string | null; m41_membresia?: boolean }>(
        `SELECT to_regclass($1)::text AS existe,
                to_regclass('sigd_auth.vinculo_institucional')::text AS m41_vinculo,
                EXISTS (
                  SELECT 1
                    FROM information_schema.columns
                   WHERE table_schema = 'sigd_auth'
                     AND table_name = 'usuario_institucion'
                     AND column_name = 'tipo_membresia'
                ) AS m41_membresia`,
        [this.tabla],
      )
      .catch(() => null);
    this.verificado = Boolean(resultado?.rows[0]?.existe);
    this.esquemaM41Activo =
      esModeloIdentidadActivado() ||
      (Boolean(resultado?.rows[0]?.m41_vinculo) && Boolean(resultado?.rows[0]?.m41_membresia) && esModeloIdentidadActivado());
    return this.verificado;
  }

  async despachar(evento: EventoPendiente): Promise<void> {
    if (evento.tipo_evento === 'tesoreria_notificacion') {
      await this.despacharFinanciera(evento);
      return;
    }
    if (!EVENTOS_CASILLA.has(evento.tipo_evento)) return;
    if (!(await this.disponible())) throw new Error('Casilla no disponible: no se puede confirmar la entrega del evento.');

    const payload = (evento.payload ?? {}) as Record<string, unknown>;
    const usuarioId = payload.usuario_id;
    const expedienteId = payload.expediente_id;
    const cut = payload.cut;
    const asunto = payload.asunto;

    const esUsuarioValido = typeof usuarioId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(usuarioId);
    if (!esUsuarioValido) {
      if (usuarioId === null && typeof expedienteId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expedienteId)) {
        await this.pool.query(
          `INSERT INTO sigd_audit.bitacora_auditoria /* OMISION_CASILLA_NO_HABILITADA */
             (correlation_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
           VALUES ($1::uuid, 'sigd_auth', 'notificacion_casilla', 'INSERT', $2::jsonb, $3::jsonb, clock_timestamp())`,
          [
            evento.correlation_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evento.correlation_id)
              ? evento.correlation_id
              : '00000000-0000-0000-0000-000000000000',
            JSON.stringify({ id_evento: evento.id_evento, expediente_id: expedienteId, cut: cut ?? null, usuario_id_recibido: usuarioId ?? null }),
            JSON.stringify({
              operacion_detalle: 'OMISION_CASILLA_NO_HABILITADA',
              motivo: 'Administrado sin casilla electrónica institucional habilitada (trámite presencial o sin cuenta)',
            }),
          ],
        ).catch(() => null);
        return;
      }
      throw new Error(`El evento ${evento.tipo_evento} no contiene destinatario, expediente, CUT y asunto válidos para Casilla.`);
    }
    if (typeof expedienteId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expedienteId)
      || typeof cut !== 'string' || !cut.trim() || typeof asunto !== 'string' || !asunto.trim()) {
      throw new Error(`El evento ${evento.tipo_evento} no contiene destinatario, expediente, CUT y asunto válidos para Casilla.`);
    }

    const existente = await this.pool.query<{ usuario_id: string | null; cut: string | null }>(
      `SELECT usuario_id, cut FROM ${this.tabla} WHERE referencia = $1 LIMIT 1`,
      [evento.id_evento],
    );
    if (existente.rows.length > 0) {
      if (existente.rows[0].usuario_id !== usuarioId || existente.rows[0].cut !== cut) {
        throw new Error(`La referencia Outbox ${evento.id_evento} ya está asociada a otra notificación.`);
      }
      return;
    }

    // Regla definitiva IMP-01A.4:
    // Cuando sigd_auth.vinculo_institucional existe (o el modelo de identidad está activado),
    // únicamente los miembros internos con vínculo vigente reciben notificaciones en Casilla Electrónica;
    // los ciudadanos externos reciben sus comunicaciones por correo electrónico.
    const elegibilidadCasilla = await verificarElegibilidadCasillaM41(this.pool, usuarioId);
    if (!elegibilidadCasilla.permitido) {
      if (elegibilidadCasilla.codigoError === 'IDENTIDAD_ESQUEMA_NO_DISPONIBLE') {
        throw new Error(elegibilidadCasilla.motivo ?? 'Esquema de identidad activado no disponible para validar Casilla.');
      }
      await this.pool.query(
        `INSERT INTO sigd_audit.bitacora_auditoria /* OMISION_CASILLA_EXTERNO_SIN_VINCULO */
           (correlation_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora)
         VALUES ($1::uuid, 'sigd_auth', 'notificacion_casilla', 'INSERT', $2::jsonb, $3::jsonb, clock_timestamp())`,
        [
          evento.correlation_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evento.correlation_id)
            ? evento.correlation_id
            : '00000000-0000-0000-0000-000000000000',
          JSON.stringify({ id_evento: evento.id_evento, expediente_id: expedienteId, cut, usuario_id: usuarioId }),
          JSON.stringify({
            operacion_detalle: 'OMISION_CASILLA_EXTERNO_SIN_VINCULO',
            motivo: elegibilidadCasilla.motivo ?? 'Usuario externo sin vínculo interno validado; canal exclusivo correo electrónico',
          }),
        ],
      ).catch(() => null);
      return;
    }

    const titular = await this.pool.query<{ existe: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_doc.expediente e
         JOIN sigd_auth.cuenta_usuario c
           ON c.id_usuario = $3::uuid AND c.activo = TRUE
        WHERE e.expediente_id = $1::uuid AND e.codigo_expediente = $2
          AND (
            c.id_persona = e.solicitante_id
            OR EXISTS (
              SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec
               WHERE vec.expediente_id = e.expediente_id
                 AND vec.id_usuario = c.id_usuario
                 AND vec.estado = 'APROBADA'
            )
          )
       ) AS existe`,
      [expedienteId, cut, usuarioId],
    );
    if (!titular.rows[0]?.existe) {
      throw new Error(`El destinatario del evento ${evento.tipo_evento} no es el titular activo del expediente.`);
    }

    let documentoUrl: string | null = null;
    if (payload.documento_id !== undefined) {
      const documentoId = payload.documento_id;
      if (typeof documentoId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentoId)) {
        throw new Error(`El evento ${evento.tipo_evento} contiene una referencia documental inválida.`);
      }
      const adjunto = await this.pool.query<{ existe: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM sigd_doc.documento_adjunto a
           JOIN sigd_doc.expediente e ON e.expediente_id = a.expediente_id
          WHERE a.documento_adjunto_id = $1::uuid
            AND e.expediente_id = $2::uuid AND e.codigo_expediente = $3
         ) AS existe`,
        [documentoId, expedienteId, cut],
      );
      if (!adjunto.rows[0]?.existe) {
        throw new Error(`El documento indicado por ${evento.tipo_evento} no pertenece al expediente de Casilla.`);
      }
      documentoUrl = `/api/v1/storage/documentos/${documentoId}/download`;
    }

    const correo = typeof payload.correo_destinatario === 'string' ? payload.correo_destinatario : null;
    const tipoActo = typeof payload.tipo_acto === 'string' && payload.tipo_acto.trim()
      ? payload.tipo_acto : evento.tipo_evento;
    const numeroDocumento = typeof payload.numero_documento === 'string' ? payload.numero_documento : null;
    const cuerpo = payload.cuerpo && typeof payload.cuerpo === 'object'
      ? payload.cuerpo : payload;
    await this.pool.query(
      `INSERT INTO ${this.tabla}
         (usuario_id, correo_destinatario, cut, asunto, tipo_acto, numero_documento,
          cuerpo, referencia, estado, documento_url)
       SELECT $1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8::varchar, 'NO_LEIDO', $9
        WHERE NOT EXISTS (SELECT 1 FROM ${this.tabla} WHERE referencia = $8::varchar)`,
      [usuarioId, correo, cut, asunto, tipoActo, numeroDocumento,
        JSON.stringify(cuerpo), evento.id_evento, documentoUrl],
    );
  }

  private async despacharFinanciera(evento: EventoPendiente): Promise<void> {
    if (!(await this.disponible())) throw new Error('Casilla no disponible para comunicación financiera.');
    const p = evento.payload as Record<string, unknown>;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (typeof p.usuario_id !== 'string' || !uuid.test(p.usuario_id) || typeof p.orden_id !== 'string' || !uuid.test(p.orden_id)
        || typeof p.asunto !== 'string' || !p.asunto.trim()) throw new Error('Evento financiero sin destinatario u orden válidos.');
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const orden = await c.query(`SELECT o.codigo FROM sigd_tes.orden_pago o JOIN sigd_auth.cuenta_usuario u ON u.id_usuario=o.ciudadano_id
        WHERE o.id=$1 AND u.id_usuario=$2 AND u.activo AND u.id_persona=o.persona_id FOR UPDATE OF o`, [p.orden_id, p.usuario_id]);
      if (orden.rows.length !== 1 || orden.rows[0].codigo !== p.referencia_orden) throw new Error('El destinatario no es titular de la orden financiera.');
      const existente = await c.query(`SELECT usuario_id,numero_documento FROM ${this.tabla} WHERE referencia=$1`, [evento.id_evento]);
      if (existente.rows.length) {
        if (existente.rows.length !== 1 || existente.rows[0].usuario_id !== p.usuario_id || existente.rows[0].numero_documento !== orden.rows[0].codigo) throw new Error('Referencia de notificación financiera contradictoria.');
      } else await c.query(`INSERT INTO ${this.tabla}(usuario_id,asunto,tipo_acto,numero_documento,cuerpo,referencia,estado)
        VALUES($1,$2,'COMUNICACION_FINANCIERA',$3,$4::jsonb,$5,'NO_LEIDO')`, [p.usuario_id,p.asunto,orden.rows[0].codigo,JSON.stringify(p.cuerpo ?? {}),evento.id_evento]);
      await c.query('COMMIT');
    } catch (error) { await c.query('ROLLBACK'); throw error; } finally { c.release(); }
  }
}

export class DestinoWhatsApp implements DestinoNotificacion {
  readonly nombre = 'whatsapp';
  constructor(
    private readonly pool: Pool,
    private readonly whatsappService: WhatsAppNotificacionesService,
  ) {}

  async despachar(evento: EventoPendiente): Promise<void> {
    const tiposCierreValidos = new Set([
      'expediente_resuelto',
      'resolucion_emitida',
      'certificado_emitido',
      'expediente_archivado_falta_pago',
      'expediente_archivado',
      'ExpedienteArchivado',
      'expediente_cerrado',
      'ExpedienteRechazado',
    ]);

    if (!tiposCierreValidos.has(evento.tipo_evento)) {
      return;
    }

    const payload = (evento.payload ?? {}) as Record<string, unknown>;
    const cuerpo = (payload.cuerpo ?? {}) as Record<string, unknown>;
    const identidad = (payload.identidad ?? {}) as Record<string, unknown>;
    const expedienteId = typeof payload.expediente_id === 'string' ? payload.expediente_id :
                        (typeof identidad.expediente_id === 'string' ? identidad.expediente_id : null);
    let cut = typeof payload.cut === 'string' ? payload.cut : null;

    if (!expedienteId) {
      return;
    }

    // Resolver datos del titular y teléfono
    let telefono = typeof payload.telefonoDeclarado === 'string' ? payload.telefonoDeclarado :
                   (typeof payload.telefono === 'string' ? payload.telefono : null);
    let titularNombre = typeof payload.nombreDeclarado === 'string' ? payload.nombreDeclarado :
                        (typeof payload.titular === 'string' ? payload.titular : 'Ciudadano');

    if (!telefono) {
      const res = await this.pool.query<{
        telefono: string | null;
        titular_nombre: string;
        cut: string;
      }>(
        `SELECT pn.telefono AS telefono,
                COALESCE(pn.nombre_completo, CONCAT(pn.nombres, ' ', pn.apellidos), pj.razon_social, 'Ciudadano') AS titular_nombre,
                e.codigo_expediente AS cut
           FROM sigd_doc.expediente e
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
           LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
          WHERE e.expediente_id = $1::uuid
          LIMIT 1`,
        [expedienteId],
      );
      if (res.rows[0]) {
        telefono = res.rows[0].telefono;
        titularNombre = res.rows[0].titular_nombre;
        cut = cut ?? res.rows[0].cut;
      }
    }

    if (!telefono || !cut) {
      // Sin teléfono disponible para WhatsApp, omitir de forma segura
      return;
    }

    let tipoCierre: TipoCierreWhatsApp = 'FINALIZADO_SATISFACTORIO';
    if (evento.tipo_evento === 'expediente_archivado_falta_pago') {
      tipoCierre = 'ARCHIVADO_FALTA_PAGO';
    } else if (
      evento.tipo_evento === 'ExpedienteRechazado' ||
      ((evento.tipo_evento === 'expediente_cerrado' || evento.tipo_evento === 'expediente_archivado') &&
      (cuerpo.motivo === 'RECHAZADO' || cuerpo.motivo === 'INADMISIBLE' || cuerpo.motivo === 'FALTA_DE_PAGO'))
    ) {
      tipoCierre = cuerpo.motivo === 'FALTA_DE_PAGO' ? 'ARCHIVADO_FALTA_PAGO' : 'RECHAZADO_INADMISIBLE';
    }

    const resolucionNumero = (payload.numero_resolucion as string) ?? (payload.numero_documento as string) ?? (cuerpo.numero_resolucion as string);

    await this.whatsappService.enviarMensajeFinal({
      expedienteId,
      cut,
      telefono,
      tipoCierre,
      titularNombre,
      resolucionNumero,
      enlaceSeguro: `${obtenerFrontendUrl()}/tramites/consulta-publica/${cut}`,
      autorizadoPorTitular: true,
    });
  }
}

export interface ResumenDespacho {
  destinos: string[];
  omitidos: string[];
}

export interface OpcionesDespachador {
  destinos: DestinoNotificacion[];
  onFallo?: (destino: string, error: unknown) => void;
}

export class DespachadorNotificaciones {
  private readonly destinos: DestinoNotificacion[];

  constructor(opciones: OpcionesDespachador | DestinoNotificacion[]) {
    this.destinos = Array.isArray(opciones) ? opciones : opciones.destinos;
  }

  nombres(): string[] {
    return this.destinos.map((d) => d.nombre);
  }

  async despachar(evento: EventoPendiente): Promise<ResumenDespacho> {
    const errores: unknown[] = [];

    for (const destino of this.destinos) {
      try {
        await destino.despachar(evento);
      } catch (error) {
        errores.push(error);
        console.error(
          `[OUTBOX] Destino ${destino.nombre} falló para ${evento.id_evento}:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    if (errores.length > 0) {
      throw errores[0];
    }

    return { destinos: this.nombres(), omitidos: [] };
  }
}

export function crearDespachadorPorDefecto(
  bus: BusSse,
  pool: Pool,
  bridge?: BridgeNotificacion | null,
): DespachadorNotificaciones {
  const emailService = new EmailService(process.env.RESEND_API_KEY || '', process.env.RESEND_FROM_EMAIL || '');
  const whatsappService = new WhatsAppNotificacionesService(pool);
  return new DespachadorNotificaciones([
    new DestinoSse(bus, bridge),
    new DestinoCasilla(pool),
    new DestinoEmail(pool, emailService),
    new DestinoWhatsApp(pool, whatsappService),
  ]);
}
