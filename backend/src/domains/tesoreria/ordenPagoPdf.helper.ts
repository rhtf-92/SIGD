import type { PoolClient } from 'pg';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import QRCode from 'qrcode';
import type { DocumentoStorageService } from '../../core/storage/documento-storage.service.js';
import {
  cargarLogoInstitucionalPng,
  dibujarCabeceraSobriaInstitucionalPdf,
  dibujarPieSobrioInstitucionalPdf,
  envolverLineasPdf,
  sanitizarTextoWinAnsi,
} from '../docucore/institucionalPdf.helper.js';
import { resolverTipoDocumentalIngreso } from '../docucore/clasificacionDocumental.util.js';
import { construirUrlConsultaPublica } from '../../shared/urlPublica.js';

export interface DatosOrdenPagoPdf {
  codigoPago: string;
  cut: string;
  estado: string;
  monto: number;
  moneda?: string | null;
  concepto: string;
  codigoTupa?: string | null;
  tipoOrden?: 'PRINCIPAL' | 'ADICIONAL' | string | null;
  motivoAdicional?: string | null;
  fechaEmision: Date;
  fechaVencimiento: Date;
  fechaPago?: Date | null;
  codigoRecibo?: string | null;
  solicitanteNombre: string;
  solicitanteDocumento?: string | null;
  solicitanteTipoDoc?: string | null;
  urlConsulta?: string | null;
}

export interface ParamsRegistrarOrdenPagoPdf {
  expedienteId: string;
  cut: string;
  codigoPago: string;
  estado?: string;
  monto: number;
  moneda?: string | null;
  concepto: string;
  codigoTupa?: string | null;
  tipoOrden?: string | null;
  motivoAdicional?: string | null;
  fechaEmision: Date;
  fechaVencimiento: Date;
  solicitanteNombre: string;
  solicitanteDocumento?: string | null;
  solicitanteTipoDoc?: string | null;
  subidoPor?: string | null;
  urlConsulta?: string | null;
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN_X = 48;
const MARGEN_INF = 54;
const ANCHO_UTIL = A4_ANCHO - MARGEN_X * 2;

const NEGRO = rgb(0.06, 0.06, 0.06);
const GRIS_OSCURO = rgb(0.24, 0.24, 0.24);
const GRIS_MEDIO = rgb(0.42, 0.42, 0.42);
const BORDE_SOBRIO = rgb(0.28, 0.28, 0.28);
const BORDE_SUAVE = rgb(0.78, 0.78, 0.78);
const FONDO_SUAVE = rgb(0.965, 0.965, 0.965);
const FONDO_BLANCO = rgb(1, 1, 1);

function formatearFechaHoraLima(fecha: Date): string {
  try {
    const f = new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(fecha);
    return sanitizarTextoWinAnsi(f);
  } catch {
    return sanitizarTextoWinAnsi(fecha.toISOString().slice(0, 16).replace('T', ' '));
  }
}

function ajustarTextoUnaLinea(texto: string, font: PDFFont, size: number, maxWidth: number): string {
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

function etiquetaEstadoOrden(estado: string): string {
  const e = (estado || 'PENDIENTE').trim().toUpperCase();
  if (e === 'CONFIRMADO') return 'PAGO CONFIRMADO';
  if (e === 'VENCIDO' || e === 'VENCIDA') return 'ORDEN VENCIDA';
  if (e === 'ANULADO' || e === 'ANULADA') return 'ORDEN ANULADA';
  return 'PENDIENTE DE PAGO';
}

/**
 * Genera el PDF institucional monocromático oficial de la Orden de Pago TUPA.
 */
export async function generarOrdenPagoPdf(datos: DatosOrdenPagoPdf): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizarTextoWinAnsi(`Orden de Pago ${datos.codigoPago} - ${datos.cut}`));
  pdfDoc.setCreator('SIGD IESTP Suiza');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const logoBytes = cargarLogoInstitucionalPng();
  const logoImg = logoBytes ? await pdfDoc.embedPng(logoBytes).catch(() => undefined) : undefined;

