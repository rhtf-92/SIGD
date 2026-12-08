function resolverApiBaseUrl(): string {
  const crudo = import.meta.env.VITE_API_BASE_URL;
  if (crudo) {
    return crudo
      .replace(/\/api(\/v\d+)?\/?$/i, "")
      .replace(/\/+$/, "");
  }

  if (
    typeof window !== "undefined" &&
    window.location &&
    window.location.hostname &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1"
  ) {
    return "";
  }

  return "http://localhost:3000";
}

/**
 * Prefijo canónico de la API (contrato REST v1 del backend).
 * Todos los call sites usan rutas absolutas con este prefijo:
 *   apiClient.get("/api/v1/expedientes")
 */
export const API_PREFIX = "/api/v1";

export function esModoLaboratorio(): boolean {
  return import.meta.env.VITE_LAB_MODE === "true";
}

const apiBaseUrl = resolverApiBaseUrl();

export const env = {
  apiBaseUrl,
  apiPrefix: API_PREFIX,
  isDevelopment: import.meta.env.DEV,
  isLabMode: import.meta.env.VITE_LAB_MODE === "true",
  enableMocks: import.meta.env.VITE_ENABLE_MOCKS === "true",
} as const;

