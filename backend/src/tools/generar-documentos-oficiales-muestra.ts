import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import {
  cargarLogoInstitucionalPng,
  envolverLineasPdf,
  INSTITUCION_DIRECCION,
  INSTITUCION_NOMBRE,
  LEMA_OFICIAL_INST_2026,
  sanitizarTextoWinAnsi,
} from '../domains/docucore/institucionalPdf.helper.js';

const A4_W = 595.28;
const A4_H = 841.89;
const MARGEN_X = 48;
const ANCHO_UTIL = A4_W - MARGEN_X * 2;

const NEGRO = rgb(0.05, 0.05, 0.05);
const GRIS_OSCURO = rgb(0.22, 0.22, 0.22);
const GRIS_SUAVE = rgb(0.45, 0.45, 0.45);
const BORDE_TABLA = rgb(0.65, 0.65, 0.65);
const FONDO_HEADER = rgb(0.94, 0.94, 0.94);
const TINTA_SELLO = rgb(0.11, 0.16, 0.34);
const TINTA_FIRMA = rgb(0.08, 0.11, 0.24);

interface FuentesDoc {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

function dibujarMarcoMembreteOficial(
  page: PDFPage,
  f: FuentesDoc,
  logoImg: PDFImage | undefined,
  unidadEmisora: string,
): number {
  // Marco perimetral doble sobrio tipo documento físico impreso y escaneado
  page.drawRectangle({
    x: 24,
    y: 24,
    width: A4_W - 48,
    height: A4_H - 48,
    borderColor: rgb(0.25, 0.25, 0.25),
    borderWidth: 1.1,
  });
  page.drawRectangle({
    x: 28,
    y: 28,
    width: A4_W - 56,
    height: A4_H - 56,
    borderColor: rgb(0.68, 0.68, 0.68),
    borderWidth: 0.45,
  });

  let y = A4_H - 46;

  if (logoImg) {
    const box = 48;
    const dims = logoImg.scale(1);
    const ratio = dims.width / Math.max(1, dims.height);
    const drawW = ratio >= 1 ? box : box * ratio;
    const drawH = ratio >= 1 ? box / ratio : box;
    page.drawImage(logoImg, {
      x: MARGEN_X,
      y: y - 46 + (box - drawH) / 2,
      width: drawW,
      height: drawH,
    });
  }

  const xMembrete = MARGEN_X + 58;
  const maxW = ANCHO_UTIL - 58;
  const centrarEn = (txt: string, yPos: number, size: number, font: PDFFont, col = NEGRO) => {
    const clean = sanitizarTextoWinAnsi(txt);
    const w = font.widthOfTextAtSize(clean, size);
    page.drawText(clean, {
      x: xMembrete + Math.max(0, (maxW - w) / 2),
      y: yPos,
      size,
      font,
      color: col,
    });
  };

  centrarEn('REPÚBLICA DEL PERÚ · MINISTERIO DE EDUCACIÓN', y - 8, 7.6, f.bold, GRIS_OSCURO);
  centrarEn(INSTITUCION_NOMBRE, y - 20, 9.6, f.bold, NEGRO);
  centrarEn(unidadEmisora.toUpperCase(), y - 32, 8.2, f.bold, GRIS_OSCURO);
  centrarEn(`${INSTITUCION_DIRECCION} · R.D. N° 0507-2006-ED`, y - 43, 7.2, f.regular, GRIS_SUAVE);

  const yLema = y - 56;
  const lemaClean = sanitizarTextoWinAnsi(LEMA_OFICIAL_INST_2026);
  const wLema = f.italic.widthOfTextAtSize(lemaClean, 7.8);
  page.drawText(lemaClean, {
    x: MARGEN_X + Math.max(0, (ANCHO_UTIL - wLema) / 2),
    y: yLema,
    size: 7.8,
    font: f.italic,
    color: GRIS_OSCURO,
  });

  const yRegla = yLema - 8;
  page.drawLine({
    start: { x: MARGEN_X, y: yRegla },
    end: { x: A4_W - MARGEN_X, y: yRegla },
    thickness: 0.9,
    color: NEGRO,
  });

  return yRegla;
}

function dibujarSelloCircular(
  page: PDFPage,
  fontBold: PDFFont,
  opts: { cx: number; cy: number; radio: number; areaLinea1: string; areaLinea2?: string; angulo?: number },
): void {
  const { cx, cy, radio, areaLinea1, areaLinea2 = 'IESTP "SUIZA"', angulo = 7 } = opts;

  page.drawCircle({
    x: cx,
    y: cy,
    size: radio,
    borderColor: TINTA_SELLO,
    borderWidth: 1.5,
    borderOpacity: 0.72,
  });
  page.drawCircle({
    x: cx,
    y: cy,
    size: radio - 3.2,
    borderColor: TINTA_SELLO,
    borderWidth: 0.65,
    borderOpacity: 0.72,
  });
  page.drawCircle({
    x: cx,
    y: cy,
    size: radio - 12,
    borderColor: TINTA_SELLO,
    borderWidth: 0.55,
    borderOpacity: 0.65,
  });

  const rad = (angulo * Math.PI) / 180;
  const rotText = (txt: string, dxLocal: number, dyLocal: number, size: number) => {
    const clean = sanitizarTextoWinAnsi(txt.toUpperCase());
    const w = fontBold.widthOfTextAtSize(clean, size);
    const ox = dxLocal - w / 2;
    const oy = dyLocal;
    const rx = ox * Math.cos(rad) - oy * Math.sin(rad);
    const ry = ox * Math.sin(rad) + oy * Math.cos(rad);
    page.drawText(clean, {
      x: cx + rx,
      y: cy + ry,
      size,
      font: fontBold,
      color: TINTA_SELLO,
      opacity: 0.78,
      rotate: degrees(angulo),
    });
  };

  rotText(areaLinea2, 0, 8.5, 4.7);
  rotText(areaLinea1, 0, -1.5, 4.5);
  rotText('PUCALLPA', 0, -10.5, 4.3);
}

function dibujarRubricaManuscrita(page: PDFPage, x: number, y: number, variante: 1 | 2 | 3): void {
  const paths: Record<1 | 2 | 3, string> = {
    1: 'M 0 2 C 7 18, 16 -7, 25 11 C 32 23, 40 -5, 51 8 C 58 16, 70 1, 92 4 M 14 -2 C 36 3, 62 5, 88 2',
    2: 'M 2 4 C 12 20, 18 -8, 30 13 C 39 22, 48 -4, 60 9 C 68 15, 78 3, 94 6 M 8 0 L 82 5',
    3: 'M 0 6 C 9 -6, 20 19, 32 3 C 42 -6, 52 18, 64 5 C 74 -2, 82 10, 96 4 M 18 1 C 42 7, 68 2, 90 1',
  };
  page.drawSvgPath(paths[variante], {
    x,
    y,
    borderColor: TINTA_FIRMA,
    borderWidth: 1.25,
    borderOpacity: 0.88,
  });
}

function dibujarBloqueFirmaFisica(
  page: PDFPage,
  f: FuentesDoc,
  opts: {
    cx: number;
    yBase: number;
    nombre: string;
    cargo: string;
    selloLinea1: string;
    varianteRubrica: 1 | 2 | 3;
    anguloSello?: number;
  },
): void {
  const { cx, yBase, nombre, cargo, selloLinea1, varianteRubrica, anguloSello = 8 } = opts;

  dibujarSelloCircular(page, f.bold, {
    cx: cx - 36,
    cy: yBase + 48,
    radio: 23,
    areaLinea1: selloLinea1,
    angulo: anguloSello,
  });
  dibujarRubricaManuscrita(page, cx - 34, yBase + 46, varianteRubrica);

  page.drawLine({
    start: { x: cx - 80, y: yBase + 20 },
    end: { x: cx + 80, y: yBase + 20 },
    thickness: 0.75,
    color: NEGRO,
  });

  const nClean = sanitizarTextoWinAnsi(nombre.toUpperCase());
  const wN = f.bold.widthOfTextAtSize(nClean, 7.6);
  page.drawText(nClean, {
    x: cx - wN / 2,
    y: yBase + 10,
    size: 7.6,
    font: f.bold,
    color: NEGRO,
  });

  const cClean = sanitizarTextoWinAnsi(cargo);
  const wC = f.regular.widthOfTextAtSize(cClean, 7.1);
  page.drawText(cClean, {
    x: cx - wC / 2,
    y: yBase + 1,
    size: 7.1,
    font: f.regular,
    color: GRIS_OSCURO,
  });
}

async function crearCertificadoEstudiosPdf(logoBytes: Uint8Array | undefined): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4_W, A4_H]);
  const f: FuentesDoc = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const logoImg = logoBytes ? await doc.embedPng(logoBytes).catch(() => undefined) : undefined;

  let y = dibujarMarcoMembreteOficial(page, f, logoImg, 'SECRETARÍA ACADÉMICA · REGISTRO Y ARCHIVO');

  y -= 20;
  const titulo = 'CERTIFICADO DE ESTUDIOS SUPERIORES';
  page.drawText(titulo, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(titulo, 13)) / 2,
    y,
    size: 13,
    font: f.bold,
    color: NEGRO,
  });
  y -= 13;
  const sub = 'N° CES-2026-000148-IESTP-SUIZA';
  page.drawText(sub, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(sub, 9.2)) / 2,
    y,
    size: 9.2,
    font: f.bold,
    color: GRIS_OSCURO,
  });

  // Recuadro de fotografía carné en la esquina superior derecha
  const fotoW = 62;
  const fotoH = 76;
  const fotoX = A4_W - MARGEN_X - fotoW;
  const fotoY = y - 10 - fotoH;
  page.drawRectangle({
    x: fotoX,
    y: fotoY,
    width: fotoW,
    height: fotoH,
    borderColor: BORDE_TABLA,
    borderWidth: 0.75,
  });
  page.drawText('FOTOGRAFÍA', {
    x: fotoX + 10,
    y: fotoY + 42,
    size: 6.5,
    font: f.bold,
    color: GRIS_SUAVE,
  });
  page.drawText('SELLADA', {
    x: fotoX + 16,
    y: fotoY + 33,
    size: 6.5,
    font: f.bold,
    color: GRIS_SUAVE,
  });
  dibujarSelloCircular(page, f.bold, {
    cx: fotoX + 8,
    cy: fotoY + 12,
    radio: 19,
    areaLinea1: 'SEC. ACAD.',
    angulo: -12,
  });

  // Texto de certificación principal junto al recuadro de foto
  const textoCert = sanitizarTextoWinAnsi(
    'LA DIRECCIÓN GENERAL Y LA SECRETARÍA ACADÉMICA DEL INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA" DE PUCALLPA CERTIFICAN QUE don/doña ANDREA MILAGROS TORRES PEZO, identificado(a) con DNI N° 72458913 y código de estudiante N° 2023-DSI-0148, ha cursado y aprobado las unidades didácticas correspondientes al programa de estudios de DESARROLLO DE SISTEMAS DE INFORMACIÓN (Nivel Formativo Profesional Técnico — 6 semestres académicos, periodo 2023-I a 2025-II), obteniendo las calificaciones que obran en las actas oficiales de evaluación:',
  );
  const lineasIntro = envolverLineasPdf(textoCert, f.regular, 8.6, ANCHO_UTIL - fotoW - 14);
  let yTxt = y - 16;
  for (const linea of lineasIntro) {
    page.drawText(linea, { x: MARGEN_X, y: yTxt, size: 8.6, font: f.regular, color: NEGRO });
    yTxt -= 11.4;
  }

  y = Math.min(fotoY, yTxt) - 10;

  // Tabla académica compacta de los 6 semestres (24 unidades didácticas)
  const colSemW = 50;
  const colUdW = ANCHO_UTIL - colSemW - 52 - 58 - 62;
  const colCredW = 52;
  const colNotaW = 58;
  const colObsW = 62;

  const rowH = 14.2;
  page.drawRectangle({
    x: MARGEN_X,
    y: y - 16,
    width: ANCHO_UTIL,
    height: 16,
    color: FONDO_HEADER,
    borderColor: BORDE_TABLA,
    borderWidth: 0.65,
  });
  const headers: Array<[string, number, number]> = [
    ['SEM.', MARGEN_X + 6, colSemW],
    ['UNIDAD DIDÁCTICA', MARGEN_X + colSemW + 6, colUdW],
    ['CRÉDITOS', MARGEN_X + colSemW + colUdW + 6, colCredW],
    ['NOTA (0-20)', MARGEN_X + colSemW + colUdW + colCredW + 6, colNotaW],
    ['CONDICIÓN', MARGEN_X + colSemW + colUdW + colCredW + colNotaW + 6, colObsW],
  ];
  for (const [label, xPos] of headers) {
    page.drawText(label, { x: xPos, y: y - 11, size: 7.1, font: f.bold, color: NEGRO });
  }
  y -= 16;

  const filasNotas: Array<[string, string, string, string, string]> = [
    ['I', 'Fundamentos de Programación', '4', '17', 'Aprobado'],
    ['I', 'Arquitectura y Soporte de TI', '3', '16', 'Aprobado'],
    ['I', 'Matemática Aplicada a la Computación', '3', '16', 'Aprobado'],
    ['I', 'Comunicación Efectiva', '3', '18', 'Aprobado'],
    ['II', 'Programación Orientada a Objetos', '4', '17', 'Aprobado'],
    ['II', 'Diseño y Modelado de Bases de Datos', '4', '18', 'Aprobado'],
    ['II', 'Redes y Conectividad de Datos', '3', '16', 'Aprobado'],
    ['II', 'Estadística Aplicada', '3', '16', 'Aprobado'],
    ['III', 'Desarrollo Web Frontend y Accesibilidad', '4', '18', 'Aprobado'],
    ['III', 'Administración de Bases de Datos SQL', '4', '17', 'Aprobado'],
    ['III', 'Análisis y Diseño de Sistemas', '4', '17', 'Aprobado'],
    ['III', 'Inglés Técnico I', '2', '18', 'Aprobado'],
    ['IV', 'Desarrollo de Aplicaciones Web Backend', '4', '18', 'Aprobado'],
    ['IV', 'Ingeniería de Software y Calidad', '4', '17', 'Aprobado'],
    ['IV', 'Seguridad Informática y Normativa', '3', '17', 'Aprobado'],
    ['IV', 'Inglés Técnico II', '2', '18', 'Aprobado'],
    ['V', 'Aplicaciones Móviles Multiplataforma', '4', '18', 'Aprobado'],
    ['V', 'Arquitectura en la Nube y Servicios Web', '4', '17', 'Aprobado'],
    ['V', 'Gestión de Proyectos de TI', '3', '18', 'Aprobado'],
    ['V', 'Ética Profesional y Ciudadanía', '2', '19', 'Aprobado'],
    ['VI', 'Integración de Sistemas Empresariales', '4', '18', 'Aprobado'],
    ['VI', 'Auditoría de Sistemas de Información', '3', '17', 'Aprobado'],
    ['VI', 'Proyecto Productivo e Innovación Tecnológica', '5', '19', 'Aprobado'],
    ['VI', 'Experiencias Formativas en Situaciones Reales', '6', '18', 'Aprobado'],
  ];

  for (let i = 0; i < filasNotas.length; i += 1) {
    const [sem, ud, cred, nota, cond] = filasNotas[i];
    page.drawRectangle({
      x: MARGEN_X,
      y: y - rowH,
      width: ANCHO_UTIL,
      height: rowH,
      color: i % 2 === 1 ? rgb(0.985, 0.985, 0.985) : rgb(1, 1, 1),
      borderColor: BORDE_TABLA,
      borderWidth: 0.45,
    });
    const yText = y - 10.2;
    page.drawText(sem, { x: MARGEN_X + 16, y: yText, size: 7.2, font: f.bold, color: NEGRO });
    page.drawText(sanitizarTextoWinAnsi(ud), { x: MARGEN_X + colSemW + 6, y: yText, size: 7.2, font: f.regular, color: NEGRO });
    page.drawText(cred, { x: MARGEN_X + colSemW + colUdW + 22, y: yText, size: 7.2, font: f.regular, color: NEGRO });
    page.drawText(nota, { x: MARGEN_X + colSemW + colUdW + colCredW + 22, y: yText, size: 7.2, font: f.bold, color: NEGRO });
    page.drawText(cond, { x: MARGEN_X + colSemW + colUdW + colCredW + colNotaW + 10, y: yText, size: 7.1, font: f.regular, color: GRIS_OSCURO });
    y -= rowH;
  }

  y -= 14;
  page.drawText(
    sanitizarTextoWinAnsi(
      'Total de créditos aprobados: 87 créditos · Promedio ponderado general: 17.52 (Aprobado). Se expide a solicitud de la interesada.',
    ),
    { x: MARGEN_X, y, size: 8.1, font: f.bold, color: NEGRO },
  );
  y -= 14;
  page.drawText('Pucallpa, 9 de diciembre de 2026.', {
    x: A4_W - MARGEN_X - f.regular.widthOfTextAtSize('Pucallpa, 9 de diciembre de 2026.', 8.5),
    y,
    size: 8.5,
    font: f.regular,
    color: NEGRO,
  });

  const yFirmas = 72;
  dibujarBloqueFirmaFisica(page, f, {
    cx: MARGEN_X + 125,
    yBase: yFirmas,
    nombre: 'Lucía Fernanda Ramírez Vela',
    cargo: 'SECRETARIA ACADÉMICA · IESTP "SUIZA"',
    selloLinea1: 'SEC. ACADÉMICA',
    varianteRubrica: 2,
    anguloSello: 9,
  });
  dibujarBloqueFirmaFisica(page, f, {
    cx: A4_W - MARGEN_X - 125,
    yBase: yFirmas,
    nombre: 'Roberto Enrique Paredes Salazar',
    cargo: 'DIRECTOR GENERAL · IESTP "SUIZA"',
    selloLinea1: 'DIR. GENERAL',
    varianteRubrica: 1,
    anguloSello: -7,
  });

  page.drawText(
    sanitizarTextoWinAnsi('Documento emitido conforme a las Actas Consolidadas de Evaluación del IESTP "Suiza" — Pucallpa.'),
    { x: MARGEN_X, y: 38, size: 6.8, font: f.regular, color: GRIS_SUAVE },
  );

  return Buffer.from(await doc.save());
}

