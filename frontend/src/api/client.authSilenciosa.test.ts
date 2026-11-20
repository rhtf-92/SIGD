// @vitest-environment jsdom
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAuthStore } from "../stores/authStore";
import { apiClient, apiGetConAuthSilenciosa } from "./client";

const adaptadorOriginal = apiClient.defaults.adapter;

function error401(config: InternalAxiosRequestConfig): AxiosError {
  return new AxiosError("Unauthorized", "ERR_BAD_REQUEST", config, undefined, {
    status: 401,
    statusText: "Unauthorized",
    headers: {},
    config,
    data: { title: "No autenticado" },
  });
}

describe("Interceptor 401 con auth silenciosa (regresión: bandeja de expedientes)", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("sigd_token", "demo-jwt-123");
    useAuthStore.setState({
      accessToken: "demo-jwt-123",
      refreshToken: null,
      usuario: null,
      isAuthenticated: true,
    });
  });

  afterEach(() => {
    apiClient.defaults.adapter = adaptadorOriginal;
  });

  it("un 401 silencioso con refresh fallido NO cierra la sesión ni borra el token", async () => {
    const adaptador = vi.fn<AxiosAdapter>(async (config) => {
      throw error401(config);
    });
    apiClient.defaults.adapter = adaptador;

    await expect(
      apiGetConAuthSilenciosa("/api/v1/expedientes"),
    ).rejects.toMatchObject({ status: 401 });

    // Se intentó refrescar, pero la bandera se propagó también al refresh.
    expect(adaptador).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem("sigd_token")).toBe("demo-jwt-123");
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it("un 401 normal con refresh fallido SÍ cierra la sesión (comportamiento heredado)", async () => {
    const adaptador = vi.fn<AxiosAdapter>(async (config) => {
      throw error401(config);
    });
    apiClient.defaults.adapter = adaptador;

    await expect(apiClient.get("/api/v1/expedientes")).rejects.toMatchObject({
      status: 401,
    });

    expect(localStorage.getItem("sigd_token")).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});
