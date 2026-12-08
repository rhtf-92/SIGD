import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ArchivadoModal from "../../../src/components/expedientes/ArchivadoModal";
import ExpedienteDetallePage from "../../../src/pages/expedientes/ExpedienteDetallePage";
import { apiClient } from "../../../src/api/client";
import type { PrevalidacionArchivoDto } from "../../../src/pages/expedientes/rutadoc/rutadoc.service";

const { mockUsuario } = vi.hoisted(() => ({
  mockUsuario: {
    id: "11111111-1111-4111-8111-111111111002",
    usuario: "director_lab",
    nombre: "Director General Lab",
    rol: "DIRECTOR",
    unidadOrganicaId: "a0000000-0000-0000-0000-000000000002",
    areaCodigo: "DIR",
    areaNombre: "Dirección General",
    contextoOperacion: "INSTITUCIONAL" as const,
  },
}));

vi.mock("../../../src/context/AuthContext", () => ({
  useAuth: () => ({ usuario: mockUsuario, estaAutenticado: true }),
}));

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    defaults: { baseURL: "/api/v1" },
  },
}));

const EXP_ID = "22222222-2222-4222-8222-222222222090";

const prevalidacionBloqueada: PrevalidacionArchivoDto = {
  expedienteId: EXP_ID,
  cut: "EXP-2026-000090",
  estadoExpediente: "RESUELTO",
  elegible: false,
  codigoBloqueoPrincipal: "NOTIFICACION_NO_VERIFICABLE",
  motivoBloqueoPrincipal: "No existe constancia verificable de puesta a disposición ciudadana.",
  fuenteVerificacion: "CIRCUITO_HEREDADO",
  condiciones: [
    {
      codigo: "ESTADO_RESUELTO",
      nombre: "Estado actual RESUELTO",
      estado: "CUMPLIDA",
      obligatoria: true,
      codigoBloqueo: null,
      motivoBloqueo: null,
      evidencia: "RESUELTO",
      accionPendiente: null,
    },
    {
      codigo: "EVIDENCIA_NOTIFICACION_CANAL",
      nombre: "Notificación del resultado verificable por canal",
      estado: "NO_VERIFICABLE",
      obligatoria: true,
      codigoBloqueo: "NOTIFICACION_NO_VERIFICABLE",
      motivoBloqueo: "No existe constancia verificable de puesta a disposición ciudadana.",
      evidencia: "Sin evidencia de despacho ciudadano",
      accionPendiente: "Esperar confirmación real de entrega/puesta a disposición.",
    },
  ],
};

describe("Bloque 6A-5 Fase 2A — Prevalidación de Archivamiento en UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ArchivadoModal muestra checklist de prevalidación y deshabilita Confirmar Archivado cuando hay bloqueo", () => {
    const mockEjecutar = vi.fn();
    render(
      <ArchivadoModal
        open={true}
        onClose={vi.fn()}
        expediente={{ id: EXP_ID, codigo: "EXP-2026-000090" }}
        accion={{
          disponible: true,
          estado: "idle",
          pending: false,
          resultado: undefined,
          error: null,
          ejecutar: mockEjecutar,
          restablecer: vi.fn(),
        }}
        prevalidacion={prevalidacionBloqueada}
        bloqueadoPorCapacidad={true}
        motivoBloqueo={prevalidacionBloqueada.motivoBloqueoPrincipal}
      />,
    );

    expect(screen.getByTestId("prevalidacion-archivo-panel")).toBeInTheDocument();
    expect(screen.getByText("Archivamiento bloqueado")).toBeInTheDocument();
    expect(screen.getByText("Cumplida")).toBeInTheDocument();
    expect(screen.getByText("No verificable")).toBeInTheDocument();
    expect(
      screen.getAllByText(/No existe constancia verificable de puesta a disposición ciudadana/i).length,
    ).toBeGreaterThanOrEqual(1);

    const btnConfirmar = screen.getByRole("button", { name: /Confirmar Archivado/i });
    expect(btnConfirmar).toBeDisabled();
    fireEvent.click(btnConfirmar);
    expect(mockEjecutar).not.toHaveBeenCalled();
  });

  it("ExpedienteDetallePage permite abrir revisión de prevalidación cuando RESUELTO tiene archivo bloqueado y conserva botón deshabilitado", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.includes("/resumen")) {
        return {
          data: {
            expediente: {
              id: EXP_ID,
              codigo: "EXP-2026-000090",
              numero: "EXP-2026-000090",
              asunto: "Certificado de Estudios [Test 6A-5]",
              tipoDocumental: "SOL",
              estadoActual: "RESUELTO",
              areaActualId: "a0000000-0000-0000-0000-000000000002",
              areaActualNombre: "Dirección General",
              fechaIngreso: "2026-11-28T08:00:00Z",
              diasHabilesTranscurridos: 1,
              diasHabilesLimite: 15,
              slaEstado: "RESUELTO",
              incidenciaPlazo: "RESUELTO",
              enRiesgoVencimiento: false,
              solicitante: {
                id: "90000000-0000-4000-8000-000000000099",
                nombreCompleto: "Ciudadano Test",
                tipo: "NATURAL",
                documento: "12345678",
              },
              resumenDocumentos: { cantidadDocumentos: 0, cantidadFoliados: 0, totalFolios: 0 },
              resumenPlazos: { diasTranscurridos: 1, diasLimite: 15, nivelAlerta: "RESUELTO", vencido: false },
            },
            documentos: [],
            trazabilidad: [],
            observaciones: [],
            accionesPermitidas: {
              derivar: { visible: false, habilitado: false },
              recepcionar: { visible: false, habilitado: false },
              observar: { visible: false, habilitado: false },
              subsanar: { visible: false, habilitado: false },
              iniciarRevision: { visible: false, habilitado: false },
              asignar: { visible: false, habilitado: false },
              atender: { visible: false, habilitado: false },
              enviarAFirma: { visible: false, habilitado: false },
              resolver: { visible: false, habilitado: false },
              acumular: { visible: false, habilitado: false },
              archivar: {
                visible: true,
                habilitado: false,
                codigo: "NOTIFICACION_NO_VERIFICABLE",
                motivo: "No existe constancia verificable de puesta a disposición ciudadana.",
                prevalidacion: prevalidacionBloqueada,
              },
            },
          },
        };
      }
      return { data: {} };
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/expedientes/${EXP_ID}`]}>
          <Routes>
            <Route path="/expedientes/:id" element={<ExpedienteDetallePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const btnRevisar = await screen.findByRole("button", { name: /Revisar Prevalidación de Archivo/i });
    expect(btnRevisar).toBeInTheDocument();
    fireEvent.click(btnRevisar);

    await waitFor(() => {
      expect(screen.getByTestId("prevalidacion-archivo-panel")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Confirmar Archivado/i })).toBeDisabled();
  });
});
