import { createHash } from 'node:crypto';
import { ValidationError } from '../../shared/domain/errors/validation-error.js';
import type { FiltrosRutaDoc, PosicionCursor } from './rutadoc.types.js';

/**
 * UUID en formato canónico (8-4-4-4-12). No se exige versión ni variante,
 * para no rechazar UUID de seeds como 00000000-0000-0000-0000-000000000001.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Versión actual del formato de cursor. v1 usaba IDs BIGINT y queda invalidada. */
const VERSION_CURSOR = 2;

/** Validador genérico de UUID (expedientes, usuarios, movimientos, áreas). */
export function esUuid(valor: unknown): valor is string {
  return typeof valor === 'string' && UUID_RE.test(valor);
}

/** Alias conservado para no romper los llamadores existentes. */
export const esIdExpediente = esUuid;

/** Postgres devuelve los UUID en minúsculas; normalizamos para comparar y paginar de forma estable. */
export function normalizarIdExpediente(valor: string): string {
  return valor.toLowerCase();
}

export function huellaFiltros(filtros: FiltrosRutaDoc): string {
  return createHash('sha256').update(JSON.stringify({
    pestana: filtros.pestana,
    terminoBusqueda: filtros.terminoBusqueda ?? null,
    areaId: filtros.areaId ?? null,
    fechaDesde: filtros.fechaDesde ?? null,
    fechaHasta: filtros.fechaHasta ?? null,
  })).digest('hex');
}

function cursorInvalido(): ValidationError {
  return new ValidationError({ invalidParams: [{ name: 'cursor', reason: 'Cursor inválido o incompatible con los filtros.' }] });
}

/** Base64url de JSON v2. No contiene credenciales ni concede visibilidad. */
export function codificarCursor(posicion: PosicionCursor, filtros: FiltrosRutaDoc): string {
  if (!esUuid(posicion.idExpediente)) throw cursorInvalido();
  return Buffer.from(JSON.stringify({
    v: VERSION_CURSOR,
    fecha_radicacion: posicion.fechaRadicacion,
    id_expediente: normalizarIdExpediente(posicion.idExpediente),
    filtros: huellaFiltros(filtros),
  })).toString('base64url');
}

export function decodificarCursor(valor: string, filtros: FiltrosRutaDoc): PosicionCursor {
  if (valor.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(valor)) throw cursorInvalido();
  try {
    const bytes = Buffer.from(valor, 'base64url');
    if (bytes.toString('base64url') !== valor) throw cursorInvalido();
    const dato: unknown = JSON.parse(bytes.toString('utf8'));
    if (!dato || typeof dato !== 'object' || Array.isArray(dato)) throw cursorInvalido();
    const fila = dato as Record<string, unknown>;
    const fecha = fila.fecha_radicacion;
    if (fila.v !== VERSION_CURSOR || typeof fecha !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(fecha) ||
        !Number.isFinite(Date.parse(fecha)) || new Date(fecha).toISOString() !== fecha ||
        !esUuid(fila.id_expediente) || fila.filtros !== huellaFiltros(filtros)) {
      throw cursorInvalido();
    }
    return { fechaRadicacion: fecha, idExpediente: normalizarIdExpediente(fila.id_expediente) };
  } catch {
    throw cursorInvalido();
  }
}
