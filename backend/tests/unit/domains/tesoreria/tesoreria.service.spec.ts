import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import {
  exigirPagoValidadoParaAvanzar,
  TesoreriaService,
} from '../../../../src/domains/tesoreria/tesoreria.service.js';
import { registrarAuditoriaTesoreria } from '../../../../src/domains/tesoreria/tesoreria.audit.js';
import { AppError, ValidationError } from '../../../../src/shared/domain/errors/index.js';

const ACTOR_ID = '11111111-1111-1111-1111-111111111111';
const EXP_ID = '22222222-2222-2222-2222-222222222222';
const TRAMITE_ID = '33333333-3333-3333-3333-333333333333';
const ORDEN_ID = '44444444-4444-4444-4444-444444444444';
const MEDIO_CAJA_ID = '55555555-5555-5555-5555-555555555555';
const MEDIO_YAPE_ID = '66666666-6666-6666-6666-666666666666';

function crearMockPool() {
  const clientQuery = vi.fn();
  const poolQuery = vi.fn();
  const client = {
    query: clientQuery,
    release: vi.fn(),
  } as unknown as PoolClient;
  const pool = {
    query: poolQuery,
    connect: vi.fn(async () => client),
  } as unknown as Pool;
  return { pool, client, poolQuery, clientQuery };
}

