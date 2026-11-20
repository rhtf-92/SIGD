import { randomUUID, randomInt } from 'node:crypto';
import { obtenerPool } from './database.helper.js';
import { crearAreaPrueba, crearPersonaPrueba } from './fixtures.helper.js';

export async function payloadRadicacionValido() {
  const pool = obtenerPool();
  const { personaId, dni } = await crearPersonaPrueba(pool);
  const areaId = await crearAreaPrueba();
  const { rows } = await pool.query<{ tipo_documental_id: string }>(
    "SELECT tipo_documental_id FROM sigd_doc.tipo_documento WHERE codigo = 'SOLICITUD'",
  );
  if (rows.length !== 1) throw new Error('Falta el tipo documental SOLICITUD del contrato MGD.');
  return {
    numero: `EXP-${randomInt(1_000_000, 9_999_999)}`,
    dni_solicitante: dni,
    numero_documento: `DOC-${randomInt(1_000, 9999)}`,
    folios: randomInt(1, 50),
    tipo_documental_id: rows[0].tipo_documental_id,
    solicitante_id: personaId,
    area_destino_id: areaId,
  };
}

export function correlationIdFijo(): string {
  return randomUUID();
}
