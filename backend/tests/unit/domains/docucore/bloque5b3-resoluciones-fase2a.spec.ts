import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { renderizarResolucionProvisionalA4 } from '../../../../src/domains/docucore/resolucionPdf.helper.js';
import {
  datosResolucionInstitucionalSchema,
  devolverBorradorResolucionSchema,
  enviarRevisionResolucionSchema,
  observarResolucionSchema,
} from '../../../../src/domains/docucore/resolucionesInstitucionales.types.js';
import { evaluarPoliticaDocumentalUnidad } from '../../../../src/domains/docucore/politicasDocumentales.service.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';

function decodificarTextoPaginaPdf(doc: PDFDocument, pageIndex: number): string {
  const page = doc.getPage(pageIndex);
  const contents = page.node.get(PDFName.of('Contents'));
  const chunks: string[] = [];

  const leerStream = (refOrObj: unknown) => {
    const resolved = doc.context.lookup(refOrObj as any);
    if (resolved instanceof PDFRawStream) {
      let texto = '';
      try {
        texto = zlib.inflateSync(resolved.contents).toString('latin1');
      } catch {
        texto = Buffer.from(resolved.contents).toString('latin1');
      }
      const hexDecodificados = texto.replace(/<([0-9a-fA-F]+)>/g, (_, hex: string) =>
        Buffer.from(hex, 'hex').toString('latin1'),
      );
      chunks.push(texto, hexDecodificados);
    }
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      leerStream(contents.get(i));
    }
  } else if (contents) {
    leerStream(contents);
  }
  return chunks.join('\n');
}

function crearDbMockPolitica(opts: {
  m61Ok?: boolean;
  areaRow?: { area_id: string; codigo: string; nombre: string; tipo_unidad: string; path_ltree: string } | null;
  tipoRow?: {
    tipo_documental_id: string;
    codigo: string;
    nombre: string;
    estado_implementacion: string;
    es_operativo: boolean;
    vigente: boolean;
    plantilla_codigo: string;
    campos_requeridos: string[];
    firma_requerida: boolean;
    requiere_numeracion: boolean;
    flujo_aprobacion: string;
    admite_autonomo: boolean;
    requiere_expediente: boolean;
    admite_expediente: boolean;
    entrega_tipo: string;
    estados_permitidos: string[];
    formato_numeracion: string;
    prefijo_titulo_pdf: string;
    subtitulo_pdf: string;
    aprobado_oficial: boolean;
    observaciones: string | null;
  } | null;
  politicasRows?: Array<{
    politica_id: string;
    area_id: string;
    area_codigo: string;
    area_nombre: string;
    aplica_subarbol: boolean;
    accion: string;
    roles_permitidos: string[];
    requiere_jefatura: boolean;
    activo: boolean;
    observaciones: string | null;
  }>;
}) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    const sqlNorm = sql.replace(/\s+/g, ' ').trim();
    if (sqlNorm.includes('to_regclass')) {
      const ok = opts.m61Ok ?? true;
      return { rows: [{ cfg: ok ? 'sigd_doc.configuracion_tipo_documento' : null, vinc: ok ? 'sigd_doc.documento_interno_actuacion_vinculo' : null }], rowCount: 1 };
    }
    if (sqlNorm.includes('FROM sigd_doc.configuracion_tipo_documento')) {
      return { rows: opts.tipoRow ? [opts.tipoRow] : [], rowCount: opts.tipoRow ? 1 : 0 };
    }
    if (sqlNorm.includes('FROM sigd_org.unidad_organizacional') || sqlNorm.includes('FROM sigd_org.area WHERE area_id')) {
      return { rows: opts.areaRow ? [opts.areaRow] : [], rowCount: opts.areaRow ? 1 : 0 };
    }
    if (sqlNorm.includes('SELECT DISTINCT area_id::text')) {
      return { rows: opts.areaRow ? [{ area_id: opts.areaRow.area_id }] : [], rowCount: opts.areaRow ? 1 : 0 };
    }
    if (sqlNorm.includes('SELECT fuente FROM (')) {
      return { rows: [{ fuente: 'ASIGNACION_PERSONAL' }], rowCount: 1 };
    }
    if (sqlNorm.includes('FROM sigd_org.permiso_sistema') || sqlNorm.includes('p.codigo')) {
      return {
        rows: [
          { codigo: 'DOCUMENTO_REDACTAR' },
          { codigo: 'DOCUMENTO_VER' },
          { codigo: 'DOCUMENTO_REVISAR' },
        ],
        rowCount: 3,
      };
    }
    if (sqlNorm.includes('FROM sigd_doc.politica_documental_unidad')) {
      if (sqlNorm.includes('SELECT EXISTS(')) {
        const existe = (opts.politicasRows ?? []).length > 0;
        return { rows: [{ existe }], rowCount: 1 };
      }
      const accionFiltro = Array.isArray(params) && params.length >= 3 ? String(params[2]) : null;
      const filtradas = (opts.politicasRows ?? []).filter((r) => !accionFiltro || r.accion === accionFiltro);
      return { rows: filtradas, rowCount: filtradas.length };
    }
    return { rows: [], rowCount: 0 };
  });

  return { query } as any;
}

