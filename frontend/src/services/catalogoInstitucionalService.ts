import { apiClient } from "../api/client";

export type TipoCatalogoInstitucional = "PROCEDIMIENTO_ADMINISTRATIVO" | "BIEN_SERVICIO_PRODUCTIVO";

export interface CatalogoInstitucional {
  catalogo_id: string;
  codigo: string;
  nombre: string;
  tipo_catalogo: TipoCatalogoInstitucional;
  pagina_origen?: number | null;
  rubro: string | null;
  sub_rubro: string | null;
  dependencia: string | null;
  autoridad: string | null;
  vigente: boolean;
  version_publicada_id: string | null;
  version_publicada_numero: number | null;
  version_numero: number | null;
  requisitos: unknown[] | null;
  tarifas: unknown[] | null;
  monto_texto: string | null;
  base_legal: string | null;
  fuente: string | null;
  vigente_desde: string | null;
  vigente_hasta: string | null;
}

export interface CatalogoInstitucionalVersion {
  version_id: string;
  catalogo_id: string;
  numero_version: number;
  requisitos: unknown[];
  tarifas: unknown[];
  monto_texto: string | null;
  motivo: string;
  vigente_desde: string;
  vigente_hasta: string | null;
  creado_en: string;
}

export interface CrearCatalogoInput {
  codigo: string;
  nombre: string;
  tipo_catalogo: TipoCatalogoInstitucional;
  pagina_origen?: number | null;
  rubro?: string | null;
  sub_rubro?: string | null;
  dependencia?: string | null;
  autoridad?: string | null;
  motivo: string;
}

export interface CrearVersionInput {
  requisitos: unknown[];
  tarifas: unknown[];
  monto_texto?: string | null;
  base_legal?: string | null;
  fuente?: string | null;
  motivo: string;
  vigente_desde: string;
  vigente_hasta?: string | null;
}

// --- VERSIONADO COMPLETO DEL CATÁLOGO TUPA INSTITUCIONAL ---

export interface CatalogoPublicacion {
  publicacion_id: string;
  codigo_catalogo?: 'TUPA' | 'SUIZA-BSP';
  estado_version?: 'BORRADOR' | 'PENDIENTE_APROBACION' | 'PUBLICADO' | 'HISTORICO';
  estado_administrativo?: 'PUBLICADO_VIGENTE' | 'HISTORICO' | 'BORRADOR' | 'EN_REVISION' | string;
  denominacion: string;
  anio: number;
  numero_version: number;
  fecha_publicacion: string;
  vigente: boolean;
  total_conceptos: number;
  motivo: string;
  resolucion: string | null;
  fecha_resolucion?: string | null;
  autoridad_emisora?: string | null;
  verificado_por?: string | null;
  fecha_verificacion?: string | null;
  estado_documental?: string | null;
  vigente_desde?: string | null;
  vigente_hasta?: string | null;
  hash_integridad?: string | null;
  publicado_por: string | null;
  usuario_nombre: string | null;
  usuario_responsable?: string;
  metadatos: {
    codigo_catalogo?: string;
    denominacion_anterior?: string | null;
    version_anterior?: string | null;
    conceptos_nuevos?: number;
    conceptos_retirados?: number;
    conceptos_totales?: number;
    resolucion?: string | null;
  };
  creado_en: string;
}

export interface CatalogoPublicacionItem {
  item_id: string;
  publicacion_id: string;
  catalogo_id: string | null;
  version_id: string | null;
  codigo: string;
  nombre: string;
  tipo_catalogo: TipoCatalogoInstitucional;
  pagina_origen?: number | null;
  rubro: string | null;
  sub_rubro: string | null;
  dependencia: string | null;
  autoridad: string | null;
  plazo: string | null;
  numero_version_concepto: number;
  requisitos: unknown[];
  tarifas: unknown[];
  monto_texto: string | null;
  base_legal: string | null;
  fuente: string | null;
  estado_en_catalogo: string;
  creado_en: string;
}

