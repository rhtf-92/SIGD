import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ConsultaPublicaPage, { type DtoConsultaPublica } from "../../../src/pages/tramite/ConsultaPublicaPage";

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

import { apiClient } from "../../../src/api/client";

describe("ConsultaPublicaPage - Estado de Pago en Tesoreria", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("muestra el monto, estado de pago y medios habilitados cuando esta pendiente", async () => {
    const mock: DtoConsultaPublica = {
      cut: "EXP-2026-000301",
      anioFiscal: 2026,
      estadoTramite: "RECEPCIONADO",
      tipoTramite: "Certificado de estudios",
      unidadOrganica: "Mesa de Partes",
      asunto: "Solicitud de certificado",
      fechaEnvioReal: "2026-11-28T15:00:00.000Z",
      fechaRadicacionLegal: "2026-11-28T15:00:00.000Z",
      fueraDeHorario: false,
      canalRecepcion: "MESA_VIRTUAL",
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: "45***912",
        nombreEnmascarado: "A*** P***",
      },
      documentos: [],
      proveidos: [],
      pago: {
        codigoOrden: "ORD-2026-000301",
        estado: "PENDIENTE_PAGO",
        monto: 11,
        moneda: "PEN",
        requierePago: true,
        medioPagoNombre: null,
        validadoEn: null,
        motivoObservacion: null,
        mediosPagoActivos: [
          {
            medioPagoId: "mp-banco",
            codigo: "BANCO",
            nombre: "Banco",
            activo: true,
            beneficiario: "Beneficiario de prueba",
            entidadFinanciera: "Entidad de prueba",
            numeroCuentaODestino: "CUENTA-PRUEBA-01",
            instrucciones: "Indicaciones de prueba.",
            requiereNumeroOperacion: true,
            ordenVisual: 2,
            actualizadoEn: "2026-11-28T12:00:00Z",
          },
        ],
      },
      mensajeLegal: "Información pública.",
    };

    vi.mocked(apiClient.get).mockResolvedValue({ data: mock });

    render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000301"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Estado de Pago en Tesorería")).toBeInTheDocument();
    });
    expect(screen.getByText("Pendiente de pago")).toBeInTheDocument();
    expect(screen.getByText("S/ 11.00")).toBeInTheDocument();
    expect(screen.getByText(/Entidad de prueba/)).toBeInTheDocument();
    expect(screen.getByText(/CUENTA-PRUEBA-01/)).toBeInTheDocument();
  });

  it("tolera medios con campos en null y orden pendiente sin medios habilitados", async () => {
    const mockSinDatos: DtoConsultaPublica = {
      cut: "EXP-2026-000302",
      anioFiscal: 2026,
      estadoTramite: "RECEPCIONADO",
      tipoTramite: "Certificado de estudios",
      unidadOrganica: "Mesa de Partes",
      asunto: "Solicitud de certificado",
      fechaEnvioReal: "2026-11-28T15:00:00.000Z",
      fechaRadicacionLegal: "2026-11-28T15:00:00.000Z",
      fueraDeHorario: false,
      canalRecepcion: "MESA_VIRTUAL",
      totalFolios: 1,
      administrado: {
        documentoEnmascarado: "45***912",
        nombreEnmascarado: "A*** P***",
      },
      documentos: [],
      proveidos: [],
      pago: {
        codigoOrden: "ORD-2026-000302",
        estado: "PENDIENTE_PAGO",
        monto: 11,
        moneda: "PEN",
        requierePago: true,
        medioPagoNombre: null,
        validadoEn: null,
        motivoObservacion: null,
        mediosPagoActivos: [
          {
            medioPagoId: "mp-caja",
            codigo: "CAJA",
            nombre: "Caja",
            activo: true,
            beneficiario: null,
            entidadFinanciera: null,
            numeroCuentaODestino: null,
            instrucciones: null,
            requiereNumeroOperacion: true,
            ordenVisual: 1,
            actualizadoEn: "2026-11-28T12:00:00Z",
          },
        ],
      },
      mensajeLegal: "Información pública.",
    };

    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: mockSinDatos });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000302"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Consulte en Tesorería las indicaciones para este medio de pago."),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/Beneficiario:/)).not.toBeInTheDocument();
    unmount();

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        ...mockSinDatos,
        pago: { ...mockSinDatos.pago!, mediosPagoActivos: [] },
      },
    });

    render(
      <MemoryRouter initialEntries={["/consulta/EXP-2026-000302"]}>
        <Routes>
          <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Aún no hay medios de pago habilitados en línea/i),
      ).toBeInTheDocument();
    });
  });
});