async function crearCertificadoInglesPdf(
  logoBytes: Uint8Array | undefined,
  opts: {
    codigoCert: string;
    estudianteNombre: string;
    estudianteDni: string;
    nota: number;
    nivelMcer: string;
    fechaTexto: string;
  },
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4_W, A4_H]);
  const f: FuentesDoc = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const logoImg = logoBytes ? await doc.embedPng(logoBytes).catch(() => undefined) : undefined;

  let y = dibujarMarcoMembreteOficial(page, f, logoImg, 'SUBDIRECCIÓN ACADÉMICA · CENTRO DE IDIOMAS');

  y -= 34;
  const titulo = 'CERTIFICADO DE SUFICIENCIA EN IDIOMA INGLÉS';
  page.drawText(titulo, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(titulo, 13.5)) / 2,
    y,
    size: 13.5,
    font: f.bold,
    color: NEGRO,
  });
  y -= 16;
  const regTxt = `REGISTRO N° ${opts.codigoCert}`;
  page.drawText(regTxt, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(regTxt, 9.5)) / 2,
    y,
    size: 9.5,
    font: f.bold,
    color: GRIS_OSCURO,
  });

  y -= 34;
  const intro1 = 'LA DIRECCIÓN GENERAL Y EL CENTRO DE IDIOMAS DEL INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA" OTORGAN EL PRESENTE CERTIFICADO A:';
  for (const l of envolverLineasPdf(intro1, f.regular, 10, ANCHO_UTIL)) {
    const w = f.regular.widthOfTextAtSize(l, 10);
    page.drawText(l, { x: MARGEN_X + (ANCHO_UTIL - w) / 2, y, size: 10, font: f.regular, color: NEGRO });
    y -= 15;
  }

  y -= 14;
  page.drawRectangle({
    x: MARGEN_X + 20,
    y: y - 48,
    width: ANCHO_UTIL - 40,
    height: 48,
    borderColor: BORDE_TABLA,
    borderWidth: 0.9,
  });
  const nomUpp = sanitizarTextoWinAnsi(opts.estudianteNombre.toUpperCase());
  page.drawText(nomUpp, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(nomUpp, 14)) / 2,
    y: y - 22,
    size: 14,
    font: f.bold,
    color: NEGRO,
  });
  const dniTxt = `Identificado(a) con DNI N° ${opts.estudianteDni}`;
  page.drawText(dniTxt, {
    x: MARGEN_X + (ANCHO_UTIL - f.regular.widthOfTextAtSize(dniTxt, 9.5)) / 2,
    y: y - 38,
    size: 9.5,
    font: f.regular,
    color: GRIS_OSCURO,
  });

  y -= 76;
  const cuerpo = sanitizarTextoWinAnsi(
    `Por haber rendido y aprobado satisfactoriamente el Examen de Suficiencia en el Idioma Inglés, acreditando el dominio de competencias comunicativas de comprensión auditiva, comprensión lectora, expresión escrita e interacción oral equivalentes al Nivel ${opts.nivelMcer} (Marco Común Europeo de Referencia para las Lenguas — MCER), de conformidad con el Reglamento Institucional del Centro de Idiomas y la Ley N° 30512.`,
  );
  for (const l of envolverLineasPdf(cuerpo, f.regular, 10.2, ANCHO_UTIL)) {
    page.drawText(l, { x: MARGEN_X, y, size: 10.2, font: f.regular, color: NEGRO });
    y -= 15.5;
  }

  y -= 18;
  const filas: Array<[string, string]> = [
    ['IDIOMA EVALUADO', 'Inglés (Programa de Suficiencia Académica)'],
    ['NIVEL ACREDITADO (MCER)', `${opts.nivelMcer} — Intermedio Alto`],
    ['CARGA HORARIA EQUIVALENTE', '240 horas académicas'],
    ['CALIFICACIÓN OBTENIDA', `${opts.nota} / 20 (APROBADO)`],
    ['ACTA DE EVALUACIÓN', 'Acta N° INF-CI-2026-008 · Centro de Idiomas'],
    ['LUGAR Y FECHA DE EXPEDICIÓN', `Pucallpa, ${opts.fechaTexto}`],
  ];

  const lblW = 185;
  for (let i = 0; i < filas.length; i += 1) {
    const [k, v] = filas[i];
    const rowH = 22;
    page.drawRectangle({
      x: MARGEN_X,
      y: y - rowH,
      width: ANCHO_UTIL,
      height: rowH,
      color: i % 2 === 0 ? FONDO_HEADER : rgb(1, 1, 1),
      borderColor: BORDE_TABLA,
      borderWidth: 0.55,
    });
    page.drawLine({
      start: { x: MARGEN_X + lblW, y },
      end: { x: MARGEN_X + lblW, y: y - rowH },
      thickness: 0.55,
      color: BORDE_TABLA,
    });
    page.drawText(k, { x: MARGEN_X + 10, y: y - 14.5, size: 8.1, font: f.bold, color: NEGRO });
    page.drawText(sanitizarTextoWinAnsi(v), { x: MARGEN_X + lblW + 10, y: y - 14.5, size: 8.6, font: f.regular, color: NEGRO });
    y -= rowH;
  }

  y -= 28;
  const fechPie = `Pucallpa, ${opts.fechaTexto}.`;
  page.drawText(fechPie, {
    x: A4_W - MARGEN_X - f.regular.widthOfTextAtSize(fechPie, 9.5),
    y,
    size: 9.5,
    font: f.regular,
    color: NEGRO,
  });

  const yFirmas = 96;
  dibujarBloqueFirmaFisica(page, f, {
    cx: MARGEN_X + 86,
    yBase: yFirmas,
    nombre: 'María del Pilar Chávez Dávila',
    cargo: 'COORD. CENTRO DE IDIOMAS',
    selloLinea1: 'CENTRO IDIOMAS',
    varianteRubrica: 3,
    anguloSello: 11,
  });
  dibujarBloqueFirmaFisica(page, f, {
    cx: A4_W / 2,
    yBase: yFirmas,
    nombre: 'Jorge Luis Vásquez Tello',
    cargo: 'SUBDIRECTOR ACADÉMICO',
    selloLinea1: 'SUBDIR. ACAD.',
    varianteRubrica: 2,
    anguloSello: -8,
  });
  dibujarBloqueFirmaFisica(page, f, {
    cx: A4_W - MARGEN_X - 86,
    yBase: yFirmas,
    nombre: 'Roberto Enrique Paredes Salazar',
    cargo: 'DIRECTOR GENERAL',
    selloLinea1: 'DIR. GENERAL',
    varianteRubrica: 1,
    anguloSello: 6,
  });

  page.drawText(
    sanitizarTextoWinAnsi(`Registrado en el Libro de Certificados del Centro de Idiomas del IESTP "Suiza" · ${opts.codigoCert}.`),
    { x: MARGEN_X, y: 40, size: 7.2, font: f.regular, color: GRIS_SUAVE },
  );

  return Buffer.from(await doc.save());
}

