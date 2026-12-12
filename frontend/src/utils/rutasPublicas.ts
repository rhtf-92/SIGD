const RUTAS_EXACTAS_PUBLICAS = new Set([
  "/",
  "/login",
  "/acceso-denegado",
  "/registro",
  "/activar-cuenta",
  "/casilla/login",
  "/mesa-partes",
  "/tramite",
  "/tramite/mesa-partes-virtual",
  "/tramite/radicacion-virtual",
  "/tramite/nuevo",
]);

const PREFIJOS_RUTAS_PUBLICAS = [
  "/consulta",
  "/tramites/consulta-publica",
  "/validador-cvd",
];

/**
 * Determina si una ruta pertenece a la portada o flujos públicos/de acceso
 * donde el modal de selección de contexto NO debe bloquear la navegación.
 */
export function esRutaPublica(pathname: string): boolean {
  const limpio = (pathname.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  if (RUTAS_EXACTAS_PUBLICAS.has(limpio)) {
    return true;
  }
  return PREFIJOS_RUTAS_PUBLICAS.some(
    (prefijo) => limpio === prefijo || limpio.startsWith(`${prefijo}/`),
  );
}
