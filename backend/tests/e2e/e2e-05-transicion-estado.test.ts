import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { obtenerAgente, limpiarAmbiente, cerrarAmbiente } from '../helpers/app.helper.js';
import { obtenerPool } from '../helpers/database.helper.js';
import { payloadRadicacionValido, sembrarDatosBase } from '../helpers/payloads.helper.js';
import { authHeader } from '../helpers/tokens.js';

const OPERADOR = '00000000-0000-4000-8000-000000000001';

/** Lleva el expediente REGISTRADO → RECEPCIONADO → EN_CALIFICACION con transiciones legales de la FSM. */
async function llevarAEnCalificacion(expedienteId: string): Promise<void> {
  const pool = obtenerPool();
  const sql = `INSERT INTO sigd_rut.movimiento_tramite
                 (expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id)
               VALUES ($1, $2, $3, $4, $5)`;
  await pool.query(sql, [expedienteId, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', OPERADOR]);
  await pool.query(sql, [
    expedienteId,
    'RECEPCIONADO',
    'INICIAR_CALIFICACION',
    'EN_CALIFICACION',
    OPERADOR,
  ]);
}

describe('E2E-05 · Transición Mesa de Partes → Jefatura', () => {
  beforeAll(async () => {
    await limpiarAmbiente();
    await sembrarDatosBase();
  });

  afterAll(async () => {
    await cerrarAmbiente();
  });

  it('deriva a un área vigente y registra el movimiento (200 OK)', async () => {
    const pool = obtenerPool();
    const area = await pool.query(
      'INSERT INTO sigd_org.area (codigo, nombre, vigente) VALUES ($1, $2, true) RETURNING area_id',
      ['JEFATURA', 'Jefatura'],
    );
    const areaId = area.rows[0].area_id;

    const radicado = await obtenerAgente()
      .post('/api/expedientes')
      .set(authHeader('ADMINISTRADOR'))
      .send(payloadRadicacionValido());
    expect(radicado.status).toBe(201);
    await llevarAEnCalificacion(radicado.body.expediente_id);

    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .set(authHeader('ADMINISTRADOR'))
      .send({ expediente_id: radicado.body.expediente_id, area_destino_id: areaId });

    expect(respuesta.status).toBe(200);
    expect(respuesta.body.ok).toBe(true);

    const movimiento = await pool.query(
      `SELECT id_movimiento FROM sigd_rut.movimiento_tramite
        WHERE expediente_id = $1 AND evento = 'DERIVACION' AND datos->>'areaId' = $2`,
      [radicado.body.expediente_id, areaId],
    );
    expect(movimiento.rowCount).toBe(1);

    const estado = await pool.query(
      'SELECT estado_nuevo FROM sigd_rut.estado_actual_expediente WHERE expediente_id = $1',
      [radicado.body.expediente_id],
    );
    expect(estado.rows[0].estado_nuevo).toBe('DERIVADO');

    const auditado = await pool.query(
      'SELECT id_auditoria FROM sigd_audit.bitacora_auditoria WHERE esquema = $1 AND tabla = $2',
      ['sigd_rut', 'movimiento_tramite'],
    );
    expect(auditado.rowCount).toBe(1);
  });

  it('responde 409 si el expediente aún no puede derivarse (REGISTRADO)', async () => {
    const pool = obtenerPool();
    const area = await pool.query(
      'INSERT INTO sigd_org.area (codigo, nombre, vigente) VALUES ($1, $2, true) RETURNING area_id',
      ['LEGAL', 'Asesoría Legal'],
    );

    const radicado = await obtenerAgente()
      .post('/api/expedientes')
      .set(authHeader('ADMINISTRADOR'))
      .send(payloadRadicacionValido());
    expect(radicado.status).toBe(201);

    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .set(authHeader('ADMINISTRADOR'))
      .send({
        expediente_id: radicado.body.expediente_id,
        area_destino_id: area.rows[0].area_id,
      });

    expect(respuesta.status).toBe(409);
  });

  it('rechaza derivación a área no vigente', async () => {
    const pool = obtenerPool();
    const area = await pool.query(
      'INSERT INTO sigd_org.area (codigo, nombre, vigente) VALUES ($1, $2, false) RETURNING area_id',
      ['AREA_INACTIVA', 'Área inactiva'],
    );

    const radicado = await obtenerAgente()
      .post('/api/expedientes')
      .set(authHeader('ADMINISTRADOR'))
      .send(payloadRadicacionValido());
    expect(radicado.status).toBe(201);

    const respuesta = await obtenerAgente()
      .post('/api/expedientes/derivar')
      .set(authHeader('ADMINISTRADOR'))
      .send({ expediente_id: radicado.body.expediente_id, area_destino_id: area.rows[0].area_id });

    expect([400, 404]).toContain(respuesta.status);
  });

  it('responde 401 al radicar sin token', async () => {
    const respuesta = await obtenerAgente()
      .post('/api/expedientes')
      .send(payloadRadicacionValido());
    expect(respuesta.status).toBe(401);
  });
});