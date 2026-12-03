import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import * as QRCode from 'qrcode';

export interface DatosDictamenPdf {
  cvd: string;
  esValido: boolean;
  estado: string;
  numeroDocumento: string;
  tipo: string;
  asunto: string;
  fechaEmision: string;
  selloTiempoTsa: string | null;
  hashSha256: string;
  firmantes: Array<{
    nombre: string;
    cargo: string;
    fechaFirma: string;
    entidadCertificadora: string;
  }>;
  mensajeSeguridad: string;
  fechaCotejo?: Date;
  portalPublico?: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function localizarLogoBytes(): Buffer | null {
  const candidatos = [
    path.resolve(process.cwd(), 'assets/sigd-logo.jpg'),
    path.resolve(__dirname, '../../../assets/sigd-logo.jpg'),
    path.resolve(process.cwd(), '../frontend/src/assets/LOGO 01 .jpeg'),
  ];
  for (const ruta of candidatos) {
    if (existsSync(ruta)) {
      try {
        return readFileSync(ruta);
      } catch {
        // continúa con el siguiente candidato
      }
    }
  }
  return null;
}

/**
 * Normaliza caracteres para WinAnsiEncoding (StandardFonts de pdf-lib),
 * conservando tildes, ñ y signos en español, y sustituyendo símbolos no WinAnsi.
 */
function textoWinAnsi(valor: string): string {
  return valor
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[✓✔]/g, '[OK]')
    .replace(/[✕✖]/g, '[X]')
    .replace(/•/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function formatearFechaLima(valor: string | Date | null | undefined): string {
  if (!valor) return 'No registrado';
  const fecha = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(fecha.getTime())) return String(valor);
  return (
    new Intl.DateTimeFormat('es-PE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'America/Lima',
    }).format(fecha) + ' (PET - America/Lima)'
  );
}

