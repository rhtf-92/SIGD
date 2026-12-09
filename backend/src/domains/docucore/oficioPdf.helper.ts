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
  envolverLineasPdf,
  INSTITUCION_DIRECCION,
  INSTITUCION_SIGLA,
  INSTITUCION_SISTEMA,
  LEMA_OFICIAL_INST_2026,
  sanitizarTextoWinAnsi,
} from './institucionalPdf.helper.js';
import type {
  AlineacionTexto,
  ContenidoEstructuradoDoc,
  NodoBloqueDocumento,
  NodoCeldaTablaRico,
  NodoEnLinea,
  NodoListaOrdenadaRico,
  NodoListaVinetasRico,
  NodoTablaRico,
} from './documentoContenido.schema.js';
import type { OficioAnexoDto, OficioReferenciaDocDto } from './oficiosInstitucionales.types.js';

export type ModoRenderOficio =
  | 'BORRADOR'
  | 'PENDIENTE_REVISION'
  | 'PREPARADO_PARA_FIRMA'
  | 'EMITIDO_LABORATORIO';

export interface DatosRenderOficioA4 {
  documento_interno_id: string;
  codigo_trazabilidad?: string | null;
  modo: ModoRenderOficio;
  numero_documento: string | null;
  sigla_emisor?: string | null;
  fecha_documento: string | Date;
  area_emisora_nombre: string;
  area_emisora_codigo?: string;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  tipo_destinatario?: 'INTERNO' | 'EXTERNO';
  area_destinataria_nombre?: string | null;
  destinatario_entidad?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  destinatario_direccion?: string | null;
  asunto: string;
  referencia?: string | null;
  referencias_documentales?: OficioReferenciaDocDto[];
  anexos?: OficioAnexoDto[];
  expediente_cut?: string | null;
  cuerpo: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  sha256_referencia?: string | null;
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN_X = 70.87; // 25 mm línea sobria institucional
const MARGEN_SUP = 52;
const MARGEN_INF = 62;
const ANCHO_UTIL = A4_ANCHO - MARGEN_X * 2;

const NEGRO = rgb(0, 0, 0);
const GRIS_OSCURO = rgb(0.24, 0.24, 0.24);
const BORDE_SOBRIO = rgb(0.28, 0.28, 0.28);
const FONDO_HDR_TABLA = rgb(0.93, 0.93, 0.93);

function formatearFechaOficioEspanol(fechaInput: string | Date): string {
  let fecha: Date;
  if (fechaInput instanceof Date) {
    fecha = fechaInput;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(fechaInput).trim())) {
    const [y, m, d] = String(fechaInput).trim().split('-').map(Number);
    fecha = new Date(y, m - 1, d);
  } else {
    fecha = new Date(fechaInput);
  }
  if (Number.isNaN(fecha.getTime())) {
    fecha = new Date();
  }
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  return `Pucallpa, ${fecha.getDate()} de ${meses[fecha.getMonth()]} de ${fecha.getFullYear()}`;
}

function construirContenidoDesdeTextoPlano(cuerpo: string): NodoBloqueDocumento[] {
  const bloques: NodoBloqueDocumento[] = [];
  for (const parrafo of String(cuerpo ?? '').split(/\n{2,}/)) {
    const limpio = parrafo.trim();
    if (!limpio) continue;
    const lineas = limpio.split('\n');
    const inline: NodoEnLinea[] = [];
    lineas.forEach((l, idx) => {
      if (idx > 0) inline.push({ type: 'hardBreak' });
      inline.push({ type: 'text', text: l });
    });
    bloques.push({
      type: 'paragraph',
      attrs: { textAlign: 'justify' },
      content: inline,
    });
  }
  return bloques;
}

/**
 * Plantilla provisional `OFICIO_A4_V1` para `sigd_lab`:
 * - A4 monocromática sobria con texto en negro (`rgb(0,0,0)`).
 * - Soporte multipágina automático y encabezados/pies consistentes.
 * - Marca explícita `SIN VALIDEZ OFICIAL — LABORATORIO` en todas las páginas.
 * - Espacio reservado de numeración (visible solo al prepararse o emitirse en lab).
 * - PROHIBIDO estampar firmas manuscritas, certificados o sellos institucionales inventados.
 */
