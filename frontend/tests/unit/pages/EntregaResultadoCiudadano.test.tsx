import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ConsultaPublicaPage from "../../../src/pages/tramite/ConsultaPublicaPage";
import MisExpedientesPage from "../../../src/pages/tramite/MisExpedientesPage";
import ValidadorPublicoCvdPage from "../../../src/pages/validador/ValidadorPublicoCvdPage";
import NotificacionDetailModal from "../../../src/components/casilla/NotificacionDetailModal";
import { apiClient } from "../../../src/api/client";
import { useAuthStore } from "../../../src/stores/authStore";

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

describe("Entrega segura del resultado al ciudadano (Fases 2, 3 y 4)", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    useAuthStore.setState({
      usuario: {
        id: "user-123",
        email: "ciudadano@suiza.edu.pe",
        nombres: "Ciudadano",
        apellidos: "Prueba",
        rol: "CIUDADANO",
      } as any,
      accessToken: "mock-token",
      isAuthenticated: true,
    });
  });

  const renderInRouter = (ui: React.ReactElement, initialRoute = "/") =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialRoute]}>
          <Routes>
            <Route path="/" element={ui} />
            <Route path="/consulta" element={<ConsultaPublicaPage />} />
            <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
            <Route path="/mis-expedientes" element={<MisExpedientesPage />} />
            <Route path="/validador-cvd" element={<ValidadorPublicoCvdPage />} />
            <Route path="/casilla" element={<div>Casilla Page</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("ConsultaPublicaPage: muestra Pago Confirmado, estado real sin cuenta y nunca área ni notificación inventadas", async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        cut: "EXP-2026-000152",
        anioFiscal: 2026,
        estadoTramite: "RESUELTO",
        tipoTramite: "Certificado de Inglés",
        asunto: "Solicitud de Certificado de Inglés",
        fechaEnvioReal: "2026-11-18T13:00:00Z",
        fechaRadicacionLegal: "2026-11-18T13:00:00Z",
        fueraDeHorario: false,
        canalRecepcion: "MESA_DIGITAL",
        totalFolios: 2,
        pasoSiguiente: "El trámite ha sido concluido y cuenta con acto resolutivo registrado.",
        estadoPago: "CONFIRMADO",
        documentos: [],
        proveidos: [],
        resultadoPublico: {
          resolucionEmitida: true,
          estadoResolucion: "NOTIFICADA",
          numeroResolucion: "RD-2026-000452",
          archivoDisponible: true,
          cvd: "CVD-2026-D317834D39C945C0",
          notificacionEmitida: true,
          estadoNotificacion: "PUESTA_A_DISPOSICION",
          entregaEfectivaAcreditada: false,
          requiereIdentificacionAdicionalParaDescarga: true,
          canalEntregaDisponible: "VINCULACION_O_VENTANILLA",
          canalCorreoVerificable: false,
        },
        mensajeLegal: "Información pública conforme a la Ley N° 29733.",
      },
    } as any);

    renderInRouter(<ConsultaPublicaPage />, "/consulta");

    await userEvent.type(screen.getByLabelText(/Código Único de Trámite/i), "EXP-2026-000152");
    await userEvent.type(screen.getByLabelText(/Documento del Solicitante/i), "11111111");
    await userEvent.click(screen.getByRole("button", { name: /Consultar Estado/i }));

    await waitFor(() => {
      expect(screen.getByText("Pago Confirmado")).toBeInTheDocument();
      expect(screen.getAllByText(/Puesta a disposición en sede digital/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/presentado sin cuenta ciudadana/i)).toBeInTheDocument();
      expect(screen.getByText(/CVD-2026-D317834D39C945C0/)).toBeInTheDocument();
    });

    expect(screen.queryByText(/Gratuito \/ No Aplica/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Área de Trámite General/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Notificación oficial emitida/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Descargar PDF/i })).not.toBeInTheDocument();
  });

  it("ConsultaPublicaPage: si resolución existe pero falta PDF en MinIO, informa ausencia honestamente", async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        cut: "EXP-2026-880003",
        anioFiscal: 2026,
        estadoTramite: "RESUELTO",
        tipoTramite: "Certificado de Inglés",
        asunto: "Trámite sin PDF en MinIO",
        fechaEnvioReal: "2026-11-18T13:00:00Z",
        fechaRadicacionLegal: "2026-11-18T13:00:00Z",
        fueraDeHorario: false,
        canalRecepcion: "MESA_DIGITAL",
        totalFolios: 2,
        pasoSiguiente: "Resolución registrada en trámite de publicación documental.",
        estadoPago: "CONFIRMADO",
        documentos: [],
        proveidos: [],
        resultadoPublico: {
          resolucionEmitida: true,
          estadoResolucion: "NOTIFICADA",
          numeroResolucion: "RD-2026-990002",
          archivoDisponible: false,
          cvd: "CVD-2026-MISSING000000002",
          notificacionEmitida: true,
          estadoNotificacion: "PUESTA_A_DISPOSICION",
          entregaEfectivaAcreditada: false,
          requiereIdentificacionAdicionalParaDescarga: true,
          canalEntregaDisponible: "CASILLA_VINCULADA",
          canalCorreoVerificable: false,
        },
        mensajeLegal: "Información pública Ley 29733.",
      },
    } as any);

    renderInRouter(<ConsultaPublicaPage />, "/consulta");

    await userEvent.type(screen.getByLabelText(/Código Único de Trámite/i), "EXP-2026-880003");
    await userEvent.type(screen.getByLabelText(/Documento del Solicitante/i), "44556677");
    await userEvent.click(screen.getByRole("button", { name: /Consultar Estado/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/el archivo PDF firmado todavía no se encuentra disponible en el repositorio documental/i),
      ).toBeInTheDocument();
    });
  });

  it("MisExpedientesPage: muestra descarga PDF, CVD y estado diferenciado cuando hay resolución real y 'PDF pendiente' si falta", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === "/api/v1/tramites/mis-expedientes") {
        return {
          data: [
            {
              expedienteId: "exp-ok",
              cut: "EXP-2026-000901",
              codigoExpediente: "EXP-2026-000901",
              numero: "000901",
              asunto: "Certificado con PDF",
              tipoDocumento: "SOLICITUD",
              tipoTramite: "Certificado de Inglés",
              estado: "RESUELTO",
              fechaRadicacion: "2026-11-18T13:00:00Z",
              canalIngreso: "MESA_VIRTUAL",
              totalFolios: 2,
              resolucionNumero: "RD-2026-000901",
              resolucionEstado: "NOTIFICADA",
              resolucionDisponible: true,
              cvd: "CVD-2026-D317834D39C945C0",
              notificacionId: "notif-901",
              notificacionEstadoDetallado: "DESCARGADA",
              tieneAcuse: false,
            },
            {
              expedienteId: "exp-miss",
              cut: "EXP-2026-000902",
              codigoExpediente: "EXP-2026-000902",
              numero: "000902",
              asunto: "Certificado sin PDF aún",
              tipoDocumento: "SOLICITUD",
              tipoTramite: "Certificado de Inglés",
              estado: "RESUELTO",
              fechaRadicacion: "2026-11-18T13:00:00Z",
              canalIngreso: "MESA_VIRTUAL",
              totalFolios: 2,
              resolucionNumero: "RD-2026-000902",
              resolucionEstado: "NOTIFICADA",
              resolucionDisponible: false,
              cvd: null,
              notificacionId: null,
              notificacionEstadoDetallado: null,
              tieneAcuse: false,
            },
          ],
        } as any;
      }
      return { data: [] } as any;
    });

    renderInRouter(<MisExpedientesPage />, "/mis-expedientes");

    await waitFor(() => {
      expect(screen.getByText("EXP-2026-000901")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /⬇ PDF/i })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /^CVD$/i })).toHaveAttribute(
        "href",
        "/validador-cvd?cvd=CVD-2026-D317834D39C945C0",
      );
      expect(screen.getByText(/Casilla \(Descargada\)/i)).toBeInTheDocument();
      expect(screen.getByText("PDF pendiente")).toBeInTheDocument();
    });
  });

  it("ValidadorPublicoCvdPage: autoverifica cuando llega parámetro ?cvd= en URL", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        valido: true,
        cvd: "CVD-2026-D317834D39C945C0",
        estado: "FIRMADO_DIGITALMENTE",
        firmante: "CARLOS ALBERTO SANCHEZ",
        sha256_firmado: "cd82b7e9bff48712b8b211e713fe9689ffcd690e91a21ff922ea7dacb9bb6ec9",
        fecha_sello_tsa: "2026-11-18T15:07:14.360Z",
      },
    } as any);

    renderInRouter(<ValidadorPublicoCvdPage />, "/validador-cvd?cvd=CVD-2026-D317834D39C945C0");

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(
        "/api/v1/validador/cvd/CVD-2026-D317834D39C945C0",
      );
    });
  });

  it("NotificacionDetailModal: deshabilita descarga si archivoDisponible=false y muestra estado DESCARGADA honesto", () => {
    renderInRouter(
      <NotificacionDetailModal
        isOpen={true}
        isGenerandoAcuse={false}
        onClose={() => undefined}
        onGenerarAcuse={() => undefined}
        notificacion={{
          id: "n-1",
          numeroNotificacion: "NOT-2026-000001",
          numeroExpediente: "EXP-2026-000152",
          asunto: "Resolución Directoral",
          tipo: "RESOLUCION",
          estado: "LEIDO",
          estadoDetallado: "DESCARGADA",
          archivoDisponible: false,
          prioridad: "NORMAL",
          unidadEmisora: "Dirección General",
          fechaDepositoIso: "2026-11-18T15:07:23.005Z",
          fechaLecturaIso: "2026-11-18T15:10:00.000Z",
          fechaDescargaIso: "2026-11-18T15:12:00.000Z",
          requiereAcuse: true,
          actoAdministrativo: {
            tipoActo: "RESOLUCION",
            numeroDocumento: "RD-2026-000452",
            anio: 2026,
            asunto: "Resolución",
            resumenLegal: "Otorga Certificado de Inglés.",
            nombreArchivoPdf: "Resolucion_EXP-2026-000152.pdf",
            tamanoArchivo: "No registrado",
            archivoDisponible: false,
            hashIntegridadSha256: "cd82",
            cvd: "CVD-2026-D317834D39C945C0",
            firmantes: [],
          },
          acuse: null,
        }}
      />,
    );

    expect(screen.getByText(/Documento descargado \(Acuse pendiente\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/El archivo PDF resolutivo aún no se encuentra disponible en el repositorio documental \(MinIO\)/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Descargar Acto Administrativo/i })).not.toBeInTheDocument();
  });
});
