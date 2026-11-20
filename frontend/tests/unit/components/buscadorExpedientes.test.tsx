/** Suite ENT-M04-01 · Buscador de expedientes académicos para revisión. */
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import BuscadorExpedientes from "../../../src/components/flujos/BuscadorExpedientes";
import type { WorkflowAcademico } from "../../../src/types/workflowAcademico";

const expediente: WorkflowAcademico = {
  idTramite: 1,
  cut: "EXP-2026-000001",
  codigoProcedimiento: "PROC-ACA-01",
  nombreTramite: "Titulación de Egresado",
  programa: "Contabilidad",
  solicitante: {
    idPersona: 1,
    numeroDocumento: "12345678",
    nombres: "Juan",
    apellidos: "Pérez",
    correoElectronico: "juan@example.com",
  },
  estado: "EN_TRAMITE",
  etapaActualId: 1,
  slaDiasTotales: 30,
  fechaRegistro: "2026-01-01T00:00:00.000Z",
  fechaLimiteSla: "2026-02-01T00:00:00.000Z",
  etapas: [],
};

function renderBuscador({
  expedientes = [expediente],
  onCargarPorCut = vi.fn().mockResolvedValue(undefined),
}: {
  expedientes?: WorkflowAcademico[];
  onCargarPorCut?: (cut: string) => Promise<void>;
} = {}) {
  const onSeleccionar = vi.fn();
  render(
    <BuscadorExpedientes
      expedientes={expedientes}
      expedienteActualId={null}
      onSeleccionar={onSeleccionar}
      onCargarPorCut={onCargarPorCut}
    />,
  );
  return { onSeleccionar, onCargarPorCut };
}

describe("Buscador de expedientes — ENT-M04-01", () => {
  it("filtra por CUT usando la lista ya cargada", async () => {
    const user = userEvent.setup();
    renderBuscador();

    await user.type(
      screen.getByLabelText(/Buscar expediente por número/i),
      "000001",
    );

    expect(screen.getByText(/EXP-2026-000001/)).toBeInTheDocument();
  });

  it("presionar Enter con un CUT ausente lo consulta al backend", async () => {
    const user = userEvent.setup();
    const onCargarPorCut = vi.fn().mockResolvedValue(undefined);
    renderBuscador({ expedientes: [], onCargarPorCut });

    await user.type(
      screen.getByLabelText(/Buscar expediente por número/i),
      "EXP-2026-000001{enter}",
    );

    await waitFor(() =>
      expect(onCargarPorCut).toHaveBeenCalledWith("EXP-2026-000001"),
    );
  });

  it("presionar Enter con un N.° numérico carga directo por id", async () => {
    const user = userEvent.setup();
    const { onSeleccionar } = renderBuscador({ expedientes: [] });

    await user.type(
      screen.getByLabelText(/Buscar expediente por número/i),
      "1{enter}",
    );

    expect(onSeleccionar).toHaveBeenCalledWith(1);
  });

  it("muestra el error cuando el backend no encuentra el CUT", async () => {
    const user = userEvent.setup();
    const onCargarPorCut = vi
      .fn()
      .mockRejectedValue(new Error("Expediente con CUT no encontrado."));
    renderBuscador({ expedientes: [], onCargarPorCut });

    await user.type(
      screen.getByLabelText(/Buscar expediente por número/i),
      "EXP-2026-000999{enter}",
    );

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Expediente con CUT no encontrado.");
  });
});
