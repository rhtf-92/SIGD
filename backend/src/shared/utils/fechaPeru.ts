/**
 * Utilitario institucional centralizado de fecha y hora para Perú (America/Lima).
 * Nunca aplica desplazamientos manuales de +/- 5 horas; preserva el instante UTC
 * y formatea en español legible usando IANA timezone `America/Lima`.
 */

export const ZONA_HORARIA_PERU = 'America/Lima';

const fmtFechaPeru = new Intl.DateTimeFormat('es-PE', {
  timeZone: ZONA_HORARIA_PERU,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const fmtHoraPeru = new Intl.DateTimeFormat('es-PE', {
  timeZone: ZONA_HORARIA_PERU,
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

function parsearFechaSegura(valor: Date | string | number | null | undefined): Date | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const fecha = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

export function formatearFechaPeru(valor: Date | string | number | null | undefined): string {
  const d = parsearFechaSegura(valor);
  if (!d) return '—';
  return fmtFechaPeru.format(d);
}

export function formatearHoraPeru(valor: Date | string | number | null | undefined): string {
  const d = parsearFechaSegura(valor);
  if (!d) return '—';
  return fmtHoraPeru.format(d).replace(/\s+/g, ' ').trim();
}

export function formatearFechaHoraPeru(valor: Date | string | number | null | undefined): string {
  const d = parsearFechaSegura(valor);
  if (!d) return '—';
  return `${formatearFechaPeru(d)} · ${formatearHoraPeru(d)}`;
}

/**
 * Devuelve el año calendario vigente en Perú (America/Lima), evitando desfases UTC
 * entre las 19:00 y 23:59 del 31 de diciembre.
 */
export function obtenerAnioPeru(fecha: Date = new Date()): number {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA_PERU,
    year: 'numeric',
  }).formatToParts(fecha);
  const anio = Number(partes.find((p) => p.type === 'year')?.value);
  return Number.isFinite(anio) && anio >= 2000 ? anio : fecha.getUTCFullYear();
}

/**
 * Devuelve fecha YYYY-MM-DD vigente en Perú (America/Lima).
 */
export function obtenerFechaIsoPeru(fecha: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA_PERU,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);
}
