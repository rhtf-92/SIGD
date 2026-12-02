import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TesoreriaService, type NuevoPagoTesoreria } from '../../../../src/domains/tesoreria/tesoreria.service.js';

vi.mock('../../../../src/audit/bitacora-auditoria.repository.js', () => ({
  registrarMutacion: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../../src/audit/evento-outbox.repository.js', () => ({
  insertarEvento: vi.fn().mockResolvedValue(undefined),
}));

const TARIFA_ID = '00000000-0000-4000-8000-000000000101';
const PAGO_ID = '00000000-0000-4000-8000-000000000201';
const ACTOR_ID = '00000000-0000-4000-8000-000000000301';

const tarifaFija = {
  tarifa_id: TARIFA_ID,
  version_tupa: 'TUPA-2026',
  codigo_interno: 'ACA-05',
  variante: '',
  seccion: 'ACADEMICO',
  concepto: 'Expedición de título',
  unidad: 'unidad',
  monto_unitario: '105.00',
  modo_importe: 'FIJO',
  vigente_desde: '2026-01-01',
  vigente_hasta: null,
  fuente_documental: 'Catálogo TUPA 2026',
  observacion: null,
};

const pagoBase = {
  pago_id: PAGO_ID,
  tarifa_id: TARIFA_ID,
  version_tupa: 'TUPA-2026',
  codigo_concepto: 'ACA-05',
  variante_concepto: '',
  concepto_snapshot: 'Expedición de título',
  unidad_snapshot: 'unidad',
  documento_pagador: '00000001',
  nombre_pagador: 'Estudiante Ejemplo',
  referencia_expediente: null,
  cantidad: '1.000',
  importe_unitario: '105.00',
  importe_total: '105.00',
  referencia_contrato: null,
  medio_pago: 'CAJA',
  referencia_pago: 'OPERACION-101',
  fecha_pago: '2026-01-15',
  estado: 'PENDIENTE_VALIDACION',
  nota_revision: null,
  registrado_por: ACTOR_ID,
  revisado_por: null,
  registrado_en: '2026-01-15T12:00:00.000Z',
  revisado_en: null,
  pago_reemplazado_id: null,
  documento_adjunto_id: null,
  cantidad_desglose: null,
  adeudos_verificados: false,
  adeudos_verificados_por: null,
  adeudos_verificados_en: null,
  contrato_verificado: false,
  contrato_verificado_por: null,
  contrato_verificado_en: null,
};

const entradaBase: NuevoPagoTesoreria = {
  tarifaId: TARIFA_ID,
  documentoPagador: '00000001',
  nombrePagador: 'Estudiante Ejemplo',
  cantidad: 1,
  medioPago: 'CAJA',
  referenciaPago: 'OPERACION-101',
  fechaPago: '2026-01-15',
};

