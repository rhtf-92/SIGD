import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned, validarMagicBytes } from '../../core/storage/s3-storage.service.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { a4GeneratorService, type EtiquetaFirmanteDigitalLayout } from './a4Generator.service.js';
import {
  construirUrlVerificacionPublica,
  generarCvdUnicoSeguro,
  generarQrVerificacionPng,
} from './cvdGenerator.service.js';
import type { BloqueResolucion, ContenidoResolucion } from './types.js';
import { cargarInsigniaSuizaPng } from '../tramicore/futPdf.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import { asegurarHistorialAcademicoDemoSiCorresponde } from './historialAcademicoDemo.service.js';
import { resolverDestinatarioTitularCertificado } from './certificadoDigitalizado.shared.js';
import {
  esPendienteDeFirmaDelActor,
  formatearEtiquetaFirmanteInstitucional,
  reconstruirPlanFirmasDesdeEventos,
  resolverPlanFirmantesOrganicore,
  type ActorFlujoDocumental,
  type FirmantePlanDTO,
} from './flujoDocumental.service.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export const CODIGOS_PROCEDIMIENTO_CERTIFICADO_ESTUDIOS = ['SUZ26-034', 'SUZ26-035'] as const;
export const CODIGO_CANONICO_CERTIFICADO_ESTUDIOS = 'SUZ26-035';
export const PROCEDIMIENTO_ID_CERTIFICADO_ESTUDIOS = '3443d0c0-ebaf-48d2-a4d0-2c32ec1fc6dd';
const LEYENDA_ACADEMICA_PIE = 'Documento de demostración académica — Sin validez institucional oficial';

function obtenerInsigniaSuizaPng(): Uint8Array | undefined {
  return cargarInsigniaSuizaPng() ?? undefined;
}

export function construirEtiquetasFirmantesCertificadoEstudios(
  programaEstudios: string,
): EtiquetaFirmanteDigitalLayout[] {
  return [
    {
      orden: 1,
      cargo: 'Coordinador(a) del Programa de Estudios',
      subtitulo: programaEstudios.trim() || 'Programa de Estudios',
      motivo: 'Conformidad académica',
    },
    {
      orden: 2,
      cargo: 'Director(a) General',
      subtitulo: 'IESTP Público "Suiza"',
      motivo: 'Aprobación del certificado académico',
    },
  ];
}

function normalizarTextoIdentidad(valor: string | null | undefined): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(sr|sra|srta|dr|dra|lic|ing|tec|mg|prof)\.?/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizarDocumentoSoloDigitos(valor: string | null | undefined): string {
  return (valor ?? '').replace(/\D+/g, '');
}

function normalizarNombrePrograma(valor: string | null | undefined): string {
  return (valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/^COORDINACION\s+(DE\s+)?/, '')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nombresCoincidenConOrdenFlexible(nombreA: string, nombreB: string): boolean {
  const normA = normalizarTextoIdentidad(nombreA);
  const normB = normalizarTextoIdentidad(nombreB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const tokensA = normA.split(' ').filter(Boolean).sort();
  const tokensB = normB.split(' ').filter(Boolean).sort();
  if (tokensA.length !== tokensB.length || tokensA.length < 2) return false;
  return tokensA.every((tok, idx) => tok === tokensB[idx]);
}

export function validarCorrespondenciaIdentidadAcademica(
  solicitante: {
    id: string;
    nombre: string;
    documento: string | null;
    documentosAlternativos?: readonly string[];
  },
  registro: { personaId: string | null; apellidosNombres: string; numeroDocumentoIdentidad: string },
): { consistente: boolean; motivos: string[] } {
  const motivos: string[] = [];

  if (registro.personaId && registro.personaId !== solicitante.id) {
    motivos.push(
      `La persona vinculada al registro académico (${registro.personaId}) no coincide con el solicitante del expediente (${solicitante.id}).`,
    );
  }

  const documentosValidos = new Set(
    [solicitante.documento, ...(solicitante.documentosAlternativos ?? [])]
      .map((doc) => normalizarDocumentoSoloDigitos(doc))
      .filter((doc) => doc.length > 0),
  );
  const dniSolicitante = normalizarDocumentoSoloDigitos(solicitante.documento);
  const dniRegistro = normalizarDocumentoSoloDigitos(registro.numeroDocumentoIdentidad);
  if (documentosValidos.size === 0 || !dniRegistro || !documentosValidos.has(dniRegistro)) {
    motivos.push(
      `El DNI del solicitante (${dniSolicitante || 'NO REGISTRADO'}) no coincide con el DNI del registro académico (${dniRegistro || 'NO REGISTRADO'}).`,
    );
  }

  if (!nombresCoincidenConOrdenFlexible(solicitante.nombre, registro.apellidosNombres)) {
    motivos.push(
      `El titular del expediente (${solicitante.nombre}) no coincide con el titular del registro académico (${registro.apellidosNombres}).`,
    );
  }

  return {
    consistente: motivos.length === 0,
    motivos,
  };
}

export interface EvaluacionCondicionesAcademicas {
  semestresAprobadosCount: number;
  unidadesDidacticasTotal: number;
  unidadesDidacticasAprobadas: number;
  unidadesDidacticasDesaprobadas: number;
  programaCoincideConExpediente: boolean;
  aptoParaCertificacion: boolean;
  motivosNoApto: string[];
}

export function evaluarCondicionesAcademicasCertificado(
  registro: {
    programaId: string | null;
    programaEstudios: string;
    programaNombreOficial?: string | null;
    totalSemestres: number;
    semestresAprobados: readonly SemestreAcreditado[];
    horasAcademicasTotales: number;
    creditosTotales: number;
    promedioFinal: number;
    notaMinimaAprobatoria: number;
    culminado: boolean;
    aprobado: boolean;
    estadoAcademico: 'CULMINADO_APROBADO' | 'INCOMPLETO' | 'DESAPROBADO' | 'ANULADO';
  },
  contexto: {
    programaSolicitadoId?: string | null;
    programaSolicitadoNombre?: string | null;
    identidadConsistente: boolean;
    detalleInconsistenciaIdentidad?: string | null;
  },
): EvaluacionCondicionesAcademicas {
  const motivosNoApto: string[] = [];
  const notaMinima = Number.isFinite(registro.notaMinimaAprobatoria) && registro.notaMinimaAprobatoria > 0
    ? registro.notaMinimaAprobatoria
    : 13;

  let unidadesDidacticasTotal = 0;
  let unidadesDidacticasAprobadas = 0;
  let unidadesDidacticasDesaprobadas = 0;

  const semestresAprobadosUnicos = new Set<string>();
  const semestresDesaprobados: string[] = [];

  for (let idx = 0; idx < registro.semestresAprobados.length; idx += 1) {
    const sem = registro.semestresAprobados[idx];
    const claveSemestre = (sem.semestre || String(idx + 1)).trim().toUpperCase();
    const asignaturas = Array.isArray(sem.asignaturas) ? sem.asignaturas : [];
    let tieneUnidadDesaprobada = false;

    for (const asig of asignaturas) {
      unidadesDidacticasTotal += 1;
      const estadoAsig = (asig.estado || '').trim().toUpperCase();
      const aprobada =
        estadoAsig !== 'DESAPROBADO' &&
        estadoAsig !== 'REPROBADO' &&
        estadoAsig !== 'RETIRADO' &&
        Number(asig.nota) >= notaMinima;
      if (aprobada) {
        unidadesDidacticasAprobadas += 1;
      } else {
        unidadesDidacticasDesaprobadas += 1;
        tieneUnidadDesaprobada = true;
      }
    }

    const condicionSem = (sem.condicion || 'APROBADO').toUpperCase();
    const semestreAprobado =
      condicionSem !== 'DESAPROBADO' &&
      Number(sem.promedioSemestre) >= notaMinima &&
      !tieneUnidadDesaprobada;

    if (semestreAprobado) {
      semestresAprobadosUnicos.add(claveSemestre);
    } else {
      semestresDesaprobados.push(sem.semestre || `#${idx + 1}`);
    }
  }

  const semestresAprobadosCount = semestresAprobadosUnicos.size;

  let programaCoincideConExpediente = true;
  if (contexto.programaSolicitadoId && registro.programaId) {
    programaCoincideConExpediente = registro.programaId === contexto.programaSolicitadoId;
  } else if (contexto.programaSolicitadoNombre) {
    const solNorm = normalizarNombrePrograma(contexto.programaSolicitadoNombre);
    const regNorm = normalizarNombrePrograma(registro.programaNombreOficial || registro.programaEstudios);
    if (solNorm && regNorm) {
      programaCoincideConExpediente = solNorm === regNorm || regNorm.includes(solNorm) || solNorm.includes(regNorm);
    }
  }

  if (!contexto.identidadConsistente) {
    motivosNoApto.push(
      contexto.detalleInconsistenciaIdentidad ||
      'La identidad del solicitante no coincide con el titular del historial académico.',
    );
  }
  if (!programaCoincideConExpediente) {
    motivosNoApto.push(
      `El historial corresponde a '${registro.programaNombreOficial || registro.programaEstudios}', distinto a la carrera solicitada (${contexto.programaSolicitadoNombre || 'programa del expediente'}).`,
    );
  }
  if (registro.estadoAcademico !== 'CULMINADO_APROBADO') {
    motivosNoApto.push(`El estado académico registrado es '${registro.estadoAcademico}' (se requiere 'CULMINADO_APROBADO').`);
  }
  if (!registro.culminado) {
    motivosNoApto.push('El plan de estudios no figura como culminado.');
  }
  if (!registro.aprobado) {
    motivosNoApto.push('El historial académico no figura como aprobado.');
  }
  if (registro.totalSemestres !== 6 || semestresAprobadosCount !== 6) {
    motivosNoApto.push(
      `Se requieren 6 semestres culminados y aprobados; el historial acredita ${semestresAprobadosCount} semestre(s) aprobado(s) de ${registro.totalSemestres} registrado(s).`,
    );
  }
  if (semestresDesaprobados.length > 0) {
    motivosNoApto.push(`Semestre(s) no aprobado(s) o con promedio inferior a ${notaMinima.toFixed(2)}: ${semestresDesaprobados.join(', ')}.`);
  }
  if (unidadesDidacticasDesaprobadas > 0) {
    motivosNoApto.push(`Registra ${unidadesDidacticasDesaprobadas} unidad(es) didáctica(s) desaprobada(s) o por debajo de la nota mínima (${notaMinima.toFixed(2)}).`);
  }
  if (Number(registro.promedioFinal) < notaMinima) {
    motivosNoApto.push(`El promedio ponderado final (${Number(registro.promedioFinal).toFixed(2)}) es inferior a la nota mínima aprobatoria (${notaMinima.toFixed(2)}).`);
  }
  if (Number(registro.creditosTotales) <= 0 || Number(registro.horasAcademicasTotales) <= 0) {
    motivosNoApto.push('El historial académico no registra créditos u horas lectivas válidas.');
  }

  return {
    semestresAprobadosCount,
    unidadesDidacticasTotal,
    unidadesDidacticasAprobadas,
    unidadesDidacticasDesaprobadas,
    programaCoincideConExpediente,
    aptoParaCertificacion: motivosNoApto.length === 0,
    motivosNoApto,
  };
}

function formatearEtiquetaProcedimientoTupa(
  codigoProcedimiento: string | null | undefined,
  tupaFuente?: unknown,
): string {
  const codigoCanonico = (codigoProcedimiento ?? '').trim() || CODIGO_CANONICO_CERTIFICADO_ESTUDIOS;
  let codigoVisible: string | null = null;
  if (tupaFuente && typeof tupaFuente === 'object') {
    const tf = tupaFuente as Record<string, unknown>;
    if (typeof tf.codigoVisible === 'string' && tf.codigoVisible.trim()) {
      codigoVisible = tf.codigoVisible.trim();
    }
  }
  if (codigoCanonico === 'SUZ26-035' && codigoVisible && codigoVisible !== codigoCanonico) {
    return `TUPA ${codigoCanonico} (Ítem ${codigoVisible.replace(/^SUZ26-/, '')})`;
  }
  return `TUPA ${codigoCanonico}`;
}

export interface AsignaturaAcreditada {
  codigo: string;
  nombre: string;
  creditos: number;
  horas: number;
  nota: number;
  estado: string;
}

export interface SemestreAcreditado {
  semestre: string;
  periodo: string;
  creditos: number;
  horas: number;
  promedioSemestre: number;
  condicion: 'APROBADO' | 'DESAPROBADO' | 'CONVALIDADO';
  asignaturas: AsignaturaAcreditada[];
}

export interface RegistroEstudiosSuperioresDTO {
  registroEstudioId: string;
  tipoDocumentoIdentidad: string;
  numeroDocumentoIdentidad: string;
  personaId: string | null;
  apellidosNombres: string;
  codigoMatricula: string | null;
  programaId: string | null;
  programaCodigo: string | null;
  programaEstudios: string;
  programaNombreOficial: string | null;
  planEstudios: string;
  periodoIngreso: string;
  periodoEgreso: string | null;
  totalSemestres: number;
  semestresAprobadosCount: number;
  semestresAprobados: SemestreAcreditado[];
  unidadesDidacticasTotal: number;
  unidadesDidacticasAprobadas: number;
  unidadesDidacticasDesaprobadas: number;
  horasAcademicasTotales: number;
  creditosTotales: number;
  promedioFinal: number;
  notaMinimaAprobatoria: number;
  fechaInicio: string;
  fechaTermino: string | null;
  culminado: boolean;
  aprobado: boolean;
  numeroActaFinal: string | null;
  estadoAcademico: 'CULMINADO_APROBADO' | 'INCOMPLETO' | 'DESAPROBADO' | 'ANULADO';
  esSinteticoDemo: boolean;
  observaciones: string | null;
  identidadConsistente: boolean;
  detalleInconsistenciaIdentidad: string | null;
  programaCoincideConExpediente: boolean;
  aptoParaCertificacion: boolean;
  motivosNoApto: string[];
}

export interface ResumenPagoTesoreriaCertificado {
  estado: 'VERIFICADO' | 'PENDIENTE_PAGO' | 'SIN_ORDEN';
  ordenId: string | null;
  ordenCodigo: string | null;
  importe: string | null;
  moneda: string | null;
  numeroRecibo: string | null;
  verificadoEn: string | null;
}

export interface VerificacionAcademicaEstudiosDTO {
  verificacionId: string;
  expedienteId: string;
  registroEstudioId: string | null;
  dniVerificado: string;
  semestresVerificados: number;
  culminadoVerificado: boolean;
  aprobadoVerificado: boolean;
  pagoTesoreriaVerificado: boolean;
  numeroReciboTesoreria: string | null;
  numeroActaReferencia: string | null;
  programaAcreditado: string | null;
  horasAcademicas: number | null;
  creditosTotales: number | null;
  promedioFinal: number | null;
  detalleSemestresVerificados: SemestreAcreditado[];
  resultado: 'FAVORABLE' | 'OBSERVADO' | 'IMPROCEDENTE';
  observacionesAcademicas: string;
  verificadoPor: string;
  verificadorNombre: string | null;
  verificadoEn: string;
  vigente: boolean;
}

export type ModalidadCertificadoEstudios = 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO';

export type EstadoCertificadoEstudios =
  | 'BORRADOR_PENDIENTE_FIRMA'
  | 'EN_FIRMA'
  | 'EMITIDO_FIRMADO'
  | 'DIGITALIZADO_PENDIENTE_REVISION'
  | 'DIGITALIZADO_OBSERVADO'
  | 'DIGITALIZADO_CONFORME'
  | 'NOTIFICADO'
  | 'ANULADO';

export interface DocumentoDigitalizadoCertificadoDTO {
  documentoAdjuntoId: string;
  nombreArchivo: string;
  modalidadOrigen: string;
  categoriaFisica: string;
  procedencia: string;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  sha256: string;
  tamanoBytes: number;
  incorporadoPorUsuarioId: string;
  incorporadoPorNombre: string;
  fechaIncorporacion: string;
  contieneFirmaManuscritaFisica: boolean;
  esFirmaDigitalCriptografica: false;
  estadoRevision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
  revisadoPorNombre: string | null;
  revisadoEn: string | null;
  observacionRevision: string | null;
  documentoSubsanacionDeId: string | null;
}

export interface CertificadoEstudiosSuperioresDTO {
  certificadoId: string;
  expedienteId: string;
  modalidadDocumento: ModalidadCertificadoEstudios;
  verificacionId: string | null;
  numeroBorrador: string;
  numeroCertificado: string | null;
  referenciaCertificadoFisico?: string | null;
  fechaEmisionFisica?: string | null;
  titularNombre: string;
  titularDocumento: string;
  programaEstudios: string;
  planEstudios: string | null;
  semestresAcreditados: SemestreAcreditado[];
  horasAcademicas: number | null;
  creditosTotales: number | null;
  promedioFinal: number | null;
  periodoEstudios: string | null;
  numeroActa: string | null;
  asunto: string;
  estado: EstadoCertificadoEstudios;
  documentoAdjuntoId: string | null;
  proyectadoPor: string;
  fechaProyeccion: string;
  firmadoPor: string | null;
  firmanteNombre?: string | null;
  firmadoEn: string | null;
  hashPades: string | null;
  cvd: string | null;
  revisadoPor?: string | null;
  revisadoPorNombre?: string | null;
  revisadoEn?: string | null;
  entregadoPor?: string | null;
  entregadoPorNombre?: string | null;
  entregadoEn?: string | null;
  archivoDigitalizado?: DocumentoDigitalizadoCertificadoDTO | null;
}

export interface ProgramaSolicitadoCertificadoDTO {
  programaId: string;
  codigo: string;
  nombre: string;
  areaCoordinacionId: string | null;
  areaCoordinacionCodigo: string | null;
  areaCoordinacionNombre: string | null;
}

export interface PlanFirmasCertificadoEstudiosDTO {
  documentoId: string;
  estadoDocumento: string;
  estadoFirmaResumen: 'PENDIENTE_FIRMA' | 'FIRMA_PARCIAL' | 'FIRMADO';
  firmasRequeridas: number;
  firmasCompletadas: number;
  firmasPendientes: number;
  siguienteFirmanteOrden: number | null;
  siguienteFirmanteAreaCodigo: string | null;
  siguienteFirmanteCargo: string | null;
  puedeFirmarUsuarioActual: boolean;
  yaFirmoUsuarioActual: boolean;
  firmantes: Array<{
    orden: number;
    areaCodigo: string;
    rolEsperado: string;
    etiquetaCargo: string;
    motivo: string | null;
    estadoFirma: 'PENDIENTE' | 'FIRMADO';
  }>;
}

export interface EstadoCertificadoEstudiosExpediente {
  esCertificadoEstudios: boolean;
  modalidadDocumento: ModalidadCertificadoEstudios;
  codigoProcedimiento: string | null;
  procedimientoNombre: string | null;
  expediente: {
    expedienteId: string;
    cut: string;
    estadoActual: string;
    areaActualId: string | null;
    areaActualCodigo: string | null;
    solicitanteId: string;
    solicitanteNombre: string;
    solicitanteDocumento: string | null;
  };
  programaSolicitado?: ProgramaSolicitadoCertificadoDTO | null;
  rutasSimplificadas?: {
    areaSecId: string | null;
    areaDgId: string | null;
    requiereDocenteEvaluador: false;
    requiereJefaturaUnidadAcademica: false;
  };
  pagoTesoreria: ResumenPagoTesoreriaCertificado;
  checklistObligatorioCompleto: boolean;
  observacionesPendientes: number;
  registrosAcademicosDisponibles: RegistroEstudiosSuperioresDTO[];
  verificacionAcademica: VerificacionAcademicaEstudiosDTO | null;
  certificado: CertificadoEstudiosSuperioresDTO | null;
  digitalizadosDisponibles?: DocumentoDigitalizadoCertificadoDTO[];
  planFirmas?: PlanFirmasCertificadoEstudiosDTO | null;
}

type ConexionSql = Pool | PoolClient;

function toIsoStringOrNull(valor: Date | string | null | undefined): string | null {
  if (!valor) return null;
  if (valor instanceof Date) return valor.toISOString();
  return String(valor);
}

function normalizarSemestres(raw: unknown): SemestreAcreditado[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const it = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const asignaturasRaw = Array.isArray(it.asignaturas) ? it.asignaturas : [];
    const asignaturas: AsignaturaAcreditada[] = asignaturasRaw.map((a: unknown) => {
      const asig = (typeof a === 'object' && a !== null ? a : {}) as Record<string, unknown>;
      return {
        codigo: String(asig.codigo ?? ''),
        nombre: String(asig.nombre ?? ''),
        creditos: Number(asig.creditos ?? 0),
        horas: Number(asig.horas ?? 0),
        nota: Number(asig.nota ?? 0),
        estado: String(asig.estado ?? 'APROBADO'),
      };
    });
    const condicionRaw = String(it.condicion ?? 'APROBADO').toUpperCase();
    const condicion: 'APROBADO' | 'DESAPROBADO' | 'CONVALIDADO' =
      condicionRaw === 'DESAPROBADO' || condicionRaw === 'CONVALIDADO' ? condicionRaw : 'APROBADO';
    return {
      semestre: String(it.semestre ?? ''),
      periodo: String(it.periodo ?? ''),
      creditos: Number(it.creditos ?? 0),
      horas: Number(it.horas ?? 0),
      promedioSemestre: Number(it.promedioSemestre ?? 0),
      condicion,
      asignaturas,
    };
  });
}

