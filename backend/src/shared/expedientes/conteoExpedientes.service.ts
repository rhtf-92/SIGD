import type { Pool, PoolClient } from 'pg';
import {
  ESTADOS_POR_PESTANA,
  type ContadoresRutaDoc,
  type PestanaRutaDoc,
} from '../../domains/rutadoc/rutadoc.types.js';
import type { EstadoRutaDoc } from '../../domains/rutadoc/rutadoc.fsm.js';

export const UNIDAD_SIN_CLASIFICAR = 'SIN_AREA';

export const ESTADOS_EXPEDIENTE_CANONICOS: readonly EstadoRutaDoc[] = [
  'REGISTRADO',
  'RECEPCIONADO',
  'EN_CALIFICACION',
  'DERIVADO',
  'EN_REVISION',
  'OBSERVADO',
  'SUBSANADO',
  'EN_FIRMA',
  'RESUELTO',
  'ARCHIVADO',
];

export interface FiltrosConteoExpedientes {
  terminoBusqueda?: string | null;
  areaId?: string | null;
  unidadOrganicaId?: string | null;
  codigoSerie?: string | null;
  fechaDesde?: string | null;
  fechaHasta?: string | null;
  periodo?: string | null;
  periodoDesde?: string | null;
  periodoHasta?: string | null;
  anio?: number | null;
}

export interface ResultadoConteoExpedientes {
  porEstado: Record<EstadoRutaDoc, number>;
  porPestana: ContadoresRutaDoc;
  total: number;
  pendientes: number;
  enTramite: number;
  derivados: number;
  porFirmar: number;
  atendidos: number;
  archivados: number;
  observados: number;
  resueltos: number;
}

export interface ResultadoConteoMgd extends ResultadoConteoExpedientes {
  nResueltosDentroPlazo: number;
  horasHabilesSuma: number;
  actualizadoEn: string;
}

export interface ConteoMensualExpedientes {
  periodo: string;
  nRadicados: number;
  nAtendidos: number;
  nArchivados: number;
  nObservados: number;
}

type EjecutorSql = Pick<Pool | PoolClient, 'query'>;

export const UNIDAD_ACTUAL_EXPEDIENTE_SQL =
  `COALESCE(NULLIF(ultimo.area_actual_id::text, ''), e.area_destino_id::text, '${UNIDAD_SIN_CLASIFICAR}')`;

export const ESTADO_ACTUAL_EXPEDIENTE_SQL =
  "COALESCE(NULLIF(btrim(ultimo.estado_nuevo), ''), 'REGISTRADO')";

export function fechaIngresoExpedienteSql(conAsientoRegistro: boolean): string {
  if (!conAsientoRegistro) return 'e.fecha_radicacion';
  return `COALESCE(
    (SELECT MIN(ar.fecha_ingreso)
       FROM sigd_tra.asiento_registro ar
      WHERE ar.expediente_id = e.expediente_id
        AND NOT ar.anulado),
    e.fecha_radicacion
  )`;
}

export const COLUMNAS_CONTEO_EXPEDIENTES = ESTADOS_EXPEDIENTE_CANONICOS.map(
  (estado) => `count(*) FILTER (WHERE ${ESTADO_ACTUAL_EXPEDIENTE_SQL} = '${estado}')::integer AS "${estado}"`,
).join(',\n  ');

/** Normaliza el filtro de unidad orgánica, incluyendo alias para "Sin clasificar". */
export function normalizarFiltroUnidad(unidad?: string | null): string | null {
  if (!unidad) return null;
  const limpio = unidad.trim();
  if (!limpio) return null;
  const mayus = limpio.toUpperCase();
  if (
    mayus === 'TODAS' ||
    mayus === 'ALL'
  ) {
    return null;
  }
  if (
    mayus === UNIDAD_SIN_CLASIFICAR ||
    mayus === 'SIN_CLASIFICAR' ||
    mayus === 'SIN_UNIDAD' ||
    mayus === 'NULL'
  ) {
    return UNIDAD_SIN_CLASIFICAR;
  }
  return limpio;
}

function ultimoDiaMes(periodo: string): string {
  const [anioStr, mesStr] = periodo.split('-');
  const anio = Number(anioStr);
  const mes = Number(mesStr);
  return new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
}

