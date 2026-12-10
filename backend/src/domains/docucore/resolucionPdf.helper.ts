import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { a4GeneratorService, type OpcionesGeneracion } from './a4Generator.service.js';
import {
  cargarLogoInstitucionalPng,
  INSTITUCION_DIRECCION,
  INSTITUCION_NOMBRE,
  INSTITUCION_SIGLA,
  sanitizarTextoWinAnsi,
} from './institucionalPdf.helper.js';
import type { BloqueResolucion, ContenidoResolucion } from './types.js';
import type {
  DatosResolucionInstitucionalDto,
  ResolucionDetalleDto,
} from './resolucionesInstitucionales.types.js';

export interface DatosPdfResolucionProvisional {
  documento_interno_id: string;
  codigo_trazabilidad?: string | null;
  version_documental?: number;
  area_emisora_nombre: string;
  area_emisora_codigo?: string;
  expediente_cut?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo: string;
  datos_resolucion?: DatosResolucionInstitucionalDto | null;
  resolucion_detalle?: ResolucionDetalleDto | null;
  fecha_documento: string | Date;
}

const ETIQUETA_TIPO_RES: Record<string, string> = {
  DIRECTORAL_ADMINISTRATIVA: 'Resolución Directoral Administrativa',
  DIRECTORAL_ACADEMICA: 'Resolución Directoral Académica',
  DIRECTORAL_TITULACION: 'Resolución Directoral de Titulación',
  DIRECTORAL_CONVALIDACION: 'Resolución Directoral de Convalidación',
  OTRA: 'Resolución Institucional',
};

function formatearFechaLarga(valor: string | Date): string {
  const fecha = valor instanceof Date ? valor : new Date(valor);
  const f = Number.isNaN(fecha.getTime()) ? new Date() : fecha;
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  return `Pucallpa, ${f.getDate()} de ${meses[f.getMonth()]} de ${f.getFullYear()}`;
}

