import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import logoSuizaUrl from '../assets/sigd/logo-suiza.webp';

export const A4_ANCHO = 595.28;
export const A4_ALTO = 841.89;

export const INSTITUCION_NOMBRE = 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"';
export const INSTITUCION_DIRECCION = 'Av. Túpac Amaru Km. 4.200, Callería - Pucallpa, Coronel Portillo, Ucayali';
export const LEMA_OFICIAL_2026 = '"Año de la Esperanza y el Fortalecimiento de la Democracia"';

export const COLOR_NEGRO = rgb(0, 0, 0);
export const COLOR_GRIS_OSCURO = rgb(0.18, 0.21, 0.25);
export const COLOR_GRIS_MEDIO = rgb(0.38, 0.42, 0.48);
export const COLOR_BORDE_SOBRIO = rgb(0.32, 0.35, 0.40);
export const COLOR_BORDE_SUAVE = rgb(0.75, 0.78, 0.82);
export const COLOR_VERDE_SOBRIO = rgb(0.06, 0.36, 0.22);

let cacheLogoPngBytes: Uint8Array | null = null;

export function establecerLogoSuizaPngBytes(bytes: Uint8Array | null): void {
  cacheLogoPngBytes = bytes;
}

/**
 * Normaliza texto al subconjunto WinAnsi (ISO-8859-1) soportado por fuentes StandardFonts de pdf-lib.
 */
export function sanitizarWinAnsi(texto: string): string {
  if (!texto) return '';
  const reemplazado = String(texto)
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
 * Convierte el escudo oficial del IESTP "Suiza" (logo-suiza.webp) a bytes PNG en el navegador.
 */
export async function obtenerLogoSuizaPngBytes(): Promise<Uint8Array | null> {
  if (cacheLogoPngBytes) return cacheLogoPngBytes;
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  return new Promise<Uint8Array | null>((resolve) => {
    let finalizado = false;
    const concluir = (valor: Uint8Array | null) => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(temporizador);
      resolve(valor);
    };
    const temporizador = setTimeout(() => concluir(null), 1200);

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 240;
          canvas.height = img.naturalHeight || 240;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            concluir(null);
            return;
          }
          ctx.drawImage(img, 0, 0);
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
          cacheLogoPngBytes = bytes;
          concluir(bytes);
        } catch {
          concluir(null);
        }
      };
      img.onerror = () => concluir(null);
      img.src = logoSuizaUrl;
    } catch {
      concluir(null);
    }
  });
}

export async function embeberLogoSuizaPdf(pdfDoc: PDFDocument): Promise<PDFImage | undefined> {
  try {
    const logoBytes = await obtenerLogoSuizaPngBytes();
    if (logoBytes && logoBytes.length > 0) {
      return await pdfDoc.embedPng(logoBytes);
    }
  } catch {
    // Entorno sin canvas o fallo de decodificación
  }
  return undefined;
}

/**
 * Envuelve un párrafo en líneas que no superan `maxWidth`, respetando saltos de línea y cortando palabras largas.
 */
export function envolverLineasPdf(
  texto: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const limpio = String(texto ?? '').replace(/\r/g, '');
  if (!limpio.trim()) return [];

  const parrafos = limpio.split('\n');
  const resultado: string[] = [];

  for (const parrafo of parrafos) {
    const sanitized = sanitizarWinAnsi(parrafo).trim();
    if (!sanitized) {
      resultado.push('');
      continue;
    }
    const palabras = sanitized.split(/\s+/);
    let lineaActual = '';

    for (const palabra of palabras) {
      const candidato = lineaActual ? `${lineaActual} ${palabra}` : palabra;
      if (font.widthOfTextAtSize(candidato, fontSize) <= maxWidth) {
        lineaActual = candidato;
        continue;
      }

      if (lineaActual) {
        resultado.push(lineaActual);
        lineaActual = '';
      }

      if (font.widthOfTextAtSize(palabra, fontSize) <= maxWidth) {
        lineaActual = palabra;
      } else {
        let fragmento = '';
        for (const ch of palabra) {
          if (font.widthOfTextAtSize(fragmento + ch, fontSize) <= maxWidth) {
            fragmento += ch;
          } else {
            if (fragmento) resultado.push(fragmento);
            fragmento = ch;
          }
        }
        lineaActual = fragmento;
      }
    }

    if (lineaActual) resultado.push(lineaActual);
  }

  return resultado;
}

