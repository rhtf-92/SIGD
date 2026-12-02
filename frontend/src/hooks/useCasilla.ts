/**
 * Módulo: Hook personalizado useCasilla (ENT-M01-03)
 * Administra el estado de la Casilla Electrónica, filtros reactivos, paginación,
 * apertura de modal de detalle y mutaciones seguras de Acuse Legal.
 */

import { useCallback, useMemo, useState } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";

import { casillaService } from "../services/casillaService";
import { CASILLA_QUERY_KEYS } from "../config/casillaCache";
import { useAuthStore } from "../stores/authStore";
import { ApiHttpError } from "../types/api";
import type {
  EstadoNotificacion,
  FiltrosCasilla,
  Notificacion,
  TipoNotificacion,
} from "../types/casilla";

function reintentarConsulta(fallos: number, error: Error) {
  return fallos < 1 && error instanceof ApiHttpError && error.problemDetails.retryable;
}

const FILTROS_INICIALES: FiltrosCasilla = {
  tipo: "TODOS",
  estado: "TODOS",
  fechaInicio: "",
  fechaFin: "",
  busqueda: "",
  page: 1,
  limit: 5,
};

export function useCasilla() {
  const queryClient = useQueryClient();
  const usuarioId = useAuthStore((s) => s.isAuthenticated && s.accessToken ? s.usuario?.id : undefined);
  const version = useAuthStore((s) => s.versionSesion);
  const scope = CASILLA_QUERY_KEYS.sesion(usuarioId ?? "", version);
  const lecturaKey = [...scope, "lectura"];
  const acuseKey = [...scope, "acuse"];
  const sigueVigente = () => Boolean(usuarioId) && useAuthStore.getState().versionSesion === version;
  function exigirSesion() {
    if (!sigueVigente()) throw new Error("La sesión cambió.");
  }

  // Estado de filtros y paginación
  const [filtros, setFiltros] = useState<FiltrosCasilla>(FILTROS_INICIALES);

  // Estado del modal de detalle
  const [selectedNotificacion, setSelectedNotificacion] =
    useState<Notificacion | null>(null);

  // Query: Listado paginado de notificaciones
  const notificacionesQuery = useQuery({
    queryKey: [...scope, "list", filtros],
    enabled: Boolean(usuarioId),
    queryFn: ({ signal }) => casillaService.getNotificaciones(filtros, signal),
    retry: reintentarConsulta,
  });

  // Query: Estadísticas y contadores
  const statsQuery = useQuery({
    queryKey: [...scope, "stats"],
    enabled: Boolean(usuarioId),
    queryFn: ({ signal }) => casillaService.getEstadisticas(signal),
    retry: reintentarConsulta,
  });

  // Mutation: Marcar como leído
  const marcarLeidoMutation = useMutation({
    mutationKey: lecturaKey,
    mutationFn: (id: string) => {
      exigirSesion();
      return casillaService.marcarComoLeido(id);
    },
    onSuccess: (notificacionActualizada) => {
      if (!sigueVigente()) return;
      setSelectedNotificacion((prev) => {
        if (prev?.id !== notificacionActualizada.id) return prev;
        // Un PATCH iniciado antes del acuse puede traer una versión anterior.
        if (prev.acuse && !notificacionActualizada.acuse) {
          return { ...prev, fechaLecturaIso: notificacionActualizada.fechaLecturaIso };
        }
        return notificacionActualizada;
      });
      void queryClient.invalidateQueries({ queryKey: scope });
    },
  });

  // Mutation: Generar acuse digital legal
  const generarAcuseMutation = useMutation({
    mutationKey: acuseKey,
    mutationFn: (id: string) => {
      exigirSesion();
      return casillaService.generarAcuseLegal(id);
    },
    onSuccess: (resultado) => {
      if (!sigueVigente()) return;
      const actualizada = resultado.notificacionActualizada;
      setSelectedNotificacion((prev) => prev?.id === actualizada.id ? {
        ...actualizada,
        fechaLecturaIso: actualizada.fechaLecturaIso ?? prev.fechaLecturaIso,
      } : prev);
      void queryClient.invalidateQueries({ queryKey: scope });
    },
  });

  const seleccionId = selectedNotificacion?.id;
  const estadoLectura = useMutationState({
    filters: { mutationKey: lecturaKey },
    select: (m) => ({ id: m.state.variables, status: m.state.status, error: m.state.error }),
  }).filter((m) => m.id === seleccionId).at(-1);
  const estadoAcuse = useMutationState({
    filters: { mutationKey: acuseKey },
    select: (m) => ({ id: m.state.variables, status: m.state.status, error: m.state.error }),
  }).filter((m) => m.id === seleccionId).at(-1);

  function registrarLectura(id: string) {
    if (!sigueVigente() || queryClient.isMutating({
      mutationKey: lecturaKey, predicate: (m) => m.state.variables === id,
    })) return;
    marcarLeidoMutation.mutate(id);
  }

  function generarAcuse(id: string) {
    if (!sigueVigente() || queryClient.isMutating({
      mutationKey: acuseKey, predicate: (m) => m.state.variables === id,
    })) return;
    generarAcuseMutation.mutate(id);
  }

  // Handlers para actualizar filtros
  const handleSetTipo = useCallback((tipo: TipoNotificacion | "TODOS") => {
    setFiltros((prev) => ({ ...prev, tipo, page: 1 }));
  }, [setFiltros]);

  const handleSetEstado = useCallback((estado: EstadoNotificacion | "TODOS") => {
    setFiltros((prev) => ({ ...prev, estado, page: 1 }));
  }, [setFiltros]);

  const handleSetFechaInicio = useCallback((fechaInicio: string) => {
    setFiltros((prev) => ({ ...prev, fechaInicio, page: 1 }));
  }, [setFiltros]);

  const handleSetFechaFin = useCallback((fechaFin: string) => {
    setFiltros((prev) => ({ ...prev, fechaFin, page: 1 }));
  }, [setFiltros]);

  const handleSetBusqueda = useCallback((busqueda: string) => {
    setFiltros((prev) => ({ ...prev, busqueda, page: 1 }));
  }, [setFiltros]);

  const handleSetPage = useCallback((page: number) => {
    setFiltros((prev) => ({ ...prev, page }));
  }, [setFiltros]);

  const handleSetLimit = useCallback((limit: number) => {
    setFiltros((prev) => ({ ...prev, limit, page: 1 }));
  }, [setFiltros]);

  const handleResetFiltros = useCallback(() => {
    setFiltros(FILTROS_INICIALES);
  }, [setFiltros]);

  // Abrir modal de detalle
  function handleOpenDetalle(notificacion: Notificacion) {
    setSelectedNotificacion(notificacion);
    if (notificacion.estado === "NO_LEIDO") registrarLectura(notificacion.id);
  }

  // Cerrar modal de detalle
  const handleCloseDetalle = useCallback(() => {
    setSelectedNotificacion(null);
  }, [setSelectedNotificacion]);

  // Determinar si hay filtros activos diferentes a los valores iniciales
  const hasActiveFilters = useMemo(() => {
    return (
      filtros.tipo !== "TODOS" ||
      filtros.estado !== "TODOS" ||
      Boolean(filtros.fechaInicio) ||
      Boolean(filtros.fechaFin) ||
      Boolean(filtros.busqueda?.trim())
    );
  }, [filtros]);

  return {
    // Estado de filtros
    filtros,
    hasActiveFilters,
    setTipo: handleSetTipo,
    setEstado: handleSetEstado,
    setFechaInicio: handleSetFechaInicio,
    setFechaFin: handleSetFechaFin,
    setBusqueda: handleSetBusqueda,
    setPage: handleSetPage,
    setLimit: handleSetLimit,
    resetFiltros: handleResetFiltros,

    // Datos y estados asíncronos de la lista
    notificaciones: notificacionesQuery.data?.data ?? [],
    meta: notificacionesQuery.data?.meta ?? {
      currentPage: 1,
      totalPages: 1,
      totalItems: 0,
      itemsPerPage: 5,
      hasNextPage: false,
      hasPreviousPage: false,
    },
    isLoading: notificacionesQuery.isLoading,
    isFetching: notificacionesQuery.isFetching,
    isError: notificacionesQuery.isError,
    error: notificacionesQuery.error,
    refetch: notificacionesQuery.refetch,

    // Estadísticas
    stats: statsQuery.isError ? undefined : statsQuery.data,
    isLoadingStats: statsQuery.isLoading,
    isFetchingStats: statsQuery.isFetching,
    statsError: statsQuery.error,
    refetchStats: statsQuery.refetch,

    // Modal de Detalle
    selectedNotificacion,
    openDetalle: handleOpenDetalle,
    closeDetalle: handleCloseDetalle,

    // Mutación de Acuse Legal
    registrarLectura,
    isRegistrandoLectura: estadoLectura?.status === "pending",
    lecturaError: estadoLectura?.error,
    generarAcuse,
    isGenerandoAcuse: estadoAcuse?.status === "pending",
    generarAcuseError: estadoAcuse?.error,
  };
}
