import request from 'supertest';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import { construirApp } from '../../../../src/app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { ESTADOS_POR_PESTANA } from '../../../../src/domains/rutadoc/rutadoc.types.js';
import {
  ESTADOS_EXPEDIENTE_CANONICOS,
  UNIDAD_SIN_CLASIFICAR,
} from '../../../../src/shared/expedientes/conteoExpedientes.service.js';

interface ExpedienteSimulado {
  expedienteId: string;
  cut: string;
  asunto: string;
  fechaRadicacion: string;
  fechaIngresoAsiento: string | null;
  areaDestinoId: string | null;
  areaActualId: string | null;
  estadoNuevo: string | null;
}

const UNIDAD_MESA = 'fb5fd7aa-0694-4ee3-b3b6-b9adf51a7ccf';
const UNIDAD_SA = '0bf5f9ee-37a3-480e-9f2c-a50b50a081d3';

const EXPEDIENTES_SIMULADOS: readonly ExpedienteSimulado[] = [
  // 4 iniciales en 2026 (antes de refresco de MV)
  {
    expedienteId: '00000000-0000-4000-8000-000000000001',
    cut: 'EXP-2026-000001',
    asunto: 'Registro ciudadano 1',
    fechaRadicacion: '2026-12-01T23:53:59.455Z',
    fechaIngresoAsiento: null,
    areaDestinoId: UNIDAD_MESA,
    areaActualId: null,
    estadoNuevo: null,
  },
  {
    expedienteId: '00000000-0000-4000-8000-000000000002',
    cut: 'EXP-2026-000002',
    asunto: 'Registro ciudadano 2',
    fechaRadicacion: '2026-12-01T23:54:02.147Z',
    fechaIngresoAsiento: null,
    areaDestinoId: UNIDAD_MESA,
    areaActualId: null,
    estadoNuevo: null,
  },
  {
    expedienteId: '00000000-0000-4000-8000-000000000003',
    cut: 'EXP-2026-000003',
    asunto: 'Registro ciudadano 3',
    fechaRadicacion: '2026-12-01T23:54:02.287Z',
    fechaIngresoAsiento: null,
    areaDestinoId: null, // Sin clasificar
    areaActualId: null,
    estadoNuevo: 'RECEPCIONADO',
  },
  {
    expedienteId: '00000000-0000-4000-8000-000000000004',
    cut: 'EXP-2026-000004',
    asunto: 'Registro ciudadano 4',
    fechaRadicacion: '2026-12-01T23:54:02.364Z',
    fechaIngresoAsiento: null,
    areaDestinoId: UNIDAD_SA,
    areaActualId: null,
    estadoNuevo: 'EN_CALIFICACION',
  },
  // 3 adicionales en 2026 (incluye asiento_registro.fecha_ingreso)
  {
    expedienteId: '00000000-0000-4000-8000-000000000005',
    cut: 'EXP-2026-000005',
    asunto: 'Registro ciudadano 5',
    fechaRadicacion: '2026-12-02T14:00:53.931Z',
    fechaIngresoAsiento: null,
    areaDestinoId: UNIDAD_MESA,
    areaActualId: null,
    estadoNuevo: null,
  },
  {
    expedienteId: '00000000-0000-4000-8000-000000000006',
    cut: 'EXP-2026-000006',
    asunto: 'Certificado de estudios',
    // fecha_radicacion en 2025 UTC, pero asiento_registro.fecha_ingreso en 2026 Lima
    fechaRadicacion: '2025-12-31T20:00:00.000Z',
    fechaIngresoAsiento: '2026-12-02T18:27:27.712Z',
    areaDestinoId: UNIDAD_MESA,
    areaActualId: null,
    estadoNuevo: 'REGISTRADO',
  },
  {
    expedienteId: '00000000-0000-4000-8000-000000000007',
    cut: 'EXP-2026-000007',
    asunto: 'Registro ciudadano 7',
    fechaRadicacion: '2026-12-02T19:55:23.239Z',
    fechaIngresoAsiento: null,
    areaDestinoId: UNIDAD_MESA,
    areaActualId: null,
    estadoNuevo: null,
  },
  // 1 expediente fuera de 2026 (2026-01-01 03:00 UTC = 2025-12-31 22:00 Lima)
  {
    expedienteId: '00000000-0000-4000-8000-000000000008',
    cut: 'EXP-2025-000099',
    asunto: 'Expediente del año anterior',
    fechaRadicacion: '2026-01-01T03:00:00.000Z',
    fechaIngresoAsiento: null,
    areaDestinoId: UNIDAD_MESA,
    areaActualId: null,
    estadoNuevo: 'REGISTRADO',
  },
];

