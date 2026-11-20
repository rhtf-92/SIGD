import { describe, expect, it } from 'vitest';

import {
  DESACTIVADOS_POR_DEFECTO,
  MODULOS_DESACTIVADOS,
  moduloEstaActivo,
} from '../../../src/config/modulosActivos.js';

describe('Interruptor de módulos desactivables (backend)', () => {
  it('desactiva por defecto los cuatro módulos solicitados', () => {
    expect(DESACTIVADOS_POR_DEFECTO).toEqual([
      'flujo-validez',
      'workflow',
      'proyecto-resolucion',
      'reportes-tableros',
    ]);
    for (const modulo of DESACTIVADOS_POR_DEFECTO) {
      expect(MODULOS_DESACTIVADOS.has(modulo)).toBe(true);
      expect(moduloEstaActivo(modulo)).toBe(false);
    }
  });
});
