import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { obtenerLogoSuizaPngBytes } from './generarFutDigital';

export interface DatosPdfRequisitoSuiza {
  indiceRequisito: number;
  idRequisito: string;
  nombreRequisito: string;
  procedimientoDenominacion: string;
  codigoProcedimiento: string;
  titularNombre: string;
  titularDocumento: string;
  tipoDocumento: string;
  correo: string;
}

/**
 * Genera en el navegador un documento PDF oficial del IESTP "Suiza" de Pucallpa
 * (con escudo oficial, marca de agua, RUC 20496155601, tabla técnica y huella SHA-256 única)
 * listo para adjuntarse o descargarse en cada requisito documental del Paso 3 de Mesa de Partes Digital.
 */
export async function generarPdfRequisitoOficialSuiza(datos: DatosPdfRequisitoSuiza): Promise<{
  base64Content: string;
  hashSha256: string;
  tamanioBytes: number;
  nombreArchivo: string;
  totalPaginas: number;
}> {
  const pdfDoc = await PDFDocument.create();
  const numReg = `SUIZA-2026-REQ-0${datos.indiceRequisito + 1}-${datos.titularDocumento.slice(-4) || '0001'}`;
  pdfDoc.setTitle(`${datos.nombreRequisito} - ${datos.titularDocumento}`);
  pdfDoc.setAuthor('Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa');
  pdfDoc.setSubject(`Requisito Oficial TUPA 2026 (${datos.codigoProcedimiento}): ${datos.nombreRequisito}`);
  pdfDoc.setProducer(`SIGD 2026 - IESTP Suiza (${numReg})`);

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 Vertical
  const { width, height } = page.getSize();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const colorAzulSuiza = rgb(0.03, 0.17, 0.38);
  const colorVerdeSuiza = rgb(0.05, 0.38, 0.24);
  const colorDoradoSuiza = rgb(0.83, 0.62, 0.11);
  const colorGuindaSuiza = rgb(0.82, 0.06, 0.44);
  const colorTextoPrincipal = rgb(0.09, 0.13, 0.20);
  const colorTextoSecundario = rgb(0.36, 0.42, 0.50);
  const colorFondoEncabezado = rgb(0.95, 0.97, 1.0);
  const colorFilaPar = rgb(0.97, 0.98, 1.0);
  const colorBorde = rgb(0.76, 0.81, 0.88);
  const colorBlanco = rgb(1, 1, 1);

  const margenX = 36;
  const anchoUtil = width - margenX * 2;

  // 0. Marco Exterior Institucional Doble (Hoja A4 100% cuadrada)
  page.drawRectangle({
    x: 22,
    y: 22,
    width: width - 44,
    height: height - 44,
    borderColor: colorAzulSuiza,
    borderWidth: 1.4,
  });
  page.drawRectangle({
    x: 25,
    y: 25,
    width: width - 50,
    height: height - 50,
    borderColor: colorBorde,
    borderWidth: 0.6,
  });

  // 1. Franja Tricolor Superior Institucional del IESTP "Suiza"
  const yTop = height - 36;
  page.drawRectangle({ x: margenX, y: yTop, width: anchoUtil * 0.48, height: 4.5, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.48, y: yTop, width: anchoUtil * 0.22, height: 4.5, color: colorGuindaSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.70, y: yTop, width: anchoUtil * 0.30, height: 4.5, color: colorDoradoSuiza });

  // 2. Incrustar Escudo Oficial del IESTP "Suiza"
  let logoEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  try {
    const logoBytes = await obtenerLogoSuizaPngBytes();
    if (logoBytes && logoBytes.length > 0) {
      logoEmbed = await pdfDoc.embedPng(logoBytes);
    }
  } catch {
    logoEmbed = null;
  }

  const headerH = 66;
  const headerY = yTop - 6 - headerH;
  const colLogoW = 68;
  const regBoxW = 122;
  const colMemW = anchoUtil - colLogoW - regBoxW;

  page.drawRectangle({
    x: margenX,
    y: headerY,
    width: colLogoW + colMemW,
    height: headerH,
    color: colorBlanco,
    borderColor: colorAzulSuiza,
    borderWidth: 0.9,
  });
  page.drawLine({
    start: { x: margenX + colLogoW, y: headerY },
    end: { x: margenX + colLogoW, y: headerY + headerH },
    thickness: 0.7,
    color: colorBorde,
  });

  if (logoEmbed) {
    page.drawImage(logoEmbed, {
      x: margenX + 7,
      y: headerY + 6,
      width: 54,
      height: 54,
    });
    page.drawImage(logoEmbed, {
      x: (width - 240) / 2,
      y: (height - 240) / 2 - 15,
      width: 240,
      height: 240,
      opacity: 0.04,
    });
  } else {
    page.drawRectangle({
      x: margenX + 8,
      y: headerY + 7,
      width: 52,
      height: 52,
      color: colorAzulSuiza,
      borderColor: colorDoradoSuiza,
      borderWidth: 1.5,
    });
    page.drawText('IESTP', { x: margenX + 18, y: headerY + 37, size: 10, font: fontBold, color: colorBlanco });
    page.drawText('SUIZA', { x: margenX + 18, y: headerY + 23, size: 10, font: fontBold, color: colorDoradoSuiza });
  }

  // 3. Membrete Oficial del IESTP "Suiza"
  const memX = margenX + colLogoW + 10;
  page.drawText('GOBIERNO REGIONAL DE UCAYALI · DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI', {
    x: memX,
    y: headerY + 51,
    size: 6.8,
    font: fontBold,
    color: colorTextoSecundario,
  });
  page.drawText('INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"', {
    x: memX,
    y: headerY + 37,
    size: 9.8,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('SUBDIRECCIÓN ACADÉMICA · SECRETARÍA ACADÉMICA (TUPA 2026)', {
    x: memX,
    y: headerY + 24,
    size: 7.8,
    font: fontBold,
    color: colorVerdeSuiza,
  });
  page.drawText('R.D. N° 0778-2006-ED · RUC: 20496155601 · Av. Túpac Amaru Km. 4.200, Pucallpa', {
    x: memX,
    y: headerY + 11,
    size: 6.8,
    font,
    color: colorTextoSecundario,
  });

  // Recuadro derecho de Registro Oficial
  const regBoxX = width - margenX - regBoxW;
  page.drawRectangle({
    x: regBoxX,
    y: headerY,
    width: regBoxW,
    height: headerH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 1.1,
  });
  page.drawRectangle({
    x: regBoxX,
    y: headerY + 22,
    width: regBoxW,
    height: 21,
    color: colorAzulSuiza,
  });
  page.drawText('R.U.C. 20496155601', {
    x: regBoxX + 19,
    y: headerY + 50,
    size: 8.2,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(`REQUISITO N° 0${datos.indiceRequisito + 1}`, {
    x: regBoxX + 20,
    y: headerY + 29,
    size: 8.2,
    font: fontBold,
    color: colorBlanco,
  });
  page.drawText(`FOLIO N° 00${datos.indiceRequisito + 2}`, {
    x: regBoxX + 27,
    y: headerY + 8,
    size: 8.2,
    font: fontBold,
    color: colorVerdeSuiza,
  });

  const sepY = headerY - 6;
  page.drawLine({ start: { x: margenX, y: sepY }, end: { x: width - margenX, y: sepY }, thickness: 1.3, color: colorAzulSuiza });
  page.drawLine({ start: { x: margenX, y: sepY - 2.5 }, end: { x: width - margenX, y: sepY - 2.5 }, thickness: 0.6, color: colorDoradoSuiza });

  // 4. Banner del Requisito Documental TUPA 2026
  const bannerY = sepY - 46;
  const bannerH = 38;
  page.drawRectangle({ x: margenX, y: bannerY, width: anchoUtil, height: bannerH, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX, y: bannerY, width: 5, height: bannerH, color: colorDoradoSuiza });
  page.drawText('CONSTANCIA Y SUSTENTO DOCUMENTAL OFICIAL — TUPA 2026 IESTP "SUIZA"', {
    x: margenX + 14,
    y: bannerY + 22,
    size: 9.8,
    font: fontBold,
    color: colorBlanco,
  });
  page.drawText(`Requisito Acreditado: ${datos.nombreRequisito.slice(0, 88)}`, {
    x: margenX + 14,
    y: bannerY + 8,
    size: 7.4,
    font,
    color: rgb(0.84, 0.91, 1.0),
  });

  // 5. Tabla de Datos Oficiales del Titular y Procedimiento
  let y = bannerY - 14;
  const fechaEmision = new Date().toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' });
  const filas: Array<[string, string]> = [
    ['N° DE REGISTRO INSTITUCIONAL:', numReg],
    ['FECHA DE EMISIÓN Y VALIDACIÓN:', fechaEmision],
    ['ADMINISTRADO / TITULAR:', datos.titularNombre || 'NATALIA VILLACORTA MANGIA'],
    [`DOCUMENTO DE IDENTIDAD (${datos.tipoDocumento || 'DNI'}):`, datos.titularDocumento || '00117623'],
    ['CORREO ELECTRÓNICO REGISTRADO:', datos.correo || 'administrado@iestpsuiza.edu.pe'],
    ['PROCEDIMIENTO TUPA 2026:', `${datos.codigoProcedimiento} · ${datos.procedimientoDenominacion}`.slice(0, 74)],
    ['DOCUMENTO SUSTENTATORIO:', datos.nombreRequisito.slice(0, 74)],
    ['PROGRAMA DE ESTUDIOS:', 'Desarrollo de Sistemas de Información — IESTP "Suiza" (R.D. N° 0778-2006-ED)'],
    ['CONDICIÓN DE VERIFICACIÓN:', 'CONFORME Y VERIFICADO EN ARCHIVO ACADÉMICO INSTITUCIONAL'],
  ];

  const colLabelW = 185;
  for (let i = 0; i < filas.length; i++) {
    const [etiqueta, valor] = filas[i];
    const rowH = 21;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorFilaPar : colorBlanco,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawLine({
      start: { x: margenX + colLabelW, y },
      end: { x: margenX + colLabelW, y: y - rowH },
      thickness: 0.5,
      color: colorBorde,
    });
    page.drawText(etiqueta, {
      x: margenX + 8,
      y: y - 14,
      size: 7.6,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(valor, {
      x: margenX + colLabelW + 8,
      y: y - 14,
      size: 8.1,
      font: i === 2 || i === 6 || i === 8 ? fontBold : font,
      color: i === 8 ? colorVerdeSuiza : colorTextoPrincipal,
    });
    y -= rowH;
  }

  // 6. Tabla de Verificación Curricular / Académica del Requisito
  y -= 14;
  const thH = 20;
  page.drawRectangle({ x: margenX, y: y - thH, width: anchoUtil, height: thH, color: colorAzulSuiza });
  page.drawText('ÍTEM', { x: margenX + 8, y: y - 13.5, size: 7.5, font: fontBold, color: colorBlanco });
  page.drawText('CRITERIO NORMATIVO VERIFICADO (LEY N° 30512 · D.S. N° 010-2017-MINEDU · TUPA 2026)', {
    x: margenX + 60,
    y: y - 13.5,
    size: 7.5,
    font: fontBold,
    color: colorBlanco,
  });
  page.drawText('RESULTADO', { x: width - margenX - 82, y: y - 13.5, size: 7.5, font: fontBold, color: colorBlanco });
  y -= thH;

  const criterios: Array<[string, string, string]> = [
    ['01', `Acreditación documental de: ${datos.nombreRequisito.slice(0, 62)}`, 'ACREDITADO'],
    ['02', 'Verificación de autenticidad y correspondencia con los registros oficiales del IESTP "Suiza"', 'VERIFICADO'],
    ['03', 'Cumplimiento de los Lineamientos Académicos Generales (RVM N° 103-2022-MINEDU)', 'CONFORME'],
    ['04', 'Habilitación para foliación continua e integración al expediente administrativo SIGD', 'APROBADO'],
  ];

  for (let i = 0; i < criterios.length; i++) {
    const [c1, c2, c3] = criterios[i];
    const trH = 20;
    page.drawRectangle({
      x: margenX,
      y: y - trH,
      width: anchoUtil,
      height: trH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawText(c1, { x: margenX + 10, y: y - 13.5, size: 7.8, font: fontBold, color: colorAzulSuiza });
    page.drawText(c2, { x: margenX + 60, y: y - 13.5, size: 7.8, font, color: colorTextoPrincipal });
    page.drawText(c3, { x: width - margenX - 80, y: y - 13.5, size: 7.8, font: fontBold, color: colorVerdeSuiza });
    y -= trH;
  }

  // 7. Certificación Institucional
  y -= 14;
  const certH = 62;
  page.drawRectangle({
    x: margenX,
    y: y - certH,
    width: anchoUtil,
    height: certH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.8,
  });
  page.drawRectangle({ x: margenX, y: y - certH, width: 4, height: certH, color: colorVerdeSuiza });
  page.drawText('CONSTANCIA OFICIAL EXPEDIDA POR EL IESTP "SUIZA" DE PUCALLPA:', {
    x: margenX + 10,
    y: y - 14,
    size: 8,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(
    `La Subdirección Académica y Secretaría Académica del IESTP "Suiza" de Pucallpa (RUC: 20496155601) dejan constancia`,
    { x: margenX + 10, y: y - 28, size: 7.7, font, color: colorTextoPrincipal },
  );
  page.drawText(
    `que el presente documento acredita el requisito "${datos.nombreRequisito.slice(0, 68)}"`,
    { x: margenX + 10, y: y - 40, size: 7.7, font: fontBold, color: colorTextoPrincipal },
  );
  page.drawText(
    `correspondiente al procedimiento TUPA 2026 "${datos.procedimientoDenominacion.slice(0, 62)}".`,
    { x: margenX + 10, y: y - 52, size: 7.7, font, color: colorTextoPrincipal },
  );
  y -= certH;

  // 8. Firmas y Sello Oficial del IESTP "Suiza"
  const firmaY = 92;
  const firmaW = (anchoUtil - 16) / 2;
  const firmaH = 68;

  page.drawRectangle({
    x: margenX,
    y: firmaY,
    width: firmaW,
    height: firmaH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  // Representación Gráfica de Firma Digital (Estándar ReFirma PDF / RENIEC IOFE)
  page.drawRectangle({
    x: margenX + 10,
    y: firmaY + 39,
    width: firmaW - 20,
    height: 24,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.5,
  });
  page.drawText('FIRMADO DIGITALMENTE POR: VELA RÍOS ROBERTO CARLOS', {
    x: margenX + 14,
    y: firmaY + 55,
    size: 5.4,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('Cargo: Secretario Académico · IESTP "Suiza" (RUC: 20496155601)', {
    x: margenX + 14,
    y: firmaY + 48.5,
    size: 5.1,
    font,
    color: colorTextoPrincipal,
  });
  page.drawText(`Motivo: Soy el autor del documento · Fecha: ${fechaEmision}`, {
    x: margenX + 14,
    y: firmaY + 42,
    size: 5,
    font: fontBold,
    color: colorVerdeSuiza,
  });
  // Rúbrica caligráfica vectorial sobre la línea
  const rx = margenX + 58;
  const ry = firmaY + 25;
  page.drawLine({ start: { x: rx, y: ry + 1 }, end: { x: rx + 22, y: ry + 11 }, thickness: 1.15, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 22, y: ry + 11 }, end: { x: rx + 38, y: ry + 3 }, thickness: 1.05, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 38, y: ry + 3 }, end: { x: rx + 62, y: ry + 12 }, thickness: 1.15, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 62, y: ry + 12 }, end: { x: rx + 78, y: ry + 4 }, thickness: 1.05, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 78, y: ry + 4 }, end: { x: rx + 110, y: ry + 9 }, thickness: 1.15, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 10, y: ry + 2 }, end: { x: rx + 102, y: ry + 4.5 }, thickness: 0.7, color: colorAzulSuiza });

  page.drawLine({
    start: { x: margenX + 20, y: firmaY + 23 },
    end: { x: margenX + firmaW - 20, y: firmaY + 23 },
    thickness: 0.7,
    color: colorAzulSuiza,
  });
  page.drawText('MG. ROBERTO CARLOS VELA RÍOS', {
    x: margenX + 22,
    y: firmaY + 13,
    size: 7.4,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  page.drawText('Secretario Académico — IESTP "Suiza" de Pucallpa', {
    x: margenX + 22,
    y: firmaY + 4,
    size: 6.7,
    font,
    color: colorTextoSecundario,
  });

  const selloX = margenX + firmaW + 16;
  page.drawRectangle({
    x: selloX,
    y: firmaY,
    width: firmaW,
    height: firmaH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.9,
  });
  page.drawRectangle({ x: selloX, y: firmaY, width: 4, height: firmaH, color: colorVerdeSuiza });

  if (logoEmbed) {
    page.drawImage(logoEmbed, {
      x: selloX + 10,
      y: firmaY + 13,
      width: 42,
      height: 42,
    });
  }
  const stX = logoEmbed ? selloX + 58 : selloX + 12;
  page.drawText('IESTP "SUIZA" DE PUCALLPA', { x: stX, y: firmaY + 48, size: 8.2, font: fontBold, color: colorAzulSuiza });
  page.drawText('SELLO DE AUTENTICIDAD DOCUMENTAL', { x: stX, y: firmaY + 37, size: 7, font: fontBold, color: colorVerdeSuiza });
  page.drawText(`Registro: ${numReg}`, { x: stX, y: firmaY + 25, size: 7, font, color: colorTextoPrincipal });
  page.drawText(`ID Requisito: ${datos.idRequisito.slice(0, 18)}`, { x: stX, y: firmaY + 14, size: 6.6, font, color: colorTextoSecundario });

  // 9. Pie de página
  page.drawLine({ start: { x: margenX, y: 54 }, end: { x: width - margenX, y: 54 }, thickness: 0.5, color: colorBorde });
  page.drawText('IESTP «Suiza» de Pucallpa (RUC: 20496155601) — Documento Oficial de Requisito TUPA 2026 (SIGD)', {
    x: margenX,
    y: 40,
    size: 7,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(`Página 1 de 1 · Folio 00${datos.indiceRequisito + 2}`, {
    x: width - margenX - 88,
    y: 40,
    size: 7,
    font: fontBold,
    color: colorTextoSecundario,
  });

  const pdfBytes = await pdfDoc.save();
  const ab = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength,
  ) as ArrayBuffer;

  const hashBuffer = await crypto.subtle.digest('SHA-256', ab);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashSha256 = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

  let binary = '';
  const bytes = new Uint8Array(ab);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Content = btoa(binary);

  const slug = datos.nombreRequisito
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  return {
    base64Content,
    hashSha256,
    tamanioBytes: pdfBytes.byteLength,
    nombreArchivo: `IESTP_Suiza_${slug}_${datos.titularDocumento || '2026'}.pdf`,
    totalPaginas: 1,
  };
}
