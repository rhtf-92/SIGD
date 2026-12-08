import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { crearRouterVinculosInstitucionales } from '../../../../src/domains/identicore/vinculoInstitucional.router.js';
import { VinculoInstitucionalService } from '../../../../src/domains/identicore/vinculoInstitucional.service.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_ID = 'faf2cff4-4691-4990-bae2-564368394f15';
const PERSONA_ID = '3a5cabb2-52f3-47f2-9e09-582a5bb4b15c';
const OTRA_PERSONA_ID = '22222222-2222-4222-8222-222222222222';

function filaVinculoMock(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id_vinculo: 'v-0001-4000-8000-000000000001',
    id_persona: PERSONA_ID,
    id_tipo_vinculo: 2,
    codigo_tipo: 'ESTUDIANTE_ACTIVO',
    nombre_tipo: 'Estudiante Activo',
    categoria_actor: 'COMUNIDAD_ACADEMICA',
    estado: 'ACTIVO',
    verificado: false,
    verificado_en: null,
    fuente_verificacion: null,
    vigente_desde: new Date('2026-03-01T00:00:00Z'),
    vigente_hasta: null,
    motivo_finalizacion: null,
    motivo_anulacion: null,
    anulado_en: null,
    anulado_por: 'admin-interno-secreto',
    creado_en: new Date('2026-03-01T00:00:00Z'),
    actualizado_en: new Date('2026-03-01T00:00:00Z'),
    ...overrides,
  };
}

function mockPoolConFilas(filas: Array<Record<string, unknown>>) {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario')) {
        return { rows: [{ id_persona: PERSONA_ID }] };
      }
      if (sql.includes('FROM sigd_auth.vinculo_institucional')) {
        return { rows: filas };
      }
      if (sql.includes('FROM sigd_auth.sesion_usuario')) {
        return { rows: [] };
      }
      return { rows: [] };
    }),
  } as unknown as Pool;
}

describe('Fase 1.2 — Vínculos institucionales, verificación vs cuenta creada y protección PII', () => {
  it('distingue cuenta creada ciudadana sin vínculo (caso ciudadano_lab) sin inventar vínculos', async () => {
    const svc = new VinculoInstitucionalService(mockPoolConFilas([]));
    const resumen = await svc.obtenerContextoAutocompletadoPropio(USER_ID);

    expect(resumen.cuentaCreada).toBe(true);
    expect(resumen.tieneVinculoVigente).toBe(false);
    expect(resumen.tieneVinculoVerificado).toBe(false);
    expect(resumen.esEstudianteActivo).toBe(false);
    expect(resumen.esEgresado).toBe(false);
    expect(resumen.condicionAcademica).toBe('SIN_VINCULO_ACADEMICO');
    expect(resumen.estadoVinculacion).toBe('SOLO_CUENTA_CIUDADANA');
    expect(resumen.autocompletadoAcademicoAutorizado).toBe(false);
    expect(resumen.datosAutorizados).toBeNull();
  });

  it('identifica ESTUDIANTE_ACTIVO no verificado sin autorizar autocompletado institucional hasta verificación', async () => {
    const svc = new VinculoInstitucionalService(
      mockPoolConFilas([filaVinculoMock({ codigo_tipo: 'ESTUDIANTE_ACTIVO', verificado: false })]),
    );
    const resumen = await svc.obtenerContextoAutocompletadoPropio(USER_ID);

    expect(resumen.esEstudianteActivo).toBe(true);
    expect(resumen.esEgresado).toBe(false);
    expect(resumen.condicionAcademica).toBe('ESTUDIANTE_ACTIVO');
    expect(resumen.tieneVinculoVigente).toBe(true);
    expect(resumen.tieneVinculoVerificado).toBe(false);
    expect(resumen.estadoVinculacion).toBe('VINCULO_POR_VERIFICAR');
    expect(resumen.autocompletadoAcademicoAutorizado).toBe(false);
  });

  it('identifica EGRESADO verificado y habilita autocompletado académico autorizado con trazabilidad', async () => {
    const svc = new VinculoInstitucionalService(
      mockPoolConFilas([
        filaVinculoMock({
          codigo_tipo: 'EGRESADO',
          nombre_tipo: 'Egresado',
          verificado: true,
          verificado_en: new Date('2026-11-20T10:00:00Z'),
          fuente_verificacion: 'REGISTRO_ACADEMICO_SUIZA',
        }),
      ]),
    );
    const resumen = await svc.obtenerContextoAutocompletadoPropio(USER_ID);

    expect(resumen.esEgresado).toBe(true);
    expect(resumen.condicionAcademica).toBe('EGRESADO');
    expect(resumen.estadoVinculacion).toBe('VINCULO_VERIFICADO');
    expect(resumen.autocompletadoAcademicoAutorizado).toBe(true);
    expect(resumen.datosAutorizados).toMatchObject({
      tipoVinculo: 'EGRESADO',
      nombreVinculo: 'Egresado',
      fuenteVerificacion: 'REGISTRO_ACADEMICO_SUIZA',
    });
  });

  it('GET /identidad/mis-vinculos minimiza datos administrativos y protege /personas/:id/vinculos contra acceso ciudadano', async () => {
    const pool = mockPoolConFilas([filaVinculoMock({ anulado_por: 'admin-uuid-oculto' })]);
    const app = express();
    app.use('/api/v1', crearRouterVinculosInstitucionales(pool));
    app.use(errorMiddleware);

    const tokenCiudadano = firmarTokenAcceso({
      sub: USER_ID,
      roles: ['CIUDADANO'],
      ctx: 'PERSONAL',
    });

    const misRes = await request(app)
      .get('/api/v1/identidad/mis-vinculos')
      .set('Authorization', `Bearer ${tokenCiudadano}`);

    expect(misRes.status).toBe(200);
    expect(misRes.body.vinculos[0].anuladoPor).toBeNull();
    expect(misRes.body.resumenAcademico.estadoVinculacion).toBe('VINCULO_POR_VERIFICAR');

    const ajenoRes = await request(app)
      .get(`/api/v1/identidad/personas/${OTRA_PERSONA_ID}/vinculos`)
      .set('Authorization', `Bearer ${tokenCiudadano}`);
    expect(ajenoRes.status).toBe(403);
  });
});
