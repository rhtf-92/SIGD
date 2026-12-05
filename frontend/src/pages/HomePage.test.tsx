import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "./HomePage";
import { useAuthStore } from "../stores/authStore";

function LocationText() {
  const location = useLocation();
  return <output>{location.pathname}{location.search}</output>;
}

describe("HomePage", () => {
  beforeEach(() => {
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
    });
  });

  it("envía la consulta a TUPA con el parámetro q codificado", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route element={<HomePage />} path="/" />
          <Route element={<LocationText />} path="/tupa" />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Busca un trámite del TUPA"), {
      target: { value: "certificado de estudios" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
    expect(screen.getByRole("status")).toHaveTextContent("/tupa?q=certificado%20de%20estudios");
  });

  it("muestra solo los accesos públicos definidos sin la cinta de cifras del TUPA vigente", () => {
    render(<MemoryRouter><HomePage /></MemoryRouter>);
    expect(screen.queryByLabelText("Datos del TUPA vigente")).not.toBeInTheDocument();
    expect(screen.queryByText(/trámites en el TUPA vigente/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Mesa de Partes Virtual/ })[0]).toHaveAttribute("href", "/tramite/mesa-partes-virtual");
    expect(screen.getAllByRole("link", { name: /Consultar expediente/ })[0]).toHaveAttribute("href", "/consulta");
  });

  it("muestra módulos operativos específicos al ingresar con rol MESA_PARTES", async () => {
    useAuthStore.setState({
      accessToken: "token-mesa-partes",
      isAuthenticated: true,
      usuario: {
        id: "usr-mp-1",
        nombreCompleto: "Operador Mesa de Partes",
        correo: "mesapartes@iestpsuiza.edu.pe",
        rol: "MESA_PARTES",
      },
    });

    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    );

    expect(screen.getByText("MESA DE PARTES · MÓDULOS OPERATIVOS")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bandeja de Expedientes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ventanilla Presencial" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Atención de Trámites" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ir a Bandeja de Expedientes/i })).toHaveAttribute("href", "/expedientes");
  });
});
