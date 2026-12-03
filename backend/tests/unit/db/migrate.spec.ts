import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checksumMigracionCompatible } from '../../../src/db/migrate.js';

describe('compatibilidad de checksum de migraciones', () => {
  it('acepta únicamente el checksum histórico conocido de sigd_auth', () => {
    expect(
      checksumMigracionCompatible(
        '02_sigd_auth.sql',
        '8e04a8582283f135f50903c1778613d63802ac1d678ebbb41e94d266b34a2dba',
        '19fe7d5e69fc5d0a71ec0c12973f97fe776a274fc19d4b71b1faf14eef9c18a8',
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
        '70a66f6b16c65a1e6406458b1c6db3a9aab154caa3a7c4c146445a60fcd27009',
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
        'd24569d3d440ed00c4d8f66da34b2faec188b5161fb74f56a43faf15b09cc174',
    };

    for (const [archivo, esperado] of Object.entries(checksums)) {
      const contenido = fs
        .readFileSync(path.resolve('migraciones', archivo), 'utf8')
        .replace(/\r\n/g, '\n');
      expect(crypto.createHash('sha256').update(contenido).digest('hex')).toBe(esperado);
    }
  });
});
