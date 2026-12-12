import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import SelectorContextoPill from "../../../src/components/auth/SelectorContextoPill";
import SelectorContextoModal from "../../../src/components/auth/SelectorContextoModal";
import ProtectedRoute from "../../../src/routes/ProtectedRoute";
import { useAuthStore, type ContextoUsuario, type UsuarioPerfil } from "../../../src/stores/authStore";
import { apiClient } from "../../../src/api/client";
import { queryClient } from "../../../src/queryClient";
import { puedeUsarContextoPersonal } from "../../../src/utils/portales";

const DIR_ID = "00000000-0000-4000-8000-000000000020";
const SEC_ID = "00000000-0000-4000-8000-000000000022";

const CTX_DIR: ContextoUsuario = {
  idAsignacion: "1c23b133-59ff-42e2-8fbb-5d1a7b3e7d02",
  tipo: "ROL",
  codigo: "DIRECTOR",
  nombre: "Director",
  areaId: null,
  areaCodigo: null,
  areaNombre: null,
  permisos: [{ codigo: "FIRMA_FIRMAR", ambito: "GLOBAL", areaId: null }],
  vigenteDesde: "2026-01-01T00:00:00Z",
  vigenteHasta: null,
  activo: true,
};

const CTX_SEC: ContextoUsuario = {
  idAsignacion: "22222222-2222-4222-8222-222222222222",
  tipo: "ROL",
  codigo: "SECRETARIO",
  nombre: "Secretario",
  areaId: "area-sec",
  areaCodigo: "SEC",
  areaNombre: "Secretaría Académica",
  permisos: [{ codigo: "EXPEDIENTE_LEER", ambito: "AREA", areaId: "area-sec" }],
  vigenteDesde: "2026-01-01T00:00:00Z",
  vigenteHasta: null,
  activo: true,
};

const CTX_PERSONAL_SEC: ContextoUsuario = {
  idAsignacion: SEC_ID,
  tipo: "PERSONAL",
  codigo: "PERSONAL",
  nombre: "Contexto Personal (Mis Trámites)",
  areaId: null,
  areaCodigo: null,
  areaNombre: null,
  permisos: [],
  vigenteDesde: "1970-01-01T00:00:00Z",
  vigenteHasta: null,
  activo: true,
};

function RutaActual() {
  const { pathname } = useLocation();
  return <div data-testid="ruta-actual">{pathname}</div>;
}

