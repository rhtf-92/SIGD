import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { obtenerPool } from './database.helper.js';

/** Persona sembrada por la migración 02 (determinista). */
const PERSONA_ID = '00000000-0000-0000-0000-000000000002';

let contador = 0;
let datosBase: { personaId: string; areaId: string } | null = null;

/** Restaurada: la usan e2e-02, e2e-06 y e2e-07. */
export function correlationIdFijo(): string {
  return randomUUID();
}

/**
 * Garantiza una persona y un área reales (los FKs de sigd_tra.expediente las exigen).
 * Idempotente: se puede llamar tras limpiarAmbiente().
 */
export async function sembrarDatosBase(
  pool: Pool = obtenerPool(),
): Promise<{ personaId: string; areaId: string }> {
  await pool.query(
    `INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
     VALUES ($1, 'NATURAL', '00000001')
     ON CONFLICT DO NOTHING`,
    [PERSONA_ID],
  );

  const area = await pool.query<{ area_id: string }>(
    `INSERT INTO sigd_org.area (codigo, nombre, vigente)
     VALUES ('MESA_PARTES_TEST', 'Mesa de Partes (test)', true)
     ON CONFLICT (codigo) DO UPDATE SET vigente = true
     RETURNING area_id`,
  );

  datosBase = { personaId: PERSONA_ID, areaId: area.rows[0].area_id };
  return datosBase;
}

/**
 * Payload de radicación válido. Requiere haber llamado antes a sembrarDatosBase().
 * `numero` es único por llamada (columna UNIQUE de 30 caracteres).
 */
export function payloadRadicacionValido(): Record<string, unknown> {
  if (!datosBase) {
    throw new Error('Llame a sembrarDatosBase() después de limpiarAmbiente() antes de radicar.');
  }
  contador += 1;
  const sufijo = `${Date.now().toString(36)}${contador}`.slice(-12).toUpperCase();
  return {
    numero: `TEST-${sufijo}`,
    dni_solicitante: '12345678',
    numero_documento: `DOC-${sufijo}`,
    folios: 1,
    tipo_documental_id: randomUUID(), // sin FK en sigd_tra.expediente
    solicitante_id: datosBase.personaId,
    area_destino_id: datosBase.areaId,
  };
}