import { PDFDocument } from 'pdf-lib';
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
  sanitizarWinAnsi,
  serializarPdfConHash,
} from './suizaPdfLayout.helper';

export interface DatosPdfRequisitoSuiza {
  indiceRequisito: number;
  idRequisito: string;
  nombreRequisito: string;
  procedimientoDenominacion: string;
  codigoProcedimiento: string;
  titularNombre: string;
  titularDocumento: string;
  tipoDocumento: string;
  correo: string;
  programaEstudios?: string;
}

/**
 * Genera un documento PDF oficial A4 de sustento de requisito TUPA bajo la
 * "Línea Sobria Unificada IESTP Suiza" (sin marcos dobles, franjas de color ni firmas simuladas).
 */
export async function generarPdfRequisitoOficialSuiza(datos: DatosPdfRequisitoSuiza): Promise<{
  base64Content: string;
  hashSha256: string;
  tamanioBytes: number;
  nombreArchivo: string;
  totalPaginas: number;
}> {
  const pdfDoc = await PDFDocument.create();
  const docSuffix = sanitizarWinAnsi(datos.titularDocumento).slice(-4) || '0001';
  const numReg = `SUIZA-2026-REQ-0${datos.indiceRequisito + 1}-${docSuffix}`;
  pdfDoc.setTitle(sanitizarWinAnsi(`${datos.nombreRequisito} - ${datos.titularDocumento}`));
  pdfDoc.setAuthor('Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa');
  pdfDoc.setSubject(sanitizarWinAnsi(`Requisito TUPA (${datos.codigoProcedimiento}): ${datos.nombreRequisito}`));
  pdfDoc.setProducer(sanitizarWinAnsi(`SIGD 2026 - IESTP Suiza (${numReg})`));

  const page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  const { fontRegular, fontBold, fontItalic } = await crearFuentesBasePdf(pdfDoc);
  const logoImg = await embeberLogoSuizaPdf(pdfDoc);

  const margenX = 46;
  const margenInf = 30;
  const anchoUtil = A4_ANCHO - margenX * 2;
  const folioStr = `00${datos.indiceRequisito + 2}`;

  const { nextY } = dibujarCabeceraSobriaSuizaPdf({
    page,
    yTop: A4_ALTO - 36,
    margenX,
    fontNormal: fontRegular,
    fontBold,
    fontItalic,
    logoImg,
    dependenciaNombre: 'SUBDIRECCIÓN ACADÉMICA · SECRETARÍA ACADÉMICA',
    mostrarDireccion: true,
  });

  let y = nextY - 12;

  // Bloque de título y recuadro de registro (fondo blanco)
  const regBoxW = 166;
  const bandH = 44;
  dibujarTextoSeguro(page, 'SUSTENTO DOCUMENTAL DE REQUISITO TUPA', {
    x: margenX,
    y: y - 12,
    size: 11.4,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  const subtituloReq = envolverLineasPdf(
    `Requisito acreditado: ${datos.nombreRequisito}`,
    fontRegular,
    7.9,
    anchoUtil - regBoxW - 14,
  ).slice(0, 2);
  let ySub = y - 24;
  for (const s of subtituloReq) {
    dibujarTextoSeguro(page, s, { x: margenX, y: ySub, size: 7.9, font: fontRegular, color: COLOR_GRIS_OSCURO });
    ySub -= 10;
  }

  const regBoxX = A4_ANCHO - margenX - regBoxW;
  const bandBottom = y - bandH;
  page.drawRectangle({ x: regBoxX, y: bandBottom, width: regBoxW, height: bandH, borderColor: COLOR_BORDE_SOBRIO, borderWidth: 0.7 });
  dibujarTextoCentrado(page, `REQUISITO N.° 0${datos.indiceRequisito + 1}`, {
    boxX: regBoxX,
    boxW: regBoxW,
    y: y - 14,
    size: 7.8,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoCentrado(page, numReg, {
    boxX: regBoxX,
    boxW: regBoxW,
    y: y - 26,
    size: 7.1,
    font: fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoCentrado(page, `FOLIO N.° ${folioStr} · RUC 20496155601`, {
    boxX: regBoxX,
    boxW: regBoxW,
    y: y - 37,
    size: 6.7,
    font: fontBold,
    color: COLOR_VERDE_SOBRIO,
  });

  y = bandBottom - 16;

  // Sección 1: Datos de identificación y trámite
  dibujarTextoSeguro(page, '1. DATOS DE IDENTIFICACIÓN Y TRÁMITE', {
    x: margenX,
    y,
    size: 8.5,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  y -= 4;
  page.drawLine({ start: { x: margenX, y }, end: { x: A4_ANCHO - margenX, y }, thickness: 0.8, color: COLOR_NEGRO });
  y -= 6;

  const fechaEmision = formatearFechaHoraPe();
  const filas: Array<[string, string]> = [
    ['N.° de Registro SIGD', numReg],
    ['Fecha y Hora de Emisión', fechaEmision],
    ['Administrado / Titular', datos.titularNombre || 'Solicitante'],
    [`Documento de Identidad (${datos.tipoDocumento || 'DNI'})`, datos.titularDocumento || '-'],
    ['Correo Electrónico Registrado', datos.correo || 'No registrado'],
    ['Procedimiento TUPA', `${datos.codigoProcedimiento} · ${datos.procedimientoDenominacion}`],
    ['Documento Sustentatorio', datos.nombreRequisito],
    ...(datos.programaEstudios ? [['Programa de Estudios', datos.programaEstudios] as [string, string]] : []),
    ['Condición en Plataforma', 'Adjunto y acreditado para evaluación documental SIGD'],
  ];

  const colLabelW = 178;
  for (const [etiqueta, valor] of filas) {
    const valLines = envolverLineasPdf(valor, fontRegular, 8.1, anchoUtil - colLabelW - 14).slice(0, 2);
    const rowH = Math.max(21, valLines.length * 10.5 + 8);
    page.drawRectangle({ x: margenX, y: y - rowH, width: anchoUtil, height: rowH, borderColor: COLOR_BORDE_SUAVE, borderWidth: 0.55 });
    page.drawLine({ start: { x: margenX + colLabelW, y }, end: { x: margenX + colLabelW, y: y - rowH }, thickness: 0.5, color: COLOR_BORDE_SUAVE });
    dibujarTextoSeguro(page, etiqueta, { x: margenX + 7, y: y - 13.5, size: 7.7, font: fontBold, color: COLOR_GRIS_OSCURO });
    let yv = y - 13.5;
    for (const vl of valLines) {
      dibujarTextoSeguro(page, vl, { x: margenX + colLabelW + 7, y: yv, size: 8.1, font: fontRegular, color: COLOR_NEGRO });
      yv -= 10.5;
    }
    y -= rowH;
  }

  // Sección 2: Criterios de verificación normativa
  y -= 16;
  dibujarTextoSeguro(page, '2. VERIFICACIÓN FORMAL DEL REQUISITO (TUPA IESTP "SUIZA")', {
    x: margenX,
    y,
    size: 8.5,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  y -= 4;
  page.drawLine({ start: { x: margenX, y }, end: { x: A4_ANCHO - margenX, y }, thickness: 0.8, color: COLOR_NEGRO });
  y -= 6;

  const thH = 20;
  page.drawRectangle({ x: margenX, y: y - thH, width: anchoUtil, height: thH, borderColor: COLOR_BORDE_SOBRIO, borderWidth: 0.75 });
  dibujarTextoSeguro(page, 'ÍTEM', { x: margenX + 8, y: y - 13, size: 7.4, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoSeguro(page, 'CRITERIO VERIFICADO', { x: margenX + 54, y: y - 13, size: 7.4, font: fontBold, color: COLOR_NEGRO });
  dibujarTextoSeguro(page, 'ESTADO', { x: A4_ANCHO - margenX - 68, y: y - 13, size: 7.4, font: fontBold, color: COLOR_NEGRO });
  y -= thH;

  const criterios: Array<[string, string, string]> = [
    ['01', `Correspondencia con el requisito: ${datos.nombreRequisito}`, 'ACREDITADO'],
    ['02', 'Integridad formal y legible para foliación continua dentro del expediente SIGD', 'CONFORME'],
    ['03', 'Presentación bajo Declaración Jurada del administrado (Art. 51 TUO Ley N.° 27444)', 'REGISTRADO'],
  ];

  for (const [c1, c2, c3] of criterios) {
    const descLines = envolverLineasPdf(c2, fontRegular, 7.8, anchoUtil - 140).slice(0, 2);
    const trH = Math.max(20, descLines.length * 10 + 8);
    page.drawRectangle({ x: margenX, y: y - trH, width: anchoUtil, height: trH, borderColor: COLOR_BORDE_SUAVE, borderWidth: 0.55 });
    dibujarTextoSeguro(page, c1, { x: margenX + 10, y: y - 13, size: 7.7, font: fontBold, color: COLOR_GRIS_OSCURO });
    let yDesc = y - 13;
    for (const dl of descLines) {
      dibujarTextoSeguro(page, dl, { x: margenX + 54, y: yDesc, size: 7.8, font: fontRegular, color: COLOR_NEGRO });
      yDesc -= 10;
    }
    dibujarTextoSeguro(page, c3, { x: A4_ANCHO - margenX - 68, y: y - 13, size: 7.6, font: fontBold, color: COLOR_VERDE_SOBRIO });
    y -= trH;
  }

  // Bloque sobrio de acreditación automatizada (sin trazos manuscritos simulados)
  y -= 18;
  const ackH = 56;
  const ackBottom = Math.max(margenInf + 34, y - ackH);
  page.drawRectangle({ x: margenX, y: ackBottom, width: anchoUtil, height: ackH, borderColor: COLOR_BORDE_SOBRIO, borderWidth: 0.65 });
  dibujarTextoSeguro(page, 'ACREDITACIÓN ELECTRÓNICA DE ANEXO DOCUMENTAL (SIN FIRMA MANUSCRITA)', {
    x: margenX + 10,
    y: ackBottom + 42,
    size: 7.5,
    font: fontBold,
    color: COLOR_NEGRO,
  });
  dibujarTextoSeguro(page, `Registro: ${numReg} · ID Requisito: ${datos.idRequisito.slice(0, 24)} · Folio ${folioStr}`, {
    x: margenX + 10,
    y: ackBottom + 29,
    size: 7.4,
    font: fontRegular,
    color: COLOR_GRIS_OSCURO,
  });
  dibujarTextoSeguro(
    page,
    'Generado en Mesa de Partes SIGD del IESTP "Suiza". Sujeto a validación documental de Secretaría Académica.',
    { x: margenX + 10, y: ackBottom + 16, size: 7.1, font: fontRegular, color: COLOR_GRIS_MEDIO },
  );

  dibujarPieSobrioSuizaPdf({
    page,
    margenX,
    margenInf,
    fontNormal: fontRegular,
    fontBold,
    textoIzquierda: 'IESTP "Suiza" de Pucallpa · R.U.C. 20496155601 · SIGD 2026',
    textoDerecha: `Página 1 de 1 · Folio ${folioStr}`,
  });

  const { base64Content, hashSha256, tamanioBytes } = await serializarPdfConHash(pdfDoc);
  const slug = datos.nombreRequisito
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  return {
    base64Content,
    hashSha256,
    tamanioBytes,
    nombreArchivo: `IESTP_Suiza_${slug || 'Requisito'}_${sanitizarWinAnsi(datos.titularDocumento) || '2026'}.pdf`,
    totalPaginas: 1,
  };
}
