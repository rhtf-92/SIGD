import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/api/client", () => ({
  apiClient: { get: vi.fn() },
}));

vi.mock("../../../src/config/env", () => ({
  env: { enableMocks: false },
}));

import { apiClient } from "../../../src/api/client";
import { CVD_ALTERADO, CVD_VALIDO } from "../../../src/hooks/useCvdPublicVerification";
import ValidadorPublicoCvdPage from "../../../src/pages/validador/ValidadorPublicoCvdPage";

const get = vi.mocked(apiClient.get);

function wrapper({ children }: { children: ReactNode }) {
  const cliente = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return (
    <MemoryRouter>
      <QueryClientProvider client={cliente}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
}

describe("ValidadorPublicoCvdPage — botones de ejemplo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    get.mockResolvedValue({
      data: {
        esValido: false,
        esDemo: true,
        cvd: CVD_VALIDO,
        documento: {
          numeroDocumento: "RD N.° 0412-2026-DG-IESTP-SUIZA",
          tipo: "RD",
          asunto: "Confiere título profesional técnico.",
          fechaEmision: "2026-01-01T17:00:00.000Z",
          firmantes: [
            {
              nombre: "Firma simulada (solo desarrollo)",
              cargo: "Modo demo",
              fechaFirma: "2026-01-01T17:00:00.000Z",
              entidadCertificadora: "Modo demostración (sin certificado digital)",
            },
          ],
          hashIntegridadSha256:
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          urlDescargaAutentica: "",
        },
        selloTiempoTsa: "2026-09-05T16:42:16.000Z",
        mensajeSeguridad:
          "Documento verificado en entorno de demostración institucional — IESTP Suiza. Registro demo sin validez legal.",
      },
    } as never);
  });

  it("muestra y verifica el CVD existente en los datos de demostración", async () => {
    render(<ValidadorPublicoCvdPage />, { wrapper });

    fireEvent.click(screen.getByRole("button", { name: CVD_VALIDO }));

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith(`/api/v1/validador-cvd/verificar/${CVD_VALIDO}`);
    });
    expect(screen.getByLabelText("Código CVD del documento")).toHaveValue(CVD_VALIDO);
    expect(screen.queryByRole("button", { name: CVD_ALTERADO })).not.toBeInTheDocument();
    expect(screen.queryByText(/Formato inválido/)).not.toBeInTheDocument();
    expect(
      await screen.findByText("Código localizado · MODO DEMO"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Hash SHA-256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Documento verificado en entorno de demostración institucional — IESTP Suiza. Registro demo sin validez legal.",
      ),
    ).toBeInTheDocument();
  });

  it("enmascara un CVD escrito en minúsculas y lo verifica con Enter", async () => {
    render(<ValidadorPublicoCvdPage />, { wrapper });
    const campo = screen.getByLabelText("Código CVD del documento");

    fireEvent.change(campo, { target: { value: "cvd-2026-rd-000413-alte" } });
    expect(campo).toHaveValue(CVD_ALTERADO);

    fireEvent.keyDown(campo, { key: "Enter" });

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith(`/api/v1/validador-cvd/verificar/${CVD_ALTERADO}`);
    });
    expect(screen.queryByText(/Formato inválido/)).not.toBeInTheDocument();
  });
});
