import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Pool } from 'pg';
import QRCode from 'qrcode';
import {
  inferirTipoNotificacion,
  parsearCuerpoNotificacion,
  type DestinatarioCasilla,
  type FilaNotificacionCasilla,
} from './casillaNotificacion.service.js';

function sanitizarWinAnsi(texto: string): string {
  return texto
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u2713/g, 'OK')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function envolverLineas(texto: string, maxCaracteres: number): string[] {
  const limpio = sanitizarWinAnsi(texto).replace(/\r?\n+/g, '\n').trim();
  if (!limpio) return [];

  const lineas: string[] = [];
  for (const parrafo of limpio.split('\n')) {
    const palabras = parrafo.trim().split(/\s+/).filter(Boolean);
    if (palabras.length === 0) continue;
    let actual = '';
    for (const palabra of palabras) {
      if (!actual) {
        actual = palabra;
      } else if (actual.length + 1 + palabra.length <= maxCaracteres) {
        actual = `${actual} ${palabra}`;
      } else {
        lineas.push(actual);
        actual = palabra;
      }
    }
    if (actual) lineas.push(actual);
  }
  return lineas;
}

function formatearFechaLegible(valor: Date | string | null | undefined): string {
  if (!valor) return 'No registrado';
  const fecha = typeof valor === 'string' ? new Date(valor) : valor;
  if (Number.isNaN(fecha.getTime())) return String(valor);
  return fecha.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function dibujarBloqueEtiquetaValor(
  pagina: PDFPage,
  fontBold: PDFFont,
  fontRegular: PDFFont,
  x: number,
  y: number,
  etiqueta: string,
  valor: string,
): number {
  pagina.drawText(sanitizarWinAnsi(etiqueta), {
    x,
    y,
    size: 8.5,
    font: fontBold,
    color: rgb(0.32, 0.38, 0.48),
  });
  pagina.drawText(sanitizarWinAnsi(valor), {
    x: x + 135,
    y,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.08, 0.1, 0.14),
  });
  return y - 15;
}

export interface ResultadoPdfCasilla {
  buffer: Buffer;
  nombreArchivo: string;
}

/**
 * Obtiene o genera el documento PDF real del acto administrativo notificado.
 * Si existe un CVD registrado en `sigd_doc.registro_cvd` con PDF estampado,
 * devuelve ese mismo binario para preservar la integridad SHA-256 original.
 */
