import { describe, it, expect, beforeEach, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { useAuthStore } from "@/stores/authStore";
import { apiClient } from "@/api/client";
import { canAccessRoute } from "@/config/navigation.config";
import { queryClient } from "@/queryClient";
import NuevoUsuarioModal from "@/components/administracion/NuevoUsuarioModal";
import UsuariosPage from "@/pages/administracion/UsuariosPage";

vi.mock("@/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

const ROLES_CATALOGO = [
  { id: "r-super", codigo: "SUPERADMINISTRADOR", nombre: "Superadministrador" },
  { id: "r-dir", codigo: "DIRECTOR", nombre: "Director General" },
  { id: "r-esp", codigo: "ESPECIALISTA", nombre: "Especialista" },
  { id: "r-ciu", codigo: "CIUDADANO", nombre: "Ciudadano" },
];

const AREAS_CATALOGO = [
  { id: "11111111-1111-4111-8111-111111111111", sigla: "SDA", nombre: "Subdirección Académica" },
];

describe("Regresión — Alta de Usuario Institucional y Doble Contexto", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
      contextoActivo: "PERSONAL",
      contextosDisponibles: [{ tipo: "PERSONAL", descripcion: "Trámites personales", rol: "CIUDADANO" }],
    });
  });

  it("1. Limpia permisos, perfiles, areaId, cargoId y caché al cambiar INSTITUCIONAL -> PERSONAL", async () => {
    const clearSpy = vi.spyOn(queryClient, "clear");
    useAuthStore.setState({
      accessToken: "jwt-inst",
      isAuthenticated: true,
      contextoActivo: "INSTITUCIONAL",
      contextosDisponibles: [
        { tipo: "INSTITUCIONAL", descripcion: "Cargo", rol: "ESPECIALISTA", areaId: "area-sda", perfiles: ["GESTOR_ACADEMICO"] },
        { tipo: "PERSONAL", descripcion: "Personal", rol: "CIUDADANO" },
      ],
      usuario: {
        id: "u-1",
        nombreCompleto: "Colaborador Dual",
        correo: "dual@iestpsuiza.edu.pe",
        rol: "ESPECIALISTA",
        contexto: "INSTITUCIONAL",
        areaId: "area-sda",
        cargoId: "cargo-1",
        perfiles: ["GESTOR_ACADEMICO"],
        permisos: ["EXPEDIENTE_DERIVAR", "DICTAMEN_EMITIR"],
      },
    });
    window.localStorage.setItem("sigd_permisos", JSON.stringify(["EXPEDIENTE_DERIVAR"]));

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        ok: true,
        accessToken: "jwt-personal",
        contextoActivo: "PERSONAL",
        usuario: {
          id: "u-1",
          nombreCompleto: "Colaborador Dual",
          rol: "CIUDADANO",
          contexto: "PERSONAL",
          areaId: null,
          cargoId: null,
          perfiles: [],
          permisos: [],
        },
      },
    });

    await useAuthStore.getState().cambiarContexto("PERSONAL");

    const state = useAuthStore.getState();
    expect(clearSpy).toHaveBeenCalled();
    expect(state.contextoActivo).toBe("PERSONAL");
    expect(state.usuario?.rol).toBe("CIUDADANO");
    expect(state.usuario?.areaId).toBeUndefined();
    expect(state.usuario?.cargoId).toBeUndefined();
    expect(state.usuario?.perfiles).toEqual([]);
    expect(state.usuario?.permisos).toEqual([]);
    expect(window.localStorage.getItem("sigd_permisos")).toBeNull();
    expect(window.localStorage.getItem("sigd_contexto")).toBe("PERSONAL");
  });

  it("2. sincronizarContextos degrada a PERSONAL fail-closed si /auth/me deja de reportar contexto institucional", async () => {
    useAuthStore.setState({
      accessToken: "jwt-inst",
      isAuthenticated: true,
      contextoActivo: "INSTITUCIONAL",
      contextosDisponibles: [
        { tipo: "INSTITUCIONAL", descripcion: "Cargo", rol: "SECRETARIO" },
        { tipo: "PERSONAL", descripcion: "Personal", rol: "CIUDADANO" },
      ],
      usuario: {
        id: "u-2",
        nombreCompleto: "Usuario Revocado",
        correo: "revocado@iestpsuiza.edu.pe",
        rol: "SECRETARIO",
        contexto: "INSTITUCIONAL",
        areaId: "area-sda",
        cargoId: "cargo-2",
        perfiles: ["SECRETARIA"],
        permisos: ["EXPEDIENTE_DERIVAR"],
      },
    });
    window.localStorage.setItem("sigd_permisos", JSON.stringify(["EXPEDIENTE_DERIVAR"]));

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        id: "u-2",
        nombreCompleto: "Usuario Revocado",
        correo: "revocado@iestpsuiza.edu.pe",
        contextos: [{ tipo: "PERSONAL", descripcion: "Trámites personales", rol: "CIUDADANO" }],
      },
    });

    await useAuthStore.getState().sincronizarContextos();

    const state = useAuthStore.getState();
    expect(state.contextoActivo).toBe("PERSONAL");
    expect(state.usuario?.rol).toBe("CIUDADANO");
    expect(state.usuario?.areaId).toBeUndefined();
    expect(state.usuario?.cargoId).toBeUndefined();
    expect(state.usuario?.perfiles).toEqual([]);
    expect(state.usuario?.permisos).toEqual([]);
    expect(window.localStorage.getItem("sigd_permisos")).toBeNull();
  });

  it("3. Separa rutas por contexto y facultades reales (TESORERIA sin /expedientes, PERSONAL sin rutas internas)", () => {
    // TESORERIA sin perfil documental NO puede entrar a la bandeja /expedientes
    expect(canAccessRoute("TESORERIA", "/tesoreria", { contexto: "INSTITUCIONAL", perfiles: [] })).toBe(true);
    expect(canAccessRoute("TESORERIA", "/expedientes", { contexto: "INSTITUCIONAL", perfiles: [] })).toBe(false);
    // ADMINISTRADOR con perfil GESTOR_TESORERIA sí puede acceder a /tesoreria y /expedientes
    expect(
      canAccessRoute("ADMINISTRADOR", "/tesoreria", { contexto: "INSTITUCIONAL", perfiles: ["GESTOR_TESORERIA"] }),
    ).toBe(true);
    expect(
      canAccessRoute("ADMINISTRADOR", "/expedientes", { contexto: "INSTITUCIONAL", perfiles: ["GESTOR_TESORERIA"] }),
    ).toBe(true);

    // En contexto PERSONAL, se bloquea toda ruta institucional y se habilitan vistas personales
    expect(canAccessRoute("CIUDADANO", "/expedientes", "PERSONAL")).toBe(false);
    expect(canAccessRoute("CIUDADANO", "/tesoreria", "PERSONAL")).toBe(false);
    expect(canAccessRoute("CIUDADANO", "/administracion/usuarios", "PERSONAL")).toBe(false);
    expect(canAccessRoute("CIUDADANO", "/mis-expedientes", "PERSONAL")).toBe(true);
    expect(canAccessRoute("CIUDADANO", "/mi-perfil", "PERSONAL")).toBe(true);
    expect(canAccessRoute("CIUDADANO", "/casilla", "PERSONAL")).toBe(true);
  });

  it("4. NuevoUsuarioModal filtra roles según privilegio del solicitante y no promete cambio forzado inexistente", () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    const { rerender } = render(
      <NuevoUsuarioModal
        isOpen={true}
        onClose={onClose}
        onSuccess={onSuccess}
        roles={ROLES_CATALOGO}
        areas={AREAS_CATALOGO}
        rolSolicitante="ADMINISTRADOR"
      />,
    );

    expect(screen.queryByRole("option", { name: "Ciudadano" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Director General" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Superadministrador" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Especialista" })).toBeInTheDocument();
    expect(screen.queryByText(/deberá cambiarla al primer ingreso/i)).not.toBeInTheDocument();

    // Para SUPERADMINISTRADOR sí aparecen roles de gobierno/dirección
    rerender(
      <NuevoUsuarioModal
        isOpen={true}
        onClose={onClose}
        onSuccess={onSuccess}
        roles={ROLES_CATALOGO}
        areas={AREAS_CATALOGO}
        rolSolicitante="SUPERADMINISTRADOR"
      />,
    );
    expect(screen.getByRole("option", { name: "Director General" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Superadministrador" })).toBeInTheDocument();
  });

  it("5. UsuariosPage habilita el botón + Nuevo usuario para ADMINISTRADOR y SUPERADMINISTRADOR", async () => {
    vi.mocked(apiClient.get).mockImplementation((url: string) => {
      if (url.includes("/roles-permisos")) return Promise.resolve({ data: { roles: ROLES_CATALOGO } });
      if (url.includes("/organigrama")) return Promise.resolve({ data: AREAS_CATALOGO });
      return Promise.resolve({ data: { data: [] } });
    });

    useAuthStore.setState({
      isAuthenticated: true,
      contextoActivo: "INSTITUCIONAL",
      usuario: {
        id: "sup-1",
        nombreCompleto: "Super Admin",
        correo: "super@iestpsuiza.edu.pe",
        rol: "SUPERADMINISTRADOR",
        contexto: "INSTITUCIONAL",
      },
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <UsuariosPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("button", { name: /\+ Nuevo usuario/i })).toBeInTheDocument();
  });
});
