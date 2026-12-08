import {
  A4InstitutionalDocBuilder,
  INSTITUCION_SIGLA,
} from './institucionalPdf.helper.js';

export interface DatosAcuseRecepcionInternaPdf {
  codigoAcuse: string;
  expedienteCut: string;
  procedimientoTupaNombre: string | null;
  movimientoRecepcionId: string;
  movimientoDerivacionId: string | null;
  fechaHoraRecepcionIso: string;
  estadoAnterior: string;
  estadoNuevo: string;
  areaOrigenCodigo: string | null;
  areaOrigenNombre: string | null;
  remitenteNombre: string | null;
  remitenteRol: string | null;
  remitenteCargo: string | null;
  fechaHoraDerivacionIso: string | null;
  areaReceptoraCodigo: string;
  areaReceptoraNombre: string;
  receptorUsuarioId: string;
  receptorNombre: string;
  receptorRol: string;
  receptorCargo: string;
  proveidoNumero: string | null;
  proveidoAsunto: string | null;
  proveidoSha256: string | null;
  observacionRecepcion: string | null;
  documentosRecibidos: Array<{
    nombreArchivo: string;
    tipoDocumental: string;
    folios: string | null;
  }>;
}

function formatearFechaLima(iso: string | null | undefined): string {
  if (!iso) return 'No registrado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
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
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

/**
 * Renderiza el Acuse / Cargo Electrónico de Recepción Interna generado cuando
 * la unidad destinataria recepciona formalmente un expediente derivado y su proveído.
 */
export async function renderizarAcuseRecepcionInternaA4(
  datos: DatosAcuseRecepcionInternaPdf,
): Promise<Buffer> {
  const builder = await A4InstitutionalDocBuilder.create({
    tituloDocumento: 'ACUSE ELECTRÓNICO DE RECEPCIÓN INTERNA',
    subtituloDocumento: 'CARGO DE ENTREGA Y RECEPCIÓN DOCUMENTAL ENTRE UNIDADES ORGÁNICAS',
    unidadEmisora: `${datos.areaReceptoraNombre} (${datos.areaReceptoraCodigo})`,
    codigoReferencia: datos.codigoAcuse,
    fechaEmisionTexto: `Recepcionado: ${formatearFechaLima(datos.fechaHoraRecepcionIso)}`,
    metadataTitle: `${datos.codigoAcuse} - ${datos.expedienteCut}`,
  });

  builder.drawSectionTitle('1. CONSTANCIA DE RECEPCIÓN EN ÁREA DE DESTINO');
  builder.drawKeyValueTable([
    { label: 'Código de Acuse Electrónico', value: datos.codigoAcuse, mono: true, highlight: true },
    { label: 'Código Único de Trámite (CUT)', value: datos.expedienteCut, highlight: true },
    {
      label: 'Procedimiento TUPA',
      value: datos.procedimientoTupaNombre || 'Trámite institucional',
    },
    {
      label: 'Área Receptora',
      value: `${datos.areaReceptoraNombre} (${datos.areaReceptoraCodigo})`,
    },
    {
      label: 'Receptor Autenticado',
      value: `${datos.receptorNombre} · Cargo: ${datos.receptorCargo} · Rol: ${datos.receptorRol}`,
    },
    {
      label: 'Fecha y Hora de Recepción',
      value: formatearFechaLima(datos.fechaHoraRecepcionIso),
    },
    {
      label: 'Transición de Estado RutaDoc',
      value: `${datos.estadoAnterior} -> ${datos.estadoNuevo}`,
    },
    {
      label: 'ID Movimiento Recepción',
      value: datos.movimientoRecepcionId,
      mono: true,
    },
  ]);

  builder.drawSectionTitle('2. ORIGEN Y PROVEÍDO DE DERIVACIÓN ASOCIADO');
  builder.drawKeyValueTable([
    {
      label: 'Área Remitente',
      value: datos.areaOrigenNombre
        ? `${datos.areaOrigenNombre}${datos.areaOrigenCodigo ? ` (${datos.areaOrigenCodigo})` : ''}`
        : 'No especificada',
    },
    {
      label: 'Remitente de la Derivación',
      value: datos.remitenteNombre
        ? `${datos.remitenteNombre}${datos.remitenteCargo ? ` · ${datos.remitenteCargo}` : ''}${datos.remitenteRol ? ` · Rol: ${datos.remitenteRol}` : ''}`
        : 'Operador de unidad remitente',
    },
    {
      label: 'Fecha y Hora de Derivación',
      value: formatearFechaLima(datos.fechaHoraDerivacionIso),
    },
    {
      label: 'Proveído Asociado',
      value: datos.proveidoNumero || 'Sin documento de proveído emitido',
      highlight: Boolean(datos.proveidoNumero),
    },
    {
      label: 'Asunto del Proveído',
      value: datos.proveidoAsunto || 'Derivación interna de expediente',
    },
    {
      label: 'SHA-256 del Proveído',
      value: datos.proveidoSha256 || 'No aplica',
      mono: true,
    },
    ...(datos.observacionRecepcion
      ? [{ label: 'Observación de Recepción', value: datos.observacionRecepcion }]
      : []),
  ]);

  builder.drawSectionTitle('3. DOCUMENTOS ADJUNTOS RECIBIDOS');
  if (datos.documentosRecibidos.length === 0) {
    builder.drawParagraph('No se registran documentos adjuntos en el expediente al momento de la recepción.', {
      size: 8.6,
    });
  } else {
    datos.documentosRecibidos.forEach((docItem, idx) => {
      builder.drawParagraph(
        `${idx + 1}. ${docItem.nombreArchivo} — ${docItem.tipoDocumental}${docItem.folios ? ` (${docItem.folios})` : ''}`,
        { size: 8.5, indent: 6 },
      );
    });
  }

  builder.drawNoticeBox(
    'EVIDENCIA INMUTABLE DE RECEPCIÓN INTERNA',
    [
      `El presente acuse acredita que el expediente ${datos.expedienteCut} y su proveído de derivación fueron puestos a disposición y formalmente recepcionados por ${datos.receptorNombre} en ${datos.areaReceptoraNombre}.`,
      'Registro generado electrónicamente por SIGD (bitácora WORM de entregas internas y movimientos RutaDoc). No constituye firma digital PKI RENIEC.',
    ],
    'legal',
  );

  builder.drawSignatureBlock(
    datos.receptorCargo,
    datos.receptorNombre,
    `${datos.areaReceptoraNombre} — ${INSTITUCION_SIGLA}`,
  );

  return builder.finalize(
    `${INSTITUCION_SIGLA} · Acuse Electrónico ${datos.codigoAcuse} · ${datos.expedienteCut}`,
  );
}
