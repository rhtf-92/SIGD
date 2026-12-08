import crypto from 'node:crypto';

/**
 * Contrato conceptual provisional de consulta académica de solo lectura (Fase B).
 *
 * IMPORTANTE:
 * - Ninguno de los campos de detalle institucional (`matricula`, `unidadDidactica`,
 *   `actaReferencia`) constituye todavía un esquema definitivo mientras el IESTP Suiza
 *   no proporcione su fuente autoritativa oficial.
 * - Prohibido utilizar datos sintéticos de laboratorio (`DEMO_SINTETICA_LAB`) como
 *   respaldo de este contrato oficial.
 */

export type AcademicRecordProviderStatus =
  | 'NO_INTEGRADO'
  | 'ESTUDIANTE_NO_ENCONTRADO'
  | 'IDENTIDAD_INCOMPATIBLE'
  | 'HISTORIAL_INCOMPLETO'
  | 'DATOS_SIN_EVIDENCIA_SUFICIENTE'
  | 'ERROR_CONSULTA'
  | 'VERIFICABLE';

export interface AcademicEstudianteSnapshot {
  documentoTipo: 'DNI' | 'CE' | 'PASAPORTE' | string;
  documentoNumero: string;
  codigoEstudiante: string | null;
  codigoRegistra: string | null;
  nombreCompleto: string;
}

export interface AcademicProgramaPlanSnapshot {
  programaCodigo: string | null;
  codigoModular: string | null;
  nombreOficial: string;
  planEstudios: string | null;
  nivelFormacion: string | null;
  duracionSemestres: number | null;
}

export interface AcademicMatriculaPeriodoSnapshot {
  periodoAcademico: string;
  semestre: string;
  situacionMatricula: string;
  fechaMatricula?: string | null;
}

export interface AcademicActaReferenciaSnapshot {
  actaId: string;
  numeroActa: string;
  fechaActa: string | null;
  origenFuente: string;
  hashIntegridad?: string | null;
}

export interface AcademicUnidadDidacticaNotaSnapshot {
  periodoAcademico: string;
  semestre: string;
  codigoUnidad?: string | null;
  unidadDidactica: string;
  creditos: number | null;
  calificacion: string | number | null;
  estadoAprobacion: 'APROBADO' | 'CONVALIDADO' | 'DESAPROBADO' | 'PENDIENTE' | string;
  actaReferencia: AcademicActaReferenciaSnapshot | null;
}

export interface AcademicRecordSnapshot {
  estudiante: AcademicEstudianteSnapshot;
  programaPlan: AcademicProgramaPlanSnapshot;
  matriculas: AcademicMatriculaPeriodoSnapshot[];
  unidadesDidacticas: AcademicUnidadDidacticaNotaSnapshot[];
  semestresConcluidos: number[];
  creditosAprobadosTotal: number | null;
  actasRespaldo: AcademicActaReferenciaSnapshot[];
  situacionAcademica: string | null;
  consultadoEn: string;
}

export interface AcademicRecordConsultaQuery {
  expedienteId: string;
  solicitantePersonaId: string;
  documentoTipo?: string | null;
  documentoNumero: string | null;
  programaCodigo?: string | null;
  programaNombre?: string | null;
  actorUsuarioId: string;
  actorAreaCodigo?: string | null;
}

export interface AcademicRecordConsultationResult {
  status: AcademicRecordProviderStatus;
  esFuenteOficial: boolean;
  fuenteCodigo: string;
  mensaje: string;
  datosFaltantes: string[];
  snapshotHashSha256: string | null;
  registro: AcademicRecordSnapshot | null;
}

export interface IAcademicRecordProvider {
  readonly codigoProveedor: string;
  readonly esFuenteOficial: boolean;
  consultarExpedienteAcademico(
    query: AcademicRecordConsultaQuery,
  ): Promise<AcademicRecordConsultationResult>;
}

