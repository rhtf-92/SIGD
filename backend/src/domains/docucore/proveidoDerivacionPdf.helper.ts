import { rgb } from 'pdf-lib';
import {
  A4InstitutionalDocBuilder,
  COLOR_BORDE,
  COLOR_SECUNDARIO,
  COLOR_TEXTO,
  INSTITUCION_SIGLA,
  envolverLineasPdf,
  sanitizarTextoWinAnsi,
} from './institucionalPdf.helper.js';

export interface DocumentoVinculadoProveidoPdf {
  nombreArchivo: string;
  tipoDocumental: string;
  folios: string | null;
  sha256: string | null;
}

export interface DatosProveidoDerivacionPdf {
  modo: 'VISTA_PREVIA' | 'EMITIDO';
  numeroDocumento: string | null;
  codigoVerificacion: string | null;
  expedienteCut: string;
  procedimientoTupaCodigo: string | null;
  procedimientoTupaNombre: string | null;
  areaRemitenteCodigo: string;
  areaRemitenteNombre: string;
  remitenteNombre: string;
  remitenteRol: string;
  remitenteCargo: string;
  areaDestinatariaCodigo: string;
  areaDestinatariaNombre: string;
  destinatarioNombre: string | null;
  destinatarioCargo: string | null;
  fechaEmisionIso: string | null;
  asunto: string;
  instruccion: string;
  documentosVinculados: DocumentoVinculadoProveidoPdf[];
  estadoRecepcion:
    | 'BORRADOR_VISTA_PREVIA'
    | 'EN_TRANSITO_PENDIENTE_RECEPCION'
    | 'RECEPCIONADO';
  recepcionResumen?: {
    receptorNombre: string;
    receptorCargo: string;
    receptorRol: string;
    areaReceptoraNombre: string;
    fechaRecepcionIso: string;
    codigoAcuse: string;
  } | null;
}

function formatearFechaHoraLima(iso: string | null | undefined): string {
  if (!iso) return 'Pendiente de emisión';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(fecha);
  } catch {
    return fecha.toISOString();
  }
}

function etiquetaEstadoRecepcion(estado: DatosProveidoDerivacionPdf['estadoRecepcion']): string {
  switch (estado) {
    case 'BORRADOR_VISTA_PREVIA':
      return 'BORRADOR EN VISTA PREVIA (NO ENVIADO)';
    case 'EN_TRANSITO_PENDIENTE_RECEPCION':
      return 'EN TRÁNSITO — PENDIENTE DE RECEPCIÓN EN DESTINO';
    case 'RECEPCIONADO':
      return 'RECEPCIONADO CON ACUSE INTERNO';
  }
}

/**
 * Renderiza en formato A4 el Proveído de Derivación Institucional (PROVEIDO_A4_V1)
 * con membrete del IESTP "Suiza", metadatos autocompletados, instrucción motivada,
 * relación de actuados vinculados y estado de recepción.
 */
