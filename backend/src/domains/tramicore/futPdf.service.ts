import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import QRCode from 'qrcode';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { formatearFechaHoraPeru, formatearFechaPeru } from '../../shared/utils/fechaPeru.js';
import { DECLARACION_VERACIDAD_VERSION } from './declaracionVeracidad.js';

export const FUT_PLANTILLA_VERSION = 'FUT-IESTP-SUIZA-2026-V3';

export interface AnexoDeclaradoFut {
  nombreArchivo: string;
  tipoDocumentalNombre?: string | null;
  clasificacion?: string | null;
  paginas?: number | null;
  tamanoBytes?: number | null;
  sha256?: string | null;
}

export interface DatosFutPdfInstitucional {
  cut: string;
  numeroExpediente: string;
  fechaPresentacionEfectiva: Date;
  fechaRadicacionLegal: Date;
  diferidoPorCorte: boolean;
  canalRadicacion: 'MESA_VIRTUAL_PUBLICA' | 'MESA_VIRTUAL_AUTENTICADA' | 'MESA_PRESENCIAL';
  procedimientoCodigo: string;
  procedimientoNumero?: string | null;
  procedimientoNombre: string;
  procedimientoRubro?: string | null;
  unidadResponsable?: string | null;
  plazoDias?: number | null;
  silencioAdministrativo?: string | null;
  costoFuente?: string | null;
  solicitanteTipoDoc: string;
  solicitanteNumeroDoc: string;
  solicitanteTipoPersona?: 'NATURAL' | 'JURIDICA' | null;
  solicitanteNombre: string;
  solicitanteNombres?: string | null;
  solicitanteApellidos?: string | null;
  solicitanteCorreo: string;
  solicitanteTelefono?: string | null;
  solicitanteDomicilio?: string | null;
  asunto: string;
  descripcionSolicitud?: string | null;
  datosParticulares: ReadonlyArray<{ etiqueta: string; valor: string }>;
  requisitosTupaAplicables?: ReadonlyArray<{ nombre: string; obligatorio: boolean }>;
  anexosPresentados: readonly AnexoDeclaradoFut[];
  veracidadAceptadaEn: Date;
  veracidadVersion?: string;
  veracidadTexto?: string;
  veracidadTextoSha256?: string;
  veracidadEsOficial?: boolean;
  enlaceConsultaPublica?: string | null;
  estadoPagoTexto?: string | null;
  folioInicial?: number | null;
  institucionRuc?: string | null;
  institucionDireccion?: string | null;
  esDemo?: boolean;
}

export interface ResultadoFutPdf {
  bytes: Buffer;
  sha256: string;
  paginas: number;
  tamanoBytes: number;
  plantillaVersion: string;
}

/** Sanitiza caracteres fuera de WinAnsi para pdf-lib Helvetica estándar. */
export function sanitizarTextoPdfWinAnsi(texto: string): string {
  return texto
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D\u00AB\u00BB]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, 'a')
    .replace(/\u2022/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

let logoInsigniaCache: Uint8Array | null | undefined;
let logoInsigniaGrisCache: Uint8Array | null | undefined;

/**
 * Carga y cachea la insignia oficial PNG del IESTP Público «Suiza».
 * No utiliza ningún logotipo gubernamental ajeno.
 */
export function cargarInsigniaSuizaPng(): Uint8Array | null {
  if (logoInsigniaCache !== undefined) {
    return logoInsigniaCache;
  }
  const actualDir = path.dirname(fileURLToPath(import.meta.url));
  const frontendDistDir = process.env.FRONTEND_DIST_DIR?.trim();
  const candidatos = [
    ...(frontendDistDir ? [path.resolve(frontendDistDir, 'images/insignia-suiza.png')] : []),
    '/app/frontend/dist/images/insignia-suiza.png',
    path.resolve(actualDir, '../../../../frontend/dist/images/insignia-suiza.png'),
    path.resolve(actualDir, '../../../../frontend/public/images/insignia-suiza.png'),
    path.resolve(process.cwd(), '../frontend/dist/images/insignia-suiza.png'),
    path.resolve(process.cwd(), '../frontend/public/images/insignia-suiza.png'),
    path.resolve(process.cwd(), 'frontend/dist/images/insignia-suiza.png'),
    path.resolve(process.cwd(), 'frontend/public/images/insignia-suiza.png'),
    path.resolve(actualDir, '../../../public/images/insignia-suiza.png'),
  ];
  for (const ruta of candidatos) {
    try {
      if (fs.existsSync(ruta)) {
        const buf = fs.readFileSync(ruta);
        if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
          logoInsigniaCache = new Uint8Array(buf);
          return logoInsigniaCache;
        }
      }
    } catch {
      // continuar con siguiente ruta candidata
    }
  }
  logoInsigniaCache = null;
  return null;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function crearChunkPng(tipo: string, data: Uint8Array): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(tipo, 'ascii');
  const crcInput = Buffer.concat([typeBuf, Buffer.from(data)]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, Buffer.from(data), crcBuf]);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Convierte un PNG 8-bit RGB/RGBA no entrelazado a escala de grises (con transparencia preservada
 * sobre fondo blanco) y lo redimensiona a <= 256px para obtener un FUT V3 sobrio y ligero.
 */
