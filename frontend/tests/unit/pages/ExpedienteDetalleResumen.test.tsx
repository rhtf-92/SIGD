import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ExpedienteDetallePage from "../../../src/pages/expedientes/ExpedienteDetallePage";
import { apiClient } from "../../../src/api/client";
import { useAuthStore } from "../../../src/stores/authStore";

const mockExpedienteId = "11111111-1111-4111-8111-111111111111";

describe("ExpedienteDetallePage - Consumo consolidado de /resumen y foliación bajo demanda (P1 / Codex)", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    useAuthStore.setState({
      accessToken: "token-admin",
      usuario: {
        id: "usr-admin",
        correo: "admin@institucion.edu.pe",
        rol: "ADMINISTRADOR",
        nombreCompleto: "Administrador General",
      },
      isAuthenticated: true,
    });
  });

  it("A. carga inicial realiza 1 sola petición (/resumen) y 0 peticiones de foliación detallada", async () => {
    const llamadas: string[] = [];

    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      const ruta = new URL(url, "http://localhost:3000").pathname;
      llamadas.push(ruta);
      if (ruta === `/api/v1/expedientes/${mockExpedienteId}/resumen`) {
        return {
          data: {
            expediente: {
              idExpediente: mockExpedienteId,
              cut: "CUT-CONSOLIDADO-2026",
              asunto: "Solicitud con resumen consolidado",
              fechaRadicacion: "2026-10-27T10:00:00Z",
              estadoActual: "EN_TRAMITE",
              areaActualId: null,
              solicitanteId: null,
              resumenDocumentos: { cantidadDocumentos: 2, totalFolios: 5 },
            },
            estado: "EN_TRAMITE",
            slaResumen: {
              estado: "VERDE",
              diasHabilesRestantes: 20,
              porcentaje: 25.5,
              fechaLimite: "2026-11-20",
            },
            foliacionResumen: {
              cantidadDocumentos: 2,
              totalFolios: 5,
            },
            tupaResumen: {
              codigo: "TUPA-RESUMEN-01",
              denominacion: "Certificado Consolidado",
              clasificacion: "AUTOMATICO",
              plazoDias: 15,
              costo: 12.5,
            },
          },
        } as any;
      }
      if (ruta === `/api/v1/expedientes/${mockExpedienteId}/foliacion`) {
        return {
          data: [
            {
              idDocumento: "33333333-3333-4333-8333-333333333331",
              nombre: "Solicitud.pdf",
              tipo: "SOLICITUD",
              folioInicio: 1,
              folioFin: 2,
              cantidadFolios: 2,
              rango: "1-2",
              checksumSha256: null,
            },
            {
              idDocumento: "33333333-3333-4333-8333-333333333332",
              nombre: "Comprobante.pdf",
              tipo: "COMPROBANTE",
              folioInicio: 3,
              folioFin: 5,
              cantidadFolios: 3,
              rango: "3-5",
              checksumSha256: null,
            },
          ],
        } as any;
      }
      return { data: { expedienteId: mockExpedienteId, actuaciones: [] } } as any;
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/expedientes/${mockExpedienteId}`]}>
          <Routes>
            <Route path="/expedientes/:id" element={<ExpedienteDetallePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Verifica que se renderiza la vista inicial con los datos de /resumen
    expect(await screen.findByText("CUT-CONSOLIDADO-2026")).toBeInTheDocument();
    expect(screen.getByText("Solicitud con resumen consolidado")).toBeInTheDocument();
    expect(screen.getByText(/2 documentos, 5 folios asignados/i)).toBeInTheDocument();
    expect(screen.getByText("Certificado Consolidado")).toBeInTheDocument();

    // 1 sola petición inicial (/resumen) y 0 peticiones de foliación detallada ni trazabilidad
    expect(llamadas).toEqual([`/api/v1/expedientes/${mockExpedienteId}/resumen`]);
    expect(llamadas.length).toBe(1);
    expect(llamadas).not.toContain(`/api/v1/expedientes/${mockExpedienteId}/foliacion`);
    expect(llamadas).not.toContain(`/api/v1/expedientes/${mockExpedienteId}/trazabilidad`);

    // B. Al pulsar "Ver desglose detallado de documentos y folios", se ejecuta 1 request a /foliacion
    const botonDesglose = screen.getByRole("button", { name: "Ver desglose detallado de documentos y folios" });
    fireEvent.click(botonDesglose);

    await waitFor(() => {
      expect(llamadas).toContain(`/api/v1/expedientes/${mockExpedienteId}/foliacion`);
    });

    // C. El resumen exitoso NO bloqueó la foliación detallada y renderiza los documentos
    expect(await screen.findByText("Solicitud.pdf")).toBeInTheDocument();
    expect(screen.getByText("Comprobante.pdf")).toBeInTheDocument();

    // D. Trazabilidad sigue bajo demanda, pero abrir el panel ya inicia la consulta.
    expect(llamadas).not.toContain(`/api/v1/expedientes/${mockExpedienteId}/trazabilidad`);
    const panelTrazabilidad = screen.getByText("Trazabilidad").closest("details");
    expect(panelTrazabilidad).not.toBeNull();
    panelTrazabilidad!.open = true;
    fireEvent(panelTrazabilidad!, new Event("toggle", { bubbles: true }));

    await waitFor(() => {
      expect(llamadas).toContain(`/api/v1/expedientes/${mockExpedienteId}/trazabilidad`);
    });
    expect(await screen.findByText("Sin eventos registrados para este expediente.")).toBeInTheDocument();
  });

  it("B. presenta datos institucionales legibles, fechas Lima consistentes y cero UUIDs visibles", async () => {
    const expUuid = "fb4f6f72-b80f-4fc1-b970-ce3a51024975";
    const solUuid = "3a5cabb2-52f3-47f2-9e09-582a5bb4b15c";
    const verUuid = "be8a5473-4426-4634-9f51-128411f23e52";

    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      const ruta = new URL(url, "http://localhost:3000").pathname;
      if (ruta === `/api/v1/expedientes/${expUuid}/resumen`) {
        return {
          data: {
            expediente: {
              idExpediente: expUuid,
              cut: "EXP-2026-000036",
              asunto: "Solicitud de Certificado de Estudios Superiores - DSI",
              fechaPresentacion: "2026-12-03T22:04:36.752Z",
              fechaRadicacion: "2026-12-04T13:00:00.000Z",
              fueraDeHorario: true,
              canalIngreso: "MESA_VIRTUAL",
              numeroRegistro: "10126",
              programaEstudioCodigo: "DSI",
              programaEstudioNombre: "Desarrollo de Sistemas de Información",
              modalidadEntrega: "RECOJO_PRESENCIAL",
              estadoActual: "EN_REVISION",
              areaActualId: "a0000000-0000-0000-0000-000000000012",
              areaActualNombre: "Secretaría Académica",
              areaActualCodigo: "SEC_ACAD",
              solicitanteId: solUuid,
              resumenDocumentos: { cantidadDocumentos: 2, totalFolios: 2, cantidadFoliados: 2 },
              ultimoMovimiento: {
                idMovimiento: "4cc7b2b3-fd0d-41ce-9d47-70785fee11e1",
                evento: "RECEPCION",
                estadoNuevo: "EN_REVISION",
                fechaHora: "2026-12-03T22:22:57.280Z",
                usuarioOperadorId: "1079537512412357717",
                operadorNombre: "Secretario Académico [LABORATORIO]",
                operadorCargo: "[LABORATORIO] Secretario Académico",
                operadorRol: "Secretario Académico",
              },
            },
            estado: "EN_REVISION",
            slaResumen: {
              estado: "VERDE",
              diasHabilesRestantes: 15,
              porcentaje: 0,
              fechaLimite: "2026-12-25",
            },
            foliacionResumen: { cantidadDocumentos: 2, totalFolios: 2, cantidadFoliados: 2 },
            tupaResumen: {
              registroVersionId: verUuid,
              codigo: "p4-fila-06",
              denominacion: "Certificado de Estudios Superiores (6 Semestres)",
              clasificacion: "PROCEDIMIENTO_APROBADO",
              plazoDias: 15,
              costo: 124,
              unidadResponsableNombre: "Secretaría Académica",
              unidadResponsableCodigo: "SEC_ACAD",
              versionCodigo: "TUPA-2026",
              versionRevision: 1,
            },
            solicitanteResumen: {
              idPersona: solUuid,
              nombreCompleto: "Ciudadano Solicitante [LABORATORIO]",
              tipoDocumento: "DNI",
              numeroDocumento: "90000010",
              documentoEnmascarado: "90***010",
              correo: "ciudadano.lab@sigd-lab.local",
              condicionInstitucional: "Administrado externo",
              cuentaVerificada: true,
            },
            documentos: [],
          },
        } as any;
      }
      return { data: {} } as any;
    });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/expedientes/${expUuid}`]}>
          <Routes>
            <Route path="/expedientes/:id" element={<ExpedienteDetallePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText("EXP-2026-000036")).toBeInTheDocument();
    expect(screen.getAllByText(/Secretaría Académica \(SEC_ACAD\)/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Desarrollo de Sistemas de Información \(DSI\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Fuera de horario/i)).toBeInTheDocument();
    expect(screen.getByText("Administrado externo")).toBeInTheDocument();
    expect(screen.getByText(/TUPA-2026 · Rev\. 1/i)).toBeInTheDocument();
    // Fecha civil 2026-12-25 no se desplaza al día anterior (24 dic.) por UTC-5
    expect(screen.getAllByText(/25 dic\. 2026/i).length).toBeGreaterThan(0);

    // Ningún UUID técnico debe aparecer en el DOM renderizado
    const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    expect(container.textContent).not.toMatch(uuidRegex);
    expect(container.textContent).not.toContain("1079537512412357717");
  });
});