export function construirContenidoCertificadoEstudios(params: {
  esBorrador: boolean;
  numeroDocumento: string;
  cut: string;
  etiquetaTupa: string;
  titularNombre: string;
  titularDocumento: string;
  codigoMatricula?: string | null;
  programaEstudios: string;
  planEstudios: string;
  periodoEstudios: string;
  creditosTotales: number;
  horasAcademicas: number;
  promedioFinal: number;
  notaMinimaAprobatoria?: number;
  numeroActa: string;
  numeroRecibo?: string | null;
  semestres: readonly SemestreAcreditado[];
  fechaTexto: string;
  cvd: string;
  esSinteticoDemo?: boolean;
  autoridadFirmanteNombre?: string;
  autoridadFirmanteCargo?: string;
}): ContenidoResolucion {
  const filasEstudiante: string[][] = [
    ['Apellidos y nombres:', params.titularNombre.toUpperCase()],
    ['Documento de identidad (DNI):', params.titularDocumento],
    ...(params.codigoMatricula ? [['Código de estudiante / matrícula:', params.codigoMatricula]] : []),
    ['Programa de estudios:', params.programaEstudios],
    ['Plan de estudios:', params.planEstudios],
    ['Periodo académico:', params.periodoEstudios],
    ['Expediente / Acta consolidada:', `${params.cut}  |  Acta N.° ${params.numeroActa}`],
  ];

  const bloques: BloqueResolucion[] = [
    {
      tipo: 'tabla',
      cuerpo: 8.8,
      espacioAntes: 2,
      espacioDespues: 8,
      columnas: ['DATOS DEL ESTUDIANTE Y PROGRAMA', 'INFORMACIÓN ACREDITADA'],
      anchosRelativos: [0.34, 0.66],
      filas: filasEstudiante,
    },
    {
      tipo: 'parrafo',
      alineacion: 'justificado',
      cuerpo: 9.2,
      espacioAntes: 2,
      espacioDespues: 8,
      texto: `El Instituto de Educación Superior Tecnológico Público "Suiza" de Pucallpa, de conformidad con la verificación de antecedentes académicos emitida por la Coordinación del Programa de Estudios de ${params.programaEstudios} y gestionada por Secretaría Académica (Acta Consolidada N.° ${params.numeroActa}${params.numeroRecibo ? `, Recibo de Caja N.° ${params.numeroRecibo}` : ''}), certifica que ${params.titularNombre.toUpperCase()}, identificado(a) con DNI N.° ${params.titularDocumento}, ha cursado y aprobado satisfactoriamente las unidades didácticas correspondientes a los SEIS (06) SEMESTRES ACADÉMICOS del Programa de Estudios de ${params.programaEstudios} (${params.planEstudios}), conforme al siguiente detalle:`,
    },
  ];

  const tieneAsignaturas = params.semestres.some((s) => Array.isArray(s.asignaturas) && s.asignaturas.length > 0);
  if (tieneAsignaturas) {
    const filasDetalladas: string[][] = [];
    for (const sem of params.semestres) {
      for (const asig of sem.asignaturas ?? []) {
        filasDetalladas.push([
          `Sem. ${sem.semestre}`,
          asig.codigo,
          asig.nombre,
          String(asig.creditos),
          String(asig.horas),
          Number(asig.nota).toFixed(0),
          sem.periodo,
          asig.estado || 'Aprobado',
        ]);
      }
    }
    bloques.push({
      tipo: 'encabezado',
      nivel: 3,
      alineacion: 'izquierda',
      espacioAntes: 2,
      espacioDespues: 4,
      texto: 'I. RELACIÓN DE UNIDADES DIDÁCTICAS APROBADAS (SEIS SEMESTRES)',
    });
    bloques.push({
      tipo: 'tabla',
      cuerpo: 7.8,
      espacioAntes: 2,
      espacioDespues: 8,
      columnas: ['Sem.', 'Código', 'Unidad Didáctica', 'Créd.', 'Horas', 'Nota', 'Periodo', 'Condición'],
      anchosRelativos: [0.08, 0.11, 0.37, 0.07, 0.08, 0.07, 0.10, 0.12],
      filas: filasDetalladas,
    });
  } else {
    const filasResumen: string[][] = params.semestres.map((sem) => [
      `Semestre ${sem.semestre}`,
      sem.periodo,
      Number(sem.creditos).toFixed(1),
      String(sem.horas),
      Number(sem.promedioSemestre).toFixed(2),
      sem.condicion || 'Aprobado',
    ]);
    bloques.push({
      tipo: 'encabezado',
      nivel: 3,
      alineacion: 'izquierda',
      espacioAntes: 2,
      espacioDespues: 4,
      texto: 'I. CUADRO CONSOLIDADO POR SEMESTRE ACADÉMICO',
    });
    bloques.push({
      tipo: 'tabla',
      cuerpo: 8.4,
      espacioAntes: 2,
      espacioDespues: 8,
      columnas: ['Semestre', 'Periodo', 'Créditos', 'Horas', 'Promedio', 'Condición'],
      anchosRelativos: [0.22, 0.18, 0.15, 0.15, 0.15, 0.15],
      filas: filasResumen,
    });
  }

  bloques.push(
    {
      tipo: 'encabezado',
      nivel: 3,
      alineacion: 'izquierda',
      espacioAntes: 4,
      espacioDespues: 4,
      texto: 'II. CONSOLIDADO ACADÉMICO',
    },
    {
      tipo: 'tabla',
      cuerpo: 8.5,
      espacioAntes: 2,
      espacioDespues: 8,
      columnas: ['Semestres acreditados', 'Total de créditos', 'Total de horas', 'Promedio ponderado', 'Acta consolidada'],
      anchosRelativos: [0.19, 0.17, 0.18, 0.18, 0.28],
      filas: [
        [
          `${params.semestres.length} semestres aprobados`,
          `${params.creditosTotales.toFixed(2)} créditos`,
          `${params.horasAcademicas} horas lectivas`,
          `${params.promedioFinal.toFixed(2)} (mín. ${(params.notaMinimaAprobatoria ?? 13).toFixed(0)})`,
          params.numeroActa,
        ],
      ],
    },
    {
      tipo: 'parrafo',
      alineacion: 'justificado',
      cuerpo: 8.6,
      espacioAntes: 2,
      espacioDespues: 6,
      texto:
        'Se expide el presente Certificado de Estudios Superiores a solicitud del(de la) interesado(a), suscrito digitalmente conforme a la Ley N.° 27269 y verificable mediante el Código de Verificación Digital (CVD) y código QR consignados al pie.',
    },
    {
      tipo: 'parrafo',
      alineacion: 'derecha',
      cuerpo: 9.2,
      espacioAntes: 2,
      espacioDespues: 4,
      texto: `Pucallpa, ${params.fechaTexto}.`,
    },
  );

  return {
    bloques,
  };
}

function formatearFechaEspanol(fecha: Date): string {
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  const limaStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fecha);
  const [anio, mes, dia] = limaStr.split('-').map((n) => parseInt(n, 10));
  return `${dia} de ${meses[(mes || 1) - 1]} de ${anio}`;
}

async function subirPdfCertificadoS3(
  s3Key: string,
  pdfBytes: Uint8Array,
): Promise<{ bucket: string; key: string; sha256: string; tamanoBytes: number }> {
  const buffer = Buffer.from(pdfBytes);
  if (!validarMagicBytes(buffer, 'PDF')) {
    throw new Error('El generador A4 no produjo un PDF válido (%PDF-).');
  }
  const config = obtenerConfiguracionS3();
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const putUrl = generarUrlPresigned(s3Key, config, {
    metodo: 'PUT',
    contentType: 'application/pdf',
    expiraSegundos: 120,
  });

  const respuesta = await fetch(putUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: new Uint8Array(buffer),
    signal: AbortSignal.timeout(15000),
  });

  if (!respuesta.ok) {
    const errText = await respuesta.text().catch(() => '');
    throw new Error(`No se pudo almacenar el Certificado de Estudios Superiores en MinIO/S3 (HTTP ${respuesta.status}): ${errText}`);
  }

  return {
    bucket: config.bucket,
    key: s3Key,
    sha256,
    tamanoBytes: buffer.byteLength,
  };
}

