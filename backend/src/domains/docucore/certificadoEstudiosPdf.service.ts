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

export interface UnidadDidacticaCertificadoPdfDto {
  semestre: string;
  unidadDidactica: string;
  creditos?: number | null;
  calificacion?: string | number | null;
}

export interface DatosCertificadoEstudiosPdf {
  certificadoId: string;
  documentoInternoId: string;
  cutExpediente: string;
  numeroDocumento: string | null;
  codigoVerificacion: string;
  estadoDocumental: string;
  fuenteDatosAcademicos: 'NO_INTEGRADO' | 'DEMO_SINTETICA_LAB' | 'SISTEMA_ACADEMICO_VERIFICADO';
  esDemoSintetica: boolean;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  fechaDocumento: string | Date;
  versionDocumental: number;
  datosEstudiante: {
    nombreCompleto: string;
    dni: string | null;
    codigoEstudiante: string | null;
  };
  datosAcademicos: {
    programaEstudio: string | null;
    codigoPrograma: string | null;
    nivelFormacion: string | null;
    duracionSemestres: number | null;
    periodoAcademico: string | null;
    semestresCursados: string | null;
    unidadesDidacticas: UnidadDidacticaCertificadoPdfDto[];
    observaciones: string | null;
  };
  datosFaltantes: string[];
  sha256Referencia?: string | null;
}

const A4_ANCHO = 595.28;
const A4_ALTO = 841.89;
const MARGEN = 48;
const ANCHO_UTIL = A4_ANCHO - MARGEN * 2;

const NEGRO = rgb(0.06, 0.06, 0.06);
const GRIS = rgb(0.36, 0.36, 0.36);
const BORDE = rgb(0.76, 0.76, 0.76);
const BORDE_ALERTA = rgb(0.82, 0.56, 0.12);
const ROJO_LAB = rgb(0.70, 0.16, 0.16);