function inicioLimaUtcMs(fechaYmd: string): number {
  const [anio, mes, dia] = fechaYmd.split('-').map(Number);
  return Date.UTC(anio, mes - 1, dia, 5, 0, 0, 0);
}

function finExclusivoLimaUtcMs(fechaYmd: string): number {
  return inicioLimaUtcMs(fechaYmd) + 86_400_000;
}

function filtrarSimulados(
  termino: string | null,
  unidad: string | null,
  fechaDesde: string | null,
  fechaHasta: string | null,
): ExpedienteSimulado[] {
  return EXPEDIENTES_SIMULADOS.filter((exp) => {
    const fechaIngreso = exp.fechaIngresoAsiento ?? exp.fechaRadicacion;
    const ms = Date.parse(fechaIngreso);
    const unidadActual = exp.areaActualId || exp.areaDestinoId || UNIDAD_SIN_CLASIFICAR;
    if (termino) {
      const hay = `${exp.cut} ${exp.asunto}`.toLowerCase();
      if (!hay.includes(termino.toLowerCase())) return false;
    }
    if (unidad && unidadActual !== unidad) return false;
    if (fechaDesde && ms < inicioLimaUtcMs(fechaDesde)) return false;
    if (fechaHasta && ms >= finExclusivoLimaUtcMs(fechaHasta)) return false;
    return true;
  });
}

function crearPoolSimulado(expedientes: readonly ExpedienteSimulado[] = EXPEDIENTES_SIMULADOS): Pool {
  const ejecutar = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('BEGIN') || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("to_regclass('sigd_tra.asiento_registro')")) {
      return { rows: [{ existe: 'sigd_tra.asiento_registro' }], rowCount: 1 };
    }
    // Si alguien consultara mv_kpis_mgd_mensual, devolvería el conteo desfasado (4) para detectar regresión.
    if (sql.includes('mv_kpis_mgd_mensual')) {
      return {
        rows: [{
          periodo: '2026-12',
          actualizado_en: '2026-12-02T00:59:42.949Z',
          n_radicados: '4',
          n_atendidos: '0',
          n_archivados: '0',
          n_resueltos: '0',
          n_en_tramite: '0',
          n_observados: '0',
          n_resueltos_dentro_plazo: '0',
          horas_habiles_suma: '0',
        }],
        rowCount: 1,
      };
    }

    const esConteoEstados = sql.includes('count(*) FILTER');
    if (esConteoEstados) {
      expect(sql).toContain('asiento_registro');
      expect(sql).toContain("INTERVAL '-05:00' HOUR TO MINUTE");
      expect(sql).toContain(UNIDAD_SIN_CLASIFICAR);

      const [termino, unidad, fechaDesde, fechaHasta] = params as [
        string | null,
        string | null,
        string | null,
        string | null,
      ];
      const filtrados = filtrarSimulados(termino, unidad, fechaDesde, fechaHasta);
      const fila = Object.fromEntries(
        ESTADOS_EXPEDIENTE_CANONICOS.map((estado) => [
          estado,
          filtrados.filter((e) => (e.estadoNuevo ?? 'REGISTRADO') === estado).length,
        ]),
      );
      return { rows: [fila], rowCount: 1 };
    }

    if (sql.includes('FROM sigd_tra.expediente e') && sql.includes('LIMIT $9')) {
      const [termino, unidad, fechaDesde, fechaHasta, , estados] = params as [
        string | null,
        string | null,
        string | null,
        string | null,
        string | null,
        string[],
      ];
      const filtrados = filtrarSimulados(termino, unidad, fechaDesde, fechaHasta).filter((e) =>
        estados.includes(e.estadoNuevo ?? 'REGISTRADO'),
      );
      return {
        rows: filtrados.map((e) => ({
          id_expediente: e.expedienteId,
          cut: e.cut,
          asunto: e.asunto,
          fecha_radicacion: new Date(e.fechaIngresoAsiento ?? e.fechaRadicacion),
          estado_actual: e.estadoNuevo ?? 'REGISTRADO',
          area_actual_id: e.areaActualId ?? e.areaDestinoId,
          solicitante_nombre: 'Solicitante Demo',
          total_folios: 1,
          codigo_serie: null,
          nombre_serie: null,
        })),
        rowCount: filtrados.length,
      };
    }

    return { rows: [], rowCount: 0 };
  };

  void expedientes;
  return {
    query: ejecutar,
    connect: async () => ({
      query: ejecutar,
      release: () => undefined,
    }),
  } as unknown as Pool;
}

