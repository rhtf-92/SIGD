import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { motorDocumentalKeys } from "./motorDocumental.service";

export type EstadoObservacionInterna =
  | "PENDIENTE_ATENCION"
  | "RESPONDIDA_PENDIENTE_VERIFICACION"
  | "VERIFICADA_CONFORME"
  | "RECHAZADA_INSUFICIENTE";

export interface RespuestaObservacionInternaDto {
  respuestaId: string;
  observacionInternaId: string;
  numeroSecuencia: number;
  tipoActuacion: "RESPUESTA_INTERNA" | "VERIFICACION_CONFORME" | "VERIFICACION_RECHAZADA";
  areaActorId: string;
  areaActorCodigo: string | null;
  areaActorNombre: string | null;
  usuarioActorId: string;
  actorNombre: string | null;
  detalle: string;
  documentoRespuestaId: string | null;
  documentoRespuestaTipo: string | null;
  documentoRespuestaNumero: string | null;
  documentoRespuestaEstado: string | null;
  documentoRespuestaVersion: number | null;
  documentoRespuestaSha256: string | null;
  anexos: Array<{ tipo: string; referencia: string; descripcion?: string }>;
  creadoEn: string;
}

export interface ObservacionInternaDto {
  observacionInternaId: string;
  expedienteId: string;
  numeroObservacion: number;
  estado: EstadoObservacionInterna;
  areaEmisoraId: string;
  areaEmisoraCodigo: string | null;
  areaEmisoraNombre: string | null;
  areaDestinoId: string;
  areaDestinoCodigo: string | null;
  areaDestinoNombre: string | null;
  usuarioEmisorId: string;
  emisorNombre: string | null;
  estadoExpedienteAlObservar: string;
  motivo: string;
  documentosFaltantes: string[];
  anexosReferencias: Array<{ tipo: string; referencia: string; descripcion?: string }>;
  documentoSustentoId: string | null;
  documentoSustentoTipo: string | null;
  documentoSustentoNumero: string | null;
  documentoSustentoEstado: string | null;
  documentoSustentoVersion: number | null;
  documentoSustentoSha256: string | null;
  movimientoOrigenId: string | null;
  esConDevolucion: boolean;
  movimientoDevolucionId: string | null;
  movimientoDevolucionFechaHora: string | null;
  fechaLimite: string | null;
  creadoEn: string;
  actualizadoEn: string;
  respuestas: RespuestaObservacionInternaDto[];
}

export interface RutaDevolucionPermitidaDto {
  areaId: string;
  codigo: string | null;
  nombre: string;
  esRemitenteInmediato: boolean;
  enrutable: boolean;
  permitida: boolean;
  motivo: string;
}

export interface NotificacionInternaRutaDocDto {
  id: string;
  asunto: string;
  tipoActo: string;
  cut: string | null;
  estado: string;
  fechaDeposito: string;
  fechaLectura: string | null;
  cuerpo: Record<string, unknown>;
}

export interface PanelObservacionesInternasDto {
  ok: boolean;
  observaciones: ObservacionInternaDto[];
  total: number;
  rutasDevolucion: {
    areaRemitenteInmediataId: string | null;
    movimientoIngresoId: string | null;
    rutas: RutaDevolucionPermitidaDto[];
  };
  notificacionesInternas: NotificacionInternaRutaDocDto[];
}

export const observacionesInternasKeys = {
  panel: (expedienteId?: string) => ["rutadoc", expedienteId, "observaciones-internas"] as const,
};