function convertirPngAEscalaGrises(pngBytes: Uint8Array): Uint8Array | null {
  try {
    const buf = Buffer.from(pngBytes);
    if (buf.length < 33) return null;
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    const idatChunks: Buffer[] = [];

    while (offset + 8 <= buf.length) {
      const length = buf.readUInt32BE(offset);
      const type = buf.toString('ascii', offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > buf.length) break;
      if (type === 'IHDR') {
        width = buf.readUInt32BE(dataStart);
        height = buf.readUInt32BE(dataStart + 4);
        bitDepth = buf[dataStart + 8];
        colorType = buf[dataStart + 9];
        interlace = buf[dataStart + 12];
      } else if (type === 'IDAT') {
        idatChunks.push(buf.subarray(dataStart, dataEnd));
      } else if (type === 'IEND') {
        break;
      }
      offset = dataEnd + 4;
    }

    if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
      return null;
    }

    const bpp = colorType === 6 ? 4 : 3;
    const stride = width * bpp;
    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    if (raw.length < height * (stride + 1)) return null;

    const recon = new Uint8Array(height * stride);
    for (let y = 0; y < height; y++) {
      const filterType = raw[y * (stride + 1)];
      const rowIn = y * (stride + 1) + 1;
      const rowOut = y * stride;
      for (let x = 0; x < stride; x++) {
        const val = raw[rowIn + x];
        const left = x >= bpp ? recon[rowOut + x - bpp] : 0;
        const up = y > 0 ? recon[rowOut - stride + x] : 0;
        const upLeft = y > 0 && x >= bpp ? recon[rowOut - stride + x - bpp] : 0;
        let outVal = val;
        if (filterType === 1) outVal = (val + left) & 0xff;
        else if (filterType === 2) outVal = (val + up) & 0xff;
        else if (filterType === 3) outVal = (val + ((left + up) >> 1)) & 0xff;
        else if (filterType === 4) outVal = (val + paethPredictor(left, up, upLeft)) & 0xff;
        recon[rowOut + x] = outVal;
      }
    }

    const targetSize = Math.min(256, width, height);
    const outW = width >= height ? targetSize : Math.max(1, Math.round((width / height) * targetSize));
    const outH = height >= width ? targetSize : Math.max(1, Math.round((height / width) * targetSize));
    const outStride = outW * 2; // Grayscale + Alpha (colorType 4) -> espera, pdf-lib soporta colorType 0 (grayscale) mejor!
    void outStride;

    // Usar colorType 0 (Grayscale 8-bit sin alfa, componiendo sobre fondo blanco #FFFFFF)
    const scanlines = Buffer.alloc(outH * (outW + 1));
    const scaleX = width / outW;
    const scaleY = height / outH;

    for (let dy = 0; dy < outH; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.max(sy0 + 1, Math.min(height, Math.floor((dy + 1) * scaleY)));
      const rowOffset = dy * (outW + 1);
      scanlines[rowOffset] = 0; // filter None
      for (let dx = 0; dx < outW; dx++) {
        const sx0 = Math.floor(dx * scaleX);
        const sx1 = Math.max(sx0 + 1, Math.min(width, Math.floor((dx + 1) * scaleX)));
        let sumGray = 0;
        let count = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          const rBase = sy * stride;
          for (let sx = sx0; sx < sx1; sx++) {
            const p = rBase + sx * bpp;
            const r = recon[p];
            const g = recon[p + 1];
            const b = recon[p + 2];
            const a = bpp === 4 ? recon[p + 3] / 255 : 1;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            // Componer sobre blanco puro
            const comp = lum * a + 255 * (1 - a);
            sumGray += comp;
            count += 1;
          }
        }
        scanlines[rowOffset + 1 + dx] = Math.max(0, Math.min(255, Math.round(sumGray / Math.max(1, count))));
      }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(outW, 0);
    ihdr.writeUInt32BE(outH, 4);
    ihdr[8] = 8; // bit depth 8
    ihdr[9] = 0; // color type 0 = Grayscale
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const compressed = zlib.deflateSync(scanlines, { level: 6 });
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return new Uint8Array(
      Buffer.concat([
        sig,
        crearChunkPng('IHDR', ihdr),
        crearChunkPng('IDAT', compressed),
        crearChunkPng('IEND', Buffer.alloc(0)),
      ]),
    );
  } catch {
    return null;
  }
}

export function cargarInsigniaSuizaEscalaGrisesPng(): Uint8Array | null {
  if (logoInsigniaGrisCache !== undefined) {
    return logoInsigniaGrisCache;
  }
  const original = cargarInsigniaSuizaPng();
  if (!original) {
    logoInsigniaGrisCache = null;
    return null;
  }
  logoInsigniaGrisCache = convertirPngAEscalaGrises(original) ?? original;
  return logoInsigniaGrisCache;
}

function formatearFechaHoraLima(fecha: Date | string): string {
  const formateada = formatearFechaHoraPeru(fecha);
  return formateada === '—' ? String(fecha) : formateada;
}

function formatearFechaSoloLima(fecha: Date | string): string {
  const formateada = formatearFechaPeru(fecha);
  return formateada === '—' ? String(fecha) : formateada;
}

