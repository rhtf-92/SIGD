import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { obtenerAgente, limpiarAmbiente, cerrarAmbiente } from '../helpers/app.helper.js';
import { obtenerPool } from '../helpers/database.helper.js';
import { payloadRadicacionValido } from '../helpers/payloads.helper.js';

describe('E2E-01 · Radicación exitosa en Mesa de Partes', () => {
  beforeEach(async () => {
    await limpiarAmbiente();
  });

  afterEach(async () => {
    await cerrarAmbiente();
  });

  it('persiste el expediente y asigna correlation_id', async () => {
    const payload = await payloadRadicacionValido();
    const respuesta = await obtenerAgente().post('/api/expedientes').send(payload);

    expect(respuesta.status).toBe(201);
    expect(respuesta.body.expediente_id).toBeDefined();
    expect(respuesta.body.correlation_id).toBeTruthy();
    expect(respuesta.headers['x-correlation-id']).toBeDefined();

    const persistido = await obtenerPool().query(
      'SELECT expediente_id FROM sigd_tra.expediente WHERE numero = $1',
      [payload.numero],
    );
    expect(persistido.rowCount).toBe(1);
    expect(persistido.rows[0].expediente_id).toBe(respuesta.body.expediente_id);
  });
});
