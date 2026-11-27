import { describe, it, expect } from 'vitest';
import { LimitadorIntentos } from '../../src/middleware/limitador-intentos.js';

describe('LimitadorIntentos', () => {
  it('bloquea tras el máximo de fallos y se libera con el tiempo', () => {
    const l = new LimitadorIntentos(3, 60_000, 30_000);
    const t0 = 1_000_000;
    l.registrarFallo('k', t0);
    l.registrarFallo('k', t0);
    expect(l.segundosRestantes('k', t0)).toBe(0);
    l.registrarFallo('k', t0);
    expect(l.segundosRestantes('k', t0)).toBe(30);
    expect(l.segundosRestantes('k', t0 + 31_000)).toBe(0);
  });

  it('reiniciar limpia el contador', () => {
    const l = new LimitadorIntentos(2, 60_000, 30_000);
    l.registrarFallo('k');
    l.reiniciar('k');
    l.registrarFallo('k');
    expect(l.segundosRestantes('k')).toBe(0);
  });
});