function construirBloquesResolucion(
  datos: DatosPdfResolucionProvisional,
  codigoTrazabilidad: string,
  version: number,
): { bloques: BloqueResolucion[]; fechaTexto: string } {
  const det = datos.resolucion_detalle;
  const dr = datos.datos_resolucion;

  const tipoRes = det?.tipo_resolucion ?? dr?.tipo_resolucion ?? 'DIRECTORAL_ADMINISTRATIVA';
  const vistos = det?.vistos ?? dr?.vistos ?? datos.cuerpo;
  const considerandos =
    det?.considerandos?.length
      ? det.considerandos
      : dr?.considerandos?.length
        ? dr.considerandos
        : ['Que, el documento corresponde a un borrador en preparación institucional de laboratorio.'];
  const articulos =
    det?.articulos?.length
      ? det.articulos
      : dr?.articulos?.length
        ? dr.articulos
        : [{ numero: 1, titulo: null, texto: datos.cuerpo }];
  const disposicionesFinales = det?.disposiciones_finales ?? dr?.disposiciones_finales ?? [];
  const referencias = det?.referencias_documentales ?? dr?.referencias_documentales ?? [];
  const distribucion = det?.distribucion ?? dr?.distribucion ?? [];
  const fechaTexto = formatearFechaLarga(det?.fecha_borrador ?? dr?.fecha_borrador ?? datos.fecha_documento);

  const bloques: BloqueResolucion[] = [
    {
      tipo: 'parrafo',
      texto: `${ETIQUETA_TIPO_RES[tipoRes] ?? 'Resolución Institucional'} · ${fechaTexto}`,
      alineacion: 'derecha',
      cuerpo: 9.5,
      estilo: 'cursiva',
      espacioAntes: 2,
      espacioDespues: 8,
    },
    {
      tipo: 'parrafo',
      texto: `ASUNTO: ${datos.asunto}`,
      alineacion: 'justificado',
      estilo: 'negrita',
      cuerpo: 10.5,
      espacioAntes: 2,
      espacioDespues: 8,
    },
  ];

  if (datos.expediente_cut) {
    bloques.push({
      tipo: 'parrafo',
      texto: `EXPEDIENTE VINCULADO: ${datos.expediente_cut}${
        det?.expediente_custodia_area_codigo
          ? ` (Custodia: ${det.expediente_custodia_area_codigo} · ${det.expediente_custodia_estado ?? 'VIGENTE'})`
          : ''
      }`,
      alineacion: 'izquierda',
      cuerpo: 9.5,
      estilo: 'normal',
      espacioDespues: 8,
    });
  }

  bloques.push(
    {
      tipo: 'encabezado',
      texto: 'VISTO:',
      nivel: 2,
      espacioAntes: 6,
      espacioDespues: 4,
    },
    {
      tipo: 'parrafo',
      texto: vistos,
      alineacion: 'justificado',
      cuerpo: 10.5,
      interlineado: 1.4,
      espacioDespues: 8,
    },
    {
      tipo: 'encabezado',
      texto: 'CONSIDERANDO:',
      nivel: 2,
      espacioAntes: 6,
      espacioDespues: 4,
    },
  );

  for (const cons of considerandos) {
    bloques.push({
      tipo: 'parrafo',
      texto: cons,
      alineacion: 'justificado',
      cuerpo: 10.5,
      interlineado: 1.4,
      espacioDespues: 6,
    });
  }

  bloques.push({
    tipo: 'encabezado',
    texto: 'SE RESUELVE:',
    nivel: 2,
    espacioAntes: 8,
    espacioDespues: 6,
  });

  const articulosOrdenados = [...articulos].sort((a, b) => a.numero - b.numero);
  for (const art of articulosOrdenados) {
    const entradilla = art.titulo?.trim()
      ? `Artículo ${art.numero}°.- (${art.titulo.trim()})`
      : `Artículo ${art.numero}°.-`;
    bloques.push({
      tipo: 'articulo',
      numero: entradilla,
      texto: art.texto,
      alineacion: 'justificado',
      cuerpo: 10.5,
      interlineado: 1.4,
      espacioDespues: 8,
    });
  }

  if (disposicionesFinales.length > 0) {
    bloques.push({
      tipo: 'encabezado',
      texto: 'DISPOSICIONES FINALES:',
      nivel: 2,
      espacioAntes: 8,
      espacioDespues: 4,
    });
    bloques.push({
      tipo: 'lista',
      items: disposicionesFinales,
      marcador: 'numeros',
      cuerpo: 10,
      interlineado: 1.35,
      espacioDespues: 8,
    });
  }

  if (referencias.length > 0 || (datos.referencia && datos.referencia.trim().length > 0)) {
    bloques.push({
      tipo: 'encabezado',
      texto: 'REFERENCIAS:',
      nivel: 3,
      espacioAntes: 6,
      espacioDespues: 4,
    });
    const itemsRef: string[] = [];
    if (datos.referencia?.trim()) {
      itemsRef.push(datos.referencia.trim());
    }
    for (const r of referencias) {
      const partes = [r.tipo?.trim(), r.numero, r.fecha ? `(${r.fecha})` : null, r.descripcion?.trim()].filter(Boolean);
      itemsRef.push(partes.join(' — '));
    }
    bloques.push({
      tipo: 'lista',
      items: itemsRef,
      marcador: 'vinetas',
      cuerpo: 9.5,
      interlineado: 1.3,
      espacioDespues: 8,
    });
  }

  if (distribucion.length > 0) {
    bloques.push({
      tipo: 'parrafo',
      texto: `Regístrese, comuníquese y archívese. DISTRIBUCIÓN: ${distribucion.join(' · ')}.`,
      alineacion: 'izquierda',
      cuerpo: 9.5,
      estilo: 'normal',
      espacioAntes: 4,
      espacioDespues: 8,
    });
  }

  bloques.push(
    { tipo: 'separador', grosor: 0.75, espacio: 10 },
    {
      tipo: 'parrafo',
      texto: `TRAZABILIDAD DE BORRADOR: ${codigoTrazabilidad} · VERSIÓN DOCUMENTAL: v${version} · CORRELATIVO OFICIAL: NULL (SIN NUMERACIÓN OFICIAL).`,
      alineacion: 'izquierda',
      cuerpo: 8.5,
      estilo: 'negrita',
      espacioDespues: 4,
    },
    {
      tipo: 'parrafo',
      texto:
        'AVISO DE LABORATORIO: Este documento es un borrador provisional (RESOLUCION_A4_V1) sin firma digital, sin sello institucional, sin CVD verificable y sin validez legal oficial en Bloque 5B-3 Fase 2A.',
      alineacion: 'izquierda',
      cuerpo: 8.5,
      estilo: 'cursiva',
      espacioDespues: 4,
    },
  );

  return { bloques, fechaTexto };
}

