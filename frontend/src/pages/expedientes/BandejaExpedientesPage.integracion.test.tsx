// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiGetConAuthSilenciosa } from "../../api/client";
import type { ExpedienteSGD } from "../../types/expediente";
import BandejaExpedientesPage from "./BandejaExpedientesPage";

vi.mock("../../api/client", () => ({
  apiGetConAuthSilenciosa: vi.fn(),
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    defaults: { baseURL: "https://sigd.example/api" },
  },
}));

const expedientePendiente: ExpedienteSGD = {
  id: "a0000000-0000-0000-0000-000000000101",
  codigoExpediente: "EXP-2026-000104",
  asunto: "Solicitud de Certificado Oficial de Estudios",
  solicitante: {
    tipoPersona: "NATURAL",
    tipoDocumento: "DNI",
    numeroDocumento: "47891234",
    nombreOrazonSocial: "Juan Pérez Ríos",
    correoNotificacion: "juan@example.com",
    telefonoContacto: "961234567",
  },
  clasificacionCCD: {
    fondo: "IESTP_SUIZA",
    seccion: "Secretaría Académica",
    serieDocumental: "Matrícula y Actas",
    codigoSerie: "CCD-SA-MAT",
  },
  metadatos: {
    tipoDocumentoPrincipal: "SOLICITUD",
    palabrasClave: [],
    creadorId: "sistema",
    creadorNombre: "Mesa de Partes",
  },
  areaOrigen: "Mesa de Partes",
  areaActual: "Secretaría Académica",
  estadoFlujo: "PENDIENTE",
  prioridad: "NORMAL",
  fechaIngreso: "2026-11-09T09:00:00.000Z",
  fechaUltimoMovimiento: "2026-11-09T09:00:00.000Z",
  fechaLimiteAtencion: "2026-12-09T09:00:00.000Z",
  versionesDocumentos: [],
  cantidadFolios: 3,
};

function renderizarPagina() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <BandejaExpedientesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Bandeja de Trabajo Diario contra la API real", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Sesión demo: aun así la bandeja debe consultar la API, nunca fixtures.
    window.localStorage.setItem("sigd_token", "demo-jwt-token-de-prueba");
    vi.mocked(apiGetConAuthSilenciosa).mockImplementation(async (url: string) => {
      if (url.endsWith("/clasificador-ccd")) {
        return { data: { elementos: [] } } as never;
      }
      return { data: { elementos: [expedientePendiente] } } as never;
    });
  });

  it("consume la API incluso con sesión demo y muestra el CUT devuelto por PostgreSQL", async () => {
    renderizarPagina();

    await waitFor(() =>
      expect(screen.getByText("EXP-2026-000104")).toBeInTheDocument(),
    );
    expect(apiGetConAuthSilenciosa).toHaveBeenCalledWith(
      "/api/v1/expedientes/bandeja-operativa",
    );
    expect(screen.getByTestId("badge-pendiente").textContent).toBe("1");
  });

  it("el badge y la tabla permanecen coherentes al buscar un CUT inexistente", async () => {
    const usuario = userEvent.setup();
    renderizarPagina();
    await waitFor(() =>
      expect(screen.getByText("EXP-2026-000104")).toBeInTheDocument(),
    );

    await usuario.type(screen.getByLabelText("Buscar expedientes"), "EXP-2026-000005");

    expect(screen.getByTestId("badge-pendiente").textContent).toBe("0");
    expect(
      screen.getByText(/No se encontraron expedientes para/),
    ).toBeInTheDocument();

    await usuario.click(screen.getByRole("button", { name: /Limpiar búsqueda y filtros/ }));
    await waitFor(() =>
      expect(screen.getByText("EXP-2026-000104")).toBeInTheDocument(),
    );
  });

  it("vincula la pestaña activa con su panel WAI-ARIA", async () => {
    renderizarPagina();
    await waitFor(() =>
      expect(screen.getByText("EXP-2026-000104")).toBeInTheDocument(),
    );

    expect(screen.getByTestId("tab-pendiente")).toHaveAttribute(
      "aria-controls",
      "panel-pendiente",
    );
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "id",
      "panel-pendiente",
    );
  });
});