  const page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
  const cab = dibujarCabeceraSobriaInstitucionalPdf({
    page,
    yTop: A4_ALTO - 38,
    margenX: MARGEN_X,
    anchoPage: A4_ANCHO,
    fontNormal: fontRegular,
    fontBold,
    fontItalic,
    logoImg,
    areaEmisoraNombre: 'Unidad de Tesorería y Caja',
    mostrarDireccion: true,
  });

  let y = cab.nextY - 22;

  const titulo = sanitizarTextoWinAnsi('ORDEN DE PAGO DE ARANCEL TUPA');
  const wTitulo = fontBold.widthOfTextAtSize(titulo, 13);
  page.drawText(titulo, {
    x: MARGEN_X + Math.max(0, (ANCHO_UTIL - wTitulo) / 2),
    y,
    size: 13,
    font: fontBold,
    color: NEGRO,
  });

  y -= 17;
  const subtitulo = sanitizarTextoWinAnsi(`N.º ${datos.codigoPago}`);
  const wSub = fontBold.widthOfTextAtSize(subtitulo, 10.5);
  page.drawText(subtitulo, {
    x: MARGEN_X + Math.max(0, (ANCHO_UTIL - wSub) / 2),
    y,
    size: 10.5,
    font: fontBold,
    color: GRIS_OSCURO,
  });

  y -= 20;
  const badgeEstado = sanitizarTextoWinAnsi(`ESTADO: ${etiquetaEstadoOrden(datos.estado)}`);
  const tipoOrdEtiqueta = datos.tipoOrden === 'ADICIONAL' ? 'Orden Adicional' : 'Orden Principal';
  const badgeTipo = sanitizarTextoWinAnsi(`${tipoOrdEtiqueta} · Moneda: ${(datos.moneda || 'PEN').toUpperCase()}`);

  page.drawRectangle({
    x: MARGEN_X,
    y: y - 18,
    width: ANCHO_UTIL,
    height: 24,
    color: FONDO_SUAVE,
    borderColor: BORDE_SOBRIO,
    borderWidth: 0.75,
  });
  page.drawText(badgeEstado, {
    x: MARGEN_X + 10,
    y: y - 9,
    size: 8.5,
    font: fontBold,
    color: NEGRO,
  });
  const wBadgeTipo = fontRegular.widthOfTextAtSize(badgeTipo, 8.2);
  page.drawText(badgeTipo, {
    x: MARGEN_X + ANCHO_UTIL - wBadgeTipo - 10,
    y: y - 9,
    size: 8.2,
    font: fontRegular,
    color: GRIS_OSCURO,
  });

  y -= 34;

  // Bloque 1: Datos de la Orden y del Solicitante
  const docLabel = datos.solicitanteDocumento
    ? `${datos.solicitanteTipoDoc || 'DNI'} ${datos.solicitanteDocumento}`
    : 'No registrado';
  const filasDatos: Array<[string, string]> = [
    ['Expediente (CUT):', datos.cut],
    ['Código de Orden de Pago:', datos.codigoPago],
    ['Fecha de Emisión:', `${formatearFechaHoraLima(datos.fechaEmision)} (Hora Perú)`],
    ['Fecha Límite de Pago:', `${formatearFechaHoraLima(datos.fechaVencimiento)} (Hora Perú)`],
    ['Solicitante:', datos.solicitanteNombre || '-'],
    ['Documento de Identidad:', docLabel],
    ['Código TUPA:', datos.codigoTupa || 'No especificado'],
  ];
  if (datos.codigoRecibo) {
    filasDatos.push(['Recibo Oficial Emitido:', datos.codigoRecibo]);
  }
  if (datos.fechaPago) {
    filasDatos.push(['Fecha de Pago Confirmado:', `${formatearFechaHoraLima(datos.fechaPago)} (Hora Perú)`]);
  }

  const altoFila = 20;
  const anchoColEtiqueta = 158;
  const altoTabla = filasDatos.length * altoFila;

  page.drawRectangle({
    x: MARGEN_X,
    y: y - altoTabla,
    width: ANCHO_UTIL,
    height: altoTabla,
    color: FONDO_BLANCO,
    borderColor: BORDE_SUAVE,
    borderWidth: 0.75,
  });

