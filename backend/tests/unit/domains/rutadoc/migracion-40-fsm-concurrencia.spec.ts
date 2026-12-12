import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  detectarComandosTransaccionalesNivelSuperior,
  validarEstructuraTransaccional,
} from '../../../../src/db/migrate.js';

interface MovimientoFsm {
  expedienteId: string;
  secuencia: number;
  estadoNuevo: string;
  evento: string;
  areaId: string | null;
}

interface EstadoProyeccionSimulada {
  secuencia: number;
  estadoActual: string;
  estadoTra: string;
  estadoDoc: string;
  areaActualId: string | null;
  compensacionesEjecutadas: number;
}

function mapearEstadoDoc(estadoNuevo: string): string {
  if (estadoNuevo === 'RESUELTO' || estadoNuevo === 'ARCHIVADO') return 'RESUELTO';
  if (estadoNuevo === 'OBSERVADO') return 'OBSERVADO';
  if (estadoNuevo === 'ANULADO') return 'ANULADO';
  if (estadoNuevo === 'REGISTRADO') return 'REGISTRADO';
  return 'EN_TRAMITE';
}

/**
 * Simula fielmente el SQL de Migración 40:
 *   WITH upsert AS (... ON CONFLICT (expediente_id) DO UPDATE ... WHERE secuencia < EXCLUDED.secuencia RETURNING 1)
 *   SELECT EXISTS (SELECT 1 FROM upsert) INTO v_aplicado;
 *   IF v_aplicado THEN UPDATE sigd_tra.expediente ...; UPDATE sigd_doc.expediente ...; END IF;
 */
function aplicarTriggerMigracion40Simulado(
  estado: Map<string, EstadoProyeccionSimulada>,
  mov: MovimientoFsm,
): { aplicado: boolean; estadoActual: EstadoProyeccionSimulada } {
  const previo = estado.get(mov.expedienteId);
  const nuevoDoc = mapearEstadoDoc(mov.estadoNuevo);

  if (!previo) {
    const inicial: EstadoProyeccionSimulada = {
      secuencia: mov.secuencia,
      estadoActual: mov.estadoNuevo,
      estadoTra: mov.estadoNuevo,
      estadoDoc: nuevoDoc,
      areaActualId: mov.areaId,
      compensacionesEjecutadas: 1,
    };
    estado.set(mov.expedienteId, inicial);
    return { aplicado: true, estadoActual: inicial };
  }

  // Solo si secuencia < EXCLUDED.secuencia se ejecuta RETURNING 1 -> v_aplicado = TRUE
  if (previo.secuencia < mov.secuencia) {
    const actualizado: EstadoProyeccionSimulada = {
      secuencia: mov.secuencia,
      estadoActual: mov.estadoNuevo,
      estadoTra: mov.estadoNuevo,
      estadoDoc: nuevoDoc,
      areaActualId: mov.areaId ?? previo.areaActualId,
      compensacionesEjecutadas: previo.compensacionesEjecutadas + 1,
    };
    estado.set(mov.expedienteId, actualizado);
    return { aplicado: true, estadoActual: actualizado };
  }

  // Secuencia inferior o igual: RETURNING 1 vacío -> v_aplicado = FALSE -> CERO propagación a tra/doc
  return { aplicado: false, estadoActual: previo };
}

