import { describe, expect, it, vi } from 'vitest';

import { crearControladorReportes } from '../../../../src/domains/corelink/reportes.controller.js';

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
