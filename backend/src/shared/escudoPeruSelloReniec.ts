import { rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export interface OpcionesSelloFirmaReniecPdf {
  x: number;
  y: number;
  width: number;
  height: number;
  firmanteNombre: string;
  firmanteDni?: string;
  motivo?: string;
  entidad?: string;
  fechaTexto?: string;
  font: PDFFont;
  fontBold: PDFFont;
}

function limpiarTextoPdf(valor: string): string {
  return (valor || '')
    .normalize('NFC')
    .replace(/[\u202F\u00A0]/g, ' ')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '')
    .trim();
}

/**
 * Dibuja en PDF el Escudo Nacional del Perú vectorial oficial (pabellones rojo-blanco-rojo,
 * corona cívica verde y escudo tripartito: vicuña sobre celeste, árbol de la quina sobre blanco
 * y cornucopia dorada sobre gules) junto a la glosa oficial de FIRMA DIGITAL estilo RENIEC / ReFirma.
 */
export function dibujarSelloFirmaDigitalReniecPdf(
  page: PDFPage,
  opts: OpcionesSelloFirmaReniecPdf,
): void {
  const { x, y, width, height, font, fontBold } = opts;

  const rojoBorde = rgb(0.64, 0.08, 0.11); // #A3141C (borde oficial estampa RENIEC)
  const rojoPeru = rgb(0.84, 0.06, 0.14); // #D61024
  const blanco = rgb(1, 1, 1);
  const celeste = rgb(0.18, 0.62, 0.89); // #2E9EE3 (campo de la vicuña)
  const dorado = rgb(0.86, 0.66, 0.11); // #DBA81C
  const marronVicuna = rgb(0.66, 0.42, 0.12);
  const verdeCorona = rgb(0.11, 0.49, 0.22);
  const negroTexto = rgb(0.08, 0.1, 0.14);
  const grisTexto = rgb(0.22, 0.26, 0.32);

  // 1. Marco exterior blanco con borde carmesí oficial RENIEC
  page.drawRectangle({
    x,
    y,
    width,
    height,
    color: blanco,
    borderColor: rojoBorde,
    borderWidth: 1.35,
  });

  // 2. Zona izquierda (~33% del ancho): Escudo Nacional del Perú vectorial
  const zonaEscudoW = Math.min(height * 1.05, width * 0.34);
  const cx = x + zonaEscudoW * 0.52;
  const cy = y + height * 0.49;
  const r = Math.min(zonaEscudoW, height) * 0.36;

  // Pabellones / banderas laterales rojo-blanco-rojo detrás del escudo
  const bandW = r * 0.52;
  const bandH = r * 1.42;
  // Izquierda (roja exterior + blanca interior + roja base)
  page.drawRectangle({
    x: cx - r * 1.18,
    y: cy - bandH * 0.52,
    width: bandW * 0.45,
    height: bandH,
    color: rojoPeru,
  });
  page.drawRectangle({
    x: cx - r * 0.95,
    y: cy - bandH * 0.48,
    width: bandW * 0.38,
    height: bandH * 0.92,
    color: blanco,
    borderColor: rojoPeru,
    borderWidth: 0.4,
  });
  // Derecha (blanca interior + roja exterior)
  page.drawRectangle({
    x: cx + r * 0.57,
    y: cy - bandH * 0.48,
    width: bandW * 0.38,
    height: bandH * 0.92,
    color: blanco,
    borderColor: rojoPeru,
    borderWidth: 0.4,
  });
  page.drawRectangle({
    x: cx + r * 0.73,
    y: cy - bandH * 0.52,
    width: bandW * 0.45,
    height: bandH,
    color: rojoPeru,
  });

  // Lazo inferior bicolor
  page.drawRectangle({
    x: cx - r * 0.45,
    y: cy - r * 1.02,
    width: r * 0.9,
    height: r * 0.16,
    color: rojoPeru,
  });

  // Corona cívica de encina (parte superior central)
  page.drawEllipse({
    x: cx,
    y: cy + r * 0.95,
    xScale: r * 0.36,
    yScale: r * 0.16,
    color: verdeCorona,
  });
  page.drawEllipse({
    x: cx,
    y: cy + r * 0.95,
    xScale: r * 0.19,
    yScale: r * 0.08,
    color: blanco,
  });

  // Cuerpo central del Escudo (blazón con filete dorado)
  const shW = r * 1.44;
  const shH = r * 1.66;
  const shX = cx - shW / 2;
  const shY = cy - shH / 2;

  page.drawRectangle({
    x: shX - 1,
    y: shY - 1,
    width: shW + 2,
    height: shH + 2,
    color: dorado,
  });

  // Mitad inferior roja (Campo de Gules con Cornucopia de Oro)
  const mitadH = shH * 0.48;
  page.drawRectangle({
    x: shX,
    y: shY,
    width: shW,
    height: mitadH,
    color: rojoPeru,
  });

  // Cornucopia dorada + monedas de oro derramándose
  page.drawEllipse({
    x: cx - shW * 0.05,
    y: shY + mitadH * 0.52,
    xScale: shW * 0.24,
    yScale: mitadH * 0.2,
    color: dorado,
  });
  page.drawCircle({ x: cx + shW * 0.16, y: shY + mitadH * 0.36, size: r * 0.07, color: dorado });
  page.drawCircle({ x: cx + shW * 0.24, y: shY + mitadH * 0.28, size: r * 0.06, color: dorado });
  page.drawCircle({ x: cx + shW * 0.08, y: shY + mitadH * 0.24, size: r * 0.06, color: dorado });

  // Cuartel superior izquierdo celeste (Vicuña)
  const topY = shY + mitadH;
  const topH = shH - mitadH;
  const halfW = shW / 2;
  page.drawRectangle({
    x: shX,
    y: topY,
    width: halfW,
    height: topH,
    color: celeste,
  });
  // Silueta estilizada de la Vicuña
  const vx = shX + halfW * 0.48;
  const vy = topY + topH * 0.42;
  page.drawEllipse({
    x: vx,
    y: vy,
    xScale: halfW * 0.24,
    yScale: topH * 0.13,
    color: marronVicuna,
  });
  page.drawLine({
    start: { x: vx + halfW * 0.14, y: vy + topH * 0.05 },
    end: { x: vx + halfW * 0.22, y: vy + topH * 0.34 },
    thickness: Math.max(1.1, r * 0.09),
    color: marronVicuna,
  });
  page.drawCircle({
    x: vx + halfW * 0.24,
    y: vy + topH * 0.36,
    size: r * 0.07,
    color: marronVicuna,
  });
  page.drawLine({
    start: { x: vx - halfW * 0.14, y: vy - topH * 0.08 },
    end: { x: vx - halfW * 0.16, y: topY + topH * 0.14 },
    thickness: Math.max(0.8, r * 0.06),
    color: marronVicuna,
  });
  page.drawLine({
    start: { x: vx + halfW * 0.12, y: vy - topH * 0.08 },
    end: { x: vx + halfW * 0.14, y: topY + topH * 0.14 },
    thickness: Math.max(0.8, r * 0.06),
    color: marronVicuna,
  });

  // Cuartel superior derecho blanco (Árbol de la Quina)
  page.drawRectangle({
    x: shX + halfW,
    y: topY,
    width: halfW,
    height: topH,
    color: blanco,
  });
  const qx = shX + halfW * 1.5;
  const qy = topY + topH * 0.56;
  page.drawLine({
    start: { x: qx, y: topY + topH * 0.14 },
    end: { x: qx, y: qy },
    thickness: Math.max(1, r * 0.08),
    color: marronVicuna,
  });
  page.drawCircle({ x: qx, y: qy + topH * 0.08, size: r * 0.18, color: verdeCorona });
  page.drawCircle({ x: qx - halfW * 0.14, y: qy, size: r * 0.13, color: verdeCorona });
  page.drawCircle({ x: qx + halfW * 0.14, y: qy, size: r * 0.13, color: verdeCorona });

  // Líneas divisorias doradas del escudo
  page.drawLine({
    start: { x: shX, y: topY },
    end: { x: shX + shW, y: topY },
    thickness: 0.85,
    color: dorado,
  });
  page.drawLine({
    start: { x: shX + halfW, y: topY },
    end: { x: shX + halfW, y: shY + shH },
    thickness: 0.85,
    color: dorado,
  });
  page.drawRectangle({
    x: shX,
    y: shY,
    width: shW,
    height: shH,
    borderColor: dorado,
    borderWidth: 0.9,
  });

  // Ramas laterales de palma y laurel
  page.drawLine({
    start: { x: cx - r * 0.88, y: cy - r * 0.72 },
    end: { x: cx - r * 0.95, y: cy + r * 0.35 },
    thickness: 1.0,
    color: verdeCorona,
  });
  page.drawLine({
    start: { x: cx + r * 0.88, y: cy - r * 0.72 },
    end: { x: cx + r * 0.95, y: cy + r * 0.35 },
    thickness: 1.0,
    color: verdeCorona,
  });

  // 3. Zona derecha: Texto oficial FIRMA DIGITAL (estándar RENIEC / IOFE)
  const tx = x + zonaEscudoW + 4;
  const maxTextW = Math.max(40, width - zonaEscudoW - 9);

  const ahoraLima = new Date().toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const fechaFinal = limpiarTextoPdf(opts.fechaTexto || `${ahoraLima} -0500`);
  const nombreLimpio = limpiarTextoPdf(opts.firmanteNombre || 'TITULAR DNIE').toUpperCase();
  const dniLimpio = limpiarTextoPdf(opts.firmanteDni || '');
  const motivoLimpio = limpiarTextoPdf(opts.motivo || 'Soy el autor del documento');
  const entidadLimpia = limpiarTextoPdf(opts.entidad || 'RENIEC');

  const escala = Math.min(1.15, Math.max(0.72, height / 58));
  const szTitulo = 7.6 * escala;
  const szNormal = 5.4 * escala;
  const szNombre = 5.8 * escala;

  const recortarAncho = (txt: string, f: PDFFont, sz: number): string => {
    let actual = txt;
    while (actual.length > 4 && f.widthOfTextAtSize(actual, sz) > maxTextW) {
      actual = actual.slice(0, -2).trimEnd() + '.';
    }
    return actual;
  };

  let curY = y + height - (10.5 * escala);
  page.drawText('FIRMA DIGITAL', {
    x: tx,
    y: curY,
    size: szTitulo,
    font: fontBold,
    color: negroTexto,
  });

  curY -= 7.4 * escala;
  page.drawText('Firmado digitalmente por:', {
    x: tx,
    y: curY,
    size: szNormal,
    font,
    color: grisTexto,
  });

  curY -= 7.2 * escala;
  page.drawText(recortarAncho(nombreLimpio, fontBold, szNombre), {
    x: tx,
    y: curY,
    size: szNombre,
    font: fontBold,
    color: negroTexto,
  });

  if (dniLimpio) {
    curY -= 6.8 * escala;
    page.drawText(recortarAncho(`DNI: ${dniLimpio}`, fontBold, szNormal), {
      x: tx,
      y: curY,
      size: szNormal,
      font: fontBold,
      color: grisTexto,
    });
  }

  curY -= 6.8 * escala;
  page.drawText(recortarAncho(`Fecha: ${fechaFinal}`, font, szNormal), {
    x: tx,
    y: curY,
    size: szNormal,
    font,
    color: grisTexto,
  });

  curY -= 6.8 * escala;
  page.drawText(recortarAncho(`Motivo: ${motivoLimpio}`, font, szNormal), {
    x: tx,
    y: curY,
    size: szNormal,
    font,
    color: grisTexto,
  });

  curY -= 6.8 * escala;
  if (curY >= y + 2.5) {
    page.drawText(recortarAncho(`Entidad: ${entidadLimpia}`, fontBold, szNormal), {
      x: tx,
      y: curY,
      size: szNormal,
      font: fontBold,
      color: rojoBorde,
    });
  }
}
