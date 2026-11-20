import { useQuery } from "@tanstack/react-query";

import { apiGetConAuthSilenciosa } from "../api/client";
import { EXPEDIENTES_FIXTURE } from "../data/expedientesFixtures";
import { ApiHttpError } from "../types/api";
import type { EstadoFlujoExpediente, ExpedienteSGD } from "../types/expediente";
import { esSesionLocalDemo } from "../utils/sesionDemo";

/** Retardo de red simulado en modo mock, conforme al estándar de la arquitectura (300 ms). */
const RETARDO_MOCK_MS = 300;

const usarMocks = import.meta.env.VITE_ENABLE_MOCKS === "true";

export interface FiltrosBandejaExpedientes {
  /** Pestaña activa. `undefined` trae todos los expedientes (usado para calcular contadores). */
  estado?: EstadoFlujoExpediente;
  /** Búsqueda libre por CUT, solicitante o asunto. */
  busqueda?: string;
}

async function obtenerExpedientesMock(): Promise<ExpedienteSGD[]> {
  await new Promise((resolve) => setTimeout(resolve, RETARDO_MOCK_MS));
  return EXPEDIENTES_FIXTURE;
}

async function obtenerExpedientesApi(): Promise<ExpedienteSGD[]> {
  try {
    // Petición "silenciosa": si el backend responde 401, el interceptor global
    // NO ejecuta logout(). El degrade a fixtures se decide aquí abajo, sin
    // borrar sigd_token/sigd_rol ni redirigir al login.
    const { data } = await apiGetConAuthSilenciosa<ExpedienteSGD[]>(
      "/api/v1/expedientes",
    );
    return data;
  } catch (error) {
    // GET /api/v1/expedientes exige un actor autenticado (RutaDoc). Si la sesión es
    // local/demo no hay JWT real, el backend responde 401 y la bandeja se degrada a
    // los fixtures locales para seguir siendo operativa sin perder el rol de sesión.
    const errorHttp = error instanceof ApiHttpError ? error.status : 0;
    if ((errorHttp === 401 || errorHttp === 403) && esSesionLocalDemo()) {
      return EXPEDIENTES_FIXTURE;
    }
    throw error;
  }
}

function aplicarFiltros(
  expedientes: ExpedienteSGD[],
  filtros: FiltrosBandejaExpedientes,
): ExpedienteSGD[] {
  let resultado = expedientes;

  if (filtros.estado) {
    resultado = resultado.filter((exp) => exp.estadoFlujo === filtros.estado);
  }

  if (filtros.busqueda && filtros.busqueda.trim().length > 0) {
    const termino = filtros.busqueda.trim().toLowerCase();
    resultado = resultado.filter(
      (exp) =>
        exp.codigoExpediente.toLowerCase().includes(termino) ||
        exp.asunto.toLowerCase().includes(termino) ||
        exp.solicitante.nombreOrazonSocial.toLowerCase().includes(termino),
    );
  }

  return resultado;
}

/**
 * Trae la lista completa de expedientes (sin filtrar) para poder calcular los
 * contadores de las 6 pestañas de la Bandeja Operativa en un único fetch.
 */
export function useExpedientesBase() {
  // Una sesión demo (token `demo-jwt-...`, creada cuando el backend no está
  // disponible) no puede autenticar RutaDoc. Evitamos el viaje de ida y vuelta
  // al backend para que un 401 nunca ponga en riesgo la sesión local.
  const sinBackend = usarMocks || esSesionLocalDemo();
  return useQuery({
    queryKey: ["expedientes", "base"],
    queryFn: sinBackend ? obtenerExpedientesMock : obtenerExpedientesApi,
    staleTime: 30_000,
  });
}

/**
 * Hook principal de la Bandeja Operativa (ENT-M03-01).
 * Aplica los filtros de pestaña y búsqueda sobre los datos ya cacheados por TanStack Query.
 */
export function useBandejaExpedientes(filtros: FiltrosBandejaExpedientes) {
  const { data, ...resto } = useExpedientesBase();

  const expedientesFiltrados = data ? aplicarFiltros(data, filtros) : undefined;

  return { data: expedientesFiltrados, ...resto };
}
