import { describe, expect, it, vi } from 'vitest';
import {
  resolverPasosWorkflowPorTupa,
  type ContextoUnidadesTupaWorkflow,
  type PasoWorkflow,
} from '../../../../src/domains/rutadoc/workflow.types.js';
import { WorkflowService } from '../../../../src/domains/rutadoc/workflow.service.js';

const AREAS = {
  MP: { id: 'a0000000-0000-0000-0000-000000000010', codigo: 'MP' },
  TES: { id: 'a0000000-0000-0000-0000-000000000011', codigo: 'TES' },
  SEC_ACAD: { id: 'a0000000-0000-0000-0000-000000000012', codigo: 'SEC_ACAD' },
  CI: { id: 'a0000000-0000-0000-0000-000000000013', codigo: 'CI' },
  SDA: { id: 'a0000000-0000-0000-0000-000000000001', codigo: 'SDA' },
  DIR: { id: 'a0000000-0000-0000-0000-000000000002', codigo: 'DIR' },
};

const PLANTILLA_V2_DIR: PasoWorkflow[] = [
  {
    orden: 1,
    nombre: 'RECEPCION_DOCUMENTAL_MESA_PARTES',
    rolUnidad: 'RECEPTORA',
    areaId: AREAS.MP.id,
    areaCodigo: 'MP',
    perfilRequerido: 'GESTOR_RECEPCION_DOCUMENTAL',
    accionRequerida: 'REVISION_REQUISITOS',
    permiteObservacion: true,
    esResolutivo: false,
    esFinal: false,
  },
  {
    orden: 2,
    nombre: 'VALIDACION_PAGO_TESORERIA',
    rolUnidad: 'FINANCIERA',
    areaId: AREAS.TES.id,
    areaCodigo: 'TES',
    perfilRequerido: 'GESTOR_TESORERIA',
    accionRequerida: 'VALIDACION_PAGO',
    permiteObservacion: false,
    esResolutivo: false,
    esFinal: false,
  },
  {
    orden: 3,
    nombre: 'DERIVACION_UNIDAD_RESPONSABLE',
    rolUnidad: 'RECEPTORA',
    areaId: AREAS.MP.id,
    areaCodigo: 'MP',
    perfilRequerido: 'GESTOR_RECEPCION_DOCUMENTAL',
    accionRequerida: 'DERIVACION_AREA',
    permiteObservacion: false,
    esResolutivo: false,
    esFinal: false,
  },
  {
    orden: 4,
    nombre: 'ATENCION_UNIDAD_RESPONSABLE',
    rolUnidad: 'RESPONSABLE',
    areaId: null,
    areaCodigo: null,
    perfilRequerido: null,
    accionRequerida: 'ATENCION_TECNICA',
    permiteObservacion: true,
    esResolutivo: false,
    esFinal: false,
  },
  {
    orden: 5,
    nombre: 'APROBACION_Y_FIRMA_DIRECCION',
    rolUnidad: 'RESOLUTIVA',
    areaId: AREAS.DIR.id,
    areaCodigo: 'DIR',
    perfilRequerido: 'APROBADOR_DIRECCION',
    accionRequerida: 'FIRMA',
    permiteObservacion: false,
    esResolutivo: true,
    esFinal: false,
  },
  {
    orden: 6,
    nombre: 'NOTIFICACION_Y_ARCHIVO',
    rolUnidad: 'RESOLUTIVA',
    areaId: AREAS.DIR.id,
    areaCodigo: 'DIR',
    perfilRequerido: 'GESTOR_ADMINISTRATIVO',
    accionRequerida: 'ARCHIVO',
    permiteObservacion: false,
    esResolutivo: false,
    esFinal: true,
  },
];

