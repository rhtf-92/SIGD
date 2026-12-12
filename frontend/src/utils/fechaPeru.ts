/**
 * Utilitario centralizado de fecha y hora institucional (Perú · America/Lima).
 * Mantiene intactos los timestamps ISO almacenados y evita desplazamientos manuales.
 */

export const ZONA_HORARIA_PERU = 'America/Lima';

const fmtFecha = new Intl.DateTimeFormat('es-PE', {
  timeZone: ZONA_HORARIA_PERU,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const fmtHora = new Intl.DateTimeFormat('es-PE', {
  timeZone: ZONA_HORARIA_PERU,
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

function parsearFecha(valor: Date | string | number | null | undefined): Date | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const d = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Ejemplo: "6 de diciembre de 2026" */
export function formatearFechaPeru(valor: Date | string | number | null | undefined): string {
  const d = parsearFecha(valor);
  if (!d) return '—';
  return fmtFecha.format(d);
}

/** Ejemplo: "03:50 p. m." */
export function formatearHoraPeru(valor: Date | string | number | null | undefined): string {
  const d = parsearFecha(valor);
  if (!d) return '—';
  return fmtHora.format(d).replace(/\s+/g, ' ').trim();
}

/** Ejemplo: "6 de diciembre de 2026 · 03:50 p. m." */
export function formatearFechaHoraPeru(valor: Date | string | number | null | undefined): string {
  const d = parsearFecha(valor);
  if (!d) return '—';
  return `${formatearFechaPeru(d)} · ${formatearHoraPeru(d)}`;
}
