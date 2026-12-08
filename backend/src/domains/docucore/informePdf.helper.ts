import { rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';
import { envolverLineasPdf, sanitizarTextoWinAnsi } from './institucionalPdf.helper.js';
import type {
  DatosInformeTecnicoDto,
  InformeTecnicoDetalleDto,
} from './informesTecnicos.types.js';

export interface ContextoRenderInformePdf {
  doc: PDFDocument;
  getPage: () => PDFPage;
  getY: () => number;
  setY: (nuevoY: number) => void;
  asegurarEspacio: (alto: number) => void;
  fontBold: PDFFont;
  fontNormal: PDFFont;
  fontItalic: PDFFont;
  margenX: number;
  anchoUtil: number;
  colorNavy: ReturnType<typeof rgb>;
  colorTexto: ReturnType<typeof rgb>;
}

/**
 * Dibuja las secciones estructuradas de un Informe Técnico de Atención (INF / INFORME_A4_V1)
 * reutilizando la hoja A4, cabecera, cinta y marca SIN VALIDEZ OFICIAL — LABORATORIO de MemorandoPdfService.
 */
export function renderizarSeccionesInformeTecnico(
  ctx: ContextoRenderInformePdf,
  params: {
    datos_informe: Partial<DatosInformeTecnicoDto>;
    informe_detalle?: InformeTecnicoDetalleDto | null;
    area_emisora_nombre: string;
    expediente_cut?: string | null;
    remitente_nombre?: string | null;
    version_documental?: number;
  },
): void {
  const inf = params.datos_informe;
  const det = params.informe_detalle ?? null;
  const { asegurarEspacio, fontBold, fontNormal, fontItalic, margenX, anchoUtil, colorNavy, colorTexto } =
    ctx;

  const escribirParrafo = (tituloSeccion: string, texto: string | null | undefined) => {
    const limpio = (texto ?? '').trim();
    if (!limpio) return;
    asegurarEspacio(26);
    ctx.getPage().drawText(sanitizarTextoWinAnsi(tituloSeccion), {
      x: margenX,
      y: ctx.getY() - 10,
      size: 9.2,
      font: fontBold,
      color: colorNavy,
    });
    ctx.setY(ctx.getY() - 17);

    const lineas = envolverLineasPdf(limpio, fontNormal, 9.2, anchoUtil - 8);
    for (const ln of lineas) {
      asegurarEspacio(13);
      ctx.getPage().drawText(sanitizarTextoWinAnsi(ln), {
        x: margenX + 6,
        y: ctx.getY() - 9,
        size: 9.2,
        font: fontNormal,
        color: colorTexto,
      });
      ctx.setY(ctx.getY() - 12.5);
    }
    ctx.setY(ctx.getY() - 5);
  };

  const escribirLista = (tituloSeccion: string, items: string[], numerado: boolean) => {
    if (!items || items.length === 0) return;
    asegurarEspacio(26);
    ctx.getPage().drawText(sanitizarTextoWinAnsi(tituloSeccion), {
      x: margenX,
      y: ctx.getY() - 10,
      size: 9.2,
      font: fontBold,
      color: colorNavy,
    });
    ctx.setY(ctx.getY() - 17);

    items.forEach((item, idx) => {
      const prefijo = numerado ? `${idx + 1}. ` : '• ';
      const lineas = envolverLineasPdf(`${prefijo}${item}`, fontNormal, 9.1, anchoUtil - 14);
      lineas.forEach((ln, iLn) => {
        asegurarEspacio(13);
        ctx.getPage().drawText(sanitizarTextoWinAnsi(ln), {
          x: margenX + (iLn === 0 ? 8 : 18),
          y: ctx.getY() - 9,
          size: 9.1,
          font: fontNormal,
          color: colorTexto,
        });
        ctx.setY(ctx.getY() - 12.5);
      });
    });
    ctx.setY(ctx.getY() - 5);
  };

  // Ficha técnica del sustento + limitación académica explícita (sin fabricar datos)
  const procRef = det?.procedimiento_codigo_ref ?? inf.procedimiento_codigo_ref ?? 'No especificado';
  const estadoRev = det?.estado_revision ?? 'BORRADOR';
  const verDoc = det?.version_documental ?? params.version_documental ?? 1;
  const respTexto = params.remitente_nombre?.trim() || 'Responsable de Unidad Técnica';
  const limitacion =
    det?.limitacion_datos_academicos ??
    inf.limitacion_datos_academicos ??
    'Sin integración oficial con el sistema académico (notas, matrículas, créditos y actas pendientes).';

  const lineasLim = envolverLineasPdf(`AVISO DE ALCANCE Y DATOS ACADÉMICOS: ${limitacion}`, fontItalic, 8.2, anchoUtil - 16);
  const altoFicha = 38 + lineasLim.length * 11;
  asegurarEspacio(altoFicha + 8);
  const cajaY = ctx.getY() - altoFicha;
  ctx.getPage().drawRectangle({
    x: margenX,
    y: cajaY,
    width: anchoUtil,
    height: altoFicha,
    borderColor: rgb(0.32, 0.35, 0.40),
    borderWidth: 0.65,
  });

  const lineaMeta = `Expediente: ${params.expediente_cut ?? 'Autónomo'} · Procedimiento: ${procRef} · Versión: v${verDoc} (${estadoRev})`;
  ctx.getPage().drawText(sanitizarTextoWinAnsi(lineaMeta), {
    x: margenX + 8,
    y: cajaY + altoFicha - 13,
    size: 8.3,
    font: fontBold,
    color: rgb(0, 0, 0),
  });
  ctx.getPage().drawText(
    sanitizarTextoWinAnsi(`Unidad responsable: ${params.area_emisora_nombre} · Responsable de elaboración: ${respTexto}`),
    {
      x: margenX + 8,
      y: cajaY + altoFicha - 25,
      size: 8.1,
      font: fontNormal,
      color: colorTexto,
    },
  );
  lineasLim.forEach((ln, idx) => {
    ctx.getPage().drawText(sanitizarTextoWinAnsi(ln), {
      x: margenX + 8,
      y: cajaY + altoFicha - 37 - idx * 11,
      size: 8.1,
      font: fontItalic,
      color: rgb(0.32, 0.32, 0.32),
    });
  });
  ctx.setY(cajaY - 12);

  escribirParrafo('1. ANTECEDENTES', det?.antecedentes ?? inf.antecedentes);
  escribirLista('2. DOCUMENTOS EVALUADOS', det?.documentos_evaluados ?? inf.documentos_evaluados ?? [], false);
  escribirParrafo('3. ANÁLISIS TÉCNICO', det?.analisis_tecnico ?? inf.analisis_tecnico);
  escribirParrafo('4. OBSERVACIONES', det?.observaciones_tecnicas ?? inf.observaciones_tecnicas ?? null);
  escribirParrafo('5. CONCLUSIONES', det?.conclusiones ?? inf.conclusiones);
  escribirLista('6. RECOMENDACIONES', det?.recomendaciones ?? inf.recomendaciones ?? [], true);

  const refs = det?.referencias_anexos ?? inf.referencias_anexos ?? [];
  if (refs.length > 0) {
    escribirLista(
      '7. REFERENCIAS Y ANEXOS',
      refs.map((r) => `[${r.tipo}] ${r.referencia}${r.descripcion ? ` — ${r.descripcion}` : ''}`),
      false,
    );
  }
}