describe('TesoreriaService y Auditoria (Fase 3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exigirPagoValidadoParaAvanzar bloquea con 409 cuando el pago esta PENDIENTE_PAGO y permite VALIDADO/EXONERADO/legado', async () => {
    const { client, clientQuery } = crearMockPool();

    clientQuery.mockResolvedValueOnce({
      rows: [{ codigo_orden: 'ORD-2026-000001', estado: 'PENDIENTE_PAGO', monto_requerido: '25.00' }],
    });
    await expect(exigirPagoValidadoParaAvanzar(client, EXP_ID)).rejects.toMatchObject({
      status: 409,
      code: 'PAGO_NO_VALIDADO',
    });

    clientQuery.mockResolvedValueOnce({
      rows: [{ codigo_orden: 'ORD-2026-000001', estado: 'VALIDADO', monto_requerido: '25.00' }],
    });
    await expect(exigirPagoValidadoParaAvanzar(client, EXP_ID)).resolves.toBeUndefined();

    clientQuery.mockResolvedValueOnce({
      rows: [{ codigo_orden: 'ORD-2026-000002', estado: 'EXONERADO', monto_requerido: '0.00' }],
    });
    await expect(exigirPagoValidadoParaAvanzar(client, EXP_ID)).resolves.toBeUndefined();

    clientQuery.mockResolvedValueOnce({ rows: [] });
    await expect(exigirPagoValidadoParaAvanzar(client, EXP_ID)).resolves.toBeUndefined();
  });

  it('crearOrdenPagoParaExpediente crea orden PENDIENTE_PAGO si monto > 0 y EXONERADO si monto = 0, auditando sin PII', async () => {
    const { pool, client, clientQuery } = crearMockPool();
    const service = new TesoreriaService(pool);

    clientQuery
      .mockResolvedValueOnce({
        rows: [{ codigo: '01', denominacion: 'Certificado', monto_efectivo: '11.00' }],
      })
      .mockResolvedValueOnce({ rows: [{ seq: '7' }] })
      .mockResolvedValueOnce({
        rows: [{ orden_pago_id: ORDEN_ID, codigo_orden: 'ORD-2026-000007', creado_en: new Date('2026-11-28T12:00:00Z') }],
      })
      .mockResolvedValueOnce({ rows: [] }) // evento_pago
      .mockResolvedValueOnce({ rows: [] }) // bitacora_auditoria
      .mockResolvedValueOnce({
        rows: [
          {
            medio_pago_id: MEDIO_CAJA_ID,
            codigo: 'CAJA',
            nombre: 'Caja',
            activo: true,
            beneficiario: null,
            entidad_financiera: null,
            numero_cuenta_o_destino: null,
            instrucciones: null,
            requiere_numero_operacion: true,
            orden_visual: 1,
            actualizado_en: new Date('2026-11-28T12:00:00Z'),
          },
        ],
      });

    const orden = await service.crearOrdenPagoParaExpediente(client, {
      expedienteId: EXP_ID,
      tramiteVersionId: TRAMITE_ID,
      actorId: ACTOR_ID,
    });

    expect(orden.estado).toBe('PENDIENTE_PAGO');
    expect(orden.montoRequerido).toBe(11);
    expect(orden.mediosPagoActivos).toHaveLength(1);

    const llamadaAudit = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('sigd_audit.bitacora_auditoria'),
    );
    expect(llamadaAudit).toBeDefined();
    expect(llamadaAudit![1]![1]).toBe(ACTOR_ID);
    expect(llamadaAudit![1]![2]).toBeNull(); // ip_origen vacia normalizada a null
    expect(String(llamadaAudit![1]![5])).not.toMatch(/dni|correo|telefono|celular/i);

    // Ahora monto = 0 -> EXONERADO
    clientQuery
      .mockResolvedValueOnce({
        rows: [{ codigo: '04', denominacion: 'Carta', monto_efectivo: '0.00' }],
      })
      .mockResolvedValueOnce({ rows: [{ seq: '8' }] })
      .mockResolvedValueOnce({
        rows: [{ orden_pago_id: ORDEN_ID, codigo_orden: 'ORD-2026-000008', creado_en: new Date('2026-11-28T12:00:00Z') }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const exonerada = await service.crearOrdenPagoParaExpediente(client, {
      expedienteId: EXP_ID,
      tramiteVersionId: TRAMITE_ID,
      actorId: ACTOR_ID,
    });
    expect(exonerada.estado).toBe('EXONERADO');
    expect(exonerada.montoRequerido).toBe(0);
    expect(exonerada.mediosPagoActivos).toBeUndefined();
  });

  it('validarPago rechaza medio de pago desactivado (YAPE por defecto) con 409 MEDIO_PAGO_INACTIVO', async () => {
    const { pool, clientQuery } = crearMockPool();
    const service = new TesoreriaService(pool);

    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            orden_pago_id: ORDEN_ID,
            codigo_orden: 'ORD-2026-000001',
            expediente_id: EXP_ID,
            monto_requerido: '20.00',
            estado: 'PENDIENTE_PAGO',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            medio_pago_id: MEDIO_YAPE_ID,
            codigo: 'YAPE',
            nombre: 'Yape',
            activo: false,
            beneficiario: null,
            entidad_financiera: null,
            numero_cuenta_o_destino: null,
            instrucciones: null,
            requiere_numero_operacion: true,
            orden_visual: 3,
            actualizado_en: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      service.validarPago(
        ORDEN_ID,
        { medioPagoCodigo: 'YAPE', numeroComprobante: 'OP-998877', montoPagado: 20 },
        ACTOR_ID,
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: 'MEDIO_PAGO_INACTIVO',
    });
  });

  it('validarPago rechaza monto insuficiente con ValidationError y comprobante duplicado (23505) con 409 COMPROBANTE_DUPLICADO', async () => {
    const { pool, clientQuery } = crearMockPool();
    const service = new TesoreriaService(pool);

    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            orden_pago_id: ORDEN_ID,
            codigo_orden: 'ORD-2026-000001',
            expediente_id: EXP_ID,
            monto_requerido: '35.00',
            estado: 'PENDIENTE_PAGO',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            medio_pago_id: MEDIO_CAJA_ID,
            codigo: 'CAJA',
            nombre: 'Caja',
            activo: true,
            beneficiario: null,
            entidad_financiera: null,
            numero_cuenta_o_destino: null,
            instrucciones: null,
            requiere_numero_operacion: true,
            orden_visual: 1,
            actualizado_en: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      service.validarPago(
        ORDEN_ID,
        { medioPagoCodigo: 'CAJA', numeroComprobante: 'REC-001', montoPagado: 10 },
        ACTOR_ID,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    // Comprobante duplicado 23505
    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            orden_pago_id: ORDEN_ID,
            codigo_orden: 'ORD-2026-000001',
            expediente_id: EXP_ID,
            monto_requerido: '35.00',
            estado: 'PENDIENTE_PAGO',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            medio_pago_id: MEDIO_CAJA_ID,
            codigo: 'CAJA',
            nombre: 'Caja',
            activo: true,
            beneficiario: null,
            entidad_financiera: null,
            numero_cuenta_o_destino: null,
            instrucciones: null,
            requiere_numero_operacion: true,
            orden_visual: 1,
            actualizado_en: new Date(),
          },
        ],
      })
      .mockRejectedValueOnce({ code: '23505' })
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      service.validarPago(
        ORDEN_ID,
        { medioPagoCodigo: 'CAJA', numeroComprobante: 'REC-001', montoPagado: 35 },
        ACTOR_ID,
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: 'COMPROBANTE_DUPLICADO',
    });
  });

  it('registrarAuditoriaTesoreria elimina cualquier dato personal antes de insertar en bitacora', async () => {
    const { client, clientQuery } = crearMockPool();
    clientQuery.mockResolvedValueOnce({ rows: [] });

    await registrarAuditoriaTesoreria(client, {
      tabla: 'orden_pago',
      operacion: 'INSERT',
      usuarioId: ACTOR_ID,
      datosAntes: null,
      datosDespues: {
        ordenPagoId: ORDEN_ID,
        dni: '12345678',
        correo: 'ciudadano@test.pe',
        celular: '999888777',
        nombres: 'Juan',
        montoRequerido: 25,
      },
    });

    const payloadJson = String(clientQuery.mock.calls[0]![1]![7]);
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    expect(payload).toEqual({ ordenPagoId: ORDEN_ID, montoRequerido: 25 });
    expect(AppError).toBeDefined();
  });

  it('actualizarMedioPago permite campos de detalle en null y limpia valores previos', async () => {
    const { pool, clientQuery } = crearMockPool();
    const service = new TesoreriaService(pool);

    clientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({
        rows: [
          {
            medio_pago_id: MEDIO_CAJA_ID,
            codigo: 'CAJA',
            nombre: 'Caja',
            activo: false,
            beneficiario: 'Beneficiario previo',
            entidad_financiera: 'Entidad previa',
            numero_cuenta_o_destino: 'Destino previo',
            instrucciones: 'Instrucciones previas',
            requiere_numero_operacion: true,
            orden_visual: 1,
            actualizado_en: new Date('2026-11-28T12:00:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            medio_pago_id: MEDIO_CAJA_ID,
            codigo: 'CAJA',
            nombre: 'Caja',
            activo: false,
            beneficiario: null,
            entidad_financiera: null,
            numero_cuenta_o_destino: null,
            instrucciones: null,
            requiere_numero_operacion: true,
            orden_visual: 1,
            actualizado_en: new Date('2026-11-28T12:05:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }) // bitacora_auditoria
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const actualizado = await service.actualizarMedioPago(
      'caja',
      {
        beneficiario: null,
        entidadFinanciera: null,
        numeroCuentaODestino: null,
        instrucciones: null,
      },
      ACTOR_ID,
    );

    expect(actualizado.beneficiario).toBeNull();
    expect(actualizado.entidadFinanciera).toBeNull();
    expect(actualizado.numeroCuentaODestino).toBeNull();
    expect(actualizado.instrucciones).toBeNull();
    const updateCall = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE sigd_tes.medio_pago'),
    );
    expect(updateCall).toBeDefined();
    expect(updateCall![1]![3]).toBe(true); // Object.hasOwn beneficiario
    expect(updateCall![1]![4]).toBeNull();
    expect(updateCall![1]![9]).toBe(true); // Object.hasOwn instrucciones
    expect(updateCall![1]![10]).toBeNull();
  });
});