export async function obtenerResumenPagoTesoreriaEstudios(
  conexion: ConexionSql,
  expedienteId: string,
): Promise<ResumenPagoTesoreriaCertificado> {
  const res = await conexion.query<{
    orden_id: string | null;
    orden_codigo: string | null;
    importe: string | null;
    moneda: string | null;
    pago_estado: string | null;
    numero_recibo: string | null;
    verificado_en: Date | string | null;
    devolucion_activa: boolean;
  }>(
    `SELECT o.id::text AS orden_id,
            o.codigo AS orden_codigo,
            o.importe::text,
            o.moneda::text,
            p.estado AS pago_estado,
            p.numero_recibo::text AS numero_recibo,
            p.verificado_en,
            EXISTS (
              SELECT 1 FROM sigd_tes.devolucion d
               WHERE d.pago_id = p.id AND d.estado <> 'RECHAZADA'
            ) AS devolucion_activa
       FROM sigd_tes.aplicacion_pago a
       JOIN sigd_tes.orden_pago o ON o.id = a.orden_id
       LEFT JOIN sigd_tes.pago p ON p.orden_id = o.id
      WHERE a.expediente_id = $1::uuid
      ORDER BY (p.estado = 'VERIFICADO') DESC NULLS LAST, p.verificado_en DESC NULLS LAST, o.creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );

  if (res.rowCount === 0) {
    return {
      estado: 'SIN_ORDEN',
      ordenId: null,
      ordenCodigo: null,
      importe: null,
      moneda: null,
      numeroRecibo: null,
      verificadoEn: null,
    };
  }

  const row = res.rows[0];
  const verificado = row.pago_estado === 'VERIFICADO' && !row.devolucion_activa;
  return {
    estado: verificado ? 'VERIFICADO' : 'PENDIENTE_PAGO',
    ordenId: row.orden_id,
    ordenCodigo: row.orden_codigo,
    importe: row.importe,
    moneda: row.moneda,
    numeroRecibo: row.numero_recibo,
    verificadoEn: toIsoStringOrNull(row.verificado_en),
  };
}

async function querySegura<T extends Record<string, unknown>>(
  conexion: ConexionSql,
  spName: string,
  sql: string,
  params: unknown[],
): Promise<T[]> {
  const enTx = 'release' in conexion;
  if (enTx) await conexion.query(`SAVEPOINT ${spName}`).catch(() => undefined);
  try {
    const r = await conexion.query<T>(sql, params);
    if (enTx) await conexion.query(`RELEASE SAVEPOINT ${spName}`).catch(() => undefined);
    return r.rows;
  } catch {
    if (enTx) {
      await conexion.query(`ROLLBACK TO SAVEPOINT ${spName}`).catch(() => undefined);
      await conexion.query(`RELEASE SAVEPOINT ${spName}`).catch(() => undefined);
    }
    return [];
  }
}

export async function resolverModalidadCertificadoExpediente(
  conexion: ConexionSql,
  expedienteId: string,
): Promise<ModalidadCertificadoEstudios> {
  // 1. Verificar si ya existe certificado (cualquier estado: borrador, pendiente, en firma, firmado, notificado o anulado)
  let certRows = await querySegura<{
    certificado_id: string;
    estado: string;
    modalidad_documento?: string | null;
  }>(
    conexion,
    'sp_mod_cert_row',
    `SELECT certificado_id::text, estado, modalidad_documento
       FROM sigd_doc.certificado_estudios_superiores
      WHERE expediente_id = $1::uuid
      ORDER BY (estado <> 'ANULADO') DESC, creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );
  if (certRows.length === 0) {
    certRows = await querySegura<{
      certificado_id: string;
      estado: string;
    }>(
      conexion,
      'sp_mod_cert_row_leg',
      `SELECT certificado_id::text, estado
         FROM sigd_doc.certificado_estudios_superiores
        WHERE expediente_id = $1::uuid
        ORDER BY (estado <> 'ANULADO') DESC, creado_en DESC
        LIMIT 1`,
      [expedienteId],
    );
  }
  const certRow = certRows[0];
  if (certRow) {
    if (certRow.modalidad_documento === 'ELECTRONICO_PADES_HISTORICO') {
      return 'ELECTRONICO_PADES_HISTORICO';
    }
    if (certRow.modalidad_documento === 'FISICO_DIGITALIZADO' || String(certRow.estado ?? '').startsWith('DIGITALIZADO_')) {
      return 'FISICO_DIGITALIZADO';
    }
    return 'ELECTRONICO_PADES_HISTORICO';
  }

  // 2. Verificar modalidad persistida en sigd_tra.expediente
  const traRows = await querySegura<{ modalidad_certificado: string | null }>(
    conexion,
    'sp_mod_tra_exp',
    `SELECT modalidad_certificado
       FROM sigd_tra.expediente
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  const modTra = traRows[0]?.modalidad_certificado;
  if (modTra === 'ELECTRONICO_PADES_HISTORICO') return 'ELECTRONICO_PADES_HISTORICO';
  if (modTra === 'FISICO_DIGITALIZADO') return 'FISICO_DIGITALIZADO';

  // 3. Fallback histórico si existe verificación académica previa en BD
  const verifRows = await querySegura<{ existe: boolean }>(
    conexion,
    'sp_mod_verif_hist',
    `SELECT EXISTS (
       SELECT 1
         FROM sigd_doc.verificacion_academica_estudios
        WHERE expediente_id = $1::uuid
     ) AS existe`,
    [expedienteId],
  );
  if (verifRows[0]?.existe === true) {
    return 'ELECTRONICO_PADES_HISTORICO';
  }

  // 4. Todo expediente nuevo (o sin antecedentes históricos) queda fijado en FISICO_DIGITALIZADO
  if (traRows.length === 1 && modTra === null) {
    await querySegura(
      conexion,
      'sp_mod_tra_persist',
      `UPDATE sigd_tra.expediente
          SET modalidad_certificado = 'FISICO_DIGITALIZADO'
        WHERE expediente_id = $1::uuid
          AND modalidad_certificado IS NULL`,
      [expedienteId],
    );
  }
  return 'FISICO_DIGITALIZADO';
}

async function consultarDigitalizadosCertificado(
  conexion: ConexionSql,
  expedienteId: string,
): Promise<DocumentoDigitalizadoCertificadoDTO[]> {
  const rows = await querySegura<{
    documento_adjunto_id: string;
    nombre_archivo: string;
    modalidad_origen: string;
    categoria_fisica: string;
    procedencia: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    sha256: string;
    tamano_bytes: number;
    incorporado_por_usuario_id: string;
    incorporado_por_nombre: string;
    creado_en: Date | string;
    contiene_firma_manuscrita_fisica: boolean;
    estado_revision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
    revisado_por_nombre: string | null;
    revisado_en: Date | string | null;
    observacion_revision: string | null;
    documento_subsanacion_de_id: string | null;
  }>(
    conexion,
    'sp_dig_cert_lista',
    `SELECT dm.documento_adjunto_id::text,
            da.nombre_archivo,
            dm.modalidad_origen,
            dm.categoria_fisica,
            dm.procedencia,
            dm.paginas,
            f.folio_inicio,
            f.folio_fin,
            da.sha256,
            da.tamano_bytes,
            dm.incorporado_por_usuario_id::text,
            dm.incorporado_por_nombre,
            dm.creado_en,
            dm.contiene_firma_manuscrita_fisica,
            dm.estado_revision,
            dm.revisado_por_nombre,
            dm.revisado_en,
            dm.observacion_revision,
            dm.documento_subsanacion_de_id::text
       FROM sigd_doc.documento_digitalizado_meta dm
       JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = dm.documento_adjunto_id
       LEFT JOIN sigd_tra.expediente_documento_folio f
         ON f.expediente_id = dm.expediente_id AND f.id_documento = dm.documento_adjunto_id
      WHERE dm.expediente_id = $1::uuid
        AND dm.modalidad_origen IN ('FISICO_DIGITALIZADO', 'COPIA_DIGITALIZADA')
      ORDER BY dm.creado_en DESC`,
    [expedienteId],
  );
  return rows.map((r) => ({
    documentoAdjuntoId: r.documento_adjunto_id,
    nombreArchivo: r.nombre_archivo,
    modalidadOrigen: r.modalidad_origen,
    categoriaFisica: r.categoria_fisica,
    procedencia: r.procedencia,
    paginas: Number(r.paginas),
    folioInicio: r.folio_inicio !== null ? Number(r.folio_inicio) : null,
    folioFin: r.folio_fin !== null ? Number(r.folio_fin) : null,
    sha256: r.sha256,
    tamanoBytes: Number(r.tamano_bytes),
    incorporadoPorUsuarioId: r.incorporado_por_usuario_id,
    incorporadoPorNombre: r.incorporado_por_nombre,
    fechaIncorporacion: toIsoStringOrNull(r.creado_en)!,
    contieneFirmaManuscritaFisica: Boolean(r.contiene_firma_manuscrita_fisica),
    esFirmaDigitalCriptografica: false,
    estadoRevision: r.estado_revision,
    revisadoPorNombre: r.revisado_por_nombre,
    revisadoEn: toIsoStringOrNull(r.revisado_en),
    observacionRevision: r.observacion_revision,
    documentoSubsanacionDeId: r.documento_subsanacion_de_id,
  }));
}

export async function obtenerEstadoCertificadoEstudiosExpediente(
  conexion: ConexionSql,
  expedienteId: string,
  actorContexto?: {
    id: string;
    roles: readonly string[];
    areaCodigo?: string | null;
    permisos?: readonly string[];
  },
): Promise<EstadoCertificadoEstudiosExpediente | null> {
  const expRes = await conexion.query<{
    expediente_id: string;
    cut: string;
    asunto?: string | null;
    estado: string;
    area_actual_id: string | null;
    area_codigo: string | null;
    solicitante_id: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
    tra_dni_solicitante?: string | null;
    tra_solicitante_id?: string | null;
    tipo_tramite_id: string | null;
    procedimiento_codigo: string | null;
    procedimiento_nombre: string | null;
    tupa_fuente: unknown;
    programa_id: string | null;
    programa_codigo: string | null;
    programa_nombre: string | null;
    coord_area_id: string | null;
    coord_area_codigo: string | null;
    coord_area_nombre: string | null;
    area_sec_id: string | null;
    area_dg_id: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            e.asunto,
            COALESCE(ultimo.estado_nuevo, e.estado) AS estado,
            COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text) AS area_actual_id,
            a.codigo AS area_codigo,
            e.solicitante_id::text,
            COALESCE(pn.nombre_completo, pj.razon_social, cu.usuario, 'Administrado') AS solicitante_nombre,
            COALESCE(NULLIF(p.id_documento, ''), cu.usuario) AS solicitante_documento,
            te.dni_solicitante AS tra_dni_solicitante,
            te.solicitante_id::text AS tra_solicitante_id,
            e.tipo_tramite_id::text,
            t.codigo AS procedimiento_codigo,
            t.denominacion AS procedimiento_nombre,
            t.tupa_fuente,
            pe.programa_id::text AS programa_id,
            pe.codigo AS programa_codigo,
            pe.nombre AS programa_nombre,
            a_coord.area_id::text AS coord_area_id,
            a_coord.codigo AS coord_area_codigo,
            a_coord.nombre AS coord_area_nombre,
            (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SEC' AND vigente = TRUE LIMIT 1) AS area_sec_id,
            (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'DG' AND vigente = TRUE LIMIT 1) AS area_dg_id
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_tra.expediente te ON te.expediente_id = e.expediente_id
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
       LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
       LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = COALESCE(e.programa_id, te.programa_id) AND pe.vigente = TRUE
       LEFT JOIN sigd_org.area a_coord ON a_coord.programa_id = pe.programa_id AND a_coord.vigente = TRUE
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
      WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );

  if (expRes.rowCount === 0) return null;
  const exp = expRes.rows[0];

  const esCertificado =
    exp.tipo_tramite_id === PROCEDIMIENTO_ID_CERTIFICADO_ESTUDIOS ||
    exp.procedimiento_codigo === CODIGO_CANONICO_CERTIFICADO_ESTUDIOS ||
    (exp.procedimiento_nombre !== null && /certificado.*estudios.*(6\s*semestres)?/i.test(exp.procedimiento_nombre));

  const pagoTesoreria = await obtenerResumenPagoTesoreriaEstudios(conexion, expedienteId);

  const checklistRes = await conexion.query<{ pendientes: number }>(
    `SELECT COUNT(*)::int AS pendientes
       FROM sigd_doc.requisito r
       JOIN sigd_doc.expediente e ON e.tipo_tramite_id = r.tipo_tramite_id
       LEFT JOIN sigd_doc.expediente_requisito er
         ON er.expediente_id = e.expediente_id AND er.requisito_id = r.requisito_id
      WHERE e.expediente_id = $1::uuid
        AND r.obligatorio = TRUE
        AND r.codigo <> 'COMPROBANTE_PAGO'
        AND COALESCE(er.cumplido, FALSE) = FALSE`,
    [expedienteId],
  );
  const checklistObligatorioCompleto = (checklistRes.rows[0]?.pendientes ?? 0) === 0;

  const obsRes = await conexion.query<{ activas: number }>(
    `SELECT COUNT(*)::int AS activas
       FROM sigd_rut.expediente_observacion
      WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE'`,
    [expedienteId],
  );
  const observacionesPendientes = obsRes.rows[0]?.activas ?? 0;

  const docHistRes = await conexion.query<{ id_documento: string }>(
    `SELECT DISTINCT id_documento
       FROM sigd_auth.persona_documento_historial
      WHERE id_persona = $1::uuid
        AND NULLIF(TRIM(id_documento), '') IS NOT NULL`,
    [exp.solicitante_id],
  ).catch(() => ({ rows: [] as Array<{ id_documento: string }> }));

  const vincRes = await conexion.query<{
    programa_id: string | null;
    programa_codigo: string | null;
    programa_nombre: string | null;
    codigo_matricula_o_modular: string | null;
  }>(
    `SELECT COALESCE(pe.programa_id, pdh.programa_id)::text AS programa_id,
            COALESCE(pe.codigo, vi.programa_codigo) AS programa_codigo,
            pe.nombre AS programa_nombre,
            NULLIF(TRIM(vi.codigo_matricula_o_modular), '') AS codigo_matricula_o_modular
       FROM sigd_auth.vinculo_institucional vi
       LEFT JOIN sigd_org.programa_estudio pe
         ON UPPER(TRIM(pe.codigo)) = UPPER(TRIM(vi.programa_codigo))
       LEFT JOIN sigd_org.programa_denominacion_historica pdh
         ON pe.programa_id IS NULL
        AND pdh.codigo_historico IS NOT NULL
        AND UPPER(TRIM(pdh.codigo_historico)) = UPPER(TRIM(vi.programa_codigo))
      WHERE vi.id_persona = $1::uuid
        AND (vi.programa_codigo IS NOT NULL OR vi.codigo_matricula_o_modular IS NOT NULL)
      ORDER BY (vi.estado = 'ACTIVO') DESC, vi.creado_en DESC`,
    [exp.solicitante_id],
  ).catch(() => ({
    rows: [] as Array<{
      programa_id: string | null;
      programa_codigo: string | null;
      programa_nombre: string | null;
      codigo_matricula_o_modular: string | null;
    }>,
  }));

  const documentosSolicitanteSet = new Set<string>();
  const agregarDoc = (val: string | null | undefined) => {
    const limpio = normalizarDocumentoSoloDigitos(val);
    if (limpio.length > 0) documentosSolicitanteSet.add(limpio);
  };
  agregarDoc(exp.solicitante_documento);
  if (exp.tra_dni_solicitante && (!exp.tra_solicitante_id || exp.tra_solicitante_id === exp.solicitante_id)) {
    agregarDoc(exp.tra_dni_solicitante);
  }
  for (const h of docHistRes?.rows ?? []) agregarDoc(h.id_documento);
  const documentosSolicitante = [...documentosSolicitanteSet];

  const matriculasSolicitante = [
    ...new Set(
      (vincRes?.rows ?? [])
        .map((v) => (v.codigo_matricula_o_modular ?? '').trim().toUpperCase())
        .filter((m) => m.length > 0),
    ),
  ];

  const programaExpedienteBase = exp.programa_id && exp.programa_codigo && exp.programa_nombre
    ? { programaId: exp.programa_id, codigo: exp.programa_codigo, nombre: exp.programa_nombre }
    : null;

  type FilaRegistroAcademico = {
    registro_estudio_id: string;
    tipo_documento_identidad: string;
    numero_documento_identidad: string;
    persona_id: string | null;
    apellidos_nombres: string;
    codigo_matricula: string | null;
    programa_id?: string | null;
    programa_codigo?: string | null;
    programa_nombre_oficial?: string | null;
    programa_estudios: string;
    plan_estudios: string;
    periodo_ingreso: string;
    periodo_egreso: string | null;
    total_semestres: number;
    semestres_aprobados: unknown;
    horas_academicas_totales: number;
    creditos_totales: string;
    promedio_final: string;
    nota_minima_aprobatoria: string;
    fecha_inicio: string;
    fecha_termino: string | null;
    culminado: boolean;
    aprobado: boolean;
    numero_acta_final: string | null;
    estado_academico: 'CULMINADO_APROBADO' | 'INCOMPLETO' | 'DESAPROBADO' | 'ANULADO';
    es_sintetico_demo?: boolean | null;
    observaciones: string | null;
  };

  const consultarRegistrosAcademicos = () =>
    conexion.query<FilaRegistroAcademico>(
      `SELECT r.registro_estudio_id::text,
              r.tipo_documento_identidad,
              r.numero_documento_identidad,
              r.persona_id::text,
              r.apellidos_nombres,
              r.codigo_matricula,
              COALESCE(r.programa_id, pe_nombre.programa_id, pdh.programa_id)::text AS programa_id,
              COALESCE(pe_directo.codigo, pe_nombre.codigo, pe_hist.codigo) AS programa_codigo,
              COALESCE(pe_directo.nombre, pe_nombre.nombre, pe_hist.nombre) AS programa_nombre_oficial,
              r.programa_estudios,
              r.plan_estudios,
              r.periodo_ingreso,
              r.periodo_egreso,
              r.total_semestres,
              r.semestres_aprobados,
              r.horas_academicas_totales,
              r.creditos_totales::text,
              r.promedio_final::text,
              r.nota_minima_aprobatoria::text,
              r.fecha_inicio::text,
              r.fecha_termino::text,
              r.culminado,
              r.aprobado,
              r.numero_acta_final,
              r.estado_academico,
              COALESCE(r.es_sintetico_demo, FALSE) AS es_sintetico_demo,
              r.observaciones
         FROM sigd_doc.registro_estudios_superiores r
         LEFT JOIN sigd_org.programa_estudio pe_directo
           ON pe_directo.programa_id = r.programa_id
         LEFT JOIN sigd_org.programa_estudio pe_nombre
           ON r.programa_id IS NULL
          AND (
            LOWER(TRIM(pe_nombre.nombre)) = LOWER(TRIM(r.programa_estudios))
            OR UPPER(TRIM(pe_nombre.codigo)) = UPPER(TRIM(r.programa_estudios))
          )
         LEFT JOIN sigd_org.programa_denominacion_historica pdh
           ON r.programa_id IS NULL
          AND pe_nombre.programa_id IS NULL
          AND (
            LOWER(TRIM(pdh.nombre_historico)) = LOWER(TRIM(r.programa_estudios))
            OR (pdh.codigo_historico IS NOT NULL AND UPPER(TRIM(pdh.codigo_historico)) = UPPER(TRIM(r.programa_estudios)))
          )
         LEFT JOIN sigd_org.programa_estudio pe_hist
           ON pe_hist.programa_id = pdh.programa_id
        WHERE r.persona_id = $1::uuid
           OR (
             r.persona_id IS NULL
             AND (
               (cardinality($2::text[]) > 0 AND regexp_replace(r.numero_documento_identidad, '[^0-9]', '', 'g') = ANY($2::text[]))
               OR (cardinality($3::text[]) > 0 AND r.codigo_matricula IS NOT NULL AND UPPER(TRIM(r.codigo_matricula)) = ANY($3::text[]))
             )
           )
        ORDER BY
          ($4::uuid IS NOT NULL AND COALESCE(r.programa_id, pe_nombre.programa_id, pdh.programa_id) = $4::uuid) DESC,
          (r.estado_academico = 'CULMINADO_APROBADO') DESC,
          r.fecha_inicio DESC`,
      [
        exp.solicitante_id,
        documentosSolicitante,
        matriculasSolicitante,
        programaExpedienteBase?.programaId ?? null,
      ],
    );

  const modalidadDocumento = await resolverModalidadCertificadoExpediente(conexion, expedienteId);
  const digitalizadosDisponibles = await consultarDigitalizadosCertificado(conexion, expedienteId);

  let registrosAcademicosDisponibles: RegistroEstudiosSuperioresDTO[] = [];
  let verificacionAcademica: VerificacionAcademicaEstudiosDTO | null = null;

  if (modalidadDocumento === 'ELECTRONICO_PADES_HISTORICO') {
  let acadRes = await consultarRegistrosAcademicos();

  const requiereGeneracionDemo =
    esCertificado &&
    (acadRes.rows.length === 0 ||
      (programaExpedienteBase !== null &&
        acadRes.rows.every(
          (r) =>
            Boolean(r.es_sintetico_demo) &&
            r.estado_academico === 'CULMINADO_APROBADO' &&
            r.programa_id !== programaExpedienteBase.programaId,
        )));

  if (requiereGeneracionDemo) {
    const generadoDemo = await asegurarHistorialAcademicoDemoSiCorresponde(conexion, {
      solicitanteId: exp.solicitante_id,
      solicitanteNombre: exp.solicitante_nombre,
      solicitanteDocumento: exp.solicitante_documento,
      documentosSolicitante,
      matriculasSolicitante,
      programaSolicitado: programaExpedienteBase,
      vinculosAcademicos: (vincRes?.rows ?? []).map((v) => ({
        programaId: v.programa_id,
        programaCodigo: v.programa_codigo,
        programaNombre: v.programa_nombre,
      })),
      asuntoExpediente: exp.asunto ?? null,
    });
    if (generadoDemo) {
      acadRes = await consultarRegistrosAcademicos();
    }
  }

  registrosAcademicosDisponibles = acadRes.rows.map((row) => {
    const semestresNormalizados = normalizarSemestres(row.semestres_aprobados);
    const validacionIdentidad = validarCorrespondenciaIdentidadAcademica(
      {
        id: exp.solicitante_id,
        nombre: exp.solicitante_nombre,
        documento: exp.solicitante_documento,
        documentosAlternativos: documentosSolicitante,
      },
      {
        personaId: row.persona_id,
        apellidosNombres: row.apellidos_nombres,
        numeroDocumentoIdentidad: row.numero_documento_identidad,
      },
    );
    const detalleInconsistenciaIdentidad = validacionIdentidad.consistente
      ? null
      : validacionIdentidad.motivos.join(' ');
    const evaluacion = evaluarCondicionesAcademicasCertificado(
      {
        programaId: row.programa_id ?? null,
        programaEstudios: row.programa_estudios,
        programaNombreOficial: row.programa_nombre_oficial ?? null,
        totalSemestres: Number(row.total_semestres),
        semestresAprobados: semestresNormalizados,
        horasAcademicasTotales: Number(row.horas_academicas_totales),
        creditosTotales: Number(row.creditos_totales),
        promedioFinal: Number(row.promedio_final),
        notaMinimaAprobatoria: Number(row.nota_minima_aprobatoria),
        culminado: Boolean(row.culminado),
        aprobado: Boolean(row.aprobado),
        estadoAcademico: row.estado_academico,
      },
      {
        programaSolicitadoId: programaExpedienteBase?.programaId ?? null,
        programaSolicitadoNombre: programaExpedienteBase?.nombre ?? null,
        identidadConsistente: validacionIdentidad.consistente,
        detalleInconsistenciaIdentidad,
      },
    );
    const esSinteticoDemo =
      typeof row.es_sintetico_demo === 'boolean'
        ? row.es_sintetico_demo
        : /demo|sint[eé]tico/i.test(`${row.apellidos_nombres} ${row.observaciones ?? ''} ${row.codigo_matricula ?? ''}`);

    return {
      registroEstudioId: row.registro_estudio_id,
      tipoDocumentoIdentidad: row.tipo_documento_identidad,
      numeroDocumentoIdentidad: row.numero_documento_identidad,
      personaId: row.persona_id,
      apellidosNombres: row.apellidos_nombres,
      codigoMatricula: row.codigo_matricula,
      programaId: row.programa_id ?? null,
      programaCodigo: row.programa_codigo ?? null,
      programaEstudios: row.programa_estudios,
      programaNombreOficial: row.programa_nombre_oficial ?? null,
      planEstudios: row.plan_estudios,
      periodoIngreso: row.periodo_ingreso,
      periodoEgreso: row.periodo_egreso,
      totalSemestres: Number(row.total_semestres),
      semestresAprobadosCount: evaluacion.semestresAprobadosCount,
      semestresAprobados: semestresNormalizados,
      unidadesDidacticasTotal: evaluacion.unidadesDidacticasTotal,
      unidadesDidacticasAprobadas: evaluacion.unidadesDidacticasAprobadas,
      unidadesDidacticasDesaprobadas: evaluacion.unidadesDidacticasDesaprobadas,
      horasAcademicasTotales: Number(row.horas_academicas_totales),
      creditosTotales: Number(row.creditos_totales),
      promedioFinal: Number(row.promedio_final),
      notaMinimaAprobatoria: Number(row.nota_minima_aprobatoria),
      fechaInicio: row.fecha_inicio,
      fechaTermino: row.fecha_termino,
      culminado: Boolean(row.culminado),
      aprobado: Boolean(row.aprobado),
      numeroActaFinal: row.numero_acta_final,
      estadoAcademico: row.estado_academico,
      esSinteticoDemo,
      observaciones: row.observaciones,
      identidadConsistente: validacionIdentidad.consistente,
      detalleInconsistenciaIdentidad,
      programaCoincideConExpediente: evaluacion.programaCoincideConExpediente,
      aptoParaCertificacion: evaluacion.aptoParaCertificacion,
      motivosNoApto: evaluacion.motivosNoApto,
    };
  });

  const verifRes = await conexion.query<{
    verificacion_id: string;
    expediente_id: string;
    registro_estudio_id: string | null;
    dni_verificado: string;
    semestres_verificados: number;
    culminado_verificado: boolean;
    aprobado_verificado: boolean;
    pago_tesoreria_verificado: boolean;
    numero_recibo_tesoreria: string | null;
    numero_acta_referencia: string | null;
    programa_acreditado: string | null;
    horas_academicas: number | null;
    creditos_totales: string | null;
    promedio_final: string | null;
    detalle_semestres_verificados: unknown;
    resultado: 'FAVORABLE' | 'OBSERVADO' | 'IMPROCEDENTE';
    observaciones_academicas: string;
    verificado_por: string;
    verificador_nombre: string | null;
    verificado_en: Date | string;
    vigente: boolean;
  }>(
    `SELECT v.verificacion_id::text,
            v.expediente_id::text,
            v.registro_estudio_id::text,
            v.dni_verificado,
            v.semestres_verificados,
            v.culminado_verificado,
            v.aprobado_verificado,
            v.pago_tesoreria_verificado,
            v.numero_recibo_tesoreria,
            v.numero_acta_referencia,
            v.programa_acreditado,
            v.horas_academicas,
            v.creditos_totales::text,
            v.promedio_final::text,
            v.detalle_semestres_verificados,
            v.resultado,
            v.observaciones_academicas,
            v.verificado_por::text,
            COALESCE(pn.nombre_completo, cu.usuario) AS verificador_nombre,
            v.verificado_en,
            v.vigente
       FROM sigd_doc.verificacion_academica_estudios v
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = v.verificado_por
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      WHERE v.expediente_id = $1::uuid AND v.vigente = TRUE
      ORDER BY v.verificado_en DESC
      LIMIT 1`,
    [expedienteId],
  );

  verificacionAcademica =
    verifRes.rows.length === 1
      ? {
          verificacionId: verifRes.rows[0].verificacion_id,
          expedienteId: verifRes.rows[0].expediente_id,
          registroEstudioId: verifRes.rows[0].registro_estudio_id,
          dniVerificado: verifRes.rows[0].dni_verificado,
          semestresVerificados: verifRes.rows[0].semestres_verificados,
          culminadoVerificado: verifRes.rows[0].culminado_verificado,
          aprobadoVerificado: verifRes.rows[0].aprobado_verificado,
          pagoTesoreriaVerificado: verifRes.rows[0].pago_tesoreria_verificado,
          numeroReciboTesoreria: verifRes.rows[0].numero_recibo_tesoreria,
          numeroActaReferencia: verifRes.rows[0].numero_acta_referencia,
          programaAcreditado: verifRes.rows[0].programa_acreditado,
          horasAcademicas: verifRes.rows[0].horas_academicas,
          creditosTotales: verifRes.rows[0].creditos_totales ? Number(verifRes.rows[0].creditos_totales) : null,
          promedioFinal: verifRes.rows[0].promedio_final ? Number(verifRes.rows[0].promedio_final) : null,
          detalleSemestresVerificados: normalizarSemestres(verifRes.rows[0].detalle_semestres_verificados),
          resultado: verifRes.rows[0].resultado,
          observacionesAcademicas: verifRes.rows[0].observaciones_academicas,
          verificadoPor: verifRes.rows[0].verificado_por,
          verificadorNombre: verifRes.rows[0].verificador_nombre,
          verificadoEn: toIsoStringOrNull(verifRes.rows[0].verificado_en)!,
          vigente: verifRes.rows[0].vigente,
        }
      : null;
  }

  const certRes = await conexion.query<{
    certificado_id: string;
    expediente_id: string;
    verificacion_id: string | null;
    numero_borrador: string;
    numero_certificado: string | null;
    titular_nombre: string;
    titular_documento: string;
    programa_estudios: string;
    plan_estudios: string | null;
    semestres_acreditados: unknown;
    horas_academicas: number | null;
    creditos_totales: string | null;
    promedio_final: string | null;
    periodo_estudios: string | null;
    numero_acta: string | null;
    asunto: string;
    cvd: string | null;
    estado: EstadoCertificadoEstudios;
    documento_adjunto_id: string | null;
    proyectado_por: string;
    fecha_proyeccion: string;
    firmado_por: string | null;
    firmante_nombre: string | null;
    firmado_en: Date | string | null;
    hash_pades: string | null;
  }>(
    `SELECT c.certificado_id::text,
            c.expediente_id::text,
            c.verificacion_id::text,
            c.numero_borrador,
            c.numero_certificado,
            c.titular_nombre,
            c.titular_documento,
            c.programa_estudios,
            c.plan_estudios,
            c.semestres_acreditados,
            c.horas_academicas,
            c.creditos_totales::text,
            c.promedio_final::text,
            c.periodo_estudios,
            c.numero_acta,
            c.asunto,
            COALESCE(c.cvd, fd.cvd) AS cvd,
            c.estado,
            c.documento_adjunto_id::text,
            c.proyectado_por::text,
            c.fecha_proyeccion::text,
            c.firmado_por::text,
            COALESCE(pn.nombre_completo, cu.usuario, fd.firmante) AS firmante_nombre,
            c.firmado_en,
            COALESCE(c.hash_pades, fd.sha256_firmado) AS hash_pades
       FROM sigd_doc.certificado_estudios_superiores c
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = c.firmado_por
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
       LEFT JOIN sigd_doc.firma_digital_documento fd
         ON fd.documento_id = c.documento_adjunto_id
        AND fd.estado = 'FIRMADO_DIGITALMENTE'
      WHERE c.expediente_id = $1::uuid AND c.estado <> 'ANULADO'
      ORDER BY c.creado_en DESC
      LIMIT 1`,
    [expedienteId],
  );

  let extraMetaCert: {
    modalidad_documento?: ModalidadCertificadoEstudios | null;
    referencia_certificado_fisico?: string | null;
    fecha_emision_fisica?: string | null;
    revisado_por?: string | null;
    revisado_por_nombre?: string | null;
    revisado_en?: Date | string | null;
    entregado_por?: string | null;
    entregado_por_nombre?: string | null;
    entregado_en?: Date | string | null;
  } | null = null;
  if (certRes.rows.length === 1) {
    const extraRows = await querySegura<{
      modalidad_documento: ModalidadCertificadoEstudios | null;
      referencia_certificado_fisico: string | null;
      fecha_emision_fisica: string | null;
      revisado_por: string | null;
      revisado_por_nombre: string | null;
      revisado_en: Date | string | null;
      entregado_por: string | null;
      entregado_por_nombre: string | null;
      entregado_en: Date | string | null;
    }>(
      conexion,
      'sp_cert_extra_m70',
      `SELECT c.modalidad_documento,
              c.referencia_certificado_fisico,
              c.fecha_emision_fisica::text,
              c.revisado_por::text,
              COALESCE(pn_rev.nombre_completo, cu_rev.usuario) AS revisado_por_nombre,
              c.revisado_en,
              c.entregado_por::text,
              COALESCE(pn_ent.nombre_completo, cu_ent.usuario) AS entregado_por_nombre,
              c.entregado_en
         FROM sigd_doc.certificado_estudios_superiores c
         LEFT JOIN sigd_auth.cuenta_usuario cu_rev ON cu_rev.id_usuario = c.revisado_por
         LEFT JOIN sigd_auth.persona_natural pn_rev ON pn_rev.id_persona = cu_rev.id_persona
         LEFT JOIN sigd_auth.cuenta_usuario cu_ent ON cu_ent.id_usuario = c.entregado_por
         LEFT JOIN sigd_auth.persona_natural pn_ent ON pn_ent.id_persona = cu_ent.id_persona
        WHERE c.certificado_id = $1::uuid
        LIMIT 1`,
      [certRes.rows[0].certificado_id],
    );
    extraMetaCert = extraRows[0] ?? null;
  }

  const archivoDigCert = certRes.rows[0]?.documento_adjunto_id
    ? digitalizadosDisponibles.find((d) => d.documentoAdjuntoId === certRes.rows[0].documento_adjunto_id) ?? null
    : null;
  const modalidadCertResuelta: ModalidadCertificadoEstudios =
    extraMetaCert?.modalidad_documento ??
    (certRes.rows[0]?.estado?.startsWith('DIGITALIZADO_') ? 'FISICO_DIGITALIZADO' : modalidadDocumento);

  const certificado: CertificadoEstudiosSuperioresDTO | null =
    certRes.rows.length === 1
      ? {
          certificadoId: certRes.rows[0].certificado_id,
          expedienteId: certRes.rows[0].expediente_id,
          modalidadDocumento: modalidadCertResuelta,
          verificacionId: certRes.rows[0].verificacion_id,
          numeroBorrador: certRes.rows[0].numero_borrador,
          numeroCertificado: certRes.rows[0].numero_certificado,
          referenciaCertificadoFisico: extraMetaCert?.referencia_certificado_fisico ?? null,
          fechaEmisionFisica: extraMetaCert?.fecha_emision_fisica ?? null,
          titularNombre: certRes.rows[0].titular_nombre,
          titularDocumento: certRes.rows[0].titular_documento,
          programaEstudios: certRes.rows[0].programa_estudios,
          planEstudios: certRes.rows[0].plan_estudios,
          semestresAcreditados:
            modalidadCertResuelta === 'ELECTRONICO_PADES_HISTORICO'
              ? normalizarSemestres(certRes.rows[0].semestres_acreditados)
              : [],
          horasAcademicas:
            modalidadCertResuelta === 'ELECTRONICO_PADES_HISTORICO' ? certRes.rows[0].horas_academicas : null,
          creditosTotales:
            modalidadCertResuelta === 'ELECTRONICO_PADES_HISTORICO' && certRes.rows[0].creditos_totales !== null
              ? Number(certRes.rows[0].creditos_totales)
              : null,
          promedioFinal:
            modalidadCertResuelta === 'ELECTRONICO_PADES_HISTORICO' && certRes.rows[0].promedio_final !== null
              ? Number(certRes.rows[0].promedio_final)
              : null,
          periodoEstudios: certRes.rows[0].periodo_estudios,
          numeroActa: certRes.rows[0].numero_acta,
          asunto: certRes.rows[0].asunto,
          cvd: certRes.rows[0].cvd,
          estado: certRes.rows[0].estado,
          documentoAdjuntoId: certRes.rows[0].documento_adjunto_id,
          proyectadoPor: certRes.rows[0].proyectado_por,
          fechaProyeccion: certRes.rows[0].fecha_proyeccion,
          firmadoPor: certRes.rows[0].firmado_por,
          firmanteNombre: certRes.rows[0].firmante_nombre,
          firmadoEn: toIsoStringOrNull(certRes.rows[0].firmado_en),
          hashPades: certRes.rows[0].hash_pades,
          revisadoPor: extraMetaCert?.revisado_por ?? null,
          revisadoPorNombre: extraMetaCert?.revisado_por_nombre ?? archivoDigCert?.revisadoPorNombre ?? null,
          revisadoEn: toIsoStringOrNull(extraMetaCert?.revisado_en) ?? archivoDigCert?.revisadoEn ?? null,
          entregadoPor: extraMetaCert?.entregado_por ?? null,
          entregadoPorNombre: extraMetaCert?.entregado_por_nombre ?? null,
          entregadoEn: toIsoStringOrNull(extraMetaCert?.entregado_en),
          archivoDigitalizado: archivoDigCert,
        }
      : null;

  let programaSolicitado: ProgramaSolicitadoCertificadoDTO | null = exp.programa_id
    ? {
        programaId: exp.programa_id,
        codigo: exp.programa_codigo === 'GAD' ? 'ADE' : (exp.programa_codigo ?? ''),
        nombre: exp.programa_nombre ?? '',
        areaCoordinacionId: exp.coord_area_id ?? null,
        areaCoordinacionCodigo: exp.coord_area_codigo ?? null,
        areaCoordinacionNombre: exp.coord_area_nombre ?? null,
      }
    : null;

  if (!programaSolicitado && registrosAcademicosDisponibles.length === 1) {
    const regUnico = registrosAcademicosDisponibles[0];
    try {
      const pMatch = await conexion.query<{
        programa_id: string;
        codigo: string;
        nombre: string;
        area_id: string | null;
        area_codigo: string | null;
        area_nombre: string | null;
      }>(
        `SELECT pe.programa_id::text, pe.codigo, pe.nombre,
                a.area_id::text, a.codigo AS area_codigo, a.nombre AS area_nombre
           FROM sigd_org.programa_estudio pe
           LEFT JOIN sigd_org.area a ON a.programa_id = pe.programa_id AND a.vigente = TRUE
          WHERE pe.vigente = TRUE
            AND (LOWER(pe.nombre) = LOWER($1) OR LOWER($1) LIKE '%' || LOWER(pe.nombre) || '%')
          LIMIT 1`,
        [regUnico.programaEstudios],
      );
      if (pMatch.rows[0]) {
        const pm = pMatch.rows[0];
        programaSolicitado = {
          programaId: pm.programa_id,
          codigo: pm.codigo === 'GAD' ? 'ADE' : pm.codigo,
          nombre: pm.nombre,
          areaCoordinacionId: pm.area_id,
          areaCoordinacionCodigo: pm.area_codigo,
          areaCoordinacionNombre: pm.area_nombre,
        };
      }
    } catch {
      // fallback no bloqueante
    }
  }

  let planFirmas: PlanFirmasCertificadoEstudiosDTO | null = null;
  if (
    modalidadDocumento === 'ELECTRONICO_PADES_HISTORICO' &&
    certificado?.modalidadDocumento === 'ELECTRONICO_PADES_HISTORICO' &&
    certificado?.documentoAdjuntoId
  ) {
    try {
      const docInstRes = await conexion.query<{
        estado: string;
        numero_oficial: string | null;
        preparacion_json: string | null;
      }>(
        `SELECT d.estado,
                d.numero_oficial,
                (SELECT e.detalle
                   FROM sigd_doc.documento_institucional_evento e
                  WHERE e.documento_id = d.documento_id
                    AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                  ORDER BY e.creado_en DESC
                  LIMIT 1) AS preparacion_json
           FROM sigd_doc.documento_institucional d
          WHERE d.documento_id = $1::uuid
          LIMIT 1`,
        [certificado.documentoAdjuntoId],
      );
      if (docInstRes.rows.length === 1) {
        const docRow = docInstRes.rows[0];
        let firmantesBase: FirmantePlanDTO[] = [];
        if (docRow.preparacion_json && docRow.preparacion_json.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(docRow.preparacion_json) as { firmantes?: FirmantePlanDTO[] };
            if (Array.isArray(parsed.firmantes)) firmantesBase = parsed.firmantes;
          } catch {
            // ignorar JSON malformado
          }
        }
        if (firmantesBase.length > 0) {
          const evRes = await conexion.query<{
            tipo_evento: string;
            detalle: string;
            actor_id: string | null;
          }>(
            `SELECT tipo_evento, detalle, actor_id::text
               FROM sigd_doc.documento_institucional_evento
              WHERE documento_id = $1::uuid
                AND tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
              ORDER BY creado_en ASC`,
            [certificado.documentoAdjuntoId],
          );
          const planVivo = reconstruirPlanFirmasDesdeEventos(
            firmantesBase,
            evRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
          );
          const actorFlujo: ActorFlujoDocumental | null = actorContexto
            ? {
                accesoGlobal: actorContexto.roles.includes('DIRECTOR'),
                areaCodigo: actorContexto.areaCodigo ?? null,
                roles: [...actorContexto.roles],
                permisos: [...(actorContexto.permisos ?? [])],
                puedeRevisar: false,
                puedeAprobar: false,
                puedePrepararFirma: false,
                puedeFirmar: actorContexto.roles.some((r) =>
                  ['DIRECTOR', 'SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA'].includes(r),
                ),
              }
            : null;
          const puedeFirmarUsuarioActual =
            actorContexto && actorFlujo
              ? esPendienteDeFirmaDelActor(
                  { estado: docRow.estado, numero_oficial: docRow.numero_oficial },
                  actorContexto.id,
                  actorFlujo,
                  planVivo,
                )
              : false;
          const yaFirmoUsuarioActual = Boolean(
            actorContexto && planVivo.firmantesCompletadosIds.includes(actorContexto.id),
          );
          const estadoFirmaResumen: 'PENDIENTE_FIRMA' | 'FIRMA_PARCIAL' | 'FIRMADO' =
            planVivo.finalizacionTecnicaDemo ||
            (docRow.estado === 'FIRMADO' && planVivo.firmasCompletadas >= planVivo.firmantes.length)
              ? 'FIRMADO'
              : planVivo.firmasCompletadas > 0
                ? 'FIRMA_PARCIAL'
                : 'PENDIENTE_FIRMA';
          planFirmas = {
            documentoId: certificado.documentoAdjuntoId,
            estadoDocumento: docRow.estado,
            estadoFirmaResumen,
            firmasRequeridas: planVivo.firmantes.length,
            firmasCompletadas: planVivo.firmasCompletadas,
            firmasPendientes: planVivo.firmasPendientes,
            siguienteFirmanteOrden: planVivo.siguienteFirmante?.orden ?? null,
            siguienteFirmanteAreaCodigo: planVivo.siguienteFirmante?.areaCodigo ?? null,
            siguienteFirmanteCargo: planVivo.siguienteFirmante
              ? formatearEtiquetaFirmanteInstitucional(planVivo.siguienteFirmante)
              : null,
            puedeFirmarUsuarioActual,
            yaFirmoUsuarioActual,
            firmantes: planVivo.firmantes.map((f) => ({
              orden: f.orden,
              areaCodigo: f.areaCodigo,
              rolEsperado: f.rolEsperado,
              etiquetaCargo: formatearEtiquetaFirmanteInstitucional(f),
              motivo: f.motivo ?? null,
              estadoFirma: f.estadoFirma,
            })),
          };
        }
      }
    } catch {
      // Compatibilidad con entornos unitarios sin tablas M42
    }
  }

  return {
    esCertificadoEstudios: esCertificado,
    modalidadDocumento,
    codigoProcedimiento: exp.procedimiento_codigo,
    procedimientoNombre: exp.procedimiento_nombre,
    expediente: {
      expedienteId: exp.expediente_id,
      cut: exp.cut,
      estadoActual: exp.estado,
      areaActualId: exp.area_actual_id,
      areaActualCodigo: exp.area_codigo,
      solicitanteId: exp.solicitante_id,
      solicitanteNombre: exp.solicitante_nombre,
      solicitanteDocumento: exp.solicitante_documento,
    },
    programaSolicitado,
    rutasSimplificadas: {
      areaSecId: exp.area_sec_id ?? null,
      areaDgId: exp.area_dg_id ?? null,
      requiereDocenteEvaluador: false,
      requiereJefaturaUnidadAcademica: false,
    },
    pagoTesoreria,
    checklistObligatorioCompleto,
    observacionesPendientes,
    registrosAcademicosDisponibles,
    verificacionAcademica,
    certificado,
    digitalizadosDisponibles,
    planFirmas,
  };
}