  for (let i = 0; i < filasDatos.length; i++) {
    const filaTop = y - i * altoFila;
    if (i % 2 === 0) {
      page.drawRectangle({
        x: MARGEN_X + 0.5,
        y: filaTop - altoFila + 0.5,
        width: ANCHO_UTIL - 1,
        height: altoFila - 1,
        color: FONDO_SUAVE,
      });
    }
    if (i > 0) {
      page.drawLine({
        start: { x: MARGEN_X, y: filaTop },
        end: { x: MARGEN_X + ANCHO_UTIL, y: filaTop },
        thickness: 0.45,
        color: BORDE_SUAVE,
      });
    }
    page.drawText(sanitizarTextoWinAnsi(filasDatos[i][0]), {
      x: MARGEN_X + 10,
      y: filaTop - 13.5,
      size: 8.6,
      font: fontBold,
      color: GRIS_OSCURO,
    });
    const valorAjustado = ajustarTextoUnaLinea(
      filasDatos[i][1],
      i < 2 ? fontBold : fontRegular,
      8.8,
      ANCHO_UTIL - anchoColEtiqueta - 18,
    );
    page.drawText(valorAjustado, {
      x: MARGEN_X + anchoColEtiqueta,
      y: filaTop - 13.5,
      size: 8.8,
      font: i < 2 ? fontBold : fontRegular,
      color: NEGRO,
    });
  }

  y -= altoTabla + 18;

  // Bloque 2: Concepto e Importe TUPA
  const conceptoTexto = datos.motivoAdicional
    ? `${datos.concepto} — Motivo adicional: ${datos.motivoAdicional}`
    : datos.concepto;
  const lineasConcepto = envolverLineasPdf(sanitizarTextoWinAnsi(conceptoTexto), fontRegular, 9.1, ANCHO_UTIL - 20);
  const altoConcepto = Math.max(54, 28 + lineasConcepto.length * 12.5);

  page.drawRectangle({
    x: MARGEN_X,
    y: y - altoConcepto,
    width: ANCHO_UTIL,
    height: altoConcepto,
    color: FONDO_BLANCO,
    borderColor: BORDE_SUAVE,
    borderWidth: 0.75,
  });
  page.drawRectangle({
    x: MARGEN_X,
    y: y - 20,
    width: ANCHO_UTIL,
    height: 20,
    color: FONDO_SUAVE,
    borderColor: BORDE_SUAVE,
    borderWidth: 0.75,
  });
  page.drawText(sanitizarTextoWinAnsi('CONCEPTO DEL DERECHO DE TRAMITACIÓN (TUPA)'), {
    x: MARGEN_X + 10,
    y: y - 13.5,
    size: 8.4,
    font: fontBold,
    color: NEGRO,
  });

  let yCon = y - 34;
  for (const linea of lineasConcepto.slice(0, 6)) {
    page.drawText(linea, {
      x: MARGEN_X + 10,
      y: yCon,
      size: 9.1,
      font: fontRegular,
      color: NEGRO,
    });
    yCon -= 12.5;
  }

  y -= altoConcepto + 14;

  // Caja destacada sobria con el Importe Total
  const altoCajaMonto = 44;
  page.drawRectangle({
    x: MARGEN_X,
    y: y - altoCajaMonto,
    width: ANCHO_UTIL,
    height: altoCajaMonto,
    color: FONDO_SUAVE,
    borderColor: NEGRO,
    borderWidth: 1.1,
  });
  page.drawText(sanitizarTextoWinAnsi('IMPORTE TOTAL A PAGAR'), {
    x: MARGEN_X + 12,
    y: y - 18,
    size: 9.2,
    font: fontBold,
    color: GRIS_OSCURO,
  });
  page.drawText(sanitizarTextoWinAnsi('Sin pago previo confirmado en Tesorería el expediente no podrá ser derivado.'), {
    x: MARGEN_X + 12,
    y: y - 32,
    size: 7.7,
    font: fontRegular,
    color: GRIS_MEDIO,
  });

  const montoFormateado = sanitizarTextoWinAnsi(`S/ ${Number(datos.monto || 0).toFixed(2)} ${datos.moneda || 'PEN'}`);
  const wMonto = fontBold.widthOfTextAtSize(montoFormateado, 14);
  page.drawText(montoFormateado, {
    x: MARGEN_X + ANCHO_UTIL - wMonto - 14,
    y: y - 27,
    size: 14,
    font: fontBold,
    color: NEGRO,
  });