export const observacionesInternasService = {
  async listarPanel(expedienteId: string): Promise<PanelObservacionesInternasDto> {
    const { data } = await apiClient.get<PanelObservacionesInternasDto>(
      `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/observaciones-internas`,
    );
    return data;
  },

  async registrarObservacionInterna(
    expedienteId: string,
    payload: {
      area_destino_id: string;
      motivo: string;
      documentos_faltantes?: string[];
      documento_interno_id?: string | null;
      version_documental_esperada?: number | null;
      sha256_documento_esperado?: string | null;
      clave_idempotencia?: string;
    },
  ) {
    const { data } = await apiClient.post(
      `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/observaciones-internas`,
      payload,
    );
    return data;
  },

  async devolverExpediente(
    expedienteId: string,
    payload: {
      area_destino_id: string;
      motivo: string;
      observacion_interna_id?: string | null;
      documentos_faltantes?: string[];
      documento_interno_id?: string | null;
      version_documental_esperada?: number | null;
      sha256_documento_esperado?: string | null;
      clave_idempotencia?: string;
    },
  ) {
    const { data } = await apiClient.post(
      `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/devolver`,
      payload,
    );
    return data;
  },

  async responderObservacion(
    expedienteId: string,
    observacionId: string,
    payload: {
      detalle: string;
      documento_respuesta_id?: string | null;
      version_documental_esperada?: number | null;
      sha256_documento_esperado?: string | null;
      clave_idempotencia?: string;
    },
  ) {
    const { data } = await apiClient.post(
      `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/observaciones-internas/${encodeURIComponent(observacionId)}/responder`,
      payload,
    );
    return data;
  },

  async verificarObservacion(
    expedienteId: string,
    observacionId: string,
    payload: {
      resultado: "CONFORME" | "RECHAZAR";
      detalle: string;
      clave_idempotencia?: string;
    },
  ) {
    const { data } = await apiClient.post(
      `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/observaciones-internas/${encodeURIComponent(observacionId)}/verificar`,
      payload,
    );
    return data;
  },

  async marcarNotificacionLeida(expedienteId: string, notifId: string) {
    const { data } = await apiClient.patch(
      `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/notificaciones-internas/${encodeURIComponent(notifId)}/leida`,
    );
    return data;
  },
};

function invalidarConsultasExpediente(queryClient: ReturnType<typeof useQueryClient>, expedienteId: string) {
  void queryClient.invalidateQueries({ queryKey: ["rutadoc", expedienteId] });
  void queryClient.invalidateQueries({ queryKey: ["rutadoc", "bandeja"] });
  void queryClient.invalidateQueries({ queryKey: motorDocumentalKeys.contextoExp(expedienteId) });
}

export function useObservacionesInternasExpediente(expedienteId?: string, enabled = true) {
  return useQuery({
    queryKey: observacionesInternasKeys.panel(expedienteId),
    queryFn: () => observacionesInternasService.listarPanel(expedienteId!),
    enabled: Boolean(expedienteId) && enabled,
    staleTime: 10_000,
    retry: false,
  });
}

export function useRegistrarObservacionInterna(expedienteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Parameters<typeof observacionesInternasService.registrarObservacionInterna>[1]) =>
      observacionesInternasService.registrarObservacionInterna(expedienteId, payload),
    onSuccess: () => invalidarConsultasExpediente(queryClient, expedienteId),
  });
}

export function useDevolverExpedienteControlado(expedienteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Parameters<typeof observacionesInternasService.devolverExpediente>[1]) =>
      observacionesInternasService.devolverExpediente(expedienteId, payload),
    onSuccess: () => invalidarConsultasExpediente(queryClient, expedienteId),
  });
}

export function useResponderObservacionInterna(expedienteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      observacionId,
      payload,
    }: {
      observacionId: string;
      payload: Parameters<typeof observacionesInternasService.responderObservacion>[2];
    }) => observacionesInternasService.responderObservacion(expedienteId, observacionId, payload),
    onSuccess: () => invalidarConsultasExpediente(queryClient, expedienteId),
  });
}

export function useVerificarObservacionInterna(expedienteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      observacionId,
      payload,
    }: {
      observacionId: string;
      payload: Parameters<typeof observacionesInternasService.verificarObservacion>[2];
    }) => observacionesInternasService.verificarObservacion(expedienteId, observacionId, payload),
    onSuccess: () => invalidarConsultasExpediente(queryClient, expedienteId),
  });
}

export function useMarcarNotificacionInternaLeida(expedienteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notifId: string) =>
      observacionesInternasService.marcarNotificacionLeida(expedienteId, notifId),
    onSuccess: () => invalidarConsultasExpediente(queryClient, expedienteId),
  });
}
