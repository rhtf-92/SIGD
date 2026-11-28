/**
 * Servicio Especializado de Exportación Documental Institucional (PDF y Excel)
 * para Catálogos Institucionales del IESTP Suiza (SUIZA-BSP y TUPA).
 *
 * Cumple con los lineamientos gráficos, legales y administrativos de la institución:
 * - Aislamiento absoluto de información (SUIZA-BSP nunca incluye datos TUPA ni viceversa).
 * - Portada institucional y tablas con saltos de página inteligentes en PDF (pdf-lib).
 * - Hojas con estilos corporativos, filtros automáticos y formato monetario en Excel (exceljs).
 * - Trazabilidad y no alteración de snapshots históricos.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb, type PDFPage, type PDFFont, type RGB } from 'pdf-lib';
import ExcelJS from 'exceljs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface ItemExportacion {
  numero: number;
  codigo: string;
  nombre: string;
  tipoCatalogo?: string | null;
  rubro?: string | null;
  subRubro?: string | null;
  dependencia?: string | null;
  autoridad?: string | null;
  plazo?: string | null;
  unidadMedida?: string | null;
  precioTexto: string;
  precioNumerico?: number | null;
  requisitos: string[];
  estadoInstitucional: string; // 'ACTIVO'
  estadoPublicacion: string;   // 'PUBLICADO' | 'NO PUBLICADO'
  baseLegal?: string | null;
  tarifas?: any[] | null;
}

export type EstadoExportacionCatalogo =
  | 'BORRADOR'
  | 'EN_REVISION'
  | 'PENDIENTE_APROBACION'
  | 'DESCARTADO'
  | 'PUBLICADO_VIGENTE'
  | 'HISTORICO'
  | 'ACTIVO_NO_PUBLICADO';

export interface MetadatosExportacion {
  operacionExportacionId?: string; // UUID unívoco de cada operación de exportación
  codigoCatalogo: 'TUPA' | 'SUIZA-BSP';
  denominacionOficial: string;
  subtitulo: string;
  resolucionAprobatoria?: string | null;
  versionTexto: string;
  estadoPublicacionTexto: string;
  estadoReal?: EstadoExportacionCatalogo;
  borradorId?: string | null;
  autoridadEmisora?: string | null;
  fechaResolucion?: string | null;
  notaInstitucional: string;
  totalRegistros: number;
  fechaGeneracion: Date;
  usuarioResponsable: string;
  snapshotId?: string | null;
  valorUit?: number | string | null;
  items: ItemExportacion[];
}

interface EtiquetasEstadoExportacion {
  esSuizaTrabajo: boolean;
  esBorrador: boolean;
  esHistorico: boolean;
  esVigente: boolean;
  badgeTitulo: string;
  badgeSubtitulo: string;
  estadoInstitucional: string;
  estadoPublicacion: string;
  naturalezaEmision: string;
  idTrazabilidadLabel: string;
  idTrazabilidadValor: string;
  sustentoNormativo: string;
  excelBanner: string;
  headerRight: string;
  footerLegal: string;
}

function resolverEtiquetasEstado(
  meta: MetadatosExportacion,
  naturalezaBase: string,
  snapshotId: string | null,
): EtiquetasEstadoExportacion {
  const isSuiza = meta.codigoCatalogo === 'SUIZA-BSP';
  const estadoTextoUpper = (meta.estadoPublicacionTexto || '').toUpperCase();

  let estadoReal: EstadoExportacionCatalogo | undefined = meta.estadoReal;
  if (!estadoReal) {
    if (isSuiza && !snapshotId) {
      estadoReal = 'ACTIVO_NO_PUBLICADO';
    } else if (meta.borradorId || estadoTextoUpper.includes('BORRADOR')) {
      if (estadoTextoUpper.includes('EN_REVISION') || estadoTextoUpper.includes('EN REVISIÓN')) {
        estadoReal = 'EN_REVISION';
      } else if (estadoTextoUpper.includes('PENDIENTE')) {
        estadoReal = 'PENDIENTE_APROBACION';
      } else if (estadoTextoUpper.includes('DESCARTADO')) {
        estadoReal = 'DESCARTADO';
      } else {
        estadoReal = 'BORRADOR';
      }
    } else if (estadoTextoUpper.includes('HISTÓRIC') || estadoTextoUpper.includes('HISTORIC')) {
      estadoReal = 'HISTORICO';
    } else {
      estadoReal = 'PUBLICADO_VIGENTE';
    }
  }

  const esSuizaTrabajo = estadoReal === 'ACTIVO_NO_PUBLICADO';
  const esBorrador =
    estadoReal === 'BORRADOR' ||
    estadoReal === 'EN_REVISION' ||
    estadoReal === 'PENDIENTE_APROBACION' ||
    estadoReal === 'DESCARTADO';
  const esHistorico = estadoReal === 'HISTORICO';
  const esVigente = estadoReal === 'PUBLICADO_VIGENTE';
  const fechaEmisionCorta = meta.fechaGeneracion.toLocaleDateString('es-PE');

  if (esSuizaTrabajo) {
    return {
      esSuizaTrabajo: true,
      esBorrador: false,
      esHistorico: false,
      esVigente: false,
      badgeTitulo: 'VERSIÓN DE TRABAJO INSTITUCIONAL – AÑO 2026',
      badgeSubtitulo: 'ESTADO INSTITUCIONAL: ACTIVO – NO PUBLICADO',
      estadoInstitucional: 'ACTIVO INSTITUCIONAL',
      estadoPublicacion: 'NO PUBLICADO',
      naturalezaEmision: naturalezaBase,
      idTrazabilidadLabel: 'Snapshot ID (UUID):',
      idTrazabilidadValor: snapshotId || 'NO APLICA (SIN PUBLICACIÓN EFECTIVA)',
      sustentoNormativo: 'Tarifario pendiente de aprobación mediante Resolución Directoral',
      excelBanner: 'ESTADO INSTITUCIONAL: ACTIVO – NO PUBLICADO | PENDIENTE DE APROBACIÓN DE TARIFARIO',
      headerRight: 'CATÁLOGO SUIZA-BSP | ACTIVO INSTITUCIONAL (NO PUBLICADO)',
      footerLegal: `Documento emitido por el SIGD -- IESTP Suiza | Emisión: ${fechaEmisionCorta}`,
    };
  }

  if (esBorrador) {
    const mapaBorrador: Record<
      'BORRADOR' | 'EN_REVISION' | 'PENDIENTE_APROBACION' | 'DESCARTADO',
      { inst: string; pub: string; badge: string }
    > = {
      BORRADOR: {
        inst: 'BORRADOR EN ELABORACIÓN',
        pub: 'NO PUBLICADO (BORRADOR)',
        badge: 'BORRADOR EN ELABORACIÓN — NO OFICIAL',
      },
      EN_REVISION: {
        inst: 'EN REVISIÓN',
        pub: 'NO PUBLICADO (EN REVISIÓN)',
        badge: 'BORRADOR EN REVISIÓN — NO OFICIAL',
      },
      PENDIENTE_APROBACION: {
        inst: 'PENDIENTE DE APROBACIÓN',
        pub: 'NO PUBLICADO (PENDIENTE DE APROBACIÓN)',
        badge: 'PENDIENTE DE APROBACIÓN — NO OFICIAL',
      },
      DESCARTADO: {
        inst: 'BORRADOR DESCARTADO',
        pub: 'NO PUBLICADO (DESCARTADO)',
        badge: 'BORRADOR DESCARTADO — SIN VALIDEZ ADMINISTRATIVA',
      },
    };
    const cfg = mapaBorrador[estadoReal as keyof typeof mapaBorrador];
    return {
      esSuizaTrabajo: false,
      esBorrador: true,
      esHistorico: false,
      esVigente: false,
      badgeTitulo: cfg.badge,
      badgeSubtitulo: 'Sustento Normativo: Sin resolución aprobatoria — Documento en formulación',
      estadoInstitucional: cfg.inst,
      estadoPublicacion: cfg.pub,
      naturalezaEmision: 'DOCUMENTO DE TRABAJO EN BORRADOR (NO CONGELADO)',
      idTrazabilidadLabel: 'Borrador ID (UUID):',
      idTrazabilidadValor: meta.borradorId || 'NO APLICA (BORRADOR SIN PUBLICACIÓN)',
      sustentoNormativo: 'Sin resolución aprobatoria — Documento en formulación (Pendiente de R.D.)',
      excelBanner: `DOCUMENTO DE TRABAJO – ${cfg.inst} | PENDIENTE DE APROBACIÓN POR RESOLUCIÓN DIRECTORAL`,
      headerRight: `${meta.codigoCatalogo} ${meta.versionTexto.toUpperCase()} | ${cfg.inst}`,
      footerLegal: `Documento de trabajo en borrador (No oficial) SIGD -- IESTP Suiza | Emisión: ${fechaEmisionCorta}`,
    };
  }

  if (esHistorico) {
    const resTexto = meta.resolucionAprobatoria ? `Aprobado mediante ${meta.resolucionAprobatoria}` : 'Sin resolución registrada';
    return {
      esSuizaTrabajo: false,
      esBorrador: false,
      esHistorico: true,
      esVigente: false,
      badgeTitulo: 'EDICIÓN HISTÓRICA ARCHIVADA',
      badgeSubtitulo: `Sustento Normativo: ${meta.resolucionAprobatoria || 'Sin resolución registrada'}`,
      estadoInstitucional: 'EDICIÓN HISTÓRICA',
      estadoPublicacion: 'HISTÓRICO (ARCHIVADO)',
      naturalezaEmision: naturalezaBase,
      idTrazabilidadLabel: 'Snapshot ID (UUID):',
      idTrazabilidadValor: snapshotId || 'NO APLICA',
      sustentoNormativo: resTexto,
      excelBanner: `EDICIÓN HISTÓRICA ARCHIVADA | RESPALDO LEGAL: ${meta.resolucionAprobatoria || 'No registrada'}`,
      headerRight: `${meta.codigoCatalogo} ${meta.versionTexto} | HISTÓRICO | ${meta.resolucionAprobatoria || 'Archivo'}`,
      footerLegal: `Copia histórica archivada emitida por el SIGD -- IESTP Suiza | Consulta: ${fechaEmisionCorta}`,
    };
  }

  // PUBLICADO_VIGENTE
  const resVigenteTexto = meta.resolucionAprobatoria
    ? `Aprobado mediante ${meta.resolucionAprobatoria}`
    : 'Sin resolución registrada';
  return {
    esSuizaTrabajo: false,
    esBorrador: false,
    esHistorico: false,
    esVigente: true,
    badgeTitulo: 'PUBLICACIÓN OFICIAL VIGENTE',
    badgeSubtitulo: `Sustento Normativo: ${meta.resolucionAprobatoria || 'Sin resolución registrada'}`,
    estadoInstitucional: 'OFICIAL VIGENTE',
    estadoPublicacion: 'PUBLICADO',
    naturalezaEmision: snapshotId
      ? 'SNAPSHOT OFICIAL VIGENTE PERSISTIDO (INMUTABLE)'
      : naturalezaBase,
    idTrazabilidadLabel: 'Snapshot ID (UUID):',
    idTrazabilidadValor: snapshotId || 'NO APLICA',
    sustentoNormativo: resVigenteTexto,
    excelBanner: `PUBLICACIÓN OFICIAL VIGENTE | RESPALDO LEGAL: ${meta.resolucionAprobatoria || 'No registrada'}`,
    headerRight: `${meta.codigoCatalogo} ${meta.versionTexto} | ${meta.resolucionAprobatoria || 'Oficial Vigente'}`,
    footerLegal: `Documento emitido por el SIGD -- IESTP Suiza | Emisión Oficial: ${fechaEmisionCorta}`,
  };
}

/**
 * Calcula de forma unívoca y determinística el hash SHA-256 de los conceptos exportados.
 */