const FALTANTES_NO_INTEGRADO: readonly string[] = [
  'Sistema académico / actas de notas no integrado',
  'Periodo académico oficial cursado',
  'Semestres y unidades didácticas cursadas',
  'Calificaciones verificables y créditos aprobados',
  'Código de estudiante / registro MINEDU',
];

function normalizarDocumento(valor?: string | null): string {
  return String(valor ?? '')
    .trim()
    .replace(/[-\s]/g, '')
    .toUpperCase();
}

export function calcularHashSnapshotAcademico(registro: AcademicRecordSnapshot | null): string | null {
  if (!registro) return null;
  return crypto.createHash('sha256').update(JSON.stringify(registro), 'utf8').digest('hex');
}

/**
 * Proveedor por defecto cuando aún no existe conexión oficial autorizada por el instituto.
 * Siempre responde `NO_INTEGRADO` sin conectarse a fuentes externas ni fabricar datos.
 */
export class NullAcademicRecordProvider implements IAcademicRecordProvider {
  readonly codigoProveedor = 'NULL_ACADEMIC_PROVIDER';
  readonly esFuenteOficial = false;

  async consultarExpedienteAcademico(
    _query: AcademicRecordConsultaQuery,
  ): Promise<AcademicRecordConsultationResult> {
    return {
      status: 'NO_INTEGRADO',
      esFuenteOficial: false,
      fuenteCodigo: this.codigoProveedor,
      mensaje:
        'Sistema académico oficial no integrado. Se requiere contrato institucional y fuente autoritativa del IESTP Suiza.',
      datosFaltantes: [...FALTANTES_NO_INTEGRADO],
      snapshotHashSha256: null,
      registro: null,
    };
  }
}

const ESTADOS_ACADEMICOS_VALIDOS = new Set<AcademicRecordProviderStatus>([
  'NO_INTEGRADO',
  'ESTUDIANTE_NO_ENCONTRADO',
  'IDENTIDAD_INCOMPATIBLE',
  'HISTORIAL_INCOMPLETO',
  'DATOS_SIN_EVIDENCIA_SUFICIENTE',
  'ERROR_CONSULTA',
  'VERIFICABLE',
]);

/**
 * Evalúa de manera fail-closed una consulta académica contra un proveedor dado.
 * Garantías:
 * - Captura fallos técnicos como `ERROR_CONSULTA` (jamás los convierte en aprobación).
 * - Rechaza identidad por semejanza de nombres: exige coincidencia exacta de documento.
 * - Impide aceptar como `VERIFICABLE` cualquier dato DEMO o carente de actas/notas/créditos.
 */
