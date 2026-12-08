/** Contrato publicado por GET /api/v1/tramites/tupa. */

export interface FuenteTupa {
  readonly nombre: string;
  readonly documentoSha256: string;
  readonly pagina: number;
  readonly referenciaFila: string;
}

export interface VersionTupa {
  readonly etiqueta: string | null;
  readonly revision: number;
  readonly vigenciaDesde: string | null;
  readonly vigenciaHasta: string | null;
}

export interface VigenciaTupa {
  readonly desde: string | null;
  readonly hasta: string | null;
}

export interface ProcedimientoTupaApi {
  readonly registroVersionId: string;
  readonly codigoExterno: string | null;
  readonly codigo: string | null;
  readonly codigoRef?: string | null;
  readonly denominacion: string;
  readonly categoria?: string | null;
  readonly tipoFormulario?: string | null;
  readonly unidadResponsableCodigo?: string | null;
  readonly unidadResponsableNombre?: string | null;
  readonly unidadResolutivaCodigo?: string | null;
  readonly requiereProgramaEstudios?: boolean;
  readonly generaExpediente?: boolean | null;
  readonly admiteRadicacionSigd?: boolean;
  readonly modalidadAtencion?: 'TRAMITE_CUT' | 'SOLICITUD_ACADEMICA' | 'SOLICITUD_COMERCIAL' | 'PRESENCIAL_DIRECTO' | 'USO_INTERNO' | 'NO_HABILITADO';
  readonly habilitadoDigital?: boolean;
  readonly permiteSolicitudSinCuenta?: boolean;
  readonly canalAtencion?: string | null;
  readonly motivoNoHabilitado?: string | null;
  readonly plazo?: string | null;
  readonly monto: string | null;
  readonly requisitos: readonly string[] | null;
  readonly fuente: FuenteTupa;
  readonly pagina: number;
  readonly revision: number;
  readonly vigencia: VigenciaTupa;
  readonly vigenciaDesde: string | null;
  readonly vigenciaHasta: string | null;
  readonly version: VersionTupa;
  readonly estadoValidacion: 'APROBADO' | 'PENDIENTE_VALIDACION';
  readonly estado: 'APROBADO' | 'PENDIENTE_VALIDACION';
  readonly referenciaAprobacion: string;
  readonly id: string;
}

export interface ProgramaEstudioOficialItem {
  readonly codigo: string;
  readonly nombreOficial: string;
}

/**
 * Catálogo oficial vigente de las 11 carreras profesionales del IESTP "Suiza"
 * (respaldo sincronizado con sigd_org.programa_estudio en caso la API aún no responda).
 */
export const PROGRAMAS_ESTUDIO_OFICIALES: readonly ProgramaEstudioOficialItem[] = [
  { codigo: 'ADE', nombreOficial: 'Administración de Empresas' },
  { codigo: 'AOT', nombreOficial: 'Administración de Operaciones Turísticas' },
  { codigo: 'ASAD', nombreOficial: 'Asistencia Administrativa' },
  { codigo: 'CCIV', nombreOficial: 'Construcción Civil' },
  { codigo: 'CONT', nombreOficial: 'Contabilidad' },
  { codigo: 'DSI', nombreOficial: 'Desarrollo de Sistemas de Información' },
  { codigo: 'EIND', nombreOficial: 'Electricidad Industrial' },
  { codigo: 'ENF', nombreOficial: 'Enfermería Técnica' },
  { codigo: 'MAUT', nombreOficial: 'Mecatrónica Automotriz' },
  { codigo: 'MFOR', nombreOficial: 'Manejo Forestal' },
  { codigo: 'PAGR', nombreOficial: 'Producción Agropecuaria' },
] as const;

const CATEGORIAS_NO_CARRERA_FE = new Set([
  'SERVICIO_COMERCIAL',
  'BIEN_PRODUCTIVO',
  'OTRO_NO_RADICABLE',
  'ACTUACION_INTERNA',
  'PROCEDIMIENTO_PENDIENTE',
]);

const UNIDADES_NO_CARRERA_FE = new Set(['CI', 'TES', 'DIR', 'MP', 'ADM']);
const UNIDADES_ACADEMICAS_CARRERA_FE = new Set(['SDA', 'SEC_ACAD']);
const CODIGOS_EXCLUIDOS_PROGRAMA_FE = new Set([
  'p1-fila-06',
  'p1-fila-07',
  'p1-fila-08',
  'p1-fila-09',
  'p1-fila-10',
  'p4-fila-01',
  'p4-fila-02',
  'p5-fila-11',
  'p6-fila-02',
  'p6-fila-03',
]);

function normalizarTextoMeta(valor?: string | null): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

