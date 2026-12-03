import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { DestinoCasilla } from '../../../../src/audit/despachador-notificaciones.js';
import { enviarCorreoNotificacionTramite } from '../../../../src/core/notifications/email.service.js';

const USER = '11111111-1111-4111-8111-111111111111';
const EXPEDIENTE = '22222222-2222-4222-8222-222222222222';
const MOVIMIENTO = '33333333-3333-4333-8333-333333333333';
const AREA_ID = '66666666-6666-4666-8666-666666666666';
const CUT = 'EXP-2026-000777';
const cuenta = { id_usuario: USER, correo: 'ing@iestpsuiza.edu.pe' };
const deposito = { id: '44444444-4444-4444-8444-444444444444', usuario_id: USER };

const baseEvento = {
  id_evento: '55555555-5555-4555-8555-555555555555',
  correlation_id: null,
  agregado: 'Expediente',
  intentos: 0,
};

describe('notificaciones de ciclo completo de trámite', () => {
  it('deposita notificación de inicio de proceso al radicar (ExpedienteRadicado)', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...cuenta, codigo_expediente: CUT }] })
      .mockResolvedValueOnce({ rows: [deposito] });
    const cliente = { query } as unknown as PoolClient;

    const res = await new DestinoCasilla().depositar({
      ...baseEvento,
      tipo_evento: 'ExpedienteRadicado',
      payload: {
        destinatario_usuario_id: USER,
        identidad: { expediente_id: EXPEDIENTE, movimiento_id: MOVIMIENTO },
        datos_especificos: {},
      },
    }, cliente);

    expect(res).toEqual(deposito);
    const params = query.mock.calls[2][1];
    expect(params[3]).toContain('Documentación en proceso');
    expect(params[5]).toBe('NOTIFICACION DE INICIO DE PROCESO');
  });

  it('deposita notificación con nombre del área al derivar (ExpedienteDerivado)', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...cuenta, codigo_expediente: CUT }] })
      .mockResolvedValueOnce({ rows: [{ nombre: 'Secretaría Académica' }] })
      .mockResolvedValueOnce({ rows: [deposito] });
    const cliente = { query } as unknown as PoolClient;

    const res = await new DestinoCasilla().depositar({
      ...baseEvento,
      tipo_evento: 'ExpedienteDerivado',
      payload: {
        destinatario_usuario_id: USER,
        identidad: { expediente_id: EXPEDIENTE, movimiento_id: MOVIMIENTO },
        datos_especificos: { areaId: AREA_ID, motivo: 'Para verificación de notas' },
      },
    }, cliente);

    expect(res).toEqual(deposito);
    const params = query.mock.calls[3][1];
    expect(params[3]).toBe('Tu trámite pasó al área: Secretaría Académica');
    expect(params[5]).toBe('NOTIFICACION DE PASE DE AREA');
    expect(JSON.parse(params[7])).toContain('Secretaría Académica');
  });

  it('deposita notificación al 100% al archivar (ExpedienteArchivado)', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...cuenta, codigo_expediente: CUT }] })
      .mockResolvedValueOnce({ rows: [deposito] });
    const cliente = { query } as unknown as PoolClient;

    const res = await new DestinoCasilla().depositar({
      ...baseEvento,
      tipo_evento: 'ExpedienteArchivado',
      payload: {
        destinatario_usuario_id: USER,
        identidad: { expediente_id: EXPEDIENTE, movimiento_id: MOVIMIENTO },
        datos_especificos: {},
      },
    }, cliente);

    expect(res).toEqual(deposito);
    const params = query.mock.calls[2][1];
    expect(params[3]).toContain('100%');
    expect(JSON.parse(params[7])).toContain('100%');
  });

  it('no falla el envío de correo cuando no hay proveedor SMTP/Resend configurado', async () => {
    const enviado = await enviarCorreoNotificacionTramite({
      cut: CUT,
      correoDestinatario: 'ing@iestpsuiza.edu.pe',
      asunto: 'Documentación en proceso',
      tituloEtapa: 'Documentación en proceso',
      mensajePrincipal: 'Su documentación ya está en proceso.',
      porcentajeAvance: 25,
    });
    expect(enviado).toBe(false);
  });
});
