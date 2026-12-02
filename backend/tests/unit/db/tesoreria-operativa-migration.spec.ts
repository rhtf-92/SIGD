import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../../migraciones/29_sigd_tesoreria_operacion.sql', import.meta.url), 'utf8');

describe('migración del área operativa de Tesorería', () => {
  it('habilita supervisión de lectura para Administración y Dirección sin validar pagos', () => {
    expect(sql).toContain("r.codigo = 'DIRECTOR'");
    expect(sql).toContain("r.codigo = 'ADMINISTRADOR'");
    expect(sql).toContain("p.codigo = 'tesoreria:leer'");
    expect(sql).not.toContain("r.codigo = 'DIRECTOR'\n   AND p.codigo IN ('tesoreria:registrar', 'tesoreria:validar')");
  });

  it('limita al rol Tesorería a lectura y operación financiera', () => {
    expect(sql).toContain("r.codigo = 'TESORERO'");
    expect(sql).toContain("p.codigo NOT IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')");
  });

  it('exige una referencia oficial en nuevas verificaciones y conserva pagos previos', () => {
    expect(sql).toContain('registro_oficial_referencia VARCHAR(160) NULL');
    expect(sql).toContain("estado_nuevo <> 'VERIFICADO'");
    expect(sql).toContain(') NOT VALID');
    expect(sql).not.toMatch(/UPDATE\s+sigd_tesoreria\.pago\b/i);
  });
});
