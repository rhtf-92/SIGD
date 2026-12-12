import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import type { ActuacionRutaDoc, ResumenTrazabilidadExpediente } from "../types/trazabilidadExpediente";

export interface RespuestaTrazabilidadCompleta {
  expedienteId: string;
  resumen?: ResumenTrazabilidadExpediente | null;
  actuaciones: ActuacionRutaDoc[];
}

export function useExpedienteTrazabilidadCompleta(expedienteId: string | undefined) {
  return useQuery({
    queryKey: ["expedientes", expedienteId, "timeline"],
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<RespuestaTrazabilidadCompleta>(
        `/api/v1/expedientes/${encodeURIComponent(expedienteId!)}/trazabilidad`,
        { signal },
      );
      return data;
    },
    enabled: Boolean(expedienteId),
    staleTime: 0,
    retry: false,
  });
}

export function useExpedienteTimeline(expedienteId: string | undefined) {
  const query = useExpedienteTrazabilidadCompleta(expedienteId);
  return {
    ...query,
    data: query.data?.actuaciones,
    resumen: query.data?.resumen ?? null,
  };
}
