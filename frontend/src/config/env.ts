const apiBaseUrlCrudo =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

/**
 * Prefijo canónico de la API (contrato REST v1 del backend).
 * Todos los call sites usan rutas absolutas con este prefijo:
 *   apiClient.get("/api/v1/expedientes")
 */
export const API_PREFIX = "/api/v1";

/**
 * Se normaliza VITE_API_BASE_URL a un origen puro porque las rutas ya incluyen
 * el prefijo canónico. Cuando vale "/" o "same-origin" en despliegue Cloud,
 * se usa "" para consumir el mismo origen HTTPS sin problemas de CORS.
 */
const valorTrim = apiBaseUrlCrudo.trim();
const apiBaseUrl =
  valorTrim === "/" || valorTrim.toLowerCase() === "same-origin"
    ? ""
    : valorTrim.replace(/\/api(\/v\d+)?\/?$/i, "").replace(/\/+$/, "");

export const env = {
  apiBaseUrl,
  apiPrefix: API_PREFIX,
  isDevelopment: import.meta.env.DEV,
  enableMocks: import.meta.env.VITE_ENABLE_MOCKS === "true",
} as const;
