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
  cuerpoYaTerminaConDespedida,
  dibujarCabeceraSobriaInstitucionalPdf,
  sanitizarTextoWinAnsi,
  envolverLineasPdf,
  INSTITUCION_SIGLA,
  INSTITUCION_SISTEMA,
  COLOR_TEXTO,
  COLOR_SECUNDARIO,
  COLOR_BORDE,
} from './institucionalPdf.helper.js';
import type {
  AlineacionTexto,
  ContenidoEstructuradoDoc,
  NodoBloqueCelda,
  NodoBloqueDocumento,
  NodoEnLinea,
  NodoListaOrdenadaRico,
  NodoListaVinetasRico,
  NodoTablaRico,
} from './documentoContenido.schema.js';
import {
  PLANTILLA_MEMORANDO_DEFAULT,
  PLANTILLA_MEMORANDO_NSP_V1,
  PLANTILLA_MEMORANDO_V2,
  type DatosPlantillaNspDto,
} from './memorandos.types.js';
import { renderizarMemorandoFormatoRicardoA4 } from './ricardoMemorandoPdf.helper.js';
import { renderizarOficioInstitucionalA4 } from './oficioPdf.helper.js';
import type { DatosOficioDto } from './oficiosInstitucionales.types.js';
import { renderizarConstanciaInstitucionalA4 } from './constanciaPdf.helper.js';
import type { ConstanciaDetalleDto, DatosConstanciaDto } from './constanciasInstitucionales.types.js';
import { renderizarResolucionProvisionalA4 } from './resolucionPdf.helper.js';
import type { DatosResolucionInstitucionalDto, ResolucionDetalleDto } from './resolucionesInstitucionales.types.js';
import { renderizarSeccionesInformeTecnico } from './informePdf.helper.js';
import type { DatosInformeTecnicoDto, InformeTecnicoDetalleDto } from './informesTecnicos.types.js';
import {
  ALTO_ESTAMPA_FIRMA,
  dibujarRecuadroReservaFirmaDigitalPdf,
} from './padesEstampaVisual.util.js';

export const LEMA_OFICIAL_2026 = '"Año de la Esperanza y el Fortalecimiento de la Democracia"';

export interface DatosVistaPreviaMemorando {
  documento_interno_id: string;
  tipo_documental_codigo?: string;
  plantilla_codigo?: string | null;
  plantilla_version?: number | null;
  datos_nsp?: DatosPlantillaNspDto | null;
  datos_oficio?: DatosOficioDto | null;
  datos_constancia?: DatosConstanciaDto | null;
  constancia_detalle?: ConstanciaDetalleDto | null;
  datos_resolucion?: DatosResolucionInstitucionalDto | null;
  resolucion_detalle?: ResolucionDetalleDto | null;
  datos_informe?: Partial<DatosInformeTecnicoDto> | null;
  informe_detalle?: InformeTecnicoDetalleDto | null;
  version_documental?: number;
  codigo_trazabilidad?: string | null;
  titulo_documento?: string;
  subtitulo_documento?: string;
  firma_requerida?: boolean;
  asunto: string;
  referencia?: string | null;
  cuerpo: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  area_emisora_nombre: string;
  area_emisora_codigo?: string;
  sigla_emisor?: string | null;
  area_destinataria_nombre?: string | null;
  area_destinataria_codigo?: string | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  expediente_cut?: string | null;
  creado_en: string | Date;
  usuario_creador?: string | null;
}

export interface DatosPdfConsolidadoSinFirma extends DatosVistaPreviaMemorando {
  fecha_emision: string | Date;
}

export interface DatosPdfPreparadoMemorando extends DatosVistaPreviaMemorando {
  numero_documento: string;
  sigla_emisor: string;
  anio_fiscal: number;
  fecha_preparacion: string | Date;
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN_X = 54; // ~19mm lateral
const MARGEN_SUPERIOR = 48;
const MARGEN_INFERIOR = 54;
const ANCHO_UTIL = A4_ANCHO - MARGEN_X * 2;

function formatearFechaEspanol(fecha: Date): string {
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  const dia = fecha.getDate();
  const mes = meses[fecha.getMonth()];
  const anio = fecha.getFullYear();
  return `Pucallpa, ${dia} de ${mes} de ${anio}`;
}

export class MemorandoPdfService {
  /**
   * Genera la vista previa en formato PDF A4 institucional de un memorando en estado BORRADOR.
   */
  public async generarVistaPreviaA4(datos: DatosVistaPreviaMemorando): Promise<Buffer> {
    return await this.renderizarDocumentoA4({
      ...datos,
      modo: 'BORRADOR',
      numero_documento: null,
      fecha_documento: datos.creado_en,
    });
  }

  /**
   * Genera el PDF A4 definitivo preparado para firma digital (estado PENDIENTE_FIRMA).
   * - Incluye número institucional asignado, fecha, entidades, cuerpo definitivo e identificación verificada.
   * - Sin marca de agua de borrador, sin firmas ficticias, sin CVD público ni declaraciones falsas de PDF/A.
   */
  public async generarPdfPreparadoParaFirmaA4(datos: DatosPdfPreparadoMemorando): Promise<Buffer> {
    if (!datos.numero_documento || !datos.sigla_emisor) {
      throw new Error('No es posible renderizar un PDF preparado sin número institucional y sigla oficial.');
    }

    return await this.renderizarDocumentoA4({
      ...datos,
      modo: 'PREPARADO_PARA_FIRMA',
      numero_documento: datos.numero_documento,
      fecha_documento: datos.fecha_preparacion,
    });
  }

  /**
   * Genera el PDF A4 consolidado para tipos documentales que NO exigen firma
   * criptográfica ni numeración correlativa (ej. Proveído Institucional).
   */
  public async generarPdfConsolidadoSinFirmaA4(datos: DatosPdfConsolidadoSinFirma): Promise<Buffer> {
    return await this.renderizarDocumentoA4({
      ...datos,
      modo: 'EMITIDO_SIN_FIRMA',
      firma_requerida: false,
      numero_documento: null,
      fecha_documento: datos.fecha_emision,
    });
  }

