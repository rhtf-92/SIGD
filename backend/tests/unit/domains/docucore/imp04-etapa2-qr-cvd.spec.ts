import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  construirUrlVerificacionPublica,
  generarCvdUnicoSeguro,
  generarQrVerificacionPng,
  resolverUrlBasePublicaSigd,
} from '../../../../src/domains/docucore/cvdGenerator.service.js';
import { consultarDocumentoPublicoPorCvd } from '../../../../src/domains/docucore/cvdVerificacion.service.js';
import { crearVerificadorCvd } from '../../../../src/domains/docucore/validadorCvd.controller.js';
import { A4GeneratorService } from '../../../../src/domains/docucore/a4Generator.service.js';
import {
  evaluarCoincidenciaNombreInstitucional,
  extraerNombreTitularCertificado,
} from '../../../../src/domains/docucore/verificadorPadesServidor.service.js';
import { AppError, NotFoundError, ValidationError } from '../../../../src/shared/domain/errors/index.js';

function crearMockResponse() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader: vi.fn((k: string, v: string) => {
      headers[k.toLowerCase()] = v;
      return res;
    }),
    status: vi.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    json: vi.fn((payload: unknown) => {
      body = payload;
      return res;
    }),
  };
  return {
    res: res as unknown as Response,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

function crearMockPoolDocuCore(opts: {
  cvd: string;
  estadoDoc: string;
  esPruebaSintetica?: boolean;
  emisionInstitucionalValida?: boolean;
  conFirma?: boolean;
  sha256Firmado?: string;
  s3Bucket?: string;
  s3Key?: string;
  conSustitucion?: boolean;
  nombreCuentaPlan?: string;
  titularCertificadoEvento?: string;
}) {
  const nombreCuenta = opts.nombreCuentaPlan ?? 'Salas Ormeño Geric Aldair';
  const prepDetalle = JSON.stringify({
    versionAprobada: 1,
    numeroOficial: 'MEM-2099-COORD_DSI-0009',
    numeroCorrelativo: 9,
    serieAnio: 2099,
    prefijoSerie: 'MEM_TEST',
    cvd: opts.cvd,
    urlVerificacionPublica: `https://sigd.dominio-institucional.edu.pe/validador-cvd/${opts.cvd}`,
    sha256Pdf: 'a'.repeat(64),
    esPruebaSintetica: opts.esPruebaSintetica ?? true,
    emisionInstitucionalValida: opts.emisionInstitucionalValida ?? false,
    firmantes: [
      {
        orden: 1,
        rolEsperado: 'COORDINADOR_AREA',
        usuarioId: '11111111-1111-4111-8111-111111111111',
        nombre: nombreCuenta,
        cargo: 'Coordinador de Área Académica',
        areaCodigo: 'COORD_DSI',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        tipoAutoridad: 'TITULAR',
      },
    ],
  });

  const eventos: Array<{ tipo_evento: string; detalle: string; actor_id: string | null; creado_en: string }> = [
    {
      tipo_evento: 'PREPARADO_PARA_FIRMA',
      detalle: prepDetalle,
      actor_id: '11111111-1111-4111-8111-111111111111',
      creado_en: '2026-11-29T12:00:00.000Z',
    },
  ];
  if (opts.conFirma) {
    eventos.push({
      tipo_evento: 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION',
      detalle: JSON.stringify({
        firmanteUsuarioId: '11111111-1111-4111-8111-111111111111',
        firmanteNombre: nombreCuenta,
        cuentaFirmanteNombre: nombreCuenta,
        ...(opts.titularCertificadoEvento ? { titularCertificado: opts.titularCertificadoEvento } : {}),
        dniTitular: '00000001',
        correoInterno: 'geric.firma.demo@iestp-suiza.edu.pe',
        emisorCertificado: 'ECEP-RENIEC CA Class 2 II',
        sha256PdfFirmado: opts.sha256Firmado ?? 'b'.repeat(64),
        s3BucketFirmado: opts.s3Bucket ?? 'sigd-sandbox-e2e',
        s3KeyFirmado: opts.s3Key ?? 'docucore/firmados/2099/memorandum/doc_v1.pdf',
        custodiaPersistenteS3: true,
        finalizacionTecnicaDemo: true,
      }),
      actor_id: '11111111-1111-4111-8111-111111111111',
      creado_en: '2026-11-29T12:30:00.000Z',
    });
    eventos.push({
      tipo_evento: 'FIRMA_TECNICA_DEMO_COMPLETADA',
      detalle: JSON.stringify({
        sha256PdfFirmado: opts.sha256Firmado ?? 'b'.repeat(64),
        custodiaPersistenteS3: true,
        finalizacionTecnicaDemo: true,
      }),
      actor_id: '11111111-1111-4111-8111-111111111111',
      creado_en: '2026-11-29T12:30:01.000Z',
    });
  }
  if (opts.conSustitucion) {
    eventos.push({
      tipo_evento: 'DOCUMENTO_SUSTITUIDO',
      detalle: JSON.stringify({ motivo: 'Reemplazado por versión 2' }),
      actor_id: '11111111-1111-4111-8111-111111111111',
      creado_en: '2026-11-29T13:00:00.000Z',
    });
  }

  const query = vi.fn(async (sql: string) => {
    if (sql.includes('FROM sigd_doc.documento_institucional_evento ev') && sql.includes('JOIN sigd_doc.documento_institucional d')) {
      return {
        rowCount: 1,
        rows: [
          {
            documento_id: '22222222-2222-4222-8222-222222222222',
            tipo_codigo: 'MEMORANDUM',
            numero_oficial: 'MEM-2099-COORD_DSI-0009',
            fecha_documento: '2026-11-29',
            area_emisora_codigo: 'COORD_DSI',
            area_nombre: 'Coordinación de Desarrollo de Sistemas de Información',
            estado: opts.estadoDoc,
            version: 1,
            sha256_pdf: 'a'.repeat(64),
            firmado_pdf_sha256: opts.conFirma ? (opts.sha256Firmado ?? 'b'.repeat(64)) : null,
            firmado_en: opts.conFirma ? '2026-11-29T12:30:00.000Z' : null,
            emitido_en: null,
            anulado_en: opts.estadoDoc === 'ANULADO' ? '2026-11-29T14:00:00.000Z' : null,
            sustituido_en: opts.conSustitucion ? '2026-11-29T13:00:00.000Z' : null,
            preparacion_detalle: prepDetalle,
          },
        ],
      };
    }
    if (sql.includes('FROM sigd_doc.documento_institucional_evento') && sql.includes('WHERE documento_id = $1::uuid')) {
      return { rowCount: eventos.length, rows: eventos };
    }
    return { rowCount: 0, rows: [] };
  });

  return { query } as unknown as Pool;
}

describe('IMP-04 Etapa 2 y Cierre Bloque 04 — QR, CVD, Paginación A4/PAdES e Identidad', () => {
  it('genera CVDs únicos, impredecibles y con formato CVD-YYYY-16HEX', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ existe: false }] }) };
    const generados = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const cvd = await generarCvdUnicoSeguro(db, 2099);
      expect(cvd).toMatch(/^CVD-2099-[A-F0-9]{16}$/);
      generados.add(cvd);
    }
    expect(generados.size).toBe(20);
  });

  it('exige SIGD_PUBLIC_BASE_URL HTTPS explícita en producción (sin localhost, IP ni dominio ficticio) y permite localhost solo en local', () => {
    expect(
      resolverUrlBasePublicaSigd({
        NODE_ENV: 'production',
        SIGD_PUBLIC_BASE_URL: 'https://sigd.iestp-suiza.edu.pe/',
      }),
    ).toBe('https://sigd.iestp-suiza.edu.pe');

    // En producción sin configurar -> AppError 503 (sin inventar dominio ficticio)
    expect(() =>
      resolverUrlBasePublicaSigd({ NODE_ENV: 'production' }),
    ).toThrow(AppError);

    // En producción rechaza http://, localhost, IP literal y dominios .local / .example
    for (const invalida of [
      'http://localhost:5178',
      'https://localhost:5178',
      'https://192.168.1.10:5178',
      'https://sigd.example',
      'http://sigd.iestp-suiza.edu.pe',
    ]) {
      expect(() =>
        resolverUrlBasePublicaSigd({
          NODE_ENV: 'production',
          SIGD_PUBLIC_BASE_URL: invalida,
        }),
      ).toThrow(AppError);
    }

    // Fuera de producción permite localhost exclusivamente para pruebas locales
    expect(resolverUrlBasePublicaSigd({ NODE_ENV: 'development' })).toBe('http://localhost:5178');

    expect(
      construirUrlVerificacionPublica('CVD-2026-A1B2C3D4E5F60718', {
        NODE_ENV: 'production',
        SIGD_PUBLIC_BASE_URL: 'https://sigd.iestp-suiza.edu.pe',
      }),
    ).toBe('https://sigd.iestp-suiza.edu.pe/validador-cvd/CVD-2026-A1B2C3D4E5F60718');
  });

  it('coordina paginación A4/PAdES sin colisiones (corto 1 pág., contenido MEM-0004 2 págs., y 3 firmantes) antes del SHA-256', async () => {
    const cvd = 'CVD-2099-9F8E7D6C5B4A3210';
    const url = construirUrlVerificacionPublica(cvd, {
      NODE_ENV: 'production',
      SIGD_PUBLIC_BASE_URL: 'https://sigd.iestp-suiza.edu.pe',
    });
    const qrPngBytes = await generarQrVerificacionPng(url);
    expect(Buffer.from(qrPngBytes.slice(0, 8)).toString('hex')).toBe('89504e470d0a1a0a');

    const a4 = new A4GeneratorService();

    // 1) Documento corto -> permanece en 1 página y expone SIGD_SIG_TOP_Y >= 234 y SIGD_SIG_MIN_Y=164
    const corto = await a4.generar(
      {
        bloques: [
          { tipo: 'encabezado', texto: 'MEMORÁNDUM N° MEM-2099-COORD_DSI-0009' },
          { tipo: 'parrafo', texto: 'Prueba breve de documento de una sola página.' },
          { tipo: 'parrafo', texto: 'Atentamente,', espacioAntes: 14, espacioDespues: 8 },
        ],
      },
      {
        membrete: {
          institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA',
          unidad: 'Coordinación de Desarrollo de Sistemas de Información',
          numeroDocumento: 'MEM-2099-COORD_DSI-0009',
          correlativo: 'MEM-2099-COORD_DSI-0009',
          verificacionCvd: { cvd, urlPublica: url, qrPngBytes },
        },
        reservaFirmaDigital: { cantidadFirmantes: 1, incluirBloqueQrCvd: true },
      },
    );
    expect(corto.paginas).toBe(1);
    const cortoTxt = Buffer.from(corto.bytes).toString('latin1');
    const cortoTop = Number(cortoTxt.match(/SIGD_SIG_TOP_Y=(\d+)/)?.[1] ?? 0);
    expect(cortoTop).toBeGreaterThanOrEqual(234);
    expect(cortoTxt).toContain('SIGD_SIG_MIN_Y=164');

    // 2) Contenido exacto del MEM-2099-COORD_DSI-0004 (ficha + párrafos + lista de 5 ítems + cierre)
    //    Debe saltar limpiamente a 2 páginas para no invadir la zona de firma (164..234) ni QR/CVD (102..152)
    const mem0004 = await a4.generar(
      {
        subtitulo: 'MEMORÁNDUM — DOCUMENTO INTERNO',
        bloques: [
          {
            tipo: 'tabla',
            columnas: ['DATO INSTITUCIONAL', 'DETALLE DEL DOCUMENTO'],
            filas: [
              ['A / DESTINATARIO:', 'Soporte Informático (TI)'],
              ['CARGO / DEPENDENCIA:', 'Unidad vacante'],
              ['DE / AUTORIDAD EMISORA:', 'Aldair Quiste — Coordinador Académico (COORD_DSI)'],
              ['APROBACIÓN PREVIA:', 'Aldair Quiste (Coordinador Académico)'],
              ['ASUNTO:', 'Validación integral de firma digital, QR y CVD'],
              ['FECHA:', '2026-11-29'],
              ['REFERENCIA:', 'SIGD RENATO — Cierre académico del Bloque 04'],
            ],
            anchosRelativos: [0.32, 0.68],
            cuerpo: 9.2,
          },
          { tipo: 'separador', grosor: 0.75, espacio: 6 },
          { tipo: 'encabezado', nivel: 2, texto: 'CONTENIDO', alineacion: 'izquierda' },
          {
            tipo: 'parrafo',
            texto: 'Por medio del presente, se realiza la validación integral del módulo de gestión documental y firma digital del Sistema Integral de Gestión Documentaria (SIGD).',
          },
          {
            tipo: 'parrafo',
            texto: 'La presente prueba tiene como finalidad comprobar las siguientes funcionalidades:',
          },
          {
            tipo: 'lista',
            marcador: 'vinetas',
            items: [
              'Generación de documentos institucionales en formato PDF.',
              'Firma digital mediante DNI electrónico.',
              'Incorporación del código QR y Código de Verificación Digital (CVD).',
              'Almacenamiento persistente y recuperación del documento firmado.',
              'Consulta pública y verificación de la integridad documental.',
            ],
          },
          {
            tipo: 'parrafo',
            texto: 'Esta evaluación corresponde al cierre académico del Bloque 04 del proyecto SIGD RENATO, orientado a su posterior presentación y despliegue web.',
          },
          {
            tipo: 'parrafo',
            texto: 'El presente documento es exclusivamente académico y no genera obligaciones administrativas ni institucionales.',
          },
          { tipo: 'parrafo', texto: 'Atentamente,', espacioAntes: 14, espacioDespues: 8 },
        ],
      },
      {
        membrete: {
          institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
          unidad: 'Coordinación de Desarrollo de Sistemas de Información (COORD_DSI)',
          direccion: 'Av. Túpac Amaru Km. 4.5, Manantay - Pucallpa, Ucayali',
          tipoDocumento: 'MEMORÁNDUM',
          numeroDocumento: 'MEM-2099-COORD_DSI-0004 [PRUEBA TÉCNICA — PLANTILLA NO RATIFICADA]',
          correlativo: 'MEM-2099-COORD_DSI-0004',
          pieNota: 'PRUEBA ACADÉMICA — SIN VALIDEZ INSTITUCIONAL NI EMISIÓN OFICIAL (SIGD DocuCore).',
          verificacionCvd: { cvd, urlPublica: url, qrPngBytes },
        },
        margenesMm: { superior: 25, inferior: 25, izquierdo: 25, derecho: 25 },
        reservaFirmaDigital: { cantidadFirmantes: 1, incluirBloqueQrCvd: true },
      },
    );
    expect(mem0004.paginas).toBe(2);
    const mem0004Txt = Buffer.from(mem0004.bytes).toString('latin1');
    const mem0004Top = Number(mem0004Txt.match(/SIGD_SIG_TOP_Y=(\d+)/)?.[1] ?? 0);
    expect(mem0004Top).toBeGreaterThanOrEqual(234);

    // 3) 3 firmantes -> reserva 2 filas (>= 314 pt) y declara SIGD_SIG_COUNT=3
    const tresFirmas = await a4.generar(
      {
        bloques: [
          { tipo: 'encabezado', texto: 'ACTA DE VALIDACIÓN CONJUNTA' },
          { tipo: 'parrafo', texto: 'Documento suscrito secuencialmente por tres firmantes.' },
          { tipo: 'parrafo', texto: 'Atentamente,', espacioAntes: 14, espacioDespues: 8 },
        ],
      },
      {
        membrete: {
          institucion: 'IESTP SUIZA',
          correlativo: 'ACT-2099-COORD_DSI-0001',
          verificacionCvd: { cvd, urlPublica: url, qrPngBytes },
        },
        reservaFirmaDigital: { cantidadFirmantes: 3, incluirBloqueQrCvd: true },
      },
    );
    const tresTxt = Buffer.from(tresFirmas.bytes).toString('latin1');
    const tresTop = Number(tresTxt.match(/SIGD_SIG_TOP_Y=(\d+)/)?.[1] ?? 0);
    expect(tresTop).toBeGreaterThanOrEqual(314);
    expect(tresTxt).toContain('SIGD_SIG_COUNT=3');
  });

  it('extrae titular real del certificado sin DNI, detecta discrepancia con cuenta institucional y bloquea emisión oficial', async () => {
    const titular = extraerNombreTitularCertificado(
      'C = PE, serialNumber = PNOPE-00000001, CN = SALAS ORMEÑO GERIC ALDAIR FIR 00000001 hard, SN = SALAS ORMEÑO, GN = GERIC ALDAIR',
    );
    expect(titular).toBe('GERIC ALDAIR SALAS ORMEÑO');
    expect(titular).not.toContain('00000001');

    const disp = evaluarCoincidenciaNombreInstitucional('Aldair Quiste', titular);
    expect(disp.discrepancia).toBe(true);
    expect(disp.detalle).toContain('bloqueada la emisión oficial');

    const ok = evaluarCoincidenciaNombreInstitucional('Salas Ormeño Geric Aldair', titular);
    expect(ok.coincide).toBe(true);
    expect(ok.discrepancia).toBe(false);

    // Simula documento ya firmado tipo MEM-0004 (WORM histórico sin titularCertificado, leído de /Name del PDF custodiado)
    const cvd = 'CVD-2099-1122334455667788';
    const pdfSimulado = Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Type /Sig /Name (GERIC ALDAIR SALAS ORME\\321O) >>\nendobj\n%%EOF\n',
      'latin1',
    );
    const shaEsperado = crypto.createHash('sha256').update(pdfSimulado).digest('hex');
    const pool = crearMockPoolDocuCore({
      cvd,
      estadoDoc: 'EMITIDO',
      esPruebaSintetica: false,
      emisionInstitucionalValida: true,
      conFirma: true,
      sha256Firmado: shaEsperado,
      nombreCuentaPlan: 'Aldair Quiste',
    });

    const dto = await consultarDocumentoPublicoPorCvd(pool, cvd, async () => pdfSimulado);
    expect(dto).not.toBeNull();
    expect(dto!.documento.firmantes[0].titularCertificado).toBe('GERIC ALDAIR SALAS ORMEÑO');
    expect(dto!.documento.firmantes[0].cuentaInstitucional).toBe('Aldair Quiste');
    expect(dto!.documento.firmantes[0].discrepanciaIdentidad).toBe(true);
    // Discrepancia impide acreditar emisión oficial
    expect(dto!.emisionOficial).toBe(false);
    expect(dto!.estadoDocumental).toBe('FIRMADO_TECNICAMENTE_DEMO');

    // Privacidad: nunca exponer DNI ni correo ni asunto ni descarga pública
    expect(dto!.documento.asunto).toBeNull();
    expect(dto!.documento.urlDescargaAutentica).toBe('');
    const serializado = JSON.stringify(dto);
    expect(serializado).not.toContain('00000001');
    expect(serializado).not.toContain('geric.firma.demo@');
  });

  it('detecta manipulación de bytes custodiados en MinIO (COMPROMETIDA)', async () => {
    const cvd = 'CVD-2099-ABCDEF0123456789';
    const pdfAlterado = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog /Comment (CONTENIDO ALTERADO) >> endobj\n%%EOF\n', 'latin1');
    const pool = crearMockPoolDocuCore({
      cvd,
      estadoDoc: 'RESERVADO_PARA_FIRMA',
      conFirma: true,
      sha256Firmado: 'f'.repeat(64),
    });

    const dto = await consultarDocumentoPublicoPorCvd(pool, cvd, async () => pdfAlterado);
    expect(dto!.integridadCustodia.estado).toBe('COMPROMETIDA');
    expect(dto!.esValido).toBe(false);
  });

  it('diferencia estados PENDIENTE_DE_FIRMA, ANULADO y SUSTITUIDO', async () => {
    const cvd = 'CVD-2099-AAAA1111BBBB2222';
    const pendiente = await consultarDocumentoPublicoPorCvd(
      crearMockPoolDocuCore({ cvd, estadoDoc: 'RESERVADO_PARA_FIRMA', conFirma: false }),
      cvd,
    );
    expect(pendiente!.estadoDocumental).toBe('PENDIENTE_DE_FIRMA');
    expect(pendiente!.integridadCustodia.estado).toBe('PENDIENTE_DE_FIRMA');

    const anulado = await consultarDocumentoPublicoPorCvd(
      crearMockPoolDocuCore({ cvd, estadoDoc: 'ANULADO', conFirma: false }),
      cvd,
    );
    expect(anulado!.estadoDocumental).toBe('ANULADO');
    expect(anulado!.esValido).toBe(false);

    const sustituido = await consultarDocumentoPublicoPorCvd(
      crearMockPoolDocuCore({ cvd, estadoDoc: 'RESERVADO_PARA_FIRMA', conFirma: true, conSustitucion: true }),
      cvd,
    );
    expect(sustituido!.estadoDocumental).toBe('SUSTITUIDO');
    expect(sustituido!.esValido).toBe(false);
  });

  it('endpoint público devuelve HTTP 200 + Cache-Control: no-store para CVD válido, 404 para inexistente y 400 para formato inválido', async () => {
    const cvd = 'CVD-2099-0011223344556677';
    const pdfSimulado = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'latin1');
    const shaEsperado = crypto.createHash('sha256').update(pdfSimulado).digest('hex');

    const poolOk = crearMockPoolDocuCore({
      cvd,
      estadoDoc: 'RESERVADO_PARA_FIRMA',
      conFirma: true,
      sha256Firmado: shaEsperado,
      titularCertificadoEvento: 'GERIC ALDAIR SALAS ORMEÑO',
    });
    const handlerOk = crearVerificadorCvd(poolOk, {
      generarUrlDescarga: vi.fn(),
      obtenerContenidoDocumento: vi.fn().mockResolvedValue(pdfSimulado),
    });

    const mockResOk = crearMockResponse();
    await handlerOk({ params: { cvd } } as unknown as Request, mockResOk.res);
    expect(mockResOk.getStatus()).toBe(200);
    expect(mockResOk.getHeaders()['cache-control']).toBe('no-store');
    expect((mockResOk.getBody() as { estadoDocumental: string }).estadoDocumental).toBe('FIRMADO_TECNICAMENTE_DEMO');

    const poolVacio = { query: vi.fn().mockResolvedValue({ rowCount: 0, rows: [] }) } as unknown as Pool;
    const handler404 = crearVerificadorCvd(poolVacio);
    await expect(
      handler404({ params: { cvd: 'CVD-2026-0000000000000000' } } as unknown as Request, crearMockResponse().res),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      handler404({ params: { cvd: 'INVALIDO' } } as unknown as Request, crearMockResponse().res),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
