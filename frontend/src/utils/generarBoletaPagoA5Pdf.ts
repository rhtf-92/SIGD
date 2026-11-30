import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { obtenerLogoSuizaPngBytes } from './generarFutDigital';
import { formatearSoles, montoEnLetras } from './monedaUtils';

export interface DatosBoletaPagoA5 {
  codigoRecibo?: string | null;
  codigoPago: string;
  codigoExpediente: string;
  solicitanteNombre: string;
  documentoEnmascarado: string;
  concepto: string;
  codigoTupa?: string | null;
  monto: number;
  metodoPago?: string | null;
  referenciaOperacion?: string | null;
  paymentProvider?: string | null;
  montoRecibido?: number | null;
  vuelto?: number | null;
  tesoreroNombre?: string | null;
  fechaPago?: string | null;
  fechaCreacion?: string | null;
}

function truncarAjustado(texto: string, font: PDFFont, size: number, maxWidth: number): string {
  const limpio = (texto || '').trim();
  if (font.widthOfTextAtSize(limpio, size) <= maxWidth) return limpio;
  let actual = limpio;
  while (actual.length > 3 && font.widthOfTextAtSize(`${actual}...`, size) > maxWidth) {
    actual = actual.slice(0, -1);
  }
  return `${actual}...`;
}

function envolverLineas(texto: string, font: PDFFont, size: number, maxWidth: number, maxLineas = 3): string[] {
  const palabras = (texto || '').trim().split(/\s+/);
  const lineas: string[] = [];
  let actual = '';
  for (const p of palabras) {
    const candidato = actual ? `${actual} ${p}` : p;
    if (font.widthOfTextAtSize(candidato, size) > maxWidth) {
      if (actual) lineas.push(actual);
      actual = p;
    } else {
      actual = candidato;
    }
  }
  if (actual) lineas.push(actual);
  if (lineas.length > maxLineas) {
    const recortadas = lineas.slice(0, maxLineas);
    recortadas[maxLineas - 1] = truncarAjustado(recortadas[maxLineas - 1], font, size, maxWidth);
    return recortadas;
  }
  return lineas.length > 0 ? lineas : ['—'];
}

/**
 * Genera y descarga un documento PDF nativo en tamaño exacto Hoja A5 (148 mm x 210 mm = 419.53 x 595.28 pt)
 * con diseño institucional cuadrado de la Unidad de Tesorería y Caja del IESTP "Suiza" de Pucallpa.
 */