export function calcularHashIntegridad(items: ItemExportacion[]): string {
  const payload = items.map((it) => ({
    c: it.codigo,
    n: it.nombre,
    r: it.rubro || it.dependencia || '',
    p: it.precioTexto,
    num: it.precioNumerico ?? null,
    req: it.requisitos,
  }));
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Obtiene el identificador unívoco de la operación (UUID), el hash de contenido y la naturaleza jurídica.
 * Separa con total nitidez:
 * 1. ID único de la operación de exportación (UUID por cada descarga).
 * 2. Hash SHA-256 de los 33 conceptos (integridad de datos).
 * 3. Snapshot ID persistido si proviene de publicación histórica inmutable.
 */
export function obtenerDetallesEmision(
  meta: MetadatosExportacion,
  dataHash: string,
): { operacionId: string; naturalezaEmision: string; snapshotId: string | null } {
  const operacionId = meta.operacionExportacionId || randomUUID();
  const naturalezaEmision = meta.snapshotId
    ? 'SNAPSHOT HISTÓRICO PERSISTIDO (INMUTABLE)'
    : 'EXPORTACIÓN DE DATOS ACTUALES (NO CONGELADA)';

  return {
    operacionId,
    naturalezaEmision,
    snapshotId: meta.snapshotId || null,
  };
}

// ---------------------------------------------------------------------------
// Helpers tipográficos y de dibujo para PDF (pdf-lib)
// ---------------------------------------------------------------------------

// Geometría A4 Landscape
const PAGE_WIDTH = 841.89;
const PAGE_HEIGHT = 595.28;
const MARGIN = 35;
const USABLE_WIDTH = PAGE_WIDTH - 2 * MARGIN; // 771.89 pt

// Paleta institucional IESTP Suiza
const COLOR_NAVY_RGB: RGB = rgb(0.12, 0.23, 0.54);       // #1E3A8A
const COLOR_BLUE_RGB: RGB = rgb(0.15, 0.39, 0.92);       // #2563EB
const COLOR_DARK_RGB: RGB = rgb(0.06, 0.09, 0.16);       // #0F172A
const COLOR_GRAY_RGB: RGB = rgb(0.39, 0.45, 0.55);       // #64748B
const COLOR_LIGHT_GRAY_RGB: RGB = rgb(0.95, 0.96, 0.98); // #F1F5F9
const COLOR_BORDER_RGB: RGB = rgb(0.80, 0.83, 0.88);     // #CBD5E1
const COLOR_WHITE_RGB: RGB = rgb(1, 1, 1);
const COLOR_AMBER_BG_RGB: RGB = rgb(0.99, 0.95, 0.78);   // #FEF3C7
const COLOR_AMBER_TXT_RGB: RGB = rgb(0.57, 0.25, 0.05);  // #92400E
const COLOR_AMBER_BORDER_RGB: RGB = rgb(0.85, 0.47, 0.02); // #D97706
const COLOR_GREEN_BG_RGB: RGB = rgb(0.86, 0.99, 0.90);   // #DCFCE7
const COLOR_GREEN_TXT_RGB: RGB = rgb(0.09, 0.40, 0.20);  // #166534
const COLOR_GREEN_BORDER_RGB: RGB = rgb(0.09, 0.64, 0.29); // #16A34A

const WINANSI_VALID_HIGH_CODEPOINTS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

function sanitizarTexto(texto?: string | null): string {
  if (!texto) return '';
  const normalizado = texto
    .normalize('NFC')
    .replace(/\u00A0/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013/g, '-')
    .replace(/\u2014/g, '--')
    .replace(/\u2026/g, '...')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  let resultado = '';
  for (const ch of normalizado) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      ch === '\n' ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WINANSI_VALID_HIGH_CODEPOINTS.has(code)
    ) {
      resultado += ch;
    } else if (code !== 0xfffd) {
      resultado += ' ';
    }
  }
  return resultado.trim();
}

