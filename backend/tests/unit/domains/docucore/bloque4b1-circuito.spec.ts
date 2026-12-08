import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import { RequerimientosInternosService } from '../../../../src/domains/docucore/requerimientosInternos.service.js';
import type { ActorDocuCore } from '../../../../src/domains/docucore/docucore.auth.js';

function crearActorMock(overrides: Partial<ActorDocuCore> = {}): ActorDocuCore {
  return {
    idUsuario: '11111111-1111-4111-8111-111111111111',
    idPersona: null,
    numeroDocumento: '99999991',
    nombreCompleto: 'Director Mock',
    roles: ['DIRECTOR'],
    areasActivas: new Set(['22222222-2222-4222-8222-222222222222']),
    contexto: 'INSTITUCIONAL',
    esMockUnitarioSinBd: true,
    perfilesActivos: ['APROBADOR_DIRECCION'],
    permisosActivos: new Set([
      'DOCUMENTO_REDACTAR',
      'DOCUMENTO_EMITIR',
      'DOCUMENTO_FIRMAR',
      'EXPEDIENTE_RESOLVER',
      'DOCUMENTO_RECEPCIONAR',
      'DOCUMENTO_ACUSAR',
    ]),
    ...overrides,
  };
}

function crearMockPool(handlers: (sql: string, params?: unknown[]) => { rowCount: number; rows: any[] }): Pool {
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => handlers(sql, params)),
    release: vi.fn(),
  };
  return {
    connect: vi.fn(async () => client),
    query: vi.fn(async (sql: string, params?: unknown[]) => handlers(sql, params)),
  } as unknown as Pool;
}