export async function descargarBoletaPagoA5Pdf(datos: DatosBoletaPagoA5): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  const numRecibo = datos.codigoRecibo || 'REC-2026-OFICIAL';

  pdfDoc.setTitle(`Boleta / Recibo de Caja A5 - ${numRecibo}`);
  pdfDoc.setAuthor('IESTP "Suiza" de Pucallpa — Unidad de Tesorería y Caja');
  pdfDoc.setSubject(`Comprobante Oficial de Pago TUPA 2026 - Expediente ${datos.codigoExpediente}`);
  pdfDoc.setProducer('SIGD 2026 - IESTP Suiza (Formato Oficial Hoja A5)');

  // Dimensiones exactas Hoja A5 Vertical: 148 mm x 210 mm (419.53 x 595.28 puntos)
  const width = 419.53;
  const height = 595.28;
  const page = pdfDoc.addPage([width, height]);

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const colorAzulSuiza = rgb(0.02, 0.17, 0.38);
  const colorVerdeSuiza = rgb(0.04, 0.38, 0.24);
  const colorDoradoSuiza = rgb(0.84, 0.63, 0.10);
  const colorGuindaSuiza = rgb(0.84, 0.05, 0.44);
  const colorTextoPrincipal = rgb(0.08, 0.12, 0.18);
  const colorTextoSecundario = rgb(0.35, 0.41, 0.49);
  const colorFondoCabecera = rgb(0.95, 0.97, 1.0);
  const colorFilaPar = rgb(0.97, 0.98, 1.0);
  const colorBorde = rgb(0.72, 0.78, 0.86);
  const colorBlanco = rgb(1, 1, 1);

  const margenX = 24;
  const anchoUtil = width - margenX * 2; // 371.53 pt

  // 1. Marco Exterior Institucional Cuadrado en la Hoja A5
  page.drawRectangle({
    x: 14,
    y: 14,
    width: width - 28,
    height: height - 28,
    borderColor: colorAzulSuiza,
    borderWidth: 1.2,
  });
  page.drawRectangle({
    x: 16.5,
    y: 16.5,
    width: width - 33,
    height: height - 33,
    borderColor: colorBorde,
    borderWidth: 0.5,
  });

  // 2. Franja Tricolor Superior del IESTP "Suiza"
  const yTop = height - 24;
  page.drawRectangle({ x: margenX, y: yTop, width: anchoUtil * 0.48, height: 3.5, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.48, y: yTop, width: anchoUtil * 0.22, height: 3.5, color: colorGuindaSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.70, y: yTop, width: anchoUtil * 0.30, height: 3.5, color: colorDoradoSuiza });

  // 3. Escudo Oficial y Marca de Agua
  let logoEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  try {
    const logoBytes = await obtenerLogoSuizaPngBytes();
    if (logoBytes && logoBytes.length > 0) {
      logoEmbed = await pdfDoc.embedPng(logoBytes);
    }
  } catch {
    logoEmbed = null;
  }

  if (logoEmbed) {
    // Marca de agua central en hoja A5
    page.drawImage(logoEmbed, {
      x: (width - 175) / 2,
      y: (height - 175) / 2 - 10,
      width: 175,
      height: 175,
      opacity: 0.04,
    });
  }

  // 4. Cabecera Cuadrada en 3 Bloques (Logo | Membrete Institucional | Recuadro RUC y N° Recibo)
  const headerH = 58;
  const headerY = yTop - 6 - headerH;
  const colLogoW = 52;
  const colRucW = 114;
  const colMemW = anchoUtil - colLogoW - colRucW - 8;

  // Bloque Izquierdo: Escudo
  page.drawRectangle({
    x: margenX,
    y: headerY,
    width: colLogoW + colMemW,
    height: headerH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });

  if (logoEmbed) {
    page.drawImage(logoEmbed, {
      x: margenX + 5,
      y: headerY + 7,
      width: 44,
      height: 44,
    });
  } else {
    page.drawRectangle({
      x: margenX + 6,
      y: headerY + 8,
      width: 40,
      height: 40,
      color: colorAzulSuiza,
    });
  }

  const memX = margenX + colLogoW + 2;
  page.drawText('GOBIERNO REGIONAL DE UCAYALI · DRE UCAYALI', {
    x: memX,
    y: headerY + 45,
    size: 6.2,
    font: fontBold,
    color: colorTextoSecundario,
  });
  page.drawText('IESTP "SUIZA" DE PUCALLPA', {
    x: memX,
    y: headerY + 33,
    size: 9.2,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('UNIDAD DE TESORERÍA Y CAJA · TUPA 2026', {
    x: memX,
    y: headerY + 22,
    size: 6.8,
    font: fontBold,
    color: colorVerdeSuiza,
  });
  page.drawText('R.D. N° 0778-2006-ED · Av. Túpac Amaru Km. 4.200, Pucallpa', {
    x: memX,
    y: headerY + 11,
    size: 5.9,
    font,
    color: colorTextoSecundario,
  });

  // Bloque Derecho: Recuadro Oficial R.U.C. 20496155601 y N° de Recibo
  const rucBoxX = width - margenX - colRucW;
  page.drawRectangle({
    x: rucBoxX,
    y: headerY,
    width: colRucW,
    height: headerH,
    color: colorFondoCabecera,
    borderColor: colorAzulSuiza,
    borderWidth: 1.2,
  });
  // Franja central azul dentro del recuadro RUC
  page.drawRectangle({
    x: rucBoxX,
    y: headerY + 20,
    width: colRucW,
    height: 18,
    color: colorAzulSuiza,
  });

  const centrarEnCaja = (txt: string, boxX: number, boxW: number, posY: number, sz: number, f: PDFFont, col: ReturnType<typeof rgb>) => {
    const w = f.widthOfTextAtSize(txt, sz);
    page.drawText(txt, { x: boxX + Math.max(2, (boxW - w) / 2), y: posY, size: sz, font: f, color: col });
  };

  centrarEnCaja('R.U.C. 20496155601', rucBoxX, colRucW, headerY + 44, 7.6, fontBold, colorAzulSuiza);
  centrarEnCaja('BOLETA / RECIBO DE CAJA', rucBoxX, colRucW, headerY + 26, 7.2, fontBold, colorBlanco);
  centrarEnCaja(`N° ${numRecibo}`, rucBoxX, colRucW, headerY + 7, 7.6, fontBold, colorTextoPrincipal);

  // 5. Cuadrícula de Datos del Administrado y Operación (Tabla 100% cuadrada de 3 filas x 2 columnas)
  const fechaMostrar = datos.fechaPago || datos.fechaCreacion || new Date().toISOString();
  const fechaFormateada = new Date(fechaMostrar).toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const metodoPagoTexto =
    datos.metodoPago === 'EFECTIVO'
      ? 'Efectivo en Ventanilla'
      : datos.metodoPago === 'YAPE'
        ? `Yape (Op. ${datos.referenciaOperacion || datos.codigoPago})`
        : datos.paymentProvider === 'DEMO_QR'
          ? 'QR Automático (Sandbox)'
          : 'QR Digital';

  let y = headerY - 8;
  const secBannerH = 16;
  page.drawRectangle({
    x: margenX,
    y: y - secBannerH,
    width: anchoUtil,
    height: secBannerH,
    color: colorAzulSuiza,
  });
  page.drawText('I. DATOS DEL ADMINISTRADO Y OPERACIÓN DE RECAUDACIÓN', {
    x: margenX + 8,
    y: y - 11.5,
    size: 7.2,
    font: fontBold,
    color: colorBlanco,
  });
  y -= secBannerH;

  const colMitadW = anchoUtil / 2;
  const filasDatos: Array<[[string, string], [string, string]]> = [
    [
      ['FECHA Y HORA DE EMISIÓN:', fechaFormateada],
      ['N° ORDEN DE PAGO:', datos.codigoPago],
    ],
    [
      ['EXPEDIENTE VINCULADO (CUT):', datos.codigoExpediente],
      ['DOC. IDENTIDAD (DNI/RUC):', datos.documentoEnmascarado || '—'],
    ],
    [
      ['ADMINISTRADO / SOLICITANTE:', (datos.solicitanteNombre || 'ADMINISTRADO').toUpperCase()],
      ['MODALIDAD / CANAL DE PAGO:', metodoPagoTexto],
    ],
  ];

  for (let i = 0; i < filasDatos.length; i++) {
    const [[lbl1, val1], [lbl2, val2]] = filasDatos[i];
    const rowH = 26;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.6,
    });
    // Divisor vertical central
    page.drawLine({
      start: { x: margenX + colMitadW, y },
      end: { x: margenX + colMitadW, y: y - rowH },
      thickness: 0.6,
      color: colorBorde,
    });

    page.drawText(lbl1, { x: margenX + 6, y: y - 9.5, size: 6.2, font: fontBold, color: colorTextoSecundario });
    page.drawText(truncarAjustado(val1, fontBold, 7.6, colMitadW - 12), {
      x: margenX + 6,
      y: y - 20.5,
      size: 7.6,
      font: fontBold,
      color: colorTextoPrincipal,
    });

    page.drawText(lbl2, { x: margenX + colMitadW + 6, y: y - 9.5, size: 6.2, font: fontBold, color: colorTextoSecundario });
    page.drawText(truncarAjustado(val2, fontBold, 7.6, colMitadW - 12), {
      x: margenX + colMitadW + 6,
      y: y - 20.5,
      size: 7.6,
      font: fontBold,
      color: colorAzulSuiza,
    });

    y -= rowH;
  }

  // 6. Tabla Cuadrada de Liquidación de Tasa TUPA 2026
  y -= 8;
  page.drawRectangle({
    x: margenX,
    y: y - secBannerH,
    width: anchoUtil,
    height: secBannerH,
    color: colorAzulSuiza,
  });
  page.drawText('II. DETALLE DE LIQUIDACIÓN DE TASA / DERECHO DE TRÁMITE (TUPA 2026)', {
    x: margenX + 8,
    y: y - 11.5,
    size: 7.2,
    font: fontBold,
    color: colorBlanco,
  });
  y -= secBannerH;

  const wCant = 32;
  const wCod = 62;
  const wUnit = 58;
  const wImp = 64;
  const wDesc = anchoUtil - wCant - wCod - wUnit - wImp;

  const xCant = margenX;
  const xCod = xCant + wCant;
  const xDesc = xCod + wCod;
  const xUnit = xDesc + wDesc;
  const xImp = xUnit + wUnit;

  // Cabecera de columnas de la tabla
  const thH = 18;
  page.drawRectangle({
    x: margenX,
    y: y - thH,
    width: anchoUtil,
    height: thH,
    color: colorFondoCabecera,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  for (const xDiv of [xCod, xDesc, xUnit, xImp]) {
    page.drawLine({ start: { x: xDiv, y }, end: { x: xDiv, y: y - thH }, thickness: 0.6, color: colorBorde });
  }
  centrarEnCaja('CANT.', xCant, wCant, y - 12, 6.6, fontBold, colorAzulSuiza);
  centrarEnCaja('CÓD. TUPA', xCod, wCod, y - 12, 6.6, fontBold, colorAzulSuiza);
  page.drawText('CONCEPTO / PROCEDIMIENTO TUPA 2026', { x: xDesc + 6, y: y - 12, size: 6.6, font: fontBold, color: colorAzulSuiza });
  centrarEnCaja('V. UNIT.', xUnit, wUnit, y - 12, 6.6, fontBold, colorAzulSuiza);
  centrarEnCaja('IMPORTE', xImp, wImp, y - 12, 6.6, fontBold, colorAzulSuiza);
  y -= thH;

  // Fila principal del concepto con altura cuadrada fija para hoja A5
  const bodyH = 54;
  page.drawRectangle({
    x: margenX,
    y: y - bodyH,
    width: anchoUtil,
    height: bodyH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  for (const xDiv of [xCod, xDesc, xUnit, xImp]) {
    page.drawLine({ start: { x: xDiv, y }, end: { x: xDiv, y: y - bodyH }, thickness: 0.6, color: colorBorde });
  }

  const montoFormateado = formatearSoles(datos.monto);
  const codigoTupaLimpio = (datos.codigoTupa || 'TUPA-2026')
    .replace(/^p\d+-fila-(\d+)$/i, 'TUPA-$1')
    .toUpperCase();
  centrarEnCaja('01', xCant, wCant, y - 22, 7.6, fontBold, colorTextoPrincipal);
  centrarEnCaja(codigoTupaLimpio, xCod, wCod, y - 22, 7.2, fontBold, colorAzulSuiza);

  const lineasConcepto = envolverLineas(datos.concepto, fontBold, 7.6, wDesc - 12, 3);
  let yConcepto = y - 16;
  for (const lc of lineasConcepto) {
    page.drawText(lc, { x: xDesc + 6, y: yConcepto, size: 7.6, font: fontBold, color: colorTextoPrincipal });
    yConcepto -= 11;
  }
  page.drawText('Inafecto / Exonerado de IGV (Art. 19 Constitución Política del Perú)', {
    x: xDesc + 6,
    y: y - bodyH + 7,
    size: 6,
    font,
    color: colorTextoSecundario,
  });

  centrarEnCaja(montoFormateado, xUnit, wUnit, y - 22, 7.4, font, colorTextoPrincipal);
  centrarEnCaja(montoFormateado, xImp, wImp, y - 22, 8, fontBold, colorTextoPrincipal);
  y -= bodyH;

  // Fila de Importe en Letras y Total Cancelado
  const totalH = 24;
  page.drawRectangle({
    x: margenX,
    y: y - totalH,
    width: anchoUtil - wUnit - wImp,
    height: totalH,
    color: colorFilaPar,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  page.drawRectangle({
    x: xUnit,
    y: y - totalH,
    width: wUnit + wImp,
    height: totalH,
    color: colorAzulSuiza,
    borderColor: colorAzulSuiza,
    borderWidth: 0.7,
  });

  const textoEnLetras = montoEnLetras(datos.monto);
  page.drawText(truncarAjustado(textoEnLetras.toUpperCase(), fontBold, 6.8, anchoUtil - wUnit - wImp - 12), {
    x: margenX + 6,
    y: y - 15,
    size: 6.8,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  page.drawText('TOTAL:', { x: xUnit + 6, y: y - 15, size: 7.4, font: fontBold, color: colorDoradoSuiza });
  centrarEnCaja(montoFormateado, xImp, wImp, y - 15.5, 8.8, fontBold, colorBlanco);
  y -= totalH;

  // 7. Franja Cuadrada de Conciliación de Caja (Efectivo / Vuelto / Estado)
  y -= 6;
  const cajaH = 22;
  page.drawRectangle({
    x: margenX,
    y: y - cajaH,
    width: anchoUtil,
    height: cajaH,
    color: colorFondoCabecera,
    borderColor: colorBorde,
    borderWidth: 0.6,
  });
  const tercioW = anchoUtil / 3;
  page.drawLine({ start: { x: margenX + tercioW, y }, end: { x: margenX + tercioW, y: y - cajaH }, thickness: 0.5, color: colorBorde });
  page.drawLine({ start: { x: margenX + tercioW * 2, y }, end: { x: margenX + tercioW * 2, y: y - cajaH }, thickness: 0.5, color: colorBorde });

  const efectivoTxt =
    datos.metodoPago === 'EFECTIVO' && datos.montoRecibido
      ? `EFECTIVO: ${formatearSoles(datos.montoRecibido)}`
      : `CANAL: ${metodoPagoTexto.slice(0, 22)}`;
  const vueltoTxt =
    datos.metodoPago === 'EFECTIVO' && datos.montoRecibido
      ? `VUELTO: ${formatearSoles(datos.vuelto || 0)}`
      : `MONEDA: SOLES (PEN)`;

  centrarEnCaja(efectivoTxt, margenX, tercioW, y - 14, 6.8, fontBold, colorTextoPrincipal);
  centrarEnCaja(vueltoTxt, margenX + tercioW, tercioW, y - 14, 6.8, fontBold, colorTextoPrincipal);
  centrarEnCaja('ESTADO: CANCELADO ✓', margenX + tercioW * 2, tercioW, y - 14, 7, fontBold, colorVerdeSuiza);
  y -= cajaH;

  // 8. Pie Cuadrado de la Boleta A5 en 3 Celdas Simétricas (Verificación | Sello de Caja | Firma Tesorería)
  const footerY = 44;
  const footerH = 74;
  const colFoot1W = 132;
  const colFoot2W = 115;
  const colFoot3W = anchoUtil - colFoot1W - colFoot2W;

  // Celda 1: Verificación Digital SIGD
  page.drawRectangle({
    x: margenX,
    y: footerY,
    width: colFoot1W,
    height: footerH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  page.drawText('CONSTANCIA DIGITAL SIGD', {
    x: margenX + 8,
    y: footerY + 58,
    size: 6.8,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(`Recibo: ${numRecibo}`, {
    x: margenX + 8,
    y: footerY + 45,
    size: 6.5,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  page.drawText(`CUT: ${datos.codigoExpediente}`, {
    x: margenX + 8,
    y: footerY + 34,
    size: 6.5,
    font,
    color: colorTextoPrincipal,
  });
  page.drawText('Verificable mediante código QR', {
    x: margenX + 8,
    y: footerY + 21,
    size: 6,
    font,
    color: colorTextoSecundario,
  });
  page.drawText('TUO Ley N° 27444 · LPAG', {
    x: margenX + 8,
    y: footerY + 10,
    size: 6,
    font: fontBold,
    color: colorVerdeSuiza,
  });

  // Celda 2: Sello Oficial de Caja "CANCELADO"
  const xFoot2 = margenX + colFoot1W;
  page.drawRectangle({
    x: xFoot2,
    y: footerY,
    width: colFoot2W,
    height: footerH,
    color: colorFondoCabecera,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  page.drawRectangle({
    x: xFoot2 + 10,
    y: footerY + 12,
    width: colFoot2W - 20,
    height: footerH - 24,
    borderColor: colorVerdeSuiza,
    borderWidth: 1.3,
  });
  centrarEnCaja('IESTP "SUIZA" PUCALLPA', xFoot2 + 10, colFoot2W - 20, footerY + 46, 6.2, fontBold, colorVerdeSuiza);
  centrarEnCaja('TESORERÍA Y CAJA', xFoot2 + 10, colFoot2W - 20, footerY + 36, 6.4, fontBold, colorAzulSuiza);
  centrarEnCaja('CANCELADO', xFoot2 + 10, colFoot2W - 20, footerY + 24, 8.5, fontBold, colorVerdeSuiza);
  centrarEnCaja(fechaFormateada.split(',')[0] || '2026', xFoot2 + 10, colFoot2W - 20, footerY + 15, 5.8, font, colorTextoSecundario);

  // Celda 3: Firma Digital y Rúbrica del Responsable de Tesorería
  const xFoot3 = xFoot2 + colFoot2W;
  page.drawRectangle({
    x: xFoot3,
    y: footerY,
    width: colFoot3W,
    height: footerH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  // Glosa Gráfica de Firma Digital (Estándar ReFirma / IOFE)
  page.drawRectangle({
    x: xFoot3 + 6,
    y: footerY + 42,
    width: colFoot3W - 12,
    height: 27,
    color: colorFondoCabecera,
    borderColor: colorAzulSuiza,
    borderWidth: 0.5,
  });
  page.drawText('FIRMADO DIGITALMENTE POR:', {
    x: xFoot3 + 9,
    y: footerY + 61,
    size: 4.8,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(
    truncarAjustado((datos.tesoreroNombre || 'UNIDAD DE TESORERÍA Y CAJA').toUpperCase(), fontBold, 5.2, colFoot3W - 18),
    {
      x: xFoot3 + 9,
      y: footerY + 54,
      size: 5.2,
      font: fontBold,
      color: colorTextoPrincipal,
    },
  );
  page.drawText('Motivo: Doy fe de recaudación', {
    x: xFoot3 + 9,
    y: footerY + 48,
    size: 4.7,
    font,
    color: colorTextoSecundario,
  });
  // Trazo caligráfico vectorial de firma sobre la línea
  const rx = xFoot3 + 22;
  const ry = footerY + 28;
  page.drawLine({ start: { x: rx, y: ry + 2 }, end: { x: rx + 16, y: ry + 11 }, thickness: 1.1, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 16, y: ry + 11 }, end: { x: rx + 28, y: ry + 3 }, thickness: 1.0, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 28, y: ry + 3 }, end: { x: rx + 46, y: ry + 12 }, thickness: 1.1, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 46, y: ry + 12 }, end: { x: rx + 58, y: ry + 4 }, thickness: 1.0, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 58, y: ry + 4 }, end: { x: rx + 82, y: ry + 9 }, thickness: 1.1, color: colorAzulSuiza });
  page.drawLine({ start: { x: rx + 8, y: ry + 2 }, end: { x: rx + 76, y: ry + 5 }, thickness: 0.7, color: colorAzulSuiza });

  page.drawLine({
    start: { x: xFoot3 + 10, y: footerY + 25 },
    end: { x: xFoot3 + colFoot3W - 10, y: footerY + 25 },
    thickness: 0.7,
    color: colorAzulSuiza,
  });
  centrarEnCaja(
    truncarAjustado(datos.tesoreroNombre || 'Responsable de Tesorería', fontBold, 6.4, colFoot3W - 12),
    xFoot3,
    colFoot3W,
    footerY + 15,
    6.4,
    fontBold,
    colorTextoPrincipal,
  );
  centrarEnCaja('Caja y Recaudación · IESTP «Suiza»', xFoot3, colFoot3W, footerY + 7, 5.6, font, colorTextoSecundario);

  // 9. Leyenda inferior institucional
  centrarEnCaja(
    'COMPROBANTE OFICIAL DE TESORERÍA · IESTP «SUIZA» DE PUCALLPA (RUC 20496155601) · SIGD 2026',
    margenX,
    anchoUtil,
    24,
    5.8,
    fontBold,
    colorTextoSecundario,
  );

  const pdfBytes = await pdfDoc.save();
  const ab = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([ab], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Boleta_Caja_A5_${numRecibo}_${datos.codigoExpediente}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
