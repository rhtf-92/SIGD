import { apiClient } from "../api/client";
import type {
  ActualizarMedioPagoPayload,
  ConfiguracionFlujoDto,
  ConfigurarTarifaPayload,
  EstadoOrdenPago,
  LiquidacionTramiteDto,
  ListadoOrdenesRespuesta,
  MedioPagoDto,
  OrdenPagoResumen,
  PagoPublicoDto,
  RegistrarComprobantePublicoPayload,
  TarifaTramiteDto,
  ValidarPagoPayload,
} from "../types/tesoreria";

const BASE = "/api/v1/tesoreria";

export async function listarMediosPagoActivos(): Promise<MedioPagoDto[]> {
  const res = await apiClient.get<{ items: MedioPagoDto[] }>(`${BASE}/medios-pago/activos`);
  return res.data.items;
}

export async function obtenerLiquidacionTramite(
  tramiteVersionId: string,
): Promise<LiquidacionTramiteDto> {
  const res = await apiClient.get<LiquidacionTramiteDto>(
    `${BASE}/tramites/${encodeURIComponent(tramiteVersionId)}/liquidacion`,
  );
  return res.data;
}

export async function registrarComprobantePublico(
  cut: string,
  payload: RegistrarComprobantePublicoPayload,
): Promise<PagoPublicoDto> {
  const res = await apiClient.post<{ pago: PagoPublicoDto }>(
    `${BASE}/consulta/${encodeURIComponent(cut.trim().toUpperCase())}/comprobante`,
    payload,
  );
  return res.data.pago;
}

export async function listarMediosPagoAdmin(): Promise<MedioPagoDto[]> {
  const res = await apiClient.get<{ items: MedioPagoDto[] }>(`${BASE}/admin/medios-pago`);
  return res.data.items;
}

export async function actualizarMedioPagoAdmin(
  codigo: string,
  payload: ActualizarMedioPagoPayload,
): Promise<MedioPagoDto> {
  const res = await apiClient.put<MedioPagoDto>(
    `${BASE}/admin/medios-pago/${encodeURIComponent(codigo)}`,
    payload,
  );
  return res.data;
}

export async function listarTarifasAdmin(): Promise<TarifaTramiteDto[]> {
  const res = await apiClient.get<{ items: TarifaTramiteDto[] }>(`${BASE}/admin/tarifas`);
  return res.data.items;
}

export async function configurarTarifaAdmin(
  tramiteVersionId: string,
  payload: ConfigurarTarifaPayload,
): Promise<TarifaTramiteDto> {
  const res = await apiClient.put<TarifaTramiteDto>(
    `${BASE}/admin/tarifas/${encodeURIComponent(tramiteVersionId)}`,
    payload,
  );
  return res.data;
}

export async function obtenerConfiguracionFlujoAdmin(): Promise<ConfiguracionFlujoDto> {
  const res = await apiClient.get<ConfiguracionFlujoDto>(`${BASE}/admin/flujo`);
  return res.data;
}

export async function configurarAreaSubdireccionAdmin(
  areaId: string | null,
): Promise<ConfiguracionFlujoDto> {
  const res = await apiClient.put<ConfiguracionFlujoDto>(`${BASE}/admin/flujo/subdireccion`, {
    areaId,
  });
  return res.data;
}

export async function listarOrdenesPago(filtros: {
  estado?: EstadoOrdenPago | "";
  cut?: string;
  pagina?: number;
  limite?: number;
}): Promise<ListadoOrdenesRespuesta> {
  const params: Record<string, string | number> = {
    pagina: filtros.pagina ?? 1,
    limite: filtros.limite ?? 20,
  };
  if (filtros.estado) params.estado = filtros.estado;
  if (filtros.cut?.trim()) params.cut = filtros.cut.trim();
  const res = await apiClient.get<ListadoOrdenesRespuesta>(`${BASE}/ordenes`, { params });
  return res.data;
}

export async function validarOrdenPago(
  ordenPagoId: string,
  payload: ValidarPagoPayload,
): Promise<OrdenPagoResumen> {
  const res = await apiClient.post<OrdenPagoResumen>(
    `${BASE}/ordenes/${encodeURIComponent(ordenPagoId)}/validar`,
    payload,
  );
  return res.data;
}

export async function rechazarOrdenPago(
  ordenPagoId: string,
  motivo: string,
): Promise<OrdenPagoResumen> {
  const res = await apiClient.post<OrdenPagoResumen>(
    `${BASE}/ordenes/${encodeURIComponent(ordenPagoId)}/rechazar`,
    { motivo },
  );
  return res.data;
}

export async function anularOrdenPago(
  ordenPagoId: string,
  motivo: string,
): Promise<OrdenPagoResumen> {
  const res = await apiClient.post<OrdenPagoResumen>(
    `${BASE}/ordenes/${encodeURIComponent(ordenPagoId)}/anular`,
    { motivo },
  );
  return res.data;
}

export function etiquetaEstadoPago(estado: EstadoOrdenPago): string {
  switch (estado) {
    case "PENDIENTE_PAGO":
      return "Pendiente de pago";
    case "EN_VERIFICACION":
      return "En verificación";
    case "VALIDADO":
      return "Pago validado";
    case "EXONERADO":
      return "Exonerado (gratuito)";
    case "RECHAZADO":
      return "Comprobante rechazado";
    case "ANULADO":
      return "Anulado";
  }
}

export function mensajeErrorTesoreria(error: unknown): string {
  const e = error as {
    problemDetails?: { detail?: string; title?: string };
    message?: string;
  };
  return (
    e?.problemDetails?.detail ??
    e?.problemDetails?.title ??
    e?.message ??
    "No se pudo completar la operación en Tesorería."
  );
}
