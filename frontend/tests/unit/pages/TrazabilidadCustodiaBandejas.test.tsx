import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ExpedienteTable from "../../../src/components/expedientes/ExpedienteTable";
import RutaDocTimeline from "../../../src/pages/expedientes/rutadoc/RutaDocTimeline";
import ExpedienteDetallePage from "../../../src/pages/expedientes/ExpedienteDetallePage";
import { useExpedienteActions } from "../../../src/hooks/useExpedienteActions";
import { rutaDoc } from "../../../src/pages/expedientes/rutadoc/rutadoc.service";
import { apiClient } from "../../../src/api/client";
import { useAuthStore } from "../../../src/stores/authStore";

function TestActionsWrapper({ expId }: { expId: string }) {
  const { derivacion } = useExpedienteActions({
    servicio: {
      derivar: async () => {
        await apiClient.post(`/api/v1/expedientes/${expId}/derivar`);
        return { derivacionId: "deriv-1", nuevoEstado: "DERIVADO" };
      },
    },
    obtenerClavesAfectadas: (ids) => [
      ...ids.map((id) => ["rutadoc", id, "detalle"]),
      ["rutadoc", "bandeja"],
    ],
  });
  return (
    <button
      type="button"
      onClick={() => {
        void derivacion.ejecutar({
          expediente: { id: expId } as never,
          unidadDestinoId: "a0000000-0000-0000-0000-000000000001",
          proveido: "Derivación de prueba",
        });
      }}
    >
      Ejecutar derivación
    </button>
  );
}

