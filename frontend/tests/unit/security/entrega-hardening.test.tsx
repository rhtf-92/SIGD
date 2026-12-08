import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi, beforeEach } from "vitest";
import ValidadorPublicoCvdPage from "../../../src/pages/validador/ValidadorPublicoCvdPage";
import { ReciboOficialTesoreriaModal } from "../../../src/components/tesoreria/ReciboOficialTesoreriaModal";
import CentroIdiomasFlujoPanel from "../../../src/components/expedientes/CentroIdiomasFlujoPanel";
import { MockDniProvider } from "../../../src/services/dnie/MockDniProvider";
import { apiClient } from "../../../src/api/client";

describe("Validación de Seguridad Crítica B_RICARDO (Frontend)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. ValidadorPublicoCvdPage no declara válido un recibo por parámetros de URL sin respaldo del backend", async () => {
    vi.spyOn(apiClient, "get").mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 404,
        data: { title: "No verificable", detail: "Comprobante no encontrado o pendiente de pago." },
      },
      message: "Request failed with status code 404",
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/verificar-recibo/REC-FALSO-001?exp=EXP-2026-999&monto=500.00&orden=PAG-FAKE"]}>
          <Routes>
            <Route path="/verificar-recibo/:codigo" element={<ValidadorPublicoCvdPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Comprobante de Tesorería Verificado/i)).not.toBeInTheDocument();
  });

  it("2. ValidadorPublicoCvdPage muestra el recibo solo cuando el backend confirma el registro pagado", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        valido: true,
        esValido: true,
        tipoValidacion: "RECIBO_TESORERIA",
        cvd: "REC-2026-000010",
        sha256_firmado: null,
        estado: "CONFIRMADO",
        recibo: {
          codigoRecibo: "REC-2026-000010",
          codigoPago: "PAG-2026-000010",
          concepto: "Certificado de Inglés",
          monto: 100,
          estado: "CONFIRMADO",
          codigoExpediente: "EXP-2026-000010",
          fechaPago: "2026-11-30T10:00:00Z",
        },
        mensajeSeguridad: "Comprobante de Tesorería verificado en base de datos.",
      },
    } as any);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/verificar-recibo/REC-2026-000010"]}>
          <Routes>
            <Route path="/verificar-recibo/:codigo" element={<ValidadorPublicoCvdPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText(/Comprobante de Tesorería Verificado en SIGD/i)).toBeInTheDocument();
    expect(screen.getByText("REC-2026-000010")).toBeInTheDocument();
    expect(screen.getByText("S/ 100.00")).toBeInTheDocument();
  });

  it("3. ReciboOficialTesoreriaModal no exhibe sello RENIEC ni FIRMA DIGITAL falsa", () => {
    render(
      <ReciboOficialTesoreriaModal
        abierto={true}
        onCerrar={() => undefined}
        datos={{
          codigoPago: "PAG-2026-000010",
          codigoRecibo: "REC-2026-000010",
          codigoExpediente: "EXP-2026-000010",
          concepto: "Derecho de Trámite TUPA",
          monto: 45,
          solicitanteNombre: "ADMINISTRADO PRUEBA",
          documentoEnmascarado: "****5678",
        }}
      />
    );

    expect(screen.getByText(/CONSTANCIA DE CAJA \(SIGD\)/i)).toBeInTheDocument();
    expect(screen.getByText(/sin firma PAdES/i)).toBeInTheDocument();
    expect(screen.queryByText(/Entidad: RENIEC/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^FIRMA DIGITAL$/i)).not.toBeInTheDocument();
  });

  it("4. MockDniProvider identifica explícitamente su naturaleza simulada", async () => {
    const provider = new MockDniProvider();
    const estado = await provider.detectarDispositivo();
    expect(estado.lectorNombre).toMatch(/SIMULADO/i);
  });

  it("5. CentroIdiomasFlujoPanel muestra nota/MCER reales y conecta con /flujo-certificado/especialista/calificar", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        ok: true,
        flujo: {
          idFlujo: "flujo-1",
          expedienteId: "exp-idioma-1",
          codigoProcedimiento: "p1-fila-06",
          nombreTramite: "Certificado de Inglés",
          idioma: "INGLES",
          estadoFlujo: "EN_EVALUACION_ESPECIALISTA",
          canalEntrega: "DIGITAL",
          fechaEvaluacion: "2026-11-30T15:00:00Z",
          modalidadEvaluacion: "PRESENCIAL",
          lugarEnlaceEvaluacion: "Laboratorio 02",
          evaluacionObservaciones: null,
          asistenciaEvaluacion: "ASISTIO",
          notaEvaluacion: 18,
          nivelMcer: "B2",
          resultadoEvaluacion: "APROBADO",
          calificacionObservaciones: null,
          numeroInforme: null,
          tipoInforme: null,
          informeResumen: null,
          codigoCertificado: null,
        },
      },
    } as any);

    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({ data: { ok: true } } as any);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { getByPlaceholderText, getByRole } = render(
      <QueryClientProvider client={qc}>
        <CentroIdiomasFlujoPanel
          expedienteId="exp-idioma-1"
          codigoProcedimiento="p1-fila-06"
          denominacionProcedimiento="Certificado de Inglés"
          puedeOperar={true}
          rolUsuario="ESPECIALISTA"
        />
      </QueryClientProvider>
    );

    expect(await screen.findByText(/18 \/ 100 · B2/i)).toBeInTheDocument();
    expect(screen.getByText(/Laboratorio 02/i)).toBeInTheDocument();

    const notaInput = getByPlaceholderText("Nota (0-100)");
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(notaInput, { target: { value: "17" } });
    fireEvent.click(getByRole("button", { name: /Registrar Calificación/i }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        "/api/v1/expedientes/exp-idioma-1/flujo-certificado/especialista/calificar",
        expect.objectContaining({ asistio: true, nota: 17, resultado: "APROBADO" })
      );
    });
  });
});