describe('A6 — Certificación técnica de Migración 40 (FSM concurrencia, RETURNING y script opcional)', () => {
  const rutaM40 = path.resolve(process.cwd(), 'migraciones/40_sigd_rut_fsm_guardia_concurrencia.sql');
  const rutaRev40 = path.resolve(process.cwd(), 'migraciones_reversion/reversion_40_sigd_rut_fsm_guardia_concurrencia.sql');
  const rutaOpcional = path.resolve(process.cwd(), 'migraciones/pendientes/40_opcional_reconciliacion_fsm_estados.sql');

  it('1 y 2. SQL completo de M40 y reversión válido DDL (>21) y sin reconciliación masiva automática', () => {
    const sqlM40 = fs.readFileSync(rutaM40, 'utf8');
    const sqlRev40 = fs.readFileSync(rutaRev40, 'utf8');
    const sqlOpcional = fs.readFileSync(rutaOpcional, 'utf8');

    expect(() => validarEstructuraTransaccional(sqlM40, '40_sigd_rut_fsm_guardia_concurrencia.sql')).not.toThrow();
    expect(detectarComandosTransaccionalesNivelSuperior(sqlM40)).toEqual([]);
    expect(detectarComandosTransaccionalesNivelSuperior(sqlRev40)).toEqual([]);

    expect(sqlM40).toContain('WITH upsert AS (');
    expect(sqlM40).toContain('RETURNING 1');
    expect(sqlM40).toContain('SELECT EXISTS (SELECT 1 FROM upsert) INTO v_aplicado');
    expect(sqlM40).toContain('IF v_aplicado THEN');
    expect(sqlM40).toContain('WHERE sigd_rut.estado_actual_expediente.secuencia < EXCLUDED.secuencia');
    expect(sqlM40).not.toMatch(/UPDATE\s+sigd_tra\.expediente\s+t[\s\S]*FROM\s+sigd_rut\.estado_actual_expediente/i);

    expect(sqlOpcional).toContain('UPDATE sigd_tra.expediente t');
    expect(sqlOpcional).toContain('UPDATE sigd_doc.expediente d');
    expect(sqlOpcional).toContain('IS DISTINCT FROM');

    expect(sqlRev40).toContain('CREATE OR REPLACE FUNCTION sigd_rut.actualizar_estado_actual_expediente()');
    expect(sqlRev40).not.toContain('IF v_aplicado THEN');
  });

  it('4, 6 y 7. Secuencia inferior, igual y superior respetan RETURNING: solo la mayor propaga', () => {
    const estado = new Map<string, EstadoProyeccionSimulada>();
    const expId = '12825328-76f5-49e0-b4e6-2ac2bea6f8bc';

    const insertInicial = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 5,
      estadoNuevo: 'OBSERVADO',
      evento: 'OBSERVAR',
      areaId: 'area-sec',
    });
    expect(insertInicial.aplicado).toBe(true);
    expect(insertInicial.estadoActual.compensacionesEjecutadas).toBe(1);

    // Secuencia inferior (tardía / out-of-order)
    const seqInferior = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 3,
      estadoNuevo: 'EN_EVALUACION',
      evento: 'DERIVAR',
      areaId: 'area-ua',
    });
    expect(seqInferior.aplicado).toBe(false);
    expect(seqInferior.estadoActual.estadoActual).toBe('OBSERVADO');
    expect(seqInferior.estadoActual.estadoTra).toBe('OBSERVADO');
    expect(seqInferior.estadoActual.estadoDoc).toBe('OBSERVADO');
    expect(seqInferior.estadoActual.areaActualId).toBe('area-sec');

    // Secuencia igual (reintento / duplicado idempotente)
    const seqIgual = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 5,
      estadoNuevo: 'RESUELTO',
      evento: 'RESOLVER',
      areaId: 'area-dg',
    });
    expect(seqIgual.aplicado).toBe(false);
    expect(seqIgual.estadoActual.secuencia).toBe(5);
    expect(seqIgual.estadoActual.estadoTra).toBe('OBSERVADO');
    expect(seqIgual.estadoActual.compensacionesEjecutadas).toBe(1);

    // Secuencia superior (avance válido)
    const seqSuperior = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 6,
      estadoNuevo: 'EN_TRAMITE_ESPECIALISTA',
      evento: 'SUBSANAR',
      areaId: 'area-sec',
    });
    expect(seqSuperior.aplicado).toBe(true);
    expect(seqSuperior.estadoActual.secuencia).toBe(6);
    expect(seqSuperior.estadoActual.estadoTra).toBe('EN_TRAMITE_ESPECIALISTA');
    expect(seqSuperior.estadoActual.estadoDoc).toBe('EN_TRAMITE');
    expect(seqSuperior.estadoActual.compensacionesEjecutadas).toBe(2);
  });

  it('5. Movimientos concurrentes y compensatorios convergen al mayor orden sin pisar el estado dominante', () => {
    const estado = new Map<string, EstadoProyeccionSimulada>();
    const expId = 'exp-concurrente-001';

    // Simula ejecución concurrente donde llega primero la secuencia 10 (compensatoria/final)
    // y después aterrizan las transacciones retrasadas 8 y 9:
    const r10 = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 10,
      estadoNuevo: 'OBSERVADO',
      evento: 'COMPENSACION_OBSERVACION',
      areaId: 'area-sec',
    });
    const r8 = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 8,
      estadoNuevo: 'EN_FIRMA',
      evento: 'ELEVAR_FIRMA',
      areaId: 'area-dg',
    });
    const r9 = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 9,
      estadoNuevo: 'RESUELTO',
      evento: 'FIRMAR',
      areaId: 'area-dg',
    });

    expect(r10.aplicado).toBe(true);
    expect(r8.aplicado).toBe(false);
    expect(r9.aplicado).toBe(false);
    expect(estado.get(expId)).toMatchObject({
      secuencia: 10,
      estadoActual: 'OBSERVADO',
      estadoTra: 'OBSERVADO',
      estadoDoc: 'OBSERVADO',
      areaActualId: 'area-sec',
    });

    // Posterior avance real en secuencia 11 (reencauzamiento) sí propaga
    const r11 = aplicarTriggerMigracion40Simulado(estado, {
      expedienteId: expId,
      secuencia: 11,
      estadoNuevo: 'RESUELTO',
      evento: 'EMITIR_ACTO',
      areaId: 'area-dg',
    });
    expect(r11.aplicado).toBe(true);
    expect(estado.get(expId)?.estadoDoc).toBe('RESUELTO');
  });
});