/** Resuelve cualquier filtro temporal (periodo, rango mensual, año o fechas) a [fechaDesde, fechaHasta] YYYY-MM-DD. */
export function resolverRangoFechasIngreso(
  filtros: Pick<
    FiltrosConteoExpedientes,
    'fechaDesde' | 'fechaHasta' | 'periodo' | 'periodoDesde' | 'periodoHasta' | 'anio'
  >,
): { fechaDesde: string | null; fechaHasta: string | null } {
  if (filtros.fechaDesde || filtros.fechaHasta) {
    return {
      fechaDesde: filtros.fechaDesde ?? null,
      fechaHasta: filtros.fechaHasta ?? null,
    };
  }
  if (filtros.periodo) {
    return {
      fechaDesde: `${filtros.periodo}-01`,
      fechaHasta: ultimoDiaMes(filtros.periodo),
    };
  }
  if (filtros.periodoDesde && filtros.periodoHasta) {
    return {
      fechaDesde: `${filtros.periodoDesde}-01`,
      fechaHasta: ultimoDiaMes(filtros.periodoHasta),
    };
  }
  if (filtros.anio) {
    return {
      fechaDesde: `${filtros.anio}-01-01`,
      fechaHasta: `${filtros.anio}-12-31`,
    };
  }
  return { fechaDesde: null, fechaHasta: null };
}

/** Construye el SQL canónico de conteo con los mismos 5 parámetros posicionales de RutaDoc. */
export function construirSqlContadoresExpedientes(opciones: {
  conTerminoBusqueda: boolean;
  conAsientoRegistro: boolean;
}): string {
  const fechaIngreso = fechaIngresoExpedienteSql(opciones.conAsientoRegistro);
  const joinsBusqueda = opciones.conTerminoBusqueda
    ? `
    JOIN sigd_tra.tramite t ON t.expediente_id = e.expediente_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
    LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id`
    : '';
  const condicionBusqueda = opciones.conTerminoBusqueda
    ? `($1::text IS NULL OR position(lower($1::text) in lower(e.codigo_expediente || ' ' || t.asunto || ' ' || COALESCE(pn.nombre_completo, pj.razon_social, ''))) > 0)`
    : '$1::text IS NULL';

  return `
    SELECT ${COLUMNAS_CONTEO_EXPEDIENTES}
      FROM sigd_tra.expediente e
      ${joinsBusqueda}
      LEFT JOIN sigd_rut.expediente_clasificacion_ccd ccd ON ccd.expediente_id = e.expediente_id
      LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
     WHERE ${condicionBusqueda}
       AND ($2::text IS NULL OR ${UNIDAD_ACTUAL_EXPEDIENTE_SQL} = $2::text)
       AND ($3::date IS NULL OR ${fechaIngreso} >= ($3::date::timestamp AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE))
       AND ($4::date IS NULL OR ${fechaIngreso} < (($4::date + 1)::timestamp AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE))
       AND ($5::text IS NULL OR ccd.codigo_serie = $5::text)`;
}

function construirResultadoDesdeFila(
  fila: Partial<Record<EstadoRutaDoc, unknown>> = {},
): ResultadoConteoExpedientes {
  const porEstado = {} as Record<EstadoRutaDoc, number>;
  let total = 0;

  for (const estado of ESTADOS_EXPEDIENTE_CANONICOS) {
    const valor = Number(fila[estado] ?? 0);
    const entero = Number.isFinite(valor) ? valor : 0;
    porEstado[estado] = entero;
    total += entero;
  }

  const porPestana = Object.fromEntries(
    (Object.keys(ESTADOS_POR_PESTANA) as PestanaRutaDoc[]).map((pestana) => [
      pestana,
      ESTADOS_POR_PESTANA[pestana].reduce((acc, estado) => acc + porEstado[estado], 0),
    ]),
  ) as ContadoresRutaDoc;

  return {
    porEstado,
    porPestana,
    total,
    pendientes: porPestana.PENDIENTES,
    enTramite: porPestana.EN_TRAMITE,
    derivados: porPestana.DERIVADOS,
    porFirmar: porPestana.POR_FIRMAR,
    atendidos: porPestana.ATENDIDOS,
    archivados: porPestana.ARCHIVADOS,
    observados: porEstado.OBSERVADO,
    resueltos: porEstado.RESUELTO + porEstado.ARCHIVADO,
  };
}

