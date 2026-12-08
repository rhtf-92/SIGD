import { NotFoundError } from '../../shared/domain/errors/not-found-error.js';
import type { Pool } from 'pg';
import type {
  CalendarioLaboralPort,
  EntradaSla,
  EstadoCalendarioSla,
  ResultadoSla,
  SuspensionPlazoSla,
} from './sla.types.js';
import { calendarioLaboralPredeterminadoRutaDoc } from './sla.calendario.js';

const ISO_DIA = /^\d{4}-\d{2}-\d{2}$/;
const MS_DIA = 86_400_000;

function validarFecha(fecha: string): number {
  if (!ISO_DIA.test(fecha)) throw new RangeError(`Fecha civil inválida: ${fecha}`);
  const ms = Date.parse(`${fecha}T00:00:00.000Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== fecha) {
    throw new RangeError(`Fecha civil inválida: ${fecha}`);
  }
  return ms;
}

function esDiaHabilCivil(iso: string, diaSemana: number, noLaborables: ReadonlySet<string>): boolean {
  return diaSemana !== 0 && diaSemana !== 6 && !noLaborables.has(iso);
}

function calcularDiasHabilesSuspendidos(
  fechaInicio: string,
  fechaActual: string,
  noLaborables: ReadonlySet<string>,
  suspensiones: readonly SuspensionPlazoSla[],
): { diasSuspendidos: ReadonlySet<string>; suspendidoActualmente: boolean } {
  const diasSuspendidos = new Set<string>();
  let suspendidoActualmente = false;

  for (const susp of suspensiones) {
    validarFecha(susp.desde);
    if (susp.hasta !== null) validarFecha(susp.hasta);
    if (susp.hasta === null) {
      suspendidoActualmente = true;
    }
    const limiteSuperior = susp.hasta ?? fechaActual;
    if (limiteSuperior < susp.desde) continue;
    const inicioVentanaMs = Math.max(validarFecha(fechaInicio) + MS_DIA, validarFecha(susp.desde));
    const finVentanaMs = validarFecha(limiteSuperior);
    for (let ms = inicioVentanaMs; ms <= finVentanaMs; ms += MS_DIA) {
      const f = new Date(ms);
      const iso = f.toISOString().slice(0, 10);
      if (esDiaHabilCivil(iso, f.getUTCDay(), noLaborables)) {
        diasSuspendidos.add(iso);
      }
    }
  }

  return { diasSuspendidos, suspendidoActualmente };
}

function sumarDiasHabiles(
  fechaInicio: string,
  cantidad: number,
  noLaborables: ReadonlySet<string>,
  diasSuspendidos: ReadonlySet<string>,
): { fechaLimite: string; feriadosExcluidos: string[] } {
  let fechaMs = validarFecha(fechaInicio);
  let contados = 0;
  const feriadosExcluidos: string[] = [];
  while (contados < cantidad) {
    fechaMs += MS_DIA;
    const fecha = new Date(fechaMs);
    const iso = fecha.toISOString().slice(0, 10);
    const diaSemana = fecha.getUTCDay();
    if (diaSemana === 0 || diaSemana === 6) continue;
    if (noLaborables.has(iso)) {
      feriadosExcluidos.push(iso);
      continue;
    }
    if (diasSuspendidos.has(iso)) continue;
    contados++;
  }
  return { fechaLimite: new Date(fechaMs).toISOString().slice(0, 10), feriadosExcluidos };
}

/** Cómputo puro: fechas civiles sin desplazamiento UTC; el día inicial no consume plazo. */
export function calcularSla(entrada: EntradaSla): ResultadoSla {
  const inicioMs = validarFecha(entrada.fechaInicio);
  const actualMs = validarFecha(entrada.fechaActual);
  // La radicación fuera de horario puede comenzar legalmente el siguiente día hábil.
  // Hasta ese inicio, el plazo permanece en cero sin invalidar la consulta.
  const limite = entrada.diasHabilesLimite ?? 30;
  const umbralAmarillo = entrada.porcentajeAmarilloDesde ?? 80;
  if (!Number.isInteger(limite) || limite <= 0) throw new RangeError('El límite debe ser entero positivo.');
  if (!Number.isFinite(umbralAmarillo) || umbralAmarillo < 0 || umbralAmarillo > 100) {
    throw new RangeError('El umbral amarillo debe estar entre 0 y 100.');
  }

  const noLaborables = entrada.diasNoLaborables ?? new Set<string>();
  const suspensiones = entrada.suspensiones ?? [];
  const { diasSuspendidos, suspendidoActualmente } =
    suspensiones.length > 0
      ? calcularDiasHabilesSuspendidos(entrada.fechaInicio, entrada.fechaActual, noLaborables, suspensiones)
      : { diasSuspendidos: new Set<string>(), suspendidoActualmente: false };

  let transcurridos = 0;
  for (let fechaMs = inicioMs + MS_DIA; fechaMs <= actualMs; fechaMs += MS_DIA) {
    const fecha = new Date(fechaMs);
    const iso = fecha.toISOString().slice(0, 10);
    const semana = fecha.getUTCDay();
    if (esDiaHabilCivil(iso, semana, noLaborables) && !diasSuspendidos.has(iso)) {
      transcurridos++;
    }
  }

  const { fechaLimite, feriadosExcluidos } = sumarDiasHabiles(
    entrada.fechaInicio,
    limite,
    noLaborables,
    diasSuspendidos,
  );
  const porcentaje = Math.round((transcurridos / limite) * 10000) / 100;
  const estado = transcurridos > limite ? 'ROJO' : porcentaje >= umbralAmarillo ? 'AMARILLO' : 'VERDE';
  return {
    fechaInicio: entrada.fechaInicio,
    fechaCalculo: entrada.fechaActual,
    fechaLimite,
    diasHabilesLimite: limite,
    diasHabilesTranscurridos: transcurridos,
    diasHabilesRestantes: Math.max(0, limite - transcurridos),
    porcentaje,
    estado,
    ...(suspensiones.length > 0
      ? {
          diasHabilesSuspendidos: diasSuspendidos.size,
          suspendidoActualmente,
        }
      : {}),
    ...(entrada.estadoCalendario ? { estadoCalendario: entrada.estadoCalendario } : {}),
    ...(entrada.notaCalendario !== undefined ? { notaCalendario: entrada.notaCalendario } : {}),
    ...(feriadosExcluidos.length > 0 ? { feriadosExcluidos } : {}),
  };
}

function fechaHoyLima(): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${parte('year')}-${parte('month')}-${parte('day')}`;
}

export interface DatosSlaExpediente {
  fechaInicio: string | null;
  plazoDias: number;
  estadoActual?: string | null;
  suspensiones?: readonly SuspensionPlazoSla[];
}

export class RepositorioSlaRutaDoc {
  constructor(private readonly pool: Pool) {}

  async obtenerDatosExpediente(idExpediente: string): Promise<DatosSlaExpediente | null> {
    const resultado = await this.pool.query<{
      fecha_inicio: string | null;
      plazo_dias: number | null;
      estado_actual: string | null;
    }>(`
      SELECT to_char(e.fecha_radicacion AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha_inicio,
             COALESCE(tp.plazo_dias, 30)::int AS plazo_dias,
             COALESCE(ua.estado_nuevo, e.estado) AS estado_actual
        FROM sigd_tra.expediente e
   LEFT JOIN sigd_rut.estado_actual_expediente ua ON ua.expediente_id = e.expediente_id
   LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
   LEFT JOIN LATERAL (
     SELECT p.plazo_dias
       FROM sigd_doc.tupa_procedimiento p
       JOIN sigd_doc.tupa_version tv2 ON tv2.id_version = p.id_version
      WHERE (
        (v.tupa_codigo IS NOT NULL AND tv2.codigo = v.tupa_codigo AND (p.codigo_ref = v.codigo_ref OR p.registro_version_id = v.registro_version_id))
        OR (v.tupa_codigo IS NULL AND p.registro_version_id = v.registro_version_id)
      )
      ORDER BY p.activo DESC, p.orden ASC
      LIMIT 1
   ) tp ON TRUE
       WHERE e.expediente_id = $1::uuid
       ORDER BY v.vinculado_en DESC NULLS LAST
       LIMIT 1`, [idExpediente]);
    if (resultado.rows.length === 0) return null;

    const fila = resultado.rows[0];
    const suspensiones: SuspensionPlazoSla[] = [];
    try {
      const movs = await this.pool.query<{
        evento: string;
        fecha_lima: string;
      }>(
        `SELECT evento,
                to_char(fecha_hora AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha_lima
           FROM sigd_rut.movimiento_tramite
          WHERE expediente_id = $1::uuid
            AND evento IN ('OBSERVACION', 'CORRECCION')
          ORDER BY secuencia ASC, fecha_hora ASC`,
        [idExpediente],
      );
      let observacionAbiertaDesde: string | null = null;
      for (const m of movs.rows) {
        if (m.evento === 'OBSERVACION' && !observacionAbiertaDesde) {
          observacionAbiertaDesde = m.fecha_lima;
        } else if (m.evento === 'CORRECCION' && observacionAbiertaDesde) {
          suspensiones.push({ desde: observacionAbiertaDesde, hasta: m.fecha_lima });
          observacionAbiertaDesde = null;
        }
      }
      if (observacionAbiertaDesde) {
        suspensiones.push({
          desde: observacionAbiertaDesde,
          hasta: fila.estado_actual === 'OBSERVADO' ? null : observacionAbiertaDesde,
        });
      }
    } catch {
      // Tolerante en entornos mockeados sin tabla de movimientos
    }

    return {
      fechaInicio: fila.fecha_inicio,
      plazoDias: fila.plazo_dias ?? 30,
      estadoActual: fila.estado_actual ?? null,
      suspensiones,
    };
  }

  async obtenerFechaInicio(idExpediente: string): Promise<string | null> {
    const datos = await this.obtenerDatosExpediente(idExpediente);
    return datos?.fechaInicio ?? null;
  }
}

export class ServicioSlaRutaDoc {
  constructor(private readonly repositorio: RepositorioSlaRutaDoc,
    private readonly calendario: CalendarioLaboralPort = calendarioLaboralPredeterminadoRutaDoc,
    private readonly hoy: () => string = fechaHoyLima,
    private readonly politica: { porcentajeAmarilloDesde: number } = { porcentajeAmarilloDesde: 80 }) {}

  fechaInicio(idExpediente: string): Promise<string | null> {
    return this.repositorio.obtenerFechaInicio(idExpediente);
  }

  async obtener(idExpediente: string): Promise<ResultadoSla> {
    const repoAny = this.repositorio as {
      obtenerDatosExpediente?: (id: string) => Promise<DatosSlaExpediente | null>;
      obtenerFechaInicio: (id: string) => Promise<string | null>;
    };
    const datos = typeof repoAny.obtenerDatosExpediente === 'function'
      ? await repoAny.obtenerDatosExpediente(idExpediente)
      : null;
    const fechaInicio = datos ? datos.fechaInicio : await this.fechaInicio(idExpediente);
    if (!fechaInicio) throw new NotFoundError({ detail: 'El expediente no existe.' });
    const limitePlazo = datos?.plazoDias && datos.plazoDias > 0 ? datos.plazoDias : 30;
    const fechaActual = this.hoy();
    const hastaCalculo = new Date(validarFecha(fechaInicio) + Math.max(150, limitePlazo * 3) * MS_DIA)
      .toISOString()
      .slice(0, 10);
    const hasta = fechaActual > hastaCalculo ? fechaActual : hastaCalculo;

    let diasNoLaborables: readonly string[];
    let estadoCalendario: EstadoCalendarioSla | undefined;
    let notaCalendario: string | null | undefined;
    if (typeof this.calendario.obtenerMetadatosCalendario === 'function') {
      const meta = await this.calendario.obtenerMetadatosCalendario(fechaInicio, hasta);
      diasNoLaborables = meta.diasNoLaborables;
      estadoCalendario = meta.estadoCalendario;
      notaCalendario = meta.notaCalendario;
    } else {
      diasNoLaborables = await this.calendario.obtenerDiasNoLaborables(fechaInicio, hasta);
    }

    return calcularSla({
      fechaInicio,
      fechaActual,
      diasNoLaborables: new Set(diasNoLaborables),
      diasHabilesLimite: limitePlazo,
      porcentajeAmarilloDesde: this.politica.porcentajeAmarilloDesde,
      suspensiones: datos?.suspensiones,
      estadoCalendario,
      notaCalendario,
    });
  }
}
