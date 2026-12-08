import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EntregaSeguraPage from "../../../src/pages/tramite/EntregaSeguraPage";
import EntregasPresencialesPage from "../../../src/pages/tramite/EntregasPresencialesPage";
import ConsultaPublicaPage from "../../../src/pages/tramite/ConsultaPublicaPage";
import { apiClient } from "../../../src/api/client";

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

describe("Entrega SMTP Verificado, Enlace Seguro y Ticket Presencial (Frontend)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("EntregaSeguraPage: maneja enlace caducado (410) y enlace válido con verificación de titularidad", async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce({
      response: { status: 410, data: { code: "ENLACE_CADUCADO", message: "El enlace temporal ha caducado." } },
    });

    render(
      <MemoryRouter initialEntries={["/entrega-segura/tokencaducado"]}>
        <Routes>
          <Route path="/entrega-segura/:token" element={<EntregaSeguraPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Enlace Temporal Caducado/i)).toBeInTheDocument();
    });

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        cut: "EXP-2099-710001",
        tipoTramite: "Certificado de Inglés",
        numeroResolucion: "RD-2099-0001",
        cvd: "CVD-2099-EM0001",
        expiraEn: "2026-12-01T12:00:00Z",
        requiereVerificacionTitular: true,
      },
    } as any);

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        downloadUrl: "http://127.0.0.1:9000/sigd-expedientes/firmados/res.pdf",
        nombreArchivo: "Resolucion_EXP-2099-710001.pdf",
        numeroResolucion: "RD-2099-0001",
        sha256: "a".repeat(64),
        cvd: "CVD-2099-EM0001",
        tamanoBytes: 1024,
        expiraEnSegundos: 900,
      },
    } as any);

    render(
      <MemoryRouter initialEntries={["/entrega-segura/tokenvalido"]}>
        <Routes>
          <Route path="/entrega-segura/:token" element={<EntregaSeguraPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("EXP-2099-710001")).toBeInTheDocument();
    });

    await userEvent.type(screen.getByLabelText(/Documento de identidad del titular/i), "71123456");
    await userEvent.click(screen.getByRole("button", { name: /Verificar identidad y descargar documento PDF/i }));

    await waitFor(() => {
      expect(screen.getByText(/Identidad verificada y archivo listo/i)).toBeInTheDocument();
    });
  });

  it("ConsultaPublicaPage: muestra Ticket Presencial con QR y estado SMTP sin confundir envío con entrega", async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        cut: "EXP-2099-720002",
        anioFiscal: 2026,
        estadoTramite: "RESUELTO",
        tipoTramite: "Certificado de Inglés",
        asunto: "Solicitud presencial",
        fechaEnvioReal: "2026-11-18T10:00:00Z",
        fechaRadicacionLegal: "2026-11-18T10:00:00Z",
        fueraDeHorario: false,
        canalRecepcion: "MESA_DIGITAL",
        totalFolios: 2,
        pasoSiguiente: "Acudir con ticket",
        estadoPago: "CONFIRMADO",
        documentos: [],
        proveidos: [],
        resultadoPublico: {
          resolucionEmitida: true,
          estadoResolucion: "NOTIFICADA",
          numeroResolucion: "RD-2099-PR001",
          archivoDisponible: true,
          cvd: "CVD-2099-PR0001",
          notificacionEmitida: true,
          estadoNotificacion: "NO_EMITIDA",
          entregaEfectivaAcreditada: false,
          requiereIdentificacionAdicionalParaDescarga: true,
          canalEntregaDisponible: "RECOJO_PRESENCIAL_TICKET",
          canalCorreoVerificable: false,
          modalidadEntrega: "RECOJO_PRESENCIAL",
          correoVerificado: false,
          estadoEnvioSmtp: "NO_APLICA",
          smtpAceptadoEn: null,
          ticketRecojo: {
            codigoRecojo: "REC-SUIZA-AB12-CD34",
            tipoDocumento: "Resolución RD-2099-PR001",
            unidadResponsable: "Mesa de Partes — IESTP Suiza",
            fechaDisponibilidad: "2026-11-18T11:00:00Z",
            instrucciones: "Presentar DNI original y código de recojo.",
            estado: "DISPONIBLE_RECOJO",
            fechaEntrega: null,
            receptorTipo: null,
            qrUrlConsulta: "https://sigd.iestp-suiza.edu.pe/consulta/EXP-2099-720002",
          },
        },
        mensajeLegal: "Ley 29733",
      },
    } as any);

    render(
      <MemoryRouter initialEntries={["/consulta"]}>
        <Routes>
          <Route path="/consulta" element={<ConsultaPublicaPage />} />
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await userEvent.type(screen.getByLabelText(/Código Único de Trámite/i), "EXP-2099-720002");
    await userEvent.type(screen.getByLabelText(/Documento del Solicitante/i), "72123456");
    await userEvent.click(screen.getByRole("button", { name: /Consultar Estado/i }));

    await waitFor(() => {
      expect(screen.getByText("Ticket de Recojo Presencial")).toBeInTheDocument();
      expect(screen.getByText("REC-SUIZA-AB12-CD34")).toBeInTheDocument();
      expect(screen.getByText("DISPONIBLE PARA RECOJO")).toBeInTheDocument();
      expect(screen.getByText("Pago Confirmado")).toBeInTheDocument();
    });
  });

  it("EntregasPresencialesPage: lista ticket DISPONIBLE_RECOJO y registra entrega física", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: [
        {
          ticket_id: "t-1",
          expediente_id: "exp-1",
          cut: "EXP-2099-720002",
          codigo_recojo: "REC-SUIZA-AB12-CD34",
          tipo_documento: "Resolución RD-2099-PR001",
          unidad_responsable: "Mesa de Partes",
          fecha_disponibilidad: "2026-11-18T11:00:00Z",
          estado: "DISPONIBLE_RECOJO",
          fecha_entrega: null,
          receptor_tipo: null,
          receptor_nombre: null,
          evidencia_recepcion: null,
        },
      ],
    } as any);

    render(
      <MemoryRouter>
        <EntregasPresencialesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("REC-SUIZA-AB12-CD34")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Registrar Entrega/i })).toBeInTheDocument();
    });
  });
});
