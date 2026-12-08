import { apiClient } from '../api/client';
import {
  adaptarProcedimientoTupa,
  esUuidCanonico,
  type ProcedimientoTupa,
  type ProgramaEstudioOficialItem,
} from '../types/procedimientoTupa';

export const PROCEDIMIENTOS_TUPA_ENDPOINT = '/api/v1/tramites/tupa?aprobados=true';

export interface RegistroTupaCompleto {
  readonly registroVersionId: string;
  readonly denominacion: string;
  readonly monto: string | null;
  readonly requisitos: readonly string[];
  readonly estadoValidacion: 'APROBADO' | 'PENDIENTE_VALIDACION';
  readonly revision: number;
  readonly vigenciaDesde: string | null;
  readonly vigenciaHasta: string | null;
  readonly fuente: { readonly nombre: string; readonly referenciaFila: string; readonly pagina: number };
}

/** Catálogo completo solo para usuarios autorizados por el backend. */
export async function obtenerCatalogoTupaCompleto(signal?: AbortSignal): Promise<RegistroTupaCompleto[]> {
  const respuesta = await apiClient.get<unknown>('/api/v1/tramites/tupa', { signal });
  if (!Array.isArray(respuesta.data)) throw new Error('Respuesta TUPA completa inválida.');
  const registros: RegistroTupaCompleto[] = [];
  const codigos = new Set<string>();
  for (const raw of respuesta.data) {
    if (typeof raw !== 'object' || raw === null) throw new Error('Fila TUPA inválida.');
    const fila = raw as Record<string, unknown>;
    const fuente = (typeof fila.fuente === 'object' && fila.fuente !== null)
      ? (fila.fuente as Record<string, unknown>)
      : {};

    const registroVersionId = String(fila.registroVersionId || fila.id_procedimiento || fila.idProcedimiento || '').trim();
    const referenciaFila = String(fuente.referenciaFila || fila.codigoRef || fila.codigo_ref || fila.codigo || fila.id || '').trim();
    const denominacion = String(fila.denominacion || '').trim();
    const nombreFuente = String(fuente.nombre || 'TUPA Institucional');
    const paginaFuente = typeof fuente.pagina === 'number' ? fuente.pagina : 1;
    const revision = typeof fila.revision === 'number' ? fila.revision : 1;
    const vigenciaDesde = typeof fila.vigenciaDesde === 'string' ? fila.vigenciaDesde : null;
    const vigenciaHasta = typeof fila.vigenciaHasta === 'string' ? fila.vigenciaHasta : null;
    const estadoValidacion = (fila.estadoValidacion === 'APROBADO' || fila.estadoValidacion === 'PENDIENTE_VALIDACION')
      ? fila.estadoValidacion
      : (fila.generaExpediente || fila.genera_expediente ? 'APROBADO' : 'PENDIENTE_VALIDACION');
    const monto = typeof fila.monto === 'string'
      ? fila.monto
      : (typeof fila.montoNumero === 'number' && fila.montoNumero > 0 ? `S/ ${fila.montoNumero.toFixed(2)}` : null);
    const requisitos = Array.isArray(fila.requisitos)
      ? fila.requisitos.filter((r): r is string => typeof r === 'string')
      : [];

    if (!esUuidCanonico(registroVersionId)
      || !denominacion
      || !referenciaFila
      || (estadoValidacion !== 'APROBADO' && estadoValidacion !== 'PENDIENTE_VALIDACION')) {
      throw new Error('Fila TUPA incompleta o incompatible.');
    }
    if (codigos.has(referenciaFila)) throw new Error('Fila TUPA duplicada.');
    codigos.add(referenciaFila);
    registros.push({
      registroVersionId,
      denominacion,
      monto,
      requisitos,
      estadoValidacion,
      revision,
      vigenciaDesde,
      vigenciaHasta,
      fuente: { nombre: nombreFuente, referenciaFila, pagina: paginaFuente },
    });
  }
  return registros;
}

/**
 * Obtiene el arreglo directo publicado por el backend TUPA versionado.
 * No acepta envolturas legadas y nunca usa catálogos locales como fallback.
 */
export async function obtenerCatalogoProcedimientosTupa(
  signal?: AbortSignal,
  opciones?: { completo72?: boolean },
): Promise<ProcedimientoTupa[]> {
  const completo72 = Boolean(opciones?.completo72);
  const endpoint = completo72
    ? '/api/v1/tramites/tupa?publico=true&incluirInternos=true'
    : PROCEDIMIENTOS_TUPA_ENDPOINT;
  const respuesta = await apiClient.get<unknown>(endpoint, { signal });
  if (!Array.isArray(respuesta.data)) {
    throw new Error('El catálogo TUPA no cumple el contrato de respuesta esperado.');
  }

  return respuesta.data
    .map((item) => adaptarProcedimientoTupa(item, { permitirCatalogoCompleto: completo72 }))
    .filter((procedimiento): procedimiento is ProcedimientoTupa => procedimiento !== null);
}