async function exigirSecretarioEnCustodiaSec(
  conexion: ConexionSql,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  modo: 'VERIFICACION' | 'PROYECCION' = 'PROYECCION',
): Promise<{
  cut: string;
  areaSecId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  areaProgramaId: string | null;
  solicitanteId: string;
  solicitanteNombre: string;
  solicitanteDocumento: string;
  procedimientoCodigo: string | null;
  tupaFuente: unknown;
}> {
  const esRolProhibido = roles.some((r) => r === 'ADMINISTRADOR' || r === 'CIUDADANO');
  const tieneRolSecretario = roles.includes('SECRETARIO') && !esRolProhibido;
  const tieneRolCoordinador = roles.includes('COORDINADOR_AREA') && !esRolProhibido;

  if (modo === 'VERIFICACION') {
    if (!tieneRolSecretario && !tieneRolCoordinador) {
      throw new ForbiddenError({
        detail: 'Se requiere el rol COORDINADOR_AREA (Coordinación Académica) o SECRETARIO (Secretaría Académica) para registrar la verificación académica.',
      });
    }
  } else if (!tieneRolSecretario) {
    throw new ForbiddenError({
      detail: 'Se requiere el rol SECRETARIO (Secretaría Académica) para esta actuación.',
    });
  }
  await exigirNoAutoActuacionSobreExpedientePropio(conexion, usuarioId, expedienteId, 'verificar o proyectar Certificado de Estudios de');

  const expRes = await conexion.query<{
    expediente_id: string;
    codigo_expediente: string;
    area_id: string | null;
    area_codigo: string | null;
    area_nombre: string | null;
    area_programa_id?: string | null;
    solicitante_id: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
    procedimiento_codigo?: string | null;
    tupa_fuente?: unknown;
  }>(
    `SELECT e.expediente_id,
            e.codigo_expediente,
            COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text) AS area_id,
            a.codigo AS area_codigo,
            a.nombre AS area_nombre,
            a.programa_id::text AS area_programa_id,
            e.solicitante_id,
            COALESCE(pn.nombre_completo, pj.razon_social, cu.usuario, 'Administrado') AS solicitante_nombre,
            COALESCE(NULLIF(p.id_documento, ''), cu.usuario) AS solicitante_documento,
            t.codigo AS procedimiento_codigo,
            t.tupa_fuente
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
       LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
      WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
    [expedienteId],
  );

  if (expRes.rowCount === 0) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }

  const exp = expRes.rows[0];
  if (modo === 'VERIFICACION') {
    const esAreaCoordinacionAcademica = Boolean(exp.area_codigo && exp.area_codigo.startsWith('COORD_'));
    const areaValida =
      (esAreaCoordinacionAcademica && (tieneRolCoordinador || tieneRolSecretario)) ||
      (exp.area_codigo === 'SEC' && tieneRolSecretario);
    if (!areaValida) {
      throw new ConflictError({
        code: 'EXPEDIENTE_NO_EN_AREA_ACADEMICA',
        detail: `El expediente se encuentra actualmente en el área '${exp.area_codigo ?? 'SIN_AREA'}'. Debe estar en la Coordinación Académica correspondiente (COORD_*) o Secretaría Académica (SEC) con el rol correspondiente para verificar antecedentes académicos.`,
      });
    }
  } else if (exp.area_codigo !== 'SEC') {
    throw new ConflictError({
      code: 'EXPEDIENTE_NO_EN_SECRETARIA_ACADEMICA',
      detail: `El expediente se encuentra actualmente en el área '${exp.area_codigo ?? 'SIN_AREA'}'. Debe estar en Secretaría Académica (SEC) para proyectar el certificado.`,
    });
  }

  return {
    cut: exp.codigo_expediente,
    areaSecId: exp.area_id,
    areaCodigo: exp.area_codigo,
    areaNombre: exp.area_nombre ?? null,
    areaProgramaId: exp.area_programa_id ?? null,
    solicitanteId: exp.solicitante_id,
    solicitanteNombre: exp.solicitante_nombre,
    solicitanteDocumento: exp.solicitante_documento ?? '',
    procedimientoCodigo: exp.procedimiento_codigo ?? null,
    tupaFuente: exp.tupa_fuente ?? null,
  };
}

export async function registrarVerificacionAcademicaEstudios(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos: {
    registroEstudioId?: string | null;
    resultado: 'FAVORABLE' | 'OBSERVADO' | 'IMPROCEDENTE';
    observacionesAcademicas: string;
  },
): Promise<VerificacionAcademicaEstudiosDTO> {
  const observacionesLimpias = (datos.observacionesAcademicas ?? '').trim();
  if (observacionesLimpias.length < 10) {
    throw new ValidationError({
      invalidParams: [{
        name: 'observacionesAcademicas',
        reason: 'Las observaciones de verificación académica deben tener al menos 10 caracteres.',
      }],
    });
  }

  const contextoSec = await exigirSecretarioEnCustodiaSec(cliente, expedienteId, usuarioId, roles, 'VERIFICACION');
  const estadoPrevio = await obtenerEstadoCertificadoEstudiosExpediente(cliente, expedienteId);
  if (!estadoPrevio) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }
  if (estadoPrevio.modalidadDocumento === 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_PROYECCION',
      detail: 'Este expediente de SUZ26-035 opera exclusivamente mediante certificado físico digitalizado. No se registran ni verifican historiales de notas internos en SIGD.',
    });
  }

  if (estadoPrevio.certificado && ['EN_FIRMA', 'EMITIDO_FIRMADO', 'NOTIFICADO'].includes(estadoPrevio.certificado.estado)) {
    throw new ConflictError({
      code: 'CERTIFICADO_EN_DESPACHO_O_FIRMADO',
      detail: `No es posible alterar la verificación académica porque el certificado ya se encuentra en estado ${estadoPrevio.certificado.estado}.`,
    });
  }

  let registroSeleccionado: RegistroEstudiosSuperioresDTO | null = null;
  if (datos.registroEstudioId) {
    registroSeleccionado =
      estadoPrevio.registrosAcademicosDisponibles.find((r) => r.registroEstudioId === datos.registroEstudioId) ?? null;
    if (!registroSeleccionado) {
      throw new ValidationError({
        invalidParams: [{ name: 'registroEstudioId', reason: 'El registro de estudios seleccionado no corresponde a este administrado.' }],
      });
    }
  }

  const verifPrevia = estadoPrevio.verificacionAcademica;
  if (
    verifPrevia &&
    verifPrevia.vigente &&
    verifPrevia.resultado === datos.resultado &&
    (verifPrevia.registroEstudioId ?? null) === (registroSeleccionado?.registroEstudioId ?? null) &&
    verifPrevia.observacionesAcademicas.trim() === observacionesLimpias
  ) {
    throw new ConflictError({
      code: 'VERIFICACION_ACADEMICA_DUPLICADA',
      detail: 'Esta verificación académica ya fue registrada y permanece vigente para el expediente.',
    });
  }

  const pagoVerificado = estadoPrevio.pagoTesoreria.estado === 'VERIFICADO';
  const culminadoVerificado = Boolean(registroSeleccionado?.culminado);
  const aprobadoVerificado = Boolean(registroSeleccionado?.aprobado);
  const semestresVerificados = Number(
    registroSeleccionado?.semestresAprobadosCount ??
    registroSeleccionado?.totalSemestres ??
    (registroSeleccionado?.semestresAprobados ? registroSeleccionado.semestresAprobados.length : 0)
  );

  if (datos.resultado === 'FAVORABLE') {
    if (estadoPrevio.observacionesPendientes > 0) {
      throw new ConflictError({
        code: 'OBSERVACIONES_PENDIENTES',
        detail: 'No se puede emitir verificación FAVORABLE mientras existan observaciones administrativas pendientes de subsanación.',
      });
    }
    if (!estadoPrevio.checklistObligatorioCompleto) {
      throw new ConflictError({
        code: 'CHECKLIST_INCOMPLETO',
        detail: 'Debe completar la calificación favorable de los requisitos TUPA obligatorios antes de aprobar la verificación académica.',
      });
    }
    if (!registroSeleccionado) {
      throw new ValidationError({
        invalidParams: [{ name: 'registroEstudioId', reason: 'La verificación favorable exige seleccionar los antecedentes académicos de los 6 semestres.' }],
      });
    }
    if (!registroSeleccionado.identidadConsistente) {
      throw new ConflictError({
        code: 'IDENTIDAD_ACADEMICA_INCONSISTENTE',
        detail: `Bloqueo por inconsistencia de identidad académica: ${registroSeleccionado.detalleInconsistenciaIdentidad || 'Los datos del registro académico no corresponden al solicitante.'} Un certificado de estudios no puede acreditar antecedentes académicos de otra persona.`,
      });
    }
    if (contextoSec.areaCodigo && contextoSec.areaCodigo.startsWith('COORD_')) {
      const coincidePorProgramaId =
        Boolean(contextoSec.areaProgramaId) &&
        Boolean(registroSeleccionado.programaId) &&
        contextoSec.areaProgramaId === registroSeleccionado.programaId;
      const divergePorProgramaId =
        Boolean(contextoSec.areaProgramaId) &&
        Boolean(registroSeleccionado.programaId) &&
        contextoSec.areaProgramaId !== registroSeleccionado.programaId;
      let coincidePorNombre = false;
      if (!coincidePorProgramaId && !divergePorProgramaId && contextoSec.areaNombre) {
        const normalizarPrograma = (txt: string): string =>
          txt
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/^COORDINACION\s+(DE\s+)?/, '')
            .replace(/[^A-Z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const progCoord = normalizarPrograma(contextoSec.areaNombre);
        const progReg = normalizarPrograma(
          registroSeleccionado.programaNombreOficial || registroSeleccionado.programaEstudios,
        );
        coincidePorNombre = Boolean(
          !progCoord || !progReg || progReg.includes(progCoord) || progCoord.includes(progReg),
        );
      }
      if (divergePorProgramaId || (!coincidePorProgramaId && !coincidePorNombre && contextoSec.areaNombre)) {
        throw new ConflictError({
          code: 'PROGRAMA_ACADEMICO_INCONSISTENTE_CON_COORDINACION',
          detail: `El registro académico corresponde a '${registroSeleccionado.programaNombreOficial || registroSeleccionado.programaEstudios}', que no coincide con la coordinación académica actual '${contextoSec.areaNombre ?? contextoSec.areaCodigo}' (${contextoSec.areaCodigo}).`,
        });
      }
    }
    if (registroSeleccionado.programaCoincideConExpediente === false) {
      throw new ConflictError({
        code: 'PROGRAMA_ACADEMICO_INCONSISTENTE_CON_SOLICITUD',
        detail: `El registro académico corresponde a '${registroSeleccionado.programaNombreOficial || registroSeleccionado.programaEstudios}', que no coincide con el programa de estudios solicitado en el expediente ('${estadoPrevio.programaSolicitado?.nombre ?? 'no especificado'}').`,
      });
    }
    if (
      !registroSeleccionado.aptoParaCertificacion ||
      semestresVerificados !== 6 ||
      !culminadoVerificado ||
      !aprobadoVerificado ||
      registroSeleccionado.estadoAcademico !== 'CULMINADO_APROBADO'
    ) {
      const detalleMotivos = registroSeleccionado.motivosNoApto?.length
        ? ` ${registroSeleccionado.motivosNoApto.join(' ')}`
        : '';
      throw new ConflictError({
        code: 'ESTUDIOS_NO_CULMINADOS_O_DESAPROBADOS',
        detail: `No es posible emitir verificación FAVORABLE: el administrado registra ${semestresVerificados} semestres aprobados (requiere 6) y estado académico '${registroSeleccionado.estadoAcademico}'.${detalleMotivos}`,
      });
    }
    if (!pagoVerificado) {
      throw new ConflictError({
        code: 'PAGO_TESORERIA_NO_VERIFICADO',
        detail: 'El pago del derecho de tramitación en Tesorería (S/ 124.00) debe estar VERIFICADO para emitir una calificación favorable.',
      });
    }
  }

  await cliente.query(
    `UPDATE sigd_doc.verificacion_academica_estudios SET vigente = FALSE WHERE expediente_id = $1::uuid AND vigente = TRUE`,
    [expedienteId],
  );

  const insRes = await cliente.query<{
    verificacion_id: string;
    expediente_id: string;
    registro_estudio_id: string | null;
    dni_verificado: string;
    semestres_verificados: number;
    culminado_verificado: boolean;
    aprobado_verificado: boolean;
    pago_tesoreria_verificado: boolean;
    numero_recibo_tesoreria: string | null;
    numero_acta_referencia: string | null;
    programa_acreditado: string | null;
    horas_academicas: number | null;
    creditos_totales: string | null;
    promedio_final: string | null;
    detalle_semestres_verificados: unknown;
    resultado: 'FAVORABLE' | 'OBSERVADO' | 'IMPROCEDENTE';
    observaciones_academicas: string;
    verificado_por: string;
    verificado_en: Date;
    vigente: boolean;
  }>(
    `INSERT INTO sigd_doc.verificacion_academica_estudios (
       expediente_id, registro_estudio_id, dni_verificado,
       semestres_verificados, culminado_verificado, aprobado_verificado, pago_tesoreria_verificado,
       numero_recibo_tesoreria, numero_acta_referencia, programa_acreditado,
       horas_academicas, creditos_totales, promedio_final, detalle_semestres_verificados,
       resultado, observaciones_academicas, verificado_por, verificado_en, vigente
     ) VALUES (
       $1::uuid, $2::uuid, $3,
       $4, $5, $6, $7,
       $8, $9, $10,
       $11, $12, $13, $14::jsonb,
       $15, $16, $17::uuid, clock_timestamp(), TRUE
     ) RETURNING *`,
    [
      expedienteId,
      registroSeleccionado?.registroEstudioId ?? null,
      contextoSec.solicitanteDocumento,
      semestresVerificados,
      culminadoVerificado,
      aprobadoVerificado,
      pagoVerificado,
      estadoPrevio.pagoTesoreria.numeroRecibo ?? null,
      registroSeleccionado?.numeroActaFinal ?? null,
      registroSeleccionado?.programaEstudios ?? null,
      registroSeleccionado?.horasAcademicasTotales ?? null,
      registroSeleccionado?.creditosTotales ?? null,
      registroSeleccionado?.promedioFinal ?? null,
      JSON.stringify(registroSeleccionado?.semestresAprobados ?? []),
      datos.resultado,
      observacionesLimpias,
      usuarioId,
    ],
  );

  const row = insRes.rows[0];

  // Si es FAVORABLE, marcar el requisito FUT como cumplido en el expediente
  if (datos.resultado === 'FAVORABLE') {
    await cliente.query(
      `INSERT INTO sigd_doc.expediente_requisito (expediente_id, requisito_id, cumplido, verificado_en)
       SELECT $1::uuid, r.requisito_id, TRUE, clock_timestamp()
         FROM sigd_doc.requisito r
        WHERE r.tipo_tramite_id = (SELECT tipo_tramite_id FROM sigd_doc.expediente WHERE expediente_id = $1::uuid)
          AND r.codigo IN ('FUT', 'COMPROBANTE_PAGO')
       ON CONFLICT (expediente_id, requisito_id)
       DO UPDATE SET cumplido = TRUE, verificado_en = clock_timestamp()`,
      [expedienteId],
    );
  }

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'verificacion_academica_estudios',
    operacion: 'INSERT',
    usuario_id: usuarioId,
    datos_despues: {
      verificacion_id: row.verificacion_id,
      expediente_id: expedienteId,
      cut: contextoSec.cut,
      resultado: datos.resultado,
      semestres: semestresVerificados,
      pago_verificado: pagoVerificado,
    },
  });

  return {
    verificacionId: row.verificacion_id,
    expedienteId: row.expediente_id,
    registroEstudioId: row.registro_estudio_id,
    dniVerificado: row.dni_verificado,
    semestresVerificados: row.semestres_verificados,
    culminadoVerificado: row.culminado_verificado,
    aprobadoVerificado: row.aprobado_verificado,
    pagoTesoreriaVerificado: row.pago_tesoreria_verificado,
    numeroReciboTesoreria: row.numero_recibo_tesoreria,
    numeroActaReferencia: row.numero_acta_referencia,
    programaAcreditado: row.programa_acreditado,
    horasAcademicas: row.horas_academicas,
    creditosTotales: row.creditos_totales ? Number(row.creditos_totales) : null,
    promedioFinal: row.promedio_final ? Number(row.promedio_final) : null,
    detalleSemestresVerificados: normalizarSemestres(row.detalle_semestres_verificados),
    resultado: row.resultado,
    observacionesAcademicas: row.observaciones_academicas,
    verificadoPor: row.verificado_por,
    verificadorNombre: null,
    verificadoEn: row.verificado_en.toISOString(),
    vigente: row.vigente,
  };
}

export async function proyectarCertificadoEstudios(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos?: { asunto?: string; periodoEstudios?: string },
): Promise<CertificadoEstudiosSuperioresDTO> {
  const contextoSec = await exigirSecretarioEnCustodiaSec(cliente, expedienteId, usuarioId, roles);
  const estadoPrevio = await obtenerEstadoCertificadoEstudiosExpediente(cliente, expedienteId);
  if (!estadoPrevio) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }
  if (estadoPrevio.modalidadDocumento === 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_PROYECCION',
      detail: 'Este expediente opera exclusivamente mediante certificado físico digitalizado. SIGD no genera ni proyecta certificados de estudios desde plantillas.',
    });
  }

  if (estadoPrevio.pagoTesoreria.estado !== 'VERIFICADO') {
    throw new ConflictError({
      code: 'PAGO_TESORERIA_REQUERIDO',
      detail: 'El pago del derecho de tramitación (S/ 124.00) debe estar VERIFICADO en Tesorería para proyectar el certificado.',
    });
  }

  const verif = estadoPrevio.verificacionAcademica;
  if (!verif || verif.resultado !== 'FAVORABLE' || !verif.culminadoVerificado || !verif.aprobadoVerificado || verif.semestresVerificados !== 6) {
    throw new ConflictError({
      code: 'VERIFICACION_ACADEMICA_FAVORABLE_REQUERIDA',
      detail: 'Secretaría Académica debe registrar previamente la Verificación Académica FAVORABLE acreditando los 6 semestres culminados y aprobados en el IESTP Suiza.',
    });
  }

  if (estadoPrevio.certificado && ['EN_FIRMA', 'EMITIDO_FIRMADO', 'NOTIFICADO'].includes(estadoPrevio.certificado.estado)) {
    throw new ConflictError({
      code: 'CERTIFICADO_YA_ELEVADO_O_EMITIDO',
      detail: `El expediente ya cuenta con el certificado ${estadoPrevio.certificado.numeroCertificado || estadoPrevio.certificado.numeroBorrador} en estado ${estadoPrevio.certificado.estado}.`,
    });
  }

  const reg = estadoPrevio.registrosAcademicosDisponibles.find((r) => r.registroEstudioId === verif.registroEstudioId);
  if (!reg) {
    throw new ConflictError({
      code: 'REGISTRO_ACADEMICO_NO_ENCONTRADO',
      detail: 'No se encontró el registro de estudios vinculado a la verificación académica favorable.',
    });
  }

  if (!reg.identidadConsistente) {
    throw new ConflictError({
      code: 'IDENTIDAD_ACADEMICA_INCONSISTENTE',
      detail: `Bloqueo al proyectar certificado: ${reg.detalleInconsistenciaIdentidad || 'La identidad académica no corresponde al solicitante.'}`,
    });
  }
  if (!reg.aptoParaCertificacion) {
    throw new ConflictError({
      code: 'ESTUDIOS_NO_CULMINADOS_O_DESAPROBADOS',
      detail: `Bloqueo al proyectar certificado: ${reg.motivosNoApto.join(' ') || 'El historial académico no cumple las condiciones de aprobación de los 6 semestres.'}`,
    });
  }

  const tipoDocRes = await cliente.query<{ tipo_documental_id: string }>(
    `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'CERTIFICADO_ESTUDIOS' AND vigente = TRUE LIMIT 1`,
  );
  const tipoDocId = tipoDocRes.rows[0]?.tipo_documental_id;
  if (!tipoDocId) {
    throw new Error("El tipo documental 'CERTIFICADO_ESTUDIOS' no se encuentra configurado en sigd_doc.tipo_documento.");
  }

  const anio = new Date().getFullYear();
  let numeroBorrador = estadoPrevio.certificado?.numeroBorrador;
  if (!numeroBorrador) {
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`secuencia_certificado_estudios_${anio}`]);
    const seqRes = await cliente.query<{ max_correlativo: string }>(
      `SELECT COALESCE(MAX(
         NULLIF(regexp_replace(numero_borrador, '^.*-([0-9]+)$', '\\1'), numero_borrador)::int
       ), 0)::text AS max_correlativo
         FROM sigd_doc.certificado_estudios_superiores
        WHERE numero_borrador LIKE 'BORR-EST-' || $1 || '-%'`,
      [String(anio)],
    );
    const siguiente = parseInt(seqRes.rows[0]?.max_correlativo || '0', 10) + 1;
    numeroBorrador = `BORR-EST-${anio}-${String(siguiente).padStart(4, '0')}`;
  }

  const asunto = datos?.asunto?.trim() || `Certificado de Estudios Superiores (6 semestres) — ${reg.apellidosNombres} (${reg.programaEstudios})`;
  const periodoEstudios = datos?.periodoEstudios?.trim() || `${reg.periodoIngreso} a ${reg.periodoEgreso ?? '2023-II'}`;
  const actaAcademica = reg.numeroActaFinal ?? 'ACTA-CONS-INSTITUCIONAL';
  const fechaHoy = new Date();
  const fechaTexto = formatearFechaEspanol(fechaHoy);

  // Generación de CVD preliminar para trazabilidad documental
  const cvd = `CVD-EST-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
  const etiquetaTupa = formatearEtiquetaProcedimientoTupa(
    contextoSec.procedimientoCodigo ?? estadoPrevio.codigoProcedimiento,
    contextoSec.tupaFuente,
  );

  const contenidoPdf = construirContenidoCertificadoEstudios({
    esBorrador: true,
    numeroDocumento: numeroBorrador,
    cut: contextoSec.cut,
    etiquetaTupa,
    titularNombre: reg.apellidosNombres,
    titularDocumento: reg.numeroDocumentoIdentidad,
    codigoMatricula: reg.codigoMatricula,
    programaEstudios: reg.programaEstudios,
    planEstudios: reg.planEstudios,
    periodoEstudios,
    creditosTotales: reg.creditosTotales,
    horasAcademicas: reg.horasAcademicasTotales,
    promedioFinal: reg.promedioFinal,
    notaMinimaAprobatoria: reg.notaMinimaAprobatoria,
    numeroActa: actaAcademica,
    numeroRecibo: estadoPrevio.pagoTesoreria.numeroRecibo ?? 'VERIFICADO',
    semestres: reg.semestresAprobados,
    fechaTexto,
    cvd,
    esSinteticoDemo: reg.esSinteticoDemo,
  });

  const urlPublicaCvd = construirUrlVerificacionPublica(cvd);
  const qrPngBytes = await generarQrVerificacionPng(urlPublicaCvd).catch(() => undefined);

  const pdfGenerado = await a4GeneratorService.generar(contenidoPdf, {
    membrete: {
      institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
      direccion: 'Carretera Federico Basadre Km. 5.700 — Pucallpa, Ucayali, Perú · RUC 20154572873',
      estiloEncabezado: 'CENTRADO_INSTITUCIONAL',
      subtituloAcademico: 'Demostración académica — Sin validez institucional oficial',
      tipoDocumento: 'CERTIFICADO DE ESTUDIOS SUPERIORES',
      numeroDocumento: `N.° ${numeroBorrador}  |  Borrador de verificación`,
      correlativo: `${numeroBorrador} · Expediente ${contextoSec.cut}`,
      sigla: `IESTP Público "Suiza" · Certificado de Estudios Superiores · ${numeroBorrador}`,
      logoPngBytes: obtenerInsigniaSuizaPng(),
      esModoDemoDnie: true,
      pieNota: LEYENDA_ACADEMICA_PIE,
      ...(qrPngBytes ? { verificacionCvd: { cvd, urlPublica: urlPublicaCvd, qrPngBytes } } : {}),
    },
    margenesMm: { superior: 18, inferior: 18, izquierdo: 18, derecho: 18 },
    reservaFirmaDigital: {
      cantidadFirmantes: 2,
      incluirBloqueQrCvd: true,
      firmantesEtiquetas: construirEtiquetasFirmantesCertificadoEstudios(reg.programaEstudios),
      mostrarGuiaEspacioFirma: true,
    },
  });

  const s3Key = `certificados-estudios/${numeroBorrador}.pdf`;
  const subido = await subirPdfCertificadoS3(s3Key, pdfGenerado.bytes);
  const nombreArchivo = `${numeroBorrador}.pdf`;

  let documentoAdjuntoId: string;
  if (estadoPrevio.certificado?.documentoAdjuntoId) {
    documentoAdjuntoId = estadoPrevio.certificado.documentoAdjuntoId;
    await cliente.query(
      `UPDATE sigd_doc.documento_adjunto
          SET sha256 = $2, tamano_bytes = $3, nombre_archivo = $4, mime_type = 'application/pdf'
        WHERE documento_adjunto_id = $1::uuid`,
      [documentoAdjuntoId, subido.sha256, subido.tamanoBytes, nombreArchivo],
    );
  } else {
    const adjRes = await cliente.query<{ documento_adjunto_id: string }>(
      `INSERT INTO sigd_doc.documento_adjunto (
         expediente_id, tipo_documental_id, s3_bucket, s3_key,
         nombre_archivo, mime_type, tamano_bytes, sha256,
         subido_por
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4,
         $5, 'application/pdf', $6, $7,
         $8::uuid
       ) RETURNING documento_adjunto_id::text`,
      [
        expedienteId,
        tipoDocId,
        subido.bucket,
        subido.key,
        nombreArchivo,
        subido.tamanoBytes,
        subido.sha256,
        usuarioId,
      ],
    );
    documentoAdjuntoId = adjRes.rows[0].documento_adjunto_id;

    const foliosActuales = await cliente.query<{ folio_inicio: number }>(
      `SELECT COALESCE(MAX(folio_fin), 0) + 1 AS folio_inicio
         FROM sigd_tra.expediente_documento_folio
        WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );
    const folioInicio = Number(foliosActuales.rows[0]?.folio_inicio ?? 1);
    const folioFin = folioInicio + Math.max(1, pdfGenerado.paginas) - 1;

    await cliente.query(
      `INSERT INTO sigd_tra.expediente_documento_folio (
         expediente_id, id_documento, folio_inicio, folio_fin, asignado_por
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid)`,
      [expedienteId, documentoAdjuntoId, folioInicio, folioFin, usuarioId],
    );
  }

  const titularPersonaIdRes = await cliente.query<{ solicitante_id: string }>(
    `SELECT solicitante_id::text FROM sigd_doc.expediente WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );
  const titularPersonaId = titularPersonaIdRes.rows[0]?.solicitante_id;

  const certUpsert = await cliente.query<{
    certificado_id: string;
    expediente_id: string;
    verificacion_id: string;
    numero_borrador: string;
    numero_certificado: string | null;
    titular_persona_id: string;
    titular_nombre: string;
    titular_documento: string;
    programa_estudios: string;
    plan_estudios: string;
    semestres_acreditados: unknown;
    horas_academicas: number;
    creditos_totales: string;
    promedio_final: string;
    periodo_estudios: string;
    numero_acta: string;
    asunto: string;
    cvd: string;
    estado: 'BORRADOR_PENDIENTE_FIRMA' | 'EN_FIRMA' | 'EMITIDO_FIRMADO' | 'NOTIFICADO' | 'ANULADO';
    documento_adjunto_id: string;
    proyectado_por: string;
    fecha_proyeccion: string;
    firmado_por: string | null;
    firmado_en: Date | null;
    hash_pades: string | null;
  }>(
    `INSERT INTO sigd_doc.certificado_estudios_superiores (
       expediente_id, verificacion_id, numero_borrador,
       titular_persona_id, titular_nombre, titular_documento,
       programa_estudios, plan_estudios, semestres_acreditados,
       horas_academicas, creditos_totales, promedio_final,
       periodo_estudios, numero_acta, asunto, cvd, estado,
       documento_adjunto_id, proyectado_por, fecha_proyeccion
     ) VALUES (
       $1::uuid, $2::uuid, $3,
       $4::uuid, $5, $6,
       $7, $8, $9::jsonb,
       $10, $11, $12,
       $13, $14, $15, $16, 'BORRADOR_PENDIENTE_FIRMA',
       $17::uuid, $18::uuid, (now() AT TIME ZONE 'America/Lima')::date
     )
     ON CONFLICT (expediente_id) WHERE estado <> 'ANULADO'
     DO UPDATE SET
       verificacion_id = EXCLUDED.verificacion_id,
       asunto = EXCLUDED.asunto,
       semestres_acreditados = EXCLUDED.semestres_acreditados,
       horas_academicas = EXCLUDED.horas_academicas,
       creditos_totales = EXCLUDED.creditos_totales,
       promedio_final = EXCLUDED.promedio_final,
       periodo_estudios = EXCLUDED.periodo_estudios,
       numero_acta = EXCLUDED.numero_acta,
       cvd = EXCLUDED.cvd,
       documento_adjunto_id = EXCLUDED.documento_adjunto_id,
       fecha_proyeccion = EXCLUDED.fecha_proyeccion
     RETURNING *`,
    [
      expedienteId,
      verif.verificacionId,
      numeroBorrador,
      titularPersonaId,
      reg.apellidosNombres,
      reg.numeroDocumentoIdentidad,
      reg.programaEstudios,
      reg.planEstudios,
      JSON.stringify(reg.semestresAprobados),
      reg.horasAcademicasTotales,
      reg.creditosTotales,
      reg.promedioFinal,
      periodoEstudios,
      actaAcademica,
      asunto,
      cvd,
      documentoAdjuntoId,
      usuarioId,
    ],
  );

  const row = certUpsert.rows[0];

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_estudios_superiores',
    operacion: estadoPrevio.certificado ? 'UPDATE' : 'INSERT',
    usuario_id: usuarioId,
    datos_despues: {
      certificado_id: row.certificado_id,
      expediente_id: expedienteId,
      numero_borrador: numeroBorrador,
      cvd,
      sha256: subido.sha256,
      s3_key: subido.key,
      estado: 'BORRADOR_PENDIENTE_FIRMA',
    },
  });

  await insertarEvento(cliente, {
    agregado: 'certificado_estudios',
    tipo_evento: 'CertificadoEstudiosProyectado',
    payload: {
      identidad: { expediente_id: expedienteId, cut: contextoSec.cut, certificado_id: row.certificado_id },
      contexto: { usuario_actor_id: usuarioId, area_id: contextoSec.areaSecId },
      datos_especificos: { numero_borrador: numeroBorrador, documento_adjunto_id: documentoAdjuntoId },
    },
  });

  return {
    certificadoId: row.certificado_id,
    expedienteId: row.expediente_id,
    modalidadDocumento: 'ELECTRONICO_PADES_HISTORICO',
    verificacionId: row.verificacion_id,
    numeroBorrador: row.numero_borrador,
    numeroCertificado: row.numero_certificado,
    titularNombre: row.titular_nombre,
    titularDocumento: row.titular_documento,
    programaEstudios: row.programa_estudios,
    planEstudios: row.plan_estudios,
    semestresAcreditados: normalizarSemestres(row.semestres_acreditados),
    horasAcademicas: row.horas_academicas,
    creditosTotales: Number(row.creditos_totales),
    promedioFinal: Number(row.promedio_final),
    periodoEstudios: row.periodo_estudios,
    numeroActa: row.numero_acta,
    asunto: row.asunto,
    cvd: row.cvd,
    estado: row.estado,
    documentoAdjuntoId: row.documento_adjunto_id,
    proyectadoPor: row.proyectado_por,
    fechaProyeccion: String(row.fecha_proyeccion),
    firmadoPor: row.firmado_por,
    firmadoEn: toIsoStringOrNull(row.firmado_en),
    hashPades: row.hash_pades,
  };
}