export interface PublicarCatalogoInput {
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  anio?: number;
  denominacion?: string;
  motivo: string;
  resolucion?: string | null;
  es_historico?: boolean;
}

export interface PreparacionPublicacion {
  anio: number;
  codigo_catalogo?: 'TUPA' | 'SUIZA-BSP';
  bloqueado_sin_resolucion?: boolean;
  siguiente_version: number;
  denominacion_sugerida: string;
  total_conceptos: number;
  conceptos_incluidos: CatalogoInstitucional[];
  conceptos_nuevos: CatalogoInstitucional[];
  conceptos_modificados: Array<{
    codigo: string;
    nombre: string;
    anterior: {
      nombre: string;
      version: number;
      monto_texto: string | null;
      requisitos: unknown[];
      tarifas: unknown[];
      dependencia: string | null;
      autoridad: string | null;
    };
    nuevo: {
      nombre: string;
      version: number;
      monto_texto: string | null;
      requisitos: unknown[];
      tarifas: unknown[];
      dependencia: string | null;
      autoridad: string | null;
    };
    cambioPrecios: boolean;
    cambioRequisitos: boolean;
    cambioMetadatos: boolean;
  }>;
  conceptos_retirados: CatalogoPublicacionItem[];
  conceptos_sin_cambio: CatalogoInstitucional[];
  cambios_tarifas_requisitos: Array<{
    codigo: string;
    nombre: string;
    anterior: {
      monto_texto: string | null;
      requisitos: unknown[];
      tarifas: unknown[];
    };
    nuevo: {
      monto_texto: string | null;
      requisitos: unknown[];
      tarifas: unknown[];
    };
    cambioPrecios: boolean;
    cambioRequisitos: boolean;
  }>;
  inconsistencias?: Array<{
    catalogo_id: string;
    codigo: string;
    nombre: string;
    motivo: string;
  }>;
  tiene_inconsistencias?: boolean;
  publicacion_vigente_actual: CatalogoPublicacion | null;
}

export interface ComparacionCatalogos {
  publicacionA: CatalogoPublicacion;
  publicacionB: CatalogoPublicacion;
  resumen: {
    totalA: number;
    totalB: number;
    nuevos: number;
    modificados: number;
    retirados: number;
    sinCambios: number;
  };
  conceptosNuevos: CatalogoPublicacionItem[];
  conceptosRetirados: CatalogoPublicacionItem[];
  conceptosModificados: Array<{
    codigo: string;
    nombre: string;
    anterior: CatalogoPublicacionItem;
    nuevo: CatalogoPublicacionItem;
    diferencias: {
      cambioPrecio: boolean;
      cambioRequisitos: boolean;
      cambioNombre: boolean;
      cambioDependencia: boolean;
      cambioAutoridad: boolean;
      cambioPlazo: boolean;
      cambioVersion: boolean;
    };
  }>;
  conceptosSinCambios: CatalogoPublicacionItem[];
}

// --- FUNCIONES API (CONSERVADAS) ---

export async function listarCatalogoAdministrativo(): Promise<CatalogoInstitucional[]> {
  return (await apiClient.get<{ registros: CatalogoInstitucional[] }>("/api/v1/admin/catalogo-tupa")).data.registros;
}

export async function listarVersionesCatalogo(id: string): Promise<CatalogoInstitucionalVersion[]> {
  return (await apiClient.get<{ versiones: CatalogoInstitucionalVersion[] }>(`/api/v1/admin/catalogo-tupa/${id}/versiones`)).data.versiones;
}

export async function crearCatalogo(input: CrearCatalogoInput) {
  return (await apiClient.post("/api/v1/admin/catalogo-tupa", input)).data.catalogo;
}

export async function editarCatalogo(id: string, input: Omit<CrearCatalogoInput, "codigo" | "tipo_catalogo">) {
  return (await apiClient.patch(`/api/v1/admin/catalogo-tupa/${id}`, input)).data.catalogo;
}

