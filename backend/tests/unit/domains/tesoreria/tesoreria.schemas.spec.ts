import { describe, expect, it } from 'vitest';
import {
  actualizarMedioPagoSchema,
  anularOrdenSchema,
  codigoMedioPagoSchema,
  configurarSubdireccionSchema,
  configurarTarifaSchema,
  listarOrdenesQuerySchema,
  rechazarPagoSchema,
  validarPagoSchema,
} from '../../../../src/domains/tesoreria/tesoreria.schemas.js';

describe('tesoreria.schemas', () => {
  it('normaliza codigo de medio de pago a mayusculas y rechaza invalidos', () => {
    expect(codigoMedioPagoSchema.parse('yape')).toBe('YAPE');
    expect(() => codigoMedioPagoSchema.parse('a')).toThrow();
    expect(() => codigoMedioPagoSchema.parse('YAPE-1')).toThrow();
  });

  it('exige al menos un campo al actualizar medio de pago, admite null y modo estricto', () => {
    expect(() => actualizarMedioPagoSchema.parse({})).toThrow();
    expect(() => actualizarMedioPagoSchema.parse({ activo: true, extra: 1 })).toThrow();
    expect(actualizarMedioPagoSchema.parse({ activo: true, numeroCuentaODestino: 'DESTINO-PRUEBA-01' })).toEqual({
      activo: true,
      numeroCuentaODestino: 'DESTINO-PRUEBA-01',
    });
    expect(
      actualizarMedioPagoSchema.parse({
        beneficiario: null,
        entidadFinanciera: '',
        numeroCuentaODestino: '   ',
        instrucciones: null,
      }),
    ).toEqual({
      beneficiario: null,
      entidadFinanciera: null,
      numeroCuentaODestino: null,
      instrucciones: null,
    });
  });

  it('rechaza tarifas negativas o marcadas gratuitas con monto mayor a cero', () => {
    expect(() => configurarTarifaSchema.parse({ monto: -1 })).toThrow();
    expect(() => configurarTarifaSchema.parse({ monto: 10, esGratuito: true })).toThrow();
    expect(configurarTarifaSchema.parse({ monto: 0, esGratuito: true })).toEqual({
      monto: 0,
      esGratuito: true,
    });
  });

  it('valida areaId uuid o null para configurar Subdireccion', () => {
    expect(configurarSubdireccionSchema.parse({ areaId: null })).toEqual({ areaId: null });
    expect(
      configurarSubdireccionSchema.parse({ areaId: 'f1e2d3c4-b5a6-4789-9012-345678900001' }),
    ).toEqual({ areaId: 'f1e2d3c4-b5a6-4789-9012-345678900001' });
    expect(() => configurarSubdireccionSchema.parse({ areaId: 'no-uuid' })).toThrow();
  });

  it('valida comprobante, rechazo, anulacion y filtros de listado', () => {
    expect(
      validarPagoSchema.parse({
        medioPagoCodigo: 'caja',
        numeroComprobante: 'REC-000123',
        montoPagado: 15,
      }),
    ).toMatchObject({
      medioPagoCodigo: 'CAJA',
      numeroComprobante: 'REC-000123',
      montoPagado: 15,
    });
    expect(() =>
      validarPagoSchema.parse({ medioPagoCodigo: 'CAJA', numeroComprobante: '12', montoPagado: 15 }),
    ).toThrow();
    expect(() => rechazarPagoSchema.parse({ motivo: 'abc' })).toThrow();
    expect(() => anularOrdenSchema.parse({ motivo: 'no' })).toThrow();
    expect(listarOrdenesQuerySchema.parse({})).toEqual({ pagina: 1, limite: 20 });
  });
});