function envolverTexto(
  texto: string,
  fuente: PDFFont,
  tamano: number,
  anchoMax: number,
): string[] {
  const limpio = textoWinAnsi(texto).trim();
  if (!limpio) return ['-'];
  const palabras = limpio.split(/\s+/);
  const lineas: string[] = [];
  let actual = '';

  for (const palabra of palabras) {
    const candidato = actual ? `${actual} ${palabra}` : palabra;
    if (fuente.widthOfTextAtSize(candidato, tamano) <= anchoMax) {
      actual = candidato;
      continue;
    }
    if (actual) {
      lineas.push(actual);
      actual = '';
    }
    // Si una palabra larga (como un hash o código) excede anchoMax, partir por carácter
    if (fuente.widthOfTextAtSize(palabra, tamano) > anchoMax) {
      let tramo = '';
      for (const ch of palabra) {
        if (fuente.widthOfTextAtSize(tramo + ch, tamano) > anchoMax) {
          lineas.push(tramo);
          tramo = ch;
        } else {
          tramo += ch;
        }
      }
      actual = tramo;
    } else {
      actual = palabra;
    }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

function dibujarBloqueEtiquetaValor(
  page: PDFPage,
  params: {
    x: number;
    y: number;
    ancho: number;
    etiqueta: string;
    valor: string;
    fontRegular: PDFFont;
    fontBold: PDFFont;
    fontMono?: PDFFont;
    tamanoValor?: number;
  },
): number {
  const {
    x,
    y,
    ancho,
    etiqueta,
    valor,
    fontRegular,
    fontBold,
    fontMono,
    tamanoValor = 10,
  } = params;

  page.drawText(textoWinAnsi(etiqueta.toUpperCase()), {
    x,
    y,
    size: 7.5,
    font: fontBold,
    color: rgb(0.39, 0.45, 0.55),
  });

  const fuenteValor = fontMono ?? fontRegular;
  const lineas = envolverTexto(valor, fuenteValor, tamanoValor, ancho);
  let cursorY = y - 13;
  for (const linea of lineas) {
    page.drawText(linea, {
      x,
      y: cursorY,
      size: tamanoValor,
      font: fuenteValor,
      color: rgb(0.08, 0.12, 0.19),
    });
    cursorY -= tamanoValor + 4;
  }
  return cursorY - 6;
}

export async function generarPdfDictamenCvd(datos: DatosDictamenPdf): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Dictamen Cotejado ${datos.cvd}`);
  pdf.setSubject(`Certificado de Autenticidad Digital - ${datos.cvd}`);
  pdf.setKeywords([datos.cvd, 'Dictamen CVD', 'SIGD', 'IESTP Suiza']);
  pdf.setAuthor('IESTP Suiza - SIGD');
  pdf.setCreator('SIGD Validador Público CVD');

  const page = pdf.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const margen = 44;
  const anchoUtil = width - margen * 2;

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdf.embedFont(StandardFonts.Courier);

  const azulInstitucional = rgb(0.06, 0.16, 0.29);
  const verdeExito = rgb(0.02, 0.37, 0.27);
  const verdeFondo = rgb(0.92, 0.99, 0.96);
  const rojoAlerta = rgb(0.6, 0.11, 0.11);
  const rojoFondo = rgb(0.99, 0.95, 0.95);
  const grisBorde = rgb(0.82, 0.86, 0.91);
  const grisFondo = rgb(0.97, 0.98, 0.99);

  // Franja superior institucional
  page.drawRectangle({
    x: 0,
    y: height - 18,
    width,
    height: 18,
    color: azulInstitucional,
  });

  // Encabezado con logotipo
  const logoBytes = localizarLogoBytes();
  let logoDibujado = false;
  if (logoBytes) {
    try {
      const logoImg = await pdf.embedJpg(logoBytes);
      page.drawImage(logoImg, {
        x: margen,
        y: height - 96,
        width: 62,
        height: 62,
      });
      logoDibujado = true;
    } catch {
      logoDibujado = false;
    }
  }

  if (!logoDibujado) {
    page.drawRectangle({
      x: margen,
      y: height - 92,
      width: 56,
      height: 56,
      color: azulInstitucional,
    });
    page.drawText('SIGD', {
      x: margen + 10,
      y: height - 68,
      size: 14,
      font: fontBold,
      color: rgb(1, 1, 1),
    });
  }

  const headerTextX = margen + 76;
  page.drawText(textoWinAnsi('INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"'), {
    x: headerTextX,
    y: height - 48,
    size: 9.5,
    font: fontBold,
    color: azulInstitucional,
  });
  page.drawText(textoWinAnsi('Sistema Integral de Gestión Documental (SIGD) · Pucallpa, Perú'), {
    x: headerTextX,
    y: height - 62,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.35, 0.42, 0.52),
  });
  page.drawText(textoWinAnsi('DICTAMEN DE COTEJO Y AUTENTICIDAD DIGITAL (CVD)'), {
    x: headerTextX,
    y: height - 81,
    size: 13,
    font: fontBold,
    color: rgb(0.06, 0.1, 0.18),
  });
  page.drawText(
    textoWinAnsi('Marco legal: Ley N.° 27269 · D.S. N.° 070-2013-PCM · Ley N.° 27444'),
    {
      x: headerTextX,
      y: height - 95,
      size: 8,
      font: fontRegular,
      color: rgb(0.4, 0.47, 0.56),
    },
  );

  // Línea separadora
  let y = height - 112;
  page.drawLine({
    start: { x: margen, y },
    end: { x: width - margen, y },
    thickness: 1.2,
    color: azulInstitucional,
  });

  // Caja de dictamen principal
  y -= 66;
  const colorEstado = datos.esValido ? verdeExito : rojoAlerta;
  const fondoEstado = datos.esValido ? verdeFondo : rojoFondo;
  page.drawRectangle({
    x: margen,
    y,
    width: anchoUtil,
    height: 54,
    color: fondoEstado,
    borderColor: colorEstado,
    borderWidth: 1.4,
  });

  const tituloDictamen = datos.esValido
    ? 'Documento auténtico y vigente'
    : 'Documento no reconocido o sin certificación vigente';
  page.drawText(textoWinAnsi(`RESULTADO DEL COTEJO: ${tituloDictamen}`), {
    x: margen + 14,
    y: y + 32,
    size: 12.5,
    font: fontBold,
    color: colorEstado,
  });
  page.drawText(
    textoWinAnsi(
      datos.esValido
        ? `CVD verificado: ${datos.cvd}  |  Estándar: PAdES-BES  |  Estado: ${datos.estado}`
        : `CVD consultado: ${datos.cvd}  |  Estado: ${datos.estado}`,
    ),
    {
      x: margen + 14,
      y: y + 13,
      size: 9,
      font: fontBold,
      color: rgb(0.15, 0.23, 0.31),
    },
  );

  // Datos de verificación y documento
  y -= 18;
  const fechaCotejoStr = formatearFechaLima(datos.fechaCotejo ?? new Date());

  page.drawText(textoWinAnsi('1. DATOS DE VERIFICACIÓN Y DEL DOCUMENTO OFICIAL'), {
    x: margen,
    y,
    size: 10,
    font: fontBold,
    color: azulInstitucional,
  });
  y -= 10;

  // Panel de datos
  const panelInicioY = y;
  y -= 16;

  // QR a la derecha dentro del panel
  const portalBase = (datos.portalPublico ?? 'https://sigd.iestpsuiza.edu.pe').replace(/\/$/, '');
  const urlVerificacion = `${portalBase}/validador-cvd?cvd=${encodeURIComponent(datos.cvd)}`;
  try {
    const qrDataUrl = await QRCode.toDataURL(urlVerificacion, {
      errorCorrectionLevel: 'M',
      width: 240,
      margin: 1,
    });
    const qrBase64 = qrDataUrl.split(',')[1];
    if (qrBase64) {
      const qrImage = await pdf.embedPng(Buffer.from(qrBase64, 'base64'));
      const qrSize = 86;
      const qrX = width - margen - qrSize - 10;
      const qrY = panelInicioY - qrSize - 14;
      page.drawImage(qrImage, {
        x: qrX,
        y: qrY,
        width: qrSize,
        height: qrSize,
      });
      page.drawText('Verificar en línea', {
        x: qrX + 10,
        y: qrY - 10,
        size: 7.5,
        font: fontRegular,
        color: rgb(0.39, 0.45, 0.55),
      });
    }
  } catch {
    // Si falla QR en un entorno restringido, continúa sin bloquear el PDF
  }

  const anchoColIzq = anchoUtil - 118;
  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoColIzq,
    etiqueta: 'Código de Verificación Digital (CVD)',
    valor: datos.cvd,
    fontRegular,
    fontBold,
    fontMono,
    tamanoValor: 11,
  });

  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoColIzq,
    etiqueta: 'Fecha y hora del dictamen (cotejo)',
    valor: fechaCotejoStr,
    fontRegular,
    fontBold,
  });

  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoColIzq,
    etiqueta: 'Número de documento',
    valor: `${datos.numeroDocumento} (${datos.tipo})`,
    fontRegular,
    fontBold,
  });

  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoUtil - 24,
    etiqueta: 'Asunto',
    valor: datos.asunto,
    fontRegular,
    fontBold,
  });

  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoUtil - 24,
    etiqueta: 'Fecha de emisión oficial',
    valor: formatearFechaLima(datos.fechaEmision),
    fontRegular,
    fontBold,
  });

  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoUtil - 24,
    etiqueta: 'Sellado de tiempo TSA (RFC 3161)',
    valor: formatearFechaLima(datos.selloTiempoTsa),
    fontRegular,
    fontBold,
  });

  page.drawRectangle({
    x: margen,
    y: y + 4,
    width: anchoUtil,
    height: panelInicioY - (y + 4),
    borderColor: grisBorde,
    borderWidth: 0.9,
  });

  // Sección 2: Integridad Criptográfica
  y -= 18;
  page.drawText(textoWinAnsi('2. INTEGRIDAD CRIPTOGRÁFICA (SHA-256)'), {
    x: margen,
    y,
    size: 10,
    font: fontBold,
    color: azulInstitucional,
  });
  y -= 10;

  const hashBoxTop = y;
  y -= 15;
  y = dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y,
    ancho: anchoUtil - 24,
    etiqueta: 'Huella digital SHA-256 del PDF firmado',
    valor: datos.hashSha256 || 'No disponible',
    fontRegular,
    fontBold,
    fontMono,
    tamanoValor: 9.5,
  });
  page.drawRectangle({
    x: margen,
    y: y + 4,
    width: anchoUtil,
    height: hashBoxTop - (y + 4),
    color: grisFondo,
    borderColor: grisBorde,
    borderWidth: 0.9,
    opacity: 0.25,
  });
  // Re-dibujar texto de SHA-256 sobre el recuadro semitransparente para máxima nitidez
  dibujarBloqueEtiquetaValor(page, {
    x: margen + 12,
    y: hashBoxTop - 15,
    ancho: anchoUtil - 24,
    etiqueta: 'Huella digital SHA-256 del PDF firmado',
    valor: datos.hashSha256 || 'No disponible',
    fontRegular,
    fontBold,
    fontMono,
    tamanoValor: 9.5,
  });

  // Sección 3: Titulares del certificado digital
  y -= 18;
  page.drawText(textoWinAnsi('3. TITULARES DEL CERTIFICADO DIGITAL'), {
    x: margen,
    y,
    size: 10,
    font: fontBold,
    color: azulInstitucional,
  });
  y -= 12;

  const firmantes =
    datos.firmantes.length > 0
      ? datos.firmantes
      : [
          {
            nombre: 'Dirección General IESTP Suiza',
            cargo: 'Director General',
            fechaFirma: datos.fechaEmision,
            entidadCertificadora: 'RENIEC / PKI Estado Peruano',
          },
        ];

  for (const firmante of firmantes) {
    if (y < 120) break;
    const cajaTop = y;
    const lineaFirmante = `${firmante.nombre} — ${firmante.cargo}`;
    const lineaDetalle = `Fecha de firma: ${formatearFechaLima(firmante.fechaFirma)} | Entidad: ${firmante.entidadCertificadora}`;
    page.drawRectangle({
      x: margen,
      y: cajaTop - 38,
      width: anchoUtil,
      height: 38,
      borderColor: grisBorde,
      borderWidth: 0.8,
    });
    page.drawText(textoWinAnsi(lineaFirmante), {
      x: margen + 12,
      y: cajaTop - 15,
      size: 9.5,
      font: fontBold,
      color: rgb(0.08, 0.12, 0.19),
    });
    page.drawText(textoWinAnsi(lineaDetalle), {
      x: margen + 12,
      y: cajaTop - 29,
      size: 8.2,
      font: fontRegular,
      color: rgb(0.35, 0.42, 0.52),
    });
    y -= 44;
  }

  // Pie de página legal
  const footerY = 58;
  page.drawLine({
    start: { x: margen, y: footerY + 18 },
    end: { x: width - margen, y: footerY + 18 },
    thickness: 0.8,
    color: grisBorde,
  });
  const lineasMensaje = envolverTexto(datos.mensajeSeguridad, fontRegular, 8.5, anchoUtil);
  let msgY = footerY + 5;
  for (const linea of lineasMensaje.slice(0, 2)) {
    page.drawText(linea, {
      x: margen,
      y: msgY,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.25, 0.32, 0.42),
    });
    msgY -= 11;
  }
  page.drawText(
    textoWinAnsi(
      `SIGD IESTP Suiza · Dictamen generado electrónicamente sin requerir autenticación · ${fechaCotejoStr}`,
    ),
    {
      x: margen,
      y: 26,
      size: 7.5,
      font: fontRegular,
      color: rgb(0.45, 0.51, 0.6),
    },
  );

  return Buffer.from(await pdf.save());
}
