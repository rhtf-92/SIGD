/**
 * Interruptor centralizado de módulos desactivables del SIGD (backend).
 *
 * Por defecto no se montan los routers de los módulos solicitados.
 * Se puede ajustar con `MODULOS_DESACTIVADOS` (lista separada por comas):
 *
 * - `MODULOS_DESACTIVADOS=none` monta todos los routers.
 * - `MODULOS_DESACTIVADOS=workflow` deja desactivado solo Workflow.
 *
 * Los routers de firma, CVD y validador público se mantienen siempre activos.
 */

export type ModuloDesactivable =
  | 'flujo-validez'
  | 'workflow'
  | 'proyecto-resolucion'
  | 'reportes-tableros';

const MODULOS_VALIDOS: ModuloDesactivable[] = [
  'flujo-validez',
  'workflow',
  'proyecto-resolucion',
  'reportes-tableros',
];

export const DESACTIVADOS_POR_DEFECTO: ModuloDesactivable[] = [...MODULOS_VALIDOS];

function parsearDesactivados(valor: string | undefined): ModuloDesactivable[] | null {
  if (typeof valor !== 'string' || valor.trim().length === 0) return null;
  const limpio = valor.trim().toLowerCase();
  if (limpio === 'none' || limpio === 'ninguno' || limpio === 'todos') return [];
  return limpio
    .split(',')
    .map((parte) => parte.trim())
    .filter((parte): parte is ModuloDesactivable =>
      (MODULOS_VALIDOS as string[]).includes(parte),
    );
}

export const MODULOS_DESACTIVADOS: ReadonlySet<ModuloDesactivable> = new Set(
  parsearDesactivados(process.env.MODULOS_DESACTIVADOS) ?? DESACTIVADOS_POR_DEFECTO,
);

export function moduloEstaActivo(modulo: ModuloDesactivable): boolean {
  return !MODULOS_DESACTIVADOS.has(modulo);
}
