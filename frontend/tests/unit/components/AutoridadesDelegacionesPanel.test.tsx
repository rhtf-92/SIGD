import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../src/api/client";
import AutoridadesDelegacionesPanel from "../../../src/components/administracion/AutoridadesDelegacionesPanel";

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("IMP-03 — AutoridadesDelegacionesPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra aviso transparente cuando M48 está pendiente y permite consultar facultades efectivas diferenciadas por origen", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      if (url.includes("/asignaciones/catalogos")) {
        return {
          data: {
            data: {
              personas: [{ id: "u-1", nombreCompleto: "Especialista Demo", username: "especialista.demo", correo: "esp@demo.local", dni: "12345678" }],
              areas: [{ id: "a-1", codigo: "SEC", nombre: "Secretaría Académica" }],
              cargos: [],
            },
          },
        } as never;
      }
      if (url.includes("/admin/delegaciones")) {
        return { data: { data: { esquemaDisponible: false, items: [] } } } as never;
      }
      if (url.includes("/admin/participantes-temporales")) {
        return { data: { data: { esquemaDisponible: false, items: [] } } } as never;
      }
      if (url.includes("/admin/autoridades/facultades-efectivas/u-1")) {
        return {
          data: {
            data: {
              facultades: [
                { codigo: "EXPEDIENTE_LEER", origen: "PROPIA", ambito: "AREA", areaId: "a-1" },
                { codigo: "ENCARGATURA_UNIDAD_ACTIVA", origen: "ENCARGATURA", ambito: "AREA", areaId: "a-1" },
                { codigo: "EXPEDIENTE_ASIGNAR", origen: "DELEGADA", ambito: "AREA", areaId: "a-1" },
              ],
            },
          },
        } as never;
      }
      return { data: {} } as never;
    });

    const user = userEvent.setup();
    renderWithQuery(<AutoridadesDelegacionesPanel />);

    await waitFor(() => {
      expect(screen.getByText(/Migración 48 pendiente de autorización/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Facultades efectivas/i }));
    await user.selectOptions(screen.getByRole("combobox"), "u-1");

    await waitFor(() => {
      expect(screen.getByText("EXPEDIENTE_LEER")).toBeInTheDocument();
    });
    expect(screen.getAllByText("Propia").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Encargatura").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Delegada").length).toBeGreaterThan(0);
  });
});