export async function consultarAcademicoFailClosed(
  provider: IAcademicRecordProvider,
  query: AcademicRecordConsultaQuery,
): Promise<AcademicRecordConsultationResult> {
  const docEsperado = normalizarDocumento(query.documentoNumero);
  if (!docEsperado) {
    return {
      status: 'DATOS_SIN_EVIDENCIA_SUFICIENTE',
      esFuenteOficial: false,
      fuenteCodigo: provider.codigoProveedor,
      mensaje: 'El expediente no registra documento oficial de identidad para cotejar el historial académico.',
      datosFaltantes: ['Documento oficial de identidad del estudiante'],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  let raw: AcademicRecordConsultationResult;
  try {
    raw = await provider.consultarExpedienteAcademico(query);
  } catch (err) {
    const detalle = err instanceof Error && err.message ? err.message : 'Fallo de consulta externa';
    return {
      status: 'ERROR_CONSULTA',
      esFuenteOficial: false,
      fuenteCodigo: provider.codigoProveedor,
      mensaje: `Error al consultar la fuente académica: ${detalle}`,
      datosFaltantes: [...FALTANTES_NO_INTEGRADO],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  if (!raw || typeof raw !== 'object' || !ESTADOS_ACADEMICOS_VALIDOS.has(raw.status)) {
    return {
      status: 'ERROR_CONSULTA',
      esFuenteOficial: false,
      fuenteCodigo: provider.codigoProveedor,
      mensaje: 'La fuente académica devolvió una respuesta inválida o no determinística.',
      datosFaltantes: [...FALTANTES_NO_INTEGRADO],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  if (raw.status !== 'VERIFICABLE') {
    return {
      ...raw,
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      datosFaltantes: Array.isArray(raw.datosFaltantes) ? raw.datosFaltantes : [...FALTANTES_NO_INTEGRADO],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  // Aun si el proveedor responde 'VERIFICABLE', verificar estrictamente procedencia oficial e integridad
  if (!provider.esFuenteOficial || !raw.esFuenteOficial) {
    return {
      status: 'NO_INTEGRADO',
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      mensaje: 'El proveedor consultado no está acreditado como fuente académica oficial.',
      datosFaltantes: [...FALTANTES_NO_INTEGRADO],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  if (!raw.registro || !raw.registro.estudiante) {
    return {
      status: 'HISTORIAL_INCOMPLETO',
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      mensaje: 'La respuesta académica oficial no contiene registro verificable del estudiante.',
      datosFaltantes: [...FALTANTES_NO_INTEGRADO],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  const docDevuelto = normalizarDocumento(raw.registro.estudiante.documentoNumero);
  if (!docDevuelto || docDevuelto !== docEsperado) {
    return {
      status: 'IDENTIDAD_INCOMPATIBLE',
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      mensaje:
        'Incompatibilidad de identidad: el documento de identidad del historial académico no coincide con el titular del expediente.',
      datosFaltantes: ['Correspondencia exacta de identidad documento-expediente'],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  const codigoEst = (raw.registro.estudiante.codigoEstudiante ?? '').trim();
  const codigoReg = (raw.registro.estudiante.codigoRegistra ?? '').trim();
  if (!codigoEst && !codigoReg) {
    return {
      status: 'DATOS_SIN_EVIDENCIA_SUFICIENTE',
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      mensaje: 'El registro carece de código institucional de estudiante o código REGISTRA verificable.',
      datosFaltantes: ['Código de estudiante / registro MINEDU'],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  const unidades = Array.isArray(raw.registro.unidadesDidacticas) ? raw.registro.unidadesDidacticas : [];
  const matriculas = Array.isArray(raw.registro.matriculas) ? raw.registro.matriculas : [];
  const actas = Array.isArray(raw.registro.actasRespaldo) ? raw.registro.actasRespaldo : [];
  const codMod = (raw.registro.programaPlan?.codigoModular ?? '').trim();

  if (!codMod || matriculas.length === 0 || unidades.length === 0) {
    return {
      status: 'HISTORIAL_INCOMPLETO',
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      mensaje:
        'El historial académico está incompleto (faltan matrículas por periodo, unidades didácticas o código modular del programa).',
      datosFaltantes: [
        ...(!codMod ? ['Código modular oficial del programa'] : []),
        ...(matriculas.length === 0 ? ['Matrículas por periodo académico'] : []),
        ...(unidades.length === 0 ? ['Unidades didácticas y calificaciones'] : []),
      ],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  const unidadesSinEvidencia = unidades.some(
    (u) =>
      u.calificacion === null ||
      u.calificacion === undefined ||
      String(u.calificacion).trim() === '' ||
      u.creditos === null ||
      u.creditos === undefined ||
      (!u.actaReferencia?.numeroActa?.trim() && actas.length === 0),
  );

  if (actas.length === 0 || unidadesSinEvidencia) {
    return {
      status: 'DATOS_SIN_EVIDENCIA_SUFICIENTE',
      esFuenteOficial: false,
      fuenteCodigo: raw.fuenteCodigo || provider.codigoProveedor,
      mensaje:
        'Los datos académicos carecen de actas de evaluación de respaldo, calificaciones o créditos verificables en cada unidad didáctica.',
      datosFaltantes: ['Actas de evaluación y respaldo documental verificable por unidad didáctica'],
      snapshotHashSha256: null,
      registro: null,
    };
  }

  return {
    ...raw,
    esFuenteOficial: true,
    snapshotHashSha256: raw.snapshotHashSha256 ?? calcularHashSnapshotAcademico(raw.registro),
  };
}
