import { describe, expect, it, afterEach, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { Pool } from 'pg';
import { MemorandoPdfService } from '../../../../src/domains/docucore/memorandoPdf.service.js';
import {
  crearMemorandoBorradorSchema,
  PLANTILLA_MEMORANDO_DEFAULT,
  PLANTILLA_MEMORANDO_NSP_V1,
  PLANTILLA_MEMORANDO_V2,
} from '../../../../src/domains/docucore/memorandos.types.js';
import { vistaPreviaEnVivoSchema } from '../../../../src/domains/docucore/motorDocumental.types.js';
import {
  listarConfiguracionesTiposDocumentales,
  resolverPlantillaDocumentalPermitida,
} from '../../../../src/domains/docucore/politicasDocumentales.service.js';

const AREA_ID_A = '11111111-1111-4111-8111-111111111111';
const AREA_ID_B = '22222222-2222-4222-8222-222222222222';
const TIPO_MEM_ID = 'a373f0c7-8d3e-4328-aec1-78409b539158';

describe('DocuCore — Plantillas versionadas de Ricardo (A4_V1 / A4_V2 / NSP_A4_V1)', () => {
  const envPrev = process.env.SIGD_LAB_MODE;
  const pdfService = new MemorandoPdfService();

  afterEach(() => {
    if (envPrev === undefined) {
      delete process.env.SIGD_LAB_MODE;
    } else {
      process.env.SIGD_LAB_MODE = envPrev;
    }
    vi.restoreAllMocks();
  });

  it('1. Mantiene MEMORANDO_A4_V1 intacta y por defecto sin exigir plantilla_codigo', async () => {
    const bufferV1 = await pdfService.generarVistaPreviaA4({
      documento_interno_id: '00000000-0000-4000-8000-000000000001',
      tipo_documental_codigo: 'MEM',
      asunto: 'Comunicación de cronograma regular v1',
      referencia: 'Exp. 2026-0001',
      cuerpo: 'Se mantiene íntegra la plantilla institucional base MEMORANDO_A4_V1.',
      area_emisora_nombre: 'Subdirección Académica',
      area_emisora_codigo: 'SDA',
      area_destinataria_nombre: 'Dirección General',
      area_destinataria_codigo: 'DIR',
      creado_en: new Date('2026-11-23T10:00:00Z'),
    });

    expect(bufferV1.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const doc = await PDFDocument.load(bufferV1);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getCreator()).not.toContain('MEMORANDO_A4_V2');
  });

  it('2. MEMORANDO_A4_V2 compone múltiples páginas con AST rico y sin fuga de contenido NSP', async () => {
    const parrafosLargos = Array.from({ length: 14 }, (_, idx) => ({
      type: 'paragraph' as const,
      attrs: { textAlign: 'justify' as const },
      content: [
        {
          type: 'text' as const,
          text: `Disposición operativa ${idx + 1}. Se requiere remitir la matriz consolidada de carga horaria, evidencias de seguimiento académico y conformidad documental conforme a los lineamientos institucionales vigentes durante el periodo lectivo.`,
          marks: idx === 0 ? [{ type: 'bold' as const }] : undefined,
        },
      ],
    }));

    const bufferV2 = await pdfService.generarPdfPreparadoParaFirmaA4({
      documento_interno_id: '00000000-0000-4000-8000-000000000002',
      tipo_documental_codigo: 'MEM',
      plantilla_codigo: PLANTILLA_MEMORANDO_V2,
      plantilla_version: 2,
      numero_documento: 'MEMORANDO N.º 000015-2026-IESTP-SUIZA/SDA',
      sigla_emisor: 'SDA',
      anio_fiscal: 2026,
      asunto: 'Actualización multipágina de carga académica',
      referencia: 'Oficio Múltiple 042-2026-DREU',
      cuerpo: 'Disposición operativa multipágina.',
      contenido_estructurado: {
        type: 'doc',
        content: [
          ...parrafosLargos,
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: 'Adjuntar cuadros de horas lectivas y no lectivas.' }],
                  },
                ],
              },
              {
                type: 'listItem',
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: 'Consignar visto bueno de coordinación académica.' }],
                  },
                ],
              },
            ],
          },
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  {
                    type: 'tableHeader',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Programa' }] }],
                  },
                  {
                    type: 'tableHeader',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Responsable' }] }],
                  },
                ],
              },
              {
                type: 'tableRow',
                content: [
                  {
                    type: 'tableCell',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Arquitectura de Plataformas' }] }],
                  },
                  {
                    type: 'tableCell',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Coordinación TI' }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
      area_emisora_nombre: 'Subdirección Académica',
      area_emisora_codigo: 'SDA',
      area_destinataria_nombre: 'Dirección General',
      area_destinataria_codigo: 'DIR',
      remitente_cargo: 'Subdirector Académico',
      remitente_nombre: 'Carlos Mendoza Ríos',
      destinatario_cargo: 'Director General',
      destinatario_nombre: 'Elena Paredes Vargas',
      creado_en: new Date('2026-11-23T10:00:00Z'),
      fecha_preparacion: new Date('2026-11-23T11:00:00Z'),
    });

    expect(bufferV2.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const pdfV2 = await PDFDocument.load(bufferV2);
    expect(pdfV2.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(pdfV2.getCreator()).toContain('MEMORANDO_A4_V2 v2');
    const rawLatin = bufferV2.toString('latin1');
    expect(rawLatin).not.toContain('NO SE PRESENT');
  });

  it('3. MEMORANDO_NSP_A4_V1 ajusta en 1 página A4 sin jerga interna ni improcedencia automática', async () => {
    const bufferNsp = await pdfService.generarVistaPreviaA4({
      documento_interno_id: '00000000-0000-4000-8000-000000000003',
      tipo_documental_codigo: 'MEM',
      plantilla_codigo: PLANTILLA_MEMORANDO_NSP_V1,
      plantilla_version: 1,
      datos_nsp: {
        procedimiento_tupa: 'Evaluación extraordinaria de unidad didáctica',
        fecha_citacion: '18 de noviembre de 2026',
        hora_citacion: '10:00 h',
        modalidad_citacion: 'Presencial — Laboratorio 2',
        observacion_comision: 'El solicitante no acudió tras treinta minutos de tolerancia.',
      },
      asunto: 'Remite constancia de inasistencia (NSP) para evaluación de expediente',
      referencia: 'Expediente EXP-2026-000014',
      expediente_cut: 'EXP-2026-000014',
      cuerpo:
        'PRIMERO.- Dejar constancia documentada de la inasistencia registrada.\n\nSEGUNDO.- Elevar el expediente a la autoridad competente para el trámite correspondiente.',
      area_emisora_nombre: 'Subdirección Académica',
      area_emisora_codigo: 'SDA',
      area_destinataria_nombre: 'Dirección General',
      area_destinataria_codigo: 'DIR',
      remitente_cargo: 'Subdirector Académico',
      remitente_nombre: 'Carlos Mendoza Ríos',
      destinatario_cargo: 'Director General',
      destinatario_nombre: 'Elena Paredes Vargas',
      creado_en: new Date('2026-11-23T10:00:00Z'),
    });

    expect(bufferNsp.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const pdfNsp = await PDFDocument.load(bufferNsp);
    expect(pdfNsp.getPageCount()).toBe(1);
    expect(pdfNsp.getCreator()).toContain('MEMORANDO_NSP_A4_V1 v1');

    const rawLatin = bufferNsp.toString('latin1');
    expect(rawLatin).not.toContain('RutaDoc');
    expect(rawLatin).not.toContain('OrganiCore');
    expect(rawLatin).not.toContain('PAdES');
    expect(rawLatin).not.toContain('IMPROCEDENCIA AUTOM');
  });

  it('4. Esquemas Zod rechazan datos_nsp si la plantilla no es MEMORANDO_NSP_A4_V1', () => {
    const resBorrador = crearMemorandoBorradorSchema.safeParse({
      area_emisora_id: AREA_ID_A,
      area_destinataria_id: AREA_ID_B,
      asunto: 'Memorando general regular sin NSP',
      cuerpo: 'Contenido institucional válido con extensión suficiente.',
      plantilla_codigo: PLANTILLA_MEMORANDO_V2,
      datos_nsp: { procedimiento_tupa: 'TUPA incompatible' },
    });
    expect(resBorrador.success).toBe(false);

    const resPreview = vistaPreviaEnVivoSchema.safeParse({
      tipo_documental_codigo: 'MEM',
      area_emisora_id: AREA_ID_A,
      plantilla_codigo: PLANTILLA_MEMORANDO_DEFAULT,
      datos_nsp: { fecha_citacion: '2026-11-20' },
    });
    expect(resPreview.success).toBe(false);
  });

  it('5. Bloquea plantillas no aprobadas fuera de sigd_lab y las habilita solo con SIGD_LAB_MODE=true', async () => {
    const dbMock = {
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            codigo: PLANTILLA_MEMORANDO_V2,
            version: 2,
            vigente: true,
            aprobado_oficial: false,
            esquema_campos: { especialidad: 'GENERAL', laboratorio_solo: true },
          },
        ],
      }),
    } as unknown as Pool;

    const configMem = {
      tipo_documental_id: TIPO_MEM_ID,
      codigo: 'MEM',
      nombre: 'Memorando Institucional',
      estado_implementacion: 'OPERATIVO' as const,
      es_operativo: true,
      vigente: true,
      plantilla_codigo: PLANTILLA_MEMORANDO_DEFAULT,
      campos_requeridos: [],
      firma_requerida: true,
      requiere_numeracion: true,
      flujo_aprobacion: 'AUTORIDAD_UNIDAD',
      admite_autonomo: true,
      requiere_expediente: false,
      admite_expediente: true,
      entrega_tipo: 'INTERNA' as const,
      estados_permitidos: ['BORRADOR'],
      formato_numeracion: null,
      prefijo_titulo_pdf: 'MEMORANDO',
      subtitulo_pdf: 'DOCUMENTO INTERNO INSTITUCIONAL',
      aprobado_oficial: false,
      observaciones: null,
    };

    delete process.env.SIGD_LAB_MODE;
    await expect(
      resolverPlantillaDocumentalPermitida(dbMock, configMem, PLANTILLA_MEMORANDO_V2),
    ).rejects.toMatchObject({
      status: 422,
      code: 'PLANTILLA_NO_HABILITADA_FUERA_DE_LABORATORIO',
    });

    process.env.SIGD_LAB_MODE = 'true';
    const permitida = await resolverPlantillaDocumentalPermitida(
      dbMock,
      configMem,
      PLANTILLA_MEMORANDO_V2,
    );
    expect(permitida.codigo).toBe(PLANTILLA_MEMORANDO_V2);
    expect(permitida.version).toBe(2);
  });

  it('6. El catálogo oculta plantillas laboratorio_solo fuera de sigd_lab', async () => {
    const queryMock = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ cfg: 'ok', vinc: 'ok' }] })
      .mockResolvedValueOnce({
        rows: [
          {
            tipo_documental_id: TIPO_MEM_ID,
            codigo: 'MEM',
            nombre: 'Memorando Institucional',
            estado_implementacion: 'OPERATIVO',
            es_operativo: true,
            vigente: true,
            plantilla_codigo: PLANTILLA_MEMORANDO_DEFAULT,
            campos_requeridos: ['asunto', 'cuerpo'],
            firma_requerida: true,
            requiere_numeracion: true,
            flujo_aprobacion: 'AUTORIDAD_UNIDAD',
            admite_autonomo: true,
            requiere_expediente: false,
            admite_expediente: true,
            entrega_tipo: 'INTERNA',
            estados_permitidos: ['BORRADOR'],
            formato_numeracion: null,
            prefijo_titulo_pdf: 'MEMORANDO',
            subtitulo_pdf: 'DOCUMENTO INTERNO INSTITUCIONAL',
            aprobado_oficial: false,
            observaciones: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            tipo_documental_id: TIPO_MEM_ID,
            codigo: PLANTILLA_MEMORANDO_DEFAULT,
            version: 1,
            titulo_encabezado: 'MEMORANDO',
            subtitulo_encabezado: 'DOCUMENTO INTERNO INSTITUCIONAL',
            esquema_campos: {},
            vigente: true,
            aprobado_oficial: false,
          },
          {
            tipo_documental_id: TIPO_MEM_ID,
            codigo: PLANTILLA_MEMORANDO_V2,
            version: 2,
            titulo_encabezado: 'MEMORANDO',
            subtitulo_encabezado: 'RICARDO V2',
            esquema_campos: { laboratorio_solo: true, especialidad: 'GENERAL' },
            vigente: true,
            aprobado_oficial: false,
          },
          {
            tipo_documental_id: TIPO_MEM_ID,
            codigo: PLANTILLA_MEMORANDO_NSP_V1,
            version: 1,
            titulo_encabezado: 'MEMORANDO NSP',
            subtitulo_encabezado: 'RICARDO NSP V1',
            esquema_campos: { laboratorio_solo: true, especialidad: 'NSP' },
            vigente: true,
            aprobado_oficial: false,
          },
        ],
      });

    delete process.env.SIGD_LAB_MODE;
    const catProd = await listarConfiguracionesTiposDocumentales({ query: queryMock } as unknown as Pool);
    const memProd = catProd.tipos.find((t) => t.codigo === 'MEM');
    expect(memProd?.plantilla_codigo).toBe(PLANTILLA_MEMORANDO_DEFAULT);
    expect(memProd?.plantillas_disponibles?.map((p) => p.codigo)).toEqual([
      PLANTILLA_MEMORANDO_DEFAULT,
    ]);
  });
});
