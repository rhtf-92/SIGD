import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';
import {
  COLOR_BORDE_SOBRIO,
  COLOR_BORDE_SUAVE,
  COLOR_GRIS_MEDIO,
  COLOR_GRIS_OSCURO,
  COLOR_NEGRO,
  COLOR_VERDE_SOBRIO,
  crearFuentesBasePdf,
  dibujarTextoCentrado,
  dibujarTextoSeguro,
  embeberLogoSuizaPdf,
  envolverLineasPdf,
  formatearFechaHoraPe,
  obtenerLogoSuizaPngBytes,
  sanitizarWinAnsi,
} from './suizaPdfLayout.helper';
import { formatearSoles, montoEnLetras } from './monedaUtils';

export { sanitizarWinAnsi, obtenerLogoSuizaPngBytes };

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

/**
 * Construye los bytes binarios del recibo oficial en Hoja A5 (148 x 210 mm = 419.53 x 595.28 pt)
 * bajo la "Línea Sobria Unificada IESTP Suiza" (sin rellenos azules ni marcos pesados).
 */
export async function generarBoletaPagoA5PdfBytes(datos: DatosBoletaPagoA5): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const numRecibo = sanitizarWinAnsi(datos.codigoRecibo || 'REC-2026-OFICIAL') || 'REC-2026-OFICIAL';

  pdfDoc.setTitle(sanitizarWinAnsi(`Boleta / Recibo de Caja A5 - ${numRecibo}`));
  pdfDoc.setAuthor('IESTP "Suiza" de Pucallpa - Unidad de Tesoreria y Caja');
  pdfDoc.setSubject(sanitizarWinAnsi(`Comprobante Oficial de Pago TUPA 2026 - Expediente ${datos.codigoExpediente}`));
  pdfDoc.setProducer('SIGD 2026 - IESTP Suiza (Formato Oficial Hoja A5)');

  const width = 419.53;
  const height = 595.28;
  const page = pdfDoc.addPage([width, height]);
  const { fontRegular, fontBold } = await crearFuentesBasePdf(pdfDoc);
  const logoImg = await embeberLogoSuizaPdf(pdfDoc);

  const margenX = 24;
  const anchoUtil = width - margenX * 2; // 371.53 pt
  let y = height - 24;

  // 1. Cabecera sobria IESTP Suiza + Recuadro RUC / Recibo (fondo blanco, cero rellenos pesados)
  const colRucW = 116;
  const headerH = 54;
  const headerY = y - headerH;

  if (logoImg) {
    page.drawImage(logoImg, {
      x: margenX,
      y: headerY + 9,
      width: 38,
      height: 38,
    });
  } else {
    page.drawRectangle({
      x: margenX,
      y: headerY + 10,
      width: 36,
      height: 36,
      borderColor: COLOR_NEGRO,
      borderWidth: 0.9,
    });
    dibujarTextoSeguro(page, 'IESTP', { x: margenX + 5, y: headerY + 25, size: 7.5, font: fontBold, color: COLOR_NEGRO });
  }

  const memX = margenX + 44;
  dibujarTextoSeguro(page, 'IESTP "SUIZA" DE PUCALLPA', {
    x: memX,
    y: headerY + 41,
    size: 8.8,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoSeguro(page, 'UNIDAD DE TESORERÍA Y CAJA', {
    x: memX,
    y: headerY + 30,
    size: 7.0,
    font: fontBold,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(page, 'R.D. N° 0778-2006-ED · Gestión Pública · TUPA 2026', {
    x: memX,
    y: headerY + 20,
    size: 5.9,
    font: fontRegular,
    color: COLOR_GRIS_MEDIO,
  });
  dibujarTextoSeguro(page, 'Av. Túpac Amaru Km. 4.200, Callería - Pucallpa', {
    x: memX,
    y: headerY + 10,
    size: 5.8,
    font: fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  const rucBoxX = width - margenX - colRucW;
  page.drawRectangle({
    x: rucBoxX,
    y: headerY + 4,
    width: colRucW,
    height: headerH - 4,
    borderColor: COLOR_BORDE_SOBRIO,
    borderWidth: 0.85,
  });
  page.drawLine({
    start: { x: rucBoxX, y: headerY + 35 },
    end: { x: rucBoxX + colRucW, y: headerY + 35 },
    thickness: 0.55,
    color: COLOR_BORDE_SOBRIO,
  });
  page.drawLine({
    start: { x: rucBoxX, y: headerY + 20 },
    end: { x: rucBoxX + colRucW, y: headerY + 20 },
    thickness: 0.55,
    color: COLOR_BORDE_SOBRIO,
  });

  dibujarTextoCentrado(page, 'R.U.C. 20496155601', {
    boxX: rucBoxX,
    boxW: colRucW,
    y: headerY + 41,
    size: 7.4,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoCentrado(page, 'BOLETA / RECIBO DE CAJA', {
    boxX: rucBoxX,
    boxW: colRucW,
    y: headerY + 25,
    size: 6.8,
    font: fontBold,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoCentrado(page, `N° ${numRecibo}`, {
    boxX: rucBoxX,
    boxW: colRucW,
    y: headerY + 9,
    size: 7.5,
    font: fontBold,
    color: COLOR_NEGRO,
  });

  // Doble línea horizontal negra separadora
  const ruleY = headerY - 2;
  page.drawLine({ start: { x: margenX, y: ruleY }, end: { x: width - margenX, y: ruleY }, thickness: 1.3, color: COLOR_NEGRO });
  page.drawLine({ start: { x: margenX, y: ruleY - 2.5 }, end: { x: width - margenX, y: ruleY - 2.5 }, thickness: 0.5, color: COLOR_BORDE_SOBRIO });

  // 2. Sección I: Datos del administrado y recaudación
  const fechaMostrar = datos.fechaPago || datos.fechaCreacion || new Date().toISOString();
  const fechaFormateada = formatearFechaHoraPe(fechaMostrar);
  const metodoPagoTexto =
    datos.metodoPago === 'EFECTIVO'
      ? 'Efectivo en Ventanilla'
      : datos.metodoPago === 'YAPE'
        ? `Yape (Op. ${datos.referenciaOperacion || datos.codigoPago})`
        : datos.paymentProvider === 'DEMO_QR'
          ? 'QR Automático (Sandbox)'
          : 'QR Digital';

  y = ruleY - 14;
  dibujarTextoSeguro(page, 'I. DATOS DEL ADMINISTRADO Y OPERACIÓN DE RECAUDACIÓN', {
    x: margenX,
    y,
    size: 7.4,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  y -= 4;
  page.drawLine({ start: { x: margenX, y }, end: { x: width - margenX, y }, thickness: 0.8, color: COLOR_NEGRO });
  y -= 4;

  const colMitadW = anchoUtil / 2;
  const filasDatos: Array<[[string, string], [string, string]]> = [
    [
      ['FECHA Y HORA DE EMISIÓN:', fechaFormateada],
      ['N.° ORDEN DE PAGO:', datos.codigoPago],
    ],
    [
      ['EXPEDIENTE VINCULADO (CUT):', datos.codigoExpediente],
      ['DOC. IDENTIDAD (DNI/RUC):', datos.documentoEnmascarado || '-'],
    ],
    [
      ['ADMINISTRADO / SOLICITANTE:', (datos.solicitanteNombre || 'ADMINISTRADO').toUpperCase()],
      ['MODALIDAD / CANAL DE PAGO:', metodoPagoTexto],
    ],
  ];

  for (const [[lbl1, val1], [lbl2, val2]] of filasDatos) {
    const rowH = 26;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      borderColor: COLOR_BORDE_SUAVE,
      borderWidth: 0.55,
    });
    page.drawLine({
      start: { x: margenX + colMitadW, y },
      end: { x: margenX + colMitadW, y: y - rowH },
      thickness: 0.5,
      color: COLOR_BORDE_SUAVE,
    });

    dibujarTextoSeguro(page, lbl1, { x: margenX + 6, y: y - 9.5, size: 6.0, font: fontBold, color: COLOR_GRIS_MEDIO });
    dibujarTextoSeguro(page, truncarAjustado(val1, fontBold, 7.4, colMitadW - 12), {
      x: margenX + 6,
      y: y - 20.5,
      size: 7.4,
      font: fontBold,
      color: COLOR_NEGRO,
    });

    dibujarTextoSeguro(page, lbl2, { x: margenX + colMitadW + 6, y: y - 9.5, size: 6.0, font: fontBold, color: COLOR_GRIS_MEDIO });
    dibujarTextoSeguro(page, truncarAjustado(val2, fontBold, 7.4, colMitadW - 12), {
      x: margenX + colMitadW + 6,
      y: y - 20.5,
      size: 7.4,
      font: fontBold,
      color: COLOR_NEGRO,
    });

    y -= rowH;
  }

  // 3. Sección II: Liquidación de Tasa TUPA 2026
  y -= 14;
  dibujarTextoSeguro(page, 'II. DETALLE DE LIQUIDACIÓN DE TASA / DERECHO DE TRÁMITE', {
    x: margenX,
    y,
    size: 7.4,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  y -= 4;
  page.drawLine({ start: { x: margenX, y }, end: { x: width - margenX, y }, thickness: 0.8, color: COLOR_NEGRO });
  y -= 4;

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

  const thH = 18;
  page.drawRectangle({
    x: margenX,
    y: y - thH,
    width: anchoUtil,
    height: thH,
    borderColor: COLOR_BORDE_SOBRIO,
    borderWidth: 0.75,
  });
  for (const xDiv of [xCod, xDesc, xUnit, xImp]) {
    page.drawLine({ start: { x: xDiv, y }, end: { x: xDiv, y: y - thH }, thickness: 0.55, color: COLOR_BORDE_SUAVE });
  }
  dibujarTextoCentrado(page, 'CANT.', { boxX: xCant, boxW: wCant, y: y - 12, size: 6.5, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, 'CÓD. TUPA', { boxX: xCod, boxW: wCod, y: y - 12, size: 6.5, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoSeguro(page, 'CONCEPTO / PROCEDIMIENTO TUPA', { x: xDesc + 6, y: y - 12, size: 6.5, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, 'V. UNIT.', { boxX: xUnit, boxW: wUnit, y: y - 12, size: 6.5, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, 'IMPORTE', { boxX: xImp, boxW: wImp, y: y - 12, size: 6.5, font: fontBold, color: COLOR_NEGRO });
  y -= thH;

  const bodyH = 54;
  page.drawRectangle({
    x: margenX,
    y: y - bodyH,
    width: anchoUtil,
    height: bodyH,
    borderColor: COLOR_BORDE_SUAVE,
    borderWidth: 0.65,
  });
  for (const xDiv of [xCod, xDesc, xUnit, xImp]) {
    page.drawLine({ start: { x: xDiv, y }, end: { x: xDiv, y: y - bodyH }, thickness: 0.55, color: COLOR_BORDE_SUAVE });
  }

  const montoFormateado = formatearSoles(datos.monto);
  const codigoTupaLimpio = (datos.codigoTupa || 'TUPA-2026').replace(/^p\d+-fila-(\d+)$/i, 'TUPA-$1').toUpperCase();
  dibujarTextoCentrado(page, '01', { boxX: xCant, boxW: wCant, y: y - 22, size: 7.6, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, codigoTupaLimpio, { boxX: xCod, boxW: wCod, y: y - 22, size: 7.0, font: fontBold, color: COLOR_GRIS_OSCURO });

  const lineasConcepto = envolverLineasPdf(datos.concepto, fontBold, 7.6, wDesc - 12).slice(0, 3);
  let yConcepto = y - 15;
  for (const lc of lineasConcepto) {
    dibujarTextoSeguro(page, lc, { x: xDesc + 6, y: yConcepto, size: 7.6, font: fontBold, color: COLOR_NEGRO });
    yConcepto -= 10.5;
  }
  dibujarTextoSeguro(page, 'Inafecto / Exonerado de IGV (Art. 19 Const. Pol. Perú)', {
    x: xDesc + 6,
    y: y - bodyH + 6.5,
    size: 5.9,
    font: fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  dibujarTextoCentrado(page, montoFormateado, { boxX: xUnit, boxW: wUnit, y: y - 22, size: 7.4, font: fontRegular, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, montoFormateado, { boxX: xImp, boxW: wImp, y: y - 22, size: 8.0, font: fontBold, color: COLOR_NEGRO });
  y -= bodyH;

  // Fila de Importe en Letras y Total (borde sobrio sin relleno negro/azul)
  const totalH = 24;
  page.drawRectangle({
    x: margenX,
    y: y - totalH,
    width: anchoUtil - wUnit - wImp,
    height: totalH,
    borderColor: COLOR_BORDE_SUAVE,
    borderWidth: 0.65,
  });
  page.drawRectangle({
    x: xUnit,
    y: y - totalH,
    width: wUnit + wImp,
    height: totalH,
    borderColor: COLOR_NEGRO,
    borderWidth: 0.9,
  });

  const textoEnLetras = montoEnLetras(datos.monto);
  dibujarTextoSeguro(page, truncarAjustado(textoEnLetras.toUpperCase(), fontBold, 6.7, anchoUtil - wUnit - wImp - 12), {
    x: margenX + 6,
    y: y - 15,
    size: 6.7,
    font: fontBold,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(page, 'TOTAL:', { x: xUnit + 6, y: y - 15, size: 7.5, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, montoFormateado, { boxX: xImp, boxW: wImp, y: y - 15.5, size: 8.8, font: fontBold, color: COLOR_NEGRO });
  y -= totalH;

  // 4. Franja de conciliación de caja
  y -= 8;
  const cajaH = 22;
  page.drawRectangle({
    x: margenX,
    y: y - cajaH,
    width: anchoUtil,
    height: cajaH,
    borderColor: COLOR_BORDE_SUAVE,
    borderWidth: 0.6,
  });
  const tercioW = anchoUtil / 3;
  page.drawLine({ start: { x: margenX + tercioW, y }, end: { x: margenX + tercioW, y: y - cajaH }, thickness: 0.5, color: COLOR_BORDE_SUAVE });
  page.drawLine({ start: { x: margenX + tercioW * 2, y }, end: { x: margenX + tercioW * 2, y: y - cajaH }, thickness: 0.5, color: COLOR_BORDE_SUAVE });

  const efectivoTxt =
    datos.metodoPago === 'EFECTIVO' && datos.montoRecibido
      ? `EFECTIVO: ${formatearSoles(datos.montoRecibido)}`
      : `CANAL: ${metodoPagoTexto.slice(0, 22)}`;
  const vueltoTxt =
    datos.metodoPago === 'EFECTIVO' && datos.montoRecibido
      ? `VUELTO: ${formatearSoles(datos.vuelto || 0)}`
      : 'MONEDA: SOLES (PEN)';

  dibujarTextoCentrado(page, efectivoTxt, { boxX: margenX, boxW: tercioW, y: y - 14, size: 6.7, font: fontBold, color: COLOR_GRIS_OSCURO });
  dibujarTextoCentrado(page, vueltoTxt, { boxX: margenX + tercioW, boxW: tercioW, y: y - 14, size: 6.7, font: fontBold, color: COLOR_GRIS_OSCURO });
  dibujarTextoCentrado(page, 'ESTADO: CANCELADO (PAGADO)', {
    boxX: margenX + tercioW * 2,
    boxW: tercioW,
    y: y - 14,
    size: 6.5,
    font: fontBold,
    color: COLOR_VERDE_SOBRIO,
  });

  // 5. Pie en 3 celdas limpias (QR | Sello CANCELADO | Constancia Tesorería)
  const footerY = 44;
  const footerH = 74;
  const colFoot1W = 132;
  const colFoot2W = 115;
  const colFoot3W = anchoUtil - colFoot1W - colFoot2W;

  page.drawRectangle({ x: margenX, y: footerY, width: colFoot1W, height: footerH, borderColor: COLOR_BORDE_SUAVE, borderWidth: 0.65 });

  let qrEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  if (datos.qrPngBytes && datos.qrPngBytes.length > 0) {
    try {
      qrEmbed = await pdfDoc.embedPng(datos.qrPngBytes);
    } catch {
      qrEmbed = null;
    }
  }

  if (qrEmbed) {
    page.drawRectangle({ x: margenX + 5, y: footerY + 13, width: 48, height: 48, borderColor: COLOR_BORDE_SUAVE, borderWidth: 0.5 });
    page.drawImage(qrEmbed, { x: margenX + 7, y: footerY + 15, width: 44, height: 44 });
    const xTxtQr = margenX + 57;
    dibujarTextoSeguro(page, 'CONSTANCIA SIGD', { x: xTxtQr, y: footerY + 55, size: 6.0, font: fontBold, color: COLOR_NEGRO });
    dibujarTextoSeguro(page, truncarAjustado(numRecibo, fontBold, 5.5, colFoot1W - 61), {
      x: xTxtQr,
      y: footerY + 44,
      size: 5.5,
      font: fontBold,
      color: COLOR_GRIS_OSCURO,
    });
    dibujarTextoSeguro(page, truncarAjustado(datos.codigoExpediente, fontRegular, 5.4, colFoot1W - 61), {
      x: xTxtQr,
      y: footerY + 34,
      size: 5.4,
      font: fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    dibujarTextoSeguro(page, 'Valide con QR', { x: xTxtQr, y: footerY + 23, size: 5.3, font: fontRegular, color: COLOR_GRIS_MEDIO });
    dibujarTextoSeguro(page, 'Ley N° 27444', { x: xTxtQr, y: footerY + 13, size: 5.4, font: fontBold, color: COLOR_VERDE_SOBRIO });
  } else {
    dibujarTextoSeguro(page, 'CONSTANCIA DIGITAL SIGD', { x: margenX + 8, y: footerY + 58, size: 6.6, font: fontBold, color: COLOR_NEGRO });
    dibujarTextoSeguro(page, `Recibo: ${numRecibo}`, { x: margenX + 8, y: footerY + 45, size: 6.3, font: fontBold, color: COLOR_GRIS_OSCURO });
    dibujarTextoSeguro(page, `CUT: ${datos.codigoExpediente}`, { x: margenX + 8, y: footerY + 34, size: 6.3, font: fontRegular, color: COLOR_GRIS_OSCURO });
    dibujarTextoSeguro(page, 'Verificable mediante código QR', { x: margenX + 8, y: footerY + 21, size: 5.8, font: fontRegular, color: COLOR_GRIS_MEDIO });
    dibujarTextoSeguro(page, 'TUO Ley N° 27444 - LPAG', { x: margenX + 8, y: footerY + 10, size: 5.8, font: fontBold, color: COLOR_VERDE_SOBRIO });
  }

  const xFoot2 = margenX + colFoot1W;
  page.drawRectangle({ x: xFoot2, y: footerY, width: colFoot2W, height: footerH, borderColor: COLOR_BORDE_SUAVE, borderWidth: 0.65 });
  page.drawRectangle({
    x: xFoot2 + 10,
    y: footerY + 12,
    width: colFoot2W - 20,
    height: footerH - 24,
    borderColor: COLOR_VERDE_SOBRIO,
    borderWidth: 1.1,
  });
  dibujarTextoCentrado(page, 'IESTP "SUIZA" PUCALLPA', { boxX: xFoot2 + 10, boxW: colFoot2W - 20, y: footerY + 46, size: 6.0, font: fontBold, color: COLOR_VERDE_SOBRIO });
  dibujarTextoCentrado(page, 'TESORERÍA Y CAJA', { boxX: xFoot2 + 10, boxW: colFoot2W - 20, y: footerY + 36, size: 6.2, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoCentrado(page, 'CANCELADO', { boxX: xFoot2 + 10, boxW: colFoot2W - 20, y: footerY + 24, size: 8.4, font: fontBold, color: COLOR_VERDE_SOBRIO });
  dibujarTextoCentrado(page, fechaFormateada.split(',')[0] || '2026', {
    boxX: xFoot2 + 10,
    boxW: colFoot2W - 20,
    y: footerY + 15,
    size: 5.7,
    font: fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  const xFoot3 = xFoot2 + colFoot2W;
  page.drawRectangle({ x: xFoot3, y: footerY, width: colFoot3W, height: footerH, borderColor: COLOR_BORDE_SUAVE, borderWidth: 0.65 });
  dibujarTextoSeguro(page, 'CONSTANCIA DE CAJA (SIGD)', { x: xFoot3 + 8, y: footerY + 60, size: 5.2, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoSeguro(page, truncarAjustado((datos.tesoreroNombre || 'UNIDAD DE TESORERIA Y CAJA').toUpperCase(), fontBold, 5.4, colFoot3W - 16), {
    x: xFoot3 + 8,
    y: footerY + 50,
    size: 5.4,
    font: fontBold,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(page, 'Recaudación registrada (sin PAdES)', { x: xFoot3 + 8, y: footerY + 41, size: 4.8, font: fontRegular, color: COLOR_GRIS_MEDIO });
  page.drawLine({
    start: { x: xFoot3 + 10, y: footerY + 25 },
    end: { x: xFoot3 + colFoot3W - 10, y: footerY + 25 },
    thickness: 0.55,
    color: COLOR_BORDE_SOBRIO,
  });
  dibujarTextoCentrado(page, datos.tesoreroNombre || 'Responsable de Tesorería', {
    boxX: xFoot3,
    boxW: colFoot3W,
    y: footerY + 15,
    size: 6.0,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoCentrado(page, 'Caja y Recaudación - IESTP Suiza', {
    boxX: xFoot3,
    boxW: colFoot3W,
    y: footerY + 6.5,
    size: 5.3,
    font: fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  page.drawLine({
    start: { x: margenX, y: 34 },
    end: { x: width - margenX, y: 34 },
    thickness: 0.45,
    color: COLOR_BORDE_SUAVE,
  });
  dibujarTextoCentrado(page, 'COMPROBANTE OFICIAL DE TESORERÍA · IESTP "SUIZA" (RUC 20496155601) · SIGD 2026', {
    boxX: margenX,
    boxW: anchoUtil,
    y: 23,
    size: 5.7,
    font: fontBold,
    color: COLOR_GRIS_MEDIO,
  });

  void rgb;
  return pdfDoc.save();
}

/**
 * Genera y descarga el PDF nativo en formato Hoja A5 (148 x 210 mm).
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
