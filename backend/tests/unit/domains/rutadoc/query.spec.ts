import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ServicioRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.service.js';
import { ESTADOS_POR_PESTANA, type ActorRutaDoc, type FiltrosRutaDoc, type ExpedienteResumen } from '../../../../src/domains/rutadoc/rutadoc.types.js';
import { codificarCursor, decodificarCursor } from '../../../../src/domains/rutadoc/rutadoc.cursor.js';
import { filtrosSchema, idSchema } from '../../../../src/domains/rutadoc/rutadoc.schemas.js';
import type { RepositorioRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.repository.js';

// Los expedientes se identifican con UUID (DDL real: sigd_tra.expediente.expediente_id).
const EXPEDIENTE_ID = '3f2b8c1e-5a4d-4e7b-9c3a-1d2e3f4a5b6c';
const EXPEDIENTE_ANTERIOR_ID = '7a9e4d20-1b5c-4c8f-8e61-2f3a4b5c6d7e';
const SOLICITANTE_ID = 'b1d5f3a2-9c47-4e08-a6d1-0e2f4c6b8a13';

const actor: ActorRutaDoc = { id: 'operador-1', roles: ['MESA_PARTES'], puedeVerExpediente: () => true };
const filtros: FiltrosRutaDoc = { pestana: 'PENDIENTES', limite: 20 };

const fila: ExpedienteResumen = {
  idExpediente: EXPEDIENTE_ID, cut: 'EXP-2026-000017', asunto: 'Solicitud',
  fechaRadicacion: '2026-09-24T14:30:00.000Z', estadoActual: 'REGISTRADO', areaActualId: null,
};

function repositorioSimulado(): RepositorioRutaDoc {
  return {
    listar: vi.fn().mockResolvedValue({ elementos: [fila], porEstado: { REGISTRADO: 1 } }),
    obtener: vi.fn().mockResolvedValue({ ...fila, solicitanteId: SOLICITANTE_ID, resumenDocumentos: null, ultimoMovimiento: null, sla: null }),
  };
}

describe('Consulta RutaDoc', () => {
  it('mapea exactamente las seis pestañas a los diez estados sin solapamientos', () => {
    expect(ESTADOS_POR_PESTANA).toEqual({
      PENDIENTES: ['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION'],
      EN_TRAMITE: ['EN_REVISION', 'OBSERVADO', 'SUBSANADO'],
      DERIVADOS: ['DERIVADO'], POR_FIRMAR: ['EN_FIRMA'],
      ATENDIDOS: ['RESUELTO'], ARCHIVADOS: ['ARCHIVADO'],
    });
    const estados = Object.values(ESTADOS_POR_PESTANA).flat();
    expect(new Set(estados).size).toBe(10);
  });

  it('codifica y decodifica una posición opaca con versión y filtros vinculados', () => {
    const posicion = { fechaRadicacion: fila.fechaRadicacion, idExpediente: fila.idExpediente };
    const codificado = codificarCursor(posicion, filtros);
    expect(codificado).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodificarCursor(codificado, filtros)).toEqual(posicion);
  });

  it('normaliza a minúsculas el UUID del cursor', () => {
    const posicion = { fechaRadicacion: fila.fechaRadicacion, idExpediente: EXPEDIENTE_ID.toUpperCase() };
    const cursor = codificarCursor(posicion, filtros);
    expect(decodificarCursor(cursor, filtros).idExpediente).toBe(EXPEDIENTE_ID);
  });

  it('rechaza cursor malformado, alterado o usado con otros filtros', () => {
    expect(() => decodificarCursor('%', filtros)).toThrow();
    expect(() => decodificarCursor(Buffer.from('{"v":2}').toString('base64url'), filtros)).toThrow();
    const cursor = codificarCursor({ fechaRadicacion: fila.fechaRadicacion, idExpediente: EXPEDIENTE_ID }, filtros);
    expect(() => decodificarCursor(cursor, { ...filtros, terminoBusqueda: 'otro' })).toThrow();
  });

  it('rechaza cursores v1 (ID numérico) y no emite cursores con ID no UUID', () => {
    const v1 = Buffer.from(JSON.stringify({ v: 1, fecha_radicacion: fila.fechaRadicacion,
      id_expediente: '17', filtros: 'x' })).toString('base64url');
    expect(() => decodificarCursor(v1, filtros)).toThrow();
    expect(() => codificarCursor({ fechaRadicacion: fila.fechaRadicacion, idExpediente: '17' }, filtros)).toThrow();
  });

  it('acepta límites 1, 20 por defecto y 100', () => {
    expect(filtrosSchema.parse({ pestana: 'PENDIENTES', limite: '1' }).limite).toBe(1);
    expect(filtrosSchema.parse({ pestana: 'PENDIENTES' }).limite).toBe(20);
    expect(filtrosSchema.parse({ pestana: 'PENDIENTES', limite: '100' }).limite).toBe(100);
  });

  it('rechaza límites fuera de rango y parámetros de paginación antiguos', () => {
    for (const limite of ['0', '101', '-1', '1.5', 'NaN']) {
      expect(() => filtrosSchema.parse({ pestana: 'PENDIENTES', limite })).toThrow(z.ZodError);
    }
    expect(() => filtrosSchema.parse({ pestana: 'PENDIENTES', pagina: '2' })).toThrow(z.ZodError);
  });

  it('valida fechas reales y un rango ordenado', () => {
    expect(filtrosSchema.parse({ pestana: 'PENDIENTES', fechaDesde: '2026-09-01', fechaHasta: '2026-09-30' }).fechaDesde)
      .toBe('2026-09-01');
    for (const valores of [
      { fechaDesde: '2026-02-30' },
      { fechaHasta: '2026-13-01' },
      { fechaDesde: '2026-10-01', fechaHasta: '2026-09-30' },
    ]) expect(() => filtrosSchema.parse({ pestana: 'PENDIENTES', ...valores })).toThrow(z.ZodError);
  });

  it('valida ID de expediente UUID', () => {
    expect(idSchema.parse(EXPEDIENTE_ID)).toBe(EXPEDIENTE_ID);
    for (const id of ['0', '-1', '1.2', 'abc', '17', '9223372036854775807', '3f2b8c1e-5a4d-4e7b-9c3a']) {
      expect(() => idSchema.parse(id)).toThrow(z.ZodError);
    }
  });

  it('delega al repositorio con los estados de la pestaña y construye contadores', async () => {
    const repo = repositorioSimulado();
    const resultado = await new ServicioRutaDoc(repo).listar(filtros, actor);
    expect(repo.listar).toHaveBeenCalledWith(filtros, ESTADOS_POR_PESTANA.PENDIENTES, null);
    expect(resultado.elementos).toEqual([fila]);
    expect(resultado.contadores).toEqual({ PENDIENTES: 1, EN_TRAMITE: 0, DERIVADOS: 0,
      POR_FIRMAR: 0, ATENDIDOS: 0, ARCHIVADOS: 0 });
  });

  it('recorta limite + 1 y emite cursor desde el último elemento visible', async () => {
    const repo = repositorioSimulado();
    vi.mocked(repo.listar).mockResolvedValue({
      elementos: [fila, { ...fila, idExpediente: EXPEDIENTE_ANTERIOR_ID }], porEstado: {},
    });
    const resultado = await new ServicioRutaDoc(repo).listar({ ...filtros, limite: 1 }, actor);
    expect(resultado.elementos).toEqual([fila]);
    expect(resultado.tieneMas).toBe(true);
    expect(decodificarCursor(resultado.siguienteCursor!, { ...filtros, limite: 1 })).toEqual({
      fechaRadicacion: fila.fechaRadicacion, idExpediente: fila.idExpediente,
    });
  });

  it('responde 404 cuando el expediente no existe', async () => {
    const repo = repositorioSimulado();
    vi.mocked(repo.obtener).mockResolvedValue(null);
    await expect(new ServicioRutaDoc(repo).obtener(EXPEDIENTE_ID, actor)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('propaga el fallo de repositorio para que el middleware lo sanee', async () => {
    const repo = repositorioSimulado();
    const error = new Error('secret-sql-details');
    vi.mocked(repo.listar).mockRejectedValue(error);
    await expect(new ServicioRutaDoc(repo).listar(filtros, actor)).rejects.toBe(error);
  });

  it('deniega bandeja sin rol autorizado y detalle sin política de visibilidad', async () => {
    const servicio = new ServicioRutaDoc(repositorioSimulado());
    await expect(servicio.listar(filtros, { id: 'x', roles: ['CIUDADANO'] }))
      .rejects.toMatchObject({ status: 403 });
    await expect(servicio.obtener(EXPEDIENTE_ID, { id: 'x', roles: ['MESA_PARTES'] }))
      .rejects.toMatchObject({ status: 403 });
  });
});