export function dibujarTextoSeguro(
  page: PDFPage,
  texto: string,
  opts: { x: number; y: number; size: number; font: PDFFont; color?: ReturnType<typeof rgb> },
): void {
  const limpio = sanitizarWinAnsi(texto);
  if (!limpio) return;
  page.drawText(limpio, {
    x: opts.x,
    y: opts.y,
    size: opts.size,
    font: opts.font,
    color: opts.color ?? COLOR_NEGRO,
  });
}

export function dibujarTextoCentrado(
  page: PDFPage,
  texto: string,
  opts: { y: number; size: number; font: PDFFont; color?: ReturnType<typeof rgb>; boxX: number; boxW: number },
): void {
  const limpio = sanitizarWinAnsi(texto);
  if (!limpio) return;
  const w = opts.font.widthOfTextAtSize(limpio, opts.size);
  page.drawText(limpio, {
    x: opts.boxX + Math.max(0, (opts.boxW - w) / 2),
    y: opts.y,
    size: opts.size,
    font: opts.font,
    color: opts.color ?? COLOR_NEGRO,
  });
}

export interface ParamsCabeceraSobriaFrontend {
  page: PDFPage;
  yTop: number;
  margenX: number;
  anchoPage?: number;
  fontNormal: PDFFont;
  fontBold: PDFFont;
  fontItalic: PDFFont;
  logoImg?: PDFImage;
  dependenciaNombre: string;
  subtituloResolucion?: string;
  mostrarDireccion?: boolean;
  lema?: string | null;
}

/**
 * Cabecera oficial "Línea Sobria Unificada IESTP Suiza":
 * fondo blanco, escudo a la izquierda, membrete limpio y doble línea horizontal negra.
 */
