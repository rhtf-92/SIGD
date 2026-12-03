import type { Pool } from 'pg';
import { BusSse } from '../modules/corelink/sseStream.service.js';
import { crearDespachadorPorDefecto } from './despachador-notificaciones.js';
import { OutboxWorker } from './outbox-worker.js';

/**
 * Procesa de inmediato un lote pendiente del outbox tras confirmar una transacción HTTP.
 * Útil en despliegues serverless (Vercel) donde no corre un worker continuo en segundo plano.
 */
export async function despacharOutboxInmediato(pool: Pool): Promise<void> {
  try {
    const worker = new OutboxWorker(pool, crearDespachadorPorDefecto(new BusSse(), null, pool), {
      lote: 10,
      maxIntentos: 3,
      intervaloPollMs: 0,
    });
    await worker.ciclo();
  } catch (error) {
    console.warn('[OUTBOX][INMEDIATO] No se pudo despachar el lote inmediato:', error);
  }
}
