import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { PDFDocument, StandardFonts, rgb, type PDFImage } from 'pdf-lib';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import { formatearFechaHoraPeru } from '../../shared/utils/fechaPeru.js';
import {
  cargarInsigniaSuizaEscalaGrisesPng,
  cargarInsigniaSuizaPng,
  envolverTexto,
  formatearFechaLargaLima,
  sanitizarTextoPdfWinAnsi,
} from '../tramicore/futPdf.service.js';

export interface DatosOrdenPagoPdf {
  ordenId: string;
  codigoOrden: string;
  cut: string;
  concepto: string;
  procedimiento: string;
  solicitanteNombre: string;
  solicitanteDocumento: string;
  importe: string;
  moneda: string;
  fechaEmision: Date | string;
  fechaVencimiento: Date | string;
  estado: string;
  institucionRuc?: string | null;
  institucionDireccion?: string | null;
}

/**
 * Normaliza el código visible de Orden de Pago al formato institucional PAG-YYYY-XXXXXX.
 * Preserva códigos PAG existentes, convierte prefijo OP- heredado y sustituye códigos UUID por el correlativo del CUT.
 */
export function normalizarCodigoOrdenPag(codigoRaw: string, cut?: string): string {
  const limpio = (codigoRaw ?? '').trim().toUpperCase();
  const cutLimpio = (cut ?? '').trim().toUpperCase();
  const sufijoCut = /^EXP-\d{4}-\d+$/i.test(cutLimpio) ? cutLimpio.replace(/^EXP-/i, '') : '';

  if (!limpio) {
    return sufijoCut ? `PAG-${sufijoCut}` : 'PAG-PENDIENTE';
  }
  if (/^(?:OP|PAG)-[0-9A-F]{8}-[0-9A-F]{4}-/i.test(limpio) && sufijoCut) {
    return `PAG-${sufijoCut}`;
  }
  if (limpio.startsWith('PAG-')) {
    return limpio;
  }
  if (limpio.startsWith('OP-')) {
    return `PAG-${limpio.slice(3)}`;
  }
  return `PAG-${limpio}`;
}

