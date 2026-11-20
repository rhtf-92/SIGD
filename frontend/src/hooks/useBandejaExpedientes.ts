import { useQuery } from "@tanstack/react-query";

import { apiGetConAuthSilenciosa } from "../api/client";
import type { EstadoFlujoExpediente, ExpedienteSGD } from "../types/expediente";

export interface FiltrosBandejaExpedientes {
  /** Pestaña activa. `undefined` trae todos los expedientes (usado para calcular contadores). */
  estado?: EstadoFlujoExpediente;
  /** Búsqueda libre por CUT, solicitante o asunto. */
  busqueda?: string;
}

/** Envelope real devuelto por GET /api/v1/expedientes/bandeja-operativa. */
export interface RespuestaBandejaOperativa {
  elementos: ExpedienteSGD[];
}

async function obtenerExpedientesApi(): Promise<ExpedienteSGD[]> {
  const { data } = await apiGetConAuthSilenciosa<RespuestaBandejaOperativa>(
    "/api/v1/expedientes/bandeja-operativa",
  );
  return Array.isArray(data?.elementos) ? data.elementos : [];
}

export function aplicarFiltros(
  expedientes: readonly ExpedienteSGD[] | undefined,
  filtros: FiltrosBandejaExpedientes,
): ExpedienteSGD[] {
  let resultado: ExpedienteSGD[] = Array.isArray(expedientes) ? [...expedientes] : [];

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
 * La fuente es siempre PostgreSQL; no existe degradación a fixtures.
 */
export function useExpedientesBase() {
  return useQuery({
    queryKey: ["expedientes", "base"],
    queryFn: obtenerExpedientesApi,
    staleTime: 30_000,
    retry: false,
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