async function crearConstanciaEstudiosPdf(logoBytes: Uint8Array | undefined): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4_W, A4_H]);
  const f: FuentesDoc = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const logoImg = logoBytes ? await doc.embedPng(logoBytes).catch(() => undefined) : undefined;

  let y = dibujarMarcoMembreteOficial(page, f, logoImg, 'SUBDIRECCIÓN ACADÉMICA · COORDINACIÓN ACADÉMICA');

  y -= 40;
  const titulo = 'CONSTANCIA DE ESTUDIOS SUPERIORES';
  page.drawText(titulo, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(titulo, 13.5)) / 2,
    y,
    size: 13.5,
    font: f.bold,
    color: NEGRO,
  });
  y -= 16;
  const regTxt = 'N° CONST-SDA-2026-000042';
  page.drawText(regTxt, {
    x: MARGEN_X + (ANCHO_UTIL - f.bold.widthOfTextAtSize(regTxt, 9.5)) / 2,
    y,
    size: 9.5,
    font: f.bold,
    color: GRIS_OSCURO,
  });

  y -= 42;
  const p1 = sanitizarTextoWinAnsi(
    'LA SUBDIRECCIÓN ACADÉMICA DEL INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA" DE PUCALLPA HACE CONSTAR QUE:',
  );
  for (const l of envolverLineasPdf(p1, f.bold, 10.2, ANCHO_UTIL)) {
    page.drawText(l, { x: MARGEN_X, y, size: 10.2, font: f.bold, color: NEGRO });
    y -= 16;
  }

  y -= 14;
  const p2 = sanitizarTextoWinAnsi(
    'Don/Doña ANDREA MILAGROS TORRES PEZO, identificado(a) con Documento Nacional de Identidad (DNI) N° 72458913, con código de matrícula N° 2023-DSI-0148, se encuentra matriculado(a) regularmente y registra asistencia continua en el VI Semestre Académico del Programa de Estudios de DESARROLLO DE SISTEMAS DE INFORMACIÓN (Turno Diurno — Plan Modular Vigente), durante el Año Lectivo 2026.',
  );
  for (const l of envolverLineasPdf(p2, f.regular, 10.5, ANCHO_UTIL)) {
    page.drawText(l, { x: MARGEN_X, y, size: 10.5, font: f.regular, color: NEGRO });
    y -= 16.5;
  }

  y -= 14;
  const p3 = sanitizarTextoWinAnsi(
    'Se expide la presente constancia oficial a solicitud escrita de la parte interesada, para los fines académicos y administrativos que estime convenientes.',
  );
  for (const l of envolverLineasPdf(p3, f.regular, 10.5, ANCHO_UTIL)) {
    page.drawText(l, { x: MARGEN_X, y, size: 10.5, font: f.regular, color: NEGRO });
    y -= 16.5;
  }

  y -= 26;
  const fechPie = 'Pucallpa, 9 de diciembre de 2026.';
  page.drawText(fechPie, {
    x: A4_W - MARGEN_X - f.regular.widthOfTextAtSize(fechPie, 10),
    y,
    size: 10,
    font: f.regular,
    color: NEGRO,
  });

  const yFirmas = 120;
  dibujarBloqueFirmaFisica(page, f, {
    cx: MARGEN_X + 125,
    yBase: yFirmas,
    nombre: 'Jorge Luis Vásquez Tello',
    cargo: 'SUBDIRECTOR ACADÉMICO · IESTP "SUIZA"',
    selloLinea1: 'SUBDIR. ACAD.',
    varianteRubrica: 2,
    anguloSello: 8,
  });
  dibujarBloqueFirmaFisica(page, f, {
    cx: A4_W - MARGEN_X - 125,
    yBase: yFirmas,
    nombre: 'Lucía Fernanda Ramírez Vela',
    cargo: 'SECRETARIA ACADÉMICA · V°B°',
    selloLinea1: 'SEC. ACADÉMICA',
    varianteRubrica: 3,
    anguloSello: -9,
  });

  page.drawText(
    sanitizarTextoWinAnsi('Válido con firma manuscrita y sello oficial de la Subdirección Académica del IESTP "Suiza".'),
    { x: MARGEN_X, y: 42, size: 7.4, font: f.regular, color: GRIS_SUAVE },
  );

  return Buffer.from(await doc.save());
}

