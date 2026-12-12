import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import express from 'express';
import request from 'supertest';
import {
  OrganigramaService,
  clasificarComposicionFlexible,
  inferirTipoUnidadOrganica,
} from '../../../../src/domains/organicore/organigrama.service.js';
import { crearControladorOrganigrama } from '../../../../src/domains/organicore/organigrama.controller.js';
import { ProgramasEstudioService } from '../../../../src/domains/organicore/programasEstudio.service.js';
import {
  esVinculoVigenteEnFecha,
  resolverPortalRecomendado,
} from '../../../../src/domains/identicore/identidadInstitucional.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const INST_ID = '018f9805-51aa-7000-8111-2b00c3f00001';
const ADMIN_ID = '00000000-0000-0000-0000-000000000010';
const AREA_DG = '05f2ee8f-c90f-4239-898c-3ac113afc424';
const AREA_UA = '56723b82-c8df-4991-a8ad-86ba1c192ad4';
const AREA_DSI = '11111111-1111-4111-8111-111111111111';
const PROG_DSI = '8b923f4d-2dd0-4ec4-a59c-4a2d372a696a';

describe('IMP-02 — Organicore Integral (02A–02H)', () => {
  describe('02A / 02B — Estructura institucional, composición flexible y prevención de ciclos', () => {
    it('soporta composición flexible (sin personal, unipersonal, responsable y apoyo, equipo operativo)', () => {
      expect(clasificarComposicionFlexible({ personalAsignadoCount: 0, tieneResponsableVigente: false })).toBe('SIN_PERSONAL');
      expect(clasificarComposicionFlexible({ personalAsignadoCount: 1, tieneResponsableVigente: true })).toBe('UNIPERSONAL');
      expect(clasificarComposicionFlexible({ personalAsignadoCount: 1, tieneResponsableVigente: false })).toBe('UNIPERSONAL');
      expect(clasificarComposicionFlexible({ personalAsignadoCount: 3, tieneResponsableVigente: true })).toBe('RESPONSABLE_Y_APOYO');
      expect(clasificarComposicionFlexible({ personalAsignadoCount: 2, tieneResponsableVigente: false })).toBe('EQUIPO_OPERATIVO');

      expect(inferirTipoUnidadOrganica('DG', 1, null)).toBe('DIRECCION');
      expect(inferirTipoUnidadOrganica('COORD_DSI', 3, PROG_DSI)).toBe('COORDINACION_PROGRAMA');
      expect(inferirTipoUnidadOrganica('UA', 2, null)).toBe('UNIDAD_ORGANICA');
      expect(inferirTipoUnidadOrganica('TES', 3, null)).toBe('UNIDAD_OPERATIVA');
    });

    it('impide jerarquías circulares profundas (mover padre bajo descendiente) e inactivación con hijas activas', async () => {
      const pool = {
        query: vi.fn(async (sql: string) => {
          const s = sql.replace(/\s+/g, ' ');
          if (s.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }] };
          if (s.includes('SELECT area_id::text AS area_id, institucion_id::text AS institucion_id, path::text AS path, vigente')) {
            return { rows: [{ area_id: AREA_DG, institucion_id: INST_ID, path: 'a.DG', vigente: true }] };
          }
          if (s.includes('es_descendiente')) {
            return { rows: [{ area_id: AREA_UA, institucion_id: INST_ID, vigente: true, es_descendiente: true }] };
          }
          if (s.includes('COUNT(*)::int AS n FROM sigd_org.area')) {
            return { rows: [{ n: 2 }] };
          }
          return { rows: [] };
        }),
      } as unknown as Pool;

      const svc = new OrganigramaService(pool);

      await expect(svc.actualizarUnidad(AREA_DG, { padre_id: AREA_UA }, ADMIN_ID)).rejects.toMatchObject({
        code: 'JERARQUIA_CICLO_INVALIDO',
      });

      await expect(svc.actualizarUnidad(AREA_DG, { vigente: false }, ADMIN_ID)).rejects.toMatchObject({
        code: 'AREA_CON_HIJAS_ACTIVAS',
        status: 409,
      });
    });

    it('bloquea eliminación destructiva DELETE /areas/:id con HTTP 405 y entrega detalle orgánico completo con Área sin responsable designado', async () => {
      const pool = {
        query: vi.fn(async (sql: string) => {
          const s = sql.replace(/\s+/g, ' ');
          if (s.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }] };
          if (s.includes('FROM sigd_org.area a LEFT JOIN sigd_org.area p')) {
            return {
              rows: [
                {
                  id: AREA_DSI,
                  codigo: 'COORD_DSI',
                  nombre: 'Coordinación de Desarrollo de Sistemas de Información',
                  path: 'a.DG.a.UA.a.COORD_DSI',
                  nivel: 3,
                  vigente: true,
                  creado_en: '2026-11-26T03:19:17Z',
                  padre_id: AREA_UA,
                  padre_codigo: 'UA',
                  padre_nombre: 'Unidad Académica',
                  padre_vigente: true,
                  programa_id: PROG_DSI,
                  programa_codigo: 'DSI',
                  programa_nombre: 'Desarrollo de Sistemas de Información',
                  programa_vigente: true,
                },
              ],
            };
          }
          if (s.includes('FROM sigd_org.area h')) return { rows: [] };
          if (s.includes('FROM sigd_org.asignacion_personal ap')) {
            return {
              rows: [
                {
                  idAsignacion: '22222222-2222-4222-8222-222222222222',
                  idUsuario: '33333333-3333-4333-8333-333333333333',
                  nombreCompleto: 'Docente Único DSI',
                  cargoCodigo: 'DOCENTE_TIEMPO_COMPLETO',
                  cargoNombre: 'Docente',
                  vigenteDesde: '2026-03-01T00:00:00Z',
                  vigenteHasta: null,
                  documentoSustento: 'RD-001-2026',
                  finalizadoEn: null,
                  motivoFinalizacion: null,
                  esVigente: true,
                  esResponsable: false,
                },
              ],
            };
          }
          if (s.includes('FROM sigd_org.unidad_responsable ur')) return { rows: [] };
          if (s.includes('FROM sigd_org.programa_denominacion_historica')) {
            return { rows: [{ codigoHistorico: 'COMP', nombreHistorico: 'Computación e Informática' }] };
          }
          return { rows: [] };
        }),
      } as unknown as Pool;

      const ctrl = crearControladorOrganigrama(new OrganigramaService(pool));
      const app = express();
      app.use((req, _res, next) => {
        (req as any).usuarioId = ADMIN_ID;
        next();
      });
      app.get('/api/v1/admin/organigrama/areas/:id/detalle', ctrl.getDetalleUnidad);
      app.delete('/api/v1/admin/organigrama/areas/:id', ctrl.eliminarUnidad);
      app.use(errorMiddleware);

      const delRes = await request(app).delete(`/api/v1/admin/organigrama/areas/${AREA_DSI}`);
      expect(delRes.status).toBe(405);

      const detRes = await request(app).get(`/api/v1/admin/organigrama/areas/${AREA_DSI}/detalle`);
      expect(detRes.status).toBe(200);
      expect(detRes.body.data).toMatchObject({
        codigo: 'COORD_DSI',
        tipoUnidad: 'COORDINACION_PROGRAMA',
        composicionFlexible: 'UNIPERSONAL',
        sinResponsableDesignado: true,
        etiquetaResponsable: 'Área sin responsable designado',
        unidadSuperior: { codigo: 'UA' },
        programaRelacionado: { codigo: 'DSI' },
      });
      expect(detRes.body.data.personalAsignado).toHaveLength(1);
    });
  });

  describe('02C — Programas de Estudio vinculados a coordinación, responsable y personal', () => {
    it('impide vincular un área que ya pertenece a otro programa de estudios', async () => {
      const pool = {
        query: vi.fn(async (sql: string) => {
          const s = sql.replace(/\s+/g, ' ');
          if (s.includes('FROM sigd_auth.usuario_institucion')) return { rows: [{ institucion_id: INST_ID }] };
          if (s.includes('FROM sigd_org.programa_estudio')) return { rowCount: 1, rows: [{ '?column?': 1 }] };
          if (s.includes('FROM sigd_org.area')) {
            return {
              rows: [{ area_id: AREA_DSI, vigente: true, programa_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }],
            };
          }
          return { rows: [] };
        }),
      } as unknown as Pool;

      const svc = new ProgramasEstudioService(pool);
      await expect(svc.vincularCoordinacion(ADMIN_ID, PROG_DSI, AREA_DSI)).rejects.toMatchObject({
        status: 409,
        code: 'AREA_YA_VINCULADA_PROGRAMA',
      });
    });
  });

  describe('02D / 02H — Coherencia de vínculos múltiples y habilitación de casillero interno vs externo', () => {
    it('permite múltiples vínculos válidos y mantiene bloqueo de casillero para externos y vínculos no activos', () => {
      const ahora = new Date('2026-11-27T12:00:00Z');
      const mkVinculo = (tipoVinculo: 'ESTUDIANTE' | 'DOCENTE_CONTRATADO' | 'DIRECTIVO') => ({
        vinculoId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        idPersona: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        institucionId: INST_ID,
        tipoVinculo,
        estado: 'ACTIVO' as const,
        programaCodigo: null,
        codigoMatriculaOModular: null,
        fechaInicio: '2026-01-01T00:00:00Z',
        fechaFin: null,
        fechaCese: null,
        motivoCese: null,
        fuenteValidacion: 'DIRECCION_GENERAL' as const,
        documentoSustento: 'RD-001-2026',
        evidenciaVerificada: true,
        evidenciaReferencia: 'ACTA-01',
        evidenciaVerificadaPor: ADMIN_ID,
        evidenciaVerificadaEn: '2026-01-01T12:00:00Z',
        validadoPor: ADMIN_ID,
        validadoEn: '2026-01-02T00:00:00Z',
        observaciones: null,
        creadoEn: '2026-01-01T00:00:00Z',
      });

      // Vínculo ACTIVO con evidencia verificada y validación formal -> vigente
      expect(esVinculoVigenteEnFecha(mkVinculo('ESTUDIANTE'), ahora)).toBe(true);
      // Vínculo ACTIVO sin evidencia ni validación formal -> rechazado (fail-closed)
      expect(
        esVinculoVigenteEnFecha({ estado: 'ACTIVO', fechaInicio: '2026-01-01T00:00:00Z', fechaFin: null }, ahora),
      ).toBe(false);
      expect(
        esVinculoVigenteEnFecha({ ...mkVinculo('ESTUDIANTE'), estado: 'PENDIENTE_VALIDACION' }, ahora),
      ).toBe(false);
      expect(
        esVinculoVigenteEnFecha({ ...mkVinculo('ESTUDIANTE'), estado: 'SUSPENDIDO' }, ahora),
      ).toBe(false);
      expect(
        esVinculoVigenteEnFecha({ ...mkVinculo('ESTUDIANTE'), estado: 'CESADO' }, ahora),
      ).toBe(false);

      // Externo -> PORTAL_EXTERNO sin casillero
      expect(
        resolverPortalRecomendado({
          tipoMembresia: 'EXTERNO_PORTAL',
          rolesActivos: ['CIUDADANO'],
          vinculosActivos: [],
        }),
      ).toBe('PORTAL_EXTERNO');

      // Persona con múltiples vínculos (DOCENTE_CONTRATADO + ESTUDIANTE) -> PORTAL_PERSONAL (con casillero habilitado por vínculo interno)
      expect(
        resolverPortalRecomendado({
          tipoMembresia: 'INTERNO_VALIDADO',
          rolesActivos: ['CIUDADANO'],
          vinculosActivos: [mkVinculo('ESTUDIANTE'), mkVinculo('DOCENTE_CONTRATADO')],
        }),
      ).toBe('PORTAL_PERSONAL');

      // Directivo administrativo -> PORTAL_ADMINISTRATIVO (sin contexto PERSONAL para Director)
      expect(
        resolverPortalRecomendado({
          tipoMembresia: 'INTERNO_VALIDADO',
          rolesActivos: ['DIRECTOR'],
          vinculosActivos: [mkVinculo('DIRECTIVO')],
        }),
      ).toBe('PORTAL_ADMINISTRATIVO');
    });
  });
});
