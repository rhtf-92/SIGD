import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ServicioRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.service.js';
import { ESTADOS_POR_PESTANA, type ActorRutaDoc, type FiltrosRutaDoc, type ExpedienteResumen } from '../../../../src/domains/rutadoc/rutadoc.types.js';
import { codificarCursor, decodificarCursor } from '../../../../src/domains/rutadoc/rutadoc.cursor.js';
import { filtrosSchema, idSchema } from '../../../../src/domains/rutadoc/rutadoc.schemas.js';
import type { RepositorioRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.repository.js';

const AREA_ID = 'a3401043-807f-41f3-9de8-a042e4b312d4';
const actor: ActorRutaDoc = {
  id: 'operador-1', roles: ['MESA_PARTES'], unidadOrganicaId: AREA_ID,
  puedeVerExpediente: () => true,
};
const filtros: FiltrosRutaDoc = { pestana: 'PENDIENTES', limite: 20 };

const fila: ExpedienteResumen = {
  idExpediente: 'c3401043-807f-41f3-9de8-a042e4b312d4', cut: 'EXP-2026-000017', asunto: 'Solicitud',
  fechaRadicacion: '2026-09-24T14:30:00.000Z', estadoActual: 'REGISTRADO', areaActualId: AREA_ID,
  solicitanteNombre: 'Solicitante de prueba', totalFolios: 0,
  codigoSerie: null, nombreSerie: null,
};

function repositorioSimulado(): RepositorioRutaDoc {
  return {
    listar: vi.fn().mockResolvedValue({ elementos: [fila], porEstado: { REGISTRADO: 1 } }),
    obtener: vi.fn().mockResolvedValue({ ...fila, solicitanteId: 'c3401043-807f-41f3-9de8-a042e4b312d4', resumenDocumentos: null, ultimoMovimiento: null, sla: null }),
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

  it('rechaza cursor malformado, alterado o usado con otros filtros', () => {
    expect(() => decodificarCursor('%', filtros)).toThrow();
    expect(() => decodificarCursor(Buffer.from('{"v":2}').toString('base64url'), filtros)).toThrow();
    const cursor = codificarCursor({ fechaRadicacion: fila.fechaRadicacion, idExpediente: 'd3401043-807f-41f3-9de8-a042e4b312d4' }, filtros);
    expect(() => decodificarCursor(cursor, { ...filtros, terminoBusqueda: 'otro' })).toThrow();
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

  it('valida ID de expediente UUID canónico', () => {
    expect(idSchema.parse('a3401043-807f-41f3-9de8-a042e4b312d4')).toBe('a3401043-807f-41f3-9de8-a042e4b312d4');
    for (const id of ['0', '-1', '1.2', 'abc', '9223372036854775807', '17']) {
      expect(() => idSchema.parse(id)).toThrow(z.ZodError);
    }
  });

  it('delega al repositorio con los estados de la pestaña y construye contadores', async () => {
    const repo = repositorioSimulado();
    const resultado = await new ServicioRutaDoc(repo).listar(filtros, actor);
    expect(repo.listar).toHaveBeenCalledWith(
      { ...filtros, areaId: AREA_ID }, ESTADOS_POR_PESTANA.PENDIENTES, null,
    );
    expect(resultado.elementos).toEqual([fila]);
    expect(resultado.contadores).toEqual({ PENDIENTES: 1, EN_TRAMITE: 0, DERIVADOS: 0,
      POR_FIRMAR: 0, ATENDIDOS: 0, ARCHIVADOS: 0 });
  });

  it('permite pedir estados operativos exactos sin ampliar la pestaña histórica', async () => {
    const repo = repositorioSimulado();
    const filtrosExactos: FiltrosRutaDoc = {
      pestana: 'TODOS', limite: 20, estadosActuales: ['OBSERVADO'],
    };
    await new ServicioRutaDoc(repo).listar(filtrosExactos, actor);
    expect(repo.listar).toHaveBeenCalledWith(
      { ...filtrosExactos, areaId: AREA_ID }, ['OBSERVADO'], null,
    );
  });

  it('ignora el área solicitada por el cliente y usa siempre el área del actor', async () => {
    const repo = repositorioSimulado();
    await new ServicioRutaDoc(repo).listar({ ...filtros, areaId: 'b3401043-807f-41f3-9de8-a042e4b312d4' }, actor);
    expect(repo.listar).toHaveBeenCalledWith(
      { ...filtros, areaId: AREA_ID }, ESTADOS_POR_PESTANA.PENDIENTES, null,
    );
  });

  it('recorta limite + 1 y emite cursor desde el último elemento visible', async () => {
    const repo = repositorioSimulado();
    vi.mocked(repo.listar).mockResolvedValue({ elementos: [fila, { ...fila, idExpediente: 'e3401043-807f-41f3-9de8-a042e4b312d4' }], porEstado: {} });
    const resultado = await new ServicioRutaDoc(repo).listar({ ...filtros, limite: 1 }, actor);
    expect(resultado.elementos).toEqual([fila]);
    expect(resultado.tieneMas).toBe(true);
    expect(decodificarCursor(resultado.siguienteCursor!, { ...filtros, limite: 1, areaId: AREA_ID })).toEqual({
      fechaRadicacion: fila.fechaRadicacion, idExpediente: fila.idExpediente,
    });
  });

  it('responde 404 cuando el expediente no existe', async () => {
    const repo = repositorioSimulado();
    vi.mocked(repo.obtener).mockResolvedValue(null);
    await expect(new ServicioRutaDoc(repo).obtener('c3401043-807f-41f3-9de8-a042e4b312d4', actor)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('propaga el fallo de repositorio para que el middleware lo sanee', async () => {
    const repo = repositorioSimulado();
    const error = new Error('secret-sql-details');
    vi.mocked(repo.listar).mockRejectedValue(error);
    await expect(new ServicioRutaDoc(repo).listar(filtros, actor)).rejects.toBe(error);
  });

  it('deniega bandeja sin rol autorizado y detalle sin política de visibilidad', async () => {
    const servicio = new ServicioRutaDoc(repositorioSimulado());
    await expect(servicio.listar(filtros, { id: 'x', roles: ['ESTUDIANTE'] }))
      .rejects.toMatchObject({ status: 403 });
    await expect(servicio.obtener('c3401043-807f-41f3-9de8-a042e4b312d4', { id: 'x', roles: ['MESA_PARTES'] }))
      .rejects.toMatchObject({ status: 403 });
  });

  it('permite acceso institucional a DIRECTOR y ADMINISTRADOR sin área asignada', async () => {
    for (const rol of ['DIRECTOR', 'ADMINISTRADOR']) {
      const repo = repositorioSimulado();
      const servicio = new ServicioRutaDoc(repo);
      const bandeja = await servicio.listar(filtros, { id: 'dir-1', roles: [rol], unidadOrganicaId: null });
      expect(bandeja.elementos).toEqual([fila]);
      expect(repo.listar).toHaveBeenCalledWith(filtros, ESTADOS_POR_PESTANA.PENDIENTES, null);

      const detalle = await servicio.obtener(fila.idExpediente, {
        id: 'dir-1',
        roles: [rol],
        unidadOrganicaId: null,
        puedeVerExpediente: () => true,
      });
      expect(detalle.idExpediente).toBe(fila.idExpediente);
    }
  });

  it('devuelve bandeja vacía sin 403 cuando un operador operativo aún no tiene área asignada', async () => {
    for (const rol of ['DOCENTE', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES']) {
      const repo = repositorioSimulado();
      const resultado = await new ServicioRutaDoc(repo).listar(filtros, {
        id: 'op-sin-area',
        roles: [rol],
        unidadOrganicaId: null,
      });
      expect(resultado.elementos).toEqual([]);
      expect(resultado.tieneMas).toBe(false);
      expect(repo.listar).not.toHaveBeenCalled();
    }
  });
});
