import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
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
 * con el escudo oficial, marca de agua y diseño institucional del IESTP "Suiza" de Pucallpa.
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
  const colorFilaPar = rgb(0.97, 0.98, 1.0);
  const colorBorde = rgb(0.78, 0.83, 0.90);
  const colorBlanco = rgb(1, 1, 1);

  const margenX = 36;
  const anchoUtil = width - margenX * 2;

  // 0. Marco Exterior Institucional Doble (Hoja A4 100% cuadrada)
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

  // 1. Franja Tricolor Institucional Superior (Azul, Guinda/Fucsia, Dorado/Amarillo del IESTP Suiza)
  const yTop = height - 36;
  page.drawRectangle({
    x: margenX,
    y: yTop,
    width: anchoUtil * 0.45,
    height: 4.5,
    color: colorAzulSuiza,
  });
  page.drawRectangle({
    x: margenX + anchoUtil * 0.45,
    y: yTop,
    width: anchoUtil * 0.25,
    height: 4.5,
    color: colorGuindaSuiza,
  });
  page.drawRectangle({
    x: margenX + anchoUtil * 0.70,
    y: yTop,
    width: anchoUtil * 0.30,
    height: 4.5,
    color: colorDoradoSuiza,
  });

  // 2. Incrustar Escudo Oficial del IESTP "Suiza" (Cabecera, Marca de Agua y Sello Inferior)
  let logoEmbed: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  try {
    const logoBytes = await obtenerLogoSuizaPngBytes();
    if (logoBytes && logoBytes.length > 0) {
      logoEmbed = await pdfDoc.embedPng(logoBytes);
    }
  } catch {
    logoEmbed = null;
  }

  // Cabecera Cuadrada en 3 Celdas Cerradas
  const headerH = 66;
  const headerY = yTop - 6 - headerH;
  const colLogoW = 68;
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
    // Escudo en la celda izquierda
    page.drawImage(logoEmbed, {
      x: margenX + 7,
      y: headerY + 6,
      width: 54,
      height: 54,
    });
    // Marca de agua institucional centrada en el documento
    page.drawImage(logoEmbed, {
      x: (width - 240) / 2,
      y: (height - 240) / 2 - 20,
      width: 240,
      height: 240,
      opacity: 0.04,
    });
  } else {
    // Emblema vectorial de respaldo si se ejecuta en entorno sin canvas (tests unitarios)
    page.drawRectangle({
      x: margenX + 8,
      y: headerY + 7,
      width: 52,
      height: 52,
      color: colorAzulSuiza,
      borderColor: colorDoradoSuiza,
      borderWidth: 1.5,
    });
    page.drawText('IESTP', {
      x: margenX + 18,
      y: headerY + 37,
      size: 10,
      font: fontBold,
      color: colorBlanco,
    });
    page.drawText('SUIZA', {
      x: margenX + 18,
      y: headerY + 23,
      size: 10,
      font: fontBold,
      color: colorDoradoSuiza,
    });
  }

  // 3. Membrete Oficial del IESTP "Suiza" de Pucallpa (Centrado en su celda sin desbordar)
  const memX = margenX + colLogoW + 10;
  page.drawText('GOBIERNO REGIONAL DE UCAYALI · DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI', {
    x: memX,
    y: headerY + 51,
    size: 6.8,
    font: fontBold,
    color: colorTextoSecundario,
  });
  page.drawText('INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"', {
    x: memX,
    y: headerY + 37,
    size: 9.8,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('R.D. N° 0778-2006-ED · Revalidado R.D. N° 0507-2006-ED · RUC: 20496155601', {
    x: memX,
    y: headerY + 24,
    size: 7.5,
    font: fontBold,
    color: colorVerdeSuiza,
  });
  page.drawText('Av. Túpac Amaru Km. 4.200, Pucallpa — Coronel Portillo, Ucayali · SIGD 2026', {
    x: memX,
    y: headerY + 11,
    size: 6.8,
    font: fontRegular,
    color: colorTextoSecundario,
  });

  // Recuadro derecho de Folio Oficial N° 001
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
    y: headerY + 22,
    width: folioBoxW,
    height: 21,
    color: colorAzulSuiza,
  });
  page.drawText('R.U.C. 20496155601', {
    x: folioBoxX + 16,
    y: headerY + 50,
    size: 8.2,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('FUT DIGITAL · TUPA', {
    x: folioBoxX + 15,
    y: headerY + 29,
    size: 8,
    font: fontBold,
    color: colorBlanco,
  });
  page.drawText('FOLIO N° 0001', {
    x: folioBoxX + 24,
    y: headerY + 8,
    size: 8.5,
    font: fontBold,
    color: colorVerdeSuiza,
  });

  const sepY = headerY - 6;
  page.drawLine({
    start: { x: margenX, y: sepY },
    end: { x: width - margenX, y: sepY },
    thickness: 1.4,
    color: colorAzulSuiza,
  });
  page.drawLine({
    start: { x: margenX, y: sepY - 2.5 },
    end: { x: width - margenX, y: sepY - 2.5 },
    thickness: 0.7,
    color: colorDoradoSuiza,
  });

  // 4. Banner Principal del Formulario Único de Trámite (FUT)
  const bannerY = sepY - 46;
  const bannerH = 38;
  page.drawRectangle({
    x: margenX,
    y: bannerY,
    width: anchoUtil,
    height: bannerH,
    color: colorAzulSuiza,
  });
  page.drawRectangle({
    x: margenX,
    y: bannerY,
    width: 5,
    height: bannerH,
    color: colorDoradoSuiza,
  });
  page.drawText('FORMULARIO ÚNICO DE TRÁMITE DIGITAL (FUT) — SOLICITUD FORMAL', {
    x: margenX + 16,
    y: bannerY + 22,
    size: 10.5,
    font: fontBold,
    color: colorBlanco,
  });
  page.drawText('Base Legal: Art. 124 y Art. 113 del TUO de la Ley N° 27444 (LPAG) · Ley N° 30512 · TUPA 2026 IESTP "Suiza"', {
    x: margenX + 16,
    y: bannerY + 8,
    size: 7.4,
    font: fontRegular,
    color: rgb(0.84, 0.91, 1.0),
  });

  const fechaStr = new Date().toLocaleString('es-PE', {
    dateStyle: 'long',
    timeStyle: 'medium',
  });

  let y = bannerY - 18;
  page.drawText(`Fecha y Hora de Emisión Digital: ${fechaStr}`, {
    x: margenX,
    y,
    size: 8.2,
    font: fontBold,
    color: colorTextoSecundario,
  });
  page.drawText('Autoridad Destinataria: DIRECCIÓN GENERAL DEL IESTP "SUIZA" DE PUCALLPA', {
    x: width - margenX - 275,
    y,
    size: 8,
    font: fontBold,
    color: colorAzulSuiza,
  });

  // Función auxiliar para dibujar secciones con tabla formal
  const dibujarCabeceraSeccion = (titulo: string, posY: number): number => {
    page.drawRectangle({
      x: margenX,
      y: posY - 20,
      width: anchoUtil,
      height: 20,
      color: colorFondoEncabezado,
      borderColor: colorAzulSuiza,
      borderWidth: 0.7,
    });
    page.drawRectangle({
      x: margenX,
      y: posY - 20,
      width: 4,
      height: 20,
      color: colorAzulSuiza,
    });
    page.drawText(titulo, {
      x: margenX + 10,
      y: posY - 14,
      size: 8.8,
      font: fontBold,
      color: colorAzulSuiza,
    });
    return posY - 20;
  };

  // 5. SECCIÓN I: DATOS DEL ADMINISTRADO (SOLICITANTE)
  y = dibujarCabeceraSeccion('I. DATOS DEL ADMINISTRADO (SOLICITANTE)', y - 10);

  const filasSolicitante: Array<[string, string]> = [
    ['TIPO DE PERSONA:', datos.tipoPersona === 'JURIDICA' ? 'PERSONA JURÍDICA / ENTIDAD' : 'PERSONA NATURAL (ESTUDIANTE / EGRESADO / CIUDADANO)'],
    ['NOMBRES Y APELLIDOS / RAZÓN SOCIAL:', datos.nombreCompleto || 'No especificado'],
    [`DOCUMENTO DE IDENTIDAD (${datos.tipoDocumento}):`, datos.numeroDocumento || 'No especificado'],
    ['CORREO ELECTRÓNICO NOTIFICABLE:', datos.correo || 'No especificado'],
    ['TELÉFONO / CELULAR DE CONTACTO:', datos.celular || 'No registrado'],
    ['DOMICILIO / DIRECCIÓN DECLARADA:', datos.direccion || 'Pucallpa — Coronel Portillo, Ucayali'],
  ];

  const colLabelW = 185;
  for (let i = 0; i < filasSolicitante.length; i++) {
    const [etiqueta, valor] = filasSolicitante[i];
    const rowH = 20;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawLine({
      start: { x: margenX + colLabelW, y },
      end: { x: margenX + colLabelW, y: y - rowH },
      thickness: 0.5,
      color: colorBorde,
    });
    page.drawText(etiqueta, {
      x: margenX + 8,
      y: y - 13.5,
      size: 7.8,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(valor.slice(0, 75), {
      x: margenX + colLabelW + 8,
      y: y - 13.5,
      size: 8.4,
      font: i === 1 || i === 2 ? fontBold : fontRegular,
      color: colorTextoPrincipal,
    });
    y -= rowH;
  }

  // 6. SECCIÓN II: PROCEDIMIENTO TUPA Y PETITORIO CONCRETO
  y = dibujarCabeceraSeccion('II. PROCEDIMIENTO Y PETITORIO CONCRETO (CATÁLOGO TUPA 2026 — IESTP "SUIZA")', y - 14);

  const filasProc: Array<[string, string]> = [
    ['PROCEDIMIENTO TUPA SELECCIONADO:', datos.procedimientoDenominacion.slice(0, 78)],
    ['CANAL DE INGRESO Y MODALIDAD:', 'Mesa de Partes Digital — Foliación Continua Automática (SIGD 2026)'],
  ];

  for (let i = 0; i < filasProc.length; i++) {
    const [etiqueta, valor] = filasProc[i];
    const rowH = 21;
    page.drawRectangle({
      x: margenX,
      y: y - rowH,
      width: anchoUtil,
      height: rowH,
      color: i % 2 === 0 ? colorBlanco : colorFilaPar,
      borderColor: colorBorde,
      borderWidth: 0.5,
    });
    page.drawLine({
      start: { x: margenX + colLabelW, y },
      end: { x: margenX + colLabelW, y: y - rowH },
      thickness: 0.5,
      color: colorBorde,
    });
    page.drawText(etiqueta, {
      x: margenX + 8,
      y: y - 14,
      size: 7.8,
      font: fontBold,
      color: colorAzulSuiza,
    });
    page.drawText(valor, {
      x: margenX + colLabelW + 8,
      y: y - 14,
      size: 8.4,
      font: i === 0 ? fontBold : fontRegular,
      color: colorTextoPrincipal,
    });
    y -= rowH;
  }

  // Recuadro de Fundamentación del Petitorio
  const petitorioH = 62;
  page.drawRectangle({
    x: margenX,
    y: y - petitorioH,
    width: anchoUtil,
    height: petitorioH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.5,
  });
  page.drawText('FUNDAMENTACIÓN DEL PETITORIO / SUMILLA FORMAL DE LA SOLICITUD:', {
    x: margenX + 8,
    y: y - 13,
    size: 7.8,
    font: fontBold,
    color: colorAzulSuiza,
  });

  const textoAsunto = (datos.asunto || datos.procedimientoDenominacion).trim();
  const lineasAsunto = textoAsunto.match(/.{1,88}/g) || [textoAsunto];
  let yAsunto = y - 27;
  for (const linea of lineasAsunto.slice(0, 3)) {
    page.drawText(linea, {
      x: margenX + 12,
      y: yAsunto,
      size: 8.6,
      font: fontRegular,
      color: colorTextoPrincipal,
    });
    yAsunto -= 12;
  }
  y -= petitorioH;

  // 7. SECCIÓN III: DECLARACIÓN JURADA Y CONSTANCIA DE FOLIACIÓN DIGITAL
  y = dibujarCabeceraSeccion('III. DECLARACIÓN JURADA DE VERACIDAD Y CONSTANCIA DE FOLIACIÓN DIGITAL', y - 14);

  const declH = 66;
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
      ? `2. El administrado adjunta ${datos.cantidadAnexosDocumentales} documento(s) sustentatorio(s) en formato PDF exigidos por el TUPA 2026 (Folios 002 en adelante).`
      : '2. La presente solicitud digital constituye el Formulario Único de Trámite (FUT) oficial suscrito electrónicamente por el solicitante.';

  const declaraciones = [
    '1. El administrado declara bajo juramento la autenticidad de los datos y documentos consignados en la presente solicitud,',
    '   sujetándose al Principio de Presunción de Veracidad (Art. IV, numeral 1.7 y Art. 51 del TUO de la Ley N° 27444 - LPAG).',
    textoPunto2,
    '3. Autorizo expresamente la notificación electrónica en mi Casilla Digital SIGD y correo declarado (Art. 20.4 TUO Ley N° 27444).',
    '4. Este documento generado digitalmente constituye la Solicitud Principal formal y corresponde al Folio N° 001 del expediente.',
  ];

  let yDecl = y - 13;
  for (const linea of declaraciones) {
    page.drawText(linea, {
      x: margenX + 8,
      y: yDecl,
      size: 7.6,
      font: fontRegular,
      color: colorTextoPrincipal,
    });
    yDecl -= 11.5;
  }
  y -= declH;

  // 8. Recuadro de Firma del Solicitante y Sello de Recepción Digital IESTP "Suiza"
  const firmaBoxH = 74;
  const firmaBoxY = y - 14 - firmaBoxH;
  page.drawRectangle({
    x: margenX,
    y: firmaBoxY,
    width: anchoUtil * 0.48,
    height: firmaBoxH,
    color: colorBlanco,
    borderColor: colorBorde,
    borderWidth: 0.7,
  });
  // Estampa Gráfica de Suscripción Digital del Solicitante (Formato IOFE / LPAG)
  page.drawRectangle({
    x: margenX + 10,
    y: firmaBoxY + 42,
    width: anchoUtil * 0.48 - 20,
    height: 26,
    color: colorFondoEncabezado,
    borderColor: colorAzulSuiza,
    borderWidth: 0.5,
  });
  page.drawText('FIRMADO / SUSCRITO DIGITALMENTE POR:', {
    x: margenX + 14,
    y: firmaBoxY + 60,
    size: 5.5,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText(`${datos.nombreCompleto.slice(0, 36).toUpperCase()} (${datos.tipoDocumento}: ${datos.numeroDocumento})`, {
    x: margenX + 14,
    y: firmaBoxY + 52.5,
    size: 5.8,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  page.drawText('Motivo: Soy el autor del documento (Solicitud FUT Digital · Art. 113 LPAG)', {
    x: margenX + 14,
    y: firmaBoxY + 45.5,
    size: 5.2,
    font: fontRegular,
    color: colorVerdeSuiza,
  });
  // Rúbrica caligráfica vectorial sobre la línea de firma
  const fx = margenX + 54;
  const fy = firmaBoxY + 27;
  page.drawLine({ start: { x: fx, y: fy + 1 }, end: { x: fx + 24, y: fy + 12 }, thickness: 1.2, color: colorAzulSuiza });
  page.drawLine({ start: { x: fx + 24, y: fy + 12 }, end: { x: fx + 42, y: fy + 3 }, thickness: 1.1, color: colorAzulSuiza });
  page.drawLine({ start: { x: fx + 42, y: fy + 3 }, end: { x: fx + 68, y: fy + 13 }, thickness: 1.2, color: colorAzulSuiza });
  page.drawLine({ start: { x: fx + 68, y: fy + 13 }, end: { x: fx + 86, y: fy + 4 }, thickness: 1.1, color: colorAzulSuiza });
  page.drawLine({ start: { x: fx + 86, y: fy + 4 }, end: { x: fx + 122, y: fy + 10 }, thickness: 1.2, color: colorAzulSuiza });
  page.drawLine({ start: { x: fx + 12, y: fy + 2 }, end: { x: fx + 112, y: fy + 5 }, thickness: 0.7, color: colorAzulSuiza });

  page.drawLine({
    start: { x: margenX + 24, y: firmaBoxY + 25 },
    end: { x: margenX + anchoUtil * 0.48 - 24, y: firmaBoxY + 25 },
    thickness: 0.7,
    color: colorAzulSuiza,
  });
  page.drawText(datos.nombreCompleto.slice(0, 38).toUpperCase(), {
    x: margenX + 24,
    y: firmaBoxY + 15,
    size: 7.4,
    font: fontBold,
    color: colorTextoPrincipal,
  });
  page.drawText(`${datos.tipoDocumento}: ${datos.numeroDocumento} · Firma Digital del Solicitante`, {
    x: margenX + 24,
    y: firmaBoxY + 6,
    size: 6.8,
    font: fontRegular,
    color: colorTextoSecundario,
  });

  // Sello Institucional de Mesa de Partes Digital con Escudo del IESTP Suiza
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
  page.drawRectangle({
    x: selloX,
    y: firmaBoxY,
    width: 4,
    height: firmaBoxH,
    color: colorVerdeSuiza,
  });

  if (logoEmbed) {
    page.drawImage(logoEmbed, {
      x: selloX + 10,
      y: firmaBoxY + 15,
      width: 44,
      height: 44,
    });
  }

  const selloTextoX = logoEmbed ? selloX + 60 : selloX + 12;
  page.drawText('IESTP "SUIZA" DE PUCALLPA', {
    x: selloTextoX,
    y: firmaBoxY + 54,
    size: 8.5,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('SELLO DE RECEPCIÓN DIGITAL · MESA DE PARTES', {
    x: selloTextoX,
    y: firmaBoxY + 42,
    size: 7.2,
    font: fontBold,
    color: colorVerdeSuiza,
  });
  page.drawText('RUC: 20496155601 · R.D. N° 0778-2006-ED', {
    x: selloTextoX,
    y: firmaBoxY + 30,
    size: 7,
    font: fontRegular,
    color: colorTextoPrincipal,
  });
  page.drawText('Foliación Continua AGN: FOLIO N° 0001 VERIFICADO', {
    x: selloTextoX,
    y: firmaBoxY + 19,
    size: 7,
    font: fontBold,
    color: colorAzulSuiza,
  });
  page.drawText('Validez legal conforme al Art. 136 TUO Ley N° 27444', {
    x: selloTextoX,
    y: firmaBoxY + 8,
    size: 6.6,
    font: fontRegular,
    color: colorTextoSecundario,
  });

  // 9. Pie de página institucional
  page.drawLine({
    start: { x: margenX, y: 46 },
    end: { x: width - margenX, y: 46 },
    thickness: 0.6,
    color: colorBorde,
  });
  page.drawText(
    'DOCUMENTO EMITIDO POR LA SEDE DIGITAL OFICIAL — IESTP "SUIZA" DE PUCALLPA (RUC 20496155601) · SIGD 2026',
    {
      x: margenX,
      y: 34,
      size: 7,
      font: fontBold,
      color: colorAzulSuiza,
    },
  );
  page.drawText('Página 1 de 1 · Folio 0001', {
    x: width - margenX - 85,
    y: 34,
    size: 7,
    font: fontBold,
    color: colorTextoSecundario,
  });

  const pdfBytes = await pdfDoc.save();
  const ab = pdfBytes.buffer.slice(
    pdfBytes.byteOffset,
    pdfBytes.byteOffset + pdfBytes.byteLength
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
    direccion: input.direccion || 'Pucallpa — Coronel Portillo, Ucayali',
    procedimientoDenominacion: input.procedimiento,
    asunto: input.asunto,
    cantidadAnexosDocumentales: input.cantidadAnexosDocumentales,
  });
  return res.base64Content;
}

