/**
 * Interruptor centralizado de módulos desactivables del SIGD.
 *
 * Por defecto permanecen desactivados los módulos solicitados por la
 * institución. Se puede ajustar sin tocar código mediante la variable de
 * entorno `VITE_MODULOS_DESACTIVADOS` (lista separada por comas).
 *
 * - `VITE_MODULOS_DESACTIVADOS=none` activa todos los módulos.
 * - `VITE_MODULOS_DESACTIVADOS=workflow` deja desactivado solo Workflow.
 * - Si la variable está vacía o ausente, rige el valor por defecto.
 *
 * Firma, visor CVD y validador público NO son desactivables desde aquí:
 * pertenecen a la infraestructura de validez legal compartida.
 */

export type ModuloDesactivable =
  | "flujo-validez"
  | "workflow"
  | "proyecto-resolucion"
  | "reportes-tableros";

const MODULOS_VALIDOS: ModuloDesactivable[] = [
  "flujo-validez",
  "workflow",
  "proyecto-resolucion",
  "reportes-tableros",
];

/** Configuración vigente: los cuatro módulos solicitados están desactivados. */
export const DESACTIVADOS_POR_DEFECTO: ModuloDesactivable[] = [...MODULOS_VALIDOS];

/** Alias de los dos catálogos frontend hacia el identificador canónico. */
const ALIAS_MODULO: Record<string, ModuloDesactivable> = {
  "flujo-validez": "flujo-validez",
  "validez-legal": "flujo-validez",
  workflow: "workflow",
  titulacion: "workflow",
  "proyecto-resolucion": "proyecto-resolucion",
  proyector: "proyecto-resolucion",
  resoluciones: "proyecto-resolucion",
  reportes: "reportes-tableros",
  "reportes-tableros": "reportes-tableros",
};

/** Rutas exactas de entrada de cada módulo desactivable. */
const RUTA_MODULO: Record<string, ModuloDesactivable> = {
  "/flujo-validez-legal": "flujo-validez",
  "/flujos/titulacion": "workflow",
  "/flujos/proyector-resoluciones": "proyecto-resolucion",
  "/reportes": "reportes-tableros",
  "/reportes/dashboard": "reportes-tableros",
};

function parsearDesactivados(valor: string | undefined): ModuloDesactivable[] | null {
  if (typeof valor !== "string" || valor.trim().length === 0) return null;
  const limpio = valor.trim().toLowerCase();
  if (limpio === "none" || limpio === "ninguno" || limpio === "todos") return [];
  const resultado = limpio
    .split(",")
    .map((parte) => parte.trim())
    .filter((parte) => parte.length > 0)
    .filter((parte): parte is ModuloDesactivable =>
      (MODULOS_VALIDOS as string[]).includes(parte),
    );
  return resultado;
}

function leerDesactivados(): Set<ModuloDesactivable> {
  const desdeEnv = parsearDesactivados(import.meta.env.VITE_MODULOS_DESACTIVADOS);
  return new Set(desdeEnv ?? DESACTIVADOS_POR_DEFECTO);
}

export const MODULOS_DESACTIVADOS: ReadonlySet<ModuloDesactivable> =
  leerDesactivados();

/** ¿El módulo (id canónico o alias de catálogo) sigue activo? */
export function moduloEstaActivo(
  modulo: string | ModuloDesactivable | null | undefined,
): boolean {
  if (!modulo) return true;
  const canonico = ALIAS_MODULO[modulo];
  if (!canonico) return true;
  return !MODULOS_DESACTIVADOS.has(canonico);
}

/** Normaliza una ruta (sin query ni hash) para compararla con el catálogo. */
function normalizarRuta(ruta: string): string {
  const sinQuery = ruta.split(/[?#]/, 1)[0] ?? "";
  if (sinQuery.length <= 1) return "/";
  return sinQuery.endsWith("/") ? sinQuery.slice(0, -1) : sinQuery;
}

/** ¿La ruta pertenece a un módulo desactivado? */
export function rutaEstaActiva(ruta: string | null | undefined): boolean {
  if (!ruta) return true;
  const normalizada = normalizarRuta(ruta);
  const canonico = RUTA_MODULO[normalizada];
  if (canonico) return !MODULOS_DESACTIVADOS.has(canonico);
  // Subrutas de reportes (exportaciones, detalles, etc.).
  if (normalizada.startsWith("/reportes/")) {
    return !MODULOS_DESACTIVADOS.has("reportes-tableros");
  }
  // Ojo: NO se aplica prefijo a /flujo-validez-legal para no desactivar
  // /flujo-validez-legal/firma ni /flujo-validez-legal/visor-cvd.
  return true;
}

/** Filtra cualquier catálogo de módulos por su `id`. */
export function filtrarModulosActivos<T extends { id: string }>(
  modulos: T[],
): T[] {
  return modulos.filter((modulo) => moduloEstaActivo(modulo.id));
}
