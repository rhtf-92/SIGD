import { describe, expect, it, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "../../../src/routes/ProtectedRoute";
import { useAuthStore } from "../../../src/stores/authStore";

function renderProtected(rol: string) {
  window.localStorage.setItem("sigd_token", "token-demo");
  window.localStorage.setItem("sigd_rol", rol);
  useAuthStore.setState({
    accessToken: "token-demo",
    refreshToken: "refresh-demo",
    usuario: {
      id: "u-1",
      nombreCompleto: "Usuario Prueba",
      correo: "usuario@iestp-suiza.edu.pe",
      rol: rol as never,
    },
    isAuthenticated: true,
  });

  return render(
    <MemoryRouter initialEntries={["/expedientes"]}>
      <Routes>
        <Route
          path="/expedientes"
          element={
            <ProtectedRoute requiredRoles={["DOCENTE", "SECRETARIO", "ESPECIALISTA", "MESA_PARTES", "DIRECTOR", "SUPER_ADMIN", "ADMINISTRADOR"]}>
              <div>Bandeja Expedientes OK</div>
            </ProtectedRoute>
          }
        />
        <Route path="/acceso-denegado" element={<div>403 Acceso Denegado</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProtectedRoute — acceso a /expedientes", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAuthStore.setState({ accessToken: null, refreshToken: null, usuario: null, isAuthenticated: false });
  });

  it.each([
    "DOCENTE",
    "SECRETARIO",
    "ESPECIALISTA",
    "MESA_PARTES",
    "DIRECTOR",
    "SUPER_ADMIN",
    "ADMINISTRADOR",
  ])("permite acceso a /expedientes para rol %s sin redirigir a 403", (rol) => {
    renderProtected(rol);
    expect(screen.getByText("Bandeja Expedientes OK")).toBeInTheDocument();
  });

  it("redirige a 403 /acceso-denegado para rol ESTUDIANTE", () => {
    renderProtected("ESTUDIANTE");
    expect(screen.getByText("403 Acceso Denegado")).toBeInTheDocument();
  });
});
