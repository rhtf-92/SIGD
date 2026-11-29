import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TesoreriaCajaPage from "../../../../src/pages/administracion/TesoreriaCajaPage";

vi.mock("../../../../src/services/tesoreriaService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../src/services/tesoreriaService")>();
  return {
    ...real,
    listarOrdenesPago: vi.fn(),
    listarMediosPagoActivos: vi.fn(),
    validarOrdenPago: vi.fn(),
    rechazarOrdenPago: vi.fn(),
  };
});

import {
  listarMediosPagoActivos,
  listarOrdenesPago,
  rechazarOrdenPago,
  validarOrdenPago,
} from "../../../../src/services/tesoreriaService";

describe("TesoreriaCajaPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listarMediosPagoActivos).mockResolvedValue([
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
    ]);
    vi.mocked(listarOrdenesPago).mockResolvedValue({
      items: [
        {
          ordenPagoId: "ord-1",
          codigoOrden: "ORD-2026-000001",
          expedienteId: "exp-1",
          cut: "EXP-2026-000001",
          tramiteVersionId: "tv-1",
          tramiteCodigo: "01",
          tramiteDenominacion: "Certificado de estudios",
          asunto: "Solicitud de certificado",
          montoRequerido: 11,
          moneda: "PEN",
          estado: "PENDIENTE_PAGO",
          medioPagoCodigo: null,
          medioPagoNombre: null,
          numeroComprobante: null,
          montoPagado: null,
          fechaPago: null,
          validadoEn: null,
          motivoObservacion: null,
          creadoEn: "2026-11-28T12:00:00Z",
        },
      ],
      total: 1,
      pagina: 1,
      limite: 20,
    });
  });

  it("permite validar un pago con comprobante usando un medio activo", async () => {
    vi.mocked(validarOrdenPago).mockResolvedValue({
      ordenPagoId: "ord-1",
      codigoOrden: "ORD-2026-000001",
      expedienteId: "exp-1",
      cut: "EXP-2026-000001",
      tramiteVersionId: "tv-1",
      tramiteCodigo: "01",
      tramiteDenominacion: "Certificado de estudios",
      asunto: "Solicitud de certificado",
      montoRequerido: 11,
      moneda: "PEN",
      estado: "VALIDADO",
      medioPagoCodigo: "CAJA",
      medioPagoNombre: "Caja",
      numeroComprobante: "REC-001",
      montoPagado: 11,
      fechaPago: "2026-11-28T12:10:00Z",
      validadoEn: "2026-11-28T12:10:00Z",
      motivoObservacion: null,
      creadoEn: "2026-11-28T12:00:00Z",
    });

    render(
      <MemoryRouter>
        <TesoreriaCajaPage />
      </MemoryRouter>,
    );

    const inputComprobante = await screen.findByLabelText("Comprobante para ORD-2026-000001");
    fireEvent.change(inputComprobante, { target: { value: "REC-001" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar pago" }));

    await waitFor(() => {
      expect(validarOrdenPago).toHaveBeenCalledWith("ord-1", {
        medioPagoCodigo: "CAJA",
        numeroComprobante: "REC-001",
        montoPagado: 11,
      });
    });
  });

  it("permite rechazar un comprobante con motivo valido", async () => {
    vi.mocked(rechazarOrdenPago).mockResolvedValue({
      ordenPagoId: "ord-1",
      codigoOrden: "ORD-2026-000001",
      expedienteId: "exp-1",
      cut: "EXP-2026-000001",
      tramiteVersionId: "tv-1",
      tramiteCodigo: "01",
      tramiteDenominacion: "Certificado de estudios",
      asunto: "Solicitud de certificado",
      montoRequerido: 11,
      moneda: "PEN",
      estado: "RECHAZADO",
      medioPagoCodigo: null,
      medioPagoNombre: null,
      numeroComprobante: null,
      montoPagado: null,
      fechaPago: null,
      validadoEn: null,
      motivoObservacion: "Comprobante ilegible",
      creadoEn: "2026-11-28T12:00:00Z",
    });

    render(
      <MemoryRouter>
        <TesoreriaCajaPage />
      </MemoryRouter>,
    );

    const inputMotivo = await screen.findByLabelText("Motivo de rechazo para ORD-2026-000001");
    fireEvent.change(inputMotivo, { target: { value: "Comprobante ilegible" } });
    fireEvent.click(screen.getByRole("button", { name: "Rechazar comprobante" }));

    await waitFor(() => {
      expect(rechazarOrdenPago).toHaveBeenCalledWith("ord-1", "Comprobante ilegible");
    });
  });
});
