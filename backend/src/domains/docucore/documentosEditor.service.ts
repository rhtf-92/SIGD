import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { obtenerAnioPeru } from '../../shared/utils/fechaPeru.js';
import type { Pool, PoolClient } from 'pg';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { z } from 'zod';
import { obtenerConfiguracionIdentidad } from '../../config/identidad.config.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { a4GeneratorService } from './a4Generator.service.js';
import { construirUrlVerificacionPublica, generarQrVerificacionPng } from './cvdGenerator.service.js';
import type { BloqueResolucion, MargenesDocumentoMm, MembreteInstitucional } from './types.js';
import {
  listarPlantillasDocumentales,
  obtenerPlantillaDocumental,
  type PlantillaDocumentalDefinicion,
} from './plantillasCatalogo.js';
import {
  convertirContenidoABloquesPdf,
  extraerTextoPlanoDeHtml,
  normalizarTextoWinAnsi,
  sanitizarHtmlDocumental,
} from './htmlDocumental.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  LEYENDA_ACADEMICA_DISCRETA,
  esModoDemoMultiDnieHabilitado,
} from './politicaModalidadFirma.service.js';
import {
  clasificarEstadoOperativoDependencia,
  type EstadoOperativoDependencia,
} from './politicasComunicacion.service.js';
import {
  FINALIDADES_COMUNICACION,
  itemSolicitudSchema,
  ROLES_DESTINATARIO,
  type ItemSolicitudInput,
} from './comunicacion.types.js';
import {
  listarItemsSolicitudDocumento,
  reemplazarItemsSolicitudDocumento,
} from './documentoItems.service.js';
import { listarAdjuntosDocumento, type AdjuntoDocumentoDTO } from './documentoAdjuntos.service.js';
import { cargarInsigniaSuizaPng } from '../tramicore/futPdf.service.js';
import type { EtiquetaFirmanteDigitalLayout } from './a4Generator.service.js';

function cargarLogoInstitucionalPng(): Uint8Array | undefined {
  return cargarInsigniaSuizaPng() ?? undefined;
}

type Conexion = Pool | PoolClient;

export const CODIGO_ERROR_M42 = 'MIGRACION_42_PENDIENTE';

export type EstadoCicloDocumental =
  | 'ELABORACION'
  | 'BORRADOR'
  | 'EN_REVISION'
  | 'OBSERVADO'
  | 'CORREGIDO'
  | 'APROBADO'
  | 'RESERVADO_PARA_FIRMA'
  | 'FIRMADO'
  | 'EMITIDO'
  | 'ENTREGADO'
  | 'ARCHIVADO'
  | 'FALLO_FIRMA'
  | 'ANULADO'
  | 'SUSTITUIDO';

export type ClaseDocumentalPolitica =
  | 'DOCUMENTO_TRABAJO'
  | 'BORRADOR'
  | 'REGISTRO_OPERATIVO'
  | 'ACUSE_AUTOMATICO'
  | 'COMUNICACION_OFICIAL'
  | 'ACTO_RESOLUTIVO'
  | 'CERTIFICACION_ACADEMICA';

export interface PoliticaCicloDocumental {
  claseDocumental: ClaseDocumentalPolitica;
  requiereAprobacionPrevia: boolean;
  requiereFirmaDigital: boolean;
  autoridadFirmanteEsperada: 'DIRECTOR_GENERAL' | 'AUTORIDAD_COMPETENTE' | 'NINGUNA_OBLIGATORIA';
  emisionOperativaSinFirmaPermitida: boolean;
  transicionesPermitidas: Readonly<Record<EstadoCicloDocumental, readonly EstadoCicloDocumental[]>>;
}

const TRANSICIONES_CON_APROBACION_Y_FIRMA: Readonly<Record<EstadoCicloDocumental, readonly EstadoCicloDocumental[]>> = {
  ELABORACION: ['BORRADOR', 'ANULADO'],
  BORRADOR: ['EN_REVISION', 'ANULADO'],
  EN_REVISION: ['OBSERVADO', 'APROBADO', 'ANULADO'],
  OBSERVADO: ['CORREGIDO', 'BORRADOR', 'ANULADO'],
  CORREGIDO: ['EN_REVISION', 'APROBADO', 'ANULADO'],
  APROBADO: ['RESERVADO_PARA_FIRMA', 'ANULADO'],
  RESERVADO_PARA_FIRMA: ['FIRMADO', 'FALLO_FIRMA', 'ANULADO'],
  FALLO_FIRMA: ['RESERVADO_PARA_FIRMA', 'ANULADO'],
  FIRMADO: ['EMITIDO', 'SUSTITUIDO', 'ANULADO'],
  EMITIDO: ['ENTREGADO', 'ARCHIVADO', 'SUSTITUIDO', 'ANULADO'],
  ENTREGADO: ['ARCHIVADO', 'SUSTITUIDO'],
  ARCHIVADO: ['SUSTITUIDO'],
  ANULADO: [],
  SUSTITUIDO: [],
};

const TRANSICIONES_COMUNICACION_CON_FIRMA: Readonly<Record<EstadoCicloDocumental, readonly EstadoCicloDocumental[]>> = {
  ...TRANSICIONES_CON_APROBACION_Y_FIRMA,
  // Comunicaciones oficiales emitidas por autoridad competente admiten revisión previa o reserva directa para firma de su titular
  BORRADOR: ['EN_REVISION', 'RESERVADO_PARA_FIRMA', 'ANULADO'],
};

const TRANSICIONES_REGISTRO_OPERATIVO: Readonly<Record<EstadoCicloDocumental, readonly EstadoCicloDocumental[]>> = {
  ...TRANSICIONES_CON_APROBACION_Y_FIRMA,
  BORRADOR: ['EN_REVISION', 'APROBADO', 'RESERVADO_PARA_FIRMA', 'ANULADO'],
  APROBADO: ['RESERVADO_PARA_FIRMA', 'EMITIDO', 'ANULADO'],
};

const TRANSICIONES_ACUSE_AUTOMATICO: Readonly<Record<EstadoCicloDocumental, readonly EstadoCicloDocumental[]>> = {
  ...TRANSICIONES_REGISTRO_OPERATIVO,
  BORRADOR: ['APROBADO', 'EMITIDO', 'ANULADO'],
};

const CLASE_POR_TIPO_DOCUMENTAL: Readonly<Record<string, ClaseDocumentalPolitica>> = {
  RESOLUCION_DIRECTORAL: 'ACTO_RESOLUTIVO',
  AUTORIZACION_ALQUILER: 'ACTO_RESOLUTIVO',
  CERTIFICADO: 'CERTIFICACION_ACADEMICA',
  CERTIFICADO_ESTUDIOS: 'CERTIFICACION_ACADEMICA',
  CERTIFICADO_IDIOMAS: 'CERTIFICACION_ACADEMICA',
  CONSTANCIA: 'CERTIFICACION_ACADEMICA',
  CONSTANCIA_EXPEDITO: 'CERTIFICACION_ACADEMICA',
  MEMORANDUM: 'COMUNICACION_OFICIAL',
  MEMORANDUM_MULTIPLE: 'COMUNICACION_OFICIAL',
  OFICIO: 'COMUNICACION_OFICIAL',
  OFICIO_MULTIPLE: 'COMUNICACION_OFICIAL',
  INFORME: 'COMUNICACION_OFICIAL',
  DICTAMEN: 'COMUNICACION_OFICIAL',
  ACTA: 'COMUNICACION_OFICIAL',
  CARTA: 'COMUNICACION_OFICIAL',
  SOLICITUD_INTERNA: 'REGISTRO_OPERATIVO',
  REQUERIMIENTO_MATERIALES: 'REGISTRO_OPERATIVO',
  PROVEIDO_DERIVACION: 'REGISTRO_OPERATIVO',
  DOCUMENTO_ENTREGA: 'REGISTRO_OPERATIVO',
  PAPELETA_ENTREGA: 'REGISTRO_OPERATIVO',
  ACUSE_RECEPCION: 'ACUSE_AUTOMATICO',
};

export function obtenerPoliticaPorTipoDocumental(tipoCodigo: string): PoliticaCicloDocumental {
  const codigo = String(tipoCodigo ?? '').trim().toUpperCase();
  const plantilla = obtenerPlantillaDocumental(codigo);
  const clase =
    CLASE_POR_TIPO_DOCUMENTAL[codigo] ??
    (plantilla?.categoria === 'ACTO_RESOLUTIVO'
      ? 'ACTO_RESOLUTIVO'
      : plantilla?.categoria === 'ACADEMICO'
        ? 'CERTIFICACION_ACADEMICA'
        : 'COMUNICACION_OFICIAL');

  if (clase === 'ACTO_RESOLUTIVO') {
    return {
      claseDocumental: 'ACTO_RESOLUTIVO',
      requiereAprobacionPrevia: true,
      requiereFirmaDigital: true,
      autoridadFirmanteEsperada: 'DIRECTOR_GENERAL',
      emisionOperativaSinFirmaPermitida: false,
      transicionesPermitidas: TRANSICIONES_CON_APROBACION_Y_FIRMA,
    };
  }
  if (clase === 'CERTIFICACION_ACADEMICA') {
    return {
      claseDocumental: 'CERTIFICACION_ACADEMICA',
      requiereAprobacionPrevia: true,
      requiereFirmaDigital: true,
      autoridadFirmanteEsperada: 'AUTORIDAD_COMPETENTE',
      emisionOperativaSinFirmaPermitida: false,
      transicionesPermitidas: TRANSICIONES_CON_APROBACION_Y_FIRMA,
    };
  }
  if (clase === 'ACUSE_AUTOMATICO') {
    return {
      claseDocumental: 'ACUSE_AUTOMATICO',
      requiereAprobacionPrevia: false,
      requiereFirmaDigital: false,
      autoridadFirmanteEsperada: 'NINGUNA_OBLIGATORIA',
      emisionOperativaSinFirmaPermitida: true,
      transicionesPermitidas: TRANSICIONES_ACUSE_AUTOMATICO,
    };
  }
  if (clase === 'REGISTRO_OPERATIVO') {
    return {
      claseDocumental: 'REGISTRO_OPERATIVO',
      requiereAprobacionPrevia: true,
      requiereFirmaDigital: false,
      autoridadFirmanteEsperada: 'NINGUNA_OBLIGATORIA',
      emisionOperativaSinFirmaPermitida: true,
      transicionesPermitidas: TRANSICIONES_REGISTRO_OPERATIVO,
    };
  }
  // COMUNICACION_OFICIAL (incluye Memorándum, Oficio, Informe, Dictamen, Acta y cualquier tipo no exento):
  // Jamás permite emisión oficial sin firma; la firma corresponde a la autoridad competente (no impone DG a todos).
  return {
    claseDocumental: 'COMUNICACION_OFICIAL',
    requiereAprobacionPrevia: codigo === 'INFORME' || codigo === 'DICTAMEN' || codigo === 'ACTA',
    requiereFirmaDigital: true,
    autoridadFirmanteEsperada: 'AUTORIDAD_COMPETENTE',
    emisionOperativaSinFirmaPermitida: false,
    transicionesPermitidas:
      codigo === 'INFORME' || codigo === 'DICTAMEN' || codigo === 'ACTA'
        ? TRANSICIONES_CON_APROBACION_Y_FIRMA
        : TRANSICIONES_COMUNICACION_CON_FIRMA,
  };
}

/**
 * Conserva compatibilidad por categoría sin eximir indiscriminadamente la categoría ADMINISTRATIVO.
 */
export function obtenerPoliticaCicloDocumental(
  categoria: PlantillaDocumentalDefinicion['categoria'],
): PoliticaCicloDocumental {
  if (categoria === 'ACTO_RESOLUTIVO') {
    return obtenerPoliticaPorTipoDocumental('RESOLUCION_DIRECTORAL');
  }
  if (categoria === 'ACADEMICO') {
    return obtenerPoliticaPorTipoDocumental('CERTIFICADO_ESTUDIOS');
  }
  if (categoria === 'TECNICO_NORMATIVO') {
    return obtenerPoliticaPorTipoDocumental('INFORME');
  }
  // Incluso para ADMINISTRATIVO en abstracto, la política por defecto NO autoriza emisión oficial sin firma.
  return {
    claseDocumental: 'COMUNICACION_OFICIAL',
    requiereAprobacionPrevia: false,
    requiereFirmaDigital: true,
    autoridadFirmanteEsperada: 'AUTORIDAD_COMPETENTE',
    emisionOperativaSinFirmaPermitida: false,
    transicionesPermitidas: TRANSICIONES_COMUNICACION_CON_FIRMA,
  };
}

export function validarTransicionCicloDocumental(
  tipoCodigo: string,
  estadoActual: EstadoCicloDocumental,
  estadoDestino: EstadoCicloDocumental,
): void {
  const plantilla = obtenerPlantillaDocumental(tipoCodigo);
  if (!plantilla) {
    throw new NotFoundError({ message: `Tipo documental no registrado en catálogo: ${tipoCodigo}` });
  }
  const politica = obtenerPoliticaPorTipoDocumental(plantilla.codigo);
  const permitidas = politica.transicionesPermitidas[estadoActual] ?? [];
  if (!permitidas.includes(estadoDestino)) {
    throw new ConflictError({
      code: 'TRANSICION_CICLO_DOCUMENTAL_INVALIDA',
      detail: `El documento ${plantilla.codigo} (${politica.claseDocumental}) no puede transicionar de ${estadoActual} a ${estadoDestino}.${politica.requiereFirmaDigital && estadoDestino === 'EMITIDO' ? ' Requiere firma digital verificada previa.' : ''}`,
    });
  }
}

export interface EstadoEsquemaM42 {
  disponible: boolean;
  tablaPlantilla: boolean;
  tablaCorrelativo: boolean;
  tablaDocumento: boolean;
}

/**
 * Identifica cuentas temporales dedicadas exclusivamente a pruebas físicas de firma DEMO
 * (p. ej. `firmante.dnie.demo`, `*.firma.demo`) sin afectar cuentas institucionales normales.
 */
export function esCuentaTemporalFirmaDemo(usuario: string | null | undefined): boolean {
  if (!usuario) return false;
  const esEntornoDemo =
    process.env.VITEST === 'true' ||
    (process.env.NODE_ENV !== 'production' &&
      ((process.env.DATABASE_URL ?? '').toLowerCase().includes('demo') ||
        (process.env.PGDATABASE ?? '').toLowerCase().includes('demo')));
  if (!esEntornoDemo) return false;
  return /^(firmante\.dnie\.demo|[a-z0-9._-]+\.firma\.demo)$/i.test(usuario.trim());
}

export function esDocumentoSinteticoDemo(
  numeroOficial: string | null | undefined,
  preparacionJson?: string | null,
): boolean {
  if (typeof preparacionJson === 'string' && preparacionJson.includes('"esPruebaSintetica":true')) {
    return true;
  }
  if (typeof numeroOficial === 'string' && /-(209\d|2[1-9]\d{2})-/.test(numeroOficial)) {
    return true;
  }
  return false;
}

export const margenesDocumentoSchema = z.object({
  superior: z.number().min(12).max(40),
  inferior: z.number().min(12).max(40),
  izquierdo: z.number().min(12).max(40),
  derecho: z.number().min(12).max(40),
}).strict();

export const destinatarioPlanSchema = z.object({
  areaId: z.string().uuid().optional(),
  areaCodigo: z.string().trim().min(1).max(40),
  usuarioId: z.string().uuid().optional().nullable(),
  rolDestinatario: z.enum(ROLES_DESTINATARIO).default('PRINCIPAL'),
  finalidad: z.enum(FINALIDADES_COMUNICACION).default('PARA_ATENCION'),
  fechaLimite: z.string().datetime().optional().nullable(),
}).strict();

export type DestinatarioPlanInput = z.infer<typeof destinatarioPlanSchema>;

export const continuidadOrigenBorradorSchema = z.object({
  comunicacionOrigenId: z.string().uuid(),
  entregaOrigenId: z.string().uuid().optional().nullable(),
  documentoOrigenId: z.string().uuid(),
  tipoRelacion: z.enum([
    'RESPUESTA',
    'SOLICITUD_INFO_COMPLEMENTARIA',
    'SUBSANACION',
    'DERIVACION_SUSTENTADA',
    'CUMPLIMIENTO',
  ]),
  motivo: z.string().trim().max(600).optional().nullable(),
}).strict();

export type ContinuidadOrigenBorradorInput = z.infer<typeof continuidadOrigenBorradorSchema>;

export const borradorDocumentoSchema = z.object({
  tipoCodigo: z.string().trim().min(2).max(60),
  areaEmisoraCodigo: z.string().trim().min(1).max(40).optional(),
  autoridadEmisoraId: z.string().uuid().optional().nullable(),
  revisorId: z.string().uuid().optional().nullable(),
  aprobadorId: z.string().uuid().optional().nullable(),
  firmanteId: z.string().uuid().optional().nullable(),
  emisorNombre: z.string().trim().max(220).optional(),
  emisorCargo: z.string().trim().max(180).optional().nullable(),
  tipoDestinatario: z.enum(['INTERNO', 'EXTERNO', 'MULTIPLE']).optional(),
  destinatarioAreaCodigo: z.string().trim().max(40).optional().nullable(),
  destinatario: z.string().trim().max(300).optional(),
  cargoDestinatario: z.string().trim().max(180).optional().nullable(),
  destinatariosMultiples: z.array(z.string().trim().min(1).max(220)).max(50).optional(),
  destinatariosPlan: z.array(destinatarioPlanSchema).max(50).optional(),
  itemsSolicitud: z.array(itemSolicitudSchema).max(100).optional(),
  asunto: z.string().trim().max(500).optional(),
  referencia: z.string().trim().max(250).optional().nullable(),
  cutReferencia: z.string().trim().max(40).optional().nullable(),
  expedienteId: z.string().uuid().optional().nullable(),
  cuerpo: z.string().trim().max(60000).optional(),
  antecedentes: z.string().trim().max(16000).optional().nullable(),
  conclusiones: z.string().trim().max(16000).optional().nullable(),
  camposEspecificos: z.record(z.string().trim().min(1).max(60), z.string().trim().max(4000)).optional(),
  anexos: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  margenesMm: margenesDocumentoSchema.optional(),
  versionEsperada: z.number().int().positive().optional(),
  invalidarAprobacion: z.boolean().optional(),
  plantillaVersion: z.number().int().positive().optional(),
  fechaDocumento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  continuidadOrigen: continuidadOrigenBorradorSchema.optional().nullable(),
}).strict();

