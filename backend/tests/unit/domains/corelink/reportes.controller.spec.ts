import request from 'supertest';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearControladorReportes } from '../../../../src/domains/corelink/reportes.controller.js';
import { ForbiddenError, UnauthorizedError } from '../../../../src/shared/domain/errors/index.js';

function crearFakePool(): Pool {
  return {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
  } as unknown as Pool;
}

describe('Controlador de reportes: resumen', () => {
  it('propaga errores de lectura en vez de presentarlos como KPIs en cero', async () => {
    const res = { json: vi.fn().mockReturnThis() };
    const req = {
      query: {
        periodoDesde: '2026-01',
        periodoHasta: '2026-12',
        unidadOrganicaId: 'unidad-1',
      },
    };
    const actorProvider = {
      obtenerActor: vi.fn(async () => ({
        id: 'director',
        roles: ['DIRECTOR'],
        unidadOrganicaId: null,
        puedeVerExpediente: () => true,
      })),
    };
    const servicio = {
      resumen: vi.fn(async () => {
        throw new Error('fallo de base de datos');
      }),
    };
    const controlador = crearControladorReportes(
      actorProvider as never,
      servicio as never,
      {} as never,
    );

    await expect((async () => {
      await controlador.resumen(req as never, res as never, (() => {}) as never);
    })()).rejects.toThrow('fallo de base de datos');

    expect(res.json).not.toHaveBeenCalled();
  });
});

describe('Controlador de reportes: autorización RBAC de analítica ejecutiva', () => {
  const errorSpy = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  it.each(['DIRECTOR', 'SUPER_ADMIN', 'ADMINISTRADOR'])(
    'permite consultar /api/v1/reportes/dashboard/resumen con rol %s en el JWT',
    async (rol) => {
      const spy = errorSpy();
      const app = construirApp(crearFakePool());
      const token = firmarTokenAcceso({
        sub: '00000000-0000-0000-0000-000000000001',
        roles: [rol],
        expiraSegundos: 300,
      });

      const res = await request(app)
        .get('/api/v1/reportes/dashboard/resumen?periodoDesde=2026-01&periodoHasta=2026-12')
        .set('Authorization', `Bearer ${token}`);

      spy.mockRestore();
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('vtep');
      expect(res.body).toHaveProperty('contadores');
    },
  );

  it.each(['DOCENTE', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'ESTUDIANTE', 'CIUDADANO'])(
    'rechaza con 403 Forbidden en /api/v1/reportes/dashboard/resumen para rol %s',
    async (rol) => {
      const app = construirApp(crearFakePool());
      const token = firmarTokenAcceso({
        sub: '00000000-0000-0000-0000-000000000002',
        roles: [rol],
        expiraSegundos: 300,
      });

      const res = await request(app)
        .get('/api/v1/reportes/dashboard/resumen')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    },
  );

  it('rechaza con 401 Unauthorized cuando no se envía token', async () => {
    const app = construirApp(crearFakePool());

    const res = await request(app).get('/api/v1/reportes/dashboard/resumen');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('permite refrescar vistas materializadas para ADMINISTRADOR y SUPER_ADMIN, y bloquea a DIRECTOR', async () => {
    const crearControladorConRoles = (roles: string[] | null) => {
      const actorProvider = {
        obtenerActor: vi.fn(async () =>
          roles === null
            ? null
            : {
                id: 'usr-1',
                roles,
                unidadOrganicaId: null,
                puedeVerExpediente: () => true,
              },
        ),
      };
      const servicio = {
        refrescar: vi.fn(async () => ({
          vistas: ['mv_kpis_mgd_mensual'],
          duracionMs: 5,
          refrescoYaEnCurso: false,
        })),
      };
      return crearControladorReportes(actorProvider as never, servicio as never, {} as never);
    };

    const resAdmin = { json: vi.fn().mockReturnThis() };
    await crearControladorConRoles(['ADMINISTRADOR']).refrescar({} as never, resAdmin as never, (() => {}) as never);
    expect(resAdmin.json).toHaveBeenCalledWith({
      vistas: ['mv_kpis_mgd_mensual'],
      duracionMs: 5,
      refrescoYaEnCurso: false,
    });

    const resSuperAdmin = { json: vi.fn().mockReturnThis() };
    await crearControladorConRoles(['SUPER_ADMIN']).refrescar({} as never, resSuperAdmin as never, (() => {}) as never);
    expect(resSuperAdmin.json).toHaveBeenCalledTimes(1);

    await expect(
      crearControladorConRoles(['DIRECTOR']).refrescar({} as never, { json: vi.fn() } as never, (() => {}) as never),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      crearControladorConRoles(null).refrescar({} as never, { json: vi.fn() } as never, (() => {}) as never),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