  private async renderizarDocumentoA4(
    datos: DatosVistaPreviaMemorando & {
      modo: 'BORRADOR' | 'PREPARADO_PARA_FIRMA' | 'EMITIDO_SIN_FIRMA';
      numero_documento: string | null;
      fecha_documento: string | Date;
    },
  ): Promise<Buffer> {
    const tipoCodigoNorm = (datos.tipo_documental_codigo ?? 'MEM').trim().toUpperCase();
    const plantillaNorm = (datos.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT).trim().toUpperCase();
    if (tipoCodigoNorm === 'RES' || plantillaNorm === 'RESOLUCION_A4_V1') {
      return await renderizarResolucionProvisionalA4({
        documento_interno_id: datos.documento_interno_id,
        codigo_trazabilidad: datos.codigo_trazabilidad ?? datos.resolucion_detalle?.codigo_trazabilidad ?? null,
        version_documental: datos.resolucion_detalle?.version_documental ?? datos.version_documental ?? 1,
        area_emisora_nombre: datos.area_emisora_nombre,
        area_emisora_codigo: datos.area_emisora_codigo,
        expediente_cut: datos.expediente_cut,
        asunto: datos.asunto,
        referencia: datos.referencia,
        cuerpo: datos.cuerpo,
        datos_resolucion: datos.datos_resolucion ?? null,
        resolucion_detalle: datos.resolucion_detalle ?? null,
        fecha_documento: datos.datos_resolucion?.fecha_borrador || datos.fecha_documento,
      });
    }
    if (tipoCodigoNorm === 'CONST' || plantillaNorm === 'CONSTANCIA_A4_V1') {
      return await renderizarConstanciaInstitucionalA4({
        documento_interno_id: datos.documento_interno_id,
        codigo_trazabilidad: datos.codigo_trazabilidad ?? datos.constancia_detalle?.codigo_trazabilidad ?? null,
        version_documental: datos.constancia_detalle?.version_documental ?? datos.version_documental ?? 1,
        numero_documento: datos.numero_documento,
        area_emisora_nombre: datos.area_emisora_nombre,
        area_emisora_codigo: datos.area_emisora_codigo,
        remitente_cargo: datos.remitente_cargo,
        remitente_nombre: datos.remitente_nombre,
        expediente_cut: datos.expediente_cut,
        asunto: datos.asunto,
        referencia: datos.referencia,
        cuerpo: datos.cuerpo,
        contenido_estructurado: datos.contenido_estructurado,
        datos_constancia: datos.datos_constancia ?? null,
        constancia_detalle: datos.constancia_detalle ?? null,
        fecha_documento: datos.datos_constancia?.fecha_documento || datos.fecha_documento,
      });
    }
    if (tipoCodigoNorm === 'OFI' || plantillaNorm === 'OFICIO_A4_V1') {
      const modoOfi =
        datos.modo === 'BORRADOR'
          ? 'BORRADOR'
          : datos.modo === 'EMITIDO_SIN_FIRMA'
            ? 'EMITIDO_LABORATORIO'
            : 'PREPARADO_PARA_FIRMA';
      return await renderizarOficioInstitucionalA4({
        documento_interno_id: datos.documento_interno_id,
        codigo_trazabilidad: datos.codigo_trazabilidad ?? null,
        modo: modoOfi,
        numero_documento: datos.numero_documento,
        sigla_emisor: datos.sigla_emisor,
        fecha_documento: datos.datos_oficio?.fecha_documento || datos.fecha_documento,
        area_emisora_nombre: datos.area_emisora_nombre,
        area_emisora_codigo: datos.area_emisora_codigo,
        remitente_cargo: datos.remitente_cargo,
        remitente_nombre: datos.remitente_nombre,
        tipo_destinatario: datos.datos_oficio?.tipo_destinatario ?? (datos.area_destinataria_nombre ? 'INTERNO' : 'EXTERNO'),
        area_destinataria_nombre: datos.area_destinataria_nombre,
        destinatario_entidad: datos.datos_oficio?.destinatario_entidad ?? null,
        destinatario_cargo: datos.destinatario_cargo,
        destinatario_nombre: datos.destinatario_nombre,
        destinatario_direccion: datos.datos_oficio?.destinatario_direccion ?? null,
        asunto: datos.asunto,
        referencia: datos.referencia,
        referencias_documentales: datos.datos_oficio?.referencias_documentales ?? [],
        anexos: datos.datos_oficio?.anexos ?? [],
        expediente_cut: datos.expediente_cut,
        cuerpo: datos.cuerpo,
        contenido_estructurado: datos.contenido_estructurado,
      });
    }
    if (tipoCodigoNorm === 'MEM') {
      const plantillaMem =
        plantillaNorm === PLANTILLA_MEMORANDO_V2 || plantillaNorm === PLANTILLA_MEMORANDO_NSP_V1
          ? plantillaNorm
          : PLANTILLA_MEMORANDO_DEFAULT;
      return await renderizarMemorandoFormatoRicardoA4({
        documento_interno_id: datos.documento_interno_id,
        plantilla_codigo: plantillaMem,
        plantilla_version:
          datos.plantilla_version ?? (plantillaMem === PLANTILLA_MEMORANDO_V2 ? 2 : 1),
        modo: datos.modo,
        numero_documento: datos.numero_documento,
        sigla_emisor: datos.sigla_emisor,
        asunto: datos.asunto,
        referencia: datos.referencia,
        cuerpo: datos.cuerpo,
        contenido_estructurado: datos.contenido_estructurado,
        datos_nsp: datos.datos_nsp,
        area_emisora_nombre: datos.area_emisora_nombre,
        area_emisora_codigo: datos.area_emisora_codigo,
        area_destinataria_nombre: datos.area_destinataria_nombre ?? '',
        area_destinataria_codigo: datos.area_destinataria_codigo ?? '',
        remitente_cargo: datos.remitente_cargo,
        remitente_nombre: datos.remitente_nombre,
        destinatario_cargo: datos.destinatario_cargo,
        destinatario_nombre: datos.destinatario_nombre,
        expediente_cut: datos.expediente_cut,
        fecha_documento: datos.fecha_documento,
        usuario_creador: datos.usuario_creador,
        firma_requerida: datos.firma_requerida,
      });
    }

    const esBorrador = datos.modo === 'BORRADOR';
    const esProveido = tipoCodigoNorm === 'PROV';
    const esInforme = tipoCodigoNorm === 'INF';
    const esSinFirma = datos.modo === 'EMITIDO_SIN_FIRMA' || datos.firma_requerida === false;
    const tituloBase = sanitizarTextoWinAnsi((datos.titulo_documento ?? 'MEMORANDO').toUpperCase());
    const doc = await PDFDocument.create();

    doc.setTitle(
      esBorrador
        ? `VISTA PREVIA — ${tituloBase} BORRADOR — ${sanitizarTextoWinAnsi((datos.asunto || 'SIN ASUNTO').slice(0, 40))}`
        : `${sanitizarTextoWinAnsi(datos.numero_documento ?? tituloBase)} — ${sanitizarTextoWinAnsi((datos.asunto || 'SIN ASUNTO').slice(0, 40))}`,
    );
    doc.setAuthor(INSTITUCION_SIGLA);
    doc.setCreator(`${INSTITUCION_SISTEMA} · DocuCore`);

    const [fontNormal, fontBold, fontBoldItalic, fontItalic] = await Promise.all([
      doc.embedFont(StandardFonts.Helvetica),
      doc.embedFont(StandardFonts.HelveticaBold),
      doc.embedFont(StandardFonts.HelveticaBoldOblique),
      doc.embedFont(StandardFonts.HelveticaOblique),
    ]);

    const logoBytes = cargarLogoInstitucionalPng();
    const logoImg =
      logoBytes && logoBytes.byteLength > 0
        ? await doc.embedPng(logoBytes).catch(() => undefined)
        : undefined;

    const paginas: PDFPage[] = [];
    let page = doc.addPage([A4_ANCHO, A4_ALTO]);
    paginas.push(page);

    let y = A4_ALTO - MARGEN_SUPERIOR;

    const iniciarNuevaPagina = () => {
      page = doc.addPage([A4_ANCHO, A4_ALTO]);
      paginas.push(page);
      y = A4_ALTO - MARGEN_SUPERIOR;

      const headerText = sanitizarTextoWinAnsi(
        esBorrador
          ? `${INSTITUCION_SIGLA} · ${tituloBase} (BORRADOR) · ${datos.area_emisora_nombre.toUpperCase()}`
          : `${INSTITUCION_SIGLA} · ${datos.numero_documento ?? tituloBase} · ${datos.area_emisora_nombre.toUpperCase()}`,
      );
      page.drawText(headerText, {
        x: MARGEN_X,
        y: y - 10,
        size: 7.6,
        font: fontBold,
        color: COLOR_SECUNDARIO,
      });
      page.drawLine({
        start: { x: MARGEN_X, y: y - 16 },
        end: { x: A4_ANCHO - MARGEN_X, y: y - 16 },
        thickness: 0.6,
        color: COLOR_BORDE,
      });
      y -= 32;
    };

    const asegurarEspacio = (alturaRequerida: number) => {
      if (y - alturaRequerida < MARGEN_INFERIOR + 16) {
        iniciarNuevaPagina();
      }
    };

    // -------------------------------------------------------------------------
    // 1. Membrete Institucional Oficial (Línea Sobria Unificada IESTP Suiza)
    // -------------------------------------------------------------------------
    const { nextY: afterHeaderY } = dibujarCabeceraSobriaInstitucionalPdf({
      page,
      yTop: y,
      margenX: MARGEN_X,
      anchoPage: A4_ANCHO,
      fontNormal,
      fontBold,
      fontItalic,
      logoImg,
      areaEmisoraNombre: `${datos.area_emisora_nombre} · DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI`,
      mostrarDireccion: true,
      lema: LEMA_OFICIAL_2026,
    });

    y = afterHeaderY - 12;

    // -------------------------------------------------------------------------
    // 2. Título Sobrio: MEMORANDO / INFORME / PROVEÍDO (fondo blanco, cero bloque azul)
    // -------------------------------------------------------------------------
    const textoNumeroDerecha = sanitizarTextoWinAnsi(
      esBorrador
        ? 'N.º [BORRADOR SIN EMITIR]'
        : datos.modo === 'EMITIDO_SIN_FIRMA'
          ? (datos.numero_documento ?? 'ACTUACIÓN SIN NUMERACIÓN')
          : (datos.numero_documento ?? 'N.º POR ASIGNAR'),
    );
    const tituloConNumero = sanitizarTextoWinAnsi(`${tituloBase} ${textoNumeroDerecha}`);
    const sizeTitulo = tituloConNumero.length > 52 ? 10.2 : 11.4;
    const wTitulo = fontBold.widthOfTextAtSize(tituloConNumero, sizeTitulo);
    page.drawText(tituloConNumero, {
      x: MARGEN_X + Math.max(0, (ANCHO_UTIL - wTitulo) / 2),
      y,
      size: sizeTitulo,
      font: fontBold,
      color: rgb(0, 0, 0),
    });
    y -= 12;

    const subTituloBase = datos.subtitulo_documento?.trim() || 'DOCUMENTO INTERNO';
    const subTituloDoc = sanitizarTextoWinAnsi(
      esBorrador
        ? `${subTituloBase} — BORRADOR DE TRABAJO`
        : datos.modo === 'EMITIDO_SIN_FIRMA'
          ? `${subTituloBase} — CONSOLIDADO DE ACTUACIÓN`
          : subTituloBase,
    );
    const wSub = fontNormal.widthOfTextAtSize(subTituloDoc, 7.6);
    page.drawText(subTituloDoc, {
      x: MARGEN_X + Math.max(0, (ANCHO_UTIL - wSub) / 2),
      y,
      size: 7.6,
      font: fontNormal,
      color: COLOR_SECUNDARIO,
    });
    y -= 6;
    page.drawLine({
      start: { x: MARGEN_X, y },
      end: { x: A4_ANCHO - MARGEN_X, y },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });
    y -= 12;

    // -------------------------------------------------------------------------
    // 4. Encabezado Estructural Diferenciado por Tipo Documental (MEM / INF / PROV)
    // -------------------------------------------------------------------------
    const destCargo =
      datos.destinatario_cargo || `JEFATURA / RESPONSABLE — ${(datos.area_destinataria_nombre ?? 'POR DEFINIR').toUpperCase()}`;
    const destNombre = datos.destinatario_nombre ? ` (${datos.destinatario_nombre})` : '';
    const remCargo =
      datos.remitente_cargo || `RESPONSABLE / TITULAR — ${datos.area_emisora_nombre.toUpperCase()}`;
    const remNombre = datos.remitente_nombre ? ` (${datos.remitente_nombre})` : '';

    const fechaObj =
      datos.fecha_documento instanceof Date ? datos.fecha_documento : new Date(datos.fecha_documento);
    const fechaTexto = formatearFechaEspanol(isNaN(fechaObj.getTime()) ? new Date() : fechaObj);

    const asuntoMostrar = (datos.asunto || '').trim() || '[Sin asunto registrado aún]';

    if (esProveido && datos.expediente_cut) {
      const stripH = 20;
      asegurarEspacio(stripH + 4);
      const stripY = y - stripH;
      page.drawRectangle({
        x: MARGEN_X,
        y: stripY,
        width: ANCHO_UTIL,
        height: stripH,
        borderColor: rgb(0.28, 0.28, 0.28),
        borderWidth: 0.7,
      });
      page.drawText(sanitizarTextoWinAnsi(`ACTUACIÓN DE TRAZABILIDAD · EXPEDIENTE CUT: ${datos.expediente_cut}`), {
        x: MARGEN_X + 10,
        y: stripY + 6.5,
        size: 8.2,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      y = stripY - 6;
    }

    const filasEncabezado: Array<{ label: string; valor: string }> = esProveido
      ? [
          { label: 'UNIDAD CUSTODIA', valor: `${datos.area_emisora_nombre.toUpperCase()} — ${remCargo}${remNombre}` },
          { label: 'PASE / DESTINO', valor: `${(datos.area_destinataria_nombre ?? 'POR DEFINIR').toUpperCase()} — ${destCargo}${destNombre}` },
          { label: 'MATERIA', valor: asuntoMostrar },
        ]
      : esInforme
        ? [
            { label: 'PARA', valor: `${destCargo}${destNombre}` },
            { label: 'DE', valor: `${remCargo}${remNombre}` },
            { label: 'ASUNTO', valor: asuntoMostrar },
          ]
        : [
            { label: 'A', valor: `${destCargo}${destNombre}` },
            { label: 'DE', valor: `${remCargo}${remNombre}` },
            { label: 'ASUNTO', valor: asuntoMostrar },
          ];

    if (datos.referencia || (datos.expediente_cut && !esProveido)) {
      const refPartes: string[] = [];
      if (datos.expediente_cut) refPartes.push(`Expediente CUT: ${datos.expediente_cut}`);
      if (datos.referencia) refPartes.push(datos.referencia);
      filasEncabezado.push({ label: 'REFERENCIA', valor: refPartes.join(' — ') });
    } else if (esProveido && datos.referencia) {
      filasEncabezado.push({ label: 'REFERENCIA', valor: datos.referencia });
    }

    filasEncabezado.push({ label: 'FECHA', valor: fechaTexto });

    const colLabelW = esProveido ? 114 : 86;
    const colValorW = ANCHO_UTIL - colLabelW - 14;
    const lineHeightHeader = 13;

    for (let i = 0; i < filasEncabezado.length; i += 1) {
      const item = filasEncabezado[i];
      const fuenteValor = item.label === 'ASUNTO' || item.label === 'MATERIA' ? fontBold : fontNormal;
      const lineasValor = envolverLineasPdf(item.valor, fuenteValor, 8.8, colValorW);
      const altoFila = Math.max(1, lineasValor.length) * lineHeightHeader + 7;

      asegurarEspacio(altoFila);

      const filaY = y - altoFila;
      page.drawRectangle({
        x: MARGEN_X,
        y: filaY,
        width: ANCHO_UTIL,
        height: altoFila,
        borderColor: COLOR_BORDE,
        borderWidth: 0.5,
      });

      page.drawText(`${item.label} :`, {
        x: MARGEN_X + 10,
        y: filaY + altoFila - 12,
        size: esProveido ? 8.1 : 8.8,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      for (let l = 0; l < lineasValor.length; l += 1) {
        page.drawText(lineasValor[l], {
          x: MARGEN_X + colLabelW,
          y: filaY + altoFila - 12 - l * lineHeightHeader,
          size: 8.8,
          font: fuenteValor,
          color: COLOR_TEXTO,
        });
      }

      y = filaY;
    }

    y -= 14;

    // -------------------------------------------------------------------------
    // 5. Separador / Encabezado de Sección y Renderizador Estructurado del Cuerpo
    // -------------------------------------------------------------------------
    if (esInforme) {
      asegurarEspacio(24);
      const secY = y - 16;
      page.drawText('I. DESARROLLO DEL INFORME TÉCNICO / ADMINISTRATIVO', {
        x: MARGEN_X,
        y: secY + 4,
        size: 8.6,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawLine({
        start: { x: MARGEN_X, y: secY },
        end: { x: A4_ANCHO - MARGEN_X, y: secY },
        thickness: 0.85,
        color: rgb(0, 0, 0),
      });
      y = secY - 12;

      if (datos.datos_informe || datos.informe_detalle) {
        renderizarSeccionesInformeTecnico(
          {
            doc,
            getPage: () => page,
            getY: () => y,
            setY: (nuevoY) => {
              y = nuevoY;
            },
            asegurarEspacio,
            fontBold,
            fontNormal,
            fontItalic,
            margenX: MARGEN_X,
            anchoUtil: ANCHO_UTIL,
            colorNavy: rgb(0, 0, 0),
            colorTexto: COLOR_TEXTO,
          },
          {
            datos_informe: datos.datos_informe ?? {},
            informe_detalle: datos.informe_detalle ?? null,
            area_emisora_nombre: datos.area_emisora_nombre,
            expediente_cut: datos.expediente_cut,
            remitente_nombre: datos.remitente_nombre,
            version_documental: datos.version_documental,
          },
        );
      }
    } else if (esProveido) {
      asegurarEspacio(22);
      const secY = y - 14;
      page.drawText('DISPOSICIÓN / PROVEÍDO DE ACTUACIÓN', {
        x: MARGEN_X,
        y: secY + 4,
        size: 8.6,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawLine({
        start: { x: MARGEN_X, y: secY },
        end: { x: A4_ANCHO - MARGEN_X, y: secY },
        thickness: 0.85,
        color: rgb(0, 0, 0),
      });
      y = secY - 10;
    } else {
      page.drawLine({
        start: { x: MARGEN_X, y },
        end: { x: A4_ANCHO - MARGEN_X, y },
        thickness: 0.7,
        color: COLOR_BORDE,
      });
      y -= 14;
    }

    const seleccionarFuenteSpan = (bold?: boolean, italic?: boolean): PDFFont => {
      if (bold && italic) return fontBoldItalic;
      if (bold) return fontBold;
      if (italic) return fontItalic;
      return fontNormal;
    };

    interface SegmentoLinea {
      texto: string;
      ancho: number;
      font: PDFFont;
      underline: boolean;
      esEspacio: boolean;
    }

    interface LineaRica {
      segmentos: SegmentoLinea[];
      anchoTotal: number;
      esUltimaLineaParrafo: boolean;
    }

    const envolverContenidoEnLinea = (
      nodos: NodoEnLinea[] | undefined,
      fontSize: number,
      maxWidth: number,
      boldPorDefecto = false,
    ): LineaRica[] => {
      const anchoMax = Math.max(fontSize * 3, maxWidth);
      const tokens: Array<{ texto: string; font: PDFFont; underline: boolean; esEspacio: boolean; esSalto: boolean }> = [];

      for (const nodo of nodos ?? []) {
        if (nodo.type === 'hardBreak') {
          tokens.push({ texto: '', font: fontNormal, underline: false, esEspacio: false, esSalto: true });
          continue;
        }
        const marks = nodo.marks ?? [];
        const isBold = boldPorDefecto || marks.some((m) => m.type === 'bold');
        const isItalic = marks.some((m) => m.type === 'italic');
        const isUnderline = marks.some((m) => m.type === 'underline');
        const fuente = seleccionarFuenteSpan(isBold, isItalic);
        const limpio = sanitizarTextoWinAnsi(nodo.text);

        // Separar palabras y espacios preservando espaciado exacto entre spans
        const partes = limpio.split(/(\s+)/);
        for (const parte of partes) {
          if (!parte) continue;
          if (/^\n+$/.test(parte)) {
            tokens.push({ texto: '', font: fuente, underline: false, esEspacio: false, esSalto: true });
          } else if (/^\s+$/.test(parte)) {
            tokens.push({ texto: ' ', font: fuente, underline: isUnderline, esEspacio: true, esSalto: false });
          } else {
            tokens.push({ texto: parte, font: fuente, underline: isUnderline, esEspacio: false, esSalto: false });
          }
        }
      }

      const lineas: LineaRica[] = [];
      let segsActuales: SegmentoLinea[] = [];
      let anchoActual = 0;

      const cerrarLinea = (esFinParrafo: boolean) => {
        while (segsActuales.length > 0 && segsActuales[segsActuales.length - 1].esEspacio) {
          const quitado = segsActuales.pop()!;
          anchoActual -= quitado.ancho;
        }
        lineas.push({
          segmentos: segsActuales,
          anchoTotal: anchoActual,
          esUltimaLineaParrafo: esFinParrafo,
        });
        segsActuales = [];
        anchoActual = 0;
      };

      for (const tok of tokens) {
        if (tok.esSalto) {
          cerrarLinea(true);
          continue;
        }
        if (tok.esEspacio && segsActuales.length === 0) {
          continue;
        }
        const w = tok.font.widthOfTextAtSize(tok.texto, fontSize);
        if (!tok.esEspacio && anchoActual > 0 && anchoActual + w > anchoMax) {
          cerrarLinea(false);
        }
        if (!tok.esEspacio && w > anchoMax) {
          // Partir palabra extra larga carácter por carácter
          let fragmento = '';
          for (const ch of tok.texto) {
            const tent = fragmento + ch;
            const wTent = tok.font.widthOfTextAtSize(tent, fontSize);
            if (fragmento && anchoActual + wTent > anchoMax) {
              const wFrag = tok.font.widthOfTextAtSize(fragmento, fontSize);
              segsActuales.push({
                texto: fragmento,
                ancho: wFrag,
                font: tok.font,
                underline: tok.underline,
                esEspacio: false,
              });
              anchoActual += wFrag;
              cerrarLinea(false);
              fragmento = ch;
            } else {
              fragmento = tent;
            }
          }
          if (fragmento) {
            const wFrag = tok.font.widthOfTextAtSize(fragmento, fontSize);
            segsActuales.push({
              texto: fragmento,
              ancho: wFrag,
              font: tok.font,
              underline: tok.underline,
              esEspacio: false,
            });
            anchoActual += wFrag;
          }
          continue;
        }
        segsActuales.push({
          texto: tok.texto,
          ancho: w,
          font: tok.font,
          underline: tok.underline,
          esEspacio: tok.esEspacio,
        });
        anchoActual += w;
      }

      if (segsActuales.length > 0 || lineas.length === 0) {
        cerrarLinea(true);
      }

      return lineas;
    };

    const dibujarLineaRica = (
      linea: LineaRica,
      xInicio: number,
      yPos: number,
      anchoDisponible: number,
      fontSize: number,
      alineacion: AlineacionTexto = 'left',
      color = COLOR_TEXTO,
    ) => {
      if (linea.segmentos.length === 0) return;

      let cursorX = xInicio;
      let extraPorEspacio = 0;

      if (alineacion === 'center') {
        cursorX = xInicio + Math.max(0, (anchoDisponible - linea.anchoTotal) / 2);
      } else if (alineacion === 'right') {
        cursorX = xInicio + Math.max(0, anchoDisponible - linea.anchoTotal);
      } else if (alineacion === 'justify' && !linea.esUltimaLineaParrafo) {
        const cantEspacios = linea.segmentos.filter((s) => s.esEspacio).length;
        const sobrante = anchoDisponible - linea.anchoTotal;
        if (cantEspacios > 0 && sobrante > 0 && sobrante < anchoDisponible * 0.45) {
          extraPorEspacio = sobrante / cantEspacios;
        }
      }

      for (const seg of linea.segmentos) {
        if (!seg.esEspacio && seg.texto.length > 0) {
          page.drawText(seg.texto, {
            x: cursorX,
            y: yPos,
            size: fontSize,
            font: seg.font,
            color,
          });
        }
        const avance = seg.ancho + (seg.esEspacio ? extraPorEspacio : 0);
        if (seg.underline && seg.texto.trim().length > 0) {
          page.drawLine({
            start: { x: cursorX, y: yPos - 1.6 },
            end: { x: cursorX + avance, y: yPos - 1.6 },
            thickness: 0.55,
            color,
          });
        }
        cursorX += avance;
      }
    };

    const renderizarLista = (
      lista: NodoListaVinetasRico | NodoListaOrdenadaRico,
      xBase: number,
      anchoDisponible: number,
      fontSize: number,
      lineHeight: number,
      nivel: number,
    ) => {
      const startNum = lista.type === 'orderedList' ? (lista.attrs?.start ?? 1) : 1;
      const sangriaMarcador = 14;
      lista.content.forEach((item, idx) => {
        const marcador = lista.type === 'bulletList' ? '•' : `${startNum + idx}.`;
        item.content.forEach((sub, subIdx) => {
          if (sub.type === 'paragraph') {
            const alineacion = sub.attrs?.textAlign ?? 'left';
            const lineas = envolverContenidoEnLinea(
              sub.content,
              fontSize,
              Math.max(60, anchoDisponible - sangriaMarcador),
              false,
            );
            if (lineas.length >= 2) asegurarEspacio(lineHeight * 2);
            lineas.forEach((linea, lineaIdx) => {
              asegurarEspacio(lineHeight);
              if (subIdx === 0 && lineaIdx === 0) {
                page.drawText(sanitizarTextoWinAnsi(marcador), {
                  x: xBase,
                  y,
                  size: fontSize,
                  font: fontBold,
                  color: rgb(0, 0, 0),
                });
              }
              dibujarLineaRica(
                linea,
                xBase + sangriaMarcador,
                y,
                Math.max(60, anchoDisponible - sangriaMarcador),
                fontSize,
                alineacion,
              );
              y -= lineHeight;
            });
          } else {
            renderizarLista(
              sub,
              xBase + 16,
              Math.max(80, anchoDisponible - 16),
              fontSize,
              lineHeight,
              nivel + 1,
            );
          }
        });
        y -= 2;
      });
    };

    const calcularAlturaYLineasCelda = (
      bloques: NodoBloqueCelda[],
      anchoTextoCelda: number,
      esHeader: boolean,
      fontSize: number,
      lineHeight: number,
    ) => {
      const entradas: Array<{
        tipo: 'linea' | 'espacio';
        linea?: LineaRica;
        alineacion?: AlineacionTexto;
        size?: number;
        marcador?: string;
        xOffset?: number;
      }> = [];

      for (const b of bloques) {
        if (b.type === 'paragraph' || b.type === 'heading') {
          const size = b.type === 'heading' ? 9.2 : fontSize;
          const lineas = envolverContenidoEnLinea(
            b.content,
            size,
            anchoTextoCelda,
            esHeader || b.type === 'heading',
          );
          for (const l of lineas) {
            entradas.push({
              tipo: 'linea',
              linea: l,
              alineacion: b.attrs?.textAlign ?? 'left',
              size,
              xOffset: 0,
            });
          }
          entradas.push({ tipo: 'espacio' });
        } else if (b.type === 'bulletList' || b.type === 'orderedList') {
          const startN = b.type === 'orderedList' ? (b.attrs?.start ?? 1) : 1;
          b.content.forEach((item, idx) => {
            const marcador = b.type === 'bulletList' ? '•' : `${startN + idx}.`;
            for (const sub of item.content) {
              if (sub.type === 'paragraph') {
                const lineas = envolverContenidoEnLinea(
                  sub.content,
                  fontSize,
                  Math.max(30, anchoTextoCelda - 10),
                  esHeader,
                );
                lineas.forEach((l, lIdx) => {
                  entradas.push({
                    tipo: 'linea',
                    linea: l,
                    alineacion: sub.attrs?.textAlign ?? 'left',
                    size: fontSize,
                    marcador: lIdx === 0 ? marcador : undefined,
                    xOffset: 10,
                  });
                });
              }
            }
          });
          entradas.push({ tipo: 'espacio' });
        }
      }
      while (entradas.length > 0 && entradas[entradas.length - 1].tipo === 'espacio') {
        entradas.pop();
      }
      const cantLineas = entradas.filter((e) => e.tipo === 'linea').length;
      const cantEspacios = entradas.filter((e) => e.tipo === 'espacio').length;
      const alto = Math.max(18, cantLineas * lineHeight + cantEspacios * 3 + 10);
      return { entradas, alto };
    };

    const renderizarTabla = (tabla: NodoTablaRico, fontSizeBase: number) => {
      if (!tabla.content.length) return;
      const numCols = Math.max(
        1,
        ...tabla.content.map((f) =>
          f.content.reduce((acc, c) => acc + (c.attrs?.colspan ?? 1), 0),
        ),
      );
      const colW = ANCHO_UTIL / numCols;
      const fontSizeTabla = Math.max(8.2, fontSizeBase - 0.8);
      const lineHeightTabla = 11.5;
      const padX = 5;

      const primeraFila = tabla.content[0];
      const tieneHeaderExplicito = primeraFila.content.every((c) => c.type === 'tableHeader');

      const dibujarFilaTabla = (filaIndex: number) => {
        const fila = tabla.content[filaIndex];
        let colCursor = 0;
        const celdasCalc = fila.content.map((celda) => {
          const spanCols = Math.max(1, Math.min(numCols - colCursor, celda.attrs?.colspan ?? 1));
          const anchoCelda = colW * spanCols;
          const xCelda = MARGEN_X + colCursor * colW;
          colCursor += spanCols;
          const esHeader = celda.type === 'tableHeader';
          const calc = calcularAlturaYLineasCelda(
            celda.content,
            Math.max(24, anchoCelda - padX * 2),
            esHeader,
            fontSizeTabla,
            lineHeightTabla,
          );
          return {
            xCelda,
            anchoCelda,
            esHeader,
            alineacionCelda: celda.attrs?.align ?? null,
            ...calc,
          };
        });

        const altoFila = Math.min(
          520,
          Math.max(20, ...celdasCalc.map((c) => c.alto)),
        );

        if (y - altoFila < MARGEN_INFERIOR + 16) {
          iniciarNuevaPagina();
          if (tieneHeaderExplicito && filaIndex > 0) {
            dibujarFilaTabla(0);
          }
        }

        const filaBottomY = y - altoFila;
        for (const celda of celdasCalc) {
          page.drawRectangle({
            x: celda.xCelda,
            y: filaBottomY,
            width: celda.anchoCelda,
            height: altoFila,
            borderColor: celda.esHeader ? rgb(0.28, 0.28, 0.28) : COLOR_BORDE,
            borderWidth: celda.esHeader ? 0.8 : 0.6,
          });

          let cursorTextY = y - 12;
          for (const ent of celda.entradas) {
            if (cursorTextY < filaBottomY + 4) break;
            if (ent.tipo === 'espacio') {
              cursorTextY -= 3;
              continue;
            }
            if (ent.marcador) {
              page.drawText(sanitizarTextoWinAnsi(ent.marcador), {
                x: celda.xCelda + padX,
                y: cursorTextY,
                size: ent.size ?? fontSizeTabla,
                font: fontBold,
                color: rgb(0, 0, 0),
              });
            }
            if (ent.linea) {
              dibujarLineaRica(
                ent.linea,
                celda.xCelda + padX + (ent.xOffset ?? 0),
                cursorTextY,
                Math.max(20, celda.anchoCelda - padX * 2 - (ent.xOffset ?? 0)),
                ent.size ?? fontSizeTabla,
                ent.alineacion && ent.alineacion !== 'left' ? ent.alineacion : (celda.alineacionCelda ?? 'left'),
                celda.esHeader ? rgb(0, 0, 0) : COLOR_TEXTO,
              );
            }
            cursorTextY -= lineHeightTabla;
          }
        }

        y = filaBottomY;
      };

      for (let r = 0; r < tabla.content.length; r += 1) {
        dibujarFilaTabla(r);
      }
      y -= 10;
    };

    const renderizarBloques = (bloques: NodoBloqueDocumento[]) => {
      const fontSizeCuerpo = 9.5;
      const lineHeightCuerpo = 14;

      for (const bloque of bloques) {
        if (bloque.type === 'paragraph') {
          const alineacion = bloque.attrs?.textAlign ?? 'left';
          const lineas = envolverContenidoEnLinea(bloque.content, fontSizeCuerpo, ANCHO_UTIL, false);
          if (lineas.length === 1 && lineas[0].segmentos.length === 0) {
            asegurarEspacio(8);
            y -= 8;
            continue;
          }
          if (lineas.length >= 2) asegurarEspacio(lineHeightCuerpo * 2);
          for (const linea of lineas) {
            asegurarEspacio(lineHeightCuerpo);
            dibujarLineaRica(linea, MARGEN_X, y, ANCHO_UTIL, fontSizeCuerpo, alineacion);
            y -= lineHeightCuerpo;
          }
          y -= 7;
        } else if (bloque.type === 'heading') {
          const lvl = bloque.attrs?.level ?? 2;
          const fSize = lvl <= 1 ? 11.5 : lvl === 2 ? 10.5 : 9.8;
          const lHeight = fSize + 5;
          const alineacion = bloque.attrs?.textAlign ?? 'left';
          const lineas = envolverContenidoEnLinea(bloque.content, fSize, ANCHO_UTIL, true);
          asegurarEspacio(lHeight * Math.max(1, lineas.length) + 4);
          for (const linea of lineas) {
            asegurarEspacio(lHeight);
            dibujarLineaRica(linea, MARGEN_X, y, ANCHO_UTIL, fSize, alineacion, rgb(0, 0, 0));
            y -= lHeight;
          }
          y -= 5;
        } else if (bloque.type === 'bulletList' || bloque.type === 'orderedList') {
          renderizarLista(bloque, MARGEN_X + 6, ANCHO_UTIL - 6, fontSizeCuerpo, lineHeightCuerpo, 0);
          y -= 6;
        } else if (bloque.type === 'table') {
          renderizarTabla(bloque, fontSizeCuerpo);
        }
      }
    };

    const fontSizeCuerpo = 9.5;
    const lineHeightCuerpo = 14;
    if (
      datos.contenido_estructurado &&
      Array.isArray(datos.contenido_estructurado.content) &&
      datos.contenido_estructurado.content.length > 0
    ) {
      renderizarBloques(datos.contenido_estructurado.content);
    } else {
      const cuerpoFallback = (datos.cuerpo || '').trim() || '[Redacte el cuerpo del documento en el panel editor...]';
      const parrafos = cuerpoFallback.split(/\n\s*\n/);
      for (const parrafo of parrafos) {
        const lineas = envolverLineasPdf(parrafo, fontNormal, fontSizeCuerpo, ANCHO_UTIL);
        if (lineas.length >= 2) {
          asegurarEspacio(lineHeightCuerpo * 2);
        }
        for (const linea of lineas) {
          if (!linea.trim()) {
            asegurarEspacio(8);
            y -= 6;
            continue;
          }
          asegurarEspacio(lineHeightCuerpo);
          page.drawText(linea, {
            x: MARGEN_X,
            y,
            size: fontSizeCuerpo,
            font: fontNormal,
            color: COLOR_TEXTO,
          });
          y -= lineHeightCuerpo;
        }
        y -= 8;
      }
    }

    // Saludo / cierre formal diferenciado por tipo documental (sin duplicar si el autor ya lo escribió)
    const cierreFormal = esProveido
      ? 'Regístrese, remítase para atención y archívese copia en trazabilidad.'
      : esInforme
        ? 'Es cuanto informo a usted para su conocimiento y fines consiguientes.'
        : 'Atentamente,';
    const omitirDespedidaDuplicada =
      cierreFormal === 'Atentamente,' &&
      cuerpoYaTerminaConDespedida(datos.cuerpo, datos.contenido_estructurado);
    if (!omitirDespedidaDuplicada) {
      asegurarEspacio(26);
      page.drawText(sanitizarTextoWinAnsi(cierreFormal), {
        x: MARGEN_X,
        y,
        size: fontSizeCuerpo,
        font: esProveido ? fontItalic : fontNormal,
        color: COLOR_TEXTO,
      });
      y -= 16;
    } else {
      y -= 6;
    }

    // -------------------------------------------------------------------------
    // 6. Espacio Compatible con Futura Firma Digital (sin firma ficticia)
    // -------------------------------------------------------------------------
    if (!esSinFirma) {
      asegurarEspacio(ALTO_ESTAMPA_FIRMA + 36);
      const cargoLine = datos.remitente_cargo?.trim()
        ? `${datos.remitente_cargo.trim()} — ${datos.area_emisora_nombre}`
        : datos.area_emisora_nombre;
      const { nextY } = dibujarRecuadroReservaFirmaDigitalPdf({
        page,
        yTop: y,
        fontNormal,
        fontBold,
        fontItalic,
        firmanteNombre: datos.remitente_nombre ? datos.remitente_nombre.toUpperCase() : remCargo,
        cargoLinea: cargoLine,
        esBorrador: false,
        subtituloEstado: esBorrador
          ? '(Suscripción digital oficial con DNIe pendiente)'
          : '(Documento preparado — suscripción digital pendiente)',
      });
      y = nextY - 6;
    } else {
      const blockFirmaH = 82;
      asegurarEspacio(blockFirmaH + 14);

      const boxW = 320;
      const boxX = (A4_ANCHO - boxW) / 2;
      const boxBottomY = y - blockFirmaH;

      page.drawRectangle({
        x: boxX,
        y: boxBottomY,
        width: boxW,
        height: blockFirmaH,
        borderColor: COLOR_BORDE,
        borderWidth: 0.8,
        borderDashArray: esBorrador ? undefined : [4, 3],
      });

      const drawCenteredInBox = (txt: string, dy: number, size: number, f: PDFFont, col: typeof COLOR_TEXTO) => {
        const clean = sanitizarTextoWinAnsi(txt);
        const maxBoxTextW = boxW - 16;
        let effSize = size;
        let w = f.widthOfTextAtSize(clean, effSize);
        if (w > maxBoxTextW && effSize > 6.5) {
          effSize = Math.max(6.5, (effSize * maxBoxTextW) / w);
          w = f.widthOfTextAtSize(clean, effSize);
        }
        page.drawText(clean, {
          x: boxX + (boxW - w) / 2,
          y: boxBottomY + blockFirmaH - dy,
          size: effSize,
          font: f,
          color: col,
        });
      };

      drawCenteredInBox(
        datos.modo === 'EMITIDO_SIN_FIRMA'
          ? '[DOCUMENTO INTERNO CONSOLIDADO CON TRAZABILIDAD DE CUSTODIA]'
          : '[ESPACIO RESERVADO PARA ACTUACIÓN SIN FIRMA DIGITAL]',
        16,
        7.4,
        fontBold,
        rgb(0, 0, 0),
      );
      drawCenteredInBox(datos.remitente_nombre ? datos.remitente_nombre.toUpperCase() : remCargo, 32, 8.4, fontBold, COLOR_TEXTO);
      if (datos.remitente_nombre) {
        drawCenteredInBox(remCargo, 44, 7.6, fontNormal, COLOR_TEXTO);
      }
      drawCenteredInBox(datos.area_emisora_nombre.toUpperCase(), datos.remitente_nombre ? 56 : 46, 7.4, fontNormal, COLOR_SECUNDARIO);
      drawCenteredInBox(
        datos.modo === 'EMITIDO_SIN_FIRMA'
          ? '(Tipo documental sin firma digital ni numeración por política institucional)'
          : '(Consolidación directa habilitada al aprobar actuación)',
        72,
        6.7,
        fontItalic,
        esBorrador ? rgb(0.65, 0.25, 0.25) : COLOR_SECUNDARIO,
      );

      y = boxBottomY - 18;
    }

    // -------------------------------------------------------------------------
    // 7. Estampa de Marca de Agua (solo borrador) y Pie de Página
    // -------------------------------------------------------------------------
    const totalPaginas = paginas.length;
    const textoBorrador = 'BORRADOR — SIN VALIDEZ OFICIAL';

    for (let i = 0; i < totalPaginas; i += 1) {
      const p = paginas[i];

      if (esBorrador) {
        p.drawRectangle({
          x: MARGEN_X,
          y: A4_ALTO - 20,
          width: ANCHO_UTIL,
          height: 14,
          color: rgb(0.98, 0.90, 0.90),
          borderColor: rgb(0.85, 0.35, 0.35),
          borderWidth: 0.5,
        });
        const alertaSuperior =
          '*** VISTA PREVIA DOCUMENTAL: ESTE BORRADOR NO TIENE EFECTO JURÍDICO NI NUMERACIÓN OFICIAL ***';
        const alertaW = fontBold.widthOfTextAtSize(alertaSuperior, 6.8);
        p.drawText(alertaSuperior, {
          x: (A4_ANCHO - alertaW) / 2,
          y: A4_ALTO - 16,
          size: 6.8,
          font: fontBold,
          color: rgb(0.70, 0.15, 0.15),
        });

        const marcaW = fontBold.widthOfTextAtSize(textoBorrador, 28);
        const rad = (30 * Math.PI) / 180;
        p.drawText(textoBorrador, {
          x: A4_ANCHO / 2 - (marcaW / 2) * Math.cos(rad),
          y: A4_ALTO / 2 - (marcaW / 2) * Math.sin(rad),
          size: 28,
          font: fontBold,
          color: rgb(0.88, 0.88, 0.88),
          opacity: 0.35,
          rotate: degrees(30),
        });
      }

      p.drawLine({
        start: { x: MARGEN_X, y: 38 },
        end: { x: A4_ANCHO - MARGEN_X, y: 38 },
        thickness: 0.6,
        color: COLOR_BORDE,
      });

      const pieIzq = esBorrador
        ? `SIGD · ${tituloBase} Borrador (ID: ${datos.documento_interno_id.slice(0, 8)}) — ${textoBorrador}`
        : datos.modo === 'EMITIDO_SIN_FIRMA'
          ? `SIGD · ${tituloBase} (ID: ${datos.documento_interno_id.slice(0, 8)}) — Consolidado institucional`
          : `SIGD · ${datos.numero_documento} — Preparado para firma digital`;
      p.drawText(sanitizarTextoWinAnsi(pieIzq), {
        x: MARGEN_X,
        y: 26,
        size: 7.2,
        font: fontBold,
        color: esBorrador ? rgb(0.70, 0.20, 0.20) : COLOR_SECUNDARIO,
      });

      const pieDer = `Página ${i + 1} de ${totalPaginas}`;
      const pdW = fontBold.widthOfTextAtSize(pieDer, 7.2);
      p.drawText(pieDer, {
        x: A4_ANCHO - MARGEN_X - pdW,
        y: 26,
        size: 7.2,
        font: fontBold,
        color: COLOR_SECUNDARIO,
      });
    }

    const pdfBytes = await doc.save();
    return Buffer.from(pdfBytes);
  }
}
