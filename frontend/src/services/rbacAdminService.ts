import { apiClient } from "../api/client";

export type CategoriaPermisoUi =
  | "Expedientes"
  | "Documentos"
  | "Firma"
  | "Tesorería"
  | "Auditoría"
  | "Administración"
  | "Portal ciudadano";

export type ScopeOperativo =
  | "PROPIO"
  | "EXPEDIENTE_ASIGNADO"
  | "AREA"
  | "SUBARBOL"
  | "INSTITUCIONAL"
  | "GLOBAL_TECNICO";

export interface PermisoCatalogoItem {
  permisoId: string;
  codigo: string;
  nombre: string;
  ambito: string;
  categoriaBd: string;
  categoriaUi: CategoriaPermisoUi;
  estadoCatalogo: "ACTIVO" | "COMPATIBILIDAD" | "RETIRADO";
  codigoReemplazo: string | null;
  esPrivilegioCritico: boolean;
  restringidoEnArbol: boolean;
  esHeredadoCompatibilidad: boolean;
  motivoRestriccion: string | null;
  descripcion: string | null;
}

export interface PerfilOperativoItem {
  perfilId: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
  categoriaFuncional: string;
  soloLectura: boolean;
  esAdministracionTecnica: boolean;
  esSistema: boolean;
  creadoEn: string;
  permisos: string[];
  usuariosActivosCount: number;
}

export interface UsuarioAsociadoPerfilItem {
  idAsignacionPerfil: string;
  idUsuario: string;
  usuario: string;
  nombreCompleto: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  scope: ScopeOperativo;
  estado: "ACTIVO" | "FINALIZADO" | "REVOCADO" | "ANULADO";
  vigenteDesde: string;
  vigenteHasta: string | null;
}