export async function crearVersion(id: string, input: CrearVersionInput) {
  return (await apiClient.post(`/api/v1/admin/catalogo-tupa/${id}/versiones`, input)).data.version;
}

export async function cambiarEstado(id: string, input: { vigente?: boolean; version_publicada_id?: string | null; motivo: string }) {
  return (await apiClient.patch(`/api/v1/admin/catalogo-tupa/${id}/estado`, input)).data.catalogo;
}

export async function listarCatalogoPublico(tipo_catalogo?: TipoCatalogoInstitucional) {
  return (await apiClient.get("/api/v1/catalogos-institucionales", { params: tipo_catalogo ? { tipo_catalogo } : undefined })).data;
}

// --- FUNCIONES API (CATÁLOGO COMPLETO PUBLICADO) ---

export async function listarPublicacionesCatalogo(catalogo?: 'TUPA' | 'SUIZA-BSP'): Promise<CatalogoPublicacion[]> {
  return (await apiClient.get<{ total: number; publicaciones: CatalogoPublicacion[] }>("/api/v1/admin/catalogo-tupa/publicaciones", {
    params: catalogo ? { catalogo } : undefined,
  })).data.publicaciones;
}

export async function obtenerPublicacionVigente(catalogo?: 'TUPA' | 'SUIZA-BSP'): Promise<CatalogoPublicacion | null> {
  return (await apiClient.get<{ publicacion: CatalogoPublicacion | null }>("/api/v1/admin/catalogo-tupa/publicaciones/vigente", {
    params: catalogo ? { catalogo } : undefined,
  })).data.publicacion;
}

export async function obtenerPublicacionDetalle(id: string): Promise<{ publicacion: CatalogoPublicacion; items: CatalogoPublicacionItem[]; total: number }> {
  return (await apiClient.get<{ publicacion: CatalogoPublicacion; items: CatalogoPublicacionItem[]; total: number }>(`/api/v1/admin/catalogo-tupa/publicaciones/${id}`)).data;
}

export async function prepararPublicacionCatalogo(anio: number | undefined, catalogo: 'TUPA' | 'SUIZA-BSP'): Promise<PreparacionPublicacion> {
  return (await apiClient.get<{ preparacion: PreparacionPublicacion }>("/api/v1/admin/catalogo-tupa/preparar-publicacion", {
    params: { ...(anio ? { anio } : {}), catalogo },
  })).data.preparacion;
}

export async function publicarNuevoCatalogo(input: PublicarCatalogoInput): Promise<CatalogoPublicacion> {
  return (await apiClient.post<{ publicacion: CatalogoPublicacion }>("/api/v1/admin/catalogo-tupa/publicaciones", input)).data.publicacion;
}

export async function compararCatalogos(versionA: string, versionB: string): Promise<ComparacionCatalogos> {
  return (await apiClient.get<{ comparacion: ComparacionCatalogos }>("/api/v1/admin/catalogo-tupa/comparar", {
    params: { versionA, versionB },
  })).data.comparacion;
}

export interface CatalogoAuditoriaRegistro {
  auditoria_id: string;
  fecha_hora: string;
  operacion: string;
  motivo: string;
  usuario_id: string | null;
  usuario: string;
  concepto_codigo: string | null;
  concepto_nombre: string | null;
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  datos_antes: unknown | null;
  datos_despues: unknown | null;
}

export interface FiltrosAuditoriaCatalogo {
  catalogo?: 'TUPA' | 'SUIZA-BSP';
  pagina?: number;
  limite?: number;
  fecha_desde?: string | null;
  fecha_hasta?: string | null;
  operacion?: string | null;
  busqueda?: string | null;
}

export interface RespuestaAuditoriaPaginada {
  total: number;
  pagina: number;
  limite: number;
  total_paginas: number;
  auditoria: CatalogoAuditoriaRegistro[];
}

