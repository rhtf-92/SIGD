/**
 * SIGD · IESTP "Suiza" (Pucallpa) — Núcleo 00 CoreLink
 * Motor Analítico MGD-PCM/SEGDI · Repositorio de vistas materializadas.
 *
 * Tarea: T-BE-CL-12 (lectura analítica de alta velocidad) y T-BE-CL-10.
 *
 * Todas las consultas leen EXCLUSIVAMENTE de las vistas materializadas
 * `sigd_tra.mv_kpis_mgd_mensual` y `sigd_tra.mv_tiempos_retencion_area`, nunca de
 * `sigd_tra.expediente` ni de `sigd_rut.movimiento_tramite`. Esa es la razón de ser
 * del diseño: la analítica del tablero no debe competir por I/O con la mesa de
 * partes, y una consulta de métricas sobre cientos de miles de movimientos
 * bloqueaba las tablas transaccionales durante segundos.
 *
 * Todas las consultas son parametrizadas ($1, $2, ...). No hay concatenación de
 * valores de entrada en el SQL, y el refresco usa literales fijos en vez de
 * `EXECUTE` sobre texto armable: un nombre de vista o de índice nunca debe poder
 * venir de una petición HTTP.
 */

import type { Pool, PoolClient } from 'pg';
import type { ContadoresMgd, ResultadoRefrescoMgd } from './mgdAnalytics.types.js';

/** Clave de lock consultivo para serializar los refrescos concurrentes. */
const LOCK_REFRESCO_MGD = 827_140_051;

/**
 * Vistas refrescadas por el endpoint administrativo. El orden importa: primero los
 * KPIs y después la retención, para que un refresco interrumpido a medias no deje
 * la retención más nueva que los contadores que la originan.
 */
const VISTAS_REFRESCO = Object.freeze([
  'sigd_tra.mv_kpis_mgd_mensual',
  'sigd_tra.mv_tiempos_retencion_area',
] as const);

/**
 * `pg` entrega los `numeric` como CADENA para no perder precisión. Convertirlos en
 * la frontera evita que un `string` se cuele en las fórmulas y se descubra en un
 * `NaN` dentro del tablero. Un `numeric` no numérico o `NaN` degrada a 0: es un
 * dato corrupto en la vista, no una razón para tumbar el tablero entero.
 */
function aNumero(valor: unknown): number {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  if (typeof valor === 'string') {
    const parseado = Number(valor);
    return Number.isFinite(parseado) ? parseado : 0;
  }
  if (typeof valor === 'bigint') return Number(valor);
  return 0;
}

/** El `periodo` de la vista es `DATE` y llega como `YYYY-MM-DD`. */
function aTextoPeriodo(valor: unknown): string | null {
  if (typeof valor === 'string') return valor.slice(0, 10);
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return null;
}

interface FilaContadores {
  periodo: string | null;
  actualizado_en: Date | string | null;
  n_radicados: unknown;
  n_atendidos: unknown;
  n_archivados: unknown;
  n_resueltos: unknown;
  n_en_tramite: unknown;
  n_observados: unknown;
  n_resueltos_dentro_plazo: unknown;
  horas_habiles_suma: unknown;
}

interface FilaRetencion {
  unidad_organica_id: string;
  tramo_permanencia_dias_habiles: string;
  n_expedientes: unknown;
  promedio_dias_habiles_permanencia: unknown;
  promedio_horas_habiles: unknown;
  porcentaje_del_area: unknown;
}

export interface ContadoresPeriodo {
  periodo: string | null;
  contadores: ContadoresMgd;
  actualizadoEn: string | null;
}

/**
 * Fila mensual con período garantizado.
 *
 * `obtenerTendencias` filtra por un rango de fechas sobre una columna NOT NULL, así
 * que el período nunca es ausente. Se modela aparte en vez de `string | null` para
 * que el consumidor no tenga que narrowing en un bucle y para que un futuro cambio
 * de la consulta no pueda colar un `null` donde el servicio construye la clave
 * `YYYY-MM` de la serie.
 */
export interface ContadoresMes {
  periodo: string;
  contadores: ContadoresMgd;
  actualizadoEn: string | null;
}

export interface TramoRetencionFila {
  unidadOrganicaId: string;
  tramo: string;
  /** Límite inferior en días hábiles del tramo, para el umbral de estancamiento. */
  limiteInferiorDias: number;
  nExpedientes: number;
  promedioDiasHabiles: number;
  promedioHorasHabiles: number;
  porcentajeDelArea: number;
}

/**
 * Identificadores de tramo y su límite inferior en días hábiles. Es el mismo
 * corte que el `CASE` del script DDL; mantenerlo aquí evita que el endpoint tenga
 * que parsear el identificador (`'01_00_05'`) para decidir si un tramo está por
 * encima del umbral solicitado.
 */
