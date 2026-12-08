import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';
import {
  evaluarSustentoAtencionExpediente,
  InformesTecnicosService,
} from '../../../../src/domains/docucore/informesTecnicos.service.js';
import { renderizarSeccionesInformeTecnico } from '../../../../src/domains/docucore/informePdf.helper.js';
import { LIMITACION_ACADEMICA_OFICIAL_DEFECTO } from '../../../../src/domains/docucore/informesTecnicos.types.js';
import { validarSustentoDocumentalParaActuacion } from '../../../../src/domains/docucore/motorDocumental.service.js';
import { AppError } from '../../../../src/shared/domain/errors/index.js';

const EXP_ID = '22222222-2222-4222-8222-222222222001';
const OTRO_EXP_ID = '22222222-2222-4222-8222-222222222999';
const AREA_SEC_ACAD = 'a0000000-0000-4000-8000-000000000004';
const AREA_DIR = 'a0000000-0000-4000-8000-000000000002';
const DOC_INF_ID = '55555555-5555-4555-8555-555555555601';
const USER_SEC = '11111111-1111-4111-8111-111111111004';
const USER_DIR = '11111111-1111-4111-8111-111111111002';
const USER_AUD = '11111111-1111-4111-8111-111111111099';
const USER_CIUD = '11111111-1111-4111-8111-111111111088';

const actorSec: ActorDocuCore = {
  idUsuario: USER_SEC,
  idPersona: '77777777-7777-7777-7777-777777777704',
  numeroDocumento: '99000004',
  nombreCompleto: 'Secretario Académico Lab',
  roles: ['SECRETARIO_ACADEMICO'],
  contexto: 'INSTITUCIONAL',
  areasActivas: new Set([AREA_SEC_ACAD]),
  permisosActivos: new Set(['DOCUMENTO_REDACTAR', 'DOCUMENTO_REVISAR', 'DOCUMENTO_LEER']),
  perfilesActivos: ['SECRETARIO_ACADEMICO'],
  esMockUnitarioSinBd: true,
};

const actorAuditor: ActorDocuCore = {
  idUsuario: USER_AUD,
  idPersona: '77777777-7777-7777-7777-777777777799',
  numeroDocumento: '99000099',
  nombreCompleto: 'Auditor Institucional Lab',
  roles: ['ADMINISTRADOR'],
  contexto: 'INSTITUCIONAL',
  areasActivas: new Set([AREA_DIR]),
  permisosActivos: new Set(['DOCUMENTO_LEER']),
  perfilesActivos: ['AUDITOR_INSTITUCIONAL'],
  esMockUnitarioSinBd: true,
};

const actorCiudadano: ActorDocuCore = {
  idUsuario: USER_CIUD,
  idPersona: '77777777-7777-7777-7777-777777777788',
  numeroDocumento: '99000088',
  nombreCompleto: 'Ciudadano Lab',
  roles: ['CIUDADANO'],
  contexto: 'PERSONAL',
  areasActivas: new Set(),
  permisosActivos: new Set(),
  perfilesActivos: ['CIUDADANO'],
  esMockUnitarioSinBd: true,
};

