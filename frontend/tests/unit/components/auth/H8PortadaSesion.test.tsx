import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MainLayout from "@/layouts/MainLayout";
import HomePage from "@/pages/HomePage";
import ProtectedRoute from "@/routes/ProtectedRoute";
import { apiClient } from "@/api/client";
import { esRutaPublica } from "@/utils/rutasPublicas";
import { useAuthStore, type ContextoUsuario } from "@/stores/authStore";

function UbicacionActual() {
  return <span data-testid="ubicacion-actual">{useLocation().pathname}</span>;
}

const CONTEXTO_DIRECTOR_GLOBAL: ContextoUsuario = {
  idAsignacion: "1c23b133-59ff-42e2-8fbb-5d1a7b3e7d02",
  tipo: "ROL",
  codigo: "DIRECTOR",
  nombre: "Director General (Institucional)",
  areaId: null,
  areaNombre: null,
  permisos: [
    { codigo: "EXPEDIENTE_LEER", ambito: "GLOBAL", areaId: null },
    { codigo: "EXPEDIENTE_RESOLVER", ambito: "GLOBAL", areaId: null },
    { codigo: "FIRMA_FIRMAR", ambito: "GLOBAL", areaId: null },
  ],
  vigenteDesde: "2026-01-01T00:00:00Z",
  vigenteHasta: null,
  activo: true,
};

const CONTEXTO_DIRECTOR_DG: ContextoUsuario = {
  idAsignacion: "5e390f80-e5c4-4679-8f77-b2a215a2b016",
  tipo: "ROL",
  codigo: "DIRECTOR",
  nombre: "Director General (Dirección General)",
  areaId: "05f2ee8f-c90f-4239-898c-3ac113afc424",
  areaNombre: "Dirección General — Unidad Académica y Administrativa de Largo Alcance",
  permisos: [
    { codigo: "EXPEDIENTE_LEER", ambito: "AREA", areaId: "05f2ee8f-c90f-4239-898c-3ac113afc424" },
    { codigo: "EXPEDIENTE_RESOLVER", ambito: "AREA", areaId: "05f2ee8f-c90f-4239-898c-3ac113afc424" },
  ],
  vigenteDesde: "2026-01-01T00:00:00Z",
  vigenteHasta: null,
  activo: true,
};

function montarConLayout(rutaInicial = "/") {
  return render(
    <MemoryRouter initialEntries={[rutaInicial]}>
      <Routes>
        <Route path="/" element={<MainLayout><HomePage /></MainLayout>} />
        <Route path="/consulta" element={<MainLayout><div>Consulta pública libre</div></MainLayout>} />
        <Route path="/validador-cvd" element={<MainLayout><div>Validador CVD libre</div></MainLayout>} />
        <Route path="/tramite" element={<MainLayout><div>Mesa de partes pública libre</div></MainLayout>} />
        <Route path="/login" element={<MainLayout><div>Login SIGD</div></MainLayout>} />
        <Route path="/acceso-denegado" element={<MainLayout><div>Acceso denegado</div></MainLayout>} />
        <Route
          path="/expedientes"
          element={
            <MainLayout>
              <ProtectedRoute requiredRoles={["DIRECTOR"]}>
                <div>Bandeja operativa protegida</div>
              </ProtectedRoute>
            </MainLayout>
          }
        />
        <Route
          path="/administracion"
          element={
            <MainLayout>
              <ProtectedRoute requiredRoles={["ADMINISTRADOR"]}>
                <div>Panel admin protegido</div>
              </ProtectedRoute>
            </MainLayout>
          }
        />
      </Routes>
      <UbicacionActual />
    </MemoryRouter>,
  );
}

