import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { a4GeneratorService, type OpcionesGeneracion } from '../../../../src/domains/docucore/a4Generator.service.js';
import { CvdStampService } from '../../../../src/domains/docucore/cvdStamp.service.js';
import { cargarLogoInstitucionalPng } from '../../../../src/domains/docucore/institucionalPdf.helper.js';
import {
  estamparSelloFirmaDigitalModernoPdf,
  normalizarEtiquetaTipoDoc,
} from '../../../../src/domains/docucore/resoluciones.service.js';
import type { BloqueResolucion, ContenidoResolucion } from '../../../../src/domains/docucore/types.js';

function crearOpcionesResolucion(numeroResolucion = 'RD-2026-000007'): OpcionesGeneracion {
  return {
    membrete: {
      institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
      unidad: 'DIRECCIÓN GENERAL',
      direccion: 'Av. Túpac Amaru s/n, Pucallpa – Ucayali',
      tipoDocumento: 'RESOLUCIÓN DIRECTORAL',
      numeroDocumento: `N° ${numeroResolucion}`,
      correlativo: 'EXP: EXP-2026-000002',
      sigla: 'IESTP "SUIZA" — Dirección General',
      logoPng: cargarLogoInstitucionalPng(),
    },
  };
}

function crearContenidoResolucionEstandar(considerandosExtra = 0, articulosExtra = 0): ContenidoResolucion {
  const bloques: BloqueResolucion[] = [
    {
      tipo: 'parrafo',
      texto: 'Pucallpa, 9 de diciembre de 2026',
      alineacion: 'derecha',
      cuerpo: 9.5,
      espacioAntes: 0,
      espacioDespues: 8,
    },
    { tipo: 'encabezado', texto: 'VISTO:', nivel: 2, espacioAntes: 4, espacioDespues: 3 },
    {
      tipo: 'parrafo',
      texto:
        'El Expediente Administrativo N° EXP-2026-000002, formulado por don/doña Andrea Milagros Torres Pezo, identificado(a) con DNI N° 72458913, sobre atención del procedimiento institucional "Certificado de Inglés"; y el dictamen técnico emitido en sede técnica (Certificado CERT-ING-2026-0002 emitido y firmado por SDA; elevado a Dirección General); y,',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioDespues: 7,
    },
    { tipo: 'encabezado', texto: 'CONSIDERANDO:', nivel: 2, espacioAntes: 4, espacioDespues: 3 },
    {
      tipo: 'parrafo',
      texto:
        'Que, de conformidad con el Texto Único de Procedimientos Administrativos (TUPA) institucional vigente, don/doña Andrea Milagros Torres Pezo presentó formalmente su solicitud en el Sistema Integral de Gestión Documentaria (SIGD), cumpliendo con presentar los requisitos reglamentarios exigidos;',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioDespues: 5,
    },
    {
      tipo: 'parrafo',
      texto:
        'Que, habiéndose efectuado la revisión y verificación técnica correspondiente, la unidad técnica y académica competente determinó la procedencia de lo solicitado conforme al mérito de los actuados;',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioDespues: 5,
    },
    {
      tipo: 'parrafo',
      texto:
        'Que, de conformidad con la Ley General de Educación N° 28044, la Ley de Institutos y Escuelas de Educación Superior N° 30512, su Reglamento aprobado mediante D.S. N° 010-2017-MINEDU, y el Reglamento Institucional del IESTP "Suiza";',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioDespues: 5,
    },
    {
      tipo: 'parrafo',
      texto:
        'Estando a las atribuciones conferidas al Despacho de la Dirección General del Instituto de Educación Superior Tecnológico Público "Suiza";',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioDespues: 7,
    },
  ];

  for (let i = 0; i < considerandosExtra; i += 1) {
    bloques.push({
      tipo: 'parrafo',
      texto: `Que, considerando complementario N° ${i + 1}: mediante acta académica y verificación documental del expediente se acreditó el cumplimiento integral de los módulos formativos y evaluaciones técnicas conforme a la normativa del sector educación;`,
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioDespues: 5,
    });
  }

  bloques.push(
    { tipo: 'encabezado', texto: 'SE RESUELVE:', nivel: 2, espacioAntes: 4, espacioDespues: 4 },
    {
      tipo: 'articulo',
      numero: 'Artículo 1.-',
      texto:
        'DECLARAR PROCEDENTE la solicitud formulada por don/doña Andrea Milagros Torres Pezo, recaída en el Expediente Administrativo N° EXP-2026-000002, respecto al procedimiento "Certificado de Inglés".',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioAntes: 2,
      espacioDespues: 6,
    },
    {
      tipo: 'articulo',
      numero: 'Artículo 2.-',
      texto:
        'NOTIFICAR la presente Resolución Directoral a la Casilla Electrónica institucional del administrado, conforme a lo establecido en el Texto Único Ordenado de la Ley N° 27444, Ley del Procedimiento Administrativo General.',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioAntes: 2,
      espacioDespues: 6,
    },
    {
      tipo: 'articulo',
      numero: 'Artículo 3.-',
      texto:
        'DISPONER el cumplimiento de las acciones administrativas y académicas derivadas del presente acto resolutivo a las unidades orgánicas competentes del IESTP "Suiza".',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioAntes: 2,
      espacioDespues: 8,
    },
  );

  for (let j = 0; j < articulosExtra; j += 1) {
    bloques.push({
      tipo: 'articulo',
      numero: `Artículo ${4 + j}.-`,
      texto:
        'REMITIR copia digital autenticada a la Subdirección Académica y Secretaría Académica para el registro correspondiente en el libro de actas y archivo institucional del SIGD.',
      alineacion: 'justificado',
      cuerpo: 10,
      interlineado: 1.32,
      espacioAntes: 2,
      espacioDespues: 6,
    });
  }

  bloques.push(
    {
      tipo: 'parrafo',
      texto: 'Regístrese, comuníquese y archívese.',
      estilo: 'negrita',
      cuerpo: 10,
      alineacion: 'izquierda',
      espacioAntes: 6,
      espacioDespues: 8,
      mantenerConSiguiente: true,
    },
    {
      tipo: 'firma',
      cargo: 'DIRECTOR GENERAL',
      nombre: 'Roberto Enrique Paredes Salazar',
      documento: 'DNI: 40128531',
      alineacion: 'centro',
      espacioAntes: 4,
      reservarSelloDigital: true,
    },
  );

  return { titulo: '', subtitulo: '', bloques };
}

