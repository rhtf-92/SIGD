import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';
import { VerificadorEvidenciaFirmaResService } from '../../../../src/domains/docucore/verificadorEvidenciaFirmaRes.service.js';
import { AppError } from '../../../../src/shared/domain/errors/index.js';

const DOC_ID = '55555555-5555-5555-5555-555555555501';
const AREA_SEC_ACAD = 'a0000000-0000-0000-0000-000000000004';
const AREA_DIR = 'a0000000-0000-0000-0000-000000000002';
const EXP_ID = '22222222-2222-2222-2222-222222222001';
const USER_SEC = '11111111-1111-1111-1111-111111111004';
const USER_DIR = '11111111-1111-1111-1111-111111111002';
const USER_AUD = '11111111-1111-1111-1111-111111111099';
const FIRMA_ID = '66666666-6666-6666-6666-666666666601';

const SHA_PRELIM = 'a'.repeat(64);
const SHA_FIRMADO = 'b'.repeat(64);
const SHA_BYTERANGE = 'c'.repeat(64);
const CVD_TEST = 'CVD-RES-2026-TEST01';

const actorSec: ActorDocuCore = {
  idUsuario: USER_SEC,
  idPersona: '77777777-7777-7777-7777-777777777704',
  numeroDocumento: '99000004',
  nombreCompleto: 'Secretario Académico Lab',
  roles: ['SECRETARIO_ACADEMICO'],
  contexto: 'INSTITUCIONAL',
  areasActivas: new Set([AREA_SEC_ACAD]),
  permisosActivos: new Set(['DOCUMENTO_REDACTAR', 'DOCUMENTO_REVISAR']),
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

interface MockDbConfig {
  doc?: Partial<Record<string, unknown>>;
  firma?: Partial<Record<string, unknown>> | null;
  hist?: { max_version: number | null; ultima_edicion_en: string | null };
  vinculosVigentes?: number;
  firmasHistoricasExp?: number;
  reusoOtrosInternos?: string | null;
  reusoLegacy?: string | null;
  politicaResFirma?: Array<{ accion: string; roles_permitidos: string[] }>;
  signerRoles?: Array<{ rol_codigo: string; area_id: string | null }>;
  signerAsignaciones?: Array<{ area_id: string; cargo_codigo: string | null; cargo_nombre: string | null }>;
  signerFacultades?: number;
  signerDni?: string;
}

function buildMockDb(cfg: MockDbConfig = {}) {
  const docRow = {
    documento_interno_id: DOC_ID,
    tipo_codigo: 'RES',
    area_emisora_id: AREA_SEC_ACAD,
    expediente_id: EXP_ID,
    estado: 'PENDIENTE_FIRMA',
    cvd: CVD_TEST,
    sha256_preliminar: SHA_PRELIM,
    sha256_firmado: cfg.firma === null ? null : SHA_FIRMADO,
    version_documental: 2,
    estado_resolucion: 'REVISION_CONFORME',
    tipo_resolucion: 'DIRECTORAL_ACADEMICA',
    codigo_trazabilidad: 'RES-TRZ-2026-55555555',
    unidad_revision_area_id: AREA_DIR,
    autoridad_confirmada_oficial: false,
    actualizado_en: '2026-11-27T10:00:00Z',
    unidad_resolutiva_id: AREA_DIR,
    ...cfg.doc,
  };

  const firmaRow =
    cfg.firma === null
      ? null
      : {
          firma_documento_interno_id: FIRMA_ID,
          documento_interno_id: DOC_ID,
          cvd: CVD_TEST,
          persona_id: '77777777-7777-7777-7777-777777777702',
          cuenta_usuario_id: USER_DIR,
          firmante_nombre: '[LABORATORIO] Director General',
          firmante_dni: '99000002',
          certificado_emisor: 'CN=AC RENIEC OFICIAL, O=RENIEC, C=PE',
          certificado_serial: '1234567890ABCDEF',
          certificado_thumbprint: 'd'.repeat(40),
          certificado_valido_desde: '2026-01-01T00:00:00Z',
          certificado_valido_hasta: '2027-12-31T23:59:59Z',
          certificado_publico_pem: '-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----',
          algoritmo_firma: 'SHA256withRSA',
          proveedor_firma: 'RENIEC_REFIRMA_OFICIAL',
          nivel_confianza: 'OFICIAL_RENIEC',
          naturaleza_firma: 'CRIPTOGRAFICA_REAL',
          estado_verificacion: 'VERIFICADO',
          estado_revocacion: 'OCSP_VALIDO',
          sha256_preparado: SHA_PRELIM,
          sha256_firmado: SHA_FIRMADO,
          sha256_byte_range: SHA_BYTERANGE,
          fecha_sello_firma: '2026-11-27T12:00:00Z',
          ...cfg.firma,
        };

  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('to_regclass')) {
        return { rowCount: 1, rows: [{ det: 'sigd_doc.resolucion_institucional_detalle', hist: 'sigd_doc.resolucion_institucional_historial' }] };
      }
      if (sql.includes('FROM sigd_doc.documento_interno di')) {
        return { rowCount: 1, rows: [docRow] };
      }
      if (sql.includes('FROM sigd_doc.firma_documento_interno') && sql.includes('WHERE documento_interno_id = $1::uuid')) {
        return firmaRow ? { rowCount: 1, rows: [firmaRow] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM sigd_doc.resolucion_institucional_historial')) {
        return {
          rowCount: 1,
          rows: [cfg.hist ?? { max_version: 2, ultima_edicion_en: '2026-11-27T10:00:00Z' }],
        };
      }
      if (sql.includes('FROM sigd_doc.documento_interno_actuacion_vinculo')) {
        return { rowCount: 1, rows: [{ count: String(cfg.vinculosVigentes ?? 1) }] };
      }
      if (sql.includes('FROM sigd_doc.firma_digital_documento f') && sql.includes('COUNT(*)')) {
        return { rowCount: 1, rows: [{ total: String(cfg.firmasHistoricasExp ?? 0) }] };
      }
      if (sql.includes('SELECT area_id::text') && sql.includes("codigo = 'DIR'")) {
        return { rowCount: 1, rows: [{ area_id: AREA_DIR }] };
      }
      if (sql.includes('SELECT codigo FROM sigd_org.area')) {
        return { rowCount: 1, rows: [{ codigo: 'DIR' }] };
      }
      if (sql.includes('FROM sigd_doc.politica_documental_unidad p')) {
        return {
          rowCount: (cfg.politicaResFirma ?? []).length,
          rows: cfg.politicaResFirma ?? [{ accion: 'FIRMAR', roles_permitidos: [] }],
        };
      }
      if (sql.includes('FROM sigd_org.usuario_rol ur')) {
        const roles = cfg.signerRoles ?? [{ rol_codigo: 'DIRECTOR', area_id: AREA_DIR }];
        return { rowCount: roles.length, rows: roles };
      }
      if (sql.includes('FROM sigd_org.asignacion_personal ap')) {
        const asig = cfg.signerAsignaciones ?? [
          { area_id: AREA_DIR, cargo_codigo: 'DIR_GEN', cargo_nombre: 'Director General' },
        ];
        return { rowCount: asig.length, rows: asig };
      }
      if (sql.includes('FROM sigd_org.facultad_despacho fd')) {
        return cfg.signerFacultades && cfg.signerFacultades > 0
          ? { rowCount: 1, rows: [{ facultad_id: 'fac-1' }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
        return { rowCount: 1, rows: [{ numero_documento: cfg.signerDni ?? '99000002' }] };
      }
      if (sql.includes('FROM sigd_doc.firma_documento_interno') && sql.includes('documento_interno_id <> $1::uuid')) {
        return cfg.reusoOtrosInternos
          ? { rowCount: 1, rows: [{ documento_interno_id: cfg.reusoOtrosInternos }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM sigd_doc.firma_digital_documento') && sql.includes('documento_id::text')) {
        return cfg.reusoLegacy
          ? { rowCount: 1, rows: [{ documento_id: cfg.reusoLegacy }] }
          : { rowCount: 0, rows: [] };
      }
      throw new Error(`SQL no esperado en test: ${sql}`);
    }),
  } as any;
}

function buildMockResolucionesService() {
  return {
    exigirActorInstitucionalNoAuditor: vi.fn((actor: ActorDocuCore) => {
      if (
        actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
        !actor.permisosActivos?.has('DOCUMENTO_REDACTAR')
      ) {
        throw new AppError({
          status: 403,
          code: 'ROL_AUDITOR_SOLO_LECTURA',
          message: 'Auditor institucional restringido a solo lectura.',
        });
      }
    }),
    verificarTablasM73: vi.fn(async () => true),
    verificarAccesoLecturaRes: vi.fn(async () => ({
      puedeRedactar: true,
      puedeRevisar: false,
      unidadRevisionAreaId: AREA_DIR,
      estadoResolucion: 'REVISION_CONFORME',
      creadoPor: USER_SEC,
    })),
  } as any;
}

function buildMockStorage(opts: { pdfFirmadoError?: unknown; pdfPrepError?: unknown } = {}) {
  const bufFirmado = Buffer.from('%PDF-1.4\nMOCK-SIGNED-RES\n%%EOF\n');
  const bufPrep = Buffer.from('%PDF-1.4\nMOCK-PREP-RES\n%%EOF\n');
  return {
    obtenerPdfFirmado: vi.fn(async () => {
      if (opts.pdfFirmadoError) throw opts.pdfFirmadoError;
      return bufFirmado;
    }),
    obtenerPdfFirmableCvd: vi.fn(async () => {
      if (opts.pdfPrepError) throw opts.pdfPrepError;
      return bufPrep;
    }),
    obtenerPdfPreparado: vi.fn(async () => {
      if (opts.pdfPrepError) throw opts.pdfPrepError;
      return bufPrep;
    }),
  } as any;
}

function buildMockPades(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    verificarPdfFirmado: vi.fn(() => ({
      sha256Firmado: SHA_FIRMADO,
      sha256ByteRange: SHA_BYTERANGE,
      sha256Preparado: SHA_PRELIM,
      algoritmoFirma: 'SHA256withRSA' as const,
      firmaB64: Buffer.from('sig').toString('base64'),
      certificadoPem: '-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----',
      certificadoEmisor: 'CN=AC RENIEC OFICIAL, O=RENIEC, C=PE',
      certificadoSerial: '1234567890ABCDEF',
      certificadoThumbprint: 'd'.repeat(40),
      certificadoValidoDesde: '2026-01-01T00:00:00Z',
      certificadoValidoHasta: '2027-12-31T23:59:59Z',
      dniTitularCertificado: '99000002',
      nombreTitularCertificado: 'Director General Lab',
      identidad: {
        numeroDocumento: '99000002',
        nombreCompleto: 'Director General Lab',
        fuente: 'RENIEC_DNIE_PROFILE' as const,
        campoUtilizado: 'serialNumber',
        nivelConfianza: 'CERTIFICADO_OFICIAL_RENIEC' as const,
      },
      esFirmaLaboratorio: false,
      estadoRevocacion: 'REVOCACION_NO_VERIFICABLE' as const,
      byteRange: [0, 10, 20, 30] as [number, number, number, number],
      ...overrides,
    })),
  };
}

describe('Bloque 5B-3 Fase 2B-2A: Verificador de Evidencia de Firma RES (Pruebas Unitarias)', () => {
  const ahoraFijo = () => new Date('2026-11-27T15:00:00Z');

  it('Caso 1: Auditor institucional bloqueado en lectura y rechazado como firmante aunque pertenezca a DIR', async () => {
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      ahora: ahoraFijo,
    });

    await expect(
      verifier.evaluarEvidenciaFirmaResolucion(buildMockDb(), actorAuditor, DOC_ID),
    ).rejects.toMatchObject({ status: 403, code: 'ROL_AUDITOR_SOLO_LECTURA' });

    const dbAuditorSigner = buildMockDb({
      signerRoles: [{ rol_codigo: 'ADMINISTRADOR', area_id: null }],
      signerAsignaciones: [
        { area_id: AREA_DIR, cargo_codigo: 'AUDITOR', cargo_nombre: 'Auditor Institucional (Solo Lectura)' },
      ],
    });
    const res = await verifier.evaluarEvidenciaFirmaResolucion(dbAuditorSigner, actorSec, DOC_ID);
    expect(res.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(res.firma_criptografica_valida).toBe(false);
    expect(res.apta_para_uso_oficial).toBe(false);
    expect(res.competencia_firmante.es_auditor_o_admin_excluido).toBe(true);
    expect(res.motivos_clasificacion.some((m) => m.codigo === 'FIRMANTE_SIN_COMPETENCIA_AUDITOR_O_ADMIN')).toBe(
      true,
    );
  });

  it('Caso 2: Pertenencia a DIR sin rol DIRECTOR ni facultad ni política FIRMAR no autoriza firmar ni usar como oficial', async () => {
    const dbSoloAdscritoDir = buildMockDb({
      signerRoles: [{ rol_codigo: 'OPERADOR_ADM', area_id: AREA_DIR }],
      signerAsignaciones: [{ area_id: AREA_DIR, cargo_codigo: 'ASISTENTE', cargo_nombre: 'Asistente DIR' }],
      signerFacultades: 0,
      politicaResFirma: [{ accion: 'FIRMAR', roles_permitidos: [] }],
    });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: buildMockPades(),
      ahora: ahoraFijo,
    });

    const res = await verifier.evaluarEvidenciaFirmaResolucion(dbSoloAdscritoDir, actorSec, DOC_ID);
    expect(res.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(res.competencia_firmante.politica_res_firmar_autorizada).toBe(false);
    expect(res.verificaciones.competencia_institucional_firmante).toBe(false);
    expect(res.apta_para_uso_oficial).toBe(false);
    expect(res.habilitada_firma_oficial).toBe(false);
    expect(res.autoriza_resolver_expediente).toBe(false);
  });

  it('Caso 3: PDF provisional sin registro de firma devuelve SIN_EVIDENCIA y nunca firma válida', async () => {
    const dbSinFirma = buildMockDb({ firma: null, firmasHistoricasExp: 2 });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      ahora: ahoraFijo,
    });

    const res = await verifier.evaluarEvidenciaFirmaResolucion(dbSinFirma, actorSec, DOC_ID);
    expect(res.clasificacion).toBe('SIN_EVIDENCIA');
    expect(res.firma_criptografica_valida).toBe(false);
    expect(res.apta_para_uso_oficial).toBe(false);
    expect(res.habilitada_firma_oficial).toBe(false);
    expect(res.autoriza_resolver_expediente).toBe(false);
    expect(res.verificaciones.existe_registro_firma).toBe(false);
    expect(res.contexto_documental.firmas_historicas_expediente).toBe(2);
    expect(
      res.motivos_clasificacion.some((m) => m.codigo === 'FIRMAS_HISTORICAS_EXPEDIENTE_NO_REUTILIZABLES'),
    ).toBe(true);
  });

  it('Caso 4: Firma SOLO_LABORATORIO / emisor TEST se clasifica EVIDENCIA_LABORATORIO y es rechazada para uso oficial', async () => {
    const dbLab = buildMockDb({
      firma: {
        nivel_confianza: 'SOLO_LABORATORIO',
        naturaleza_firma: 'NO_CRIPTOGRAFICA',
        certificado_emisor: 'CN=SIGD TEST ROOT CA, O=IESTP SUIZA LAB, OU=TEST_ONLY',
        proveedor_firma: 'SIMULADO_LAB',
      },
    });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      ahora: ahoraFijo,
    });

    const res = await verifier.evaluarEvidenciaFirmaResolucion(dbLab, actorSec, DOC_ID);
    expect(res.clasificacion).toBe('EVIDENCIA_LABORATORIO');
    expect(res.verificaciones.es_evidencia_laboratorio).toBe(true);
    expect(res.firma_criptografica_valida).toBe(false);
    expect(res.apta_para_uso_oficial).toBe(false);
    expect(res.autoriza_resolver_expediente).toBe(false);
  });

  it('Caso 5: Firma con hash distinto o PDF alterado devuelve EVIDENCIA_RECHAZADA', async () => {
    const dbHashDistinto = buildMockDb({
      firma: { sha256_firmado: 'f'.repeat(64) },
    });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: buildMockPades(),
      ahora: ahoraFijo,
    });

    const resHash = await verifier.evaluarEvidenciaFirmaResolucion(dbHashDistinto, actorSec, DOC_ID);
    expect(resHash.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(resHash.verificaciones.coincide_sha256_documento).toBe(false);

    const verifierPadesAlterado = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: {
        verificarPdfFirmado: () => {
          throw new AppError({
            status: 422,
            code: 'PDF_SUSTITUIDO_O_ALTERADO',
            message: 'El contenido del PDF fue alterado.',
          });
        },
      },
      ahora: ahoraFijo,
    });
    const resAlterado = await verifierPadesAlterado.evaluarEvidenciaFirmaResolucion(
      buildMockDb(),
      actorSec,
      DOC_ID,
    );
    expect(resAlterado.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(resAlterado.verificaciones.pades_cms_integro).toBe(false);
    expect(resAlterado.motivos_clasificacion.some((m) => m.codigo === 'PDF_SUSTITUIDO_O_ALTERADO')).toBe(
      true,
    );
  });

  it('Caso 6: Firma vinculada a otro documento o reutilizada de firma histórica se rechaza', async () => {
    const dbOtroDoc = buildMockDb({
      reusoOtrosInternos: '99999999-9999-9999-9999-999999999999',
    });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      ahora: ahoraFijo,
    });

    const resOtroDoc = await verifier.evaluarEvidenciaFirmaResolucion(dbOtroDoc, actorSec, DOC_ID);
    expect(resOtroDoc.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(resOtroDoc.verificaciones.sin_reuso_firma_otra_fuente).toBe(false);

    const dbReusoLegacy = buildMockDb({
      reusoLegacy: '88888888-8888-8888-8888-888888888888',
    });
    const resLegacy = await verifier.evaluarEvidenciaFirmaResolucion(dbReusoLegacy, actorSec, DOC_ID);
    expect(resLegacy.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(resLegacy.verificaciones.sin_reuso_firma_otra_fuente).toBe(false);
    expect(resLegacy.firma_criptografica_valida).toBe(false);
  });

  it('Caso 7: Firma perteneciente a una versión anterior editada después del sello de firma se rechaza', async () => {
    const dbVersionPrevia = buildMockDb({
      hist: {
        max_version: 3,
        ultima_edicion_en: '2026-11-27T13:30:00Z', // posterior a fecha_sello_firma 12:00:00Z
      },
      doc: { version_documental: 3 },
      firma: { fecha_sello_firma: '2026-11-27T12:00:00Z' },
    });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      ahora: ahoraFijo,
    });

    const res = await verifier.evaluarEvidenciaFirmaResolucion(dbVersionPrevia, actorSec, DOC_ID);
    expect(res.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(res.verificaciones.version_vigente_sin_edicion_posterior).toBe(false);
    expect(res.motivos_clasificacion.some((m) => m.codigo === 'FIRMA_CORRESPONDE_A_VERSION_ANTERIOR')).toBe(
      true,
    );
  });

  it('Caso 8: PKI/OCSP no verificable devuelve VERIFICACION_NO_DISPONIBLE, certificado revocado devuelve EVIDENCIA_RECHAZADA y binario ausente EVIDENCIA_INCOMPLETA', async () => {
    const verifierPkiNoDisp = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: {
        verificarPdfFirmado: () => {
          throw new AppError({
            status: 422,
            code: 'CADENA_NO_VERIFICABLE',
            message: 'Configure DNIE_ROOT_CA_PEM en entorno oficial.',
          });
        },
      },
      ahora: ahoraFijo,
    });
    const resPki = await verifierPkiNoDisp.evaluarEvidenciaFirmaResolucion(
      buildMockDb(),
      actorSec,
      DOC_ID,
    );
    expect(resPki.clasificacion).toBe('VERIFICACION_NO_DISPONIBLE');
    expect(resPki.apta_para_uso_oficial).toBe(false);

    // Por defecto usa VerificadorRevocacionPorDefecto (fail-closed REVOCACION_NO_VERIFICABLE)
    const verifierSinOcsp = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: buildMockPades(),
      ahora: ahoraFijo,
    });
    const resSinOcsp = await verifierSinOcsp.evaluarEvidenciaFirmaResolucion(
      buildMockDb(),
      actorSec,
      DOC_ID,
    );
    expect(resSinOcsp.clasificacion).toBe('VERIFICACION_NO_DISPONIBLE');
    expect(resSinOcsp.verificaciones.estado_revocacion).toBe('REVOCACION_NO_VERIFICABLE');
    expect(resSinOcsp.apta_para_uso_oficial).toBe(false);

    const verifierRevocado = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: buildMockPades(),
      verificadorRevocacion: {
        verificar: async () => ({ estado: 'REVOCADO', fuente: 'OCSP_RENIEC_MOCK' }),
      },
      ahora: ahoraFijo,
    });
    const resRev = await verifierRevocado.evaluarEvidenciaFirmaResolucion(
      buildMockDb(),
      actorSec,
      DOC_ID,
    );
    expect(resRev.clasificacion).toBe('EVIDENCIA_RECHAZADA');
    expect(resRev.verificaciones.estado_revocacion).toBe('REVOCADO');

    const verifierIncompleto = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage({
        pdfFirmadoError: new AppError({
          status: 500,
          code: 'PDF_FIRMADO_NO_ENCONTRADO',
          message: 'No existe PDF firmado.',
        }),
      }),
      padesVerifier: buildMockPades(),
      ahora: ahoraFijo,
    });
    const resInc = await verifierIncompleto.evaluarEvidenciaFirmaResolucion(
      buildMockDb(),
      actorSec,
      DOC_ID,
    );
    expect(resInc.clasificacion).toBe('EVIDENCIA_INCOMPLETA');
    expect(resInc.verificaciones.archivos_pdf_disponibles).toBe(false);
  });

  it('Caso 9: Evidencia mockeada criptográficamente válida y verificable (OCSP_VALIDO) NO autoriza emisión ni resolución mientras falten habilitaciones', async () => {
    const dbValida = buildMockDb({
      politicaResFirma: [{ accion: 'FIRMAR', roles_permitidos: [] }],
      doc: { autoridad_confirmada_oficial: false },
    });
    const verifier = new VerificadorEvidenciaFirmaResService({
      resolucionesService: buildMockResolucionesService(),
      storage: buildMockStorage(),
      padesVerifier: buildMockPades(),
      verificadorRevocacion: {
        verificar: async () => ({ estado: 'OCSP_VALIDO', fuente: 'OCSP_RENIEC_MOCK' }),
      },
      ahora: ahoraFijo,
    });

    const res = await verifier.evaluarEvidenciaFirmaResolucion(dbValida, actorSec, DOC_ID);
    expect(res.clasificacion).toBe('EVIDENCIA_CRIPTOGRAFICA_VERIFICADA');
    expect(res.firma_criptografica_valida).toBe(true);
    expect(res.verificaciones.pades_cms_integro).toBe(true);
    expect(res.verificaciones.cadena_pki_confiable).toBe(true);
    expect(res.verificaciones.estado_revocacion).toBe('OCSP_VALIDO');
    // Reglas estrictas: sin habilitación institucional ni Fase 2B-2B NO autoriza uso oficial ni resolver
    expect(res.apta_para_uso_oficial).toBe(false);
    expect(res.habilitada_firma_oficial).toBe(false);
    expect(res.autoriza_resolver_expediente).toBe(false);
    expect(
      res.motivos_clasificacion.some((m) => m.codigo === 'HABILITACION_INSTITUCIONAL_Y_FASE2B2B_PENDIENTES'),
    ).toBe(true);
    expect(crypto.createHash('sha256').update('sigd').digest('hex')).toHaveLength(64);
  });
});
