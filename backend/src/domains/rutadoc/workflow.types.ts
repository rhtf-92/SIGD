/**
-- =============================================================================
-- Tipos de Dominio: Workflow Configurable y Versionado (Fase 5G)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- =============================================================================
*/

export type TipoProvenienciaWorkflow =
  | 'OFICIAL_SUIZA'
  | 'DISEÑO_SIGD'
  | 'NORMATIVA_MINEDU'
  | 'NO_DETERMINADO';

export type EstadoHomologacionWorkflow =
  | 'PENDIENTE_HOMOLOGACION'
  | 'HOMOLOGADO'
  | 'HISTORICO'
  | 'ANULADO';

export type EstadoInstanciaWorkflow =
  | 'EN_CURSO'
  | 'COMPLETADO'
  | 'CANCELADO';

export type RolUnidadWorkflow =
  | 'RECEPTORA'
  | 'FINANCIERA'
  | 'RESPONSABLE'
  | 'RESOLUTIVA';

export interface PasoWorkflow {
  orden: number;
  nombre: string;
  rolUnidad?: RolUnidadWorkflow | null;
  areaId?: string | null;
  areaCodigo?: string | null;
  perfilRequerido?: string | null;
  accionRequerida: string;
  permiteObservacion?: boolean;
  esResolutivo?: boolean;
  esFinal?: boolean;
}

export interface ContextoUnidadesTupaWorkflow {
  unidadReceptoraId?: string | null;
  unidadReceptoraCodigo?: string | null;
  unidadFinancieraId?: string | null;
  unidadFinancieraCodigo?: string | null;
  unidadResponsableId?: string | null;
  unidadResponsableCodigo?: string | null;
  unidadResolutivaId?: string | null;
  unidadResolutivaCodigo?: string | null;
  perfilResponsableCodigo?: string | null;
}

function resolverPerfilPasoWorkflow(
  paso: PasoWorkflow,
  rolUnidad: RolUnidadWorkflow,
  areaCodigo: string | null | undefined,
  contexto: ContextoUnidadesTupaWorkflow,
): string | null {
  const codNorm = areaCodigo?.trim().toUpperCase() ?? null;

  if (rolUnidad === 'RESPONSABLE') {
    if (codNorm === 'TES') return 'GESTOR_TESORERIA';
    if (codNorm === 'SEC_ACAD') return 'GESTOR_ADMINISTRATIVO';
    if (codNorm === 'CI' || codNorm === 'SDA') {
      return contexto.perfilResponsableCodigo ?? 'GESTOR_AREA_ACADEMICA';
    }
    return contexto.perfilResponsableCodigo ?? paso.perfilRequerido ?? null;
  }

  if (rolUnidad === 'RESOLUTIVA') {
    if (paso.esFinal || paso.accionRequerida === 'ARCHIVO') {
      if (codNorm === 'SDA') return 'SUBDIRECTOR_ACADEMICO';
      return paso.perfilRequerido ?? 'GESTOR_ADMINISTRATIVO';
    }
    if (codNorm === 'SDA') return 'SUBDIRECTOR_ACADEMICO';
    if (codNorm === 'DIR') return 'APROBADOR_DIRECCION';
    return paso.perfilRequerido ?? null;
  }

  return paso.perfilRequerido ?? null;
}

/**
 * Resuelve dinámicamente las áreas y perfiles por paso cuando la definición
 * del workflow utiliza roles de unidad (`rolUnidad`: RECEPTORA, FINANCIERA,
 * RESPONSABLE, RESOLUTIVA), preservando intactas las versiones históricas V1.0
 * que carecen de parametrización.
 */
export function resolverPasosWorkflowPorTupa(
  pasosBase: readonly PasoWorkflow[],
  contexto?: ContextoUnidadesTupaWorkflow | null,
): PasoWorkflow[] {
  const ordenados = [...pasosBase].sort((a, b) => Number(a.orden) - Number(b.orden));
  if (!contexto) {
    return ordenados.map((p) => ({ ...p }));
  }

  const usaParametrizacion = ordenados.some((p) => Boolean(p.rolUnidad));
  if (!usaParametrizacion) {
    return ordenados.map((p) => ({ ...p }));
  }

  return ordenados.map((paso) => {
    const rol = paso.rolUnidad;
    if (!rol) {
      return { ...paso };
    }

    let areaId = paso.areaId ?? null;
    let areaCodigo = paso.areaCodigo ?? null;

    if (rol === 'RECEPTORA') {
      areaId = contexto.unidadReceptoraId ?? areaId;
      areaCodigo = contexto.unidadReceptoraCodigo ?? areaCodigo;
    } else if (rol === 'FINANCIERA') {
      areaId = contexto.unidadFinancieraId ?? areaId;
      areaCodigo = contexto.unidadFinancieraCodigo ?? areaCodigo;
    } else if (rol === 'RESPONSABLE') {
      areaId = contexto.unidadResponsableId ?? areaId;
      areaCodigo = contexto.unidadResponsableCodigo ?? areaCodigo;
    } else if (rol === 'RESOLUTIVA') {
      areaId = contexto.unidadResolutivaId ?? areaId;
      areaCodigo = contexto.unidadResolutivaCodigo ?? areaCodigo;
    }

    return {
      ...paso,
      areaId,
      areaCodigo,
      perfilRequerido: resolverPerfilPasoWorkflow(paso, rol, areaCodigo, contexto),
    };
  });
}

export interface DtoWorkflowDefinicion {
  idWorkflow: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  activo: boolean;
  proveniencia: TipoProvenienciaWorkflow;
  fuenteOriginal: string;
  estadoHomologacion: EstadoHomologacionWorkflow;
  creadoEn: string;
}

export interface DtoWorkflowVersion {
  idVersion: string;
  idWorkflow: string;
  version: string;
  codigoCompleto: string;
  descripcion: string | null;
  activo: boolean;
  proveniencia: TipoProvenienciaWorkflow;
  fuenteOriginal: string;
  estadoHomologacion: EstadoHomologacionWorkflow;
  pasos: PasoWorkflow[];
  creadoEn: string;
}

export interface RegistroHistorialPaso {
  paso: number;
  completadoEn: string;
  usuarioId: string;
  areaId: string;
  evento: string;
  detalle?: string;
}

export interface DtoWorkflowInstancia {
  idInstancia: string;
  expedienteId: string;
  idVersionWorkflow: string;
  codigoVersion?: string;
  pasoActual: number;
  totalPasos: number;
  estadoInstancia: EstadoInstanciaWorkflow;
  historialPasos: RegistroHistorialPaso[];
  pasosSnapshot?: PasoWorkflow[] | null;
  iniciadoEn: string;
  finalizadoEn: string | null;
}

export interface CrearWorkflowDefinicionInput {
  codigo: string;
  nombre: string;
  descripcion?: string | null;
  proveniencia?: TipoProvenienciaWorkflow;
  fuenteOriginal?: string;
  estadoHomologacion?: EstadoHomologacionWorkflow;
}

export interface CrearWorkflowVersionInput {
  idWorkflow: string;
  version: string;
  codigoCompleto: string;
  descripcion?: string | null;
  activo?: boolean;
  proveniencia?: TipoProvenienciaWorkflow;
  fuenteOriginal?: string;
  estadoHomologacion?: EstadoHomologacionWorkflow;
  pasos: PasoWorkflow[];
}
