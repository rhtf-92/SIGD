import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';

export interface DatosCargoPdf {
  cut: string;
  codigoCargo?: string;
  asunto: string;
  solicitante: string;
  documento: string;
  tipoTramite: string;
  areaResponsable: string;
  canal: string;
  fechaRecepcion: Date;
  fechaLimite: Date;
  folios: number;
  hashSha256: string;
  qrUrlSeguimiento: string;
}

const AZUL = rgb(0.04, 0.16, 0.36);
const AZUL_CLARO = rgb(0.08, 0.35, 0.65);
const GRIS = rgb(0.36, 0.4, 0.45);
const NEGRO = rgb(0.09, 0.11, 0.15);

function limpiar(texto: string): string {
  return texto
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\u00c0-\u00ff]/g, '');
}

function fechaCorta(valor: Date): string {
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Lima',
  }).format(valor);
}

function horaCorta(valor: Date): string {
  return new Intl.DateTimeFormat('es-PE', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Lima',
  }).format(valor);
}

function escribirEnvuelto(
  pagina: PDFPage,
  texto: string,
  opciones: {
    x: number;
    y: number;
    ancho: number;
    tamano: number;
    fuente: PDFFont;
    color?: ReturnType<typeof rgb>;
    interlineado?: number;
  },
): number {
  const palabras = limpiar(texto).split(/\s+/);
  const interlineado = opciones.interlineado ?? opciones.tamano + 4;
  let linea = '';
  let y = opciones.y;

  for (const palabra of palabras) {
    const prueba = linea ? `${linea} ${palabra}` : palabra;
    if (opciones.fuente.widthOfTextAtSize(prueba, opciones.tamano) <= opciones.ancho) {
      linea = prueba;
      continue;
    }
    pagina.drawText(linea, {
      x: opciones.x,
      y,
      size: opciones.tamano,
      font: opciones.fuente,
      color: opciones.color ?? NEGRO,
    });
    y -= interlineado;
    linea = palabra;
  }
  if (linea) {
    pagina.drawText(linea, {
      x: opciones.x,
      y,
      size: opciones.tamano,
      font: opciones.fuente,
      color: opciones.color ?? NEGRO,
    });
    y -= interlineado;
  }
  return y;
}

function campo(
  pagina: PDFPage,
  etiqueta: string,
  valor: string,
  y: number,
  fuenteNormal: PDFFont,
  fuenteNegrita: PDFFont,
): number {
  pagina.drawText(limpiar(etiqueta.toUpperCase()), {
    x: 52,
    y,
    size: 8,
    font: fuenteNegrita,
    color: GRIS,
  });
  pagina.drawText(limpiar(valor), {
    x: 52,
    y: y - 15,
    size: 11,
    font: fuenteNormal,
    color: NEGRO,
  });
  return y - 40;
}

