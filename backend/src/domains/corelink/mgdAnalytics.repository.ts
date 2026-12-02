/**
 * SIGD · IESTP "Suiza" (Pucallpa) — Núcleo 00 CoreLink
 * Motor Analítico MGD-PCM/SEGDI · Repositorio analítico.
 *
 * Tarea: T-BE-CL-12 (lectura analítica de alta velocidad) y T-BE-CL-10.
 *
 * Los indicadores y tendencias se leen de la vista viva
 * `sigd_tra.vw_mgd_expediente_base`, para reflejar inmediatamente los expedientes
 * y estados que aparecen en Bandeja. La retención sigue leyendo su vista
 * materializada, cuyo refresco es una operación administrativa independiente.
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
 * KPIs y después la retención, para que los consumidores de ambas vistas no lean
 * datos de retención más nuevos que los contadores que la originan.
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

/** Normaliza un período de base (`DATE`) o su formato `YYYY-MM` de la consulta. */
function aTextoPeriodo(valor: unknown): string | null {
  if (typeof valor === 'string') return valor.slice(0, 10);
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return null;
}

interface FilaContadores {
  periodo: string | null;
  actualizado_en: Date | string | null;
  n_radicados: unknown;
  n_pendientes: unknown;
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
 * Agregados directos sobre la vista viva compartida por el resumen y las tendencias.
 */
const CONTADORES_AGREGADOS = `
         COUNT(*) AS n_radicados,
         COUNT(*) FILTER (WHERE pestana = 'PENDIENTES') AS n_pendientes,
         COUNT(*) FILTER (WHERE estado_actual = 'RESUELTO') AS n_atendidos,
         COUNT(*) FILTER (WHERE estado_actual = 'ARCHIVADO') AS n_archivados,
         COUNT(*) FILTER (WHERE es_resuelto) AS n_resueltos,
         COUNT(*) FILTER (WHERE es_en_tramite) AS n_en_tramite,
         COUNT(*) FILTER (WHERE es_observado) AS n_observados,
         COUNT(*) FILTER (WHERE es_resuelto AND dias_habiles_permanencia <= 30)
           AS n_resueltos_dentro_plazo,
         COALESCE(SUM(horas_habiles_atencion) FILTER (WHERE es_resuelto), 0) AS horas_habiles_suma`;

export class RepositorioMgdAnalytics {
  constructor(private readonly pool: Pool) {}

