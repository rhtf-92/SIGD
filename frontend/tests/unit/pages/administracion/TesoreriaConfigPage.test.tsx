import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TesoreriaConfigPage from "../../../../src/pages/administracion/TesoreriaConfigPage";

vi.mock("../../../../src/services/tesoreriaService", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../src/services/tesoreriaService")>();
  return {
    ...real,
    listarMediosPagoAdmin: vi.fn(),
    actualizarMedioPagoAdmin: vi.fn(),
    listarTarifasAdmin: vi.fn(),
    configurarTarifaAdmin: vi.fn(),
    obtenerConfiguracionFlujoAdmin: vi.fn(),
    configurarAreaSubdireccionAdmin: vi.fn(),
  };
});

import {
  actualizarMedioPagoAdmin,
  configurarAreaSubdireccionAdmin,
  configurarTarifaAdmin,
  listarMediosPagoAdmin,
  listarTarifasAdmin,
  obtenerConfiguracionFlujoAdmin,
} from "../../../../src/services/tesoreriaService";

describe("TesoreriaConfigPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listarMediosPagoAdmin).mockResolvedValue([
      {
        medioPagoId: "mp-caja",
        codigo: "CAJA",
        nombre: "Caja",
        activo: false,
        beneficiario: null,
        entidadFinanciera: null,
        numeroCuentaODestino: null,
        instrucciones: null,
        requiereNumeroOperacion: true,
        ordenVisual: 1,
        actualizadoEn: "2026-11-28T12:00:00Z",
      },
      {
        medioPagoId: "mp-banco",
        codigo: "BANCO",
        nombre: "Banco",
        activo: false,
        beneficiario: null,
        entidadFinanciera: null,
        numeroCuentaODestino: null,
        instrucciones: null,
        requiereNumeroOperacion: true,
        ordenVisual: 2,
        actualizadoEn: "2026-11-28T12:00:00Z",
      },
      {
        medioPagoId: "mp-yape",
        codigo: "YAPE",
        nombre: "Yape",
        activo: false,
        beneficiario: null,
        entidadFinanciera: null,
        numeroCuentaODestino: null,
        instrucciones: null,
        requiereNumeroOperacion: true,
        ordenVisual: 3,
        actualizadoEn: "2026-11-28T12:00:00Z",
      },
    ]);
    vi.mocked(listarTarifasAdmin).mockResolvedValue([
      {
        tramiteVersionId: "tv-1",
        codigo: "01",
        denominacion: "Certificado de estudios",
        rubro: "Mesa de Partes",
        montoTupa: 11,
        derechoTexto: "S/ 11.00",
        montoConfigurado: null,
        montoEfectivo: 11,
        esGratuito: false,
        observacion: null,
      },
    ]);
    vi.mocked(obtenerConfiguracionFlujoAdmin).mockResolvedValue({
      clave: "AREA_SUBDIRECCION",
      areaId: "area-subdir",
      areaCodigo: "ARE_SUBDIR",
      areaNombre: "Sub Dirección",
      descripcion: "Paso obligatorio antes de coordinaciones",
      areasDisponibles: [
        { areaId: "area-subdir", codigo: "ARE_SUBDIR", nombre: "Sub Dirección", nivel: 2 },
      ],
    });
  });

  it("muestra los medios desactivados y con campos null por defecto y permite configurar y guardar tarifa y Subdirección", async () => {
    vi.mocked(actualizarMedioPagoAdmin).mockResolvedValue({
      medioPagoId: "mp-yape",
      codigo: "YAPE",
      nombre: "Yape",
      activo: true,
      beneficiario: null,
      entidadFinanciera: null,
      numeroCuentaODestino: null,
      instrucciones: null,
      requiereNumeroOperacion: true,
      ordenVisual: 3,
      actualizadoEn: "2026-11-28T12:05:00Z",
    });
    vi.mocked(configurarTarifaAdmin).mockResolvedValue({
      tramiteVersionId: "tv-1",
      codigo: "01",
      denominacion: "Certificado de estudios",
      rubro: "Mesa de Partes",
      montoTupa: 11,
      derechoTexto: "S/ 11.00",
      montoConfigurado: 15,
      montoEfectivo: 15,
      esGratuito: false,
      observacion: null,
    });
    vi.mocked(configurarAreaSubdireccionAdmin).mockResolvedValue({
      clave: "AREA_SUBDIRECCION",
      areaId: "area-subdir",
      areaCodigo: "ARE_SUBDIR",
      areaNombre: "Sub Dirección",
      descripcion: "Paso obligatorio",
      areasDisponibles: [
        { areaId: "area-subdir", codigo: "ARE_SUBDIR", nombre: "Sub Dirección", nivel: 2 },
      ],
    });

    render(
      <MemoryRouter>
        <TesoreriaConfigPage />
      </MemoryRouter>,
    );

    const checkCaja = await screen.findByLabelText("Activar medio CAJA");
    const checkBanco = screen.getByLabelText("Activar medio BANCO");
    const checkYape = screen.getByLabelText("Activar medio YAPE");
    expect(checkCaja).not.toBeChecked();
    expect(checkBanco).not.toBeChecked();
    expect(checkYape).not.toBeChecked();
    expect(
      screen.getAllByText(
        "Sin datos configurados aún. Complete los campos antes de activar este canal.",
      ),
    ).toHaveLength(3);

    fireEvent.click(checkYape);
    fireEvent.click(screen.getByRole("button", { name: "Guardar YAPE" }));

    await waitFor(() => {
      expect(actualizarMedioPagoAdmin).toHaveBeenCalledWith("YAPE", {
        nombre: "Yape",
        activo: true,
        beneficiario: null,
        entidadFinanciera: null,
        numeroCuentaODestino: null,
        instrucciones: null,
      });
    });

    const inputMonto = screen.getByLabelText("Monto para 01");
    fireEvent.change(inputMonto, { target: { value: "15.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

    await waitFor(() => {
      expect(configurarTarifaAdmin).toHaveBeenCalledWith("tv-1", {
        monto: 15,
        esGratuito: false,
        observacion: null,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Guardar Subdirección" }));
    await waitFor(() => {
      expect(configurarAreaSubdireccionAdmin).toHaveBeenCalledWith("area-subdir");
    });
  });
});