describe('Bloque 4B-1 Unit — Circuito Autorización, Abastecimiento y Entrega', () => {
  it('bloquea con 409 AUTORIDAD_NO_CONFIGURADA si la configuración institucional de autorización está pendiente', async () => {
    const service = new RequerimientosInternosService();
    const actor = crearActorMock();
    const pool = crearMockPool((sql) => {
      if (sql.includes('FROM sigd_doc.requerimiento_interno') && sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [
            {
              requerimiento_id: '33333333-3333-4333-8333-333333333333',
              codigo_borrador: 'BORR-REQ-2026-000001',
              documento_interno_id: '44444444-4444-4444-8444-444444444444',
              area_solicitante_id: '55555555-5555-4555-8555-555555555555',
              creado_por: '99999999-9999-4999-8999-999999999999',
              emitido_por: '99999999-9999-4999-8999-999999999999',
              estado: 'PENDIENTE_REVISION',
              etapa_autorizacion_estado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
              version_concurrencia: 2,
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_doc.configuracion_requerimiento_circuito')) {
        return {
          rowCount: 1,
          rows: [
            {
              config_id: '66666666-6666-4666-8666-666666666666',
              codigo_circuito: 'REQ_INT_COORD_DSI_PILOTO',
              version: 1,
              area_solicitante_id: '55555555-5555-4555-8555-555555555555',
              unidad_revision_area_id: null,
              observacion_provisional_lab_habilitada: true,
              unidad_aprobadora_area_id: null,
              permiso_aprobacion_requerido: 'DOCUMENTO_FIRMAR',
              autorizacion_confirmada_institucional: false,
              etapa_autorizacion_estado_defecto: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
              unidad_abastecimiento_area_id: null,
              abastecimiento_confirmado_institucional: false,
              etapa_abastecimiento_estado_defecto: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
              unidad_entrega_area_id: null,
              entrega_confirmada_institucional: false,
              etapa_entrega_estado_defecto: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
              conformidad_confirmada_institucional: false,
              documentos_requeridos_por_actuacion: {},
              permisos_por_transicion: { APROBAR: 'DOCUMENTO_FIRMAR' },
              es_provisional_lab: true,
              aprobado_oficial: false,
              observacion_institucional: null,
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      service.resolverAutorizacion(pool, actor, '33333333-3333-4333-8333-333333333333', {
        decision: 'APROBAR',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'AUTORIDAD_NO_CONFIGURADA' });
  });

  it('impide que permiso de redactar/emitir otorgue facultad de aprobar (403 SIN_FACULTAD_APROBACION)', async () => {
    const service = new RequerimientosInternosService();
    const actor = crearActorMock({
      permisosActivos: new Set(['DOCUMENTO_REDACTAR', 'DOCUMENTO_EMITIR']),
    });
    const pool = crearMockPool((sql) => {
      if (sql.includes('FROM sigd_doc.requerimiento_interno') && sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [
            {
              requerimiento_id: '33333333-3333-4333-8333-333333333333',
              codigo_borrador: 'BORR-REQ-2026-000001',
              documento_interno_id: '44444444-4444-4444-8444-444444444444',
              area_solicitante_id: '55555555-5555-4555-8555-555555555555',
              creado_por: '99999999-9999-4999-8999-999999999999',
              emitido_por: '99999999-9999-4999-8999-999999999999',
              estado: 'PENDIENTE_REVISION',
              etapa_autorizacion_estado: 'PENDIENTE',
              version_concurrencia: 2,
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_doc.configuracion_requerimiento_circuito')) {
        return {
          rowCount: 1,
          rows: [
            {
              config_id: '66666666-6666-4666-8666-666666666666',
              codigo_circuito: 'CIRC_TEST',
              version: 2,
              area_solicitante_id: '55555555-5555-4555-8555-555555555555',
              unidad_aprobadora_area_id: '22222222-2222-4222-8222-222222222222',
              permiso_aprobacion_requerido: 'DOCUMENTO_FIRMAR',
              autorizacion_confirmada_institucional: true,
              permisos_por_transicion: { APROBAR: 'DOCUMENTO_FIRMAR' },
              documentos_requeridos_por_actuacion: {},
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_org.asignacion_perfil_operativo')) {
        return { rowCount: 1, rows: [{ area_id: '22222222-2222-4222-8222-222222222222' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      service.resolverAutorizacion(pool, actor, '33333333-3333-4333-8333-333333333333', {
        decision: 'APROBAR',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'SIN_FACULTAD_APROBACION' });
  });

  it('bloquea con 409 UNIDAD_ENTREGA_NO_CONFIGURADA si entrega no está confirmada institucionalmente', async () => {
    const service = new RequerimientosInternosService();
    const actor = crearActorMock();
    const pool = crearMockPool((sql) => {
      if (sql.includes('FROM sigd_doc.requerimiento_interno') && sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [
            {
              requerimiento_id: '33333333-3333-4333-8333-333333333333',
              area_solicitante_id: '55555555-5555-4555-8555-555555555555',
              autoridad_aprobadora_id: '11111111-1111-4111-8111-111111111111',
              estado: 'APROBADO',
              etapa_autorizacion_estado: 'APROBADA',
              etapa_entrega_estado: 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
              version_concurrencia: 3,
            },
          ],
        };
      }
      if (sql.includes('FROM sigd_doc.configuracion_requerimiento_circuito')) {
        return {
          rowCount: 1,
          rows: [
            {
              config_id: '66666666-6666-4666-8666-666666666666',
              entrega_confirmada_institucional: false,
              unidad_entrega_area_id: null,
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    await expect(
      service.registrarEntregaYConformidad(pool, actor, '33333333-3333-4333-8333-333333333333'),
    ).rejects.toMatchObject({ status: 409, code: 'UNIDAD_ENTREGA_NO_CONFIGURADA' });
  });

  it('rechaza auditor solo lectura al intentar ejecutar acciones de autorización o abastecimiento', async () => {
    const prevStrict = process.env.RBAC_STRICT_MODE;
    process.env.RBAC_STRICT_MODE = 'true';
    try {
      const service = new RequerimientosInternosService();
      const auditor = crearActorMock({
        perfilesActivos: ['AUDITOR_INSTITUCIONAL'],
        permisosActivos: new Set(['DOCUMENTO_VER', 'EXPEDIENTE_VER']),
      });
      const pool = crearMockPool(() => ({ rowCount: 0, rows: [] }));

      await expect(
        service.resolverAutorizacion(pool, auditor, '33333333-3333-4333-8333-333333333333', {
          decision: 'APROBAR',
        }),
      ).rejects.toMatchObject({ status: 403, code: 'PERFIL_SOLO_LECTURA_AUDITORIA' });
    } finally {
      if (prevStrict === undefined) {
        delete process.env.RBAC_STRICT_MODE;
      } else {
        process.env.RBAC_STRICT_MODE = prevStrict;
      }
    }
  });
});
