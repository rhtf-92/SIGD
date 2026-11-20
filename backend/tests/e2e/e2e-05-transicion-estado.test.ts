import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { crearAreaPrueba } from '../helpers/fixtures.helper.js';
import { obtenerAgente, limpiarAmbiente, cerrarAmbiente } from '../helpers/app.helper.js';
import { obtenerPool } from '../helpers/database.helper.js';
import { payloadRadicacionValido } from '../helpers/payloads.helper.js';
import { crearCuentaPrueba } from '../helpers/fixtures.helper.js';
import { registrarActuacion } from '../../src/domains/rutadoc/derivaciones.service.js';
import { crearContexto, runWithContext } from '../../src/shared/request-context/request-context.js';

describe('E2E-05 · Transición Mesa de Partes → Jefatura', () => {
  beforeEach(async () => {
    await limpiarAmbiente();
  });

  afterEach(async () => {
    await cerrarAmbiente();
  });

  it('deriva a un área vigente y registra el movimiento (200 OK)', async () => {
    const pool = obtenerPool();
    const areaId = await crearAreaPrueba('Jefatura');
    const operador = await crearCuentaPrueba(pool, undefined, 'MESA_PARTES');

    const radicado = await obtenerAgente().post('/api/expedientes')
      .set('x-usuario-id', operador.usuarioId)
      .send(await payloadRadicacionValido());
    expect(radicado.status).toBe(201);

    // La derivación solo es legal desde EN_CALIFICACION. Avanzamos por las
    // transiciones oficiales dentro de una transacción y con el actor real.
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await runWithContext(crearContexto({
        usuario_id: operador.usuarioId,
        unidad_organica_id: operador.areaId,
      }), async () => {
        await registrarActuacion(cliente, radicado.body.expediente_id, 'RECEPCION', {}, 'ExpedienteRadicado');
        await registrarActuacion(cliente, radicado.body.expediente_id, 'INICIAR_CALIFICACION', {}, 'CalificacionIniciada');
      });
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }

    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .set('x-usuario-id', operador.usuarioId)
      .send({ expediente_id: radicado.body.expediente_id, area_destino_id: areaId });

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.ok).toBe(true);

    const movimiento = await pool.query(
      "SELECT id_movimiento, estado_anterior, estado_nuevo, usuario_operador_id FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1 AND datos->>'areaId' = $2 AND evento = 'DERIVACION'",
      [radicado.body.expediente_id, areaId],
    );
    expect(movimiento.rowCount).toBe(1);
    expect(movimiento.rows[0]).toMatchObject({
      estado_anterior: 'EN_CALIFICACION',
      estado_nuevo: 'DERIVADO',
      usuario_operador_id: operador.usuarioId,
    });

    const auditado = await pool.query(
      `SELECT id_auditoria FROM sigd_audit.bitacora_auditoria
        WHERE esquema = $1 AND tabla = $2 AND usuario_id = $3
          AND datos_despues->>'id_movimiento' = $4`,
      ['sigd_rut', 'movimiento_tramite', operador.usuarioId, movimiento.rows[0].id_movimiento],
    );
    expect(auditado.rowCount).toBe(1);

    const outbox = await pool.query(
      "SELECT id_evento FROM sigd_audit.evento_outbox WHERE tipo_evento = 'ExpedienteDerivado' AND payload->'identidad'->>'movimiento_id' = $1",
      [movimiento.rows[0].id_movimiento],
    );
    expect(outbox.rowCount).toBe(1);
  });

  it('rechaza derivación a área no vigente', async () => {
    const pool = obtenerPool();
    const areaId = await crearAreaPrueba('Área inactiva', false);
    const operador = await crearCuentaPrueba(pool, undefined, 'MESA_PARTES');

    const radicado = await obtenerAgente().post('/api/expedientes')
      .set('x-usuario-id', operador.usuarioId)
      .send(await payloadRadicacionValido());
    expect(radicado.status).toBe(201);

    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .set('x-usuario-id', operador.usuarioId)
      .send({ expediente_id: radicado.body.expediente_id, area_destino_id: areaId });

    expect([400, 404]).toContain(respuesta.status);
  });
});