export async function renderizarOficioInstitucionalA4(
  datos: DatosRenderOficioA4,
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const esSinNumerar = datos.modo === 'BORRADOR' || datos.modo === 'PENDIENTE_REVISION';
  const idTrazabilidad =
    datos.codigo_trazabilidad?.trim() || `OFI-TRZ-${datos.documento_interno_id.slice(0, 8).toUpperCase()}`;

  doc.setTitle(
    esSinNumerar
      ? `VISTA PREVIA OFICIO (${datos.modo}) — ${sanitizarTextoWinAnsi((datos.asunto || 'SIN ASUNTO').slice(0, 48))}`
      : `${sanitizarTextoWinAnsi(datos.numero_documento ?? idTrazabilidad)} — ${sanitizarTextoWinAnsi((datos.asunto || 'OFICIO').slice(0, 48))}`,
  );
  const esProduccion = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
  doc.setAuthor(INSTITUCION_SIGLA);
  doc.setCreator(
    esProduccion
      ? `${INSTITUCION_SISTEMA} · DocuCore · OFICIO_A4_V1`
      : `${INSTITUCION_SISTEMA} · DocuCore · OFICIO_A4_V1 [SIGD_LAB]`,
  );

  const [fontNormal, fontBold, fontItalic, fontBoldItalic] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.HelveticaOblique),
    doc.embedFont(StandardFonts.HelveticaBoldOblique),
  ]);

  const logoBytes = cargarLogoInstitucionalPng();
  const logoImg =
    logoBytes && logoBytes.byteLength > 0
      ? await doc.embedPng(logoBytes).catch(() => undefined)
      : undefined;

  const paginas: PDFPage[] = [];
  let page = doc.addPage([A4_ANCHO, A4_ALTO]);
  paginas.push(page);
  let y = A4_ALTO - MARGEN_SUP;

  const anioDoc = (() => {
    const f = datos.fecha_documento instanceof Date ? datos.fecha_documento : new Date(datos.fecha_documento);
    return Number.isNaN(f.getTime()) ? new Date().getFullYear() : f.getFullYear();
  })();
  const siglaDoc = sanitizarTextoWinAnsi(
    (datos.sigla_emisor || datos.area_emisora_codigo || 'AREA').trim().toUpperCase(),
  );
  const etiquetaNumero = esSinNumerar
    ? `OFICIO N.º ______ - ${anioDoc}-IESTP-SUIZA/${siglaDoc}`
    : sanitizarTextoWinAnsi(datos.numero_documento ?? `OFICIO N.º ______ - ${anioDoc}-IESTP-SUIZA/${siglaDoc}`);

  const iniciarNuevaPagina = () => {
    page = doc.addPage([A4_ANCHO, A4_ALTO]);
    paginas.push(page);
    y = A4_ALTO - MARGEN_SUP;

    const cabCont = sanitizarTextoWinAnsi(
      `${INSTITUCION_SIGLA} · ${datos.area_emisora_nombre.toUpperCase()} · ${etiquetaNumero}`,
    );
    page.drawText(cabCont, {
      x: MARGEN_X,
      y: y - 8,
      size: 7.6,
      font: fontBold,
      color: GRIS_OSCURO,
    });
    page.drawLine({
      start: { x: MARGEN_X, y: y - 14 },
      end: { x: A4_ANCHO - MARGEN_X, y: y - 14 },
      thickness: 0.6,
      color: BORDE_SOBRIO,
    });
    y -= 28;
  };

  const asegurarEspacio = (alturaNecesaria: number) => {
    if (y - alturaNecesaria < MARGEN_INF + 16) {
      iniciarNuevaPagina();
    }
  };

  // ---------------------------------------------------------------------------
  // 1. Membrete Sobrio Unificado IESTP "Suiza" (Doble línea negra)
  // ---------------------------------------------------------------------------
  const cab = dibujarCabeceraSobriaInstitucionalPdf({
    page,
    yTop: y,
    margenX: MARGEN_X,
    anchoPage: A4_ANCHO,
    fontNormal,
    fontBold,
    fontItalic,
    logoImg,
    areaEmisoraNombre: datos.area_emisora_nombre,
    lema: LEMA_OFICIAL_INST_2026,
  });
  y = cab.nextY - 18;

  // ---------------------------------------------------------------------------
  // 2. Lugar, Fecha y Número Oficial/Provisional
  // ---------------------------------------------------------------------------
  const fechaTexto = sanitizarTextoWinAnsi(formatearFechaOficioEspanol(datos.fecha_documento));
  const fechaW = fontNormal.widthOfTextAtSize(fechaTexto, 9.8);
  page.drawText(fechaTexto, {
    x: A4_ANCHO - MARGEN_X - fechaW,
    y,
    size: 9.8,
    font: fontNormal,
    color: NEGRO,
  });
  y -= 20;

  page.drawText(etiquetaNumero, {
    x: MARGEN_X,
    y,
    size: 11.2,
    font: fontBold,
    color: NEGRO,
  });
  y -= 18;

  // ---------------------------------------------------------------------------
  // 3. Bloque Destinatario (Interno o Externo)
  // ---------------------------------------------------------------------------
  const esExterno = (datos.tipo_destinatario ?? 'EXTERNO') === 'EXTERNO';
  page.drawText('Señor(a):', { x: MARGEN_X, y, size: 9.8, font: fontNormal, color: NEGRO });
  y -= 14;

  const lineasDestinatario: Array<{ texto: string; bold: boolean }> = [];
  if (datos.destinatario_nombre?.trim()) {
    lineasDestinatario.push({ texto: datos.destinatario_nombre.trim().toUpperCase(), bold: true });
  }
  if (datos.destinatario_cargo?.trim()) {
    lineasDestinatario.push({ texto: datos.destinatario_cargo.trim(), bold: true });
  }
  const entidadMostrar = esExterno
    ? (datos.destinatario_entidad?.trim() || 'ENTIDAD DESTINATARIA POR ESPECIFICAR')
    : (datos.area_destinataria_nombre?.trim() || 'UNIDAD DESTINATARIA INTERNA');
  lineasDestinatario.push({ texto: entidadMostrar, bold: true });
  if (esExterno && datos.destinatario_direccion?.trim()) {
    lineasDestinatario.push({ texto: datos.destinatario_direccion.trim(), bold: false });
  }
  lineasDestinatario.push({ texto: 'Presente.-', bold: false });

  for (const item of lineasDestinatario) {
    const f = item.bold ? fontBold : fontNormal;
    for (const l of envolverLineasPdf(item.texto, f, 9.6, ANCHO_UTIL)) {
      asegurarEspacio(14);
      page.drawText(l, { x: MARGEN_X, y, size: 9.6, font: f, color: NEGRO });
      y -= 13;
    }
  }
  y -= 8;

  // ---------------------------------------------------------------------------
  // 4. Metadatos Asunto / Referencias / Anexos
  // ---------------------------------------------------------------------------
  const refsLista: string[] = [];
  if (datos.expediente_cut) refsLista.push(`Expediente CUT ${datos.expediente_cut}`);
  if (datos.referencia?.trim()) refsLista.push(datos.referencia.trim());
  for (const r of datos.referencias_documentales ?? []) {
    const label = [r.tipo?.trim(), r.numero?.trim(), r.descripcion?.trim()].filter(Boolean).join(' — ');
    if (label) refsLista.push(label);
  }

  const anexosLista = (datos.anexos ?? [])
    .map((a) => [a.descripcion.trim(), a.referencia?.trim()].filter(Boolean).join(' (' ) + (a.referencia?.trim() ? ')' : ''))
    .filter(Boolean);

  const bloquesMeta: Array<{ label: string; valor: string; boldValor: boolean }> = [
    { label: 'ASUNTO', valor: datos.asunto?.trim() || '[Asunto pendiente]', boldValor: true },
  ];
  if (refsLista.length > 0) {
    bloquesMeta.push({ label: 'REFERENCIA', valor: refsLista.join('; '), boldValor: false });
  }
  if (anexosLista.length > 0) {
    bloquesMeta.push({
      label: 'ANEXOS',
      valor: anexosLista.map((x, idx) => `${idx + 1}. ${x}`).join(' | '),
      boldValor: false,
    });
  }

  const colLabelW = 86;
  const colValorW = ANCHO_UTIL - colLabelW;
  for (const meta of bloquesMeta) {
    const fontVal = meta.boldValor ? fontBold : fontNormal;
    const lineas = envolverLineasPdf(meta.valor, fontVal, 9.5, colValorW);
    const altoBloque = Math.max(1, lineas.length) * 13.5 + 4;
    asegurarEspacio(altoBloque);
    page.drawText(`${meta.label}`, { x: MARGEN_X, y, size: 9.5, font: fontBold, color: NEGRO });
    page.drawText(':', { x: MARGEN_X + colLabelW - 10, y, size: 9.5, font: fontBold, color: NEGRO });
    for (let i = 0; i < lineas.length; i += 1) {
      page.drawText(lineas[i], {
        x: MARGEN_X + colLabelW,
        y: y - i * 13.5,
        size: 9.5,
        font: fontVal,
        color: NEGRO,
      });
    }
    y -= altoBloque;
  }

  y -= 4;
  page.drawLine({
    start: { x: MARGEN_X, y },
    end: { x: A4_ANCHO - MARGEN_X, y },
    thickness: 0.7,
    color: BORDE_SOBRIO,
  });
  y -= 16;

  // ---------------------------------------------------------------------------
  // 5. Renderizado Multipágina del Cuerpo en Negro
  // ---------------------------------------------------------------------------
  const seleccionarFuenteSpan = (bold?: boolean, italic?: boolean): PDFFont => {
    if (bold && italic) return fontBoldItalic;
    if (bold) return fontBold;
    if (italic) return fontItalic;
    return fontNormal;
  };

  interface SegLinea {
    texto: string;
    ancho: number;
    font: PDFFont;
    underline: boolean;
    esEspacio: boolean;
  }
  interface LineaRica {
    segmentos: SegLinea[];
    anchoTotal: number;
    esUltima: boolean;
  }

  const envolverContenidoEnLinea = (
    nodos: NodoEnLinea[] | undefined,
    fontSize: number,
    maxWidth: number,
    boldDefault = false,
  ): LineaRica[] => {
    const anchoMax = Math.max(fontSize * 3, maxWidth);
    const tokens: Array<{ texto: string; font: PDFFont; underline: boolean; esEspacio: boolean; esSalto: boolean }> = [];
    for (const nodo of nodos ?? []) {
      if (nodo.type === 'hardBreak') {
        tokens.push({ texto: '', font: fontNormal, underline: false, esEspacio: false, esSalto: true });
        continue;
      }
      const marks = nodo.marks ?? [];
      const isBold = boldDefault || marks.some((m) => m.type === 'bold');
      const isItalic = marks.some((m) => m.type === 'italic');
      const isUnderline = marks.some((m) => m.type === 'underline');
      const font = seleccionarFuenteSpan(isBold, isItalic);
      const limpio = sanitizarTextoWinAnsi(nodo.text);
      for (const parte of limpio.split(/(\s+)/)) {
        if (!parte) continue;
        if (/^\n+$/.test(parte)) {
          tokens.push({ texto: '', font, underline: false, esEspacio: false, esSalto: true });
        } else if (/^\s+$/.test(parte)) {
          tokens.push({ texto: ' ', font, underline: isUnderline, esEspacio: true, esSalto: false });
        } else {
          tokens.push({ texto: parte, font, underline: isUnderline, esEspacio: false, esSalto: false });
        }
      }
    }

    const lineas: LineaRica[] = [];
    let segs: SegLinea[] = [];
    let ancho = 0;
    const cerrar = (esUltima: boolean) => {
      while (segs.length > 0 && segs[segs.length - 1].esEspacio) {
        const q = segs.pop()!;
        ancho -= q.ancho;
      }
      lineas.push({ segmentos: segs, anchoTotal: ancho, esUltima });
      segs = [];
      ancho = 0;
    };

    for (const tok of tokens) {
      if (tok.esSalto) {
        cerrar(true);
        continue;
      }
      if (tok.esEspacio && segs.length === 0) continue;
      const w = tok.font.widthOfTextAtSize(tok.texto, fontSize);
      if (!tok.esEspacio && ancho > 0 && ancho + w > anchoMax) {
        cerrar(false);
      }
      segs.push({ texto: tok.texto, ancho: w, font: tok.font, underline: tok.underline, esEspacio: tok.esEspacio });
      ancho += w;
    }
    if (segs.length > 0 || lineas.length === 0) cerrar(true);
    return lineas;
  };

  const dibujarLineaRica = (
    linea: LineaRica,
    xInicio: number,
    yPos: number,
    maxW: number,
    fontSize: number,
    alineacion: AlineacionTexto = 'left',
  ) => {
    let cursorX = xInicio;
    let extra = 0;
    if (alineacion === 'center') cursorX = xInicio + Math.max(0, (maxW - linea.anchoTotal) / 2);
    else if (alineacion === 'right') cursorX = xInicio + Math.max(0, maxW - linea.anchoTotal);
    else if (alineacion === 'justify' && !linea.esUltima) {
      const espacios = linea.segmentos.filter((s) => s.esEspacio).length;
      const sobrante = maxW - linea.anchoTotal;
      if (espacios > 0 && sobrante > 0 && sobrante < maxW * 0.45) {
        extra = sobrante / espacios;
      }
    }
    for (const s of linea.segmentos) {
      if (!s.esEspacio && s.texto) {
        page.drawText(s.texto, { x: cursorX, y: yPos, size: fontSize, font: s.font, color: NEGRO });
      }
      const adv = s.ancho + (s.esEspacio ? extra : 0);
      if (s.underline && s.texto.trim()) {
        page.drawLine({
          start: { x: cursorX, y: yPos - 1.5 },
          end: { x: cursorX + s.ancho, y: yPos - 1.5 },
          thickness: 0.6,
          color: NEGRO,
        });
      }
      cursorX += adv;
    }
  };

  const renderizarTabla = (tabla: NodoTablaRico) => {
    const filas = tabla.content ?? [];
    if (filas.length === 0) return;
    const cols = Math.max(...filas.map((f) => f.content?.length ?? 0), 1);
    const colW = ANCHO_UTIL / cols;
    const fontSize = 8.8;
    const lineH = 12;

    for (const fila of filas) {
      const celdas = fila.content ?? [];
      const esHeader = celdas.some((c: NodoCeldaTablaRico) => c.type === 'tableHeader');
      const lineasPorCelda = celdas.map((c) => {
        const inline: NodoEnLinea[] = [];
        for (const p of c.content ?? []) {
          if ((p.type === 'paragraph' || p.type === 'heading') && p.content) {
            inline.push(...p.content);
          }
        }
        return envolverContenidoEnLinea(inline, fontSize, colW - 10, esHeader);
      });
      const maxLineas = Math.max(...lineasPorCelda.map((l) => l.length), 1);
      const altoFila = maxLineas * lineH + 8;
      asegurarEspacio(altoFila);
      const filaY = y - altoFila;
      for (let i = 0; i < cols; i += 1) {
        const cellX = MARGEN_X + i * colW;
        page.drawRectangle({
          x: cellX,
          y: filaY,
          width: colW,
          height: altoFila,
          color: esHeader ? FONDO_HDR_TABLA : rgb(1, 1, 1),
          borderColor: BORDE_SOBRIO,
          borderWidth: 0.5,
        });
        const lns = lineasPorCelda[i] ?? [];
        for (let k = 0; k < lns.length; k += 1) {
          dibujarLineaRica(lns[k], cellX + 5, filaY + altoFila - 11 - k * lineH, colW - 10, fontSize, 'left');
        }
      }
      y = filaY;
    }
    y -= 10;
  };

  const renderizarBloques = (bloques: NodoBloqueDocumento[], nivelX = MARGEN_X, maxW = ANCHO_UTIL) => {
    const fontSize = 10.0;
    const lineH = 14.5;
    for (const b of bloques) {
      if (b.type === 'paragraph') {
        const alineacion = (b.attrs?.textAlign as AlineacionTexto | undefined) ?? 'justify';
        const lns = envolverContenidoEnLinea(b.content, fontSize, maxW);
        for (const ln of lns) {
          asegurarEspacio(lineH);
          dibujarLineaRica(ln, nivelX, y, maxW, fontSize, alineacion);
          y -= lineH;
        }
        y -= 5;
      } else if (b.type === 'heading') {
        const level = Number(b.attrs?.level ?? 2);
        const hSize = level === 1 ? 11.2 : 10.4;
        const lns = envolverContenidoEnLinea(b.content, hSize, maxW, true);
        y -= 3;
        for (const ln of lns) {
          asegurarEspacio(16);
          dibujarLineaRica(ln, nivelX, y, maxW, hSize, 'left');
          y -= 15.5;
        }
        y -= 4;
      } else if (b.type === 'bulletList' || b.type === 'orderedList') {
        const items = (b as NodoListaVinetasRico | NodoListaOrdenadaRico).content ?? [];
        items.forEach((item, idx) => {
          const prefijo = b.type === 'orderedList' ? `${idx + 1}. ` : '• ';
          for (const p of item.content ?? []) {
            if (p.type !== 'paragraph') continue;
            const lns = envolverContenidoEnLinea(p.content, fontSize, maxW - 16);
            lns.forEach((ln, lnIdx) => {
              asegurarEspacio(lineH);
              if (lnIdx === 0) {
                page.drawText(sanitizarTextoWinAnsi(prefijo), {
                  x: nivelX + 4,
                  y,
                  size: fontSize,
                  font: fontBold,
                  color: NEGRO,
                });
              }
              dibujarLineaRica(ln, nivelX + 18, y, maxW - 18, fontSize, 'left');
              y -= lineH;
            });
          }
        });
        y -= 5;
      } else if (b.type === 'table') {
        renderizarTabla(b as NodoTablaRico);
      }
    }
  };

  const bloquesCuerpo: NodoBloqueDocumento[] =
    datos.contenido_estructurado?.content?.length
      ? datos.contenido_estructurado.content
      : construirContenidoDesdeTextoPlano(datos.cuerpo);
  renderizarBloques(bloquesCuerpo);

  // ---------------------------------------------------------------------------
  // 6. Cierre y Bloque de Firma Sobrio (sin bordes pesados ni sellos inventados)
  // ---------------------------------------------------------------------------
  asegurarEspacio(104);
  y -= 8;
  if (!cuerpoYaTerminaConDespedida(datos.cuerpo, datos.contenido_estructurado)) {
    page.drawText('Atentamente,', { x: MARGEN_X, y, size: 10, font: fontNormal, color: NEGRO });
    y -= 42;
  } else {
    y -= 32;
  }

  const lineW = 210;
  const xLine = MARGEN_X + (ANCHO_UTIL - lineW) / 2;
  page.drawLine({
    start: { x: xLine, y },
    end: { x: xLine + lineW, y },
    thickness: 0.7,
    color: NEGRO,
  });
  y -= 11;

  const drawCentradoFirma = (txt: string, dy: number, size: number, f: PDFFont, col = NEGRO) => {
    const clean = sanitizarTextoWinAnsi(txt);
    const w = f.widthOfTextAtSize(clean, size);
    page.drawText(clean, {
      x: MARGEN_X + Math.max(0, (ANCHO_UTIL - w) / 2),
      y: dy,
      size,
      font: f,
      color: col,
    });
  };

  if (datos.remitente_nombre?.trim()) {
    drawCentradoFirma(datos.remitente_nombre.trim().toUpperCase(), y, 9.0, fontBold);
    y -= 11;
  }
  drawCentradoFirma(
    datos.remitente_cargo?.trim() || `RESPONSABLE — ${datos.area_emisora_nombre.toUpperCase()}`,
    y,
    8.3,
    fontNormal,
  );
  y -= 10.5;
  drawCentradoFirma(datos.area_emisora_nombre.toUpperCase(), y, 7.8, fontBold, GRIS_OSCURO);
  if (datos.modo !== 'EMITIDO_LABORATORIO') {
    y -= 11;
    drawCentradoFirma('(Documento provisional sin firma digital)', y, 7.4, fontItalic, GRIS_OSCURO);
  }

  // ---------------------------------------------------------------------------
  // 7. Marca Discreta de Borrador/Laboratorio y Pie Sobrio Unificado
  // ---------------------------------------------------------------------------
  const totalPaginas = paginas.length;
  const textoMarca = esSinNumerar ? 'BORRADOR' : esProduccion ? '' : 'SIN VALIDEZ OFICIAL';
  for (let i = 0; i < totalPaginas; i += 1) {
    const p = paginas[i];

    if (textoMarca) {
      const wmSize = esSinNumerar ? 68 : 34;
      const wmW = fontBold.widthOfTextAtSize(textoMarca, wmSize);
      const rad = (34 * Math.PI) / 180;
      p.drawText(textoMarca, {
        x: A4_ANCHO / 2 - (wmW / 2) * Math.cos(rad),
        y: A4_ALTO / 2 - (wmW / 2) * Math.sin(rad) - 20,
        size: wmSize,
        font: fontBold,
        color: rgb(0.72, 0.72, 0.72),
        opacity: 0.13,
        rotate: degrees(34),
      });
    }

    const hashShort = datos.sha256_referencia ? ` · ${datos.sha256_referencia.slice(0, 10)}` : '';
    dibujarPieSobrioInstitucionalPdf({
      page: p,
      margenX: MARGEN_X,
      margenInf: MARGEN_INF,
      anchoPage: A4_ANCHO,
      fontNormal,
      fontBold,
      textoIzquierda: `${INSTITUCION_SIGLA} · ${INSTITUCION_DIRECCION} · ${idTrazabilidad}${hashShort}`,
      paginaActual: i + 1,
      totalPaginas,
    });
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