const TIPO_RES_ROW = {
  tipo_documental_id: 'd0000000-0000-4000-8000-000000000003',
  codigo: 'RES',
  nombre: 'Resolución Directoral / Institucional',
  estado_implementacion: 'OPERATIVO',
  es_operativo: true,
  vigente: true,
  plantilla_codigo: 'RESOLUCION_A4_V1',
  campos_requeridos: ['area_emisora_id', 'asunto', 'datos_resolucion'],
  firma_requerida: true,
  requiere_numeracion: true,
  flujo_aprobacion: 'DIRECCION_GENERAL',
  admite_autonomo: true,
  requiere_expediente: false,
  admite_expediente: true,
  entrega_tipo: 'EXTERNA_O_INTERNA',
  estados_permitidos: ['BORRADOR', 'ANULADO'],
  formato_numeracion: 'RD-{ANIO}-{CORRELATIVO}',
  prefijo_titulo_pdf: 'RESOLUCIÓN INSTITUCIONAL',
  subtitulo_pdf: 'BORRADOR PROVISIONAL — SIN VALIDEZ OFICIAL',
  aprobado_oficial: false,
  observaciones: 'Lab Fase 2A',
};

const TIPO_MEM_ROW = {
  ...TIPO_RES_ROW,
  tipo_documental_id: 'd0000000-0000-4000-8000-000000000001',
  codigo: 'MEM',
  nombre: 'Memorando Institucional',
  plantilla_codigo: 'MEMORANDO_A4_V1',
  estados_permitidos: ['BORRADOR', 'PENDIENTE_FIRMA', 'FIRMADO', 'EMITIDO', 'ANULADO'],
};

const AREA_SEC_ACAD = {
  area_id: 'a0000000-0000-0000-0000-000000000004',
  codigo: 'SEC_ACAD',
  nombre: 'Secretaría Académica',
  tipo_unidad: 'UNIDAD_ACADEMICA',
  path_ltree: 'dir.sec_acad',
};

const ACTOR_SECRETARIO: ActorDocuCore = {
  idUsuario: '10000000-0000-4000-8000-000000000003',
  idPersona: null,
  numeroDocumento: '90000003',
  nombreCompleto: 'Secretario Académico [LAB]',
  roles: ['SECRETARIO'],
  areasActivas: new Set([AREA_SEC_ACAD.area_id]),
  contexto: 'INSTITUCIONAL',
  esMockUnitarioSinBd: false,
};