/**
 * Determina si un procedimiento TUPA seleccionado requiere capturar Programa de estudios.
 * Prioriza el booleano oficial emitido por backend (`requiereProgramaEstudios`) y aplica
 * las mismas reglas de metadatos TUPA cuando un fixture parcial omite dicho campo.
 */
export function requiereProgramaEstudiosProcedimiento(
  proc?: Partial<
    Pick<
      ProcedimientoTupaApi,
      | 'requiereProgramaEstudios'
      | 'codigoRef'
      | 'codigo'
      | 'codigoExterno'
      | 'categoria'
      | 'tipoFormulario'
      | 'unidadResponsableCodigo'
      | 'denominacion'
      | 'fuente'
    >
  > | null,
): boolean {
  if (!proc) return false;
  if (typeof proc.requiereProgramaEstudios === 'boolean') {
    return proc.requiereProgramaEstudios;
  }

  const codigoRef = (
    proc.codigoRef ||
    proc.fuente?.referenciaFila ||
    proc.codigo ||
    proc.codigoExterno ||
    ''
  )
    .trim()
    .toLowerCase();
  const categoria = normalizarTextoMeta(proc.categoria);
  const unidadResponsable = normalizarTextoMeta(proc.unidadResponsableCodigo);
  const denominacion = normalizarTextoMeta(proc.denominacion);

  if (categoria && CATEGORIAS_NO_CARRERA_FE.has(categoria)) {
    return false;
  }
  if (codigoRef && CODIGOS_EXCLUIDOS_PROGRAMA_FE.has(codigoRef)) {
    return false;
  }
  if (unidadResponsable) {
    if (UNIDADES_NO_CARRERA_FE.has(unidadResponsable)) return false;
    if (!UNIDADES_ACADEMICAS_CARRERA_FE.has(unidadResponsable)) return false;
  }
  if (
    denominacion &&
    (denominacion.includes('CERTIFICADO DE INGLES') ||
      denominacion.includes('CENTRO DE IDIOMAS') ||
      denominacion.includes('SUFICIENCIA DE INGLES') ||
      denominacion.includes('CONSTANCIA DE NO ADEUDAR') ||
      denominacion.includes('DEVOLUCION DE EXPEDIENTE') ||
      denominacion.includes('CEPRETEC') ||
      denominacion.includes('ACCESO A LA INFORMACION') ||
      denominacion.startsWith('ALQUILER') ||
      denominacion.startsWith('VENTA DE '))
  ) {
    return false;
  }

  if (
    categoria === 'PROCEDIMIENTO_APROBADO' ||
    categoria === 'SERVICIO_ACADEMICO' ||
    (unidadResponsable && UNIDADES_ACADEMICAS_CARRERA_FE.has(unidadResponsable)) ||
    normalizarTextoMeta(proc.tipoFormulario) === 'ACADEMICO'
  ) {
    return true;
  }

  return Boolean(codigoRef);
}

/** Modelo normalizado para la UI. registroVersionId es el único identificador de selección. */
export interface ProcedimientoTupa
  extends Omit<ProcedimientoTupaApi, 'requisitos' | 'vigencia' | 'categoria' | 'tipoFormulario'> {
  readonly requisitos: readonly string[];
  readonly vigencia: VigenciaTupa | null;
  readonly categoria?: string;
  readonly tipoFormulario?: string;
}

const UUID_CANONICO = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function esCadenaONull(valor: unknown): valor is string | null {
  return valor === null || typeof valor === 'string';
}

function esEntero(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor);
}

function esFuente(valor: unknown): valor is FuenteTupa {
  return esObjeto(valor)
    && typeof valor.nombre === 'string'
    && typeof valor.documentoSha256 === 'string'
    && SHA256.test(valor.documentoSha256)
    && esEntero(valor.pagina)
    && typeof valor.referenciaFila === 'string';
}

function esVersion(valor: unknown): valor is VersionTupa {
  return esObjeto(valor)
    && esCadenaONull(valor.etiqueta)
    && esEntero(valor.revision)
    && esCadenaONull(valor.vigenciaDesde)
    && esCadenaONull(valor.vigenciaHasta);
}

function esVigencia(valor: unknown): valor is VigenciaTupa {
  return esObjeto(valor) && esCadenaONull(valor.desde) && esCadenaONull(valor.hasta);
}

export function esUuidCanonico(valor: unknown): valor is string {
  return typeof valor === 'string' && UUID_CANONICO.test(valor);
}

export const esRegistroVersionIdValido = esUuidCanonico;

/**
 * Valida el DTO real sin aceptar alias, índices, códigos sintéticos ni envolturas legadas.
 * Una fila inválida se excluye; nunca se sustituye por un mock.
 */
