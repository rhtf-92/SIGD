// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { CertificadoEstudiosPanel } from "./CertificadoEstudiosPanel";
import { CertificadoInglesPanel } from "./CertificadoInglesPanel";
import type { ExpedienteDetalleRutaDoc } from "../../types/expediente";
import { apiClient } from "../../api/client";

vi.mock("../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const expBase: ExpedienteDetalleRutaDoc = {
  idExpediente: "12825328-76f5-49e0-b4e6-2ac2bea6f8bc",
  cut: "EXP-2026-000239",
  asunto: "Certificado de Inglés",
  fechaRadicacion: "2026-11-25T13:00:00.000Z",
  estadoActual: "EN_REVISION",
  areaActualId: "2b147b0d-7c8f-434f-b75a-598a1ccb855b",
  solicitanteId: "b1eb647a-ade7-46f5-bfcc-05c3e9d6676c",
  resumenDocumentos: { cantidadDocumentos: 1, totalFolios: 1 },
  ultimoMovimiento: null,
  sla: null,
};

function renderWithProviders(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("Bloque 4 — CertificadoEstudiosPanel & CertificadoInglesPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("CertificadoInglesPanel opera en modalidad única FISICO_DIGITALIZADO con Centro de Idiomas y SEC sin notas ni firma DNIe", async () => {
    const onSolicitarDigitalizacion = vi.fn();
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        esCertificadoIngles: true,
        modalidadDocumento: "FISICO_DIGITALIZADO",
        codigoProcedimiento: "SUZ26-006",
        procedimientoNombre: "Certificado de Inglés",
        expediente: {
          expedienteId: expBase.idExpediente,
          cut: expBase.cut,
          estadoActual: "EN_REVISION",
          areaActualId: expBase.areaActualId,
          areaActualCodigo: "SEC",
          solicitanteId: expBase.solicitanteId,
          solicitanteNombre: "Andrés Mauricio Torres Salazar",
          solicitanteDocumento: "74128956",
        },
        pagoTesoreria: {
          estado: "VERIFICADO",
          ordenId: "op-ing-1",
          ordenCodigo: "OP-2026-000102",
          importe: "100.00",
          moneda: "PEN",
          numeroRecibo: "32",
          verificadoEn: "2026-12-09T10:30:00.000Z",
        },
        checklistObligatorioCompleto: true,
        observacionesPendientes: 0,
        certificado: null,
        digitalizadosDisponibles: [],
        rutasSimplificadas: {
          areaSecId: "sec-1",
          areaCiId: "ci-1",
        },
      },
    });

    renderWithProviders(
      <CertificadoInglesPanel
        expediente={expBase}
        esSecretarioAcademico
        onAbrirDerivacion={vi.fn()}
        onSolicitarDigitalizacion={onSolicitarDigitalizacion}
      />,
    );

    expect(await screen.findByText(/SUZ26-006 · Documento Físico Digitalizado/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Centro de Idiomas \(CI\)/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Pago S\/ 100\.00: Verificado \(Recibo N\.° 32\)/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Derivar a Centro de Idiomas \(CI\)/i })).toBeEnabled();
    expect(screen.queryByLabelText("Resultado de verificación")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Preparar Confirmación/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Firmar con DNIe/i })).not.toBeInTheDocument();

    const btnCargar = screen.getByRole("button", { name: /Incorporar certificado físico escaneado \(PDF\)/i });
    fireEvent.click(btnCargar);
    expect(onSolicitarDigitalizacion).toHaveBeenCalledTimes(1);
  });

  it("CertificadoInglesPanel preserva registros ELECTRONICO_PADES_HISTORICO en solo lectura", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        esCertificadoIngles: true,
        modalidadDocumento: "ELECTRONICO_PADES_HISTORICO",
        codigoProcedimiento: "SUZ26-006",
        procedimientoNombre: "Certificado de Inglés",
        expediente: {
          expedienteId: expBase.idExpediente,
          cut: expBase.cut,
          estadoActual: "RESUELTO",
          areaActualId: expBase.areaActualId,
          areaActualCodigo: "SEC",
          solicitanteId: expBase.solicitanteId,
          solicitanteNombre: "Titular Histórico Inglés",
          solicitanteDocumento: "70000010",
        },
        pagoTesoreria: {
          estado: "VERIFICADO",
          ordenId: "op-hist-ing",
          ordenCodigo: "OP-2026-000001",
          importe: "100.00",
          moneda: "PEN",
          numeroRecibo: "1",
          verificadoEn: "2026-11-24T22:30:31.295Z",
        },
        checklistObligatorioCompleto: true,
        observacionesPendientes: 0,
        certificado: {
          certificadoId: "cert-ing-hist-1",
          expedienteId: expBase.idExpediente,
          modalidadDocumento: "ELECTRONICO_PADES_HISTORICO",
          numeroBorrador: "BORR-ING-2026-0001",
          numeroCertificado: "CIDI-2026-SEC-0001",
          titularNombre: "Titular Histórico Inglés",
          titularDocumento: "70000010",
          programaOCentro: "Centro de Idiomas IESTP Suiza",
          asunto: "Certificado Histórico",
          estado: "EMITIDO_FIRMADO",
          documentoAdjuntoId: "doc-hist-ing-1",
          fechaProyeccion: "2026-11-24",
          hashPades: "b".repeat(64),
          cvd: "CVD-ING-HIST1234",
        },
      },
    });

    renderWithProviders(<CertificadoInglesPanel expediente={expBase} esSecretarioAcademico />);

    expect(await screen.findByText(/Registro Histórico PAdES \(Solo lectura\)/i)).toBeInTheDocument();
    expect(screen.getByText("CIDI-2026-SEC-0001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Incorporar certificado físico escaneado/i })).not.toBeInTheDocument();
  });

  it("CertificadoEstudiosPanel opera en modalidad única FISICO_DIGITALIZADO sin notas ni firma DNIe", async () => {
    const onSolicitarDigitalizacion = vi.fn();
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        esCertificadoEstudios: true,
        modalidadDocumento: "FISICO_DIGITALIZADO",
        codigoProcedimiento: "SUZ26-035",
        procedimientoNombre: "Certificado de Estudios Superiores (6 semestres)",
        expediente: {
          expedienteId: expBase.idExpediente,
          cut: expBase.cut,
          estadoActual: "EN_REVISION",
          areaActualId: expBase.areaActualId,
          areaActualCodigo: "SEC",
          solicitanteId: expBase.solicitanteId,
          solicitanteNombre: "Isai Huaman Salas",
          solicitanteDocumento: "78945111",
        },
        programaSolicitado: {
          programaId: "prog-dsi",
          codigo: "DSI",
          nombre: "Desarrollo de Sistemas de Información",
          areaCoordinacionId: "area-coord-dsi",
          areaCoordinacionCodigo: "COORD_DSI",
          areaCoordinacionNombre: "Coordinación DSI",
        },
        pagoTesoreria: {
          estado: "VERIFICADO",
          ordenId: "op-45",
          ordenCodigo: "OP-2026-000045",
          importe: "124.00",
          moneda: "PEN",
          numeroRecibo: "20",
          verificadoEn: "2026-12-08T22:30:00.000Z",
        },
        checklistObligatorioCompleto: true,
        observacionesPendientes: 0,
        registrosAcademicosDisponibles: [],
        verificacionAcademica: null,
        certificado: null,
        digitalizadosDisponibles: [],
      },
    });

    renderWithProviders(
      <CertificadoEstudiosPanel
        expediente={expBase}
        esSecretarioAcademico
        onAbrirDerivacion={vi.fn()}
        onSolicitarDigitalizacion={onSolicitarDigitalizacion}
      />,
    );

    expect(await screen.findByText(/SUZ26-035 · Documento Físico Digitalizado/i)).toBeInTheDocument();
    expect(screen.getByText(/DSI — Desarrollo de Sistemas de Información/i)).toBeInTheDocument();
    expect(screen.getByText(/Pago S\/ 124\.00: Verificado \(Recibo N\.° 20\)/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Derivar a Coordinación \(COORD_DSI\)/i })).toBeEnabled();
    expect(screen.queryByLabelText("Resultado de verificación")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Preparar Confirmación/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Firmar con DNIe/i })).not.toBeInTheDocument();

    const btnCargar = screen.getByRole("button", { name: /Incorporar certificado físico escaneado \(PDF\)/i });
    fireEvent.click(btnCargar);
    expect(onSolicitarDigitalizacion).toHaveBeenCalledTimes(1);
  });

  it("CertificadoEstudiosPanel preserva registros ELECTRONICO_PADES_HISTORICO en solo lectura", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        esCertificadoEstudios: true,
        modalidadDocumento: "ELECTRONICO_PADES_HISTORICO",
        codigoProcedimiento: "SUZ26-035",
        procedimientoNombre: "Certificado de Estudios Superiores (6 semestres)",
        expediente: {
          expedienteId: expBase.idExpediente,
          cut: "EXP-2026-000011",
          estadoActual: "RESUELTO",
          areaActualId: expBase.areaActualId,
          areaActualCodigo: "SEC",
          solicitanteId: expBase.solicitanteId,
          solicitanteNombre: "Ciudadano Histórico",
          solicitanteDocumento: "70000001",
        },
        pagoTesoreria: {
          requerido: true,
          verificado: true,
          montoSoles: 124,
          estadoOrdenPago: "VERIFICADO",
          reciboNumero: "8",
        },
        checklistObligatorioCompleto: true,
        observacionesPendientes: 0,
        registrosAcademicosDisponibles: [],
        verificacionAcademica: null,
        certificado: {
          certificadoId: "cert-hist-1",
          expedienteId: expBase.idExpediente,
          modalidadDocumento: "ELECTRONICO_PADES_HISTORICO",
          numeroBorrador: "BORR-EST-2026-0010",
          numeroCertificado: "EST-2026-0008",
          titularNombre: "Ciudadano Histórico",
          titularDocumento: "70000001",
          programaEstudios: "Desarrollo de Sistemas de Información",
          semestresAcreditados: [],
          estado: "EMITIDO_FIRMADO",
          cvd: "CVD-EST-HIST1234",
          hashPades: "a".repeat(64),
          documentoAdjuntoId: "doc-hist-1",
        },
      },
    });

    renderWithProviders(<CertificadoEstudiosPanel expediente={expBase} esSecretarioAcademico />);

    expect(await screen.findByText(/Registro Histórico PAdES \(Solo lectura\)/i)).toBeInTheDocument();
    expect(screen.getByText("EST-2026-0008")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Incorporar certificado físico escaneado/i })).not.toBeInTheDocument();
  });
});