  /** Contadores consolidados de la vista viva que satisfacen los filtros indicados. */
  async obtenerContadores(
    periodo: string | null,
    periodoDesde: string | null = null,
    periodoHasta: string | null = null,
    unidadOrganicaId: string | null = null,
  ): Promise<ContadoresPeriodo[]> {
    const sql = `SELECT to_char(MIN(periodo), 'YYYY-MM') AS periodo,
                        CURRENT_TIMESTAMP AS actualizado_en,
                        ${CONTADORES_AGREGADOS}
                   FROM sigd_tra.vw_mgd_expediente_base
                  WHERE ($1::date IS NULL OR periodo = $1::date)
                    AND ($2::date IS NULL OR periodo >= $2::date)
                    AND ($3::date IS NULL OR periodo <= $3::date)
                    AND ($4::text IS NULL OR unidad_organica_id = $4::text)`;

    const valores = [
      periodo ? `${periodo}-01` : null,
      periodoDesde ? `${periodoDesde}-01` : null,
      periodoHasta ? `${periodoHasta}-01` : null,
      unidadOrganicaId,
    ];
    const { rows } = await this.pool.query<FilaContadores>(sql, valores);
    if (rows.length === 0) return [];
    return rows.map((fila) => ({
      periodo: aTextoPeriodo(fila.periodo),
      actualizadoEn: fila.actualizado_en instanceof Date
        ? fila.actualizado_en.toISOString()
        : typeof fila.actualizado_en === 'string' ? fila.actualizado_en : null,
      contadores: {
        nRadicados: aNumero(fila.n_radicados),
        nPendientes: aNumero(fila.n_pendientes),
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
  async obtenerTendencias(
    anio: number,
    unidadOrganicaId: string | null = null,
  ): Promise<ContadoresMes[]> {
    const { rows } = await this.pool.query<FilaContadores>(
      `SELECT to_char(periodo, 'YYYY-MM') AS periodo,
              CURRENT_TIMESTAMP AS actualizado_en,
              ${CONTADORES_AGREGADOS}
         FROM sigd_tra.vw_mgd_expediente_base
        WHERE periodo >= $1::date
          AND periodo < $2::date
          AND ($3::text IS NULL OR unidad_organica_id = $3::text)
        GROUP BY periodo
        ORDER BY periodo`,
      [`${anio}-01-01`, `${anio + 1}-01-01`, unidadOrganicaId],
    );
    return rows.flatMap((fila): ContadoresMes[] => {
      const periodo = aTextoPeriodo(fila.periodo);
      // `periodo` es NOT NULL en la vista, así que un `null` aquí indica una fila
      // corrupta. Se descarta en vez de inventar un mes: una serie con un mes
      // desplazado es peor que una serie con un mes de menos.
      if (periodo === null) return [];
      return [{
        periodo,
        contadores: {
          nRadicados: aNumero(fila.n_radicados),
          nPendientes: aNumero(fila.n_pendientes),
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
  async obtenerRetencion(
    periodo: string | null,
    periodoDesde: string | null = null,
    periodoHasta: string | null = null,
    unidadOrganicaId: string | null = null,
  ): Promise<TramoRetencionFila[]> {
    const { rows } = await this.pool.query<FilaRetencion>(
      `SELECT unidad_organica_id,
              tramo_permanencia_dias_habiles,
              n_expedientes,
              promedio_dias_habiles_permanencia,
              promedio_horas_habiles,
              porcentaje_del_area
         FROM sigd_tra.mv_tiempos_retencion_area
        WHERE ($1::date IS NULL OR periodo = $1::date)
          AND ($2::date IS NULL OR periodo >= $2::date)
          AND ($3::date IS NULL OR periodo <= $3::date)
          AND ($4::text IS NULL OR unidad_organica_id = $4::text)
        ORDER BY unidad_organica_id, tramo_permanencia_dias_habiles`,
      [
        periodo ? `${periodo}-01` : null,
        periodoDesde ? `${periodoDesde}-01` : null,
        periodoHasta ? `${periodoHasta}-01` : null,
        unidadOrganicaId,
      ],
    );
    return rows.map((fila) => {
      const tramo = fila.tramo_permanencia_dias_habiles;
      return {
        unidadOrganicaId: fila.unidad_organica_id,
        tramo,
        // Un tramo desconocido se trata como el más bajo: cuenta como vigente y
        // no como estancado, que es la lectura conservadora para un semáforo.
        limiteInferiorDias: LIMITE_INFERIOR_POR_TRAMO[tramo] ?? 0,
        nExpedientes: aNumero(fila.n_expedientes),
        promedioDiasHabiles: aNumero(fila.promedio_dias_habiles_permanencia),
        promedioHorasHabiles: aNumero(fila.promedio_horas_habiles),
        porcentajeDelArea: aNumero(fila.porcentaje_del_area),
      };
    });
  }

  /**
   * Nombres y siglas/códigos de las unidades orgánicas, para enriquecer el ranking.
   *
   * `sigd_org.unidad_organica` es una tabla opcional de OrganiCore que no forma
   * parte del pipeline ejecutable de migraciones. La tabla orgánica instalada por
   * dicho pipeline es `sigd_org.area`, cuyos `area_id` son exactamente los
   * `unidad_organica_id` de las vistas materializadas. Se consultan ambas: primero
   * `area` (fuente real disponible) y después `unidad_organica` (cuando el
   * despliegue la haya instalado) sin sobrescribir un nombre ya resuelto.
   *
   * Si ninguna existe se devuelve el mapa vacío y el servicio conserva el
   * identificador: un tablero sin siglas es un defecto cosmético; uno que devuelve
   * 500 porque falta una tabla auxiliar no lo es.
   */
  async obtenerNombresUnidades(): Promise<Map<string, { nombre: string; sigla: string | null }>> {
    const nombres = new Map<string, { nombre: string; sigla: string | null }>();
    const consultas = [
      `SELECT area_id::text AS id, codigo AS sigla, nombre
         FROM sigd_org.area`,
      `SELECT id::text AS id, sigla, nombre
         FROM sigd_org.unidad_organica`,
    ];

    for (const sql of consultas) {
      try {
        const { rows } = await this.pool.query<{ id: string; sigla: string | null; nombre: string }>(
          sql,
        );
        for (const fila of rows) {
          if (nombres.has(fila.id)) continue;
          nombres.set(fila.id, {
            nombre: fila.nombre,
            sigla: fila.sigla ?? null,
          });
        }
      } catch {
        // La fuente opcional no existe en este despliegue: se prueba la siguiente.
      }
    }
    return nombres;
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
        await cliente.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${vista}`);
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
