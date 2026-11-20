import { describe, expect, it } from 'vitest';
import { configuracionE2e, type EntornoE2e } from '../../helpers/e2e-isolation.helper.js';

// Validación estática del destino: nunca se instancia un cliente ni un contenedor.
const entorno: EntornoE2e = {
  connection: { host: '127.0.0.1', port: 32770, user: 'postgres', password: 'test-only',
    database: 'sigd_tmp_0123456789abcdef0123' },
  isolationToken: '11111111-1111-1111-1111-111111111111', serverPort: 5432,
};

describe('configuración de destinos E2E', () => {
  it.each(['sigd_prueba', 'sigd_produccion', 'sigd_tmp_x', 'otro"; DROP DATABASE postgres; --']) (
    'rechaza un nombre no generado por el arnés: %s', (database) => {
      expect(() => configuracionE2e(entorno, database)).toThrow(/endpoint temporal válido/);
    },
  );
  it('rechaza una plantilla persistente aunque la copia tenga nombre temporal', () => {
    expect(() => configuracionE2e({ ...entorno, connection: { ...entorno.connection, database: 'sigd_prueba' } },
      'sigd_tmp_abcdef0123456789abcdef')).toThrow(/endpoint temporal válido/);
  });
  it('rechaza un host externo y un puerto fuera de rango antes de conectar', () => {
    expect(() => configuracionE2e({ ...entorno, connection: { ...entorno.connection, host: 'db.externo' } }))
      .toThrow(/endpoint temporal válido/);
    expect(() => configuracionE2e({ ...entorno, connection: { ...entorno.connection, port: 65536 } }))
      .toThrow(/endpoint temporal válido/);
  });
});
