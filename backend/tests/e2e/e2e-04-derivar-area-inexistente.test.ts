import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { obtenerAgente, limpiarAmbiente, cerrarAmbiente } from '../helpers/app.helper.js';
import { obtenerPool } from '../helpers/database.helper.js';
import { payloadRadicacionValido, sembrarDatosBase } from '../helpers/payloads.helper.js';
import { authHeader } from '../helpers/tokens.js';

describe('E2E-04 · Derivación a área inexistente', () => {
  beforeAll(async () => {
    await limpiarAmbiente();
    await sembrarDatosBase();
  });

  afterAll(async () => {
    await cerrarAmbiente();
  });

  it('no deriva y responde 400/404 cuando el área destino no existe', async () => {
    const radicado = await obtenerAgente()
      .post('/api/expedientes')
      .set(authHeader('ADMINISTRADOR'))
      .send(payloadRadicacionValido());
    expect(radicado.status).toBe(201);

    const areaInexistente = randomUUID();
    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .set(authHeader('ADMINISTRADOR'))
      .send({ expediente_id: radicado.body.expediente_id, area_destino_id: areaInexistente });

    expect([400, 404]).toContain(respuesta.status);
    expect(respuesta.body.code).toBeDefined();

    const movimientos = await obtenerPool().query(
      'SELECT id_movimiento FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1',
      [radicado.body.expediente_id],
    );
    expect(movimientos.rowCount).toBe(0);
  });

  it('responde 401 al derivar sin token', async () => {
    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .send({ expediente_id: randomUUID(), area_destino_id: randomUUID() });
    expect(respuesta.status).toBe(401);
  });
});