import { rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';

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
  logoImage?: PDFImage;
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

function partirNombreLineas(
  texto: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLineas = 2,
): string[] {
  const palabras = texto.split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return ['TITULAR DNIE'];

  const lineas: string[] = [];
  let actual = '';
  for (const palabra of palabras) {
    const intento = actual ? `${actual} ${palabra}` : palabra;
    if (font.widthOfTextAtSize(intento, size) <= maxWidth) {
      actual = intento;
    } else {
      if (actual) lineas.push(actual);
      actual = palabra;
      if (lineas.length === maxLineas - 1) {
        break;
      }
    }
  }

  // Si sobraron palabras después del break o quedan en actual
  const indiceProcesado = lineas.join(' ').split(/\s+/).filter(Boolean).length;
  const restante = palabras.slice(indiceProcesado).join(' ').trim();
  let ultima = restante || actual;
  if (lineas.length < maxLineas && ultima) {
    while (ultima.length > 4 && font.widthOfTextAtSize(ultima, size) > maxWidth) {
      ultima = ultima.slice(0, -2).trimEnd() + '.';
    }
    lineas.push(ultima);
  }
  return lineas.slice(0, maxLineas);
}

/**
 * Extrae el nombre completo y el DNI reales del firmante desde el campo almacenado
 * en `sigd_doc.firma_digital_documento.firmante` (ej. "RICARDO AREVALO VILLACORTA (DNI 74859612)").
 */
export function extraerIdentidadFirmante(
  firmanteRaw?: string | null,
  fallbackNombre?: string,
  fallbackDni?: string,
): { nombre: string; dni: string } {
  const limpio = (firmanteRaw || '').trim();
  const matchConDni = limpio.match(/^(.*?)\s*\(\s*DNI\s*:?\s*(\d{8})\s*\)\s*$/i);
  if (matchConDni) {
    return {
      nombre: matchConDni[1].trim().toUpperCase() || (fallbackNombre || 'AUTORIDAD DE DIRECCIÓN GENERAL').toUpperCase(),
      dni: matchConDni[2],
    };
  }
  if (limpio && limpio.toUpperCase() !== 'AUTORIDAD DE DIRECCIÓN') {
    return {
      nombre: limpio.toUpperCase(),
      dni: (fallbackDni || '').replace(/\D/g, '').slice(0, 8),
    };
  }
  return {
    nombre: (fallbackNombre || 'DIRECCIÓN GENERAL IESTP «SUIZA»').toUpperCase(),
    dni: (fallbackDni || '').replace(/\D/g, '').slice(0, 8),
  };
}

/**
 * Dibuja en PDF la Representación Gráfica Oficial de FIRMA DIGITAL (estándar RENIEC / IOFE · Ley N° 27269)
 * utilizando el Logo Oficial del IESTP "Suiza" de Pucallpa a la izquierda y los metadatos criptográficos
 * con nombre completo y DNI escaneado del firmante a la derecha.
 */
export function dibujarSelloFirmaDigitalReniecPdf(
  page: PDFPage,
  opts: OpcionesSelloFirmaReniecPdf,
): void {
  const { x, y, width, height, font, fontBold, logoImage } = opts;

  const azulSuiza = rgb(0.02, 0.18, 0.42); // #052E6B
  const rojoBorde = rgb(0.64, 0.08, 0.11); // #A3141C
  const doradoSuiza = rgb(0.82, 0.62, 0.12);
  const verdeSuiza = rgb(0.05, 0.38, 0.24);
  const blanco = rgb(1, 1, 1);
  const fondoSuave = rgb(0.97, 0.985, 1.0);
  const bordeSutil = rgb(0.82, 0.87, 0.94);
  const negroTexto = rgb(0.07, 0.1, 0.16);
  const grisTexto = rgb(0.24, 0.29, 0.36);

  // 1. Fondo blanco opaco + marco doble institucional azul/carmesí
  page.drawRectangle({
    x,
    y,
    width,
    height,
    color: blanco,
    borderColor: azulSuiza,
    borderWidth: 1.25,
  });

  // Franja lateral izquierda institucional carmesí + dorado
  page.drawRectangle({
    x,
    y,
    width: 3.2,
    height,
    color: rojoBorde,
  });
  page.drawRectangle({
    x: x + 3.2,
    y,
    width: 1.4,
    height,
    color: doradoSuiza,
  });

  // 2. Zona izquierda: Logo Oficial del IESTP "Suiza" de Pucallpa
  const zonaLogoX = x + 6.5;
  const zonaLogoW = Math.min(height * 0.94, width * 0.31);
  const logoPad = 4;
  const logoBoxDim = Math.max(18, Math.min(zonaLogoW - 4, height - logoPad * 2));

  page.drawRectangle({
    x: zonaLogoX,
    y: y + 3,
    width: zonaLogoW,
    height: height - 6,
    color: fondoSuave,
    borderColor: bordeSutil,
    borderWidth: 0.5,
  });

  if (logoImage) {
    const imgX = zonaLogoX + (zonaLogoW - logoBoxDim) / 2;
    const imgY = y + (height - logoBoxDim) / 2;
    page.drawImage(logoImage, {
      x: imgX,
      y: imgY,
      width: logoBoxDim,
      height: logoBoxDim,
    });
  } else {
    // Emblema institucional limpio de respaldo si no se pasó imagen PNG (ej. unit tests)
    const cx = zonaLogoX + zonaLogoW / 2;
    const cy = y + height / 2;
    const r = Math.max(9, logoBoxDim * 0.36);
    page.drawCircle({ x: cx, y: cy, size: r, color: azulSuiza, borderColor: doradoSuiza, borderWidth: 1.1 });
    const txtI = 'SUIZA';
    const tw = fontBold.widthOfTextAtSize(txtI, 5.2);
    page.drawText(txtI, { x: cx - tw / 2, y: cy - 2, size: 5.2, font: fontBold, color: blanco });
  }

  // Separador vertical entre logo y glosa
  const divX = zonaLogoX + zonaLogoW + 4;
  page.drawLine({
    start: { x: divX, y: y + 4 },
    end: { x: divX, y: y + height - 4 },
    thickness: 0.6,
    color: bordeSutil,
  });

  // 3. Zona derecha: Glosa oficial FIRMA DIGITAL (estándar RENIEC / IOFE)
  const tx = divX + 5;
  const maxTextW = Math.max(48, x + width - tx - 5);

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
  const entidadLimpia = limpiarTextoPdf(opts.entidad || 'IESTP "SUIZA" · RENIEC');

  const escala = Math.min(1.18, Math.max(0.7, height / 62));
  const szTitulo = 7.4 * escala;
  const szSub = 5.1 * escala;
  const szNombre = 5.6 * escala;
  const szMeta = 5.0 * escala;

  const recortarAncho = (txt: string, f: PDFFont, sz: number): string => {
    let actual = txt;
    while (actual.length > 4 && f.widthOfTextAtSize(actual, sz) > maxTextW) {
      actual = actual.slice(0, -2).trimEnd() + '.';
    }
    return actual;
  };

  let curY = y + height - 9.5 * escala;
  page.drawText('FIRMA DIGITAL', {
    x: tx,
    y: curY,
    size: szTitulo,
    font: fontBold,
    color: azulSuiza,
  });

  // Etiqueta compacta verde a la derecha del encabezado
  const tagTxt = 'LEY 27269';
  const tagSz = 4.6 * escala;
  const tagW = fontBold.widthOfTextAtSize(tagTxt, tagSz) + 6;
  const tagX = x + width - tagW - 4.5;
  if (tagX > tx + fontBold.widthOfTextAtSize('FIRMA DIGITAL', szTitulo) + 4) {
    page.drawRectangle({
      x: tagX,
      y: curY - 1.3 * escala,
      width: tagW,
      height: 7.2 * escala,
      color: rgb(0.91, 0.97, 0.93),
      borderColor: verdeSuiza,
      borderWidth: 0.45,
    });
    page.drawText(tagTxt, {
      x: tagX + 3,
      y: curY + 0.3 * escala,
      size: tagSz,
      font: fontBold,
      color: verdeSuiza,
    });
  }

  curY -= 6.8 * escala;
  page.drawText('Firmado digitalmente por:', {
    x: tx,
    y: curY,
    size: szSub,
    font,
    color: grisTexto,
  });

  const lineasNombre = partirNombreLineas(nombreLimpio, fontBold, szNombre, maxTextW, 2);
  for (const lineaNom of lineasNombre) {
    curY -= 6.6 * escala;
    page.drawText(lineaNom, {
      x: tx,
      y: curY,
      size: szNombre,
      font: fontBold,
      color: negroTexto,
    });
  }

  const pasoMeta = (lineasNombre.length > 1 ? 5.9 : 6.5) * escala;

  if (dniLimpio) {
    curY -= pasoMeta;
    page.drawText(recortarAncho(`DNI: ${dniLimpio}`, fontBold, szMeta), {
      x: tx,
      y: curY,
      size: szMeta,
      font: fontBold,
      color: azulSuiza,
    });
  }

  curY -= pasoMeta;
  page.drawText(recortarAncho(`Fecha: ${fechaFinal}`, font, szMeta), {
    x: tx,
    y: curY,
    size: szMeta,
    font,
    color: grisTexto,
  });

  curY -= pasoMeta;
  if (curY >= y + 8.5 * escala) {
    page.drawText(recortarAncho(`Motivo: ${motivoLimpio}`, font, szMeta), {
      x: tx,
      y: curY,
      size: szMeta,
      font,
      color: grisTexto,
    });
    curY -= pasoMeta;
  }

  if (curY >= y + 2.8) {
    page.drawText(recortarAncho(`Entidad: ${entidadLimpia}`, fontBold, szMeta), {
      x: tx,
      y: curY,
      size: szMeta,
      font: fontBold,
      color: rojoBorde,
    });
  }
}
