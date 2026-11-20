// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../api/client";
import BandejaExpedientesPage from "../pages/expedientes/BandejaExpedientesPage";
import ExpedienteDetallePage from "../pages/expedientes/ExpedienteDetallePage";
import ProtectedRoute from "../routes/ProtectedRoute";
import { permisosIniciales } from "./useRbacConfig";

function renderBandeja() {
  const cliente = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={cliente}>
      <MemoryRouter initialEntries={["/expedientes"]}>
        <Routes>
          <Route
            path="/expedientes"
            element={
              <ProtectedRoute
                requiredRoles={["SUPER_ADMIN", "DIRECTOR", "DOCENTE", "MESA_PARTES"]}
                requiredModule="Expedientes"
                requiredAction="ver"
              >
                <BandejaExpedientesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/expedientes/:id"
            element={
              <ProtectedRoute
                requiredRoles={["SUPER_ADMIN", "DIRECTOR", "DOCENTE", "MESA_PARTES"]}
                requiredModule="Expedientes"
                requiredAction="ver"
              >
                <ExpedienteDetallePage />
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<h1>Iniciar sesión</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Entrar a la Bandeja de Expedientes con sesión local/demo", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("sigd_token", `demo-jwt-${Date.now()}`);
    localStorage.setItem("sigd_rol", "DOCENTE");
    localStorage.setItem("sigd_permisos", JSON.stringify(permisosIniciales));
  });

  it("muestra la bandeja con datos locales, sin llamar al backend ni redirigir al login", async () => {
    const getSpy = vi.spyOn(apiClient, "get");
    const postSpy = vi.spyOn(apiClient, "post");

    renderBandeja();

    expect(
      await screen.findByRole("heading", {
        name: /Bandeja de Trabajo Diario/i,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("table", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Iniciar sesión/i }),
    ).not.toBeInTheDocument();

    // La sesión demo no puede autenticar RutaDoc: no se hace el viaje al API
    // que antes producía el 401 -> logout -> redirección a /login.
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem("sigd_token")).toMatch(/^demo-jwt-/);
    expect(localStorage.getItem("sigd_rol")).toBe("DOCENTE");
  });

  it("al pulsar Ver abre el detalle con su trazabilidad sin expulsar al login", async () => {
    const getSpy = vi.spyOn(apiClient, "get");
    const postSpy = vi.spyOn(apiClient, "post");

    renderBandeja();

    const botonesVer = await screen.findAllByRole("button", {
      name: "Ver",
    }, { timeout: 3000 });
    fireEvent.click(botonesVer[0]);

    expect(
      await screen.findByRole("heading", { name: /EXP-2026-\d+/ }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", {
        name: /Hoja de Ruta y Trazabilidad/i,
      }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Iniciar sesión/i }),
    ).not.toBeInTheDocument();

    // Ni la bandeja, ni el detalle, ni la bitácora hicieron una petición 401.
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem("sigd_token")).toMatch(/^demo-jwt-/);
    expect(localStorage.getItem("sigd_rol")).toBe("DOCENTE");
  });
});