/**
 * Obtiene el catálogo oficial vigente de los 11 Programas de Estudio del IESTP Suiza.
 * Retorna lista vacía si el endpoint aún no está disponible (el caller conserva respaldo tipado).
 */
export async function obtenerCatalogoProgramasEstudio(
  signal?: AbortSignal,
): Promise<ProgramaEstudioOficialItem[]> {
  try {
    const respuesta = await apiClient.get<{ programas?: Array<{ codigo?: string; nombreOficial?: string }> }>(
      '/api/v1/tramites/programas-estudio',
      { signal },
    );
    const lista = respuesta.data?.programas;
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((item): item is { codigo: string; nombreOficial: string } =>
        typeof item?.codigo === 'string'
        && item.codigo.trim().length > 0
        && typeof item?.nombreOficial === 'string'
        && item.nombreOficial.trim().length > 0,
      )
      .map((item) => ({
        codigo: item.codigo.trim(),
        nombreOficial: item.nombreOficial.trim(),
      }));
  } catch {
    return [];
  }
}

export interface ProcedimientoTupaBusqueda {
  registroVersionId: string;
  codigoRef: string;
  codigo: string;
  denominacion: string;
  categoria: string;
  tipoLegible: string;
  monto: string;
  plazo: string;
  requisitos: readonly string[];
}

export function mapearCategoriaTupaHumana(categoria: string): string {
  switch (categoria) {
    case 'PROCEDIMIENTO_APROBADO':
      return 'Procedimiento administrativo';
    case 'PROCEDIMIENTO_PENDIENTE':
      return 'Procedimiento en revisión';
    case 'SERVICIO_ACADEMICO':
      return 'Servicio académico';
    case 'SERVICIO_COMERCIAL':
      return 'Servicio comercial';
    case 'BIEN_PRODUCTIVO':
      return 'Venta de bien / producto';
    case 'ACTUACION_INTERNA':
      return 'Actuación interna';
    default:
      return 'Trámite / Servicio';
  }
}

// Cache en memoria del catálogo vigente para el Asistente Público (0 requests redundantes)
let catalogoAsistenteCache: ProcedimientoTupaBusqueda[] | null = null;

export function limpiarCacheCatalogoAsistente(): void {
  catalogoAsistenteCache = null;
}

/**
 * Obtiene el catálogo completo vigente para búsqueda controlada en el Asistente Público.
 * Consulta la API REST del backend. Si el backend no está disponible, lanza un error
 * determinista sin recurrir a fallbacks silenciosos locales.
 */
