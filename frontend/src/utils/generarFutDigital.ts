import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import {
  A4_ALTO,
  A4_ANCHO,
  COLOR_BORDE_SOBRIO,
  COLOR_BORDE_SUAVE,
  COLOR_GRIS_MEDIO,
  COLOR_GRIS_OSCURO,
  COLOR_NEGRO,
  COLOR_VERDE_SOBRIO,
  crearFuentesBasePdf,
  dibujarCabeceraSobriaSuizaPdf,
  dibujarPieSobrioSuizaPdf,
  dibujarTextoCentrado,
  dibujarTextoSeguro,
  embeberLogoSuizaPdf,
  envolverLineasPdf,
  formatearFechaHoraPe,
  formatearFechaLargaPe,
  obtenerLogoSuizaPngBytes,
  sanitizarWinAnsi,
  serializarPdfConHash,
} from './suizaPdfLayout.helper';

export { obtenerLogoSuizaPngBytes };

export interface AnexoFutDigital {
  descripcion: string;
  folios?: number;
  folioInicio?: number;
  folioFin?: number;
}

export interface DatosFutDigital {
  tipoPersona: 'NATURAL' | 'JURIDICA';
  tipoDocumento: string;
  numeroDocumento: string;
  nombreCompleto: string;
  apellidoPaterno?: string;
  apellidoMaterno?: string;
  nombres?: string;
  fechaNacimiento?: string;
  razonSocial?: string;
  representanteLegal?: string;
  dniRepresentante?: string;
  correo: string;
  celular: string;
  direccion: string;
  departamento?: string;
  provincia?: string;
  distrito?: string;
  procedimientoDenominacion: string;
  asunto: string;
  fundamentacion?: string;
  codigoProcedimiento?: string;
  cantidadAnexosDocumentales?: number;
  anexos?: AnexoFutDigital[];
  cut?: string;
  codigoOrdenCargo?: string;
  unidadReceptora?: string;
  autoridadDirigida?: string;
  modalidadEntrega?: string;
  programaEstudios?: string;
  ciclo?: string;
  turno?: string;
  codigoMatricula?: string;
  condicionSolicitante?: 'ESTUDIANTE' | 'EGRESADO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'EXTERNO';
  autorizoNotificacionElectronica?: boolean;
  modoCanal?: 'VIRTUAL' | 'PRESENCIAL';
  fechaRecepcionIso?: string;
  estadoPago?: 'PENDIENTE' | 'PAGADO' | 'GRATUITO';
  montoPago?: number | null;
  areaResponsable?: string | null;
}

