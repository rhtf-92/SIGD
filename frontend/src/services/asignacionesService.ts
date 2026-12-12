import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { useAuthStore } from "../stores/authStore";

export type EstadoAsignacionTemporal = "PROGRAMADA" | "VIGENTE" | "FINALIZADA";
export type EstadoRegistroEfectivo = "PROGRAMADA" | "VIGENTE" | "FINALIZADA" | "REVOCADA";
export type TipoEncargaturaUnidad =
  | "VACACIONES"
  | "LICENCIA"
  | "AUSENCIA_TEMPORAL"
  | "VACANCIA"
  | "SUSTITUCION_TEMPORAL";

export const ETIQUETAS_TIPO_ENCARGATURA: Record<TipoEncargaturaUnidad, string> = {
  VACACIONES: "Vacaciones",
  LICENCIA: "Licencia",
  AUSENCIA_TEMPORAL: "Ausencia temporal",
  VACANCIA: "Vacancia",
  SUSTITUCION_TEMPORAL: "Sustitución temporal",
};

export interface CatalogosOperativosAsignacion {
  personas: Array<{
    id: string;
    nombreCompleto: string;
    username: string;
    correo: string;
    dni: string;
  }>;
  supervisoresHabilitados?: Array<{
    id: string;
    nombreCompleto: string;
    username: string;
    correo: string;
    dni: string;
  }>;
  areas: Array<{ id: string; codigo: string; nombre: string }>;
  cargos: Array<{ id: string; codigo: string; nombre: string }>;
}

export interface AsignacionInstitucionalItem {
  idAsignacion: string;
  institucionId: string;
  idUsuario: string;
  nombreCompleto: string;
  username: string;
  dni: string;
  correo: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  areaVigente: boolean;
  cargoId: string;
  cargoCodigo: string;
  cargoNombre: string;
  cargoVigente: boolean;
  vigenteDesde: string;
  vigenteHasta: string | null;
  documentoSustento: string | null;
  observaciones: string | null;
  motivoFinalizacion: string | null;
  finalizadoEn: string | null;
  estadoTemporal: EstadoAsignacionTemporal;
  esVigente: boolean;
  esResponsableFormalVigente: boolean;
}

export interface ResponsableUnidadFormalItem {
  responsableId: string;
  institucionId: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  idAsignacion: string;
  idUsuario: string;
  nombreCompleto: string;
  username: string;
  cargoId: string;
  cargoNombre: string;
  tipoResponsabilidad: "TITULAR";
  documentoSustento: string;
  observaciones: string | null;
  vigenteDesde: string;
  vigenteHasta: string | null;
  revocadoEn: string | null;
  motivoRevocacion: string | null;
  registradoPor: string;
  registradoPorNombre: string;
  estadoEfectivo: EstadoRegistroEfectivo;
  esEfectivo: boolean;
}

export interface EncargaturaUnidadItem {
  encargaturaUnidadId: string;
  institucionId: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  responsableTitularId: string | null;
  titularNombre: string | null;
  idUsuarioEncargado: string;
  encargadoNombre: string;
  encargadoUsername: string;
  idAsignacionEncargado: string | null;
  cargoId: string;
  cargoCodigo: string;
  cargoNombre: string;
  tipoEncargatura: TipoEncargaturaUnidad;
  motivoEncargatura: string;
  documentoSustento: string;
  autoridadAutorizaId: string;
  autoridadNombre: string;
  registradoPor: string;
  registradoPorNombre: string;
  fechaInicio: string;
  fechaFin: string;
  revocadoEn: string | null;
  motivoFinalizacion: string | null;
  estadoRegistro: EstadoRegistroEfectivo;
  estadoEfectivo: EstadoRegistroEfectivo;
  esEfectiva: boolean;
}

export const asignacionesOrgKeys = {
  todos: ["admin", "organicore-asignaciones"] as const,
  catalogos: (cuenta: string | null) => ["admin", "organicore-asignaciones", "catalogos", cuenta] as const,
  asignaciones: (cuenta: string | null, filtros?: { areaId?: string; usuarioId?: string; estado?: string }) =>
    ["admin", "organicore-asignaciones", "lista", cuenta, filtros ?? {}] as const,
  responsables: (cuenta: string | null, areaId?: string) =>
    ["admin", "organicore-asignaciones", "responsables", cuenta, areaId ?? "TODAS"] as const,
  encargaturas: (cuenta: string | null, areaId?: string) =>
    ["admin", "organicore-asignaciones", "encargaturas", cuenta, areaId ?? "TODAS"] as const,
};