/**
 * Renderiza el PDF A4 provisional de Resolución Institucional reutilizando `a4GeneratorService`
 * y rotulando todas las páginas con "SIN VALIDEZ OFICIAL — LABORATORIO".
 */
export async function renderizarResolucionProvisionalA4(
  datos: DatosPdfResolucionProvisional,
): Promise<Buffer> {
  const version = datos.resolucion_detalle?.version_documental ?? datos.version_documental ?? 1;
  const codigoTrazabilidad =
    datos.resolucion_detalle?.codigo_trazabilidad ??
    datos.codigo_trazabilidad ??
    `RES-TRZ-${new Date().getFullYear()}-${datos.documento_interno_id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

  const { bloques } = construirBloquesResolucion(datos, codigoTrazabilidad, version);

  const contenido: ContenidoResolucion = {
    titulo: 'RESOLUCIÓN INSTITUCIONAL (SIN NUMERACIÓN OFICIAL)',
    subtitulo: 'BORRADOR PROVISIONAL — RESOLUCION_A4_V1',
    bloques,
  };

  const opciones: OpcionesGeneracion = {
    membrete: {
      institucion: INSTITUCION_NOMBRE,
      unidad: `${datos.area_emisora_nombre} (${datos.area_emisora_codigo ?? 'RES'})`,
      direccion: INSTITUCION_DIRECCION,
      tipoDocumento: 'RESOLUCIÓN INSTITUCIONAL · BORRADOR',
      numeroDocumento: 'SIN CORRELATIVO OFICIAL',
      correlativo: `${codigoTrazabilidad} · v${version}`,
      sigla:
        process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production'
          ? INSTITUCION_SIGLA
          : `${INSTITUCION_SIGLA} · LAB`,
      logoPng: cargarLogoInstitucionalPng(),
    },
  };

  const docA4 = await a4GeneratorService.generar(contenido, opciones);
  const pdfDoc = await PDFDocument.load(docA4.bytes);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const esProduccionRes = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
  const marcaLab = sanitizarTextoWinAnsi('SIN VALIDEZ OFICIAL — LABORATORIO');
  const cintaPie = sanitizarTextoWinAnsi(
    esProduccionRes
      ? `${INSTITUCION_SIGLA} · ${codigoTrazabilidad} · v${version}`
      : `SIN VALIDEZ OFICIAL — LABORATORIO · ${codigoTrazabilidad} · v${version} · SIN FIRMA NI CORRELATIVO`,
  );

  const paginas = pdfDoc.getPages();
  for (let i = 0; i < paginas.length; i += 1) {
    const page = paginas[i];
    const { width, height } = page.getSize();

    if (!esProduccionRes) {
      // Cintillo superior visible de advertencia en todas las páginas
      page.drawRectangle({
        x: 42,
        y: height - 24,
        width: width - 84,
        height: 15,
        color: rgb(0.99, 0.94, 0.86),
        borderColor: rgb(0.76, 0.45, 0.12),
        borderWidth: 0.6,
      });
      page.drawText(marcaLab, {
        x: width / 2 - fontBold.widthOfTextAtSize(marcaLab, 8) / 2,
        y: height - 19,
        size: 8,
        font: fontBold,
        color: rgb(0.62, 0.25, 0.05),
      });

      // Marca de agua diagonal en todas las páginas
      page.drawText(marcaLab, {
        x: width * 0.16,
        y: height * 0.42,
        size: 24,
        font: fontBold,
        color: rgb(0.72, 0.28, 0.12),
        opacity: 0.14,
        rotate: degrees(34),
      });
    }

    // Cintillo inferior con trazabilidad y versión sin invadir paginación legal
    page.drawText(cintaPie, {
      x: 42,
      y: 16,
      size: 7.2,
      font: fontRegular,
      color: rgb(0.45, 0.45, 0.45),
    });
  }

  const finalBytes = await pdfDoc.save();
  return Buffer.from(finalBytes);
}