function normalizarTextoExcel(texto?: string | null): string {
  if (!texto) return '';
  return texto
    .normalize('NFC')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .trim();
}

function partirTextoEnLineas(texto: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  if (!texto) return [''];
  const parrafos = texto.split('\n');
  const lineas: string[] = [];

  for (const parrafo of parrafos) {
    const palabras = parrafo.split(' ').filter(Boolean);
    if (palabras.length === 0) {
      lineas.push('');
      continue;
    }
    let lineaActual = '';
    for (const palabra of palabras) {
      const tentativa = lineaActual ? `${lineaActual} ${palabra}` : palabra;
      let width = 0;
      try {
        width = font.widthOfTextAtSize(tentativa, fontSize);
      } catch {
        width = tentativa.length * (fontSize * 0.55);
      }

      if (width <= maxWidth) {
        lineaActual = tentativa;
      } else {
        if (lineaActual) lineas.push(lineaActual);
        lineaActual = palabra;
      }
    }
    if (lineaActual) lineas.push(lineaActual);
  }

  return lineas.length > 0 ? lineas : [''];
}

function drawCenteredText(
  page: PDFPage,
  text: string,
  y: number,
  font: PDFFont,
  size: number,
  color: RGB,
  boxX?: number,
  boxWidth?: number,
) {
  const safeText = sanitizarTexto(text);
  let w = 0;
  try {
    w = font.widthOfTextAtSize(safeText, size);
  } catch {
    w = safeText.length * (size * 0.55);
  }
  const targetX =
    boxX !== undefined && boxWidth !== undefined
      ? boxX + (boxWidth - w) / 2
      : PAGE_WIDTH / 2 - w / 2;
  page.drawText(safeText, {
    x: targetX,
    y,
    font,
    size,
    color,
  });
}

function obtenerRutaLogo(): string | null {
  const rutasPosibles = [
    '/app/src/assets/logo-iestp-suiza.png',
    resolve(process.cwd(), 'src/assets/logo-iestp-suiza.png'),
    resolve(process.cwd(), 'backend/src/assets/logo-iestp-suiza.png'),
    resolve(process.cwd(), 'assets/logo-iestp-suiza.png'),
    resolve(__dirname, '../../assets/logo-iestp-suiza.png'),
    resolve(__dirname, '../assets/logo-iestp-suiza.png'),
    resolve(__dirname, '../../../src/assets/logo-iestp-suiza.png'),
    resolve(process.cwd(), '../frontend/src/assets/LOGO 2.png'),
    resolve(process.cwd(), 'frontend/src/assets/LOGO 2.png'),
  ];
  for (const r of rutasPosibles) {
    if (existsSync(r)) return r;
  }
  return null;
}

export class CatalogoExportadorService {
  /**
   * Genera un documento PDF oficial con portada institucional, tablas paginadas
   * y bloque de visación y control.
   */
  async exportarPdf(meta: MetadatosExportacion): Promise<Buffer> {
    const doc = await PDFDocument.create();
    const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontItalic = await doc.embedFont(StandardFonts.HelveticaOblique);

    const isSuiza = meta.codigoCatalogo === 'SUIZA-BSP';
    const dataHash = calcularHashIntegridad(meta.items);
    const { operacionId, naturalezaEmision, snapshotId } = obtenerDetallesEmision(meta, dataHash);
    const est = resolverEtiquetasEstado(meta, naturalezaEmision, snapshotId);

    // Cargar e incrustar logo si existe
    let logoImage = null;
    try {
      const rutaLogo = obtenerRutaLogo();
      if (rutaLogo) {
        const logoBytes = readFileSync(rutaLogo);
        logoImage = await doc.embedPng(logoBytes);
      }
    } catch (err) {
      console.warn('[PDF EXPORT] Aviso: No se pudo incrustar logo PNG:', err);
      logoImage = null;
    }

    // -------------------------------------------------------------------------
    // PÁGINA 1: PORTADA INSTITUCIONAL
    // -------------------------------------------------------------------------
    const coverPage = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);

    // Marco exterior institucional
    coverPage.drawRectangle({
      x: MARGIN,
      y: MARGIN,
      width: USABLE_WIDTH,
      height: PAGE_HEIGHT - 2 * MARGIN,
      borderColor: COLOR_NAVY_RGB,
      borderWidth: 2,
    });

    // Marco interior sutil
    coverPage.drawRectangle({
      x: MARGIN + 4,
      y: MARGIN + 4,
      width: USABLE_WIDTH - 8,
      height: PAGE_HEIGHT - 2 * MARGIN - 8,
      borderColor: COLOR_BORDER_RGB,
      borderWidth: 0.8,
    });

    // Dibujar logo
    let logoBottomY = 475;
    if (logoImage) {
      const logoW = 55;
      const logoH = 55;
      const logoX = PAGE_WIDTH / 2 - logoW / 2;
      const logoY = 485;
      coverPage.drawImage(logoImage, {
        x: logoX,
        y: logoY,
        width: logoW,
        height: logoH,
      });
      logoBottomY = logoY - 10;
    }

    // Encabezado institucional superior
    const lineaPais = 'REPÚBLICA DEL PERÚ';
    const lineaSector = 'GOBIERNO REGIONAL DE UCAYALI — DIRECCIÓN REGIONAL DE EDUCACIÓN';
    const lineaInst = 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"';

    drawCenteredText(coverPage, lineaPais, logoBottomY, fontBold, 10, COLOR_GRAY_RGB);
    drawCenteredText(coverPage, lineaSector, logoBottomY - 14, fontRegular, 8.5, COLOR_GRAY_RGB);
    drawCenteredText(coverPage, lineaInst, logoBottomY - 32, fontBold, 14, COLOR_NAVY_RGB);

    // Línea separadora decorativa
    coverPage.drawLine({
      start: { x: MARGIN + 60, y: logoBottomY - 42 },
      end: { x: PAGE_WIDTH - MARGIN - 60, y: logoBottomY - 42 },
      thickness: 1.5,
      color: COLOR_NAVY_RGB,
    });

    // Título Principal del Catálogo
    const titleY = logoBottomY - 68;
    drawCenteredText(coverPage, meta.denominacionOficial.toUpperCase(), titleY, fontBold, 15, COLOR_DARK_RGB);
    drawCenteredText(coverPage, meta.subtitulo, titleY - 18, fontRegular, 10.5, COLOR_GRAY_RGB);

    // Badge institucional de Estado / Respaldo Normativo
    const badgeW = 560;
    const badgeH = isSuiza ? 52 : 46;
    const badgeX = PAGE_WIDTH / 2 - badgeW / 2;
    const badgeY = titleY - 82;

    const badgeBg = est.esSuizaTrabajo || est.esBorrador
      ? COLOR_AMBER_BG_RGB
      : est.esHistorico
        ? rgb(0.93, 0.95, 0.98)
        : COLOR_GREEN_BG_RGB;
    const badgeBorder = est.esSuizaTrabajo || est.esBorrador
      ? COLOR_AMBER_BORDER_RGB
      : est.esHistorico
        ? COLOR_NAVY_RGB
        : COLOR_GREEN_BORDER_RGB;
    const badgeTxtColor = est.esSuizaTrabajo || est.esBorrador
      ? COLOR_AMBER_TXT_RGB
      : est.esHistorico
        ? COLOR_NAVY_RGB
        : COLOR_GREEN_TXT_RGB;

