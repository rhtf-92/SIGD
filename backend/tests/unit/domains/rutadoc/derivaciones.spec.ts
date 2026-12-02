import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import { registrarActuacion, derivarExpediente, atenderExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';
const id = '00000000-0000-4000-8000-000000000001';
const area = '00000000-0000-4000-8000-000000000002';
const query = vi.fn();
const cliente = { query } as unknown as PoolClient;
const contexto = crearContexto({ usuario_id: id, unidad_organica_id: area });
beforeEach(() => query.mockReset());
describe('Actuaciones RutaDoc sobre el contrato 06', () => {
  it('exige identidad autenticada antes de escribir', async () => {
    await expect(registrarActuacion(cliente, id, 'CIERRE', {}, 'Archivo')).rejects.toMatchObject({status:401});
    expect(query).not.toHaveBeenCalled();
  });
  it('rechaza IDs numericos de expediente', async () => {
    await expect(runWithContext(contexto, () => registrarActuacion(cliente, '123', 'CIERRE', {}, 'Archivo'))).rejects.toMatchObject({status:400});
    expect(query).not.toHaveBeenCalled();
  });
  it('no archiva un expediente que no esta resuelto', async () => {
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({rows:[{estado:'EN_REVISION',area_id:area}]});
    await expect(runWithContext(contexto, () => registrarActuacion(cliente, id, 'CIERRE', {}, 'Archivo'))).rejects.toMatchObject({status:422});
  });
  it('deniega atencion sin tenencia de area', async () => {
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({rows:[{estado:'EN_FIRMA',area_id:id}]});
    await expect(runWithContext(contexto, () => registrarActuacion(cliente, id, 'FIRMA', {}, 'Atencion',true))).rejects.toMatchObject({status:403});
  });
  it('conserva metadata de archivo y emite outbox sin modificar historial', async () => {
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({rows:[{estado:'RESUELTO',area_id:area}]})
      .mockResolvedValueOnce({rows:[{id_movimiento:id}]}).mockResolvedValueOnce({rows:[{id_evento:id}]});
    await runWithContext(contexto, () => registrarActuacion(cliente,id,'CIERRE',{caja:'A'},'Archivo'));
    expect(query.mock.calls[2][1][3]).toBe('ARCHIVADO');
    expect(JSON.parse(query.mock.calls[2][1][7])).toEqual({areaId:area,caja:'A'});
    expect(query.mock.calls.some(([sql]) => /UPDATE|DELETE/.test(sql))).toBe(false);
    expect(query.mock.calls[3][0]).toContain('evento_outbox');
  });
  it('dirige el evento al dueño del expediente y nunca al actor por inferencia', async () => {
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({rows:[{estado:'RESUELTO',area_id:area,destinatario_usuario_id:'00000000-0000-4000-8000-000000000099'}]})
      .mockResolvedValueOnce({rows:[{id_movimiento:id}]}).mockResolvedValueOnce({rows:[{id_evento:id}]});
    await runWithContext(contexto, () => registrarActuacion(cliente,id,'CIERRE',{},'ExpedienteArchivado'));
    const payload = JSON.parse(String(query.mock.calls[3][1][3]));
    expect(payload.destinatario_usuario_id).toBe('00000000-0000-4000-8000-000000000099');
    expect(payload.destinatario_usuario_id).not.toBe(contexto.usuario_id);
  });
  it('no agrega destinatario si el expediente no tiene cuenta única activa', async () => {
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({rows:[{estado:'RESUELTO',area_id:area,destinatario_usuario_id:null}]})
      .mockResolvedValueOnce({rows:[{id_movimiento:id}]}).mockResolvedValueOnce({rows:[{id_evento:id}]});
    await runWithContext(contexto, () => registrarActuacion(cliente,id,'CIERRE',{},'ExpedienteArchivado'));
    const payload = JSON.parse(String(query.mock.calls[3][1][3]));
    expect(payload.destinatario_usuario_id).toBeUndefined();
  });
  it.each([
    ['ExpedienteObservado', 'EN_REVISION', { motivo: 'Falta un requisito' }],
    ['ExpedienteAtendido', 'EN_FIRMA', { resultado_resumen: 'Solicitud atendida' }],
  ] as const)('encola %s con el destinatario y los datos de la actuación', async (tipo, estado, datos) => {
    const destinatario = '00000000-0000-4000-8000-000000000099';
    query.mockResolvedValueOnce({}).mockResolvedValueOnce({
      rows: [{ estado, area_id: area, destinatario_usuario_id: destinatario }],
    }).mockResolvedValueOnce({ rows: [{ id_movimiento: area }] })
      .mockResolvedValueOnce({ rows: [{ id_evento: id }] });
    await runWithContext(contexto, () => 'motivo' in datos
      ? registrarActuacion(cliente, id, 'OBSERVACION', datos, tipo)
      : atenderExpediente(cliente, id, datos));

    const [, params] = query.mock.calls[3];
    expect(params[2]).toBe(tipo);
    expect(JSON.parse(params[3])).toEqual({
      destinatario_usuario_id: destinatario,
      identidad: { expediente_id: id, movimiento_id: area },
      contexto: { usuario_actor_id: id, area_origen_id: area },
      datos_especificos: datos,
    });
  });
  it('rechaza derivaciones ambiguas sin un principal unico', async () => {
    await expect(derivarExpediente(cliente,id,{destinos:[{area_destino_id:area,es_copia:true}],proveido:'Pase'})).rejects.toMatchObject({status:400});
  });
});