export function adaptarProcedimientoTupa(
  raw: unknown,
  opciones?: { permitirCatalogoCompleto?: boolean },
): ProcedimientoTupa | null {
  if (!esObjeto(raw)) return null;
  if (!esRegistroVersionIdValido(raw.registroVersionId)) return null;
  if (typeof raw.denominacion !== 'string' || raw.denominacion.trim().length === 0) return null;
  if (!esCadenaONull(raw.codigoExterno) || !esCadenaONull(raw.codigo)) return null;
  if (!esCadenaONull(raw.monto)) return null;
  if (raw.requisitos !== null && (!Array.isArray(raw.requisitos) || !raw.requisitos.every((r) => typeof r === 'string'))) return null;
  if (!esFuente(raw.fuente) || !esVersion(raw.version) || !esVigencia(raw.vigencia)) return null;
  if (!esEntero(raw.pagina) || !esEntero(raw.revision)) return null;
  if (!esCadenaONull(raw.vigenciaDesde) || !esCadenaONull(raw.vigenciaHasta)) return null;
  if (opciones?.permitirCatalogoCompleto) {
    if (
      (raw.estadoValidacion !== 'APROBADO' && raw.estadoValidacion !== 'PENDIENTE_VALIDACION') ||
      (raw.estado !== 'APROBADO' && raw.estado !== 'PENDIENTE_VALIDACION')
    ) {
      return null;
    }
  } else {
    if (raw.estadoValidacion !== 'APROBADO' || raw.estado !== 'APROBADO') return null;
  }
  if (typeof raw.referenciaAprobacion !== 'string' || typeof raw.id !== 'string') return null;
  if (raw.id !== raw.registroVersionId && raw.id !== raw.codigoRef && raw.id !== raw.codigo) return null;

  const vigencia = raw.vigencia.desde === null && raw.vigencia.hasta === null
    ? null
    : raw.vigencia;

  const modalidadValida =
    raw.modalidadAtencion === 'TRAMITE_CUT' ||
    raw.modalidadAtencion === 'SOLICITUD_ACADEMICA' ||
    raw.modalidadAtencion === 'SOLICITUD_COMERCIAL' ||
    raw.modalidadAtencion === 'PRESENCIAL_DIRECTO' ||
    raw.modalidadAtencion === 'USO_INTERNO' ||
    raw.modalidadAtencion === 'NO_HABILITADO'
      ? raw.modalidadAtencion
      : undefined;

  return {
    registroVersionId: raw.registroVersionId,
    codigoExterno: raw.codigoExterno,
    codigo: raw.codigo,
    codigoRef: typeof raw.codigoRef === 'string' ? raw.codigoRef : null,
    denominacion: raw.denominacion.trim(),
    categoria: typeof raw.categoria === 'string' ? raw.categoria : undefined,
    tipoFormulario: typeof raw.tipoFormulario === 'string' ? raw.tipoFormulario : undefined,
    unidadResponsableCodigo: typeof raw.unidadResponsableCodigo === 'string' ? raw.unidadResponsableCodigo : null,
    unidadResponsableNombre: typeof raw.unidadResponsableNombre === 'string' ? raw.unidadResponsableNombre : null,
    unidadResolutivaCodigo: typeof raw.unidadResolutivaCodigo === 'string' ? raw.unidadResolutivaCodigo : null,
    requiereProgramaEstudios:
      typeof raw.requiereProgramaEstudios === 'boolean' ? raw.requiereProgramaEstudios : undefined,
    generaExpediente: typeof raw.generaExpediente === 'boolean' ? raw.generaExpediente : raw.generaExpediente === null ? null : undefined,
    admiteRadicacionSigd: typeof raw.admiteRadicacionSigd === 'boolean' ? raw.admiteRadicacionSigd : undefined,
    modalidadAtencion: modalidadValida,
    habilitadoDigital: typeof raw.habilitadoDigital === 'boolean' ? raw.habilitadoDigital : undefined,
    permiteSolicitudSinCuenta:
      typeof raw.permiteSolicitudSinCuenta === 'boolean' ? raw.permiteSolicitudSinCuenta : undefined,
    canalAtencion: typeof raw.canalAtencion === 'string' ? raw.canalAtencion : null,
    motivoNoHabilitado: typeof raw.motivoNoHabilitado === 'string' ? raw.motivoNoHabilitado : null,
    plazo: typeof raw.plazo === 'string' ? raw.plazo : null,
    monto: raw.monto,
    requisitos: raw.requisitos ?? [],
    fuente: raw.fuente,
    pagina: raw.pagina,
    revision: raw.revision,
    vigencia,
    vigenciaDesde: raw.vigenciaDesde,
    vigenciaHasta: raw.vigenciaHasta,
    version: raw.version,
    estadoValidacion: raw.estadoValidacion,
    estado: raw.estado,
    referenciaAprobacion: raw.referenciaAprobacion,
    id: raw.id,
  };
}
