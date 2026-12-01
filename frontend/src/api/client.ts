import { useAuthStore } from "../stores/authStore";
import axios, { type AxiosResponse, type InternalAxiosRequestConfig } from "axios";

import { env } from "../config/env";
import {
  type ApiProblemDetails,
  ApiHttpError,
  type ProblemCategory,
} from "../types/api";
import { obtenerClaveIdempotenciaActiva } from "../utils/idempotency";

function generateCorrelationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function mapStatusToCategory(status: number): ProblemCategory {
  if (status === 401 || status === 403) return "Security";
  if (status === 400 || status === 422) return "Validation";
  if (status === 409) return "Conflict";
  if (status >= 500) return "System";
  return "Business";
}

export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Interceptor de Petición: Inyección de X-Correlation-ID, Bearer Token y X-Contexto-Operacion
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // Si el navegador está en una IP de red local (ej. celular en 192.168.x.x), forzar baseURL relativo al proxy Vite
    if (
      typeof window !== "undefined" &&
      window.location?.hostname &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1" &&
      config.baseURL &&
      /localhost|127\.0\.0\.1/.test(config.baseURL)
    ) {
      config.baseURL = "";
    }

    const correlationId = generateCorrelationId();
    if (!config.headers["X-Correlation-ID"]) {
      config.headers["X-Correlation-ID"] = correlationId;
    }

    // Inyección de token JWT desde authStore o almacenamiento local/sesión
    let token: string | null = null;
    try {
      token = useAuthStore.getState().accessToken;
    } catch {}
    if (!token) {
      token =
        (typeof localStorage !== "undefined" &&
          (localStorage.getItem("sigd_token") || localStorage.getItem("token"))) ||
        (typeof sessionStorage !== "undefined" &&
          (sessionStorage.getItem("sigd_token") || sessionStorage.getItem("token"))) ||
        null;
    }

    if (token && !config.headers["Authorization"]) {
      config.headers["Authorization"] = `Bearer ${token}`;
    }

    // Fase 5H: Inyección del contexto operativo activo (PERSONAL | INSTITUCIONAL)
    try {
      const contexto = useAuthStore.getState().contextoActivo;
      if (contexto && !config.headers["X-Contexto-Operacion"]) {
        config.headers["X-Contexto-Operacion"] = contexto;
      }
    } catch {
      // Ignorar en entornos sin store inicializado
    }

    // Fase 5H / Regla 42: Inyección de Idempotency-Key en operaciones mutantes
    // Semántica: si existe una intención activa (formulario/hook), se usa su clave estable
    // para garantizar que los reintentos conserven la misma clave. Si no hay intención activa,
    // se utiliza correlationId como clave fallback.
    const esMutacion =
      config.method === "post" ||
      config.method === "POST" ||
      config.method === "put" ||
      config.method === "PUT" ||
      config.method === "patch" ||
      config.method === "PATCH";

    if (esMutacion && !config.headers["Idempotency-Key"]) {
      const claveIntencion = obtenerClaveIdempotenciaActiva();
      config.headers["Idempotency-Key"] = claveIntencion || correlationId;
    }

    return config;
  },
  (error: unknown) => Promise.reject(error),
);

// Interceptor de Respuesta: Tratamiento centralizado y tipado RFC 7807 (Problem Details)
let isRefreshing = false;
let pendingQueue: Array<{ resolve: (token: string) => void; reject: (err: unknown) => void }> = [];

function procesarCola(error: unknown, token: string | null) {
  pendingQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error);
    else resolve(token as string);
  });
  pendingQueue = [];
}