/**
 * Servicio compartido de conteo de expedientes para Dashboard Ejecutivo y Bandeja Operativa.
 * Garantiza una única definición de fecha de ingreso (America/Lima), unidad (incluyendo
 * "Sin clasificar") y estados por pestaña (PENDIENTES = REGISTRADO + RECEPCIONADO + EN_CALIFICACION).
 */
export class ConteoExpedientesService {
  private asientoDisponible: boolean | null = null;

  constructor(private readonly pool: Pool) {}

  async soportaAsientoRegistro(ejecutor: EjecutorSql = this.pool): Promise<boolean> {
    if (this.asientoDisponible !== null) return this.asientoDisponible;
    try {
      const { rows } = await ejecutor.query<{ existe: string | null }>(
        "SELECT to_regclass('sigd_tra.asiento_registro')::text AS existe",
      );
      this.asientoDisponible = Boolean(rows[0]?.existe);
    } catch {
      this.asientoDisponible = false;
    }
    return this.asientoDisponible;
  }

  async contar(
    filtros: FiltrosConteoExpedientes = {},
    cliente?: PoolClient,
  ): Promise<ResultadoConteoExpedientes> {
    const ejecutor: EjecutorSql = cliente ?? this.pool;
    const conAsientoRegistro = await this.soportaAsientoRegistro(ejecutor);
    const termino = filtros.terminoBusqueda?.trim() || null;
    const unidad = normalizarFiltroUnidad(filtros.unidadOrganicaId ?? filtros.areaId);
    const { fechaDesde, fechaHasta } = resolverRangoFechasIngreso(filtros);
    const sql = construirSqlContadoresExpedientes({
      conTerminoBusqueda: Boolean(termino),
      conAsientoRegistro,
    });

    const { rows } = await ejecutor.query<Partial<Record<EstadoRutaDoc, number>>>(sql, [
      termino,
      unidad,
      fechaDesde,
      fechaHasta,
      filtros.codigoSerie ?? null,
    ]);
    return construirResultadoDesdeFila(rows[0]);
  }