export function envolverTexto(texto: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const limpio = sanitizarTextoPdfWinAnsi(texto).replace(/\r\n/g, '\n');
  const parrafos = limpio.split('\n');
  const lineas: string[] = [];

  for (const parrafo of parrafos) {
    const palabras = parrafo.trim().split(/\s+/).filter(Boolean);
    if (palabras.length === 0) {
      continue;
    }
    let lineaActual = '';
    for (const palabra of palabras) {
      const candidata = lineaActual ? `${lineaActual} ${palabra}` : palabra;
      if (font.widthOfTextAtSize(candidata, size) <= maxWidth) {
        lineaActual = candidata;
      } else {
        if (lineaActual) {
          lineas.push(lineaActual);
          lineaActual = '';
        }
        if (font.widthOfTextAtSize(palabra, size) <= maxWidth) {
          lineaActual = palabra;
        } else {
          let chunk = '';
          for (const ch of palabra) {
            if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
              if (chunk) lineas.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          lineaActual = chunk;
        }
      }
    }
    if (lineaActual) lineas.push(lineaActual);
  }
  return lineas;
}

const MESES_LARGO_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function formatearFechaLargaLima(fecha: Date | string): string {
  const iso = formatearFechaSoloLima(fecha);
  const m = iso.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return iso;
  const dia = Number(m[1]);
  const mesIdx = Number(m[2]) - 1;
  const anio = m[3];
  const mesNombre = MESES_LARGO_ES[mesIdx] ?? m[2];
  return `${dia} de ${mesNombre} de ${anio}`;
}

function normalizarFechaPeruEnTexto(valor: string): string {
  const trimmed = valor.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : trimmed;
}

function descomponerNombreNatural(
  nombreCompleto: string,
  nombresOpt?: string | null,
  apellidosOpt?: string | null,
): { paterno: string; materno: string; nombres: string } | null {
  const nom = (nombresOpt ?? '').trim();
  const ape = (apellidosOpt ?? '').trim();
  if (nom && ape) {
    const partesApe = ape.split(/\s+/).filter(Boolean);
    return {
      paterno: partesApe[0] ?? ape,
      materno: partesApe.length > 1 ? partesApe.slice(1).join(' ') : '—',
      nombres: nom,
    };
  }
  const tokens = nombreCompleto.trim().split(/\s+/).filter(Boolean);
  if (tokens.length >= 3) {
    return {
      paterno: tokens[tokens.length - 2],
      materno: tokens[tokens.length - 1],
      nombres: tokens.slice(0, tokens.length - 2).join(' '),
    };
  }
  return null;
}

async function generarQrBuffer(contenido: string): Promise<Uint8Array | null> {
  try {
    const buf = await QRCode.toBuffer(contenido, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 160,
      color: { dark: '#000000', light: '#FFFFFF' },
    });
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

/**
 * Genera el PDF A4 institucional V3 del Formulario Único de Trámite (FUT):
 * - Encabezado institucional IESTP Público "Suiza" con insignia oficial a color.
 * - Bloque superior con título FUT a la izquierda y CARGO DIGITAL · MESA DE PARTES a la derecha (sin QR arriba).
 * - Secciones I a VII en cuadros estructurados (Sumilla, Autoridad, Solicitante, Domicilio/Contacto,
 *   Fundamentación, Anexos y Declaración Jurada).
 * - Bloque inferior con Acreditación Electrónica del Solicitante y Constancia de Recepción SIGD
 *   con el código QR de consulta ubicado en la parte inferior derecha.
 */
export async function generarFutPdfInstitucional(
  datos: DatosFutPdfInstitucional,
): Promise<ResultadoFutPdf> {
  const s = sanitizarTextoPdfWinAnsi;
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Formulario Unico de Tramite (FUT) - ${s(datos.cut)}`);
  pdfDoc.setAuthor('IESTP Publico "Suiza" - SIGD');
  pdfDoc.setSubject(s(datos.procedimientoNombre));
  pdfDoc.setCreator(`SIGD (${FUT_PLANTILLA_VERSION})`);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 42;
  const MARGIN_TOP = 32;
  const FOOTER_SAFE_Y = 46;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 511.28

  const COLOR_NEGRO = rgb(0.07, 0.09, 0.14);
  const COLOR_AZUL = rgb(0.06, 0.23, 0.51);
  const COLOR_VERDE = rgb(0.08, 0.48, 0.24);
  const COLOR_AMBAR = rgb(0.7, 0.33, 0.04);
  const COLOR_GRIS = rgb(0.35, 0.39, 0.45);
  const COLOR_ETIQUETA = rgb(0.42, 0.46, 0.52);
  const COLOR_BORDE = rgb(0.76, 0.8, 0.85);
  const COLOR_BORDE_FUERTE = rgb(0.22, 0.25, 0.3);
  const COLOR_FONDO_SUAVE = rgb(0.97, 0.98, 0.99);

  const pages: PDFPage[] = [];
  let page: PDFPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let y = PAGE_H - MARGIN_TOP;

  const nuevaPagina = () => {
    page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - MARGIN_TOP;
  };

  const asegurarEspacio = (altura: number) => {
    if (y - altura < FOOTER_SAFE_Y) {
      nuevaPagina();
    }
  };

  const dibujarTextoAjustado = (
    texto: string,
    x: number,
    yPos: number,
    maxW: number,
    font: PDFFont,
    size: number,
    color = COLOR_NEGRO,
  ) => {
    let limpio = s(texto);
    if (font.widthOfTextAtSize(limpio, size) <= maxW) {
      page.drawText(limpio, { x, y: yPos, size, font, color });
      return;
    }
    while (limpio.length > 3 && font.widthOfTextAtSize(`${limpio}...`, size) > maxW) {
      limpio = limpio.slice(0, -1);
    }
    page.drawText(`${limpio}...`, { x, y: yPos, size, font, color });
  };

  const dibujarSeccionRomana = (titulo: string) => {
    asegurarEspacio(28);
    y -= 7.5;
    const limpio = s(titulo);
    page.drawText(limpio, {
      x: MARGIN_X,
      y: y - 9.2,
      size: 9.4,
      font: fontBold,
      color: COLOR_NEGRO,
    });
    y -= 13;
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: PAGE_W - MARGIN_X, y },
      thickness: 0.8,
      color: COLOR_BORDE_FUERTE,
    });
    y -= 5;
  };

  interface CeldaCampo {
    etiqueta: string;
    valor: string;
    peso?: number;
    boldValor?: boolean;
    valorSize?: number;
  }

  const dibujarFilaCeldas = (celdas: CeldaCampo[], opts?: { gapBottom?: number; padY?: number }) => {
    const padX = 7;
    const padY = opts?.padY ?? 4.6;
    const gapLabel = 2.4;
    const labelSize = 6.3;
    const totalPeso = celdas.reduce((acc, c) => acc + (c.peso ?? 1), 0);

    const preparadas = celdas.map((c) => {
      const ancho = CONTENT_W * ((c.peso ?? 1) / totalPeso);
      const maxTxtW = Math.max(24, ancho - padX * 2);
      const valSize = c.valorSize ?? 8.5;
      const lineH = Math.round(valSize * 1.32);
      const valFont = c.boldValor ? fontBold : fontRegular;
      const lineas = envolverTexto(normalizarFechaPeruEnTexto(c.valor || '—'), valFont, valSize, maxTxtW);
      const contenidoH = labelSize + gapLabel + Math.max(lineas.length, 1) * lineH;
      return {
        ...c,
        ancho,
        valSize,
        lineH,
        valFont,
        lineas: lineas.length > 0 ? lineas : ['—'],
        contenidoH,
      };
    });

    const boxH = Math.max(...preparadas.map((p) => p.contenidoH)) + padY * 2;
    asegurarEspacio(boxH + (opts?.gapBottom ?? 4));

    const yTop = y;
    const yBottom = yTop - boxH;
    page.drawRectangle({
      x: MARGIN_X,
      y: yBottom,
      width: CONTENT_W,
      height: boxH,
      borderColor: COLOR_BORDE,
      borderWidth: 0.65,
      color: rgb(1, 1, 1),
    });

    let curX = MARGIN_X;
    preparadas.forEach((p, idx) => {
      if (idx > 0) {
        page.drawLine({
          start: { x: curX, y: yTop },
          end: { x: curX, y: yBottom },
          thickness: 0.55,
          color: COLOR_BORDE,
        });
      }
      page.drawText(s(p.etiqueta.toUpperCase()), {
        x: curX + padX,
        y: yTop - padY - labelSize,
        size: labelSize,
        font: fontBold,
        color: COLOR_ETIQUETA,
      });
      const baseValY = yTop - padY - labelSize - gapLabel - p.valSize + 1;
      p.lineas.forEach((linea, li) => {
        page.drawText(linea, {
          x: curX + padX,
          y: baseValY - li * p.lineH,
          size: p.valSize,
          font: p.valFont,
          color: COLOR_NEGRO,
        });
      });
      curX += p.ancho;
    });

    y = yBottom - (opts?.gapBottom ?? 4);
  };

  // Datos institucionales verificados
  const rucInst = s((datos.institucionRuc ?? '20154572873').trim() || '20154572873');
  const dirInst = s(
    (datos.institucionDireccion ?? 'Carretera Federico Basadre Km. 5.700, Pucallpa – Ucayali').trim(),
  );
  const codCanonico = s(datos.procedimientoCodigo?.trim() || datos.procedimientoNumero?.trim() || '');
  const numItem = s(datos.procedimientoNumero?.trim() || '');
  const codVisible =
    numItem && numItem !== codCanonico && !codCanonico.endsWith(numItem)
      ? `${codCanonico} · Ítem ${numItem}`
      : codCanonico;
  const areaLimpia = s(
    (datos.unidadResponsable ?? 'Secretaría Académica')
      .replace(/\s*[—-]\s*Pendiente de validación institucional/gi, '')
      .replace(/\s*\(Pendiente de validación[^)]*\)/gi, '')
      .trim() || 'Secretaría Académica',
  );
  const canalLegible =
    datos.canalRadicacion === 'MESA_PRESENCIAL' ? 'Mesa de Partes Presencial' : 'Mesa de Partes Digital';
  const fechaPresentacionTxt = formatearFechaHoraLima(datos.fechaPresentacionEfectiva);
  const fechaLegalTxt = formatearFechaHoraLima(datos.fechaRadicacionLegal);
  const folioStr = String(datos.folioInicial ?? 1).padStart(4, '0');
  const cutIgualExpediente =
    datos.numeroExpediente.trim().toUpperCase() === datos.cut.trim().toUpperCase();

  // ======================== 1. ENCABEZADO INSTITUCIONAL ========================
  const headerTopY = y;
  const logoBytes = cargarInsigniaSuizaPng() ?? cargarInsigniaSuizaEscalaGrisesPng();
  let logoImg: PDFImage | null = null;
  if (logoBytes) {
    try {
      logoImg = await pdfDoc.embedPng(logoBytes);
    } catch {
      logoImg = null;
    }
  }

  const logoSize = 42;
  if (logoImg) {
    const dims = logoImg.scale(1);
    const ratio = dims.height > 0 ? dims.width / dims.height : 1;
    const drawW = ratio >= 1 ? logoSize : logoSize * ratio;
    const drawH = ratio >= 1 ? logoSize / ratio : logoSize;
    page.drawImage(logoImg, {
      x: MARGIN_X + (logoSize - drawW) / 2,
      y: headerTopY - logoSize + (logoSize - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const textStartX = MARGIN_X + (logoImg ? logoSize + 10 : 0);
  const textMaxW = PAGE_W - MARGIN_X - textStartX;
  dibujarTextoAjustado(
    'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
    textStartX,
    headerTopY - 12,
    textMaxW,
    fontBold,
    10.8,
    COLOR_NEGRO,
  );
  dibujarTextoAjustado('MESA DE PARTES', textStartX, headerTopY - 25, textMaxW, fontBold, 8.6, COLOR_AZUL);
  dibujarTextoAjustado(dirInst, textStartX, headerTopY - 37, textMaxW, fontRegular, 7.8, COLOR_GRIS);

  y = headerTopY - 48;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_W - MARGIN_X, y },
    thickness: 0.9,
    color: COLOR_BORDE_FUERTE,
  });
  y -= 11;

  const lema = s('Educación Superior Tecnológica Pública · Sistema Integral de Gestión Documentaria (SIGD)');
  const lemaW = fontItalic.widthOfTextAtSize(lema, 7.6);
  page.drawText(lema, {
    x: Math.max(MARGIN_X, (PAGE_W - lemaW) / 2),
    y,
    size: 7.6,
    font: fontItalic,
    color: COLOR_GRIS,
  });
  y -= 10;

  // ======================== 2. TÍTULO DEL DOCUMENTO (SIN REPETIR EXPEDIENTE ARRIBA) ========================
  const tituloTexto = s('FORMULARIO ÚNICO DE TRÁMITE (FUT)');
  const tituloW = fontBold.widthOfTextAtSize(tituloTexto, 13.4);
  page.drawText(tituloTexto, {
    x: Math.max(MARGIN_X, (PAGE_W - tituloW) / 2),
    y: y - 14,
    size: 13.4,
    font: fontBold,
    color: COLOR_NEGRO,
  });

  const subtituloTexto = s('Solicitud Formal · Educación Superior Tecnológica Pública');
  const subtituloW = fontRegular.widthOfTextAtSize(subtituloTexto, 8.5);
  page.drawText(subtituloTexto, {
    x: Math.max(MARGIN_X, (PAGE_W - subtituloW) / 2),
    y: y - 27,
    size: 8.5,
    font: fontRegular,
    color: COLOR_GRIS,
  });

  const metaTexto = s(`Distribución Gratuita · Cód. TUPA: ${codVisible} · TUO Ley N.° 27444 · Canal: ${canalLegible} (SIGD)`);
  const metaW = fontRegular.widthOfTextAtSize(metaTexto, 7.6);
  page.drawText(metaTexto, {
    x: Math.max(MARGIN_X, (PAGE_W - metaW) / 2),
    y: y - 39,
    size: 7.6,
    font: fontRegular,
    color: COLOR_GRIS,
  });

  y -= 48;

  // ======================== I. RESUMEN DEL PEDIDO (SUMILLA) ========================
  dibujarSeccionRomana('I. RESUMEN DEL PEDIDO (SUMILLA)');
  const procTitulo = `${datos.procedimientoNombre} (Cód. TUPA ${codCanonico})`;
  dibujarFilaCeldas([
    { etiqueta: 'Procedimiento o trámite solicitado', valor: procTitulo, boldValor: true, valorSize: 8.8 },
  ]);

  const campoPrograma = datos.datosParticulares.find((d) => /programa|carrera/i.test(d.etiqueta));
  const particularesExtras = datos.datosParticulares.filter(
    (d) => d !== campoPrograma && d.etiqueta?.trim() && d.valor?.trim(),
  );
  if (particularesExtras.length > 0) {
    const filas: CeldaCampo[][] = [];
    for (let i = 0; i < particularesExtras.length; i += 2) {
      const slice = particularesExtras.slice(i, i + 2).map((d) => ({
        etiqueta: d.etiqueta.trim(),
        valor: d.valor.trim(),
        valorSize: 8.2,
      }));
      filas.push(slice);
    }
    for (const fila of filas) {
      dibujarFilaCeldas(fila);
    }
  }

  // ======================== II. AUTORIDAD O DEPENDENCIA A QUIEN SE DIRIGE ========================
  dibujarSeccionRomana('II. AUTORIDAD O DEPENDENCIA A QUIEN SE DIRIGE');
  dibujarFilaCeldas([
    {
      etiqueta: 'Autoridad competente',
      valor: 'DIRECCIÓN GENERAL DEL IESTP "SUIZA" DE PUCALLPA',
      peso: 0.95,
      boldValor: true,
      valorSize: 8.2,
    },
    {
      etiqueta: 'Unidad responsable y área de atención',
      valor: areaLimpia,
      peso: 1.05,
      valorSize: 8.2,
    },
  ]);

  // ======================== III. DATOS DEL SOLICITANTE ========================
  dibujarSeccionRomana('III. DATOS DEL SOLICITANTE');
  const tipoDocNorm = (datos.solicitanteTipoDoc ?? '').trim().toUpperCase();
  const numDocLimpio = (datos.solicitanteNumeroDoc ?? '').trim();
  const esPersonaJuridica =
    datos.solicitanteTipoPersona === 'JURIDICA' ||
    (datos.solicitanteTipoPersona !== 'NATURAL' && tipoDocNorm === 'RUC' && numDocLimpio.startsWith('20'));

  if (esPersonaJuridica) {
    dibujarFilaCeldas([
      { etiqueta: 'Razón social', valor: datos.solicitanteNombre, boldValor: true, valorSize: 8.5 },
    ]);
  } else {
    const descomp = descomponerNombreNatural(
      datos.solicitanteNombre,
      datos.solicitanteNombres,
      datos.solicitanteApellidos,
    );
    if (descomp) {
      dibujarFilaCeldas([
        { etiqueta: 'Apellido paterno', valor: descomp.paterno, peso: 1, boldValor: true },
        { etiqueta: 'Apellido materno', valor: descomp.materno, peso: 1, boldValor: true },
        { etiqueta: 'Nombres', valor: descomp.nombres, peso: 1.15, boldValor: true },
      ]);
    } else {
      dibujarFilaCeldas([
        { etiqueta: 'Apellidos y nombres', valor: datos.solicitanteNombre, boldValor: true },
      ]);
    }
  }

  dibujarFilaCeldas([
    {
      etiqueta: 'Tipo y N.° documento',
      valor: `${datos.solicitanteTipoDoc}: ${datos.solicitanteNumeroDoc}`,
      peso: 0.85,
      boldValor: true,
      valorSize: 8.3,
    },
    {
      etiqueta: campoPrograma ? 'Programa de estudios / carrera profesional' : 'Modalidad / rubro institucional',
      valor: campoPrograma?.valor?.trim() || datos.procedimientoRubro?.trim() || areaLimpia,
      peso: 1.35,
      valorSize: 8.3,
    },
  ]);

  // ======================== IV. DOMICILIO Y CONTACTO ========================
  dibujarSeccionRomana('IV. DOMICILIO Y CONTACTO');
  dibujarFilaCeldas([
    {
      etiqueta: 'Dirección domiciliaria',
      valor: datos.solicitanteDomicilio?.trim() || 'No consignada',
      valorSize: 8.2,
    },
  ]);
  dibujarFilaCeldas(
    [
      {
        etiqueta: 'Teléfono / celular',
        valor: datos.solicitanteTelefono?.trim() || 'No consignado',
        peso: 0.75,
        valorSize: 8.3,
      },
      {
        etiqueta: 'Correo electrónico',
        valor: datos.solicitanteCorreo.trim(),
        peso: 1.45,
        boldValor: true,
        valorSize: 8.3,
      },
    ],
    { gapBottom: 2.5 },
  );

  asegurarEspacio(12);
  page.drawText(
    s('[X] Autorizo la notificación electrónica al correo consignado · Seguimiento de trámite mediante CUT y Casilla Electrónica'),
    {
      x: MARGIN_X,
      y: y - 7.5,
      size: 7.1,
      font: fontRegular,
      color: COLOR_GRIS,
    },
  );
  y -= 12;

  // ======================== V. FUNDAMENTACIÓN DEL PEDIDO ========================
  dibujarSeccionRomana('V. FUNDAMENTACIÓN DEL PEDIDO');
  const detalleLimpio = datos.descripcionSolicitud?.trim();
  const textoPedido = detalleLimpio ? `${datos.asunto.trim()}\n${detalleLimpio}` : datos.asunto.trim();
  const lineasPedido = envolverTexto(textoPedido, fontRegular, 8.3, CONTENT_W - 14);
  const pedidoLineH = 11.4;
  const sinExtras = particularesExtras.length === 0;
  const minPedidoBoxH = sinExtras ? 68 : 0;
  const pedidoBoxH = Math.max(Math.max(lineasPedido.length, 1) * pedidoLineH + 10, minPedidoBoxH);
  asegurarEspacio(pedidoBoxH + 4);
  page.drawRectangle({
    x: MARGIN_X,
    y: y - pedidoBoxH,
    width: CONTENT_W,
    height: pedidoBoxH,
    borderColor: COLOR_BORDE,
    borderWidth: 0.65,
    color: rgb(1, 1, 1),
  });
  lineasPedido.forEach((linea, i) => {
    page.drawText(linea, {
      x: MARGIN_X + 7,
      y: y - 5 - 8.3 - i * pedidoLineH,
      size: 8.3,
      font: i === 0 ? fontBold : fontRegular,
      color: COLOR_NEGRO,
    });
  });
  y -= pedidoBoxH + 4;

  // ======================== VI. DOCUMENTOS QUE SE ADJUNTAN (ANEXOS) ========================
  dibujarSeccionRomana('VI. DOCUMENTOS QUE SE ADJUNTAN (ANEXOS)');
  const lineasAnexos: string[] = [];
  if (datos.anexosPresentados.length > 0) {
    datos.anexosPresentados.forEach((anexo, idx) => {
      const nombreInst = anexo.tipoDocumentalNombre?.trim();
      const esGenerico = !nombreInst || /^(anexo|documento|otros?|archivo)$/i.test(nombreInst);
      const etiquetaAnexo = esGenerico ? anexo.nombreArchivo : nombreInst;
      const folios = anexo.paginas ? ` (${anexo.paginas} ${anexo.paginas === 1 ? 'folio' : 'folios'})` : '';
      for (const l of envolverTexto(`${idx + 1}. ${etiquetaAnexo}${folios}`, fontRegular, 8.2, CONTENT_W - 14)) {
        lineasAnexos.push(l);
      }
    });
  } else {
    lineasAnexos.push(s('1. Sin documentos anexos adicionales (solicitud presentada mediante formulario oficial).'));
  }
  const anexoLineH = 11;
  const minAnexoBoxH = sinExtras && datos.anexosPresentados.length <= 2 ? 36 : 0;
  const anexoBoxH = Math.max(lineasAnexos.length * anexoLineH + 10, minAnexoBoxH);
  asegurarEspacio(anexoBoxH + 4);
  page.drawRectangle({
    x: MARGIN_X,
    y: y - anexoBoxH,
    width: CONTENT_W,
    height: anexoBoxH,
    borderColor: COLOR_BORDE,
    borderWidth: 0.65,
    color: rgb(1, 1, 1),
  });
  lineasAnexos.forEach((linea, i) => {
    page.drawText(linea, {
      x: MARGIN_X + 7,
      y: y - 5 - 8.2 - i * anexoLineH,
      size: 8.2,
      font: fontRegular,
      color: COLOR_NEGRO,
    });
  });
  y -= anexoBoxH + 4;

  // ======================== VII. DECLARACIÓN JURADA Y CONSTANCIA INFERIOR CON QR ========================
  dibujarSeccionRomana('VII. DECLARACIÓN JURADA, LUGAR, FECHA Y ACREDITACIÓN ELECTRÓNICA');
  const declLineas = envolverTexto(
    'Declaro bajo juramento que los datos consignados y la documentación presentada en el presente Formulario Único de Trámite son veraces y auténticos, sujetándome a las acciones previstas en el TUO de la Ley N.° 27444.',
    fontRegular,
    7.8,
    CONTENT_W,
  );
  const fechaLarga = formatearFechaLargaLima(datos.veracidadAceptadaEn);
  const estadoPagoTexto =
    datos.estadoPagoTexto?.trim() ||
    (datos.costoFuente?.trim()
      ? /gratuit|0\.00/i.test(datos.costoFuente)
        ? 'Trámite gratuito'
        : `Derecho de trámite TUPA · ${datos.costoFuente.trim()}`
      : '');
  const qrSize = 76;
  const cardH = estadoPagoTexto ? 84 : 70;
  const declTotalH = declLineas.length * 10.2 + 14 + cardH + 4;
  asegurarEspacio(declTotalH);

  declLineas.forEach((l) => {
    page.drawText(l, { x: MARGIN_X, y: y - 7.8, size: 7.8, font: fontRegular, color: COLOR_NEGRO });
    y -= 10.2;
  });
  y -= 2;
  page.drawText(s(`Lugar y fecha: Pucallpa, ${fechaLarga}`), {
    x: MARGIN_X,
    y: y - 8,
    size: 8.1,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  y -= 14;

  // Dos bloques inferiores SIN bordes cuadrados ni fondo de color (distribución compacta sin espacios en blanco)
  const cardGap = 12;
  const leftCardW = 224;
  const cardsBottomY = y - cardH;

  // Bloque izquierdo: Acreditación Electrónica del Solicitante (sin borde ni fondo)
  page.drawText(s('ACREDITACIÓN ELECTRÓNICA DEL SOLICITANTE'), {
    x: MARGIN_X,
    y: y - 10,
    size: 7.7,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoAjustado(
    `Titular: ${datos.solicitanteNombre.trim().toUpperCase()}`,
    MARGIN_X,
    y - 25,
    leftCardW,
    fontBold,
    8.4,
    COLOR_NEGRO,
  );
  dibujarTextoAjustado(
    `Identidad: ${datos.solicitanteTipoDoc} ${datos.solicitanteNumeroDoc}`,
    MARGIN_X,
    y - 39,
    leftCardW,
    fontRegular,
    8.1,
    COLOR_GRIS,
  );
  page.drawText(s('Aceptación electrónica con Declaración Jurada'), {
    x: MARGIN_X,
    y: y - 53,
    size: 8.1,
    font: fontBold,
    color: COLOR_VERDE,
  });
  dibujarTextoAjustado(
    `Canal: ${canalLegible} · ${fechaPresentacionTxt}`,
    MARGIN_X,
    y - 67,
    leftCardW,
    fontRegular,
    7.1,
    COLOR_ETIQUETA,
  );

  // Bloque derecho: Constancia de Recepción SIGD + QR en la parte inferior derecha (sin borde ni fondo)
  const rightCardX = MARGIN_X + leftCardW + cardGap;

  const urlQrBase = (
    process.env.PUBLIC_APP_URL ||
    process.env.FRONTEND_URL ||
    process.env.SIGD_PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    'https://sigd-renato.onrender.com'
  ).replace(/\/+$/, '');
  const urlQr =
    datos.enlaceConsultaPublica?.trim() ||
    `${urlQrBase}/tramites/consulta-publica/${encodeURIComponent(datos.cut)}`;
  const qrBytes = await generarQrBuffer(urlQr);
  let qrImg: PDFImage | null = null;
  if (qrBytes) {
    try {
      qrImg = await pdfDoc.embedPng(qrBytes);
    } catch {
      qrImg = null;
    }
  }

  const qrX = PAGE_W - MARGIN_X - qrSize;
  const rcInnerW = qrImg ? qrX - rightCardX - 10 : PAGE_W - MARGIN_X - rightCardX;

  page.drawText(s('CONSTANCIA DE RECEPCIÓN SIGD'), {
    x: rightCardX,
    y: y - 10,
    size: 7.7,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  const labelCutInferior = cutIgualExpediente
    ? `Expediente / CUT: ${datos.cut}`
    : `Expediente ${datos.numeroExpediente} · CUT: ${datos.cut}`;

  const bloquesDerecha: Array<{ texto: string; font: PDFFont; size: number; color: typeof COLOR_NEGRO; lineH: number }> = [
    { texto: labelCutInferior, font: fontBold, size: 9.0, color: COLOR_AZUL, lineH: 10.6 },
    { texto: `Folio ${folioStr} · Fecha legal: ${fechaLegalTxt}`, font: fontRegular, size: 7.7, color: COLOR_GRIS, lineH: 9.4 },
    { texto: `Área: ${areaLimpia}`, font: fontRegular, size: 7.7, color: COLOR_GRIS, lineH: 9.4 },
  ];
  if (estadoPagoTexto) {
    const colorPago = /pendiente|tesorer/i.test(estadoPagoTexto) ? COLOR_AMBAR : COLOR_VERDE;
    bloquesDerecha.push({ texto: estadoPagoTexto, font: fontBold, size: 7.9, color: colorPago, lineH: 9.8 });
    bloquesDerecha.push({ texto: `IESTP "Suiza" · RUC ${rucInst}`, font: fontRegular, size: 7.3, color: COLOR_ETIQUETA, lineH: 9.0 });
  } else {
    bloquesDerecha.push({ texto: `IESTP "Suiza" · RUC ${rucInst} · Folio ${folioStr}`, font: fontRegular, size: 7.3, color: COLOR_ETIQUETA, lineH: 9.0 });
  }

  let ry = y - 24;
  for (const b of bloquesDerecha) {
    const lineas = envolverTexto(b.texto, b.font, b.size, rcInnerW);
    for (const linea of lineas) {
      page.drawText(linea, {
        x: rightCardX,
        y: ry,
        size: b.size,
        font: b.font,
        color: b.color,
      });
      ry -= b.lineH;
    }
    ry -= 1.5;
  }

  if (qrImg) {
    const qrY = cardsBottomY + 10;
    page.drawImage(qrImg, {
      x: qrX,
      y: qrY,
      width: qrSize,
      height: qrSize,
    });
    const lblQr = s('Consulta CUT');
    const lblQrW = fontRegular.widthOfTextAtSize(lblQr, 6.4);
    page.drawText(lblQr, {
      x: qrX + (qrSize - lblQrW) / 2,
      y: cardsBottomY + 1,
      size: 6.4,
      font: fontRegular,
      color: COLOR_ETIQUETA,
    });
  }

  y = cardsBottomY - 4;

  // ======================== PIE DE PÁGINA EN TODAS LAS PÁGINAS ========================
  const totalPaginas = pages.length;
  const lineaPieIzq = s(
    `IESTP "Suiza" de Pucallpa · R.U.C. ${rucInst} · Formulario Único de Trámite`,
  );

  pages.forEach((p, idx) => {
    const footerLineY = 40;
    p.drawLine({
      start: { x: MARGIN_X, y: footerLineY },
      end: { x: PAGE_W - MARGIN_X, y: footerLineY },
      thickness: 0.5,
      color: COLOR_BORDE,
    });
    p.drawText(lineaPieIzq, {
      x: MARGIN_X,
      y: 27,
      size: 7,
      font: fontRegular,
      color: COLOR_GRIS,
    });
    const pagTexto = s(`Página ${idx + 1} de ${totalPaginas}`);
    const pagW = fontRegular.widthOfTextAtSize(pagTexto, 7);
    p.drawText(pagTexto, {
      x: PAGE_W - MARGIN_X - pagW,
      y: 27,
      size: 7,
      font: fontRegular,
      color: COLOR_GRIS,
    });
  });

  // Referenciar versión de declaración en metadatos internos del PDF (sin ruido visual)
  const versionVeracidad = datos.veracidadVersion ?? DECLARACION_VERACIDAD_VERSION;
  pdfDoc.setKeywords([datos.cut, datos.procedimientoCodigo, FUT_PLANTILLA_VERSION, versionVeracidad]);

  const saved = await pdfDoc.save();
  const bytes = Buffer.from(saved);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

  return {
    bytes,
    sha256,
    paginas: totalPaginas,
    tamanoBytes: bytes.length,
    plantillaVersion: FUT_PLANTILLA_VERSION,
  };
}