export async function listarAuditoriaCatalogo(
  catalogoOrFiltros?: 'TUPA' | 'SUIZA-BSP' | FiltrosAuditoriaCatalogo,
): Promise<RespuestaAuditoriaPaginada> {
  const params: Record<string, string | number> = {};
  if (typeof catalogoOrFiltros === 'string') {
    params.catalogo = catalogoOrFiltros;
  } else if (catalogoOrFiltros) {
    if (catalogoOrFiltros.catalogo) params.catalogo = catalogoOrFiltros.catalogo;
    if (catalogoOrFiltros.pagina) params.pagina = catalogoOrFiltros.pagina;
    if (catalogoOrFiltros.limite) params.limite = catalogoOrFiltros.limite;
    if (catalogoOrFiltros.fecha_desde) params.fecha_desde = catalogoOrFiltros.fecha_desde;
    if (catalogoOrFiltros.fecha_hasta) params.fecha_hasta = catalogoOrFiltros.fecha_hasta;
    if (catalogoOrFiltros.operacion) params.operacion = catalogoOrFiltros.operacion;
    if (catalogoOrFiltros.busqueda) params.busqueda = catalogoOrFiltros.busqueda;
  }
  return (
    await apiClient.get<RespuestaAuditoriaPaginada>(
      '/api/v1/admin/catalogo-tupa/auditoria',
      { params },
    )
  ).data;
}

export async function exportarCatalogoPdf(
  catalogo: 'TUPA' | 'SUIZA-BSP' = 'TUPA',
  publicacionId?: string,
  borradorId?: string,
): Promise<{ blob: Blob; filename: string }> {
  const params: Record<string, string> = { catalogo };
  if (publicacionId) params.publicacion_id = publicacionId;
  if (borradorId) params.borrador_id = borradorId;
  const res = await apiClient.get('/api/v1/admin/catalogo-tupa/exportar/pdf', {
    params,
    responseType: 'blob',
  });
  const contentDisp = (res.headers['content-disposition'] as string | undefined) || '';
  const match = contentDisp.match(/filename="?([^"]+)"?/);
  const fechaStr = new Date().toISOString().split('T')[0];
  const filename = match ? match[1] : `CATALOGO_${catalogo}_${fechaStr}.pdf`;
  return { blob: res.data as Blob, filename };
}

export async function exportarCatalogoExcel(
  catalogo: 'TUPA' | 'SUIZA-BSP' = 'TUPA',
  publicacionId?: string,
  borradorId?: string,
): Promise<{ blob: Blob; filename: string }> {
  const params: Record<string, string> = { catalogo };
  if (publicacionId) params.publicacion_id = publicacionId;
  if (borradorId) params.borrador_id = borradorId;
  const res = await apiClient.get('/api/v1/admin/catalogo-tupa/exportar/excel', {
    params,
    responseType: 'blob',
  });
  const contentDisp = (res.headers['content-disposition'] as string | undefined) || '';
  const match = contentDisp.match(/filename="?([^"]+)"?/);
  const fechaStr = new Date().toISOString().split('T')[0];
  const filename = match ? match[1] : `CATALOGO_${catalogo}_${fechaStr}.xlsx`;
  return { blob: res.data as Blob, filename };
}

export function descargarArchivoBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  }, 200);
}

// =========================================================================
// SISTEMA DE VERSIONADO ANUAL, REVISIONES Y BORRADORES INSTITUCIONALES
// =========================================================================

export type EstadoBorrador = 'BORRADOR' | 'EN_REVISION' | 'PENDIENTE_APROBACION' | 'PUBLICADO' | 'DESCARTADO';

export interface CatalogoBorrador {
  borrador_id: string;
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  anio: number;
  numero_version: number;
  denominacion: string;
  tipo_edicion: 'NUEVA_EDICION_ANUAL' | 'NUEVA_VERSION';
  origen_publicacion_id: string | null;
  estado: EstadoBorrador;
  motivo: string;
  observaciones: string | null;
  creado_por: string | null;
  usuario_nombre: string | null;
  creado_en: string;
  actualizado_en: string;
  descartado_por?: string | null;
  descartado_por_nombre?: string | null;
  descartado_en?: string | null;
  motivo_descarte?: string | null;
  total_conceptos?: number;
  conceptos_activos?: number;
  conceptos_retirados?: number;
  tipo_registro?: 'BORRADOR';
  es_borrador?: boolean;
}