export async function generarBytesOrdenPagoPdf(d: DatosOrdenPagoPdf): Promise<Uint8Array> {
  const s = sanitizarTextoPdfWinAnsi;
  const codigoOrdenVisible = normalizarCodigoOrdenPag(d.codigoOrden, d.cut);
  const cutVisible = s((d.cut || 'EXP-PENDIENTE').trim().toUpperCase());

  const pdf = await PDFDocument.create();
  pdf.setTitle(`Orden de Pago ${codigoOrdenVisible} - ${cutVisible}`);
  pdf.setAuthor('IESTP Publico "Suiza" - Unidad de Tesoreria (SIGD)');

  const emision = new Date(d.fechaEmision);
  if (!Number.isNaN(emision.getTime())) {
    pdf.setCreationDate(emision);
    pdf.setModificationDate(emision);
  }

  // A4: 595.28 x 841.89 pt — diseño estrictamente monocromático
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN_X = 44;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 507.28 pt
  const page = pdf.addPage([PAGE_W, PAGE_H]);

  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdf.embedFont(StandardFonts.HelveticaOblique);

  // Paleta estrictamente monocromática (negro y escala de grises)
  const NEGRO = rgb(0.06, 0.06, 0.06);
  const GRIS_OSCURO = rgb(0.24, 0.24, 0.24);
  const GRIS_MEDIO = rgb(0.45, 0.45, 0.45);
  const BORDE_SUAVE = rgb(0.74, 0.74, 0.74);
  const BORDE_FUERTE = rgb(0.12, 0.12, 0.12);
  const FONDO_SUAVE = rgb(0.95, 0.95, 0.95);
  const FONDO_CABECERA = rgb(0.91, 0.91, 0.91);
  const BLANCO = rgb(1, 1, 1);

  const fmtFechaHora = (f: Date | string) => {
    const out = formatearFechaHoraPeru(f);
    return out === '—' ? s(String(f)) : s(out);
  };
  const fmtFechaLarga = (f: Date | string) => s(formatearFechaLargaLima(f));

  const rucInst = s((d.institucionRuc ?? '20154572873').trim() || '20154572873');
  const dirInst = s(
    (d.institucionDireccion ?? 'Carretera Federico Basadre Km. 5.700, Pucallpa – Ucayali').trim(),
  );

  let y = PAGE_H - 38;

  // ======================== 1. ENCABEZADO INSTITUCIONAL (INSIGNIA A COLOR + DOCUMENTO MONOCROMÁTICO) ========================
  const headerTopY = y;
  const logoBytes = cargarInsigniaSuizaPng() ?? cargarInsigniaSuizaEscalaGrisesPng();
  let logoImg: PDFImage | null = null;
  if (logoBytes) {
    try {
      logoImg = await pdf.embedPng(logoBytes);
    } catch {
      logoImg = null;
    }
  }

  const logoSize = 44;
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

  const textX = MARGIN_X + (logoImg ? logoSize + 12 : 0);
  const textMaxW = PAGE_W - MARGIN_X - textX;
  const dibujarAjustado = (
    texto: string,
    posX: number,
    posY: number,
    maxW: number,
    font: typeof fontBold,
    size: number,
    color = NEGRO,
  ) => {
    let txt = s(texto);
    while (txt.length > 3 && font.widthOfTextAtSize(txt, size) > maxW) {
      txt = `${txt.slice(0, -4)}...`;
    }
    page.drawText(txt, { x: posX, y: posY, size, font, color });
  };

  dibujarAjustado(
    'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
    textX,
    headerTopY - 12,
    textMaxW,
    fontBold,
    10.6,
    NEGRO,
  );
  dibujarAjustado(
    'UNIDAD DE TESORERÍA · CAJA INSTITUCIONAL',
    textX,
    headerTopY - 25,
    textMaxW,
    fontBold,
    8.6,
    GRIS_OSCURO,
  );
  dibujarAjustado(
    `${dirInst} · RUC ${rucInst}`,
    textX,
    headerTopY - 37,
    textMaxW,
    fontRegular,
    7.8,
    GRIS_MEDIO,
  );

  y = headerTopY - 50;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_W - MARGIN_X, y },
    thickness: 1.1,
    color: BORDE_FUERTE,
  });

  // Lema y título centrado del documento
  y -= 12;
  const lema = s('Educación Superior Tecnológica Pública · Sistema Integral de Gestión Documentaria (SIGD)');
  const lemaW = fontItalic.widthOfTextAtSize(lema, 7.6);
  page.drawText(lema, {
    x: Math.max(MARGIN_X, (PAGE_W - lemaW) / 2),
    y,
    size: 7.6,
    font: fontItalic,
    color: GRIS_MEDIO,
  });

  y -= 18;
  const tituloDoc = s('ORDEN DE PAGO TUPA');
  const tituloW = fontBold.widthOfTextAtSize(tituloDoc, 14.2);
  page.drawText(tituloDoc, {
    x: Math.max(MARGIN_X, (PAGE_W - tituloW) / 2),
    y,
    size: 14.2,
    font: fontBold,
    color: NEGRO,
  });

  y -= 13;
  const subtituloDoc = s('Liquidación Oficial de Derecho de Tramitación · TUO Ley N.° 27444');
  const subW = fontRegular.widthOfTextAtSize(subtituloDoc, 8.3);
  page.drawText(subtituloDoc, {
    x: Math.max(MARGIN_X, (PAGE_W - subW) / 2),
    y,
    size: 8.3,
    font: fontRegular,
    color: GRIS_OSCURO,
  });

  // ======================== 2. BLOQUE DESTACADO: CÓDIGO PAG / CUT / VENCIMIENTO ========================
  y -= 16;
  const resumenH = 54;
  const resumenBottom = y - resumenH;
  page.drawRectangle({
    x: MARGIN_X,
    y: resumenBottom,
    width: CONTENT_W,
    height: resumenH,
    color: FONDO_SUAVE,
    borderColor: BORDE_FUERTE,
    borderWidth: 1.0,
  });

  const col1W = CONTENT_W * 0.4;
  const col2W = CONTENT_W * 0.3;
  const xCol2 = MARGIN_X + col1W;
  const xCol3 = xCol2 + col2W;

  page.drawLine({ start: { x: xCol2, y }, end: { x: xCol2, y: resumenBottom }, thickness: 0.7, color: BORDE_SUAVE });
  page.drawLine({ start: { x: xCol3, y }, end: { x: xCol3, y: resumenBottom }, thickness: 0.7, color: BORDE_SUAVE });

  page.drawText('CÓDIGO DE ORDEN DE PAGO', {
    x: MARGIN_X + 10,
    y: y - 14,
    size: 6.8,
    font: fontBold,
    color: GRIS_MEDIO,
  });
  page.drawText(s(codigoOrdenVisible), {
    x: MARGIN_X + 10,
    y: y - 31,
    size: 12.2,
    font: fontBold,
    color: NEGRO,
  });
  page.drawText(`Estado: ${s((d.estado || 'PENDIENTE').toUpperCase())}`, {
    x: MARGIN_X + 10,
    y: y - 44,
    size: 7.4,
    font: fontBold,
    color: GRIS_OSCURO,
  });

  page.drawText('EXPEDIENTE / CUT', {
    x: xCol2 + 10,
    y: y - 14,
    size: 6.8,
    font: fontBold,
    color: GRIS_MEDIO,
  });
  page.drawText(cutVisible, {
    x: xCol2 + 10,
    y: y - 31,
    size: 10.6,
    font: fontBold,
    color: NEGRO,
  });
  page.drawText('Referencia única', {
    x: xCol2 + 10,
    y: y - 44,
    size: 7.2,
    font: fontRegular,
    color: GRIS_MEDIO,
  });

  page.drawText('VENCIMIENTO (15 DÍAS HÁBILES)', {
    x: xCol3 + 10,
    y: y - 14,
    size: 6.8,
    font: fontBold,
    color: GRIS_MEDIO,
  });
  page.drawText(fmtFechaLarga(d.fechaVencimiento), {
    x: xCol3 + 10,
    y: y - 31,
    size: 9.8,
    font: fontBold,
    color: NEGRO,
  });
  page.drawText('Art. 143 TUO Ley N.° 27444', {
    x: xCol3 + 10,
    y: y - 44,
    size: 7.2,
    font: fontRegular,
    color: GRIS_MEDIO,
  });

  y = resumenBottom - 16;

  // Helper de encabezado de sección y fila tabulada monocromática
  const dibujarSeccion = (titulo: string) => {
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 16,
      width: CONTENT_W,
      height: 16,
      color: FONDO_CABECERA,
      borderColor: BORDE_FUERTE,
      borderWidth: 0.75,
    });
    page.drawText(s(titulo), {
      x: MARGIN_X + 8,
      y: y - 11.5,
      size: 8.2,
      font: fontBold,
      color: NEGRO,
    });
    y -= 20;
  };

  const dibujarCeldas = (
    celdas: Array<{ etiqueta: string; valor: string; peso?: number; bold?: boolean }>,
    gapBottom = 5,
  ) => {
    const padX = 8;
    const padY = 6;
    const labelSize = 6.6;
    const gapLabel = 3;
    const valSize = 8.8;
    const lineH = 11.5;
    const totalPeso = celdas.reduce((acc, c) => acc + (c.peso ?? 1), 0);

    const prep = celdas.map((c) => {
      const ancho = CONTENT_W * ((c.peso ?? 1) / totalPeso);
      const font = c.bold ? fontBold : fontRegular;
      const lineas = envolverTexto(c.valor || '—', font, valSize, Math.max(30, ancho - padX * 2));
      const h = padY * 2 + labelSize + gapLabel + Math.max(lineas.length, 1) * lineH;
      return { ...c, ancho, font, lineas: lineas.length > 0 ? lineas : ['—'], h };
    });

    const boxH = Math.max(...prep.map((p) => p.h));
    const yBottom = y - boxH;
    page.drawRectangle({
      x: MARGIN_X,
      y: yBottom,
      width: CONTENT_W,
      height: boxH,
      color: BLANCO,
      borderColor: BORDE_SUAVE,
      borderWidth: 0.7,
    });

    let curX = MARGIN_X;
    prep.forEach((p, idx) => {
      if (idx > 0) {
        page.drawLine({
          start: { x: curX, y },
          end: { x: curX, y: yBottom },
          thickness: 0.6,
          color: BORDE_SUAVE,
        });
      }
      page.drawText(s(p.etiqueta), {
        x: curX + padX,
        y: y - padY - labelSize,
        size: labelSize,
        font: fontBold,
        color: GRIS_MEDIO,
      });
      const baseValY = y - padY - labelSize - gapLabel - valSize + 1;
      p.lineas.forEach((linea, li) => {
        page.drawText(linea, {
          x: curX + padX,
          y: baseValY - li * lineH,
          size: valSize,
          font: p.font,
          color: NEGRO,
        });
      });
      curX += p.ancho;
    });

    y = yBottom - gapBottom;
  };

  // ======================== 3. DATOS DEL EXPEDIENTE Y SOLICITANTE ========================
  dibujarSeccion('I. DATOS DEL EXPEDIENTE Y DEL SOLICITANTE');
  dibujarCeldas([
    { etiqueta: 'TITULAR / SOLICITANTE', valor: d.solicitanteNombre, peso: 2.2, bold: true },
    { etiqueta: 'DOCUMENTO DE IDENTIDAD', valor: d.solicitanteDocumento || '—', peso: 1, bold: true },
  ]);
  dibujarCeldas(
    [
      { etiqueta: 'PROCEDIMIENTO TUPA', valor: d.procedimiento, peso: 1.75 },
      { etiqueta: 'FECHA Y HORA DE EMISIÓN', valor: fmtFechaHora(d.fechaEmision), peso: 1.25 },
    ],
    14,
  );

  // ======================== 4. LIQUIDACIÓN DE MONTO TUPA ========================
  dibujarSeccion('II. LIQUIDACIÓN OFICIAL DEL DERECHO DE TRAMITACIÓN (TUPA)');
  const importeNum = Number.isFinite(Number(d.importe)) ? Number(d.importe).toFixed(2) : s(String(d.importe));
  const simboloMoneda = (d.moneda || 'PEN').toUpperCase() === 'PEN' ? 'S/' : s(d.moneda.toUpperCase());

  dibujarCeldas(
    [
      { etiqueta: 'CONCEPTO TUPA', valor: d.concepto, peso: 2.4 },
      { etiqueta: 'MODALIDAD DE PAGO', valor: 'Efectivo en Caja de Tesorería', peso: 1.2 },
      { etiqueta: 'MONTO TUPA', valor: `${simboloMoneda} ${importeNum}`, peso: 0.9, bold: true },
    ],
    8,
  );

  // Recuadro destacado monocromático para Monto Total TUPA
  const totalH = 44;
  const totalBottom = y - totalH;
  page.drawRectangle({
    x: MARGIN_X,
    y: totalBottom,
    width: CONTENT_W,
    height: totalH,
    color: FONDO_SUAVE,
    borderColor: BORDE_FUERTE,
    borderWidth: 1.35,
  });
  page.drawText(s('MONTO TOTAL TUPA A PAGAR EN CAJA:'), {
    x: MARGIN_X + 14,
    y: totalBottom + 17,
    size: 10.2,
    font: fontBold,
    color: NEGRO,
  });
  const totalStr = s(`${simboloMoneda} ${importeNum} (${(d.moneda || 'PEN').toUpperCase()})`);
  const totalStrW = fontBold.widthOfTextAtSize(totalStr, 14.5);
  page.drawText(totalStr, {
    x: MARGIN_X + CONTENT_W - 14 - totalStrW,
    y: totalBottom + 15.5,
    size: 14.5,
    font: fontBold,
    color: NEGRO,
  });

  y = totalBottom - 16;

  // ======================== 5. VENCIMIENTO E INSTRUCCIONES ========================
  dibujarSeccion('III. VENCIMIENTO E INSTRUCCIONES DE COBRANZA');
  dibujarCeldas(
    [
      {
        etiqueta: 'FECHA LÍMITE DE VENCIMIENTO (15 DÍAS HÁBILES · LPAG ART. 143)',
        valor: fmtFechaLarga(d.fechaVencimiento),
        peso: 1.4,
        bold: true,
      },
      {
        etiqueta: 'CÓDIGO DE REFERENCIA EN CAJA',
        valor: `${codigoOrdenVisible} / ${cutVisible}`,
        peso: 1,
        bold: true,
      },
    ],
    8,
  );

  const instrucciones = [
    `- Lugar de pago: Caja de Tesorería del IESTP Público "Suiza" (${dirInst}).`,
    `- Identificación del pago: Indique el código ${codigoOrdenVisible} o el CUT ${cutVisible} al pagar en efectivo.`,
    '- Comprobante oficial: Una vez abonado el monto TUPA, Tesorería emitirá el Recibo / Comprobante Interno de Pago.',
    '- Vigencia y alcance: Esta orden vence en la fecha indicada (15 días hábiles desde la radicación legal) y no acredita pago cancelado.',
  ];

  const lineasInst: string[] = [];
  for (const item of instrucciones) {
    lineasInst.push(...envolverTexto(item, fontRegular, 8.2, CONTENT_W - 18));
  }
  const instH = 14 + lineasInst.length * 12;
  const instBottom = y - instH;
  page.drawRectangle({
    x: MARGIN_X,
    y: instBottom,
    width: CONTENT_W,
    height: instH,
    color: BLANCO,
    borderColor: BORDE_SUAVE,
    borderWidth: 0.7,
  });
  let iy = y - 13;
  for (const ln of lineasInst) {
    page.drawText(ln, {
      x: MARGIN_X + 9,
      y: iy,
      size: 8.2,
      font: fontRegular,
      color: GRIS_OSCURO,
    });
    iy -= 12;
  }

  // ======================== 6. PIE DE PÁGINA INSTITUCIONAL ========================
  page.drawLine({
    start: { x: MARGIN_X, y: 62 },
    end: { x: PAGE_W - MARGIN_X, y: 62 },
    thickness: 0.75,
    color: BORDE_SUAVE,
  });
  page.drawText(
    s(`IESTP Público "Suiza" · RUC ${rucInst} · Documento electrónico generado por SIGD.`),
    { x: MARGIN_X, y: 49, size: 7.6, font: fontRegular, color: GRIS_MEDIO },
  );
  page.drawText(
    s(`Orden: ${codigoOrdenVisible} | CUT: ${cutVisible} | Vence: ${fmtFechaLarga(d.fechaVencimiento)}`),
    { x: MARGIN_X, y: 38, size: 7.4, font: fontRegular, color: GRIS_MEDIO },
  );

  return pdf.save();
}