export function useCatalogosOperativosQuery(enabled = true) {
  const cuenta = useAuthStore((s) => s.usuario?.id ?? null);
  return useQuery({
    queryKey: asignacionesOrgKeys.catalogos(cuenta),
    queryFn: async () => {
      const res = await apiClient.get<{ data: CatalogosOperativosAsignacion }>("/api/v1/admin/asignaciones/catalogos");
      return res.data.data;
    },
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

export function useAsignacionesQuery(
  filtros: { areaId?: string; usuarioId?: string; estado?: "TODAS" | "VIGENTES" | "PROGRAMADAS" | "FINALIZADAS" } = {},
  enabled = true
) {
  const cuenta = useAuthStore((s) => s.usuario?.id ?? null);
  return useQuery({
    queryKey: asignacionesOrgKeys.asignaciones(cuenta, filtros),
    queryFn: async () => {
      const res = await apiClient.get<{ data: AsignacionInstitucionalItem[] }>("/api/v1/admin/asignaciones", {
        params: {
          areaId: filtros.areaId || undefined,
          usuarioId: filtros.usuarioId || undefined,
          estado: filtros.estado || "TODAS",
        },
      });
      return res.data.data;
    },
    enabled,
    refetchOnWindowFocus: false,
  });
}

export function useCrearAsignacionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      usuarioId: string;
      areaId: string;
      cargoId: string;
      vigenteDesde?: string;
      vigenteHasta?: string | null;
      documentoSustento?: string | null;
      observaciones?: string | null;
    }) => {
      const res = await apiClient.post<{ data: AsignacionInstitucionalItem }>("/api/v1/admin/asignaciones", payload);
      return res.data.data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: asignacionesOrgKeys.todos });
      void queryClient.invalidateQueries({ queryKey: ["admin", "usuarios"] });
    },
  });
}

export function useFinalizarAsignacionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { idAsignacion: string; fechaFin?: string; motivoFinalizacion: string }) => {
      const res = await apiClient.patch<{ data: AsignacionInstitucionalItem }>(
        `/api/v1/admin/asignaciones/${payload.idAsignacion}/finalizar`,
        { fechaFin: payload.fechaFin, motivoFinalizacion: payload.motivoFinalizacion }
      );
      return res.data.data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: asignacionesOrgKeys.todos });
      void queryClient.invalidateQueries({ queryKey: ["admin", "usuarios"] });
    },
  });
}

export function useResponsablesUnidadQuery(areaId?: string, enabled = true) {
  const cuenta = useAuthStore((s) => s.usuario?.id ?? null);
  return useQuery({
    queryKey: asignacionesOrgKeys.responsables(cuenta, areaId),
    queryFn: async () => {
      const res = await apiClient.get<{ data: ResponsableUnidadFormalItem[] }>("/api/v1/admin/responsables-unidad", {
        params: { areaId: areaId || undefined, incluirHistorial: true },
      });
      return res.data.data;
    },
    enabled,
    refetchOnWindowFocus: false,
  });
}

export function useDesignarResponsableMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      areaId: string;
      idAsignacion: string;
      tipoResponsabilidad?: "TITULAR";
      documentoSustento: string;
      vigenteDesde?: string;
      vigenteHasta?: string | null;
      observaciones?: string | null;
    }) => {
      const res = await apiClient.post<{ data: ResponsableUnidadFormalItem }>("/api/v1/admin/responsables-unidad", payload);
      return res.data.data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: asignacionesOrgKeys.todos });
    },
  });
}

export function useCerrarResponsableMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      responsableId: string;
      accion: "FINALIZAR" | "REVOCAR";
      motivo: string;
      fechaFin?: string;
    }) => {
      const res = await apiClient.patch<{ data: ResponsableUnidadFormalItem }>(
        `/api/v1/admin/responsables-unidad/${payload.responsableId}/cerrar`,
        { accion: payload.accion, motivo: payload.motivo, fechaFin: payload.fechaFin }
      );
      return res.data.data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: asignacionesOrgKeys.todos });
    },
  });
}

export function useEncargaturasUnidadQuery(areaId?: string, enabled = true) {
  const cuenta = useAuthStore((s) => s.usuario?.id ?? null);
  return useQuery({
    queryKey: asignacionesOrgKeys.encargaturas(cuenta, areaId),
    queryFn: async () => {
      const res = await apiClient.get<{ data: EncargaturaUnidadItem[] }>("/api/v1/admin/encargaturas-unidad", {
        params: { areaId: areaId || undefined, incluirHistorial: true },
      });
      return res.data.data;
    },
    enabled,
    refetchOnWindowFocus: false,
  });
}

export function useCrearEncargaturaMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      areaId: string;
      idUsuarioEncargado: string;
      cargoId: string;
      idAsignacionEncargado?: string | null;
      responsableTitularId?: string | null;
      tipoEncargatura: TipoEncargaturaUnidad;
      motivoEncargatura: string;
      documentoSustento: string;
      autoridadAutorizaId: string;
      fechaInicio: string;
      fechaFin: string;
    }) => {
      const res = await apiClient.post<{ data: EncargaturaUnidadItem }>("/api/v1/admin/encargaturas-unidad", payload);
      return res.data.data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: asignacionesOrgKeys.todos });
    },
  });
}

export function useCerrarEncargaturaMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      encargaturaUnidadId: string;
      accion: "FINALIZAR" | "REVOCAR";
      motivo: string;
      fechaFin?: string;
    }) => {
      const res = await apiClient.patch<{ data: EncargaturaUnidadItem }>(
        `/api/v1/admin/encargaturas-unidad/${payload.encargaturaUnidadId}/cerrar`,
        { accion: payload.accion, motivo: payload.motivo, fechaFin: payload.fechaFin }
      );
      return res.data.data;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: asignacionesOrgKeys.todos });
    },
  });
}
