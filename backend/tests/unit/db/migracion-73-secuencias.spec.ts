import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { validarEstructuraTransaccional } from '../../../src/db/migrate.js';
import { errorMiddleware } from '../../../src/middleware/error-middleware.js';

describe('Migración 73 · sincronización de secuencias asiento y recibo', () => {
  const ruta = path.resolve(
    process.cwd(),
    'migraciones/73_sigd_tra_sincronizar_seq_asiento_registro.sql',
  );

  it('cumple reglas DDL > 21 sin BEGIN/COMMIT de nivel superior ni auto-registro', () => {
    const sql = fs.readFileSync(ruta, 'utf8');
    expect(() => validarEstructuraTransaccional('73_sigd_tra_sincronizar_seq_asiento_registro.sql', sql)).not.toThrow();
    expect(sql).not.toMatch(/INSERT\s+INTO\s+public\.sigd_migraciones/i);
    expect(sql).toContain('sigd_tra.seq_asiento_numero_registro');
    expect(sql).toContain("pg_get_serial_sequence('sigd_tes.pago', 'numero_recibo')");
    expect(sql).toContain('trg_asiento_sync_seq');
    expect(sql).toContain('trg_pago_sync_seq_recibo');
  });

  it('errorMiddleware registra el constraint de DUPLICATE_KEY (23505) sin exponer PII', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pgError = Object.assign(new Error('duplicate key value'), {
      code: '23505',
      constraint: 'asiento_registro_numero_registro_key',
      detail: 'Key (numero_registro)=(10061) already exists.',
    });
    const req = { method: 'POST', originalUrl: '/api/v1/tramites/publico/radicar' } as never;
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const setHeader = vi.fn();
    const res = { setHeader, status, json } as never;

    errorMiddleware(pgError, req, res, vi.fn());

    expect(status).toHaveBeenCalledWith(409);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('constraint=asiento_registro_numero_registro_key'),
    );
    expect(errSpy.mock.calls[0]?.[0]).not.toContain('10061');
    errSpy.mockRestore();
  });
});
