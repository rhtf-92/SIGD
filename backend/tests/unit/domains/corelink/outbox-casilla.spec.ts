import type { Pool, PoolClient } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearDespachadorPorDefecto } from '../../../../src/audit/despachador-notificaciones.js';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';

const usuario = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const evento = {
  id_evento: '33333333-3333-4333-8333-333333333333',
  correlation_id: null,
  agregado: 'Casilla',
  tipo_evento: 'casilla_notificacion',
  payload: { correo_destinatario: 'titular@example.test', usuario_id: 'ignorar' },
  intentos: 0,
};

function preparar(opciones: { existente?: boolean; fallaMarca?: boolean; fallaCommit?: boolean } = {}) {
  const pasos: string[] = [];
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('FOR UPDATE SKIP LOCKED')) return { rows: [evento] };
    if (sql.includes('SELECT 1 FROM sigd_auth.notificacion_casilla')) {
      return { rows: opciones.existente ? [{}] : [] };
    }
    if (sql.includes('FROM sigd_auth.cuenta_usuario')) return { rows: [{ id_usuario: usuario, correo: 'titular@example.test' }] };
    if (sql.includes('INSERT INTO sigd_auth.notificacion_casilla')) {
      pasos.push('depósito');
      return { rows: [{ id, usuario_id: usuario }] };
    }
    if (sql.includes("SET estado = 'PROCESADO'")) {
      pasos.push('marca');
      if (opciones.fallaMarca) throw new Error('Falla SQL al actualizar');
      return { rowCount: 1 };
    }
    if (sql.includes("estado = 'FALLIDO'")) pasos.push('intento');
    if (sql === 'COMMIT' && opciones.fallaCommit) throw new Error('Falla de COMMIT');
    pasos.push(sql);
    return { command: sql };
  });
  const cliente = { query, release: vi.fn(() => pasos.push('liberado')) } as unknown as PoolClient;
  const pool = { connect: vi.fn(async () => cliente) } as unknown as Pool;
  const bus = new BusSse();
  const emitir = vi.spyOn(bus, 'emitirEvento').mockImplementation(() => { pasos.push('SSE'); });
  const worker = new OutboxWorker(pool, crearDespachadorPorDefecto(bus), { maxIntentos: 1 });
  return { worker, pasos, emitir };
}

afterEach(() => vi.restoreAllMocks());

describe('límite de transacción del depósito de Casilla', () => {
  it('confirma el depósito antes de emitir el aviso al propietario resuelto', async () => {
    const { worker, pasos, emitir } = preparar();
    await expect(worker.ciclo()).resolves.toBe(1);
    expect(pasos.slice(-6)).toEqual([
      'depósito', 'marca', 'RELEASE SAVEPOINT entrega_outbox', 'COMMIT', 'liberado', 'SSE',
    ]);
    expect(emitir).toHaveBeenCalledExactlyOnceWith('casilla_notificacion', {
      id, usuario_id: usuario, idEvento: evento.id_evento, correlationId: null, tipoEvento: evento.tipo_evento,
    });
  });

  it('revierte el depósito y registra el intento si falla la marca de procesado', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { worker, pasos, emitir } = preparar({ fallaMarca: true });
    await expect(worker.ciclo()).resolves.toBe(0);
    expect(pasos).toContain('depósito');
    expect(pasos).toContain('marca');
    expect(pasos).toContain('ROLLBACK TO SAVEPOINT entrega_outbox');
    expect(pasos.indexOf('intento')).toBeGreaterThan(pasos.indexOf('ROLLBACK TO SAVEPOINT entrega_outbox'));
    expect(pasos).toContain('COMMIT');
    expect(emitir).not.toHaveBeenCalled();
  });

  it('nunca publica cuando falla el COMMIT', async () => {
    const { worker, pasos, emitir } = preparar({ fallaCommit: true });
    await expect(worker.ciclo()).rejects.toThrow('Falla de COMMIT');
    expect(pasos.slice(-2)).toEqual(['ROLLBACK', 'liberado']);
    expect(emitir).not.toHaveBeenCalled();
  });

  it('confirma reentregas sin volver a insertar ni anunciar un depósito existente', async () => {
    const { worker, pasos, emitir } = preparar({ existente: true });
    await expect(worker.ciclo()).resolves.toBe(1);
    expect(pasos).not.toContain('depósito');
    expect(pasos).toContain('COMMIT');
    expect(emitir).not.toHaveBeenCalled();
  });
});
