import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "../../../src/routes/ProtectedRoute";
import HeaderInstitucional from "../../../src/components/HeaderInstitucional";
import SelectorContextoModal from "../../../src/components/auth/SelectorContextoModal";
import HomePage from "../../../src/pages/HomePage";
import { useAuthStore, type ContextoUsuario, type UsuarioPerfil } from "../../../src/stores/authStore";
import { apiClient } from "../../../src/api/client";
import {
  esCasillaHabilitadaUsuario,
  puedeAccederBandejaAdministrativa,
  puedeAccederMisExpedientesUsuario,
  resolverPortalUsuario,
} from "../../../src/utils/portales";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const CONTEXTO_PERSONAL: ContextoUsuario = {
  idAsignacion: USER_ID,
  tipo: "PERSONAL",
  codigo: "PERSONAL",
  nombre: "Contexto Personal (Mis Trámites)",
  areaId: null,
  areaCodigo: null,
  areaNombre: null,
  permisos: [],
  vigenteDesde: "2026-01-01T00:00:00Z",
  vigenteHasta: null,
  activo: true,
};

function renderProtected(route: React.ReactElement, initialPath = "/protegida") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/protegida" element={route} />
        <Route path="/acceso-denegado" element={<div>ACCESO_DENEGADO</div>} />
        <Route path="/login" element={<div>PANTALLA_LOGIN</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Cierre R2.1 + R2.2 — Portales diferenciados, docente B3, casilla C y contexto personal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    useAuthStore.setState({
      accessToken: "jwt-test",
      refreshToken: null,
      usuario: null,
      isAuthenticated: true,
      sesionVerificada: true,
      verificarSesion: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("Externo sin vínculo con M41 activa accede a Portal Externo pero NO a Casilla Electrónica ni bandeja", () => {
    const externo: UsuarioPerfil = {
      id: USER_ID,
      nombreCompleto: "Postulante Externo",
      correo: "postulante@example.test",
      rol: "CIUDADANO",
      roles: ["CIUDADANO"],
      identidadInstitucional: {
        esquemaMigrado: true,
        tipoMembresia: "EXTERNO_PORTAL",
        portalRecomendado: "PORTAL_EXTERNO",
        casillaElegible: false,
        vinculosActivos: [],
        vinculosPendientesCount: 0,
      },
    };
    useAuthStore.setState({ usuario: externo });

    expect(resolverPortalUsuario(externo)).toBe("PORTAL_EXTERNO");
    expect(esCasillaHabilitadaUsuario(externo)).toBe(false);
    expect(puedeAccederBandejaAdministrativa(externo)).toBe(false);
    expect(puedeAccederMisExpedientesUsuario(externo)).toBe(true);

    renderProtected(
      <ProtectedRoute allowCasillaPortal>
        <div>CASILLA_OK</div>
      </ProtectedRoute>,
    );
    expect(screen.getByText("ACCESO_DENEGADO")).toBeInTheDocument();
  });

  it("Estudiante y Docente validados tienen Casilla Electrónica y Portal Personal cuando no operan en bandeja", () => {
    const estudiante: UsuarioPerfil = {
      id: USER_ID,
      nombreCompleto: "Estudiante Suiza",
      correo: "est@iestpsuiza.edu.pe",
      rol: "ESTUDIANTE",
      roles: ["ESTUDIANTE"],
      identidadInstitucional: {
        esquemaMigrado: true,
        tipoMembresia: "INTERNO_VALIDADO",
        portalRecomendado: "PORTAL_PERSONAL",
        casillaElegible: true,
        vinculosActivos: [{
          vinculoId: "v1",
          tipoVinculo: "ESTUDIANTE",
          estado: "ACTIVO",
          programaCodigo: "DSI",
          fechaInicio: "2026-01-01T00:00:00Z",
          fechaFin: null,
          fuenteValidacion: "SECRETARIA_ACADEMICA",
        }],
        vinculosPendientesCount: 0,
      },
    };
    useAuthStore.setState({ usuario: estudiante });

    expect(resolverPortalUsuario(estudiante)).toBe("PORTAL_PERSONAL");
    expect(esCasillaHabilitadaUsuario(estudiante)).toBe(true);

    renderProtected(
      <ProtectedRoute allowCasillaPortal>
        <div>CASILLA_PERMITIDA</div>
      </ProtectedRoute>,
    );
    expect(screen.getByText("CASILLA_PERMITIDA")).toBeInTheDocument();
  });

  it("Regla B3: Docente evaluador sin asignación operativa bloquea bandeja /expedientes y conserva /expedientes/mis-evaluaciones y Casilla", () => {
    const docente: UsuarioPerfil = {
      id: USER_ID,
      nombreCompleto: "Docente Evaluador",
      correo: "docente@iestpsuiza.edu.pe",
      rol: "DOCENTE",
      roles: ["DOCENTE"],
      permisos: [{ codigo: "EXPEDIENTE_EVALUAR", ambito: "AREA", areaId: "area-sec" }],
      identidadInstitucional: {
        esquemaMigrado: true,
        tipoMembresia: "INTERNO_VALIDADO",
        portalRecomendado: "PORTAL_PERSONAL",
        casillaElegible: true,
        vinculosActivos: [{
          vinculoId: "v2",
          tipoVinculo: "DOCENTE_NOMBRADO",
          estado: "ACTIVO",
          programaCodigo: "DSI",
          fechaInicio: "2026-01-01T00:00:00Z",
          fechaFin: null,
          fuenteValidacion: "RRHH_ADMINISTRACION",
        }],
        vinculosPendientesCount: 0,
      },
    };
    useAuthStore.setState({ usuario: docente });

    expect(puedeAccederBandejaAdministrativa(docente)).toBe(false);
    expect(esCasillaHabilitadaUsuario(docente)).toBe(true);

    const viewBandeja = renderProtected(
      <ProtectedRoute
        requiredRoles={["DIRECTOR", "JEFE_UNIDAD_ACADEMICA", "COORDINADOR_AREA", "SECRETARIO", "MESA_PARTES"]}
        requiredCapacidades={["GESTOR_APOYO_AREA"]}
      >
        <div>BANDEJA_GENERAL</div>
      </ProtectedRoute>,
    );
    expect(screen.getByText("ACCESO_DENEGADO")).toBeInTheDocument();
    viewBandeja.unmount();

    renderProtected(
      <ProtectedRoute requiredRoles={["DOCENTE"]}>
        <div>MIS_EVALUACIONES_DOCENTE</div>
      </ProtectedRoute>,
    );
    expect(screen.getByText("MIS_EVALUACIONES_DOCENTE")).toBeInTheDocument();
  });

  it("Header y HomePage muestran Portal Interno Personal para contexto PERSONAL y permiten /mis-expedientes sin rol CIUDADANO", () => {
    const trabajadorPersonal: UsuarioPerfil = {
      id: USER_ID,
      nombreCompleto: "Secretario en Modo Personal",
      correo: "sec@iestpsuiza.edu.pe",
      rol: "PERSONAL",
      roles: ["PERSONAL"],
      contextoPersonalDisponible: CONTEXTO_PERSONAL,
      contextoActivo: CONTEXTO_PERSONAL,
      identidadInstitucional: {
        esquemaMigrado: true,
        tipoMembresia: "INTERNO_VALIDADO",
        portalRecomendado: "PORTAL_PERSONAL",
        casillaElegible: true,
        vinculosActivos: [{
          vinculoId: "v3",
          tipoVinculo: "ADMINISTRATIVO",
          estado: "ACTIVO",
          programaCodigo: null,
          fechaInicio: "2026-01-01T00:00:00Z",
          fechaFin: null,
          fuenteValidacion: "RRHH_ADMINISTRACION",
        }],
        vinculosPendientesCount: 0,
      },
    };
    useAuthStore.setState({ usuario: trabajadorPersonal });

    expect(resolverPortalUsuario(trabajadorPersonal)).toBe("PORTAL_PERSONAL");
    expect(puedeAccederBandejaAdministrativa(trabajadorPersonal)).toBe(false);
    expect(puedeAccederMisExpedientesUsuario(trabajadorPersonal)).toBe(true);

    render(
      <MemoryRouter>
        <HeaderInstitucional />
        <HomePage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("badge-portal-activo")).toHaveTextContent("Portal Interno Personal");
    expect(screen.getAllByText(/Mis Expedientes/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Casilla Electrónica/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Bandeja de Expedientes/i)).not.toBeInTheDocument();
  });

  it("SelectorContextoModal expone Contexto Personal junto al rol institucional e invoca seleccionar-contexto con idUsuario", async () => {
    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      data: {
        ok: true,
        accessToken: "jwt-personal",
        mensaje: "Contexto personal",
        contextoActivo: CONTEXTO_PERSONAL,
      },
    });

    const ctxCoord: ContextoUsuario = {
      idAsignacion: "22222222-2222-4222-8222-222222222222",
      tipo: "ROL",
      codigo: "COORDINADOR_AREA",
      nombre: "Coordinador de Área",
      areaId: "area-ua",
      areaCodigo: "UA",
      areaNombre: "Unidad Académica",
      permisos: [],
      vigenteDesde: "2026-01-01T00:00:00Z",
      vigenteHasta: null,
      activo: true,
    };

    useAuthStore.setState({
      usuario: {
        id: USER_ID,
        nombreCompleto: "Coordinador Suiza",
        correo: "coord@iestpsuiza.edu.pe",
        rol: "COORDINADOR_AREA",
        roles: ["COORDINADOR_AREA"],
        contextoPersonalDisponible: CONTEXTO_PERSONAL,
        contextoActivo: ctxCoord,
        contextosDisponibles: [ctxCoord],
      },
    });

    const alCerrar = vi.fn();
    render(<SelectorContextoModal abierto={true} alCerrar={alCerrar} bloqueante={false} />);

    expect(screen.getByText(/Contexto Personal \(Mis Trámites\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar" }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith("/api/v1/auth/seleccionar-contexto", {
        idAsignacion: USER_ID,
      });
    });
    expect(useAuthStore.getState().usuario?.rol).toBe("PERSONAL");
    expect(useAuthStore.getState().usuario?.contextoActivo?.tipo).toBe("PERSONAL");
  });
});
