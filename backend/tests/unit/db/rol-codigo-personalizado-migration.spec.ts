import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../../migraciones/30_sigd_rol_codigo_personalizado.sql', import.meta.url), 'utf8');

describe('migración de código seguro para roles personalizados', () => {
  it('permite códigos institucionales mayúsculos sin cambiar datos ni permisos', () => {
    expect(sql).toContain('ALTER TABLE sigd_org.rol_sistema DROP CONSTRAINT IF EXISTS chk_rol_codigo');
    expect(sql).toMatch(/CHECK\s*\(codigo\s*~\s*'\^\[A-Z\]\[A-Z0-9_\]\{1,29\}\$'\)/);
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/i);
    expect(sql).not.toMatch(/\bGRANT\b|\bREVOKE\b/i);
  });
});
