import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import HeaderInstitucional from "./HeaderInstitucional";
import { useAuthStore } from "../stores/authStore";

describe("HeaderInstitucional — navegación de Tesorería", () => {
  beforeEach(() => {
    useAuthStore.setState({
      accessToken: "access",
      refreshToken: "refresh",
      isAuthenticated: true,
      isSessionValidated: true,
      sessionValidationError: null,
      usuario: {
        id: "admin-test",
        nombreCompleto: "Superadministrador de prueba",
        correo: "admin@suiza.edu.pe",
        rol: "SUPER_ADMIN",
        permisos: ["admin:acceso", "EXPEDIENTE_LEER", "tesoreria:leer"],
      },
    });
  });

  afterEach(() => cleanup());

  it("muestra Tesorería en su posición institucional cuando el perfil validado tiene lectura", () => {
    render(<MemoryRouter initialEntries={["/administracion"]}><HeaderInstitucional /></MemoryRouter>);
    const navigation = within(screen.getByRole("navigation", { name: "Navegación principal" }));
    const labels = navigation.getAllByRole("link").map((link) => link.textContent?.trim());

    expect(labels.indexOf("Tesorería")).toBe(labels.indexOf("Expedientes") + 1);
    expect(labels.indexOf("Casilla")).toBe(labels.indexOf("Tesorería") + 1);
  });

  it("oculta Tesorería mientras el perfil guardado no se haya revalidado", () => {
    useAuthStore.setState({ isSessionValidated: false });
    render(<MemoryRouter initialEntries={["/administracion"]}><HeaderInstitucional /></MemoryRouter>);
    const navigation = within(screen.getByRole("navigation", { name: "Navegación principal" }));

    expect(navigation.queryByRole("link", { name: /tesorería/i })).not.toBeInTheDocument();
  });
});