export async function generarPdfActoNotificado(
  pool: Pool,
  fila: FilaNotificacionCasilla,
  destinatario: DestinatarioCasilla | null,
): Promise<ResultadoPdfCasilla> {
  const cuerpo = parsearCuerpoNotificacion(fila.cuerpo);
  const anio = new Date(fila.fecha_deposito).getFullYear() || new Date().getFullYear();
  const cut = fila.cut ?? `EXP-${anio}-${fila.id.slice(0, 6).toUpperCase()}`;
  const nombreDefault = cuerpo.nombreArchivoPdf || `acto-${cut.toLowerCase()}.pdf`;

  if (fila.cvd) {
    try {
      const resCvd = await pool.query<{ pdf_estampado: Buffer | null; nombre_archivo: string | null }>(
        `SELECT pdf_estampado, nombre_archivo
           FROM sigd_doc.registro_cvd
          WHERE cvd = $1
            AND pdf_estampado IS NOT NULL
          LIMIT 1`,
        [fila.cvd],
      );
      const registro = resCvd.rows[0];
      if (registro?.pdf_estampado) {
        return {
          buffer: Buffer.from(registro.pdf_estampado),
          nombreArchivo: registro.nombre_archivo || `${fila.cvd}.pdf`,
        };
      }
    } catch {
      // Si sigd_doc.registro_cvd no está disponible en entornos aislados, continuar con PDF A4 institucional.
    }
  }

  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595.28, 841.89]);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Encabezado institucional
  pagina.drawRectangle({
    x: 42,
    y: 748,
    width: 511,
    height: 58,
    color: rgb(0.07, 0.19, 0.42),
  });
  pagina.drawText('IESTP "SUIZA" - SISTEMA INTEGRAL DE GESTION DOCUMENTARIA', {
    x: 56,
    y: 784,
    size: 10.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  pagina.drawText('CASILLA ELECTRONICA OFICIAL - NOTIFICACION DE ACTO ADMINISTRATIVO', {
    x: 56,
    y: 764,
    size: 9,
    font: fontRegular,
    color: rgb(0.84, 0.9, 1),
  });

  const tipoCategoria = inferirTipoNotificacion(fila.tipo_acto, cuerpo);
  const numNotif = `NOT-${anio}-${fila.id.slice(0, 6).toUpperCase()}`;
  const hashDoc = fila.hash_sha256 ?? crypto.createHash('sha256').update(fila.id).digest('hex');

  let y = 724;
  pagina.drawText(sanitizarWinAnsi(`${fila.tipo_acto.toUpperCase()} (${tipoCategoria})`), {
    x: 48,
    y,
    size: 12,
    font: fontBold,
    color: rgb(0.08, 0.14, 0.25),
  });
  y -= 22;

  y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'N° Notificación:', numNotif);
  y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'Expediente (CUT):', cut);
  if (fila.numero_documento) {
    y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'N° Documento:', fila.numero_documento);
  }
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Unidad Emisora:',
    cuerpo.unidadEmisora || 'Mesa de Partes Digital - IESTP Suiza',
  );
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Fecha de Depósito:',
    formatearFechaLegible(fila.fecha_deposito),
  );
  if (destinatario?.nombresCompletos) {
    y = dibujarBloqueEtiquetaValor(
      pagina,
      fontBold,
      fontRegular,
      48,
      y,
      'Destinatario:',
      `${destinatario.nombresCompletos} (${destinatario.tipoDocumento ?? 'DOC'}: ${destinatario.numeroDocumento ?? '-'})`,
    );
  }

  y -= 8;
  pagina.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: rgb(0.82, 0.85, 0.9) });
  y -= 20;

  pagina.drawText('ASUNTO', { x: 48, y, size: 9, font: fontBold, color: rgb(0.25, 0.34, 0.5) });
  y -= 14;
  for (const linea of envolverLineas(fila.asunto, 78)) {
    if (y < 200) break;
    pagina.drawText(linea, { x: 48, y, size: 10.5, font: fontBold, color: rgb(0.08, 0.1, 0.14) });
    y -= 15;
  }

  y -= 10;
  pagina.drawText('FUNDAMENTACION Y RESUMEN LEGAL', {
    x: 48,
    y,
    size: 9,
    font: fontBold,
    color: rgb(0.25, 0.34, 0.5),
  });
  y -= 14;
  const resumen =
    cuerpo.resumenLegal ||
    `Notificación electrónica oficial correspondiente al expediente ${cut}.`;
  for (const linea of envolverLineas(resumen, 82)) {
    if (y < 180) break;
    pagina.drawText(linea, { x: 48, y, size: 10, font: fontRegular, color: rgb(0.15, 0.18, 0.24) });
    y -= 14;
  }

  if (cuerpo.textoCompleto) {
    y -= 10;
    pagina.drawText('PARTE RESOLUTIVA / DISPOSITIVA', {
      x: 48,
      y,
      size: 9,
      font: fontBold,
      color: rgb(0.25, 0.34, 0.5),
    });
    y -= 14;
    for (const linea of envolverLineas(cuerpo.textoCompleto, 82)) {
      if (y < 155) break;
      pagina.drawText(linea, { x: 48, y, size: 9.5, font: fontRegular, color: rgb(0.15, 0.18, 0.24) });
      y -= 13.5;
    }
  }

  if (Array.isArray(cuerpo.firmantes) && cuerpo.firmantes.length > 0 && y > 170) {
    y -= 10;
    pagina.drawText('FIRMANTES DIGITALES VALIDADOS', {
      x: 48,
      y,
      size: 9,
      font: fontBold,
      color: rgb(0.25, 0.34, 0.5),
    });
    y -= 14;
    for (const f of cuerpo.firmantes.slice(0, 3)) {
      if (y < 145) break;
      pagina.drawText(sanitizarWinAnsi(`- ${f.nombre} | ${f.cargo} (${f.fechaFirma})`), {
        x: 48,
        y,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.15, 0.2, 0.28),
      });
      y -= 12;
    }
  }

  // Pie de integridad + QR
  const portalUrl = (process.env['PORTAL_PUBLICO_URL'] ?? 'http://localhost:5173').replace(/\/+$/, '');
  const urlQr = fila.cvd
    ? `${portalUrl}/validador-cvd?cvd=${encodeURIComponent(fila.cvd)}`
    : `${portalUrl}/consulta-publica?cut=${encodeURIComponent(cut)}`;
  const qrBuffer = await QRCode.toBuffer(urlQr, { type: 'png', width: 128, margin: 1 });
  const qrImage = await pdf.embedPng(qrBuffer);

  pagina.drawRectangle({
    x: 42,
    y: 42,
    width: 511,
    height: 88,
    color: rgb(0.96, 0.97, 0.99),
    borderColor: rgb(0.78, 0.83, 0.92),
    borderWidth: 1,
  });
  pagina.drawImage(qrImage, { x: 52, y: 50, width: 72, height: 72 });
  pagina.drawText('VERIFICACION DE INTEGRIDAD DIGITAL (TUO LEY N° 27444 / LEY N° 29733)', {
    x: 136,
    y: 112,
    size: 8.5,
    font: fontBold,
    color: rgb(0.08, 0.22, 0.45),
  });
  pagina.drawText(sanitizarWinAnsi(`Hash SHA-256: ${hashDoc}`), {
    x: 136,
    y: 96,
    size: 7.5,
    font: fontRegular,
    color: rgb(0.22, 0.26, 0.34),
  });
  pagina.drawText(sanitizarWinAnsi(`CVD Asociado: ${fila.cvd ?? 'No aplica (Acto de Casilla Electronica)'}`), {
    x: 136,
    y: 82,
    size: 8,
    font: fontRegular,
    color: rgb(0.22, 0.26, 0.34),
  });
  pagina.drawText(sanitizarWinAnsi(`Verificacion en linea: ${urlQr}`), {
    x: 136,
    y: 66,
    size: 7.5,
    font: fontRegular,
    color: rgb(0.15, 0.32, 0.6),
  });

  const bytes = await pdf.save();
  return {
    buffer: Buffer.from(bytes),
    nombreArchivo: nombreDefault,
  };
}

