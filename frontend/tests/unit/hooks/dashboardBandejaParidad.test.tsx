import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../../src/api/client";
import { useBandejaExpedientes } from "../../../src/hooks/useBandejaExpedientes";
import { useDashboardMetrics } from "../../../src/hooks/useDashboardMetrics";

vi.mock("@/api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

function crearWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe("Paridad frontend Dashboard vs Bandeja", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("usa la misma definición de PENDIENTE (REGISTRADO + RECEPCIONADO + EN_CALIFICACION) y el mismo total", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (url === "/api/v1/reportes/dashboard/resumen") {
        return {
          data: {
            periodo: "2026-01 — 2026-12",
            vtep: { valor: 0, meta: 95, cumple: false },
            tprHorasHabiles: { valor: 0, meta: 24, cumple: true },
            tro: { valor: 0, meta: 90, cumple: false },
            teo: { valor: 0, meta: 5, cumple: true },
            contadores: {
              nRadicados: 8,
              nPendientes: 7,
              nAtendidos: 0,
              nArchivados: 0,
              nResueltos: 0,
              nEnTramite: 0,
              nDerivados: 1,
              nPorFirmar: 0,
              nObservados: 0,
              nResueltosDentroPlazo: 0,
              horasHabilesSuma: 0,
            },
            actualizadoEn: "2026-12-02T22:00:00.000Z",
          },
        } as never;
      }
      if (url === "/api/v1/reportes/dashboard/tendencias") {
        return { data: [] } as never;
      }
      if (url === "/api/v1/reportes/dashboard/cuellos-botella") {
        return { data: [] } as never;
      }
      if (url === "/api/v1/expedientes") {
        return {
          data: {
            elementos: [],
            siguienteCursor: null,
            contadores: {
              PENDIENTES: 7,
              EN_TRAMITE: 0,
              DERIVADOS: 1,
              POR_FIRMAR: 0,
              ATENDIDOS: 0,
              ARCHIVADOS: 0,
            },
            conteosEstado: {
              REGISTRADO: 5,
              RECEPCIONADO: 1,
              EN_CALIFICACION: 1,
              DERIVADO: 1,
              EN_REVISION: 0,
              OBSERVADO: 0,
              SUBSANADO: 0,
              EN_FIRMA: 0,
              RESUELTO: 0,
              ARCHIVADO: 0,
            },
          },
        } as never;
      }
      if (url === "/api/v1/expedientes/indicadores") {
        return { data: { volumenActivo: 8, urgentes: 0, proximosAVencer: 0 } } as never;
      }
      throw new Error(`URL inesperada: ${url}`);
    });

    const wrapper = crearWrapper();
    const dashboard = renderHook(
      () =>
        useDashboardMetrics({
          fechaInicio: "2026-01-01",
          fechaFin: "2026-12-31",
          periodoDesde: "2026-01",
          periodoHasta: "2026-12",
          diasLimite: 5,
          anio: 2026,
        }),
      { wrapper },
    );

    const bandeja = renderHook(
      () => useBandejaExpedientes({ estado: "PENDIENTE" }),
      { wrapper },
    );

    await waitFor(() => {
      expect(dashboard.result.current.isLoading).toBe(false);
      expect(bandeja.result.current.isLoading).toBe(false);
    });

    // Verifica que Bandeja pida los 3 estados canónicos de PENDIENTES
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/expedientes", {
      params: expect.objectContaining({
        estadosActuales: "REGISTRADO,RECEPCIONADO,EN_CALIFICACION",
      }),
    });

    const dashPendientes = dashboard.result.current.counters.pendientes;
    const bandejaPendientes = bandeja.result.current.data?.conteos.PENDIENTE;
    expect(dashPendientes).toBe(7);
    expect(bandejaPendientes).toBe(7);
    expect(dashPendientes).toBe(bandejaPendientes);

    const dashTotal = dashboard.result.current.counters.total;
    const bandejaTotal = Object.values(bandeja.result.current.data?.conteos ?? {}).reduce(
      (acc, n) => acc + n,
      0,
    );
    expect(dashTotal).toBe(8);
    expect(bandejaTotal).toBe(8);
  });
});
