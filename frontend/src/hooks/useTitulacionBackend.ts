/**
 * useTitulacionBackend — F_ADRIANO / ENT-M04-01 / T-FE-DOC-01.
 * Consume la FSM académica del backend (GET/POST /api/v1/flujos/titulacion)
 * con TanStack Query v5 + mutaciones con invalidación quirúrgica.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import { env } from "../config/env";
import type { WorkflowAcademico } from "../types/workflowAcademico";

const USAR_MOCKS = env.enableMocks;

export type TransicionTitulacion =
  | "tomar_revision"
  | "aprobar_etapa"
  | "derivar_etapa"
  | "observar"
  | "subsanar"
  | "reanudar"
  | "firmar"
  | "anular"
  | "marcar_requisito";

interface TransicionPayload {
  transicion: TransicionTitulacion;
  observacion?: string;
  requisitoId?: number;
  cumplido?: boolean;
}

export interface CrearWorkflowPayload {
  cut?: string;
  codigoProcedimiento:
    | "PROC-ACA-01"
    | "PROC-ACA-02"
    | "PROC-ACA-03"
    | "PROC-ACA-05"
    | "PROC-ADM-04";
  nombreTramite: string;
  programa: string;
  solicitante: {
    numeroDocumento: string;
    nombres: string;
    apellidos: string;
    correoElectronico?: string;
  };
  slaDiasTotales?: number;
}

export interface ImportarWorkflowPayload {
  cut: string;
  codigoProcedimiento?: CrearWorkflowPayload["codigoProcedimiento"];
  programa?: string;
}

async function fetchTitulacion(tramiteId: number): Promise<WorkflowAcademico> {
  const { data } = await apiClient.get<WorkflowAcademico>(
    `/api/v1/flujos/titulacion/${encodeURIComponent(String(tramiteId))}`,
  );
  return data;
}

async function fetchListaTitulacion(): Promise<WorkflowAcademico[]> {
  const { data } = await apiClient.get<WorkflowAcademico[]>(
    "/api/v1/flujos/titulacion",
  );
  return data;
}

async function fetchTitulacionPorCut(cut: string): Promise<WorkflowAcademico> {
  const { data } = await apiClient.get<WorkflowAcademico>(
    `/api/v1/flujos/titulacion/por-cut/${encodeURIComponent(cut.trim())}`,
  );
  return data;
}

export function useTitulacionBackend(tramiteId: number | null) {
  const queryClient = useQueryClient();

  const detalle = useQuery({
    queryKey:
      tramiteId != null
        ? queryKeys.flujos.titulacion.detalle(tramiteId)
        : (["flujos", "titulacion", "detalle", "ninguno"] as const),
    queryFn: () => fetchTitulacion(tramiteId as number),
    enabled: !USAR_MOCKS && tramiteId != null,
    staleTime: 10_000,
    retry: 1,
  });

  const lista = useQuery({
    queryKey: queryKeys.flujos.titulacion.lista,
    queryFn: fetchListaTitulacion,
    enabled: !USAR_MOCKS,
    staleTime: 10_000,
    retry: 1,
  });

  const transicion = useMutation({
    mutationFn: async (payload: TransicionPayload) => {
      if (tramiteId == null) {
        throw new Error("No hay trámite seleccionado.");
      }
      const { data } = await apiClient.post<WorkflowAcademico>(
        `/api/v1/flujos/titulacion/${encodeURIComponent(String(tramiteId))}/transiciones`,
        payload,
      );
      return data;
    },
    onSuccess: (workflow) => {
      if (tramiteId == null) return;
      queryClient.setQueryData(
        queryKeys.flujos.titulacion.detalle(tramiteId),
        workflow,
      );
      queryClient.invalidateQueries({
        queryKey: queryKeys.flujos.titulacion.lista,
      });
    },
    onSettled: () => {
      if (tramiteId == null) return;
      queryClient.invalidateQueries({
        queryKey: queryKeys.flujos.titulacion.detalle(tramiteId),
      });
    },
  });

  const crear = useMutation({
    mutationFn: async (payload: CrearWorkflowPayload) => {
      const { data } = await apiClient.post<WorkflowAcademico>(
        "/api/v1/flujos/titulacion",
        payload,
      );
      return data;
    },
    onSuccess: (workflow) => {
      queryClient.setQueryData(
        queryKeys.flujos.titulacion.detalle(workflow.idTramite),
        workflow,
      );
      queryClient.setQueryData<WorkflowAcademico[]>(
        queryKeys.flujos.titulacion.lista,
        (actual = []) => [
          workflow,
          ...actual.filter((item) => item.idTramite !== workflow.idTramite),
        ],
      );
      queryClient.invalidateQueries({
        queryKey: queryKeys.flujos.titulacion.lista,
      });
    },
  });

  const importar = useMutation({
    mutationFn: async (payload: ImportarWorkflowPayload) => {
      const { data } = await apiClient.post<WorkflowAcademico>(
        "/api/v1/flujos/titulacion/importar",
        payload,
      );
      return data;
    },
    onSuccess: (workflow) => {
      queryClient.setQueryData(
        queryKeys.flujos.titulacion.detalle(workflow.idTramite),
        workflow,
      );
      queryClient.setQueryData<WorkflowAcademico[]>(
        queryKeys.flujos.titulacion.lista,
        (actual = []) => [
          workflow,
          ...actual.filter((item) => item.idTramite !== workflow.idTramite),
        ],
      );
      queryClient.invalidateQueries({
        queryKey: queryKeys.flujos.titulacion.lista,
      });
    },
  });

  return {
    /** `true` cuando el backend respondió el detalle y la FSM remota es la fuente de verdad. */
    conectado:
      !USAR_MOCKS && tramiteId != null && detalle.status === "success",
    /** `true` cuando el backend de titulación está disponible (lista accesible). */
    backendDisponible: !USAR_MOCKS && lista.status === "success",
    workflowRemoto: detalle.data ?? null,
    cargandoRemoto: detalle.isLoading,
    errorRemoto: detalle.error,
    enviarTransicion: transicion.mutate,
    enviandoTransicion: transicion.isPending,
    workflowsRemotos: lista.data ?? [],
    cargandoLista: lista.isLoading,
    errorLista: lista.error,
    buscarWorkflowPorCut: fetchTitulacionPorCut,
    crearExpediente: crear.mutateAsync,
    creandoExpediente: crear.isPending,
    importarExpediente: importar.mutateAsync,
    importandoExpediente: importar.isPending,
  };
}