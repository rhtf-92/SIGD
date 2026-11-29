import express from 'express';
import request from 'supertest';
import type { Pool, PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { setUsuarioId, runWithContext, crearContexto } from '../../../../src/shared/request-context/request-context.js';
import { derivarExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearRouterDerivaciones } from '../../../../src/domains/rutadoc/derivaciones.controller.js';
import { crearAtencionRouter } from '../../../../src/domains/rutadoc/atencion.routes.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';

const OPERADOR_ID = '11111111-1111-1111-1111-111111111111';
const EXP_ID = '22222222-2222-2222-2222-222222222222';
const EXP_ACCESORIO_ID = '33333333-3333-3333-3333-333333333333';
const AREA_SUBDIR_ID = 'f1e2d3c4-b5a6-4789-9012-345678900001';

describe('Integracion Tesoreria con flujo de tramite (Fase 4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('derivarExpedienteReal bloquea con 409 PAGO_NO_VALIDADO cuando la orden esta PENDIENTE_PAGO y permite cuando esta VALIDADO', async () => {
    const querySpy = vi.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        return {
          rows: [{ codigo_orden: 'ORD-2026-000001', estado: 'PENDIENTE_PAGO', monto_requerido: '11.00' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const cliente = {
      query: ((sql: string, params?: unknown[]) => querySpy(sql, params)) as unknown as PoolClient['query'],
      release: vi.fn(),
    } as unknown as PoolClient;

    await expect(
      runWithContext(crearContexto({ usuario_id: OPERADOR_ID }), async () => {
        setUsuarioId(OPERADOR_ID);
        await derivarExpediente(cliente, EXP_ID, {
          destinos: [{ area_destino_id: AREA_SUBDIR_ID, es_copia: false }],
          proveido: 'Pase a Subdireccion',
        });
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'PAGO_NO_VALIDADO',
    });

    // Ninguna escritura en sigd_rut.movimiento_tramite ocurrió
    expect(querySpy.mock.calls.some(([s]) => String(s).includes('sigd_rut.movimiento_tramite'))).toBe(false);

    // Ahora con orden VALIDADO
    const queryValidado = vi.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        return {
          rows: [{ codigo_orden: 'ORD-2026-000001', estado: 'VALIDADO', monto_requerido: '11.00' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_rut.estado_actual_expediente')) {
        return { rows: [{ estado_nuevo: 'EN_CALIFICACION', area_actual_id: null }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        return { rows: [{ id_movimiento: 'mov-1' }], rowCount: 1 };
      }
      if (sql.includes('sigd_audit.evento_outbox')) {
        return { rows: [{ id_evento: 'evt-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const clienteValidado = {
      query: ((sql: string, params?: unknown[]) => queryValidado(sql, params)) as unknown as PoolClient['query'],
      release: vi.fn(),
    } as unknown as PoolClient;

    await runWithContext(crearContexto({ usuario_id: OPERADOR_ID }), async () => {
      setUsuarioId(OPERADOR_ID);
      await derivarExpediente(clienteValidado, EXP_ID, {
        destinos: [{ area_destino_id: AREA_SUBDIR_ID, es_copia: false }],
        proveido: 'Pase a Subdireccion con pago validado',
      });
    });
    expect(queryValidado.mock.calls.some(([s]) => String(s).includes('INSERT INTO sigd_rut.movimiento_tramite'))).toBe(
      true,
    );
  });

  it('POST /api/v1/atencion/expedientes/:id/avanzar bloquea avance con 409 PAGO_NO_VALIDADO y permite si pago esta VALIDADO', async () => {
    const tokenMesa = firmarTokenAcceso({ sub: OPERADOR_ID, roles: ['MESA_PARTES'] });
    const clientQuery = vi.fn(async (sql: string): Promise<{ rows: unknown[]; rowCount: number }> => {
      if (sql.includes('FROM sigd_tra.expediente WHERE')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        return {
          rows: [{ codigo_orden: 'ORD-2026-000010', estado: 'PENDIENTE_PAGO', monto_requerido: '20.00' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api/v1/atencion', crearAtencionRouter(pool));

    const bloqueado = await request(app)
      .post(`/api/v1/atencion/expedientes/${EXP_ID}/avanzar`)
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ evento: 'INICIAR_CALIFICACION', resumen: 'Intentando avanzar sin pago' });
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.code).toBe('PAGO_NO_VALIDADO');

    // Ahora con estado EXONERADO -> debe avanzar
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tra.expediente WHERE')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        return {
          rows: [{ codigo_orden: 'ORD-2026-000010', estado: 'EXONERADO', monto_requerido: '0.00' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_rut.estado_actual_expediente')) {
        return { rows: [{ estado_nuevo: 'RECEPCIONADO' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_rut.transicion_estado_tramite')) {
        return { rows: [{ estado_nuevo: 'EN_CALIFICACION' }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        return { rows: [{ id_movimiento: 'mov-2', secuencia: '2' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const permitido = await request(app)
      .post(`/api/v1/atencion/expedientes/${EXP_ID}/avanzar`)
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ evento: 'INICIAR_CALIFICACION', resumen: 'Avanzando tramite exonerado' });
    expect(permitido.status).toBe(201);
    expect(permitido.body.estadoNuevo).toBe('EN_CALIFICACION');
  });

  it('ConsultaPublicaService.consultarPorCut incluye monto, estado de pago y medios activos sin exponer PII', async () => {
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_tra.expediente e')) {
        return {
          rows: [
            {
              cut: 'EXP-2026-000055',
              estado_tramite: 'RECEPCIONADO',
              tipo_tramite: 'Certificado de estudios',
              unidad_organica: 'Mesa de Partes',
              asunto: 'Certificado semestre 2026',
              fecha_ingreso: new Date('2026-11-28T15:00:00Z'),
              fecha_radicacion: new Date('2026-11-28T15:00:00Z'),
              canal_ingreso: 'MESA_VIRTUAL',
              tipo_documento: null,
              numero_documento: '45678912',
              nombres: 'Renato',
              apellidos: 'Tarazona',
              razon_social: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_rut.movimiento_tramite')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        return {
          rows: [
            {
              codigo_orden: 'ORD-2026-000055',
              estado: 'PENDIENTE_PAGO',
              monto_requerido: '11.00',
              moneda: 'PEN',
              medio_pago_nombre: null,
              validado_en: null,
              motivo_observacion: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_tes.medio_pago')) {
        return {
          rows: [
            {
              medio_pago_id: 'mp-caja',
              codigo: 'CAJA',
              nombre: 'Caja',
              activo: true,
              beneficiario: 'Beneficiario de prueba',
              entidad_financiera: 'Entidad de prueba',
              numero_cuenta_o_destino: 'Destino de prueba',
              instrucciones: 'Indicaciones de prueba.',
              requiere_numero_operacion: true,
              orden_visual: 1,
              actualizado_en: new Date('2026-11-28T12:00:00Z'),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as Pool;

    const servicio = new ConsultaPublicaService(pool);
    const res = await servicio.consultarPorCut({ cut: 'EXP-2026-000055' });
    expect(res.pago).toMatchObject({
      codigoOrden: 'ORD-2026-000055',
      estado: 'PENDIENTE_PAGO',
      monto: 11,
      requierePago: true,
    });
    expect(res.pago?.mediosPagoActivos).toHaveLength(1);
    expect(res.administrado.documentoEnmascarado).toBe('45***912');
  });

  it('POST /api/v1/atencion/expedientes/:id/avanzar tambien bloquea RECEPCION con PENDIENTE_PAGO y permite sin orden_pago', async () => {
    const tokenMesa = firmarTokenAcceso({ sub: OPERADOR_ID, roles: ['MESA_PARTES'] });
    const clientQuery = vi.fn(async (sql: string): Promise<{ rows: unknown[]; rowCount: number }> => {
      if (sql.includes('FROM sigd_tra.expediente WHERE')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        return {
          rows: [{ codigo_orden: 'ORD-2026-000011', estado: 'PENDIENTE_PAGO', monto_requerido: '15.00' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api/v1/atencion', crearAtencionRouter(pool));

    const bloqueado = await request(app)
      .post(`/api/v1/atencion/expedientes/${EXP_ID}/avanzar`)
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ evento: 'RECEPCION', resumen: 'Recepcion con pago pendiente' });
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.code).toBe('PAGO_NO_VALIDADO');
    expect(clientQuery.mock.calls.some(([s]) => String(s).includes('INSERT INTO sigd_rut.movimiento_tramite'))).toBe(
      false,
    );

    // Sin orden_pago en sigd_tes.orden_pago no se bloquea
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tra.expediente WHERE')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (sql.includes('FROM sigd_tes.orden_pago')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM sigd_rut.estado_actual_expediente')) {
        return { rows: [{ estado_nuevo: 'REGISTRADO' }], rowCount: 1 };
      }
      if (sql.includes('FROM sigd_rut.transicion_estado_tramite')) {
        return { rows: [{ estado_nuevo: 'RECEPCIONADO' }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        return { rows: [{ id_movimiento: 'mov-rec-1', secuencia: '1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const permitidoSinOrden = await request(app)
      .post(`/api/v1/atencion/expedientes/${EXP_ID}/avanzar`)
      .set('Authorization', `Bearer ${tokenMesa}`)
      .send({ evento: 'RECEPCION', resumen: 'Recepcion de expediente sin orden de pago' });
    expect(permitidoSinOrden.status).toBe(201);
    expect(permitidoSinOrden.body.estadoNuevo).toBe('RECEPCIONADO');
  });

  it('crearRouterDerivaciones exige compuerta de pago en subsanar, observar, acumular (principal y accesorio), atender y archivar', async () => {
    const clientQuery = vi.fn(
      async (sql: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number }> => {
        if (sql.includes('FROM sigd_tes.orden_pago')) {
          const expConsultado = params?.[0];
          if (expConsultado === EXP_ACCESORIO_ID) {
            return {
              rows: [{ codigo_orden: 'ORD-2026-000022', estado: 'PENDIENTE_PAGO', monto_requerido: '25.00' }],
              rowCount: 1,
            };
          }
          if (expConsultado === EXP_ID) {
            return {
              rows: [{ codigo_orden: 'ORD-2026-000021', estado: 'PENDIENTE_PAGO', monto_requerido: '18.00' }],
              rowCount: 1,
            };
          }
        }
        return { rows: [], rowCount: 0 };
      },
    );
    const client = { query: clientQuery, release: vi.fn() } as unknown as PoolClient;
    const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as Pool;

    const app = express();
    app.use(express.json());
    app.use('/api/v1/expedientes', crearRouterDerivaciones(pool));
    app.use(
      (
        err: { status?: number; code?: string; detail?: string; message?: string },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.status(err.status ?? 500).json({ code: err.code ?? 'ERROR', detail: err.detail ?? err.message });
      },
    );

    const subsanar = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/subsanar`)
      .send({ motivo: 'Intento de subsanacion sin pago' });
    expect(subsanar.status).toBe(409);
    expect(subsanar.body.code).toBe('PAGO_NO_VALIDADO');

    const observar = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/observar`)
      .send({ motivo: 'Intento de observacion sin pago' });
    expect(observar.status).toBe(409);
    expect(observar.body.code).toBe('PAGO_NO_VALIDADO');

    const atender = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/atender`)
      .send({ resultado_resumen: 'Resolucion sin pago' });
    expect(atender.status).toBe(409);
    expect(atender.body.code).toBe('PAGO_NO_VALIDADO');

    const archivar = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({ estante: 'E1', balda: 'B1', caja: 'C1' });
    expect(archivar.status).toBe(409);
    expect(archivar.body.code).toBe('PAGO_NO_VALIDADO');

    // Principal validado, pero accesorio pendiente de pago -> acumular debe bloquear igual
    clientQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM sigd_tes.orden_pago')) {
        if (params?.[0] === EXP_ID) {
          return {
            rows: [{ codigo_orden: 'ORD-2026-000021', estado: 'VALIDADO', monto_requerido: '18.00' }],
            rowCount: 1,
          };
        }
        if (params?.[0] === EXP_ACCESORIO_ID) {
          return {
            rows: [{ codigo_orden: 'ORD-2026-000022', estado: 'PENDIENTE_PAGO', monto_requerido: '25.00' }],
            rowCount: 1,
          };
        }
      }
      return { rows: [], rowCount: 0 };
    });

    const acumular = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/acumular`)
      .send({ expedienteAccesorioId: EXP_ACCESORIO_ID, motivo: 'Acumular accesorio sin pago' });
    expect(acumular.status).toBe(409);
    expect(acumular.body.code).toBe('PAGO_NO_VALIDADO');
    expect(clientQuery.mock.calls.some(([s]) => String(s).includes('UPDATE sigd_tra.expediente'))).toBe(false);
    expect(clientQuery.mock.calls.some(([s]) => String(s).includes('sigd_tra.acumular_expediente'))).toBe(false);

    // Sin orden_pago -> subsanar debe proceder normalmente
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM sigd_tes.orden_pago')) return { rows: [], rowCount: 0 };
      if (sql.includes('UPDATE sigd_tra.expediente')) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });

    const subsanarSinOrden = await request(app)
      .post(`/api/v1/expedientes/${EXP_ID}/subsanar`)
      .send({ motivo: 'Subsanacion permitida sin orden de pago' });
    expect(subsanarSinOrden.status).toBe(200);
    expect(subsanarSinOrden.body.estado).toBe('EN_TRAMITE');
  });
});