export type BorradorDocumentoInput = z.infer<typeof borradorDocumentoSchema>;

export interface AreaOrganicoreDirectorioDTO {
  areaId: string;
  codigo: string;
  nombre: string;
  nivel: number;
  areaPadreId: string | null;
  areaPadreCodigo: string | null;
  areaPadreNombre: string | null;
  path: string;
  programaCodigo: string | null;
  programaNombre: string | null;
  esCoordinacionPrograma: boolean;
  personalActivoCount: number;
  esVacante: boolean;
  esUnipersonal: boolean;
  tieneTitularOEncargado: boolean;
  estadoOperativo: EstadoOperativoDependencia;
  puedeRecibirOperativo: boolean;
  responsableVigente: {
    usuarioId: string;
    nombre: string;
    cargo: string;
    tipoVinculoAutoridad: 'TITULAR' | 'ENCARGADO' | 'PERSONAL_ASIGNADO';
  } | null;
  alertaEstado: string | null;
}

export interface PersonalOperativoDirectorioDTO {
  usuarioId: string;
  nombre: string;
  cargoCodigo: string | null;
  cargoNombre: string;
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  esAutoridad: boolean;
}

export interface AutoridadOrganicoreDTO {
  usuarioId: string;
  nombre: string;
  cargo: string;
  areaCodigo: string;
  areaNombre: string;
  roles: string[];
  esTitular: boolean;
  esEncargado: boolean;
  tieneDelegacion: boolean;
  esDirector: boolean;
  puedeFirmar: boolean;
}

export interface DirectorioOrganicoreDocumentalDTO {
  areas: AreaOrganicoreDirectorioDTO[];
  autoridades: AutoridadOrganicoreDTO[];
  personalOperativo: PersonalOperativoDirectorioDTO[];
  coordinacionesPrograma: Array<{
    areaId: string;
    codigo: string;
    nombre: string;
    esVacante: boolean;
    estadoOperativo: EstadoOperativoDependencia;
  }>;
  programasEstudio: Array<{ programaId: string; codigo: string; nombre: string }>;
  redactorActual: {
    usuarioId: string;
    nombre: string;
    cargo: string;
    areaCodigo: string;
    areaNombre: string;
  };
  politicaAutoridad: string;
}

export interface MetadatosEstructuraBorrador {
  camposEspecificos?: Record<string, string>;
  anexos?: string[];
  margenesMm?: MargenesDocumentoMm;
  tipoDestinatario?: 'INTERNO' | 'EXTERNO' | 'MULTIPLE';
  destinatarioAreaCodigo?: string | null;
  destinatariosPlan?: DestinatarioPlanInput[];
  firmanteId?: string | null;
  plantillaVersion?: number;
  continuidadOrigen?: ContinuidadOrigenBorradorInput | null;
}

export const reservaCorrelativoSchema = z.object({
  areaCodigo: z.string().trim().min(1).max(40).optional(),
  prefijoSerie: z.string().trim().min(1).max(40).optional(),
  patronNomenclatura: z.string().trim().min(5).max(120).optional(),
  anio: z.number().int().min(2020).max(2100).optional(),
}).strict();

export interface ContextoAutomaticoDocumento {
  institucion: {
    id: string | null;
    nombre: string;
    abreviatura: string;
    ruc: string | null;
    direccion: string;
  };
  emisor: {
    idUsuario: string;
    nombre: string;
    cargo: string;
    areaCodigo: string;
    areaNombre: string;
  };
  expediente: {
    expedienteId: string;
    cut: string;
    procedimiento: string;
    solicitante: string;
  } | null;
  fechaActual: string;
}

export interface DocumentoElaboradoDTO {
  documentoId: string;
  fuente: 'sigd_doc.documento_institucional' | 'sigd_doc.resolucion';
  soloLecturaEditor: boolean;
  tipoCodigo: string;
  tipoNombre: string;
  estado: string;
  oficial: boolean;
  esBorrador: boolean;
  areaEmisoraCodigo: string;
  autoridadEmisoraId: string | null;
  revisorId: string | null;
  aprobadorId: string | null;
  firmanteId: string | null;
  emisorNombre: string;
  emisorCargo: string | null;
  tipoDestinatario: 'INTERNO' | 'EXTERNO' | 'MULTIPLE';
  destinatarioAreaCodigo: string | null;
  destinatario: string;
  cargoDestinatario: string | null;
  destinatariosMultiples: string[];
  asunto: string;
  referencia: string | null;
  cutReferencia: string | null;
  expedienteId: string | null;
  cuerpo: string;
  antecedentes: string | null;
  conclusiones: string | null;
  camposEspecificos: Record<string, string>;
  anexos: string[];
  margenesMm: MargenesDocumentoMm | null;
  numeroOficial: string | null;
  numeroCorrelativo: number | null;
  fechaDocumento: string;
  ultimoFalloFirma: string | null;
  version: number;
  actualizadoEn: string;
  continuidadOrigen?: ContinuidadOrigenBorradorInput | null;
}

function sanitizarPdfTexto(valor: unknown): string {
  return normalizarTextoWinAnsi(valor);
}

export function deduplicarDestinatarios(lista?: readonly string[]): string[] {
  if (!lista || lista.length === 0) return [];
  const vistos = new Set<string>();
  const resultado: string[] = [];
  for (const item of lista) {
    const limpio = item.replace(/\s+/g, ' ').trim();
    if (!limpio) continue;
    const clave = limpio.toLowerCase();
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    resultado.push(limpio);
  }
  return resultado;
}

function sanitizarCamposEspecificos(
  campos?: Record<string, string>,
): Record<string, string> {
  if (!campos) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(campos)) {
    const clave = k.trim();
    const valor = typeof v === 'string' ? v.replace(/<[^>]+>/g, '').trim() : '';
    if (clave && valor) {
      out[clave] = valor.slice(0, 4000);
    }
  }
  return out;
}

function sanitizarAnexos(anexos?: readonly string[]): string[] {
  if (!anexos || anexos.length === 0) return [];
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const a of anexos) {
    const limpio = a.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!limpio) continue;
    const clave = limpio.toLowerCase();
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    out.push(limpio.slice(0, 300));
  }
  return out;
}