  async contarConMetricasMgd(
    filtros: FiltrosConteoExpedientes = {},
    cliente?: PoolClient,
  ): Promise<ResultadoConteoMgd> {
    const ejecutor: EjecutorSql = cliente ?? this.pool;
    const base = await this.contar(filtros, cliente);
    let nResueltosDentroPlazo = 0;
    let horasHabilesSuma = 0;

    if (base.resueltos > 0) {
      try {
        const conAsientoRegistro = await this.soportaAsientoRegistro(ejecutor);
        const fechaIngreso = fechaIngresoExpedienteSql(conAsientoRegistro);
        const unidad = normalizarFiltroUnidad(filtros.unidadOrganicaId ?? filtros.areaId);
        const { fechaDesde, fechaHasta } = resolverRangoFechasIngreso(filtros);
        const codigoSerie = filtros.codigoSerie ?? null;

        const { rows } = await ejecutor.query<{
          n_resueltos_dentro_plazo: unknown;
          horas_habiles_suma: unknown;
        }>(
          `WITH feriados AS (
             SELECT COALESCE(array_agg(c.fecha), ARRAY[]::DATE[]) AS dias
               FROM sigd_org.calendario_laboral c
              WHERE c.es_feriado AND c.activo
           ),
           resueltos AS (
             SELECT e.expediente_id,
                    ${fechaIngreso} AS fecha_ingreso,
                    COALESCE(
                      (SELECT MIN(m.fecha_hora)
                         FROM sigd_rut.movimiento_tramite m
                        WHERE m.expediente_id = e.expediente_id
                          AND m.estado_nuevo IN ('RESUELTO', 'ARCHIVADO')),
                      CURRENT_TIMESTAMP
                    ) AS fecha_resolucion
               FROM sigd_tra.expediente e
               LEFT JOIN sigd_rut.expediente_clasificacion_ccd ccd
                 ON ccd.expediente_id = e.expediente_id
               LEFT JOIN sigd_rut.estado_actual_expediente ultimo
                 ON ultimo.expediente_id = e.expediente_id
              WHERE ${ESTADO_ACTUAL_EXPEDIENTE_SQL} IN ('RESUELTO', 'ARCHIVADO')
                AND ($1::text IS NULL OR ${UNIDAD_ACTUAL_EXPEDIENTE_SQL} = $1::text)
                AND ($2::date IS NULL OR ${fechaIngreso} >= ($2::date::timestamp AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE))
                AND ($3::date IS NULL OR ${fechaIngreso} < (($3::date + 1)::timestamp AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE))
                AND ($4::text IS NULL OR ccd.codigo_serie = $4::text)
           )
           SELECT COUNT(*) FILTER (
                    WHERE sigd_tra.fn_mgd_dias_habiles_entre(r.fecha_ingreso, r.fecha_resolucion, f.dias) <= 30
                  )::integer AS n_resueltos_dentro_plazo,
                  COALESCE(SUM(
                    sigd_tra.fn_mgd_horas_habiles(r.fecha_ingreso, r.fecha_resolucion, f.dias)
                  ), 0) AS horas_habiles_suma
             FROM resueltos r
             CROSS JOIN feriados f`,
          [unidad, fechaDesde, fechaHasta, codigoSerie],
        );
        const fila = rows[0];
        if (fila) {
          nResueltosDentroPlazo = Number(fila.n_resueltos_dentro_plazo ?? 0) || 0;
          horasHabilesSuma = Number(fila.horas_habiles_suma ?? 0) || 0;
        }
      } catch {
        // Si la base efímera de pruebas no instaló funciones MGD, degrada sin fallar el conteo.
      }
    }

    return {
      ...base,
      nResueltosDentroPlazo,
      horasHabilesSuma,
      actualizadoEn: new Date().toISOString(),
    };
  }

  async contarPorMes(
    anio: number,
    unidadOrganicaId?: string | null,
  ): Promise<ConteoMensualExpedientes[]> {
    const conAsientoRegistro = await this.soportaAsientoRegistro();
    const fechaIngreso = fechaIngresoExpedienteSql(conAsientoRegistro);
    const unidad = normalizarFiltroUnidad(unidadOrganicaId);

    const { rows } = await this.pool.query<{
      periodo: string;
      n_radicados: unknown;
      n_atendidos: unknown;
      n_archivados: unknown;
      n_observados: unknown;
    }>(
      `SELECT to_char(date_trunc('month', ${fechaIngreso} AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE)::date, 'YYYY-MM') AS periodo,
              COUNT(*)::integer AS n_radicados,
              COUNT(*) FILTER (WHERE ${ESTADO_ACTUAL_EXPEDIENTE_SQL} = 'RESUELTO')::integer AS n_atendidos,
              COUNT(*) FILTER (WHERE ${ESTADO_ACTUAL_EXPEDIENTE_SQL} = 'ARCHIVADO')::integer AS n_archivados,
              COUNT(*) FILTER (WHERE ${ESTADO_ACTUAL_EXPEDIENTE_SQL} = 'OBSERVADO')::integer AS n_observados
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente ultimo
           ON ultimo.expediente_id = e.expediente_id
        WHERE ${fechaIngreso} >= ($1::date::timestamp AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE)
          AND ${fechaIngreso} < ($2::date::timestamp AT TIME ZONE INTERVAL '-05:00' HOUR TO MINUTE)
          AND ($3::text IS NULL OR ${UNIDAD_ACTUAL_EXPEDIENTE_SQL} = $3::text)
        GROUP BY 1
        ORDER BY 1`,
      [`${anio}-01-01`, `${anio + 1}-01-01`, unidad],
    );

    return rows.map((fila) => ({
      periodo: fila.periodo,
      nRadicados: Number(fila.n_radicados ?? 0) || 0,
      nAtendidos: Number(fila.n_atendidos ?? 0) || 0,
      nArchivados: Number(fila.n_archivados ?? 0) || 0,
      nObservados: Number(fila.n_observados ?? 0) || 0,
    }));
  }
}