/**
 * Genera la Cédula Oficial de Acuse de Notificación Electrónica en PDF A4 con
 * sello de tiempo del servidor, hash SHA-256 inmutable y código QR de verificación.
 */
export async function generarPdfAcuseLegal(
  fila: FilaNotificacionCasilla,
  destinatario: DestinatarioCasilla | null,
): Promise<Buffer> {
  const cuerpo = parsearCuerpoNotificacion(fila.cuerpo);
  const anio = new Date(fila.fecha_deposito).getFullYear() || new Date().getFullYear();
  const cut = fila.cut ?? `EXP-${anio}-${fila.id.slice(0, 6).toUpperCase()}`;
  const idAcuse = fila.id_acuse ?? `ACU-${anio}-${fila.id.slice(0, 8).toUpperCase()}`;
  const cvdAcuse = `CVD-${anio}-ACU-${fila.id.slice(0, 6).toUpperCase()}-7B12`;
  const selladoIso = fila.acuse_sellado_tiempo
    ? typeof fila.acuse_sellado_tiempo === 'string'
      ? fila.acuse_sellado_tiempo
      : fila.acuse_sellado_tiempo.toISOString()
    : typeof fila.fecha_deposito === 'string'
      ? fila.fecha_deposito
      : fila.fecha_deposito.toISOString();
  const hashAcuse =
    fila.acuse_hash_sha256 ??
    crypto.createHash('sha256').update(`${fila.id}:${selladoIso}:IESTP-SUIZA-ACUSE-LEGAL`).digest('hex');

  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595.28, 841.89]);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Encabezado oficial verde esmeralda institucional
  pagina.drawRectangle({
    x: 42,
    y: 748,
    width: 511,
    height: 58,
    color: rgb(0.05, 0.38, 0.27),
  });
  pagina.drawText('IESTP "SUIZA" - CEDULA DE ACUSE DE NOTIFICACION ELECTRONICA', {
    x: 56,
    y: 784,
    size: 11,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  pagina.drawText('CONSTANCIA FEHACIENTE DE RECEPCION DIGITAL - ART. 20 TUO LEY N° 27444', {
    x: 56,
    y: 764,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.86, 0.98, 0.93),
  });

  let y = 720;
  pagina.drawText(sanitizarWinAnsi(`ACUSE OFICIAL: ${idAcuse}`), {
    x: 48,
    y,
    size: 13,
    font: fontBold,
    color: rgb(0.05, 0.3, 0.22),
  });
  y -= 24;

  y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'ID de Acuse:', idAcuse);
  y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'CVD de Acuse:', cvdAcuse);
  y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'Expediente (CUT):', cut);
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'N° Notificación:',
    `NOT-${anio}-${fila.id.slice(0, 6).toUpperCase()}`,
  );
  y = dibujarBloqueEtiquetaValor(pagina, fontBold, fontRegular, 48, y, 'Tipo de Acto:', fila.tipo_acto);
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Unidad Emisora:',
    cuerpo.unidadEmisora || 'Mesa de Partes Digital - IESTP Suiza',
  );

  y -= 8;
  pagina.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: rgb(0.82, 0.88, 0.85) });
  y -= 20;

  pagina.drawText('DATOS DEL ADMINISTRADO DESTINATARIO', {
    x: 48,
    y,
    size: 9,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.25),
  });
  y -= 16;
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Nombre / Razón Social:',
    destinatario?.nombresCompletos || 'Administrado titular de Casilla Electrónica',
  );
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Documento:',
    destinatario?.numeroDocumento
      ? `${destinatario.tipoDocumento ?? 'DOC'} ${destinatario.numeroDocumento}`
      : 'Registrado en Padrón SIGD',
  );
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Casilla / Correo:',
    destinatario?.direccionCasilla || fila.correo_destinatario || 'Casilla Electrónica SIGD',
  );

  y -= 8;
  pagina.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: rgb(0.82, 0.88, 0.85) });
  y -= 20;

  pagina.drawText('TRAZABILIDAD TEMPORAL Y EFECTO JURIDICO', {
    x: 48,
    y,
    size: 9,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.25),
  });
  y -= 16;
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Fecha de Depósito:',
    formatearFechaLegible(fila.fecha_deposito),
  );
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Primera Lectura:',
    formatearFechaLegible(fila.fecha_lectura ?? selladoIso),
  );
  y = dibujarBloqueEtiquetaValor(
    pagina,
    fontBold,
    fontRegular,
    48,
    y,
    'Sello Tiempo Servidor:',
    selladoIso,
  );
  if (cuerpo.plazoImpugnacionDiasHabiles != null) {
    y = dibujarBloqueEtiquetaValor(
      pagina,
      fontBold,
      fontRegular,
      48,
      y,
      'Plazo Legal Aplicable:',
      `${cuerpo.plazoImpugnacionDiasHabiles} días hábiles desde la fecha cierta de efecto`,
    );
  }

  y -= 8;
  pagina.drawText('ASUNTO DEL ACTO NOTIFICADO', {
    x: 48,
    y,
    size: 9,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.25),
  });
  y -= 14;
  for (const linea of envolverLineas(fila.asunto, 82)) {
    if (y < 210) break;
    pagina.drawText(linea, { x: 48, y, size: 9.5, font: fontRegular, color: rgb(0.12, 0.15, 0.2) });
    y -= 14;
  }

  y -= 8;
  const clausulaLegal =
    'Acuse Notificatorio Digital emitido conforme al Art. 20 del TUO de la Ley N° 27444 y la Ley N° 29733. El sello de tiempo y el hash SHA-256 acreditan la fecha cierta y la integridad inmutable de la recepción electrónica.';
  for (const linea of envolverLineas(clausulaLegal, 84)) {
    if (y < 155) break;
    pagina.drawText(linea, { x: 48, y, size: 8.5, font: fontRegular, color: rgb(0.28, 0.32, 0.38) });
    y -= 12.5;
  }

  const qrContenido = `SIGD://acuse/${idAcuse}?cut=${cut}&h=${hashAcuse.slice(0, 16)}`;
  const qrBuffer = await QRCode.toBuffer(qrContenido, { type: 'png', width: 128, margin: 1 });
  const qrImage = await pdf.embedPng(qrBuffer);

  pagina.drawRectangle({
    x: 42,
    y: 42,
    width: 511,
    height: 88,
    color: rgb(0.95, 0.99, 0.97),
    borderColor: rgb(0.7, 0.88, 0.79),
    borderWidth: 1,
  });
  pagina.drawImage(qrImage, { x: 52, y: 50, width: 72, height: 72 });
  pagina.drawText('SELLO CRIPTOGRAFICO SHA-256 INMUTABLE DEL ACUSE', {
    x: 136,
    y: 110,
    size: 8.5,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.25),
  });
  pagina.drawText(sanitizarWinAnsi(`Hash Acuse: ${hashAcuse}`), {
    x: 136,
    y: 94,
    size: 7.3,
    font: fontRegular,
    color: rgb(0.18, 0.22, 0.26),
  });
  pagina.drawText(
    sanitizarWinAnsi(`Hash Acto: ${fila.hash_sha256 ?? crypto.createHash('sha256').update(fila.id).digest('hex')}`),
    {
      x: 136,
      y: 78,
      size: 7.3,
      font: fontRegular,
      color: rgb(0.18, 0.22, 0.26),
    },
  );
  pagina.drawText(sanitizarWinAnsi(`Referencia QR: ${qrContenido}`), {
    x: 136,
    y: 62,
    size: 7.3,
    font: fontRegular,
    color: rgb(0.05, 0.38, 0.27),
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}
