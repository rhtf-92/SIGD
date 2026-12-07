import { PDFDocument, rgb, StandardFonts, type PDFFont } from 'pdf-lib';
import logoSuizaUrl from '../assets/sigd/logo-suiza.webp';

export interface DatosFutDigital {
  tipoPersona: 'NATURAL' | 'JURIDICA';
  tipoDocumento: string;
  numeroDocumento: string;
  nombreCompleto: string;
  correo: string;
  celular: string;
  direccion: string;
  procedimientoDenominacion: string;
  asunto: string;
  codigoProcedimiento?: string;
  cantidadAnexosDocumentales?: number;
}

let cacheLogoPngBytes: Uint8Array | null = null;

function sanitizarWinAnsi(texto?: string | null): string {
  return (texto || '')
    .normalize('NFC')
    .replace(/[\u202F\u00A0]/g, ' ')
    .replace(/[«»]/g, '"')
    .replace(/—/g, '-')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dividirLineasPorAncho(texto: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const limpio = sanitizarWinAnsi(texto);
  if (!limpio) return ['No especificado'];
  const palabras = limpio.split(' ');
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of palabras) {
    const prueba = actual ? `${actual} ${palabra}` : palabra;
    if (font.widthOfTextAtSize(prueba, size) <= maxWidth) {
      actual = prueba;
    } else {
      if (actual) lineas.push(actual);
      actual = palabra;
    }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

/**
 * Convierte el escudo oficial del IESTP "Suiza" (logo-suiza.webp) a bytes PNG en el navegador
 * mediante un lienzo offscreen para incrustarlo en alta resolución en los PDFs generados.
 */
export async function obtenerLogoSuizaPngBytes(): Promise<Uint8Array | null> {
  if (cacheLogoPngBytes) return cacheLogoPngBytes;
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  return new Promise<Uint8Array | null>((resolve) => {
    let finalizado = false;
    const concluir = (valor: Uint8Array | null) => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(temporizador);
      resolve(valor);
    };
    const temporizador = setTimeout(() => concluir(null), 1200);

    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 240;
          canvas.height = img.naturalHeight || 240;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            concluir(null);
            return;
          }
          ctx.drawImage(img, 0, 0);
          const dataUrl = canvas.toDataURL('image/png');
          const base64 = dataUrl.split(',')[1];
          if (!base64) {
            concluir(null);
            return;
          }
          const bin = atob(base64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          cacheLogoPngBytes = bytes;
          concluir(bytes);
        } catch {
          concluir(null);
        }
      };
      img.onerror = () => concluir(null);
      img.src = logoSuizaUrl;
    } catch {
      concluir(null);
    }
  });
}

/**
 * Genera automáticamente un documento PDF válido (Formulario Único de Trámite Digital - FUT)
 * con la estructura oficial del IESTP "Suiza" de Pucallpa (TUO Ley N° 27444 Arts. 113 y 124),
 * logo institucional, marca de agua, secciones formales I-VI y sello de Mesa de Partes Digital.
 */
