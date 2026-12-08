/**
 * Suite de Pruebas Unitarias — FASE RBAC-02: Nuevo Modelo de Roles y Permisos
 *
 * Verifica de forma aislada (sin tocar sigd_prueba):
 * 1. Guard de modo estricto (`esModoEstrictoAutorizacion` jamás se activa sobre `sigd_prueba` / `sigd_prod`).
 * 2. Vínculo institucional por sí solo NO otorga permisos operativos.
 * 3. Jerarquía `SUBARBOL` NO hereda `DOCUMENTO_FIRMAR` / `FIRMA_FIRMAR` / `EXPEDIENTE_RESOLVER` sobre áreas subordinadas.
 * 4. Segregación estricta de `ADMINISTRADOR_SIGD` (sin negocio/expedientes) y `AUDITOR_INSTITUCIONAL` (solo lectura).
 * 5. Regla de custodia real de expediente (`areaCustodiaActualId` != área del operador -> DENY).
 * 6. Anti-autoescalamiento de privilegios (`asignarPerfilOperativo` cuando `idUsuario === autorId`).
 * 7. Comparador modelo antiguo vs modelo nuevo y trazabilidad de discrepancias sin PII.
 */

import { describe, it, expect, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  AuthorizationService,
  esModoEstrictoAutorizacion,
} from '../../../../src/core/auth/authorization.service.js';
import { ForbiddenError } from '../../../../src/shared/domain/errors/index.js';

