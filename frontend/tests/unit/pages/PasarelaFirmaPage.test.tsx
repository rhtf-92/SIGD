import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { apiClient } from "@/api/client";
import PasarelaFirmaPage from "@/pages/flujos/PasarelaFirmaPage";

vi.mock("@/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/components/docucore/BandejaDocumentalPanel", () => ({
  default: (props: { modoSoloFirma?: boolean; categoriaInicial?: string }) => (
    <div
      data-testid="bandeja-documental-panel-stub"
      data-modo-solo-firma={String(Boolean(props.modoSoloFirma))}
      data-categoria-inicial={props.categoriaInicial ?? ""}
    />
  ),
}));
vi.mock("@/stores/authStore", () => {
  const mockState = {
    accessToken: "token-prueba",
    usuario: { id: "11111111-1111-4111-8111-111111111111", nombreCompleto: "Operador de prueba" },
  };
  const useAuthStore = Object.assign(
    (selector?: (s: typeof mockState) => unknown) => (selector ? selector(mockState) : mockState),
    { getState: () => mockState },
  );
  return { useAuthStore };
});

function abrir() {
  return render(
    <MemoryRouter>
      <PasarelaFirmaPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: { plantillas: [] } } as never);
});

describe("Pasarela de firma unificada con SIGD Signer", () => {
  it("renderiza la bandeja documental unificada en modo firma sin la cola duplicada ni modales legacy de ReFirma", async () => {
    abrir();
    const bandeja = await screen.findByTestId("bandeja-documental-panel-stub");
    expect(bandeja).toHaveAttribute("data-modo-solo-firma", "true");
    expect(bandeja).toHaveAttribute("data-categoria-inicial", "PENDIENTES_FIRMA");

    expect(screen.queryByText(/Cola de resoluciones y actos proyectados/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Actualizar cola/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Refirma/i)).not.toBeInTheDocument();
  });

  it("despliega el panel de configuración de SIGD Signer conservando el diseño aprobado y textos concisos", async () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Configuración de SIGD Signer" }));
    expect(await screen.findByText(/SIGD Signer para Windows · Agente de Firma Digital con DNIe/i)).toBeInTheDocument();
    expect(screen.getByText(/El PIN se ingresa exclusivamente en Windows/i)).toBeInTheDocument();
  });
});
