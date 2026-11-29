import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  actualizarMedioPagoAdmin,
  configurarAreaSubdireccionAdmin,
  configurarTarifaAdmin,
  etiquetaEstadoPago,
  listarMediosPagoActivos,
  listarOrdenesPago,
  obtenerLiquidacionTramite,
  rechazarOrdenPago,
  validarOrdenPago,
} from "../../../src/services/tesoreriaService";

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
  },
}));

import { apiClient } from "../../../src/api/client";

describe("tesoreriaService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("consulta medios activos y liquidacion puntual de tramite", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: { items: [{ codigo: "CAJA" }] } });
    const activos = await listarMediosPagoActivos();
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/tesoreria/medios-pago/activos");
    expect(activos).toHaveLength(1);

    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: { tramiteVersionId: "tv-1", monto: 11, requierePago: true },
    });
    const liq = await obtenerLiquidacionTramite("tv-1");
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/tesoreria/tramites/tv-1/liquidacion");
    expect(liq.monto).toBe(11);
  });

  it("actualiza medio de pago, tarifa y subdireccion en rutas admin", async () => {
    vi.mocked(apiClient.put).mockResolvedValue({ data: { ok: true } });

    await actualizarMedioPagoAdmin("YAPE", { activo: true });
    expect(apiClient.put).toHaveBeenCalledWith("/api/v1/tesoreria/admin/medios-pago/YAPE", {
      activo: true,
    });

    await configurarTarifaAdmin("tv-1", { monto: 25, esGratuito: false });
    expect(apiClient.put).toHaveBeenCalledWith("/api/v1/tesoreria/admin/tarifas/tv-1", {
      monto: 25,
      esGratuito: false,
    });

    await configurarAreaSubdireccionAdmin("area-subdir");
    expect(apiClient.put).toHaveBeenCalledWith("/api/v1/tesoreria/admin/flujo/subdireccion", {
      areaId: "area-subdir",
    });
  });

  it("lista ordenes, valida y rechaza pagos y formatea etiquetas", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: { items: [], total: 0, pagina: 1, limite: 20 } });
    await listarOrdenesPago({ estado: "PENDIENTE_PAGO", cut: "EXP-2026-000001" });
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/tesoreria/ordenes", {
      params: { pagina: 1, limite: 20, estado: "PENDIENTE_PAGO", cut: "EXP-2026-000001" },
    });

    vi.mocked(apiClient.post).mockResolvedValue({ data: { estado: "VALIDADO" } });
    await validarOrdenPago("ord-1", {
      medioPagoCodigo: "CAJA",
      numeroComprobante: "REC-01",
      montoPagado: 11,
    });
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/tesoreria/ordenes/ord-1/validar", {
      medioPagoCodigo: "CAJA",
      numeroComprobante: "REC-01",
      montoPagado: 11,
    });

    await rechazarOrdenPago("ord-1", "Voucher ilegible");
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/tesoreria/ordenes/ord-1/rechazar", {
      motivo: "Voucher ilegible",
    });

    expect(etiquetaEstadoPago("PENDIENTE_PAGO")).toBe("Pendiente de pago");
    expect(etiquetaEstadoPago("VALIDADO")).toBe("Pago validado");
  });
});