describe('Bloque 5B-3 Fase 2A — Unitarias Resoluciones Institucionales (RES)', () => {
  it('1. Valida estructura jurídica de datos_resolucion y rechaza XSS/HTML y artículos duplicados', () => {
    const ok = datosResolucionInstitucionalSchema.safeParse({
      tipo_resolucion: 'DIRECTORAL_ACADEMICA',
      unidad_revision_area_id: 'a0000000-0000-0000-0000-000000000002',
      fecha_borrador: '2026-11-27',
      vistos: 'El Expediente administrativo y el Informe Técnico de Secretaría Académica.',
      considerandos: [
        'Que, conforme al Reglamento Institucional del IESTP Suiza, corresponde evaluar la solicitud académica.',
      ],
      articulos: [
        { numero: 1, titulo: 'Objeto', texto: 'DISPONER la evaluación del proyecto resolutivo en entorno controlado de laboratorio.' },
        { numero: 2, titulo: 'Notificación', texto: 'REMITIR copia informativa a las unidades correspondientes una vez culminada su revisión.' },
      ],
      disposiciones_finales: ['Regístrese y comuníquese de forma provisional.'],
      referencias_documentales: [{ tipo: 'INFORME', numero: 'INF-001-2026', fecha: '2026-11-27', descripcion: 'Sustento técnico' }],
      distribucion: ['Dirección General', 'Secretaría Académica'],
    });
    expect(ok.success).toBe(true);

    const xss = datosResolucionInstitucionalSchema.safeParse({
      vistos: '<script>alert(1)</script> Antecedentes con script malicioso.',
      considerandos: ['Que, este considerando cumple longitud mínima válida para el ensayo.'],
      articulos: [{ numero: 1, texto: 'APROBAR la disposición de prueba unitaria en SIGD.' }],
    });
    expect(xss.success).toBe(false);

    const dupArt = datosResolucionInstitucionalSchema.safeParse({
      vistos: 'El expediente académico y antecedentes reglamentarios vigentes.',
      considerandos: ['Que, corresponde validar unicidad numérica de artículos resolutivos.'],
      articulos: [
        { numero: 1, texto: 'DISPONER el primer artículo con numeración uno.' },
        { numero: 1, texto: 'DISPONER erróneamente un segundo artículo con numeración uno.' },
      ],
    });
    expect(dupArt.success).toBe(false);

    expect(enviarRevisionResolucionSchema.safeParse({ version_esperada: 1 }).success).toBe(true);
    expect(observarResolucionSchema.safeParse({ observacion: 'abc' }).success).toBe(false);
    expect(observarResolucionSchema.safeParse({ observacion: 'Precisar base legal en considerando 2.', devolver_a_borrador: true }).success).toBe(true);
    expect(devolverBorradorResolucionSchema.safeParse({ observacion: 'Corregir artículo segundo.' }).success).toBe(true);
  });

  it('2. Renderiza PDF A4 provisional multipágina con cintillo y marca SIN VALIDEZ OFICIAL en TODAS las páginas y sin correlativo definitivo', async () => {
    const considerandosLargos = Array.from({ length: 16 }, (_, idx) =>
      `Que, considerando número ${idx + 1}: en estricta sujeción a la Ley N.º 30512 de Institutos y Escuelas de Educación Superior y al Reglamento Institucional del IESTP Suiza en sigd_lab, se fundamenta la preparación documental controlada sin emisión oficial ni numeración correlativa.`,
    );
    const articulos = Array.from({ length: 8 }, (_, idx) => ({
      numero: idx + 1,
      titulo: `Disposición operativa ${idx + 1}`,
      texto: `DISPONER en el artículo ${idx + 1} el registro detallado del alcance académico y administrativo dentro del borrador provisional sujeto a revisión previa en DocuCore.`,
    }));

    const pdfBuffer = await renderizarResolucionProvisionalA4({
      documento_interno_id: '55555555-5555-4555-8555-555555555555',
      codigo_trazabilidad: 'RES-TRZ-2026-55555555',
      version_documental: 3,
      area_emisora_nombre: 'Secretaría Académica',
      area_emisora_codigo: 'SEC_ACAD',
      expediente_cut: 'EXP-2026-000001',
      asunto: 'Proyecto de Resolución sobre convalidación y carga académica en laboratorio',
      cuerpo: 'Resumen del proyecto resolutivo en laboratorio.',
      fecha_documento: '2026-11-27',
      datos_resolucion: {
        tipo_resolucion: 'DIRECTORAL_ACADEMICA',
        unidad_revision_area_id: 'a0000000-0000-0000-0000-000000000002',
        fecha_borrador: '2026-11-27',
        vistos: 'El Expediente EXP-2026-000001 y los antecedentes documentales remitidos por Secretaría Académica.',
        considerandos: considerandosLargos,
        articulos,
        disposiciones_finales: ['Dejar constancia de que este borrador carece de validez oficial hasta su aprobación en Fase 2B.'],
        referencias_documentales: [{ tipo: 'EXPEDIENTE', numero: 'EXP-2026-000001', fecha: '2026-11-27', descripcion: 'Custodia activa' }],
        distribucion: ['Dirección General', 'Secretaría Académica'],
      },
    });

    expect(pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    const parsed = await PDFDocument.load(pdfBuffer);
    const pageCount = parsed.getPageCount();
    expect(pageCount).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < pageCount; i += 1) {
      const { width, height } = parsed.getPage(i).getSize();
      expect(Math.round(width)).toBe(595);
      expect(Math.round(height)).toBe(842);
      const streamTexto = decodificarTextoPaginaPdf(parsed, i);
      expect(streamTexto).toContain('SIN VALIDEZ OFICIAL');
      expect(streamTexto).toContain('RES-TRZ-2026-55555555');
      expect(streamTexto).toContain('v3');
      expect(streamTexto).not.toMatch(/RD-\d{4}-\d{6}/);
    }

    const sha = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
  });

  it('3. Aplica deny-by-default estricto para RES en evaluarPoliticaDocumentalUnidad sin romper MEM', async () => {
    const originalLabMode = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'true';

    try {
      // 3a. Bloquea firma y emisión oficial de RES aunque existieran políticas
      const dbFirma = crearDbMockPolitica({
        areaRow: AREA_SEC_ACAD,
        tipoRow: TIPO_RES_ROW,
        politicasRows: [
          {
            politica_id: 'p1',
            area_id: AREA_SEC_ACAD.area_id,
            area_codigo: 'SEC_ACAD',
            area_nombre: 'Secretaría Académica',
            aplica_subarbol: false,
            accion: 'FIRMAR',
            roles_permitidos: ['SECRETARIO'],
            requiere_jefatura: false,
            activo: true,
            observaciones: null,
          },
        ],
      });
      const rFirma = await evaluarPoliticaDocumentalUnidad(dbFirma, ACTOR_SECRETARIO, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'FIRMAR',
      });
      expect(rFirma.autorizado).toBe(false);
      expect(rFirma.codigo_denegacion).toBe('RES_FIRMA_EMISION_BLOQUEADA_FASE2A');
      expect(rFirma.fuente_politica).toBe('BLOQUEO_ESTRICITO_FASE2A_RES');

      // 3b. Deniega auditor institucional incluso si pertenece al área
      const rAuditor = await evaluarPoliticaDocumentalUnidad(dbFirma, {
        ...ACTOR_SECRETARIO,
        roles: ['AUDITOR_INSTITUCIONAL'],
      }, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'REDACTAR',
      });
      expect(rAuditor.autorizado).toBe(false);

      // 3c. Deniega cuando NO existe política explícita para RES (prohibido SIN_POLITICA_RESTRICTIVA)
      const dbSinPolitica = crearDbMockPolitica({
        areaRow: AREA_SEC_ACAD,
        tipoRow: TIPO_RES_ROW,
        politicasRows: [],
      });
      const rSinPolRes = await evaluarPoliticaDocumentalUnidad(dbSinPolitica, ACTOR_SECRETARIO, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'REDACTAR',
      });
      expect(rSinPolRes.autorizado).toBe(false);
      expect(rSinPolRes.codigo_denegacion).toBe('POLITICA_RES_EXPLICITA_AUSENTE');

      // 3d. Deniega cuando policy RES tiene roles_permitidos vacío []
      const dbRolesVacios = crearDbMockPolitica({
        areaRow: AREA_SEC_ACAD,
        tipoRow: TIPO_RES_ROW,
        politicasRows: [
          {
            politica_id: 'p2',
            area_id: AREA_SEC_ACAD.area_id,
            area_codigo: 'SEC_ACAD',
            area_nombre: 'Secretaría Académica',
            aplica_subarbol: false,
            accion: 'REVISAR',
            roles_permitidos: [],
            requiere_jefatura: false,
            activo: true,
            observaciones: 'Bloqueado',
          },
        ],
      });
      const rVacio = await evaluarPoliticaDocumentalUnidad(dbRolesVacios, ACTOR_SECRETARIO, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'REVISAR',
      });
      expect(rVacio.autorizado).toBe(false);

      // 3e. Deniega REVISAR aunque exista REDACTAR (sin aliasing REVISAR -> REDACTAR)
      const dbSoloRedactar = crearDbMockPolitica({
        areaRow: AREA_SEC_ACAD,
        tipoRow: TIPO_RES_ROW,
        politicasRows: [
          {
            politica_id: 'p3',
            area_id: AREA_SEC_ACAD.area_id,
            area_codigo: 'SEC_ACAD',
            area_nombre: 'Secretaría Académica',
            aplica_subarbol: false,
            accion: 'REDACTAR',
            roles_permitidos: ['SECRETARIO'],
            requiere_jefatura: false,
            activo: true,
            observaciones: null,
          },
        ],
      });
      const rRedactarOk = await evaluarPoliticaDocumentalUnidad(dbSoloRedactar, ACTOR_SECRETARIO, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'REDACTAR',
      });
      expect(rRedactarOk.autorizado).toBe(true);
      expect(rRedactarOk.fuente_politica).toContain('POLITICA_SEC_ACAD');

      const rRevisarBloq = await evaluarPoliticaDocumentalUnidad(dbSoloRedactar, ACTOR_SECRETARIO, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'REVISAR',
      });
      expect(rRevisarBloq.autorizado).toBe(false);

      // 3f. No rompe el comportamiento previo de MEM cuando no hay filas de política
      const dbMemSinPol = crearDbMockPolitica({
        areaRow: AREA_SEC_ACAD,
        tipoRow: TIPO_MEM_ROW,
        politicasRows: [],
      });
      const rMem = await evaluarPoliticaDocumentalUnidad(dbMemSinPol, ACTOR_SECRETARIO, {
        areaEmisoraId: AREA_SEC_ACAD.area_id,
        tipoDocumentalCodigo: 'MEM',
        accion: 'REDACTAR',
      });
      expect(rMem.autorizado).toBe(true);
      expect(rMem.fuente_politica).toBe('ASIGNACION_PERSONAL');
    } finally {
      process.env.SIGD_LAB_MODE = originalLabMode;
    }
  });
});