function resolverRaizRepositorio(desdeDir: string): string {
  let cursor = path.resolve(desdeDir);
  for (let i = 0; i < 8; i += 1) {
    if (
      fs.existsSync(path.join(cursor, 'backend')) &&
      fs.existsSync(path.join(cursor, 'frontend'))
    ) {
      return cursor;
    }
    const padre = path.dirname(cursor);
    if (padre === cursor) break;
    cursor = padre;
  }
  return process.cwd();
}

export async function generarDocumentosOficialesMuestra(carpetaDestino?: string): Promise<string[]> {
  const actualDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolverRaizRepositorio(actualDir);
  const outDir = carpetaDestino ?? path.join(repoRoot, 'documentos-oficiales-muestra');
  fs.mkdirSync(outDir, { recursive: true });

  const logoBytes = cargarLogoInstitucionalPng();

  const archivos: Array<{ nombre: string; buffer: Buffer }> = [
    {
      nombre: 'Certificado_Estudios_Superiores_Andrea_Torres.pdf',
      buffer: await crearCertificadoEstudiosPdf(logoBytes),
    },
    {
      nombre: 'Certificado_Ingles_Andrea_Torres.pdf',
      buffer: await crearCertificadoInglesPdf(logoBytes, {
        codigoCert: 'CERT-ING-2026-0002',
        estudianteNombre: 'Andrea Milagros Torres Pezo',
        estudianteDni: '72458913',
        nota: 18,
        nivelMcer: 'B2',
        fechaTexto: '9 de diciembre de 2026',
      }),
    },
    {
      nombre: 'Certificado_Ingles_Geric_Salas.pdf',
      buffer: await crearCertificadoInglesPdf(logoBytes, {
        codigoCert: 'CERT-ING-2026-0005',
        estudianteNombre: 'Geric Aldair Salas',
        estudianteDni: '61006146',
        nota: 18,
        nivelMcer: 'B2',
        fechaTexto: '9 de diciembre de 2026',
      }),
    },
    {
      nombre: 'Constancia_Estudios_Andrea_Torres.pdf',
      buffer: await crearConstanciaEstudiosPdf(logoBytes),
    },
  ];

  const rutas: string[] = [];
  for (const item of archivos) {
    const dest = path.join(outDir, item.nombre);
    fs.writeFileSync(dest, item.buffer);
    rutas.push(dest);
  }
  return rutas;
}

const ejecutadoDirecto = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (ejecutadoDirecto) {
  const generados = await generarDocumentosOficialesMuestra();
  for (const r of generados) {
    const st = fs.statSync(r);
    console.log(`PDF_OFICIAL_OK ${path.basename(r)} bytes=${st.size}`);
  }
}