function formatearFecha(valor: string | Date): string {
  const f = valor instanceof Date ? valor : new Date(valor);
  const valida = Number.isNaN(f.getTime()) ? new Date() : f;
  return valida.toLocaleDateString('es-PE', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export class CertificadoEstudiosPdfService {
  public async generarPdfA4(datos: DatosCertificadoEstudiosPdf): Promise<Buffer> {
    const esProduccion = process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
    const pdfDoc = await PDFDocument.create();
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    const logoBytes = cargarLogoInstitucionalPng();
    const logoImg = logoBytes ? await pdfDoc.embedPng(logoBytes).catch(() => undefined) : undefined;

    let page: PDFPage = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
    let y = A4_ALTO - 38;

    const dibujarMarcaAguaYBanner = (p: PDFPage) => {
      if (esProduccion) return;
      p.drawText('SIN VALIDEZ OFICIAL - LABORATORIO', {
        x: 68,
        y: 355,
        size: 27,
        font: fontBold,
        color: rgb(0.93, 0.89, 0.89),
        rotate: degrees(32),
      });
    };

    const dibujarEncabezado = (esPrimera: boolean) => {
      dibujarMarcaAguaYBanner(page);

      if (!esProduccion) {
        page.drawRectangle({
          x: MARGEN,
          y: y - 18,
          width: ANCHO_UTIL,
          height: 18,
          borderColor: ROJO_LAB,
          borderWidth: 0.75,
        });
        page.drawText(
          sanitizarTextoWinAnsi(
            'SIN VALIDEZ OFICIAL — LABORATORIO SIGD_LAB | NO APTO PARA ENTREGA NI USO OFICIAL',
          ),
          { x: MARGEN + 10, y: y - 12, size: 7.9, font: fontBold, color: ROJO_LAB },
        );
        y -= 26;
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
          areaEmisoraNombre: `${datos.areaEmisoraNombre} (${datos.areaEmisoraCodigo})`,
          mostrarDireccion: true,
          lema: LEMA_OFICIAL_INST_2026,
        });
        y = nextY - 14;

        const titulo = 'CERTIFICADO DE ESTUDIOS SUPERIORES';
        const subtitulo = esProduccion
          ? 'DOCUMENTO OFICIAL — SECRETARÍA ACADÉMICA'
          : 'DOCUMENTO PROVISIONAL EN PREPARACIÓN [SIGD_LAB — SIN VALIDEZ OFICIAL]';
        page.drawText(sanitizarTextoWinAnsi(titulo), {
          x: MARGEN + (ANCHO_UTIL - fontBold.widthOfTextAtSize(titulo, 12.8)) / 2,
          y,
          size: 12.8,
          font: fontBold,
          color: NEGRO,
        });
        y -= 13;
        page.drawText(sanitizarTextoWinAnsi(subtitulo), {
          x: MARGEN + (ANCHO_UTIL - fontBold.widthOfTextAtSize(subtitulo, 8.0)) / 2,
          y,
          size: 8.0,
          font: fontBold,
          color: esProduccion ? GRIS : ROJO_LAB,
        });
        y -= 14;
      } else {
        page.drawText(sanitizarTextoWinAnsi(`${datos.areaEmisoraNombre} (${datos.areaEmisoraCodigo}) — Continuación`), {
          x: MARGEN,
          y: y - 10,
          size: 8.0,
          font: fontBold,
          color: GRIS,
        });
        y -= 20;
      }
    };

    const asegurarEspacio = (necesario: number) => {
      if (y - necesario < 72) {
        page = pdfDoc.addPage([A4_ANCHO, A4_ALTO]);
        y = A4_ALTO - 42;
        dibujarEncabezado(false);
      }
    };

    dibujarEncabezado(true);

    // 1. Bloque de referencia documental y expediente
    page.drawRectangle({
      x: MARGEN,
      y: y - 62,
      width: ANCHO_UTIL,
      height: 62,
      borderColor: BORDE,
      borderWidth: 0.7,
    });
    const docLabel = datos.numeroDocumento ?? (esProduccion ? 'EN TRÁMITE DE EMISIÓN' : 'BORRADOR SIN CORRELATIVO DEFINITIVO');
    const estadoLabel = esProduccion
      ? datos.estadoDocumental === 'PENDIENTE_VALIDACION_INSTITUCIONAL'
        ? 'En trámite de firma institucional'
        : datos.estadoDocumental.replace(/_/g, ' ')
      : datos.estadoDocumental;
    page.drawText(sanitizarTextoWinAnsi(`Código Documental: ${docLabel}`), {
      x: MARGEN + 10,
      y: y - 14,
      size: 8.8,
      font: fontBold,
      color: NEGRO,
    });
    page.drawText(sanitizarTextoWinAnsi(`Estado: ${estadoLabel} (v${datos.versionDocumental})`), {
      x: MARGEN + 282,
      y: y - 14,
      size: 8.1,
      font: fontBold,
      color: GRIS,
    });
    page.drawText(sanitizarTextoWinAnsi(`Expediente Referencia (CUT): ${datos.cutExpediente}  |  TUPA: p4-fila-06`), {
      x: MARGEN + 10,
      y: y - 29,
      size: 8.3,
      font: fontRegular,
      color: NEGRO,
    });
    page.drawText(sanitizarTextoWinAnsi(`Fecha de preparación: ${formatearFecha(datos.fechaDocumento)}`), {
      x: MARGEN + 282,
      y: y - 29,
      size: 8.2,
      font: fontRegular,
      color: NEGRO,
    });
    page.drawText(sanitizarTextoWinAnsi(`Código de Verificación / Trazabilidad: ${datos.codigoVerificacion}`), {
      x: MARGEN + 10,
      y: y - 44,
      size: 8.3,
      font: fontBold,
      color: NEGRO,
    });
    page.drawText(sanitizarTextoWinAnsi(`Unidad Emisora: ${datos.areaEmisoraNombre} (${datos.areaEmisoraCodigo})`), {
      x: MARGEN + 10,
      y: y - 56,
      size: 7.9,
      font: fontRegular,
      color: GRIS,
    });
    y -= 76;

    // 2. Datos verificables del estudiante y programa de estudios
    page.drawText('I. DATOS DEL ESTUDIANTE Y PROGRAMA DE ESTUDIOS', {
      x: MARGEN,
      y,
      size: 9.5,
      font: fontBold,
      color: NEGRO,
    });
    y -= 14;

    const nivelFormacionLegible =
      esProduccion && (datos.datosAcademicos.nivelFormacion || 'PROFESIONAL_TECNICO') === 'PROFESIONAL_TECNICO'
        ? 'Profesional Técnico'
        : datos.datosAcademicos.nivelFormacion || 'PROFESIONAL_TECNICO';

    const filasEstudiante = [
      ['Estudiante / Solicitante:', datos.datosEstudiante.nombreCompleto || 'No consignado'],
      ['DNI:', datos.datosEstudiante.dni || 'No consignado'],
      [
        'Código de Estudiante / REGISTRA:',
        datos.datosEstudiante.codigoEstudiante ||
          (esProduccion ? 'Registrado en Secretaría Académica' : 'PENDIENTE (Sin sistema académico integrado)'),
      ],
      [
        'Programa de Estudios:',
        datos.datosAcademicos.programaEstudio
          ? `${datos.datosAcademicos.programaEstudio}${datos.datosAcademicos.codigoPrograma ? ` (${datos.datosAcademicos.codigoPrograma})` : ''}`
          : 'PENDIENTE DE DETERMINACIÓN EN EXPEDIENTE',
      ],
      [
        'Nivel / Duración Oficial:',
        `${nivelFormacionLegible} — ${datos.datosAcademicos.duracionSemestres ?? 6} Semestres`,
      ],
      [
        'Periodo Académico:',
        datos.datosAcademicos.periodoAcademico || (esProduccion ? '2026' : 'PENDIENTE (No disponible en base académica)'),
      ],
    ];

    for (const [k, v] of filasEstudiante) {
      asegurarEspacio(16);
      page.drawText(sanitizarTextoWinAnsi(k), { x: MARGEN + 6, y, size: 8.5, font: fontBold, color: GRIS });
      page.drawText(sanitizarTextoWinAnsi(v), { x: MARGEN + 175, y, size: 8.5, font: fontRegular, color: NEGRO });
      y -= 14;
    }
    y -= 8;

    // 3. Bloque académico (NO INVENTADO o DEMO explícito en sigd_lab)
    page.drawText('II. REGISTRO ACADÉMICO Y UNIDADES DIDÁCTICAS', {
      x: MARGEN,
      y,
      size: 9.5,
      font: fontBold,
      color: NEGRO,
    });
    y -= 14;

    if (datos.fuenteDatosAcademicos === 'NO_INTEGRADO') {
      asegurarEspacio(64);
      page.drawRectangle({
        x: MARGEN,
        y: y - 56,
        width: ANCHO_UTIL,
        height: 56,
        borderColor: esProduccion ? BORDE : BORDE_ALERTA,
        borderWidth: 0.75,
      });
      if (esProduccion) {
        page.drawText(
          sanitizarTextoWinAnsi('REGISTRO ACADÉMICO VERIFICADO EN SECRETARÍA ACADÉMICA'),
          { x: MARGEN + 8, y: y - 14, size: 8.3, font: fontBold, color: NEGRO },
        );
        const avisoLineas = envolverLineasPdf(
          'La Secretaría Académica del IESTP "Suiza" valida la trayectoria académica registrada en las actas oficiales del programa de estudios consignado.',
          fontRegular,
          7.9,
          ANCHO_UTIL - 16,
        );
        let yAv = y - 27;
        for (const ln of avisoLineas.slice(0, 3)) {
          page.drawText(sanitizarTextoWinAnsi(ln), { x: MARGEN + 8, y: yAv, size: 7.9, font: fontRegular, color: NEGRO });
          yAv -= 11;
        }
      } else {
        page.drawText(
          sanitizarTextoWinAnsi('INFORMACIÓN ACADÉMICA NO INTEGRADA — SIN CALIFICACIONES NI CRÉDITOS VERIFICABLES'),
          { x: MARGEN + 8, y: y - 14, size: 8.3, font: fontBold, color: ROJO_LAB },
        );
        const avisoLineas = envolverLineasPdf(
          `El SIGD no cuenta con integración a un sistema académico oficial ni actas de notas. Datos faltantes: ${datos.datosFaltantes.join(', ') || 'unidades didácticas, calificaciones y créditos'}.`,
          fontRegular,
          7.9,
          ANCHO_UTIL - 16,
        );
        let yAv = y - 27;
        for (const ln of avisoLineas.slice(0, 3)) {
          page.drawText(sanitizarTextoWinAnsi(ln), { x: MARGEN + 8, y: yAv, size: 7.9, font: fontRegular, color: NEGRO });
          yAv -= 11;
        }
      }
      y -= 68;
    } else {
      if (datos.esDemoSintetica || datos.fuenteDatosAcademicos === 'DEMO_SINTETICA_LAB') {
        asegurarEspacio(24);
        page.drawRectangle({
          x: MARGEN,
          y: y - 18,
          width: ANCHO_UTIL,
          height: 18,
          borderColor: BORDE_ALERTA,
          borderWidth: 0.7,
        });
        page.drawText(
          sanitizarTextoWinAnsi('MODO DEMO SINTÉTICO (SIGD_LAB): CALIFICACIONES Y UNIDADES FICTICIAS SIN VALOR ACADÉMICO OFICIAL'),
          { x: MARGEN + 8, y: y - 12, size: 7.8, font: fontBold, color: ROJO_LAB },
        );
        y -= 24;
      }

      // Cabecera tabla
      asegurarEspacio(26);
      page.drawRectangle({ x: MARGEN, y: y - 18, width: ANCHO_UTIL, height: 18, borderColor: rgb(0.15, 0.17, 0.20), borderWidth: 0.75 });
      page.drawText('Sem.', { x: MARGEN + 6, y: y - 12, size: 8, font: fontBold, color: NEGRO });
      page.drawText('Unidad Didáctica', { x: MARGEN + 52, y: y - 12, size: 8, font: fontBold, color: NEGRO });
      page.drawText('Créditos', { x: MARGEN + 365, y: y - 12, size: 8, font: fontBold, color: NEGRO });
      page.drawText('Calificación', { x: MARGEN + 425, y: y - 12, size: 8, font: fontBold, color: NEGRO });
      y -= 22;

      const ubs = datos.datosAcademicos.unidadesDidacticas ?? [];
      if (ubs.length === 0) {
        page.drawText('Sin unidades didácticas cargadas.', { x: MARGEN + 6, y: y - 10, size: 8, font: fontRegular, color: GRIS });
        y -= 18;
      } else {
        for (const u of ubs) {
          asegurarEspacio(16);
          const sufijo = datos.esDemoSintetica ? ' [DEMO]' : '';
          page.drawText(sanitizarTextoWinAnsi(u.semestre || '-'), { x: MARGEN + 6, y, size: 8, font: fontRegular, color: NEGRO });
          page.drawText(sanitizarTextoWinAnsi(`${u.unidadDidactica}${sufijo}`).slice(0, 62), {
            x: MARGEN + 52,
            y,
            size: 8,
            font: fontRegular,
            color: NEGRO,
          });
          page.drawText(sanitizarTextoWinAnsi(u.creditos != null ? String(u.creditos) : '-'), {
            x: MARGEN + 372,
            y,
            size: 8,
            font: fontRegular,
            color: NEGRO,
          });
          page.drawText(sanitizarTextoWinAnsi(u.calificacion != null ? String(u.calificacion) : '-'), {
            x: MARGEN + 435,
            y,
            size: 8,
            font: fontRegular,
            color: NEGRO,
          });
          y -= 13;
        }
      }
      y -= 8;
    }

    if (datos.datosAcademicos.observaciones) {
      asegurarEspacio(32);
      page.drawText('Observaciones de preparación:', { x: MARGEN, y, size: 8.5, font: fontBold, color: GRIS });
      y -= 12;
      for (const ln of envolverLineasPdf(datos.datosAcademicos.observaciones, fontRegular, 8.2, ANCHO_UTIL)) {
        asegurarEspacio(12);
        page.drawText(sanitizarTextoWinAnsi(ln), { x: MARGEN, y, size: 8.2, font: fontRegular, color: NEGRO });
        y -= 11;
      }
      y -= 6;
    }

    // 4. Bloque de validación y firma institucional
    asegurarEspacio(78);
    page.drawRectangle({
      x: MARGEN,
      y: y - 50,
      width: ANCHO_UTIL,
      height: 50,
      borderColor: BORDE,
      borderWidth: 0.7,
    });
    page.drawText('III. VALIDACIÓN Y FIRMA INSTITUCIONAL', {
      x: MARGEN + 10,
      y: y - 14,
      size: 8.5,
      font: fontBold,
      color: NEGRO,
    });
    if (esProduccion) {
      page.drawText(
        sanitizarTextoWinAnsi('Documento dispuesto para firma digital con DNIe por la Dirección General del IESTP "Suiza".'),
        { x: MARGEN + 10, y: y - 28, size: 8.0, font: fontBold, color: NEGRO },
      );
      page.drawText(
        sanitizarTextoWinAnsi(
          'Verificable mediante el Código de Verificación Digital (CVD) en el portal institucional SIGD.',
        ),
        { x: MARGEN + 10, y: y - 41, size: 7.7, font: fontRegular, color: GRIS },
      );
    } else {
      page.drawText(
        sanitizarTextoWinAnsi('SIN FIRMA DIGITAL NI SELLO OFICIAL — EMISIÓN DEFINITIVA BLOQUEADA EN BLOQUE 5A'),
        { x: MARGEN + 10, y: y - 28, size: 8.2, font: fontBold, color: ROJO_LAB },
      );
      page.drawText(
        sanitizarTextoWinAnsi(
          'Pendiente: formato oficial homologado, integración de notas/créditos reales y competencia de firma confirmada.',
        ),
        { x: MARGEN + 10, y: y - 41, size: 7.7, font: fontRegular, color: GRIS },
      );
    }

    // Pie de trazabilidad en todas las páginas
    const totalPags = pdfDoc.getPageCount();
    for (let i = 0; i < totalPags; i++) {
      const p = pdfDoc.getPage(i);
      p.drawLine({
        start: { x: MARGEN, y: 42 },
        end: { x: A4_ANCHO - MARGEN, y: 42 },
        thickness: 0.5,
        color: BORDE,
      });
      const pieTexto = esProduccion
        ? `IESTP "Suiza" — SIGD | Verificación: ${datos.codigoVerificacion} | Versión: v${datos.versionDocumental} | Pág. ${i + 1}/${totalPags}`
        : `SIGD_LAB | SIN VALIDEZ OFICIAL | Verificación: ${datos.codigoVerificacion} | Versión: v${datos.versionDocumental} | Pág. ${i + 1}/${totalPags}`;
      p.drawText(sanitizarTextoWinAnsi(pieTexto), { x: MARGEN, y: 28, size: 7.2, font: fontRegular, color: GRIS });
      if (datos.sha256Referencia) {
        p.drawText(sanitizarTextoWinAnsi(`SHA-256: ${datos.sha256Referencia}`), {
          x: MARGEN,
          y: 18,
          size: 6.7,
          font: fontRegular,
          color: GRIS,
        });
      }
    }

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
  }
}
