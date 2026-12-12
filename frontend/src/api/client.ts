import { AUTH_RETURN_TO_STORAGE_KEY, useAuthStore } from "../stores/authStore";
import axios, { type AxiosResponse, type InternalAxiosRequestConfig } from "axios";

import { env } from "../config/env";
import {
  type ApiProblemDetails,
  ApiHttpError,
  type ProblemCategory,
} from "../types/api";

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

// Interceptor de Petición: Inyección de X-Correlation-ID y Bearer Token
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const correlationId = generateCorrelationId();
    if (!config.headers["X-Correlation-ID"]) {
      config.headers["X-Correlation-ID"] = correlationId;
    }

    // Inyección de token JWT si existe en estado o almacenamiento local/sesión
    let token: string | null = null;
    try {
      token = useAuthStore.getState().accessToken;
    } catch {}

    if (!token && typeof localStorage !== "undefined") {
      try {
        const authData = localStorage.getItem("sigd_auth");
        if (authData) {
          const parsed = JSON.parse(authData);
          token = parsed.state?.accessToken ?? parsed.accessToken ?? null;
        }
      } catch {}
    }

    if (!token && typeof localStorage !== "undefined") {
      token = localStorage.getItem("sigd_token") || localStorage.getItem("token");
    }

    if (!token && typeof sessionStorage !== "undefined") {
      token = sessionStorage.getItem("sigd_token") || sessionStorage.getItem("token");
    }

    if (token && !config.headers["Authorization"]) {
      config.headers["Authorization"] = `Bearer ${token}`;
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

function guardarRutaDeRetorno(): void {
  try {
    if (typeof window === "undefined" || window.location.pathname === "/login") return;
    const ruta = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (ruta.startsWith("/") && !ruta.startsWith("//")) {
      window.sessionStorage.setItem(AUTH_RETURN_TO_STORAGE_KEY, ruta);
    }
  } catch {
  }
}

// Interceptor de Respuesta: Tratamiento centralizado y tipado RFC 7807 (Problem Details)
apiClient.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error: unknown) => {
    const isLoginRequest = axios.isAxiosError(error) &&
      /\/auth\/login\/?$/.test((error.config?.url ?? "").split(/[?#]/)[0]);

    // Las credenciales rechazadas se muestran en el formulario, sin renovar ni cerrar sesión.
    if (axios.isAxiosError(error) && error.response?.status === 401 && !isLoginRequest) {
      const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
      const authorization = originalRequest.headers?.get?.("Authorization") ??
        originalRequest.headers?.Authorization;
      const tieneBearer = typeof authorization === "string" && /^Bearer\s+\S+/i.test(authorization);
      const esRefreshRequest = originalRequest.url?.includes("/auth/refresh") ?? false;

      if (tieneBearer && !esRefreshRequest && !originalRequest._retry) {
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

        const refreshToken = useAuthStore.getState().refreshToken;
        if (!refreshToken) {
          guardarRutaDeRetorno();
          useAuthStore.getState().logout();
          isRefreshing = false;
        } else {
          try {
            const { data } = await apiClient.post("/api/v1/auth/refresh", { refreshToken });
            useAuthStore.getState().setToken(data.accessToken, data.refreshToken,
              { roles: data.roles ?? [], permisos: data.permisos ?? [] });
            procesarCola(null, data.accessToken);
            originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
            isRefreshing = false;
            return apiClient(originalRequest);
          } catch (refreshError) {
            procesarCola(refreshError, null);
            guardarRutaDeRetorno();
            useAuthStore.getState().logout();
            isRefreshing = false;
          }
        }
      } else if (tieneBearer && !esRefreshRequest && originalRequest._retry) {
        guardarRutaDeRetorno();
        useAuthStore.getState().logout();
      }
    }

    if (axios.isAxiosError(error)) {
      const status = error.response?.status ?? 500;
      const responseData = error.response?.data as Record<string, unknown> | undefined;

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

      const code =
        (typeof responseData?.code === "string" && responseData.code) ||
        `ERR_HTTP_${status}`;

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