/**
 * Almacena el PDF de la orden de pago en S3/MinIO y registra el documento en sigd_tes.documento.
 */
export async function registrarOrdenPagoDocumento(
  c: PoolClient,
  propietarioId: string | null,
  d: DatosOrdenPagoPdf,
): Promise<{ documentoId: string; sha256: string; bytes: Buffer; url?: string }> {
  const codigoOrdenVisible = normalizarCodigoOrdenPag(d.codigoOrden, d.cut);
  const bytesUint8 = await generarBytesOrdenPagoPdf({ ...d, codigoOrden: codigoOrdenVisible });
  const bytes = Buffer.from(bytesUint8);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const config = obtenerConfiguracionS3();
  const key = `tesoreria/ordenes/${d.ordenId}.pdf`;

  try {
    const putUrl = generarUrlPresigned(key, config, {
      metodo: 'PUT',
      contentType: 'application/pdf',
      expiraSegundos: 60,
    });
    const put = await fetch(putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(15000),
    });
    await put.body?.cancel();
  } catch (err) {
    console.warn('[OrdenPagoPdf] Advertencia al subir PDF a S3/MinIO:', err);
  }

  let actorUsuario = propietarioId;
  if (!actorUsuario) {
    const fallbackRes = await c.query<{ id_usuario: string }>(
      `SELECT id_usuario::text
         FROM sigd_auth.cuenta_usuario
        WHERE activo = TRUE
        ORDER BY
          (id_usuario = '00000000-0000-0000-0000-000000000001'::uuid) DESC,
          (usuario IN ('tesorero.demo', 'admin.demo', 'director.demo')) DESC,
          creado_en ASC
        LIMIT 1`,
    );
    actorUsuario = fallbackRes?.rows?.[0]?.id_usuario ?? '00000000-0000-0000-0000-000000000001';
  }
  const ins = await c.query<{ id: string }>(
    `INSERT INTO sigd_tes.documento(propietario_id, nombre, bucket, clave, sha256, bytes, paginas)
     VALUES ($1, $2, $3, $4, $5, $6, 1) RETURNING id`,
    [actorUsuario, `${codigoOrdenVisible}.pdf`, config.bucket, key, sha, bytes.length],
  );

  return {
    documentoId: ins?.rows?.[0]?.id ?? '00000000-0000-0000-0000-000000000001',
    sha256: sha,
    bytes,
  };
}
