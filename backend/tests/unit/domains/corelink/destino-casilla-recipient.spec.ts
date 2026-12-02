import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { DestinoCasilla } from '../../../../src/audit/despachador-notificaciones.js';

const USER = '11111111-1111-4111-8111-111111111111';
const EXPEDIENTE = '22222222-2222-4222-8222-222222222222';
const MOVIMIENTO = '33333333-3333-4333-8333-333333333333';
const CUT = 'EXP-2026-000123';
const HASH = 'a'.repeat(64);
const cuenta = { id_usuario: USER, correo: 'persona@example.test' };
const deposito = { id: '44444444-4444-4444-8444-444444444444', usuario_id: USER };

const evento = {
  id_evento: '55555555-5555-4555-8555-555555555555',
  correlation_id: null,
  agregado: 'casilla',
  tipo_evento: 'casilla_notificacion',
  payload: { correo_destinatario: cuenta.correo, asunto: 'Aviso', cuerpo: 'Contenido privado' },
  intentos: 0,
};

describe('destino Outbox de Casilla', () => {
  function conexion() {
    const query = vi.fn();
    return { query, cliente: { query } as unknown as PoolClient };
  }

  it.each([
    ['ExpedienteObservado', { motivo: 'Falta el requisito' }, 'NOTIFICACION DE OBSERVACION', 'Falta el requisito'],
    ['ExpedienteAtendido', { resultado_resumen: 'La solicitud fue atendida' }, 'Notificación de Acto Administrativo', 'La solicitud fue atendida'],
  ] as const)('deposita %s con CUT y contenido de la actuación, sin inferir un PDF', async (tipo, datos, acto, cuerpo) => {
    const { cliente, query } = conexion();
    query.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...cuenta, codigo_expediente: CUT }] })
      .mockResolvedValueOnce({ rows: [deposito] });

    const resultado = await new DestinoCasilla().depositar({
      ...evento,
      tipo_evento: tipo,
      payload: {
        destinatario_usuario_id: USER,
        identidad: { expediente_id: EXPEDIENTE, movimiento_id: MOVIMIENTO },
        contexto: { usuario_actor_id: 'operador' },
        datos_especificos: datos,
      },
    }, cliente);

    expect(resultado).toEqual(deposito);
    expect(query.mock.calls[1][0]).toContain('c.id_persona = e.solicitante_id');
    expect(query.mock.calls[1][1]).toEqual([EXPEDIENTE, USER]);
    const [sql, params] = query.mock.calls[2];
    expect(sql).toContain(" 'NO_LEIDO'");
    expect(sql).toContain('ON CONFLICT (evento_outbox_id) DO NOTHING');
    expect(params).toEqual([
      evento.id_evento, USER, cuenta.correo, expect.any(String), CUT, acto,
      null, JSON.stringify(cuerpo), MOVIMIENTO, null, null, null,
    ]);
  });

  it('conserva los metadatos explícitos de un documento del destinatario', async () => {
    const { cliente, query } = conexion();
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [cuenta] })
      .mockResolvedValueOnce({ rows: [{ hash: HASH, cvd: 'CVD-01' }] })
      .mockResolvedValueOnce({ rows: [deposito] });
    const documentoUrl = 's3://privado/actos/firmado.pdf';
    await new DestinoCasilla().depositar({
      ...evento,
      payload: {
        ...evento.payload, cut: CUT, tipo_acto: 'Resolución Directoral', numero_documento: 'RD-01',
        documento_url: documentoUrl, hash_sha256: HASH, cvd: 'CVD-01', referencia: MOVIMIENTO,
      },
    }, cliente);
    expect(query.mock.calls[2][0]).toContain('c.id_persona = e.solicitante_id');
    expect(query.mock.calls[2][1]).toEqual(['privado', 'actos/firmado.pdf', USER, CUT]);
    expect(query.mock.calls[3][1]).toEqual([
      evento.id_evento, USER, cuenta.correo, 'Aviso', CUT, 'Resolución Directoral',
      'RD-01', JSON.stringify(evento.payload.cuerpo), MOVIMIENTO, documentoUrl, HASH, 'CVD-01',
    ]);
  });

  it('no deposita una referencia S3 que no corresponde al destinatario', async () => {
    const { cliente, query } = conexion();
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [cuenta] })
      .mockResolvedValueOnce({ rows: [] });
    await expect(new DestinoCasilla().depositar({
      ...evento, payload: { ...evento.payload, documento_url: 's3://privado/ajeno.pdf' },
    }, cliente)).rejects.toThrow(/documento único del destinatario/);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it.each([{ rows: [] }, { rows: [cuenta, { ...cuenta, id_usuario: 'otro' }] }])(
    'rechaza un correo sin dueño activo único (%j)', async ({ rows }) => {
      const { cliente, query } = conexion();
      query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows });
      await expect(new DestinoCasilla().depositar(evento, cliente)).rejects.toThrow(/destinatario/i);
      expect(query).toHaveBeenCalledTimes(2);
    },
  );

  it('rechaza un evento de RutaDoc sin destinatario y nunca usa al operador', async () => {
    const { cliente, query } = conexion();
    query.mockResolvedValueOnce({ rows: [] });
    await expect(new DestinoCasilla().depositar({
      ...evento, tipo_evento: 'ExpedienteAtendido', payload: { contexto: { usuario_actor_id: USER } },
    }, cliente)).rejects.toThrow(/destinatario/);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('propaga fallos transitorios y vuelve a resolver la cuenta en el siguiente intento', async () => {
    const { cliente, query } = conexion();
    const error = new Error('Falló la consulta');
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [cuenta] })
      .mockResolvedValueOnce({ rows: [deposito] });
    const destino = new DestinoCasilla();
    await expect(destino.depositar(evento, cliente)).rejects.toBe(error);
    await expect(destino.depositar(evento, cliente)).resolves.toEqual(deposito);
  });

  it('no reescribe una entrega registrada ni vuelve a resolver al destinatario', async () => {
    const { cliente, query } = conexion();
    query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    await expect(new DestinoCasilla().depositar(evento, cliente)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([evento.id_evento]);
  });
});