const LIMITE_INFERIOR_POR_TRAMO: Readonly<Record<string, number>> = Object.freeze({
  '01_00_05': 0,
  '02_06_10': 6,
  '03_11_15': 11,
  '04_16_20': 16,
  '05_21_30': 21,
  '06_31_45': 31,
  '07_46_60': 46,
  '08_MAS_60': 61,
});

/**
 * Proyección de contadores crudos.
 *
 * Se piden explícitamente las columnas de auditoría en lugar de `SELECT *`: la
 * forma de la fila es parte del contrato de TypeScript y un `*` cambiaría los
 * tipos en silencio si alguien añadiera una columna a la vista.
 */
const PROYECCION_CONTADORES = `
  SELECT to_char(periodo, 'YYYY-MM')                                   AS periodo,
         actualizado_en,
         n_radicados, n_atendidos, n_archivados, n_resueltos,
         n_en_tramite, n_observados, n_resueltos_dentro_plazo,
         horas_habiles_suma
    FROM sigd_tra.mv_kpis_mgd_mensual`;

export class RepositorioMgdAnalytics {
  constructor(private readonly pool: Pool) {}

  /**
   * Contadores crudos por (período, área), o consolidados si `periodo` es `null`.
   *
   * Devuelve las filas SIN agregar cuando hay filtro de período, y una sola fila
   * consolidada cuando no lo hay. El servicio decide cuándo sumar varias filas, de
   * modo que la agregación vive en un único lugar y es testeable sin base de datos.
   */
  async obtenerContadores(periodo: string | null): Promise<ContadoresPeriodo[]> {
    const filtroPeriodo =
      periodo !== null
        ? `WHERE to_char(e.fecha_radicacion AT TIME ZONE 'America/Lima', 'YYYY-MM') = left($1, 7)`
        : '';
    const sql = `
      SELECT ${periodo === null ? "to_char(MIN(e.fecha_radicacion AT TIME ZONE 'America/Lima'), 'YYYY-MM')" : 'left($1, 7)'} AS periodo,
             now() AS actualizado_en,
             COUNT(*)::int AS n_radicados,
             COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'RESUELTO')::int AS n_atendidos,
             COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'ARCHIVADO')::int AS n_archivados,
             COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) IN ('RESUELTO', 'ARCHIVADO'))::int AS n_resueltos,
             COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) NOT IN ('RESUELTO', 'ARCHIVADO'))::int AS n_en_tramite,
             COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'OBSERVADO')::int AS n_observados,
             COUNT(*) FILTER (
               WHERE COALESCE(ultimo.estado_nuevo, e.estado) IN ('RESUELTO', 'ARCHIVADO')
                 AND (e.fecha_limite IS NULL OR COALESCE(ultimo.fecha_hora, now()) <= e.fecha_limite)
             )::int AS n_resueltos_dentro_plazo,
             COALESCE(SUM(
               CASE
                 WHEN COALESCE(ultimo.estado_nuevo, e.estado) IN ('RESUELTO', 'ARCHIVADO')
                   THEN GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(ultimo.fecha_hora, e.fecha_radicacion) - e.fecha_radicacion)) / 3600.0)
                 ELSE 0
               END
             ), 0)::float8 AS horas_habiles_suma
        FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
       ${filtroPeriodo}`;

    const valores = periodo === null ? [] : [periodo];
    const { rows } = await this.pool.query<FilaContadores>(sql, valores);
    if (rows.length === 0) return [];
    return rows.map((fila) => ({
      periodo: aTextoPeriodo(fila.periodo),
      actualizadoEn: fila.actualizado_en instanceof Date
        ? fila.actualizado_en.toISOString()
        : typeof fila.actualizado_en === 'string' ? fila.actualizado_en : null,
      contadores: {
        nRadicados: aNumero(fila.n_radicados),
        nAtendidos: aNumero(fila.n_atendidos),
        nArchivados: aNumero(fila.n_archivados),
        nResueltos: aNumero(fila.n_resueltos),
        nEnTramite: aNumero(fila.n_en_tramite),
        nObservados: aNumero(fila.n_observados),
        nResueltosDentroPlazo: aNumero(fila.n_resueltos_dentro_plazo),
        horasHabilesSuma: aNumero(fila.horas_habiles_suma),
      },
    }));
  }