describe("SIGD Fase 1 — Trazabilidad, Custodia, Bandejas e Incidencias (Frontend)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      accessToken: "token-mesa",
      refreshToken: null,
      usuario: {
        id: "11111111-1111-4111-8111-111111111111",
        nombreCompleto: "Operador Mesa",
        correo: "mesa@iestpsuiza.edu.pe",
        rol: "MESA_PARTES",
        areaId: "a0000000-0000-0000-0000-000000000003",
      },
      isAuthenticated: true,
    });
  });

  it("1. useExpedienteActions invalida ['rutadoc', 'bandeja'] con prefix matching (sin exact: true) tras derivar", async () => {
    vi.spyOn(apiClient, "post").mockResolvedValue({ data: { ok: true } } as never);
    const qc = new QueryClient();
    const spyInvalidate = vi.spyOn(qc, "invalidateQueries");

    render(
      <QueryClientProvider client={qc}>
        <TestActionsWrapper expId="22222222-2222-4222-8222-222222222222" />
      </QueryClientProvider>,
    );

    screen.getByRole("button", { name: "Ejecutar derivación" }).click();

    await waitFor(() => {
      expect(spyInvalidate).toHaveBeenCalledWith(
        { queryKey: ["rutadoc", "bandeja"], exact: false },
        { throwOnError: true },
      );
    });
  });

  it("2. ExpedienteTable distingue EN TRÁNSITO, RECIBIDO con asignado, RESUELTO pendiente de entrega y ARCHIVADO", () => {
    render(
      <MemoryRouter>
        <ExpedienteTable
          onVerExpediente={() => {}}
          expedientes={[
            {
              idExpediente: "11111111-1111-4111-8111-111111111111",
              cut: "EXP-2026-001001",
              asunto: "En tránsito a SDA",
              fechaRadicacion: "2026-11-18T10:00:00.000Z",
              estadoActual: "DERIVADO",
              areaActualId: "a0000000-0000-0000-0000-000000000001",
              areaActualNombre: "Subdirección Académica",
              areaOrigenNombre: "Mesa de Partes",
              estadoRecepcion: "EN_TRANSITO",
            },
            {
              idExpediente: "22222222-2222-4222-8222-222222222222",
              cut: "EXP-2026-001002",
              asunto: "Recibido en SDA",
              fechaRadicacion: "2026-11-18T10:00:00.000Z",
              estadoActual: "EN_REVISION",
              areaActualId: "a0000000-0000-0000-0000-000000000001",
              areaActualNombre: "Subdirección Académica",
              estadoRecepcion: "RECIBIDO",
              usuarioAsignadoNombre: "Ana Especialista",
            },
            {
              idExpediente: "33333333-3333-4333-8333-333333333333",
              cut: "EXP-2026-001003",
              asunto: "Resuelto recojo pendiente",
              fechaRadicacion: "2026-11-18T10:00:00.000Z",
              estadoActual: "RESUELTO",
              areaActualId: "a0000000-0000-0000-0000-000000000002",
              areaActualNombre: "Dirección General",
              estadoEntrega: "PENDIENTE_ENTREGA",
              estadoEntregaDetalle: "Entrega presencial pendiente (ticket por generar)",
            },
            {
              idExpediente: "44444444-4444-4444-8444-444444444444",
              cut: "EXP-2026-001004",
              asunto: "Archivado cerrado",
              fechaRadicacion: "2026-11-18T10:00:00.000Z",
              estadoActual: "ARCHIVADO",
              areaActualId: "a0000000-0000-0000-0000-000000000002",
              areaActualNombre: "Dirección General",
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/En tránsito \(recepción pendiente\).*Mesa de Partes/)).toBeInTheDocument();
    expect(screen.getByText(/Asignado: Ana Especialista/)).toBeInTheDocument();
    expect(screen.getByText("Entrega presencial pendiente (ticket por generar)")).toBeInTheDocument();
    expect(screen.getByText("Custodia pasiva (Archivo)")).toBeInTheDocument();
  });

  it("3. RutaDocTimeline renderiza los campos completos de trazabilidad sin mostrar UUIDs crudos", () => {
    const movId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const { container } = render(
      <RutaDocTimeline
        datos={{
          expedienteId: "99999999-1111-4111-8111-999999999999",
          eventos: [
            {
              id: `MOVIMIENTO:${movId}`,
              tipo: "MOVIMIENTO",
              fechaHora: "2026-11-18T14:30:00.000Z",
              titulo: "Derivación a Subdirección Académica",
              detalle: null,
            },
          ],
          actuaciones: [
            {
              movimientoId: movId,
              codigoExpediente: "EXP-2026-000152",
              secuencia: "2",
              fechaHora: "2026-11-18T14:30:00.000Z",
              estadoAnterior: "REGISTRADO",
              evento: "DERIVACION",
              estadoNuevo: "DERIVADO",
              usuarioOperadorId: "123",
              usuarioResponsableNombre: "Carlos Mesa",
              areaAnteriorId: "a0000000-0000-0000-0000-000000000003",
              areaAnteriorNombre: "Mesa de Partes",
              areaAnteriorCodigo: "MESA_PARTES",
              areaDestinoId: "a0000000-0000-0000-0000-000000000001",
              areaDestinoNombre: "Subdirección Académica",
              areaDestinoCodigo: "SDA",
              custodiaActual: "Subdirección Académica (En tránsito · Recepción pendiente)",
              estadoRecepcion: "EN_TRANSITO_PENDIENTE_RECEPCION",
              motivo: "Evaluación técnica TUPA",
              documentoRelacionado: "Solicitud.pdf",
              remitente: "Mesa de Partes",
              destinatario: "Subdirección Académica",
              proveido: null,
              datosAsociados: {},
              duracionMs: null,
              duracionMinutos: null,
              tipoActuacion: "NORMAL",
            },
          ],
        }}
      />,
    );

    expect(screen.getByText(/EXP-2026-000152/)).toBeInTheDocument();
    expect(screen.getByText("Mesa de Partes")).toBeInTheDocument();
    expect(screen.getByText("Subdirección Académica")).toBeInTheDocument();
    expect(screen.getByText("Carlos Mesa")).toBeInTheDocument();
    expect(screen.getByText("En tránsito · Recepción pendiente")).toBeInTheDocument();
    expect(screen.getByText("Evaluación técnica TUPA")).toBeInTheDocument();
    expect(screen.getByText("Solicitud.pdf")).toBeInTheDocument();
    expect(container.textContent).not.toContain(movId);
  });

  it("4. ExpedienteDetallePage en RESUELTO oculta Derivar, muestra área real (no Mesa fija) e incidencia sin auto-abandono", async () => {
    vi.spyOn(apiClient, "get").mockImplementation((url: string) => {
      if (url.includes("/organigrama/areas-activas")) {
        return Promise.resolve({
          data: [
            { id: "a0000000-0000-0000-0000-000000000001", nombre: "Subdirección Académica", codigo: "SDA", habilitada: true },
            { id: "a0000000-0000-0000-0000-000000000002", nombre: "Dirección General", codigo: "DIR", habilitada: true },
          ],
        } as never);
      }
      return Promise.resolve({ data: [] } as never);
    });

    vi.spyOn(rutaDoc, "resumen").mockResolvedValue({
      expediente: {
        idExpediente: "55555555-5555-4555-8555-555555555555",
        cut: "EXP-2026-000777",
        asunto: "Certificado de Inglés",
        fechaRadicacion: "2026-11-18T10:00:00.000Z",
        estadoActual: "RESUELTO",
        areaActualId: "a0000000-0000-0000-0000-000000000002",
        areaActualNombre: "Dirección General",
        areaOrigenNombre: "Subdirección Académica",
        estadoEntrega: "PENDIENTE_ENTREGA",
        estadoEntregaDetalle: "Entrega presencial pendiente (sin ticket generado)",
        solicitanteId: "66666666-6666-4666-8666-666666666666",
        resumenDocumentos: { cantidadDocumentos: 1, totalFolios: 2, cantidadFoliados: 2 },
        ultimoMovimiento: null,
        sla: null,
      },
      estado: "RESUELTO",
      incidenciaPlazo: "RESUELTO",
      estadoEntrega: "PENDIENTE_ENTREGA",
      estadoEntregaDetalle: "Entrega presencial pendiente (sin ticket generado)",
      documentos: [],
      solicitanteResumen: null,
      tupaResumen: null,
      pago: null,
      slaResumen: null,
      foliacionResumen: { cantidadDocumentos: 1, totalFolios: 2, cantidadFoliados: 2 },
      accionesPermitidas: {
        derivar: { visible: false, habilitado: false, motivo: "No aplica en estado resuelto" },
        observar: { visible: false, habilitado: false, motivo: "No aplica en estado resuelto" },
        archivar: { visible: true, habilitado: true, motivo: null },
      },
    } as never);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/expedientes/55555555-5555-4555-8555-555555555555"]}>
          <Routes>
            <Route path="/expedientes/:id" element={<ExpedienteDetallePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("EXP-2026-000777")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Derivar$/i })).not.toBeInTheDocument();
    expect(screen.getByText("Resuelto — Entrega presencial pendiente (sin ticket generado)")).toBeInTheDocument();
    expect(screen.getByText("Origen de movimiento:")).toBeInTheDocument();
    expect(screen.getByText("Subdirección Académica")).toBeInTheDocument();
  });
});
