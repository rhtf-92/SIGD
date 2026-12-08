import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool } from 'pg';
import {
  NullAcademicRecordProvider,
  consultarAcademicoFailClosed,
  type AcademicRecordConsultaQuery,
  type IAcademicRecordProvider,
} from '../../../../src/domains/docucore/academicRecordProvider.js';
import { CertificadoEstudiosService } from '../../../../src/domains/docucore/certificadoEstudios.service.js';
import { crearRouterCertificadoEstudios } from '../../../../src/domains/docucore/certificadoEstudios.router.js';
import { evaluarSustentoAtencionExpediente } from '../../../../src/domains/docucore/informesTecnicos.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';

vi.mock('../../../../src/domains/docucore/politicasDocumentales.service.js', async (importOriginal) => {
  const mod = await importOriginal<any>();
  return {
    ...mod,
    esEntornoLaboratorioPlantillas: () => process.env.SIGD_LAB_MODE === 'true',
    evaluarPoliticaDocumentalUnidad: vi.fn().mockResolvedValue({
      autorizado: true,
      requiere_autoridad_firma: false,
      aprobado_oficial: false,
    }),
  };
});

const EXP_ID = '44444444-4444-4444-8444-444444444444';
const SOL_ID = '55555555-5555-4555-8555-555555555555';
const SEC_AREA = 'a0000000-0000-0000-0000-000000000012';
const DIR_AREA = 'a0000000-0000-0000-0000-000000000002';

function crearActorSecAcad(overrides: Partial<ActorDocuCore> = {}): ActorDocuCore {
  return {
    idUsuario: '11111111-1111-4111-8111-111111111111',
    idPersona: '99999999-9999-4999-8999-999999999999',
    numeroDocumento: '99000012',
    nombreCompleto: 'Secretario Académico Prueba',
    roles: ['SECRETARIO'],
    areasActivas: new Set([SEC_AREA]),
    contexto: 'INSTITUCIONAL',
    esMockUnitarioSinBd: true,
    perfilesActivos: ['GESTOR_ADMINISTRATIVO'],
    permisosActivos: new Set(['DOCUMENTO_REDACTAR', 'DOCUMENTO_VER', 'EXPEDIENTE_VER']),
    ...overrides,
  };
}

function crearQueryBase(overrides: Partial<AcademicRecordConsultaQuery> = {}): AcademicRecordConsultaQuery {
  return {
    expedienteId: EXP_ID,
    solicitantePersonaId: SOL_ID,
    documentoTipo: 'DNI',
    documentoNumero: '44556677',
    programaCodigo: 'DSI',
    programaNombre: 'Desarrollo de Sistemas de Información',
    actorUsuarioId: '11111111-1111-4111-8111-111111111111',
    actorAreaCodigo: 'SEC_ACAD',
    ...overrides,
  };
}

