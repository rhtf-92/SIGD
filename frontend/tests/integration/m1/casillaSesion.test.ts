import { AxiosError, isCancel, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../src/api/client";
import { casillaService } from "../../../src/services/casillaService";
import { useAuthStore, type UsuarioPerfil } from "../../../src/stores/authStore";

const adapterOriginal = apiClient.defaults.adapter;

function iniciar(id: string) {
  const usuario: UsuarioPerfil = { id, nombreCompleto: id, correo: `${id}@example.test`, rol: "ESTUDIANTE" };
  useAuthStore.setState({ usuario, accessToken: `access-${id}`, refreshToken: `refresh-${id}`, isAuthenticated: true });
}

function respuesta(config: InternalAxiosRequestConfig, data: unknown, status = 200): AxiosResponse {
  return { data, status, statusText: "", headers: {}, config };
}

function rechazar(config: InternalAxiosRequestConfig, status: number, data: unknown) {
  return new AxiosError("Solicitud rechazada", "ERR_BAD_REQUEST", config, undefined, respuesta(config, data, status));
}

beforeEach(() => iniciar("a"));
afterEach(() => {
  apiClient.defaults.adapter = adapterOriginal;
  useAuthStore.setState({ usuario: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});

describe("sesión de las peticiones privadas de Casilla", () => {
  it("descarta una renovación tardía si la cuenta cambió durante el refresh", async () => {
    let terminarRefresh!: () => void;
    let indicarRefresh!: () => void;
    const refreshIniciado = new Promise<void>((resolve) => { indicarRefresh = resolve; });
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url?.endsWith("/auth/refresh")) {
        return new Promise<AxiosResponse>((resolve) => {
          terminarRefresh = () => resolve(respuesta(config, { accessToken: "a-renovado", refreshToken: "a-refresh-nuevo" }));
          indicarRefresh();
        });
      }
      throw rechazar(config, 401, { detail: "Token vencido" });
    });
    apiClient.defaults.adapter = adapter;
    const consulta = casillaService.getEstadisticas().catch((error: unknown) => error);
    await refreshIniciado;
    iniciar("b");
    terminarRefresh();
    expect(isCancel(await consulta)).toBe(true);
    expect(useAuthStore.getState()).toMatchObject({ usuario: { id: "b" }, accessToken: "access-b" });
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it("comparte la renovación entre solicitudes simultáneas de la misma sesión", async () => {
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (config.url?.endsWith("/auth/refresh")) {
        return respuesta(config, { accessToken: "a-renovado", refreshToken: "a-refresh-nuevo" });
      }
      if (config.headers.Authorization === "Bearer access-a") {
        throw rechazar(config, 401, { detail: "Token vencido" });
      }
      expect(config.headers.Authorization).toBe("Bearer a-renovado");
      return respuesta(config, { total: 1, noLeidos: 1, leidos: 0, notificados: 0, urgentes: 0 });
    });
    apiClient.defaults.adapter = adapter;
    const resultados = await Promise.all([casillaService.getEstadisticas(), casillaService.getEstadisticas()]);
    expect(resultados).toEqual([expect.objectContaining({ total: 1 }), expect.objectContaining({ total: 1 })]);
    expect(adapter.mock.calls.filter(([config]) => config.url?.endsWith("/auth/refresh"))).toHaveLength(1);
  });

  it("lee el detalle de error del servidor cuando la descarga de acuse responde con JSON", async () => {
    apiClient.defaults.adapter = async (config) => {
      throw rechazar(config, 404, new Blob([JSON.stringify({ detail: "El acuse todavía no está registrado." })], {
        type: "application/problem+json",
      }));
    };
    await expect(casillaService.descargarAcuse("aviso")).rejects.toMatchObject({
      status: 404, message: "El acuse todavía no está registrado.",
    });
  });
});
