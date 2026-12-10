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
  dibujarCabeceraSobriaInstitucionalPdf,
  sanitizarTextoWinAnsi,
  envolverLineasPdf,
  INSTITUCION_SISTEMA,
  LEMA_OFICIAL_INST_2026,
} from './institucionalPdf.helper.js';

export interface ItemRequerimientoPdfDto {
  orden: number;
  tipoItem: 'BIEN' | 'SERVICIO';
  nombreBienServicio: string;
  descripcion: string;
  cantidad: number;
  unidadMedida: string;
}

export interface SustentoRequerimientoPdfDto {
  nombreArchivo: string;
  sha256: string;
}

export interface DatosRequerimientoPdf {
  requerimientoId: string;
  documentoInternoId: string;
  codigoBorrador: string;
  numeroDocumento: string | null;
  estado: string;
  etapaAutorizacionEstado: string;
  etapaAbastecimientoEstado: string;
  areaSolicitanteCodigo: string;
  areaSolicitanteNombre: string;
  areaDestinatariaNombre: string | null;
  responsableNombre: string;
  siglaProvisional: string;
  asunto: string;
  justificacion: string;
  prioridad: string;
  observaciones?: string | null;
  observacionRevisionActual?: string | null;
  respuestaObservacionActual?: string | null;
  items: ItemRequerimientoPdfDto[];
  sustentos?: SustentoRequerimientoPdfDto[];
  versionConcurrencia: number;
  fechaDocumento: string | Date;
  sha256Referencia?: string | null;
  plantillaCodigo: string;
  plantillaVersion: number;
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN = 48;
const ANCHO_UTIL = A4_ANCHO - MARGEN * 2;

const NEGRO = rgb(0.06, 0.06, 0.06);
const GRIS_SUAVE = rgb(0.36, 0.36, 0.36);
const BORDE = rgb(0.76, 0.76, 0.76);
const FONDO_HDR = rgb(0.94, 0.94, 0.94);
const BORDE_PROVISIONAL = rgb(0.80, 0.58, 0.16);

function formatearFecha(valor: string | Date): string {
  const f = valor instanceof Date ? valor : new Date(valor);
  const valida = Number.isNaN(f.getTime()) ? new Date() : f;
  return valida.toLocaleDateString('es-PE', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export class RequerimientoInternoPdfService {
  public async generarPdfA4(datos: DatosRequerimientoPdf): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    const logoBytes = cargarLogoInstitucionalPng();
    const logoImg = logoBytes ? await pdfDoc.embedPng(logoBytes).catch(() => undefined) : undefined;

    let page: PDFPage = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
    let y = A4_ALTO - 38;

    const dibujarEncabezado = (esPrimera: boolean) => {
      if (datos.estado === 'BORRADOR') {
        page.drawText('BORRADOR - PROVISIONAL LAB', {
          x: 110,
          y: 350,
          size: 32,
          font: fontBold,
          color: rgb(0.92, 0.93, 0.95),
          rotate: degrees(34),
        });
      }

      if (esPrimera) {
        const { nextY } = dibujarCabeceraSobriaInstitucionalPdf({
          page,
          yTop: y,
          margenX: MARGEN,
          anchoPage: A4_ANCHO,
          fontNormal: fontRegular,
          fontBold,
          fontItalic,
          logoImg,
          areaEmisoraNombre: `${datos.areaSolicitanteNombre} (${datos.areaSolicitanteCodigo})`,
          mostrarDireccion: true,
          lema: LEMA_OFICIAL_INST_2026,
        });
        y = nextY - 10;

        if (process.env.NODE_ENV !== 'production' && process.env.APP_ENV !== 'production') {
          // Banda provisional de laboratorio sobria (borde delgado, cero relleno amarillo pesado)
          page.drawRectangle({
            x: MARGEN,
            y: y - 18,
            width: ANCHO_UTIL,
            height: 18,
            borderColor: BORDE_PROVISIONAL,
            borderWidth: 0.75,
          });
          page.drawText(
            sanitizarTextoWinAnsi(
              `FORMATO PROVISIONAL SIGD_LAB (${datos.plantillaCodigo} v${datos.plantillaVersion}) - PENDIENTE DE APROBACION OFICIAL`,
            ),
            { x: MARGEN + 8, y: y - 12, size: 7.5, font: fontBold, color: rgb(0.48, 0.30, 0.04) },
          );
          y -= 32;
        } else {
          y -= 8;
        }

        page.drawText('REQUERIMIENTO INTERNO DE BIENES Y SERVICIOS', {
          x: MARGEN,
          y,
          size: 12.2,
          font: fontBold,
          color: NEGRO,
        });
        y -= 15;

        const tituloCodigo = datos.numeroDocumento
          ? datos.numeroDocumento
          : `${datos.codigoBorrador} (BORRADOR SIN CORRELATIVO OFICIAL)`;
        page.drawText(sanitizarTextoWinAnsi(tituloCodigo), {
          x: MARGEN,
          y,
          size: 9.5,
          font: fontBold,
          color: NEGRO,
        });
        y -= 10;
      } else {
        page.drawText(
          sanitizarTextoWinAnsi(
            `${datos.numeroDocumento ?? datos.codigoBorrador} (Continuacion)`,
          ),
          { x: MARGEN, y, size: 8.5, font: fontBold, color: GRIS_SUAVE },
        );
        y -= 14;
      }

      page.drawLine({
        start: { x: MARGEN, y },
        end: { x: A4_ANCHO - MARGEN, y },
        thickness: 0.8,
        color: BORDE,
      });
      y -= 14;
    };

    const asegurarEspacio = (necesario: number) => {
      if (y - necesario < 68) {
        page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
        y = A4_ALTO - 42;
        dibujarEncabezado(false);
      }
    };

    const dibujarFilaMetadato = (etiqueta: string, valor: string) => {
      const lineas = envolverLineasPdf(valor, fontRegular, 9, ANCHO_UTIL - 135);
      const alto = Math.max(14, lineas.length * 12);
      asegurarEspacio(alto + 4);
      page.drawText(sanitizarTextoWinAnsi(etiqueta), {
        x: MARGEN,
        y,
        size: 8.8,
        font: fontBold,
        color: GRIS_SUAVE,
      });
      lineas.forEach((ln, idx) => {
        page.drawText(ln, {
          x: MARGEN + 132,
          y: y - idx * 12,
          size: 9,
          font: fontRegular,
          color: NEGRO,
        });
      });
      y -= alto + 2;
    };

    dibujarEncabezado(true);

    dibujarFilaMetadato(
      'UNIDAD DE ORIGEN:',
      `${datos.areaSolicitanteNombre} (${datos.areaSolicitanteCodigo})`,
    );
    dibujarFilaMetadato(
      'DESTINATARIO:',
      datos.areaDestinatariaNombre ||
        'Pendiente de confirmacion institucional (Abastecimiento / Unidad competente)',
    );
    dibujarFilaMetadato('SOLICITANTE:', datos.responsableNombre);
    dibujarFilaMetadato('FECHA:', formatearFecha(datos.fechaDocumento));
    dibujarFilaMetadato('PRIORIDAD / ESTADO:', `${datos.prioridad} · ${datos.estado}`);
    dibujarFilaMetadato('ETAPA AUTORIZACION:', datos.etapaAutorizacionEstado);
    dibujarFilaMetadato('ETAPA ABASTECIMIENTO:', datos.etapaAbastecimientoEstado);
    dibujarFilaMetadato('ASUNTO:', datos.asunto);
    dibujarFilaMetadato(
      'REFERENCIA:',
      `Borrador ${datos.codigoBorrador} | Doc. Interno ${datos.documentoInternoId} | Sigla provisional ${datos.siglaProvisional}`,
    );

    y -= 6;
    asegurarEspacio(48);
    page.drawText('DETALLE DE BIENES Y SERVICIOS SOLICITADOS', {
      x: MARGEN,
      y,
      size: 9.5,
      font: fontBold,
      color: NEGRO,
    });
    y -= 10;

    // Cabecera tabla
    const cols = [26, 52, 128, 174, 52, 67]; // suma = 499 = ANCHO_UTIL
    const headers = ['Nro', 'Tipo', 'Bien / Servicio', 'Descripcion', 'Cant.', 'Unidad'];
    const drawTableHeader = () => {
      asegurarEspacio(24);
      page.drawRectangle({
        x: MARGEN,
        y: y - 18,
        width: ANCHO_UTIL,
        height: 18,
        color: FONDO_HDR,
        borderColor: BORDE,
        borderWidth: 0.7,
      });
      let cx = MARGEN;
      headers.forEach((h, i) => {
        page.drawText(h, { x: cx + 4, y: y - 12.5, size: 8, font: fontBold, color: NEGRO });
        cx += cols[i];
      });
      y -= 18;
    };

    drawTableHeader();

    for (const it of datos.items) {
      const lNom = envolverLineasPdf(it.nombreBienServicio, fontBold, 8, cols[2] - 8);
      const lDesc = envolverLineasPdf(it.descripcion, fontRegular, 8, cols[3] - 8);
      const maxLineas = Math.max(1, lNom.length, lDesc.length);
      const altoFila = maxLineas * 11 + 8;

      if (y - altoFila < 68) {
        page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
        y = A4_ALTO - 42;
        dibujarEncabezado(false);
        drawTableHeader();
      }

      page.drawRectangle({
        x: MARGEN,
        y: y - altoFila,
        width: ANCHO_UTIL,
        height: altoFila,
        borderColor: BORDE,
        borderWidth: 0.6,
      });

      let cx = MARGEN;
      page.drawText(String(it.orden), { x: cx + 5, y: y - 13, size: 8, font: fontRegular, color: NEGRO });
      cx += cols[0];
      page.drawText(it.tipoItem, { x: cx + 4, y: y - 13, size: 8, font: fontBold, color: NEGRO });
      cx += cols[1];
      lNom.forEach((ln, idx) => {
        page.drawText(ln, { x: cx + 4, y: y - 13 - idx * 11, size: 8, font: fontBold, color: NEGRO });
      });
      cx += cols[2];
      lDesc.forEach((ln, idx) => {
        page.drawText(ln, { x: cx + 4, y: y - 13 - idx * 11, size: 8, font: fontRegular, color: NEGRO });
      });
      cx += cols[3];
      page.drawText(String(it.cantidad), { x: cx + 5, y: y - 13, size: 8.2, font: fontBold, color: NEGRO });
      cx += cols[4];
      page.drawText(sanitizarTextoWinAnsi(it.unidadMedida), {
        x: cx + 4,
        y: y - 13,
        size: 8,
        font: fontRegular,
        color: NEGRO,
      });

      y -= altoFila;
    }

    const dibujarSeccionTexto = (titulo: string, contenido: string) => {
      y -= 10;
      asegurarEspacio(32);
      page.drawText(sanitizarTextoWinAnsi(titulo), {
        x: MARGEN,
        y,
        size: 9.2,
        font: fontBold,
        color: NEGRO,
      });
      y -= 13;
      const lineas = envolverLineasPdf(contenido, fontRegular, 9, ANCHO_UTIL - 6);
      for (const ln of lineas) {
        asegurarEspacio(14);
        page.drawText(ln, { x: MARGEN + 4, y, size: 9, font: fontRegular, color: NEGRO });
        y -= 12;
      }
    };

    dibujarSeccionTexto('JUSTIFICACION DEL REQUERIMIENTO', datos.justificacion);

    if (datos.observaciones && datos.observaciones.trim().length > 0) {
      dibujarSeccionTexto('OBSERVACIONES ADICIONALES', datos.observaciones);
    }

    if (datos.observacionRevisionActual) {
      dibujarSeccionTexto('OBSERVACION DE REVISION REGISTRADA', datos.observacionRevisionActual);
    }
    if (datos.respuestaObservacionActual) {
      dibujarSeccionTexto('RESPUESTA DE SUBSANACION DE LA UNIDAD', datos.respuestaObservacionActual);
    }

    if (datos.sustentos && datos.sustentos.length > 0) {
      const listaTxt = datos.sustentos
        .map((s, idx) => `${idx + 1}. ${s.nombreArchivo} (SHA-256: ${s.sha256.slice(0, 16)}...)`)
        .join('\n');
      dibujarSeccionTexto('DOCUMENTOS DE SUSTENTO ADJUNTOS', listaTxt);
    }

    y -= 14;
    asegurarEspacio(40);
    page.drawRectangle({
      x: MARGEN,
      y: y - 30,
      width: ANCHO_UTIL,
      height: 30,
      color: FONDO_HDR,
      borderColor: BORDE,
      borderWidth: 0.7,
    });
    page.drawText(
      'Nota institucional: Sin firmas oficiales emitidas. La aprobacion y atencion de Abastecimiento/Almacen',
      { x: MARGEN + 8, y: y - 12, size: 7.8, font: fontBold, color: GRIS_SUAVE },
    );
    page.drawText(
      'requieren confirmacion institucional expresa de autoridades y unidades competentes.',
      { x: MARGEN + 8, y: y - 23, size: 7.8, font: fontRegular, color: GRIS_SUAVE },
    );

    const paginas = pdfDoc.getPages();
    const totalPaginas = paginas.length;
    paginas.forEach((p, idx) => {
      p.drawLine({
        start: { x: MARGEN, y: 40 },
        end: { x: A4_ANCHO - MARGEN, y: 40 },
        thickness: 0.6,
        color: BORDE,
      });
      p.drawText(
        sanitizarTextoWinAnsi(
          `Trazabilidad REQ: ${datos.requerimientoId} | DOC: ${datos.documentoInternoId} | v${datos.versionConcurrencia}`,
        ),
        { x: MARGEN, y: 27, size: 7.2, font: fontRegular, color: GRIS_SUAVE },
      );
      p.drawText(`Pag. ${idx + 1} de ${totalPaginas}`, {
        x: A4_ANCHO - MARGEN - 50,
        y: 27,
        size: 7.5,
        font: fontBold,
        color: GRIS_SUAVE,
      });
    });

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
  }
}