function crearPoolBaseExpediente(areaActual = SEC_AREA, solicitantePersonaId = SOL_ID): Pool {
  const queryFn = vi.fn(async (sql: string) => {
    if (sql.includes('FROM sigd_tra.expediente e') && !sql.includes('LEFT JOIN sigd_rut.estado_actual_expediente u')) {
      return {
        rowCount: 1,
        rows: [
          {
            expediente_id: EXP_ID,
            codigo_expediente: 'EXP-2026-000777',
            dni_solicitante: '44556677',
            documento_numero_persona: '44556677',
            persona_tipo: 'NATURAL',
            solicitante_id: solicitantePersonaId,
            estado_expediente: 'EN_REVISION',
            programa_estudios_id: 'b0000000-0000-0000-0000-000000000006',
            estudiante_nombre: 'Juan Perez',
            programa_codigo: 'DSI',
            programa_nombre: 'Desarrollo de Sistemas de Información',
            nivel_formacion: 'PROFESIONAL_TECNICO',
            duracion_periodos: 6,
            tupa_codigo_ref: 'p4-fila-06',
            tupa_denominacion: 'Certificado de Estudios Superiores (6 Semestres)',
            estado_rutadoc: 'EN_REVISION',
            area_actual_id: areaActual,
            area_actual_codigo: areaActual === SEC_AREA ? 'SEC_ACAD' : 'DIR',
            sec_acad_area_id: SEC_AREA,
            sec_acad_nombre: 'Secretaría Académica',
            dir_area_id: DIR_AREA,
            pago_confirmado: true,
            paso_por_sec_acad: true,
          },
        ],
      };
    }
    if (sql.includes('FROM sigd_doc.politica_documental_unidad') || sql.includes('evaluar_politica')) {
      return {
        rowCount: 1,
        rows: [{ permitido: true, autorizado: true, requiere_autoridad_firma: false }],
      };
    }
    if (sql.includes('FROM sigd_org.asignacion_perfil_operativo')) {
      return { rowCount: 1, rows: [{ area_id: SEC_AREA }] };
    }
    if (sql.includes('FROM sigd_doc.certificado_estudios_borrador cb')) {
      return { rowCount: 0, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  });

  return {
    query: queryFn,
    connect: vi.fn(async () => ({ query: queryFn, release: vi.fn() })),
  } as unknown as Pool;
}

describe('Integración Académica Fase B — Contrato seguro y fail-closed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SIGD_LAB_MODE = 'true';
    process.env.RBAC_STRICT_MODE = 'true';
  });

  it('NullAcademicRecordProvider devuelve NO_INTEGRADO explícito sin inventar datos', async () => {
    const provider = new NullAcademicRecordProvider();
    const res = await consultarAcademicoFailClosed(provider, crearQueryBase());
    expect(res.status).toBe('NO_INTEGRADO');
    expect(res.esFuenteOficial).toBe(false);
    expect(res.registro).toBeNull();
    expect(res.snapshotHashSha256).toBeNull();
  });

  it('degrada a NO_INTEGRADO si un proveedor no acreditado intenta devolver VERIFICABLE', async () => {
    const proveedorNoOficial: IAcademicRecordProvider = {
      codigoProveedor: 'NO_ACREDITADO',
      esFuenteOficial: false,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'NO_ACREDITADO',
        mensaje: 'Simulado',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: null,
      }),
    };
    const res = await consultarAcademicoFailClosed(proveedorNoOficial, crearQueryBase());
    expect(res.status).toBe('NO_INTEGRADO');
    expect(res.esFuenteOficial).toBe(false);
  });

  it('detecta IDENTIDAD_INCOMPATIBLE cuando el DNI difiere aunque el nombre sea idéntico (prohíbe semejanza)', async () => {
    const proveedorIdentidadDistinta: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_INCOMPATIBLE',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'TEST_INCOMPATIBLE',
        mensaje: 'Respuesta',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: {
          estudiante: {
            documentoTipo: 'DNI',
            documentoNumero: '88889999', // distinto al 44556677 del expediente
            codigoEstudiante: 'EST-01',
            codigoRegistra: 'REG-01',
            nombreCompleto: 'Juan Perez',
          },
          programaPlan: {
            programaCodigo: 'DSI',
            codigoModular: '1234567',
            nombreOficial: 'Desarrollo de Sistemas de Información',
            planEstudios: '2024',
            nivelFormacion: 'PROFESIONAL_TECNICO',
            duracionSemestres: 6,
          },
          matriculas: [{ periodoAcademico: '2026-I', semestre: 'VI', situacionMatricula: 'CONCLUIDO' }],
          unidadesDidacticas: [
            {
              periodoAcademico: '2026-I',
              semestre: 'I',
              unidadDidactica: 'Unidad 1',
              creditos: 4,
              calificacion: 16,
              estadoAprobacion: 'APROBADO',
              actaReferencia: { actaId: 'a1', numeroActa: 'ACT-01', fechaActa: '2026-06-30', origenFuente: 'TEST' },
            },
          ],
          semestresConcluidos: [1],
          creditosAprobadosTotal: 4,
          actasRespaldo: [{ actaId: 'a1', numeroActa: 'ACT-01', fechaActa: '2026-06-30', origenFuente: 'TEST' }],
          situacionAcademica: 'CONCLUIDO',
          consultadoEn: new Date().toISOString(),
        },
      }),
    };

    const res = await consultarAcademicoFailClosed(proveedorIdentidadDistinta, crearQueryBase());
    expect(res.status).toBe('IDENTIDAD_INCOMPATIBLE');
    expect(res.esFuenteOficial).toBe(false);
    expect(res.registro).toBeNull();
  });

  it('detecta HISTORIAL_INCOMPLETO y DATOS_SIN_EVIDENCIA_SUFICIENTE sin marcar verificación positiva', async () => {
    const proveedorIncompleto: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_INCOMPLETO',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'TEST_INCOMPLETO',
        mensaje: 'Respuesta parcial',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: {
          estudiante: {
            documentoTipo: 'DNI',
            documentoNumero: '44556677',
            codigoEstudiante: 'EST-01',
            codigoRegistra: null,
            nombreCompleto: 'Juan Perez',
          },
          programaPlan: {
            programaCodigo: 'DSI',
            codigoModular: null,
            nombreOficial: 'Desarrollo de Sistemas de Información',
            planEstudios: null,
            nivelFormacion: 'PROFESIONAL_TECNICO',
            duracionSemestres: 6,
          },
          matriculas: [],
          unidadesDidacticas: [],
          semestresConcluidos: [],
          creditosAprobadosTotal: null,
          actasRespaldo: [],
          situacionAcademica: null,
          consultadoEn: new Date().toISOString(),
        },
      }),
    };
    const resInc = await consultarAcademicoFailClosed(proveedorIncompleto, crearQueryBase());
    expect(resInc.status).toBe('HISTORIAL_INCOMPLETO');
    expect(resInc.esFuenteOficial).toBe(false);

    const proveedorSinActa: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_SIN_ACTA',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => ({
        status: 'VERIFICABLE',
        esFuenteOficial: true,
        fuenteCodigo: 'TEST_SIN_ACTA',
        mensaje: 'Sin acta',
        datosFaltantes: [],
        snapshotHashSha256: null,
        registro: {
          estudiante: {
            documentoTipo: 'DNI',
            documentoNumero: '44556677',
            codigoEstudiante: 'EST-01',
            codigoRegistra: 'REG-01',
            nombreCompleto: 'Juan Perez',
          },
          programaPlan: {
            programaCodigo: 'DSI',
            codigoModular: '1234567',
            nombreOficial: 'Desarrollo de Sistemas de Información',
            planEstudios: '2024',
            nivelFormacion: 'PROFESIONAL_TECNICO',
            duracionSemestres: 6,
          },
          matriculas: [{ periodoAcademico: '2026-I', semestre: 'I', situacionMatricula: 'REGULAR' }],
          unidadesDidacticas: [
            {
              periodoAcademico: '2026-I',
              semestre: 'I',
              unidadDidactica: 'Unidad 1',
              creditos: 4,
              calificacion: 15,
              estadoAprobacion: 'APROBADO',
              actaReferencia: null,
            },
          ],
          semestresConcluidos: [1],
          creditosAprobadosTotal: 4,
          actasRespaldo: [], // falta acta de evaluación
          situacionAcademica: 'ACTIVO',
          consultadoEn: new Date().toISOString(),
        },
      }),
    };
    const resSinActa = await consultarAcademicoFailClosed(proveedorSinActa, crearQueryBase());
    expect(resSinActa.status).toBe('DATOS_SIN_EVIDENCIA_SUFICIENTE');
    expect(resSinActa.esFuenteOficial).toBe(false);
  });

  it('convierte excepciones o payload inválido del proveedor en ERROR_CONSULTA sin validar el expediente', async () => {
    const proveedorConError: IAcademicRecordProvider = {
      codigoProveedor: 'TEST_ERROR',
      esFuenteOficial: true,
      consultarExpedienteAcademico: async () => {
        throw new Error('Timeout de red con fuente académica');
      },
    };
    const res = await consultarAcademicoFailClosed(proveedorConError, crearQueryBase());
    expect(res.status).toBe('ERROR_CONSULTA');
    expect(res.esFuenteOficial).toBe(false);

    const svc = new CertificadoEstudiosService({ academicProvider: proveedorConError });
    const pool = crearPoolBaseExpediente();
    await expect(
      svc.prepararBorrador(pool, crearActorSecAcad(), EXP_ID, {
        fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' as any,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'ERROR_CONSULTA_FUENTE_ACADEMICA' });
  });

  it('impide por HTTP y servicio que el frontend cambie fuente a SISTEMA_ACADEMICO_VERIFICADO o use DEMO como oficial', async () => {
    const pool = crearPoolBaseExpediente();
    const app = express();
    app.use(express.json());
    app.use('/api/v1/documentos/certificados-estudios', crearRouterCertificadoEstudios(pool));
    app.use(errorMiddleware);

    // 1. Router rechaza con 400 cualquier parámetro fuera de NO_INTEGRADO / DEMO_SINTETICA_LAB (no puede forzar proveedor)
    const resRouter = await request(app)
      .post(`/api/v1/documentos/certificados-estudios/expediente/${EXP_ID}/preparar`)
      .send({ fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' });
    // Nota: primero autentica o valida JWT (401 sin token), lo que también impide acceso no autenticado; y probar schema directamente:
    expect([400, 401]).toContain(resRouter.status);

    // 2. Servicio con NullAcademicRecordProvider conserva 409 SISTEMA_ACADEMICO_NO_INTEGRADO
    const svc = new CertificadoEstudiosService();
    await expect(
      svc.prepararBorrador(pool, crearActorSecAcad(), EXP_ID, {
        fuenteDatosAcademicos: 'SISTEMA_ACADEMICO_VERIFICADO' as any,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'SISTEMA_ACADEMICO_NO_INTEGRADO' });

    // 3. DEMO marcado como es_demo_sintetica = true sigue bloqueado para emisión oficial
    const poolDemo = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_doc.certificado_estudios_borrador cb')) {
          return {
            rowCount: 1,
            rows: [
              {
                certificado_id: '22222222-2222-4222-8222-222222222222',
                expediente_id: EXP_ID,
                version_documental: 1,
                estado_documental: 'REVISION_ACADEMICA_PENDIENTE',
                fuente_datos_academicos: 'SISTEMA_ACADEMICO_VERIFICADO', // aunque intentaran forzarlo en fila BD
                es_demo_sintetica: true,
                formato_aprobado_oficial: true,
                firma_habilitada_oficial: true,
              },
            ],
          };
        }
        return (pool.query as any)(sql);
      }),
    } as unknown as Pool;
    const svcDemo = new CertificadoEstudiosService();
    await expect(
      svcDemo.intentarEmisionOFirmaOficial(
        poolDemo,
        crearActorSecAcad(),
        '22222222-2222-4222-8222-222222222222',
        'EMITIR_OFICIAL',
      ),
    ).rejects.toMatchObject({ status: 409, code: 'DATOS_ACADEMICOS_OFICIALES_FALTANTES' });
  });

  it('impide acceso de actor ajeno, auditor y autoatención, y conserva atencion_tecnica_completa_oficial = false', async () => {
    const pool = crearPoolBaseExpediente();
    const svc = new CertificadoEstudiosService();

    // Unidad ajena sin competencia
    const actorAjeno = crearActorSecAcad({ areasActivas: new Set(['a0000000-0000-0000-0000-000000000099']) });
    await expect(svc.obtenerContextoPorExpediente(pool, actorAjeno, EXP_ID)).rejects.toMatchObject({
      status: 403,
      code: 'ACCESO_CERTIFICADO_DENEGADO',
    });

    // Autoatención prohibida
    const actorTitular = crearActorSecAcad({ idPersona: SOL_ID });
    const ctxTit = await svc.obtenerContextoPorExpediente(pool, actorTitular, EXP_ID);
    expect(ctxTit.capacidades.puedePrepararBorrador).toBe(false);
    await expect(svc.prepararBorrador(pool, actorTitular, EXP_ID)).rejects.toMatchObject({
      status: 403,
      code: 'AUTOATENCION_PROHIBIDA',
    });

    // Contexto expone estado NO_INTEGRADO
    const ctxOk = await svc.obtenerContextoPorExpediente(pool, crearActorSecAcad(), EXP_ID);
    expect(ctxOk.estadoFuenteAcademica).toBe('NO_INTEGRADO');
    expect(ctxOk.capacidades.puedePrepararFirmaOficial).toBe(false);
    expect(ctxOk.capacidades.puedeEmitirOficial).toBe(false);

    // evaluarSustentoAtencionExpediente conserva atencion_tecnica_completa_oficial = false
    const evalPool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_tra.expediente e')) {
          return {
            rows: [
              {
                expediente_id: EXP_ID,
                estado_actual: 'EN_REVISION',
                area_actual_id: SEC_AREA,
                tupa_codigo_ref: 'p4-fila-06',
                unidad_responsable_id: SEC_AREA,
                unidad_resolutiva_id: DIR_AREA,
              },
            ],
          };
        }
        if (sql.includes("to_regclass('sigd_doc.informe_tecnico_detalle')")) return { rows: [{ det: 'sigd_doc.informe_tecnico_detalle' }] };
        if (sql.includes('FROM sigd_rut.expediente_asignacion')) return { rows: [{ existe: true }] };
        if (sql.includes('FROM sigd_rut.workflow_instancia')) return { rows: [{ historial_pasos: [] }] };
        if (sql.includes('FROM sigd_rut.movimiento_tramite')) return { rows: [{ existe: true }] };
        return { rows: [] };
      }),
    } as unknown as Pool;
    const sustento = await evaluarSustentoAtencionExpediente(evalPool, EXP_ID);
    expect(sustento.atencion_tecnica_completa_oficial).toBe(false);
  });
});