export async function generarFutDigitalPdf(datos: DatosFutDigital): Promise<{
  base64Content: string;
  hashSha256: string;
  tamanioBytes: number;
  nombreArchivo: string;
}> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Formulario Único de Trámite Digital (FUT) - ${datos.numeroDocumento}`);
  pdfDoc.setAuthor('IESTP "Suiza" de Pucallpa');
  pdfDoc.setProducer('SIGD 2026 - Mesa de Partes Digital IESTP Suiza');

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 Vertical
  const { width, height } = page.getSize();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const colorAzulSuiza = rgb(0.02, 0.18, 0.42);
  const colorVerdeSuiza = rgb(0.06, 0.38, 0.24);
  const colorDoradoSuiza = rgb(0.84, 0.64, 0.10);
  const colorGuindaSuiza = rgb(0.85, 0.05, 0.45);
  const colorTextoPrincipal = rgb(0.09, 0.13, 0.20);
  const colorTextoSecundario = rgb(0.36, 0.42, 0.50);
  const colorFondoEncabezado = rgb(0.95, 0.97, 1.0);
  const colorFilaPar = rgb(0.975, 0.985, 1.0);
  const colorBorde = rgb(0.76, 0.82, 0.90);
  const colorBlanco = rgb(1, 1, 1);

  const margenX = 36;
  const anchoUtil = width - margenX * 2;

  // 0. Marco Exterior Institucional Doble
  page.drawRectangle({
    x: 22,
    y: 22,
    width: width - 44,
    height: height - 44,
    borderColor: colorAzulSuiza,
    borderWidth: 1.4,
  });
  page.drawRectangle({
    x: 25,
    y: 25,
    width: width - 50,
    height: height - 50,
    borderColor: colorBorde,
    borderWidth: 0.6,
  });

  // 1. Franja Tricolor Institucional Superior
  const yTop = height - 35;
  page.drawRectangle({ x: margenX, y: yTop, width: anchoUtil * 0.45, height: 4.5, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.45, y: yTop, width: anchoUtil * 0.25, height: 4.5, color: colorGuindaSuiza });
  page.drawRectangle({ x: margenX + anchoUtil * 0.70, y: yTop, width: anchoUtil * 0.30, height: 4.5, color: colorDoradoSuiza });

  // 2. Logo Oficial del IESTP "Suiza"
  let logoEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  try {
    const logoBytes = await obtenerLogoSuizaPngBytes();
    if (logoBytes && logoBytes.length > 0) {
      logoEmbed = await pdfDoc.embedPng(logoBytes);
    }
  } catch {
    logoEmbed = null;
  }

  // Cabecera Cuadrada de 3 Celdas Cerradas
  const headerH = 64;
  const headerY = yTop - 6 - headerH;
  const colLogoW = 66;
  const folioBoxW = 114;
  const colMemW = anchoUtil - colLogoW - folioBoxW;

  page.drawRectangle({
    x: margenX,
    y: headerY,
    width: colLogoW + colMemW,
    height: headerH,
    color: colorBlanco,
    borderColor: colorAzulSuiza,
    borderWidth: 0.9,
  });
  page.drawLine({
    start: { x: margenX + colLogoW, y: headerY },
    end: { x: margenX + colLogoW, y: headerY + headerH },
    thickness: 0.7,
    color: colorBorde,
  });

  if (logoEmbed) {
    page.drawImage(logoEmbed, {
      x: margenX + 7,
      y: headerY + 6,
      width: 52,
      height: 52,
    });
    page.drawImage(logoEmbed, {
      x: (width - 235) / 2,
      y: (height - 235) / 2 - 20,
      width: 235,
      height: 235,
      opacity: 0.038,
    });
  } else {
    page.drawRectangle({
      x: margenX + 8,
      y: headerY + 7,
      width: 50,
      height: 50,
      color: colorAzulSuiza,
      borderColor: colorDoradoSuiza,
      borderWidth: 1.4,
    });
    page.drawText('IESTP', { x: margenX + 17, y: headerY + 36, size: 9.5, font: fontBold, color: colorBlanco });
    page.drawText('SUIZA', { x: margenX + 17, y: headerY + 22, size: 9.5, font: fontBold, color: colorDoradoSuiza });
  }

  // 3. Membrete Oficial del IESTP "Suiza" de Pucallpa
  const memX = margenX + colLogoW + 9;
  page.drawText('GOBIERNO REGIONAL DE UCAYALI · DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI', {
    x: memX,
    y: headerY + 50,
    size: 6.3,
    font: fontBold,
    color: colorTextoSecundario,
  });
  page.drawText('INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"', {
    x: memX,
    y: headerY + 37,
    size: 8.3,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('R.D. N° 0778-2006-ED · Revalidado R.D. N° 0507-2006-ED · R.U.C. 20496155601', {
    x: memX,
    y: headerY + 24,
    size: 7.0,
    font: fontBold,
    color: colorVerdeSuiza,
  });
  page.drawText('Carretera Federico Basadre Km. 5.700, Callería, Pucallpa · Tel. (061) 280665 · mesadepartes@iestpsuiza.edu.pe', {
    x: memX,
    y: headerY + 11,
    size: 5.7,
    font: fontRegular,
    color: colorTextoSecundario,
  });

  // Recuadro derecho de Folio Oficial
  const folioBoxX = width - margenX - folioBoxW;
  page.drawRectangle({
    x: folioBoxX,
    y: headerY,
    width: folioBoxW,
    height: headerH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 1.1,
  });
  page.drawRectangle({
    x: folioBoxX,
    y: headerY + 21,
    width: folioBoxW,
    height: 20,
    color: colorAzulSuiza,
  });
  page.drawText('R.U.C. 20496155601', { x: folioBoxX + 16, y: headerY + 48, size: 8.1, font: fontBold, color: colorAzulSuiza });
  page.drawText('FUT DIGITAL · TUPA', { x: folioBoxX + 15, y: headerY + 28, size: 7.8, font: fontBold, color: colorBlanco });
  page.drawText('FOLIO N° 0001', { x: folioBoxX + 24, y: headerY + 7.5, size: 8.4, font: fontBold, color: colorVerdeSuiza });

  const sepY = headerY - 5;
  page.drawLine({ start: { x: margenX, y: sepY }, end: { x: width - margenX, y: sepY }, thickness: 1.3, color: colorAzulSuiza });
  page.drawLine({ start: { x: margenX, y: sepY - 2.4 }, end: { x: width - margenX, y: sepY - 2.4 }, thickness: 0.65, color: colorDoradoSuiza });

  // 4. Banner Principal FUT Oficial
  const bannerH = 34;
  const bannerY = sepY - 6 - bannerH;
  page.drawRectangle({ x: margenX, y: bannerY, width: anchoUtil, height: bannerH, color: colorAzulSuiza });
  page.drawRectangle({ x: margenX, y: bannerY, width: 5, height: bannerH, color: colorDoradoSuiza });
  page.drawText('FORMULARIO ÚNICO DE TRÁMITE (FUT) — IESTP "SUIZA" DE PUCALLPA', {
    x: margenX + 14,
    y: bannerY + 19.5,
    size: 10.2,
    font: fontBold,
    color: colorBlanco,
  });
  page.drawText('Base Legal: Art. 113 y Art. 124 del TUO de la Ley N° 27444 (LPAG) · Ley N° 30512 · RVM N° 103-2022-MINEDU · TUPA 2026', {
    x: margenX + 14,
    y: bannerY + 7,
    size: 7.1,
    font: fontRegular,
    color: rgb(0.85, 0.92, 1.0),
  });

  const fechaStr = sanitizarWinAnsi(
    new Date().toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      dateStyle: 'long',
      timeStyle: 'medium',
    }),
  );

  let y = bannerY - 13;
  page.drawText(`Fecha y Hora de Emisión Digital: ${fechaStr}`, {
    x: margenX,
    y,
    size: 7.8,
    font: fontBold,
    color: colorTextoSecundario,
  });
  const txtSede = 'Sede: Callería, Pucallpa - Ucayali';
  page.drawText(txtSede, {
    x: width - margenX - fontBold.widthOfTextAtSize(txtSede, 7.8),
    y,
    size: 7.8,
    font: fontBold,
    color: colorAzulSuiza,
  });

  const dibujarCabeceraSeccion = (titulo: string, posY: number): number => {
    const h = 17.5;
    page.drawRectangle({
      x: margenX,
      y: posY - h,
      width: anchoUtil,
      height: h,
      color: colorFondoEncabezado,
      borderColor: colorAzulSuiza,
      borderWidth: 0.7,
    });
    page.drawRectangle({ x: margenX, y: posY - h, width: 4, height: h, color: colorAzulSuiza });
    page.drawText(sanitizarWinAnsi(titulo), {
      x: margenX + 10,
      y: posY - 12.2,
      size: 8.2,
      font: fontBold,
      color: colorAzulSuiza,
    });
    return posY - h;
  };

  // I. SUMILLA (Resumen del pedido conforme al FUT oficial peruano)
  y = dibujarCabeceraSeccion('I. SUMILLA (RESUMEN CONCRETO DEL PEDIDO)', y - 8);
  const sumillaTxt = `SOLICITO: ${sanitizarWinAnsi(datos.procedimientoDenominacion).toUpperCase()}`;
  const sumillaLineas = dividirLineasPorAncho(sumillaTxt, fontBold, 8.3, anchoUtil - 18).slice(0, 2);
  const sumillaH = Math.max(22, sumillaLineas.length * 11 + 9);
  page.drawRectangle({
    x: margenX,
    y: y - sumillaH,
    width: anchoUtil,
    height: sumillaH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.6,
  });
  let ySum = y - 13.5;
  for (const ls of sumillaLineas) {
    page.drawText(ls, { x: margenX + 9, y: ySum, size: 8.3, font: fontBold, color: colorTextoPrincipal });
    ySum -= 11;
  }
  y -= sumillaH;

  // II. DEPENDENCIA O AUTORIDAD A QUIEN SE DIRIGE
  y = dibujarCabeceraSeccion('II. DEPENDENCIA O AUTORIDAD A QUIEN SE DIRIGE LA SOLICITUD', y - 7);
  const depH = 19;
  page.drawRectangle({
    x: margenX,
    y: y - depH,
    width: anchoUtil,
    height: depH,
    color: colorFilaPar,
    borderColor: colorBorde,
    borderWidth: 0.6,
  });
  page.drawText('SEÑOR DIRECTOR GENERAL DEL INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA" DE PUCALLPA', {
    x: margenX + 9,
    y: y - 12.5,
    size: 7.9,
    font: fontBold,
    color: colorAzulSuiza,
  });
  y -= depH;

  // III. DATOS DEL ADMINISTRADO (SOLICITANTE)
  y = dibujarCabeceraSeccion('III. DATOS DEL SOLICITANTE (ADMINISTRADO)', y - 7);

  const filasSolicitante: Array<[string, string]> = [
    ['TIPO DE PERSONA:', datos.tipoPersona === 'JURIDICA' ? 'PERSONA JURÍDICA / ENTIDAD' : 'PERSONA NATURAL (ESTUDIANTE / EGRESADO / CIUDADANO)'],
    ['NOMBRES Y APELLIDOS / RAZÓN SOCIAL:', sanitizarWinAnsi(datos.nombreCompleto) || 'No especificado'],
    [`DOCUMENTO DE IDENTIDAD (${sanitizarWinAnsi(datos.tipoDocumento)}):`, sanitizarWinAnsi(datos.numeroDocumento) || 'No especificado'],
    ['CORREO ELECTRÓNICO NOTIFICABLE:', sanitizarWinAnsi(datos.correo) || 'No especificado'],
    ['TELÉFONO / CELULAR DE CONTACTO:', sanitizarWinAnsi(datos.celular) || 'No registrado'],
    ['DOMICILIO / DIRECCIÓN DECLARADA:', sanitizarWinAnsi(datos.direccion) || 'Pucallpa - Coronel Portillo, Ucayali'],
  ];

  const colLabelW = 185;
  for (let i = 0; i < filasSolicitante.length; i++) {
    const [etiqueta, valor] = filasSolicitante[i];
    const rowH = 17.5;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawLine({ start: { x: margenX + colLabelW, y }, end: { x: margenX + colLabelW, y: y - rowH }, thickness: 0.5, color: colorBorde });
    page.drawText(etiqueta, { x: margenX + 8, y: y - 12, size: 7.4, font: fontBold, color: colorAzulSuiza });
    page.drawText(valor.slice(0, 74), {
      x: margenX + colLabelW + 8,
      y: y - 12,
      size: 8.0,
      font: i === 1 || i === 2 ? fontBold : fontRegular,
      color: colorTextoPrincipal,
    });
    y -= rowH;
  }

  // IV. FUNDAMENTACIÓN DEL PEDIDO Y PROCEDIMIENTO TUPA 2026
  y = dibujarCabeceraSeccion('IV. FUNDAMENTACIÓN DEL PEDIDO Y PROCEDIMIENTO TUPA 2026', y - 7);

  const procDisplay = datos.codigoProcedimiento
    ? `[${sanitizarWinAnsi(datos.codigoProcedimiento)}] ${sanitizarWinAnsi(datos.procedimientoDenominacion)}`
    : sanitizarWinAnsi(datos.procedimientoDenominacion);

  const filasProc: Array<[string, string]> = [
    ['PROCEDIMIENTO TUPA SELECCIONADO:', procDisplay.slice(0, 74)],
    ['CANAL DE INGRESO Y MODALIDAD:', 'Mesa de Partes Digital - Foliación Continua Automática (SIGD 2026)'],
  ];

  for (let i = 0; i < filasProc.length; i++) {
    const [etiqueta, valor] = filasProc[i];
    const rowH = 18;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawLine({ start: { x: margenX + colLabelW, y }, end: { x: margenX + colLabelW, y: y - rowH }, thickness: 0.5, color: colorBorde });
    page.drawText(etiqueta, { x: margenX + 8, y: y - 12.2, size: 7.4, font: fontBold, color: colorAzulSuiza });
    page.drawText(valor, {
      x: margenX + colLabelW + 8,
      y: y - 12.2,
      size: 8.0,
      font: i === 0 ? fontBold : fontRegular,
      color: colorTextoPrincipal,
    });
    y -= rowH;
  }

  const petitorioH = 52;
  page.drawRectangle({
    x: margenX,
    y: y - petitorioH,
    width: anchoUtil,
    height: petitorioH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.5,
  });
  page.drawText('EXPOSICIÓN DE HECHOS / FUNDAMENTACIÓN DEL PETITORIO:', {
    x: margenX + 8,
    y: y - 12,
    size: 7.4,
    font: fontBold,
    color: colorAzulSuiza,
  });

  const textoAsunto = sanitizarWinAnsi(datos.asunto || datos.procedimientoDenominacion);
  const lineasAsunto = dividirLineasPorAncho(textoAsunto, fontRegular, 8.2, anchoUtil - 20);
  let yAsunto = y - 24;
  for (const linea of lineasAsunto.slice(0, 3)) {
    page.drawText(linea, { x: margenX + 10, y: yAsunto, size: 8.2, font: fontRegular, color: colorTextoPrincipal });
    yAsunto -= 11;
  }
  y -= petitorioH;

  // V. DOCUMENTOS QUE SE ADJUNTAN (ANEXOS) Y DECLARACIÓN JURADA
  y = dibujarCabeceraSeccion('V. DOCUMENTOS QUE SE ADJUNTAN (ANEXOS) Y DECLARACIÓN JURADA', y - 7);

  const declH = 60;
  page.drawRectangle({
    x: margenX,
    y: y - declH,
    width: anchoUtil,
    height: declH,
    color: colorFilaPar,
    borderColor: colorBorde,
    borderWidth: 0.5,
  });

  const textoPunto2 =
    datos.cantidadAnexosDocumentales && datos.cantidadAnexosDocumentales > 0
      ? `2. ANEXOS ADJUNTOS: ${datos.cantidadAnexosDocumentales} documento(s) sustentatorio(s) en formato PDF exigidos por el TUPA 2026 (Folios 002 en adelante).`
      : '2. ANEXOS: Trámite digital simplificado. La presente solicitud FUT Digital constituye el único sustento documental (Folio N° 0001).';

  const declaraciones = [
    '1. PRESUNCIÓN DE VERACIDAD: Declaro bajo juramento que los datos e información consignados son verídicos (Art. IV num. 1.7 y Art. 51 LPAG).',
    textoPunto2,
    '3. NOTIFICACIÓN ELECTRÓNICA: Autorizo expresamente la notificación en mi Casilla Digital SIGD y correo electrónico (Art. 20.4 LPAG).',
    '4. VALIDEZ FORMAL: Suscribo el presente Formulario Único de Trámite Digital ante la Dirección General del IESTP "Suiza" de Pucallpa.',
  ];

  let yDecl = y - 12.5;
  for (const linea of declaraciones) {
    page.drawText(sanitizarWinAnsi(linea), {
      x: margenX + 8,
      y: yDecl,
      size: 7.2,
      font: fontRegular,
      color: colorTextoPrincipal,
    });
    yDecl -= 12;
  }
  y -= declH;

  // VI. SUSCRIPCIÓN DIGITAL DEL SOLICITANTE Y SELLO OFICIAL DE RECEPCIÓN (MESA DE PARTES)
  y = dibujarCabeceraSeccion('VI. SUSCRIPCIÓN DIGITAL DEL SOLICITANTE Y SELLO OFICIAL DE RECEPCIÓN', y - 7);

  const firmaBoxH = 74;
  const firmaBoxY = y - 4 - firmaBoxH;
  const leftW = anchoUtil * 0.48;
  page.drawRectangle({
    x: margenX,
    y: firmaBoxY,
    width: leftW,
    height: firmaBoxH,
    color: colorBlanco,
    borderColor: colorAzulSuiza,
    borderWidth: 0.8,
  });
  page.drawRectangle({
    x: margenX + 8,
    y: firmaBoxY + 41,
    width: leftW - 16,
    height: 27,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.5,
  });
  page.drawText('SUSCRITO ELECTRÓNICAMENTE POR EL ADMINISTRADO:', {
    x: margenX + 13,
    y: firmaBoxY + 60,
    size: 5.5,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(`${sanitizarWinAnsi(datos.nombreCompleto).slice(0, 35).toUpperCase()} (${sanitizarWinAnsi(datos.tipoDocumento)}: ${sanitizarWinAnsi(datos.numeroDocumento)})`, {
    x: margenX + 13,
    y: firmaBoxY + 52,
    size: 5.8,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  page.drawText('Motivo: Solicitud formal FUT Digital · Art. 113 TUO Ley N° 27444', {
    x: margenX + 13,
    y: firmaBoxY + 44.5,
    size: 5.2,
    font: fontRegular,
    color: colorVerdeSuiza,
  });

  // Línea de firma limpia centrada (sin trazos zigzag rústicos)
  page.drawLine({
    start: { x: margenX + 20, y: firmaBoxY + 26 },
    end: { x: margenX + leftW - 20, y: firmaBoxY + 26 },
    thickness: 0.75,
    color: colorAzulSuiza,
  });
  const nombreFirmaLinea = sanitizarWinAnsi(datos.nombreCompleto).slice(0, 38).toUpperCase();
  const wNom = fontBold.widthOfTextAtSize(nombreFirmaLinea, 7.2);
  page.drawText(nombreFirmaLinea, {
    x: margenX + Math.max(8, (leftW - wNom) / 2),
    y: firmaBoxY + 15.5,
    size: 7.2,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  const docFirmaLinea = `${sanitizarWinAnsi(datos.tipoDocumento)}: ${sanitizarWinAnsi(datos.numeroDocumento)} · Firma del Solicitante`;
  const wDoc = fontRegular.widthOfTextAtSize(docFirmaLinea, 6.5);
  page.drawText(docFirmaLinea, {
    x: margenX + Math.max(8, (leftW - wDoc) / 2),
    y: firmaBoxY + 6.5,
    size: 6.5,
    font: fontRegular,
    color: colorTextoSecundario,
  });

  // Sello Institucional de Mesa de Partes Digital con Logo Oficial del IESTP "Suiza"
  const selloX = margenX + anchoUtil * 0.50;
  const selloW = anchoUtil * 0.50;
  page.drawRectangle({
    x: selloX,
    y: firmaBoxY,
    width: selloW,
    height: firmaBoxH,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.9,
  });
  page.drawRectangle({ x: selloX, y: firmaBoxY, width: 4, height: firmaBoxH, color: colorVerdeSuiza });

  if (logoEmbed) {
    page.drawImage(logoEmbed, { x: selloX + 10, y: firmaBoxY + 15, width: 44, height: 44 });
  }

  const selloTextoX = logoEmbed ? selloX + 60 : selloX + 12;
  page.drawText('IESTP "SUIZA" DE PUCALLPA', { x: selloTextoX, y: firmaBoxY + 56, size: 8.3, font: fontBold, color: colorAzulSuiza });
  page.drawText('MESA DE PARTES DIGITAL · RECEPCIÓN OFICIAL', { x: selloTextoX, y: firmaBoxY + 44, size: 6.8, font: fontBold, color: colorVerdeSuiza });
  page.drawText('RUC: 20496155601 · Tel. (061) 280665', { x: selloTextoX, y: firmaBoxY + 32, size: 6.7, font: fontRegular, color: colorTextoPrincipal });
  page.drawText('Foliación Continua AGN: FOLIO N° 0001 VERIFICADO', { x: selloTextoX, y: firmaBoxY + 20.5, size: 6.7, font: fontBold, color: colorAzulSuiza });
  page.drawText('Validez legal Art. 124 y 136 TUO Ley N° 27444', { x: selloTextoX, y: firmaBoxY + 9, size: 6.4, font: fontRegular, color: colorTextoSecundario });

  // Pie de página institucional
  page.drawLine({ start: { x: margenX, y: 44 }, end: { x: width - margenX, y: 44 }, thickness: 0.6, color: colorBorde });
  page.drawText('SEDE DIGITAL OFICIAL — IESTP "SUIZA" DE PUCALLPA (RUC 20496155601) · mesadepartes@iestpsuiza.edu.pe', {
    x: margenX,
    y: 33,
    size: 6.7,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('Página 1 de 1 · Folio 0001', { x: width - margenX - 85, y: 33, size: 6.8, font: fontBold, color: colorTextoSecundario });

  const pdfBytes = await pdfDoc.save();
  const ab = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength,
  ) as ArrayBuffer;

  const hashBuffer = await crypto.subtle.digest('SHA-256', ab);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashSha256 = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

  let binary = '';
  const bytes = new Uint8Array(ab);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64Content = btoa(binary);

  return {
    base64Content,
    hashSha256,
    tamanioBytes: pdfBytes.byteLength,
    nombreArchivo: `Solicitud_Digital_FUT_${datos.numeroDocumento}.pdf`,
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
}

export async function generarFutDigitalBase64(input: DatosFutDigitalBase64Input): Promise<string> {
  const res = await generarFutDigitalPdf({
    tipoPersona: input.tipoPersona ?? (input.tipoDocumento === 'RUC' ? 'JURIDICA' : 'NATURAL'),
    tipoDocumento: input.tipoDocumento,
    numeroDocumento: input.numeroDocumento,
    nombreCompleto: input.solicitante,
    correo: input.correo,
    celular: input.celular || 'No registrado',
    direccion: input.direccion || 'Pucallpa - Coronel Portillo, Ucayali',
    procedimientoDenominacion: input.procedimiento,
    asunto: input.asunto,
    cantidadAnexosDocumentales: input.cantidadAnexosDocumentales,
  });
  return res.base64Content;
}
