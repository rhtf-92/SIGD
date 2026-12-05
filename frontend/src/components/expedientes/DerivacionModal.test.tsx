// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DerivacionModal from "./DerivacionModal";
import { UNIDADES_DESTINO_OFICIALES } from "../../hooks/useUnidadesDestino";
import type { AccionExpediente, ResultadoDerivacion, SolicitudDerivacion } from "../../types/expedienteActions";

function crearAccionMock(): AccionExpediente<SolicitudDerivacion, ResultadoDerivacion> {
  return {
    disponible: true,
    pending: false,
    estado: "idle",
    error: null,
    resultado: undefined,
    restablecer: vi.fn(),
    ejecutar: vi.fn().mockResolvedValue(true),
  };
}

describe("DerivacionModal — selección eficiente por botones", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
  });

  it("permite seleccionar el destino por botón, rellena el proveído sugerido y envía en 2 clics", async () => {
    const accion = crearAccionMock();
    const onClose = vi.fn();

    render(
      <DerivacionModal
        open
        onClose={onClose}
        expediente={{
          id: "exp-1",
          codigo: "EXP-2026-000010",
          unidadOrigenId: "2720dcef-cc8b-440a-a43e-ff83a93266f1",
        }}
        unidades={{ estado: "listo", datos: UNIDADES_DESTINO_OFICIALES }}
        accion={accion}
      />,
    );

    const grupoUnidades = screen.getByRole("group", { name: "Unidades de destino" });
    const btnSubDir = within(grupoUnidades).getByRole("button", { name: /Sub Dirección/i });
    fireEvent.click(btnSubDir);

    expect(btnSubDir).toHaveAttribute("aria-pressed", "true");
    const textarea = screen.getByLabelText(/Proveído motivado/i) as HTMLTextAreaElement;
    expect(textarea.value).toMatch(/Sub Dirección/i);

    const btnEnviar = screen.getByRole("button", { name: /Derivar a Sub Dirección →/i });
    fireEvent.click(btnEnviar);

    await waitFor(() => {
      expect(accion.ejecutar).toHaveBeenCalledWith({
        expediente: {
          id: "exp-1",
          codigo: "EXP-2026-000010",
          unidadOrigenId: "2720dcef-cc8b-440a-a43e-ff83a93266f1",
        },
        unidadDestinoId: "f1e2d3c4-b5a6-4789-9012-345678900001",
        proveido: expect.stringMatching(/Sub Dirección/i),
      });
    });
  });

  it("permite filtrar áreas por búsqueda, cambiar proveído con chip rápido y respetar destinoInicialId", () => {
    const accion = crearAccionMock();

    render(
      <DerivacionModal
        open
        onClose={vi.fn()}
        expediente={{
          id: "exp-2",
          codigo: "EXP-2026-000011",
          unidadOrigenId: "24987bfe-5378-40ba-9c80-a7015e3a6c02",
        }}
        unidades={{ estado: "listo", datos: UNIDADES_DESTINO_OFICIALES }}
        accion={accion}
        destinoInicialId="97f7e7b8-b519-4c0b-b880-a6246cf95e12"
      />,
    );

    expect(screen.getByRole("button", { name: /Derivar a Secretaría Académica →/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+ Archivo y custodia" }));
    const textarea = screen.getByLabelText(/Proveído motivado/i) as HTMLTextAreaElement;
    expect(textarea.value).toMatch(/Archivo Central/i);

    fireEvent.change(screen.getByPlaceholderText(/Buscar área o sigla/i), {
      target: { value: "Enfermería" },
    });
    expect(screen.getByRole("button", { name: /Enfermería Técnica/i })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Buscar área o sigla/i), {
      target: { value: "Dirección General" },
    });
    expect(screen.getByRole("button", { name: /Dirección General.*\(origen\)/i })).toBeDisabled();
  });
});
