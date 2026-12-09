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
  envolverLineasPdf,
  INSTITUCION_SISTEMA,
  LEMA_OFICIAL_INST_2026,
  sanitizarTextoWinAnsi,
} from './institucionalPdf.helper.js';
import type { ContenidoEstructuradoDoc } from './documentoContenido.schema.js';
import type {
  ConstanciaDetalleDto,
  ConstanciaVerificacionAreaDto,
  DatosConstanciaDto,
} from './constanciasInstitucionales.types.js';

export interface DatosRenderConstanciaA4 {
  documento_interno_id: string;
  codigo_trazabilidad?: string | null;
  version_documental?: number;
  numero_documento?: string | null;
  area_emisora_nombre: string;
  area_emisora_codigo?: string;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  expediente_cut?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  datos_constancia?: Partial<DatosConstanciaDto> | null;
  constancia_detalle?: ConstanciaDetalleDto | null;
  fecha_documento: string | Date;
  sha256_referencia?: string | null;
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN_X = 56;
const MARGEN_SUP = 50;
const MARGEN_INF = 56;
const ANCHO_UTIL = A4_ANCHO - MARGEN_X * 2;

const NEGRO = rgb(0, 0, 0);
const GRIS_TEXTO = rgb(0.2, 0.2, 0.2);
const BORDE_SOBRIO = rgb(0.35, 0.35, 0.35);

const ETIQUETAS_SUBTIPO: Record<string, string> = {
  NO_ADEUDAR: 'CONSTANCIA DE NO ADEUDAR',
  ESTUDIOS: 'CONSTANCIA DE ESTUDIOS',
  EGRESADO: 'CONSTANCIA DE EGRESADO',
  OTRA: 'CONSTANCIA INSTITUCIONAL',
};

function formatearFechaConstancia(fechaInput: string | Date): string {
  let fecha: Date;
  if (fechaInput instanceof Date) {
    fecha = fechaInput;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(fechaInput).trim())) {
    const [y, m, d] = String(fechaInput).trim().split('-').map(Number);
    fecha = new Date(y, m - 1, d);
  } else {
    fecha = new Date(fechaInput);
  }
  if (Number.isNaN(fecha.getTime())) {
    fecha = new Date();
  }
  const meses = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  return `Pucallpa, ${fecha.getDate()} de ${meses[fecha.getMonth()] ?? 'enero'} de ${fecha.getFullYear()}`;
}

