import { useAuthStore } from "../stores/authStore";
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

type PeticionAutenticada = InternalAxiosRequestConfig & {
  versionSesion?: number;
  tokenEnviado?: string;
  reintentada?: boolean;
};

function sesionCambio(config?: PeticionAutenticada) {
  return config?.versionSesion !== undefined
    && config.versionSesion !== useAuthStore.getState().versionSesion;
}

// Interceptor de Petición: Inyección de X-Correlation-ID y Bearer Token
apiClient.interceptors.request.use(
  (config: PeticionAutenticada) => {
    const correlationId = generateCorrelationId();
    if (!config.headers["X-Correlation-ID"]) {
      config.headers["X-Correlation-ID"] = correlationId;
    }

    // Inyección de token JWT si existe en almacenamiento local o de sesión
    const sesion = useAuthStore.getState();
    const token = sesion.accessToken ||
      (typeof localStorage !== "undefined" &&
        (localStorage.getItem("sigd_token") || localStorage.getItem("token"))) ||
      (typeof sessionStorage !== "undefined" &&
        (sessionStorage.getItem("sigd_token") || sessionStorage.getItem("token")));

    if (token && !config.headers["Authorization"]) {
      config.headers["Authorization"] = `Bearer ${token}`;
    }
    if (sesion.isAuthenticated) {
      config.versionSesion ??= sesion.versionSesion;
      config.tokenEnviado = token || undefined;
    }

    return config;
  },
  (error: unknown) => Promise.reject(error),
);

// Interceptor de Respuesta: Tratamiento centralizado y tipado RFC 7807 (Problem Details)
const renovaciones = new Map<number, Promise<string>>();

function renovarSesion(version: number, refreshToken: string) {
  const enCurso = renovaciones.get(version);
  if (enCurso) return enCurso;
  const renovacion = apiClient.post<{ accessToken: string; refreshToken: string }>(
    "/api/v1/auth/refresh", { refreshToken },
  ).then(({ data }) => {
    const actual = useAuthStore.getState();
    if (actual.versionSesion !== version || actual.refreshToken !== refreshToken) {
      throw new axios.CanceledError("La sesión cambió.");
    }
    actual.setToken(data.accessToken, data.refreshToken);
    return data.accessToken;
  }).finally(() => {
    renovaciones.delete(version);
  });
  renovaciones.set(version, renovacion);
  return renovacion;
}

// Interceptor de Respuesta: Tratamiento centralizado y tipado RFC 7807 (Problem Details)
apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    if (sesionCambio(response.config)) throw new axios.CanceledError("La sesión cambió.");
    return response;
  },
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || axios.isCancel(error)) throw error;
    const config: PeticionAutenticada | undefined = error.config;
    if (sesionCambio(config)) throw new axios.CanceledError("La sesión cambió.");

    if (error.response?.status === 401 && config?.versionSesion !== undefined
      && !/\/auth\/(login|refresh|logout|select-role)(?:$|\?)/.test(config.url ?? "")) {
      const sesion = useAuthStore.getState();
      if (!config.reintentada && sesion.refreshToken) {
        try {
          const token = sesion.accessToken && sesion.accessToken !== config.tokenEnviado
            ? sesion.accessToken
            : await renovarSesion(config.versionSesion, sesion.refreshToken);
          if (sesionCambio(config) || config.signal?.aborted) throw new axios.CanceledError("La sesión cambió.");
          config.reintentada = true;
          config.headers.Authorization = `Bearer ${token}`;
          return apiClient(config);
        } catch (renovacionError) {
          if (sesionCambio(config) || axios.isCancel(renovacionError)) throw renovacionError;
          // Un fallo temporal del refresh debe conservar la sesión y su error para reintentar.
          if (!(renovacionError instanceof ApiHttpError)
            || ![401, 403].includes(renovacionError.status)) throw renovacionError;
          useAuthStore.getState().logout();
          throw renovacionError;
        }
      }
      if (config.tokenEnviado === sesion.accessToken) sesion.logout();
    }

    {
      const status = error.response?.status ?? 500;
      let datos: unknown = error.response?.data;
      if (typeof Blob !== "undefined" && datos instanceof Blob) {
        try {
          datos = JSON.parse(await datos.text());
        } catch {
          datos = undefined;
        }
      }
      const responseData = datos as Record<string, unknown> | undefined;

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

  },
);
