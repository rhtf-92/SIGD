import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { construirApp } from '../../../../src/app.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';

const expedienteId = 'a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1';
const usuarioId = '00000000-0000-4000-8000-000000000007';
const areaId = '00000000-0000-4000-8000-000000000008';

function crearAppRecepcion(actor: ActorRutaDoc, estado: string = 'REGISTRADO') {
  const consultas: Array<{ sql: string; valores?: unknown[] }> = [];
  const cliente = {
    query: async (sql: string, valores?: unknown[]) => {
      consultas.push({ sql, valores });
      if (sql.includes('SELECT actual.estado_nuevo')) {
        return { rows: [{ estado_nuevo: estado, area_actual_id: areaId }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_rut.movimiento_tramite')) {
        return { rows: [{ id_movimiento: 'movimiento-recepcion-1' }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO sigd_audit.evento_outbox')) {
        return { rows: [{ id_evento: 'evento-recepcion-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => cliente,
  } as unknown as Pool;

  return {
    app: construirApp(pool, { actorProviderRutaDoc: { obtenerActor: () => actor } }),
    consultas,
  };
}

describe('POST /api/v1/expedientes/:id/recepcionar', () => {
  it.each(['DIRECTOR', 'ADMINISTRADOR', 'SUPER_ADMIN'])(
    'permite a %s recibir un expediente REGISTRADO sin área asignada al actor y registra la bitácora',
    async (rol) => {
      const { app, consultas } = crearAppRecepcion({
        id: usuarioId,
        roles: [rol],
        unidadOrganicaId: null,
      });

      const response = await request(app)
        .post(`/api/v1/expedientes/${expedienteId}/recepcionar`)
        .send({});

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        ok: true,
        expediente_id: expedienteId,
        nuevoEstado: 'RECEPCIONADO',
      });

      const movimiento = consultas.find(({ sql }) =>
        sql.includes('INSERT INTO sigd_rut.movimiento_tramite'),
      );
      expect(movimiento?.valores?.slice(0, 5)).toEqual([
        expedienteId,
        'REGISTRADO',
        'RECEPCION',
        'RECEPCIONADO',
        usuarioId,
      ]);
      expect(JSON.parse(String(movimiento?.valores?.[5]))).toEqual({ areaId });

      const evento = consultas.find(({ sql }) =>
        sql.includes('INSERT INTO sigd_audit.evento_outbox'),
      );
      expect(evento?.valores?.[2]).toBe('ExpedienteRecepcionado');
      expect(JSON.parse(String(evento?.valores?.[3]))).toMatchObject({
        identidad: {
          expediente_id: expedienteId,
          movimiento_id: 'movimiento-recepcion-1',
        },
        contexto: { usuario_actor_id: usuarioId },
      });
      expect(consultas.some(({ sql }) => sql === 'COMMIT')).toBe(true);
    },
  );

  it('mantiene la restricción de área para roles sin recepción global', async () => {
    const { app, consultas } = crearAppRecepcion({
      id: usuarioId,
      roles: ['DOCENTE'],
      unidadOrganicaId: null,
    });

    const response = await request(app)
      .post(`/api/v1/expedientes/${expedienteId}/recepcionar`)
      .send({});

    expect(response.status).toBe(403);
    expect(response.body.detail).toBe(
      'El usuario no pertenece al área donde se encuentra el expediente.',
    );
    expect(consultas.some(({ sql }) => sql.includes('INSERT INTO sigd_rut.movimiento_tramite'))).toBe(false);
    expect(consultas.some(({ sql }) => sql === 'ROLLBACK')).toBe(true);
  });

  it('no permite que la recepción global omita el área en expedientes derivados', async () => {
    const { app, consultas } = crearAppRecepcion({
      id: usuarioId,
      roles: ['DIRECTOR'],
      unidadOrganicaId: null,
    }, 'DERIVADO');

    const response = await request(app)
      .post(`/api/v1/expedientes/${expedienteId}/recepcionar`)
      .send({});

    expect(response.status).toBe(403);
    expect(consultas.some(({ sql }) => sql.includes('INSERT INTO sigd_rut.movimiento_tramite'))).toBe(false);
  });
});
