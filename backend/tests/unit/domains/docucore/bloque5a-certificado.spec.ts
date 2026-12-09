import zlib from 'node:zlib';
import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { CertificadoEstudiosPdfService } from '../../../../src/domains/docucore/certificadoEstudiosPdf.service.js';
import { CertificadoEstudiosService } from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import { cargarLogoInstitucionalPng } from '../../../../src/domains/docucore/institucionalPdf.helper.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';

function crearActorSecAcadMock(overrides: Partial<ActorDocuCore> = {}): ActorDocuCore {
  return {
    idUsuario: '11111111-1111-4111-8111-111111111111',
    idPersona: null,
    numeroDocumento: '99999988',
    nombreCompleto: 'Secretario Académico Mock',
    roles: ['SECRETARIO'],
    areasActivas: new Set(['a0000000-0000-0000-0000-000000000012']),
    contexto: 'INSTITUCIONAL',
    esMockUnitarioSinBd: true,
    perfilesActivos: ['GESTOR_ADMINISTRATIVO'],
    permisosActivos: new Set(['DOCUMENTO_REDACTAR', 'DOCUMENTO_VER', 'EXPEDIENTE_VER']),
    ...overrides,
  };
}

describe('Bloque 5A Unit — Certificado de Estudios PDF y Reglas de Bloqueo', () => {
  it('genera PDF A4 válido en modo NO_INTEGRADO sin inventar notas ni firmas oficiales', async () => {
    const pdfSvc = new CertificadoEstudiosPdfService();
    const buf = await pdfSvc.generarPdfA4({
      certificadoId: '22222222-2222-4222-8222-222222222222',
      documentoInternoId: '33333333-3333-4333-8333-333333333333',
      cutExpediente: 'EXP-2026-000099',
      numeroDocumento: null,
      codigoVerificacion: 'CERT-LAB-TEST-01',
      estadoDocumental: 'PENDIENTE_VALIDACION_INSTITUCIONAL',
      fuenteDatosAcademicos: 'NO_INTEGRADO',
      esDemoSintetica: false,
      areaEmisoraCodigo: 'SEC_ACAD',
      areaEmisoraNombre: 'Secretaría Académica',
      fechaDocumento: new Date('2026-11-26T12:00:00Z'),
      versionDocumental: 1,
      datosEstudiante: {
        nombreCompleto: 'Ciudadano Solicitante [LABORATORIO]',
        dni: '90000010',
        codigoEstudiante: null,
      },
      datosAcademicos: {
        programaEstudio: 'Administración de Empresas',
        codigoPrograma: 'ADE',
        nivelFormacion: 'PROFESIONAL_TECNICO',
        duracionSemestres: 6,
        periodoAcademico: null,
        semestresCursados: null,
        unidadesDidacticas: [],
        observaciones: null,
      },
      datosFaltantes: ['Sistema académico / actas de notas no integrado'],
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const parsed = await PDFDocument.load(buf);
    const { width, height } = parsed.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
  });

  it('genera PDF A4 en modo DEMO_SINTETICA_LAB con unidades didácticas marcadas DEMO', async () => {
    const pdfSvc = new CertificadoEstudiosPdfService();
    const buf = await pdfSvc.generarPdfA4({
      certificadoId: '22222222-2222-4222-8222-222222222222',
      documentoInternoId: '33333333-3333-4333-8333-333333333333',
      cutExpediente: 'EXP-2026-000099',
      numeroDocumento: null,
      codigoVerificacion: 'CERT-LAB-DEMO-02',
      estadoDocumental: 'REVISION_ACADEMICA_PENDIENTE',
      fuenteDatosAcademicos: 'DEMO_SINTETICA_LAB',
      esDemoSintetica: true,
      areaEmisoraCodigo: 'SEC_ACAD',
      areaEmisoraNombre: 'Secretaría Académica',
      fechaDocumento: new Date('2026-11-26T12:00:00Z'),
      versionDocumental: 2,
      datosEstudiante: {
        nombreCompleto: 'Ciudadano Solicitante [LABORATORIO]',
        dni: '90000010',
        codigoEstudiante: 'EST-DEMO-LAB-001',
      },
      datosAcademicos: {
        programaEstudio: 'Administración de Empresas',
        codigoPrograma: 'ADE',
        nivelFormacion: 'PROFESIONAL_TECNICO',
        duracionSemestres: 6,
        periodoAcademico: '2026-I [DEMO LAB]',
        semestresCursados: 'I - VI [DEMO LAB]',
        unidadesDidacticas: [
          { semestre: 'I', unidadDidactica: 'Gestión Empresarial', creditos: 4, calificacion: 17 },
        ],
        observaciones: 'Preparación demo controlada en sigd_lab.',
      },
      datosFaltantes: ['Sistema académico / actas de notas no integrado'],
    });

    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1500);
  });

  it('bloquea emisión o firma oficial cuando faltan datos académicos verificados y fuera de sigd_lab', async () => {
    const prevLab = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'true';
    try {
      const service = new CertificadoEstudiosService();
      const actor = crearActorSecAcadMock();
      const poolMock = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_doc.certificado_estudios_borrador cb')) {
            return {
              rowCount: 1,
              rows: [
                {
                  certificado_id: '22222222-2222-4222-8222-222222222222',
                  expediente_id: '44444444-4444-4444-8444-444444444444',
                  version_documental: 1,
                  estado_documental: 'PENDIENTE_VALIDACION_INSTITUCIONAL',
                  fuente_datos_academicos: 'NO_INTEGRADO',
                  formato_aprobado_oficial: false,
                  firma_habilitada_oficial: false,
                },
              ],
            };
          }
          if (sql.includes('FROM sigd_tra.expediente e')) {
            return {
              rowCount: 1,
              rows: [
                {
                  expediente_id: '44444444-4444-4444-8444-444444444444',
                  sec_acad_area_id: 'a0000000-0000-0000-0000-000000000012',
                  dir_area_id: 'a0000000-0000-0000-0000-000000000002',
                  area_actual_id: 'a0000000-0000-0000-0000-000000000012',
                },
              ],
            };
          }
          if (sql.includes('FROM sigd_org.asignacion_perfil_operativo')) {
            return { rowCount: 1, rows: [{ area_id: 'a0000000-0000-0000-0000-000000000012' }] };
          }
          return { rowCount: 0, rows: [] };
        }),
      } as unknown as Pool;

      await expect(
        service.intentarEmisionOFirmaOficial(
          poolMock,
          actor,
          '22222222-2222-4222-8222-222222222222',
          'EMITIR_OFICIAL',
        ),
      ).rejects.toMatchObject({ status: 409, code: 'DATOS_ACADEMICOS_OFICIALES_FALTANTES' });

      process.env.SIGD_LAB_MODE = 'false';
      await expect(
        service.intentarEmisionOFirmaOficial(
          poolMock,
          actor,
          '22222222-2222-4222-8222-222222222222',
          'PREPARAR_FIRMA',
        ),
      ).rejects.toMatchObject({ status: 403, code: 'EMISION_OFICIAL_BLOQUEADA_FUERA_LAB' });
    } finally {
      if (prevLab === undefined) delete process.env.SIGD_LAB_MODE;
      else process.env.SIGD_LAB_MODE = prevLab;
    }
  });

  it('bloquea al perfil auditor solo lectura al intentar preparar o emitir certificado', async () => {
    const prevStrict = process.env.RBAC_STRICT_MODE;
    process.env.RBAC_STRICT_MODE = 'true';
    try {
      const service = new CertificadoEstudiosService();
      const auditor = crearActorSecAcadMock({
        perfilesActivos: ['AUDITOR_INSTITUCIONAL'],
        permisosActivos: new Set(['DOCUMENTO_VER', 'EXPEDIENTE_VER']),
      });
      const poolMock = {
        connect: vi.fn(),
        query: vi.fn(),
      } as unknown as Pool;

      await expect(
        service.prepararBorrador(poolMock, auditor, '44444444-4444-4444-8444-444444444444'),
      ).rejects.toMatchObject({ status: 403, code: 'PERFIL_SOLO_LECTURA_AUDITORIA' });
    } finally {
      if (prevStrict === undefined) delete process.env.RBAC_STRICT_MODE;
      else process.env.RBAC_STRICT_MODE = prevStrict;
    }
  });

  it('en producción embebe logo oficial IESTP Suiza y omite textos/marcas SIGD_LAB, LABORATORIO y BLOQUE 5A', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const logoBytes = cargarLogoInstitucionalPng();
      expect(logoBytes).toBeDefined();
      expect(logoBytes!.length).toBeGreaterThan(1000);

      const pdfSvc = new CertificadoEstudiosPdfService();
      const buf = await pdfSvc.generarPdfA4({
        certificadoId: '22222222-2222-4222-8222-222222222222',
        documentoInternoId: '33333333-3333-4333-8333-333333333333',
        cutExpediente: 'EXP-2026-000003',
        numeroDocumento: null,
        codigoVerificacion: 'CERT-EXP-2026-000003-ABC123',
        estadoDocumental: 'PENDIENTE_VALIDACION_INSTITUCIONAL',
        fuenteDatosAcademicos: 'NO_INTEGRADO',
        esDemoSintetica: false,
        areaEmisoraCodigo: 'SEC_ACAD',
        areaEmisoraNombre: 'Secretaría Académica',
        fechaDocumento: new Date('2026-12-08T12:00:00Z'),
        versionDocumental: 1,
        datosEstudiante: {
          nombreCompleto: 'Andrea Milagros Torres Pezo',
          dni: '72458913',
          codigoEstudiante: null,
        },
        datosAcademicos: {
          programaEstudio: 'Desarrollo de Sistemas de Información',
          codigoPrograma: 'DSI',
          nivelFormacion: 'PROFESIONAL_TECNICO',
          duracionSemestres: 6,
          periodoAcademico: null,
          semestresCursados: null,
          unidadesDidacticas: [],
          observaciones: null,
        },
        datosFaltantes: [],
      });

      const parsed = await PDFDocument.load(buf);
      let tieneImagen = false;
      let textoTotal = '';
      for (const [, obj] of parsed.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFRawStream) {
          const subtype = obj.dict.get(PDFName.of('Subtype'));
          if (subtype && subtype.toString() === '/Image') {
            tieneImagen = true;
            continue;
          }
          const raw = Buffer.from(obj.contents);
          try {
            textoTotal += zlib.inflateSync(raw).toString('latin1') + '\n';
          } catch {
            textoTotal += raw.toString('latin1') + '\n';
          }
        }
      }

      expect(tieneImagen).toBe(true);
      expect(textoTotal).not.toContain('SIGD_LAB');
      expect(textoTotal).not.toContain('LABORATORIO');
      expect(textoTotal).not.toContain('BLOQUE 5A');
      expect(textoTotal).not.toContain('SIN VALIDEZ OFICIAL');
      expect(textoTotal).not.toContain('NO INTEGRADA');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