/**
 * Reserva atómicamente el correlativo oficial definitivo del Certificado de Estudios Superiores
 * en sigd_doc.correlativo_serie previo a firma digital (idempotente en reintentos, sin marcar firmado_en)
 * y genera el PDF A4 definitivo con el número oficial estampado ANTES de firmar.
 */
export async function reservarCorrelativoOficialCertificadoEstudiosParaFirma(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  opciones?: { anio?: number; areaCodigo?: string; institucionId?: string; permitirActualizacionDefinitiva?: boolean },
): Promise<{
  certificadoId: string;
  documentoId: string | null;
  numeroCertificado: string;
  cvd: string;
  estado: string;
  pdfBytes: Uint8Array;
  sha256: string;
  reutilizado: boolean;
  firmantes: FirmantePlanDTO[];
}> {
  const modalidadExp = await resolverModalidadCertificadoExpediente(cliente, expedienteId);
  if (modalidadExp === 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'MODALIDAD_FISICO_DIGITALIZADO_NO_PERMITE_FIRMA',
      detail: 'Los certificados de estudios en modalidad físico digitalizado no requieren firma digital DNIe ni preparación en SIGD Signer.',
    });
  }
  const cur = await cliente.query<{
    certificado_id: string;
    numero_borrador: string;
    numero_certificado: string | null;
    titular_persona_id: string;
    titular_nombre: string;
    titular_documento: string;
    programa_estudios: string;
    plan_estudios: string;
    horas_academicas: number;
    creditos_totales: string;
    promedio_final: string;
    periodo_estudios: string;
    numero_acta: string;
    asunto: string;
    proyectado_por: string;
    cvd: string;
    estado: string;
    semestres_acreditados: unknown;
    documento_adjunto_id: string | null;
    verificacion_id: string | null;
  }>(
    `SELECT certificado_id::text, numero_borrador, numero_certificado,
            titular_persona_id::text, titular_nombre, titular_documento, programa_estudios, plan_estudios,
            horas_academicas, creditos_totales::text, promedio_final::text,
            periodo_estudios, numero_acta, asunto, proyectado_por::text, cvd, estado, semestres_acreditados,
            documento_adjunto_id::text, verificacion_id::text
       FROM sigd_doc.certificado_estudios_superiores
      WHERE expediente_id = $1::uuid AND estado <> 'ANULADO'
      FOR UPDATE`,
    [expedienteId],
  );
  if (cur.rows.length !== 1) {
    throw new NotFoundError({ detail: 'No existe un certificado de estudios proyectado para preparar a firma.' });
  }
  const cert = cur.rows[0];
  if ((cert.estado === 'EMITIDO_FIRMADO' || cert.estado === 'NOTIFICADO') && !opciones?.permitirActualizacionDefinitiva) {
    throw new ConflictError({
      code: 'CERTIFICADO_YA_FIRMADO',
      detail: 'No se puede modificar la numeración de un certificado ya firmado.',
    });
  }

  // Protección absoluta: jamás regenerar el PDF si ya existe al menos una firma PAdES registrada
  if (cert.documento_adjunto_id && cert.numero_certificado) {
    const firmaPreviaRes = await cliente
      .query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
           FROM sigd_doc.documento_institucional_evento
          WHERE documento_id = $1::uuid
            AND tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'`,
        [cert.documento_adjunto_id],
      )
      .catch(() => ({ rows: [{ count: '0' }] }));
    if (Number(firmaPreviaRes.rows[0]?.count ?? 0) > 0) {
      throw new ConflictError({
        code: 'CERTIFICADO_EN_FIRMA_PARCIAL',
        detail: `El certificado ${cert.numero_certificado} ya cuenta con una firma PAdES registrada y no puede regenerarse; continúe la siguiente firma incremental.`,
      });
    }
  }

  const expMetaRes = await cliente.query<{
    codigo_expediente: string;
    solicitante_id: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
    procedimiento_codigo: string | null;
    tupa_fuente: unknown;
  }>(
    `SELECT e.codigo_expediente,
            e.solicitante_id::text,
            COALESCE(pn.nombre_completo, pj.razon_social, cu.usuario, 'Administrado') AS solicitante_nombre,
            COALESCE(NULLIF(p.id_documento, ''), cu.usuario) AS solicitante_documento,
            t.codigo AS procedimiento_codigo,
            t.tupa_fuente
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
      WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );
  const expMeta = expMetaRes.rows[0];
  if (expMeta) {
    const chequeoIdentidadDef = validarCorrespondenciaIdentidadAcademica(
      {
        id: expMeta.solicitante_id,
        nombre: expMeta.solicitante_nombre,
        documento: expMeta.solicitante_documento,
      },
      {
        personaId: cert.titular_persona_id,
        apellidosNombres: cert.titular_nombre,
        numeroDocumentoIdentidad: cert.titular_documento,
      },
    );
    if (!chequeoIdentidadDef.consistente) {
      throw new ConflictError({
        code: 'IDENTIDAD_ACADEMICA_INCONSISTENTE',
        detail: `Bloqueo antes de emitir certificado definitivo: ${chequeoIdentidadDef.motivos.join(' ')}`,
      });
    }
  }

  let numeroCertificado = cert.numero_certificado;
  let reutilizado = false;
  if (numeroCertificado) {
    reutilizado = true;
  } else {
    const anio = opciones?.anio ?? new Date().getUTCFullYear();
    const areaCodigo = (opciones?.areaCodigo ?? 'SEC').toUpperCase();
    const institucionId = opciones?.institucionId ?? '018f9805-51aa-7000-8111-2b00c3f00001';
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`serie_hist_est:${institucionId}:${areaCodigo}:${anio}`]);
    const histRes = await cliente.query<{ max_hist: number }>(
      `SELECT COALESCE(MAX(
         NULLIF(regexp_replace(numero_certificado, '^.*-([0-9]+)$', '\\1'), numero_certificado)::int
       ), 0)::int AS max_hist
         FROM sigd_doc.certificado_estudios_superiores
        WHERE numero_certificado LIKE 'EST-' || $1::text || '-%'`,
      [anio],
    );
    const maxHist = Number(histRes.rows[0]?.max_hist ?? 0);
    const serieRes = await cliente.query<{ ultimo_correlativo: number }>(
      `INSERT INTO sigd_doc.correlativo_serie (
         institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie, patron_nomenclatura, ultimo_correlativo
       ) VALUES ($1::uuid, 'CERTIFICADO_ESTUDIOS', $2, $3, 'EST', '{PREFIJO}-{ANIO}-{CORRELATIVO}', $4::int + 1)
       ON CONFLICT (institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie)
       DO UPDATE SET ultimo_correlativo = GREATEST(sigd_doc.correlativo_serie.ultimo_correlativo, $4::int) + 1, actualizado_en = now()
       RETURNING ultimo_correlativo`,
      [institucionId, areaCodigo, anio, maxHist],
    );
    numeroCertificado = `EST-${anio}-${String(Number(serieRes.rows[0].ultimo_correlativo)).padStart(4, '0')}`;
    await cliente.query(
      `UPDATE sigd_doc.certificado_estudios_superiores
          SET numero_certificado = $2, estado = 'EN_FIRMA'
        WHERE certificado_id = $1::uuid`,
      [cert.certificado_id, numeroCertificado],
    );
  }

  const semestresNormalizados = normalizarSemestres(cert.semestres_acreditados);
  const cut = expMeta?.codigo_expediente || 'EXP-2026';
  const etiquetaTupa = formatearEtiquetaProcedimientoTupa(expMeta?.procedimiento_codigo, expMeta?.tupa_fuente);
  const fechaHoy = new Date();
  const fechaTexto = formatearFechaEspanol(fechaHoy);

  let codigoMatricula: string | null = null;
  let numeroRecibo: string | null = null;
  let esSinteticoDemo = false;
  if (cert.verificacion_id) {
    const extraRes = await cliente.query<{
      codigo_matricula: string | null;
      numero_recibo_tesoreria: string | null;
      es_sintetico_demo?: boolean | null;
    }>(
      `SELECT r.codigo_matricula, v.numero_recibo_tesoreria, COALESCE(r.es_sintetico_demo, FALSE) AS es_sintetico_demo
         FROM sigd_doc.verificacion_academica_estudios v
         LEFT JOIN sigd_doc.registro_estudios_superiores r ON r.registro_estudio_id = v.registro_estudio_id
        WHERE v.verificacion_id = $1::uuid
        LIMIT 1`,
      [cert.verificacion_id],
    ).catch(() => ({
      rows: [] as Array<{
        codigo_matricula: string | null;
        numero_recibo_tesoreria: string | null;
        es_sintetico_demo?: boolean | null;
      }>,
    }));
    codigoMatricula = extraRes.rows[0]?.codigo_matricula ?? null;
    numeroRecibo = extraRes.rows[0]?.numero_recibo_tesoreria ?? null;
    esSinteticoDemo = Boolean(extraRes.rows[0]?.es_sintetico_demo);
  }

  let cvdEfectivo = cert.cvd;
  if (cert.documento_adjunto_id) {
    const fdd = await cliente.query<{ cvd: string }>(
      `SELECT cvd FROM sigd_doc.firma_digital_documento WHERE documento_id = $1::uuid`,
      [cert.documento_adjunto_id],
    );
    if (fdd.rows[0]?.cvd) {
      cvdEfectivo = fdd.rows[0].cvd;
    }
  }
  if (!cvdEfectivo || cvdEfectivo.startsWith('CVD-EST-')) {
    const anioCvd = new Date().getUTCFullYear();
    cvdEfectivo = `CVD-${anioCvd}-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
  }

  const contenidoPdf = construirContenidoCertificadoEstudios({
    esBorrador: false,
    numeroDocumento: numeroCertificado,
    cut,
    etiquetaTupa,
    titularNombre: cert.titular_nombre,
    titularDocumento: cert.titular_documento,
    codigoMatricula,
    programaEstudios: cert.programa_estudios,
    planEstudios: cert.plan_estudios,
    periodoEstudios: cert.periodo_estudios,
    creditosTotales: Number(cert.creditos_totales),
    horasAcademicas: cert.horas_academicas,
    promedioFinal: Number(cert.promedio_final),
    numeroActa: cert.numero_acta,
    numeroRecibo,
    semestres: semestresNormalizados,
    fechaTexto,
    cvd: cvdEfectivo,
    esSinteticoDemo,
  });

  const urlPublicaCvd = construirUrlVerificacionPublica(cvdEfectivo);
  const qrPngBytes = await generarQrVerificacionPng(urlPublicaCvd).catch(() => undefined);

  const pdfGenerado = await a4GeneratorService.generar(contenidoPdf, {
    membrete: {
      institucion: 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"',
      direccion: 'Carretera Federico Basadre Km. 5.700 — Pucallpa, Ucayali, Perú · RUC 20154572873',
      estiloEncabezado: 'CENTRADO_INSTITUCIONAL',
      subtituloAcademico: 'Demostración académica — Sin validez institucional oficial',
      tipoDocumento: 'CERTIFICADO DE ESTUDIOS SUPERIORES',
      numeroDocumento: `N.° ${numeroCertificado}`,
      correlativo: `${numeroCertificado} · Expediente ${cut}`,
      sigla: `IESTP Público "Suiza" · Certificado de Estudios Superiores · ${numeroCertificado}`,
      logoPngBytes: obtenerInsigniaSuizaPng(),
      esModoDemoDnie: true,
      pieNota: LEYENDA_ACADEMICA_PIE,
      ...(qrPngBytes ? { verificacionCvd: { cvd: cvdEfectivo, urlPublica: urlPublicaCvd, qrPngBytes } } : {}),
    },
    margenesMm: { superior: 18, inferior: 18, izquierdo: 18, derecho: 18 },
    reservaFirmaDigital: {
      cantidadFirmantes: 2,
      incluirBloqueQrCvd: true,
      firmantesEtiquetas: construirEtiquetasFirmantesCertificadoEstudios(cert.programa_estudios),
      mostrarGuiaEspacioFirma: false,
    },
  });

  const s3KeyDefinitivo = `certificados-estudios/${numeroCertificado}.pdf`;
  const subido = await subirPdfCertificadoS3(s3KeyDefinitivo, pdfGenerado.bytes);
  const nombreArchivoDefinitivo = `${numeroCertificado}.pdf`;

  if (cert.documento_adjunto_id) {
    await cliente.query(
      `UPDATE sigd_doc.documento_adjunto
          SET s3_key = $2,
              nombre_archivo = $3,
              sha256 = $4,
              tamano_bytes = $5
        WHERE documento_adjunto_id = $1::uuid`,
      [cert.documento_adjunto_id, subido.key, nombreArchivoDefinitivo, subido.sha256, subido.tamanoBytes],
    );
  }

  await cliente.query(
    `UPDATE sigd_doc.certificado_estudios_superiores
        SET cvd = $2
      WHERE certificado_id = $1::uuid`,
    [cert.certificado_id, cvdEfectivo],
  );

  const sha256 = subido.sha256;

  // Sincronización con la cadena documental multi-firma de DocuCore (reutilización real sin duplicar motor):
  // documento_id === cert.documento_adjunto_id -> un solo documento lógico compartido entre panel y bandeja.
  const institucionIdDoc = opciones?.institucionId ?? '018f9805-51aa-7000-8111-2b00c3f00001';
  let firmantesPlan: FirmantePlanDTO[] = [];
  if (cert.documento_adjunto_id) {
    firmantesPlan = await resolverPlanFirmantesOrganicore(
      cliente,
      'CERTIFICADO_ESTUDIOS',
      'SEC',
      null,
      false,
      {
        cargoDestinatario: cert.programa_estudios,
        asunto: cert.asunto,
        camposEspecificos: { programaEstudios: cert.programa_estudios },
      },
    );

    const numCorrelativoInt = Number(numeroCertificado.split('-').pop() ?? 1) || 1;
    let existeExpTra = false;
    await cliente.query('SAVEPOINT sp_chk_exp_tra').catch(() => undefined);
    try {
      const rExpTra = await cliente.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1::uuid) AS ok`,
        [expedienteId],
      );
      existeExpTra = Boolean(rExpTra.rows[0]?.ok);
      await cliente.query('RELEASE SAVEPOINT sp_chk_exp_tra').catch(() => undefined);
    } catch {
      await cliente.query('ROLLBACK TO SAVEPOINT sp_chk_exp_tra').catch(() => undefined);
      existeExpTra = false;
    }

    await cliente.query(
      `INSERT INTO sigd_doc.documento_institucional (
         documento_id, institucion_id, tipo_codigo, expediente_id, cut_referencia,
         creado_por, aprobado_por, aprobado_en, area_emisora_codigo,
         emisor_nombre, emisor_cargo, destinatario, cargo_destinatario,
         asunto, referencia, cuerpo, estado,
         numero_correlativo, numero_oficial, reservado_en,
         s3_bucket, s3_key, sha256_pdf, version
       ) VALUES (
         $1::uuid, $2::uuid, 'CERTIFICADO_ESTUDIOS', $3::uuid, $4,
         $5::uuid, $6::uuid, now(), 'SEC',
         'Secretaría Académica', 'Secretario Académico', $7, $8,
         $9, $10, $11, 'RESERVADO_PARA_FIRMA',
         $12, $13, now(),
         $14, $15, $16, 1
       )
       ON CONFLICT (documento_id) DO UPDATE
          SET numero_correlativo = EXCLUDED.numero_correlativo,
              numero_oficial = EXCLUDED.numero_oficial,
              s3_bucket = EXCLUDED.s3_bucket,
              s3_key = EXCLUDED.s3_key,
              sha256_pdf = EXCLUDED.sha256_pdf,
              estado = CASE
                WHEN sigd_doc.documento_institucional.estado IN ('FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO')
                  THEN sigd_doc.documento_institucional.estado
                ELSE 'RESERVADO_PARA_FIRMA'
              END,
              actualizado_en = now()`,
      [
        cert.documento_adjunto_id,
        institucionIdDoc,
        existeExpTra ? expedienteId : null,
        cut,
        cert.proyectado_por || usuarioId,
        usuarioId,
        cert.titular_nombre,
        cert.programa_estudios,
        cert.asunto,
        `${cut} · Acta N.° ${cert.numero_acta}`,
        `Certificado de Estudios Superiores (6 semestres) — ${cert.programa_estudios} (${cert.titular_nombre}, DNI ${cert.titular_documento}).`,
        numCorrelativoInt,
        numeroCertificado,
        subido.bucket,
        subido.key,
        sha256,
      ],
    );

    const detallePrep = JSON.stringify({
      origenEspecializado: 'CERTIFICADO_ESTUDIOS_SUPERIORES',
      certificadoId: cert.certificado_id,
      expedienteId,
      versionAprobada: 1,
      numeroOficial: numeroCertificado,
      numeroCorrelativo: numCorrelativoInt,
      serieAnio: opciones?.anio ?? new Date().getUTCFullYear(),
      prefijoSerie: 'EST',
      cvd: cvdEfectivo,
      urlVerificacionPublica: urlPublicaCvd,
      sha256Pdf: sha256,
      s3Bucket: subido.bucket,
      s3Key: subido.key,
      esPruebaSintetica: true,
      esModoDemoDnie: true,
      emisionInstitucionalValida: false,
      plantillaOficial: false,
      plantillaVersion: 1,
      firmantes: firmantesPlan,
      preparadoEn: new Date().toISOString(),
    });

    const yaTienePrep = await cliente.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
         FROM sigd_doc.documento_institucional_evento
        WHERE documento_id = $1::uuid
          AND tipo_evento = 'PREPARADO_PARA_FIRMA'
          AND detalle LIKE '%' || $2 || '%'`,
      [cert.documento_adjunto_id, sha256],
    );
    if (Number(yaTienePrep.rows[0]?.count ?? 0) === 0) {
      await cliente.query(
        `INSERT INTO sigd_doc.documento_institucional_evento
           (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
         VALUES ($1::uuid, 'PREPARADO_PARA_FIRMA', 'APROBADO', 'RESERVADO_PARA_FIRMA', $2, $3::uuid)`,
        [cert.documento_adjunto_id, detallePrep, usuarioId],
      );
    }
  }

  // Transicionar el expediente a EN_FIRMA (idempotente) sin cerrarlo ni marcarlo RESUELTO
  // Nota: se utiliza SAVEPOINT para que cualquier entorno de test mínimo sin tablas sigd_rut no aborte la transacción PostgreSQL.
  await cliente.query('SAVEPOINT sp_elev_firma_cert').catch(() => undefined);
  try {
    const estExpRes = await cliente.query<{ estado_actual: string; area_actual_id: string | null }>(
      `SELECT COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
              ultimo.area_actual_id::text
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
      [expedienteId],
    );
    const estAct = estExpRes.rows[0]?.estado_actual ?? null;
    if (estAct && ['EN_REVISION', 'ATENDIDO'].includes(estAct)) {
      const resOp = await cliente.query<{ operador_id: string }>(
        `SELECT operador_id::text FROM sigd_auth.operador_identidad WHERE id_usuario = $1::uuid LIMIT 1`,
        [usuarioId],
      );
      const operadorParam = resOp.rows[0]?.operador_id ? BigInt(resOp.rows[0].operador_id) : 990000001n;
      const claveElev = `ELEV-CERT-EST-${cert.certificado_id}`;
      const existeMov = await cliente.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia = $1) AS ok`,
        [claveElev],
      );
      if (!existeMov.rows[0]?.ok) {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (
             expediente_id, estado_anterior, evento, estado_nuevo,
             usuario_operador_id, correlation_id, clave_idempotencia, datos
           ) VALUES (
             $1::uuid, $2, 'ENVIAR_A_FIRMA', 'EN_FIRMA',
             $3, $4::uuid, $5, $6::jsonb
           )`,
          [
            expedienteId,
            estAct,
            operadorParam,
            randomUUID(),
            claveElev,
            JSON.stringify({
              areaId: estExpRes.rows[0]?.area_actual_id || null,
              certificado_id: cert.certificado_id,
              numero_certificado: numeroCertificado,
              firmantes_orden: firmantesPlan.map((f) => ({ orden: f.orden, areaCodigo: f.areaCodigo, motivo: f.motivo })),
              proveido: `Certificado ${numeroCertificado} preparado para doble firma digital secuencial (Orden 1: Coordinador de ${cert.programa_estudios}; Orden 2: Director General).`,
            }),
          ],
        );
      }
      await cliente.query(`UPDATE sigd_tra.expediente SET estado = 'EN_FIRMA' WHERE expediente_id = $1::uuid`, [expedienteId]);
      // sigd_doc.expediente admite ('REGISTRADO','EN_TRAMITE','OBSERVADO','RESUELTO','ANULADO')
      await cliente.query(`UPDATE sigd_doc.expediente SET estado = 'EN_TRAMITE' WHERE expediente_id = $1::uuid AND estado <> 'RESUELTO'`, [expedienteId]);
    }
    await cliente.query('RELEASE SAVEPOINT sp_elev_firma_cert').catch(() => undefined);
  } catch {
    await cliente.query('ROLLBACK TO SAVEPOINT sp_elev_firma_cert').catch(() => undefined);
  }

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_estudios_superiores',
    operacion: 'UPDATE',
    usuario_id: usuarioId,
    datos_despues: {
      accion: 'RESERVA_OFICIAL_PRE_FIRMA',
      certificado_id: cert.certificado_id,
      documento_id: cert.documento_adjunto_id,
      numero_certificado: numeroCertificado,
      cvd: cvdEfectivo,
      sha256_pdf_preparado: sha256,
      firmantes_requeridos: firmantesPlan.length,
      reutilizado,
    },
  });

  return {
    certificadoId: cert.certificado_id,
    documentoId: cert.documento_adjunto_id,
    numeroCertificado,
    cvd: cvdEfectivo,
    estado: 'EN_FIRMA',
    pdfBytes: pdfGenerado.bytes,
    sha256,
    reutilizado,
    firmantes: firmantesPlan,
  };
}

/**
 * Vincula un PDF físico previamente escaneado e incorporado vía DigitalizacionService
 * como documento principal de resultado de SUZ26-035 (sin alterar sus bytes ni generar notas).
 * Solo habilitado para Secretaría Académica en SEC o el Coordinador del Programa del expediente en custodia.
 */
export async function vincularCertificadoEstudiosDigitalizado(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos: {
    documentoAdjuntoId: string;
    referenciaCertificadoFisico: string;
    fechaEmisionFisica?: string | null;
    asunto?: string;
    areaActivaId?: string | null;
  },
): Promise<CertificadoEstudiosSuperioresDTO> {
  const esRolProhibido = roles.some((r) => r === 'ADMINISTRADOR' || r === 'CIUDADANO');
  const tieneRolSecretario = roles.includes('SECRETARIO') && !esRolProhibido;
  const tieneRolCoordinador = roles.includes('COORDINADOR_AREA') && !esRolProhibido;
  if (!tieneRolSecretario && !tieneRolCoordinador) {
    throw new ForbiddenError({
      detail: 'Solo el Coordinador del Programa de Estudios o Secretaría Académica pueden incorporar el certificado físico digitalizado.',
    });
  }

  const referenciaLimpia = (datos.referenciaCertificadoFisico ?? '').trim();
  if (referenciaLimpia.length < 3 || referenciaLimpia.length > 120) {
    throw new ValidationError({
      invalidParams: [{
        name: 'referenciaCertificadoFisico',
        reason: 'Debe indicar la referencia del certificado físico original (entre 3 y 120 caracteres).',
      }],
    });
  }

  await exigirNoAutoActuacionSobreExpedientePropio(
    cliente,
    usuarioId,
    expedienteId,
    'vincular certificado físico digitalizado de',
  );

  const modalidad = await resolverModalidadCertificadoExpediente(cliente, expedienteId);
  if (modalidad !== 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'EXPEDIENTE_HISTORICO_PADES_NO_ADMITE_CAMBIO_MODALIDAD',
      detail: 'Este expediente pertenece a la modalidad histórica PAdES y no puede reclasificarse como físico digitalizado.',
    });
  }

  const expRes = await cliente.query<{
    expediente_id: string;
    cut: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_codigo: string | null;
    solicitante_id: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
    programa_id: string | null;
    programa_nombre: string | null;
    coord_area_id: string | null;
    coord_area_codigo: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            COALESCE(ultimo.estado_nuevo, e.estado) AS estado_actual,
            COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text) AS area_actual_id,
            a.codigo AS area_codigo,
            e.solicitante_id::text,
            COALESCE(pn.nombre_completo, pj.razon_social, cu.usuario, 'Administrado') AS solicitante_nombre,
            COALESCE(NULLIF(p.id_documento, ''), cu.usuario, 'NO_REGISTRADO') AS solicitante_documento,
            pe.programa_id::text,
            pe.nombre AS programa_nombre,
            a_coord.area_id::text AS coord_area_id,
            a_coord.codigo AS coord_area_codigo
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_tra.expediente te ON te.expediente_id = e.expediente_id
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
       LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
       LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = COALESCE(e.programa_id, te.programa_id) AND pe.vigente = TRUE
       LEFT JOIN sigd_org.area a_coord ON a_coord.programa_id = pe.programa_id AND a_coord.vigente = TRUE
       LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
    [expedienteId],
  );
  if (expRes.rowCount === 0) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }
  const exp = expRes.rows[0];
  if (['RESUELTO', 'ARCHIVADO'].includes(exp.estado_actual)) {
    throw new ConflictError({
      code: 'EXPEDIENTE_CONCLUIDO',
      detail: `El expediente ${exp.cut} se encuentra en estado ${exp.estado_actual} y no admite modificaciones.`,
    });
  }

  // Verificar custodia vigente y pertenencia estricta al área SEC o Coordinación del Programa correspondiente
  const areaCodigoActual = (exp.area_codigo ?? '').toUpperCase();
  const enSec = areaCodigoActual === 'SEC' && tieneRolSecretario;
  const enCoordCorrespondiente =
    Boolean(exp.coord_area_id) &&
    exp.area_actual_id === exp.coord_area_id &&
    (tieneRolCoordinador || tieneRolSecretario);

  if (!enSec && !enCoordCorrespondiente) {
    throw new ForbiddenError({
      detail: `Solo el Coordinador del programa (${exp.coord_area_codigo ?? 'programa solicitado'}) o Secretaría Académica (SEC) con el expediente en su custodia actual pueden vincular el certificado físico digitalizado (área actual: ${exp.area_codigo ?? 'SIN_AREA'}).`,
    });
  }

  // Validar pertenencia real del usuario al área actual (evita que un coordinador de otra carrera actúe)
  if (exp.area_actual_id) {
    if (datos.areaActivaId && datos.areaActivaId !== exp.area_actual_id) {
      throw new ForbiddenError({
        detail: 'Su contexto activo no corresponde al área en custodia del expediente.',
      });
    }
    const pertRes = await cliente.query<{ ok: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1
             FROM sigd_org.usuario_rol ur
            WHERE ur.id_usuario = $1::uuid
              AND ur.area_id = $2::uuid
              AND ur.vigente_desde <= NOW()
              AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
         ) OR EXISTS (
           SELECT 1
             FROM sigd_org.unidad_responsable ures
            WHERE ures.id_usuario = $1::uuid
              AND ures.area_id = $2::uuid
              AND ures.vigente_hasta IS NULL
              AND ures.revocado_en IS NULL
         )
       ) AS ok`,
      [usuarioId, exp.area_actual_id],
    );
    if (!pertRes.rows[0]?.ok) {
      throw new ForbiddenError({
        detail: 'El usuario no cuenta con asignación vigente en el área en custodia del expediente.',
      });
    }
  }

  // Verificar documento digitalizado en el MISMO expediente (bloquea adjuntos de otros expedientes)
  const docDigRes = await cliente.query<{
    documento_adjunto_id: string;
    expediente_id: string;
    nombre_archivo: string;
    mime_type: string;
    sha256: string;
    modalidad_origen: string;
    es_firma_digital_criptografica: boolean;
    estado_revision: 'PENDIENTE_VERIFICACION' | 'CONFORME' | 'OBSERVADO' | 'SUBSANADO';
  }>(
    `SELECT da.documento_adjunto_id::text,
            da.expediente_id::text,
            da.nombre_archivo,
            da.mime_type,
            da.sha256,
            dm.modalidad_origen,
            dm.es_firma_digital_criptografica,
            dm.estado_revision
       FROM sigd_doc.documento_adjunto da
       JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = da.documento_adjunto_id
      WHERE da.documento_adjunto_id = $1::uuid
      LIMIT 1`,
    [datos.documentoAdjuntoId],
  );
  if (docDigRes.rowCount !== 1) {
    throw new ValidationError({
      invalidParams: [{
        name: 'documentoAdjuntoId',
        reason: 'El archivo seleccionado no corresponde a un documento físico digitalizado válido en el sistema.',
      }],
    });
  }
  const dig = docDigRes.rows[0];
  if (dig.expediente_id !== expedienteId) {
    throw new ForbiddenError({
      detail: 'El documento PDF seleccionado pertenece a otro expediente y no puede vincularse.',
    });
  }
  if (dig.mime_type !== 'application/pdf' || !/^[a-f0-9]{64}$/i.test(dig.sha256)) {
    throw new ValidationError({
      invalidParams: [{
        name: 'documentoAdjuntoId',
        reason: 'El documento digitalizado no posee formato PDF íntegro con SHA-256 verificable.',
      }],
    });
  }
  if (!['FISICO_DIGITALIZADO', 'COPIA_DIGITALIZADA'].includes(dig.modalidad_origen) || dig.es_firma_digital_criptografica) {
    throw new ConflictError({
      code: 'DOCUMENTO_NO_ES_FISICO_DIGITALIZADO',
      detail: 'Solo se permite vincular un certificado físico escaneado en modalidad digitalizada.',
    });
  }
  if (dig.estado_revision === 'OBSERVADO' || dig.estado_revision === 'SUBSANADO') {
    throw new ConflictError({
      code: 'DOCUMENTO_DIGITALIZADO_OBSERVADO',
      detail: `El documento PDF '${dig.nombre_archivo}' se encuentra en estado ${dig.estado_revision}; incorpore un nuevo PDF subsanado.`,
    });
  }

  // Asegurar que la existencia o autenticidad de firmas/sellos NUNCA sea preaprobada automáticamente al vincular
  const estadoCertificado: EstadoCertificadoEstudios =
    dig.estado_revision === 'CONFORME' ? 'DIGITALIZADO_CONFORME' : 'DIGITALIZADO_PENDIENTE_REVISION';

  const curCertRes = await cliente.query<{
    certificado_id: string;
    modalidad_documento: string;
    documento_adjunto_id: string | null;
    referencia_certificado_fisico: string | null;
    numero_borrador: string;
    numero_certificado: string | null;
    cvd: string | null;
    estado: string;
  }>(
    `SELECT certificado_id::text, modalidad_documento, documento_adjunto_id::text,
            referencia_certificado_fisico, numero_borrador, numero_certificado, cvd, estado
       FROM sigd_doc.certificado_estudios_superiores
      WHERE expediente_id = $1::uuid AND estado <> 'ANULADO'
      FOR UPDATE`,
    [expedienteId],
  );

  const curCert = curCertRes.rows[0];
  if (curCert && curCert.modalidad_documento !== 'FISICO_DIGITALIZADO') {
    throw new ConflictError({
      code: 'EXPEDIENTE_HISTORICO_PADES_NO_ADMITE_CAMBIO_MODALIDAD',
      detail: 'No es posible vincular un escaneado sobre un certificado electrónico histórico PAdES.',
    });
  }
  if (curCert && curCert.estado === 'NOTIFICADO') {
    throw new ConflictError({
      code: 'CERTIFICADO_YA_ENTREGADO',
      detail: 'El certificado físico digitalizado ya fue entregado y notificado.',
    });
  }

  // Idempotencia si se vuelve a enviar exactamente el mismo documento y referencia
  if (
    curCert &&
    curCert.documento_adjunto_id === datos.documentoAdjuntoId &&
    (curCert.referencia_certificado_fisico ?? '') === referenciaLimpia
  ) {
    const estadoAct = await obtenerEstadoCertificadoEstudiosExpediente(cliente, expedienteId);
    if (estadoAct?.certificado) return estadoAct.certificado;
  }

  const anio = new Date().getUTCFullYear();
  const programaTexto = exp.programa_nombre ?? 'Programa de Estudios IESTP Suiza';
  const asuntoTexto =
    (datos.asunto ?? '').trim() ||
    `Certificado de Estudios Superiores físico digitalizado (${referenciaLimpia}) — ${programaTexto}`;

  if (curCert) {
    await cliente.query(
      `UPDATE sigd_doc.certificado_estudios_superiores
          SET documento_adjunto_id = $2::uuid,
              referencia_certificado_fisico = $3,
              fecha_emision_fisica = COALESCE($4::date, fecha_emision_fisica),
              asunto = $5,
              estado = $6,
              revisado_por = NULL,
              revisado_en = NULL
        WHERE certificado_id = $1::uuid`,
      [
        curCert.certificado_id,
        datos.documentoAdjuntoId,
        referenciaLimpia,
        datos.fechaEmisionFisica || null,
        asuntoTexto,
        estadoCertificado,
      ],
    );
  } else {
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`seq_cert_dig_${anio}`]);
    const seqRes = await cliente.query<{ max_correlativo: string }>(
      `SELECT COALESCE(MAX(
         NULLIF(regexp_replace(numero_borrador, '^.*-([0-9]+)$', '\\1'), numero_borrador)::int
       ), 0)::text AS max_correlativo
         FROM sigd_doc.certificado_estudios_superiores
        WHERE EXTRACT(YEAR FROM fecha_proyeccion) = $1`,
      [anio],
    );
    const sigCorrelativo = (parseInt(seqRes.rows[0]?.max_correlativo ?? '0', 10) || 0) + 1;
    const numeroRegistro = `EST-DIG-${anio}-${String(sigCorrelativo).padStart(4, '0')}`;
    const cvdCustodia = await generarCvdUnicoSeguro(cliente, anio);

    await cliente.query(
      `INSERT INTO sigd_doc.certificado_estudios_superiores (
         expediente_id, modalidad_documento, verificacion_id, numero_borrador, numero_certificado,
         referencia_certificado_fisico, fecha_emision_fisica,
         titular_persona_id, titular_nombre, titular_documento, programa_estudios,
         plan_estudios, semestres_acreditados, horas_academicas, creditos_totales,
         promedio_final, periodo_estudios, numero_acta, asunto, cvd, estado,
         documento_adjunto_id, proyectado_por
       ) VALUES (
         $1::uuid, 'FISICO_DIGITALIZADO', NULL, $2, $2,
         $3, $4::date,
         $5::uuid, $6, $7, $8,
         NULL, '[]'::jsonb, NULL, NULL,
         NULL, NULL, NULL, $9, $10, $11,
         $12::uuid, $13::uuid
       )`,
      [
        expedienteId,
        numeroRegistro,
        referenciaLimpia,
        datos.fechaEmisionFisica || null,
        exp.solicitante_id,
        exp.solicitante_nombre,
        exp.solicitante_documento ?? 'NO_REGISTRADO',
        programaTexto,
        asuntoTexto,
        cvdCustodia,
        estadoCertificado,
        datos.documentoAdjuntoId,
        usuarioId,
      ],
    );
  }

  await cliente.query(
    `UPDATE sigd_tra.expediente
        SET modalidad_certificado = 'FISICO_DIGITALIZADO'
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_estudios_superiores',
    operacion: curCert ? 'UPDATE' : 'INSERT',
    usuario_id: usuarioId,
    datos_antes: curCert
      ? {
          certificado_id: curCert.certificado_id,
          documento_adjunto_id: curCert.documento_adjunto_id,
          estado: curCert.estado,
        }
      : undefined,
    datos_despues: {
      accion: curCert ? 'SUBSANAR_VINCULO_DIGITALIZADO' : 'VINCULAR_CERTIFICADO_FISICO_DIGITALIZADO',
      expediente_id: expedienteId,
      cut: exp.cut,
      documento_adjunto_id: datos.documentoAdjuntoId,
      referencia_certificado_fisico: referenciaLimpia,
      sha256_archivo: dig.sha256,
      estado: estadoCertificado,
    },
  });

  const estadoActualizado = await obtenerEstadoCertificadoEstudiosExpediente(cliente, expedienteId);
  if (!estadoActualizado?.certificado) {
    throw new Error('No se pudo recuperar el certificado físico digitalizado vinculado.');
  }
  return estadoActualizado.certificado;
}

/**
 * Actuación formal de Secretaría Académica (o DG) tras verificarse las 2/2 firmas PAdES:
 * registra entrega académica, encola notificación idempotente (Gmail API / Casilla)
 * y concluye administrativamente el expediente (EN_FIRMA -> RESUELTO) habilitando Archivo Central.
 * Bloquea estrictamente cualquier intento con firmas parciales (1/2) o pendientes (0/2).
 */
export async function entregarYConcluirCertificadoEstudios(
  cliente: PoolClient,
  expedienteId: string,
  usuarioId: string,
  roles: readonly string[],
  datos?: { observacionEntrega?: string | null },
): Promise<{
  certificadoId: string;
  numeroCertificado: string;
  cvd: string;
  estadoCertificado: string;
  estadoExpediente: string;
  correoDestinatario: string | null;
  notificacionEncolada: boolean;
  idempotente: boolean;
}> {
  const autorizado = roles.some((r) => ['SECRETARIO', 'DIRECTOR'].includes(r));
  if (!autorizado) {
    throw new ForbiddenError({
      detail: 'Solo Secretaría Académica puede registrar la entrega y conclusión administrativa del Certificado de Estudios Superiores.',
    });
  }

  const cur = await cliente.query<{
    certificado_id: string;
    expediente_id: string;
    numero_certificado: string | null;
    numero_borrador: string;
    cvd: string | null;
    estado: string;
    hash_pades: string | null;
    firmado_en: string | null;
    documento_adjunto_id: string | null;
  }>(
    `SELECT certificado_id::text, expediente_id::text, numero_certificado, numero_borrador,
            cvd, estado, hash_pades, firmado_en::text, documento_adjunto_id::text
       FROM sigd_doc.certificado_estudios_superiores
      WHERE expediente_id = $1::uuid AND estado <> 'ANULADO'
      FOR UPDATE`,
    [expedienteId],
  );
  if (cur.rows.length !== 1) {
    throw new NotFoundError({ detail: 'No existe un Certificado de Estudios Superiores activo en este expediente.' });
  }
  const cert = cur.rows[0];
  const numeroFinal = cert.numero_certificado ?? cert.numero_borrador;

  // Idempotencia: si ya fue notificado/entregado, no duplicar correo ni movimiento
  if (cert.estado === 'NOTIFICADO') {
    const titularPrev = await resolverDestinatarioTitularCertificado(cliente, expedienteId);
    return {
      certificadoId: cert.certificado_id,
      numeroCertificado: numeroFinal,
      cvd: cert.cvd ?? '',
      estadoCertificado: 'NOTIFICADO',
      estadoExpediente: 'RESUELTO',
      correoDestinatario: titularPrev.correo ?? null,
      notificacionEncolada: false,
      idempotente: true,
    };
  }

  const extraMod = await querySegura<{
    modalidad_documento: ModalidadCertificadoEstudios | null;
    referencia_certificado_fisico: string | null;
  }>(
    cliente,
    'sp_ent_cert_mod',
    `SELECT modalidad_documento, referencia_certificado_fisico
       FROM sigd_doc.certificado_estudios_superiores
      WHERE certificado_id = $1::uuid
      LIMIT 1`,
    [cert.certificado_id],
  );
  const modalidadCert: ModalidadCertificadoEstudios =
    extraMod[0]?.modalidad_documento ??
    (cert.estado.startsWith('DIGITALIZADO_') ? 'FISICO_DIGITALIZADO' : 'ELECTRONICO_PADES_HISTORICO');

  if (modalidadCert === 'FISICO_DIGITALIZADO') {
    if (!roles.includes('SECRETARIO')) {
      throw new ForbiddenError({
        detail: 'Solo Secretaría Académica (SEC) puede autorizar la entrega y conclusión del certificado físico digitalizado.',
      });
    }

    await exigirNoAutoActuacionSobreExpedientePropio(
      cliente,
      usuarioId,
      expedienteId,
      'entregar certificado de estudios de',
    );

    const expSecRows = await querySegura<{ area_codigo: string | null }>(
      cliente,
      'sp_ent_sec_cust',
      `SELECT a.codigo AS area_codigo
         FROM sigd_doc.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
         LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );
    if (expSecRows.length === 1 && expSecRows[0].area_codigo !== 'SEC') {
      throw new ConflictError({
        code: 'EXPEDIENTE_NO_EN_SECRETARIA_ACADEMICA',
        detail: `El expediente se encuentra en '${expSecRows[0].area_codigo ?? 'SIN_AREA'}'. Debe encontrarse en Secretaría Académica (SEC) para entregar al solicitante.`,
      });
    }

    const pagoTesoreria = await obtenerResumenPagoTesoreriaEstudios(cliente, expedienteId);
    if (pagoTesoreria.estado !== 'VERIFICADO') {
      throw new ConflictError({
        code: 'PAGO_TESORERIA_REQUERIDO',
        detail: 'El pago del derecho de tramitación (S/ 124.00) debe estar VERIFICADO en Tesorería antes de entregar el certificado.',
      });
    }

    const obsPendRes = await cliente.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM sigd_rut.expediente_observacion WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE'`,
      [expedienteId],
    );
    if (Number(obsPendRes.rows[0]?.total ?? '0') > 0) {
      throw new ConflictError({
        code: 'OBSERVACIONES_PENDIENTES',
        detail: 'No se puede entregar el certificado mientras existan observaciones pendientes en el expediente.',
      });
    }

    const checkRows = await querySegura<{ pendientes: number }>(
      cliente,
      'sp_ent_checklist',
      `SELECT COUNT(*)::int AS pendientes
         FROM sigd_doc.requisito r
         JOIN sigd_doc.expediente e ON e.tipo_tramite_id = r.tipo_tramite_id
         LEFT JOIN sigd_doc.expediente_requisito er
           ON er.expediente_id = e.expediente_id AND er.requisito_id = r.requisito_id
        WHERE e.expediente_id = $1::uuid
          AND r.obligatorio = TRUE
          AND r.codigo <> 'COMPROBANTE_PAGO'
          AND COALESCE(er.cumplido, FALSE) = FALSE`,
      [expedienteId],
    );
    if ((checkRows[0]?.pendientes ?? 0) > 0) {
      throw new ConflictError({
        code: 'CHECKLIST_INCOMPLETO',
        detail: 'Debe completar la verificación de requisitos TUPA obligatorios antes de autorizar la entrega.',
      });
    }

    if (!cert.documento_adjunto_id || !cert.cvd) {
      throw new ConflictError({
        code: 'CERTIFICADO_DIGITALIZADO_INCOMPLETO',
        detail: 'Debe incorporar y vincular el certificado físico digitalizado en PDF antes de entregar.',
      });
    }

    const digArchRes = await cliente.query<{
      expediente_id: string;
      nombre_archivo: string;
      s3_bucket: string;
      s3_key: string;
      sha256: string;
      mime_type: string;
      es_firma_digital_criptografica: boolean;
      estado_revision: string;
    }>(
      `SELECT da.expediente_id::text,
              da.nombre_archivo,
              da.s3_bucket,
              da.s3_key,
              da.sha256,
              da.mime_type,
              dm.es_firma_digital_criptografica,
              dm.estado_revision
         FROM sigd_doc.documento_adjunto da
         JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = da.documento_adjunto_id
        WHERE da.documento_adjunto_id = $1::uuid
        LIMIT 1`,
      [cert.documento_adjunto_id],
    );
    if (digArchRes.rowCount !== 1) {
      throw new ConflictError({
        code: 'DOCUMENTO_DIGITALIZADO_NO_ENCONTRADO',
        detail: 'No se encontró el archivo físico digitalizado vinculado al certificado.',
      });
    }
    const digArch = digArchRes.rows[0];
    if (digArch.expediente_id !== expedienteId || digArch.mime_type !== 'application/pdf' || !/^[a-f0-9]{64}$/i.test(digArch.sha256)) {
      throw new ConflictError({
        code: 'DOCUMENTO_DIGITALIZADO_INTEGRIDAD_INVALIDA',
        detail: 'El archivo digitalizado vinculado no acredita integridad PDF/SHA-256 en este expediente.',
      });
    }
    if (digArch.es_firma_digital_criptografica) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_ES_FISICO_DIGITALIZADO',
        detail: 'El documento físico digitalizado no debe declararse con firma digital criptográfica.',
      });
    }
    if (digArch.estado_revision === 'OBSERVADO') {
      throw new ConflictError({
        code: 'DOCUMENTO_FISICO_OBSERVADO_SIN_SUBSANAR',
        detail: `El certificado físico '${digArch.nombre_archivo}' fue OBSERVADO y requiere subsanación y conformidad antes de entregarse.`,
      });
    }
    if (digArch.estado_revision !== 'CONFORME') {
      throw new ConflictError({
        code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
        detail: `Secretaría Académica debe registrar conformidad expresa sobre el certificado digitalizado antes de entregar (estado actual: ${digArch.estado_revision}).`,
      });
    }

    const refFisica = extraMod[0]?.referencia_certificado_fisico ?? numeroFinal;
    const observacionEntrega =
      (datos?.observacionEntrega ?? '').trim() ||
      `Entrega de copia digitalizada de Certificado de Estudios Superiores físico (${refFisica}) — conformidad SEC verificada (demostración académica).`;

    await cliente.query(
      `UPDATE sigd_doc.certificado_estudios_superiores
          SET estado = 'NOTIFICADO',
              entregado_por = $2::uuid,
              entregado_en = COALESCE(entregado_en, NOW())
        WHERE certificado_id = $1::uuid`,
      [cert.certificado_id, usuarioId],
    );

    const titular = await resolverDestinatarioTitularCertificado(cliente, expedienteId);
    const correlationId = randomUUID();

    const existeOutbox = await cliente.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_audit.evento_outbox
          WHERE agregado = 'certificado_estudios'
            AND tipo_evento = 'certificado_emitido'
            AND payload->>'certificado_id' = $1
       ) AS ok`,
      [cert.certificado_id],
    );
    let notificacionEncolada = false;
    if (!existeOutbox.rows[0]?.ok) {
      await cliente.query(
        `INSERT INTO sigd_audit.evento_outbox
           (correlation_id, agregado, tipo_evento, payload, estado)
         VALUES ($1::uuid, 'certificado_estudios', 'certificado_emitido', $2::jsonb, 'PENDIENTE')`,
        [
          correlationId,
          JSON.stringify({
            documento_id: cert.documento_adjunto_id,
            certificado_id: cert.certificado_id,
            expediente_id: expedienteId,
            modalidad_documento: 'FISICO_DIGITALIZADO',
            es_firma_digital_criptografica: false,
            numero_certificado: numeroFinal,
            referencia_certificado_fisico: refFisica,
            cvd: cert.cvd,
            sha256_firmado: digArch.sha256,
            sha256_archivo: digArch.sha256,
            s3_bucket: digArch.s3_bucket,
            s3_key: digArch.s3_key,
            usuario_id: titular?.usuario_id ?? null,
            cut: titular?.cut ?? null,
            asunto: `Certificado de Estudios Superiores digitalizado (${refFisica}) disponible — Expediente ${titular?.cut ?? expedienteId}`,
            correo_destinatario: titular?.correo ?? null,
            tipo_acto: 'certificado_fisico_digitalizado',
            numero_documento: refFisica,
            observacion_entrega: observacionEntrega,
          }),
        ],
      );
      notificacionEncolada = true;
    }

    const resExpEst = await cliente.query<{ estado_actual: string; area_actual_id: string | null }>(
      `SELECT COALESCE(ultimo.estado_nuevo, e.estado, 'EN_REVISION') AS estado_actual,
              ultimo.area_actual_id::text
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid
        FOR UPDATE OF e`,
      [expedienteId],
    );
    const estExpActual = resExpEst.rows[0]?.estado_actual ?? 'EN_REVISION';
    if (estExpActual !== 'RESUELTO' && estExpActual !== 'ARCHIVADO') {
      let operadorParam = 990000001n;
      const opRows = await querySegura<{ operador_id: string }>(
        cliente,
        'sp_op_ent_dig',
        `SELECT operador_id::text FROM sigd_auth.operador_identidad WHERE id_usuario = $1::uuid LIMIT 1`,
        [usuarioId],
      );
      if (opRows[0]?.operador_id) operadorParam = BigInt(opRows[0].operador_id);

      const claveCierre = `ENTREGA-CIERRE-CERT-${cert.certificado_id}`;
      const existeMovCierre = await cliente.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia = $1) AS ok`,
        [claveCierre],
      );
      if (!existeMovCierre.rows[0]?.ok) {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (
             expediente_id, estado_anterior, evento, estado_nuevo,
             usuario_operador_id, correlation_id, clave_idempotencia, datos
           ) VALUES (
             $1::uuid, $2, 'RESOLUCION_AREA', 'RESUELTO',
             $3, $4::uuid, $5, $6::jsonb
           )`,
          [
            expedienteId,
            estExpActual,
            operadorParam,
            correlationId,
            claveCierre,
            JSON.stringify({
              areaId: resExpEst.rows[0]?.area_actual_id || null,
              certificado_id: cert.certificado_id,
              modalidad_documento: 'FISICO_DIGITALIZADO',
              numero_certificado: numeroFinal,
              referencia_certificado_fisico: refFisica,
              cvd: cert.cvd,
              sha256_archivo: digArch.sha256,
              observacion_entrega: observacionEntrega,
              correo_destinatario: titular?.correo ?? null,
              resolucionDirectaArea: true,
              modalidad_academica: true,
            }),
          ],
        );
      }
      await cliente.query(`UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [expedienteId]);
      await cliente.query(`UPDATE sigd_doc.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [expedienteId]);
    }

    await registrarMutacion(cliente, {
      esquema: 'sigd_doc',
      tabla: 'certificado_estudios_superiores',
      operacion: 'UPDATE',
      usuario_id: usuarioId,
      datos_antes: { estado: cert.estado },
      datos_despues: {
        accion: 'ENTREGA_CERTIFICADO_FISICO_DIGITALIZADO',
        certificado_id: cert.certificado_id,
        numero_certificado: numeroFinal,
        referencia_certificado_fisico: refFisica,
        cvd: cert.cvd,
        sha256_archivo: digArch.sha256,
        estado: 'NOTIFICADO',
        estado_expediente: 'RESUELTO',
        correo_destinatario: titular?.correo ?? null,
        notificacion_encolada: notificacionEncolada,
        observacion_entrega: observacionEntrega,
      },
    });

    return {
      certificadoId: cert.certificado_id,
      numeroCertificado: numeroFinal,
      cvd: cert.cvd,
      estadoCertificado: 'NOTIFICADO',
      estadoExpediente: 'RESUELTO',
      correoDestinatario: titular?.correo ?? null,
      notificacionEncolada,
      idempotente: false,
    };
  }

  // Verificar estrictamente que las 2/2 firmas PAdES estén completas y verificadas
  if (cert.estado !== 'EMITIDO_FIRMADO' || !cert.documento_adjunto_id || !cert.hash_pades || !cert.cvd) {
    throw new ConflictError({
      code: 'CERTIFICADO_FIRMAS_INCOMPLETAS',
      detail: `No es posible entregar ni concluir el expediente porque el certificado ${numeroFinal} aún no cuenta con las 2/2 firmas digitales PAdES verificadas (estado actual: ${cert.estado}).`,
    });
  }

  // Validar sincronización con DocuCore cuando existe registro institucional vinculado
  const docInstRes = await cliente.query<{ estado: string; preparacion_json: string | null }>(
    `SELECT d.estado,
            (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
              ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
       FROM sigd_doc.documento_institucional d
      WHERE d.documento_id = $1::uuid
      LIMIT 1`,
    [cert.documento_adjunto_id],
  );
  if (docInstRes.rows.length === 1) {
    const docRow = docInstRes.rows[0];
    let firmantesBase: FirmantePlanDTO[] = [];
    if (docRow.preparacion_json?.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(docRow.preparacion_json) as { firmantes?: FirmantePlanDTO[] };
        if (Array.isArray(parsed.firmantes)) firmantesBase = parsed.firmantes;
      } catch { /* ignore */ }
    }
    const evsRes = await cliente.query<{ tipo_evento: string; detalle: string; actor_id: string | null }>(
      `SELECT tipo_evento, detalle, actor_id::text
         FROM sigd_doc.documento_institucional_evento
        WHERE documento_id = $1::uuid
          AND tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
        ORDER BY creado_en ASC`,
      [cert.documento_adjunto_id],
    );
    const planVivo = reconstruirPlanFirmasDesdeEventos(
      firmantesBase,
      evsRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
    );
    if (docRow.estado !== 'FIRMADO' || planVivo.firmasPendientes > 0 || planVivo.firmasCompletadas < Math.max(firmantesBase.length, 2)) {
      throw new ConflictError({
        code: 'CERTIFICADO_FIRMAS_INCOMPLETAS',
        detail: `Entrega bloqueada: el certificado registra ${planVivo.firmasCompletadas}/${firmantesBase.length} firmas completadas y ${planVivo.firmasPendientes} pendiente(s). Deben completarse las dos firmas (Coordinador + Director General) antes de entregar o archivar.`,
      });
    }
  }

  // Verificar existencia de custodia firmada en sigd_doc.firma_digital_documento
  const fddRes = await cliente.query<{ s3_bucket: string; s3_key: string; sha256_firmado: string }>(
    `SELECT s3_bucket, s3_key, sha256_firmado
       FROM sigd_doc.firma_digital_documento
      WHERE documento_id = $1::uuid
        AND estado = 'FIRMADO_DIGITALMENTE'
      LIMIT 1`,
    [cert.documento_adjunto_id],
  );
  if (fddRes.rows.length !== 1) {
    throw new ConflictError({
      code: 'FIRMA_DIGITAL_NO_REGISTRADA',
      detail: 'No se encontró el registro verificado de firma digital en custodia para este certificado.',
    });
  }
  const fdd = fddRes.rows[0];

  const observacionEntrega =
    (datos?.observacionEntrega ?? '').trim() ||
    `Entrega y notificación de Certificado de Estudios Superiores ${numeroFinal} (2/2 firmas PAdES verificadas — demostración académica).`;

  await cliente.query(
    `UPDATE sigd_doc.certificado_estudios_superiores
        SET estado = 'NOTIFICADO'
      WHERE certificado_id = $1::uuid`,
    [cert.certificado_id],
  );

  // Mantener estado FIRMADO en DocuCore (no falsificar EMITIDO oficial en modo académico) y registrar evento WORM de entrega
  if (docInstRes.rows.length === 1) {
    await cliente.query(
      `UPDATE sigd_doc.documento_institucional
          SET entregado_en = COALESCE(entregado_en, now()),
              actualizado_en = now()
        WHERE documento_id = $1::uuid`,
      [cert.documento_adjunto_id],
    );
    await cliente.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'ENTREGA_ACADEMICA_REGISTRADA', 'FIRMADO', 'FIRMADO', $2, $3::uuid)`,
      [
        cert.documento_adjunto_id,
        JSON.stringify({
          certificadoId: cert.certificado_id,
          numeroOficial: numeroFinal,
          cvd: cert.cvd,
          sha256PdfFirmado: cert.hash_pades,
          observacionEntrega,
          modalidadAcademica: true,
          emisionOficialBloqueada: true,
        }),
        usuarioId,
      ],
    );
  }

  // Consultar datos del titular para notificación Gmail / Casilla (idempotente — sin correos duplicados)
  const titularRes = await cliente.query<{ usuario_id: string | null; cut: string; correo: string | null }>(
    `SELECT cu.id_usuario::text AS usuario_id, e.codigo_expediente AS cut, cu.correo
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_auth.cuenta_usuario cu
         ON cu.id_persona = e.solicitante_id AND cu.activo = TRUE
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  const titular = titularRes.rows[0];
  const correlationId = randomUUID();

  const existeOutbox = await cliente.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM sigd_audit.evento_outbox
        WHERE agregado = 'certificado_estudios'
          AND tipo_evento = 'certificado_emitido'
          AND payload->>'certificado_id' = $1
     ) AS ok`,
    [cert.certificado_id],
  );
  let notificacionEncolada = false;
  if (!existeOutbox.rows[0]?.ok) {
    await cliente.query(
      `INSERT INTO sigd_audit.evento_outbox
         (correlation_id, agregado, tipo_evento, payload, estado)
       VALUES ($1::uuid, 'certificado_estudios', 'certificado_emitido', $2::jsonb, 'PENDIENTE')`,
      [
        correlationId,
        JSON.stringify({
          documento_id: cert.documento_adjunto_id,
          certificado_id: cert.certificado_id,
          expediente_id: expedienteId,
          numero_certificado: numeroFinal,
          cvd: cert.cvd,
          sha256_firmado: cert.hash_pades,
          firmado_en: cert.firmado_en,
          s3_bucket: fdd.s3_bucket,
          s3_key: fdd.s3_key,
          usuario_id: titular?.usuario_id ?? null,
          cut: titular?.cut ?? null,
          asunto: `Certificado de Estudios Superiores ${numeroFinal} emitido (demostración académica) — Expediente ${titular?.cut ?? expedienteId}`,
          correo_destinatario: titular?.correo ?? null,
          tipo_acto: 'certificado_emitido',
          numero_documento: numeroFinal,
          observacion_entrega: observacionEntrega,
        }),
      ],
    );
    notificacionEncolada = true;
  }

  // Concluir administrativamente el expediente: EN_FIRMA -> RESUELTO (habilitando Archivo Central)
  const resExpEst = await cliente.query<{ estado_actual: string; area_actual_id: string | null }>(
    `SELECT COALESCE(ultimo.estado_nuevo, e.estado, 'EN_FIRMA') AS estado_actual,
            ultimo.area_actual_id::text
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid
      FOR UPDATE OF e`,
    [expedienteId],
  );
  const estExpActual = resExpEst.rows[0]?.estado_actual ?? 'EN_FIRMA';
  if (estExpActual !== 'RESUELTO' && estExpActual !== 'ARCHIVADO') {
    let operadorParam = 990000001n;
    await cliente.query('SAVEPOINT sp_op_ent_cert').catch(() => undefined);
    try {
      const resOp = await cliente.query<{ operador_id: string }>(
        `SELECT operador_id::text FROM sigd_auth.operador_identidad WHERE id_usuario = $1::uuid LIMIT 1`,
        [usuarioId],
      );
      if (resOp.rows[0]?.operador_id) operadorParam = BigInt(resOp.rows[0].operador_id);
      await cliente.query('RELEASE SAVEPOINT sp_op_ent_cert').catch(() => undefined);
    } catch {
      await cliente.query('ROLLBACK TO SAVEPOINT sp_op_ent_cert').catch(() => undefined);
    }
    let estadoBaseCierre = estExpActual;
    if (['EN_REVISION', 'ATENDIDO'].includes(estadoBaseCierre)) {
      const claveElevPrev = `ELEV-CERT-EST-PRECIERRE-${cert.certificado_id}`;
      const existePrev = await cliente.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia = $1) AS ok`,
        [claveElevPrev],
      );
      if (!existePrev.rows[0]?.ok) {
        await cliente.query(
          `INSERT INTO sigd_rut.movimiento_tramite (
             expediente_id, estado_anterior, evento, estado_nuevo,
             usuario_operador_id, correlation_id, clave_idempotencia, datos
           ) VALUES ($1::uuid, $2, 'ENVIAR_A_FIRMA', 'EN_FIRMA', $3, $4::uuid, $5, $6::jsonb)`,
          [
            expedienteId,
            estadoBaseCierre,
            operadorParam,
            correlationId,
            claveElevPrev,
            JSON.stringify({ areaId: resExpEst.rows[0]?.area_actual_id || null, certificado_id: cert.certificado_id }),
          ],
        );
      }
      estadoBaseCierre = 'EN_FIRMA';
    }
    const claveCierre = `ENTREGA-CIERRE-CERT-${cert.certificado_id}`;
    const existeMovCierre = await cliente.query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM sigd_rut.movimiento_tramite WHERE clave_idempotencia = $1) AS ok`,
      [claveCierre],
    );
    if (!existeMovCierre.rows[0]?.ok) {
      await cliente.query(
        `INSERT INTO sigd_rut.movimiento_tramite (
           expediente_id, estado_anterior, evento, estado_nuevo,
           usuario_operador_id, correlation_id, clave_idempotencia, datos
         ) VALUES (
           $1::uuid, $2, 'FIRMA', 'RESUELTO',
           $3, $4::uuid, $5, $6::jsonb
         )`,
        [
          expedienteId,
          estadoBaseCierre,
          operadorParam,
          correlationId,
          claveCierre,
          JSON.stringify({
            areaId: resExpEst.rows[0]?.area_actual_id || null,
            certificado_id: cert.certificado_id,
            numero_certificado: numeroFinal,
            cvd: cert.cvd,
            sha256_firmado: cert.hash_pades,
            observacion_entrega: observacionEntrega,
            correo_destinatario: titular?.correo ?? null,
            modalidad_academica: true,
          }),
        ],
      );
    }
    await cliente.query(`UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [expedienteId]);
    await cliente.query(`UPDATE sigd_doc.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`, [expedienteId]);
  }

  await registrarMutacion(cliente, {
    esquema: 'sigd_doc',
    tabla: 'certificado_estudios_superiores',
    operacion: 'UPDATE',
    usuario_id: usuarioId,
    datos_antes: { estado: cert.estado },
    datos_despues: {
      accion: 'ENTREGA_Y_CONCLUSION_ACADEMICA',
      certificado_id: cert.certificado_id,
      numero_certificado: numeroFinal,
      cvd: cert.cvd,
      estado: 'NOTIFICADO',
      estado_expediente: 'RESUELTO',
      correo_destinatario: titular?.correo ?? null,
      notificacion_encolada: notificacionEncolada,
      observacion_entrega: observacionEntrega,
    },
  });

  return {
    certificadoId: cert.certificado_id,
    numeroCertificado: numeroFinal,
    cvd: cert.cvd,
    estadoCertificado: 'NOTIFICADO',
    estadoExpediente: 'RESUELTO',
    correoDestinatario: titular?.correo ?? null,
    notificacionEncolada,
    idempotente: false,
  };
}
