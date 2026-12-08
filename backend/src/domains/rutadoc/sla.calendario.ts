import type { Pool } from 'pg';
import type { CalendarioLaboralPort, MetadatosCalendarioSla } from './sla.types.js';
import { listarFeriadosLegalesPeruRango } from './feriadosPeru.util.js';

export interface FechaAnualNoLaborable {
  mes: number;
  dia: number;
}

export interface ConfiguracionCalendarioRutaDoc {
  /** Fechas civiles extraordinarias configuradas por la institución. */
  diasNoLaborables?: readonly string[];
  /** Fechas anuales adicionales, configurables sin acoplarlas al motor SLA. */
  fechasAnuales?: readonly FechaAnualNoLaborable[];
  /** Permite desactivar feriados nacionales en tests sintéticos aislados (por defecto true). */
  incluirFeriadosNacionalesPeru?: boolean;
}

const NOTA_CALENDARIO_PROVISIONAL =
  'Calendario referencial con feriados nacionales del Perú (D. Leg. N.° 713, Leyes 31381, 31530, 31788 y 31822) y regionales de Ucayali (Ley 29001). Pendiente de aprobación institucional para días no laborables compensables o feriados internos adicionales.';

function validarRangoIso(desde: string, hasta: string): { inicio: number; fin: number } {
  const inicio = Date.parse(`${desde}T00:00:00.000Z`);
  const fin = Date.parse(`${hasta}T00:00:00.000Z`);
  if (
    !Number.isFinite(inicio) ||
    !Number.isFinite(fin) ||
    inicio > fin ||
    new Date(inicio).toISOString().slice(0, 10) !== desde ||
    new Date(fin).toISOString().slice(0, 10) !== hasta
  ) {
    throw new RangeError('El rango del calendario debe contener fechas ISO válidas y ordenadas.');
  }
  return { inicio, fin };
}

/** Calendario local RutaDoc con feriados nacionales del Perú + Ucayali. */
export class CalendarioLaboralRutaDoc implements CalendarioLaboralPort {
  private readonly fechas: ReadonlySet<string>;
  private readonly anuales: readonly FechaAnualNoLaborable[];
  private readonly incluirNacionales: boolean;

  constructor(configuracion: ConfiguracionCalendarioRutaDoc = {}) {
    this.fechas = new Set(configuracion.diasNoLaborables ?? []);
    this.anuales = configuracion.fechasAnuales ?? [];
    this.incluirNacionales = configuracion.incluirFeriadosNacionalesPeru ?? true;

    for (const fecha of this.fechas) {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(fecha) ||
        new Date(`${fecha}T00:00:00.000Z`).toISOString().slice(0, 10) !== fecha
      ) {
        throw new RangeError(`Fecha no laborable inválida: ${fecha}`);
      }
    }
    for (const { mes, dia } of this.anuales) {
      if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(dia) || dia < 1 || dia > 31) {
        throw new RangeError(`Fecha anual no laborable inválida: ${mes}-${dia}`);
      }
    }
  }

  async obtenerDiasNoLaborables(desde: string, hasta: string): Promise<readonly string[]> {
    const { inicio, fin } = validarRangoIso(desde, hasta);
    const resultado = new Set<string>(
      this.incluirNacionales ? listarFeriadosLegalesPeruRango(desde, hasta, true) : [],
    );

    for (const fecha of this.fechas) {
      if (fecha >= desde && fecha <= hasta) resultado.add(fecha);
    }

    const primerAnio = new Date(inicio).getUTCFullYear();
    const ultimoAnio = new Date(fin).getUTCFullYear();
    for (let anio = primerAnio; anio <= ultimoAnio; anio++) {
      for (const { mes, dia } of this.anuales) {
        const ms = Date.UTC(anio, mes - 1, dia);
        const fecha = new Date(ms).toISOString().slice(0, 10);
        if (new Date(ms).getUTCMonth() === mes - 1 && fecha >= desde && fecha <= hasta) resultado.add(fecha);
      }
    }
    return [...resultado].sort();
  }

  async obtenerMetadatosCalendario(desde: string, hasta: string): Promise<MetadatosCalendarioSla> {
    const diasNoLaborables = await this.obtenerDiasNoLaborables(desde, hasta);
    return {
      diasNoLaborables,
      estadoCalendario: 'PROVISIONAL_BASE_LEGAL_PERU',
      notaCalendario: NOTA_CALENDARIO_PROVISIONAL,
    };
  }
}

/**
 * Calendario laboral conectado a `sigd_org.calendario_laboral` y respaldado por la base legal
 * de feriados nacionales del Perú. Respeta `es_laborable = true` como habilitación excepcional.
 */
export class CalendarioLaboralPostgresRutaDoc implements CalendarioLaboralPort {
  constructor(private readonly pool: Pool) {}

  async obtenerDiasNoLaborables(desde: string, hasta: string): Promise<readonly string[]> {
    const meta = await this.obtenerMetadatosCalendario(desde, hasta);
    return meta.diasNoLaborables;
  }

  async obtenerMetadatosCalendario(desde: string, hasta: string): Promise<MetadatosCalendarioSla> {
    validarRangoIso(desde, hasta);
    const noLaborables = new Set<string>(listarFeriadosLegalesPeruRango(desde, hasta, true));
    let tieneNacionalesOficialesEnBd = false;

    try {
      const res = await this.pool.query<{
        fecha: string;
        es_laborable: boolean;
        es_feriado: boolean | null;
        tipo_feriado: string | null;
      }>(
        `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha,
                es_laborable,
                es_feriado,
                tipo_feriado
           FROM sigd_org.calendario_laboral
          WHERE activo = TRUE
            AND fecha BETWEEN $1::date AND $2::date
          ORDER BY fecha ASC, es_laborable ASC`,
        [desde, hasta],
      );

      for (const row of res.rows) {
        if (row.tipo_feriado === 'NACIONAL') {
          tieneNacionalesOficialesEnBd = true;
        }
        if (row.fecha < desde || row.fecha > hasta) {
          continue;
        }
        if (row.es_laborable === true) {
          // Prevalece habilitación laborable excepcional (misma regla que organigrama/calendario)
          noLaborables.delete(row.fecha);
        } else if (row.es_laborable === false || row.es_feriado === true) {
          noLaborables.add(row.fecha);
        }
      }
    } catch {
      // Tolerante si la consulta falla o no existe tabla en entorno aislado; conserva base legal nacional.
    }

    return {
      diasNoLaborables: [...noLaborables].sort(),
      estadoCalendario: tieneNacionalesOficialesEnBd
        ? 'OFICIAL_INSTITUCIONAL'
        : 'PROVISIONAL_BASE_LEGAL_PERU',
      notaCalendario: tieneNacionalesOficialesEnBd ? null : NOTA_CALENDARIO_PROVISIONAL,
    };
  }
}

export const calendarioLaboralPredeterminadoRutaDoc: CalendarioLaboralPort =
  new CalendarioLaboralRutaDoc();
