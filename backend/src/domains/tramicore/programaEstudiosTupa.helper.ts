/**
 * Reglas deterministas basadas en metadatos TUPA para determinar
 * si un procedimiento o servicio exige asociar un Programa de Estudios
 * (carrera profesional técnica del IESTP "Suiza").
 *
 * Criterios institucionales:
 * - Usa primero los metadatos reales del catálogo TUPA (categoría, unidad responsable,
 *   código de referencia y denominación) sin aplicar una regla genérica a todos los certificados.
 * - Excluye procedimientos comerciales, productivos, internos, pendientes y trámites generales.
 * - Excluye Centro de Idiomas (unidad responsable `CI`, ej. p1-fila-06 Certificado de Inglés)
 *   y unidades administrativo-financieras no académicas (`TES`, `DIR`, `MP`, ej. p4-fila-02 Constancia de No Adeudar).
 * - Excluye trámites documentarios generales de Secretaría Académica no vinculados a carrera
 *   (ej. p5-fila-11 Devolución de Expediente).
 */

export interface CriterioProgramaEstudiosTupa {
  codigoRef?: string | null;
  categoria?: string | null;
  tipoFormulario?: string | null;
  denominacion?: string | null;
  unidadResponsableCodigo?: string | null;
  generaExpediente?: boolean | null;
}

const CATEGORIAS_NO_CARRERA = new Set([
  'SERVICIO_COMERCIAL',
  'BIEN_PRODUCTIVO',
  'OTRO_NO_RADICABLE',
  'ACTUACION_INTERNA',
  'PROCEDIMIENTO_PENDIENTE',
]);

const UNIDADES_NO_CARRERA = new Set(['CI', 'TES', 'DIR', 'MP', 'ADM']);

const UNIDADES_ACADEMICAS_CARRERA = new Set(['SDA', 'SEC_ACAD']);

/**
 * Procedimientos dentro de unidades académicas o mixtas que NO corresponden
 * a una carrera profesional específica ni deben exigir Programa de estudios.
 */
const CODIGOS_EXCLUIDOS_POR_NATURALEZA = new Set([
  'p1-fila-06', // Certificado de Inglés (Centro de Idiomas)
  'p1-fila-07', // Centro de Idiomas (IESTP)
  'p1-fila-08', // Centro de Idiomas (Público general)
  'p1-fila-09', // Examen de Suficiencia de Inglés y/o Portugués
  'p1-fila-10', // CEPRETEC 2026
  'p4-fila-01', // FUT
  'p4-fila-02', // Constancia de No Adeudar (Tesorería)
  'p5-fila-11', // Devolución de Expediente (trámite documentario general de archivo)
  'p6-fila-02', // Acceso a la Información Pública
  'p6-fila-03', // Búsqueda y Duplicados de Boletas / Síllabus / Otros Trámites
]);

function normalizarTextoTupa(valor: string | null | undefined): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

export function requiereProgramaEstudiosTupa(proc: CriterioProgramaEstudiosTupa): boolean {
  const codigoRef = (proc.codigoRef ?? '').trim().toLowerCase();
  const categoria = normalizarTextoTupa(proc.categoria);
  const unidadResponsable = normalizarTextoTupa(proc.unidadResponsableCodigo);
  const denominacion = normalizarTextoTupa(proc.denominacion);

  // 1. Categorías no académicas de carrera / no radicables / pendientes
  if (categoria && CATEGORIAS_NO_CARRERA.has(categoria)) {
    return false;
  }

  // 2. Exclusiones explícitas por código TUPA cuando no corresponde a carrera técnica
  if (codigoRef && CODIGOS_EXCLUIDOS_POR_NATURALEZA.has(codigoRef)) {
    return false;
  }

  // 3. Regla estructural por unidad responsable del procedimiento en OrganiCore
  if (unidadResponsable) {
    if (UNIDADES_NO_CARRERA.has(unidadResponsable)) {
      return false;
    }
    if (!UNIDADES_ACADEMICAS_CARRERA.has(unidadResponsable)) {
      return false;
    }
  }

  // 4. Salvaguarda semántica sobre denominación para distinguir certificados/constancias no vinculados a carrera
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

  // 5. Procedimientos académicos aprobados y servicios académicos en SDA / SEC_ACAD
  if (categoria === 'PROCEDIMIENTO_APROBADO' || categoria === 'SERVICIO_ACADEMICO') {
    return true;
  }

  if (unidadResponsable && UNIDADES_ACADEMICAS_CARRERA.has(unidadResponsable)) {
    return true;
  }

  const tipoFormulario = normalizarTextoTupa(proc.tipoFormulario);
  if (tipoFormulario === 'ACADEMICO') {
    return true;
  }

  return false;
}
