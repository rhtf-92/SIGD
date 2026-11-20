/**
 * ¿La sesión actual es una sesión local/demo creada por el fallback del
 * LoginPage (token `demo-jwt-…`) y no un JWT real del backend?
 *
 * Esas sesiones no pueden autenticar los endpoints que exigen un actor
 * (p. ej. GET /api/v1/expedientes o /:id/trazabilidad de RutaDoc responden 401).
 * Los módulos que degradan a fixtures deben usar esta función antes de llamar
 * al backend para no provocar un logout involuntario del interceptor global.
 */
export function esSesionLocalDemo(): boolean {
  try {
    const token = window.localStorage.getItem("sigd_token") ?? "";
    return !token || token.startsWith("demo-jwt-");
  } catch {
    return false;
  }
}
