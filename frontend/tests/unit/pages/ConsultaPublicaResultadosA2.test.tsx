import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../../src/api/client";
import ConsultaPublicaPage, { type DtoConsultaPublica } from "../../../src/pages/tramite/ConsultaPublicaPage";
import { useAuthStore } from "../../../src/stores/authStore";

const baseConsulta: DtoConsultaPublica = {
  cut: "EXP-2026-000018",
  anioFiscal: 2026,
  estadoTramite: "ARCHIVADO",
  tipoTramite: "SUZ26-035 · Emisión de Certificado de Estudios",
  asunto: "Solicitud de Certificado de Estudios",
  fechaEnvioReal: "2026-10-28T10:00:00.000Z",
  fechaRadicacionLegal: "2026-10-28T10:00:00.000Z",
  fueraDeHorario: false,
  canalRecepcion: "MESA_VIRTUAL",
  totalFolios: 2,
  administrado: {
    nombreEnmascarado: "Ciudadano D***",
    documentoEnmascarado: "41***789",
  },
  condicionEconomica: "PAGO VERIFICADO",
  ordenPago: {
    ordenId: "ord-18",
    codigo: "ORD-2026-00018",
    importe: "25.00",
    moneda: "PEN",
    fechaEmision: "2026-10-28T10:00:00.000Z",
    indicaciones: "Pago verificado en caja institucional",
    estado: "VERIFICADO",
  },
  documentos: [
    {
      documentoId: "b2714ae6-2faa-414e-adeb-44eac88d2c3f",
      nombreArchivo: "RD-2026-000012.pdf",
      contentType: "application/pdf",
      hashSha256: "947d090a1234567890abcdef",
      categoria: "RESULTADO_TRAMITE",
      tipoDocumental: "Resolución Directoral",
      estadoFirmaRegistrado: "FIRMADO_REGISTRADO",
      descargable: true,
    },
    {
      documentoId: "0308519d-3a36-486a-ae88-e8afa13b5c1e",
      nombreArchivo: "solicitud_anexo.pdf",
      contentType: "application/pdf",
      hashSha256: "abcdef1234567890",
      categoria: "COMPLEMENTARIO",
      tipoDocumental: "Documento complementario",
      estadoFirmaRegistrado: "NO_REQUIERE_FIRMA",
      descargable: true,
    },
  ],
  proveidos: [],
  mensajeLegal: "Información protegida.",
};

describe("ConsultaPublicaPage — A2/A3 Separación de resultado y descarga segura", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      accessToken: "token-ciudadano",
      refreshToken: null,
      isAuthenticated: true,
      usuario: {
        id: "11111111-2222-3333-4444-555555555555",
        nombreCompleto: "Ciudadano Demo",
        correo: "ciudadano@example.invalid",
        rol: "CIUDADANO",
        roles: ["CIUDADANO"],
      },
    });
  });

  it("separa visualmente información financiera, resultado del trámite con denominación real y complementarios, y descarga vía storage autorizado", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const getSpy = vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
      if (String(url).includes("/mis-expedientes")) return { data: { items: [] } } as never;
      if (String(url).includes("/consulta-publica/EXP-2026-000018")) return { data: baseConsulta } as never;
      if (String(url) === "/api/v1/storage/documentos/b2714ae6-2faa-414e-adeb-44eac88d2c3f/download") {
        return { data: { downloadUrl: "http://127.0.0.1:9000/sigd-sandbox-e2e/resoluciones/RD-2026-000012.pdf?X-Amz-Signature=ok" } } as never;
      }
      return { data: {} } as never;
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000018"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("RD-2026-000012.pdf")).toBeInTheDocument());

    // Denominación real (Resolución Directoral, no certificado ficticio) y estado de firma registrado
    expect(screen.getByText("Resolución Directoral")).toBeInTheDocument();
    expect(screen.getByText(/Estado registrado:\s*Firmado/i)).toBeInTheDocument();
    expect(screen.getByText(/4\. Resultado del Trámite/i)).toBeInTheDocument();
    expect(screen.getByText(/5\. Documentos Complementarios Autorizados/i)).toBeInTheDocument();
    expect(screen.getByText("solicitud_anexo.pdf")).toBeInTheDocument();
    expect(screen.getByText(/2\. Información Financiera y Orden de Pago/i)).toBeInTheDocument();

    const btnDescargar = screen.getByRole("button", { name: /Descargar resultado \(PDF\)/i });
    await user.click(btnDescargar);

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith(
        "/api/v1/storage/documentos/b2714ae6-2faa-414e-adeb-44eac88d2c3f/download",
      );
    });
    expect(openSpy).toHaveBeenCalledWith(
      "http://127.0.0.1:9000/sigd-sandbox-e2e/resoluciones/RD-2026-000012.pdf?X-Amz-Signature=ok",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("muestra mensaje claro sin botón de descarga cuando no existe documento final autorizado (ej. EXP-2026-000015 con borrador bloqueado)", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
      if (String(url).includes("/mis-expedientes")) return { data: { items: [] } } as never;
      return {
        data: {
          ...baseConsulta,
          cut: "EXP-2026-000015",
          documentos: [],
        },
      } as never;
    });

    render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000015"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("No existe un documento final disponible para descarga.")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Descargar resultado/i })).not.toBeInTheDocument();
  });

  it("muestra resultado desfavorable cuando el trámite fue denegado o rechazado", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
      if (String(url).includes("/mis-expedientes")) return { data: { items: [] } } as never;
      return {
        data: {
          ...baseConsulta,
          estadoTramite: "DENEGADO",
          documentos: [],
        },
      } as never;
    });

    render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000018"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Resultado desfavorable \(DENEGADO\)/i)).toBeInTheDocument();
    });
  });
});
