import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  listarPlantillasDocumentales,
  obtenerPlantillaDocumental,
} from '../../../../src/domains/docucore/plantillasCatalogo.js';
import {
  calcularManifiestoAdjuntosSha256,
  cargarAdjuntoDocumento,
  sanitizarNombreArchivoAdjunto,
  validarBinarioAdjunto,
  type AlmacenAdjuntosS3Adapter,
} from '../../../../src/domains/docucore/documentoAdjuntos.service.js';
import { validarListaItemsSolicitud } from '../../../../src/domains/docucore/documentoItems.service.js';
import { generarVistaPreviaDocumentoPdf } from '../../../../src/domains/docucore/documentosEditor.service.js';

const PDF_MINIMO = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8');
const PNG_MINIMO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('IMP-05 Etapa 5C — Plantillas, ítems estructurados, PDF paginado y adjuntos binarios', () => {
  it('expone las 24 plantillas (18 históricas + 3 Bloque 05 + 3 Fase 1) con es_oficial=false', () => {
    const todas = listarPlantillasDocumentales();
    expect(todas).toHaveLength(24);
    expect(todas.every((p) => p.oficial === false)).toBe(true);

    const reqMat = obtenerPlantillaDocumental('REQUERIMIENTO_MATERIALES');
    expect(reqMat).toBeDefined();
    expect(reqMat?.nombre).toBe('Requerimiento de materiales');
    expect(reqMat?.autoridad?.requiereFirmaDigital).toBe(false);

    const solInt = obtenerPlantillaDocumental('SOLICITUD_INTERNA');
    expect(solInt).toBeDefined();
    expect(solInt?.autoridad?.requiereFirmaDigital).toBe(false);

    const carta = obtenerPlantillaDocumental('CARTA');
    expect(carta).toBeDefined();
    expect(carta?.autoridad?.requiereFirmaDigital).toBe(true);

    // No confundir CONSTANCIA_EXPEDITO académica con requerimiento de materiales
    const cexp = obtenerPlantillaDocumental('CONSTANCIA_EXPEDITO');
    expect(cexp?.categoria).toBe('ACADEMICO');
  });

  it('valida múltiples ítems estructurados, conserva cantidades exactas (2, 5, 2) y unidades (Unidad, Unidad, Paquete) y rechaza inválidos', () => {
    const validos = validarListaItemsSolicitud([
      { numeroItem: 2, descripcion: 'Plumones acrílicos', unidadMedida: 'Unidad', cantidadSolicitada: 5, justificacion: 'Pizarras laboratorio DSI' },
      { numeroItem: 1, descripcion: 'Bidón de agua 20 L', unidadMedida: 'Unidad', cantidadSolicitada: 2, justificacion: 'Oficina Coordinación DSI', observaciones: 'Entrega con envase vacío' },
      { numeroItem: 3, descripcion: 'Papel bond A4', unidadMedida: 'Paquete', cantidadSolicitada: 2, justificacion: 'Impresión de actas' },
    ]);
    expect(validos.map((i) => i.numeroItem)).toEqual([1, 2, 3]);
    expect(validos.map((i) => i.cantidadSolicitada)).toEqual([2, 5, 2]);
    expect(validos.map((i) => i.unidadMedida)).toEqual(['Unidad', 'Unidad', 'Paquete']);
    expect(validos.map((i) => i.descripcion)).toEqual([
      'Bidón de agua 20 L',
      'Plumones acrílicos',
      'Papel bond A4',
    ]);

    expect(() =>
      validarListaItemsSolicitud([
        { numeroItem: 1, descripcion: 'Bidón', unidadMedida: 'Unidad', cantidadSolicitada: 0, justificacion: 'Prueba inválida' },
      ]),
    ).toThrow(/inválidos/i);

    expect(() =>
      validarListaItemsSolicitud([
        { numeroItem: 1, descripcion: 'Item A', unidadMedida: 'Unidad', cantidadSolicitada: 1, justificacion: 'Just A' },
        { numeroItem: 1, descripcion: 'Item B', unidadMedida: 'Unidad', cantidadSolicitada: 2, justificacion: 'Just B' },
      ]),
    ).toThrow(/duplicado/i);
  });

  it('genera PDF A4 en una sola página para requerimiento corto de 3 ítems (2 Unidad, 5 Unidad, 2 Paquete)', async () => {
    const mockDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: 'inst-1', nombre: 'IESTP "Suiza"', abreviatura: 'IESTP SUIZA', ruc: '20123456789' }] };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return { rows: [{ nombre: 'Secretaria DSI', cargo: 'Secretaria de Apoyo', area_codigo: 'COORD_DSI', area_nombre: 'Coordinación DSI' }] };
        }
        return { rows: [] };
      }),
    };

    const tresItems = [
      { numeroItem: 1, codigoBien: 'MAT-01', descripcion: 'Bidón de agua de mesa 20 L', unidadMedida: 'Unidad', cantidadSolicitada: 2, justificacion: 'Consumo oficina DSI', observaciones: null },
      { numeroItem: 2, codigoBien: 'MAT-02', descripcion: 'Plumones acrílicos', unidadMedida: 'Unidad', cantidadSolicitada: 5, justificacion: 'Pizarras laboratorio DSI', observaciones: null },
      { numeroItem: 3, codigoBien: 'MAT-03', descripcion: 'Papel bond A4', unidadMedida: 'Paquete', cantidadSolicitada: 2, justificacion: 'Impresión de actas', observaciones: null },
    ];

    const pdf = await generarVistaPreviaDocumentoPdf(
      mockDb as never,
      {
        tipoCodigo: 'REQUERIMIENTO_MATERIALES',
        areaEmisoraCodigo: 'COORD_DSI',
        destinatario: 'Abastecimiento',
        asunto: 'Requerimiento corto de 3 materiales',
        fechaDocumento: '2026-11-29',
        cuerpo: 'Se solicita la atención de los materiales detallados.',
        conclusiones: 'Lugar de entrega: Coordinación DSI.',
      },
      '11111111-1111-4111-8111-111111111111',
      {
        esBorrador: false,
        numeroOficial: 'REQ-2099-COORD_DSI-0001',
        itemsSolicitud: tresItems,
        confirmacionOperativaAutenticada: true,
      },
    );

    expect(pdf.bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.paginas).toBe(1);
    expect(pdf.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('genera PDF A4 paginado correctamente con numerosos ítems y manifiesto de anexos sin desbordes', async () => {
    const mockDb = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: 'inst-1', nombre: 'IESTP "Suiza"', abreviatura: 'IESTP SUIZA', ruc: '20123456789' }] };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
          return { rows: [{ nombre: 'Secretaria DSI', cargo: 'Secretaria de Apoyo', area_codigo: 'COORD_DSI', area_nombre: 'Coordinación DSI' }] };
        }
        return { rows: [] };
      }),
    };

    const muchosItems = Array.from({ length: 24 }, (_, idx) => ({
      numeroItem: idx + 1,
      codigoBien: `MAT-${String(idx + 1).padStart(2, '0')}`,
      descripcion: `Material de oficina institucional ítem ${idx + 1}`,
      unidadMedida: 'Unidad',
      cantidadSolicitada: idx + 1,
      justificacion: 'Abastecimiento operativo ordinario de laboratorio y coordinación',
      observaciones: null,
    }));

    const pdf = await generarVistaPreviaDocumentoPdf(
      mockDb as never,
      {
        tipoCodigo: 'REQUERIMIENTO_MATERIALES',
        areaEmisoraCodigo: 'COORD_DSI',
        destinatario: 'Abastecimiento',
        asunto: 'Requerimiento múltiple de bienes y materiales',
        cuerpo: 'Se solicita la atención directa de los bienes detallados en la tabla adjunta.',
        conclusiones: 'Entrega en la oficina de Coordinación DSI.',
      },
      '11111111-1111-4111-8111-111111111111',
      {
        esBorrador: false,
        numeroOficial: 'OP-COORD_DSI-V1',
        itemsSolicitud: muchosItems,
        adjuntosManifiesto: [
          {
            nombreOriginal: 'cotizacion_referencial.pdf',
            tamanoBytes: 42_500,
            sha256: createHash('sha256').update('demo').digest('hex'),
          },
        ],
        confirmacionOperativaAutenticada: true,
      },
    );

    expect(pdf.bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.paginas).toBeGreaterThanOrEqual(2);
    expect(pdf.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('valida firmas binarias reales (magic bytes), rechaza ejecutables/HTML/SVG/path traversal y calcula manifiesto determinístico', () => {
    const okPdf = validarBinarioAdjunto({ nombreOriginal: 'sustento.pdf', bytes: PDF_MINIMO });
    expect(okPdf.mimeValidado).toBe('application/pdf');
    expect(okPdf.sha256).toMatch(/^[a-f0-9]{64}$/);

    const okPng = validarBinarioAdjunto({ nombreOriginal: 'foto_bidones.png', bytes: PNG_MINIMO });
    expect(okPng.mimeValidado).toBe('image/png');

    // Extensión falsificada (texto plano renombrado a .pdf)
    expect(() =>
      validarBinarioAdjunto({ nombreOriginal: 'falso.pdf', bytes: Buffer.from('esto no es un pdf') }),
    ).toThrow(/no coincide/i);

    // Ejecutable Windows (MZ)
    expect(() =>
      validarBinarioAdjunto({ nombreOriginal: 'malware.exe', bytes: Buffer.from([0x4d, 0x5a, 0x90, 0x00]) }),
    ).toThrow(/no está permitido/i);

    // MZ disfrazado de .pdf
    expect(() =>
      validarBinarioAdjunto({ nombreOriginal: 'disfrazado.pdf', bytes: Buffer.from([0x4d, 0x5a, 0x90, 0x00]) }),
    ).toThrow(/ejecutable/i);

    // HTML / SVG disfrazado de .png
    expect(() =>
      validarBinarioAdjunto({ nombreOriginal: 'xss.png', bytes: Buffer.from('<svg onload=alert(1)>') }),
    ).toThrow(/HTML, SVG/i);

    // Path traversal
    expect(() => sanitizarNombreArchivoAdjunto('../../etc/passwd.pdf')).toThrow(/no permitidas/i);

    // Manifiesto determinístico independiente del orden
    const h1 = calcularManifiestoAdjuntosSha256([
      { adjuntoId: 'b', nombreOriginal: 'b.pdf', sha256: '2'.repeat(64), tamanoBytes: 200 },
      { adjuntoId: 'a', nombreOriginal: 'a.pdf', sha256: '1'.repeat(64), tamanoBytes: 100 },
    ]);
    const h2 = calcularManifiestoAdjuntosSha256([
      { adjuntoId: 'a', nombreOriginal: 'a.pdf', sha256: '1'.repeat(64), tamanoBytes: 100 },
      { adjuntoId: 'b', nombreOriginal: 'b.pdf', sha256: '2'.repeat(64), tamanoBytes: 200 },
    ]);
    expect(h1).toBe(h2);
  });

  it('compensa eliminando el objeto S3 si falla el registro en PostgreSQL y no registra metadatos si falla MinIO', async () => {
    // Caso 1: Falla MinIO -> NO se inserta en PostgreSQL
    const dbMock1 = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_institucional d')) {
          return {
            rows: [{ institucion_id: 'inst-1', estado: 'BORRADOR', version: 1, tiene_envio: false, cantidad_actual: '0' }],
          };
        }
        throw new Error('No debía ejecutar INSERT si falló MinIO');
      }),
    };
    const almacenFalla: AlmacenAdjuntosS3Adapter = {
      subir: vi.fn(async () => {
        throw new Error('MinIO timeout');
      }),
      descargar: vi.fn(async () => null),
      eliminar: vi.fn(async () => undefined),
    };
    await expect(
      cargarAdjuntoDocumento(
        dbMock1 as never,
        {
          documentoId: '11111111-1111-4111-8111-111111111111',
          actorId: '22222222-2222-4222-8222-222222222222',
          nombreOriginal: 'prueba.pdf',
          bytes: PDF_MINIMO,
        },
        almacenFalla,
      ),
    ).rejects.toThrow('MinIO timeout');
    expect(dbMock1.query).toHaveBeenCalledTimes(1);

    // Caso 2: Sube a MinIO pero falla INSERT PG -> compensa llamando a eliminar(s3Key)
    const dbMock2 = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.documento_institucional d')) {
          return {
            rows: [{ institucion_id: 'inst-1', estado: 'BORRADOR', version: 1, tiene_envio: false, cantidad_actual: '0' }],
          };
        }
        throw new Error('PG constraint failure');
      }),
    };
    const almacenCompensa: AlmacenAdjuntosS3Adapter = {
      subir: vi.fn(async (s3Key) => ({ bucket: 'sigd-sandbox-e2e', s3Key })),
      descargar: vi.fn(async () => null),
      eliminar: vi.fn(async () => undefined),
    };
    await expect(
      cargarAdjuntoDocumento(
        dbMock2 as never,
        {
          documentoId: '11111111-1111-4111-8111-111111111111',
          actorId: '22222222-2222-4222-8222-222222222222',
          nombreOriginal: 'prueba.pdf',
          bytes: PDF_MINIMO,
        },
        almacenCompensa,
      ),
    ).rejects.toThrow('PG constraint failure');
    expect(almacenCompensa.eliminar).toHaveBeenCalledOnce();
  });
});
