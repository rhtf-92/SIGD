import { useQuery } from "@tanstack/react-query";

import { apiGetConAuthSilenciosa } from "../api/client";
import { BITACORA_FIXTURE } from "../data/expedientesFixtures";
import { ApiHttpError } from "../types/api";
import type { BitacoraEventoExpediente } from "../types/trazabilidadExpediente";
import { esSesionLocalDemo } from "../utils/sesionDemo";

const RETARDO_MOCK_MS = 300;

const usarMocks = import.meta.env.VITE_ENABLE_MOCKS === "true";

async function obtenerTimelineMock(
  expedienteId: string,
): Promise<BitacoraEventoExpediente[]> {
  await new Promise((resolve) => setTimeout(resolve, RETARDO_MOCK_MS));
  return BITACORA_FIXTURE[expedienteId] ?? [];
}

async function obtenerTimelineApi(
  expedienteId: string,
): Promise<BitacoraEventoExpediente[]> {
  try {
    // Igual que la bandeja: un 401 aquí no debe cerrar la sesión global.
    const { data } = await apiGetConAuthSilenciosa<BitacoraEventoExpediente[]>(
      `/api/v1/expedientes/${expedienteId}/trazabilidad`,
    );
    return data;
  } catch (error) {
    const errorHttp = error instanceof ApiHttpError ? error.status : 0;
    if ((errorHttp === 401 || errorHttp === 403) && esSesionLocalDemo()) {
      return BITACORA_FIXTURE[expedienteId] ?? [];
    }
    throw error;
  }
}

/**
 * Trae la bitácora inmutable (Timeline) de un expediente específico, ordenada
 * cronológicamente. Modo de solo lectura: no expone ninguna mutación.
 */
export function useExpedienteTimeline(expedienteId: string | undefined) {
  // Una sesión demo no puede autenticar RutaDoc: evitar el 401 que provocaría
  // el logout automático del interceptor al abrir el detalle del expediente.
  const sinBackend = usarMocks || esSesionLocalDemo();

  return useQuery({
    queryKey: ["expedientes", expedienteId, "timeline"],
    queryFn: () =>
      expedienteId
        ? sinBackend
          ? obtenerTimelineMock(expedienteId)
          : obtenerTimelineApi(expedienteId)
        : Promise.resolve([]),
    enabled: Boolean(expedienteId),
    staleTime: 30_000,
    select: (eventos) =>
      [...eventos].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      ),
  });
}