export interface UnidadOrganicaDetalleItem {
  areaId: string;
  codigo: string;
  nombre: string;
  tipoUnidad: string;
  areaPadreId: string | null;
  areaPadreCodigo: string | null;
  areaPadreNombre: string | null;
  path: string;
  nivel: number;
  vigente: boolean;
  cargosJefatura: Array<{
    cargoCodigo: string;
    cargoNombre: string;
    titularNombre: string;
    idUsuario: string | null;
  }>;
  personalAsignado: Array<{
    idAsignacion: string;
    idUsuario: string | null;
    nombreCompleto: string;
    cargoCodigo: string;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  perfilesVigentes: Array<{
    idAsignacionPerfil: string;
    idUsuario: string;
    usuarioNombre: string;
    perfilCodigo: string;
    perfilNombre: string;
    scope: ScopeOperativo;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  encargaturasActivas: Array<{
    idResponsabilidad: string;
    tipoResponsabilidad: string;
    encargadoNombre: string;
    titularNombre: string | null;
    cargoNombre: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    numeroDocumentoSustento: string | null;
  }>;
  competenciasDocumentales: {
    siglaDocumental: string | null;
    siglaAprobadaOficial: boolean;
    facultadesDespacho: Array<{
      usuarioId: string;
      nombreCompleto: string;
      cargoNombre: string | null;
      tipoResolucion: string | null;
      vigente: boolean;
    }>;
    politicasActivasCount: number;
  };
}

export interface AsignacionPerfilHistorialItem {
  idAsignacionPerfil: string;
  idUsuario: string;
  perfilId: number;
  perfilCodigo: string;
  perfilNombre: string;
  areaId: string | null;
  areaCodigo?: string | null;
  areaNombre?: string | null;
  scope: ScopeOperativo;
  idResponsabilidad: string | null;
  estado: "ACTIVO" | "FINALIZADO" | "REVOCADO" | "ANULADO";
  vigenteDesde: string;
  vigenteHasta: string | null;
  tipoDocumentoSustento?: string | null;
  numeroDocumentoSustento?: string | null;
  motivoFinalizacion?: string | null;
  motivoRevocacion?: string | null;
  motivoAnulacion?: string | null;
  creadoEn: string;
}

export interface InformePermisosEfectivosDto {
  usuarioId: string;
  cuentaActiva: boolean;
  fechaCorte: string;
  modoEstrictoActivo: boolean;
  vinculosActivosSinPermisoAutomatico: Array<{ codigoTipo: string; estado: string }>;
  asignacionesCargo: Array<{
    cargoCodigo: string;
    areaId: string;
    areaCodigo: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
  }>;
  encargaturas: Array<{
    idResponsabilidad: string;
    tipo: string;
    areaId: string;
    areaCodigo: string | null;
    estado: string;
    vigenteDesde: string;
    vigenteHasta: string | null;
    vigenteEnCorte: boolean;
    motivoInvalidez: string | null;
  }>;
  competenciasFirmaPorArea: Array<{
    areaId: string | null;
    areaCodigo: string | null;
    fuente: string;
    tipoResolucion: string | null;
    vigente: boolean;
  }>;
  permisosEfectivos: Array<{
    permiso: string;
    origen: string;
    origenId: string | null;
    origenCodigo: string;
    areaId: string | null;
    areaCodigo: string | null;
    scope: ScopeOperativo;
    vigenteDesde: string | null;
    vigenteHasta: string | null;
    vigente: boolean;
    restriccionCustodia: boolean;
    competenciaDocumental: string | null;
  }>;
  discrepanciasVsPuente: ComparacionAutorizacionDto[];
}

export interface ComparacionAutorizacionDto {
  accion: string;
  contextoOperacion: "PERSONAL" | "INSTITUCIONAL";
  recursoTipo: string | null;
  areaId: string | null;
  decisionNueva: {
    autorizado: boolean;
    codigoDenegacion?: string;
    perfilAplicado?: string;
    scopeAplicado?: ScopeOperativo;
  };
  decisionAntigua: {
    autorizado: boolean;
    codigoDenegacion?: string;
    perfilAplicado?: string;
    scopeAplicado?: ScopeOperativo;
  };
  hayDiscrepancia: boolean;
  resumenDiscrepanciaSinPii: string | null;
}

export interface CargoInstitucionalItem {
  cargoId: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
}

export interface ResponsabilidadTemporalItem {
  idResponsabilidad: string;
  tipoResponsabilidad: "ENCARGATURA" | "SUPLENCIA" | "DELEGACION" | "DESIGNACION_ESPECIFICA";
  idUsuario: string | null;
  usuarioNombre?: string;
  usuarioUsername?: string;
  titularUsuarioId: string | null;
  titularNombre?: string;
  cargoId: string;
  cargoCodigo?: string;
  cargoNombre?: string;
  areaId: string;
  areaCodigo?: string;
  areaNombre?: string;
  estado: "ACTIVO" | "FINALIZADO" | "REVOCADO" | "ANULADO";
  vigenteDesde: string;
  vigenteHasta: string | null;
  tipoDocumentoSustento: string | null;
  numeroDocumentoSustento: string | null;
  fechaDocumentoSustento: string | null;
  alcance: Record<string, unknown> | null;
  motivoRevocacion?: string | null;
  motivoFinalizacion?: string | null;
  creadoEn: string;
}

export interface AuditoriaRbacEventoItem {
  idAuditoria: string;
  correlationId: string | null;
  usuarioId: string | null;
  actorNombre: string | null;
  ipOrigen: string | null;
  esquema: string;
  tabla: string;
  operacion: string;
  resumen: string;
  fechaHora: string;
  datosAntes: Record<string, unknown> | null;
  datosDespues: Record<string, unknown> | null;
}

export async function listarCatalogoPermisos(signal?: AbortSignal): Promise<PermisoCatalogoItem[]> {
  const { data } = await apiClient.get<{ permisos: PermisoCatalogoItem[] }>(
    "/api/v1/autorizacion/permisos-catalogo",
    { signal },
  );
  return data.permisos ?? [];
}

export async function listarPerfilesDetalle(signal?: AbortSignal): Promise<PerfilOperativoItem[]> {
  const { data } = await apiClient.get<{ perfiles: PerfilOperativoItem[] }>(
    "/api/v1/autorizacion/perfiles-detalle",
    { signal },
  );
  return data.perfiles ?? [];
}

export async function crearPerfilOperativo(payload: {
  codigo: string;
  nombre: string;
  descripcion?: string | null;
  categoriaFuncional?: string;
  permisos?: string[];
}): Promise<PerfilOperativoItem> {
  const { data } = await apiClient.post<{ perfil: PerfilOperativoItem }>(
    "/api/v1/autorizacion/perfiles",
    payload,
  );
  return data.perfil;
}

export async function actualizarPerfilOperativo(
  perfilId: number,
  payload: { nombre?: string; descripcion?: string | null; vigente?: boolean },
): Promise<PerfilOperativoItem> {
  const { data } = await apiClient.put<{ perfil: PerfilOperativoItem }>(
    `/api/v1/autorizacion/perfiles/${perfilId}`,
    payload,
  );
  return data.perfil;
}

export async function cambiarEstadoPerfilOperativo(
  perfilId: number,
  vigente: boolean,
): Promise<PerfilOperativoItem> {
  const { data } = await apiClient.patch<{ perfil: PerfilOperativoItem }>(
    `/api/v1/autorizacion/perfiles/${perfilId}/estado`,
    { vigente },
  );
  return data.perfil;
}

export async function duplicarPerfilOperativo(
  perfilOrigenId: number,
  payload: { nuevoCodigo: string; nuevoNombre: string; descripcion?: string | null },
): Promise<{ perfil: PerfilOperativoItem; permisosCriticosOmitidos: string[] }> {
  const { data } = await apiClient.post<{
    perfil: PerfilOperativoItem;
    permisosCriticosOmitidos: string[];
  }>(`/api/v1/autorizacion/perfiles/${perfilOrigenId}/duplicar`, payload);
  return {
    perfil: data.perfil,
    permisosCriticosOmitidos: data.permisosCriticosOmitidos ?? [],
  };
}

export async function configurarPermisosPerfil(
  perfilId: number,
  permisos: string[],
): Promise<PerfilOperativoItem> {
  const { data } = await apiClient.put<{ perfil: PerfilOperativoItem }>(
    `/api/v1/autorizacion/perfiles/${perfilId}/permisos`,
    { permisos },
  );
  return data.perfil;
}

export async function listarUsuariosDePerfil(
  perfilId: number,
  signal?: AbortSignal,
): Promise<UsuarioAsociadoPerfilItem[]> {
  const { data } = await apiClient.get<{ usuarios: UsuarioAsociadoPerfilItem[] }>(
    `/api/v1/autorizacion/perfiles/${perfilId}/usuarios`,
    { signal },
  );
  return data.usuarios ?? [];
}

export async function listarOrganigramaDetallado(
  signal?: AbortSignal,
): Promise<UnidadOrganicaDetalleItem[]> {
  const { data } = await apiClient.get<{ unidades: UnidadOrganicaDetalleItem[] }>(
    "/api/v1/autorizacion/organigrama-detalle",
    { signal },
  );
  return data.unidades ?? [];
}

export async function obtenerPermisosEfectivosUsuario(
  usuarioId: string,
  signal?: AbortSignal,
): Promise<InformePermisosEfectivosDto> {
  const { data } = await apiClient.get<{ informe: InformePermisosEfectivosDto }>(
    `/api/v1/autorizacion/permisos-efectivos/${usuarioId}`,
    { signal },
  );
  return data.informe;
}

export async function listarAsignacionesPerfilUsuario(
  filtros: { idUsuario?: string; areaId?: string },
  signal?: AbortSignal,
): Promise<AsignacionPerfilHistorialItem[]> {
  const { data } = await apiClient.get<{ asignaciones: AsignacionPerfilHistorialItem[] }>(
    "/api/v1/autorizacion/asignaciones",
    {
      params: {
        id_usuario: filtros.idUsuario || undefined,
        area_id: filtros.areaId || undefined,
      },
      signal,
    },
  );
  return data.asignaciones ?? [];
}

export async function asignarPerfilOperativoUsuario(payload: {
  idUsuario: string;
  perfilCodigo: string;
  areaId?: string | null;
  scope: ScopeOperativo;
  vigenteDesde?: string;
  vigenteHasta?: string | null;
  tipoDocumentoSustento?: string | null;
  numeroDocumentoSustento?: string | null;
}): Promise<AsignacionPerfilHistorialItem> {
  const { data } = await apiClient.post<{ asignacion: AsignacionPerfilHistorialItem }>(
    "/api/v1/autorizacion/asignaciones",
    payload,
  );
  return data.asignacion;
}

export async function revocarAsignacionPerfilUsuario(
  asignacionId: string,
  motivoRevocacion: string,
): Promise<AsignacionPerfilHistorialItem> {
  const { data } = await apiClient.put<{ asignacion: AsignacionPerfilHistorialItem }>(
    `/api/v1/autorizacion/asignaciones/${asignacionId}/revocar`,
    { motivoRevocacion },
  );
  return data.asignacion;
}

export async function listarCargosOrganizacion(signal?: AbortSignal): Promise<CargoInstitucionalItem[]> {
  const { data } = await apiClient.get<{ cargos: CargoInstitucionalItem[] }>(
    "/api/v1/organizacion/cargos",
    { signal },
  );
  return data.cargos ?? [];
}

export async function listarResponsabilidadesTemporalesOrg(
  filtros: { areaId?: string; idUsuario?: string; soloActivos?: boolean } = {},
  signal?: AbortSignal,
): Promise<ResponsabilidadTemporalItem[]> {
  const { data } = await apiClient.get<{ responsabilidades: ResponsabilidadTemporalItem[] }>(
    "/api/v1/organizacion/responsabilidades-temporales",
    {
      params: {
        area_id: filtros.areaId || undefined,
        id_usuario: filtros.idUsuario || undefined,
        solo_activos: filtros.soloActivos ? "true" : undefined,
      },
      signal,
    },
  );
  return data.responsabilidades ?? [];
}

export async function crearResponsabilidadTemporalOrg(payload: {
  tipoResponsabilidad: "ENCARGATURA" | "SUPLENCIA" | "DELEGACION" | "DESIGNACION_ESPECIFICA";
  idUsuario: string;
  titularUsuarioId?: string | null;
  cargoId: string;
  areaId: string;
  vigenteDesde: string;
  vigenteHasta: string;
  tipoDocumentoSustento?: string | null;
  numeroDocumentoSustento?: string | null;
  fechaDocumentoSustento?: string | null;
  alcance?: Record<string, unknown> | null;
}): Promise<ResponsabilidadTemporalItem> {
  const { data } = await apiClient.post<{ responsabilidad: ResponsabilidadTemporalItem }>(
    "/api/v1/organizacion/responsabilidades-temporales",
    payload,
  );
  return data.responsabilidad;
}

export async function revocarResponsabilidadTemporalOrg(
  idResponsabilidad: string,
  motivoRevocacion: string,
): Promise<ResponsabilidadTemporalItem> {
  const { data } = await apiClient.put<{ responsabilidad: ResponsabilidadTemporalItem }>(
    `/api/v1/organizacion/responsabilidades-temporales/${idResponsabilidad}/revocar`,
    { motivoRevocacion },
  );
  return data.responsabilidad;
}

export async function ejecutarComparacionPermisosExplicita(payload: {
  usuarioId: string;
  accion: string;
  areaId?: string;
  contextoOperacion?: "PERSONAL" | "INSTITUCIONAL";
}): Promise<ComparacionAutorizacionDto> {
  const { data } = await apiClient.post<{ comparacion: ComparacionAutorizacionDto }>(
    "/api/v1/autorizacion/comparar",
    {
      usuarioId: payload.usuarioId,
      accion: payload.accion,
      contextoOperacion: payload.contextoOperacion ?? "INSTITUCIONAL",
      recurso: payload.areaId
        ? {
            tipo: payload.accion.startsWith("DOCUMENTO_") ? "MEMORANDO" : "EXPEDIENTE",
            areaId: payload.areaId,
          }
        : undefined,
    },
  );
  return data.comparacion;
}

export async function listarAuditoriaRbac(
  limite = 60,
  signal?: AbortSignal,
): Promise<AuditoriaRbacEventoItem[]> {
  const { data } = await apiClient.get<{ registros: AuditoriaRbacEventoItem[] }>(
    "/api/v1/autorizacion/auditoria",
    { params: { limite }, signal },
  );
  return data.registros ?? [];
}