  y -= altoCajaMonto + 18;

  // Bloque 3: Indicaciones de pago y QR de seguimiento
  const altoBloqueQr = 96;
  page.drawRectangle({
    x: MARGEN_X,
    y: y - altoBloqueQr,
    width: ANCHO_UTIL,
    height: altoBloqueQr,
    color: FONDO_BLANCO,
    borderColor: BORDE_SUAVE,
    borderWidth: 0.75,
  });

  const indicaciones = [
    'INDICACIONES DE PAGO EN TESORERÍA',
    `1. Acérquese a Caja de Tesorería del IESTP "Suiza" indicando el código ${datos.codigoPago} o el CUT ${datos.cut}.`,
    '2. Medios autorizados en ventanilla: Efectivo, Yape asistido o QR institucional verificado.',
    '3. Al confirmar el cobro se emitirá su Recibo Oficial de Caja y continuará automáticamente el trámite.',
  ];
  let yInd = y - 18;
  for (let i = 0; i < indicaciones.length; i++) {
    const lineasInd = envolverLineasPdf(
      sanitizarTextoWinAnsi(indicaciones[i]),
      i === 0 ? fontBold : fontRegular,
      i === 0 ? 8.5 : 7.8,
      ANCHO_UTIL - 112,
    );
    for (const l of lineasInd) {
      page.drawText(l, {
        x: MARGEN_X + 12,
        y: yInd,
        size: i === 0 ? 8.5 : 7.8,
        font: i === 0 ? fontBold : fontRegular,
        color: i === 0 ? NEGRO : GRIS_OSCURO,
      });
      yInd -= i === 0 ? 13 : 11;
    }
  }

  const urlQr = (datos.urlConsulta && datos.urlConsulta.trim()) || construirUrlConsultaPublica(datos.cut);
  try {
    const qrDataUrl = await QRCode.toDataURL(urlQr, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 140,
      color: { dark: '#111111', light: '#FFFFFF' },
    });
    const qrBase64 = qrDataUrl.split(',')[1];
    if (qrBase64) {
      const qrImg = await pdfDoc.embedPng(Buffer.from(qrBase64, 'base64'));
      const qrSize = 68;
      const qrX = MARGEN_X + ANCHO_UTIL - qrSize - 14;
      const qrY = y - 12 - qrSize;
      page.drawImage(qrImg, { x: qrX, y: qrY, width: qrSize, height: qrSize });
      const qrCap = sanitizarTextoWinAnsi(datos.codigoPago);
      const wCap = fontBold.widthOfTextAtSize(qrCap, 6.8);
      page.drawText(qrCap, {
        x: qrX + Math.max(0, (qrSize - wCap) / 2),
        y: qrY - 9,
        size: 6.8,
        font: fontBold,
        color: GRIS_OSCURO,
      });
    }
  } catch {
    // Continuar si el entorno no permite generar QR
  }

  dibujarPieSobrioInstitucionalPdf({
    page,
    margenX: MARGEN_X,
    margenInf: MARGEN_INF,
    anchoPage: A4_ANCHO,
    fontNormal: fontRegular,
    fontBold,
    textoIzquierda: `SIGD IESTP "Suiza" · Unidad de Tesorería · ${datos.codigoPago} · ${datos.cut}`,
    paginaActual: 1,
    totalPaginas: 1,
  });

  return Buffer.from(await pdfDoc.save());
}

/**
 * Genera el PDF oficial de la Orden de Pago, lo sube al almacenamiento S3/local
 * y lo registra en `sigd_doc.documento_adjunto` + foliación de forma tolerante a mocks de test.
 */
