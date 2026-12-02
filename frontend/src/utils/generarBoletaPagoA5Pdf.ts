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
  qrPngBytes?: Uint8Array | null;
}

/**
 * Normaliza cualquier cadena a caracteres 100% compatibles con WinAnsiEncoding (ISO-8859-1)
 * para evitar errores en pdf-lib con espacios estrechos de V8 (\u202F), checks Unicode (✓) o viñetas (•).
 */
export function sanitizarWinAnsi(texto: string): string {
  if (!texto) return '';
  const reemplazado = texto
    .replace(/[\u00A0\u202F\u2007\u2009\t\r\n]+/g, ' ')
    .replace(/[✓✔☑]/g, 'VERIFICADO')
    .replace(/[•●▪◦]/g, '*')
    .replace(/[—–−]/g, '-')
    .replace(/[«»“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...');

  let salida = '';
  for (let i = 0; i < reemplazado.length; i++) {
    const code = reemplazado.charCodeAt(i);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff)) {
      salida += reemplazado[i];
    }
  }
  return salida;
}

/**
 * Convierte un nodo <svg> (por ejemplo de QRCodeSVG) a bytes PNG listos para incrustar en pdf-lib.
 */
export async function convertirSvgElementoAPngBytes(
  svgElement: SVGSVGElement | null | undefined,
  dimensionPx = 220,
): Promise<Uint8Array | null> {
  if (!svgElement || typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  return new Promise<Uint8Array | null>((resolve) => {
    let finalizado = false;
    let blobUrlActiva: string | null = null;
    const concluir = (valor: Uint8Array | null) => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(temporizador);
      if (blobUrlActiva) {
        try {
          URL.revokeObjectURL(blobUrlActiva);
        } catch {
          // ignore
        }
      }
      resolve(valor);
    };
    const temporizador = setTimeout(() => concluir(null), 1200);

    try {
      const serializer = new XMLSerializer();
      let svgMarkup = serializer.serializeToString(svgElement);
      if (!svgMarkup.includes('xmlns=')) {
        svgMarkup = svgMarkup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      }
      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      blobUrlActiva = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = dimensionPx;
          canvas.height = dimensionPx;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            concluir(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, dimensionPx, dimensionPx);
          ctx.drawImage(img, 0, 0, dimensionPx, dimensionPx);
          const dataUrl = canvas.toDataURL('image/png');
          const base64 = dataUrl.split(',')[1];
          if (!base64) {
            concluir(null);
            return;
          }
          const bin = atob(base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          concluir(bytes);
        } catch {
          concluir(null);
        }
      };
      img.onerror = () => concluir(null);
      img.src = blobUrlActiva;
    } catch {
      concluir(null);
    }
  });
}

function truncarAjustado(texto: string, font: PDFFont, size: number, maxWidth: number): string {
  const limpio = sanitizarWinAnsi(texto || '').trim();
  if (!limpio) return '-';
  if (font.widthOfTextAtSize(limpio, size) <= maxWidth) return limpio;
  let actual = limpio;
  while (actual.length > 3 && font.widthOfTextAtSize(`${actual}...`, size) > maxWidth) {
    actual = actual.slice(0, -1);
  }
  return `${actual}...`;
}

function envolverLineas(texto: string, font: PDFFont, size: number, maxWidth: number, maxLineas = 3): string[] {
  const palabras = sanitizarWinAnsi(texto || '').trim().split(/\s+/).filter(Boolean);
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
  return lineas.length > 0 ? lineas : ['-'];
}

/**
 * Construye los bytes binarios del documento PDF nativo en tamaño exacto Hoja A5 (148 mm x 210 mm = 419.53 x 595.28 pt)
 * con diseño institucional cuadrado de la Unidad de Tesorería y Caja del IESTP "Suiza" de Pucallpa.
 */