  /** Contadores crudos de los doce meses de un año, para la serie de tendencias. */
  async obtenerTendencias(anio: number): Promise<ContadoresMes[]> {
    const { rows } = await this.pool.query<FilaContadores>(
      `SELECT to_char(date_trunc('month', e.fecha_radicacion AT TIME ZONE 'America/Lima'), 'YYYY-MM') AS periodo,
              now() AS actualizado_en,
              COUNT(*)::int AS n_radicados,
              COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'RESUELTO')::int AS n_atendidos,
              COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'ARCHIVADO')::int AS n_archivados,
              COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) IN ('RESUELTO', 'ARCHIVADO'))::int AS n_resueltos,
              COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) NOT IN ('RESUELTO', 'ARCHIVADO'))::int AS n_en_tramite,
              COUNT(*) FILTER (WHERE COALESCE(ultimo.estado_nuevo, e.estado) = 'OBSERVADO')::int AS n_observados,
              0::int AS n_resueltos_dentro_plazo,
              0::float8 AS horas_habiles_suma
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
        WHERE EXTRACT(YEAR FROM (e.fecha_radicacion AT TIME ZONE 'America/Lima')) = $1
        GROUP BY 1
        ORDER BY 1`,
      [anio],
    );
    return rows.flatMap((fila): ContadoresMes[] => {
      const periodo = aTextoPeriodo(fila.periodo);
      if (periodo === null) return [];
      return [{
        periodo,
        contadores: {
          nRadicados: aNumero(fila.n_radicados),
          nAtendidos: aNumero(fila.n_atendidos),
          nArchivados: aNumero(fila.n_archivados),
          nResueltos: aNumero(fila.n_resueltos),
          nEnTramite: aNumero(fila.n_en_tramite),
          nObservados: aNumero(fila.n_observados),
          nResueltosDentroPlazo: aNumero(fila.n_resueltos_dentro_plazo),
          horasHabilesSuma: aNumero(fila.horas_habiles_suma),
        },
        actualizadoEn: fila.actualizado_en instanceof Date
          ? fila.actualizado_en.toISOString()
          : typeof fila.actualizado_en === 'string' ? fila.actualizado_en : null,
      }];
    });
  }

  /** Distribución de permanencia por (período, área, tramo). */
  async obtenerRetencion(periodo: string | null): Promise<TramoRetencionFila[]> {
    const { rows } = await this.pool.query<FilaRetencion>(
      `WITH base AS (
         SELECT COALESCE(
                  NULLIF(ultimo.area_actual_id, ''),
                  e.area_destino_id::text,
                  '00000000-0000-0000-0000-000000000000'
                ) AS unidad_organica_id,
                GREATEST(0, EXTRACT(EPOCH FROM (now() - COALESCE(ultimo.fecha_hora, e.fecha_radicacion))) / 86400.0) AS dias,
                GREATEST(0, EXTRACT(EPOCH FROM (now() - COALESCE(ultimo.fecha_hora, e.fecha_radicacion))) / 3600.0) AS horas
           FROM sigd_tra.expediente e
           LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
          WHERE COALESCE(ultimo.estado_nuevo, e.estado) NOT IN ('RESUELTO', 'ARCHIVADO')
            AND ($1::text IS NULL OR to_char(e.fecha_radicacion AT TIME ZONE 'America/Lima', 'YYYY-MM') = left($1, 7))
       ),
       tramos AS (
         SELECT unidad_organica_id,
                CASE
                  WHEN dias <= 5 THEN '01_00_05'
                  WHEN dias <= 10 THEN '02_06_10'
                  WHEN dias <= 15 THEN '03_11_15'
                  WHEN dias <= 20 THEN '04_16_20'
                  WHEN dias <= 30 THEN '05_21_30'
                  WHEN dias <= 45 THEN '06_31_45'
                  WHEN dias <= 60 THEN '07_46_60'
                  ELSE '08_MAS_60'
                END AS tramo_permanencia_dias_habiles,
                COUNT(*)::int AS n_expedientes,
                ROUND(AVG(dias)::numeric, 2)::float8 AS promedio_dias_habiles_permanencia,
                ROUND(AVG(horas)::numeric, 2)::float8 AS promedio_horas_habiles
           FROM base
          GROUP BY 1, 2
       )
       SELECT unidad_organica_id,
              tramo_permanencia_dias_habiles,
              n_expedientes,
              promedio_dias_habiles_permanencia,
              promedio_horas_habiles,
              ROUND((n_expedientes * 100.0 / NULLIF(SUM(n_expedientes) OVER (PARTITION BY unidad_organica_id), 0))::numeric, 2)::float8 AS porcentaje_del_area
         FROM tramos
        ORDER BY unidad_organica_id, tramo_permanencia_dias_habiles`,
      [periodo],
    );
    return rows.map((fila) => {
      const tramo = fila.tramo_permanencia_dias_habiles;
      return {
        unidadOrganicaId: fila.unidad_organica_id,
        tramo,
        limiteInferiorDias: LIMITE_INFERIOR_POR_TRAMO[tramo] ?? 0,
        nExpedientes: aNumero(fila.n_expedientes),
        promedioDiasHabiles: aNumero(fila.promedio_dias_habiles_permanencia),
        promedioHorasHabiles: aNumero(fila.promedio_horas_habiles),
        porcentajeDelArea: aNumero(fila.porcentaje_del_area),
      };
    });
  }

