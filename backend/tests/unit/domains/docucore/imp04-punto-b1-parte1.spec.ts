import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { PDFDocument } from 'pdf-lib';
import {
  listarPlantillasDocumentales,
  obtenerPlantillaDocumental,
} from '../../../../src/domains/docucore/plantillasCatalogo.js';
import {
  convertirContenidoABloquesPdf,
  normalizarTextoWinAnsi,
  sanitizarHtmlDocumental,
} from '../../../../src/domains/docucore/htmlDocumental.service.js';
import {
  actualizarBorradorDocumento,
  deduplicarDestinatarios,
  generarVistaPreviaDocumentoPdf,
  obtenerDirectorioOrganicoreDocumental,
  validarCamposObligatoriosPlantilla,
} from '../../../../src/domains/docucore/documentosEditor.service.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const DOC_ID = '22222222-2222-4222-8222-222222222222';
const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';

function extraerTextoPdf(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const partes = [raw];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    try {
      const inf = inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      partes.push(inf);
      partes.push(
        inf.replace(/<([0-9a-fA-F]{4,})>/g, (_x, hex: string) => {
          try {
            return Buffer.from(hex, 'hex').toString('latin1');
          } catch {
            return '';
          }
        }),
      );
    } catch {
      // ignore non-deflate stream (e.g. embedded PNG image)
    }
  }
  return partes.join('\n');
}

