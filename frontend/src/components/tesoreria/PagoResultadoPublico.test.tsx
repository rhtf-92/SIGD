import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../api/client";
import PagoResultadoPublico from "./PagoResultadoPublico";

vi.mock("../../api/client", () => ({ apiClient: { get: vi.fn() } }));

describe("PagoResultadoPublico", () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        pagos: [{
          codigo: "ACA-05",
          concepto: "Expedición de título",
          estado: "VERIFICADO",
          actualizadoEn: "2026-12-02T10:00:00.000Z",
        }],
      },
    } as never);
  });

  it("consulta por CUT y presenta solo estado, concepto y fecha, sin datos financieros", async () => {
    render(<PagoResultadoPublico cut="EXP-2026-000001" />);

    expect(await screen.findByText("Validado por Tesorería")).toBeInTheDocument();
    expect(screen.getByText("Expedición de título")).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/tesoreria/resultado/EXP-2026-000001");
    expect(screen.queryByText(/S\/\s?\d/)).not.toBeInTheDocument();
    expect(screen.queryByText(/número de operación/i)).not.toBeInTheDocument();
  });

  it("no consulta si no recibió un CUT", () => {
    render(<PagoResultadoPublico />);
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Resultado de Tesorería" })).not.toBeInTheDocument();
  });
});