export interface CatalogoBorradorItem {
  item_id: string;
  borrador_id: string;
  catalogo_id: string | null;
  version_id_origen: string | null;
  codigo: string;
  nombre: string;
  tipo_catalogo: TipoCatalogoInstitucional;
  pagina_origen?: number | null;
  rubro: string | null;
  sub_rubro: string | null;
  dependencia: string | null;
  autoridad: string | null;
  plazo: string | null;
  unidad_cobro: string | null;
  tarifas: unknown[];
  monto_texto: string | null;
  requisitos: unknown[];
  base_legal: string | null;
  fuente: string | null;
  estado_concepto: 'ACTIVO' | 'RETIRADO';
  numero_version_concepto: number;
  es_nuevo: boolean;
  observaciones: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface ListarEdicionesResponse {
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  publicaciones: (CatalogoPublicacion & { tipo_registro?: string; es_borrador?: boolean })[];
  borradores: CatalogoBorrador[];
  tiene_borrador_activo: boolean;
}

export interface CrearEdicionAnualFrontendInput {
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  anio: number;
  origen_publicacion_id?: string | null;
  copiar_conceptos?: boolean;
  motivo: string;
  observaciones?: string | null;
}

export interface CrearNuevaVersionFrontendInput {
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  anio: number;
  origen_publicacion_id?: string | null;
  motivo: string;
  observaciones?: string | null;
}

export interface AgregarConceptoBorradorFrontendInput {
  codigo: string;
  nombre: string;
  tipo_catalogo: TipoCatalogoInstitucional;
  pagina_origen?: number | null;
  rubro?: string | null;
  sub_rubro?: string | null;
  dependencia?: string | null;
  autoridad?: string | null;
  plazo?: string | null;
  unidad_cobro?: string | null;
  tarifas?: unknown[];
  monto_texto?: string | null;
  requisitos?: unknown[];
  base_legal?: string | null;
  fuente?: string | null;
  observaciones?: string | null;
}

export interface EditarConceptoBorradorFrontendInput {
  codigo?: string;
  nombre?: string;
  pagina_origen?: number | null;
  rubro?: string | null;
  sub_rubro?: string | null;
  dependencia?: string | null;
  autoridad?: string | null;
  plazo?: string | null;
  unidad_cobro?: string | null;
  tarifas?: unknown[];
  monto_texto?: string | null;
  requisitos?: unknown[];
  base_legal?: string | null;
  fuente?: string | null;
  observaciones?: string | null;
}

export interface PublicarConResolucionFrontendInput {
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  anio: number;
  numero_version: number;
  denominacion?: string;
  motivo: string;
  resolucion: string;
  fecha_resolucion?: string | null;
  autoridad_emisora?: string | null;
  verificado_por?: string | null;
  preparacion_id?: string | null;
  hash_integridad?: string | null;
  vigente_desde?: string | null;
  vigente_hasta?: string | null;
}

export interface PreparacionBorradorResponse {
  preparacion_id: string;
  borrador_id: string;
  codigo_catalogo: 'TUPA' | 'SUIZA-BSP';
  anio: number;
  numero_version: number;
  denominacion: string;
  hash_integridad: string;
  firma_hmac: string;
  total_conceptos: number;
  conceptos_incluidos: CatalogoBorradorItem[];
  conceptos_nuevos: any[];
  conceptos_modificados: any[];
  conceptos_retirados: any[];
  conceptos_sin_cambio: any[];
  cambios_tarifas_requisitos: any[];
  fecha_expiracion: string;
}

export async function listarEdicionesYVersiones(
  catalogo: 'TUPA' | 'SUIZA-BSP' = 'TUPA',
): Promise<ListarEdicionesResponse> {
  return (
    await apiClient.get<ListarEdicionesResponse>(
      '/api/v1/admin/catalogo-tupa/ediciones',
      { params: { catalogo } },
    )
  ).data;
}

export async function crearEdicionAnual(
  input: CrearEdicionAnualFrontendInput,
): Promise<CatalogoBorrador> {
  return (
    await apiClient.post<{ borrador: CatalogoBorrador }>(
      '/api/v1/admin/catalogo-tupa/ediciones',
      input,
    )
  ).data.borrador;
}

export async function crearNuevaVersion(
  input: CrearNuevaVersionFrontendInput,
): Promise<CatalogoBorrador> {
  return (
    await apiClient.post<{ borrador: CatalogoBorrador }>(
      '/api/v1/admin/catalogo-tupa/versiones-revision',
      input,
    )
  ).data.borrador;
}

export async function obtenerBorrador(
  borradorId: string,
): Promise<CatalogoBorrador & { items: CatalogoBorradorItem[] }> {
  return (
    await apiClient.get<{ borrador: CatalogoBorrador & { items: CatalogoBorradorItem[] } }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}`,
    )
  ).data.borrador;
}

export async function agregarConceptoBorrador(
  borradorId: string,
  input: AgregarConceptoBorradorFrontendInput,
): Promise<CatalogoBorradorItem> {
  return (
    await apiClient.post<{ item: CatalogoBorradorItem }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/conceptos`,
      input,
    )
  ).data.item;
}

