import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MisExpedientesPage from "../../../src/pages/tramite/MisExpedientesPage";
import ProtectedRoute from "../../../src/routes/ProtectedRoute";
import { useAuthStore, type UsuarioPerfil } from "../../../src/stores/authStore";
import { apiClient } from "../../../src/api/client";
import { esCasillaHabilitadaUsuario, resolverPortalUsuario } from "../../../src/utils/portales";

const USER_EXT_ID = "11111111-1111-4111-8111-111111111111";

describe("IMP-01A.4 — Bandeja ciudadana (En proceso / Finalizados) y bloqueo de Casillero para externos", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      accessToken: "jwt-ext",
      refreshToken: null,
      isAuthenticated: true,
      sesionVerificada: true,
      usuario: {
        id: USER_EXT_ID,
        nombreCompleto: "Ciudadano Externo",
        correo: "externo@correo.test",
        rol: "CIUDADANO",
        roles: ["CIUDADANO"],
        identidadInstitucional: {
          esquemaMigrado: true,
          modeloActivado: false,
          tipoMembresia: "EXTERNO_PORTAL",
          portalRecomendado: "PORTAL_EXTERNO",
          casillaElegible: false,
          vinculosActivos: [],
          vinculosPendientesCount: 0,
        },
      },
      verificarSesion: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("Separa trámites en proceso y finalizados conservando resultados favorables y desfavorables", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      if (url.includes("solicitudes-vinculacion")) {
        return { data: [] };
      }
      return {
        data: {
          items: [
            {
              id: "e1",
              cut: "EXP-2026-000301",
              asunto: "Trámite en evaluación",
              estado: "EN_EVALUACION",
              procedimiento: "Certificado de Estudios",
              fecha_radicacion: "2026-11-10T10:00:00Z",
              categoriaBandeja: "EN_PROCESO",
              resultadoTipo: "EN_TRAMITE",
            },
            {
              id: "e2",
              cut: "EXP-2026-000302",
              asunto: "Constancia aprobada",
              estado: "ATENDIDO",
              procedimiento: "Constancia de Egresado",
              fecha_radicacion: "2026-10-15T10:00:00Z",
              categoriaBandeja: "FINALIZADO",
              resultadoTipo: "FAVORABLE",
            },
            {
              id: "e3",
              cut: "EXP-2026-000303",
              asunto: "Traslado improcedente",
              estado: "RECHAZADO",
              procedimiento: "Traslado Interno",
              fecha_radicacion: "2026-10-05T10:00:00Z",
              categoriaBandeja: "FINALIZADO",
              resultadoTipo: "DESFAVORABLE",
            },
          ],
        },
      };
    });

    render(
      <MemoryRouter initialEntries={["/mis-expedientes"]}>
        <MisExpedientesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("EXP-2026-000301")).toBeInTheDocument();
    });
    expect(screen.queryByText("EXP-2026-000302")).not.toBeInTheDocument();
    expect(screen.queryByText("EXP-2026-000303")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Finalizados \(2\)/i }));
    expect(screen.getByText("EXP-2026-000302")).toBeInTheDocument();
    expect(screen.getByText("EXP-2026-000303")).toBeInTheDocument();
    expect(screen.getByText("Resultado favorable")).toBeInTheDocument();
    expect(screen.getByText("Resultado desfavorable")).toBeInTheDocument();
    expect(screen.getAllByText(/Ver resultado y descargar/i)).toHaveLength(2);
  });

  it("Bloquea acceso por URL directa a /casilla tanto para externo registrado como para PERSONAL sin vínculo institucional", () => {
    const externo = useAuthStore.getState().usuario!;
    expect(esCasillaHabilitadaUsuario(externo)).toBe(false);
    expect(resolverPortalUsuario(externo)).toBe("PORTAL_EXTERNO");

    const personalSinVinculo: UsuarioPerfil = {
      id: USER_EXT_ID,
      nombreCompleto: "Usuario PERSONAL sin vínculo",
      correo: "personal@iestp-suiza.edu.pe",
      rol: "PERSONAL",
      roles: ["PERSONAL"],
      identidadInstitucional: {
        esquemaMigrado: true,
        modeloActivado: false,
        tipoMembresia: "SIN_CLASIFICAR",
        portalRecomendado: "PORTAL_EXTERNO",
        casillaElegible: false,
        vinculosActivos: [],
        vinculosPendientesCount: 0,
      },
    };
    expect(esCasillaHabilitadaUsuario(personalSinVinculo)).toBe(false);

    useAuthStore.setState({ usuario: personalSinVinculo });
    render(
      <MemoryRouter initialEntries={["/casilla"]}>
        <Routes>
          <Route
            path="/casilla"
            element={
              <ProtectedRoute allowCasillaPortal>
                <div>CASILLA_INTERNA</div>
              </ProtectedRoute>
            }
          />
          <Route path="/acceso-denegado" element={<div>ACCESO_DENEGADO_403</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("ACCESO_DENEGADO_403")).toBeInTheDocument();
  });

  it("Clasifica CERRADO como Finalizado (sin confirmar) y muestra fechas válidas o 'Fecha no disponible' en solicitudes de vinculación", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      if (url.includes("solicitudes-vinculacion")) {
        return {
          data: [
            {
              id: "v1",
              cut: "EXP-2026-000229",
              asuntoExpediente: "Solicitud prueba",
              estado: "RECHAZADA",
              fecha_solicitud: "2026-11-23T23:48:52.083Z",
              motivo_solicitud: "Radicación inicial",
              motivo_resolucion: "LIMPIEZA_PRUEBAS_E2E",
            },
            {
              id: "v2",
              cut: "EXP-2026-000228",
              estado: "PENDIENTE",
              fecha_solicitud: null,
            },
          ],
        };
      }
      return {
        data: {
          items: [
            {
              id: "e-cerrado",
              cut: "EXP-2026-000230",
              asunto: "Expediente cerrado",
              estado: "CERRADO",
              procedimiento: "Certificado",
              fecha_radicacion: "2026-11-20T10:00:00Z",
            },
          ],
        },
      };
    });

    render(
      <MemoryRouter initialEntries={["/mis-expedientes"]}>
        <MisExpedientesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("EXP-2026-000229")).toBeInTheDocument();
    });
    // CERRADO NO aparece en En proceso (0) sino en Finalizados (1)
    expect(screen.getByRole("tab", { name: /En proceso \(0\)/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Finalizados \(1\)/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Finalizados \(1\)/i }));
    expect(screen.getByText("EXP-2026-000230")).toBeInTheDocument();
    expect(screen.getByText("Resultado sin confirmar")).toBeInTheDocument();

    // Nunca muestra Invalid Date; muestra fecha válida para v1 y 'Fecha no disponible' para v2
    expect(screen.queryByText(/Invalid Date/i)).not.toBeInTheDocument();
    expect(screen.getByText("Fecha no disponible")).toBeInTheDocument();
    expect(screen.getByText("LIMPIEZA_PRUEBAS_E2E")).toBeInTheDocument();
  });
});