export async function generarBoletaPagoA5PdfBytes(datos: DatosBoletaPagoA5): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const numRecibo = sanitizarWinAnsi(datos.codigoRecibo || 'REC-2026-OFICIAL') || 'REC-2026-OFICIAL';

  pdfDoc.setTitle(sanitizarWinAnsi(`Boleta / Recibo de Caja A5 - ${numRecibo}`));
  pdfDoc.setAuthor('IESTP "Suiza" de Pucallpa - Unidad de Tesoreria y Caja');
  pdfDoc.setSubject(sanitizarWinAnsi(`Comprobante Oficial de Pago TUPA 2026 - Expediente ${datos.codigoExpediente}`));
  pdfDoc.setProducer('SIGD 2026 - IESTP Suiza (Formato Oficial Hoja A5)');

  // Dimensiones exactas Hoja A5 Vertical: 148 mm x 210 mm (419.53 x 595.28 puntos)
  const width = 419.53;
  const height = 595.28;
  const rawPage = pdfDoc.addPage([width, height]);
  const page = {
    drawRectangle: rawPage.drawRectangle.bind(rawPage),
    drawLine: rawPage.drawLine.bind(rawPage),
    drawEllipse: rawPage.drawEllipse.bind(rawPage),
    drawCircle: rawPage.drawCircle.bind(rawPage),
    drawImage: rawPage.drawImage.bind(rawPage),
    drawText: (text: string, options?: Parameters<typeof rawPage.drawText>[1]) => {
      rawPage.drawText(sanitizarWinAnsi(text), options);
    },
  };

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
    const limpio = sanitizarWinAnsi(txt);
    const w = f.widthOfTextAtSize(limpio, sz);
    page.drawText(limpio, { x: boxX + Math.max(2, (boxW - w) / 2), y: posY, size: sz, font: f, color: col });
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
  centrarEnCaja('ESTADO: CANCELADO (PAGADO)', margenX + tercioW * 2, tercioW, y - 14, 6.6, fontBold, colorVerdeSuiza);
  y -= cajaH;

  // 8. Pie Cuadrado de la Boleta A5 en 3 Celdas Simétricas (Verificación QR | Sello de Caja | Firma Tesorería)
  const footerY = 44;
  const footerH = 74;
  const colFoot1W = 132;
  const colFoot2W = 115;
  const colFoot3W = anchoUtil - colFoot1W - colFoot2W;

  // Celda 1: Verificación Digital SIGD + QR embebido
  page.drawRectangle({
    x: margenX,
    y: footerY,
    width: colFoot1W,
    height: footerH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });

  let qrEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  if (datos.qrPngBytes && datos.qrPngBytes.length > 0) {
    try {
      qrEmbed = await pdfDoc.embedPng(datos.qrPngBytes);
    } catch {
      qrEmbed = null;
    }
  }

  if (qrEmbed) {
    page.drawRectangle({
      x: margenX + 5,
      y: footerY + 13,
      width: 48,
      height: 48,
      color: colorBlanco,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawImage(qrEmbed, {
      x: margenX + 7,
      y: footerY + 15,
      width: 44,
      height: 44,
    });
    const xTxtQr = margenX + 57;
    page.drawText('CONSTANCIA SIGD', {
      x: xTxtQr,
      y: footerY + 55,
      size: 6.1,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(truncarAjustado(numRecibo, fontBold, 5.6, colFoot1W - 61), {
      x: xTxtQr,
      y: footerY + 44,
      size: 5.6,
      font: fontBold,
      color: colorTextoPrincipal,
    });
    page.drawText(truncarAjustado(datos.codigoExpediente, font, 5.5, colFoot1W - 61), {
      x: xTxtQr,
      y: footerY + 34,
      size: 5.5,
      font,
      color: colorTextoPrincipal,
    });
    page.drawText('Valide con QR', {
      x: xTxtQr,
      y: footerY + 23,
      size: 5.4,
      font,
      color: colorTextoSecundario,
    });
    page.drawText('Ley N° 27444', {
      x: xTxtQr,
      y: footerY + 13,
      size: 5.5,
      font: fontBold,
      color: colorVerdeSuiza,
    });
  } else {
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
    page.drawText('Verificable mediante codigo QR', {
      x: margenX + 8,
      y: footerY + 21,
      size: 6,
      font,
      color: colorTextoSecundario,
    });
    page.drawText('TUO Ley N° 27444 - LPAG', {
      x: margenX + 8,
      y: footerY + 10,
      size: 6,
      font: fontBold,
      color: colorVerdeSuiza,
    });
  }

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

  // Celda 3: Sello Oficial de Firma Digital con Escudo Nacional del Perú (Ley N° 27269 / IOFE RENIEC)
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

  const rojoBordeReniec = rgb(0.64, 0.08, 0.11);
  const rojoPeru = rgb(0.85, 0.06, 0.14);
  const celesteVicuna = rgb(0.22, 0.74, 0.97);
  const doradoEscudo = rgb(0.84, 0.67, 0.14);
  const marronVicuna = rgb(0.7, 0.41, 0.12);
  const verdeCorona = rgb(0.11, 0.5, 0.22);

  const boxSelloX = xFoot3 + 4;
  const boxSelloY = footerY + 13;
  const boxSelloW = colFoot3W - 8;
  const boxSelloH = footerH - 18;

  page.drawRectangle({
    x: boxSelloX,
    y: boxSelloY,
    width: boxSelloW,
    height: boxSelloH,
    color: colorBlanco,
    borderColor: rojoBordeReniec,
    borderWidth: 1.15,
  });

  // Escudo Nacional del Perú vectorial a la izquierda del sello
  const escW = 34;
  const ecx = boxSelloX + 18;
  const ecy = boxSelloY + boxSelloH * 0.5;
  const er = 12.5;

  // Banderas laterales rojo-blanco-rojo
  page.drawRectangle({ x: ecx - er * 1.12, y: ecy - er * 0.68, width: 3.2, height: er * 1.32, color: rojoPeru });
  page.drawRectangle({ x: ecx - er * 0.88, y: ecy - er * 0.62, width: 2.6, height: er * 1.2, color: colorBlanco, borderColor: rojoPeru, borderWidth: 0.3 });
  page.drawRectangle({ x: ecx + er * 0.62, y: ecy - er * 0.62, width: 2.6, height: er * 1.2, color: colorBlanco, borderColor: rojoPeru, borderWidth: 0.3 });
  page.drawRectangle({ x: ecx + er * 0.8, y: ecy - er * 0.68, width: 3.2, height: er * 1.32, color: rojoPeru });

  // Corona cívica verde superior
  page.drawEllipse({ x: ecx, y: ecy + er * 0.92, xScale: er * 0.35, yScale: er * 0.16, color: verdeCorona });
  page.drawEllipse({ x: ecx, y: ecy + er * 0.92, xScale: er * 0.18, yScale: er * 0.07, color: colorBlanco });

  // Blazón central tripartito
  const shW = er * 1.35;
  const shH = er * 1.56;
  const shX = ecx - shW / 2;
  const shY = ecy - shH / 2;
  const halfH = shH * 0.48;
  const halfW = shW / 2;

  page.drawRectangle({ x: shX, y: shY, width: shW, height: halfH, color: rojoPeru });
  page.drawEllipse({ x: ecx, y: shY + halfH * 0.5, xScale: shW * 0.22, yScale: halfH * 0.18, color: doradoEscudo });
  page.drawRectangle({ x: shX, y: shY + halfH, width: halfW, height: shH - halfH, color: celesteVicuna });
  page.drawEllipse({ x: shX + halfW * 0.5, y: shY + halfH + (shH - halfH) * 0.45, xScale: halfW * 0.24, yScale: (shH - halfH) * 0.14, color: marronVicuna });
  page.drawRectangle({ x: shX + halfW, y: shY + halfH, width: halfW, height: shH - halfH, color: colorBlanco });
  page.drawCircle({ x: shX + halfW * 1.5, y: shY + halfH + (shH - halfH) * 0.58, size: er * 0.19, color: verdeCorona });
  page.drawLine({ start: { x: shX, y: shY + halfH }, end: { x: shX + shW, y: shY + halfH }, thickness: 0.65, color: doradoEscudo });
  page.drawLine({ start: { x: shX + halfW, y: shY + halfH }, end: { x: shX + halfW, y: shY + shH }, thickness: 0.65, color: doradoEscudo });
  page.drawRectangle({ x: shX, y: shY, width: shW, height: shH, borderColor: doradoEscudo, borderWidth: 0.75 });

  // Glosa oficial FIRMA DIGITAL a la derecha del escudo
  const tx = boxSelloX + escW + 2;
  const maxTxtW = Math.max(30, boxSelloW - escW - 5);
  let ty = boxSelloY + boxSelloH - 8.5;

  page.drawText('FIRMA DIGITAL', {
    x: tx,
    y: ty,
    size: 6.1,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  ty -= 6.2;
  page.drawText('Firmado digitalmente por:', {
    x: tx,
    y: ty,
    size: 4.5,
    font,
    color: colorTextoSecundario,
  });
  ty -= 6.1;
  page.drawText(
    truncarAjustado((datos.tesoreroNombre || 'UNIDAD DE TESORERIA Y CAJA').toUpperCase(), fontBold, 4.8, maxTxtW),
    {
      x: tx,
      y: ty,
      size: 4.8,
      font: fontBold,
      color: colorTextoPrincipal,
    },
  );
  ty -= 5.8;
  page.drawText(truncarAjustado('RUC: 20496155601', fontBold, 4.5, maxTxtW), {
    x: tx,
    y: ty,
    size: 4.5,
    font: fontBold,
    color: colorTextoSecundario,
  });
  ty -= 5.8;
  page.drawText(truncarAjustado(`Fecha: ${fechaFormateada}`, font, 4.4, maxTxtW), {
    x: tx,
    y: ty,
    size: 4.4,
    font,
    color: colorTextoSecundario,
  });
  ty -= 5.8;
  page.drawText(truncarAjustado('Motivo: Conformidad recaudacion', font, 4.4, maxTxtW), {
    x: tx,
    y: ty,
    size: 4.4,
    font,
    color: colorTextoSecundario,
  });
  ty -= 5.8;
  page.drawText(truncarAjustado('Entidad: RENIEC - IESTP Suiza', fontBold, 4.5, maxTxtW), {
    x: tx,
    y: ty,
    size: 4.5,
    font: fontBold,
    color: rojoBordeReniec,
  });

  centrarEnCaja(
    'Sello Electronico de Caja - Ley N 27269',
    xFoot3,
    colFoot3W,
    footerY + 4.5,
    5.1,
    fontBold,
    colorTextoSecundario,
  );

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
  return pdfBytes;
}

/**
 * Genera y descarga un documento PDF nativo en tamaño exacto Hoja A5 (148 mm x 210 mm = 419.53 x 595.28 pt)
 * con diseño institucional cuadrado de la Unidad de Tesorería y Caja del IESTP "Suiza" de Pucallpa.
 */
export async function descargarBoletaPagoA5Pdf(datos: DatosBoletaPagoA5): Promise<void> {
  const numRecibo = (datos.codigoRecibo || 'REC-2026-OFICIAL').replace(/[^A-Za-z0-9_-]/g, '_');
  const codExp = (datos.codigoExpediente || 'EXP').replace(/[^A-Za-z0-9_-]/g, '_');

  let qrPngBytes = datos.qrPngBytes ?? null;
  if (!qrPngBytes && typeof document !== 'undefined') {
    const svgQr = document.querySelector<SVGSVGElement>('[data-qr-boleta-sigd="true"] svg');
    if (svgQr) {
      qrPngBytes = await convertirSvgElementoAPngBytes(svgQr, 220);
    }
  }

  const pdfBytes = await generarBoletaPagoA5PdfBytes({
    ...datos,
    qrPngBytes,
  });

  const ab = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([ab], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Boleta_Caja_A5_${numRecibo}_${codExp}.pdf`;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      if (a.parentNode) a.parentNode.removeChild(a);
    } catch {
      // ignore
    }
    URL.revokeObjectURL(url);
  }, 15000);
}