    coverPage.drawRectangle({
      x: badgeX,
      y: badgeY,
      width: badgeW,
      height: badgeH,
      color: badgeBg,
      borderColor: badgeBorder,
      borderWidth: 1,
    });

    if (est.esSuizaTrabajo) {
      drawCenteredText(
        coverPage,
        est.badgeTitulo,
        badgeY + badgeH - 15,
        fontBold,
        10.5,
        badgeTxtColor,
      );
      drawCenteredText(
        coverPage,
        est.badgeSubtitulo,
        badgeY + badgeH - 29,
        fontBold,
        9,
        badgeTxtColor,
      );
      drawCenteredText(
        coverPage,
        'ADVERTENCIA: Tarifario pendiente de aprobación mediante Resolución Directoral',
        badgeY + 8,
        fontItalic,
        8,
        badgeTxtColor,
      );
    } else {
      drawCenteredText(
        coverPage,
        est.badgeTitulo,
        badgeY + badgeH - 16,
        fontBold,
        est.esBorrador ? 10 : 11,
        badgeTxtColor,
      );
      drawCenteredText(
        coverPage,
        est.badgeSubtitulo,
        badgeY + 11,
        fontBold,
        9,
        COLOR_DARK_RGB,
      );
    }

    // Cuadro de Metadatos y Control Institucional
    const boxW = 730;
    const boxH = 176;
    const boxX = PAGE_WIDTH / 2 - boxW / 2;
    const boxY = 115;