interface CtxFutPdf {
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

interface CeldaTablaFut {
  etiqueta: string;
  valor: string;
  peso: number;
  destacarValor?: boolean;
}

function asegurarEspacioFut(ctx: CtxFutPdf, altoNecesario: number): void {
  if (ctx.y - altoNecesario >= ctx.margenInf + 18) return;
  const nueva = ctx.pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  ctx.pages.push(nueva);
  ctx.page = nueva;
  const { nextY } = dibujarCabeceraSobriaSuizaPdf({
    page: nueva,
    yTop: A4_ALTO - 34,
    margenX: ctx.margenX,
    fontNormal: ctx.fontRegular,
    fontBold: ctx.fontBold,
    fontItalic: ctx.fontItalic,
    logoImg: ctx.logoImg,
    dependenciaNombre: 'FORMULARIO ÚNICO DE TRÁMITE (CONTINUACIÓN)',
    mostrarDireccion: false,
    lema: null,
  });
  ctx.y = nextY - 14;
}

function dibujarTituloSeccion(ctx: CtxFutPdf, titulo: string): void {
  asegurarEspacioFut(ctx, 28);
  ctx.y -= 3;
  dibujarTextoSeguro(ctx.page, titulo.toUpperCase(), {
    x: ctx.margenX,
    y: ctx.y,
    size: 8.2,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  ctx.y -= 3.5;
  ctx.page.drawLine({
    start: { x: ctx.margenX, y: ctx.y },
    end: { x: ctx.margenX + ctx.anchoUtil, y: ctx.y },
    thickness: 0.85,
    color: COLOR_NEGRO,
  });
  ctx.y -= 7;
}

function dibujarFilaCeldas(ctx: CtxFutPdf, celdas: CeldaTablaFut[], minAlto = 24): void {
  const pesoTotal = celdas.reduce((acc, c) => acc + c.peso, 0) || 1;
  const calculadas = celdas.map((celda) => {
    const ancho = (ctx.anchoUtil * celda.peso) / pesoTotal;
    const fontVal = celda.destacarValor ? ctx.fontBold : ctx.fontRegular;
    const lineas = envolverLineasPdf(celda.valor || '-', fontVal, 8.1, ancho - 10);
    const altoContenido = 11 + Math.max(1, lineas.length) * 10 + 4;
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
      borderColor: COLOR_BORDE_SUAVE,
      borderWidth: 0.55,
    });
    dibujarTextoSeguro(ctx.page, celda.etiqueta.toUpperCase(), {
      x: xActual + 5,
      y: ctx.y - 8.5,
      size: 6.1,
      font: ctx.fontBold,
      color: COLOR_GRIS_MEDIO,
    });

    let yLinea = ctx.y - 18;
    for (const linea of celda.lineas) {
      dibujarTextoSeguro(ctx.page, linea, {
        x: xActual + 5,
        y: yLinea,
        size: 8.1,
        font: celda.fontVal,
        color: COLOR_NEGRO,
      });
      yLinea -= 10;
    }

    xActual += celda.ancho;
  }

  ctx.y = yBottom - 4;
}

function dibujarCabeceraTituloYRecepcion(
  ctx: CtxFutPdf,
  datos: DatosFutDigital,
  fechaHoraStr: string,
): void {
  const esPresencial = datos.modoCanal === 'PRESENCIAL';
  const mesaW = esPresencial ? 196 : 230;
  const boxH = esPresencial ? 52 : 68;
  const yBottom = ctx.y - boxH;
  const titleW = ctx.anchoUtil - mesaW - 12;

  dibujarTextoSeguro(ctx.page, 'FORMULARIO ÚNICO DE TRÁMITE (FUT)', {
    x: ctx.margenX,
    y: ctx.y - 14,
    size: esPresencial ? 13.0 : 11.6,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoSeguro(ctx.page, 'Solicitud Formal · Educación Superior Tecnológica Pública', {
    x: ctx.margenX,
    y: ctx.y - 26.5,
    size: 7.7,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  const baseLegal = datos.codigoProcedimiento
    ? `Distribución Gratuita · Cód. TUPA: ${datos.codigoProcedimiento} · TUO Ley N.° 27444`
    : 'Distribución Gratuita · Base Legal: TUO de la Ley N.° 27444 (LPAG)';
  const lineasLegal = envolverLineasPdf(baseLegal, ctx.fontBold, 6.8, titleW);
  let yLegal = ctx.y - 39.5;
  for (const linea of lineasLegal.slice(0, 2)) {
    dibujarTextoSeguro(ctx.page, linea, {
      x: ctx.margenX,
      y: yLegal,
      size: 6.8,
      font: ctx.fontBold,
      color: COLOR_GRIS_MEDIO,
    });
    yLegal -= 9.5;
  }
  dibujarTextoSeguro(ctx.page, `Canal: ${esPresencial ? 'Ventanilla Presencial' : 'Mesa de Partes Digital (SIGD)'}`, {
    x: ctx.margenX,
    y: Math.max(yBottom + 5, yLegal),
    size: 6.8,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  const boxX = ctx.margenX + ctx.anchoUtil - mesaW;
  if (esPresencial) {
    ctx.page.drawRectangle({
      x: boxX,
      y: yBottom,
      width: mesaW,
      height: boxH,
      borderColor: COLOR_BORDE_SOBRIO,
      borderWidth: 0.75,
    });
    ctx.page.drawLine({
      start: { x: boxX, y: ctx.y - 13 },
      end: { x: boxX + mesaW, y: ctx.y - 13 },
      thickness: 0.55,
      color: COLOR_BORDE_SOBRIO,
    });
    dibujarTextoCentrado(ctx.page, 'USO EXCLUSIVO DE MESA DE PARTES', {
      boxX,
      boxW: mesaW,
      y: ctx.y - 9.5,
      size: 6.6,
      font: ctx.fontBold,
      color: COLOR_NEGRO,
    });

    const expText = datos.cut ? datos.cut : '______________________';
    const recText = !datos.cut ? '____/____/2026   ___:___' : fechaHoraStr;
    const canalText = datos.codigoOrdenCargo ? datos.codigoOrdenCargo : 'Ventanilla Pres.';

    dibujarTextoSeguro(ctx.page, 'N.° Expediente:', {
      x: boxX + 6,
      y: ctx.y - 23.5,
      size: 6.9,
      font: ctx.fontBold,
      color: COLOR_GRIS_OSCURO,
    });
    dibujarTextoSeguro(ctx.page, expText, {
      x: boxX + 66,
      y: ctx.y - 23.5,
      size: 7.2,
      font: ctx.fontBold,
      color: COLOR_NEGRO,
    });
    dibujarTextoSeguro(ctx.page, 'Fecha / Hora:', {
      x: boxX + 6,
      y: ctx.y - 34.5,
      size: 6.9,
      font: ctx.fontBold,
      color: COLOR_GRIS_OSCURO,
    });
    dibujarTextoSeguro(ctx.page, recText.slice(0, 26), {
      x: boxX + 66,
      y: ctx.y - 34.5,
      size: 6.8,
      font: ctx.fontRegular,
      color: COLOR_NEGRO,
    });
    dibujarTextoSeguro(ctx.page, 'Orden / Folio:', {
      x: boxX + 6,
      y: ctx.y - 45.5,
      size: 6.9,
      font: ctx.fontBold,
      color: COLOR_GRIS_OSCURO,
    });
    dibujarTextoSeguro(ctx.page, `${canalText.slice(0, 18)} · F. 0001`, {
      x: boxX + 66,
      y: ctx.y - 45.5,
      size: 6.8,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
  } else {
    // Sello Digital de Cargo unificado en el FUT (Línea Sobria Digital)
    const azulSello = rgb(0.08, 0.24, 0.48);
    const fondoHeaderSello = rgb(0.93, 0.96, 0.99);
    const estadoPago = datos.estadoPago ?? (datos.montoPago && datos.montoPago > 0 ? 'PENDIENTE' : 'GRATUITO');

    ctx.page.drawRectangle({
      x: boxX,
      y: yBottom,
      width: mesaW,
      height: boxH,
      color: rgb(1, 1, 1),
      borderColor: azulSello,
      borderWidth: 1.05,
    });
    ctx.page.drawRectangle({
      x: boxX + 2.5,
      y: yBottom + 2.5,
      width: mesaW - 5,
      height: boxH - 5,
      borderColor: azulSello,
      borderWidth: 0.45,
    });
    const stripY = ctx.y - 15.5;
    ctx.page.drawRectangle({
      x: boxX + 2.5,
      y: stripY,
      width: mesaW - 5,
      height: 13,
      color: fondoHeaderSello,
    });
    ctx.page.drawLine({
      start: { x: boxX + 2.5, y: stripY },
      end: { x: boxX + mesaW - 2.5, y: stripY },
      thickness: 0.55,
      color: azulSello,
    });
    dibujarTextoCentrado(ctx.page, 'CARGO DE RECEPCIÓN · MESA DE PARTES', {
      boxX: boxX + 2.5,
      boxW: mesaW - 5,
      y: stripY + 4,
      size: 6.0,
      font: ctx.fontBold,
      color: azulSello,
    });

    dibujarTextoSeguro(ctx.page, 'CUT:', { x: boxX + 7, y: ctx.y - 24, size: 6.3, font: ctx.fontBold, color: azulSello });
    dibujarTextoSeguro(ctx.page, datos.cut || 'EXP-PENDIENTE', {
      x: boxX + 42,
      y: ctx.y - 24,
      size: 6.9,
      font: ctx.fontBold,
      color: COLOR_NEGRO,
    });
    dibujarTextoSeguro(ctx.page, 'CARGO:', { x: boxX + 7, y: ctx.y - 32.5, size: 6.2, font: ctx.fontBold, color: azulSello });
    dibujarTextoSeguro(ctx.page, `${(datos.codigoOrdenCargo || 'Mesa Digital').slice(0, 18)} · F.0001`, {
      x: boxX + 42,
      y: ctx.y - 32.5,
      size: 6.2,
      font: ctx.fontRegular,
      color: COLOR_NEGRO,
    });
    dibujarTextoSeguro(ctx.page, 'FECHA:', { x: boxX + 7, y: ctx.y - 41, size: 6.2, font: ctx.fontBold, color: azulSello });
    dibujarTextoSeguro(ctx.page, fechaHoraStr.slice(0, 24), {
      x: boxX + 42,
      y: ctx.y - 41,
      size: 6.1,
      font: ctx.fontRegular,
      color: COLOR_NEGRO,
    });
    dibujarTextoSeguro(ctx.page, 'ÁREA:', { x: boxX + 7, y: ctx.y - 49, size: 5.9, font: ctx.fontBold, color: azulSello });
    dibujarTextoSeguro(ctx.page, (datos.areaResponsable || datos.unidadReceptora || 'Mesa de Partes').slice(0, 32), {
      x: boxX + 42,
      y: ctx.y - 49,
      size: 5.9,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });

    const payY = yBottom + 2.5;
    const payH = 14.5;
    const payTexto =
      estadoPago === 'PAGADO'
        ? 'SELLO TESORERÍA: PAGO VERIFICADO'
        : estadoPago === 'PENDIENTE'
          ? `PAGO: Pendiente en Tesorería${datos.montoPago ? ` (S/ ${Number(datos.montoPago).toFixed(2)})` : ''}`
          : 'DERECHO DE TRÁMITE: Gratuito (Sin tasa)';
    ctx.page.drawRectangle({
      x: boxX + 2.5,
      y: payY,
      width: mesaW - 5,
      height: payH,
      color: estadoPago === 'PAGADO' ? rgb(0.91, 0.98, 0.94) : estadoPago === 'PENDIENTE' ? rgb(0.99, 0.97, 0.92) : rgb(0.96, 0.97, 0.98),
      borderColor: azulSello,
      borderWidth: 0.45,
    });
    dibujarTextoCentrado(ctx.page, payTexto, {
      boxX: boxX + 2.5,
      boxW: mesaW - 5,
      y: payY + 4.8,
      size: 5.8,
      font: ctx.fontBold,
      color: estadoPago === 'PAGADO' ? rgb(0.06, 0.45, 0.24) : COLOR_GRIS_OSCURO,
    });
  }

  ctx.y = yBottom - 10;
}

function construirListaAnexos(datos: DatosFutDigital): string[] {
  if (datos.anexos && datos.anexos.length > 0) {
    return datos.anexos.map((item, idx) => {
      const rangoFolio =
        item.folioInicio !== undefined && item.folioFin !== undefined
          ? item.folioInicio === item.folioFin
            ? `Folio ${item.folioInicio}`
            : `Folios ${item.folioInicio}-${item.folioFin}`
          : '';
      const detalleFolio = rangoFolio
        ? ` (${rangoFolio}${item.folios ? ` · ${item.folios} pág.` : ''})`
        : item.folios
          ? ` (${item.folios} ${item.folios === 1 ? 'folio' : 'folios'})`
          : '';
      return `${idx + 1}. ${item.descripcion}${detalleFolio}`;
    });
  }
  const cant = datos.cantidadAnexosDocumentales ?? 0;
  if (cant > 0) {
    return [`1. Se adjuntan ${cant} documento(s) sustentatorio(s) en formato PDF debidamente foliados.`];
  }
  return ['1. Sin documentos anexos adicionales (solicitud presentada mediante formulario oficial).'];
}

function dibujarSeccionCierreYFirma(
  ctx: CtxFutPdf,
  datos: DatosFutDigital,
  fechaLargaStr: string,
  fechaHoraStr: string,
): void {
  const esPresencial = datos.modoCanal === 'PRESENCIAL';
  const bloqueAlto = esPresencial ? 136 : 128;
  dibujarTituloSeccion(ctx, `VII. DECLARACIÓN JURADA, LUGAR, FECHA Y ${esPresencial ? 'FIRMA DEL SOLICITANTE' : 'ACREDITACIÓN ELECTRÓNICA'}`);
  asegurarEspacioFut(ctx, bloqueAlto);

  ctx.y -= 5;
  const declaracionTexto =
    'Declaro bajo juramento que los datos consignados y la documentación presentada en el presente Formulario Único de Trámite son veraces y auténticos, sujetándome a las acciones administrativas, civiles y penales previstas en el TUO de la Ley N.° 27444.';
  for (const linea of envolverLineasPdf(declaracionTexto, ctx.fontRegular, 7.5, ctx.anchoUtil)) {
    dibujarTextoSeguro(ctx.page, linea, {
      x: ctx.margenX,
      y: ctx.y,
      size: 7.5,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    ctx.y -= 10;
  }

  ctx.y -= 2;
  dibujarTextoSeguro(ctx.page, `Lugar y fecha: Pucallpa, ${fechaLargaStr}`, {
    x: ctx.margenX,
    y: ctx.y,
    size: 8.1,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  ctx.y -= 10;

  if (esPresencial) {
    const huellaW = 60;
    const huellaH = 64;
    const yBase = ctx.y - huellaH;
    const huellaX = ctx.margenX + ctx.anchoUtil - huellaW;
    const firmaMaxX = huellaX - 24;
    const firmaInicioX = ctx.margenX + 20;
    const firmaLineaW = Math.min(240, firmaMaxX - firmaInicioX);
    const firmaCentroX = firmaInicioX;

    ctx.page.drawLine({
      start: { x: firmaCentroX, y: yBase + 26 },
      end: { x: firmaCentroX + firmaLineaW, y: yBase + 26 },
      thickness: 0.75,
      color: COLOR_NEGRO,
    });
    dibujarTextoCentrado(ctx.page, 'Firma del solicitante', {
      boxX: firmaCentroX,
      boxW: firmaLineaW,
      y: yBase + 16,
      size: 7.8,
      font: ctx.fontBold,
      color: COLOR_NEGRO,
    });
    dibujarTextoCentrado(ctx.page, `${datos.nombreCompleto.slice(0, 42).toUpperCase()}`, {
      boxX: firmaCentroX,
      boxW: firmaLineaW,
      y: yBase + 6,
      size: 7.0,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    dibujarTextoCentrado(ctx.page, `${datos.tipoDocumento}: ${datos.numeroDocumento}`, {
      boxX: firmaCentroX,
      boxW: firmaLineaW,
      y: yBase - 3,
      size: 6.8,
      font: ctx.fontRegular,
      color: COLOR_GRIS_MEDIO,
    });

    ctx.page.drawRectangle({
      x: huellaX,
      y: yBase + 12,
      width: huellaW,
      height: huellaH - 12,
      borderColor: COLOR_BORDE_SOBRIO,
      borderWidth: 0.7,
    });
    dibujarTextoCentrado(ctx.page, 'Huella digital', {
      boxX: huellaX,
      boxW: huellaW,
      y: yBase + 2,
      size: 6.9,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });

    ctx.y = yBase - 8;
    return;
  }

  // Modo VIRTUAL: sin trazos manuscritos simulados, con acreditación electrónica explícita
  const boxH = 62;
  const boxY = ctx.y - boxH;
  const colIzqW = Math.round(ctx.anchoUtil * 0.53);
  const colDerX = ctx.margenX + colIzqW;
  const colDerW = ctx.anchoUtil - colIzqW;

  ctx.page.drawRectangle({
    x: ctx.margenX,
    y: boxY,
    width: ctx.anchoUtil,
    height: boxH,
    borderColor: COLOR_BORDE_SOBRIO,
    borderWidth: 0.7,
  });
  ctx.page.drawLine({
    start: { x: colDerX, y: boxY },
    end: { x: colDerX, y: boxY + boxH },
    thickness: 0.55,
    color: COLOR_BORDE_SUAVE,
  });

  dibujarTextoSeguro(ctx.page, 'ACREDITACIÓN ELECTRÓNICA DEL SOLICITANTE', {
    x: ctx.margenX + 8,
    y: boxY + 50,
    size: 7.2,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoSeguro(ctx.page, `Titular: ${datos.nombreCompleto.slice(0, 40).toUpperCase()}`, {
    x: ctx.margenX + 8,
    y: boxY + 39,
    size: 7.2,
    font: ctx.fontBold,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(ctx.page, `Identidad: ${datos.tipoDocumento} ${datos.numeroDocumento}`, {
    x: ctx.margenX + 8,
    y: boxY + 29,
    size: 7.0,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(ctx.page, 'Aceptado con Declaración Jurada Electrónica', {
    x: ctx.margenX + 8,
    y: boxY + 18,
    size: 7.2,
    font: ctx.fontBold,
    color: COLOR_VERDE_SOBRIO,
  });
  dibujarTextoSeguro(ctx.page, `Canal: Mesa de Partes Digital · ${fechaHoraStr}`, {
    x: ctx.margenX + 8,
    y: boxY + 8,
    size: 6.6,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  dibujarTextoSeguro(ctx.page, 'CONSTANCIA DE RECEPCIÓN SIGD', {
    x: colDerX + 8,
    y: boxY + 50,
    size: 7.2,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoSeguro(ctx.page, `Expediente / CUT: ${datos.cut || 'POR ASIGNAR'}`, {
    x: colDerX + 8,
    y: boxY + 39,
    size: 7.2,
    font: ctx.fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoSeguro(ctx.page, `Orden de Cargo: ${datos.codigoOrdenCargo || '-'}`, {
    x: colDerX + 8,
    y: boxY + 29,
    size: 7.0,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(ctx.page, `Entrega: ${(datos.modalidadEntrega || 'Casilla / Correo verificado').slice(0, 34)}`, {
    x: colDerX + 8,
    y: boxY + 18,
    size: 6.8,
    font: ctx.fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(ctx.page, `IESTP "Suiza" · RUC 20496155601 · Folio 0001`, {
    x: colDerX + 8,
    y: boxY + 8,
    size: 6.5,
    font: ctx.fontRegular,
    color: COLOR_GRIS_MEDIO,
  });

  void colDerW;
  ctx.y = boxY - 8;
}

/**
 * Genera el Formulario Único de Trámite (FUT) en formato A4 bajo la "Línea Sobria Unificada IESTP Suiza",
 * compatible con radicación virtual (acreditación electrónica) y ventanilla presencial (firma y huella).
 */
export async function generarFutDigitalPdf(datos: DatosFutDigital): Promise<{
  base64Content: string;
  hashSha256: string;
  tamanioBytes: number;
  nombreArchivo: string;
}> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Formulario Único de Trámite (FUT) - ${sanitizarWinAnsi(datos.numeroDocumento)}`);
  pdfDoc.setAuthor('Instituto de Educación Superior Tecnológico Público "Suiza"');
  pdfDoc.setProducer('SIGD 2026 - Mesa de Partes IESTP Suiza');

  const page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  const { fontRegular, fontBold, fontItalic } = await crearFuentesBasePdf(pdfDoc);
  const logoImg = await embeberLogoSuizaPdf(pdfDoc);

  const margenX = 44;
  const margenInf = 30;
  const anchoUtil = A4_ANCHO - margenX * 2;

  const { nextY } = dibujarCabeceraSobriaSuizaPdf({
    page,
    yTop: A4_ALTO - 34,
    margenX,
    fontNormal: fontRegular,
    fontBold,
    fontItalic,
    logoImg,
    dependenciaNombre: datos.unidadReceptora || 'MESA DE PARTES Y TRÁMITE DOCUMENTARIO',
    mostrarDireccion: true,
  });

  const ctx: CtxFutPdf = {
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

  const fechaHoraStr = formatearFechaHoraPe(datos.fechaRecepcionIso);
  const fechaLargaStr = formatearFechaLargaPe(datos.fechaRecepcionIso);
  const esPresencial = datos.modoCanal === 'PRESENCIAL';

  dibujarCabeceraTituloYRecepcion(ctx, datos, fechaHoraStr);

  // I. Resumen del pedido
  dibujarTituloSeccion(ctx, 'I. RESUMEN DEL PEDIDO (SUMILLA)');
  const textoSumilla = datos.codigoProcedimiento
    ? `${datos.procedimientoDenominacion} (TUPA Cód. ${datos.codigoProcedimiento})`
    : datos.procedimientoDenominacion;
  dibujarFilaCeldas(
    ctx,
    [{ etiqueta: 'Procedimiento o trámite solicitado', valor: textoSumilla || datos.asunto, peso: 1, destacarValor: true }],
    24,
  );

  // II. Autoridad o dependencia a quien se dirige
  dibujarTituloSeccion(ctx, 'II. AUTORIDAD O DEPENDENCIA A QUIEN SE DIRIGE');
  dibujarFilaCeldas(
    ctx,
    [
      {
        etiqueta: 'Autoridad competente',
        valor: datos.autoridadDirigida || 'DIRECCIÓN GENERAL DEL IESTP "SUIZA" DE PUCALLPA',
        peso: 0.56,
        destacarValor: true,
      },
      {
        etiqueta: 'Dependencia / Unidad de recepción',
        valor: datos.unidadReceptora || 'Mesa de Partes y Secretaría Académica',
        peso: 0.44,
      },
    ],
    24,
  );

  // III. Datos del solicitante
  dibujarTituloSeccion(ctx, 'III. DATOS DEL SOLICITANTE');
  if (datos.tipoPersona === 'JURIDICA') {
    dibujarFilaCeldas(ctx, [
      { etiqueta: 'Razón social / Entidad', valor: datos.razonSocial || datos.nombreCompleto, peso: 0.72, destacarValor: true },
      { etiqueta: `Documento (${datos.tipoDocumento})`, valor: datos.numeroDocumento, peso: 0.28, destacarValor: true },
    ]);
    dibujarFilaCeldas(ctx, [
      { etiqueta: 'Representante legal', valor: datos.representanteLegal || (esPresencial ? '________________________' : 'No especificado'), peso: 0.52 },
      { etiqueta: 'DNI representante', valor: datos.dniRepresentante || (esPresencial ? '____________' : '-'), peso: 0.24 },
      { etiqueta: 'Condición', valor: 'Persona Jurídica', peso: 0.24 },
    ]);
    if (datos.programaEstudios) {
      dibujarFilaCeldas(ctx, [
        { etiqueta: 'Programa de estudios vinculado', valor: datos.programaEstudios, peso: 1 },
      ]);
    }
  } else {
    const tieneNombresDesagregados = Boolean(datos.apellidoPaterno || datos.apellidoMaterno || datos.nombres);
    if (tieneNombresDesagregados) {
      dibujarFilaCeldas(ctx, [
        { etiqueta: 'Apellido paterno', valor: datos.apellidoPaterno || '-', peso: 0.32, destacarValor: true },
        { etiqueta: 'Apellido materno', valor: datos.apellidoMaterno || '-', peso: 0.32, destacarValor: true },
        { etiqueta: 'Nombres', valor: datos.nombres || '-', peso: 0.36, destacarValor: true },
      ]);
    } else {
      dibujarFilaCeldas(ctx, [
        { etiqueta: 'Apellidos y nombres del solicitante', valor: datos.nombreCompleto, peso: 0.72, destacarValor: true },
        { etiqueta: 'Fecha de nacimiento', valor: datos.fechaNacimiento || (esPresencial ? '___/___/_____' : 'Según padrón'), peso: 0.28 },
      ]);
    }

    const etiquetaCondicion = datos.condicionSolicitante || (datos.programaEstudios ? 'Estudiante / Egresado' : esPresencial ? '[ ] Est. [ ] Egr. [ ] Otro' : 'Administrado / Ciudadano');
    dibujarFilaCeldas(ctx, [
      { etiqueta: `Tipo y N.° documento`, valor: `${datos.tipoDocumento}: ${datos.numeroDocumento}`, peso: 0.34, destacarValor: true },
      { etiqueta: 'Condición en el instituto', valor: etiquetaCondicion, peso: 0.38 },
      {
        etiqueta: datos.codigoMatricula ? 'Código de matrícula' : tieneNombresDesagregados ? 'Fecha nacimiento / Cód.' : 'Código matrícula',
        valor: datos.codigoMatricula || datos.fechaNacimiento || (esPresencial ? '____________' : 'N/A'),
        peso: 0.28,
      },
    ]);

    dibujarFilaCeldas(ctx, [
      {
        etiqueta: 'Programa de estudios / Carrera profesional',
        valor: datos.programaEstudios || (esPresencial ? '__________________________________' : 'Trámite institucional general'),
        peso: 0.56,
      },
      { etiqueta: 'Ciclo / Semestre', valor: datos.ciclo || (esPresencial ? '_________' : '-'), peso: 0.22 },
      { etiqueta: 'Turno', valor: datos.turno || (esPresencial ? '_________' : '-'), peso: 0.22 },
    ]);
  }

  // IV. Domicilio y contacto
  dibujarTituloSeccion(ctx, 'IV. DOMICILIO Y CONTACTO');
  const tieneUbigeo = Boolean(datos.departamento || datos.provincia || datos.distrito);
  if (tieneUbigeo || esPresencial) {
    const ubigeoValor = tieneUbigeo
      ? [datos.distrito, datos.provincia, datos.departamento].filter(Boolean).join(', ')
      : 'Dist.: ________  Prov.: ________\nDpto.: ________';
    dibujarFilaCeldas(ctx, [
      { etiqueta: 'Dirección exacta (Av./Jr./Calle/Mz./Lt.)', valor: datos.direccion || '________________________', peso: 0.62 },
      { etiqueta: 'Distrito / Provincia / Departamento', valor: ubigeoValor, peso: 0.38 },
    ]);
  } else {
    dibujarFilaCeldas(ctx, [
      { etiqueta: 'Dirección domiciliaria', valor: datos.direccion || 'No especificada', peso: 1 },
    ]);
  }
  dibujarFilaCeldas(ctx, [
    { etiqueta: 'Teléfono / Celular', valor: datos.celular || '-', peso: 0.32 },
    { etiqueta: 'Correo electrónico', valor: datos.correo || '-', peso: 0.68, destacarValor: true },
  ]);

  const marcaNotif = datos.autorizoNotificacionElectronica === false ? '[ ]' : '[X]';
  const entregaLabel = datos.modalidadEntrega || 'Notificación electrónica / Casilla SIGD';
  asegurarEspacioFut(ctx, 22);
  ctx.y -= 5;
  dibujarTextoSeguro(
    ctx.page,
    `${marcaNotif} Autorizo la notificación electrónica al correo consignado · Entrega de resultado: ${entregaLabel}`,
    {
      x: ctx.margenX,
      y: ctx.y,
      size: 7.4,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    },
  );
  ctx.y -= 14;

  // V. Fundamentación del pedido
  dibujarTituloSeccion(ctx, 'V. FUNDAMENTACIÓN DEL PEDIDO');
  const textoFund = (datos.fundamentacion || datos.asunto || '').trim();
  const lineasFund = textoFund ? envolverLineasPdf(textoFund, ctx.fontRegular, 8.2, ctx.anchoUtil - 14) : [];
  const altoFund = Math.max(46, lineasFund.length * 10.5 + 14);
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
  if (lineasFund.length > 0) {
    let yf = ctx.y - 12;
    for (const lf of lineasFund) {
      dibujarTextoSeguro(ctx.page, lf, {
        x: ctx.margenX + 7,
        y: yf,
        size: 8.2,
        font: ctx.fontRegular,
        color: COLOR_NEGRO,
      });
      yf -= 10.5;
    }
  } else if (esPresencial) {
    for (let i = 1; i <= 3; i++) {
      const ly = ctx.y - i * 12;
      ctx.page.drawLine({
        start: { x: ctx.margenX + 10, y: ly },
        end: { x: ctx.margenX + ctx.anchoUtil - 10, y: ly },
        thickness: 0.35,
        color: COLOR_BORDE_SUAVE,
      });
    }
  }
  ctx.y = yFundBottom - 8;

  // VI. Documentos que se adjuntan
  dibujarTituloSeccion(ctx, 'VI. DOCUMENTOS QUE SE ADJUNTAN (ANEXOS)');
  const listaAnexos = construirListaAnexos(datos);
  const lineasAnexos: string[] = [];
  for (const item of listaAnexos) {
    lineasAnexos.push(...envolverLineasPdf(item, ctx.fontRegular, 7.9, ctx.anchoUtil - 14));
  }
  const altoAnexos = Math.max(26, lineasAnexos.length * 10 + 10);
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
    dibujarTextoSeguro(ctx.page, la, {
      x: ctx.margenX + 7,
      y: ya,
      size: 7.9,
      font: ctx.fontRegular,
      color: COLOR_GRIS_OSCURO,
    });
    ya -= 10;
  }
  ctx.y = yAnexosBottom - 8;

  // VII. Declaración jurada, lugar, fecha y acreditación / firma
  dibujarSeccionCierreYFirma(ctx, datos, fechaLargaStr, fechaHoraStr);

  // Pie de página uniforme en todas las páginas
  const totalPaginas = ctx.pages.length;
  ctx.pages.forEach((p, idx) => {
    dibujarPieSobrioSuizaPdf({
      page: p,
      margenX,
      margenInf,
      fontNormal: fontRegular,
      fontBold,
      textoIzquierda: 'IESTP "Suiza" de Pucallpa · R.U.C. 20496155601 · SIGD 2026',
      textoDerecha: `Página ${idx + 1} de ${totalPaginas} · Folio 0001`,
    });
  });

  const { base64Content, hashSha256, tamanioBytes } = await serializarPdfConHash(pdfDoc);
  return {
    base64Content,
    hashSha256,
    tamanioBytes,
    nombreArchivo: `FUT_${datos.modoCanal === 'PRESENCIAL' ? 'Presencial' : 'Digital'}_${sanitizarWinAnsi(datos.numeroDocumento)}.pdf`,
  };
}

export interface DatosFutDigitalBase64Input {
  solicitante: string;
  tipoPersona?: 'NATURAL' | 'JURIDICA';
  tipoDocumento: string;
  numeroDocumento: string;
  correo: string;
  celular?: string;
  direccion?: string;
  procedimiento: string;
  asunto: string;
  cantidadAnexosDocumentales?: number;
  modoCanal?: 'VIRTUAL' | 'PRESENCIAL';
}

export async function generarFutDigitalBase64(input: DatosFutDigitalBase64Input): Promise<string> {
  const res = await generarFutDigitalPdf({
    tipoPersona: input.tipoPersona ?? (input.tipoDocumento === 'RUC' ? 'JURIDICA' : 'NATURAL'),
    tipoDocumento: input.tipoDocumento,
    numeroDocumento: input.numeroDocumento,
    nombreCompleto: input.solicitante,
    correo: input.correo,
    celular: input.celular || '-',
    direccion: input.direccion || 'No especificada',
    procedimientoDenominacion: input.procedimiento,
    asunto: input.asunto,
    cantidadAnexosDocumentales: input.cantidadAnexosDocumentales,
    modoCanal: input.modoCanal ?? 'VIRTUAL',
  });
  return res.base64Content;
}