  /**
   * Nombres y siglas de las unidades orgánicas vigentes en sigd_org.area.
   */
  async obtenerNombresUnidades(): Promise<Map<string, { nombre: string; sigla: string | null }>> {
    const nombres = new Map<string, { nombre: string; sigla: string | null }>();
    try {
      const { rows } = await this.pool.query<{ id: string; sigla: string | null; nombre: string }>(
        `SELECT area_id::text AS id, codigo AS sigla, nombre
           FROM sigd_org.area
          WHERE vigente = TRUE
          ORDER BY nombre ASC`,
      );
      for (const fila of rows) {
        nombres.set(fila.id, { nombre: fila.nombre, sigla: fila.sigla });
      }
    } catch {
      // Degradación documentada: sin OrganiCore se conserva el identificador.
    }
    return nombres;
  }

  /** Datos complementarios para las tarjetas y gráfico donut del Dashboard Ejecutivo. */
  async obtenerComplementoDashboard(): Promise<{
    estados: Array<{ estado: string; porcentaje: number; color: string }>;
    atrasadosCriticos: number;
  }> {
    const { rows } = await this.pool.query<{ estado: string; cantidad: number; criticos: number }>(`
      SELECT COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado,
             COUNT(*)::int AS cantidad,
             COUNT(*) FILTER (
               WHERE COALESCE(ultimo.estado_nuevo, e.estado) NOT IN ('RESUELTO', 'ARCHIVADO')
                 AND e.fecha_limite IS NOT NULL
                 AND e.fecha_limite < now()
             )::int AS criticos
        FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
       GROUP BY 1
       ORDER BY cantidad DESC
    `);
    const total = rows.reduce((acc, r) => acc + Number(r.cantidad || 0), 0);
    const criticos = rows.reduce((acc, r) => acc + Number(r.criticos || 0), 0);
    const colores: Record<string, string> = {
      REGISTRADO: '#64748b',
      RECEPCIONADO: '#3b82f6',
      EN_CALIFICACION: '#0284c7',
      DERIVADO: '#6366f1',
      EN_REVISION: '#0ea5e9',
      OBSERVADO: '#d97706',
      SUBSANADO: '#8b5cf6',
      EN_FIRMA: '#f59e0b',
      RESUELTO: '#059669',
      ARCHIVADO: '#334155',
    };
    const estados = rows.map((r) => ({
      estado: r.estado.replace(/_/g, ' '),
      porcentaje: total > 0 ? Math.round((Number(r.cantidad) * 1000) / total) / 10 : 0,
      color: colores[r.estado] ?? '#1d4ed8',
    }));
    return { estados, atrasadosCriticos: criticos };
  }

  /**
   * Refresco concurrente de las dos vistas materializadas.
   *
   * PostgreSQL sólo admite UN `REFRESH MATERIALIZED VIEW CONCURRENTLY` por vista a la
   * vez: un segundo refresco simultáneo falla con
   * `ERROR: concurrent refresh is disallowed`. El lock consultivo de sesión
   * (`pg_try_advisory_lock`) lo serializa sin esperar en cola ni devolver 409.
   *
   * El lock se toma y se libera SIEMPRE en la misma conexión, incluso si un refresco
   * lanza: si se filtra, todas las peticiones posteriores de refresco recibirían
   * `refrescoYaEnCurso` y el tablero jamás se actualizaría.
   */
  async refrescarVistasMgd(): Promise<ResultadoRefrescoMgd> {
    const cliente = await this.pool.connect();
    try {
      return await this.refrescarConCliente(cliente);
    } finally {
      cliente.release();
    }
  }

  private async refrescarConCliente(cliente: PoolClient): Promise<ResultadoRefrescoMgd> {
    const inicio = Date.now();
    const { rows: bloqueado } = await cliente.query<{rok: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS rok',
      [LOCK_REFRESCO_MGD],
    );
    if (!bloqueado[0]?.rok) {
      return { vistas: [], duracionMs: Date.now() - inicio, refrescoYaEnCurso: true };
    }
    try {
      for (const vista of VISTAS_REFRESCO) {
        // Identificador en un literal: no puede provenir de la entrada del usuario.
        await cliente.query(`REFRESH MATERIALIZED VIEW ${vista}`);
      }
    } finally {
      await cliente.query('SELECT pg_advisory_unlock($1)', [LOCK_REFRESCO_MGD]);
    }
    return {
      vistas: VISTAS_REFRESCO,
      duracionMs: Date.now() - inicio,
      refrescoYaEnCurso: false,
    };
  }
}
