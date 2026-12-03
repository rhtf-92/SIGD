import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

import { apiClient } from "@/api/client";
import { ApiHttpError } from "../../../src/types/api";
import ExpedienteDetallePage from "../../../src/pages/expedientes/ExpedienteDetallePage";

const expedienteId = "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1";
const get = vi.mocked(apiClient.get);
const post = vi.mocked(apiClient.post);

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/expedientes/${expedienteId}`]}>
        <Routes>
          <Route path="/expedientes/:id" element={<ExpedienteDetallePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ExpedienteDetallePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    get.mockImplementation(async (url: string) => {
      if (url === `/api/v1/expedientes/${expedienteId}`) {
        return {
          data: {
            idExpediente: expedienteId,
            cut: "EXP-2026-000001",
            asunto: "Solicitud de constancia",
            fechaRadicacion: "2026-10-01T10:00:00.000Z",
            estadoActual: "REGISTRADO",
            areaActualId: "00000000-0000-4000-8000-000000000008",
            solicitanteNombre: "Director Demo",
            totalFolios: 1,
            codigoSerie: null,
            nombreSerie: null,
            solicitanteId: null,
            resumenDocumentos: { cantidadDocumentos: 0, totalFolios: 0 },
          },
        } as never;
      }
      if (url === `/api/v1/expedientes/${expedienteId}/trazabilidad`) {
        return { data: { expedienteId, actuaciones: [] } } as never;
      }
      if (url === `/api/v1/expedientes/${expedienteId}/foliacion`) {
        return { data: [] } as never;
      }
      if (url === "/api/v1/areas") {
        return { data: { unidades: [] } } as never;
      }
      if (url === "/api/v1/expedientes/clasificador-ccd") {
        return { data: { elementos: [] } } as never;
      }
      throw new Error(`URL no esperada: ${url}`);
    });
  });

  it("muestra el detalle exacto del servidor cuando falla la recepción", async () => {
    const user = userEvent.setup();
    const mensajeServidor = "El usuario no pertenece al área donde se encuentra el expediente.";
    post.mockRejectedValueOnce(new ApiHttpError({
      type: "about:blank",
      title: "Prohibido",
      status: 403,
      detail: mensajeServidor,
      instance: `/api/v1/expedientes/${expedienteId}/recepcionar`,
      code: "FORBIDDEN",
      category: "Security",
      correlationId: "correlacion-test",
      retryable: false,
    }));

    renderPage();
    await user.click(await screen.findByRole("button", { name: "Recepcionar trámite" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(mensajeServidor);
    expect(alert.textContent).toBe(mensajeServidor);
  });
});