describe("Cierre 01A.3 — Reglas A1 (Dirección General) y A2 (Cambio de Contexto sin 403)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    queryClient.clear();
    useAuthStore.setState({
      accessToken: "jwt-test",
      refreshToken: null,
      usuario: null,
      isAuthenticated: true,
      sesionVerificada: true,
      verificarSesion: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("A1: Director General con única autoridad efectiva NO ve selector ni opción PERSONAL", () => {
    const director: UsuarioPerfil = {
      id: DIR_ID,
      nombreCompleto: "Director General",
      correo: "director@iestp-suiza.edu.pe",
      rol: "DIRECTOR",
      roles: ["DIRECTOR"],
      contextoActivo: CTX_DIR,
      contextosDisponibles: [CTX_DIR],
      contextoPersonalDisponible: null,
    };
    useAuthStore.setState({ usuario: director });

    expect(puedeUsarContextoPersonal(director)).toBe(false);

    render(
      <MemoryRouter initialEntries={["/expedientes"]}>
        <SelectorContextoPill />
      </MemoryRouter>,
    );

    expect(screen.getByText("Director")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/Contexto Personal/i)).not.toBeInTheDocument();
  });

  it("A1: Encargatura de Dirección General (contextoPersonalDisponible=null) no muestra opción PERSONAL en modal", () => {
    const encargado: UsuarioPerfil = {
      id: SEC_ID,
      nombreCompleto: "Encargado DG",
      correo: "encargado@iestp-suiza.edu.pe",
      rol: "SECRETARIO",
      roles: ["SECRETARIO"],
      contextoActivo: CTX_SEC,
      contextosDisponibles: [CTX_SEC],
      contextoPersonalDisponible: null,
    };
    useAuthStore.setState({ usuario: encargado });

    render(<SelectorContextoModal abierto={true} bloqueante={false} />);
    expect(screen.queryByText(/Contexto Personal/i)).not.toBeInTheDocument();
  });

  it("A2: Cambiar de SECRETARIO en /expedientes a PERSONAL redirige a /mis-expedientes sin 403 y limpia caché", async () => {
    const clearSpy = vi.spyOn(queryClient, "clear");
    vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      data: {
        ok: true,
        accessToken: "jwt-personal-sec",
        mensaje: "Contexto personal activado",
        contextoActivo: CTX_PERSONAL_SEC,
      },
    });

    const secretario: UsuarioPerfil = {
      id: SEC_ID,
      nombreCompleto: "Operador Demo",
      correo: "operador@iestp-suiza.edu.pe",
      rol: "SECRETARIO",
      roles: ["SECRETARIO"],
      contextoActivo: CTX_SEC,
      contextosDisponibles: [CTX_SEC],
      contextoPersonalDisponible: CTX_PERSONAL_SEC,
    };
    useAuthStore.setState({ usuario: secretario });

    render(
      <MemoryRouter initialEntries={["/expedientes"]}>
        <SelectorContextoPill />
        <RutaActual />
        <Routes>
          <Route
            path="/expedientes"
            element={
              <ProtectedRoute requiredRoles={["SECRETARIO"]}>
                <div>BANDEJA_EXPEDIENTES</div>
              </ProtectedRoute>
            }
          />
          <Route
            path="/mis-expedientes"
            element={
              <ProtectedRoute allowPersonalPortal>
                <div>MIS_EXPEDIENTES_OK</div>
              </ProtectedRoute>
            }
          />
          <Route path="/acceso-denegado" element={<div>ERROR_403</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("BANDEJA_EXPEDIENTES")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Secretario/i }));
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar" }));

    await waitFor(() => {
      expect(screen.getByTestId("ruta-actual")).toHaveTextContent("/mis-expedientes");
    });
    expect(screen.getByText("MIS_EXPEDIENTES_OK")).toBeInTheDocument();
    expect(screen.queryByText("ERROR_403")).not.toBeInTheDocument();
    expect(clearSpy).toHaveBeenCalled();
  });

  it("A2: Portada pública (/) permanece accesible sin modal bloqueante y acceso prohibido directo mantiene 403", () => {
    const multiSinCtx: UsuarioPerfil = {
      id: SEC_ID,
      nombreCompleto: "Multi Contexto",
      correo: "multi@iestp-suiza.edu.pe",
      rol: "",
      roles: [],
      contextoActivo: undefined,
      contextosDisponibles: [CTX_SEC, { ...CTX_SEC, idAsignacion: "33333333-3333-4333-8333-333333333333", codigo: "DOCENTE", nombre: "Docente" }],
      requiereSeleccionContexto: true,
    };
    useAuthStore.setState({ usuario: multiSinCtx });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/"]}>
        <SelectorContextoPill />
        <div>PORTADA_PUBLICA_OK</div>
      </MemoryRouter>,
    );
    expect(screen.getByText("PORTADA_PUBLICA_OK")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    unmount();

    // Acceso deliberadamente prohibido a /administracion como SECRETARIO conserva 403
    useAuthStore.setState({
      usuario: {
        id: SEC_ID,
        nombreCompleto: "Operador Demo",
        correo: "operador@iestp-suiza.edu.pe",
        rol: "SECRETARIO",
        roles: ["SECRETARIO"],
        contextoActivo: CTX_SEC,
        contextosDisponibles: [CTX_SEC],
      },
    });
    render(
      <MemoryRouter initialEntries={["/administracion"]}>
        <Routes>
          <Route
            path="/administracion"
            element={
              <ProtectedRoute requiredRoles={["ADMINISTRADOR"]}>
                <div>ADMIN_ONLY</div>
              </ProtectedRoute>
            }
          />
          <Route path="/acceso-denegado" element={<div>ERROR_403_PROHIBIDO</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("ERROR_403_PROHIBIDO")).toBeInTheDocument();
  });
});