describe('Paridad Dashboard Ejecutivo vs Bandeja Operativa', () => {
  const token = firmarTokenAcceso({
    sub: '00000000-0000-0000-0000-000000000001',
    roles: ['SUPER_ADMIN'],
    expiraSegundos: 300,
  });

  it('devuelve 7 / 7 idénticos para SUPER_ADMIN en Año 2026 completo y todas las unidades', async () => {
    const app = construirApp(crearPoolSimulado());

    const [dashboardRes, bandejaRes] = await Promise.all([
      request(app)
        .get('/api/v1/reportes/dashboard/resumen')
        .query({ periodoDesde: '2026-01', periodoHasta: '2026-12' })
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get('/api/v1/expedientes')
        .query({ pestana: 'TODOS', fechaDesde: '2026-01-01', fechaHasta: '2026-12-31', limite: '100' })
        .set('Authorization', `Bearer ${token}`),
    ]);

    expect(dashboardRes.status).toBe(200);
    expect(bandejaRes.status).toBe(200);

    const totalBandeja = Object.values(bandejaRes.body.contadores as Record<string, number>).reduce(
      (acc, valor) => acc + valor,
      0,
    );

    expect(dashboardRes.body.contadores.nRadicados).toBe(7);
    expect(dashboardRes.body.contadores.nPendientes).toBe(7);
    expect(totalBandeja).toBe(7);
    expect(bandejaRes.body.contadores.PENDIENTES).toBe(7);
    expect(bandejaRes.body.elementos).toHaveLength(7);

    // Aserción estricta de paridad entre ambos endpoints
    expect(dashboardRes.body.contadores.nRadicados).toBe(totalBandeja);
    expect(dashboardRes.body.contadores.nPendientes).toBe(bandejaRes.body.contadores.PENDIENTES);
    expect(dashboardRes.body.contadores.nEnTramite).toBe(bandejaRes.body.contadores.EN_TRAMITE);
    expect(dashboardRes.body.contadores.nDerivados).toBe(bandejaRes.body.contadores.DERIVADOS);
    expect(dashboardRes.body.contadores.nPorFirmar).toBe(bandejaRes.body.contadores.POR_FIRMAR);
    expect(dashboardRes.body.contadores.nAtendidos).toBe(bandejaRes.body.contadores.ATENDIDOS);
    expect(dashboardRes.body.contadores.nArchivados).toBe(bandejaRes.body.contadores.ARCHIVADOS);
  });

  it('mantiene paridad exacta al filtrar por año (?anio=2026) y por unidad "Sin clasificar"', async () => {
    const app = construirApp(crearPoolSimulado());

    const [dashAnio, bandejaAnio, dashSinClasificar, bandejaSinClasificar] = await Promise.all([
      request(app)
        .get('/api/v1/reportes/dashboard/resumen')
        .query({ anio: '2026' })
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get('/api/v1/expedientes')
        .query({ pestana: 'TODOS', anio: '2026', limite: '100' })
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get('/api/v1/reportes/dashboard/resumen')
        .query({ anio: '2026', unidadOrganicaId: 'SIN_CLASIFICAR' })
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get('/api/v1/expedientes')
        .query({ pestana: 'PENDIENTES', anio: '2026', areaId: 'SIN_CLASIFICAR', limite: '100' })
        .set('Authorization', `Bearer ${token}`),
    ]);

    expect(dashAnio.status).toBe(200);
    expect(bandejaAnio.status).toBe(200);
    expect(dashAnio.body.contadores.nRadicados).toBe(7);
    expect(dashAnio.body.contadores.nPendientes).toBe(bandejaAnio.body.contadores.PENDIENTES);

    expect(dashSinClasificar.status).toBe(200);
    expect(bandejaSinClasificar.status).toBe(200);
    expect(dashSinClasificar.body.contadores.nRadicados).toBe(1);
    expect(dashSinClasificar.body.contadores.nPendientes).toBe(1);
    expect(bandejaSinClasificar.body.contadores.PENDIENTES).toBe(1);
    expect(bandejaSinClasificar.body.elementos.map((e: { cut: string }) => e.cut)).toEqual(['EXP-2026-000003']);
    expect(ESTADOS_POR_PESTANA.PENDIENTES).toEqual(['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION']);
  });
});