describe('SIGD — Bloque 1: Enrutamiento dinámico versionado por procedimiento TUPA', () => {
  it('Caso A (p4-fila-06): MP -> TES -> SEC_ACAD -> DIR sin forzar SDA', () => {
    const ctx: ContextoUnidadesTupaWorkflow = {
      unidadReceptoraId: AREAS.MP.id,
      unidadReceptoraCodigo: 'MP',
      unidadFinancieraId: AREAS.TES.id,
      unidadFinancieraCodigo: 'TES',
      unidadResponsableId: AREAS.SEC_ACAD.id,
      unidadResponsableCodigo: 'SEC_ACAD',
      unidadResolutivaId: AREAS.DIR.id,
      unidadResolutivaCodigo: 'DIR',
      perfilResponsableCodigo: 'GESTOR_AREA_ACADEMICA',
    };

    const pasos = resolverPasosWorkflowPorTupa(PLANTILLA_V2_DIR, ctx);
    expect(pasos.map((p) => p.areaCodigo)).toEqual(['MP', 'TES', 'MP', 'SEC_ACAD', 'DIR', 'DIR']);
    expect(pasos[3].areaId).toBe(AREAS.SEC_ACAD.id);
    expect(pasos[3].perfilRequerido).toBe('GESTOR_ADMINISTRATIVO');
    expect(pasos[4].perfilRequerido).toBe('APROBADOR_DIRECCION');
  });

  it('Caso B (p1-fila-06): MP -> TES -> CI -> DIR con perfil académico del Centro de Idiomas', () => {
    const ctx: ContextoUnidadesTupaWorkflow = {
      unidadReceptoraId: AREAS.MP.id,
      unidadReceptoraCodigo: 'MP',
      unidadFinancieraId: AREAS.TES.id,
      unidadFinancieraCodigo: 'TES',
      unidadResponsableId: AREAS.CI.id,
      unidadResponsableCodigo: 'CI',
      unidadResolutivaId: AREAS.DIR.id,
      unidadResolutivaCodigo: 'DIR',
      perfilResponsableCodigo: 'GESTOR_AREA_ACADEMICA',
    };

    const pasos = resolverPasosWorkflowPorTupa(PLANTILLA_V2_DIR, ctx);
    expect(pasos.map((p) => p.areaCodigo)).toEqual(['MP', 'TES', 'MP', 'CI', 'DIR', 'DIR']);
    expect(pasos[3].areaId).toBe(AREAS.CI.id);
    expect(pasos[3].perfilRequerido).toBe('GESTOR_AREA_ACADEMICA');
  });

  it('Caso C (p4-fila-02): MP -> TES -> TES -> DIR sin etapas académicas intermedias', () => {
    const ctx: ContextoUnidadesTupaWorkflow = {
      unidadReceptoraId: AREAS.MP.id,
      unidadReceptoraCodigo: 'MP',
      unidadFinancieraId: AREAS.TES.id,
      unidadFinancieraCodigo: 'TES',
      unidadResponsableId: AREAS.TES.id,
      unidadResponsableCodigo: 'TES',
      unidadResolutivaId: AREAS.DIR.id,
      unidadResolutivaCodigo: 'DIR',
      perfilResponsableCodigo: 'GESTOR_TESORERIA',
    };

    const pasos = resolverPasosWorkflowPorTupa(PLANTILLA_V2_DIR, ctx);
    expect(pasos.map((p) => p.areaCodigo)).toEqual(['MP', 'TES', 'MP', 'TES', 'DIR', 'DIR']);
    expect(pasos[3].areaId).toBe(AREAS.TES.id);
    expect(pasos[3].perfilRequerido).toBe('GESTOR_TESORERIA');
  });

  it('Resolutivo SDA (p5-fila-06 / p5-fila-11): asigna SEC_ACAD en atención y SUBDIRECTOR_ACADEMICO en firma SDA', () => {
    const ctx: ContextoUnidadesTupaWorkflow = {
      unidadReceptoraId: AREAS.MP.id,
      unidadReceptoraCodigo: 'MP',
      unidadFinancieraId: AREAS.TES.id,
      unidadFinancieraCodigo: 'TES',
      unidadResponsableId: AREAS.SEC_ACAD.id,
      unidadResponsableCodigo: 'SEC_ACAD',
      unidadResolutivaId: AREAS.SDA.id,
      unidadResolutivaCodigo: 'SDA',
      perfilResponsableCodigo: 'GESTOR_AREA_ACADEMICA',
    };

    const pasos = resolverPasosWorkflowPorTupa(PLANTILLA_V2_DIR, ctx);
    expect(pasos.map((p) => p.areaCodigo)).toEqual(['MP', 'TES', 'MP', 'SEC_ACAD', 'SDA', 'SDA']);
    expect(pasos[4].perfilRequerido).toBe('SUBDIRECTOR_ACADEMICO');
    expect(pasos[5].perfilRequerido).toBe('SUBDIRECTOR_ACADEMICO');
  });

  it('Compatibilidad histórica V1.0: pasos sin rolUnidad no se sobrescriben', () => {
    const pasosV1: PasoWorkflow[] = [
      {
        orden: 1,
        nombre: 'RECEPCION_DOCUMENTAL_MESA_PARTES',
        areaId: AREAS.DIR.id,
        areaCodigo: 'DIR',
        perfilRequerido: 'GESTOR_RECEPCION_DOCUMENTAL',
        accionRequerida: 'REVISION_REQUISITOS',
      },
      {
        orden: 4,
        nombre: 'ATENCION_ESPECIALISTA_ACADEMICO',
        areaId: AREAS.SDA.id,
        areaCodigo: 'SDA',
        perfilRequerido: 'GESTOR_AREA_ACADEMICA',
        accionRequerida: 'ATENCION_TECNICA',
      },
    ];

    const resueltos = resolverPasosWorkflowPorTupa(pasosV1, {
      unidadReceptoraId: AREAS.MP.id,
      unidadReceptoraCodigo: 'MP',
      unidadResponsableId: AREAS.CI.id,
      unidadResponsableCodigo: 'CI',
    });

    expect(resueltos[0].areaCodigo).toBe('DIR');
    expect(resueltos[1].areaCodigo).toBe('SDA');
  });

  it('WorkflowService.vincularInstanciaExpediente congela pasosSnapshot en versiones V2.0 sin mutar V1.0', async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];
    const mockPool = {
      query: vi.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('FROM sigd_rut.workflow_procedimiento_config')) {
          return {
            rowCount: 1,
            rows: [
              {
                id_version: 'ver-2',
                id_workflow: 'wf-1',
                version: '2.0',
                codigo_completo: 'WF_TUPA_DOC_SDA_DIR:V2.0',
                descripcion: null,
                activo: true,
                proveniencia: 'DISEÑO_SIGD',
                fuente_original: 'M65',
                estado_homologacion: 'PENDIENTE_HOMOLOGACION',
                pasos: PLANTILLA_V2_DIR,
                creado_en: new Date(),
              },
            ],
          };
        }
        if (sql.includes('FROM sigd_doc.tupa_procedimiento')) {
          return {
            rowCount: 1,
            rows: [
              {
                unidad_receptora_id: AREAS.MP.id,
                unidad_receptora_codigo: 'MP',
                unidad_financiera_id: AREAS.TES.id,
                unidad_financiera_codigo: 'TES',
                unidad_responsable_id: AREAS.SEC_ACAD.id,
                unidad_responsable_codigo: 'SEC_ACAD',
                unidad_resolutiva_id: AREAS.DIR.id,
                unidad_resolutiva_codigo: 'DIR',
                perfil_responsable_codigo: 'GESTOR_AREA_ACADEMICA',
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO sigd_rut.workflow_instancia')) {
          return {
            rowCount: 1,
            rows: [
              {
                id_instancia: 'inst-1',
                expediente_id: 'exp-1',
                id_version_workflow: 'ver-2',
                paso_actual: 1,
                total_pasos: 6,
                estado_instancia: 'EN_CURSO',
                historial_pasos: [],
                pasos_snapshot: JSON.parse(String(params?.[3] ?? '[]')),
                iniciado_en: new Date(),
                finalizado_en: null,
              },
            ],
          };
        }
        return { rowCount: 0, rows: [] };
      }),
    };

    const svc = new WorkflowService(mockPool as any);
    const inst = await svc.vincularInstanciaExpediente('exp-1', 'proc-1');

    const insertCall = queries.find((q) => q.sql.includes('INSERT INTO sigd_rut.workflow_instancia'));
    expect(insertCall).toBeDefined();
    expect(insertCall!.sql).toContain('pasos_snapshot');
    const snapshotGuardado = JSON.parse(String(insertCall!.params?.[3])) as PasoWorkflow[];
    expect(snapshotGuardado.map((p) => p.areaCodigo)).toEqual(['MP', 'TES', 'MP', 'SEC_ACAD', 'DIR', 'DIR']);
    expect(snapshotGuardado[3].perfilRequerido).toBe('GESTOR_ADMINISTRATIVO');
    expect(inst?.pasosSnapshot?.length).toBe(6);
  });
});
