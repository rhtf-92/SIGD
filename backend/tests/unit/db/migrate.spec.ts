import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checksumMigracionCompatible, ejecutarMigraciones } from '../../../src/db/migrate.js';

describe('compatibilidad de checksum de migraciones', () => {
  it('acepta únicamente el checksum histórico conocido de sigd_auth', () => {
    expect(
      checksumMigracionCompatible(
        '02_sigd_auth.sql',
        '8e04a8582283f135f50903c1778613d63802ac1d678ebbb41e94d266b34a2dba',
        'e76e3da919c957ecf467bad5200d5af0ea34ed1a794527ff8b391f5c09fe507f',
      ),
    ).toBe(true);
  });

  it('reconoce los checksums historicos verificados del contenedor', () => {
    const migraciones = [
      [
        '03_sigd_org.sql',
        'affa2f349edcfe27d40c82344df551feff614d91d61632fe028910806540ccef',
        'ba9d9742b4b472267a9d4c47586c0d3666610d0edf94844e2ec42c8e98418cb4',
      ],
      [
        '04_sigd_doc.sql',
        '1501bb7699bb0ab42a35ea6d68fbb0d216222e352a441ad30489b8ceab502c6d',
        'e09c83363492829f197fcc3b198c782991155d7e09ae450ee7a5b02e8014180a',
      ],
      [
        '05_sigd_tra.sql',
        '7605846267dfda2b1b013051f57ff026d9132988bd4eb299c325ff175e186168',
        '11998ccb6be2f3244955d3d98ae2945620d55ed540e9b0c9c8150f4da0082e92',
      ],
      [
        '06_sigd_rut.sql',
        '19d2e81b4c32426099a1fb0b5f8435a6413a76c5997ac7a6cf0917a4457541e9',
        'df85aca4540925ba6a01d65d0bd891d032d9badde16ca05e9c84fdceaaa207e9',
      ],
      [
        '07_sigd_reportes.sql',
        '7e4ec190638599937a321f4c07ef0e466930eb3fd64165ea43431b5f686e06a3',
        '64d6e9e0f2e816bdee370571047de7f1b616346d3ce45009190095ae35618e98',
      ],
    ] as const;

    for (const [archivo, registrado, actual] of migraciones) {
      expect(checksumMigracionCompatible(archivo, registrado, actual)).toBe(true);
    }
  });

  it('reconoce el checksum histórico de la migración 14 y exige la correctiva 15', () => {
    expect(
      checksumMigracionCompatible(
        '14_sigd_reportes_mgd_compatible.sql',
        '12fa5697814cc2a498a727401bf023913d88d857da31f6097f3afd6fd6831f77',
        '178b2c8b537daa71905ae490fd30e1b09e746d0ab134f0b284a3cada7903f719',
      ),
    ).toBe(true);
    expect(
      checksumMigracionCompatible(
        '14_sigd_reportes_mgd_compatible.sql',
        'checksum-desconocido',
        '178b2c8b537daa71905ae490fd30e1b09e746d0ab134f0b284a3cada7903f719',
      ),
    ).toBe(false);
  });

  it('reconoce el checksum histórico corregido de las migraciones 02 y 07', () => {
    expect(
      checksumMigracionCompatible(
        '07_sigd_reportes.sql',
        '7e4ec190638599937a321f4c07ef0e466930eb3fd64165ea43431b5f686e06a3',
        '64d6e9e0f2e816bdee370571047de7f1b616346d3ce45009190095ae35618e98',
      ),
    ).toBe(true);
  });

  it('sigue rechazando cambios no reconocidos en migraciones aplicadas', () => {
    expect(
      checksumMigracionCompatible(
        '02_sigd_auth.sql',
        'checksum-desconocido',
        'd8a04fa7b2c2958f9a1bb2a1e150fc4abd4a33479d89069154410517284cee64',
      ),
    ).toBe(false);
    expect(
      checksumMigracionCompatible('03_sigd_org.sql', 'checksum-desconocido', 'actual'),
    ).toBe(false);
  });

  it('calcula los checksums canónicos de migraciones independientemente de los finales de línea', () => {
    const checksums: Record<string, string> = {
      '14_sigd_reportes_mgd_compatible.sql':
        '178b2c8b537daa71905ae490fd30e1b09e746d0ab134f0b284a3cada7903f719',
      '15_sigd_reportes_mgd_reaplicar.sql':
        'dcaa2b2fa9263982143f5c66e54aadd073b6bc4cc4276ad429909bb98d7687c9',
      '07a_sigd_reconciliar_cluster.sql':
        'e17a6d6f88a50731c406302c999dbaa6e208547abb5b77ad081358cf641b03ea',
    };

    for (const [archivo, esperado] of Object.entries(checksums)) {
      const contenido = fs
        .readFileSync(path.resolve('migraciones', archivo), 'utf8')
        .replace(/\r\n/g, '\n');
      expect(crypto.createHash('sha256').update(contenido).digest('hex')).toBe(esperado);
    }
  });

  it('cierra correctamente los bloques DO de las migraciones', () => {
    const bloques = [
      ['01_sigd_audit.sql', /\bEND;\s*\$\$;/],
      ['02_sigd_auth.sql', /\bEND;\s*\$migration\$;/],
      ['07_sigd_reportes.sql', /\bEND;\s*\$reconcilia\$;/],
      ['07a_sigd_reconciliar_cluster.sql', /\bEND;\s*\$validar_reportes\$;/],
    ] as const;

    for (const [archivo, cierre] of bloques) {
      const contenido = fs.readFileSync(path.resolve('migraciones', archivo), 'utf8');
      expect(contenido).toMatch(cierre);
    }
  });
});

