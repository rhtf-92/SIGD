import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { debeEjecutarMigracionesEnArranque } from '../../../src/db/migrate.js';

describe('Protección de arranque DDL: MIGRATE_ON_BOOT', () => {
  it('deshabilita las migraciones en arranque por defecto si MIGRATE_ON_BOOT no está definida', () => {
    expect(debeEjecutarMigracionesEnArranque({})).toBe(false);
    expect(debeEjecutarMigracionesEnArranque({ MIGRATE_ON_BOOT: '' })).toBe(false);
    expect(debeEjecutarMigracionesEnArranque({ MIGRATE_ON_BOOT: 'false' })).toBe(false);
    expect(debeEjecutarMigracionesEnArranque({ MIGRATE_ON_BOOT: '1' })).toBe(false);
  });

  it('solo habilita migraciones en arranque cuando MIGRATE_ON_BOOT es exactamente "true"', () => {
    expect(debeEjecutarMigracionesEnArranque({ MIGRATE_ON_BOOT: 'true' })).toBe(true);
    expect(debeEjecutarMigracionesEnArranque({ MIGRATE_ON_BOOT: ' TRUE ' })).toBe(true);
  });

  it('server.ts utiliza la guarda segura y no la condición permisiva !== "false"', () => {
    const serverSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../src/server.ts'),
      'utf8',
    );
    expect(serverSrc).toContain('debeEjecutarMigracionesEnArranque(process.env)');
    expect(serverSrc).not.toContain("MIGRATE_ON_BOOT !== 'false'");
  });

  it('el runner ordinario excluye estrictamente scripts *_rollback.sql del manifiesto y directorio', () => {
    const migrateSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../src/db/migrate.ts'),
      'utf8',
    );
    expect(migrateSrc).toContain("!archivo.toLowerCase().includes('rollback')");
    const rollbacksEnRaiz = fs
      .readdirSync(path.resolve(import.meta.dirname, '../../../migraciones'))
      .filter((f) => f.toLowerCase().includes('rbac02') && f.toLowerCase().includes('rollback'));
    expect(rollbacksEnRaiz).toEqual([]);
  });
});
