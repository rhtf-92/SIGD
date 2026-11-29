import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("jsqr", () => ({
  default: vi.fn(() => ({
    data: "https://sigd.local/validador-cvd?cvd=CVD-2026-RD-000001-A1B2",
  })),
}));

import { apiClient } from "../../api/client";
import { useAuthStore } from "../../stores/authStore";
import ValidadorPublicoCvdPage from "./ValidadorPublicoCvdPage";

function renderPage(initialUrl = "/validador-cvd") {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <ValidadorPublicoCvdPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ValidadorPublicoCvdPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
    });
  });

  it("verifica automáticamente un CVD recibido por parámetro ?cvd= en la URL", async () => {
    const getSpy = vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        esValido: true,
        cvd: "CVD-2026-RD-000001-A1B2",
        estado: "VIGENTE",
        selloTiempoTsa: "2026-11-28T15:00:00.000Z",
        documento: {
          numeroDocumento: "RD N. 001-2026",
          tipo: "RD",
          asunto: "Aprobación de prueba",
          fechaEmision: "2026-11-28T15:00:00.000Z",
          firmantes: [
            {
              nombre: "Firmante Institucional",
              cargo: "Dirección General",
              fechaFirma: "2026-11-28T15:00:00.000Z",
              entidadCertificadora: "Emisión Digital",
            },
          ],
          hashIntegridadSha256: "a".repeat(64),
          urlDescargaAutentica: "/api/v1/validador/cvd/CVD-2026-RD-000001-A1B2/pdf",
        },
        mensajeSeguridad: "Documento íntegro y vigente.",
      },
    } as never);

    renderPage("/validador-cvd?cvd=CVD-2026-RD-000001-A1B2");

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        "/api/v1/validador/cvd/CVD-2026-RD-000001-A1B2",
      );
    });

    expect(
      await screen.findByText("Documento auténtico y vigente"),
    ).toBeInTheDocument();
    expect(screen.getByText("RD N. 001-2026")).toBeInTheDocument();
  });

  it("verifica manualmente un código y muestra alerta cuando un documento está revocado", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        esValido: false,
        cvd: "CVD-2026-RD-000002-DEAD",
        estado: "REVOCADO",
        motivoEstado: "Anulado por resolución rectificatoria",
        selloTiempoTsa: "2026-11-28T15:00:00.000Z",
        documento: {
          numeroDocumento: "RD N. 002-2026",
          tipo: "RD",
          asunto: "Documento dejado sin efecto",
          fechaEmision: "2026-11-28T15:00:00.000Z",
          firmantes: [],
          hashIntegridadSha256: "b".repeat(64),
          urlDescargaAutentica: "",
        },
        mensajeSeguridad: "El documento se encuentra en estado REVOCADO.",
      },
    } as never);

    renderPage();

    const input = screen.getByLabelText("Código CVD del documento");
    fireEvent.change(input, { target: { value: "CVD-2026-RD-000002-DEAD" } });
    fireEvent.click(screen.getByRole("button", { name: "Verificar" }));

    expect(await screen.findByText("Documento revocado")).toBeInTheDocument();
    expect(
      screen.getByText("Anulado por resolución rectificatoria"),
    ).toBeInTheDocument();
  });

  it("decodifica el QR con respaldo jsQR cuando el navegador no tiene BarcodeDetector", async () => {
    const getSpy = vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        esValido: true,
        cvd: "CVD-2026-RD-000001-A1B2",
        estado: "VIGENTE",
        selloTiempoTsa: "2026-11-28T15:00:00.000Z",
        documento: {
          numeroDocumento: "RD N. 001-2026",
          tipo: "RD",
          asunto: "Documento escaneado por cámara",
          fechaEmision: "2026-11-28T15:00:00.000Z",
          firmantes: [],
          hashIntegridadSha256: "c".repeat(64),
          urlDescargaAutentica: "",
        },
        mensajeSeguridad: "Documento íntegro y vigente.",
      },
    } as never);

    const stopTrack = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: stopTrack }],
    });

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    Object.defineProperty(window, "BarcodeDetector", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "readyState", {
      configurable: true,
      get: () => 4,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
      configurable: true,
      get: () => 320,
    });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", {
      configurable: true,
      get: () => 240,
    });
    vi.spyOn(HTMLVideoElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(320 * 240 * 4),
        width: 320,
        height: 240,
      })),
    } as unknown as CanvasRenderingContext2D);

    let timeNow = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => {
      timeNow += 200;
      return timeNow;
    });

    renderPage();

    fireEvent.click(
      screen.getByRole("button", { name: "◉ Escanear QR con cámara" }),
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        "/api/v1/validador/cvd/CVD-2026-RD-000001-A1B2",
      );
    });

    expect(stopTrack).toHaveBeenCalled();
    expect(
      await screen.findByText("Documento auténtico y vigente"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Su navegador no trae lector QR nativo/i),
    ).not.toBeInTheDocument();
  });
});