export async function renderizarConstanciaInstitucionalA4(
  datos: DatosRenderConstanciaA4,
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fontRegular: PDFFont = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold: PDFFont = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic: PDFFont = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logoBytes = cargarLogoInstitucionalPng();
  const logoImg = logoBytes ? await doc.embedPng(logoBytes).catch(() => undefined) : undefined;

  const det = datos.constancia_detalle ?? null;
  const dc = datos.datos_constancia ?? null;

  const subtipo = det?.subtipo_constancia ?? dc?.subtipo_constancia ?? 'NO_ADEUDAR';
  const tituloSubtipo = ETIQUETAS_SUBTIPO[subtipo] ?? 'CONSTANCIA INSTITUCIONAL';
  const estadoConstancia = det?.estado_constancia ?? 'BORRADOR';
  const versionDoc = det?.version_documental ?? datos.version_documental ?? 1;
  const codigoTraz =
    det?.codigo_trazabilidad ??
    datos.codigo_trazabilidad ??
    `CONST-TRZ-PREVIEW-${String(datos.documento_interno_id).replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const solicitanteNombre = det?.solicitante_nombre ?? dc?.solicitante_nombre ?? 'Por definir en borrador';
  const solicitanteTipoDoc = det?.solicitante_tipo_doc ?? dc?.solicitante_tipo_doc ?? 'DNI';
  const solicitanteNumDoc = det?.solicitante_num_doc ?? dc?.solicitante_num_doc ?? 'Pendiente';
  const programaNombre = det?.programa_estudio_nombre ?? dc?.programa_estudio_nombre ?? 'No especificado / No aplica';
  const motivo = det?.motivo ?? dc?.motivo ?? (datos.asunto || 'Por precisar');
  const tupaCodigo = det?.codigo_procedimiento_tupa ?? dc?.codigo_procedimiento_tupa ?? 'Autónomo / Sin código TUPA';
  const autoridadCargo =
    det?.autoridad_validadora_cargo ??
    dc?.autoridad_validadora_cargo ??
    'Dirección General (pendiente confirmación oficial)';
  const fechaStr = formatearFechaConstancia(det?.fecha_documento ?? dc?.fecha_documento ?? datos.fecha_documento);

  const esProduccion = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';

  doc.setTitle(sanitizarTextoWinAnsi(esProduccion ? `${tituloSubtipo} - ${codigoTraz}` : `${tituloSubtipo} - ${codigoTraz} [LABORATORIO]`));
  doc.setSubject(sanitizarTextoWinAnsi(datos.asunto || tituloSubtipo));
  doc.setCreator(
    esProduccion
      ? 'SIGD IESTP Suiza — Documento Institucional'
      : 'SIGD IESTP Suiza - DocuCore Bloque 5B-2 (Provisional Laboratorio)',
  );

  const paginas: PDFPage[] = [];
  let page = doc.addPage([A4_ANCHO, A4_ALTO]);
  paginas.push(page);
  let y = A4_ALTO - MARGEN_SUP;

  const pintarMarcaAgua = (p: PDFPage) => {
    if (esProduccion) return;
    p.drawText('SIN VALIDEZ OFICIAL — LABORATORIO', {
      x: 82,
      y: 250,
      size: 27,
      font: fontBold,
      color: rgb(0.86, 0.86, 0.86),
      rotate: degrees(42),
    });
  };
  pintarMarcaAgua(page);

  const asegurarEspacio = (alturaRequerida: number) => {
    if (y - alturaRequerida < MARGEN_INF + 28) {
      page = doc.addPage([A4_ANCHO, A4_ALTO]);
      paginas.push(page);
      pintarMarcaAgua(page);
      y = A4_ALTO - MARGEN_SUP;
    }
  };

  const escribirLineas = (
    texto: string,
    opts: { size?: number; bold?: boolean; x?: number; maxW?: number; lineH?: number; color?: ReturnType<typeof rgb> } = {},
  ) => {
    const size = opts.size ?? 9.5;
    const bold = opts.bold ?? false;
    const x = opts.x ?? MARGEN_X;
    const maxW = opts.maxW ?? ANCHO_UTIL;
    const lineH = opts.lineH ?? size + 4;
    const font = bold ? fontBold : fontRegular;
    const lineas = envolverLineasPdf(sanitizarTextoWinAnsi(texto), font, size, maxW);
    for (const linea of lineas) {
      asegurarEspacio(lineH + 2);
      page.drawText(linea, { x, y, size, font, color: opts.color ?? NEGRO });
      y -= lineH;
    }
  };

  if (!esProduccion) {
    // Banda superior explícita de laboratorio (línea sobria sin relleno gris pesado)
    page.drawRectangle({
      x: MARGEN_X,
      y: y - 20,
      width: ANCHO_UTIL,
      height: 20,
      borderColor: BORDE_SOBRIO,
      borderWidth: 0.7,
    });
    const avisoBanner = 'SIN VALIDEZ OFICIAL — LABORATORIO (DOCUMENTO PROVISIONAL SIN FIRMA NI SELLO)';
    const wAviso = fontBold.widthOfTextAtSize(avisoBanner, 7.9);
    page.drawText(avisoBanner, {
      x: MARGEN_X + Math.max(8, (ANCHO_UTIL - wAviso) / 2),
      y: y - 13,
      size: 7.9,
      font: fontBold,
      color: NEGRO,
    });
    y -= 28;
  }

  // Cabecera sobria institucional unificada
  const { nextY } = dibujarCabeceraSobriaInstitucionalPdf({
    page,
    yTop: y,
    margenX: MARGEN_X,
    anchoPage: A4_ANCHO,
    fontNormal: fontRegular,
    fontBold,
    fontItalic,
    logoImg,
    areaEmisoraNombre: datos.area_emisora_nombre || `${INSTITUCION_SISTEMA} · CONSTANCIAS`,
    mostrarDireccion: true,
    lema: LEMA_OFICIAL_INST_2026,
  });
  y = nextY - 14;

  const tituloRender = sanitizarTextoWinAnsi(`${tituloSubtipo} [BORRADOR PROVISIONAL]`);
  page.drawText(tituloRender, {
    x: MARGEN_X + Math.max(0, (ANCHO_UTIL - fontBold.widthOfTextAtSize(tituloRender, 12.2)) / 2),
    y,
    size: 12.2,
    font: fontBold,
    color: NEGRO,
  });
  y -= 10;

  page.drawLine({
    start: { x: MARGEN_X, y },
    end: { x: A4_ANCHO - MARGEN_X, y },
    thickness: 0.85,
    color: NEGRO,
  });
  y -= 16;

  // Caja estructurada de identificación y metadatos
  const filasMeta: Array<[string, string]> = [
    ['IDENTIFICADOR TRAZABILIDAD:', `${codigoTraz} (Versión v${versionDoc})`],
    ['CORRELATIVO DEFINITIVO:', 'NO ASIGNADO — Reservado exclusivamente para emisión oficial autorizada'],
    ['ESTADO DE VERIFICACIÓN:', `${estadoConstancia}`],
    ['PROCEDIMIENTO TUPA:', String(tupaCodigo)],
    ['UNIDAD RESPONSABLE:', `${datos.area_emisora_nombre} (${datos.area_emisora_codigo ?? 'N/D'})`],
    ['PERSONA SOLICITANTE:', `${solicitanteNombre} (${solicitanteTipoDoc}: ${solicitanteNumDoc})`],
    ['PROGRAMA DE ESTUDIOS:', programaNombre],
    ['EXPEDIENTE RELACIONADO:', datos.expediente_cut ?? 'Sin expediente TUPA vinculado'],
    ['MOTIVO:', motivo],
    ['AUTORIDAD QUE DEBE VALIDAR:', autoridadCargo],
    ['FECHA DE EMISIÓN PROVISIONAL:', fechaStr],
  ];

  asegurarEspacio(20);
  escribirLineas('I. DATOS ESTRUCTURADOS DE LA CONSTANCIA', { size: 9.5, bold: true, lineH: 14 });
  for (const [k, v] of filasMeta) {
    const lineasValor = envolverLineasPdf(sanitizarTextoWinAnsi(v), fontRegular, 8.8, ANCHO_UTIL - 165);
    const altoFila = Math.max(13, lineasValor.length * 11.5);
    asegurarEspacio(altoFila + 4);
    page.drawText(sanitizarTextoWinAnsi(k), {
      x: MARGEN_X,
      y,
      size: 8.5,
      font: fontBold,
      color: NEGRO,
    });
    let yVal = y;
    for (const lv of lineasValor) {
      page.drawText(lv, {
        x: MARGEN_X + 160,
        y: yVal,
        size: 8.8,
        font: fontRegular,
        color: NEGRO,
      });
      yVal -= 11.5;
    }
    y -= altoFila + 2;
  }

  y -= 6;
  asegurarEspacio(24);
  escribirLineas('II. CONTENIDO PROVISIONAL DEL DOCUMENTO', { size: 9.5, bold: true, lineH: 14 });
  if (datos.asunto) {
    escribirLineas(`Asunto: ${datos.asunto}`, { size: 9, bold: true, lineH: 13 });
  }
  if (datos.referencia) {
    escribirLineas(`Referencia: ${datos.referencia}`, { size: 8.8, bold: false, lineH: 12.5 });
  }
  const textoCuerpo = datos.cuerpo?.trim()
    ? datos.cuerpo.trim()
    : 'Borrador en preparación. Sujeto a verificación previa por las unidades competentes antes de cualquier autorización.';
  for (const parrafo of textoCuerpo.split(/\r?\n/)) {
    if (!parrafo.trim()) {
      y -= 6;
      continue;
    }
    escribirLineas(parrafo.trim(), { size: 9.2, lineH: 13 });
  }

  // Sección III: Verificaciones por Área / Dependencia (CRÍTICO para Fases 3 y 4)
  y -= 8;
  asegurarEspacio(36);
  escribirLineas('III. VERIFICACIONES POR ÁREA Y DEPENDENCIAS INSTITUCIONALES', {
    size: 9.5,
    bold: true,
    lineH: 14,
  });

  const verificaciones: ConstanciaVerificacionAreaDto[] = det?.verificaciones ?? [];
  if (verificaciones.length === 0) {
    escribirLineas(
      'Las verificaciones por área aún no han sido evaluadas en base de datos. Ninguna obligación puede presumirse inexistente.',
      { size: 8.8, lineH: 12.5 },
    );
  } else {
    for (const v of verificaciones) {
      const encabezadoDep = `• ${v.nombre_dependencia} [${v.estado_verificacion}]`;
      const fuenteTxt = v.fuente_integrada ? 'Fuente parcialmente integrada' : 'Fuente NO integrada en SIGD';
      const respTxt = v.responsable_nombre ? ` | Responsable: ${v.responsable_nombre}` : ' | Sin responsable registrado';
      const evTxt = v.evidencia_referencia ? ` | Evidencia: ${v.evidencia_referencia}` : ' | Sin evidencia adjunta';
      const detTxt = v.resultado_detalle ? ` | Detalle: ${v.resultado_detalle}` : '';
      asegurarEspacio(28);
      escribirLineas(encabezadoDep, { size: 8.8, bold: true, x: MARGEN_X + 4, maxW: ANCHO_UTIL - 8, lineH: 12 });
      escribirLineas(`${fuenteTxt}${respTxt}${evTxt}${detTxt}`, {
        size: 8.3,
        x: MARGEN_X + 12,
        maxW: ANCHO_UTIL - 16,
        lineH: 11.5,
        color: GRIS_TEXTO,
      });
      y -= 2;
    }
  }

  // Sección IV: Evidencias adjuntas y consulta Tesorería
  if (det?.consulta_tesoreria_resumen) {
    y -= 4;
    asegurarEspacio(32);
    escribirLineas('IV. DIAGNÓSTICO DE CONSULTA EN TESORERÍA (sigd_tra.orden_pago)', {
      size: 9.5,
      bold: true,
      lineH: 14,
    });
    const ct = det.consulta_tesoreria_resumen;
    escribirLineas(
      `Órdenes vinculadas: ${ct.total_ordenes_relacionadas} | Pagadas: ${ct.ordenes_pagadas} | Pendientes: ${ct.ordenes_pendientes} | Último recibo: ${ct.ultimo_recibo ?? 'Ninguno'}`,
      { size: 8.5, lineH: 12 },
    );
    escribirLineas(`Nota de rigor: ${ct.advertencia_honesta}`, {
      size: 8.3,
      bold: true,
      lineH: 11.5,
    });
  }

  const evidencias = det?.evidencias_adjuntas ?? dc?.evidencias_adjuntas ?? [];
  if (evidencias.length > 0) {
    y -= 4;
    asegurarEspacio(24);
    escribirLineas('V. EVIDENCIAS ADJUNTAS REGISTRADAS', { size: 9.5, bold: true, lineH: 14 });
    for (const ev of evidencias) {
      escribirLineas(`- [${ev.tipo}] ${ev.referencia}${ev.descripcion ? ` (${ev.descripcion})` : ''}`, {
        size: 8.5,
        x: MARGEN_X + 6,
        maxW: ANCHO_UTIL - 10,
        lineH: 12,
      });
    }
  }

  // Bloque explícito de motivos de bloqueo y reserva de firma
  y -= 8;
  const motivos = det?.motivos_bloqueo ?? [
    'Documento provisional de laboratorio: requiere verificación completa de todas las dependencias, formato oficial homologado y firma de autoridad confirmada.',
  ];
  const altoCajaBloqueo = Math.min(130, 26 + motivos.length * 14);
  asegurarEspacio(altoCajaBloqueo + 10);
  const topCaja = y;
  page.drawRectangle({
    x: MARGEN_X,
    y: topCaja - altoCajaBloqueo,
    width: ANCHO_UTIL,
    height: altoCajaBloqueo,
    borderColor: BORDE_SOBRIO,
    borderWidth: 0.7,
  });
  y -= 13;
  escribirLineas('BLOQUEOS VIGENTES DE EMISIÓN Y FIRMA OFICIAL:', {
    size: 8.5,
    bold: true,
    x: MARGEN_X + 8,
    maxW: ANCHO_UTIL - 16,
    lineH: 12,
  });
  for (const m of motivos.slice(0, 6)) {
    escribirLineas(`• ${m}`, {
      size: 8.1,
      x: MARGEN_X + 10,
      maxW: ANCHO_UTIL - 20,
      lineH: 11,
    });
  }
  y = topCaja - altoCajaBloqueo - 14;

  asegurarEspacio(28);
  escribirLineas(
    'FIRMA Y SELLO INSTITUCIONAL: NO EMITIDO — SIN FIRMA NI SELLO OFICIAL EN DOCUMENTO PROVISIONAL.',
    { size: 8.3, bold: true, lineH: 12 },
  );

  // Pie de página en todas las páginas
  const totalPaginas = paginas.length;
  for (let i = 0; i < totalPaginas; i += 1) {
    const pg = paginas[i];
    pg.drawLine({
      start: { x: MARGEN_X, y: MARGEN_INF - 10 },
      end: { x: A4_ANCHO - MARGEN_X, y: MARGEN_INF - 10 },
      thickness: 0.5,
      color: BORDE_SOBRIO,
    });
    const pieSufijo = esProduccion ? 'IESTP "Suiza" — SIGD' : 'SIN VALIDEZ OFICIAL — LABORATORIO';
    const pieIzq = sanitizarTextoWinAnsi(
      `${codigoTraz} · v${versionDoc} · ${pieSufijo}${
        datos.sha256_referencia ? ` · SHA256:${datos.sha256_referencia.slice(0, 12)}` : ''
      }`,
    );
    const pieDer = `Página ${i + 1} de ${totalPaginas}`;
    pg.drawText(pieIzq, {
      x: MARGEN_X,
      y: MARGEN_INF - 22,
      size: 7.4,
      font: fontRegular,
      color: GRIS_TEXTO,
    });
    pg.drawText(pieDer, {
      x: A4_ANCHO - MARGEN_X - fontRegular.widthOfTextAtSize(pieDer, 7.4),
      y: MARGEN_INF - 22,
      size: 7.4,
      font: fontRegular,
      color: GRIS_TEXTO,
    });
  }

  const pdfBytes = await doc.save();
  return Buffer.from(pdfBytes);
}
