import { describe, it, expect } from 'vitest';
import {
  CODIGOS_COMERCIALES_PILOTO,
  resolverReglasProcedimientoTupa,
  validarDatosEspecificosSolicitudDinamica,
} from '../../../../src/domains/tramicore/tupa.catalogo-reglas.js';
import { AtencionComercialService } from '../../../../src/domains/tramicore/atencionComercial.service.js';

describe('Bloque 3 — Reglas Comerciales Ventas (p2-fila-09..p3-fila-07) y stock previo', () => {
  it('habilita p2-fila-09..p3-fila-07 como SOLICITUD_COMERCIAL diferenciando Forestal y Agropecuaria', () => {
    expect(CODIGOS_COMERCIALES_PILOTO.has('p3-fila-01')).toBe(true);
    expect(CODIGOS_COMERCIALES_PILOTO.has('p2-fila-09')).toBe(true);
    expect(CODIGOS_COMERCIALES_PILOTO.has('p2-fila-10')).toBe(true);
    expect(CODIGOS_COMERCIALES_PILOTO.has('p3-fila-07')).toBe(true);
    expect(CODIGOS_COMERCIALES_PILOTO.size).toBe(9);

    const pichones = resolverReglasProcedimientoTupa({
      codigoRef: 'p3-fila-01',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 30,
      plazoDias: 30,
    });
    expect(pichones.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(pichones.habilitadoDigital).toBe(true);
    expect(pichones.permiteSolicitudSinCuenta).toBe(true);

    const mangos = resolverReglasProcedimientoTupa({
      codigoRef: 'p2-fila-09',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 15,
      plazoDias: 30,
    });
    expect(mangos.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(mangos.habilitadoDigital).toBe(true);
    expect(mangos.canalAtencion).toContain('COORD_MFOR');

    const patosBb = resolverReglasProcedimientoTupa({
      codigoRef: 'p2-fila-10',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 15,
      plazoDias: 30,
    });
    expect(patosBb.modalidadAtencion).toBe('SOLICITUD_COMERCIAL');
    expect(patosBb.habilitadoDigital).toBe(true);
    expect(patosBb.canalAtencion).toContain('COORD_PAGR');

    const otroBien = resolverReglasProcedimientoTupa({
      codigoRef: 'p3-fila-99-no-habilitado',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 10,
      plazoDias: 30,
    });
    expect(otroBien.modalidadAtencion).toBe('PRESENCIAL_DIRECTO');
    expect(otroBien.habilitadoDigital).toBe(false);
  });

  it('valida cantidad positiva en VENTA_BIEN y rechaza cantidades <= 0', () => {
    expect(() =>
      validarDatosEspecificosSolicitudDinamica({
        codigoTupa: 'p3-fila-01',
        tipoFormulario: 'VENTA_BIEN',
        datos: { cantidad: 2, varianteCodigo: 'MACHOS' },
      }),
    ).not.toThrow();

    expect(() =>
      validarDatosEspecificosSolicitudDinamica({
        codigoTupa: 'p2-fila-09',
        tipoFormulario: 'VENTA_BIEN',
        datos: { cantidad: 0 },
      }),
    ).toThrow();
  });

  it('bloquea aprobacion sintetica de papeleta cuando SIGD_LAB_MODE no es true', async () => {
    const prev = process.env.SIGD_LAB_MODE;
    process.env.SIGD_LAB_MODE = 'false';
    try {
      const svc = new AtencionComercialService({} as any);
      let captured: any = null;
      try {
        await svc.aprobarPapeletaSinteticaLab({
          actor: {
            usuarioId: '00000000-0000-0000-0000-000000000001',
            personaId: '00000000-0000-0000-0000-000000000002',
            areaId: '00000000-0000-0000-0000-000000000003',
            areaCodigo: 'COORD_PAGR',
            areaNombre: 'Agropecuaria',
            contexto: 'INSTITUCIONAL',
          },
          codigoOId: 'SOL-2026-000001',
        });
      } catch (err) {
        captured = err;
      }
      expect(captured).toBeTruthy();
      expect(captured.status).toBe(403);
      expect(String(captured.detail ?? captured.message)).toMatch(/PROHIBIDO_FUERA_LAB/);
    } finally {
      if (prev === undefined) delete process.env.SIGD_LAB_MODE;
      else process.env.SIGD_LAB_MODE = prev;
    }
  });
});
