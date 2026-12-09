import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import QRCode from 'qrcode';
import {
  cargarLogoInstitucionalPng,
  dibujarCabeceraSobriaInstitucionalPdf,
  dibujarPieSobrioInstitucionalPdf,
  envolverLineasPdf,
  sanitizarTextoWinAnsi,
} from '../docucore/institucionalPdf.helper.js';

export interface AnexoFutBackend {
  descripcion: string;
  folios?: number;
  folioInicio?: number;
  folioFin?: number;
}

export type EstadoPagoFut = 'PENDIENTE' | 'PAGADO' | 'GRATUITO';

export interface DatosSelloPagoVerificadoFut {
  codigoRecibo: string;
  codigoPago?: string | null;
  monto?: number | null;
  metodoPago?: string | null;
  fechaPago?: Date | string | null;
}

export interface DatosFutBackend {
  cut: string;
  codigoOrdenCargo?: string | null;
  fechaRecepcion: Date;
  tipoPersona: 'NATURAL' | 'JURIDICA';
  tipoDocumento: string;
  numeroDocumento: string;
  nombreCompleto: string;
  apellidoPaterno?: string | null;
  apellidoMaterno?: string | null;
  nombres?: string | null;
  razonSocial?: string | null;
  representanteLegal?: string | null;
  dniRepresentante?: string | null;
  correo?: string | null;
  celular?: string | null;
  direccion?: string | null;
  procedimientoDenominacion: string;
  codigoProcedimiento?: string | null;
  asunto: string;
  programaEstudios?: string | null;
  unidadReceptora?: string | null;
  areaResponsable?: string | null;
  responsableTramite?: string | null;
  modalidadEntrega?: string | null;
  urlConsulta?: string | null;
  estadoPago?: EstadoPagoFut | null;
  montoPago?: number | null;
  codigoOrdenPago?: string | null;
  codigoReciboPago?: string | null;
  fechaPago?: Date | null;
  anexos?: AnexoFutBackend[];
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const COLOR_BLANCO = rgb(1, 1, 1);
const COLOR_NEGRO = rgb(0.08, 0.1, 0.14);
const COLOR_NAVY = rgb(0.06, 0.16, 0.31);
const COLOR_ACENTO_AZUL = rgb(0.08, 0.28, 0.56);
const COLOR_GRIS_OSCURO = rgb(0.22, 0.26, 0.32);
const COLOR_GRIS_MEDIO = rgb(0.42, 0.47, 0.54);
const COLOR_BORDE_SOBRIO = rgb(0.75, 0.79, 0.85);
const COLOR_BORDE_SUAVE = rgb(0.82, 0.85, 0.89);
const COLOR_SUPERFICIE_SUAVE = rgb(0.975, 0.982, 0.992);
const COLOR_VERDE_SOBRIO = rgb(0.02, 0.47, 0.34);
const COLOR_PAGO_OK_FONDO = rgb(0.925, 0.992, 0.961);
const COLOR_PAGO_OK_BORDE = rgb(0.02, 0.59, 0.41);
const COLOR_PAGO_OK_TEXTO = rgb(0.02, 0.37, 0.27);
const COLOR_PAGO_PEND_FONDO = rgb(1.0, 0.984, 0.922);
const COLOR_PAGO_PEND_BARRA = rgb(0.85, 0.47, 0.02);
const COLOR_PAGO_PEND_TEXTO = rgb(0.57, 0.25, 0.05);
const COLOR_GRATIS_FONDO = rgb(0.945, 0.961, 0.976);
const PREFIJO_META_PAGO_FUT = 'SIGD_FUT_PAY_STAMP:';

function ajustarTextoAlAncho(
  texto: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string {
  const limpio = sanitizarTextoWinAnsi(texto).replace(/\s+/g, ' ').trim();
  if (!limpio) return '-';
  if (font.widthOfTextAtSize(limpio, size) <= maxWidth) return limpio;
  const sufijo = '...';
  let recorte = limpio;
  while (recorte.length > 1 && font.widthOfTextAtSize(`${recorte}${sufijo}`, size) > maxWidth) {
    recorte = recorte.slice(0, -1).trimEnd();
  }
  return `${recorte}${sufijo}`;
}

interface CtxFut {
  pdfDoc: PDFDocument;
  pages: PDFPage[];
  page: PDFPage;
  y: number;
  margenX: number;
  margenInf: number;
  anchoUtil: number;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  fontItalic: PDFFont;
  logoImg?: PDFImage;
}

interface CeldaFut {
  etiqueta: string;
  valor: string;
  peso: number;
  destacarValor?: boolean;
}

function dibujarTextoPdf(
  page: PDFPage,
  texto: string,
  opts: { x: number; y: number; size: number; font: PDFFont; color: ReturnType<typeof rgb> },
): void {
  page.drawText(sanitizarTextoWinAnsi(texto), opts);
}

function asegurarEspacioFut(ctx: CtxFut, altoNecesario: number): void {
  if (ctx.y - altoNecesario >= ctx.margenInf + 18) return;
  const nueva = ctx.pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  ctx.pages.push(nueva);
  ctx.page = nueva;
  const { nextY } = dibujarCabeceraSobriaInstitucionalPdf({
    page: nueva,
    yTop: A4_ALTO - 34,
    margenX: ctx.margenX,
    fontNormal: ctx.fontRegular,
    fontBold: ctx.fontBold,
    fontItalic: ctx.fontItalic,
    logoImg: ctx.logoImg,
    areaEmisoraNombre: 'FORMULARIO ÚNICO DE TRÁMITE (CONTINUACIÓN)',
    mostrarDireccion: false,
    lema: '',
  });
  ctx.y = nextY - 12;
}

function dibujarTituloSeccion(ctx: CtxFut, titulo: string): void {
  asegurarEspacioFut(ctx, 28);
  ctx.y -= 10.5;
  dibujarTextoPdf(ctx.page, titulo.toUpperCase(), {
    x: ctx.margenX,
    y: ctx.y,
    size: 7.7,
    font: ctx.fontBold,
    color: COLOR_NAVY,
  });
  ctx.y -= 3.5;
  ctx.page.drawLine({
    start: { x: ctx.margenX, y: ctx.y },
    end: { x: ctx.margenX + ctx.anchoUtil, y: ctx.y },
    thickness: 0.55,
    color: COLOR_BORDE_SUAVE,
  });
  ctx.page.drawLine({
    start: { x: ctx.margenX, y: ctx.y },
    end: { x: ctx.margenX + 28, y: ctx.y },
    thickness: 1.4,
    color: COLOR_ACENTO_AZUL,
  });
  ctx.y -= 6.5;
}

function dibujarFilaCeldas(ctx: CtxFut, celdas: CeldaFut[], minAlto = 24): void {
  const pesoTotal = celdas.reduce((acc, c) => acc + c.peso, 0) || 1;
  const calculadas = celdas.map((celda) => {
    const ancho = (ctx.anchoUtil * celda.peso) / pesoTotal;
    const fontVal = celda.destacarValor ? ctx.fontBold : ctx.fontRegular;
    const lineas = envolverLineasPdf(celda.valor || '-', fontVal, 7.9, ancho - 12);
    const altoContenido = 11.5 + Math.max(1, lineas.length) * 10 + 4.0;
    return { ...celda, ancho, fontVal, lineas, altoContenido };
  });

  const altoFila = Math.max(minAlto, ...calculadas.map((c) => c.altoContenido));
  asegurarEspacioFut(ctx, altoFila + 4);

  const yBottom = ctx.y - altoFila;
  let xActual = ctx.margenX;

  for (const celda of calculadas) {
    ctx.page.drawRectangle({
      x: xActual,
      y: yBottom,
      width: celda.ancho,
      height: altoFila,
      color: COLOR_BLANCO,
      borderColor: COLOR_BORDE_SUAVE,
      borderWidth: 0.5,
    });
    dibujarTextoPdf(ctx.page, celda.etiqueta.toUpperCase(), {
      x: xActual + 6,
      y: ctx.y - 8.5,
      size: 5.7,
      font: ctx.fontBold,
      color: COLOR_GRIS_MEDIO,
    });

    let yLinea = ctx.y - 18.0;
    for (const linea of celda.lineas) {
      dibujarTextoPdf(ctx.page, linea, {
        x: xActual + 6,
        y: yLinea,
        size: 7.9,
        font: celda.fontVal,
        color: COLOR_NEGRO,
      });
      yLinea -= 10;
    }

    xActual += celda.ancho;
  }

  ctx.y = yBottom - 3.5;
}

function formatearFechaHoraLimaFut(valor?: Date | string | null): string {
  if (!valor) return '';
  const fecha = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(fecha.getTime())) return '';
  return fecha.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function dibujarFranjaEstadoPagoSelloFut(opts: {
  page: PDFPage;
  x: number;
  y: number;
  width: number;
  height: number;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  estadoPago: EstadoPagoFut;
  montoPago?: number | null;
  codigoRecibo?: string | null;
  fechaPago?: Date | string | null;
}): void {
  const { page, x, y, width, height, fontRegular, fontBold, estadoPago, montoPago, codigoRecibo, fechaPago } = opts;

  if (estadoPago === 'PAGADO') {
    page.drawRectangle({
      x,
      y,
      width,
      height,
      color: COLOR_PAGO_OK_FONDO,
    });
    page.drawRectangle({
      x: x - 3.5,
      y: y - 0.6,
      width: 3.5,
      height: height + 0.6,
      color: COLOR_PAGO_OK_BORDE,
    });
    page.drawLine({
      start: { x, y: y + height },
      end: { x: x + width, y: y + height },
      thickness: 0.5,
      color: COLOR_BORDE_SUAVE,
    });
    const maxW = width - 14;
    dibujarTextoPdf(page, ajustarTextoAlAncho('PAGO VERIFICADO · TESORERÍA', fontBold, 6.1, maxW), {
      x: x + 6.5,
      y: y + 11.4,
      size: 6.1,
      font: fontBold,
      color: COLOR_PAGO_OK_TEXTO,
    });
    const montoTxt = typeof montoPago === 'number' && montoPago > 0 ? ` · S/ ${montoPago.toFixed(2)}` : '';
    const fechaTxt = formatearFechaHoraLimaFut(fechaPago);
    const detalle = `Boleta ${codigoRecibo || '-'}${montoTxt}${fechaTxt ? ` · ${fechaTxt}` : ''}`;
    dibujarTextoPdf(page, ajustarTextoAlAncho(detalle, fontRegular, 5.7, maxW), {
      x: x + 6.5,
      y: y + 3.8,
      size: 5.7,
      font: fontRegular,
      color: COLOR_VERDE_SOBRIO,
    });
    return;
  }

  if (estadoPago === 'PENDIENTE') {
    page.drawRectangle({
      x,
      y,
      width,
      height,
      color: COLOR_PAGO_PEND_FONDO,
    });
    page.drawRectangle({
      x: x - 3.5,
      y: y - 0.6,
      width: 3.5,
      height: height + 0.6,
      color: COLOR_PAGO_PEND_BARRA,
    });
    page.drawLine({
      start: { x, y: y + height },
      end: { x: x + width, y: y + height },
      thickness: 0.5,
      color: COLOR_BORDE_SUAVE,
    });
    const montoTxt = typeof montoPago === 'number' && montoPago > 0 ? ` · S/ ${montoPago.toFixed(2)}` : '';
    dibujarTextoPdf(
      page,
      ajustarTextoAlAncho(`Pago pendiente en Tesorería${montoTxt}`, fontBold, 6.1, width - 14),
      {
        x: x + 6.5,
        y: y + 7.2,
        size: 6.1,
        font: fontBold,
        color: COLOR_PAGO_PEND_TEXTO,
      },
    );
    return;
  }

  page.drawRectangle({
    x,
    y,
    width,
    height,
    color: COLOR_GRATIS_FONDO,
  });
  page.drawRectangle({
    x: x - 3.5,
    y: y - 0.6,
    width: 3.5,
    height: height + 0.6,
    color: COLOR_ACENTO_AZUL,
  });
  page.drawLine({
    start: { x, y: y + height },
    end: { x: x + width, y: y + height },
    thickness: 0.5,
    color: COLOR_BORDE_SUAVE,
  });
  dibujarTextoPdf(
    page,
    ajustarTextoAlAncho('Trámite gratuito · Sin derecho de pago', fontBold, 6.1, width - 14),
    {
      x: x + 6.5,
      y: y + 7.2,
      size: 6.1,
      font: fontBold,
      color: COLOR_GRIS_OSCURO,
    },
  );
}

/**
 * Genera el Formulario Único de Trámite (FUT) oficial del expediente en servidor
 * con Sello Digital de Cargo de Mesa de Partes y estado de pago integrado.
 */
export async function generarFutOficialPdf(datos: DatosFutBackend): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Formulario Único de Trámite (FUT) - ${sanitizarTextoWinAnsi(datos.cut)}`);
  pdfDoc.setAuthor('Instituto de Educación Superior Tecnológico Público "Suiza"');
  pdfDoc.setProducer('SIGD 2026 - Mesa de Partes Digital IESTP Suiza');

  const page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  const [fontRegular, fontBold, fontItalic] = await Promise.all([
    pdfDoc.embedFont(StandardFonts.Helvetica),
    pdfDoc.embedFont(StandardFonts.HelveticaBold),
    pdfDoc.embedFont(StandardFonts.HelveticaOblique),
  ]);

  let logoImg: PDFImage | undefined;
  const logoBytes = cargarLogoInstitucionalPng();
  if (logoBytes) {
    logoImg = await pdfDoc.embedPng(logoBytes).catch(() => undefined);
  }

  let qrImg: PDFImage | undefined;
  if (datos.urlConsulta) {
    const qrBuffer = await QRCode.toBuffer(datos.urlConsulta, { width: 150, margin: 1 }).catch(() => undefined);
    if (qrBuffer) {
      qrImg = await pdfDoc.embedPng(qrBuffer).catch(() => undefined);
    }
  }

  const margenX = 44;
  const margenInf = 40;
  const anchoUtil = A4_ANCHO - margenX * 2;

  const { nextY } = dibujarCabeceraSobriaInstitucionalPdf({
    page,
    yTop: A4_ALTO - 34,
    margenX,
    fontNormal: fontRegular,
    fontBold,
    fontItalic,
    logoImg,
    areaEmisoraNombre: datos.unidadReceptora || 'MESA DE PARTES Y TRÁMITE DOCUMENTARIO',
    mostrarDireccion: true,
  });

  const ctx: CtxFut = {
    pdfDoc,
    pages: [page],
    page,
    y: nextY - 8,
    margenX,
    margenInf,
    anchoUtil,
    fontRegular,
    fontBold,
    fontItalic,
    logoImg,
  };

  const fechaHoraStr = datos.fechaRecepcion.toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const fechaLargaStr = datos.fechaRecepcion.toLocaleDateString('es-PE', {
    timeZone: 'America/Lima',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  // Título izquierdo + Tarjeta moderna minimalista de Cargo Digital a la derecha
  const mesaW = 248;
  const boxH = 82;
  const boxX = ctx.margenX + ctx.anchoUtil - mesaW;
  const yBottomBox = ctx.y - boxH;
  const tituloMaxW = boxX - ctx.margenX - 12;

  dibujarTextoPdf(ctx.page, 'FORMULARIO ÚNICO DE TRÁMITE (FUT)', {
    x: ctx.margenX,
    y: ctx.y - 16,
    size: 11.4,
    font: ctx.fontBold,
    color: COLOR_NAVY,
  });
  dibujarTextoPdf(ctx.page, 'Solicitud Formal · Educación Superior Tecnológica Pública', {
    x: ctx.margenX,
    y: ctx.y - 30,
    size: 7.7,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  const lineasBaseLegal = envolverLineasPdf(
    datos.codigoProcedimiento
      ? `Distribución Gratuita · Cód. TUPA: ${datos.codigoProcedimiento} · TUO Ley N.° 27444`
      : 'Distribución Gratuita · Base Legal: TUO de la Ley N.° 27444 (LPAG)',
    ctx.fontBold,
    6.8,
    tituloMaxW,
  );
  let yLegal = ctx.y - 44;
  for (const l of lineasBaseLegal.slice(0, 2)) {
    dibujarTextoPdf(ctx.page, l, {
      x: ctx.margenX,
      y: yLegal,
      size: 6.8,
      font: ctx.fontBold,
      color: COLOR_GRIS_MEDIO,
    });
    yLegal -= 9.5;
  }
  dibujarTextoPdf(ctx.page, 'Canal: Mesa de Partes Digital (SIGD)', {
    x: ctx.margenX,
    y: Math.max(yBottomBox + 6, yLegal),
    size: 6.8,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  // Tarjeta minimalista de Cargo Digital
  ctx.page.drawRectangle({
    x: boxX,
    y: yBottomBox,
    width: mesaW,
    height: boxH,
    color: COLOR_SUPERFICIE_SUAVE,
    borderColor: COLOR_BORDE_SOBRIO,
    borderWidth: 0.6,
  });
  // Barra vertical acento en la zona superior de la tarjeta
  const payH = 20;
  ctx.page.drawRectangle({
    x: boxX,
    y: yBottomBox + payH,
    width: 3.5,
    height: boxH - payH,
    color: COLOR_ACENTO_AZUL,
  });

  const qrBoxSize = 48;
  const qrX = boxX + mesaW - qrBoxSize - 6;
  const qrY = yBottomBox + payH + (boxH - payH - qrBoxSize) / 2;
  const infoX = boxX + 10.5;
  const infoMaxW = (qrImg ? qrX - infoX - 7 : boxX + mesaW - infoX - 8);

  dibujarTextoPdf(ctx.page, 'CARGO DIGITAL · MESA DE PARTES', {
    x: infoX,
    y: ctx.y - 11.5,
    size: 5.5,
    font: ctx.fontBold,
    color: COLOR_GRIS_MEDIO,
  });
  dibujarTextoPdf(ctx.page, ajustarTextoAlAncho(datos.cut, ctx.fontBold, 10.0, infoMaxW), {
    x: infoX,
    y: ctx.y - 23.5,
    size: 10.0,
    font: ctx.fontBold,
    color: COLOR_NAVY,
  });

  const cargoLinea = `Cargo: ${datos.codigoOrdenCargo || 'Mesa Digital'} · Folio 0001`;
  dibujarTextoPdf(ctx.page, ajustarTextoAlAncho(cargoLinea, ctx.fontRegular, 6.4, infoMaxW), {
    x: infoX,
    y: ctx.y - 34.5,
    size: 6.4,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoPdf(ctx.page, ajustarTextoAlAncho(`Fecha: ${fechaHoraStr}`, ctx.fontRegular, 6.4, infoMaxW), {
    x: infoX,
    y: ctx.y - 44.0,
    size: 6.4,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  const areaEtiqueta = datos.areaResponsable || datos.unidadReceptora || 'Mesa de Partes';
  dibujarTextoPdf(ctx.page, ajustarTextoAlAncho(`Área: ${areaEtiqueta}`, ctx.fontRegular, 6.2, infoMaxW), {
    x: infoX,
    y: ctx.y - 53.5,
    size: 6.2,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  if (qrImg) {
    ctx.page.drawRectangle({
      x: qrX,
      y: qrY,
      width: qrBoxSize,
      height: qrBoxSize,
      color: COLOR_BLANCO,
      borderColor: COLOR_BORDE_SUAVE,
      borderWidth: 0.45,
    });
    ctx.page.drawImage(qrImg, {
      x: qrX + 2.5,
      y: qrY + 2.5,
      width: qrBoxSize - 5,
      height: qrBoxSize - 5,
    });
  }

  // Franja inferior reservada para estado de pago / Sello Digital de Tesorería
  const payX = boxX + 3.5;
  const payY = yBottomBox + 0.6;
  const payW = mesaW - 4.1;
  const estadoPago: EstadoPagoFut =
    datos.estadoPago ??
    (datos.codigoReciboPago
      ? 'PAGADO'
      : datos.montoPago && datos.montoPago > 0
        ? 'PENDIENTE'
        : 'GRATUITO');

  dibujarFranjaEstadoPagoSelloFut({
    page: ctx.page,
    x: payX,
    y: payY,
    width: payW,
    height: payH,
    fontRegular: ctx.fontRegular,
    fontBold: ctx.fontBold,
    estadoPago,
    montoPago: datos.montoPago,
    codigoRecibo: datos.codigoReciboPago,
    fechaPago: datos.fechaPago,
  });

  pdfDoc.setKeywords([
    `${PREFIJO_META_PAGO_FUT}${payX.toFixed(2)},${payY.toFixed(2)},${payW.toFixed(2)},${payH.toFixed(2)}`,
  ]);

  ctx.y = yBottomBox - 6;

  // I. Resumen del pedido
  dibujarTituloSeccion(ctx, 'I. RESUMEN DEL PEDIDO (SUMILLA)');
  const textoSumilla = datos.codigoProcedimiento
    ? `${datos.procedimientoDenominacion} (TUPA Cód. ${datos.codigoProcedimiento})`
    : datos.procedimientoDenominacion;
  dibujarFilaCeldas(ctx, [
    {
      etiqueta: 'Procedimiento o trámite solicitado',
      valor: textoSumilla || datos.asunto,
      peso: 1,
      destacarValor: true,
    },
  ]);

  // II. Autoridad o dependencia a quien se dirige y responsable asignado
  dibujarTituloSeccion(ctx, 'II. AUTORIDAD O DEPENDENCIA A QUIEN SE DIRIGE');
  const valorDependencia = datos.areaResponsable
    ? datos.responsableTramite
      ? `${datos.areaResponsable} — ${datos.responsableTramite}`
      : datos.areaResponsable
    : datos.unidadReceptora || 'Mesa de Partes y Secretaría Académica';
  dibujarFilaCeldas(ctx, [
    {
      etiqueta: 'Autoridad competente',
      valor: 'DIRECCIÓN GENERAL DEL IESTP "SUIZA" DE PUCALLPA',
      peso: 0.48,
      destacarValor: true,
    },
    {
      etiqueta: 'Unidad responsable y encargado del trámite',
      valor: valorDependencia,
      peso: 0.52,
    },
  ]);

  // III. Datos del solicitante
  dibujarTituloSeccion(ctx, 'III. DATOS DEL SOLICITANTE');
  if (datos.tipoPersona === 'JURIDICA') {
    dibujarFilaCeldas(ctx, [
      {
        etiqueta: 'Razón social / Entidad',
        valor: datos.razonSocial || datos.nombreCompleto,
        peso: 0.72,
        destacarValor: true,
      },
      {
        etiqueta: `Documento (${datos.tipoDocumento})`,
        valor: datos.numeroDocumento,
        peso: 0.28,
        destacarValor: true,
      },
    ]);
    dibujarFilaCeldas(ctx, [
      {
        etiqueta: 'Representante legal',
        valor: datos.representanteLegal || 'No especificado',
        peso: 0.54,
      },
      { etiqueta: 'DNI representante', valor: datos.dniRepresentante || '-', peso: 0.24 },
      { etiqueta: 'Condición', valor: 'Persona Jurídica', peso: 0.22 },
    ]);
  } else {
    const tieneNombres = Boolean(datos.apellidoPaterno || datos.apellidoMaterno || datos.nombres);
    if (tieneNombres) {
      dibujarFilaCeldas(ctx, [
        { etiqueta: 'Apellido paterno', valor: datos.apellidoPaterno || '-', peso: 0.32, destacarValor: true },
        { etiqueta: 'Apellido materno', valor: datos.apellidoMaterno || '-', peso: 0.32, destacarValor: true },
        { etiqueta: 'Nombres', valor: datos.nombres || '-', peso: 0.36, destacarValor: true },
      ]);
    } else {
      dibujarFilaCeldas(ctx, [
        {
          etiqueta: 'Apellidos y nombres del solicitante',
          valor: datos.nombreCompleto,
          peso: 1,
          destacarValor: true,
        },
      ]);
    }
    dibujarFilaCeldas(ctx, [
      {
        etiqueta: 'Tipo y N.° documento',
        valor: `${datos.tipoDocumento}: ${datos.numeroDocumento}`,
        peso: 0.34,
        destacarValor: true,
      },
      {
        etiqueta: 'Programa de estudios / Carrera profesional',
        valor: datos.programaEstudios || 'Trámite institucional general',
        peso: 0.66,
      },
    ]);
  }

  // IV. Domicilio y contacto
  dibujarTituloSeccion(ctx, 'IV. DOMICILIO Y CONTACTO');
  dibujarFilaCeldas(ctx, [
    { etiqueta: 'Dirección domiciliaria', valor: datos.direccion || 'No especificada', peso: 1 },
  ]);
  dibujarFilaCeldas(ctx, [
    { etiqueta: 'Teléfono / Celular', valor: datos.celular || '-', peso: 0.32 },
    { etiqueta: 'Correo electrónico', valor: datos.correo || '-', peso: 0.68, destacarValor: true },
  ]);

  const entregaLabel = datos.modalidadEntrega || 'Notificación electrónica / Casilla SIGD';
  asegurarEspacioFut(ctx, 18);
  ctx.y -= 4;
  dibujarTextoPdf(
    ctx.page,
    `[X] Autorizo la notificación electrónica al correo consignado · Entrega de resultado: ${entregaLabel}`,
    {
      x: ctx.margenX,
      y: ctx.y,
      size: 7.4,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    },
  );
  ctx.y -= 13;

  // V. Fundamentación del pedido
  dibujarTituloSeccion(ctx, 'V. FUNDAMENTACIÓN DEL PEDIDO');
  const lineasFund = envolverLineasPdf(datos.asunto || '-', ctx.fontRegular, 8.1, ctx.anchoUtil - 14);
  const altoFund = Math.max(42, lineasFund.length * 10.5 + 12);
  asegurarEspacioFut(ctx, altoFund + 4);
  const yFundBottom = ctx.y - altoFund;
  ctx.page.drawRectangle({
    x: ctx.margenX,
    y: yFundBottom,
    width: ctx.anchoUtil,
    height: altoFund,
    borderColor: COLOR_BORDE_SUAVE,
    borderWidth: 0.6,
  });
  let yf = ctx.y - 12;
  for (const lf of lineasFund) {
    dibujarTextoPdf(ctx.page, lf, {
      x: ctx.margenX + 7,
      y: yf,
      size: 8.1,
      font: ctx.fontRegular,
      color: COLOR_NEGRO,
    });
    yf -= 10.5;
  }
  ctx.y = yFundBottom - 8;

  // VI. Documentos que se adjuntan
  dibujarTituloSeccion(ctx, 'VI. DOCUMENTOS QUE SE ADJUNTAN (ANEXOS)');
  const listaAnexos =
    datos.anexos && datos.anexos.length > 0
      ? datos.anexos.map((item, idx) => {
          const rangoFolio =
            item.folioInicio !== undefined && item.folioFin !== undefined
              ? item.folioInicio === item.folioFin
                ? `Folio ${item.folioInicio}`
                : `Folios ${item.folioInicio}-${item.folioFin}`
              : item.folios
                ? `${item.folios} ${item.folios === 1 ? 'folio' : 'folios'}`
                : '';
          return `${idx + 1}. ${item.descripcion}${rangoFolio ? ` (${rangoFolio})` : ''}`;
        })
      : ['1. Sin documentos anexos adicionales (solicitud presentada mediante formulario oficial).'];

  const lineasAnexos: string[] = [];
  for (const item of listaAnexos) {
    lineasAnexos.push(...envolverLineasPdf(item, ctx.fontRegular, 7.8, ctx.anchoUtil - 14));
  }
  const altoAnexos = Math.max(24, lineasAnexos.length * 10 + 10);
  asegurarEspacioFut(ctx, altoAnexos + 4);
  const yAnexosBottom = ctx.y - altoAnexos;
  ctx.page.drawRectangle({
    x: ctx.margenX,
    y: yAnexosBottom,
    width: ctx.anchoUtil,
    height: altoAnexos,
    borderColor: COLOR_BORDE_SUAVE,
    borderWidth: 0.55,
  });
  let ya = ctx.y - 11;
  for (const la of lineasAnexos) {
    dibujarTextoPdf(ctx.page, la, {
      x: ctx.margenX + 7,
      y: ya,
      size: 7.8,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    ya -= 10;
  }
  ctx.y = yAnexosBottom - 8;

  // VII. Declaración jurada, lugar, fecha y acreditación electrónica
  dibujarTituloSeccion(ctx, 'VII. DECLARACIÓN JURADA, LUGAR, FECHA Y ACREDITACIÓN ELECTRÓNICA');
  asegurarEspacioFut(ctx, 130);

  ctx.y -= 3;
  const decl =
    'Declaro bajo juramento que los datos consignados y la documentación presentada en el presente Formulario Único de Trámite son veraces y auténticos, sujetándome a las acciones previstas en el TUO de la Ley N.° 27444.';
  for (const linea of envolverLineasPdf(decl, ctx.fontRegular, 7.3, ctx.anchoUtil)) {
    dibujarTextoPdf(ctx.page, linea, {
      x: ctx.margenX,
      y: ctx.y,
      size: 7.3,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    ctx.y -= 9.5;
  }

  ctx.y -= 2;
  dibujarTextoPdf(ctx.page, `Lugar y fecha: Pucallpa, ${fechaLargaStr}`, {
    x: ctx.margenX,
    y: ctx.y,
    size: 7.9,
    font: ctx.fontBold,
    color: COLOR_NAVY,
  });
  ctx.y -= 8;

  const colIzqW = Math.round(ctx.anchoUtil * 0.5);
  const colDerW = ctx.anchoUtil - colIzqW;
  const colDerX = ctx.margenX + colIzqW;
  const responsableTexto = datos.responsableTramite || datos.areaResponsable || 'Mesa de Partes';

  const lineasTitular = envolverLineasPdf(
    `Titular: ${datos.nombreCompleto.toUpperCase()}`,
    ctx.fontBold,
    7.0,
    colIzqW - 16,
  );
  const lineasResp = envolverLineasPdf(
    `Responsable: ${responsableTexto}`,
    ctx.fontRegular,
    6.8,
    colDerW - 16,
  );

  const altoIzq = 14 + lineasTitular.length * 9.5 + 32;
  const altoDer = 14 + 19.5 + lineasResp.length * 9.5 + 14;
  const blockH = Math.max(66, altoIzq, altoDer);
  const blockY = ctx.y - blockH;

  ctx.page.drawRectangle({
    x: ctx.margenX,
    y: blockY,
    width: ctx.anchoUtil,
    height: blockH,
    color: COLOR_SUPERFICIE_SUAVE,
    borderColor: COLOR_BORDE_SOBRIO,
    borderWidth: 0.6,
  });
  ctx.page.drawLine({
    start: { x: colDerX, y: blockY },
    end: { x: colDerX, y: blockY + blockH },
    thickness: 0.5,
    color: COLOR_BORDE_SUAVE,
  });

  // Columna izquierda: Acreditación del solicitante
  let yIzq = blockY + blockH - 12;
  dibujarTextoPdf(ctx.page, 'ACREDITACIÓN ELECTRÓNICA DEL SOLICITANTE', {
    x: ctx.margenX + 8,
    y: yIzq,
    size: 6.7,
    font: ctx.fontBold,
    color: COLOR_NAVY,
  });
  yIzq -= 11;
  for (const lt of lineasTitular) {
    dibujarTextoPdf(ctx.page, lt, {
      x: ctx.margenX + 8,
      y: yIzq,
      size: 7.0,
      font: ctx.fontBold,
      color: COLOR_NEGRO,
    });
    yIzq -= 9.5;
  }
  dibujarTextoPdf(ctx.page, `Identidad: ${datos.tipoDocumento} ${datos.numeroDocumento}`, {
    x: ctx.margenX + 8,
    y: yIzq,
    size: 6.8,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  yIzq -= 10;
  dibujarTextoPdf(ctx.page, 'Aceptado con Declaración Jurada Electrónica', {
    x: ctx.margenX + 8,
    y: yIzq,
    size: 6.9,
    font: ctx.fontBold,
    color: COLOR_VERDE_SOBRIO,
  });
  dibujarTextoPdf(ctx.page, `Canal: Mesa de Partes Digital · ${fechaHoraStr}`, {
    x: ctx.margenX + 8,
    y: blockY + 6.5,
    size: 6.3,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  // Columna derecha: Constancia de recepción SIGD
  let yDer = blockY + blockH - 12;
  dibujarTextoPdf(ctx.page, 'CONSTANCIA DE RECEPCIÓN SIGD', {
    x: colDerX + 8,
    y: yDer,
    size: 6.7,
    font: ctx.fontBold,
    color: COLOR_NAVY,
  });
  yDer -= 11;
  dibujarTextoPdf(ctx.page, `Expediente / CUT: ${datos.cut}`, {
    x: colDerX + 8,
    y: yDer,
    size: 7.1,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  yDer -= 9.5;
  dibujarTextoPdf(
    ctx.page,
    ajustarTextoAlAncho(`Orden de Cargo: ${datos.codigoOrdenCargo || '-'}`, ctx.fontRegular, 6.8, colDerW - 16),
    {
      x: colDerX + 8,
      y: yDer,
      size: 6.8,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    },
  );
  yDer -= 9.5;
  for (const lr of lineasResp) {
    dibujarTextoPdf(ctx.page, lr, {
      x: colDerX + 8,
      y: yDer,
      size: 6.8,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    yDer -= 9.5;
  }
  dibujarTextoPdf(ctx.page, 'IESTP "Suiza" · RUC 20496155601 · Folio 0001', {
    x: colDerX + 8,
    y: blockY + 6.5,
    size: 6.3,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  const totalPaginas = ctx.pages.length;
  ctx.pages.forEach((p, idx) => {
    dibujarPieSobrioInstitucionalPdf({
      page: p,
      margenX,
      margenInf,
      fontNormal: fontRegular,
      fontBold,
      textoIzquierda: `IESTP "Suiza" de Pucallpa · R.U.C. 20496155601 · FUT ${datos.cut}`,
      paginaActual: idx + 1,
      totalPaginas,
    });
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

/**
 * Estampa el sello digital oficial de pago verificado por Tesorería sobre un FUT
 * generado previamente en el sistema, reutilizando la franja inferior del Sello de Cargo.
 */
export async function estamparSelloPagoVerificadoEnFutPdf(
  futPdfBuffer: Buffer,
  datos: DatosSelloPagoVerificadoFut,
): Promise<Buffer> {
  const pdfDoc = await PDFDocument.load(futPdfBuffer);
  const pages = pdfDoc.getPages();
  if (pages.length === 0) {
    return Buffer.from(await pdfDoc.save());
  }

  const page = pages[0];
  const [fontRegular, fontBold] = await Promise.all([
    pdfDoc.embedFont(StandardFonts.Helvetica),
    pdfDoc.embedFont(StandardFonts.HelveticaBold),
  ]);

  let payX = 311.78;
  let payY = 674.0;
  let payW = 237.0;
  let payH = 18.0;

  const keywordsRaw = pdfDoc.getKeywords() ?? '';
  const idx = keywordsRaw.indexOf(PREFIJO_META_PAGO_FUT);
  if (idx >= 0) {
    const coordsStr = keywordsRaw
      .slice(idx + PREFIJO_META_PAGO_FUT.length)
      .split(/\s+/)[0];
    const partes = coordsStr.split(',').map((n) => Number(n));
    if (partes.length === 4 && partes.every((n) => Number.isFinite(n) && n > 0)) {
      [payX, payY, payW, payH] = partes;
    }
  }

  dibujarFranjaEstadoPagoSelloFut({
    page,
    x: payX,
    y: payY,
    width: payW,
    height: payH,
    fontRegular,
    fontBold,
    estadoPago: 'PAGADO',
    montoPago: datos.monto,
    codigoRecibo: datos.codigoRecibo,
    fechaPago: datos.fechaPago,
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