export async function renderizarProveidoDerivacionA4(
  datos: DatosProveidoDerivacionPdf,
): Promise<Buffer> {
  const esVistaPrevia = datos.modo === 'VISTA_PREVIA';
  const codigoRef = esVistaPrevia
    ? 'BORRADOR — SIN CORRELATIVO'
    : datos.numeroDocumento || 'PROVEÍDO EMITIDO';

  const builder = await A4InstitutionalDocBuilder.create({
    tituloDocumento: 'PROVEÍDO DE DERIVACIÓN',
    subtituloDocumento: 'ACTUACIÓN INTERNA DE IMPULSO PROCEDIMENTAL (PROVEIDO_A4_V1)',
    unidadEmisora: `${datos.areaRemitenteNombre} (${datos.areaRemitenteCodigo})`,
    codigoReferencia: codigoRef,
    fechaEmisionTexto: esVistaPrevia
      ? 'Borrador sin emisión oficial'
      : `Emitido: ${formatearFechaHoraLima(datos.fechaEmisionIso)}`,
    metadataTitle: `${codigoRef} - ${datos.expedienteCut}`,
  });

  if (esVistaPrevia) {
    builder.drawNoticeBox(
      'VISTA PREVIA DE BORRADOR — CORRELATIVO AÚN NO ASIGNADO',
      [
        'Este documento es una vista previa previa a la confirmación de la derivación. No ha consumido número correlativo ni generado registro definitivo en base de datos.',
        'El correlativo único institucional se asignará únicamente cuando el operador confirme la derivación.',
      ],
      'warn',
    );
  }

  builder.drawSectionTitle('1. IDENTIFICACIÓN DEL EXPEDIENTE Y RUTA DE DERIVACIÓN');

  const destinoPersonalTexto = datos.destinatarioNombre
    ? datos.destinatarioCargo
      ? `${datos.destinatarioNombre} — ${datos.destinatarioCargo}`
      : datos.destinatarioNombre
    : datos.destinatarioCargo || `Responsable / Jefatura de ${datos.areaDestinatariaNombre}`;

  const procedimientoTexto = datos.procedimientoTupaNombre
    ? datos.procedimientoTupaCodigo
      ? `[${datos.procedimientoTupaCodigo}] ${datos.procedimientoTupaNombre}`
      : datos.procedimientoTupaNombre
    : 'Trámite institucional general';

  builder.drawKeyValueTable([
    {
      label: 'N.º de Proveído',
      value: esVistaPrevia
        ? 'BORRADOR — Se asignará correlativo al confirmar emisión'
        : datos.numeroDocumento || 'Por asignar',
      highlight: true,
    },
    { label: 'Código Único de Trámite (CUT)', value: datos.expedienteCut, highlight: true },
    { label: 'Procedimiento TUPA', value: procedimientoTexto },
    {
      label: 'Área Remitente',
      value: `${datos.areaRemitenteNombre} (${datos.areaRemitenteCodigo})`,
    },
    {
      label: 'Remitente (Nombre / Cargo / Rol)',
      value: `${datos.remitenteNombre} · ${datos.remitenteCargo} · Rol: ${datos.remitenteRol}`,
    },
    {
      label: 'Área Destinataria',
      value: `${datos.areaDestinatariaNombre} (${datos.areaDestinatariaCodigo})`,
    },
    { label: 'Destinatario Institucional', value: destinoPersonalTexto },
    {
      label: 'Fecha y Hora de Emisión',
      value: esVistaPrevia ? 'Pendiente de confirmación' : formatearFechaHoraLima(datos.fechaEmisionIso),
    },
    { label: 'Estado de Recepción', value: etiquetaEstadoRecepcion(datos.estadoRecepcion) },
    {
      label: 'ID Verificación / Trazabilidad',
      value: datos.codigoVerificacion || 'PENDIENTE DE EMISIÓN',
      mono: true,
    },
  ]);

  builder.drawSectionTitle('2. ASUNTO Y DISPOSICIÓN DE DERIVACIÓN');
  builder.drawParagraph(`Asunto: ${datos.asunto || 'Derivación de expediente administrativo'}`, {
    bold: true,
    size: 9.2,
  });
  builder.drawParagraph(datos.instruccion || 'Se deriva el expediente para su atención conforme a sus competencias.', {
    size: 9.0,
  });

  builder.drawSectionTitle('3. DOCUMENTOS VINCULADOS AL EXPEDIENTE');
  if (datos.documentosVinculados.length === 0) {
    builder.drawParagraph(
      'El expediente no registra documentos adjuntos digitales adicionales en esta etapa.',
      { size: 8.6 },
    );
  } else {
    const colWidths = [26, 210, 110, 74, 79]; // suma = 499pt (~ANCHO_CONTENIDO = 499.28)
    const headers = ['N.°', 'Documento', 'Tipo Documental', 'Folios', 'Huella SHA-256'];
    const marginX = 48;
    const headerH = 20;

    const pageRef = () => (builder as unknown as { page: import('pdf-lib').PDFPage; y: number });
    builder.ensureSpace(headerH + 26);

    const drawHeaderRow = () => {
      const state = pageRef();
      const bottomY = state.y - headerH;
      const totalTableW = colWidths.reduce((a, b) => a + b, 0);
      state.page.drawRectangle({
        x: marginX,
        y: bottomY,
        width: totalTableW,
        height: headerH,
        borderColor: rgb(0.15, 0.17, 0.20),
        borderWidth: 0.75,
      });
      let cx = marginX;
      headers.forEach((h, idx) => {
        if (idx > 0) {
          state.page.drawLine({
            start: { x: cx, y: bottomY },
            end: { x: cx, y: bottomY + headerH },
            thickness: 0.5,
            color: COLOR_BORDE,
          });
        }
        state.page.drawText(sanitizarTextoWinAnsi(h.toUpperCase()), {
          x: cx + 5,
          y: bottomY + 6.5,
          size: 7.3,
          font: builder.fontBold,
          color: rgb(0, 0, 0),
        });
        cx += colWidths[idx];
      });
      state.y = bottomY;
    };

    drawHeaderRow();

    for (let i = 0; i < datos.documentosVinculados.length; i += 1) {
      const docItem = datos.documentosVinculados[i];
      const shaCorto = docItem.sha256 ? `${docItem.sha256.slice(0, 12)}...` : 'No registrado';
      const celdas = [
        String(i + 1),
        docItem.nombreArchivo || 'Documento adjunto',
        docItem.tipoDocumental || 'Documento',
        docItem.folios || 'Sin foliar',
        shaCorto,
      ];
      const lineasPorCol = celdas.map((val, cIdx) =>
        envolverLineasPdf(val, cIdx === 4 ? builder.fontMono : builder.fontNormal, 7.6, colWidths[cIdx] - 10),
      );
      const maxLineas = Math.max(...lineasPorCol.map((l) => l.length));
      const rowH = maxLineas * 10.5 + 9;
      const beforeY = pageRef().y;
      builder.ensureSpace(rowH + 4);
      if (pageRef().y > beforeY) {
        drawHeaderRow();
      }

      const state = pageRef();
      const bottomY = state.y - rowH;
      state.page.drawRectangle({
        x: marginX,
        y: bottomY,
        width: colWidths.reduce((a, b) => a + b, 0),
        height: rowH,
        borderColor: COLOR_BORDE,
        borderWidth: 0.5,
      });

      let cx = marginX;
      for (let cIdx = 0; cIdx < colWidths.length; cIdx += 1) {
        if (cIdx > 0) {
          state.page.drawLine({
            start: { x: cx, y: bottomY },
            end: { x: cx, y: bottomY + rowH },
            thickness: 0.5,
            color: COLOR_BORDE,
          });
        }
        const fontCell = cIdx === 4 ? builder.fontMono : builder.fontNormal;
        lineasPorCol[cIdx].forEach((ln, lIdx) => {
          state.page.drawText(ln, {
            x: cx + 5,
            y: bottomY + rowH - 12 - lIdx * 10.5,
            size: 7.5,
            font: fontCell,
            color: cIdx === 4 ? COLOR_SECUNDARIO : COLOR_TEXTO,
          });
        });
        cx += colWidths[cIdx];
      }
      state.y = bottomY;
    }
    pageRef().y -= 10;
  }

  if (datos.estadoRecepcion === 'RECEPCIONADO' && datos.recepcionResumen) {
    builder.drawSectionTitle('4. CONSTANCIA DE RECEPCIÓN EN UNIDAD DESTINATARIA');
    builder.drawKeyValueTable([
      { label: 'Código de Acuse Interno', value: datos.recepcionResumen.codigoAcuse, mono: true, highlight: true },
      { label: 'Área Receptora', value: datos.recepcionResumen.areaReceptoraNombre },
      {
        label: 'Recibido Por',
        value: `${datos.recepcionResumen.receptorNombre} · ${datos.recepcionResumen.receptorCargo} · Rol: ${datos.recepcionResumen.receptorRol}`,
      },
      { label: 'Fecha y Hora de Recepción', value: formatearFechaHoraLima(datos.recepcionResumen.fechaRecepcionIso) },
    ]);
  }

  builder.drawNoticeBox(
    'TRAZABILIDAD Y VALIDEZ DOCUMENTAL INTERNA',
    [
      esVistaPrevia
        ? 'Documento en estado BORRADOR generado únicamente para verificación previa del remitente.'
        : `Actuación interna registrada con identificador ${datos.codigoVerificacion ?? 'SIGD'} en el expediente ${datos.expedienteCut}.`,
      'Este proveído constituye una actuación administrativa interna de impulso procedimental en el SIGD y no reemplaza ni simula una firma digital criptográfica PKI RENIEC.',
    ],
    esVistaPrevia ? 'warn' : 'legal',
  );

  builder.drawSignatureBlock(
    datos.remitenteCargo,
    datos.remitenteNombre,
    `${datos.areaRemitenteNombre} — ${INSTITUCION_SIGLA}`,
  );

  return builder.finalize(
    `${INSTITUCION_SIGLA} · Proveído de Derivación · ${datos.expedienteCut} · ${esVistaPrevia ? 'VISTA PREVIA' : datos.codigoVerificacion ?? ''}`,
  );
}