describe('TesoreriaService', () => {
  let clientQuery: ReturnType<typeof vi.fn>;
  let poolQuery: ReturnType<typeof vi.fn>;
  let service: TesoreriaService;

  beforeEach(() => {
    clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_tesoreria.tarifa_tupa')) return { rows: [tarifaFija] };
      if (sql.includes('INSERT INTO sigd_tesoreria.pago (')) return { rows: [pagoBase] };
      return { rows: [] };
    });
    poolQuery = vi.fn(async () => ({ rows: [] }));
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = {
      connect: vi.fn(async () => client),
      query: poolQuery,
    } as unknown as Pool;
    service = new TesoreriaService(pool);
  });

  it('usa el importe fijo TUPA y registra el pago como pendiente de validación', async () => {
    await service.registrarPago(entradaBase, ACTOR_ID);

    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sigd_tesoreria.pago ('));
    expect(insert?.[1]?.[10]).toBe('105.00');
    expect(insert?.[1]?.[1]).toBe('TUPA-2026');
    expect(clientQuery).toHaveBeenCalledWith('COMMIT');
  });

  it('bloquea el registro de un concepto con importe pendiente de revisión', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tesoreria.tarifa_tupa')) {
        return { rows: [{ ...tarifaFija, codigo_interno: 'ACA-39', modo_importe: 'REVISION', monto_unitario: null }] };
      }
      return { rows: [] };
    });

    await expect(service.registrarPago(entradaBase, ACTOR_ID)).rejects.toMatchObject({
      code: 'TARIFA_PENDIENTE_REVISION',
    });
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO sigd_tesoreria.pago ('))).toBe(false);
  });

  it('exige verificar adeudos antes de registrar ACA-17', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tesoreria.tarifa_tupa')) {
        return { rows: [{ ...tarifaFija, codigo_interno: 'ACA-17', concepto: 'Matrículas', monto_unitario: '200.00' }] };
      }
      return { rows: [] };
    });

    await expect(service.registrarPago(entradaBase, ACTOR_ID)).rejects.toMatchObject({
      invalidParams: expect.arrayContaining([expect.objectContaining({ name: 'adeudosVerificados' })]),
    });
  });

  it('exige el contrato y el importe autorizado para BIE-05', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tesoreria.tarifa_tupa')) {
        return { rows: [{ ...tarifaFija, codigo_interno: 'BIE-05', seccion: 'BIENES', unidad: 'contrato', modo_importe: 'CONTRACTUAL', monto_unitario: null }] };
      }
      return { rows: [] };
    });

    await expect(service.registrarPago(entradaBase, ACTOR_ID)).rejects.toMatchObject({
      invalidParams: expect.arrayContaining([expect.objectContaining({ name: 'contratoVerificado' })]),
    });
  });

  it('conserva la verificación contractual al subsanar BIE-05 con un nuevo asiento', async () => {
    const pagoRechazado = {
      ...pagoBase,
      codigo_concepto: 'BIE-05',
      concepto_snapshot: 'Alquiler de ambientes para servicio de alimentación',
      unidad_snapshot: 'contrato',
      importe_unitario: '275.00',
      importe_total: '275.00',
      referencia_contrato: 'CONTRATO-2026-01',
      estado: 'RECHAZADO',
      nota_revision: 'Referencia incompleta',
      contrato_verificado: true,
    };
    poolQuery.mockResolvedValue({ rows: [pagoRechazado] });
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) return { rows: [pagoRechazado] };
      if (sql.includes('FROM sigd_tesoreria.tarifa_tupa')) {
        return { rows: [{ ...tarifaFija, codigo_interno: 'BIE-05', seccion: 'BIENES', unidad: 'contrato', modo_importe: 'CONTRACTUAL', monto_unitario: null }] };
      }
      if (sql.includes('INSERT INTO sigd_tesoreria.pago (')) return { rows: [{ ...pagoBase, codigo_concepto: 'BIE-05' }] };
      return { rows: [] };
    });

    await service.subsanarPago(PAGO_ID, { medioPago: 'CAJA', referenciaPago: 'OPERACION-CORREGIDA' }, ACTOR_ID);

    const insert = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sigd_tesoreria.pago ('));
    expect(insert?.[1]?.[22]).toBe(true);
    expect(insert?.[1]?.[18]).toBe(PAGO_ID);
  });

  it('exige referencia de conciliación oficial antes de verificar un pago', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) return { rows: [{ ...pagoBase, registrado_por: '00000000-0000-4000-8000-000000000999' }] };
      return { rows: [] };
    });

    await expect(service.cambiarEstadoPago(PAGO_ID, { estado: 'VERIFICADO' }, ACTOR_ID)).rejects.toMatchObject({
      invalidParams: expect.arrayContaining([expect.objectContaining({ name: 'registroOficialReferencia' })]),
    });
    expect(clientQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE sigd_tesoreria.pago'))).toBe(false);
    expect(clientQuery).toHaveBeenCalledWith('ROLLBACK');
  });

  it('guarda la referencia oficial de conciliación en el evento inmutable del pago', async () => {
    const revisorId = '00000000-0000-4000-8000-000000000999';
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) return { rows: [{ ...pagoBase, registrado_por: revisorId }] };
      if (sql.includes('UPDATE sigd_tesoreria.pago')) return { rows: [{ ...pagoBase, registrado_por: revisorId, estado: 'VERIFICADO' }] };
      return { rows: [] };
    });

    await service.cambiarEstadoPago(PAGO_ID, {
      estado: 'VERIFICADO',
      registroOficialReferencia: 'Banco de la Nación · asiento 2026-001',
    }, ACTOR_ID);

    const evento = clientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sigd_tesoreria.pago_evento'));
    expect(evento?.[1]?.[4]).toBe('Banco de la Nación · asiento 2026-001');
    expect(clientQuery).toHaveBeenCalledWith('COMMIT');
  });
});