export async function registrarPdfOrdenPagoAdjunto(
  cliente: PoolClient,
  storage: Pick<DocumentoStorageService, 'canonicalBucket' | 'generarKeyOrdenPago' | 'subirDocumentoPdf'> | undefined,
  params: ParamsRegistrarOrdenPagoPdf,
): Promise<{ documentoAdjuntoId: string; s3Key: string; nombreArchivo: string } | null> {
  if (
    !storage ||
    typeof storage.subirDocumentoPdf !== 'function' ||
    typeof storage.generarKeyOrdenPago !== 'function'
  ) {
    return null;
  }

  const nombreArchivo = `Orden_Pago_${params.codigoPago}_${params.cut}.pdf`;
  const pdfBuffer = await generarOrdenPagoPdf({
    codigoPago: params.codigoPago,
    cut: params.cut,
    estado: params.estado ?? 'PENDIENTE',
    monto: params.monto,
    moneda: params.moneda ?? 'PEN',
    concepto: params.concepto,
    codigoTupa: params.codigoTupa ?? null,
    tipoOrden: params.tipoOrden ?? 'PRINCIPAL',
    motivoAdicional: params.motivoAdicional ?? null,
    fechaEmision: params.fechaEmision,
    fechaVencimiento: params.fechaVencimiento,
    solicitanteNombre: params.solicitanteNombre,
    solicitanteDocumento: params.solicitanteDocumento ?? null,
    solicitanteTipoDoc: params.solicitanteTipoDoc ?? null,
    urlConsulta: params.urlConsulta ?? null,
  });

  const s3Key = storage.generarKeyOrdenPago(params.expedienteId);
  const verificado = await storage.subirDocumentoPdf({
    s3Key,
    buffer: pdfBuffer,
    bucket: storage.canonicalBucket,
  });

  let spAbierto = false;
  try {
    await cliente.query('SAVEPOINT sp_orden_pago_pdf');
    spAbierto = true;

    const tipoDocId = await resolverTipoDocumentalIngreso(cliente, 'ORDEN_PAGO');
    if (!tipoDocId) {
      await cliente.query('ROLLBACK TO SAVEPOINT sp_orden_pago_pdf');
      return null;
    }

    const ins = await cliente.query<{ documento_adjunto_id: string }>(
      `INSERT INTO sigd_doc.documento_adjunto (
         documento_adjunto_id,
         expediente_tra_id,
         tipo_documental_id,
         nombre_archivo,
         s3_bucket,
         s3_key,
         sha256,
         tamano_bytes,
         mime_type,
         magic_bytes,
         subido_por,
         creado_en
       ) VALUES (
         gen_random_uuid(),
         $1::uuid,
         $2::uuid,
         $3,
         $4,
         $5,
         $6,
         $7,
         'application/pdf',
         $8,
         $9::uuid,
         $10
       ) RETURNING documento_adjunto_id`,
      [
        params.expedienteId,
        tipoDocId,
        nombreArchivo,
        verificado.s3Bucket,
        verificado.s3Key,
        verificado.sha256,
        verificado.tamanoBytes,
        verificado.magicBytes,
        params.subidoPor ?? null,
        params.fechaEmision,
      ],
    );

    const docAdjuntoId = ins.rows[0]?.documento_adjunto_id;
    if (docAdjuntoId) {
      const resMax = await cliente.query<{ max_folio: number }>(
        `SELECT COALESCE(MAX(folio_fin), 0)::int AS max_folio
           FROM sigd_tra.expediente_documento_folio
          WHERE expediente_id = $1::uuid`,
        [params.expedienteId],
      );
      const folio = (resMax.rows[0]?.max_folio ?? 0) + 1;
      await cliente.query(
        `INSERT INTO sigd_tra.expediente_documento_folio (
           id_folio, expediente_id, id_documento, folio_inicio, folio_fin, asignado_por, creado_en
         ) VALUES (
           gen_random_uuid(), $1::uuid, $2::uuid, $3, $3, $4::uuid, $5
         )`,
        [params.expedienteId, docAdjuntoId, folio, params.subidoPor ?? null, params.fechaEmision],
      );
    }

    await cliente.query('RELEASE SAVEPOINT sp_orden_pago_pdf');
    return docAdjuntoId ? { documentoAdjuntoId: docAdjuntoId, s3Key: verificado.s3Key, nombreArchivo } : null;
  } catch {
    if (spAbierto) {
      await Promise.resolve(cliente.query('ROLLBACK TO SAVEPOINT sp_orden_pago_pdf')).catch(() => undefined);
    }
    return null;
  }
}
