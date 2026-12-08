import {
  PDFDocument,
  StandardFonts,
  rgb,
  degrees,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import {
  cargarLogoInstitucionalPng,
  cuerpoYaTerminaConDespedida,
  dibujarCabeceraSobriaInstitucionalPdf,
  dibujarPieSobrioInstitucionalPdf,
  sanitizarTextoWinAnsi,
  envolverLineasPdf,
  INSTITUCION_DIRECCION,
  INSTITUCION_SIGLA,
  INSTITUCION_SISTEMA,
} from './institucionalPdf.helper.js';
import type {
  AlineacionTexto,
  ContenidoEstructuradoDoc,
  NodoBloqueDocumento,
  NodoEnLinea,
  NodoListaOrdenadaRico,
  NodoListaVinetasRico,
  NodoTablaRico,
} from './documentoContenido.schema.js';
import {
  PLANTILLA_MEMORANDO_DEFAULT,
  PLANTILLA_MEMORANDO_NSP_V1,
  PLANTILLA_MEMORANDO_V2,
  type DatosPlantillaNspDto,
} from './memorandos.types.js';
import {
  ALTO_ESTAMPA_FIRMA,
  dibujarRecuadroReservaFirmaDigitalPdf,
} from './padesEstampaVisual.util.js';

export type PlantillaRicardoVariante =
  | typeof PLANTILLA_MEMORANDO_DEFAULT
  | typeof PLANTILLA_MEMORANDO_V2
  | typeof PLANTILLA_MEMORANDO_NSP_V1;

export interface DatosRenderMemorandoRicardo {
  documento_interno_id: string;
  plantilla_codigo: PlantillaRicardoVariante;
  plantilla_version: number;
  modo: 'BORRADOR' | 'PREPARADO_PARA_FIRMA' | 'EMITIDO_SIN_FIRMA';
  numero_documento: string | null;
  sigla_emisor?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  datos_nsp?: DatosPlantillaNspDto | null;
  area_emisora_nombre: string;
  area_emisora_codigo?: string;
  area_destinataria_nombre: string;
  area_destinataria_codigo?: string;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  expediente_cut?: string | null;
  fecha_documento: string | Date;
  usuario_creador?: string | null;
  firma_requerida?: boolean;
}

const LEMA_OFICIAL_2026 = '"Año de la Esperanza y el Fortalecimiento de la Democracia"';

// Dimensiones A4 oficiales con márgenes de 25 mm exactos (70.87 pt)
const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN = 70.87;
const MARGEN_SUP = 52;
const MARGEN_INF = 62;
const ANCHO_UTIL = A4_ANCHO - MARGEN * 2; // 453.54 pt

// Paleta oficial monocromática sobria (negro, grises neutros oscuros y fondo blanco; sin azul)
const NEGRO = rgb(0, 0, 0);
const BORDE_SOBRIO = rgb(0.28, 0.28, 0.28);
const FONDO_HDR_TABLA = rgb(0.93, 0.93, 0.93);
const FONDO_ZEBRA = rgb(0.975, 0.975, 0.975);

interface ConfigTipografiaVariante {
  cuerpoSize: number;
  interlineado: number;
  separacionParrafo: number;
  cabeceraSize: number;
  tablaSize: number;
}

const PRESET_V2_GENERAL: ConfigTipografiaVariante = {
  cuerpoSize: 10.2,
  interlineado: 1.42,
  separacionParrafo: 6.5,
  cabeceraSize: 9.4,
  tablaSize: 8.8,
};

const PRESET_NSP_V1: ConfigTipografiaVariante = {
  cuerpoSize: 9.4,
  interlineado: 1.34,
  separacionParrafo: 4.2,
  cabeceraSize: 8.9,
  tablaSize: 8.2,
};

interface SegmentoLinea {
  texto: string;
  ancho: number;
  font: PDFFont;
  underline: boolean;
  esEspacio: boolean;
}

interface LineaRica {
  segmentos: SegmentoLinea[];
  anchoTotal: number;
  esUltimaLineaParrafo: boolean;
}

function formatearFechaLarga(valor: string | Date): { fechaTexto: string; anio: number } {
  const fecha = valor instanceof Date ? valor : new Date(valor);
  const valida = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  const dia = valida.getDate();
  const mes = meses[valida.getMonth()] ?? 'enero';
  const anio = valida.getFullYear();
  return {
    fechaTexto: `Pucallpa, ${dia} de ${mes} de ${anio}`,
    anio,
  };
}

function resolverTituloPrincipal(datos: DatosRenderMemorandoRicardo, anio: number): string {
  const sigla = sanitizarTextoWinAnsi(
    (datos.sigla_emisor || datos.area_emisora_codigo || 'AREA').trim().toUpperCase(),
  );
  const esNsp = datos.plantilla_codigo === PLANTILLA_MEMORANDO_NSP_V1;

  if (datos.modo === 'BORRADOR' || !datos.numero_documento) {
    return esNsp
      ? `MEMORÁNDUM DE INASISTENCIA A EVALUACIÓN (NSP) N.º ______ - ${anio}-IESTP-SUIZA/${sigla}`
      : `MEMORANDO N.º ______ - ${anio}-IESTP-SUIZA/${sigla}`;
  }

  const numLimpo = sanitizarTextoWinAnsi(datos.numero_documento.trim());
  if (!esNsp) {
    return numLimpo;
  }

  if (/^MEMOR[ÁA]ND?O/i.test(numLimpo)) {
    return numLimpo.replace(
      /^MEMOR[ÁA]ND?UM|^MEMOR[ÁA]NDO|^MEMORANDO/i,
      'MEMORÁNDUM DE INASISTENCIA A EVALUACIÓN (NSP)',
    );
  }
  return `MEMORÁNDUM DE INASISTENCIA A EVALUACIÓN (NSP) · ${numLimpo}`;
}

export async function renderizarMemorandoFormatoRicardoA4(
  datos: DatosRenderMemorandoRicardo,
): Promise<Buffer> {
  const esNsp = datos.plantilla_codigo === PLANTILLA_MEMORANDO_NSP_V1;
  const esBorrador = datos.modo === 'BORRADOR';
  const cfg = esNsp ? PRESET_NSP_V1 : PRESET_V2_GENERAL;
  const { fechaTexto, anio } = formatearFechaLarga(datos.fecha_documento);
  const tituloPrincipal = resolverTituloPrincipal(datos, anio);
  const lineHeightCuerpo = cfg.cuerpoSize * cfg.interlineado;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    `${tituloPrincipal} — ${sanitizarTextoWinAnsi((datos.asunto || 'SIN ASUNTO').slice(0, 60))}`,
  );
  pdfDoc.setAuthor(INSTITUCION_SIGLA);
  pdfDoc.setCreator(
    `${INSTITUCION_SISTEMA} · DocuCore (${datos.plantilla_codigo} v${datos.plantilla_version})`,
  );

  const [fontNormal, fontBold, fontItalic, fontBoldItalic] = await Promise.all([
    pdfDoc.embedFont(StandardFonts.Helvetica),
    pdfDoc.embedFont(StandardFonts.HelveticaBold),
    pdfDoc.embedFont(StandardFonts.HelveticaOblique),
    pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique),
  ]);

  const logoBytes = cargarLogoInstitucionalPng();
  const logoImg =
    logoBytes && logoBytes.byteLength > 0
      ? await pdfDoc.embedPng(logoBytes).catch(() => undefined)
      : undefined;

  const paginas: PDFPage[] = [];
  let page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  paginas.push(page);
  let y = A4_ALTO - MARGEN_SUP;

  const seleccionarFuente = (bold?: boolean, italic?: boolean): PDFFont => {
    if (bold && italic) return fontBoldItalic;
    if (bold) return fontBold;
    if (italic) return fontItalic;
    return fontNormal;
  };

  const envolverContenidoEnLinea = (
    nodos: NodoEnLinea[] | undefined,
    fontSize: number,
    maxWidth: number,
    boldPorDefecto = false,
  ): LineaRica[] => {
    const anchoMax = Math.max(fontSize * 3, maxWidth);
    const tokens: Array<{
      texto: string;
      font: PDFFont;
      underline: boolean;
      esEspacio: boolean;
      esSalto: boolean;
    }> = [];

    for (const nodo of nodos ?? []) {
      if (nodo.type === 'hardBreak') {
        tokens.push({ texto: '', font: fontNormal, underline: false, esEspacio: false, esSalto: true });
        continue;
      }
      const marks = nodo.marks ?? [];
      const isBold = boldPorDefecto || marks.some((m) => m.type === 'bold');
      const isItalic = marks.some((m) => m.type === 'italic');
      const isUnderline = marks.some((m) => m.type === 'underline');
      const fuente = seleccionarFuente(isBold, isItalic);
      const limpio = sanitizarTextoWinAnsi(nodo.text);

      for (const parte of limpio.split(/(\s+)/)) {
        if (!parte) continue;
        if (/^\n+$/.test(parte)) {
          tokens.push({ texto: '', font: fuente, underline: false, esEspacio: false, esSalto: true });
        } else if (/^\s+$/.test(parte)) {
          tokens.push({ texto: ' ', font: fuente, underline: isUnderline, esEspacio: true, esSalto: false });
        } else {
          tokens.push({ texto: parte, font: fuente, underline: isUnderline, esEspacio: false, esSalto: false });
        }
      }
    }

    const lineas: LineaRica[] = [];
    let segsActuales: SegmentoLinea[] = [];
    let anchoActual = 0;

    const cerrarLinea = (esFinParrafo: boolean) => {
      while (segsActuales.length > 0 && segsActuales[segsActuales.length - 1].esEspacio) {
        const quitado = segsActuales.pop()!;
        anchoActual -= quitado.ancho;
      }
      lineas.push({
        segmentos: segsActuales,
        anchoTotal: anchoActual,
        esUltimaLineaParrafo: esFinParrafo,
      });
      segsActuales = [];
      anchoActual = 0;
    };

    for (const tok of tokens) {
      if (tok.esSalto) {
        cerrarLinea(true);
        continue;
      }
      if (tok.esEspacio && segsActuales.length === 0) continue;

      const w = tok.font.widthOfTextAtSize(tok.texto, fontSize);
      if (!tok.esEspacio && anchoActual > 0 && anchoActual + w > anchoMax) {
        cerrarLinea(false);
      }
      if (!tok.esEspacio && w > anchoMax) {
        let fragmento = '';
        for (const ch of tok.texto) {
          const tent = fragmento + ch;
          const wTent = tok.font.widthOfTextAtSize(tent, fontSize);
          if (fragmento && anchoActual + wTent > anchoMax) {
            const wFrag = tok.font.widthOfTextAtSize(fragmento, fontSize);
            segsActuales.push({
              texto: fragmento,
              ancho: wFrag,
              font: tok.font,
              underline: tok.underline,
              esEspacio: false,
            });
            anchoActual += wFrag;
            cerrarLinea(false);
            fragmento = ch;
          } else {
            fragmento = tent;
          }
        }
        if (fragmento) {
          const wFrag = tok.font.widthOfTextAtSize(fragmento, fontSize);
          segsActuales.push({
            texto: fragmento,
            ancho: wFrag,
            font: tok.font,
            underline: tok.underline,
            esEspacio: false,
          });
          anchoActual += wFrag;
        }
        continue;
      }
      segsActuales.push({
        texto: tok.texto,
        ancho: w,
        font: tok.font,
        underline: tok.underline,
        esEspacio: tok.esEspacio,
      });
      anchoActual += w;
    }

    if (segsActuales.length > 0 || lineas.length === 0) {
      cerrarLinea(true);
    }
    return lineas;
  };

  const dibujarLineaRica = (
    linea: LineaRica,
    xInicio: number,
    yPos: number,
    anchoDisponible: number,
    fontSize: number,
    alineacion: AlineacionTexto = 'left',
    color = NEGRO,
  ) => {
    if (linea.segmentos.length === 0) return;
    let cursorX = xInicio;
    let extraPorEspacio = 0;

    if (alineacion === 'center') {
      cursorX = xInicio + Math.max(0, (anchoDisponible - linea.anchoTotal) / 2);
    } else if (alineacion === 'right') {
      cursorX = xInicio + Math.max(0, anchoDisponible - linea.anchoTotal);
    } else if (alineacion === 'justify' && !linea.esUltimaLineaParrafo) {
      const cantEspacios = linea.segmentos.filter((s) => s.esEspacio).length;
      const sobrante = anchoDisponible - linea.anchoTotal;
      if (cantEspacios > 0 && sobrante > 0 && sobrante < anchoDisponible * 0.45) {
        extraPorEspacio = sobrante / cantEspacios;
      }
    }

    for (const seg of linea.segmentos) {
      if (!seg.esEspacio && seg.texto.length > 0) {
        page.drawText(seg.texto, {
          x: cursorX,
          y: yPos,
          size: fontSize,
          font: seg.font,
          color,
        });
      }
      const avance = seg.ancho + (seg.esEspacio ? extraPorEspacio : 0);
      if (seg.underline && seg.texto.trim().length > 0) {
        page.drawLine({
          start: { x: cursorX, y: yPos - 1.5 },
          end: { x: cursorX + avance, y: yPos - 1.5 },
          thickness: 0.5,
          color,
        });
      }
      cursorX += avance;
    }
  };

  const tituloCortoHeader = esNsp
    ? `MEMORÁNDUM NSP · ${datos.area_emisora_codigo ?? datos.area_emisora_nombre}`
    : datos.numero_documento && !esBorrador
      ? datos.numero_documento
      : `MEMORANDO · ${datos.area_emisora_codigo ?? datos.area_emisora_nombre}`;

  const iniciarNuevaPagina = () => {
    page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
    paginas.push(page);
    y = A4_ALTO - MARGEN_SUP;

    const encabezadoCont = sanitizarTextoWinAnsi(
      `${tituloCortoHeader}${esBorrador ? ' (BORRADOR)' : ''} · Continuación`,
    );
    const numPagLabel = `Pág. ${paginas.length}`;
    page.drawText(encabezadoCont, {
      x: MARGEN,
      y: y - 8,
      size: 7.8,
      font: fontBold,
      color: NEGRO,
    });
    const wPag = fontNormal.widthOfTextAtSize(numPagLabel, 7.8);
    page.drawText(numPagLabel, {
      x: A4_ANCHO - MARGEN - wPag,
      y: y - 8,
      size: 7.8,
      font: fontNormal,
      color: NEGRO,
    });
    page.drawLine({
      start: { x: MARGEN, y: y - 14 },
      end: { x: A4_ANCHO - MARGEN, y: y - 14 },
      thickness: 0.6,
      color: BORDE_SOBRIO,
    });
    y -= 28;
  };

  const asegurarEspacio = (alturaRequerida: number) => {
    if (y - alturaRequerida < MARGEN_INF + 14) {
      iniciarNuevaPagina();
    }
  };

  // =========================================================================
  // 1. MEMBRETE OFICIAL CON LOGO Y DOBLE LÍNEA HORIZONTAL (PÁGINA 1)
  // =========================================================================
  const cab = dibujarCabeceraSobriaInstitucionalPdf({
    page,
    yTop: y,
    margenX: MARGEN,
    anchoPage: A4_ANCHO,
    fontNormal,
    fontBold,
    fontItalic,
    logoImg,
    areaEmisoraNombre: datos.area_emisora_nombre,
    lema: LEMA_OFICIAL_2026,
  });
  y = cab.nextY - (esNsp ? 15 : 19);

  // =========================================================================
  // 2. TÍTULO CENTRADO
  // =========================================================================
  const tituloSize = esNsp ? 10.6 : 11.4;
  const lineasTitulo = envolverLineasPdf(tituloPrincipal, fontBold, tituloSize, ANCHO_UTIL);
  for (const lt of lineasTitulo) {
    const wT = fontBold.widthOfTextAtSize(lt, tituloSize);
    page.drawText(lt, {
      x: MARGEN + Math.max(0, (ANCHO_UTIL - wT) / 2),
      y,
      size: tituloSize,
      font: fontBold,
      color: NEGRO,
    });
    y -= tituloSize + 4;
  }
  y -= esNsp ? 6 : 9;

  // =========================================================================
  // 3. BLOQUE ADMINISTRATIVO LIMPIO (A / DE / ASUNTO / REFERENCIA / FECHA)
  // =========================================================================
  page.drawLine({
    start: { x: MARGEN, y: y + 4 },
    end: { x: A4_ANCHO - MARGEN, y: y + 4 },
    thickness: 0.6,
    color: BORDE_SOBRIO,
  });
  y -= 6;

  const xLabel = MARGEN;
  const xColon = MARGEN + 74;
  const xValor = MARGEN + 84;
  const maxValorW = ANCHO_UTIL - 84;
  const cabSize = cfg.cabeceraSize;
  const cabLineH = cabSize * 1.36;

  const dibujarFilaCabecera = (
    etiqueta: string,
    valores: Array<{ texto: string; bold?: boolean }>,
  ) => {
    const segs: Array<{ texto: string; font: PDFFont }> = [];
    for (const item of valores) {
      const limpio = sanitizarTextoWinAnsi(item.texto.trim());
      if (!limpio) continue;
      const font = item.bold ? fontBold : fontNormal;
      for (const l of envolverLineasPdf(limpio, font, cabSize, maxValorW)) {
        segs.push({ texto: l, font });
      }
    }
    if (segs.length === 0) return;

    asegurarEspacio(segs.length * cabLineH + 4);
    page.drawText(sanitizarTextoWinAnsi(etiqueta), {
      x: xLabel,
      y,
      size: cabSize,
      font: fontBold,
      color: NEGRO,
    });
    page.drawText(':', {
      x: xColon,
      y,
      size: cabSize,
      font: fontBold,
      color: NEGRO,
    });

    for (const linea of segs) {
      page.drawText(linea.texto, {
        x: xValor,
        y,
        size: cabSize,
        font: linea.font,
        color: NEGRO,
      });
      y -= cabLineH;
    }
    y -= esNsp ? 2.5 : 3.5;
  };

  const nombreDest = datos.destinatario_nombre?.trim() || null;
  const cargoDest = [datos.destinatario_cargo?.trim(), datos.area_destinataria_nombre.trim()]
    .filter(Boolean)
    .join(' — ');
  dibujarFilaCabecera(
    'A',
    nombreDest
      ? [
          { texto: nombreDest.toUpperCase(), bold: true },
          { texto: cargoDest, bold: false },
        ]
      : [{ texto: cargoDest, bold: true }],
  );

  const nombreRem = datos.remitente_nombre?.trim() || null;
  const cargoRem = [datos.remitente_cargo?.trim(), datos.area_emisora_nombre.trim()]
    .filter(Boolean)
    .join(' — ');
  dibujarFilaCabecera(
    'DE',
    nombreRem
      ? [
          { texto: nombreRem.toUpperCase(), bold: true },
          { texto: cargoRem, bold: false },
        ]
      : [{ texto: cargoRem, bold: true }],
  );

  dibujarFilaCabecera('ASUNTO', [
    { texto: datos.asunto?.trim() || 'SIN ASUNTO REGISTRADO', bold: true },
  ]);

  const refs: Array<{ texto: string; bold?: boolean }> = [];
  if (datos.referencia?.trim()) {
    refs.push({ texto: datos.referencia.trim(), bold: false });
  }
  if (datos.expediente_cut?.trim()) {
    refs.push({ texto: `Expediente CUT: ${datos.expediente_cut.trim()}`, bold: false });
  }
  if (refs.length > 0) {
    dibujarFilaCabecera('REFERENCIA', refs);
  }

  dibujarFilaCabecera('FECHA', [{ texto: fechaTexto, bold: false }]);

  page.drawLine({
    start: { x: MARGEN, y: y + 2 },
    end: { x: A4_ANCHO - MARGEN, y: y + 2 },
    thickness: 0.6,
    color: BORDE_SOBRIO,
  });
  y -= esNsp ? 11 : 15;

  // =========================================================================
  // 4. HELPERS DE COMPOSICIÓN MULTIPÁGINA (TEXTO RICO, LISTAS Y TABLAS)
  // =========================================================================
  const dibujarParrafoTexto = (
    texto: string,
    opts?: {
      size?: number;
      lineH?: number;
      bold?: boolean;
      alineacion?: AlineacionTexto;
      color?: ReturnType<typeof rgb>;
      espacioDespues?: number;
    },
  ) => {
    const fSize = opts?.size ?? cfg.cuerpoSize;
    const fLineH = opts?.lineH ?? fSize * cfg.interlineado;
    const lineas = envolverContenidoEnLinea(
      [{ type: 'text', text: texto, marks: opts?.bold ? [{ type: 'bold' }] : undefined }],
      fSize,
      ANCHO_UTIL,
      opts?.bold ?? false,
    );
    if (lineas.length >= 2) asegurarEspacio(fLineH * 2);
    for (const l of lineas) {
      asegurarEspacio(fLineH);
      dibujarLineaRica(
        l,
        MARGEN,
        y,
        ANCHO_UTIL,
        fSize,
        opts?.alineacion ?? 'justify',
        opts?.color ?? NEGRO,
      );
      y -= fLineH;
    }
    y -= opts?.espacioDespues ?? cfg.separacionParrafo;
  };

  const renderizarTablaSimpleNsp = (filas: Array<[string, string]>) => {
    const col1W = Math.round(ANCHO_UTIL * 0.34);
    const col2W = ANCHO_UTIL - col1W;
    const fSize = cfg.tablaSize;
    const fLineH = fSize * 1.28;
    const padX = 5;
    const padY = 4;

    const todasFilas: Array<{ esHeader: boolean; c1: string[]; c2: string[] }> = [
      {
        esHeader: true,
        c1: ['Concepto Documental'],
        c2: ['Detalle Registrado'],
      },
      ...filas.map(([k, v]) => ({
        esHeader: false,
        c1: envolverLineasPdf(sanitizarTextoWinAnsi(k), fontBold, fSize, col1W - padX * 2),
        c2: envolverLineasPdf(sanitizarTextoWinAnsi(v), fontNormal, fSize, col2W - padX * 2),
      })),
    ];

    const dibujarFila = (
      fila: { esHeader: boolean; c1: string[]; c2: string[] },
      zebra: boolean,
    ): number => {
      const nLineas = Math.max(1, fila.c1.length, fila.c2.length);
      const alto = Math.max(18, nLineas * fLineH + padY * 2);
      const bottomY = y - alto;

      page.drawRectangle({
        x: MARGEN,
        y: bottomY,
        width: col1W,
        height: alto,
        color: fila.esHeader ? FONDO_HDR_TABLA : zebra ? FONDO_ZEBRA : rgb(1, 1, 1),
        borderColor: BORDE_SOBRIO,
        borderWidth: 0.55,
      });
      page.drawRectangle({
        x: MARGEN + col1W,
        y: bottomY,
        width: col2W,
        height: alto,
        color: fila.esHeader ? FONDO_HDR_TABLA : zebra ? FONDO_ZEBRA : rgb(1, 1, 1),
        borderColor: BORDE_SOBRIO,
        borderWidth: 0.55,
      });

      const baseTextY = y - padY - fSize + 1;
      fila.c1.forEach((l, idx) => {
        page.drawText(l, {
          x: MARGEN + padX,
          y: baseTextY - idx * fLineH,
          size: fSize,
          font: fontBold,
          color: NEGRO,
        });
      });
      fila.c2.forEach((l, idx) => {
        page.drawText(l, {
          x: MARGEN + col1W + padX,
          y: baseTextY - idx * fLineH,
          size: fSize,
          font: fila.esHeader ? fontBold : fontNormal,
          color: NEGRO,
        });
      });

      y = bottomY;
      return alto;
    };

    todasFilas.forEach((fila, idx) => {
      const nLineas = Math.max(1, fila.c1.length, fila.c2.length);
      const altoEst = Math.max(18, nLineas * fLineH + padY * 2);
      if (y - altoEst < MARGEN_INF + 14) {
        iniciarNuevaPagina();
        if (!fila.esHeader) {
          dibujarFila(todasFilas[0], false);
        }
      }
      dibujarFila(fila, idx % 2 === 1);
    });
    y -= 14;
  };

  const renderizarLista = (
    lista: NodoListaVinetasRico | NodoListaOrdenadaRico,
    xBase: number,
    anchoDisp: number,
  ) => {
    const startNum = lista.type === 'orderedList' ? (lista.attrs?.start ?? 1) : 1;
    const sangria = 14;
    lista.content.forEach((item, idx) => {
      const marcador = lista.type === 'bulletList' ? '•' : `${startNum + idx}.`;
      item.content.forEach((sub, subIdx) => {
        if (sub.type === 'paragraph') {
          const al = sub.attrs?.textAlign ?? 'justify';
          const lineas = envolverContenidoEnLinea(
            sub.content,
            cfg.cuerpoSize,
            Math.max(60, anchoDisp - sangria),
            false,
          );
          if (lineas.length >= 2) asegurarEspacio(lineHeightCuerpo * 2);
          lineas.forEach((l, lIdx) => {
            asegurarEspacio(lineHeightCuerpo);
            if (subIdx === 0 && lIdx === 0) {
              page.drawText(sanitizarTextoWinAnsi(marcador), {
                x: xBase,
                y,
                size: cfg.cuerpoSize,
                font: fontBold,
                color: NEGRO,
              });
            }
            dibujarLineaRica(l, xBase + sangria, y, Math.max(60, anchoDisp - sangria), cfg.cuerpoSize, al);
            y -= lineHeightCuerpo;
          });
        } else {
          renderizarLista(sub, xBase + 16, Math.max(80, anchoDisp - 16));
        }
      });
      y -= 2;
    });
  };

  const renderizarTablaAst = (tabla: NodoTablaRico) => {
    if (!tabla.content.length) return;
    const numCols = Math.max(
      1,
      ...tabla.content.map((f) => f.content.reduce((acc, c) => acc + (c.attrs?.colspan ?? 1), 0)),
    );
    const colW = ANCHO_UTIL / numCols;
    const fSizeT = cfg.tablaSize;
    const lineHT = fSizeT * 1.28;
    const padX = 5;
    const padY = 4;
    const primeraEsHeader = tabla.content[0]?.content.every((c) => c.type === 'tableHeader');

    const prepararFila = (filaIdx: number) => {
      const fila = tabla.content[filaIdx];
      let cursor = 0;
      let maxH = 18;
      const celdas = fila.content.map((celda) => {
        const span = Math.max(1, Math.min(numCols - cursor, celda.attrs?.colspan ?? 1));
        const anchoC = colW * span;
        const xC = MARGEN + cursor * colW;
        cursor += span;
        const esHeader = celda.type === 'tableHeader';
        const entradas: Array<{ linea?: LineaRica; al: AlineacionTexto; marcador?: string; xOff: number }> = [];

        for (const b of celda.content) {
          if (b.type === 'paragraph' || b.type === 'heading') {
            const lineas = envolverContenidoEnLinea(
              b.content,
              fSizeT,
              Math.max(20, anchoC - padX * 2),
              esHeader || b.type === 'heading',
            );
            for (const l of lineas) {
              entradas.push({ linea: l, al: b.attrs?.textAlign ?? 'left', xOff: 0 });
            }
          } else if (b.type === 'bulletList' || b.type === 'orderedList') {
            const st = b.type === 'orderedList' ? (b.attrs?.start ?? 1) : 1;
            b.content.forEach((it, idx) => {
              const marc = b.type === 'bulletList' ? '•' : `${st + idx}.`;
              for (const sub of it.content) {
                if (sub.type === 'paragraph') {
                  const lineas = envolverContenidoEnLinea(
                    sub.content,
                    fSizeT,
                    Math.max(20, anchoC - padX * 2 - 9),
                    esHeader,
                  );
                  lineas.forEach((l, lIdx) => {
                    entradas.push({
                      linea: l,
                      al: sub.attrs?.textAlign ?? 'left',
                      marcador: lIdx === 0 ? marc : undefined,
                      xOff: 9,
                    });
                  });
                }
              }
            });
          }
        }
        const altoC = Math.max(18, entradas.length * lineHT + padY * 2);
        maxH = Math.max(maxH, altoC);
        return { xC, anchoC, esHeader, entradas };
      });
      return { maxH, celdas };
    };

    const dibujarFila = (filaIdx: number) => {
      const { maxH, celdas } = prepararFila(filaIdx);
      if (y - maxH < MARGEN_INF + 14) {
        iniciarNuevaPagina();
        if (filaIdx > 0 && primeraEsHeader) {
          dibujarFila(0);
        }
      }
      const bottomY = y - maxH;
      for (const c of celdas) {
        page.drawRectangle({
          x: c.xC,
          y: bottomY,
          width: c.anchoC,
          height: maxH,
          color: c.esHeader ? FONDO_HDR_TABLA : filaIdx % 2 === 1 ? FONDO_ZEBRA : rgb(1, 1, 1),
          borderColor: BORDE_SOBRIO,
          borderWidth: 0.55,
        });
        let cy = y - padY - fSizeT + 1;
        for (const ent of c.entradas) {
          if (ent.marcador) {
            page.drawText(sanitizarTextoWinAnsi(ent.marcador), {
              x: c.xC + padX,
              y: cy,
              size: fSizeT,
              font: fontBold,
              color: NEGRO,
            });
          }
          if (ent.linea) {
            dibujarLineaRica(
              ent.linea,
              c.xC + padX + ent.xOff,
              cy,
              Math.max(16, c.anchoC - padX * 2 - ent.xOff),
              fSizeT,
              ent.al,
              NEGRO,
            );
          }
          cy -= lineHT;
        }
      }
      y = bottomY;
    };

    for (let r = 0; r < tabla.content.length; r += 1) {
      dibujarFila(r);
    }
    y -= 9;
  };

  const renderizarBloquesAst = (bloques: NodoBloqueDocumento[]) => {
    for (const bloque of bloques) {
      if (bloque.type === 'paragraph') {
        const al = bloque.attrs?.textAlign ?? 'justify';
        const lineas = envolverContenidoEnLinea(bloque.content, cfg.cuerpoSize, ANCHO_UTIL, false);
        if (lineas.length === 1 && lineas[0].segmentos.length === 0) {
          asegurarEspacio(6);
          y -= 6;
          continue;
        }
        if (lineas.length >= 2) asegurarEspacio(lineHeightCuerpo * 2);
        for (const l of lineas) {
          asegurarEspacio(lineHeightCuerpo);
          dibujarLineaRica(l, MARGEN, y, ANCHO_UTIL, cfg.cuerpoSize, al);
          y -= lineHeightCuerpo;
        }
        y -= cfg.separacionParrafo;
      } else if (bloque.type === 'heading') {
        const lvl = bloque.attrs?.level ?? 2;
        const fSize = esNsp ? 9.6 : lvl <= 1 ? 11.2 : lvl === 2 ? 10.6 : 10.0;
        const lH = fSize * 1.35;
        const al = bloque.attrs?.textAlign ?? 'left';
        const lineas = envolverContenidoEnLinea(bloque.content, fSize, ANCHO_UTIL, true);
        // Mantener encabezado junto con al menos las dos primeras líneas del bloque siguiente
        asegurarEspacio(lH * Math.max(1, lineas.length) + lineHeightCuerpo * 2 + 6);
        for (const l of lineas) {
          asegurarEspacio(lH);
          dibujarLineaRica(l, MARGEN, y, ANCHO_UTIL, fSize, al, NEGRO);
          y -= lH;
        }
        y -= esNsp ? 3.5 : 5;
      } else if (bloque.type === 'bulletList' || bloque.type === 'orderedList') {
        renderizarLista(bloque, MARGEN + 6, ANCHO_UTIL - 6);
        y -= esNsp ? 4 : 6;
      } else if (bloque.type === 'table') {
        renderizarTablaAst(bloque);
      }
    }
  };

  const renderizarCuerpoUsuario = () => {
    if (
      datos.contenido_estructurado &&
      Array.isArray(datos.contenido_estructurado.content) &&
      datos.contenido_estructurado.content.length > 0
    ) {
      renderizarBloquesAst(datos.contenido_estructurado.content);
      return;
    }

    const cuerpoFallback =
      (datos.cuerpo || '').trim() || '[Redacte el cuerpo del memorando en el editor...]';
    for (const parrafo of cuerpoFallback.split(/\n\s*\n/)) {
      const lineas = envolverLineasPdf(
        sanitizarTextoWinAnsi(parrafo),
        fontNormal,
        cfg.cuerpoSize,
        ANCHO_UTIL,
      );
      if (lineas.length >= 2) asegurarEspacio(lineHeightCuerpo * 2);
      for (const l of lineas) {
        if (!l.trim()) {
          asegurarEspacio(6);
          y -= 6;
          continue;
        }
        asegurarEspacio(lineHeightCuerpo);
        page.drawText(l, {
          x: MARGEN,
          y,
          size: cfg.cuerpoSize,
          font: fontNormal,
          color: NEGRO,
        });
        y -= lineHeightCuerpo;
      }
      y -= cfg.separacionParrafo;
    }
  };

  // =========================================================================
  // 5. CUERPO DIFERENCIADO POR PLANTILLA VERSIONADA
  // =========================================================================
  if (esNsp) {
    const nsp = datos.datos_nsp ?? {};
    const expLabel =
      datos.expediente_cut?.trim() || datos.referencia?.trim() || 'Expediente administrativo en trámite';
    const procLabel = nsp.procedimiento_tupa?.trim() || 'Evaluación institucional TUPA programada';
    const citacionPartes = [
      nsp.fecha_citacion?.trim() ? `Fecha: ${nsp.fecha_citacion.trim()}` : null,
      nsp.hora_citacion?.trim() ? `Hora: ${nsp.hora_citacion.trim()}` : null,
      nsp.modalidad_citacion?.trim() ? `Modalidad: ${nsp.modalidad_citacion.trim()}` : null,
    ].filter(Boolean);
    const citacionLabel =
      citacionPartes.length > 0 ? citacionPartes.join(' · ') : 'Según citación notificada en el expediente';

    dibujarParrafoTexto('1. DATOS DEL EXPEDIENTE Y SOLICITANTE:', {
      size: 9.6,
      lineH: 13,
      bold: true,
      alineacion: 'left',
      color: NEGRO,
      espacioDespues: 2.5,
    });
    dibujarParrafoTexto(
      `Se deja constancia documental respecto al trámite vinculado a ${expLabel}, correspondiente al procedimiento "${procLabel}", a cargo de ${datos.area_emisora_nombre}.`,
      { espacioDespues: 6 },
    );

    asegurarEspacio(92);
    dibujarParrafoTexto('2. CONSTANCIA TÉCNICA DE INASISTENCIA (NO SE PRESENTÓ - NSP):', {
      size: 9.6,
      lineH: 13,
      bold: true,
      alineacion: 'left',
      color: NEGRO,
      espacioDespues: 4,
    });

    const filasNsp: Array<[string, string]> = [
      ['Expediente / Referencia', expLabel],
      ['Procedimiento TUPA', procLabel],
      ['Citación / Evaluación', citacionLabel],
      ['Condición registrada', 'No Se Presentó (NSP)'],
    ];
    if (nsp.observacion_comision?.trim()) {
      filasNsp.push(['Observación técnica', nsp.observacion_comision.trim()]);
    }
    renderizarTablaSimpleNsp(filasNsp);

    asegurarEspacio(42);
    dibujarParrafoTexto('3. DETERMINACIÓN Y CURSO DEL TRÁMITE:', {
      size: 9.6,
      lineH: 13,
      bold: true,
      alineacion: 'left',
      color: NEGRO,
      espacioDespues: 3,
    });
    renderizarCuerpoUsuario();
  } else {
    renderizarCuerpoUsuario();
  }

  // =========================================================================
  // 6. BLOQUE DE DESPEDIDA Y FIRMA AGRUPADO (NUNCA HUÉRFANO)
  // =========================================================================
  const requiereFirmaDigital =
    datos.firma_requerida !== false && datos.modo !== 'EMITIDO_SIN_FIRMA';
  const nombreFirmante = sanitizarTextoWinAnsi(
    (datos.remitente_nombre?.trim() || datos.usuario_creador?.trim() || datos.area_emisora_nombre)
      .toUpperCase(),
  );
  const cargoLinea = sanitizarTextoWinAnsi(
    datos.remitente_cargo?.trim()
      ? `${datos.remitente_cargo.trim()} — ${datos.area_emisora_nombre}`
      : datos.area_emisora_nombre,
  );

  const yaTieneDespedida = cuerpoYaTerminaConDespedida(
    datos.cuerpo,
    datos.contenido_estructurado,
  );

  if (requiereFirmaDigital) {
    asegurarEspacio((esNsp ? 114 : 124) + (esBorrador ? 12 : 0));
    y -= esNsp ? 2 : 6;

    if (!yaTieneDespedida) {
      page.drawText('Atentamente,', {
        x: MARGEN,
        y,
        size: cfg.cuerpoSize,
        font: fontNormal,
        color: NEGRO,
      });
      y -= esNsp ? 10 : 14;
    }

    const { nextY } = dibujarRecuadroReservaFirmaDigitalPdf({
      page,
      yTop: y,
      fontNormal,
      fontBold,
      fontItalic,
      firmanteNombre: nombreFirmante,
      cargoLinea,
      esBorrador,
      subtituloEstado: esBorrador
        ? '(Vista previa — suscripción digital pendiente)'
        : '(Suscripción digital con DNIe pendiente)',
    });
    y = nextY;
  } else {
    asegurarEspacio(esNsp ? 74 : 88);
    y -= esNsp ? 2 : 6;

    if (!yaTieneDespedida) {
      page.drawText('Atentamente,', {
        x: MARGEN,
        y,
        size: cfg.cuerpoSize,
        font: fontNormal,
        color: NEGRO,
      });
      y -= esNsp ? 34 : 42;
    } else {
      y -= esNsp ? 26 : 34;
    }

    const lineW = 210;
    const xLine = MARGEN + (ANCHO_UTIL - lineW) / 2;
    page.drawLine({
      start: { x: xLine, y },
      end: { x: xLine + lineW, y },
      thickness: 0.7,
      color: NEGRO,
    });
    y -= 11;

    const wNombre = fontBold.widthOfTextAtSize(nombreFirmante, 9.0);
    page.drawText(nombreFirmante, {
      x: MARGEN + Math.max(0, (ANCHO_UTIL - wNombre) / 2),
      y,
      size: 9.0,
      font: fontBold,
      color: NEGRO,
    });
    y -= 10.5;

    const wCargo = fontNormal.widthOfTextAtSize(cargoLinea, 8.2);
    page.drawText(cargoLinea, {
      x: MARGEN + Math.max(0, (ANCHO_UTIL - wCargo) / 2),
      y,
      size: 8.2,
      font: fontNormal,
      color: NEGRO,
    });
    if (esBorrador) {
      y -= 11;
      const avisoBorrador = '(Vista previa de borrador sin valor oficial ni firma digital)';
      const wAv = fontItalic.widthOfTextAtSize(avisoBorrador, 7.6);
      page.drawText(avisoBorrador, {
        x: MARGEN + Math.max(0, (ANCHO_UTIL - wAv) / 2),
        y,
        size: 7.6,
        font: fontItalic,
        color: NEGRO,
      });
    }
  }

  // =========================================================================
  // 7. MARCA DE AGUA DISCRETA SOLO EN BORRADOR Y PIE DE PÁGINA X DE Y
  // =========================================================================
  const totalPaginas = paginas.length;
  paginas.forEach((p, idx) => {
    if (esBorrador) {
      p.drawText('BORRADOR', {
        x: A4_ANCHO / 2 - 140,
        y: A4_ALTO / 2 - 45,
        size: 68,
        font: fontBold,
        color: rgb(0.7, 0.7, 0.7),
        rotate: degrees(34),
        opacity: 0.14,
      });
    }

    dibujarPieSobrioInstitucionalPdf({
      page: p,
      margenX: MARGEN,
      margenInf: MARGEN_INF,
      anchoPage: A4_ANCHO,
      fontNormal,
      fontBold,
      textoIzquierda: `${INSTITUCION_SIGLA} · ${INSTITUCION_DIRECCION}`,
      paginaActual: idx + 1,
      totalPaginas,
    });
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
