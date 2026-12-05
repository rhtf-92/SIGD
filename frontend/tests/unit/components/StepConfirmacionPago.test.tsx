import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StepConfirmacion } from "../../../src/components/tramite/WizardSteps/StepConfirmacion";
import type { TramiteWizardState } from "../../../src/types/tramiteWizardState";

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("../../../src/services/tesoreriaService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/services/tesoreriaService")>();
  return {
    ...real,
    obtenerLiquidacionTramite: vi.fn(),
  };
});

import { apiClient } from "../../../src/api/client";
import { obtenerLiquidacionTramite } from "../../../src/services/tesoreriaService";

const TRAMITE_ID = "c9ae0dfb-325c-4f13-a564-24f0315631cf";

const statePaso4: TramiteWizardState = {
  currentStep: 4,
  identificacion: {
    tipoDocumento: "DNI",
    numeroDocumento: "45678912",
    nombres: "Ana",
    apellidos: "Perez",
    correo: "ana@test.pe",
    telefono: "000000000",
    direccion: "",
  },
  documentos: {
    tipoTramiteId: TRAMITE_ID,
    asunto: "Solicitud de certificado de estudios",
    numeroFolios: 1,
    archivos: [
      {
        nombre: "fut.pdf",
        peso: 1024,
        hashSha256: "a".repeat(64),
      },
    ],
    noRequiereDocumentos: false,
  },
  declaracionJurada: {
    aceptaTerminos: true,
    declaracionVeracidad: true,
    autorizaNotificacionCasilla: true,
  },
  cargoEmitido: null,
  isSubmitting: false,
  error: null,
};

describe("StepConfirmacion - Bloque de Pago en Tesoreria", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [{ id: TRAMITE_ID, codigo: "01", denominacion: "Certificado de estudios" }],
    });
  });

  it("muestra el monto, a quien pagar y los medios activos solo al final del wizard", async () => {
    vi.mocked(obtenerLiquidacionTramite).mockResolvedValue({
      tramiteVersionId: TRAMITE_ID,
      codigo: "01",
      denominacion: "Certificado de estudios",
      monto: 11,
      moneda: "PEN",
      requierePago: true,
      esGratuito: false,
      mediosPagoActivos: [
        {
          medioPagoId: "mp-caja",
          codigo: "CAJA",
          nombre: "Caja",
          activo: true,
          beneficiario: "Beneficiario de prueba",
          entidadFinanciera: "Entidad de prueba",
          numeroCuentaODestino: "Destino de prueba",
          instrucciones: "Indicaciones de prueba para el pago.",
          requiereNumeroOperacion: true,
          ordenVisual: 1,
          actualizadoEn: "2026-11-28T12:00:00Z",
        },
      ],
    });

    render(<StepConfirmacion state={statePaso4} dispatch={vi.fn()} onBack={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/Pago en Tesorería/i)).toBeInTheDocument();
    });
    expect(screen.getByText("S/ 11.00")).toBeInTheDocument();
    expect(screen.getByText(/Beneficiario de prueba/)).toBeInTheDocument();
    expect(screen.getByText(/Indicaciones de prueba para el pago/)).toBeInTheDocument();
  });

  it("tolera medios activos con campos null y lista vacia de medios habilitados", async () => {
    vi.mocked(obtenerLiquidacionTramite).mockResolvedValueOnce({
      tramiteVersionId: TRAMITE_ID,
      codigo: "01",
      denominacion: "Certificado de estudios",
      monto: 11,
      moneda: "PEN",
      requierePago: true,
      esGratuito: false,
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
    });

    const { unmount } = render(
      <StepConfirmacion state={statePaso4} dispatch={vi.fn()} onBack={vi.fn()} />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Consulte en Tesorería las indicaciones para este medio de pago."),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/A quién pagar:/)).not.toBeInTheDocument();
    unmount();

    vi.mocked(obtenerLiquidacionTramite).mockResolvedValueOnce({
      tramiteVersionId: TRAMITE_ID,
      codigo: "01",
      denominacion: "Certificado de estudios",
      monto: 11,
      moneda: "PEN",
      requierePago: true,
      esGratuito: false,
      mediosPagoActivos: [],
    });

    render(<StepConfirmacion state={statePaso4} dispatch={vi.fn()} onBack={vi.fn()} />);

    await waitFor(() => {
      expect(
        screen.getByText(/Aún no hay medios de pago habilitados en línea/i),
      ).toBeInTheDocument();
    });
  });
});