    // Fondo y marco exterior del cuadro
    coverPage.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      color: COLOR_WHITE_RGB,
      borderColor: COLOR_BORDER_RGB,
      borderWidth: 1,
    });

    // Franja de encabezado del cuadro institucional
    const boxHeaderH = 22;
    const boxHeaderY = boxY + boxH - boxHeaderH;
    coverPage.drawRectangle({
      x: boxX,
      y: boxHeaderY,
      width: boxW,
      height: boxHeaderH,
      color: COLOR_NAVY_RGB,
    });
    drawCenteredText(
      coverPage,
      'CUADRO DE CONTROL Y METADATOS INSTITUCIONALES',
      boxHeaderY + 6.5,
      fontBold,
      8.5,
      COLOR_WHITE_RGB,
      boxX,
      boxW,
    );

    // Dimensiones de celdas para filas de datos (7 filas de 22 pt cada una)
    const rowH = 22;
    const colLblW = 135;
    const colValW = 230;
    const col1X = boxX;
    const col2X = boxX + colLblW;
    const col3X = boxX + colLblW + colValW;
    const col4X = boxX + 2 * colLblW + colValW;
    const padX = 8;
    const textOffsetY = 6.5;

    // Definición de las 7 filas del cuadro
    // Filas 0 a 4: estructura de 4 columnas (Etiqueta 1, Valor 1, Etiqueta 2, Valor 2)
    // Filas 5 y 6: estructura de 2 columnas con valor expandido (Etiqueta, Valor expandido de 595 pt)
    const filasMetadata = [
      // Fila 0
      {
        tipo: 'split' as const,
        lbl1: 'Catálogo Institucional:',
        val1: meta.codigoCatalogo,
        val1Font: fontBold,
        val1Color: COLOR_DARK_RGB,
        val1Size: 8,
        lbl2: 'Total de Conceptos:',
        val2: `${meta.totalRegistros} conceptos institucionales`,
        val2Font: fontRegular,
        val2Color: COLOR_DARK_RGB,
        val2Size: 8,
      },
      // Fila 1
      {
        tipo: 'split' as const,
        lbl1: 'Versión Institucional:',
        val1: meta.versionTexto,
        val1Font: fontRegular,
        val1Color: COLOR_DARK_RGB,
        val1Size: 7.6,
        lbl2: 'Fecha y Hora de Emisión:',
        val2: meta.fechaGeneracion.toLocaleString('es-PE', { timeZone: 'America/Lima' }),
        val2Font: fontRegular,
        val2Color: COLOR_DARK_RGB,
        val2Size: 7.8,
      },
      // Fila 2
      {
        tipo: 'split' as const,
        lbl1: 'Naturaleza de Emisión:',
        val1: est.naturalezaEmision,
        val1Font: fontRegular,
        val1Color: COLOR_DARK_RGB,
        val1Size: 7.4,
        lbl2: 'Responsable de Emisión:',
        val2: meta.usuarioResponsable,
        val2Font: fontRegular,
        val2Color: COLOR_DARK_RGB,
        val2Size: 8,
      },
      // Fila 3
      {
        tipo: 'split' as const,
        lbl1: 'Estado Institucional:',
        val1: est.estadoInstitucional,
        val1Font: fontBold,
        val1Color: est.esVigente ? COLOR_GREEN_TXT_RGB : est.esHistorico ? COLOR_NAVY_RGB : COLOR_AMBER_TXT_RGB,
        val1Size: 8,
        lbl2: 'Estado de Publicación:',
        val2: est.estadoPublicacion,
        val2Font: fontBold,
        val2Color: est.esVigente ? COLOR_GREEN_TXT_RGB : est.esHistorico ? COLOR_NAVY_RGB : COLOR_AMBER_TXT_RGB,
        val2Size: 7.6,
      },
      // Fila 4
      {
        tipo: 'split' as const,
        lbl1: 'ID Operación (UUID):',
        val1: operacionId,
        val1Font: fontRegular,
        val1Color: COLOR_NAVY_RGB,
        val1Size: 7.2,
        lbl2: est.idTrazabilidadLabel,
        val2: est.idTrazabilidadValor,
        val2Font: fontRegular,
        val2Color: snapshotId ? COLOR_DARK_RGB : COLOR_GRAY_RGB,
        val2Size: 7.2,
      },
      // Fila 5: Sustento Normativo (ancho completo)
      {
        tipo: 'full' as const,
        lbl: 'Sustento Normativo:',
        val: est.sustentoNormativo,
        valFont: fontRegular,
        valColor: est.esSuizaTrabajo || est.esBorrador ? COLOR_AMBER_TXT_RGB : COLOR_DARK_RGB,
        valSize: 7.8,
      },
      // Fila 6: Hash SHA-256 (ancho completo)
      {
        tipo: 'full' as const,
        lbl: 'Hash SHA-256 (Datos):',
        val: dataHash,
        valFont: fontRegular,
        valColor: COLOR_GRAY_RGB,
        valSize: 7.2,
      },
    ];

    for (let rIdx = 0; rIdx < filasMetadata.length; rIdx++) {
      const fila = filasMetadata[rIdx];
      const rowY = boxHeaderY - (rIdx + 1) * rowH;

      // Color alterno de fondo (Zebra: filas impares con fondo suave #F8FAFC)
      if (rIdx % 2 === 1) {
        coverPage.drawRectangle({
          x: boxX,
          y: rowY,
          width: boxW,
          height: rowH,
          color: rgb(0.97, 0.98, 0.99),
        });
      }

      // Línea horizontal inferior de la fila
      coverPage.drawLine({
        start: { x: boxX, y: rowY },
        end: { x: boxX + boxW, y: rowY },
        thickness: 0.5,
        color: COLOR_BORDER_RGB,
      });

      const textY = rowY + textOffsetY;

      if (fila.tipo === 'split') {
        // Columna 1: Etiqueta 1
        coverPage.drawText(fila.lbl1, {
          x: col1X + padX,
          y: textY,
          font: fontBold,
          size: 8,
          color: COLOR_NAVY_RGB,
        });

        // Divisor vertical Col 1 / Col 2
        coverPage.drawLine({
          start: { x: col2X, y: rowY },
          end: { x: col2X, y: rowY + rowH },
          thickness: 0.5,
          color: COLOR_BORDER_RGB,
        });

        // Columna 2: Valor 1
        coverPage.drawText(sanitizarTexto(fila.val1), {
          x: col2X + padX,
          y: textY,
          font: fila.val1Font || fontRegular,
          size: fila.val1Size || 8,
          color: fila.val1Color || COLOR_DARK_RGB,
        });

        // Divisor vertical Col 2 / Col 3
        coverPage.drawLine({
          start: { x: col3X, y: rowY },
          end: { x: col3X, y: rowY + rowH },
          thickness: 0.5,
          color: COLOR_BORDER_RGB,
        });

        // Columna 3: Etiqueta 2
        coverPage.drawText(sanitizarTexto(fila.lbl2), {
          x: col3X + padX,
          y: textY,
          font: fontBold,
          size: 8,
          color: COLOR_NAVY_RGB,
        });

        // Divisor vertical Col 3 / Col 4
        coverPage.drawLine({
          start: { x: col4X, y: rowY },
          end: { x: col4X, y: rowY + rowH },
          thickness: 0.5,
          color: COLOR_BORDER_RGB,
        });

        // Columna 4: Valor 2
        coverPage.drawText(sanitizarTexto(fila.val2), {
          x: col4X + padX,
          y: textY,
          font: fila.val2Font || fontRegular,
          size: fila.val2Size || 8,
          color: fila.val2Color || COLOR_DARK_RGB,
        });
      } else {
        // Fila expandida (Etiqueta + Valor de ancho completo de 595 pt)
        coverPage.drawText(sanitizarTexto(fila.lbl), {
          x: col1X + padX,
          y: textY,
          font: fontBold,
          size: fila.lbl === 'Hash SHA-256 (Datos):' ? 7.8 : 8,
          color: COLOR_NAVY_RGB,
        });

        // Divisor vertical Col 1 / Col expandida
        coverPage.drawLine({
          start: { x: col2X, y: rowY },
          end: { x: col2X, y: rowY + rowH },
          thickness: 0.5,
          color: COLOR_BORDER_RGB,
        });

        coverPage.drawText(sanitizarTexto(fila.val), {
          x: col2X + padX,
          y: textY,
          font: fila.valFont || fontRegular,
          size: fila.valSize || 8,
          color: fila.valColor || COLOR_DARK_RGB,
        });
      }
    }

    // Pie de portada
    drawCenteredText(
      coverPage,
      'Sistema Integrado de Gestión Documental (SIGD) — Módulo de Catálogos Institucionales',
      MARGIN + 16,
      fontItalic,
      8,
      COLOR_GRAY_RGB,
    );

    // -------------------------------------------------------------------------
    // PÁGINAS DE TABLA: CONFIGURACIÓN DE COLUMNAS
    // -------------------------------------------------------------------------
    interface ColDef {
      header: string;
      width: number;
      align: 'left' | 'center' | 'right';
      field: (it: ItemExportacion) => string;
    }

    // Configuración de anchos para 8 columnas en SUIZA-BSP (total útil = 771.89 pt en A4 Landscape)
    const colsSuiza: ColDef[] = [
      { header: 'N.º', width: 26, align: 'center', field: (it) => String(it.numero).padStart(2, '0') },
      { header: 'Código', width: 70, align: 'center', field: (it) => it.codigo },
      { header: 'Denominación del Bien o Servicio', width: 195, align: 'left', field: (it) => it.nombre },
      {
        header: 'Categoría / Rubro',
        width: 125,
        align: 'left',
        field: (it) => it.rubro || 'Gestión de Recursos Propios y Actividades Productivas',
      },
      { header: 'Tarifa (S/.)', width: 60, align: 'right', field: (it) => it.precioTexto },
      {
        header: 'Requisitos',
        width: 155.89,
        align: 'left',
        field: (it) => (it.requisitos.length > 0 ? it.requisitos.join(' • ') : 'Ninguno'),
      },
      { header: 'Estado\nInstitucional', width: 70, align: 'center', field: () => 'ACTIVO' },
      { header: 'Estado de\nPublicación', width: 70, align: 'center', field: () => 'NO PUBLICADO' },
    ];

    const colsTupa: ColDef[] = [
      { header: 'N.º', width: 30, align: 'center', field: (it) => String(it.numero).padStart(2, '0') },
      { header: 'Código', width: 60, align: 'center', field: (it) => it.codigo },
      { header: 'Denominación del Procedimiento', width: 225, align: 'left', field: (it) => it.nombre },
      { header: 'Dependencia Responsable', width: 150, align: 'left', field: (it) => it.dependencia || '-' },
      { header: 'Derecho de Trámite', width: 90, align: 'left', field: (it) => it.precioTexto },
      {
        header: 'Requisitos',
        width: 216,
        align: 'left',
        field: (it) => (it.requisitos.length > 0 ? it.requisitos.join(' • ') : 'Ninguno'),
      },
    ];

    const columnas = isSuiza ? colsSuiza : colsTupa;

    // Altura de fila de encabezado y filas de datos
    const HEADER_ROW_HEIGHT = 22;
    const BASE_LINE_HEIGHT = 10;
    const PADDING_Y = 3;
    const PADDING_X = 5;

    // Control de paginación de datos
    const tablePages: PDFPage[] = [];
    let currentY = 0;

    const startNewTablePage = (): PDFPage => {
      const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      tablePages.push(page);

      // Encabezado de página
      page.drawText(`INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"`, {
        x: MARGIN,
        y: PAGE_HEIGHT - 25,
        font: fontBold,
        size: 9,
        color: COLOR_NAVY_RGB,
      });

      const headerRight = sanitizarTexto(est.headerRight);

      const rightW = fontRegular.widthOfTextAtSize(headerRight, 8.5);
      page.drawText(headerRight, {
        x: PAGE_WIDTH - MARGIN - rightW,
        y: PAGE_HEIGHT - 25,
        font: fontRegular,
        size: 8.5,
        color: COLOR_GRAY_RGB,
      });

      // Línea de regla de encabezado
      page.drawLine({
        start: { x: MARGIN, y: PAGE_HEIGHT - 32 },
        end: { x: PAGE_WIDTH - MARGIN, y: PAGE_HEIGHT - 32 },
        thickness: 0.8,
        color: COLOR_NAVY_RGB,
      });

      // Dibujar cabecera de la tabla
      let curX = MARGIN;
      const headerY = PAGE_HEIGHT - 55;

      // Fondo azul marino del encabezado
      page.drawRectangle({
        x: MARGIN,
        y: headerY,
        width: USABLE_WIDTH,
        height: HEADER_ROW_HEIGHT,
        color: COLOR_NAVY_RGB,
      });

      for (const col of columnas) {
        const headerLines = col.header.split('\n');
        const totalHeaderLinesH = headerLines.length * 8.5;
        const startHeaderY = headerY + (HEADER_ROW_HEIGHT - totalHeaderLinesH) / 2 + (headerLines.length - 1) * 8.5 + 2;

        for (let hlIdx = 0; hlIdx < headerLines.length; hlIdx++) {
          const hLine = headerLines[hlIdx];
          let titleW = 0;
          try {
            titleW = fontBold.widthOfTextAtSize(hLine, 7.8);
          } catch {
            titleW = hLine.length * 4.6;
          }

          let textX = curX + PADDING_X;
          if (col.align === 'center') textX = curX + (col.width - titleW) / 2;
          if (col.align === 'right') textX = curX + col.width - titleW - PADDING_X;

          const lineY = startHeaderY - hlIdx * 8.5;

          page.drawText(hLine, {
            x: Math.max(curX + 2, textX),
            y: lineY,
            font: fontBold,
            size: 7.8,
            color: COLOR_WHITE_RGB,
          });
        }

        // Divisor vertical
        page.drawLine({
          start: { x: curX + col.width, y: headerY },
          end: { x: curX + col.width, y: headerY + HEADER_ROW_HEIGHT },
          thickness: 0.5,
          color: rgb(0.25, 0.38, 0.65),
        });

        curX += col.width;
      }

      currentY = headerY;
      return page;
    };

    // Iniciar primera página de tabla
    let currentPage: PDFPage = startNewTablePage();

    // Dibujar cada concepto / procedimiento
    for (let i = 0; i < meta.items.length; i++) {
      const it = meta.items[i];

      // Calcular líneas de texto necesarias para cada celda
      const celdasLineas = columnas.map((col) => {
        const val = sanitizarTexto(col.field(it));
        const maxW = col.width - 2 * PADDING_X;
        return partirTextoEnLineas(val, fontRegular, 8, maxW);
      });

      const maxLineas = Math.max(...celdasLineas.map((l) => l.length), 1);
      const rowHeight = Math.max(16, maxLineas * BASE_LINE_HEIGHT + 2 * PADDING_Y);

      // Si no cabe en la página actual, saltar a nueva página
      if (currentY - rowHeight < MARGIN + 22) {
        currentPage = startNewTablePage();
      }

      const rowY = currentY - rowHeight;

      // Color de fondo alterno (Zebra)
      if (i % 2 === 1) {
        currentPage.drawRectangle({
          x: MARGIN,
          y: rowY,
          width: USABLE_WIDTH,
          height: rowHeight,
          color: COLOR_LIGHT_GRAY_RGB,
        });
      }

      // Borde inferior de fila
      currentPage.drawLine({
        start: { x: MARGIN, y: rowY },
        end: { x: PAGE_WIDTH - MARGIN, y: rowY },
        thickness: 0.5,
        color: COLOR_BORDER_RGB,
      });

      // Dibujar contenido de cada celda
      let curX = MARGIN;
      for (let cIdx = 0; cIdx < columnas.length; cIdx++) {
        const col = columnas[cIdx];
        const lineas = celdasLineas[cIdx];

        for (let lIdx = 0; lIdx < lineas.length; lIdx++) {
          const linea = lineas[lIdx];
          let w = 0;
          try {
            w = fontRegular.widthOfTextAtSize(linea, 8);
          } catch {
            w = linea.length * 4.4;
          }

          let textX = curX + PADDING_X;
          if (col.align === 'center') textX = curX + (col.width - w) / 2;
          if (col.align === 'right') textX = curX + col.width - w - PADDING_X;

          const textY = rowY + rowHeight - PADDING_Y - (lIdx + 1) * BASE_LINE_HEIGHT + 2;

          currentPage.drawText(linea, {
            x: Math.max(curX + 2, textX),
            y: textY,
            font: fontRegular,
            size: 8,
            color: COLOR_DARK_RGB,
          });
        }

        // Borde vertical de celda
        currentPage.drawLine({
          start: { x: curX + col.width, y: rowY },
          end: { x: curX + col.width, y: rowY + rowHeight },
          thickness: 0.5,
          color: COLOR_BORDER_RGB,
        });

        curX += col.width;
      }

      currentY = rowY;
    }

    // -------------------------------------------------------------------------
    // BLOQUE INSTITUCIONAL DE VISACIÓN Y CONTROL AL FINAL
    // -------------------------------------------------------------------------
    const blockSignatureHeight = 70;
    if (currentY - blockSignatureHeight < MARGIN + 22) {
      currentPage = startNewTablePage();
    }

    const signY = currentY - blockSignatureHeight;
    const signW = 280;
    const sign1X = MARGIN + 40;
    const sign2X = PAGE_WIDTH - MARGIN - signW - 40;

    // Recuadro / Línea de visación 1 (Izquierda: Control Técnico)
    currentPage.drawLine({
      start: { x: sign1X, y: signY + 40 },
      end: { x: sign1X + signW, y: signY + 40 },
      thickness: 1,
      color: COLOR_DARK_RGB,
    });
    drawCenteredText(
      currentPage,
      'CONTROL Y REVISIÓN TÉCNICA',
      signY + 27,
      fontBold,
      8.5,
      COLOR_DARK_RGB,
      sign1X,
      signW,
    );
    drawCenteredText(
      currentPage,
      'ÁREA DE PRODUCCIÓN Y SERVICIOS',
      signY + 14,
      fontRegular,
      8,
      COLOR_GRAY_RGB,
      sign1X,
      signW,
    );

    // Recuadro / Línea de visación 2 (Derecha: Dirección General)
    currentPage.drawLine({
      start: { x: sign2X, y: signY + 40 },
      end: { x: sign2X + signW, y: signY + 40 },
      thickness: 1,
      color: COLOR_DARK_RGB,
    });
    drawCenteredText(
      currentPage,
      'DIRECCIÓN GENERAL',
      signY + 27,
      fontBold,
      8.5,
      COLOR_DARK_RGB,
      sign2X,
      signW,
    );
    drawCenteredText(
      currentPage,
      'RECEPCIÓN INSTITUCIONAL',
      signY + 14,
      fontRegular,
      8,
      COLOR_GRAY_RGB,
      sign2X,
      signW,
    );

    // Leyenda institucional obligatoria
    drawCenteredText(
      currentPage,
      'ESPACIO EXCLUSIVO PARA REVISIÓN, VISACIÓN Y TRÁMITE INSTITUCIONAL',
      signY,
      fontItalic,
      7.5,
      COLOR_GRAY_RGB,
    );

    // -------------------------------------------------------------------------
    // NUMERACIÓN DE PÁGINAS Y PIE EN TODAS LAS HOJAS DE TABLA
    // -------------------------------------------------------------------------
    const totalPages = doc.getPageCount();
    for (let pIdx = 1; pIdx < totalPages; pIdx++) {
      const p = doc.getPage(pIdx);
      const footerText = `Página ${pIdx + 1} de ${totalPages}`;
      const footerLegal = sanitizarTexto(est.footerLegal);

      p.drawLine({
        start: { x: MARGIN, y: MARGIN + 15 },
        end: { x: PAGE_WIDTH - MARGIN, y: MARGIN + 15 },
        thickness: 0.5,
        color: COLOR_BORDER_RGB,
      });

      p.drawText(footerLegal, {
        x: MARGIN,
        y: MARGIN + 4,
        font: fontRegular,
        size: 7.5,
        color: COLOR_GRAY_RGB,
      });

      const pageNumW = fontBold.widthOfTextAtSize(footerText, 8);
      p.drawText(footerText, {
        x: PAGE_WIDTH - MARGIN - pageNumW,
        y: MARGIN + 4,
        font: fontBold,
        size: 8,
        color: COLOR_NAVY_RGB,
      });
    }

    const pdfBytes = await doc.save();
    return Buffer.from(pdfBytes);
  }

  /**
   * Genera un libro Excel institucional XLSX con:
   * - Hoja 1: "Identificación del Catálogo" (Carátula institucional, metadatos y trazabilidad)
   * - Hoja 2: "Detalle de Conceptos" (Fila 1 encabezados, primera fila inmovilizada, autofiltros y formato moneda)
   */
  async exportarExcel(meta: MetadatosExportacion): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Sistema Integrado de Gestión Documental (SIGD) - IESTP Suiza';
    wb.lastModifiedBy = meta.usuarioResponsable;
    wb.created = meta.fechaGeneracion;
    wb.modified = meta.fechaGeneracion;

    const isSuiza = meta.codigoCatalogo === 'SUIZA-BSP';
    const dataHash = calcularHashIntegridad(meta.items);
    const { operacionId, naturalezaEmision, snapshotId } = obtenerDetallesEmision(meta, dataHash);
    const est = resolverEtiquetasEstado(meta, naturalezaEmision, snapshotId);

    // -------------------------------------------------------------------------
    // HOJA 1: IDENTIFICACIÓN DEL CATÁLOGO
    // -------------------------------------------------------------------------
    const wsIdent = wb.addWorksheet('Identificación del Catálogo', {
      views: [{ showGridLines: true }],
    });

    wsIdent.columns = [
      { key: 'param', width: 38 },
      { key: 'val', width: 78 },
    ];

    // Fila 1: Nombre de la institución
    wsIdent.mergeCells('A1:B1');
    const r1 = wsIdent.getCell('A1');
    r1.value = 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"';
    r1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    r1.alignment = { horizontal: 'center', vertical: 'middle' };
    r1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    wsIdent.getRow(1).height = 28;

    // Fila 2: Título Oficial
    wsIdent.mergeCells('A2:B2');
    const r2 = wsIdent.getCell('A2');
    r2.value = meta.denominacionOficial.toUpperCase();
    r2.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
    r2.alignment = { horizontal: 'center', vertical: 'middle' };
    r2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
    wsIdent.getRow(2).height = 24;

    // Fila 3: Estado Normativo y Legal
    wsIdent.mergeCells('A3:B3');
    const r3 = wsIdent.getCell('A3');
    r3.value = est.excelBanner;
    if (est.esSuizaTrabajo || est.esBorrador) {
      r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      r3.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF92400E' } };
    } else if (est.esHistorico) {
      r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      r3.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
    } else {
      r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
      r3.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF166534' } };
    }
    r3.alignment = { horizontal: 'center', vertical: 'middle' };
    wsIdent.getRow(3).height = 22;

    const itemsProc = meta.items.filter(
      (it) => it.tipoCatalogo === 'PROCEDIMIENTO_ADMINISTRATIVO' || (!it.tipoCatalogo && (it.codigo.length <= 4 || !it.rubro)),
    );
    const itemsBsp = meta.items.filter(
      (it) => it.tipoCatalogo === 'BIEN_SERVICIO_PRODUCTIVO' || (!it.tipoCatalogo && it.rubro && it.codigo.length > 4),
    );

    const anioUit = meta.versionTexto.match(/\d{4}/)?.[0] || '2026';
    const uitTexto = meta.valorUit
      ? `S/. ${Number(meta.valorUit).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Base de referencia y cálculo oficial)`
      : 'S/. 5,500.00 (Base de referencia y cálculo oficial)';

    const identData: [string, string][] = [
      ['Catálogo Institucional', meta.codigoCatalogo],
      ['Denominación Oficial', meta.denominacionOficial],
      ['Versión del Catálogo', meta.versionTexto],
      ['Estado Institucional', est.estadoInstitucional],
      ['Estado de Publicación', est.estadoPublicacion],
      ['Sustento Normativo', est.sustentoNormativo],
      ...(meta.fechaResolucion ? ([['Fecha de Resolución', meta.fechaResolucion]] as [string, string][]) : []),
      ...(meta.autoridadEmisora ? ([['Autoridad Emisora', meta.autoridadEmisora]] as [string, string][]) : []),
      [`Unidad Impositiva Tributaria (UIT ${anioUit})`, uitTexto],
      ['Total de Conceptos Registrados', `${meta.totalRegistros} conceptos institucionales`],
      ...(!isSuiza
        ? ([
            [
              'Procedimientos Administrativos',
              est.esBorrador
                ? `${itemsProc.length} procedimientos en formulación`
                : est.esHistorico
                  ? `${itemsProc.length} procedimientos archivados`
                  : `${itemsProc.length} procedimientos oficiales`,
            ],
            [
              'Bienes y Servicios Productivos',
              est.esBorrador
                ? `${itemsBsp.length} conceptos en formulación`
                : est.esHistorico
                  ? `${itemsBsp.length} conceptos archivados`
                  : `${itemsBsp.length} conceptos productivos oficializados`,
            ],
          ] as [string, string][])
        : []),
      ['Fecha y Hora de Emisión', meta.fechaGeneracion.toLocaleString('es-PE', { timeZone: 'America/Lima' })],
      ['Naturaleza de la Emisión', est.naturalezaEmision],
      ['ID Operación de Exportación (UUID)', operacionId],
      ...(!est.esSuizaTrabajo
        ? ([[est.idTrazabilidadLabel.replace(':', ''), est.idTrazabilidadValor]] as [string, string][])
        : []),
      ['Hash SHA-256 de Contenido', dataHash],
      ['Autoridad / Responsable de Emisión', meta.usuarioResponsable],
      ['Sistema Emisor Oficial', 'SIGD — Instituto de Educación Superior Tecnológico Público "Suiza"'],
    ];

    wsIdent.addRow([]); // Fila 4 vacía
    identData.forEach(([p, v], idx) => {
      const r = wsIdent.addRow([normalizarTextoExcel(String(p)), normalizarTextoExcel(String(v ?? ''))]);
      r.height = 20;
      r.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
      r.getCell(1).alignment = { vertical: 'middle' };
      r.getCell(2).font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      r.getCell(2).alignment = { vertical: 'middle' };
      r.getCell(1).border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      r.getCell(2).border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (idx % 2 === 1) {
        r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });

    // Helper reutilizable de formato corporativo para hojas tabulares
    const aplicarEstiloTabla = (
      ws: ExcelJS.Worksheet,
      columnsDef: { key: string; width: number }[],
      headers: string[],
      filas: any[][],
      monedaColIdx?: number,
      centroCols: number[] = [1, 2],
    ) => {
      ws.columns = columnsDef;
      const headerRow = ws.getRow(1);
      headerRow.height = 30;
      headerRow.values = headers;

      headerRow.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
        cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.border = {
          top: { style: 'medium', color: { argb: 'FF0F172A' } },
          bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
      });

      filas.forEach((fValues, idx) => {
        const rowIdx = idx + 2;
        const row = ws.getRow(rowIdx);

        const safeValues = fValues.map((v) =>
          typeof v === 'string' ? normalizarTextoExcel(v) : v,
        );
        // Cálculo de altura dinámica de fila
        const maxLen = safeValues.reduce((acc, v) => Math.max(acc, String(v ?? '').length), 0);
        const linesApprox = Math.max(1, Math.ceil(maxLen / 52));
        row.height = Math.max(24, Math.min(180, linesApprox * 15 + 8));

        row.values = safeValues;

        row.eachCell((cell, colNumber) => {
          cell.font = { name: 'Calibri', size: 9.5 };
          cell.alignment = { vertical: 'middle', wrapText: true };

          if (monedaColIdx && colNumber === monedaColIdx && typeof cell.value === 'number') {
            cell.numFmt = '"S/." #,##0.00';
            cell.alignment = { horizontal: 'right', vertical: 'middle' };
          } else if (monedaColIdx && colNumber === monedaColIdx) {
            cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
          } else if (centroCols.includes(colNumber)) {
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          }

          cell.border = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          };

          if (idx % 2 === 1) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          }
        });
      });

      if (filas.length > 0) {
        const lastColLetter = ws.getColumn(headers.length).letter;
        ws.autoFilter = `A1:${lastColLetter}${filas.length + 1}`;
      }
    };

    if (isSuiza) {
      // -----------------------------------------------------------------------
      // SUIZA-BSP: HOJA DE DETALLE DE BIENES Y SERVICIOS
      // -----------------------------------------------------------------------
      const wsDetalle = wb.addWorksheet('Detalle de Conceptos', {
        views: [{ state: 'frozen', xSplit: 0, ySplit: 1, activeCell: 'A2', showGridLines: true }],
        pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });

      const colsSuiza = [
        { key: 'num', width: 8 },
        { key: 'codigo', width: 24 },
        { key: 'nombre', width: 58 },
        { key: 'rubro', width: 38 },
        { key: 'precio', width: 18 },
        { key: 'requisitos', width: 62 },
        { key: 'estInst', width: 22 },
        { key: 'estPub', width: 24 },
      ];

      const headersSuiza = [
        'N.º',
        'Código Institucional',
        'Denominación del Bien o Servicio',
        'Categoría / Rubro',
        'Tarifa (S/.)',
        'Requisitos',
        'Estado Institucional',
        'Estado de Publicación',
      ];

      const filasSuiza = meta.items.map((it) => [
        it.numero,
        it.codigo,
        it.nombre,
        it.rubro || 'Gestión de Recursos Propios y Actividades Productivas',
        it.precioNumerico !== null && it.precioNumerico !== undefined ? it.precioNumerico : it.precioTexto,
        it.requisitos.length > 0 ? it.requisitos.join('\n• ') : 'Ninguno',
        'ACTIVO',
        'NO PUBLICADO',
      ]);

      aplicarEstiloTabla(wsDetalle, colsSuiza, headersSuiza, filasSuiza, 5, [1, 2, 7, 8]);
    } else {
      // -----------------------------------------------------------------------
      // TUPA: HOJAS DEDICADAS SEPARADAS POR NATURALEZA ADMINISTRATIVA
      // -----------------------------------------------------------------------

      // HOJA 2: PROCEDIMIENTOS ADMINISTRATIVOS (39 procedimientos)
      const wsProc = wb.addWorksheet('Procedimientos Administrativos', {
        views: [{ state: 'frozen', xSplit: 0, ySplit: 1, activeCell: 'A2', showGridLines: true }],
        pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });

      const colsProc = [
        { key: 'num', width: 8 },
        { key: 'codigo', width: 14 },
        { key: 'nombre', width: 55 },
        { key: 'dependencia', width: 36 },
        { key: 'autoridad', width: 30 },
        { key: 'plazo', width: 20 },
        { key: 'precio', width: 26 },
        { key: 'requisitos', width: 65 },
        { key: 'respaldo', width: 38 },
        { key: 'estado', width: 16 },
      ];

      const headersProc = [
        'N.º',
        'Código',
        'Denominación del Procedimiento',
        'Dependencia Responsable',
        'Autoridad Competente',
        'Plazo de Atención',
        'Derecho de Trámite / Tasa',
        'Requisitos',
        'Respaldo Legal / Sustento',
        'Estado',
      ];

      const estadoCeldaTabla = est.esBorrador
        ? est.estadoInstitucional
        : est.esHistorico
          ? 'HISTÓRICO'
          : 'VIGENTE';

      const filasProc = itemsProc.map((it, idx) => [
        idx + 1,
        it.codigo,
        it.nombre,
        it.dependencia || '-',
        it.autoridad || '-',
        it.plazo || '-',
        it.precioTexto || 'Gratuito',
        it.requisitos.length > 0 ? it.requisitos.join('\n• ') : 'Ninguno',
        it.baseLegal || '-',
        estadoCeldaTabla,
      ]);

      aplicarEstiloTabla(wsProc, colsProc, headersProc, filasProc, undefined, [1, 2, 6, 10]);

      // HOJA 3: BIENES Y SERVICIOS PRODUCTIVOS (33 bienes y servicios)
      const wsBsp = wb.addWorksheet('Bienes y Servicios Productivos', {
        views: [{ state: 'frozen', xSplit: 0, ySplit: 1, activeCell: 'A2', showGridLines: true }],
        pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });

      const colsBsp = [
        { key: 'num', width: 8 },
        { key: 'codigo', width: 20 },
        { key: 'nombre', width: 55 },
        { key: 'rubro', width: 36 },
        { key: 'dependencia', width: 34 },
        { key: 'unidad', width: 20 },
        { key: 'precio', width: 20 },
        { key: 'requisitos', width: 60 },
        { key: 'respaldo', width: 36 },
        { key: 'estado', width: 16 },
      ];

      const headersBsp = [
        'N.º',
        'Código Institucional',
        'Denominación del Bien o Servicio',
        'Categoría / Rubro',
        'Área o Centro de Producción',
        'Unidad de Cobro / Medida',
        'Tarifa / Precio (S/.)',
        'Requisitos y Condiciones',
        'Sustento Normativo',
        'Estado Institucional',
      ];

      const filasBsp = itemsBsp.map((it, idx) => [
        idx + 1,
        it.codigo,
        it.nombre,
        it.rubro || 'Gestión de Recursos Propios y Actividades Productivas',
        it.dependencia || 'Área de Producción / Recursos Propios',
        it.unidadMedida || 'Unidad / Servicio',
        it.precioNumerico !== null && it.precioNumerico !== undefined ? it.precioNumerico : it.precioTexto,
        it.requisitos.length > 0 ? it.requisitos.join('\n• ') : 'Ninguno',
        it.baseLegal || meta.resolucionAprobatoria || (est.esBorrador ? 'Pendiente de Resolución' : 'Sin resolución registrada'),
        est.esBorrador ? est.estadoInstitucional : est.esHistorico ? 'HISTÓRICO' : 'ACTIVO',
      ]);

      aplicarEstiloTabla(wsBsp, colsBsp, headersBsp, filasBsp, 7, [1, 2, 6, 10]);

      // HOJA 4: CATÁLOGO COMPLETO UNIFICADO (72 conceptos consolidados)
      const wsUnif = wb.addWorksheet('Catálogo Completo Unificado', {
        views: [{ state: 'frozen', xSplit: 0, ySplit: 1, activeCell: 'A2', showGridLines: true }],
        pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      });

      const colsUnif = [
        { key: 'num', width: 8 },
        { key: 'codigo', width: 16 },
        { key: 'tipo', width: 30 },
        { key: 'nombre', width: 55 },
        { key: 'dependencia', width: 34 },
        { key: 'rubro', width: 32 },
        { key: 'precio', width: 26 },
        { key: 'requisitos', width: 60 },
        { key: 'respaldo', width: 36 },
        { key: 'estado', width: 16 },
      ];

      const headersUnif = [
        'N.º',
        'Código',
        'Tipo de Concepto',
        'Denominación Oficial',
        'Área / Dependencia Responsable',
        'Categoría / Rubro',
        'Tarifa / Derecho de Trámite',
        'Requisitos',
        'Respaldo Legal / Sustento',
        'Estado',
      ];

      const filasUnif = meta.items.map((it, idx) => {
        const esProc = it.tipoCatalogo === 'PROCEDIMIENTO_ADMINISTRATIVO' || (!it.tipoCatalogo && itemsProc.includes(it));
        const tipoTexto = esProc ? 'Procedimiento Administrativo' : 'Bien o Servicio Productivo';
        return [
          idx + 1,
          it.codigo,
          tipoTexto,
          it.nombre,
          it.dependencia || (esProc ? 'Mesa de Partes / Secretaría Académica' : 'Gestión de Recursos Propios'),
          it.rubro || (esProc ? 'Trámite Académico Institucional' : 'Gestión de Recursos Propios'),
          it.precioTexto,
          it.requisitos.length > 0 ? it.requisitos.join('\n• ') : 'Ninguno',
          it.baseLegal || '-',
          estadoCeldaTabla,
        ];
      });

      aplicarEstiloTabla(wsUnif, colsUnif, headersUnif, filasUnif, undefined, [1, 2, 3, 10]);
    }

    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }
}