apiClient.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401 &&
        !/\/auth\/(login|registro-ciudadano|registro-persona-juridica)(?:\?|$)/.test(error.config?.url ?? "")) {
      const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

      if (!(originalRequest.url?.includes("/auth/refresh") || originalRequest._retry)) {
        if (isRefreshing) {
          return new Promise((resolve, reject) => {
            pendingQueue.push({
              resolve: (token: string) => {
                originalRequest.headers.Authorization = `Bearer ${token}`;
                resolve(apiClient(originalRequest));
              },
              reject,
            });
          });
        }

        originalRequest._retry = true;
        isRefreshing = true;

        try {
          const refreshToken = useAuthStore.getState().refreshToken;
          const { data } = await apiClient.post("/api/v1/auth/refresh", { refreshToken });
          useAuthStore.getState().setToken(data.accessToken, data.refreshToken);
          procesarCola(null, data.accessToken);
          originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
          isRefreshing = false;
          return apiClient(originalRequest);
        } catch (refreshError) {
          procesarCola(refreshError, null);
          useAuthStore.getState().logout();
          isRefreshing = false;
        }
      } else {
        useAuthStore.getState().logout();
      }
    }

    if (axios.isAxiosError(error)) {
      const status = error.response?.status ?? 500;
      const responseData = error.response?.data as Record<string, unknown> | undefined;
      const code = (typeof responseData?.code === "string" && responseData.code) || `ERR_HTTP_${status}`;

      // Regla 17 (Fase 5H): Si backend devuelve 403 CUENTA_INACTIVA, ACCOUNT_DISABLED, SESION_REVOCADA -> cerrar sesión inmediatamente
      if (status === 403 && (code === "ACCOUNT_DISABLED" || code === "CUENTA_INACTIVA" || code === "SESION_REVOCADA")) {
        try {
          useAuthStore.getState().logout();
        } catch {
          // Ignorar
        }
      }

      // Regla 54 (Fase 5H): Si la autoridad institucional expira o no está disponible, revertir a contexto PERSONAL
      if (status === 403 && code === "INSTITUTIONAL_CONTEXT_NOT_AVAILABLE") {
        try {
          const store = useAuthStore.getState();
          if (store.contextoActivo === "INSTITUCIONAL") {
            void store.cambiarContexto("PERSONAL");
          }
        } catch {
          // Ignorar
        }
      }

      const correlationId =
        (typeof responseData?.correlationId === "string" && responseData.correlationId) ||
        (typeof responseData?.correlation_id === "string" && (responseData.correlation_id as string)) ||
        (typeof error.config?.headers?.["X-Correlation-ID"] === "string" &&
          (error.config.headers["X-Correlation-ID"] as string)) ||
        (typeof error.response?.headers?.["x-correlation-id"] === "string" &&
          (error.response.headers["x-correlation-id"] as string)) ||
        generateCorrelationId();

      const category =
        (typeof responseData?.category === "string" &&
          (responseData.category as ProblemCategory)) ||
        mapStatusToCategory(status);

      const title =
        (typeof responseData?.title === "string" && responseData.title) ||
        error.message ||
        "Error en la operación del servidor";

      const detail =
        (typeof responseData?.detail === "string" && responseData.detail) ||
        (typeof responseData?.message === "string" && responseData.message) ||
        error.message ||
        "Ha ocurrido una incidencia al procesar la solicitud.";

      const instance =
        (typeof responseData?.instance === "string" && responseData.instance) ||
        error.config?.url ||
        "";

      const retryable =
        typeof responseData?.retryable === "boolean"
          ? responseData.retryable
          : status >= 500 || status === 429;

      const problemDetails: ApiProblemDetails = {
        type:
          (typeof responseData?.type === "string" && responseData.type) ||
          `https://sigd.iestpsuiza.edu.pe/errors/${category.toLowerCase()}`,
        title,
        status,
        detail,
        instance,
        code,
        category,
        correlationId,
        invalidParams: Array.isArray(responseData?.invalidParams)
          ? (responseData.invalidParams as ApiProblemDetails["invalidParams"])
          : Array.isArray(responseData?.invalid_params)
            ? (responseData.invalid_params as ApiProblemDetails["invalidParams"])
            : undefined,
        retryable,
      };

      return Promise.reject(new ApiHttpError(problemDetails));
    }

    return Promise.reject(error);
  },
);