export function dibujarCabeceraSobriaSuizaPdf(params: ParamsCabeceraSobriaFrontend): { nextY: number } {
  const {
    page,
    yTop,
    margenX,
    anchoPage = A4_ANCHO,
    fontNormal,
    fontBold,
    fontItalic,
    logoImg,
    dependenciaNombre,
    subtituloResolucion = 'GESTIÓN PÚBLICA · R.D. N° 0778-2006-ED · R.D. N° 0507-2006-ED · R.U.C. 20496155601',
    mostrarDireccion = true,
    lema = LEMA_OFICIAL_2026,
  } = params;

  const anchoUtil = anchoPage - margenX * 2;
  let y = yTop;

  if (logoImg) {
    const box = 42;
    const dims = logoImg.scale(1);
    const ratio = dims.width / dims.height;
    const drawW = ratio >= 1 ? box : box * ratio;
    const drawH = ratio >= 1 ? box / ratio : box;
    page.drawImage(logoImg, {
      x: margenX,
      y: y - 40 + (box - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  } else {
    page.drawRectangle({
      x: margenX,
      y: y - 40,
      width: 40,
      height: 40,
      borderColor: COLOR_NEGRO,
      borderWidth: 1.0,
    });
    dibujarTextoSeguro(page, 'IESTP', {
      x: margenX + 7,
      y: y - 24,
      size: 8.2,
      font: fontBold,
      color: COLOR_NEGRO,
    });
  }

  const xMem = margenX + 52;
  const maxWidthMem = anchoUtil - 52;
  let yMem = y - 9;

  for (const li of envolverLineasPdf(INSTITUCION_NOMBRE, fontBold, 9.1, maxWidthMem).slice(0, 2)) {
    dibujarTextoSeguro(page, li, { x: xMem, y: yMem, size: 9.1, font: fontBold, color: COLOR_NEGRO });
    yMem -= 10.5;
  }

  for (const la of envolverLineasPdf(dependenciaNombre.toUpperCase(), fontBold, 7.8, maxWidthMem).slice(0, 1)) {
    dibujarTextoSeguro(page, la, { x: xMem, y: yMem, size: 7.8, font: fontBold, color: COLOR_GRIS_OSCURO });
    yMem -= 9.5;
  }

  if (subtituloResolucion) {
    dibujarTextoSeguro(page, subtituloResolucion, {
      x: xMem,
      y: yMem,
      size: 6.9,
      font: fontNormal,
      color: COLOR_GRIS_MEDIO,
    });
    yMem -= 9;
  }

  if (mostrarDireccion) {
    dibujarTextoSeguro(page, INSTITUCION_DIRECCION, {
      x: xMem,
      y: yMem,
      size: 6.8,
      font: fontNormal,
      color: COLOR_GRIS_MEDIO,
    });
    yMem -= 8.5;
  }

  y = Math.min(y - 44, yMem) - 2;
  if (lema) {
    dibujarTextoCentrado(page, lema, {
      boxX: margenX,
      boxW: anchoUtil,
      y,
      size: 7.8,
      font: fontItalic,
      color: COLOR_GRIS_OSCURO,
    });
    y -= 9;
  }

  page.drawLine({
    start: { x: margenX, y },
    end: { x: anchoPage - margenX, y },
    thickness: 1.4,
    color: COLOR_NEGRO,
  });
  page.drawLine({
    start: { x: margenX, y: y - 2.8 },
    end: { x: anchoPage - margenX, y: y - 2.8 },
    thickness: 0.5,
    color: COLOR_BORDE_SOBRIO,
  });

  return { nextY: y - 3 };
}

export function dibujarPieSobrioSuizaPdf(params: {
  page: PDFPage;
  margenX: number;
  margenInf: number;
  anchoPage?: number;
  fontNormal: PDFFont;
  fontBold: PDFFont;
  textoIzquierda: string;
  textoDerecha: string;
}): void {
  const {
    page,
    margenX,
    margenInf,
    anchoPage = A4_ANCHO,
    fontNormal,
    fontBold,
    textoIzquierda,
    textoDerecha,
  } = params;

  page.drawLine({
    start: { x: margenX, y: margenInf + 14 },
    end: { x: anchoPage - margenX, y: margenInf + 14 },
    thickness: 0.5,
    color: COLOR_BORDE_SUAVE,
  });

  dibujarTextoSeguro(page, textoIzquierda, {
    x: margenX,
    y: margenInf + 3,
    size: 6.9,
    font: fontNormal,
    color: COLOR_GRIS_MEDIO,
  });

  const rightClean = sanitizarWinAnsi(textoDerecha);
  const wRight = fontBold.widthOfTextAtSize(rightClean, 6.9);
  page.drawText(rightClean, {
    x: anchoPage - margenX - wRight,
    y: margenInf + 3,
    size: 6.9,
    font: fontBold,
    color: COLOR_GRIS_OSCURO,
  });
}

export async function crearFuentesBasePdf(pdfDoc: PDFDocument): Promise<{
  fontRegular: PDFFont;
  fontBold: PDFFont;
  fontItalic: PDFFont;
}> {
  const [fontRegular, fontBold, fontItalic] = await Promise.all([
    pdfDoc.embedFont(StandardFonts.Helvetica),
    pdfDoc.embedFont(StandardFonts.HelveticaBold),
    pdfDoc.embedFont(StandardFonts.HelveticaOblique),
  ]);
  return { fontRegular, fontBold, fontItalic };
}

export async function serializarPdfConHash(pdfDoc: PDFDocument): Promise<{
  bytes: Uint8Array;
  base64Content: string;
  hashSha256: string;
  tamanioBytes: number;
}> {
  const pdfBytes = await pdfDoc.save();
  const ab = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength,
  ) as ArrayBuffer;

  const hashBuffer = await crypto.subtle.digest('SHA-256', ab);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashSha256 = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

  let base64Content = '';
  if (typeof btoa === 'function') {
    let binary = '';
    for (let i = 0; i < pdfBytes.byteLength; i++) {
      binary += String.fromCharCode(pdfBytes[i]);
    }
    base64Content = btoa(binary);
  } else if (typeof Buffer !== 'undefined') {
    base64Content = Buffer.from(pdfBytes).toString('base64');
  }

  return {
    bytes: pdfBytes,
    base64Content,
    hashSha256,
    tamanioBytes: pdfBytes.byteLength,
  };
}

export function formatearFechaLargaPe(iso?: string | null): string {
  const fecha = iso ? new Date(iso) : new Date();
  const dateObj = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  return sanitizarWinAnsi(
    dateObj.toLocaleDateString('es-PE', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Lima',
    }),
  );
}

export function formatearFechaHoraPe(iso?: string | null): string {
  const fecha = iso ? new Date(iso) : new Date();
  const dateObj = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  return sanitizarWinAnsi(
    dateObj.toLocaleString('es-PE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'America/Lima',
    }),
  );
}