describe('Resolución Directoral — orden multipágina, tipo de documento y tarjeta moderna de firma', () => {
  it('normaliza NATURAL -> DNI y JURIDICA -> RUC sin exponer NATURAL en el texto', () => {
    expect(normalizarEtiquetaTipoDoc('NATURAL', '72458913')).toBe('DNI');
    expect(normalizarEtiquetaTipoDoc('JURIDICA', '20496155601')).toBe('RUC');
    expect(normalizarEtiquetaTipoDoc('NATURAL', '20496155601')).toBe('RUC');
    expect(normalizarEtiquetaTipoDoc('CARNET_EXTRANJERIA', '001234567')).toBe('CE');
    expect(normalizarEtiquetaTipoDoc('DNI', '40875440')).toBe('DNI');
    expect(normalizarEtiquetaTipoDoc(null, null)).toBe('Doc. de Identidad');
  });

  it('compacta una resolución estándar de 3 artículos en 1 sola hoja A4 y estampa la tarjeta moderna sin añadir páginas', async () => {
    const generado = await a4GeneratorService.generar(
      crearContenidoResolucionEstandar(0, 0),
      crearOpcionesResolucion('RD-2026-000007'),
    );

    expect(generado.paginas).toBe(1);
    const pdfBaseDoc = await PDFDocument.load(generado.bytes);
    expect(pdfBaseDoc.getKeywords() ?? '').toMatch(/SIGD_SIGN_Y:\d+/);

    const stamper = new CvdStampService('https://sigd-suiza.duckdns.org');
    const preFirma = await stamper.estampar(Buffer.from(generado.bytes), 'CVD-2026-5BED891953C83C89');
    const firmado = await estamparSelloFirmaDigitalModernoPdf(preFirma, {
      firmanteNombre: 'ORMEÑO PIZANGO GINA ELIZABETH',
      firmanteDni: '40875440',
      cargoAutoridad: 'DIRECTOR GENERAL',
      autoridadNombre: 'Roberto Enrique Paredes Salazar',
      cvd: 'CVD-2026-5BED891953C83C89',
      modalidad: 'DNIE_RENIEC',
      fechaFirma: new Date('2026-12-09T22:55:00Z'),
      portalPublico: 'https://sigd-suiza.duckdns.org',
    });

    const docFirmado = await PDFDocument.load(firmado);
    expect(docFirmado.getPageCount()).toBe(1);
    expect(firmado.length).toBeGreaterThan(Buffer.from(generado.bytes).length);
  });

  it('mantiene orden multipágina en resoluciones extensas (2 hojas) con cierre + tarjeta moderna en hoja 2', async () => {
    const generado = await a4GeneratorService.generar(
      crearContenidoResolucionEstandar(8, 3),
      crearOpcionesResolucion('RD-2026-000099'),
    );

    expect(generado.paginas).toBe(2);

    const stamper = new CvdStampService('https://sigd-suiza.duckdns.org');
    const preFirma = await stamper.estampar(Buffer.from(generado.bytes), 'CVD-2026-MULTI12345678');
    const firmado = await estamparSelloFirmaDigitalModernoPdf(preFirma, {
      firmanteNombre: 'Roberto Enrique Paredes Salazar',
      firmanteDni: '40128531',
      cargoAutoridad: 'DIRECTOR GENERAL',
      autoridadNombre: 'Roberto Enrique Paredes Salazar',
      cvd: 'CVD-2026-MULTI12345678',
      modalidad: 'INSTITUCIONAL_SERVIDOR',
      fechaFirma: new Date('2026-12-09T23:00:00Z'),
      portalPublico: 'https://sigd-suiza.duckdns.org',
    });

    const docFirmado = await PDFDocument.load(firmado);
    expect(docFirmado.getPageCount()).toBe(2);
    expect(firmado.length).toBeGreaterThan(preFirma.length);
  });
});