describe('ejecutarMigraciones', () => {
  let directorioTemporal: string | null = null;

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (directorioTemporal) {
      fs.rmSync(directorioTemporal, { recursive: true, force: true });
      directorioTemporal = null;
    }
  });

  it('omite archivos vacíos y de solo comentarios antes de enviar SQL al cliente', async () => {
    directorioTemporal = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-migrations-'));
    fs.writeFileSync(path.join(directorioTemporal, '01_vacio.sql'), ' \r\n\t');
    fs.writeFileSync(
      path.join(directorioTemporal, '02_comentarios.sql'),
      '-- comentario de línea\n/* comentario /* anidado */ final */\n',
    );
    fs.writeFileSync(
      path.join(directorioTemporal, '03_ejecutable.sql'),
      "SELECT '/* no es comentario */ -- texto';\n",
    );
    vi.stubEnv('MIGRATIONS_DIR', directorioTemporal);

    const consulta = vi.fn(async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ adquirido: true }], rowCount: 1 };
      }
      if (sql.includes('SELECT checksum_sha256')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });
    const cliente = { query: consulta, release: vi.fn() };
    const pool = {
      connect: vi.fn().mockResolvedValue(cliente),
    } as unknown as Pool;

    const aplicadas = await ejecutarMigraciones(pool, { timeoutLockMs: 100 });

    expect(aplicadas).toEqual(['03_ejecutable.sql']);
    expect(consulta).toHaveBeenCalledWith("SELECT '/* no es comentario */ -- texto';\n");
    expect(consulta).not.toHaveBeenCalledWith(' \r\n\t');
    expect(consulta).not.toHaveBeenCalledWith(
      '-- comentario de línea\n/* comentario /* anidado */ final */\n',
    );
  });

  it('registra el archivo y el SQL cuando falla una consulta de migración', async () => {
    directorioTemporal = fs.mkdtempSync(path.join(os.tmpdir(), 'sigd-migrations-'));
    const archivo = '01_incompleta.sql';
    const sql = 'SELECT (';
    fs.writeFileSync(path.join(directorioTemporal, archivo), sql);
    vi.stubEnv('MIGRATIONS_DIR', directorioTemporal);

    const errorConsulta = new Error('syntax error at end of input');
    const consulta = vi.fn(async (consultaSql: string) => {
      if (consultaSql.includes('pg_try_advisory_lock')) {
        return { rows: [{ adquirido: true }], rowCount: 1 };
      }
      if (consultaSql.includes('SELECT checksum_sha256')) {
        return { rows: [], rowCount: 0 };
      }
      if (consultaSql === sql) throw errorConsulta;
      return { rows: [], rowCount: 0 };
    });
    const cliente = { query: consulta, release: vi.fn() };
    const pool = {
      connect: vi.fn().mockResolvedValue(cliente),
    } as unknown as Pool;
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(ejecutarMigraciones(pool, { timeoutLockMs: 100 })).rejects.toBe(errorConsulta);

    const registro = errorLog.mock.calls.find(([mensaje]) =>
      String(mensaje).includes('SQL enviado a PostgreSQL'),
    );
    expect(registro?.[0]).toContain(archivo);
    expect(registro?.[0]).toContain(sql);
  });
});