describe('RBAC-02 — Motor Central de Permisos, Alcance, Custodia y Comparación', () => {
  const USER_ID = '11111111-1111-4111-8111-111111111111';
  const OTHER_ADMIN_ID = '99999999-9999-4999-8999-999999999999';
  const AREA_SDA_ID = 'aaaaaaaa-0000-4000-8000-000000000010';
  const AREA_DSI_HIJO_ID = 'aaaaaaaa-0000-4000-8000-000000000020';
  const AREA_MP_ID = 'aaaaaaaa-0000-4000-8000-000000000030';
  const ASIG_ID = 'bbbbbbbb-0000-4000-8000-000000000001';

  function crearMockPool(opts: {
    roles?: string[];
    vinculos?: Array<{ codigo_tipo: string; nombre_tipo: string; categoria: string }>;
    perfiles?: Array<{
      codigo: string;
      nombre?: string;
      scope: string;
      areaId: string | null;
      permisos: string[];
    }>;
    responsabilidades?: Array<{
      id: string;
      tipo: string;
      areaId: string;
      permisos?: string[];
      facultaFirma?: boolean;
    }>;
    esSubarbolValido?: boolean;
  }): Pool {
    return {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario') && !sql.includes('persona')) {
          return {
            rows: [{ id_usuario: USER_ID, usuario: 'usuario.test', correo: 'u@sigd-lab.local', activo: true }],
          };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario c') && sql.includes('persona')) {
          return { rows: [] };
        }
        if (sql.includes('vinculo_institucional')) {
          return {
            rows: (opts.vinculos ?? []).map((v, i) => ({
              id_vinculo: `v-${i}`,
              codigo_tipo: v.codigo_tipo,
              nombre_tipo: v.nombre_tipo,
              categoria: v.categoria,
              estado: 'ACTIVO',
              vigente_desde: '2026-01-01T00:00:00Z',
              vigente_hasta: null,
            })),
          };
        }
        if (sql.includes('asignacion_personal')) {
          return { rows: [] };
        }
        if (sql.includes('responsabilidad_temporal')) {
          return {
            rows: (opts.responsabilidades ?? []).map((r) => ({
              id_responsabilidad: r.id,
              tipo_responsabilidad: r.tipo,
              titular_usuario_id: null,
              cargo_id: 'cargo-1',
              area_id: r.areaId,
              estado: 'ACTIVO',
              vigente_desde: '2026-01-01T00:00:00Z',
              vigente_hasta: null,
              alcance: {
                permisos: r.permisos ?? [],
                facultaFirma: r.facultaFirma ?? false,
              },
            })),
          };
        }
        if (sql.includes('asignacion_perfil_operativo')) {
          return {
            rows: (opts.perfiles ?? []).map((p, idx) => ({
              id_asignacion_perfil: ASIG_ID,
              perfil_id: idx + 1,
              perfil_codigo: p.codigo,
              perfil_nombre: p.nombre ?? p.codigo,
              area_id: p.areaId,
              scope: p.scope,
              id_responsabilidad: null,
              estado: 'ACTIVO',
              vigente_desde: '2026-01-01T00:00:00Z',
              vigente_hasta: null,
              permisos: p.permisos,
              alcance: null,
            })),
          };
        }
        if (sql.includes('rol_sistema')) {
          return { rows: (opts.roles ?? []).map((r) => ({ codigo: r })) };
        }
        if (sql.includes('path <@')) {
          return { rows: [{ coincide: Boolean(opts.esSubarbolValido) }] };
        }
        if (sql.includes('FROM sigd_org.area')) {
          return {
            rows: [
              { area_id: AREA_SDA_ID, codigo: 'SDA' },
              { area_id: AREA_DSI_HIJO_ID, codigo: 'COORD_DSI' },
              { area_id: AREA_MP_ID, codigo: 'MP' },
            ],
          };
        }
        if (sql.includes('FROM sigd_org.facultad_despacho')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;
  }

  describe('1. Guard de modo estricto (sigd_lab vs sigd_prueba)', () => {
    it('nunca activa modo estricto sobre sigd_prueba o sigd_prod aunque RBAC_STRICT_MODE=true', () => {
      expect(
        esModoEstrictoAutorizacion({
          RBAC_STRICT_MODE: 'true',
          DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/sigd_prueba',
        } as unknown as NodeJS.ProcessEnv),
      ).toBe(false);

      expect(
        esModoEstrictoAutorizacion({
          RBAC_STRICT_MODE: 'true',
          DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/sigd_prod',
        } as unknown as NodeJS.ProcessEnv),
      ).toBe(false);
    });

    it('activa modo estricto solo cuando RBAC_STRICT_MODE=true sobre sigd_lab', () => {
      expect(
        esModoEstrictoAutorizacion({
          RBAC_STRICT_MODE: 'true',
          DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/sigd_lab',
        } as unknown as NodeJS.ProcessEnv),
      ).toBe(true);

      expect(
        esModoEstrictoAutorizacion({
          RBAC_STRICT_MODE: 'false',
          DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/sigd_lab',
        } as unknown as NodeJS.ProcessEnv),
      ).toBe(false);
    });
  });

  describe('2. Vínculo institucional, jerarquía SUBARBOL, custodia y segregación', () => {
    it('vínculo DOCENTE/ADMINISTRATIVO sin perfil operativo NO concede permisos en modo estricto', async () => {
      const pool = crearMockPool({
        roles: ['ESPECIALISTA'],
        vinculos: [{ codigo_tipo: 'DOCENTE', nombre_tipo: 'Docente', categoria: 'PERSONAL' }],
        perfiles: [],
      });
      const svc = new AuthorizationService(pool);

      const res = await svc.autorizar({
        usuarioId: USER_ID,
        rolesDeclarados: ['ESPECIALISTA'],
        accion: 'EXPEDIENTE_VER',
        modoEstricto: true,
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_SDA_ID },
      });

      expect(res.autorizado).toBe(false);
      expect(res.codigoDenegacion).toBe('SIN_PERFIL_CON_PERMISO');
    });

    it('jerarquía SUBARBOL (SDA -> COORD_DSI) permite lectura, pero NO hereda firma ni resolución en área subordinada', async () => {
      const pool = crearMockPool({
        roles: ['DIRECTOR'],
        perfiles: [
          {
            codigo: 'SUBDIRECTOR_ACADEMICO',
            scope: 'SUBARBOL',
            areaId: AREA_SDA_ID,
            permisos: ['EXPEDIENTE_VER', 'EXPEDIENTE_RESOLVER', 'DOCUMENTO_FIRMAR', 'FIRMA_FIRMAR'],
          },
        ],
        esSubarbolValido: true,
      });
      const svc = new AuthorizationService(pool);

      const resLecturaHijo = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'EXPEDIENTE_VER',
        modoEstricto: true,
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_DSI_HIJO_ID },
      });
      expect(resLecturaHijo.autorizado).toBe(true);

      const resFirmaHijo = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'DOCUMENTO_FIRMAR',
        modoEstricto: true,
        recurso: { tipo: 'MEMORANDO', areaId: AREA_DSI_HIJO_ID },
      });
      expect(resFirmaHijo.autorizado).toBe(false);
      expect(resFirmaHijo.reglaDenegacion).toBe('JERARQUIA_NO_HEREDA_FIRMA_NI_RESOLUCION');

      const resResolverHijo = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'EXPEDIENTE_RESOLVER',
        modoEstricto: true,
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_DSI_HIJO_ID },
      });
      expect(resResolverHijo.autorizado).toBe(false);
      expect(resResolverHijo.reglaDenegacion).toBe('JERARQUIA_NO_HEREDA_FIRMA_NI_RESOLUCION');

      const resFirmaPropia = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'DOCUMENTO_FIRMAR',
        modoEstricto: true,
        recurso: { tipo: 'MEMORANDO', areaId: AREA_SDA_ID },
      });
      expect(resFirmaPropia.autorizado).toBe(true);
    });

    it('ADMINISTRADOR_SIGD tiene poder técnico pero NO accede a expedientes ni firma en modo estricto', async () => {
      const pool = crearMockPool({
        roles: ['ADMINISTRADOR'],
        perfiles: [
          {
            codigo: 'ADMINISTRADOR_SIGD',
            scope: 'GLOBAL_TECNICO',
            areaId: null,
            permisos: ['CUENTA_GESTIONAR', 'ROLES_GESTIONAR', 'PERFILES_GESTIONAR'],
          },
        ],
      });
      const svc = new AuthorizationService(pool);

      const resExp = await svc.autorizar({
        usuarioId: USER_ID,
        rolesDeclarados: ['ADMINISTRADOR'],
        accion: 'EXPEDIENTE_VER',
        modoEstricto: true,
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_SDA_ID },
      });
      expect(resExp.autorizado).toBe(false);
      expect(resExp.codigoDenegacion).toBe('PODER_TECNICO_SIN_ACCESO_EXPEDIENTES');
      expect(resExp.reglaDenegacion).toBe('TECNICO_SIN_LECTURA_SUSTANTIVA');

      const resFirma = await svc.autorizar({
        usuarioId: USER_ID,
        rolesDeclarados: ['ADMINISTRADOR'],
        accion: 'DOCUMENTO_FIRMAR',
        modoEstricto: true,
        recurso: { tipo: 'RESOLUCION', areaId: AREA_SDA_ID },
      });
      expect(resFirma.autorizado).toBe(false);
    });

    it('AUDITOR_INSTITUCIONAL es estrictamente de solo lectura', async () => {
      const pool = crearMockPool({
        roles: ['ADMINISTRADOR'],
        perfiles: [
          {
            codigo: 'AUDITOR_INSTITUCIONAL',
            scope: 'INSTITUCIONAL',
            areaId: null,
            permisos: ['AUDITORIA_GLOBAL_VER', 'EXPEDIENTE_VER', 'DOCUMENTO_VER', 'REPORTE_LEER', 'PERMISO_COMPARAR_VER'],
          },
        ],
      });
      const svc = new AuthorizationService(pool);

      const lectura = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'EXPEDIENTE_VER',
        modoEstricto: true,
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_SDA_ID },
      });
      expect(lectura.autorizado).toBe(true);

      const derivar = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'EXPEDIENTE_DERIVAR',
        modoEstricto: true,
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_SDA_ID, areaCustodiaActualId: AREA_SDA_ID },
      });
      expect(derivar.autorizado).toBe(false);
      expect(derivar.codigoDenegacion).toBe('PERFIL_SOLO_LECTURA_AUDITORIA');
      expect(derivar.reglaDenegacion).toBe('AUDITOR_SOLO_LECTURA');

      const redactar = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'DOCUMENTO_REDACTAR',
        modoEstricto: true,
        recurso: { tipo: 'MEMORANDO', areaId: AREA_SDA_ID },
      });
      expect(redactar.autorizado).toBe(false);
      expect(redactar.codigoDenegacion).toBe('PERFIL_SOLO_LECTURA_AUDITORIA');
      expect(redactar.reglaDenegacion).toBe('AUDITOR_SOLO_LECTURA');
    });

    it('exige custodia actual del expediente para operaciones mutadoras (SIN_CUSTODIA_EXPEDIENTE)', async () => {
      const pool = crearMockPool({
        roles: ['ESPECIALISTA'],
        perfiles: [
          {
            codigo: 'GESTOR_AREA_ACADEMICA',
            scope: 'AREA',
            areaId: AREA_SDA_ID,
            permisos: ['EXPEDIENTE_VER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RECIBIR'],
          },
        ],
      });
      const svc = new AuthorizationService(pool);

      const sinCustodia = await svc.autorizar({
        usuarioId: USER_ID,
        accion: 'EXPEDIENTE_DERIVAR',
        modoEstricto: true,
        recurso: {
          tipo: 'EXPEDIENTE',
          areaId: AREA_SDA_ID,
          areaCustodiaActualId: AREA_MP_ID,
        },
      });
      expect(sinCustodia.autorizado).toBe(false);
      expect(sinCustodia.codigoDenegacion).toBe('SIN_CUSTODIA_EXPEDIENTE');
      expect(sinCustodia.reglaDenegacion).toBe('CUSTODIA_EN_OTRA_UNIDAD');
    });

    it('bloquea la autoasignación de perfiles por el mismo usuario (anti-escalamiento)', async () => {
      const pool = crearMockPool({});
      const svc = new AuthorizationService(pool);

      await expect(
        svc.asignarPerfilOperativo(
          {
            idUsuario: USER_ID,
            perfilCodigo: 'GESTOR_AREA_ACADEMICA',
            scope: 'AREA',
            areaId: AREA_SDA_ID,
          },
          USER_ID,
        ),
      ).rejects.toThrow(ForbiddenError);

      await expect(
        svc.asignarPerfilOperativo(
          {
            idUsuario: OTHER_ADMIN_ID,
            perfilCodigo: 'GESTOR_AREA_ACADEMICA',
            scope: 'AREA',
            areaId: AREA_SDA_ID,
          },
          OTHER_ADMIN_ID,
        ),
      ).rejects.toThrow(/Autoasignación/);
    });
  });

  describe('3. Comparador modelo antiguo vs nuevo sin PII y reporte de permisos efectivos', () => {
    it('registra discrepancias entre puente RBAC heredado y modelo nuevo estricto sin incluir PII', async () => {
      const pool = crearMockPool({
        roles: ['ADMINISTRADOR'],
        perfiles: [
          {
            codigo: 'ADMINISTRADOR_SIGD',
            scope: 'GLOBAL_TECNICO',
            areaId: null,
            permisos: ['CUENTA_GESTIONAR', 'ROLES_GESTIONAR'],
          },
        ],
      });
      const svc = new AuthorizationService(pool);

      const cmp = await svc.compararModelosAutorizacion({
        usuarioId: USER_ID,
        rolesDeclarados: ['ADMINISTRADOR'],
        accion: 'EXPEDIENTE_VER',
        recurso: { tipo: 'EXPEDIENTE', areaId: AREA_SDA_ID },
      });

      expect(cmp.decisionAntigua.autorizado).toBe(true);
      expect(cmp.decisionNueva.autorizado).toBe(false);
      expect(cmp.hayDiscrepancia).toBe(true);
      expect(cmp.resumenDiscrepanciaSinPii).not.toContain('@');
      expect(cmp.resumenDiscrepanciaSinPii).not.toContain('900000');
      expect(svc.obtenerDiscrepanciasRecientes().length).toBeGreaterThanOrEqual(1);
    });
  });
});