function parsearMetadatosEstructura(detalle: unknown): MetadatosEstructuraBorrador {
  if (typeof detalle !== 'string' || !detalle.trim().startsWith('{')) return {};
  try {
    const parsed = JSON.parse(detalle) as MetadatosEstructuraBorrador;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function fechaIsoPeruHoy(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Lima',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function formatearNumeroOficial(
  patron: string,
  valores: { prefijo: string; anio: number; area: string; correlativo: number },
): string {
  const corr = String(valores.correlativo).padStart(4, '0');
  return patron
    .replace(/\{PREFIJO\}/gi, valores.prefijo.trim().toUpperCase())
    .replace(/\{ANIO\}/gi, String(valores.anio))
    .replace(/\{AREA\}/gi, valores.area.trim().toUpperCase())
    .replace(/\{CORRELATIVO\}/gi, corr);
}

async function ejecutarConsultaSqlSegura<T>(operacion: string, consulta: Promise<T>): Promise<T> {
  try {
    return await consulta;
  } catch (error) {
    const pgCode =
      error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'SQL_OR_CONN_ERROR';
    console.error(`[DOCUCORE_EDITOR] Fallo en consulta ${operacion} (code=${pgCode})`);
    throw error;
  }
}

export async function detectarEsquemaM42(db: Conexion): Promise<EstadoEsquemaM42> {
  const res = await ejecutarConsultaSqlSegura(
    'detectarEsquemaM42',
    db.query<{
      tabla_plantilla: string | null;
      tabla_correlativo: string | null;
      tabla_documento: string | null;
    }>(
      `SELECT to_regclass('sigd_doc.plantilla_documento')::text AS tabla_plantilla,
              to_regclass('sigd_doc.correlativo_serie')::text AS tabla_correlativo,
              to_regclass('sigd_doc.documento_institucional')::text AS tabla_documento`,
    ),
  );
  const r = res.rows[0];
  const tablaPlantilla = Boolean(r?.tabla_plantilla);
  const tablaCorrelativo = Boolean(r?.tabla_correlativo);
  const tablaDocumento = Boolean(r?.tabla_documento);
  return {
    disponible: tablaPlantilla && tablaCorrelativo && tablaDocumento,
    tablaPlantilla,
    tablaCorrelativo,
    tablaDocumento,
  };
}

export function exigirMigracion42Aplicada(esquema: EstadoEsquemaM42): void {
  if (!esquema.disponible) {
    throw new AppError({
      status: 503,
      code: CODIGO_ERROR_M42,
      message: 'La persistencia y emisión correlativa multi-serie requiere aplicar previamente la Migración 42 en PostgreSQL.',
      detail: 'Puede utilizar la vista previa PDF en borrador y validar plantillas inmediatamente; el guardado persistente en BD y la reserva oficial de correlativos quedan habilitados al autorizar y aplicar backend/migraciones/pendientes/42_sigd_doc_plantillas_editor_correlativos.sql.',
    });
  }
}

const CLAVES_BASE_DOCUMENTO = new Set([
  'destinatario',
  'cargoDestinatario',
  'destinatariosMultiples',
  'asunto',
  'referencia',
  'cutReferencia',
  'cuerpo',
  'antecedentes',
  'conclusiones',
  'fechaDocumento',
]);

export function validarCamposObligatoriosPlantilla(
  plantilla: PlantillaDocumentalDefinicion,
  datos: BorradorDocumentoInput,
): void {
  const errores: Array<{ name: string; reason: string }> = [];

  if (datos.tipoDestinatario === 'EXTERNO' && !plantilla.permiteDestinatarioExterno) {
    errores.push({
      name: 'tipoDestinatario',
      reason: `La plantilla "${plantilla.nombre}" es de alcance institucional interno y no admite destinatarios externos libres.`,
    });
  }

  for (const campo of plantilla.campos) {
    if (!campo.obligatorio) continue;
    if (campo.clave === 'destinatariosMultiples') {
      const lista = deduplicarDestinatarios(datos.destinatariosMultiples);
      if (lista.length === 0 && !datos.destinatario?.trim()) {
        errores.push({
          name: 'destinatariosMultiples',
          reason: `El campo "${campo.etiqueta}" requiere al menos un destinatario.`,
        });
      }
      continue;
    }
    if (campo.clave === 'cuerpo') {
      const textoPlano = extraerTextoPlanoDeHtml(sanitizarHtmlDocumental(datos.cuerpo ?? ''));
      if (textoPlano.length < 2) {
        errores.push({
          name: 'cuerpo',
          reason: `El campo obligatorio "${campo.etiqueta}" debe contener texto institucional válido para ${plantilla.nombre}.`,
        });
      }
      continue;
    }
    const valor = CLAVES_BASE_DOCUMENTO.has(campo.clave)
      ? datos[campo.clave as keyof BorradorDocumentoInput]
      : datos.camposEspecificos?.[campo.clave];
    if (typeof valor !== 'string' || valor.trim().length < 2) {
      errores.push({
        name: campo.clave,
        reason: `El campo obligatorio "${campo.etiqueta}" debe completarse para ${plantilla.nombre}.`,
      });
    }
  }

  if (errores.length > 0) {
    throw new ValidationError({
      message: 'Faltan campos obligatorios en el documento.',
      invalidParams: errores,
    });
  }
}

export async function obtenerDirectorioOrganicoreDocumental(
  db: Conexion,
  actorId: string,
): Promise<DirectorioOrganicoreDocumentalDTO> {
  const contexto = await obtenerContextoAutomaticoDocumento(db, actorId, null);

  const [areasRes, autoridadesRes, programasRes, personalOpRes] = await Promise.all([
    ejecutarConsultaSqlSegura(
      'obtenerDirectorioOrganicoreDocumental.areas',
      db.query<{
        area_id: string;
        codigo: string;
        nombre: string;
        nivel: number;
        area_padre_id: string | null;
        area_padre_codigo: string | null;
        area_padre_nombre: string | null;
        path_texto: string | null;
        programa_codigo: string | null;
        programa_nombre: string | null;
        personal_activo_count: string;
        responsable_usuario_id: string | null;
        responsable_nombre: string | null;
        responsable_cargo: string | null;
        responsable_tipo: string | null;
      }>(
        `WITH personal_area AS (
           SELECT ap.area_id, ap.id_usuario
             FROM sigd_org.asignacion_personal ap
             JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ap.id_usuario AND u.activo = TRUE
            WHERE ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW()
           UNION
           SELECT ur.area_id, ur.id_usuario
             FROM sigd_org.usuario_rol ur
             JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
             JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ur.id_usuario AND u.activo = TRUE
            WHERE ur.area_id IS NOT NULL
              AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
              AND rs.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE', 'ADMINISTRADOR')
         ),
         responsable_prioritario AS (
           SELECT area_id,
                  id_usuario,
                  cargo_etiqueta,
                  tipo_vinculo,
                  ROW_NUMBER() OVER (PARTITION BY area_id ORDER BY prioridad ASC) AS rn
             FROM (
               SELECT ue.area_id,
                      ue.id_usuario_encargado AS id_usuario,
                      COALESCE(c.nombre, 'Encargado de Unidad') || ' (e)' AS cargo_etiqueta,
                      'ENCARGADO' AS tipo_vinculo,
                      1 AS prioridad
                 FROM sigd_org.unidad_encargatura ue
                 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ue.cargo_id
                WHERE ue.estado_registro = 'ACTIVA'
                  AND ue.revocado_en IS NULL
                  AND ue.fecha_inicio <= NOW()
                  AND (ue.fecha_fin IS NULL OR ue.fecha_fin >= NOW())
               UNION ALL
               SELECT urp.area_id,
                      urp.id_usuario,
                      COALESCE(c.nombre, urp.tipo_responsabilidad, 'Responsable de Unidad') AS cargo_etiqueta,
                      'TITULAR' AS tipo_vinculo,
                      2 AS prioridad
                 FROM sigd_org.unidad_responsable urp
                 LEFT JOIN sigd_org.asignacion_personal ap ON ap.id_asignacion = urp.id_asignacion
                 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                WHERE urp.revocado_en IS NULL
                  AND urp.vigente_desde <= NOW()
                  AND (urp.vigente_hasta IS NULL OR urp.vigente_hasta >= NOW())
               UNION ALL
               SELECT ed.area_despacho_id AS area_id,
                      ed.usuario_id AS id_usuario,
                      COALESCE(c.nombre, 'Encargado de Despacho') || ' (e)' AS cargo_etiqueta,
                      'ENCARGADO' AS tipo_vinculo,
                      3 AS prioridad
                 FROM sigd_org.encargatura_despacho ed
                 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ed.cargo_id
                WHERE ed.vigente = TRUE
                  AND ed.revocado_en IS NULL
                  AND ed.area_despacho_id IS NOT NULL
                  AND ed.inicio <= NOW()
                  AND (ed.fin IS NULL OR ed.fin >= NOW())
               UNION ALL
               SELECT ap.area_id,
                      ap.id_usuario,
                      COALESCE(c.nombre, 'Personal Asignado') AS cargo_etiqueta,
                      'PERSONAL_ASIGNADO' AS tipo_vinculo,
                      4 AS prioridad
                 FROM sigd_org.asignacion_personal ap
                 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                 JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ap.id_usuario AND u.activo = TRUE
                WHERE ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW()
             ) fuentes
         )
         SELECT a.area_id::text,
                a.codigo,
                a.nombre,
                a.nivel,
                a.area_padre_id::text AS area_padre_id,
                apadre.codigo AS area_padre_codigo,
                apadre.nombre AS area_padre_nombre,
                a.path::text AS path_texto,
                pe.codigo AS programa_codigo,
                pe.nombre AS programa_nombre,
                COUNT(DISTINCT pa.id_usuario)::text AS personal_activo_count,
                rp.id_usuario::text AS responsable_usuario_id,
                COALESCE(pn.nombre_completo, u_resp.usuario) AS responsable_nombre,
                rp.cargo_etiqueta AS responsable_cargo,
                rp.tipo_vinculo AS responsable_tipo
           FROM sigd_org.area a
           LEFT JOIN sigd_org.area apadre ON apadre.area_id = a.area_padre_id
           LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = a.programa_id AND pe.vigente = TRUE
           LEFT JOIN personal_area pa ON pa.area_id = a.area_id
           LEFT JOIN responsable_prioritario rp ON rp.area_id = a.area_id AND rp.rn = 1
           LEFT JOIN sigd_auth.cuenta_usuario u_resp ON u_resp.id_usuario = rp.id_usuario AND u_resp.activo = TRUE
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u_resp.id_persona
          WHERE a.vigente = TRUE
          GROUP BY a.area_id, a.codigo, a.nombre, a.nivel, a.area_padre_id, apadre.codigo, apadre.nombre,
                   a.path, pe.codigo, pe.nombre,
                   rp.id_usuario, pn.nombre_completo, u_resp.usuario, rp.cargo_etiqueta, rp.tipo_vinculo
          ORDER BY a.nivel ASC, a.codigo ASC`,
      ),
    ),
    ejecutarConsultaSqlSegura(
      'obtenerDirectorioOrganicoreDocumental.autoridades',
      db.query<{
        id_usuario: string;
        nombre: string;
        cargo: string | null;
        area_codigo: string | null;
        area_nombre: string | null;
        roles: string[];
        es_titular: boolean;
        es_encargado: boolean;
        tiene_delegacion: boolean;
      }>(
        `SELECT u.id_usuario::text,
                COALESCE(pn.nombre_completo, u.usuario) AS nombre,
                COALESCE(
                  (SELECT c.nombre
                     FROM sigd_org.asignacion_personal ap
                     JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                    WHERE ap.id_usuario = u.id_usuario
                      AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                    ORDER BY ap.vigente_desde DESC NULLS LAST
                    LIMIT 1),
                  (SELECT rs2.nombre
                     FROM sigd_org.usuario_rol ur2
                     JOIN sigd_org.rol_sistema rs2 ON rs2.rol_id = ur2.rol_id
                    WHERE ur2.id_usuario = u.id_usuario
                      AND (ur2.vigente_hasta IS NULL OR ur2.vigente_hasta > NOW())
                      AND rs2.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE', 'ADMINISTRADOR')
                    ORDER BY ur2.vigente_desde DESC NULLS LAST
                    LIMIT 1),
                  'Personal Operativo'
                ) AS cargo,
                COALESCE(
                  (SELECT a2.codigo
                     FROM sigd_org.asignacion_personal ap
                     JOIN sigd_org.area a2 ON a2.area_id = ap.area_id
                    WHERE ap.id_usuario = u.id_usuario
                      AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                    ORDER BY ap.vigente_desde DESC NULLS LAST
                    LIMIT 1),
                  (SELECT a3.codigo
                     FROM sigd_org.usuario_rol ur3
                     JOIN sigd_org.area a3 ON a3.area_id = ur3.area_id
                    WHERE ur3.id_usuario = u.id_usuario
                      AND (ur3.vigente_hasta IS NULL OR ur3.vigente_hasta > NOW())
                      AND ur3.area_id IS NOT NULL
                    ORDER BY ur3.vigente_desde DESC NULLS LAST
                    LIMIT 1),
                  'GENERAL'
                ) AS area_codigo,
                COALESCE(
                  (SELECT a2.nombre
                     FROM sigd_org.asignacion_personal ap
                     JOIN sigd_org.area a2 ON a2.area_id = ap.area_id
                    WHERE ap.id_usuario = u.id_usuario
                      AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                    ORDER BY ap.vigente_desde DESC NULLS LAST
                    LIMIT 1),
                  (SELECT a3.nombre
                     FROM sigd_org.usuario_rol ur3
                     JOIN sigd_org.area a3 ON a3.area_id = ur3.area_id
                    WHERE ur3.id_usuario = u.id_usuario
                      AND (ur3.vigente_hasta IS NULL OR ur3.vigente_hasta > NOW())
                      AND ur3.area_id IS NOT NULL
                    ORDER BY ur3.vigente_desde DESC NULLS LAST
                    LIMIT 1),
                  'Dependencia Institucional'
                ) AS area_nombre,
                ARRAY_AGG(DISTINCT rs.codigo) FILTER (WHERE rs.codigo IS NOT NULL) AS roles,
                EXISTS (
                  SELECT 1 FROM sigd_org.unidad_responsable urp
                   WHERE urp.id_usuario = u.id_usuario
                     AND urp.revocado_en IS NULL
                     AND urp.vigente_desde <= NOW()
                     AND (urp.vigente_hasta IS NULL OR urp.vigente_hasta >= NOW())
                ) AS es_titular,
                (
                  EXISTS (
                    SELECT 1 FROM sigd_org.unidad_encargatura ue
                     WHERE ue.id_usuario_encargado = u.id_usuario
                       AND ue.estado_registro = 'ACTIVA'
                       AND ue.revocado_en IS NULL
                       AND ue.fecha_inicio <= NOW()
                       AND (ue.fecha_fin IS NULL OR ue.fecha_fin >= NOW())
                  ) OR EXISTS (
                    SELECT 1 FROM sigd_org.encargatura_despacho ed
                     WHERE ed.usuario_id = u.id_usuario
                       AND ed.vigente = TRUE
                       AND ed.revocado_en IS NULL
                       AND ed.inicio <= NOW()
                       AND (ed.fin IS NULL OR ed.fin >= NOW())
                  )
                ) AS es_encargado,
                EXISTS (
                  SELECT 1 FROM sigd_org.delegacion_facultad df
                   WHERE df.usuario_delegado_id = u.id_usuario
                     AND df.estado = 'ACTIVA'
                     AND df.revocado_en IS NULL
                     AND df.vigente_desde <= NOW()
                     AND (df.vigente_hasta IS NULL OR df.vigente_hasta >= NOW())
                ) AS tiene_delegacion
           FROM sigd_auth.cuenta_usuario u
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
           JOIN sigd_org.usuario_rol ur
             ON ur.id_usuario = u.id_usuario
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
           JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
          WHERE u.activo = TRUE
            AND rs.codigo IN ('DIRECTOR', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO', 'MESA_PARTES', 'TESORERO')
          GROUP BY u.id_usuario, pn.nombre_completo, u.usuario
          ORDER BY nombre ASC`,
      ),
    ),
    ejecutarConsultaSqlSegura(
      'obtenerDirectorioOrganicoreDocumental.programas',
      db.query<{ programa_id: string; codigo: string; nombre: string }>(
        `SELECT programa_id::text, codigo, nombre
           FROM sigd_org.programa_estudio
          WHERE vigente = TRUE
          ORDER BY nombre ASC`,
      ),
    ),
    ejecutarConsultaSqlSegura(
      'obtenerDirectorioOrganicoreDocumental.personalOperativo',
      db.query<{
        id_usuario: string;
        nombre: string;
        cargo_codigo: string | null;
        cargo_nombre: string | null;
        area_id: string;
        area_codigo: string;
        area_nombre: string;
        es_autoridad: boolean;
      }>(
        `SELECT DISTINCT ON (ap.id_usuario, ap.area_id)
                u.id_usuario::text,
                COALESCE(pn.nombre_completo, u.usuario) AS nombre,
                c.codigo AS cargo_codigo,
                COALESCE(c.nombre, 'Personal Operativo') AS cargo_nombre,
                a.area_id::text,
                a.codigo AS area_codigo,
                a.nombre AS area_nombre,
                (
                  EXISTS (
                    SELECT 1 FROM sigd_org.unidad_responsable urp
                     WHERE urp.id_usuario = u.id_usuario
                       AND urp.area_id = ap.area_id
                       AND urp.revocado_en IS NULL
                       AND urp.vigente_desde <= NOW()
                       AND (urp.vigente_hasta IS NULL OR urp.vigente_hasta >= NOW())
                  ) OR EXISTS (
                    SELECT 1 FROM sigd_org.unidad_encargatura ue
                     WHERE ue.id_usuario_encargado = u.id_usuario
                       AND ue.area_id = ap.area_id
                       AND ue.estado_registro = 'ACTIVA'
                       AND ue.revocado_en IS NULL
                       AND ue.fecha_inicio <= NOW()
                       AND (ue.fecha_fin IS NULL OR ue.fecha_fin >= NOW())
                  )
                ) AS es_autoridad
           FROM sigd_org.asignacion_personal ap
           JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ap.id_usuario AND u.activo = TRUE
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
           JOIN sigd_org.area a ON a.area_id = ap.area_id AND a.vigente = TRUE
           LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
          WHERE ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW()
          ORDER BY ap.id_usuario, ap.area_id, ap.vigente_desde DESC NULLS LAST`,
      ),
    ),
  ]);

  const areas: AreaOrganicoreDirectorioDTO[] = areasRes.rows.map((r) => {
    const personalActivoCount = Number(r.personal_activo_count ?? 0);
    const esVacante = personalActivoCount === 0;
    const esUnipersonal = personalActivoCount === 1;
    const tieneTitularOEncargado = r.responsable_tipo === 'TITULAR' || r.responsable_tipo === 'ENCARGADO';
    const diagnosticoOp = clasificarEstadoOperativoDependencia({
      codigo: r.codigo,
      personalActivoCount,
      tieneTitularOEncargado,
    });
    const esCoordinacionPrograma = Boolean(r.programa_codigo) || r.codigo.toUpperCase().startsWith('COORD_');
    let alertaEstado: string | null = null;
    if (esVacante || esUnipersonal || !tieneTitularOEncargado) {
      alertaEstado = diagnosticoOp.mensajeInstitucional;
    }
    return {
      areaId: r.area_id,
      codigo: r.codigo,
      nombre: r.nombre,
      nivel: Number(r.nivel ?? 1),
      areaPadreId: r.area_padre_id ?? null,
      areaPadreCodigo: r.area_padre_codigo ?? null,
      areaPadreNombre: r.area_padre_nombre ?? null,
      path: r.path_texto ?? `a.${r.codigo}`,
      programaCodigo: r.programa_codigo ?? null,
      programaNombre: r.programa_nombre ?? null,
      esCoordinacionPrograma,
      personalActivoCount,
      esVacante,
      esUnipersonal,
      tieneTitularOEncargado,
      estadoOperativo: diagnosticoOp.estadoOperativo,
      puedeRecibirOperativo: diagnosticoOp.puedeRecibirOperativo,
      responsableVigente: r.responsable_usuario_id
        ? {
            usuarioId: r.responsable_usuario_id,
            nombre: r.responsable_nombre ?? 'Responsable Institucional',
            cargo: r.responsable_cargo ?? 'Responsable de Unidad',
            tipoVinculoAutoridad:
              r.responsable_tipo === 'ENCARGADO'
                ? 'ENCARGADO'
                : r.responsable_tipo === 'TITULAR'
                  ? 'TITULAR'
                  : 'PERSONAL_ASIGNADO',
          }
        : null,
      alertaEstado,
    };
  });

  const personalOperativo: PersonalOperativoDirectorioDTO[] = personalOpRes.rows.map((p) => ({
    usuarioId: p.id_usuario,
    nombre: p.nombre,
    cargoCodigo: p.cargo_codigo ?? null,
    cargoNombre: p.cargo_nombre ?? 'Personal Operativo',
    areaId: p.area_id,
    areaCodigo: p.area_codigo,
    areaNombre: p.area_nombre,
    esAutoridad: Boolean(p.es_autoridad),
  }));

  const coordinacionesPrograma = areas
    .filter((a) => a.esCoordinacionPrograma)
    .map((a) => ({
      areaId: a.areaId,
      codigo: a.codigo,
      nombre: a.nombre,
      esVacante: a.esVacante,
      estadoOperativo: a.estadoOperativo,
    }));

  const autoridades: AutoridadOrganicoreDTO[] = autoridadesRes.rows.map((r) => {
    const roles = Array.isArray(r.roles) ? r.roles.map(String) : [];
    const esDirector = roles.includes('DIRECTOR');
    const puedeFirmar =
      esDirector ||
      r.es_titular ||
      r.es_encargado ||
      r.tiene_delegacion ||
      roles.some((rol) => ['JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO'].includes(rol));
    return {
      usuarioId: r.id_usuario,
      nombre: r.nombre,
      cargo: r.cargo ?? 'Personal Operativo',
      areaCodigo: r.area_codigo ?? 'GENERAL',
      areaNombre: r.area_nombre ?? 'Dependencia Institucional',
      roles,
      esTitular: Boolean(r.es_titular),
      esEncargado: Boolean(r.es_encargado),
      tieneDelegacion: Boolean(r.tiene_delegacion),
      esDirector,
      puedeFirmar,
    };
  });

  return {
    areas,
    autoridades,
    personalOperativo,
    coordinacionesPrograma,
    programasEstudio: programasRes.rows.map((p) => ({
      programaId: p.programa_id,
      codigo: p.codigo,
      nombre: p.nombre,
    })),
    redactorActual: {
      usuarioId: contexto.emisor.idUsuario,
      nombre: contexto.emisor.nombre,
      cargo: contexto.emisor.cargo,
      areaCodigo: contexto.emisor.areaCodigo,
      areaNombre: contexto.emisor.areaNombre,
    },
    politicaAutoridad:
      'El redactor (creado_por) se diferencia de la autoridad emisora, revisor, aprobador y firmante. Redactar un borrador no otorga facultad de firma ni asigna automáticamente al Director General.',
  };
}

export async function obtenerContextoAutomaticoDocumento(
  db: Conexion,
  actorId: string,
  referenciaExpediente?: string | null,
): Promise<ContextoAutomaticoDocumento> {
  const codigoInst = obtenerConfiguracionIdentidad().institucionCodigoPorDefecto;
  const instRes = await ejecutarConsultaSqlSegura(
    'obtenerContextoAutomaticoDocumento.institucion',
    db.query<{
      institucion_id: string;
      nombre: string;
      abreviatura: string | null;
      ruc: string | null;
      direccion?: string | null;
    }>(
      `SELECT institucion_id::text, nombre, abreviatura, ruc
         FROM sigd_org.institucion
        WHERE codigo = $1 AND activo = TRUE
        LIMIT 1`,
      [codigoInst],
    ),
  );

  const instRow = instRes.rows[0];
  const emisorRes = await ejecutarConsultaSqlSegura(
    'obtenerContextoAutomaticoDocumento.emisor',
    db.query<{
      nombre: string | null;
      cargo: string | null;
      area_codigo: string | null;
      area_nombre: string | null;
    }>(
      `SELECT COALESCE(pn.nombre_completo, u.usuario) AS nombre,
              COALESCE(c.nombre, rs.nombre) AS cargo,
              COALESCE(a_ap.codigo, a_ur.codigo) AS area_codigo,
              COALESCE(a_ap.nombre, a_ur.nombre) AS area_nombre
         FROM sigd_auth.cuenta_usuario u
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
         LEFT JOIN sigd_org.asignacion_personal ap
           ON ap.id_usuario = u.id_usuario
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
         LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
         LEFT JOIN sigd_org.area a_ap ON a_ap.area_id = ap.area_id
         LEFT JOIN sigd_org.usuario_rol ur
           ON ur.id_usuario = u.id_usuario
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
         LEFT JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
         LEFT JOIN sigd_org.area a_ur ON a_ur.area_id = ur.area_id
        WHERE u.id_usuario = $1::uuid
        ORDER BY (COALESCE(a_ap.codigo, a_ur.codigo) IS NULL) ASC, ap.vigente_desde DESC NULLS LAST, ur.vigente_desde DESC NULLS LAST
        LIMIT 1`,
      [actorId],
    ),
  );

  let expediente: ContextoAutomaticoDocumento['expediente'] = null;
  const ref = referenciaExpediente?.trim();
  if (ref) {
    const esUuid = z.string().uuid().safeParse(ref).success;
    const filtroExpediente = esUuid
      ? 'e.expediente_id = $1::uuid'
      : 'UPPER(COALESCE(doc_e.codigo_expediente, e.codigo_expediente)) = UPPER($1)';
    const expRes = await ejecutarConsultaSqlSegura(
      'obtenerContextoAutomaticoDocumento.expediente',
      db.query<{
        expediente_id: string;
        cut: string;
        procedimiento: string;
        solicitante: string;
      }>(
        `SELECT e.expediente_id::text,
                COALESCE(doc_e.codigo_expediente, e.codigo_expediente) AS cut,
                COALESCE(t.codigo || ' - ' || t.denominacion, 'Trámite TUPA') AS procedimiento,
                COALESCE(pn.nombre_completo, pj.razon_social, 'Solicitante Institucional') AS solicitante
           FROM sigd_tra.expediente e
           LEFT JOIN sigd_doc.expediente doc_e ON doc_e.expediente_id = e.expediente_id
           LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = doc_e.tipo_tramite_id
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = doc_e.solicitante_id
           LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = doc_e.solicitante_id
          WHERE ${filtroExpediente}
          LIMIT 1`,
        [ref],
      ),
    );

    if (expRes.rows[0]) {
      expediente = {
        expedienteId: expRes.rows[0].expediente_id,
        cut: expRes.rows[0].cut,
        procedimiento: expRes.rows[0].procedimiento,
        solicitante: expRes.rows[0].solicitante,
      };
    }
  }

  return {
    institucion: {
      id: instRow?.institucion_id ?? null,
      nombre: instRow?.nombre ?? 'Instituto de Educación Superior Tecnológico Público "Suiza"',
      abreviatura: instRow?.abreviatura ?? 'IESTP SUIZA',
      ruc: instRow?.ruc && instRow.ruc !== '20493237123' ? instRow.ruc : '20154572873',
      direccion: instRow?.direccion ?? 'Carretera Federico Basadre Km. 5.700 — Pucallpa, Ucayali, Perú',
    },
    emisor: {
      idUsuario: actorId,
      nombre: emisorRes.rows[0]?.nombre ?? 'Usuario Institucional SIGD',
      cargo: emisorRes.rows[0]?.cargo ?? 'Dependencia Emisora',
      areaCodigo: emisorRes.rows[0]?.area_codigo ?? 'GENERAL',
      areaNombre: emisorRes.rows[0]?.area_nombre ?? 'Unidad Orgánica',
    },
    expediente,
    fechaActual: fechaIsoPeruHoy(),
  };
}

/**
 * Compone e imprime un PDF A4 real usando A4GeneratorService de DocuCore,
 * y marca inequívocamente como "BORRADOR SIN VALIDEZ OFICIAL" cuando aún no fue firmado/emitido.
 */
export async function generarVistaPreviaDocumentoPdf(
  db: Conexion,
  payloadRaw: unknown,
  actorId: string,
  opciones?: {
    esBorrador?: boolean;
    numeroOficial?: string | null;
    verificacionCvd?: { cvd: string; urlPublica: string; qrPngBytes: Uint8Array };
    cantidadFirmantes?: number;
    firmantesResumen?: readonly string[];
    itemsSolicitud?: readonly ItemSolicitudInput[];
    adjuntosManifiesto?: readonly Pick<AdjuntoDocumentoDTO, 'nombreOriginal' | 'tamanoBytes' | 'sha256'>[];
    confirmacionOperativaAutenticada?: boolean;
    esModoDemoDnie?: boolean;
    etiquetaDemostracion?: string;
  },
): Promise<{
  bytes: Buffer;
  paginas: number;
  sha256: string;
  plantilla: PlantillaDocumentalDefinicion;
  contexto: ContextoAutomaticoDocumento;
}> {
  const datos = borradorDocumentoSchema.parse(payloadRaw);
  const plantilla = obtenerPlantillaDocumental(datos.tipoCodigo);
  if (!plantilla) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${datos.tipoCodigo}` });
  }

  validarCamposObligatoriosPlantilla(plantilla, datos);

  const esBorrador = opciones?.esBorrador !== false;
  const numeroOficial = !esBorrador && opciones?.numeroOficial ? opciones.numeroOficial : null;

  const contexto = await obtenerContextoAutomaticoDocumento(
    db,
    actorId,
    datos.expedienteId ?? datos.cutReferencia ?? datos.referencia,
  );

  const areaCodigo = (datos.areaEmisoraCodigo || contexto.emisor.areaCodigo || 'GENERAL').toUpperCase();
  // A5/B3: Identidad emisora y actores estrictamente desde Organicore (nunca texto libre no verificable).
  let emisorAutoridad = contexto.emisor;
  if (datos.autoridadEmisoraId && datos.autoridadEmisoraId !== actorId) {
    const ctxAutoridad = await obtenerContextoAutomaticoDocumento(db, datos.autoridadEmisoraId, null);
    if (ctxAutoridad.emisor.nombre && ctxAutoridad.emisor.nombre !== 'Usuario Institucional SIGD') {
      emisorAutoridad = ctxAutoridad.emisor;
    }
  }
  let firmanteEfectivo = emisorAutoridad;
  if (datos.firmanteId && datos.firmanteId !== emisorAutoridad.idUsuario) {
    const ctxFirmante = await obtenerContextoAutomaticoDocumento(db, datos.firmanteId, null);
    if (ctxFirmante.emisor.nombre && ctxFirmante.emisor.nombre !== 'Usuario Institucional SIGD') {
      firmanteEfectivo = ctxFirmante.emisor;
    }
  }
  let revisorInfo: { nombre: string; cargo: string } | null = null;
  if (datos.revisorId) {
    const ctxRev = await obtenerContextoAutomaticoDocumento(db, datos.revisorId, null);
    if (ctxRev.emisor.nombre && ctxRev.emisor.nombre !== 'Usuario Institucional SIGD') {
      revisorInfo = { nombre: ctxRev.emisor.nombre, cargo: ctxRev.emisor.cargo };
    }
  }
  let aprobadorInfo: { nombre: string; cargo: string } | null = null;
  if (datos.aprobadorId) {
    const ctxApr = await obtenerContextoAutomaticoDocumento(db, datos.aprobadorId, null);
    if (ctxApr.emisor.nombre && ctxApr.emisor.nombre !== 'Usuario Institucional SIGD') {
      aprobadorInfo = { nombre: ctxApr.emisor.nombre, cargo: ctxApr.emisor.cargo };
    }
  }

  const emisorNombre = emisorAutoridad.nombre;
  const emisorCargo = emisorAutoridad.cargo;
  const formatearFechaPdf = (raw: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    return m ? `${m[3]}/${m[2]}/${m[1]}` : raw;
  };
  const fechaDoc = formatearFechaPdf(datos.fechaDocumento || contexto.fechaActual);
  const cutMostrar = datos.cutReferencia?.trim() || contexto.expediente?.cut || null;
  const destinatariosDepurados = deduplicarDestinatarios(datos.destinatariosMultiples);
  const camposEspecificos = sanitizarCamposEspecificos(datos.camposEspecificos);
  const anexos = sanitizarAnexos(datos.anexos);
  const cuerpoSanitizado = sanitizarHtmlDocumental(datos.cuerpo ?? '');
  const logoPngBytes = cargarLogoInstitucionalPng();
  const requiereFirmaDigital = plantilla.autoridad?.requiereFirmaDigital !== false;
  const esOperativoSinFirma = !requiereFirmaDigital;

  const esPruebaAcademica =
    typeof numeroOficial === 'string' &&
    (/PRUEBA T[EÉ]CNICA|NO RATIFICADA/i.test(numeroOficial) || /-(209[0-9]|2[1-9][0-9]{2})-/.test(numeroOficial));

  const esCertificadoEstudios = plantilla.codigo === 'CERTIFICADO_ESTUDIOS';
  const esCertificadoIdiomas = plantilla.codigo === 'CERTIFICADO_IDIOMAS';
  const esCertificadoAcademico = esCertificadoEstudios || esCertificadoIdiomas;

  const numeroLimpioMostrar = numeroOficial
    ? numeroOficial.replace(/\s*\[PRUEBA T[EÉ]CNICA[^\]]*\]/gi, '').trim()
    : null;

  const esAcademicoDemo = Boolean(
    opciones?.esModoDemoDnie ||
      esModoDemoMultiDnieHabilitado() ||
      esPruebaAcademica ||
      numeroLimpioMostrar?.includes('2099') ||
      numeroLimpioMostrar?.includes('DEMO'),
  );

  const membrete: MembreteInstitucional = {
    institucion: sanitizarPdfTexto(contexto.institucion.nombre).toUpperCase(),
    unidad: esCertificadoEstudios
      ? undefined
      : esCertificadoIdiomas
        ? 'CENTRO DE IDIOMAS'
        : sanitizarPdfTexto(
            `${emisorAutoridad.areaNombre || contexto.emisor.areaNombre} (${areaCodigo})${contexto.institucion.ruc ? ` - RUC ${contexto.institucion.ruc}` : ''}`,
          ),
    direccion: sanitizarPdfTexto(
      `${contexto.institucion.direccion}${contexto.institucion.ruc && esCertificadoAcademico ? ` · RUC ${contexto.institucion.ruc}` : ''}`,
    ),
    estiloEncabezado: 'CENTRADO_INSTITUCIONAL',
    subtituloAcademico: esAcademicoDemo
      ? 'Demostración académica — Sin validez institucional oficial'
      : undefined,
    tipoDocumento: sanitizarPdfTexto(
      esCertificadoEstudios
        ? 'CERTIFICADO DE ESTUDIOS SUPERIORES'
        : esCertificadoIdiomas
          ? 'CERTIFICADO DE IDIOMAS'
          : plantilla.seccionesPorDefecto.encabezadoPrincipal,
    ),
    numeroDocumento: sanitizarPdfTexto(
      numeroLimpioMostrar
        ? (esCertificadoAcademico ? `N.° ${numeroLimpioMostrar}` : numeroLimpioMostrar)
        : (esOperativoSinFirma
            ? 'Borrador pendiente de confirmación'
            : esCertificadoAcademico
              ? 'Borrador de verificación académica'
              : `BORRADOR SIN NUMERACION OFICIAL (${plantilla.nomenclaturaSerie})`),
    ),
    correlativo: sanitizarPdfTexto(
      numeroLimpioMostrar
        ? (cutMostrar ? `${numeroLimpioMostrar} · Expediente ${cutMostrar}` : numeroLimpioMostrar)
        : (esOperativoSinFirma
            ? 'Borrador interno'
            : `Borrador sin numeración oficial · ${plantilla.codigo}`),
    ),
    sigla: sanitizarPdfTexto(
      `${contexto.institucion.abreviatura} · ${
        esCertificadoEstudios
          ? 'Certificado de Estudios Superiores'
          : esCertificadoIdiomas
            ? 'Centro de Idiomas'
            : plantilla.seccionesPorDefecto.encabezadoPrincipal
      }${numeroLimpioMostrar ? ` · ${numeroLimpioMostrar}` : ''}`,
    ),
    esModoDemoDnie: esAcademicoDemo,
    etiquetaDemostracion: esAcademicoDemo
      ? 'Documento de demostración académica — Sin validez institucional oficial'
      : undefined,
    pieNota: sanitizarPdfTexto(
      esAcademicoDemo
        ? 'Documento de demostración académica — Sin validez institucional oficial'
        : esBorrador
          ? esOperativoSinFirma
            ? `${plantilla.seccionesPorDefecto.pieNota} | Borrador interno sin envío oficial.`
            : `${plantilla.seccionesPorDefecto.pieNota} | Borrador sin numeración oficial.`
          : plantilla.seccionesPorDefecto.pieNota,
    ),
    logoPngBytes,
    verificacionCvd: !esBorrador ? opciones?.verificacionCvd : undefined,
  };

  const destinatariosTexto = destinatariosDepurados.length > 0
    ? destinatariosDepurados.join(' ; ')
    : (datos.destinatario ?? '');
  const cargoDestinatarioLimpio =
    datos.cargoDestinatario && !/unidad vacante|sin titular asignado/i.test(datos.cargoDestinatario)
      ? datos.cargoDestinatario.trim()
      : '';

  const filasMetadatos: Array<[string, string]> = [
    [
      datos.tipoDestinatario === 'EXTERNO' ? 'A / DESTINATARIO EXTERNO:' : 'A / DESTINATARIO:',
      sanitizarPdfTexto(destinatariosTexto),
    ],
    ...(cargoDestinatarioLimpio ? [['CARGO / DEPENDENCIA:', sanitizarPdfTexto(cargoDestinatarioLimpio)] as [string, string]] : []),
    [
      esOperativoSinFirma ? 'DE / SOLICITANTE:' : 'DE / AUTORIDAD EMISORA:',
      sanitizarPdfTexto(`${emisorNombre} — ${emisorCargo} (${areaCodigo})`),
    ],
    ...(contexto.emisor.idUsuario !== emisorAutoridad.idUsuario
      ? [['ELABORADO POR:', sanitizarPdfTexto(`${contexto.emisor.nombre} (${contexto.emisor.cargo})`)] as [string, string]]
      : []),
    ...(revisorInfo ? [['REVISIÓN PREVIA:', sanitizarPdfTexto(`${revisorInfo.nombre} (${revisorInfo.cargo})`)] as [string, string]] : []),
    ...(aprobadorInfo ? [['APROBACIÓN PREVIA:', sanitizarPdfTexto(`${aprobadorInfo.nombre} (${aprobadorInfo.cargo})`)] as [string, string]] : []),
    ['ASUNTO:', sanitizarPdfTexto(datos.asunto ?? '')],
    ['FECHA:', sanitizarPdfTexto(fechaDoc)],
    ...(cutMostrar ? [['EXPEDIENTE (CUT):', sanitizarPdfTexto(cutMostrar)] as [string, string]] : []),
    ...(datos.referencia ? [['REFERENCIA:', sanitizarPdfTexto(datos.referencia)] as [string, string]] : []),
  ];

  // Agregar campos específicos de la plantilla en su propia ficha estructurada si existen
  const filasEspecificas: Array<[string, string]> = [];
  for (const campo of plantilla.campos) {
    if (CLAVES_BASE_DOCUMENTO.has(campo.clave)) continue;
    const val = camposEspecificos[campo.clave];
    if (val) {
      filasEspecificas.push([`${sanitizarPdfTexto(campo.etiqueta).toUpperCase()}:`, sanitizarPdfTexto(val)]);
    }
  }

  const compactarBloquesOperativos = (lista: BloqueResolucion[]): BloqueResolucion[] => {
    if (!esOperativoSinFirma) return lista;
    return lista.map((b) => {
      if (b.tipo === 'parrafo') {
        return {
          ...b,
          cuerpo: Math.min(b.cuerpo ?? 9.5, 9.5),
          espacioAntes: Math.min(b.espacioAntes ?? 1, 2),
          espacioDespues: Math.min(b.espacioDespues ?? 3, 4),
        };
      }
      if (b.tipo === 'lista') {
        return {
          ...b,
          cuerpo: Math.min(b.cuerpo ?? 9.2, 9.2),
          espacioAntes: 1,
          espacioDespues: 3,
        };
      }
      return b;
    });
  };

  const bloques: BloqueResolucion[] = [
    {
      tipo: 'tabla',
      columnas: ['DATO INSTITUCIONAL', 'DETALLE DEL DOCUMENTO'],
      filas: filasMetadatos.map(([k, v]) => [k, v]),
      anchosRelativos: [0.32, 0.68],
      cuerpo: esOperativoSinFirma ? 8.6 : 9.2,
      espacioAntes: esOperativoSinFirma ? 2 : 6,
      espacioDespues: esOperativoSinFirma
        ? (filasEspecificas.length > 0 ? 4 : 5)
        : (filasEspecificas.length > 0 ? 8 : 14),
    },
  ];

  if (destinatariosDepurados.length > 1) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 3,
      texto: `DISTRIBUCIÓN MÚLTIPLE (${destinatariosDepurados.length} DESTINATARIOS)`,
      alineacion: 'izquierda',
      espacioAntes: esOperativoSinFirma ? 3 : 4,
      espacioDespues: esOperativoSinFirma ? 2 : 4,
    });
    bloques.push({
      tipo: 'lista',
      marcador: 'numeros',
      items: destinatariosDepurados.map((d) => sanitizarPdfTexto(d)),
      cuerpo: esOperativoSinFirma ? 9.0 : 9.5,
      espacioAntes: 2,
      espacioDespues: esOperativoSinFirma ? 4 : 8,
    });
  }

  if (filasEspecificas.length > 0) {
    bloques.push({
      tipo: 'tabla',
      columnas: ['DATOS COMPLEMENTARIOS', 'DETALLE'],
      filas: filasEspecificas.map(([k, v]) => [k, v]),
      anchosRelativos: [0.34, 0.66],
      cuerpo: esOperativoSinFirma ? 8.6 : 9.2,
      espacioAntes: 2,
      espacioDespues: esOperativoSinFirma ? 4 : 10,
    });
  }

  bloques.push({ tipo: 'separador', grosor: 0.75, espacio: esOperativoSinFirma ? 3 : 6 });

  if (datos.antecedentes?.trim()) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 2,
      texto: sanitizarPdfTexto(plantilla.estructuraPdf?.tituloAntecedentes ?? 'I. ANTECEDENTES / VISTO'),
      alineacion: 'izquierda',
      ...(esOperativoSinFirma ? { espacioAntes: 4, espacioDespues: 2 } : {}),
    });
    bloques.push(...compactarBloquesOperativos(convertirContenidoABloquesPdf(sanitizarHtmlDocumental(datos.antecedentes))));
  }

  const itemsParaPdf = (opciones?.itemsSolicitud && opciones.itemsSolicitud.length > 0
    ? opciones.itemsSolicitud
    : datos.itemsSolicitud ?? []);
  const bloquesCuerpo = compactarBloquesOperativos(convertirContenidoABloquesPdf(cuerpoSanitizado));
  const tieneTextoCuerpo = bloquesCuerpo.length > 0 || Boolean((datos.cuerpo ?? '').trim());

  if (tieneTextoCuerpo || itemsParaPdf.length === 0) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 2,
      texto: sanitizarPdfTexto(plantilla.estructuraPdf?.tituloCuerpo ?? 'CONTENIDO'),
      alineacion: 'izquierda',
      ...(esOperativoSinFirma ? { espacioAntes: 4, espacioDespues: 2 } : {}),
    });
    if (bloquesCuerpo.length > 0) {
      bloques.push(...bloquesCuerpo);
    } else {
      bloques.push({
        tipo: 'parrafo',
        texto: sanitizarPdfTexto(datos.cuerpo ?? ''),
        alineacion: 'justificado',
        ...(esOperativoSinFirma ? { cuerpo: 9.5, espacioAntes: 1, espacioDespues: 3 } : {}),
      });
    }
  }

  if (itemsParaPdf.length > 0) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 2,
      texto: 'BIENES O MATERIALES SOLICITADOS',
      alineacion: 'izquierda',
      espacioAntes: esOperativoSinFirma ? 5 : 10,
      espacioDespues: esOperativoSinFirma ? 2 : 4,
    });
    bloques.push({
      tipo: 'tabla',
      columnas: ['N.°', 'DESCRIPCIÓN / CÓDIGO', 'UNIDAD', 'CANT.', 'JUSTIFICACIÓN'],
      filas: itemsParaPdf.map((it) => [
        String(it.numeroItem),
        sanitizarPdfTexto(it.codigoBien ? `${it.descripcion} [${it.codigoBien}]` : it.descripcion),
        sanitizarPdfTexto(it.unidadMedida),
        String(it.cantidadSolicitada),
        sanitizarPdfTexto(it.observaciones ? `${it.justificacion} (${it.observaciones})` : it.justificacion),
      ]),
      anchosRelativos: [0.06, 0.34, 0.13, 0.09, 0.38],
      cuerpo: esOperativoSinFirma ? 8.4 : 8.8,
      espacioAntes: 1,
      espacioDespues: esOperativoSinFirma ? 4 : 8,
    });
  }

  if (datos.conclusiones?.trim()) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 2,
      texto: sanitizarPdfTexto(plantilla.estructuraPdf?.tituloConclusiones ?? 'CONCLUSIONES / DISPOSICIÓN'),
      alineacion: 'izquierda',
      ...(esOperativoSinFirma ? { espacioAntes: 5, espacioDespues: 2 } : {}),
    });
    bloques.push(...compactarBloquesOperativos(convertirContenidoABloquesPdf(sanitizarHtmlDocumental(datos.conclusiones))));
  }

  if (plantilla.codigo === 'REQUERIMIENTO_MATERIALES') {
    bloques.push({
      tipo: 'parrafo',
      texto: sanitizarPdfTexto(
        'Nota: La conformidad de recepción física de los bienes se registrará por separado al momento de la entrega.',
      ),
      alineacion: 'izquierda',
      cuerpo: 8.4,
      espacioAntes: 3,
      espacioDespues: 4,
    });
  }

  const adjuntosManifiesto = opciones?.adjuntosManifiesto ?? [];
  if (adjuntosManifiesto.length > 0) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 3,
      texto: `ANEXOS DIGITALES VINCULADOS (${adjuntosManifiesto.length})`,
      alineacion: 'izquierda',
      espacioAntes: esOperativoSinFirma ? 4 : 8,
      espacioDespues: esOperativoSinFirma ? 2 : 4,
    });
    bloques.push({
      tipo: 'tabla',
      columnas: ['N.°', 'ARCHIVO ADJUNTO', 'TAMAÑO', 'CÓDIGO DE INTEGRIDAD'],
      filas: adjuntosManifiesto.map((adj, idx) => [
        String(idx + 1),
        sanitizarPdfTexto(adj.nombreOriginal),
        adj.tamanoBytes >= 1024 * 1024
          ? `${(adj.tamanoBytes / (1024 * 1024)).toFixed(2)} MB`
          : `${Math.max(1, Math.round(adj.tamanoBytes / 1024))} KB`,
        adj.sha256.slice(0, 16).toUpperCase(),
      ]),
      anchosRelativos: [0.07, 0.52, 0.15, 0.26],
      cuerpo: esOperativoSinFirma ? 8.2 : 8.5,
      espacioAntes: 1,
      espacioDespues: esOperativoSinFirma ? 4 : 8,
    });
  }

  if (anexos.length > 0) {
    bloques.push({
      tipo: 'encabezado',
      nivel: 3,
      texto: 'ANEXOS REFERENCIADOS',
      alineacion: 'izquierda',
      espacioAntes: esOperativoSinFirma ? 4 : 10,
      espacioDespues: esOperativoSinFirma ? 2 : 4,
    });
    bloques.push({
      tipo: 'lista',
      marcador: 'vinetas',
      items: anexos.map((a) => sanitizarPdfTexto(a)),
      cuerpo: esOperativoSinFirma ? 9.0 : 9.5,
      espacioAntes: 1,
      espacioDespues: esOperativoSinFirma ? 4 : 8,
    });
  }

  const cantidadFirmantesPrevistos = Math.max(1, Math.floor(opciones?.cantidadFirmantes ?? 1));
  let firmantesEtiquetasLayout: EtiquetaFirmanteDigitalLayout[] | undefined;

  if (esCertificadoEstudios) {
    // Estructura específica de Certificado de Estudios Superiores (SUZ26-035):
    // sin campos de memorándum (A/De/Asunto/Referencia), con ficha del estudiante,
    // contenido académico estructurado y firmas horizontales Coordinador (Izq.) + Director General (Der.).
    const programaMostrar = sanitizarPdfTexto(
      camposEspecificos.programaEstudios ||
        cargoDestinatarioLimpio ||
        'Programa de Estudios',
    );
    const dniMostrar = camposEspecificos.dniEstudiante || camposEspecificos.dni || '';
    const codigoMatMostrar = camposEspecificos.codigoEstudiante || camposEspecificos.codigoMatricula || '';
    const planMostrar = camposEspecificos.planEstudios || '';
    const periodoMostrar = camposEspecificos.periodoAcademico || camposEspecificos.periodoEstudios || '';

    const filasEstudianteCert: string[][] = [
      ['Apellidos y nombres:', sanitizarPdfTexto(destinatariosTexto).toUpperCase()],
      ...(dniMostrar ? [['Documento de identidad (DNI):', sanitizarPdfTexto(dniMostrar)]] : []),
      ...(codigoMatMostrar ? [['Código de estudiante:', sanitizarPdfTexto(codigoMatMostrar)]] : []),
      ['Programa de estudios:', programaMostrar],
      ...(planMostrar ? [['Plan de estudios:', sanitizarPdfTexto(planMostrar)]] : []),
      ...(periodoMostrar ? [['Periodo académico:', sanitizarPdfTexto(periodoMostrar)]] : []),
      ['Lugar y fecha de emisión:', `Pucallpa, ${sanitizarPdfTexto(fechaDoc)}`],
      ...(cutMostrar || datos.referencia
        ? [['Expediente / Referencia:', sanitizarPdfTexto(cutMostrar ? `${cutMostrar}${datos.referencia ? ` · ${datos.referencia}` : ''}` : (datos.referencia ?? ''))]]
        : []),
    ];

    bloques.length = 0;
    bloques.push({
      tipo: 'tabla',
      columnas: ['DATOS DEL ESTUDIANTE Y PROGRAMA', 'INFORMACIÓN ACREDITADA'],
      filas: filasEstudianteCert,
      anchosRelativos: [0.34, 0.66],
      cuerpo: 8.8,
      espacioAntes: 2,
      espacioDespues: 8,
    });

    if (datos.cuerpo?.trim()) {
      bloques.push(...convertirContenidoABloquesPdf(cuerpoSanitizado));
    }

    if (datos.antecedentes?.trim()) {
      bloques.push({
        tipo: 'encabezado',
        nivel: 3,
        texto: 'I. VERIFICACIÓN ACADÉMICA Y ANTECEDENTES',
        alineacion: 'izquierda',
        espacioAntes: 4,
        espacioDespues: 3,
      });
      bloques.push(...convertirContenidoABloquesPdf(sanitizarHtmlDocumental(datos.antecedentes)));
    }

    // Si se adjuntó relación estructurada de semestres/unidades didácticas (sin inventar datos), renderizar tabla académica
    if (camposEspecificos.semestresJson) {
      try {
        const semestresParsed = JSON.parse(camposEspecificos.semestresJson) as Array<{
          semestre?: string | number;
          periodo?: string;
          asignaturas?: Array<{
            codigo?: string;
            nombre?: string;
            creditos?: number;
            horas?: number;
            nota?: number;
            estado?: string;
          }>;
        }>;
        if (Array.isArray(semestresParsed) && semestresParsed.length > 0) {
          const filasUd: string[][] = [];
          for (const sem of semestresParsed) {
            for (const asig of sem.asignaturas ?? []) {
              filasUd.push([
                sanitizarPdfTexto(`Sem. ${sem.semestre ?? ''}`),
                sanitizarPdfTexto(String(asig.codigo ?? '')),
                sanitizarPdfTexto(String(asig.nombre ?? '')),
                String(asig.creditos ?? ''),
                String(asig.horas ?? ''),
                String(asig.nota ?? ''),
                sanitizarPdfTexto(String(sem.periodo ?? '')),
                sanitizarPdfTexto(String(asig.estado ?? 'Aprobado')),
              ]);
            }
          }
          if (filasUd.length > 0) {
            bloques.push({
              tipo: 'encabezado',
              nivel: 3,
              texto: 'II. RELACIÓN DE UNIDADES DIDÁCTICAS APROBADAS (SEIS SEMESTRES)',
              alineacion: 'izquierda',
              espacioAntes: 4,
              espacioDespues: 3,
            });
            bloques.push({
              tipo: 'tabla',
              columnas: ['Sem.', 'Código', 'Unidad Didáctica', 'Créd.', 'Horas', 'Nota', 'Periodo', 'Condición'],
              filas: filasUd,
              anchosRelativos: [0.08, 0.11, 0.37, 0.07, 0.08, 0.07, 0.10, 0.12],
              cuerpo: 7.8,
              espacioAntes: 2,
              espacioDespues: 8,
            });
          }
        }
      } catch {
        // Ignorar JSON no estructurado y conservar texto verificado
      }
    }

    if (datos.conclusiones?.trim()) {
      bloques.push({
        tipo: 'encabezado',
        nivel: 3,
        texto: 'CONSOLIDADO ACADÉMICO',
        alineacion: 'izquierda',
        espacioAntes: 4,
        espacioDespues: 3,
      });
      bloques.push(...convertirContenidoABloquesPdf(sanitizarHtmlDocumental(datos.conclusiones)));
    }

    bloques.push({
      tipo: 'parrafo',
      texto: `Pucallpa, ${sanitizarPdfTexto(fechaDoc)}.`,
      alineacion: 'derecha',
      cuerpo: 9.2,
      espacioAntes: 6,
      espacioDespues: 4,
    });

    const programaCorto = programaMostrar.replace(/\s*[-—].*$/, '').trim() || 'Programa de Estudios';
    firmantesEtiquetasLayout = [
      {
        orden: 1,
        cargo: 'Coordinador(a) del Programa de Estudios',
        subtitulo: programaCorto,
        motivo: 'Conformidad académica',
      },
      {
        orden: 2,
        cargo: 'Director(a) General',
        subtitulo: 'IESTP Público "Suiza"',
        motivo: 'Aprobación del certificado académico',
      },
    ];
  } else if (esCertificadoIdiomas) {
    // Estructura específica de Certificado de Idiomas (Centro de Idiomas — mantiene firmantes SEC + DG)
    const filasIdioma: string[][] = [
      ['Estudiante titular:', sanitizarPdfTexto(destinatariosTexto).toUpperCase()],
      ...(cargoDestinatarioLimpio ? [['Idioma y nivel acreditado:', sanitizarPdfTexto(cargoDestinatarioLimpio)]] : []),
      ['Lugar y fecha de emisión:', `Pucallpa, ${sanitizarPdfTexto(fechaDoc)}`],
      ...(cutMostrar || datos.referencia
        ? [['Expediente / Referencia:', sanitizarPdfTexto(cutMostrar ? `${cutMostrar}${datos.referencia ? ` · ${datos.referencia}` : ''}` : (datos.referencia ?? ''))]]
        : []),
    ];
    bloques.length = 0;
    bloques.push({
      tipo: 'tabla',
      columnas: ['DATOS DEL ESTUDIANTE', 'ACREDITACIÓN DE IDIOMA'],
      filas: filasIdioma,
      anchosRelativos: [0.34, 0.66],
      cuerpo: 8.8,
      espacioAntes: 2,
      espacioDespues: 8,
    });
    if (datos.cuerpo?.trim()) {
      bloques.push(...convertirContenidoABloquesPdf(cuerpoSanitizado));
    }
    if (datos.antecedentes?.trim()) {
      bloques.push({
        tipo: 'encabezado',
        nivel: 3,
        texto: 'VERIFICACIÓN ACADÉMICA — CENTRO DE IDIOMAS',
        alineacion: 'izquierda',
        espacioAntes: 4,
        espacioDespues: 3,
      });
      bloques.push(...convertirContenidoABloquesPdf(sanitizarHtmlDocumental(datos.antecedentes)));
    }
    if (datos.conclusiones?.trim()) {
      bloques.push({
        tipo: 'encabezado',
        nivel: 3,
        texto: 'NIVEL ALCANZADO, HORAS Y PROMEDIO',
        alineacion: 'izquierda',
        espacioAntes: 4,
        espacioDespues: 3,
      });
      bloques.push(...convertirContenidoABloquesPdf(sanitizarHtmlDocumental(datos.conclusiones)));
    }
    bloques.push({
      tipo: 'parrafo',
      texto: `Pucallpa, ${sanitizarPdfTexto(fechaDoc)}.`,
      alineacion: 'derecha',
      cuerpo: 9.2,
      espacioAntes: 6,
      espacioDespues: 4,
    });
    firmantesEtiquetasLayout = [
      {
        orden: 1,
        cargo: 'Secretario(a) Académico(a)',
        subtitulo: 'Centro de Idiomas — Secretaría Académica',
        motivo: 'Conformidad académica de idiomas',
      },
      {
        orden: 2,
        cargo: 'Director(a) General',
        subtitulo: 'IESTP Público "Suiza"',
        motivo: 'Aprobación del certificado de idiomas',
      },
    ];
  } else if (esBorrador || !requiereFirmaDigital) {
    const etiquetaFirma = esBorrador
      ? (esOperativoSinFirma
          ? `Solicitante (borrador) — ${firmanteEfectivo.cargo}`
          : `BORRADOR — ${firmanteEfectivo.cargo}`)
      : firmanteEfectivo.cargo;
    const subetiquetaFirma = esBorrador
      ? (requiereFirmaDigital
          ? 'PENDIENTE DE EMISIÓN Y FIRMA DIGITAL COMPETENTE (SIN VALIDEZ OFICIAL)'
          : 'Documento en borrador pendiente de confirmación')
      : opciones?.confirmacionOperativaAutenticada
        ? 'Confirmado mediante cuenta institucional autenticada (no constituye firma digital)'
        : 'Registrado institucionalmente en SIGD';

    bloques.push({
      tipo: 'firma',
      cargo: sanitizarPdfTexto(etiquetaFirma),
      nombre: sanitizarPdfTexto(firmanteEfectivo.nombre),
      documento: sanitizarPdfTexto(subetiquetaFirma),
      espacioAntes: esOperativoSinFirma ? 8 : 20,
      alineacion: 'centro',
    });

    if (plantilla.estructuraPdf?.etiquetaFirmasAdicionales) {
      bloques.push({
        tipo: 'parrafo',
        texto: sanitizarPdfTexto(
          `${plantilla.estructuraPdf.etiquetaFirmasAdicionales}: ___________________________________________`,
        ),
        alineacion: 'centro',
        cuerpo: 9.5,
        espacioAntes: esOperativoSinFirma ? 10 : 16,
        espacioDespues: 4,
      });
    }
  } else {
    // Documento preparado para firma digital con DNIe: evita duplicar nombre, cargo, línea y sello;
    // la reserva real de espacio para firmas PAdES, QR/CVD y pie se coordina matemáticamente en A4GeneratorService.
    bloques.push({
      tipo: 'parrafo',
      texto: 'Atentamente,',
      alineacion: 'izquierda',
      cuerpo: 10.2,
      espacioAntes: 20,
      espacioDespues: 10,
    });
  }

  const basePdf = await a4GeneratorService.generar(
    {
      subtitulo: esCertificadoAcademico
        ? undefined
        : sanitizarPdfTexto(
            esBorrador
              ? (esOperativoSinFirma
                  ? `${plantilla.seccionesPorDefecto.subtitulo} (Borrador)`
                  : `${plantilla.seccionesPorDefecto.subtitulo} — Borrador`)
              : plantilla.seccionesPorDefecto.subtitulo,
          ),
      bloques,
    },
    {
      membrete,
      margenesMm: datos.margenesMm ?? (esCertificadoAcademico ? { superior: 18, inferior: 18, izquierdo: 18, derecho: 18 } : undefined),
      reservaFirmaDigital: requiereFirmaDigital
        ? {
            cantidadFirmantes: esBorrador && !firmantesEtiquetasLayout ? 0 : Math.max(cantidadFirmantesPrevistos, firmantesEtiquetasLayout?.length ?? 1),
            incluirBloqueQrCvd: true,
            firmantesEtiquetas: firmantesEtiquetasLayout,
            mostrarGuiaEspacioFirma: Boolean(esBorrador && firmantesEtiquetasLayout),
          }
        : undefined,
    },
  );

  if (!esBorrador || esCertificadoAcademico) {
    return {
      bytes: Buffer.from(basePdf.bytes),
      paginas: basePdf.paginas,
      sha256: basePdf.sha256,
      plantilla,
      contexto,
    };
  }

  // Sellar inequívocamente cada hoja con marca visual de BORRADOR SIN VALIDEZ OFICIAL
  const pdfDoc = await PDFDocument.load(basePdf.bytes);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const rojoMarca = rgb(0.76, 0.14, 0.14);

  for (const page of pdfDoc.getPages()) {
    const { width, height } = page.getSize();
    page.drawRectangle({
      x: 70,
      y: height - 30,
      width: width - 140,
      height: 18,
      color: rgb(0.99, 0.92, 0.92),
      borderColor: rojoMarca,
      borderWidth: 1,
    });
    const textoBanner = 'BORRADOR SIN VALIDEZ OFICIAL';
    const wBanner = fontBold.widthOfTextAtSize(textoBanner, 10);
    page.drawText(textoBanner, {
      x: (width - wBanner) / 2,
      y: height - 24.5,
      size: 10,
      font: fontBold,
      color: rojoMarca,
    });

    page.drawText('BORRADOR SIN VALIDEZ OFICIAL', {
      x: 115,
      y: 260,
      size: 28,
      font: fontBold,
      color: rojoMarca,
      opacity: 0.16,
      rotate: degrees(34),
    });
  }

  // C2.4: useObjectStreams: false garantiza tabla xref clásica ISO 32000-1 compatible con firma incremental PAdES
  const finalBytes = Buffer.from(await pdfDoc.save({ useObjectStreams: false }));
  return {
    bytes: finalBytes,
    paginas: pdfDoc.getPageCount(),
    sha256: createHash('sha256').update(finalBytes).digest('hex'),
    plantilla,
    contexto,
  };
}

function mapearFilaDocumento(
  row: Record<string, unknown>,
  metaOverride?: MetadatosEstructuraBorrador,
): DocumentoElaboradoDTO {
  const tipoCodigo = String(row.tipo_codigo ?? '');
  const plantilla = obtenerPlantillaDocumental(tipoCodigo);
  const estado = String(row.estado ?? 'BORRADOR');
  const meta = metaOverride ?? parsearMetadatosEstructura(row.estructura_json);
  const destinatariosMultiples = Array.isArray(row.destinatarios_multiples)
    ? row.destinatarios_multiples.map(String)
    : [];
  const tipoDestinatario =
    meta.tipoDestinatario ??
    (destinatariosMultiples.length > 1 || plantilla?.permiteDestinatariosMultiples ? 'MULTIPLE' : 'INTERNO');

  return {
    documentoId: String(row.documento_id),
    fuente: 'sigd_doc.documento_institucional',
    soloLecturaEditor: false,
    tipoCodigo,
    tipoNombre: plantilla?.nombre ?? tipoCodigo,
    estado,
    oficial: estado === 'FIRMADO',
    esBorrador: estado === 'BORRADOR',
    areaEmisoraCodigo: String(row.area_emisora_codigo ?? 'GENERAL'),
    autoridadEmisoraId: row.autoridad_emisora_id ? String(row.autoridad_emisora_id) : null,
    revisorId: row.revisado_por ? String(row.revisado_por) : null,
    aprobadorId: row.aprobado_por ? String(row.aprobado_por) : null,
    firmanteId: meta.firmanteId ?? (row.firmado_por ? String(row.firmado_por) : null),
    emisorNombre: String(row.emisor_nombre ?? ''),
    emisorCargo: row.emisor_cargo ? String(row.emisor_cargo) : null,
    tipoDestinatario,
    destinatarioAreaCodigo: meta.destinatarioAreaCodigo ?? null,
    destinatario: String(row.destinatario ?? ''),
    cargoDestinatario: row.cargo_destinatario ? String(row.cargo_destinatario) : null,
    destinatariosMultiples,
    asunto: String(row.asunto ?? ''),
    referencia: row.referencia ? String(row.referencia) : null,
    cutReferencia: row.cut_referencia ? String(row.cut_referencia) : null,
    expedienteId: row.expediente_id ? String(row.expediente_id) : null,
    cuerpo: String(row.cuerpo ?? ''),
    antecedentes: row.antecedentes ? String(row.antecedentes) : null,
    conclusiones: row.conclusiones ? String(row.conclusiones) : null,
    camposEspecificos: meta.camposEspecificos ?? {},
    anexos: Array.isArray(meta.anexos) ? meta.anexos : [],
    margenesMm: meta.margenesMm ?? null,
    numeroOficial: row.numero_oficial ? String(row.numero_oficial) : null,
    numeroCorrelativo: row.numero_correlativo != null ? Number(row.numero_correlativo) : null,
    fechaDocumento:
      row.fecha_documento instanceof Date
        ? row.fecha_documento.toISOString().slice(0, 10)
        : String(row.fecha_documento ?? '').slice(0, 10),
    ultimoFalloFirma: row.ultimo_fallo_firma ? String(row.ultimo_fallo_firma) : null,
    version: Number(row.version ?? 1),
    actualizadoEn: String(row.actualizado_en ?? ''),
    continuidadOrigen: meta.continuidadOrigen ?? null,
  };
}

export async function listarDocumentosElaborados(
  pool: Pool,
  actorId: string,
  accesoGlobal: boolean,
  opciones?: {
    areaCodigo?: string | null;
    esDirector?: boolean;
    soloSinteticosDemo?: boolean;
  },
): Promise<{
  esquemaM42Disponible: boolean;
  plantillas: PlantillaDocumentalDefinicion[];
  documentos: DocumentoElaboradoDTO[];
}> {
  const plantillas = listarPlantillasDocumentales();
  const esquema = await detectarEsquemaM42(pool);
  const documentos: DocumentoElaboradoDTO[] = [];
  const soloSinteticosDemo = Boolean(opciones?.soloSinteticosDemo);
  const areaActor = opciones?.areaCodigo ? opciones.areaCodigo.trim().toUpperCase() : null;
  // Solo Dirección General (o acceso global explícito sin restricción de área ni cuenta temporal DEMO) ve otras áreas
  const accesoGlobalEfectivo = !soloSinteticosDemo && Boolean(opciones?.esDirector || (accesoGlobal && !areaActor));

  const excluirLimpiezaAcademica = process.env.SIGD_ENTORNO_OFICIAL !== 'true';
  const filtroExclusionLimpiezaSql = excluirLimpiezaAcademica
    ? `AND NOT EXISTS (
         SELECT 1 FROM sigd_doc.documento_institucional_evento ev_excl
          WHERE ev_excl.documento_id = d.documento_id
            AND ev_excl.tipo_evento = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA'
       )`
    : '';

  if (esquema.disponible) {
    const res = await ejecutarConsultaSqlSegura(
      'listarDocumentosElaborados.documentoInstitucional',
      pool.query<Record<string, unknown>>(
        `SELECT d.*,
                ev_est.detalle AS estructura_json,
                ev_prep.detalle AS preparacion_json
           FROM sigd_doc.documento_institucional d
           LEFT JOIN LATERAL (
             SELECT e.detalle
               FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id
                AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
              ORDER BY e.creado_en DESC
              LIMIT 1
           ) ev_est ON TRUE
           LEFT JOIN LATERAL (
             SELECT e.detalle
               FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id
                AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
              ORDER BY e.creado_en DESC
              LIMIT 1
           ) ev_prep ON TRUE
          WHERE (
            CASE
              WHEN $4::boolean THEN (
                (d.creado_por = $2::uuid OR COALESCE(ev_prep.detalle, '') LIKE '%' || ($2::uuid)::text || '%')
                AND (
                  d.numero_oficial IS NULL
                  OR d.numero_oficial ~ '-(209[0-9]|2[1-9][0-9]{2})-'
                  OR COALESCE(ev_prep.detalle, '') LIKE '%"esPruebaSintetica":true%'
                )
              )
              ELSE (
                $1::boolean
                OR d.creado_por = $2::uuid
                OR ($3::text IS NOT NULL AND UPPER(d.area_emisora_codigo) = $3::text)
              )
            END
          )
          ${filtroExclusionLimpiezaSql}
          ORDER BY d.actualizado_en DESC
          LIMIT 100`,
        [accesoGlobalEfectivo, actorId, areaActor, soloSinteticosDemo],
      ),
    );
    documentos.push(...res.rows.map((row) => mapearFilaDocumento(row)));
  }

  // Las cuentas temporales de firma DEMO no acceden a resoluciones operativas legacy
  const resTablaResolucion = soloSinteticosDemo
    ? { rows: [{ tabla_resolucion: null }] }
    : await ejecutarConsultaSqlSegura(
        'listarDocumentosElaborados.verificarTablaResolucion',
        pool.query<{ tabla_resolucion: string | null }>(
          `SELECT to_regclass('sigd_doc.resolucion')::text AS tabla_resolucion`,
        ),
      );
  const tieneResolucion = Boolean(resTablaResolucion.rows[0]?.tabla_resolucion);

  const resRes = tieneResolucion
    ? await ejecutarConsultaSqlSegura(
        'listarDocumentosElaborados.resolucion',
        pool.query<{
          resolucion_id: string;
          numero_resolucion: string | null;
          numero_borrador: string | null;
          tipo_resolucion: string;
          expediente_id: string | null;
          cut: string | null;
          estado: string;
          asunto: string | null;
          fecha_proyeccion: string | null;
          actualizado_en: string;
        }>(
          `SELECT r.resolucion_id::text,
                  r.numero_resolucion,
                  r.numero_borrador,
                  r.tipo_resolucion,
                  r.expediente_id::text,
                  e.codigo_expediente AS cut,
                  r.estado,
                  r.asunto,
                  r.fecha_proyeccion::text,
                  COALESCE(r.firmado_en, r.creado_en)::text AS actualizado_en
             FROM sigd_doc.resolucion r
             LEFT JOIN sigd_tra.expediente e ON e.expediente_id = r.expediente_id
            WHERE ($1::boolean OR r.proyectado_por = $2::uuid OR r.firmado_por = $2::uuid)
              AND NOT EXISTS (
                SELECT 1
                  FROM sigd_tra.asiento_registro ar_clean
                 WHERE ar_clean.expediente_id = r.expediente_id
                   AND ar_clean.anulado = TRUE
                   AND ar_clean.motivo_anulacion = 'TEST_CLEANUP'
              )
            ORDER BY COALESCE(r.firmado_en, r.creado_en) DESC
            LIMIT 30`,
          [accesoGlobalEfectivo, actorId],
        ),
      )
    : { rows: [] };

  for (const r of resRes.rows) {
    const fechaDoc = (r.fecha_proyeccion ?? r.actualizado_en).slice(0, 10);
    documentos.push({
      documentoId: r.resolucion_id,
      fuente: 'sigd_doc.resolucion',
      soloLecturaEditor: true,
      tipoCodigo: 'RESOLUCION_DIRECTORAL',
      tipoNombre: `Resolución directoral (${r.tipo_resolucion})`,
      estado: r.estado,
      oficial: r.estado === 'FIRMADA' || r.estado === 'NOTIFICADA',
      esBorrador: r.estado === 'BORRADOR_PENDIENTE_FIRMA',
      areaEmisoraCodigo: 'DG',
      autoridadEmisoraId: null,
      revisorId: null,
      aprobadorId: null,
      firmanteId: null,
      emisorNombre: 'Dirección General',
      emisorCargo: 'Director General',
      tipoDestinatario: 'INTERNO',
      destinatarioAreaCodigo: null,
      destinatario: 'Dependencias e interesado',
      cargoDestinatario: null,
      destinatariosMultiples: [],
      asunto: (r.asunto ?? 'Proyecto de Resolución Directoral').slice(0, 180),
      referencia: r.cut ?? r.numero_borrador,
      cutReferencia: r.cut,
      expedienteId: r.expediente_id,
      cuerpo: r.asunto ?? '',
      antecedentes: null,
      conclusiones: null,
      camposEspecificos: {},
      anexos: [],
      margenesMm: null,
      numeroOficial: r.numero_resolucion,
      numeroCorrelativo: null,
      fechaDocumento: fechaDoc,
      ultimoFalloFirma: null,
      version: 1,
      actualizadoEn: r.actualizado_en,
    });
  }

  return {
    esquemaM42Disponible: esquema.disponible,
    plantillas,
    documentos,
  };
}

export interface ActorEdicionDocumento {
  accesoGlobal?: boolean;
  institucionId?: string | null;
  areaCodigo?: string | null;
  soloSinteticosDemo?: boolean;
}

export async function crearBorradorDocumento(
  pool: Pool,
  payloadRaw: unknown,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  const datos = borradorDocumentoSchema.parse(payloadRaw);
  const plantilla = obtenerPlantillaDocumental(datos.tipoCodigo);
  if (!plantilla) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${datos.tipoCodigo}` });
  }
  validarCamposObligatoriosPlantilla(plantilla, datos);

  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const contexto = await obtenerContextoAutomaticoDocumento(
    pool,
    actorId,
    datos.expedienteId ?? datos.cutReferencia ?? datos.referencia,
  );
  if (!contexto.institucion.id) {
    throw new AppError({ status: 500, code: 'INSTITUCION_NO_CONFIGURADA', message: 'No se encontró institución activa.' });
  }
  if (actorCtx?.institucionId && contexto.institucion.id !== actorCtx.institucionId) {
    throw new ForbiddenError({ detail: 'No está autorizado a crear documentos institucionales en otra entidad.' });
  }
  const areaActorEsperada = (actorCtx?.areaCodigo || contexto.emisor.areaCodigo || 'GENERAL').toUpperCase();
  if (!actorCtx?.accesoGlobal && datos.areaEmisoraCodigo) {
    const areaSolicitada = datos.areaEmisoraCodigo.trim().toUpperCase();
    if (areaActorEsperada !== 'GENERAL' && areaSolicitada !== areaActorEsperada) {
      throw new ForbiddenError({
        detail: `No está autorizado a emitir documentos con área emisora ${areaSolicitada} fuera de su unidad asignada (${areaActorEsperada}).`,
      });
    }
  }
  const expedienteObjetivoId = datos.expedienteId ?? contexto.expediente?.expedienteId ?? null;
  if (expedienteObjetivoId) {
    await exigirNoAutoActuacionSobreExpedientePropio(
      pool,
      actorId,
      expedienteObjetivoId,
      'elaborar un documento institucional vinculado a',
    );
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const destinatariosDepurados = deduplicarDestinatarios(datos.destinatariosMultiples);
    const destinatarioFinal =
      datos.destinatario?.trim()
      || destinatariosDepurados[0]
      || 'Por definir';
    const cuerpoSanitizado = sanitizarHtmlDocumental(datos.cuerpo ?? '');
    const camposEspecificos = sanitizarCamposEspecificos(datos.camposEspecificos);
    const anexos = sanitizarAnexos(datos.anexos);

    // A5/B3: Incluso con accesoGlobal no se permite suplantación por texto libre.
    // Si se elabora por encargo (autoridadEmisoraId distinta al redactor), se verifica identidad real en Organicore.
    let emisorEfectivo = contexto.emisor;
    let autoridadEmisoraId = actorId;
    if (datos.autoridadEmisoraId && datos.autoridadEmisoraId !== actorId) {
      const ctxAutoridad = await obtenerContextoAutomaticoDocumento(client, datos.autoridadEmisoraId, null);
      if (!ctxAutoridad.emisor.nombre || ctxAutoridad.emisor.nombre === 'Usuario Institucional SIGD') {
        throw new NotFoundError({ message: 'La autoridad emisora indicada no corresponde a una identidad institucional verificable.' });
      }
      emisorEfectivo = ctxAutoridad.emisor;
      autoridadEmisoraId = datos.autoridadEmisoraId;
    }

    const verificarActorOrganicoreOpcional = async (
      idUsuario: string | null | undefined,
      etiqueta: string,
    ): Promise<string | null> => {
      if (!idUsuario) return null;
      const ctxActor = await obtenerContextoAutomaticoDocumento(client, idUsuario, null);
      if (!ctxActor.emisor.nombre || ctxActor.emisor.nombre === 'Usuario Institucional SIGD') {
        throw new NotFoundError({ message: `El actor seleccionado como ${etiqueta} no corresponde a una cuenta operativa vigente en Organicore.` });
      }
      return idUsuario;
    };

    const revisorIdVerificado = await verificarActorOrganicoreOpcional(datos.revisorId, 'revisor');
    const aprobadorIdVerificado = await verificarActorOrganicoreOpcional(datos.aprobadorId, 'aprobador');
    const firmanteIdVerificado = await verificarActorOrganicoreOpcional(datos.firmanteId, 'firmante');

    // Regla estricta: un borrador NUNCA consume ni recibe correlativo oficial (NULL garantizado).
    const ins = await client.query<Record<string, unknown>>(
      `INSERT INTO sigd_doc.documento_institucional (
         institucion_id, tipo_codigo, expediente_id, cut_referencia, creado_por,
         autoridad_emisora_id, revisado_por, aprobado_por,
         area_emisora_codigo, emisor_nombre, emisor_cargo,
         destinatario, cargo_destinatario, destinatarios_multiples,
         asunto, referencia, cuerpo, antecedentes, conclusiones,
         estado, numero_correlativo, numero_oficial, fecha_documento
       )
       VALUES (
         $1::uuid, $2, $3::uuid, $4, $5::uuid,
         $18::uuid, $19::uuid, $20::uuid,
         $6, $7, $8,
         $9, $10, $11::jsonb,
         $12, $13, $14, $15, $16,
         'BORRADOR', NULL, NULL, COALESCE($17::date, CURRENT_DATE)
       )
       RETURNING *`,
      [
        contexto.institucion.id,
        plantilla.codigo,
        datos.expedienteId ?? contexto.expediente?.expedienteId ?? null,
        datos.cutReferencia ?? contexto.expediente?.cut ?? null,
        actorId,
        (datos.areaEmisoraCodigo || emisorEfectivo.areaCodigo).toUpperCase(),
        emisorEfectivo.nombre,
        emisorEfectivo.cargo,
        destinatarioFinal,
        datos.cargoDestinatario ?? null,
        JSON.stringify(destinatariosDepurados),
        datos.asunto ?? '',
        datos.referencia ?? null,
        cuerpoSanitizado,
        datos.antecedentes ? sanitizarHtmlDocumental(datos.antecedentes) : null,
        datos.conclusiones ? sanitizarHtmlDocumental(datos.conclusiones) : null,
        datos.fechaDocumento ?? null,
        autoridadEmisoraId,
        revisorIdVerificado,
        aprobadorIdVerificado,
      ],
    );

    // Obtener versión vigente de la plantilla persistida (B7: cada documento conserva su versión exacta)
    let plantillaVersionVigente = datos.plantillaVersion ?? 1;
    try {
      const pVerRes = await client.query<{ campos_schema: unknown }>(
        `SELECT campos_schema FROM sigd_doc.plantilla_documento WHERE UPPER(codigo) = UPPER($1) LIMIT 1`,
        [plantilla.codigo],
      );
      const rawSchema = pVerRes.rows[0]?.campos_schema;
      if (rawSchema && typeof rawSchema === 'object' && !Array.isArray(rawSchema) && typeof (rawSchema as { versionVigente?: unknown }).versionVigente === 'number') {
        plantillaVersionVigente = (rawSchema as { versionVigente: number }).versionVigente;
      }
    } catch {
      // fallback seguro v1 en mocks unitarios
    }

    const metadatosEstructura: MetadatosEstructuraBorrador = {
      camposEspecificos,
      anexos,
      ...(datos.margenesMm ? { margenesMm: datos.margenesMm } : {}),
      tipoDestinatario:
        datos.tipoDestinatario ??
        (destinatariosDepurados.length > 1 || plantilla.permiteDestinatariosMultiples ? 'MULTIPLE' : 'INTERNO'),
      destinatarioAreaCodigo: datos.destinatarioAreaCodigo ?? null,
      ...(datos.destinatariosPlan && datos.destinatariosPlan.length > 0
        ? { destinatariosPlan: datos.destinatariosPlan }
        : {}),
      firmanteId: firmanteIdVerificado,
      plantillaVersion: plantillaVersionVigente,
      ...(datos.continuidadOrigen ? { continuidadOrigen: datos.continuidadOrigen } : {}),
    };

    const doc = mapearFilaDocumento(ins.rows[0], metadatosEstructura);
    if (datos.itemsSolicitud && datos.itemsSolicitud.length > 0) {
      await reemplazarItemsSolicitudDocumento(client, doc.documentoId, datos.itemsSolicitud);
    }
    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, detalle, actor_id)
       VALUES ($1::uuid, 'BORRADOR_CREADO', $2, $3::uuid)`,
      [doc.documentoId, `Borrador ${plantilla.codigo} creado sin numeración oficial`, actorId],
    );
    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, detalle, actor_id)
       VALUES ($1::uuid, 'BORRADOR_ESTRUCTURA', $2, $3::uuid)`,
      [doc.documentoId, JSON.stringify(metadatosEstructura), actorId],
    );
    await client.query('COMMIT');
    return doc;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function actualizarBorradorDocumento(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'Identificador UUID inválido.' }] });
  }
  const datos = borradorDocumentoSchema.parse(payloadRaw);
  const plantilla = obtenerPlantillaDocumental(datos.tipoCodigo);
  if (!plantilla) {
    throw new NotFoundError({ message: `Plantilla documental no encontrada: ${datos.tipoCodigo}` });
  }
  validarCamposObligatoriosPlantilla(plantilla, datos);

  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const actualRes = await client.query<{
      estado: string;
      creado_por: string;
      institucion_id: string | null;
      expediente_id: string | null;
      version?: number;
    }>(
      `SELECT estado, creado_por::text, institucion_id::text, expediente_id::text, version
         FROM sigd_doc.documento_institucional
        WHERE documento_id = $1::uuid
        FOR UPDATE`,
      [documentoId],
    );
    if (actualRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'No se encontró el documento institucional indicado.' });
    }
    if (
      actorCtx?.institucionId &&
      actualRes.rows[0].institucion_id &&
      actualRes.rows[0].institucion_id !== actorCtx.institucionId
    ) {
      throw new ForbiddenError({
        detail: 'No está autorizado a modificar documentos pertenecientes a otra institución.',
      });
    }
    if (!actorCtx?.accesoGlobal && actualRes.rows[0].creado_por && actualRes.rows[0].creado_por !== actorId) {
      throw new ForbiddenError({
        detail: 'No está autorizado a modificar un borrador institucional emitido por otro operador.',
      });
    }
    if (actualRes.rows[0].expediente_id) {
      if (datos.expedienteId && datos.expedienteId !== actualRes.rows[0].expediente_id) {
        throw new ForbiddenError({
          detail: 'No está permitido alterar manualmente el expediente vinculado de un documento existente.',
        });
      }
      await exigirNoAutoActuacionSobreExpedientePropio(
        client,
        actorId,
        actualRes.rows[0].expediente_id,
        'editar un documento vinculado a',
      );
    }
    const estadoActual = actualRes.rows[0].estado;
    if (estadoActual === 'FIRMADO' || estadoActual === 'ANULADO' || estadoActual === 'EMITIDO' || estadoActual === 'ENTREGADO' || estadoActual === 'ARCHIVADO' || estadoActual === 'SUSTITUIDO') {
      throw new ConflictError({
        code: 'DOCUMENTO_INMUTABLE',
        detail: `Un documento en estado ${estadoActual} es inmutable y no puede editarse silenciosamente.`,
      });
    }
    if (estadoActual === 'APROBADO' && !datos.invalidarAprobacion) {
      throw new ConflictError({
        code: 'VERSION_APROBADA_PROTEGIDA',
        detail: 'El documento tiene una aprobación vigente; una modificación material invalida la aprobación y exige confirmación explícita (invalidarAprobacion: true) y nueva revisión.',
      });
    }
    if (estadoActual !== 'BORRADOR' && estadoActual !== 'OBSERVADO' && !(estadoActual === 'APROBADO' && datos.invalidarAprobacion)) {
      throw new ConflictError({
        code: 'DOCUMENTO_CON_CORRELATIVO_RESERVADO',
        detail: 'El documento no admite edición directa en su estado actual (en revisión o con correlativo reservado para firma).',
      });
    }

    const versionActual = Number(actualRes.rows[0].version ?? 1);
    if (datos.versionEsperada !== undefined && datos.versionEsperada !== versionActual) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_EDICION',
        detail: `El borrador fue modificado concurrentemente (versión esperada v${datos.versionEsperada}, versión vigente v${versionActual}). Recargue el borrador antes de guardar.`,
      });
    }

    const destinatariosDepurados = deduplicarDestinatarios(datos.destinatariosMultiples);
    const destinatarioFinal =
      datos.destinatario?.trim()
      || destinatariosDepurados[0]
      || 'Por definir';
    const cuerpoSanitizado = sanitizarHtmlDocumental(datos.cuerpo ?? '');
    const camposEspecificos = sanitizarCamposEspecificos(datos.camposEspecificos);
    const anexos = sanitizarAnexos(datos.anexos);

    const nuevoEstado =
      estadoActual === 'OBSERVADO'
        ? 'CORREGIDO'
        : estadoActual === 'APROBADO'
          ? 'BORRADOR'
          : estadoActual;

    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.documento_institucional
          SET destinatario = $2,
              cargo_destinatario = $3,
              destinatarios_multiples = $4::jsonb,
              asunto = $5,
              referencia = $6,
              cuerpo = $7,
              antecedentes = $8,
              conclusiones = $9,
              revisado_por = COALESCE($10::uuid, revisado_por),
              aprobado_por = CASE WHEN $12 = 'BORRADOR' AND estado = 'APROBADO' THEN NULL ELSE COALESCE($11::uuid, aprobado_por) END,
              aprobado_en = CASE WHEN $12 = 'BORRADOR' AND estado = 'APROBADO' THEN NULL ELSE aprobado_en END,
              estado = $12,
              version = version + 1,
              actualizado_en = now()
        WHERE documento_id = $1::uuid
        RETURNING *`,
      [
        documentoId,
        destinatarioFinal,
        datos.cargoDestinatario ?? null,
        JSON.stringify(destinatariosDepurados),
        datos.asunto ?? '',
        datos.referencia ?? null,
        cuerpoSanitizado,
        datos.antecedentes ? sanitizarHtmlDocumental(datos.antecedentes) : null,
        datos.conclusiones ? sanitizarHtmlDocumental(datos.conclusiones) : null,
        datos.revisorId ?? null,
        datos.aprobadorId ?? null,
        nuevoEstado,
      ],
    );

    const metaPrevia = parsearMetadatosEstructura(
      (await client.query<{ detalle: string }>(
        `SELECT detalle FROM sigd_doc.documento_institucional_evento WHERE documento_id = $1::uuid AND tipo_evento = 'BORRADOR_ESTRUCTURA' ORDER BY creado_en DESC LIMIT 1`,
        [documentoId],
      ).catch(() => ({ rows: [] as Array<{ detalle: string }> }))).rows[0]?.detalle,
    );
    const continuidadEfectiva =
      datos.continuidadOrigen === undefined ? metaPrevia.continuidadOrigen : datos.continuidadOrigen;
    if (continuidadEfectiva && continuidadEfectiva.documentoOrigenId === documentoId) {
      throw new ValidationError({
        message: 'Un documento no puede vincularse como continuidad de sí mismo.',
        invalidParams: [{ name: 'continuidadOrigen', reason: 'Autorreferencia documental prohibida.' }],
      });
    }

    const metadatosEstructura: MetadatosEstructuraBorrador = {
      camposEspecificos,
      anexos,
      ...(datos.margenesMm ? { margenesMm: datos.margenesMm } : {}),
      tipoDestinatario:
        datos.tipoDestinatario ??
        (destinatariosDepurados.length > 1 || plantilla.permiteDestinatariosMultiples ? 'MULTIPLE' : 'INTERNO'),
      destinatarioAreaCodigo: datos.destinatarioAreaCodigo ?? null,
      ...(datos.destinatariosPlan && datos.destinatariosPlan.length > 0
        ? { destinatariosPlan: datos.destinatariosPlan }
        : {}),
      firmanteId: datos.firmanteId ?? null,
      plantillaVersion: datos.plantillaVersion ?? 1,
      ...(continuidadEfectiva ? { continuidadOrigen: continuidadEfectiva } : {}),
    };

    if (datos.itemsSolicitud !== undefined) {
      await reemplazarItemsSolicitudDocumento(client, documentoId, datos.itemsSolicitud);
    } else {
      // Conservar ítems de la versión anterior en la nueva versión editable si no se reenviaron
      const itemsPrevios = await listarItemsSolicitudDocumento(client, documentoId, versionActual).catch(() => []);
      if (itemsPrevios.length > 0) {
        await reemplazarItemsSolicitudDocumento(
          client,
          documentoId,
          itemsPrevios.map((it) => ({
            numeroItem: it.numeroItem,
            codigoBien: it.codigoBien,
            descripcion: it.descripcion,
            unidadMedida: it.unidadMedida,
            cantidadSolicitada: it.cantidadSolicitada,
            justificacion: it.justificacion,
            observaciones: it.observaciones,
          })),
        );
      }
    }

    const tipoEventoEdit =
      estadoActual === 'OBSERVADO'
        ? 'BORRADOR_CORREGIDO'
        : estadoActual === 'APROBADO'
          ? 'APROBACION_INVALIDADA'
          : 'BORRADOR_EDITADO';
    const detalleEventoEdit =
      estadoActual === 'OBSERVADO'
        ? `Documento observado corregido a versión ${upd.rows[0].version} (listo para nueva revisión)`
        : estadoActual === 'APROBADO'
          ? `Aprobación previa invalidada por modificación material en versión ${upd.rows[0].version}; requiere nueva revisión`
          : `Borrador actualizado a versión ${upd.rows[0].version}`;

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid)`,
      [documentoId, tipoEventoEdit, estadoActual, nuevoEstado, detalleEventoEdit, actorId],
    );
    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, detalle, actor_id)
       VALUES ($1::uuid, 'BORRADOR_ESTRUCTURA', $2, $3::uuid)`,
      [documentoId, JSON.stringify(metadatosEstructura), actorId],
    );
    await client.query('COMMIT');
    return mapearFilaDocumento(upd.rows[0], metadatosEstructura);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Reserva atómica libre de colisiones concurrentes (sin MAX(numero)+1) de un correlativo oficial
 * multi-serie al pasar de BORRADOR a emisión/firma.
 */
export async function reservarCorrelativoParaEmision(
  pool: Pool,
  documentoId: string,
  configRaw: unknown,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'Identificador UUID inválido.' }] });
  }
  const cfg = reservaCorrelativoSchema.parse(configRaw ?? {});
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const docRes = await client.query<Record<string, unknown>>(
      `SELECT *
         FROM sigd_doc.documento_institucional
        WHERE documento_id = $1::uuid
        FOR UPDATE`,
      [documentoId],
    );
    if (docRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'No se encontró el documento para reservar correlativo.' });
    }
    const row = docRes.rows[0];
    if (
      actorCtx?.institucionId &&
      typeof row.institucion_id === 'string' &&
      row.institucion_id !== actorCtx.institucionId
    ) {
      throw new ForbiddenError({
        detail: 'No está autorizado a reservar correlativo oficial para documentos de otra institución.',
      });
    }
    if (!actorCtx?.accesoGlobal && typeof row.creado_por === 'string' && row.creado_por !== actorId) {
      throw new ForbiddenError({
        detail: 'No está autorizado a reservar correlativo oficial para un documento creado por otro operador.',
      });
    }
    if (!actorCtx?.accesoGlobal && cfg.areaCodigo) {
      const areaDocumento = String(row.area_emisora_codigo || actorCtx?.areaCodigo || 'GENERAL').toUpperCase();
      if (cfg.areaCodigo.trim().toUpperCase() !== areaDocumento) {
        throw new ForbiddenError({
          detail: `No está autorizado a reservar correlativo de otra área (${cfg.areaCodigo.toUpperCase()}) distinta al documento (${areaDocumento}).`,
        });
      }
    }
    if (typeof row.expediente_id === 'string' && row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(
        client,
        actorId,
        row.expediente_id,
        'reservar correlativo de documento sobre',
      );
    }
    const estadoActual = String(row.estado) as EstadoCicloDocumental;

    if (estadoActual === 'ANULADO') {
      throw new ConflictError({ code: 'DOCUMENTO_ANULADO', detail: 'No se puede emitir un documento anulado.' });
    }
    if (estadoActual === 'FIRMADO' || estadoActual === 'EMITIDO') {
      await client.query('COMMIT');
      return mapearFilaDocumento(row);
    }
    if (row.numero_correlativo != null && row.numero_oficial) {
      await client.query('COMMIT');
      return mapearFilaDocumento(row);
    }

    const tipoCodigo = String(row.tipo_codigo);
    // A2: Validar transición real de ciclo documental antes de reservar correlativo oficial
    validarTransicionCicloDocumental(tipoCodigo, estadoActual, 'RESERVADO_PARA_FIRMA');
    const plantilla = obtenerPlantillaDocumental(tipoCodigo);
    const areaCodigo = (cfg.areaCodigo || String(row.area_emisora_codigo || 'GENERAL')).toUpperCase();
    const prefijoSerie = (cfg.prefijoSerie || plantilla?.prefijoSugerido || tipoCodigo.slice(0, 12)).toUpperCase();
    const patron = cfg.patronNomenclatura || plantilla?.nomenclaturaSerie || '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}';
    const anio = cfg.anio ?? obtenerAnioPeru();

    // UPSERT atómico con incremento serializado por fila única de serie (sin MAX + 1).
    const serieRes = await client.query<{
      serie_id: string;
      ultimo_correlativo: number;
      patron_nomenclatura: string;
      prefijo_serie: string;
    }>(
      `INSERT INTO sigd_doc.correlativo_serie (
         institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie, patron_nomenclatura, ultimo_correlativo
       )
       VALUES ($1::uuid, $2, $3, $4, $5, $6, 1)
       ON CONFLICT (institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie)
       DO UPDATE
         SET ultimo_correlativo = sigd_doc.correlativo_serie.ultimo_correlativo + 1,
             patron_nomenclatura = EXCLUDED.patron_nomenclatura,
             actualizado_en = now()
       RETURNING serie_id::text, ultimo_correlativo, patron_nomenclatura, prefijo_serie`,
      [row.institucion_id, tipoCodigo, areaCodigo, anio, prefijoSerie, patron],
    );

    const serie = serieRes.rows[0];
    const numeroOficial = formatearNumeroOficial(serie.patron_nomenclatura, {
      prefijo: serie.prefijo_serie,
      anio,
      area: areaCodigo,
      correlativo: serie.ultimo_correlativo,
    });

    // Regla estricta A3: reservar correlativo NO marca emitido_en (emisión definitiva ocurre únicamente tras firma/validación).
    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'RESERVADO_PARA_FIRMA',
              serie_id = $2::uuid,
              numero_correlativo = $3,
              numero_oficial = $4,
              reservado_en = now(),
              actualizado_en = now()
        WHERE documento_id = $1::uuid
        RETURNING *`,
      [documentoId, serie.serie_id, serie.ultimo_correlativo, numeroOficial],
    );

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, detalle, actor_id)
       VALUES ($1::uuid, 'CORRELATIVO_RESERVADO', $2, $3::uuid)`,
      [documentoId, `Correlativo reservado atómicamente: ${numeroOficial}`, actorId],
    );

    await client.query('COMMIT');
    return mapearFilaDocumento(upd.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function registrarFalloFirmaDocumento(
  pool: Pool,
  documentoId: string,
  motivo: string,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const motivoLimpio = z.string().trim().min(5).max(500).parse(motivo);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{ estado: string; tipo_codigo: string; creado_por: string | null; institucion_id: string | null; expediente_id: string | null }>(
      `SELECT estado, tipo_codigo, creado_por::text, institucion_id::text, expediente_id::text
         FROM sigd_doc.documento_institucional
        WHERE documento_id = $1::uuid
        FOR UPDATE`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento no encontrado.' });
    if (actorCtx?.institucionId && cur.rows[0].institucion_id && cur.rows[0].institucion_id !== actorCtx.institucionId) {
      throw new ForbiddenError({ detail: 'No está autorizado a registrar fallo en documento de otra institución.' });
    }
    if (!actorCtx?.accesoGlobal && cur.rows[0].creado_por && cur.rows[0].creado_por !== actorId) {
      throw new ForbiddenError({ detail: 'No está autorizado a registrar fallo de firma en documento de otro operador.' });
    }
    if (cur.rows[0].expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, cur.rows[0].expediente_id, 'registrar fallo de firma sobre');
    }
    if (cur.rows[0].estado === 'FIRMADO') {
      throw new ConflictError({ code: 'DOCUMENTO_YA_FIRMADO', detail: 'No se puede registrar fallo sobre un documento ya firmado.' });
    }
    validarTransicionCicloDocumental(cur.rows[0].tipo_codigo, cur.rows[0].estado as EstadoCicloDocumental, 'FALLO_FIRMA');
    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'FALLO_FIRMA',
              ultimo_fallo_firma = $2,
              fecha_ultimo_fallo = now(),
              actualizado_en = now()
        WHERE documento_id = $1::uuid
        RETURNING *`,
      [documentoId, motivoLimpio],
    );
    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, detalle, actor_id)
       VALUES ($1::uuid, 'FALLO_FIRMA', $2, $3::uuid)`,
      [documentoId, motivoLimpio, actorId],
    );
    await client.query('COMMIT');
    return mapearFilaDocumento(upd.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function anularDocumentoInstitucional(
  pool: Pool,
  documentoId: string,
  motivo: string,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const motivoLimpio = z.string().trim().min(10).max(1000).parse(motivo);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{
      estado: string;
      tipo_codigo: string;
      creado_por: string | null;
      aprobado_por: string | null;
      institucion_id: string | null;
      area_emisora_codigo: string | null;
      expediente_id: string | null;
      numero_oficial: string | null;
      firmado_en: string | null;
      emitido_en: string | null;
      firmas_recibidas: string;
    }>(
      `SELECT d.estado,
              d.tipo_codigo,
              d.creado_por::text,
              d.aprobado_por::text,
              d.institucion_id::text,
              d.area_emisora_codigo,
              d.expediente_id::text,
              d.numero_oficial,
              d.firmado_en::text,
              d.emitido_en::text,
              (SELECT COUNT(*)::text FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id
                  AND e.tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')) AS firmas_recibidas
         FROM sigd_doc.documento_institucional d
        WHERE d.documento_id = $1::uuid
        FOR UPDATE OF d`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento no encontrado.' });
    const row = cur.rows[0];
    if (actorCtx?.institucionId && row.institucion_id && row.institucion_id !== actorCtx.institucionId) {
      throw new ForbiddenError({ detail: 'No está autorizado a anular un documento de otra institución.' });
    }
    const mismaArea =
      Boolean(actorCtx?.areaCodigo) &&
      Boolean(row.area_emisora_codigo) &&
      actorCtx!.areaCodigo!.toUpperCase() === row.area_emisora_codigo!.toUpperCase();
    const esResponsableDocumento =
      row.creado_por === actorId || row.aprobado_por === actorId || mismaArea;
    if (!actorCtx?.accesoGlobal && !esResponsableDocumento) {
      throw new ForbiddenError({ detail: 'No está autorizado a anular un documento institucional de otra unidad orgánica o de otro operador.' });
    }
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, row.expediente_id, 'anular documento vinculado a');
    }
    if (row.estado === 'ANULADO') {
      throw new ConflictError({ code: 'YA_ANULADO', detail: 'El documento ya fue anulado.' });
    }
    const firmasRecibidas = Number(row.firmas_recibidas ?? 0);
    if (
      ['FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'SUSTITUIDO'].includes(row.estado) ||
      row.firmado_en !== null ||
      row.emitido_en !== null ||
      firmasRecibidas > 0
    ) {
      throw new ConflictError({
        code: 'ANULACION_ORDINARIA_NO_PERMITIDA_FIRMADO_O_EMITIDO',
        detail: 'No se permite anular mediante el flujo ordinario un documento ya firmado o emitido; utilice el procedimiento formal institucional de sustitución o invalidación.',
      });
    }
    const estadoAnterior = row.estado as EstadoCicloDocumental;
    validarTransicionCicloDocumental(row.tipo_codigo, estadoAnterior, 'ANULADO');
    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'ANULADO',
              anulado_en = now(),
              motivo_anulacion = $2,
              actualizado_en = now()
        WHERE documento_id = $1::uuid
        RETURNING *`,
      [documentoId, motivoLimpio],
    );
    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'ANULADO', $2, 'ANULADO', $3, $4::uuid)`,
      [
        documentoId,
        estadoAnterior,
        JSON.stringify({
          motivo: motivoLimpio,
          numeroOficialPreservado: row.numero_oficial,
          correlativoNoReutilizable: Boolean(row.numero_oficial),
        }),
        actorId,
      ],
    );
    await client.query('COMMIT');
    return mapearFilaDocumento(upd.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export const transicionDocumentoSchema = z.object({
  estadoDestino: z.enum([
    'EN_REVISION',
    'OBSERVADO',
    'CORREGIDO',
    'APROBADO',
    'EMITIDO',
    'ENTREGADO',
    'ARCHIVADO',
  ]),
  detalle: z.string().trim().min(5).max(500).optional(),
}).strict();

/**
 * Ejecuta una transición controlada del ciclo documental invocando validarTransicionCicloDocumental
 * y exigiendo firma registrada antes de EMITIDO para todos los tipos que requieren firma digital.
 */
export async function transicionarEstadoDocumento(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const { estadoDestino, detalle } = transicionDocumentoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{
      estado: string;
      tipo_codigo: string;
      creado_por: string | null;
      institucion_id: string | null;
      area_emisora_codigo: string | null;
      expediente_id: string | null;
      firmado_en: string | null;
    }>(
      `SELECT estado, tipo_codigo, creado_por::text, institucion_id::text, area_emisora_codigo, expediente_id::text, firmado_en::text
         FROM sigd_doc.documento_institucional
        WHERE documento_id = $1::uuid
        FOR UPDATE`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento no encontrado.' });
    const row = cur.rows[0];
    if (actorCtx?.institucionId && row.institucion_id && row.institucion_id !== actorCtx.institucionId) {
      throw new ForbiddenError({ detail: 'No está autorizado a transicionar documentos de otra institución.' });
    }
    if (!actorCtx?.accesoGlobal) {
      if (row.creado_por && row.creado_por !== actorId) {
        throw new ForbiddenError({ detail: 'No está autorizado a transicionar un documento institucional de otro operador.' });
      }
      if (actorCtx?.areaCodigo && row.area_emisora_codigo && actorCtx.areaCodigo.toUpperCase() !== row.area_emisora_codigo.toUpperCase()) {
        throw new ForbiddenError({
          detail: `No está autorizado a transicionar un documento perteneciente a otra unidad orgánica (${row.area_emisora_codigo}).`,
        });
      }
    }
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, row.expediente_id, 'cambiar estado de documento vinculado a');
    }

    const estadoActual = row.estado as EstadoCicloDocumental;
    validarTransicionCicloDocumental(row.tipo_codigo, estadoActual, estadoDestino);

    const politica = obtenerPoliticaPorTipoDocumental(row.tipo_codigo);
    if (estadoDestino === 'EMITIDO' && politica.requiereFirmaDigital && !row.firmado_en) {
      throw new ConflictError({
        code: 'FIRMA_DIGITAL_REQUERIDA',
        detail: `El tipo documental ${row.tipo_codigo} requiere firma digital verificada previa a la emisión oficial.`,
      });
    }
    if (estadoDestino === 'EMITIDO' && politica.requiereFirmaDigital) {
      const prepEvRes = await client.query<{ detalle: string }>(
        `SELECT detalle
           FROM sigd_doc.documento_institucional_evento
          WHERE documento_id = $1::uuid
            AND tipo_evento = 'PREPARADO_PARA_FIRMA'
          ORDER BY creado_en DESC
          LIMIT 1`,
        [documentoId],
      );
      if (prepEvRes.rows.length > 0) {
        let prepParsed: Record<string, unknown> = {};
        try {
          prepParsed = JSON.parse(prepEvRes.rows[0].detalle) as Record<string, unknown>;
        } catch {
          prepParsed = {};
        }
        const plantillaNoRatificada = prepParsed.plantillaOficial === false;
        const pruebaSintetica = prepParsed.esPruebaSintetica === true;
        const emisionNoValida = prepParsed.emisionInstitucionalValida === false;
        if (plantillaNoRatificada || pruebaSintetica || emisionNoValida) {
          throw new ConflictError({
            code: 'EMISION_OFICIAL_BLOQUEADA',
            detail:
              'El documento completó su firma digital (FIRMADO), pero su emisión institucional oficial permanece bloqueada porque corresponde a una plantilla no ratificada o a un documento de demostración académica.',
          });
        }
      }
    }

    const sets = ['estado = $2', 'actualizado_en = now()'];
    const params: unknown[] = [documentoId, estadoDestino];
    if (estadoDestino === 'EN_REVISION' || estadoDestino === 'OBSERVADO') {
      params.push(actorId);
      sets.push(`revisado_por = $${params.length}::uuid`);
    } else if (estadoDestino === 'APROBADO') {
      params.push(actorId);
      sets.push(`aprobado_por = $${params.length}::uuid, aprobado_en = now()`);
    } else if (estadoDestino === 'EMITIDO') {
      sets.push('emitido_en = COALESCE(emitido_en, now())');
    } else if (estadoDestino === 'ENTREGADO') {
      sets.push('entregado_en = COALESCE(entregado_en, now())');
    } else if (estadoDestino === 'ARCHIVADO') {
      sets.push('archivado_en = COALESCE(archivado_en, now())');
    }

    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.documento_institucional
          SET ${sets.join(', ')}
        WHERE documento_id = $1::uuid
        RETURNING *`,
      params,
    );

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid)`,
      [
        documentoId,
        `TRANSICION_${estadoDestino}`,
        estadoActual,
        estadoDestino,
        detalle || `Transición documental ${estadoActual} -> ${estadoDestino}`,
        actorId,
      ],
    );

    await client.query('COMMIT');
    return mapearFilaDocumento(upd.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Descarta un borrador propio que NUNCA ha sido numerado, firmado ni emitido.
 * Diferenciado estrictamente de la anulación de documentos oficiales y de la sustitución:
 * no concede facultad de anulación oficial, exige propiedad del redactor y conserva la bitácora WORM.
 */
export async function descartarBorradorDocumento(
  pool: Pool,
  documentoId: string,
  motivo: string,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<DocumentoElaboradoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const motivoLimpio = z.string().trim().min(5, 'Indique el motivo del descarte del borrador (mínimo 5 caracteres).').max(500).parse(motivo);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{
      estado: string;
      tipo_codigo: string;
      creado_por: string | null;
      institucion_id: string | null;
      expediente_id: string | null;
      serie_id: string | null;
      numero_correlativo: number | null;
      numero_oficial: string | null;
      firmado_en: string | null;
      emitido_en: string | null;
    }>(
      `SELECT estado, tipo_codigo, creado_por::text, institucion_id::text, expediente_id::text,
              serie_id::text, numero_correlativo, numero_oficial, firmado_en::text, emitido_en::text
         FROM sigd_doc.documento_institucional
        WHERE documento_id = $1::uuid
        FOR UPDATE`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Borrador documental no encontrado.' });
    const row = cur.rows[0];
    if (actorCtx?.institucionId && row.institucion_id && row.institucion_id !== actorCtx.institucionId) {
      throw new ForbiddenError({ detail: 'No está autorizado a descartar un borrador de otra institución.' });
    }
    if (!row.creado_por || row.creado_por !== actorId) {
      throw new ForbiddenError({
        detail: 'Solo el redactor propietario del borrador puede descartarlo; para documentos de terceros o documentos oficiales se requiere facultad expresa de anulación.',
      });
    }
    if (row.estado === 'ANULADO') {
      throw new ConflictError({ code: 'BORRADOR_YA_DESCARTADO', detail: 'El borrador ya fue descartado o anulado.' });
    }
    if (
      row.estado !== 'BORRADOR' ||
      row.serie_id !== null ||
      row.numero_correlativo !== null ||
      row.numero_oficial !== null ||
      row.firmado_en !== null ||
      row.emitido_en !== null
    ) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_DESCARTABLE_COMO_BORRADOR',
        detail: 'Solo se pueden descartar borradores propios sin numeración oficial, sin firma y sin emisión. Para documentos numerados o emitidos utilice el procedimiento formal de anulación o sustitución.',
      });
    }
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, row.expediente_id, 'descartar borrador vinculado a');
    }

    const motivoRegistrado = `[BORRADOR_DESCARTADO] ${motivoLimpio}`;
    const upd = await client.query<Record<string, unknown>>(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'ANULADO',
              anulado_en = now(),
              motivo_anulacion = $2,
              actualizado_en = now()
        WHERE documento_id = $1::uuid
        RETURNING *`,
      [documentoId, motivoRegistrado],
    );
    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'BORRADOR_DESCARTADO', 'BORRADOR', 'ANULADO', $2, $3::uuid)`,
      [documentoId, motivoRegistrado, actorId],
    );
    await client.query('COMMIT');
    return mapearFilaDocumento(upd.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Genera el PDF A4 oficial preparado para firma de un documento M42 con correlativo ya reservado,
 * estampando su número definitivo ANTES de la firma criptográfica (sin marca de borrador).
 */
export async function generarPdfDocumentoPreparadoParaFirma(
  pool: Pool,
  documentoId: string,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<{ bytes: Uint8Array; sha256: string; numeroOficial: string; documentoId: string }> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const cur = await pool.query<Record<string, unknown>>(
    `SELECT d.*,
            (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
              ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json,
            (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
              ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
       FROM sigd_doc.documento_institucional d
      WHERE d.documento_id = $1::uuid`,
    [documentoId],
  );
  if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
  const row = cur.rows[0];
  if (actorCtx?.institucionId && typeof row.institucion_id === 'string' && row.institucion_id !== actorCtx.institucionId) {
    throw new ForbiddenError({ detail: 'No está autorizado a preparar PDF de otra institución.' });
  }
  let esFirmantePlanPrep = false;
  if (typeof row.preparacion_json === 'string' && row.preparacion_json.trim().startsWith('{')) {
    try {
      const pAuth = JSON.parse(row.preparacion_json) as { firmantes?: Array<{ usuarioId?: string; areaCodigo?: string }> };
      if (Array.isArray(pAuth.firmantes)) {
        esFirmantePlanPrep = pAuth.firmantes.some(
          (f) =>
            f.usuarioId === actorId ||
            (actorCtx?.areaCodigo && f.areaCodigo?.toUpperCase() === actorCtx.areaCodigo.toUpperCase()),
        );
      }
    } catch {
      // ignore
    }
  }
  if (
    !actorCtx?.accesoGlobal &&
    !esFirmantePlanPrep &&
    typeof row.creado_por === 'string' &&
    row.creado_por !== actorId &&
    String(row.aprobado_por ?? '') !== actorId
  ) {
    throw new ForbiddenError({ detail: 'No está autorizado a preparar el PDF de otro operador.' });
  }
  const estado = String(row.estado);
  const numeroOficial = typeof row.numero_oficial === 'string' && row.numero_oficial.trim() ? row.numero_oficial.trim() : null;
  if (!numeroOficial || !['RESERVADO_PARA_FIRMA', 'FALLO_FIRMA', 'FIRMADO', 'EMITIDO'].includes(estado)) {
    throw new ConflictError({
      code: 'CORRELATIVO_NO_RESERVADO_PARA_FIRMA',
      detail: 'El documento debe contar con correlativo reservado en estado RESERVADO_PARA_FIRMA o FALLO_FIRMA antes de generar el PDF definitivo para firma.',
    });
  }

  const dto = mapearFilaDocumento(row);
  let esPruebaSintetica = false;
  let esModoDemoDnie = false;
  let firmanteIdPrep: string | undefined = dto.firmanteId ?? undefined;
  let cantidadFirmantesPrep = 1;
  let firmantesResumenPrep: string[] | undefined;
  let cvdPrep: string | undefined;
  let urlVerifPrep: string | undefined;
  if (typeof row.preparacion_json === 'string' && row.preparacion_json.trim().startsWith('{')) {
    try {
      const prep = JSON.parse(row.preparacion_json) as {
        esPruebaSintetica?: boolean;
        esModoDemoDnie?: boolean;
        firmantes?: Array<{ usuarioId?: string; orden?: number; rolEsperado?: string; nombre?: string }>;
        cvd?: string;
        urlVerificacionPublica?: string;
      };
      esPruebaSintetica = Boolean(prep.esPruebaSintetica);
      esModoDemoDnie = Boolean(prep.esModoDemoDnie);
      if (Array.isArray(prep.firmantes) && prep.firmantes.length > 0) {
        cantidadFirmantesPrep = prep.firmantes.length;
        if (prep.firmantes[0]?.usuarioId) firmanteIdPrep = prep.firmantes[0].usuarioId;
        if (dto.tipoCodigo === 'CERTIFICADO_ESTUDIOS') {
          firmantesResumenPrep = prep.firmantes.map(
            (f, idx) => `${f.orden ?? idx + 1}. ${f.rolEsperado ?? 'Firmante'} — ${f.nombre ?? ''}`.trim(),
          );
        }
      }
      if (typeof prep.cvd === 'string' && prep.cvd.trim()) cvdPrep = prep.cvd.trim().toUpperCase();
      if (typeof prep.urlVerificacionPublica === 'string' && prep.urlVerificacionPublica.trim()) {
        urlVerifPrep = prep.urlVerificacionPublica.trim();
      }
    } catch {
      // ignore
    }
  }
  let verificacionCvdOpt: { cvd: string; urlPublica: string; qrPngBytes: Uint8Array } | undefined;
  if (cvdPrep) {
    const urlPublica = urlVerifPrep || construirUrlVerificacionPublica(cvdPrep);
    const qrPngBytes = await generarQrVerificacionPng(urlPublica);
    verificacionCvdOpt = { cvd: cvdPrep, urlPublica, qrPngBytes };
  }
  const itemsPersistidos = await listarItemsSolicitudDocumento(pool, documentoId, dto.version).catch(() => []);
  const adjuntosPersistidos = await listarAdjuntosDocumento(pool, documentoId, dto.version).catch(() => []);

  // Preservar la identidad emisora original con la que se aprobó y preparó el documento institucional,
  // evitando que la sesión del firmante o del visualizador altere el membrete o el SHA-256 pre-firma.
  const actorEmisorDocumento = String(row.autoridad_emisora_id || row.creado_por || row.aprobado_por || actorId);

  const generado = await generarVistaPreviaDocumentoPdf(
    pool,
    {
      tipoCodigo: dto.tipoCodigo,
      areaEmisoraCodigo: dto.areaEmisoraCodigo,
      autoridadEmisoraId: dto.autoridadEmisoraId ?? undefined,
      revisorId: dto.revisorId ?? undefined,
      aprobadorId: dto.aprobadorId ?? undefined,
      firmanteId: firmanteIdPrep,
      destinatario: dto.destinatario,
      cargoDestinatario: dto.cargoDestinatario ?? undefined,
      destinatariosMultiples: dto.destinatariosMultiples.length > 0 ? dto.destinatariosMultiples : undefined,
      asunto: dto.asunto,
      referencia: dto.referencia ?? undefined,
      cutReferencia: dto.cutReferencia ?? undefined,
      cuerpo: dto.cuerpo,
      antecedentes: dto.antecedentes ?? undefined,
      conclusiones: dto.conclusiones ?? undefined,
      camposEspecificos: Object.keys(dto.camposEspecificos).length > 0 ? dto.camposEspecificos : undefined,
      anexos: dto.anexos.length > 0 ? dto.anexos : undefined,
      margenesMm: dto.margenesMm ?? undefined,
      fechaDocumento: dto.fechaDocumento,
    },
    actorEmisorDocumento,
    {
      esBorrador: false,
      numeroOficial,
      verificacionCvd: verificacionCvdOpt,
      cantidadFirmantes: cantidadFirmantesPrep,
      firmantesResumen: firmantesResumenPrep,
      itemsSolicitud: itemsPersistidos,
      adjuntosManifiesto: adjuntosPersistidos,
      esModoDemoDnie,
      etiquetaDemostracion: esModoDemoDnie ? 'DOCUMENTO DE DEMOSTRACIÓN — SIN VALIDEZ LEGAL' : undefined,
    },
  );
  return {
    bytes: generado.bytes,
    sha256: generado.sha256,
    numeroOficial,
    documentoId,
  };
}