describe("H8 — Portada pública libre de bloqueo por Contexto de Trabajo Institucional", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
      sesionVerificada: false,
    });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("identifica correctamente rutas públicas frente a rutas operativas protegidas", () => {
    expect(esRutaPublica("/")).toBe(true);
    expect(esRutaPublica("/consulta")).toBe(true);
    expect(esRutaPublica("/consulta/EXP-2026-001")).toBe(true);
    expect(esRutaPublica("/validador-cvd")).toBe(true);
    expect(esRutaPublica("/tramite")).toBe(true);
    expect(esRutaPublica("/tramite/mesa-partes-virtual")).toBe(true);
    expect(esRutaPublica("/expedientes")).toBe(false);
    expect(esRutaPublica("/tramite/ventanilla-presencial")).toBe(false);
    expect(esRutaPublica("/tramites/mis-expedientes")).toBe(false);
    expect(esRutaPublica("/administracion")).toBe(false);
  });

  it("Caso A: Visitante sin sesión ve / completamente libre sin modal de contexto ni redirección", () => {
    montarConLayout("/");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Gestión Documentaria");
    expect(screen.getByRole("heading", { name: "Servicios digitales" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("ubicacion-actual")).toHaveTextContent("/");
  });

  it("Caso B: Sesión con contexto único/preseleccionado válido renderiza / sin modal bloqueante", () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: { ok: false } });
    useAuthStore.setState({
      accessToken: "jwt-dir-ctx",
      refreshToken: "ref-dir-ctx",
      isAuthenticated: true,
      sesionVerificada: true,
      usuario: {
        id: "00000000-0000-0000-0000-000000000020",
        nombreCompleto: "Dr. Director Demo",
        correo: "director.demo@sandbox.invalid",
        rol: "DIRECTOR",
        roles: ["DIRECTOR"],
        permisos: CONTEXTO_DIRECTOR_DG.permisos as any,
        contextoActivo: CONTEXTO_DIRECTOR_DG,
        contextosDisponibles: [CONTEXTO_DIRECTOR_DG, CONTEXTO_DIRECTOR_GLOBAL],
        requiereSeleccionContexto: false,
        contextoRevocado: false,
      },
    });

    montarConLayout("/");
    expect(screen.getByRole("heading", { name: "Módulos de Gestión Autorizados" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bandeja de Expedientes" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Caso C: Sesión expirada/inválida/revocada en storage limpia sesión tras 401/403 y deja / utilizable sin bucle", async () => {
    localStorage.setItem("sigd_token", "jwt-expirado");
    localStorage.setItem("sigd_rol", "DIRECTOR");
    useAuthStore.setState({
      accessToken: "jwt-expirado",
      refreshToken: "refresh-revocado",
      isAuthenticated: true,
      sesionVerificada: false,
      usuario: null,
    });

    vi.spyOn(apiClient, "get").mockRejectedValueOnce({ status: 401, response: { status: 401 } });
    await useAuthStore.getState().verificarSesion();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(localStorage.getItem("sigd_token")).toBeNull();

    montarConLayout("/");
    expect(screen.getByRole("heading", { name: "Servicios digitales" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Caso D: Director multi-contexto sin selección previa NO bloquea /, muestra selector bajo demanda con diseño responsivo y sí exige contexto en ruta protegida", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: { ok: false } });
    useAuthStore.setState({
      accessToken: "jwt-director-sin-ctx",
      refreshToken: "ref-director",
      isAuthenticated: true,
      sesionVerificada: true,
      usuario: {
        id: "00000000-0000-0000-0000-000000000020",
        nombreCompleto: "Dr. Director Demo",
        correo: "director.demo@iestpsuiza.edu.pe",
        rol: "",
        roles: [],
        permisos: [],
        contextoActivo: undefined,
        contextosDisponibles: [CONTEXTO_DIRECTOR_DG, CONTEXTO_DIRECTOR_GLOBAL],
        requiereSeleccionContexto: true,
        contextoRevocado: false,
      },
    });

    // 1. En portada "/" y rutas públicas NO bloquea
    const { unmount } = montarConLayout("/");
    expect(screen.getByRole("heading", { name: "Servicios digitales" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Se ofrece píldora para abrir selector voluntariamente, cerrable con X o Escape y sin desbordamiento
    const botonPill = screen.getByRole("button", { name: /Elegir Contexto/i });
    fireEvent.click(botonPill);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog.firstElementChild?.className).toContain("max-w-[calc(100vw-1.5rem)]");
    expect(screen.getByText(/Institucional Global/i)).toBeInTheDocument();
    expect(screen.getByText(/Dirección General — Unidad Académica/i)).toBeInTheDocument();
    // Regla definitiva A1: el Director General en ejercicio NO dispone de Contexto Personal
    expect(screen.queryByText(/Contexto Personal \(Mis Trámites\)/i)).not.toBeInTheDocument();

    // Cierre por Escape funciona porque en portada NO es bloqueante
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    unmount();

    // 2. Al ingresar intencionalmente a /expedientes, sí solicita contexto (con escape limpio vía Cerrar sesión o selección)
    vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      status: 200,
      data: {
        ok: true,
        contextoActivo: CONTEXTO_DIRECTOR_DG,
        accessToken: "jwt-director-dg-activo",
        mensaje: "Contexto seleccionado",
      },
    });

    montarConLayout("/expedientes");
    const modalProtegido = screen.getByRole("dialog");
    expect(modalProtegido).toBeInTheDocument();
    expect(screen.queryByText("Bandeja operativa protegida")).not.toBeInTheDocument();
    expect(within(modalProtegido).getByRole("button", { name: /Cerrar sesión/i })).toBeInTheDocument();

    const botonesSeleccionar = screen.getAllByRole("button", { name: "Seleccionar" });
    fireEvent.click(botonesSeleccionar[0]);

    await waitFor(() => {
      expect(screen.getByText("Bandeja operativa protegida")).toBeInTheDocument();
    });
    expect(useAuthStore.getState().usuario?.requiereSeleccionContexto).toBe(false);
  });

  it("Caso E: Rutas públicas /consulta, /validador-cvd y /tramite permanecen libres incluso con multisesión sin contexto, y logout limpia estado", () => {
    useAuthStore.setState({
      accessToken: "jwt-multi",
      refreshToken: "ref-multi",
      isAuthenticated: true,
      sesionVerificada: true,
      usuario: {
        id: "00000000-0000-0000-0000-000000000020",
        nombreCompleto: "Dr. Director Demo",
        correo: "director.demo@iestpsuiza.edu.pe",
        rol: "",
        roles: [],
        permisos: [],
        contextoActivo: undefined,
        contextosDisponibles: [CONTEXTO_DIRECTOR_DG, CONTEXTO_DIRECTOR_GLOBAL],
        requiereSeleccionContexto: true,
      },
    });

    for (const [ruta, texto] of [
      ["/consulta", "Consulta pública libre"],
      ["/validador-cvd", "Validador CVD libre"],
      ["/tramite", "Mesa de partes pública libre"],
    ] as const) {
      const { unmount } = montarConLayout(ruta);
      expect(screen.getByText(texto)).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      unmount();
    }

    useAuthStore.getState().logout();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().usuario).toBeNull();
  });
});
