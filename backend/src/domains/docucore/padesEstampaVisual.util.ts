import zlib from 'node:zlib';
import {
  PDFArray,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  PDFRef,
  PDFStream,
  StandardFonts,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import { obtenerLogoSuizaPngBuffer } from '../../shared/logoInstitucional.js';
import { sanitizarTextoWinAnsi } from './institucionalPdf.helper.js';

export const ANCHO_ESTAMPA_FIRMA = 380;
export const ALTO_ESTAMPA_FIRMA = 86;

export interface OpcionesEstampaVisualFirma {
  firmanteNombre: string;
  firmanteDni?: string;
  motivo?: string;
  fecha?: Date;
}

export interface ResultadoObjetosEstampa {
  objetos: Array<{ id: number; bytes: Buffer }>;
  formRef: PDFRef;
  nextObjId: number;
  rect: [number, number, number, number];
}

function limpiarTextoWinAnsi(valor: string): string {
  return sanitizarTextoWinAnsi((valor || '').normalize('NFC'))
    .replace(/[\r\n\u202F\u00A0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatearFechaEstampaLima(fecha: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(fecha);
  const val = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? '00';
  return `${val('day')}/${val('month')}/${val('year')} ${val('hour')}:${val('minute')}:${val('second')}-0500`;
}

function envolverLineas(texto: string, font: PDFFont, size: number, maxW: number, maxLineas: number): string[] {
  const palabras = texto.split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return [''];
  const lineas: string[] = [];
  let actual = '';

  for (const palabra of palabras) {
    const candidato = actual ? `${actual} ${palabra}` : palabra;
    if (font.widthOfTextAtSize(candidato, size) <= maxW) {
      actual = candidato;
      continue;
    }
    if (actual) {
      lineas.push(actual);
      actual = palabra;
      if (lineas.length >= maxLineas) break;
    } else {
      actual = palabra;
    }
  }
  if (lineas.length < maxLineas && actual) {
    lineas.push(actual);
  }

  // Recortar última línea con punto suspensivo corto si excede el ancho disponible
  const ultIdx = lineas.length - 1;
  while (lineas[ultIdx].length > 4 && font.widthOfTextAtSize(lineas[ultIdx], size) > maxW) {
    lineas[ultIdx] = `${lineas[ultIdx].slice(0, -2).trimEnd()}.`;
  }
  return lineas;
}

/**
 * Genera un PDF scratch de una página [248 x 64 pt] con el diseño oficial de estampa
 * FIRMA DIGITAL (cuadro izquierdo enmarcado con logo del IESTP "Suiza" + FIRMA DIGITAL;
 * columna derecha con Firmado digitalmente por, titular, DNI, Motivo y Fecha).
 */
export async function construirScratchPdfEstampaFirma(opts: OpcionesEstampaVisualFirma): Promise<Buffer> {
  const w = ANCHO_ESTAMPA_FIRMA;
  const h = ALTO_ESTAMPA_FIRMA;
  const doc = await PDFDocument.create();
  const page = doc.addPage([w, h]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const blanco = rgb(1, 1, 1);
  const textoOscuro = rgb(0.07, 0.09, 0.13);
  const textoSecundario = rgb(0.26, 0.30, 0.36);
  const azulSuiza = rgb(0.05, 0.39, 0.68);

  // 1. Fondo blanco puro de papel A4 (sin bordes ni color de fondo, cubre opaco el recuadro reservado previo)
  page.drawRectangle({
    x: 0,
    y: 0,
    width: w,
    height: h,
    color: blanco,
  });

  // 2. Calcular ancho real del bloque de metadatos para centrar [Logo + Datos] respecto a la página
  const logoBox = 64;
  const gapLogoTexto = 12;
  const maxTextW = Math.max(80, w - (6 + logoBox + gapLogoTexto + 6));
  const nombre = limpiarTextoWinAnsi(opts.firmanteNombre || 'TITULAR DNIE').toUpperCase();
  const dni = limpiarTextoWinAnsi(opts.firmanteDni || '');
  const motivo = limpiarTextoWinAnsi(opts.motivo || 'Soy el autor del documento');
  const fechaTxt = limpiarTextoWinAnsi(formatearFechaEstampaLima(opts.fecha ?? new Date()));

  const lineasNombre = envolverLineas(nombre, fontBold, 9.8, maxTextW, 2);
  const items: Array<{ texto: string; size: number; tipoFont: PDFFont; color: ReturnType<typeof rgb>; extraGapTop?: number }> = [
    { texto: 'Firmado digitalmente por:', size: 8.8, tipoFont: font, color: textoSecundario },
    ...lineasNombre.map((ln) => ({ texto: ln, size: 9.8, tipoFont: fontBold, color: textoOscuro })),
    ...(dni
      ? [{ texto: envolverLineas(`DNI: ${dni}`, fontBold, 8.8, maxTextW, 1)[0], size: 8.8, tipoFont: fontBold, color: textoSecundario }]
      : []),
    { texto: envolverLineas(`Motivo: ${motivo}`, font, 8.8, maxTextW, 1)[0], size: 8.8, tipoFont: font, color: textoSecundario },
    { texto: envolverLineas(`Fecha: ${fechaTxt}`, font, 8.8, maxTextW, 1)[0], size: 8.8, tipoFont: font, color: textoSecundario },
    { texto: 'FIRMA DIGITAL', size: 9.2, tipoFont: fontBold, color: textoOscuro, extraGapTop: lineasNombre.length > 1 ? 1.4 : 2.0 },
  ];

  const anchoTextoReal = items.reduce(
    (maxW, it) => Math.max(maxW, it.tipoFont.widthOfTextAtSize(it.texto, it.size)),
    0,
  );
  const anchoGrupo = logoBox + gapLogoTexto + Math.min(maxTextW, anchoTextoReal);
  const startX = Math.max(6, (w - anchoGrupo) / 2);

  // 3. Logo institucional del IESTP "Suiza" limpio sin recuadro
  const logoBuf = obtenerLogoSuizaPngBuffer();
  const logoImg = logoBuf.length > 0 ? await doc.embedPng(logoBuf).catch(() => undefined) : undefined;
  const logoX = startX;
  const logoY = (h - logoBox) / 2;

  if (logoImg) {
    const dims = logoImg.scale(1);
    const ratio = dims.width > 0 && dims.height > 0 ? dims.width / dims.height : 1;
    const drawW = ratio >= 1 ? logoBox : logoBox * ratio;
    const drawH = ratio >= 1 ? logoBox / ratio : logoBox;
    page.drawImage(logoImg, {
      x: logoX + (logoBox - drawW) / 2,
      y: logoY + (logoBox - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  } else {
    // Respaldo vectorial minimalista solo si no hay PNG disponible (ej. fixture sin assets)
    const cx = logoX + logoBox / 2;
    const cy = logoY + logoBox / 2;
    page.drawCircle({ x: cx, y: cy, size: 22, color: azulSuiza, borderColor: textoOscuro, borderWidth: 1 });
    page.drawCircle({ x: cx, y: cy, size: 14, color: blanco });
  }

  // 4. Bloque derecho de metadatos + "FIRMA DIGITAL" debajo de la fecha
  const tx = startX + logoBox + gapLogoTexto;
  const paso = items.length <= 6 ? 11.6 : 10.2;
  const extraGaps = items.reduce((acc, it) => acc + (it.extraGapTop ?? 0), 0);
  const alturaBloque = (items.length - 1) * paso + extraGaps + 6.5;
  let curY = (h + alturaBloque) / 2 - 6.5;

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    if (idx > 0 && item.extraGapTop) {
      curY -= item.extraGapTop;
    }
    if (curY >= 4.2) {
      page.drawText(item.texto, {
        x: tx,
        y: curY,
        size: item.size,
        font: item.tipoFont,
        color: item.color,
      });
    }
    curY -= paso;
  }

  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

function leerStreamPdfPlano(doc: PDFDocument, page: PDFPage): string {
  const contents = page.node.get(PDFName.of('Contents'));
  if (!contents) return '';
  const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
  const partes: string[] = [];

  for (const ref of refs) {
    const obj = doc.context.lookup(ref);
    if (obj instanceof PDFStream) {
      let bytes = Buffer.from(obj.getContents());
      const filter = obj.dict.get(PDFName.of('Filter'));
      if (filter && filter.toString().includes('FlateDecode')) {
        try {
          bytes = zlib.inflateSync(bytes);
        } catch {
          // Mantener sin descomprimir si falla inflate
        }
      }
      partes.push(bytes.toString('latin1'));
    }
  }
  return partes.join('\n');
}

export interface OpcionesRecuadroReservaFirma {
  page: PDFPage;
  yTop: number;
  fontNormal: PDFFont;
  fontBold: PDFFont;
  fontItalic?: PDFFont;
  firmanteNombre?: string | null;
  cargoLinea?: string | null;
  esBorrador?: boolean;
  subtituloEstado?: string;
}

/**
 * Dibuja un único recuadro reservado exactamente de 248 × 64 pt (borde interno punteado 247 × 63 pt)
 * más el cargo institucional debajo, evitando duplicar línea de lapicero y nombre al estampar PAdES.
 */
export function dibujarRecuadroReservaFirmaDigitalPdf(
  opts: OpcionesRecuadroReservaFirma,
): { boxX: number; boxBottomY: number; nextY: number } {
  const { page, yTop, fontNormal, fontBold, fontItalic } = opts;
  const { width: pageW } = page.getSize();
  const boxX = (pageW - ANCHO_ESTAMPA_FIRMA) / 2;
  const boxBottomY = yTop - ALTO_ESTAMPA_FIRMA;

  // Borde interno 246 x 62 desplazado +1 pt para que el sello blanco 248 x 64 lo cubra al 100% sin halo residual
  page.drawRectangle({
    x: boxX + 1,
    y: boxBottomY + 1,
    width: ANCHO_ESTAMPA_FIRMA - 2,
    height: ALTO_ESTAMPA_FIRMA - 2,
    color: rgb(0.992, 0.994, 0.998),
    borderColor: rgb(0.62, 0.65, 0.70),
    borderWidth: 0.6,
    borderDashArray: [3, 2],
  });

  const drawCentrado = (texto: string, dyFromTop: number, sizeBase: number, font: PDFFont, color: ReturnType<typeof rgb>) => {
    const clean = limpiarTextoWinAnsi(texto);
    if (!clean) return;
    const maxW = ANCHO_ESTAMPA_FIRMA - 18;
    let size = sizeBase;
    let tw = font.widthOfTextAtSize(clean, size);
    if (tw > maxW && size > 5.8) {
      size = Math.max(5.8, (size * maxW) / tw);
      tw = font.widthOfTextAtSize(clean, size);
    }
    page.drawText(clean, {
      x: boxX + Math.max(8, (ANCHO_ESTAMPA_FIRMA - tw) / 2),
      y: yTop - dyFromTop,
      size,
      font,
      color,
    });
  };

  drawCentrado(
    '[ESPACIO RESERVADO PARA FIRMA DIGITAL]',
    22,
    8.2,
    fontBold,
    rgb(0.32, 0.36, 0.42),
  );
  drawCentrado(
    (opts.firmanteNombre || 'AUTORIDAD FIRMANTE').toUpperCase(),
    44,
    9.6,
    fontBold,
    rgb(0.10, 0.12, 0.16),
  );
  drawCentrado(
    opts.subtituloEstado ?? '(Suscripción digital con DNIe pendiente)',
    64,
    8.0,
    fontItalic ?? fontNormal,
    rgb(0.42, 0.45, 0.52),
  );

  let curY = boxBottomY - 13;
  const cargoClean = limpiarTextoWinAnsi(opts.cargoLinea || '');
  if (cargoClean) {
    const lineasCargo = envolverLineas(cargoClean, fontNormal, 9.2, Math.min(440, pageW - 90), 2);
    for (const ln of lineasCargo) {
      const wCargo = fontNormal.widthOfTextAtSize(ln, 9.2);
      page.drawText(ln, {
        x: Math.max(36, (pageW - wCargo) / 2),
        y: curY,
        size: 9.2,
        font: fontNormal,
        color: rgb(0.12, 0.14, 0.18),
      });
      curY -= 12;
    }
  }

  if (opts.esBorrador) {
    const aviso = '(Vista previa de borrador sin valor oficial ni firma digital)';
    const fAviso = fontItalic ?? fontNormal;
    const wAv = fAviso.widthOfTextAtSize(aviso, 7.4);
    page.drawText(aviso, {
      x: Math.max(36, (pageW - wAv) / 2),
      y: curY,
      size: 7.4,
      font: fAviso,
      color: rgb(0.35, 0.35, 0.35),
    });
    curY -= 10;
  }

  return { boxX: round2(boxX), boxBottomY: round2(boxBottomY), nextY: curY };
}

function buscarRectanguloEnStream(
  streamTxt: string,
  targetW: number,
  targetH: number,
): { bx: number; by: number } | null {
  const num = '(-?\\d+(?:\\.\\d+)?)';
  const eq = (n: number) => `(?:${n}|${n}\\.0+)`;

  // Formato pdf-lib (drawRectangle): 1 0 0 1 bx by cm ... 0 0 m 0 H l W H l W 0 l h B
  const rePdfLib = new RegExp(
    `1\\s+0\\s+0\\s+1\\s+${num}\\s+${num}\\s+cm(?:\\s+1\\s+0\\s+0\\s+1\\s+0\\s+0\\s+cm)*\\s+0\\s+0\\s+m\\s+0\\s+${eq(targetH)}\\s+l\\s+${eq(targetW)}\\s+${eq(targetH)}\\s+l\\s+${eq(targetW)}\\s+0\\s+l\\s+h\\s+[BbFfSs]\\b`,
  );
  const mLib = rePdfLib.exec(streamTxt);
  if (mLib) {
    const bx = Number(mLib[1]);
    const by = Number(mLib[2]);
    if (Number.isFinite(bx) && Number.isFinite(by)) {
      return { bx, by };
    }
  }

  // Formato PDF literal: bx by W H re
  const reLiteral = new RegExp(`${num}\\s+${num}\\s+${eq(targetW)}\\s+${eq(targetH)}\\s+re\\b`);
  const mLit = reLiteral.exec(streamTxt);
  if (mLit) {
    const bx = Number(mLit[1]);
    const by = Number(mLit[2]);
    if (Number.isFinite(bx) && Number.isFinite(by)) {
      return { bx, by };
    }
  }

  return null;
}

/**
 * Calcula las coordenadas ideales [x, y, x+w, y+h] en la última página sin alterar el PDF base:
 * 1) Si existe caja exacta reservada (247x63 o 248x64), alinea el sello exactamente encima para sustituirla limpiamente.
 * 2) Retrocompatibilidad: si existe caja reservada anterior (320 x 82), la centra dentro de ella.
 * 3) Retrocompatibilidad: si existe línea horizontal centrada anterior (~210 pt), la ubica debajo del cargo.
 * 4) Respaldo en el tercio inferior centrado sobre el margen seguro.
 */
export function detectarRectEstampaFirmaPdf(
  doc: PDFDocument,
  lastPage: PDFPage,
): [number, number, number, number] {
  const { width: pageW } = lastPage.getSize();
  const w = ANCHO_ESTAMPA_FIRMA;
  const h = ALTO_ESTAMPA_FIRMA;
  const cx = Math.max(24, (pageW - w) / 2);

  const streamTxt = leerStreamPdfPlano(doc, lastPage);

  // Caso 1A: recuadro reservado exacto interno (w-2 x h-2 = 378 x 84 con +1 pt interior)
  const slotInset = buscarRectanguloEnStream(streamTxt, w - 2, h - 2);
  if (slotInset) {
    const x = slotInset.bx - 1;
    const y = slotInset.by - 1;
    return [round2(x), round2(y), round2(x + w), round2(y + h)];
  }

  // Caso 1B: recuadro reservado exacto sin margen interno (w x h = 380 x 86)
  const slotExacto = buscarRectanguloEnStream(streamTxt, w, h);
  if (slotExacto) {
    return [
      round2(slotExacto.bx),
      round2(slotExacto.by),
      round2(slotExacto.bx + w),
      round2(slotExacto.by + h),
    ];
  }

  // Caso 1C: retrocompatibilidad con recuadros previos (246x62, 247x63, 248x64) -> centrar cubriendo todo el espacio
  for (const [rw, rh, off] of [
    [246, 62, 1],
    [247, 63, 0.5],
    [248, 64, 0],
  ] as const) {
    const slotPrevio = buscarRectanguloEnStream(streamTxt, rw, rh);
    if (slotPrevio) {
      const prevMidX = slotPrevio.bx - off + 248 / 2;
      const prevMidY = slotPrevio.by - off + 64 / 2;
      const x = Math.max(24, Math.min(pageW - w - 24, prevMidX - w / 2));
      const y = Math.max(54, prevMidY - h / 2);
      return [round2(x), round2(y), round2(x + w), round2(y + h)];
    }
  }

  // Caso 2 (legado V1): caja reservada 320 x 82 (memorandoPdf.service.ts anterior)
  const boxLegacy = buscarRectanguloEnStream(streamTxt, 320, 82);
  if (boxLegacy) {
    const x = Math.max(24, boxLegacy.bx + (320 - w) / 2);
    const y = Math.max(54, boxLegacy.by + (82 - h) / 2);
    return [round2(x), round2(y), round2(x + w), round2(y + h)];
  }

  // Caso 3 (legado V2): línea de firma ~210 pt centrada horizontalmente (ricardoMemorandoPdf.helper.ts anterior)
  const regexLinea = /(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+m\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+l\b/g;
  let matchLinea: RegExpExecArray | null;
  let reglaFirmaY: number | null = null;
  while ((matchLinea = regexLinea.exec(streamTxt)) !== null) {
    const x1 = Number(matchLinea[1]);
    const y1 = Number(matchLinea[2]);
    const x2 = Number(matchLinea[3]);
    const y2 = Number(matchLinea[4]);
    const span = Math.abs(x2 - x1);
    const midX = (x1 + x2) / 2;
    if (
      Math.abs(y1 - y2) < 0.5 &&
      span >= 170 &&
      span <= 245 &&
      Math.abs(midX - pageW / 2) < 40 &&
      y1 > 80 &&
      y1 < 620
    ) {
      reglaFirmaY = y1;
    }
  }

  if (reglaFirmaY !== null) {
    // Bloque debajo de la línea: nombre (-11) + cargo (-21.5) -> 12 pt debajo del cargo
    const yPropuesto = reglaFirmaY - 34 - h;
    const y = Math.max(56, yPropuesto);
    return [round2(cx), round2(y), round2(cx + w), round2(y + h)];
  }

  return [round2(cx), 74, round2(cx + w), round2(74 + h)];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function serializarObjetoPdf(id: number, obj: PDFDict | PDFRawStream | PDFArray): Buffer {
  const bodySize = obj.sizeInBytes();
  const bodyBuf = Buffer.allocUnsafe(bodySize);
  obj.copyBytesInto(bodyBuf, 0);
  const head = Buffer.from(`${id} 0 obj\n`, 'latin1');
  const tail = Buffer.from(`\nendobj\n`, 'latin1');
  return Buffer.concat([head, bodyBuf, tail]);
}

function clonarConRemap(
  val: unknown,
  scratchCtx: PDFContext,
  targetCtx: PDFContext,
  refMap: Map<string, PDFRef>,
  pendientes: PDFRef[],
): any {
  if (val instanceof PDFRef) {
    const key = val.toString();
    let nuevo = refMap.get(key);
    if (!nuevo) {
      pendientes.push(val);
      // Placeholder temporal; todos los refs se resuelven antes de serializar
      return val;
    }
    return nuevo;
  }
  if (val instanceof PDFDict) {
    const d = PDFDict.withContext(targetCtx);
    for (const [k, v] of val.entries()) {
      d.set(k, clonarConRemap(v, scratchCtx, targetCtx, refMap, pendientes));
    }
    return d;
  }
  if (val instanceof PDFArray) {
    const arr = PDFArray.withContext(targetCtx);
    for (const item of val.asArray()) {
      arr.push(clonarConRemap(item, scratchCtx, targetCtx, refMap, pendientes));
    }
    return arr;
  }
  if (val instanceof PDFStream) {
    const d = clonarConRemap(val.dict, scratchCtx, targetCtx, refMap, pendientes) as PDFDict;
    const rawBytes = val.getContents();
    return PDFRawStream.of(d, rawBytes);
  }
  return val;
}

/**
 * Extrae los recursos y flujo visual de la estampa como un Form XObject (`/Type /XObject /Subtype /Form`)
 * listo para anexarse en una revisión incremental PAdES sin modificar el prefijo original.
 */
export async function construirObjetosEstampaPades(params: {
  scratchPdfBytes: Buffer;
  startObjId: number;
  targetCtx: PDFContext;
  rect: [number, number, number, number];
}): Promise<ResultadoObjetosEstampa> {
  const scratchDoc = await PDFDocument.load(params.scratchPdfBytes);
  const scratchPage = scratchDoc.getPages()[0];
  const scratchCtx = scratchDoc.context;

  // Recorrer grafo desde Resources + Contents de scratchPage para asignar IDs consecutivos
  const cola: PDFRef[] = [];
  const resPage = scratchPage.node.Resources();
  const collectRefs = (node: unknown) => {
    if (node instanceof PDFRef) {
      cola.push(node);
    } else if (node instanceof PDFDict) {
      for (const [, v] of node.entries()) collectRefs(v);
    } else if (node instanceof PDFArray) {
      for (const item of node.asArray()) collectRefs(item);
    }
  };
  collectRefs(resPage);

  const ordenRefs: PDFRef[] = [];
  const refMap = new Map<string, PDFRef>();
  let nextId = params.startObjId;

  while (cola.length > 0) {
    const r = cola.shift()!;
    const key = r.toString();
    if (refMap.has(key)) continue;
    refMap.set(key, PDFRef.of(nextId, 0));
    nextId += 1;
    ordenRefs.push(r);

    const obj = scratchCtx.lookup(r);
    if (obj instanceof PDFDict) {
      collectRefs(obj);
    } else if (obj instanceof PDFArray) {
      collectRefs(obj);
    } else if (obj instanceof PDFStream) {
      collectRefs(obj.dict);
    }
  }

  const objetos: Array<{ id: number; bytes: Buffer }> = [];
  for (const oldRef of ordenRefs) {
    const nuevoRef = refMap.get(oldRef.toString())!;
    const obj = scratchCtx.lookup(oldRef);
    const tmpPend: PDFRef[] = [];
    const clonado = clonarConRemap(obj, scratchCtx, params.targetCtx, refMap, tmpPend);
    objetos.push({
      id: nuevoRef.objectNumber,
      bytes: serializarObjetoPdf(nuevoRef.objectNumber, clonado),
    });
  }

  // Extraer contenido de dibujo de scratchPage como flujo del Form XObject
  const contentsVal = scratchPage.node.get(PDFName.of('Contents'));
  const contentRefs = contentsVal instanceof PDFArray ? contentsVal.asArray() : [contentsVal];
  const streamChunks: Buffer[] = [];
  for (const cr of contentRefs) {
    const obj = scratchCtx.lookup(cr);
    if (obj instanceof PDFStream) {
      let raw = Buffer.from(obj.getContents());
      const filter = obj.dict.get(PDFName.of('Filter'));
      if (filter && filter.toString().includes('FlateDecode')) {
        try {
          raw = zlib.inflateSync(raw);
        } catch {
          // Mantener raw
        }
      }
      streamChunks.push(raw);
    }
  }
  const combinedUncompressed = Buffer.concat(streamChunks);
  const deflatedForm = zlib.deflateSync(combinedUncompressed);

  const formId = nextId++;
  const formRef = PDFRef.of(formId, 0);
  const formDict = PDFDict.withContext(params.targetCtx);
  formDict.set(PDFName.of('Type'), PDFName.of('XObject'));
  formDict.set(PDFName.of('Subtype'), PDFName.of('Form'));
  formDict.set(PDFName.of('FormType'), PDFNumber.of(1));
  const bbox = PDFArray.withContext(params.targetCtx);
  bbox.push(PDFNumber.of(0));
  bbox.push(PDFNumber.of(0));
  bbox.push(PDFNumber.of(ANCHO_ESTAMPA_FIRMA));
  bbox.push(PDFNumber.of(ALTO_ESTAMPA_FIRMA));
  formDict.set(PDFName.of('BBox'), bbox);
  const matrix = PDFArray.withContext(params.targetCtx);
  [1, 0, 0, 1, 0, 0].forEach((n) => matrix.push(PDFNumber.of(n)));
  formDict.set(PDFName.of('Matrix'), matrix);
  const tmpPendRes: PDFRef[] = [];
  const resClonado = clonarConRemap(resPage, scratchCtx, params.targetCtx, refMap, tmpPendRes);
  formDict.set(PDFName.of('Resources'), resClonado);
  formDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
  formDict.set(PDFName.of('Length'), PDFNumber.of(deflatedForm.length));

  const formStream = PDFRawStream.of(formDict, deflatedForm);
  objetos.push({
    id: formId,
    bytes: serializarObjetoPdf(formId, formStream),
  });

  return {
    objetos,
    formRef,
    nextObjId: nextId,
    rect: params.rect,
  };
}
