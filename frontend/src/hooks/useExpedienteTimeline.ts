import { useQuery } from "@tanstack/react-query";

import { apiGetConAuthSilenciosa } from "../api/client";
import type { BitacoraEventoExpediente } from "../types/trazabilidadExpediente";

/**
 * Trae la bitácora inmutable (Timeline) de un expediente específico, ordenada
 * cronológicamente. Modo de solo lectura: no expone ninguna mutación.
 * La fuente es siempre la trazabilidad persistida; no hay bitácora local.
 */
export function useExpedienteTimeline(expedienteId: string | undefined) {
  return useQuery({
    queryKey: ["expedientes", expedienteId, "timeline"],
    queryFn: async (): Promise<BitacoraEventoExpediente[]> => {
      if (!expedienteId) return [];
      const { data } = await apiGetConAuthSilenciosa<BitacoraEventoExpediente[]>(
        `/api/v1/expedientes/${expedienteId}/trazabilidad`,
      );
      return Array.isArray(data) ? data : [];
    },
    enabled: Boolean(expedienteId),
    staleTime: 30_000,
    retry: false,
    select: (eventos) =>
      [...eventos].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      ),
  });
}