export async function editarConceptoBorrador(
  borradorId: string,
  itemId: string,
  input: EditarConceptoBorradorFrontendInput,
): Promise<CatalogoBorradorItem> {
  return (
    await apiClient.patch<{ item: CatalogoBorradorItem }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/conceptos/${itemId}`,
      input,
    )
  ).data.item;
}

export async function retirarConceptoBorrador(
  borradorId: string,
  itemId: string,
  motivo: string,
): Promise<CatalogoBorradorItem> {
  return (
    await apiClient.delete<{ item: CatalogoBorradorItem }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/conceptos/${itemId}`,
      { data: { motivo } },
    )
  ).data.item;
}

export async function restaurarConceptoBorrador(
  borradorId: string,
  itemId: string,
): Promise<CatalogoBorradorItem> {
  return (
    await apiClient.post<{ item: CatalogoBorradorItem }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/conceptos/${itemId}/restaurar`,
    )
  ).data.item;
}

export async function cambiarEstadoBorrador(
  borradorId: string,
  estado: EstadoBorrador,
  motivo: string,
): Promise<CatalogoBorrador> {
  return (
    await apiClient.patch<{ borrador: CatalogoBorrador }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/estado`,
      { estado, motivo },
    )
  ).data.borrador;
}

export async function descartarBorrador(
  borradorId: string,
  motivo: string,
): Promise<CatalogoBorrador> {
  return (
    await apiClient.post<{ borrador: CatalogoBorrador }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/descartar`,
      { motivo },
    )
  ).data.borrador;
}

export async function prepararPublicacionBorrador(
  borradorId: string,
): Promise<PreparacionBorradorResponse> {
  return (
    await apiClient.post<{ preparacion: PreparacionBorradorResponse }>(
      `/api/v1/admin/catalogo-tupa/borradores/${borradorId}/preparar`,
    )
  ).data.preparacion;
}

export async function publicarConResolucion(
  input: PublicarConResolucionFrontendInput,
): Promise<CatalogoPublicacion> {
  return (
    await apiClient.post<{ publicacion: CatalogoPublicacion }>(
      '/api/v1/admin/catalogo-tupa/publicar-resolucion',
      input,
    )
  ).data.publicacion;
}

export async function compararAvanzado(
  versionA: string,
  versionB: string,
): Promise<any> {
  return (
    await apiClient.get<{ comparacion: any }>(
      '/api/v1/admin/catalogo-tupa/comparar-avanzado',
      { params: { versionA, versionB } },
    )
  ).data.comparacion;
}