export async function generarCargoPdf(datos: DatosCargoPdf): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage([595.28, 841.89]);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrita = await pdf.embedFont(StandardFonts.HelveticaBold);

  const { width, height } = pagina.getSize();

  pagina.drawRectangle({ x: 0, y: height - 118, width, height: 118, color: AZUL });
  pagina.drawRectangle({ x: 0, y: height - 124, width, height: 6, color: rgb(0.95, 0.72, 0.2) });

  pagina.drawText('SIGD', {
    x: 52,
    y: height - 62,
    size: 26,
    font: negrita,
    color: rgb(1, 1, 1),
  });
  pagina.drawText('INSTITUTO DE EDUCACION SUPERIOR TECNOLOGICO PUBLICO SUIZA', {
    x: 52,
    y: height - 82,
    size: 8.5,
    font: negrita,
    color: rgb(0.82, 0.88, 0.96),
  });
  pagina.drawText('Sistema de Gestion Documentaria - Tramite Electronico', {
    x: 52,
    y: height - 96,
    size: 9,
    font: normal,
    color: rgb(0.82, 0.88, 0.96),
  });

  pagina.drawText('CARGO DE RECEPCION', {
    x: 52,
    y: height - 160,
    size: 18,
    font: negrita,
    color: AZUL,
  });
  pagina.drawText(limpiar(`Canal: ${datos.canal}`), {
    x: 52,
    y: height - 178,
    size: 9.5,
    font: normal,
    color: GRIS,
  });

  pagina.drawRectangle({
    x: 52,
    y: height - 258,
    width: width - 104,
    height: 58,
    color: rgb(0.94, 0.97, 1),
    borderColor: rgb(0.76, 0.85, 0.95),
    borderWidth: 1,
  });
  pagina.drawText('CODIGO UNICO DE TRAMITE (CUT)', {
    x: 68,
    y: height - 220,
    size: 8,
    font: negrita,
    color: GRIS,
  });
  pagina.drawText(limpiar(datos.cut), {
    x: 68,
    y: height - 242,
    size: 21,
    font: negrita,
    color: AZUL_CLARO,
  });
  if (datos.codigoCargo) {
    pagina.drawText(limpiar(`Cargo: ${datos.codigoCargo}`), {
      x: 68,
      y: height - 252,
      size: 8,
      font: normal,
      color: GRIS,
    });
  }

  let y = height - 292;
  y = campo(pagina, 'Solicitante', `${datos.solicitante} (DNI ${datos.documento})`, y, normal, negrita);
  y = campo(pagina, 'Procedimiento TUPA', datos.tipoTramite, y, normal, negrita);
  y = campo(pagina, 'Area responsable', datos.areaResponsable, y, normal, negrita);

  pagina.drawText('ASUNTO', {
    x: 52,
    y,
    size: 8,
    font: negrita,
    color: GRIS,
  });
  y = escribirEnvuelto(pagina, datos.asunto, {
    x: 52,
    y: y - 15,
    ancho: width - 104,
    tamano: 11,
    fuente: normal,
  });
  y -= 12;

  const totalFolios = Number.isFinite(datos.folios)
    ? Math.max(0, Math.trunc(datos.folios))
    : 0;
  const columnas = [
    {
      etiqueta: 'FECHA DE RECEPCION',
      valor: fechaCorta(datos.fechaRecepcion),
      detalle: `Hora: ${horaCorta(datos.fechaRecepcion)}`,
    },
    {
      etiqueta: 'FECHA LIMITE DE ATENCION',
      valor: fechaCorta(datos.fechaLimite),
      detalle: `Hora: ${horaCorta(datos.fechaLimite)}`,
    },
    {
      etiqueta: 'NUMERO DE FOLIOS',
      valor: String(totalFolios),
      detalle: totalFolios === 1 ? 'foja' : 'fojas',
    },
  ];

  const anchoColumna = (width - 104) / 3;
  const paddingColumna = 10;
  const bordeColumnas = rgb(0.82, 0.86, 0.92);
  const columnTop = y + 6;
  const columnBottom = y - 40;

  pagina.drawRectangle({
    x: 52,
    y: columnBottom,
    width: width - 104,
    height: columnTop - columnBottom,
    color: rgb(0.97, 0.98, 1),
    borderColor: bordeColumnas,
    borderWidth: 0.8,
  });
  for (let indice = 1; indice < columnas.length; indice += 1) {
    const x = 52 + indice * anchoColumna;
    pagina.drawLine({
      start: { x, y: columnBottom },
      end: { x, y: columnTop },
      thickness: 0.6,
      color: bordeColumnas,
    });
  }
  columnas.forEach((columna, indice) => {
    const x = 52 + indice * anchoColumna + paddingColumna;
    pagina.drawText(limpiar(columna.etiqueta), {
      x,
      y,
      size: 7,
      font: negrita,
      color: GRIS,
    });
    pagina.drawText(limpiar(columna.valor), {
      x,
      y: y - 16,
      size: 10.5,
      font: negrita,
      color: NEGRO,
    });
    pagina.drawText(limpiar(columna.detalle), {
      x,
      y: y - 29,
      size: 7.5,
      font: normal,
      color: GRIS,
    });
  });
  y = columnBottom - 16;

  const qrPng = await QRCode.toBuffer(datos.qrUrlSeguimiento, {
    type: 'png',
    width: 220,
    margin: 1,
    color: { dark: '#0a295c', light: '#ffffff' },
  });
  const qrImage = await pdf.embedPng(qrPng);

  pagina.drawRectangle({
    x: 52,
    y: y - 150,
    width: width - 104,
    height: 150,
    borderColor: rgb(0.82, 0.86, 0.92),
    borderWidth: 1,
    color: rgb(0.98, 0.99, 1),
  });
  pagina.drawImage(qrImage, { x: 68, y: y - 132, width: 112, height: 112 });

  pagina.drawText('VERIFICACION Y SEGUIMIENTO', {
    x: 198,
    y: y - 30,
    size: 10,
    font: negrita,
    color: AZUL,
  });
  escribirEnvuelto(
    pagina,
    'Escanee el codigo QR o ingrese el CUT en la Consulta Publica para conocer el estado, area responsable y movimientos del expediente.',
    {
      x: 198,
      y: y - 48,
      ancho: width - 270,
      tamano: 9,
      fuente: normal,
      color: NEGRO,
      interlineado: 13,
    },
  );
  pagina.drawText(limpiar(datos.qrUrlSeguimiento), {
    x: 198,
    y: y - 108,
    size: 7.5,
    font: normal,
    color: AZUL_CLARO,
  });
  pagina.drawText('HASH SHA-256 DE SEGURIDAD', {
    x: 198,
    y: y - 126,
    size: 7,
    font: negrita,
    color: GRIS,
  });
  pagina.drawText(limpiar(datos.hashSha256), {
    x: 198,
    y: y - 138,
    size: 6.5,
    font: normal,
    color: GRIS,
  });

  y -= 176;
  pagina.drawLine({
    start: { x: 52, y },
    end: { x: width - 52, y },
    thickness: 0.8,
    color: rgb(0.82, 0.86, 0.92),
  });
  pagina.drawText('Documento generado automaticamente por el SIGD. No requiere firma manuscrita.', {
    x: 52,
    y: y - 18,
    size: 7.5,
    font: normal,
    color: GRIS,
  });
  pagina.drawText('Este cargo acredita la recepcion del expediente y el inicio del computo de plazos.', {
    x: 52,
    y: y - 30,
    size: 7.5,
    font: normal,
    color: GRIS,
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}