export async function obtenerCatalogoVigenteAsistente(
  signal?: AbortSignal,
  forzarRecarga = false,
): Promise<ProcedimientoTupaBusqueda[]> {
  if (catalogoAsistenteCache && !forzarRecarga) {
    return catalogoAsistenteCache;
  }

  try {
    // 1. Intentar consultar versiones registradas en el backend
    const resVersiones = await apiClient.get<Array<{ id_version: string; estado: string }>>(
      '/api/v1/tramites/tupa/versiones',
      { signal },
    );
    if (Array.isArray(resVersiones.data)) {
      const versionVigente = resVersiones.data.find((v) => v.estado === 'VIGENTE') || resVersiones.data[0];
      if (versionVigente?.id_version) {
        const resProcs = await apiClient.get<Array<Record<string, unknown>>>(
          `/api/v1/tramites/tupa/versiones/${versionVigente.id_version}/procedimientos`,
          { signal },
        );
        if (Array.isArray(resProcs.data) && resProcs.data.length > 0) {
          const mapeados = resProcs.data.map((p) => {
            const cat = String(p.categoria || 'PROCEDIMIENTO_APROBADO');
            const montoVal = p.monto !== undefined && p.monto !== null ? String(p.monto) : 'Gratuito';
            const plazoVal = p.plazo
              ? String(p.plazo)
              : p.plazo_dias
                ? `${p.plazo_dias} días hábiles`
                : 'Según trámite';
            return {
              registroVersionId: String(p.registroVersionId || p.id_procedimiento || p.id || ''),
              codigoRef: String(p.codigoRef || p.codigo_ref || p.codigo || ''),
              codigo: String(p.codigo || p.codigo_ref || p.codigoRef || ''),
              denominacion: String(p.denominacion || ''),
              categoria: cat,
              tipoLegible: mapearCategoriaTupaHumana(cat),
              monto: montoVal.startsWith('S/') ? montoVal : (Number(montoVal) > 0 ? `S/ ${Number(montoVal).toFixed(2)}` : 'Gratuito'),
              plazo: plazoVal,
              requisitos: Array.isArray(p.requisitos) ? p.requisitos.filter((r): r is string => typeof r === 'string') : [],
            };
          });
          catalogoAsistenteCache = mapeados;
          return mapeados;
        }
      }
    }

    // 2. Si no hay versiones registradas, intentar endpoint de procedimientos directos
    const resGeneral = await apiClient.get<unknown>('/api/v1/tramites/tupa', { signal });
    if (Array.isArray(resGeneral.data) && resGeneral.data.length > 0) {
      const mapeados = (resGeneral.data as Array<Record<string, unknown>>).map((p) => {
        const cat = String(p.categoria || 'PROCEDIMIENTO_APROBADO');
        const montoVal = p.monto !== undefined && p.monto !== null ? String(p.monto) : 'Por determinar';
        const plazoVal = p.plazo
          ? String(p.plazo)
          : typeof p.plazo_dias === 'number' && p.plazo_dias > 0
            ? `Hasta ${p.plazo_dias} días hábiles`
            : 'Según modalidad / cronograma vigente';
        return {
          registroVersionId: String(p.registroVersionId || p.id_procedimiento || p.id || ''),
          codigoRef: String(p.codigoRef || p.codigo_ref || p.codigo || ''),
          codigo: String(p.codigo || p.codigo_ref || p.codigoRef || ''),
          denominacion: String(p.denominacion || ''),
          categoria: cat,
          tipoLegible: mapearCategoriaTupaHumana(cat),
          monto: montoVal.startsWith('S/') || montoVal.startsWith('Desde') || montoVal.startsWith('Por determinar') || montoVal.startsWith('Gratuito')
            ? montoVal
            : (Number(montoVal) > 0 ? `S/ ${Number(montoVal).toFixed(2)}` : 'Por determinar'),
          plazo: plazoVal,
          requisitos: Array.isArray(p.requisitos) ? p.requisitos.filter((r): r is string => typeof r === 'string') : [],
        };
      });
      catalogoAsistenteCache = mapeados;
      return mapeados;
    }
  } catch {
    throw new Error('No fue posible consultar el Catálogo TUPA en este momento.');
  }

  throw new Error('No fue posible consultar el Catálogo TUPA en este momento.');
}

/**
 * Filtra procedimientos por término sin distinguir mayúsculas ni acentos.
 */
export function buscarProcedimientosEnCatalogo(
  catalogo: readonly ProcedimientoTupaBusqueda[],
  termino: string,
): ProcedimientoTupaBusqueda[] {
  const normTermino = normalizarTextoParaBusqueda(termino);
  if (!normTermino) return [];

  const palabras = normTermino.split(' ').filter(Boolean);

  return catalogo.filter((proc) => {
    const textoBuscable = normalizarTextoParaBusqueda(
      `${proc.denominacion} ${proc.codigoRef} ${proc.codigo} ${proc.categoria} ${proc.tipoLegible}`,
    );
    return palabras.every((palabra) => textoBuscable.includes(palabra));
  });
}