describe('Bloque 6A-1 — Informes Técnicos INF y Sustento de Atención RutaDoc', () => {
  it('valida datos estructurados INF, bloquea auto-otorgamiento de facultades e inyección HTML', () => {
    const svc = new InformesTecnicosService();

    const valido = svc.validarDatosInforme({
      unidad_revision_area_id: AREA_DIR,
      procedimiento_codigo_ref: 'p4-fila-06',
      antecedentes: 'El administrado solicitó Certificado de Estudios Superiores con pago TUPA confirmado.',
      documentos_evaluados: ['Solicitud TUPA digitalizada', 'Recibo de pago confirmado por Tesorería'],
      analisis_tecnico:
        'Se verificó el cumplimiento formal y la recepción en SEC_ACAD para el expediente en evaluación.',
      observaciones_tecnicas: 'Pendiente verificación final cuando se habilite el módulo académico.',
      conclusiones: 'Procede atención técnica provisional en laboratorio sujeta a limitación académica.',
      recomendaciones: ['Registrar actuación ATENDER vinculada a este informe tras revisión independiente.'],
      referencias_anexos: [{ tipo: 'EXPEDIENTE', referencia: 'EXP-2026-000002', descripcion: 'Legajo TUPA' }],
    });

    expect(valido.procedimiento_codigo_ref).toBe('p4-fila-06');
    expect(valido.documentos_evaluados).toHaveLength(2);

    expect(() =>
      svc.validarDatosInforme({
        antecedentes: 'Antecedente válido pero con XSS <script>alert(1)</script>',
        documentos_evaluados: ['Doc'],
        analisis_tecnico: 'Análisis técnico válido para probar XSS.',
        conclusiones: 'Conclusión válida de prueba.',
        recomendaciones: ['Recomendación válida'],
      }),
    ).toThrowError(AppError);

    expect(() =>
      svc.validarDatosInforme({
        aprobado_oficial: true,
        antecedentes: 'Antecedentes suficientes.',
        documentos_evaluados: ['Solicitud'],
        analisis_tecnico: 'Análisis técnico suficientemente extenso.',
        conclusiones: 'Conclusión suficientemente extenso.',
        recomendaciones: ['Recomendación válida'],
      }),
    ).toThrowError(AppError);
  });

  it('renderiza secciones estructuradas INFORME_A4_V1 en PDF A4 con limitación académica explícita', async () => {
    const doc = await PDFDocument.create();
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontNormal = await doc.embedFont(StandardFonts.Helvetica);
    const fontItalic = await doc.embedFont(StandardFonts.HelveticaOblique);
    let page = doc.addPage([595.28, 841.89]);
    let y = 760;

    renderizarSeccionesInformeTecnico(
      {
        doc,
        getPage: () => page,
        getY: () => y,
        setY: (nv) => {
          y = nv;
        },
        asegurarEspacio: (alto) => {
          if (y - alto < 60) {
            page = doc.addPage([595.28, 841.89]);
            y = 780;
          }
        },
        fontBold,
        fontNormal,
        fontItalic,
        margenX: 50,
        anchoUtil: 495,
        colorNavy: (await import('pdf-lib')).rgb(0.08, 0.19, 0.36),
        colorTexto: (await import('pdf-lib')).rgb(0.12, 0.16, 0.22),
      },
      {
        datos_informe: {
          procedimiento_codigo_ref: 'p4-fila-06',
          antecedentes: 'Solicitud de Certificado de Estudios recibida desde Mesa de Partes y Tesorería.',
          documentos_evaluados: ['Recibo TUPA', 'Copia DNI solicitante'],
          analisis_tecnico: 'Expediente verificado administrativamente en custodia legítima de SEC_ACAD.',
          observaciones_tecnicas: 'Sin integración con historial académico oficial todavía.',
          conclusiones: 'Apto para sustentar la actuación ATENDER provisionalmente en sigd_lab.',
          recomendaciones: ['Mantener bloqueada la emisión oficial y DNIe hasta habilitar firma.'],
          referencias_anexos: [{ tipo: 'ANEXO', referencia: 'CERT_ESTUDIOS', descripcion: 'Borrador provisional' }],
        },
        area_emisora_nombre: 'Secretaría Académica',
        expediente_cut: 'EXP-2026-000002',
        remitente_nombre: 'Secretario Académico Lab',
        version_documental: 2,
      },
    );

    const bytes = await doc.save();
    expect(bytes.byteLength).toBeGreaterThan(1500);
    expect(y).toBeLessThan(760);
  });

  it('bloquea revisión técnica a AUDITOR_INSTITUCIONAL, CIUDADANO y autoaprobación del autor (SoD)', async () => {
    const svc = new InformesTecnicosService();
    const fakePool = {} as Pool;

    await expect(
      svc.cambiarEstadoRevisionInforme(fakePool, actorAuditor, DOC_INF_ID, 'APROBAR_REVISION_LAB', {}),
    ).rejects.toMatchObject({ code: 'ROL_AUDITOR_SOLO_LECTURA' });

    await expect(
      svc.cambiarEstadoRevisionInforme(fakePool, actorCiudadano, DOC_INF_ID, 'ENVIAR_REVISION', {}),
    ).rejects.toMatchObject({ code: 'ACCESO_CIUDADANO_DENEGADO' });

    const prevLabFlag = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'true';
    try {
      const mockClient = {
        query: vi.fn(async (sql: string) => {
          if (sql.includes('SELECT current_database()')) {
            return { rows: [{ db: 'sigd_lab' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.documento_interno di')) {
            return {
              rows: [
                {
                  area_emisora_id: AREA_SEC_ACAD,
                  creado_por: USER_SEC,
                  sha256_preliminar: 'a'.repeat(64),
                  estado_doc: 'BORRADOR',
                  tipo_codigo: 'INF',
                  unidad_revision_area_id: AREA_SEC_ACAD,
                  estado_revision: 'PENDIENTE_REVISION',
                  version_documental: 1,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('AS fuente')) {
            return { rows: [{ fuente: 'ASIGNACION_VIGENTE' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_org.usuario_rol')) {
            return { rows: [{ area_id: AREA_SEC_ACAD }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.configuracion_tipo_documento')) {
            return {
              rows: [
                {
                  tipo_documental_id: '33333333-3333-4333-8333-333333333301',
                  codigo: 'INF',
                  nombre: 'Informe',
                  estado_implementacion: 'OPERATIVO',
                  es_operativo: true,
                  vigente: true,
                  plantilla_codigo: 'INFORME_A4_V1',
                  campos_requeridos: [],
                  firma_requerida: false,
                  requiere_numeracion: true,
                  flujo_aprobacion: 'NINGUNO',
                  admite_autonomo: true,
                  requiere_expediente: false,
                  admite_expediente: true,
                  entrega_tipo: 'INTERNA',
                  estados_permitidos: ['BORRADOR', 'EMITIDO'],
                  formato_numeracion: null,
                  prefijo_titulo_pdf: 'INFORME',
                  subtitulo_pdf: null,
                  aprobado_oficial: false,
                  observaciones: null,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_doc.politica_documental_unidad')) {
            return {
              rows: [
                {
                  politica_id: 'p1',
                  area_id: AREA_SEC_ACAD,
                  area_codigo: 'SEC_ACAD',
                  aplica_subarbol: false,
                  roles_permitidos: ['SECRETARIO_ACADEMICO'],
                  requiere_autoridad_firma: false,
                  alcance: 'OPERACION',
                  aprobado_oficial: false,
                  es_directa: true,
                  distancia_jerarquica: 0,
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
        release: vi.fn(),
      };
      const sodPool = {
        query: mockClient.query,
        connect: vi.fn(async () => mockClient),
      } as unknown as Pool;

      await expect(
        svc.cambiarEstadoRevisionInforme(
          sodPool,
          { ...actorSec, esMockUnitarioSinBd: false },
          DOC_INF_ID,
          'APROBAR_REVISION_LAB',
          {},
        ),
      ).rejects.toMatchObject({ code: 'SOD_AUTOAPROBACION_PROHIBIDA' });
    } finally {
      process.env.SIGD_LAB_MODE = prevLabFlag;
    }
  });

  it('ATENDER rechaza INF en BORRADOR/expediente ajeno/área distinta y acepta INF con REVISION_CONFORME en sigd_lab', async () => {
    const buildClient = (overrides: Record<string, unknown> = {}) =>
      ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes("to_regclass('sigd_doc.configuracion_tipo_documento')")) {
            return { rows: [{ cfg: 'ok', pol: 'ok', reg: 'ok', vinc: 'ok' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.documento_interno di')) {
            return {
              rows: [
                {
                  documento_interno_id: DOC_INF_ID,
                  tipo_documental_codigo: 'INF',
                  area_emisora_id: AREA_SEC_ACAD,
                  area_destinataria_id: AREA_DIR,
                  expediente_id: EXP_ID,
                  estado: 'BORRADOR',
                  numero_documento: null,
                  sha256_preliminar: 'c'.repeat(64),
                  sha256_firmado: null,
                  ...overrides,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_doc.configuracion_tipo_documento')) {
            return {
              rows: [
                {
                  tipo_documental_id: '33333333-3333-4333-8333-333333333301',
                  codigo: 'INF',
                  nombre: 'Informe',
                  estado_implementacion: 'OPERATIVO',
                  es_operativo: true,
                  vigente: true,
                  plantilla_codigo: 'INFORME_A4_V1',
                  campos_requeridos: [],
                  firma_requerida: false,
                  requiere_numeracion: true,
                  flujo_aprobacion: 'NINGUNO',
                  admite_autonomo: true,
                  requiere_expediente: false,
                  admite_expediente: true,
                  entrega_tipo: 'INTERNA',
                  estados_permitidos: ['BORRADOR', 'EMITIDO'],
                  formato_numeracion: null,
                  prefijo_titulo_pdf: 'INFORME',
                  subtitulo_pdf: null,
                  aprobado_oficial: false,
                  observaciones: null,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_doc.regla_actuacion_documental_rutadoc')) {
            return { rows: [{ exige_estado_minimo: 'EMITIDO' }], rowCount: 1 };
          }
          if (sql.includes("to_regclass('sigd_doc.informe_tecnico_detalle')")) {
            return { rows: [{ det: 'sigd_doc.informe_tecnico_detalle' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.informe_tecnico_detalle')) {
            return {
              rows: [
                {
                  estado_revision: overrides.estado_revision ?? 'BORRADOR',
                  revisado_por: overrides.revisado_por ?? null,
                  creado_por: USER_SEC,
                  version_documental: 1,
                  db: 'sigd_lab',
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      }) as unknown as PoolClient;

    await expect(
      validarSustentoDocumentalParaActuacion(buildClient({ estado_revision: 'BORRADOR' }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'ATENDER',
        areaOrigenId: AREA_SEC_ACAD,
        documentoInternoId: DOC_INF_ID,
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO' });

    await expect(
      validarSustentoDocumentalParaActuacion(buildClient({ expediente_id: OTRO_EXP_ID }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'ATENDER',
        areaOrigenId: AREA_SEC_ACAD,
        documentoInternoId: DOC_INF_ID,
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENTO_NO_VINCULADO_AL_EXPEDIENTE' });

    await expect(
      validarSustentoDocumentalParaActuacion(buildClient({ area_emisora_id: AREA_DIR }), {
        expedienteId: EXP_ID,
        accionRutaDoc: 'ATENDER',
        areaOrigenId: AREA_SEC_ACAD,
        documentoInternoId: DOC_INF_ID,
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENTO_AREA_EMISORA_INCOMPATIBLE' });

    const prevLabFlag = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'true';
    try {
      const verificado = await validarSustentoDocumentalParaActuacion(
        buildClient({ estado_revision: 'REVISION_CONFORME', revisado_por: USER_DIR }),
        {
          expedienteId: EXP_ID,
          accionRutaDoc: 'ATENDER',
          areaOrigenId: AREA_SEC_ACAD,
          documentoInternoId: DOC_INF_ID,
        },
      );
      expect(verificado?.documento_interno_id).toBe(DOC_INF_ID);
      expect(verificado?.tipo_documental_codigo).toBe('INF');
    } finally {
      process.env.SIGD_LAB_MODE = prevLabFlag;
    }
  });

  it('evaluarSustentoAtencionExpediente no da por atendido un expediente solo con borrador y reporta dependencias pendientes tras ATENDER', async () => {
    const buildDb = (opts: { movAtencion: boolean; revEstado: string; revPor: string | null }) =>
      ({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FROM sigd_tra.expediente e')) {
            return {
              rows: [
                {
                  expediente_id: EXP_ID,
                  estado_actual: 'EN_REVISION',
                  area_actual_id: AREA_SEC_ACAD,
                  tupa_codigo_ref: 'p4-fila-06',
                  unidad_responsable_id: AREA_SEC_ACAD,
                  unidad_resolutiva_id: AREA_DIR,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("to_regclass('sigd_doc.informe_tecnico_detalle')")) {
            return { rows: [{ det: 'sigd_doc.informe_tecnico_detalle' }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_rut.expediente_asignacion')) {
            return { rows: [{ existe: true }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_rut.workflow_instancia')) {
            return {
              rows: [{ historial_pasos: opts.movAtencion ? [{ evento: 'ATENCION_TECNICA' }] : [] }],
              rowCount: 1,
            };
          }
          if (sql.includes('FROM sigd_rut.movimiento_tramite')) {
            return { rows: [{ existe: opts.movAtencion }], rowCount: 1 };
          }
          if (sql.includes('FROM sigd_doc.documento_interno di')) {
            return {
              rows: [
                {
                  documento_interno_id: DOC_INF_ID,
                  asunto: 'Informe Técnico de Atención p4-fila-06',
                  estado_documento: 'BORRADOR',
                  area_emisora_id: AREA_SEC_ACAD,
                  sha256_preliminar: 'd'.repeat(64),
                  sha256_firmado: null,
                  creado_por: USER_SEC,
                  autor_nombre: 'Secretario Lab',
                  creado_en: '2026-11-27T18:00:00Z',
                  estado_revision: opts.revEstado,
                  version_documental: 1,
                  revisado_por: opts.revPor,
                  revisado_por_nombre: opts.revPor ? 'Director Lab' : null,
                  limitacion_datos_academicos: LIMITACION_ACADEMICA_OFICIAL_DEFECTO,
                  vinculo_sha: 'd'.repeat(64),
                  vinculo_atencion: opts.movAtencion,
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      }) as unknown as Pool;

    const soloBorrador = await evaluarSustentoAtencionExpediente(
      buildDb({ movAtencion: false, revEstado: 'BORRADOR', revPor: null }),
      EXP_ID,
    );
    expect(soloBorrador.actuacion_atencion_registrada).toBe(false);
    expect(soloBorrador.informe_sustento_valido).toBe(false);
    expect(soloBorrador.puede_registrar_atencion_provisional_lab).toBe(false);
    expect(soloBorrador.bloqueos.map((b) => b.codigo)).toContain(
      'INFORME_TECNICO_SIN_CONFORMIDAD_REVISION',
    );
    expect(soloBorrador.bloqueos.map((b) => b.codigo)).toContain(
      'ACTUACION_ATENCION_RUTADOC_PENDIENTE',
    );

    const atendidoLab = await evaluarSustentoAtencionExpediente(
      buildDb({ movAtencion: true, revEstado: 'REVISION_CONFORME', revPor: USER_DIR }),
      EXP_ID,
    );
    expect(atendidoLab.actuacion_atencion_registrada).toBe(true);
    expect(atendidoLab.informe_sustento_valido).toBe(true);
    expect(atendidoLab.atencion_tecnica_completa_oficial).toBe(false);
    expect(atendidoLab.bloqueos).toHaveLength(0);
    expect(atendidoLab.dependencias_pendientes.some((d) => /académic/i.test(d))).toBe(true);
    expect(atendidoLab.dependencias_pendientes.some((d) => /DNIe/i.test(d))).toBe(true);
  });
});