function crearPoolBasico(): Pool {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_org.institucion')) {
        return {
          rows: [{
            institucion_id: INST_ID,
            nombre: 'Instituto de Educación Superior Tecnológico Público «Suiza»',
            abreviatura: 'IESTP SUIZA',
            ruc: '20493237123',
            direccion: 'Av. Túpac Amaru Km. 4.5, Manantay - Pucallpa',
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario u')) {
        return {
          rows: [{
            nombre: 'Ana María Quispe Vela',
            cargo: 'Secretaria Académica',
            area_codigo: 'SEC',
            area_nombre: 'Secretaría Académica',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;
}

describe('IMP-04 Punto B Parte 1 — B1 Plantillas, B2 HTML seguro, B3 Organicore, B5 PDF profesional', () => {
  it('B1: las 18 plantillas conservan código exacto, es_oficial=false y definen campos/autoridad diferenciados', () => {
    const codigosEsperados = [
      'MEMORANDUM', 'MEMORANDUM_MULTIPLE', 'OFICIO', 'OFICIO_MULTIPLE',
      'INFORME', 'DICTAMEN', 'PROVEIDO_DERIVACION', 'ACTA', 'CONSTANCIA',
      'RESOLUCION_DIRECTORAL', 'CERTIFICADO', 'CONSTANCIA_EXPEDITO',
      'DOCUMENTO_ENTREGA', 'AUTORIZACION_ALQUILER', 'CERTIFICADO_ESTUDIOS',
      'CERTIFICADO_IDIOMAS', 'PAPELETA_ENTREGA', 'ACUSE_RECEPCION',
    ];
    for (const codigo of codigosEsperados) {
      const p = obtenerPlantillaDocumental(codigo);
      expect(p, `Falta plantilla ${codigo}`).not.toBeNull();
      expect(p!.oficial).toBe(false);
      expect(p!.estadoAprobacion).toBe('BORRADOR_TECNICO_PENDIENTE_APROBACION');
      expect(p!.campos.length).toBeGreaterThanOrEqual(4);
      expect(p!.autoridad?.descripcionAutoridad.length).toBeGreaterThan(5);
      expect(p!.estructuraPdf?.tituloCuerpo.length).toBeGreaterThan(3);
    }

    // Verificar diferenciación real entre tipos internos vs externos y simples vs múltiples
    expect(obtenerPlantillaDocumental('MEMORANDUM')!.permiteDestinatarioExterno).toBe(false);
    expect(obtenerPlantillaDocumental('OFICIO')!.permiteDestinatarioExterno).toBe(true);
    expect(obtenerPlantillaDocumental('MEMORANDUM_MULTIPLE')!.permiteDestinatariosMultiples).toBe(true);
    expect(obtenerPlantillaDocumental('OFICIO_MULTIPLE')!.permiteDestinatariosMultiples).toBe(true);
    expect(obtenerPlantillaDocumental('RESOLUCION_DIRECTORAL')!.autoridad!.rolEsperado).toBe('Director General');
    expect(obtenerPlantillaDocumental('INFORME')!.autoridad!.rolEsperado).not.toBe('Director General');
  });

  it('B2: sanitizarHtmlDocumental elimina XSS y convertirContenidoABloquesPdf preserva formatos, listas y tablas', () => {
    const htmlMalicioso = `
      <h2>I. Evaluación Académica</h2>
      <p style="text-align: justify; margin-left: 24px">Se verifica el expediente del año <strong>2026</strong> con <em>mención</em> y <u>sustento normativo</u>.</p>
      <script>alert("xss")</script>
      <img src="x" onerror="fetch('http://evil')" />
      <a href="javascript:alert(1)">Enlace malicioso</a>
      <ul><li>Verificación de créditos académicos</li><li>Constancia de no adeudo en Tesorería</li></ul>
      <table><thead><tr><th>Módulo</th><th>Nota</th></tr></thead><tbody><tr><td>Diseño Web</td><td>18</td></tr></tbody></table>
    `;
    const limpio = sanitizarHtmlDocumental(htmlMalicioso);
    expect(limpio).not.toContain('<script');
    expect(limpio).not.toContain('onerror');
    expect(limpio).not.toContain('javascript:');
    expect(limpio).toContain('<strong>2026</strong>');
    expect(limpio).toContain('<u>sustento normativo</u>');

    const bloques = convertirContenidoABloquesPdf(limpio);
    expect(bloques.some((b) => b.tipo === 'encabezado')).toBe(true);
    expect(bloques.some((b) => b.tipo === 'parrafo' && Array.isArray(b.tramos) && b.tramos.some((t) => t.subrayado))).toBe(true);
    expect(bloques.some((b) => b.tipo === 'lista' && b.marcador === 'vinetas')).toBe(true);
    expect(bloques.some((b) => b.tipo === 'tabla' && b.columnas.length === 2)).toBe(true);
  });

  it('B3: rechaza destinatario externo en plantillas internas y deduplica destinatarios múltiples', () => {
    const memo = obtenerPlantillaDocumental('MEMORANDUM')!;
    let errExt: { invalidParams?: Array<{ reason?: string }> } | null = null;
    try {
      validarCamposObligatoriosPlantilla(memo, {
        tipoCodigo: 'MEMORANDUM',
        tipoDestinatario: 'EXTERNO',
        destinatario: 'Empresa Privada SAC',
        asunto: 'Asunto de prueba',
        cuerpo: '<p>Cuerpo de prueba válido.</p>',
      });
    } catch (e) {
      errExt = e as { invalidParams?: Array<{ reason?: string }> };
    }
    expect(errExt).not.toBeNull();
    expect(errExt?.invalidParams?.[0]?.reason).toMatch(/no admite destinatarios externos/i);

    const dedup = deduplicarDestinatarios([
      'Secretaría Académica (SEC)',
      'secretaría académica (sec)',
      '  Dirección General (DG)  ',
    ]);
    expect(dedup).toEqual(['Secretaría Académica (SEC)', 'Dirección General (DG)']);
  });

  it('B3: obtenerDirectorioOrganicoreDocumental reporta alertas de áreas vacantes y unipersonales', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_org.institucion')) {
          return { rows: [{ institucion_id: INST_ID, nombre: 'IESTP Suiza', abreviatura: 'IESTP SUIZA', ruc: '20493237123' }], rowCount: 1 };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario u') && sql.includes('WHERE u.id_usuario = $1::uuid')) {
          return { rows: [{ nombre: 'Ana Quispe', cargo: 'Secretaria Académica', area_codigo: 'SEC', area_nombre: 'Secretaría Académica' }], rowCount: 1 };
        }
        if (sql.includes('WITH personal_area AS')) {
          return {
            rows: [
              { area_id: 'a1', codigo: 'TES', nombre: 'Tesorería', nivel: 2, programa_codigo: null, programa_nombre: null, personal_activo_count: '0', responsable_usuario_id: null, responsable_nombre: null, responsable_cargo: null, responsable_tipo: null },
              { area_id: 'a2', codigo: 'AC', nombre: 'Archivo Central', nivel: 2, programa_codigo: null, programa_nombre: null, personal_activo_count: '1', responsable_usuario_id: USER_ID, responsable_nombre: 'Operador AC', responsable_cargo: 'Archivero', responsable_tipo: 'PERSONAL_ASIGNADO' },
            ],
            rowCount: 2,
          };
        }
        if (sql.includes('FROM sigd_org.programa_estudio')) {
          return { rows: [{ programa_id: 'p1', codigo: 'DSI', nombre: 'Desarrollo de Sistemas de Información' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Pool;

    const dir = await obtenerDirectorioOrganicoreDocumental(pool, USER_ID);
    expect(dir.areas).toHaveLength(2);
    expect(dir.areas[0].esVacante).toBe(true);
    expect(dir.areas[0].alertaEstado).toMatch(/vacante/i);
    expect(dir.areas[1].esUnipersonal).toBe(true);
    expect(dir.areas[1].alertaEstado).toMatch(/unipersonal/i);
    expect(dir.politicaAutoridad).toMatch(/no otorga facultad de firma/i);
  });

  it('B5: conserva tildes y ñ (WinAnsi), incrusta logo IESTP Suiza, renderiza HTML/tablas/márgenes y sella BORRADOR', async () => {
    expect(normalizarTextoWinAnsi('Resolución de Año Académico — Secretaría Peña')).toBe(
      'Resolución de Año Académico - Secretaría Peña',
    );

    const generado = await generarVistaPreviaDocumentoPdf(
      crearPoolBasico(),
      {
        tipoCodigo: 'INFORME',
        destinatario: 'Dirección General (DG)',
        cargoDestinatario: 'Director General',
        asunto: 'Evaluación técnica del año académico — Coordinación de Diseño',
        antecedentes: 'Memorándum de coordinación sobre inspección técnica en Pucallpa.',
        cuerpo: `
          <h2>I. Análisis Técnico</h2>
          <p>Se evaluó la <strong>gestión académica</strong> del año <em>2026</em> conforme a <u>resolución vigente</u>.</p>
          <ul><li>Revisión de sílabos y programación académica.</li><li>Validación de desempeño institucional.</li></ul>
          <table><thead><tr><th>Área</th><th>Observación</th></tr></thead><tbody><tr><td>Secretaría Académica</td><td>Conforme con trámite TUPA</td></tr></tbody></table>
        `,
        conclusiones: 'Se concluye procedente continuar con el trámite correspondiente.',
        camposEspecificos: { recomendaciones: 'Aprobar el cronograma actualizado.' },
        anexos: ['Anexo 01 — Matriz de verificación académica'],
        margenesMm: { superior: 22, inferior: 22, izquierdo: 25, derecho: 20 },
      },
      USER_ID,
      { esBorrador: true },
    );

    const pdf = await PDFDocument.load(generado.bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
    const { width, height } = pdf.getPage(0).getSize();
    expect(Math.abs(width - 595.28)).toBeLessThan(0.5);
    expect(Math.abs(height - 841.89)).toBeLessThan(0.5);

    const texto = extraerTextoPdf(generado.bytes);
    expect(texto).toContain('BORRADOR SIN VALIDEZ OFICIAL');
    expect(texto).toContain('Página 1 de');
    expect(texto).toContain('Evaluación');
    expect(texto).toContain('año');
    expect(texto).toContain('Anexo 01');
  });

  it('B2 Concurrencia optimista: rechaza edición con 409 CONFLICTO_CONCURRENCIA_EDICION si versionEsperada no coincide', async () => {
    const clientQuery = vi.fn(async (sql: string) => {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('SELECT estado, creado_por::text')) {
        return {
          rows: [{ estado: 'BORRADOR', creado_por: USER_ID, institucion_id: INST_ID, expediente_id: null, version: 3 }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('to_regclass')) {
          return { rows: [{ tabla_plantilla: 'ok', tabla_correlativo: 'ok', tabla_documento: 'ok' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    } as unknown as Pool;

    await expect(
      actualizarBorradorDocumento(
        pool,
        DOC_ID,
        {
          tipoCodigo: 'MEMORANDUM',
          destinatario: 'Dirección General',
          asunto: 'Edición desactualizada',
          cuerpo: '<p>Intento sobre versión vieja.</p>',
          versionEsperada: 2,
        },
        USER_ID,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICTO_CONCURRENCIA_EDICION' });
  });
});