function normalizarTextoParaBusqueda(txt: string): string {
  if (!txt) return '';
  return txt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:;'"()[\]{}/*+\-_\\~`^|<>@#$%&=]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type TipoRequisitoTupa =
  | 'DOCUMENTAL'
  | 'DECLARATIVO'
  | 'FINANCIERO'
  | 'DATO_INTERNO'
  | 'GENERADO_INSTITUCION'
  | 'CONDICIONAL'
  | 'INTERNO'
  | 'AMBIGUO';

export interface DtoAnexoTupa {
  idAnexo: string;
  codigo: string;
  nombre: string;
  descripcion?: string | null;
  version?: string;
  nombreArchivo?: string;
  mimeType?: string;
  tamanoBytes?: number;
  esDescargable?: boolean;
  activo?: boolean;
}

export type EstadoHomologacionRequisito =
  | 'PENDIENTE_HOMOLOGACION'
  | 'HOMOLOGADO'
  | 'HISTORICO'
  | 'ANULADO';

export type EstadoHomologacionCatalogoTupa =
  | 'HOMOLOGADO_CON_ADJUNTOS'
  | 'HOMOLOGADO_SIN_ADJUNTOS'
  | 'PARCIALMENTE_HOMOLOGADO'
  | 'PENDIENTE_HOMOLOGACION'
  | 'SIN_REQUISITOS_REGISTRADOS';

export interface ReglaCondicionalRequisito {
  campo: string;
  operador: 'EQ' | 'NEQ' | 'IN' | 'EXISTS' | 'BOOLEAN';
  valor: unknown;
}

export interface DtoRequisitoTupa {
  idRequisito: string;
  idProcedimiento: string;
  registroVersionId: string | null;
  nombre: string;
  descripcion: string | null;
  tipoRequisito: TipoRequisitoTupa;
  esAnexoDigital: boolean;
  obligatorio: boolean;
  orden: number;
  formatosPermitidos: string;
  activo: boolean;
  fuenteOriginal: string;
  proveniencia?: string;
  estadoHomologacion?: EstadoHomologacionRequisito;
  reglaCondicional?: ReglaCondicionalRequisito | null;
  idAnexo?: string | null;
  anexo?: DtoAnexoTupa | null;
}

export interface DtoRequisitosProcedimiento {
  procedimientoId: string;
  codigoRef: string;
  denominacion: string;
  generaExpediente: boolean;
  totalRequisitos: number;
  totalAnexosDigitales: number;
  totalAnexosObligatorios: number;
  requiereAdjuntosObligatorios?: boolean;
  tienePendientesHomologacion?: boolean;
  confirmadoSinAdjuntosObligatorios?: boolean;
  estadoHomologacionCatalogo?: EstadoHomologacionCatalogoTupa;
  formularioCubreSolicitudPrincipal?: boolean;
  requisitos: DtoRequisitoTupa[];
  anexosDigitales: DtoRequisitoTupa[];
}

export async function obtenerRequisitosProcedimiento(
  identificador: string,
  signal?: AbortSignal,
): Promise<DtoRequisitosProcedimiento> {
  const respuesta = await apiClient.get<DtoRequisitosProcedimiento>(
    `/api/v1/tramites/tupa/procedimientos/${encodeURIComponent(identificador)}/requisitos`,
    { signal },
  );
  return respuesta.data;
}

export function obtenerUrlDescargaAnexoTupa(codigoAnexo: string): string {
  return `/api/v1/tramites/tupa/anexos/${encodeURIComponent(codigoAnexo)}/descargar`;
}

export interface SolicitudDinamicaCiudadanoDto {
  idSolicitud: string;
  codigoSolicitud: string;
  tipoFormulario: string;
  codigoTupa: string;
  denominacion: string;
  nombreSolicitante: string;
  correo: string;
  telefono: string | null;
  montoTotal: number;
  datosFormulario: Record<string, unknown>;
  estado: 'SOLICITADO' | 'EN_REVISION' | 'APROBADO' | 'RECHAZADO' | 'PAGADO' | 'ATENDIDO' | 'CANCELADO';
  observacion: string | null;
  fechaSolicitud: string;
  fechaActualizacion: string;
}

export async function listarMisSolicitudesDinamicas(
  signal?: AbortSignal,
): Promise<SolicitudDinamicaCiudadanoDto[]> {
  const respuesta = await apiClient.get<SolicitudDinamicaCiudadanoDto[]>(
    '/api/v1/tramites/solicitudes-dinamicas/mis-solicitudes',
    { signal },
  );
  return Array.isArray(respuesta.data) ? respuesta.data : [];
}

export async function crearRequisitoTupaAdmin(
  idVersion: string,
  idProcedimiento: string,
  payload: {
    codigo?: string | null;
    nombre: string;
    descripcion?: string | null;
    tipoRequisito: string;
    esAnexoDigital: boolean;
    obligatorio: boolean;
    orden: number;
    estadoHomologacion?: string;
  },
): Promise<DtoRequisitoTupa> {
  const respuesta = await apiClient.post<DtoRequisitoTupa>(
    `/api/v1/admin/tupa/versiones/${encodeURIComponent(idVersion)}/procedimientos/${encodeURIComponent(idProcedimiento)}/requisitos`,
    payload,
  );
  return respuesta.data;
}

export async function actualizarRequisitoTupaAdmin(
  idVersion: string,
  idRequisito: string,
  payload: Partial<{
    nombre: string;
    descripcion: string | null;
    tipoRequisito: string;
    esAnexoDigital: boolean;
    obligatorio: boolean;
    orden: number;
    estadoHomologacion: string;
    activo: boolean;
  }>,
): Promise<DtoRequisitoTupa> {
  const respuesta = await apiClient.patch<DtoRequisitoTupa>(
    `/api/v1/admin/tupa/versiones/${encodeURIComponent(idVersion)}/requisitos/${encodeURIComponent(idRequisito)}`,
    payload,
  );
  return respuesta.data;
}

export async function subirAnexoOficialRequisitoAdmin(
  idVersion: string,
  idRequisito: string,
  payload: {
    codigoAnexo: string;
    nombre: string;
    descripcion?: string | null;
    versionEtiqueta?: string;
    nombreArchivo: string;
    contenidoBase64: string;
  },
): Promise<DtoAnexoTupa> {
  const respuesta = await apiClient.post<DtoAnexoTupa>(
    `/api/v1/admin/tupa/versiones/${encodeURIComponent(idVersion)}/requisitos/${encodeURIComponent(idRequisito)}/anexo`,
    payload,
  );
  return respuesta.data;
}
