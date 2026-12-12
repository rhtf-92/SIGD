import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { obtenerAutorizacionCuenta, revocarSesionesYRotarTokenVersion } from '../../core/auth/auth.guard.js';
import { esModeloIdentidadActivado } from '../../config/identidad.config.js';

type Conexion = Pick<Pool, 'query'>;

export const PERMISO_VALIDACION_VINCULO_INSTITUCIONAL = 'IDENTIDAD_VINCULO_VALIDAR';

/**
 * Propuesta de autoridades institucionales competentes para validar vínculos (Bloque D).
 * Estado: PENDIENTE_APROBACION. NO concede permisos efectivos ni automatiza clasificación
 * de egresados, titulados o practicantes hasta aprobación formal por Dirección General.
 */
export interface CompetenciaValidacionPropuesta {
  codigoAutoridad: 'SECRETARIA_ACADEMICA' | 'RRHH_ADMINISTRACION' | 'AUTORIDAD_DESIGNADA';
  organoPropuesto: string;
  tiposVinculoCompetentes: readonly TipoVinculoInstitucional[];
  tiposExcluidosPendientesDefinicion: readonly TipoVinculoInstitucional[];
  estadoAprobacion: 'PENDIENTE_APROBACION';
  concedePermisosAutomaticos: false;
}

export const MATRIZ_PROPUESTA_AUTORIDADES_VALIDACION: readonly CompetenciaValidacionPropuesta[] = [
  {
    codigoAutoridad: 'SECRETARIA_ACADEMICA',
    organoPropuesto: 'Secretaría Académica',
    tiposVinculoCompetentes: ['ESTUDIANTE'],
    tiposExcluidosPendientesDefinicion: ['EGRESADO', 'TITULADO'],
    estadoAprobacion: 'PENDIENTE_APROBACION',
    concedePermisosAutomaticos: false,
  },
  {
    codigoAutoridad: 'RRHH_ADMINISTRACION',
    organoPropuesto: 'Área de Personal / RRHH',
    tiposVinculoCompetentes: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO'],
    tiposExcluidosPendientesDefinicion: ['PRACTICANTE_INTERNO'],
    estadoAprobacion: 'PENDIENTE_APROBACION',
    concedePermisosAutomaticos: false,
  },
  {
    codigoAutoridad: 'AUTORIDAD_DESIGNADA',
    organoPropuesto: 'Autoridad expresamente designada (Dirección General)',
    tiposVinculoCompetentes: ['DIRECTIVO'],
    tiposExcluidosPendientesDefinicion: ['EGRESADO', 'TITULADO', 'PRACTICANTE_INTERNO'],
    estadoAprobacion: 'PENDIENTE_APROBACION',
    concedePermisosAutomaticos: false,
  },
] as const;

export const MODALIDADES_PRACTICA_INTERNA = ['ACADEMICA', 'ADMINISTRATIVA'] as const;
export type ModalidadPracticaInterna = (typeof MODALIDADES_PRACTICA_INTERNA)[number];

export const COMPETENCIAS_POR_CODIGO_AREA_VALIDACION: Readonly<Record<string, readonly TipoVinculoInstitucional[]>> = {
  SEC: ['ESTUDIANTE', 'EGRESADO', 'TITULADO', 'PRACTICANTE_INTERNO'],
  PER: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'PRACTICANTE_INTERNO'],
  ADM: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'PRACTICANTE_INTERNO'],
  DG: ['DIRECTIVO'],
};

export const COMPETENCIAS_POR_CAPACIDAD_VALIDACION: Readonly<Record<string, readonly TipoVinculoInstitucional[]>> = {
  VALIDADOR_VINCULOS_ACADEMICOS: ['ESTUDIANTE', 'EGRESADO', 'TITULADO', 'PRACTICANTE_INTERNO'],
  VALIDADOR_VINCULOS_LABORALES: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'PRACTICANTE_INTERNO'],
  VALIDADOR_VINCULOS_DIRECTIVOS: ['DIRECTIVO'],
};

export const MODALIDAD_PRACTICA_POR_AREA_VALIDACION: Readonly<Record<string, ModalidadPracticaInterna>> = {
  SEC: 'ACADEMICA',
  PER: 'ADMINISTRATIVA',
  ADM: 'ADMINISTRATIVA',
};

export const MODALIDAD_PRACTICA_POR_CAPACIDAD: Readonly<Record<string, ModalidadPracticaInterna>> = {
  VALIDADOR_VINCULOS_ACADEMICOS: 'ACADEMICA',
  VALIDADOR_VINCULOS_LABORALES: 'ADMINISTRATIVA',
};

export async function resolverTiposVinculoCompetentesActor(
  db: Conexion,
  autorizacionActor: {
    roles: string[];
    permisos: Array<{ codigo: string; ambito: 'GLOBAL' | 'AREA'; areaId: string | null }>;
    unidadOrganicaId?: string | null;
    contextoRevocado?: boolean;
    requiereSeleccionContexto?: boolean;
  } | null,
): Promise<{
  permitido: boolean;
  areaCodigo: string | null;
  tiposPermitidos: readonly TipoVinculoInstitucional[];
  modalidadPracticaPermitida: ModalidadPracticaInterna | null;
  esGlobalSinRestriccionArea: boolean;
}> {
  const tienePermiso = Boolean(
    autorizacionActor &&
    !autorizacionActor.contextoRevocado &&
    !autorizacionActor.requiereSeleccionContexto &&
    autorizacionActor.permisos.some((p) => p.codigo === PERMISO_VALIDACION_VINCULO_INSTITUCIONAL),
  );
  if (!tienePermiso || !autorizacionActor) {
    return { permitido: false, areaCodigo: null, tiposPermitidos: [], modalidadPracticaPermitida: null, esGlobalSinRestriccionArea: false };
  }
  if (
    autorizacionActor.roles.includes('ADMINISTRADOR') ||
    autorizacionActor.roles.includes('SUPER_ADMIN')
  ) {
    return { permitido: false, areaCodigo: null, tiposPermitidos: [], modalidadPracticaPermitida: null, esGlobalSinRestriccionArea: false };
  }

  const capacidadesValidadoras = autorizacionActor.roles.filter((r) => r in COMPETENCIAS_POR_CAPACIDAD_VALIDACION);
  const tiposPorCapacidad: TipoVinculoInstitucional[] | null =
    capacidadesValidadoras.length > 0
      ? [...new Set(capacidadesValidadoras.flatMap((c) => COMPETENCIAS_POR_CAPACIDAD_VALIDACION[c] ?? []))]
      : null;

  const permisoVal = autorizacionActor.permisos.find((p) => p.codigo === PERMISO_VALIDACION_VINCULO_INSTITUCIONAL);
  const areaContexto = autorizacionActor.unidadOrganicaId ?? permisoVal?.areaId ?? null;
  const esContextoDelimitadoPorArea =
    permisoVal?.ambito === 'AREA' ||
    Boolean(areaContexto) ||
    capacidadesValidadoras.length > 0 ||
    autorizacionActor.roles.includes('SECRETARIO');

  if (!esContextoDelimitadoPorArea) {
    return {
      permitido: true,
      areaCodigo: null,
      tiposPermitidos: ['ESTUDIANTE', 'EGRESADO', 'TITULADO', 'DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
      modalidadPracticaPermitida: null,
      esGlobalSinRestriccionArea: true,
    };
  }

  let areaCodigo: string | null = null;
  if (areaContexto) {
    try {
      const aRes = await db.query<{ codigo: string }>(
        `SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = TRUE LIMIT 1`,
        [areaContexto],
      );
      areaCodigo = aRes.rows[0]?.codigo?.toUpperCase() ?? null;
    } catch {
      areaCodigo = null;
    }
  }
  if (!areaCodigo && autorizacionActor.roles.includes('SECRETARIO')) {
    areaCodigo = 'SEC';
  }
  if (!areaCodigo && autorizacionActor.roles.includes('DIRECTOR')) {
    areaCodigo = 'DG';
  }

  const tiposPorArea = areaCodigo ? (COMPETENCIAS_POR_CODIGO_AREA_VALIDACION[areaCodigo] ?? []) : [];

  // Intersección estricta: si posee capacidad VALIDADOR_VINCULOS_* y además área,
  // ambas restricciones deben coincidir (las tres capacidades nunca son equivalentes entre sí).
  let tiposPermitidos: readonly TipoVinculoInstitucional[];
  if (tiposPorCapacidad !== null) {
    tiposPermitidos = areaContexto
      ? tiposPorCapacidad.filter((t) => tiposPorArea.includes(t))
      : tiposPorCapacidad;
  } else {
    tiposPermitidos = tiposPorArea;
  }

  return {
    permitido: tiposPermitidos.length > 0,
    areaCodigo,
    tiposPermitidos,
    modalidadPracticaPermitida: (() => {
      const modCap = capacidadesValidadoras
        .map((c) => MODALIDAD_PRACTICA_POR_CAPACIDAD[c])
        .filter((m): m is ModalidadPracticaInterna => Boolean(m));
      const modArea = areaCodigo ? MODALIDAD_PRACTICA_POR_AREA_VALIDACION[areaCodigo] ?? null : null;
      if (modCap.length > 0) {
        if (areaContexto) {
          return modArea && modCap.includes(modArea) ? modArea : null;
        }
        return modCap[0] ?? null;
      }
      return modArea;
    })(),
    esGlobalSinRestriccionArea: false,
  };
}

export async function exigirCompetenciaValidacionVinculo(
  db: Conexion,
  autorizacionActor: {
    roles: string[];
    permisos: Array<{ codigo: string; ambito: 'GLOBAL' | 'AREA'; areaId: string | null }>;
    unidadOrganicaId?: string | null;
    contextoRevocado?: boolean;
    requiereSeleccionContexto?: boolean;
  } | null,
  tipoVinculo: TipoVinculoInstitucional,
  modalidadPractica?: ModalidadPracticaInterna | null,
): Promise<void> {
  const tienePermiso = Boolean(
    autorizacionActor &&
    !autorizacionActor.contextoRevocado &&
    !autorizacionActor.requiereSeleccionContexto &&
    autorizacionActor.permisos.some((p) => p.codigo === PERMISO_VALIDACION_VINCULO_INSTITUCIONAL),
  );
  if (!tienePermiso || !autorizacionActor) {
    throw new AppError({
      status: 403,
      code: 'AUTORIDAD_VALIDACION_NO_CONFIGURADA',
      message: 'Validación institucional denegada: la cuenta no dispone de la autoridad formal aprobada.',
      detail: `Administrar cuentas (ADMIN_USUARIOS) no autoriza aprobar vínculos institucionales. Se requiere la facultad ${PERMISO_VALIDACION_VINCULO_INSTITUCIONAL} en un contexto vigente.`,
    });
  }

  // G2: Administrador técnico nunca sustituye a la autoridad institucional para validar vínculos
  if (
    autorizacionActor.roles.includes('ADMINISTRADOR') ||
    autorizacionActor.roles.includes('SUPER_ADMIN')
  ) {
    throw new AppError({
      status: 403,
      code: 'ADMINISTRADOR_TECNICO_NO_VALIDA_VINCULOS',
      message: 'La cuenta administrativa técnica no puede actuar como autoridad validadora de vínculos.',
    });
  }

  const competencia = await resolverTiposVinculoCompetentesActor(db, autorizacionActor);
  if (competencia.esGlobalSinRestriccionArea) {
    if (tipoVinculo === 'PRACTICANTE_INTERNO' && !modalidadPractica) {
      throw new AppError({
        status: 422,
        code: 'MODALIDAD_PRACTICA_REQUERIDA',
        message: 'Todo vínculo PRACTICANTE_INTERNO requiere modalidad tipada (ACADEMICA o ADMINISTRATIVA).',
      });
    }
    return;
  }
  if (!competencia.tiposPermitidos.includes(tipoVinculo)) {
    throw new AppError({
      status: 403,
      code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
      message: `La autoridad del contexto ${competencia.areaCodigo ?? 'asignado'} no tiene competencia sobre vínculos de tipo ${tipoVinculo}.`,
    });
  }
  // DEC-003B: Diferenciación tipada obligatoria para PRACTICANTE_INTERNO (ACADEMICA -> SEC, ADMINISTRATIVA -> PER/ADM)
  if (tipoVinculo === 'PRACTICANTE_INTERNO') {
    if (!modalidadPractica) {
      throw new AppError({
        status: 422,
        code: 'MODALIDAD_PRACTICA_REQUERIDA',
        message: 'No se puede validar un vínculo PRACTICANTE_INTERNO sin modalidad explícita (ACADEMICA o ADMINISTRATIVA).',
      });
    }
    if (competencia.modalidadPracticaPermitida !== modalidadPractica) {
      throw new AppError({
        status: 403,
        code: 'AUTORIDAD_NO_COMPETENTE_PARA_TIPO_VINCULO',
        message: `La autoridad del contexto ${competencia.areaCodigo ?? 'asignado'} no tiene competencia para prácticas de modalidad ${modalidadPractica}.`,
      });
    }
  }
}

export async function evaluarSolicitudAutoridadInicial(
  db: Conexion,
  params: {
    actorId: string;
    candidatoUsuarioId: string;
    rolDestinoId: string;
    documentoAutorizacion: string;
    autoridadOtorganteId: string;
  },
): Promise<{
  elegible: boolean;
  aprobacionEfectivaHabilitada: boolean;
  codigoBloqueo?: string;
  motivo: string;
}> {
  if (
    !z.string().uuid().safeParse(params.actorId).success ||
    !z.string().uuid().safeParse(params.candidatoUsuarioId).success ||
    !z.string().uuid().safeParse(params.rolDestinoId).success ||
    !z.string().uuid().safeParse(params.autoridadOtorganteId).success
  ) {
    return { elegible: false, aprobacionEfectivaHabilitada: false, codigoBloqueo: 'IDENTIFICADORES_INVALIDOS', motivo: 'Identificadores inválidos.' };
  }

  if (params.actorId === params.candidatoUsuarioId || params.autoridadOtorganteId === params.candidatoUsuarioId) {
    return {
      elegible: false,
      aprobacionEfectivaHabilitada: false,
      codigoBloqueo: 'AUTOVALIDACION_PROHIBIDA',
      motivo: 'Está prohibida la autoconcesión de autoridad inicial de validación.',
    };
  }

  const personasRes = await db.query<{ id_usuario: string; id_persona: string; activo: boolean }>(
    `SELECT id_usuario::text, id_persona::text, activo
       FROM sigd_auth.cuenta_usuario
      WHERE id_usuario = ANY($1::uuid[])`,
    [[params.actorId, params.candidatoUsuarioId, params.autoridadOtorganteId]],
  );
  const mapa = new Map(personasRes.rows.map((r) => [r.id_usuario, r]));
  const actor = mapa.get(params.actorId);
  const cand = mapa.get(params.candidatoUsuarioId);
  const otorgante = mapa.get(params.autoridadOtorganteId);
  if (!actor?.activo || !cand?.activo || !otorgante?.activo) {
    return {
      elegible: false,
      aprobacionEfectivaHabilitada: false,
      codigoBloqueo: 'CUENTA_INACTIVA',
      motivo: 'El operador, el candidato y la autoridad otorgante deben ser cuentas activas.',
    };
  }
  if (actor.id_persona === cand.id_persona || otorgante.id_persona === cand.id_persona) {
    return {
      elegible: false,
      aprobacionEfectivaHabilitada: false,
      codigoBloqueo: 'AUTOVALIDACION_PROHIBIDA',
      motivo: 'Está prohibido designar como autoridad inicial a una cuenta alternativa de la misma persona.',
    };
  }

  const rolRes = await db.query<{ codigo: string; vigente: boolean }>(
    `SELECT codigo, vigente FROM sigd_org.rol_sistema WHERE rol_id = $1::uuid`,
    [params.rolDestinoId],
  );
  const rol = rolRes.rows[0];
  if (!rol || !rol.vigente) {
    return { elegible: false, aprobacionEfectivaHabilitada: false, codigoBloqueo: 'ROL_NO_VIGENTE', motivo: 'El rol destino no existe o está inactivo.' };
  }
  if (rol.codigo === 'ADMINISTRADOR' || rol.codigo === 'SUPER_ADMIN' || rol.codigo === 'CIUDADANO') {
    return {
      elegible: false,
      aprobacionEfectivaHabilitada: false,
      codigoBloqueo: 'ROL_INCOMPATIBLE_AUTORIDAD',
      motivo: 'La cuenta administrativa técnica ni el rol ciudadano pueden fungir como autoridad de validación institucional.',
    };
  }
  if (!params.documentoAutorizacion || params.documentoAutorizacion.trim().length < 5) {
    return {
      elegible: false,
      aprobacionEfectivaHabilitada: false,
      codigoBloqueo: 'SUSTENTO_INSUFICIENTE',
      motivo: 'Se requiere documento formal de autorización institucional (mínimo 5 caracteres).',
    };
  }

  return {
    elegible: true,
    aprobacionEfectivaHabilitada: false,
    motivo: 'Precondiciones válidas verificadas. La concesión efectiva de IDENTIDAD_VINCULO_VALIDAR permanece cerrada hasta autorización humana expresa.',
  };
}

export const TIPOS_VINCULO_INSTITUCIONAL = [
  'ESTUDIANTE',
  'EGRESADO',
  'TITULADO',
  'DOCENTE_NOMBRADO',
  'DOCENTE_CONTRATADO',
  'ADMINISTRATIVO',
  'DIRECTIVO',
  'PRACTICANTE_INTERNO',
] as const;

export const ESTADOS_VINCULO_INSTITUCIONAL = [
  'PENDIENTE_VALIDACION',
  'ACTIVO',
  'SUSPENDIDO',
  'CESADO',
  'EGRESADO_HISTORICO',
] as const;

export const TIPOS_MEMBRESIA_INSTITUCION = [
  'SIN_CLASIFICAR',
  'EXTERNO_PORTAL',
  'INTERNO_VALIDADO',
] as const;

export const FUENTES_VALIDACION_VINCULO = [
  'SECRETARIA_ACADEMICA',
  'RRHH_ADMINISTRACION',
  'DIRECCION_GENERAL',
  'NOMINA_INSTITUCIONAL',
  'VERIFICACION_PRESENCIAL',
] as const;

export const PROGRAMAS_ESTUDIO_SUIZA = [
  'AOT',
  'ASAD',
  'CONT',
  'CCIV',
  'DSI',
  'EIND',
  'ENF',
  'GAD',
  'MFOR',
  'MAUT',
  'PAGR',
  'ADE',
] as const;

export const VINCULOS_LABORALES_OPERATIVOS = new Set<TipoVinculoInstitucional>([
  'DOCENTE_NOMBRADO',
  'DOCENTE_CONTRATADO',
  'ADMINISTRATIVO',
  'DIRECTIVO',
  'PRACTICANTE_INTERNO',
]);

/**
 * Política institucional para EGRESADO y TITULADO permanece pendiente de aprobación.
 * Por ello no otorgan facultades administrativas ni habilitan casilla automática mientras
 * la Dirección no apruebe su regla definitiva.
 */
export const TIPOS_VINCULO_EGRESO_POLITICA_PENDIENTE = new Set<TipoVinculoInstitucional>([
  'EGRESADO',
  'TITULADO',
]);

export const TIPOS_VINCULO_INTERNO_CON_CASILLA = new Set<TipoVinculoInstitucional>([
  'ESTUDIANTE',
  'DOCENTE_NOMBRADO',
  'DOCENTE_CONTRATADO',
  'ADMINISTRATIVO',
  'DIRECTIVO',
  'PRACTICANTE_INTERNO',
]);

/**
 * Matriz estricta de compatibilidad entre contexto operativo (rol o capacidad)
 * y tipo de vínculo institucional ACTIVO vigente (regla A4).
 * Cada contexto depende únicamente de su vínculo compatible: nunca se acumulan privilegios
 * entre contextos y el cese de un vínculo no afecta otros contextos cuyo vínculo siga vigente.
 */
export const VINCULOS_COMPATIBLES_POR_CONTEXTO: Readonly<
  Record<string, readonly TipoVinculoInstitucional[]>
> = {
  CIUDADANO: [],
  PERSONAL: [],
  ESTUDIANTE: ['ESTUDIANTE'],
  DOCENTE: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO'],
  DOCENTE_EVALUADOR: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO'],
  COORDINADOR_AREA: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'DIRECTIVO'],
  JEFE_UNIDAD_ACADEMICA: ['DOCENTE_NOMBRADO', 'DOCENTE_CONTRATADO', 'ADMINISTRATIVO', 'DIRECTIVO'],
  DIRECTOR: ['DIRECTIVO', 'DOCENTE_NOMBRADO', 'ADMINISTRATIVO'],
  SECRETARIO: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
  MESA_PARTES: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
  TESORERO: ['ADMINISTRATIVO', 'DIRECTIVO'],
  CAJERO: ['ADMINISTRATIVO', 'DIRECTIVO'],
  SUPERVISOR_TESORERIA: ['ADMINISTRATIVO', 'DIRECTIVO'],
  APROBADOR_DEVOLUCIONES: ['ADMINISTRATIVO', 'DIRECTIVO'],
  ADMINISTRADOR: ['ADMINISTRATIVO', 'DIRECTIVO'],
  SUPER_ADMIN: ['ADMINISTRATIVO', 'DIRECTIVO'],
  GESTOR_APOYO_AREA: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
  RECEPTOR_AREA: ['ADMINISTRATIVO', 'DIRECTIVO', 'PRACTICANTE_INTERNO'],
};

export type TipoVinculoInstitucional = (typeof TIPOS_VINCULO_INSTITUCIONAL)[number];
export type EstadoVinculoInstitucional = (typeof ESTADOS_VINCULO_INSTITUCIONAL)[number];
export type TipoMembresiaInstitucion = (typeof TIPOS_MEMBRESIA_INSTITUCION)[number];
export type FuenteValidacionVinculo = (typeof FUENTES_VALIDACION_VINCULO)[number];
export type PortalRecomendado = 'PORTAL_EXTERNO' | 'PORTAL_PERSONAL' | 'PORTAL_ADMINISTRATIVO';

export interface VinculoInstitucionalDTO {
  vinculoId: string;
  idPersona: string;
  idUsuario?: string | null;
  institucionId: string;
  tipoVinculo: TipoVinculoInstitucional;
  estado: EstadoVinculoInstitucional;
  programaCodigo: string | null;
  codigoMatriculaOModular: string | null;
  fechaInicio: string;
  fechaFin: string | null;
  fechaCese: string | null;
  motivoCese: string | null;
  validadoPor: string | null;
  validadoEn: string | null;
  fuenteValidacion: FuenteValidacionVinculo | null;
  documentoSustento: string | null;
  evidenciaVerificada: boolean;
  evidenciaReferencia: string | null;
  evidenciaVerificadaPor: string | null;
  evidenciaVerificadaEn: string | null;
  modalidadPractica?: ModalidadPracticaInterna | null;
  areaReceptoraId?: string | null;
  supervisorId?: string | null;
  observaciones: string | null;
}

export interface ResumenIdentidadInstitucional {
  esquemaMigrado: boolean;
  modeloActivado: boolean;
  idPersona?: string | null;
  institucionId?: string | null;
  tipoMembresia: TipoMembresiaInstitucion;
  portalRecomendado: PortalRecomendado;
  casillaElegible: boolean;
  politicaEgresadosPendiente?: boolean;
  vinculosActivos: VinculoInstitucionalDTO[];
  vinculosPendientesCount: number;
}

export interface IdentidadInstitucionalCompleta {
  esquemaMigrado: boolean;
  modeloActivado?: boolean;
  idPersona: string | null;
  idUsuario: string | null;
  tieneCuenta: boolean;
  institucionId: string;
  tipoMembresia: TipoMembresiaInstitucion;
  clasificadoEn: string | null;
  motivoClasificacion: string | null;
  vinculos: VinculoInstitucionalDTO[];
}

export interface EstadoEsquemaIdentidadM41 {
  disponible: boolean;
  modeloActivado: boolean;
  tablaVinculo: boolean;
  columnaMembresia: boolean;
  vinculoPorPersona: boolean;
}

const INSTITUCION_ID_CANONICA_SUIZA = '018f9805-51aa-7000-8111-2b00c3f00001';

export function validarNoPostulante(valor: unknown, campo = 'tipoVinculo'): void {
  if (typeof valor === 'string' && valor.trim().toUpperCase() === 'POSTULANTE') {
    throw new AppError({
      status: 422,
      code: 'POSTULANTE_ES_CIUDADANO_EXTERNO',
      message: 'No existe rol, portal ni vínculo institucional para postulantes.',
      detail: 'Por política institucional del IESTP «Suiza», los postulantes operan exclusivamente como ciudadanos externos (EXTERNO_PORTAL) sin evolución automática.',
      invalidParams: [{
        name: campo,
        reason: 'El valor POSTULANTE no está permitido. Los postulantes deben usar registro ciudadano externo.',
      }],
    });
  }
}

export const registrarVinculoSchema = z.object({
  tipoVinculo: z.string().trim().toUpperCase(),
  programaCodigo: z.enum(PROGRAMAS_ESTUDIO_SUIZA).optional().nullable(),
  codigoMatriculaOModular: z.string().trim().max(40).optional().nullable(),
  fechaInicio: z.string().datetime({ offset: true }).optional(),
  fechaFin: z.string().datetime({ offset: true }).optional().nullable(),
  modalidadPractica: z.enum(MODALIDADES_PRACTICA_INTERNA).optional().nullable(),
  areaReceptoraId: z.string().uuid('El área receptora debe ser un UUID válido.').optional().nullable(),
  supervisorId: z.string().uuid('El supervisor debe ser un UUID válido.').optional().nullable(),
  observaciones: z.string().trim().max(500).optional().nullable(),
  institucionId: z.string().uuid().optional(),
}).strict().superRefine((datos, ctx) => {
  if (datos.tipoVinculo === 'POSTULANTE') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['tipoVinculo'],
      message: 'No existe vínculo especial para postulantes; los postulantes se registran como ciudadanos externos.',
    });
    return;
  }
  if (!(TIPOS_VINCULO_INSTITUCIONAL as readonly string[]).includes(datos.tipoVinculo)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['tipoVinculo'],
      message: `Tipo de vínculo inválido. Valores permitidos: ${TIPOS_VINCULO_INSTITUCIONAL.join(', ')}.`,
    });
  }
  if (datos.tipoVinculo === 'DOCENTE_CONTRATADO' && !datos.fechaFin) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fechaFin'],
      message: 'Todo vínculo DOCENTE_CONTRATADO requiere fechaFin contractual obligatoria.',
    });
  }
  if (datos.tipoVinculo === 'PRACTICANTE_INTERNO') {
    if (!datos.modalidadPractica) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['modalidadPractica'],
        message: 'Todo vínculo PRACTICANTE_INTERNO requiere modalidadPractica (ACADEMICA o ADMINISTRATIVA).',
      });
    }
    if (!datos.areaReceptoraId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['areaReceptoraId'],
        message: 'Todo vínculo PRACTICANTE_INTERNO requiere área receptora obligatoria.',
      });
    }
    if (!datos.supervisorId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['supervisorId'],
        message: 'Todo vínculo PRACTICANTE_INTERNO requiere responsable o supervisor asignado.',
      });
    }
    if (!datos.fechaInicio) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fechaInicio'],
        message: 'Todo vínculo PRACTICANTE_INTERNO requiere fechaInicio obligatoria.',
      });
    }
    if (!datos.fechaFin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fechaFin'],
        message: 'Todo vínculo PRACTICANTE_INTERNO requiere fechaFin obligatoria.',
      });
    }
  } else if (datos.modalidadPractica) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['modalidadPractica'],
      message: 'modalidadPractica solo aplica a vínculos de tipo PRACTICANTE_INTERNO.',
    });
  }
  if (datos.fechaFin) {
    const inicio = datos.fechaInicio ? new Date(datos.fechaInicio) : new Date();
    const fin = new Date(datos.fechaFin);
    if (Number.isNaN(fin.getTime()) || fin <= inicio) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fechaFin'],
        message: 'La fechaFin debe ser estrictamente posterior a fechaInicio.',
      });
    }
  }
});

export const registrarPersonaConVinculoSchema = z.object({
  tipoPersona: z.enum(['NATURAL']).default('NATURAL'),
  numeroDocumento: z.string().trim().min(8).max(20),
  tipoDocumentoCodigo: z.string().trim().min(2).max(15).default('DNI'),
  nombres: z.string().trim().min(2).max(120),
  apellidos: z.string().trim().min(2).max(120),
  correo: z.string().trim().email().optional().nullable(),
  telefono: z.string().trim().max(20).optional().nullable(),
  vinculo: registrarVinculoSchema,
}).strict();

export const verificarEvidenciaVinculoSchema = z.object({
  evidenciaReferencia: z.string().trim().min(5, 'Indique la referencia documental verificada (mínimo 5 caracteres).').max(250),
  observaciones: z.string().trim().max(500).optional().nullable(),
  institucionId: z.string().uuid().optional(),
}).strict();

export const validarVinculoSchema = z.object({
  fuenteValidacion: z.enum(FUENTES_VALIDACION_VINCULO),
  documentoSustento: z.string().trim().min(5, 'El documento sustento debe tener al menos 5 caracteres.').max(160),
  observaciones: z.string().trim().max(500).optional().nullable(),
  institucionId: z.string().uuid().optional(),
}).strict();

export const cambiarEstadoVinculoSchema = z.object({
  estado: z.enum(['SUSPENDIDO', 'CESADO', 'EGRESADO_HISTORICO']),
  motivoCese: z.string().trim().min(5, 'Indique el motivo institucional (mínimo 5 caracteres).').max(250),
  cerrarAsignacionesOperativasSiSinVinculoLaboral: z.boolean().default(true),
  institucionId: z.string().uuid().optional(),
}).strict();

export const vinculoParamsSchema = z.object({
  id: z.string().uuid('El identificador de usuario o persona debe ser un UUID válido.'),
  vinculoId: z.string().uuid('El identificador del vínculo debe ser un UUID válido.'),
});

function mapearFilaVinculo(row: Record<string, unknown>, fallbackUsuarioId?: string | null): VinculoInstitucionalDTO {
  const idPersona = String(row.id_persona ?? '');
  const idUsuarioRes = row.id_usuario ? String(row.id_usuario) : (fallbackUsuarioId ?? null);
  return {
    vinculoId: String(row.vinculo_id),
    idPersona,
    idUsuario: idUsuarioRes,
    institucionId: String(row.institucion_id),
    tipoVinculo: row.tipo_vinculo as TipoVinculoInstitucional,
    estado: row.estado as EstadoVinculoInstitucional,
    programaCodigo: (row.programa_codigo as string | null) ?? null,
    codigoMatriculaOModular: (row.codigo_matricula_o_modular as string | null) ?? null,
    fechaInicio: new Date(String(row.fecha_inicio)).toISOString(),
    fechaFin: row.fecha_fin ? new Date(String(row.fecha_fin)).toISOString() : null,
    fechaCese: row.fecha_cese ? new Date(String(row.fecha_cese)).toISOString() : null,
    motivoCese: (row.motivo_cese as string | null) ?? null,
    validadoPor: (row.validado_por as string | null) ?? null,
    validadoEn: row.validado_en ? new Date(String(row.validado_en)).toISOString() : null,
    fuenteValidacion: (row.fuente_validacion as FuenteValidacionVinculo | null) ?? null,
    documentoSustento: (row.documento_sustento as string | null) ?? null,
    evidenciaVerificada: row.evidencia_verificada === true,
    evidenciaReferencia: (row.evidencia_referencia as string | null) ?? null,
    evidenciaVerificadaPor: (row.evidencia_verificada_por as string | null) ?? null,
    evidenciaVerificadaEn: row.evidencia_verificada_en ? new Date(String(row.evidencia_verificada_en)).toISOString() : null,
    modalidadPractica: (row.modalidad_practica as ModalidadPracticaInterna | null) ?? null,
    areaReceptoraId: (row.area_receptora_id as string | null) ?? null,
    supervisorId: (row.supervisor_id as string | null) ?? null,
    observaciones: (row.observaciones as string | null) ?? null,
  };
}

export async function detectarEsquemaIdentidadM41(db: Conexion): Promise<EstadoEsquemaIdentidadM41> {
  const modeloActivado = esModeloIdentidadActivado();
  try {
    const res = await db.query<{
      tabla_vinculo: string | null;
      col_membresia: boolean;
      col_persona: boolean;
    }>(
      `SELECT to_regclass('sigd_auth.vinculo_institucional')::text AS tabla_vinculo,
              EXISTS (
                SELECT 1
                  FROM information_schema.columns
                 WHERE table_schema = 'sigd_auth'
                   AND table_name = 'usuario_institucion'
                   AND column_name = 'tipo_membresia'
              ) AS col_membresia,
              EXISTS (
                SELECT 1
                  FROM information_schema.columns
                 WHERE table_schema = 'sigd_auth'
                   AND table_name = 'vinculo_institucional'
                   AND column_name = 'id_persona'
              ) AS col_persona`,
    );
    const fila = res.rows[0];
    const tablaVinculo = Boolean(fila?.tabla_vinculo);
    const columnaMembresia = Boolean(fila?.col_membresia);
    const vinculoPorPersona = fila?.col_persona ?? tablaVinculo;
    return {
      disponible: tablaVinculo && columnaMembresia,
      modeloActivado,
      tablaVinculo,
      columnaMembresia,
      vinculoPorPersona,
    };
  } catch (err) {
    if (modeloActivado) {
      throw new AppError({
        status: 503,
        code: 'IDENTIDAD_ESQUEMA_NO_DISPONIBLE',
        message: 'No se pudo verificar el esquema de identidad institucional estando el modelo activado.',
        detail: err instanceof Error ? err.message : 'Error consultando esquema de identidad M41.',
      });
    }
    return {
      disponible: false,
      modeloActivado: false,
      tablaVinculo: false,
      columnaMembresia: false,
      vinculoPorPersona: false,
    };
  }
}

function exigirMigracion41Aplicada(estado: EstadoEsquemaIdentidadM41): void {
  if (!estado.disponible) {
    throw new AppError({
      status: 503,
      code: 'MIGRACION_41_PENDIENTE',
      message: 'La estructura de vínculo institucional (Migración 41) aún no ha sido aplicada en la base de datos.',
      detail: 'La migración 41 reside en backend/migraciones/pendientes/41_sigd_auth_vinculo_institucional.sql y requiere autorización de despliegue.',
    });
  }
}

export function inferirTipoMembresiaFallback(rolesActivos: readonly string[]): TipoMembresiaInstitucion {
  // Regla A2 innegociable: nunca devolver INTERNO_VALIDADO por defecto.
  const normalizados = rolesActivos.map((r) => r.trim().toUpperCase()).filter(Boolean);
  if (normalizados.length > 0 && normalizados.every((r) => r === 'CIUDADANO')) {
    return 'EXTERNO_PORTAL';
  }
  return 'SIN_CLASIFICAR';
}

export function esVinculoVigenteEnFecha(
  v: Pick<VinculoInstitucionalDTO, 'estado' | 'fechaInicio' | 'fechaFin'> &
    Partial<
      Pick<
        VinculoInstitucionalDTO,
        | 'validadoPor'
        | 'validadoEn'
        | 'fuenteValidacion'
        | 'documentoSustento'
        | 'evidenciaVerificada'
        | 'evidenciaReferencia'
        | 'evidenciaVerificadaPor'
        | 'evidenciaVerificadaEn'
      >
    >,
  ahora = new Date(),
): boolean {
  if (v.estado !== 'ACTIVO') return false;
  if (
    !v.validadoPor ||
    !v.validadoEn ||
    !v.fuenteValidacion ||
    !v.documentoSustento?.trim() ||
    v.evidenciaVerificada !== true ||
    !v.evidenciaReferencia?.trim() ||
    !v.evidenciaVerificadaPor ||
    !v.evidenciaVerificadaEn
  ) {
    return false;
  }
  const ini = new Date(v.fechaInicio);
  if (Number.isNaN(ini.getTime()) || ini > ahora) return false;
  if (v.fechaFin) {
    const fin = new Date(v.fechaFin);
    if (Number.isNaN(fin.getTime()) || fin <= ahora) return false;
  }
  return true;
}

export function esContextoCompatibleConVinculos(
  codigoContexto: string,
  vinculosActivos: readonly VinculoInstitucionalDTO[],
  ahora = new Date(),
): boolean {
  const codigo = codigoContexto.trim().toUpperCase();
  if (!codigo) return false;
  if (codigo === 'CIUDADANO' || codigo === 'PERSONAL') {
    return true;
  }
  const tiposCompatibles = VINCULOS_COMPATIBLES_POR_CONTEXTO[codigo];
  if (!tiposCompatibles || tiposCompatibles.length === 0) {
    return false;
  }
  return vinculosActivos.some(
    (v) => tiposCompatibles.includes(v.tipoVinculo) && esVinculoVigenteEnFecha(v, ahora),
  );
}

export function resolverPortalRecomendado(params: {
  rolesActivos: readonly string[];
  tieneCapacidadOperativa?: boolean;
  vinculosActivos: readonly VinculoInstitucionalDTO[];
  tipoMembresia?: TipoMembresiaInstitucion;
}): PortalRecomendado {
  const normalizados = params.rolesActivos.map((r) => r.trim().toUpperCase()).filter(Boolean);
  if (normalizados.includes('PERSONAL')) {
    return 'PORTAL_PERSONAL';
  }
  // Un DOCENTE sin roles de gestión administrativa ni capacidad operativa delegada opera
  // en Portal Personal + sus evaluaciones asignadas, no en bandeja administrativa general (B3).
  const rolesGestionAdmin = normalizados.filter(
    (r) => !['CIUDADANO', 'ESTUDIANTE', 'PERSONAL', 'DOCENTE'].includes(r),
  );
  if (rolesGestionAdmin.length > 0 || params.tieneCapacidadOperativa) {
    return 'PORTAL_ADMINISTRATIVO';
  }
  if (
    params.tipoMembresia === 'INTERNO_VALIDADO' &&
    params.vinculosActivos.some((v) => esVinculoVigenteEnFecha(v))
  ) {
    return 'PORTAL_PERSONAL';
  }
  return 'PORTAL_EXTERNO';
}

const SELECT_COLUMNAS_VINCULO = `
  v.vinculo_id::text, v.id_persona::text, v.institucion_id::text, v.tipo_vinculo, v.estado,
  v.programa_codigo, v.codigo_matricula_o_modular, v.fecha_inicio, v.fecha_fin,
  v.fecha_cese, v.motivo_cese, v.validado_por::text, v.validado_en, v.fuente_validacion,
  v.documento_sustento, v.evidencia_verificada, v.evidencia_referencia,
  v.evidencia_verificada_por::text, v.evidencia_verificada_en,
  to_jsonb(v)->>'modalidad_practica' AS modalidad_practica,
  to_jsonb(v)->>'area_receptora_id' AS area_receptora_id,
  to_jsonb(v)->>'supervisor_id' AS supervisor_id,
  v.observaciones
`;

async function resolverInstitucionSuizaId(c: Conexion): Promise<string> {
  try {
    const r = await c.query<{ institucion_id: string }>(
      `SELECT institucion_id::text FROM sigd_org.institucion WHERE codigo = 'IESTP_SUIZA' AND activo = TRUE LIMIT 1`,
    );
    if (r.rows[0]?.institucion_id) return r.rows[0].institucion_id;
  } catch {
    // Fallback canónico para entornos unitarios aislados
  }
  return INSTITUCION_ID_CANONICA_SUIZA;
}

async function obtenerCuentaYPersonaDeUsuario(
  db: Conexion,
  idUsuario: string,
): Promise<{ idUsuario: string; idPersona: string; activo: boolean; institucionId: string | null } | null> {
  const res = await db.query<{
    id_usuario: string;
    id_persona: string;
    activo: boolean;
    institucion_id: string | null;
  }>(
    `SELECT cu.id_usuario::text,
            cu.id_persona::text,
            cu.activo,
            (
              SELECT ui.institucion_id::text
                FROM sigd_auth.usuario_institucion ui
               WHERE ui.id_usuario = cu.id_usuario AND ui.activo = TRUE
               ORDER BY ui.creado_en ASC
               LIMIT 1
            ) AS institucion_id
       FROM sigd_auth.cuenta_usuario cu
      WHERE cu.id_usuario = $1::uuid
      LIMIT 1`,
    [idUsuario],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    idUsuario: row.id_usuario,
    idPersona: row.id_persona,
    activo: row.activo,
    institucionId: row.institucion_id,
  };
}

export async function obtenerResumenIdentidadParaAuth(
  db: Conexion,
  idUsuario: string,
  rolesActivos: readonly string[],
  tieneCapacidadOperativa = false,
): Promise<ResumenIdentidadInstitucional> {
  const modeloActivado = esModeloIdentidadActivado();

  if (!z.string().uuid().safeParse(idUsuario).success) {
    return {
      esquemaMigrado: false,
      modeloActivado,
      tipoMembresia: 'SIN_CLASIFICAR',
      portalRecomendado: 'PORTAL_EXTERNO',
      casillaElegible: false,
      politicaEgresadosPendiente: false,
      vinculosActivos: [],
      vinculosPendientesCount: 0,
    };
  }

  let esquema: EstadoEsquemaIdentidadM41;
  try {
    esquema = await detectarEsquemaIdentidadM41(db);
  } catch {
    if (modeloActivado) {
      // Fail-closed: con el modelo activado un error de esquema jamás reactiva permisos heredados.
      return {
        esquemaMigrado: false,
        modeloActivado: true,
        tipoMembresia: 'SIN_CLASIFICAR',
        portalRecomendado: 'PORTAL_EXTERNO',
        casillaElegible: false,
        politicaEgresadosPendiente: false,
        vinculosActivos: [],
        vinculosPendientesCount: 0,
      };
    }
    const tipoMembresia = inferirTipoMembresiaFallback(rolesActivos);
    return {
      esquemaMigrado: false,
      modeloActivado: false,
      tipoMembresia,
      portalRecomendado: resolverPortalRecomendado({
        rolesActivos,
        tieneCapacidadOperativa,
        vinculosActivos: [],
        tipoMembresia,
      }),
      casillaElegible: false,
      politicaEgresadosPendiente: false,
      vinculosActivos: [],
      vinculosPendientesCount: 0,
    };
  }

  if (!esquema.disponible) {
    if (modeloActivado) {
      return {
        esquemaMigrado: false,
        modeloActivado: true,
        tipoMembresia: 'SIN_CLASIFICAR',
        portalRecomendado: 'PORTAL_EXTERNO',
        casillaElegible: false,
        politicaEgresadosPendiente: false,
        vinculosActivos: [],
        vinculosPendientesCount: 0,
      };
    }
    const tipoMembresia = inferirTipoMembresiaFallback(rolesActivos);
    return {
      esquemaMigrado: false,
      modeloActivado: false,
      tipoMembresia,
      portalRecomendado: resolverPortalRecomendado({
        rolesActivos,
        tieneCapacidadOperativa,
        vinculosActivos: [],
        tipoMembresia,
      }),
      casillaElegible: false,
      politicaEgresadosPendiente: false,
      vinculosActivos: [],
      vinculosPendientesCount: 0,
    };
  }

  try {
    const uiRes = await db.query<{
      id_persona: string;
      institucion_id: string | null;
      tipo_membresia: TipoMembresiaInstitucion | null;
    }>(
      `SELECT cu.id_persona::text,
              ui.institucion_id::text,
              ui.tipo_membresia
         FROM sigd_auth.cuenta_usuario cu
         LEFT JOIN sigd_auth.usuario_institucion ui
           ON ui.id_usuario = cu.id_usuario AND ui.activo = TRUE
        WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
        ORDER BY ui.creado_en ASC NULLS LAST
        LIMIT 1`,
      [idUsuario],
    );

    const idPersona = uiRes.rows[0]?.id_persona ?? null;
    const institucionId = uiRes.rows[0]?.institucion_id ?? (await resolverInstitucionSuizaId(db));
    const membresiaPersistida = uiRes.rows[0]?.tipo_membresia ?? inferirTipoMembresiaFallback(rolesActivos);

    const condActivo = `v.estado = 'ACTIVO'
                  AND v.validado_por IS NOT NULL
                  AND v.validado_en IS NOT NULL
                  AND v.fuente_validacion IS NOT NULL
                  AND NULLIF(btrim(v.documento_sustento), '') IS NOT NULL
                  AND v.evidencia_verificada = TRUE
                  AND NULLIF(btrim(v.evidencia_referencia), '') IS NOT NULL
                  AND v.evidencia_verificada_por IS NOT NULL
                  AND v.evidencia_verificada_en IS NOT NULL
                  AND v.fecha_inicio <= now()
                  AND (v.fecha_fin IS NULL OR v.fecha_fin > now())`;

    const vRes = idPersona
      ? await db.query<Record<string, unknown>>(
          `SELECT ${SELECT_COLUMNAS_VINCULO}
             FROM sigd_auth.vinculo_institucional v
            WHERE v.id_persona = $1::uuid
              AND v.institucion_id = $2::uuid
              AND (
                (${condActivo})
                OR v.estado = 'PENDIENTE_VALIDACION'
              )
            ORDER BY v.creado_en DESC`,
          [idPersona, institucionId],
        )
      : { rows: [] as Record<string, unknown>[] };

    const filas = vRes.rows.map((r) => mapearFilaVinculo(r, idUsuario));
    const vinculosActivos = filas.filter((v) => v.estado === 'ACTIVO');
    const vinculosPendientesCount = filas.filter((v) => v.estado === 'PENDIENTE_VALIDACION').length;

    const tieneVinculoCasilla = vinculosActivos.some(
      (v) => TIPOS_VINCULO_INTERNO_CON_CASILLA.has(v.tipoVinculo) && esVinculoVigenteEnFecha(v),
    );
    const tieneEgresoPendiente = vinculosActivos.some(
      (v) => TIPOS_VINCULO_EGRESO_POLITICA_PENDIENTE.has(v.tipoVinculo) && esVinculoVigenteEnFecha(v),
    );

    // Protección A2: nunca reportar INTERNO_VALIDADO si no existen vínculos ACTIVO vigentes.
    const tipoMembresia: TipoMembresiaInstitucion =
      vinculosActivos.length === 0
        ? (membresiaPersistida === 'INTERNO_VALIDADO' ? 'SIN_CLASIFICAR' : membresiaPersistida)
        : (membresiaPersistida === 'INTERNO_VALIDADO' || tieneVinculoCasilla ? 'INTERNO_VALIDADO' : membresiaPersistida);

    const casillaElegible = tipoMembresia === 'INTERNO_VALIDADO' && tieneVinculoCasilla;

    return {
      esquemaMigrado: true,
      modeloActivado,
      idPersona,
      institucionId,
      tipoMembresia,
      portalRecomendado: resolverPortalRecomendado({
        rolesActivos,
        tieneCapacidadOperativa,
        vinculosActivos,
        tipoMembresia,
      }),
      casillaElegible,
      politicaEgresadosPendiente: tieneEgresoPendiente,
      vinculosActivos,
      vinculosPendientesCount,
    };
  } catch {
    if (modeloActivado) {
      return {
        esquemaMigrado: false,
        modeloActivado: true,
        tipoMembresia: 'SIN_CLASIFICAR',
        portalRecomendado: 'PORTAL_EXTERNO',
        casillaElegible: false,
        politicaEgresadosPendiente: false,
        vinculosActivos: [],
        vinculosPendientesCount: 0,
      };
    }
    const tipoMembresia = inferirTipoMembresiaFallback(rolesActivos);
    return {
      esquemaMigrado: false,
      modeloActivado: false,
      tipoMembresia,
      portalRecomendado: resolverPortalRecomendado({
        rolesActivos,
        tieneCapacidadOperativa,
        vinculosActivos: [],
        tipoMembresia,
      }),
      casillaElegible: false,
      politicaEgresadosPendiente: false,
      vinculosActivos: [],
      vinculosPendientesCount: 0,
    };
  }
}

export async function obtenerVinculosActivosUsuario(
  db: Conexion,
  idUsuario: string,
): Promise<{ esquemaMigrado: boolean; vinculosActivos: VinculoInstitucionalDTO[]; idPersona: string | null }> {
  const esquema = await detectarEsquemaIdentidadM41(db);
  if (!esquema.disponible) {
    return { esquemaMigrado: false, vinculosActivos: [], idPersona: null };
  }
  const cuenta = await obtenerCuentaYPersonaDeUsuario(db, idUsuario);
  if (!cuenta || !cuenta.activo) {
    return { esquemaMigrado: true, vinculosActivos: [], idPersona: null };
  }
  const instId = cuenta.institucionId ?? (await resolverInstitucionSuizaId(db));
  const vRes = await db.query<Record<string, unknown>>(
    `SELECT ${SELECT_COLUMNAS_VINCULO}
       FROM sigd_auth.vinculo_institucional v
      WHERE v.id_persona = $1::uuid
        AND v.institucion_id = $2::uuid
        AND v.estado = 'ACTIVO'
        AND v.validado_por IS NOT NULL
        AND v.validado_en IS NOT NULL
        AND v.fuente_validacion IS NOT NULL
        AND NULLIF(btrim(v.documento_sustento), '') IS NOT NULL
        AND v.evidencia_verificada = TRUE
        AND NULLIF(btrim(v.evidencia_referencia), '') IS NOT NULL
        AND v.evidencia_verificada_por IS NOT NULL
        AND v.evidencia_verificada_en IS NOT NULL
        AND v.fecha_inicio <= now()
        AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
      ORDER BY v.creado_en DESC`,
    [cuenta.idPersona, instId],
  );
  return {
    esquemaMigrado: true,
    idPersona: cuenta.idPersona,
    vinculosActivos: vRes.rows.map((r) => mapearFilaVinculo(r, idUsuario)),
  };
}

export async function tieneVinculoInternoActivo(
  db: Conexion,
  idUsuario: string,
  tiposPermitidos?: readonly TipoVinculoInstitucional[],
): Promise<boolean> {
  const esquema = await detectarEsquemaIdentidadM41(db);
  if (!esquema.tablaVinculo) return false;
  try {
    const res = await db.query<{ existe: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_auth.cuenta_usuario cu
           JOIN sigd_auth.vinculo_institucional v ON v.id_persona = cu.id_persona
          WHERE cu.id_usuario = $1::uuid
            AND cu.activo = TRUE
            AND v.estado = 'ACTIVO'
            AND v.validado_por IS NOT NULL
            AND v.validado_en IS NOT NULL
            AND v.fuente_validacion IS NOT NULL
            AND NULLIF(btrim(v.documento_sustento), '') IS NOT NULL
            AND v.evidencia_verificada = TRUE
            AND NULLIF(btrim(v.evidencia_referencia), '') IS NOT NULL
            AND v.evidencia_verificada_por IS NOT NULL
            AND v.evidencia_verificada_en IS NOT NULL
            AND v.fecha_inicio <= now()
            AND (v.fecha_fin IS NULL OR v.fecha_fin > now())
            AND ($2::text[] IS NULL OR v.tipo_vinculo = ANY($2::text[]))
       ) AS existe`,
      [idUsuario, tiposPermitidos && tiposPermitidos.length > 0 ? [...tiposPermitidos] : null],
    );
    return res.rows[0]?.existe === true;
  } catch {
    return false;
  }
}

/**
 * Regla A4 + Bloque A:
 * - Mientras SIGD_IDENTIDAD_MODELO_ACTIVO=false, no restringe contextos globalmente
 *   (incluso si el esquema DDL de M41 ya fue aplicado en preparación).
 * - Una vez activado SIGD_IDENTIDAD_MODELO_ACTIVO=true, cada contexto operativo se
 *   valida contra los vínculos ACTIVO vigentes; si el esquema falla o no está disponible,
 *   actúa en modo fail-closed (nunca reactiva contextos operativos heredados).
 */
export async function filtrarContextosPorIdentidad<
  T extends { codigo: string },
>(
  db: Conexion,
  idUsuario: string,
  contextos: readonly T[],
): Promise<T[]> {
  if (contextos.length === 0) return [];
  if (!esModeloIdentidadActivado()) {
    return [...contextos];
  }
  try {
    const { esquemaMigrado, vinculosActivos } = await obtenerVinculosActivosUsuario(db, idUsuario);
    if (!esquemaMigrado) {
      // Fail-closed: con el modelo activado no se reactivan contextos operativos heredados.
      return contextos.filter((ctx) => esContextoCompatibleConVinculos(ctx.codigo, []));
    }
    return contextos.filter((ctx) => esContextoCompatibleConVinculos(ctx.codigo, vinculosActivos));
  } catch {
    return contextos.filter((ctx) => esContextoCompatibleConVinculos(ctx.codigo, []));
  }
}

export async function verificarElegibilidadCasillaM41(
  db: Conexion,
  idUsuario: string,
): Promise<{
  esquemaMigrado: boolean;
  modeloActivado: boolean;
  permitido: boolean;
  motivo?: string;
  codigoError?: string;
}> {
  const modeloActivado = esModeloIdentidadActivado();

  let esquema: EstadoEsquemaIdentidadM41;
  try {
    esquema = await detectarEsquemaIdentidadM41(db);
  } catch {
    if (!modeloActivado) {
      return {
        esquemaMigrado: false,
        modeloActivado: false,
        permitido: false,
        codigoError: 'CASILLA_SOLO_INTERNO_VALIDADO',
        motivo: 'No fue posible verificar un vínculo institucional activo para acceder a la Casilla Electrónica.',
      };
    }
    return {
      esquemaMigrado: false,
      modeloActivado: true,
      permitido: false,
      codigoError: 'IDENTIDAD_ESQUEMA_NO_DISPONIBLE',
      motivo: 'El modelo de identidad institucional está activado, pero ocurrió un fallo al verificar el esquema en base de datos (fail-closed).',
    };
  }

  if (!esquema.disponible) {
    if (!modeloActivado) {
      // Solo entornos de prueba aislados sin tabla sigd_auth.vinculo_institucional
      return { esquemaMigrado: false, modeloActivado: false, permitido: true };
    }
    return {
      esquemaMigrado: false,
      modeloActivado: true,
      permitido: false,
      codigoError: 'IDENTIDAD_ESQUEMA_NO_DISPONIBLE',
      motivo: 'El modelo de identidad institucional está activado, pero el esquema de la Migración 41 no está disponible (fail-closed).',
    };
  }

  // Regla definitiva IMP-01A.4:
  // Existiendo sigd_auth.vinculo_institucional en BD, la Casilla Electrónica institucional
  // exige SIEMPRE un vínculo interno ACTIVO y vigente (sin activar SIGD_IDENTIDAD_MODELO_ACTIVO).
  // El rol CIUDADANO, el contexto PERSONAL, el correo, el usuario o el DNI NO acreditan vínculo.
  const resumen = await obtenerResumenIdentidadParaAuth(db, idUsuario, []);
  if (!resumen.esquemaMigrado) {
    return {
      esquemaMigrado: false,
      modeloActivado,
      permitido: false,
      codigoError: modeloActivado ? 'IDENTIDAD_ESQUEMA_NO_DISPONIBLE' : 'CASILLA_SOLO_INTERNO_VALIDADO',
      motivo: modeloActivado
        ? 'No fue posible validar la membresía institucional en base de datos con el modelo activado (fail-closed).'
        : 'Acceso denegado: no existe evidencia válida de vínculo institucional activo para la Casilla Electrónica.',
    };
  }
  if (!resumen.casillaElegible) {
    return {
      esquemaMigrado: true,
      modeloActivado,
      permitido: false,
      codigoError: 'CASILLA_SOLO_INTERNO_VALIDADO',
      motivo: resumen.politicaEgresadosPendiente
        ? 'La política de casilla para egresados/titulados permanece pendiente de aprobación institucional.'
        : 'Acceso denegado: La Casilla Electrónica institucional es exclusiva para miembros internos con vínculo institucional vigente. Los ciudadanos externos consultan sus trámites en Mis Expedientes y reciben comunicaciones por correo electrónico.',
    };
  }
  return { esquemaMigrado: true, modeloActivado, permitido: true };
}

async function resolverObjetivoPersonaOUsuario(
  db: Conexion,
  idPersonaOUsuario: string,
  tipoObjetivo: 'USUARIO' | 'PERSONA' = 'USUARIO',
): Promise<{
  idPersona: string;
  idUsuario: string | null;
  institucionId: string;
}> {
  const instDefault = await resolverInstitucionSuizaId(db);

  if (tipoObjetivo === 'USUARIO') {
    const cuenta = await obtenerCuentaYPersonaDeUsuario(db, idPersonaOUsuario);
    if (cuenta) {
      return {
        idPersona: cuenta.idPersona,
        idUsuario: cuenta.idUsuario,
        institucionId: cuenta.institucionId ?? instDefault,
      };
    }
  }

  const personaRes = await db.query<{
    id_persona: string;
    id_usuario: string | null;
    institucion_id: string | null;
  }>(
    `SELECT p.id_persona::text,
            cu.id_usuario::text,
            (
              SELECT ui.institucion_id::text
                FROM sigd_auth.usuario_institucion ui
               WHERE ui.id_usuario = cu.id_usuario AND ui.activo = TRUE
               ORDER BY ui.creado_en ASC
               LIMIT 1
            ) AS institucion_id
       FROM sigd_auth.persona p
       LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = p.id_persona
      WHERE p.id_persona = $1::uuid
      LIMIT 1`,
    [idPersonaOUsuario],
  );

  if (personaRes.rows.length === 1) {
    return {
      idPersona: personaRes.rows[0].id_persona,
      idUsuario: personaRes.rows[0].id_usuario,
      institucionId: personaRes.rows[0].institucion_id ?? instDefault,
    };
  }

  throw new NotFoundError({
    message: tipoObjetivo === 'PERSONA'
      ? 'La persona institucional indicada no existe.'
      : 'La cuenta o persona institucional indicada no existe.',
  });
}

export async function consultarIdentidadUsuarioAdmin(
  db: Conexion,
  idUsuarioOPersona: string,
  tipoObjetivo: 'USUARIO' | 'PERSONA' = 'USUARIO',
): Promise<IdentidadInstitucionalCompleta> {
  if (!z.string().uuid().safeParse(idUsuarioOPersona).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const esquema = await detectarEsquemaIdentidadM41(db);
  if (!esquema.disponible) {
    const rolesRes = tipoObjetivo === 'USUARIO'
      ? await db.query<{ codigo: string }>(
          `SELECT r.codigo
             FROM sigd_org.usuario_rol ur
             JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
            WHERE ur.id_usuario = $1::uuid
              AND ur.vigente_desde <= now()
              AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
          [idUsuarioOPersona],
        ).catch(() => ({ rows: [] as Array<{ codigo: string }> }))
      : { rows: [] as Array<{ codigo: string }> };

    return {
      esquemaMigrado: false,
      modeloActivado: esModeloIdentidadActivado(),
      idPersona: tipoObjetivo === 'PERSONA' ? idUsuarioOPersona : null,
      idUsuario: tipoObjetivo === 'USUARIO' ? idUsuarioOPersona : null,
      tieneCuenta: tipoObjetivo === 'USUARIO',
      institucionId: INSTITUCION_ID_CANONICA_SUIZA,
      tipoMembresia: inferirTipoMembresiaFallback(rolesRes.rows.map((r) => r.codigo)),
      clasificadoEn: null,
      motivoClasificacion: 'Migración 41 aún no aplicada en base de datos.',
      vinculos: [],
    };
  }

  const objetivo = await resolverObjetivoPersonaOUsuario(db, idUsuarioOPersona, tipoObjetivo);

  let tipoMembresia: TipoMembresiaInstitucion = 'SIN_CLASIFICAR';
  let clasificadoEn: string | null = null;
  let motivoClasificacion: string | null = null;

  if (objetivo.idUsuario) {
    const uiRes = await db.query<{
      tipo_membresia: TipoMembresiaInstitucion;
      clasificado_en: string | null;
      motivo_clasificacion: string | null;
    }>(
      `SELECT tipo_membresia, clasificado_en::text, motivo_clasificacion
         FROM sigd_auth.usuario_institucion
        WHERE id_usuario = $1::uuid AND institucion_id = $2::uuid
        LIMIT 1`,
      [objetivo.idUsuario, objetivo.institucionId],
    );
    tipoMembresia = uiRes.rows[0]?.tipo_membresia ?? 'SIN_CLASIFICAR';
    clasificadoEn = uiRes.rows[0]?.clasificado_en ?? null;
    motivoClasificacion = uiRes.rows[0]?.motivo_clasificacion ?? null;
  }

  const vRes = await db.query<Record<string, unknown>>(
    `SELECT ${SELECT_COLUMNAS_VINCULO}
       FROM sigd_auth.vinculo_institucional v
      WHERE v.id_persona = $1::uuid
        AND v.institucion_id = $2::uuid
      ORDER BY v.creado_en DESC`,
    [objetivo.idPersona, objetivo.institucionId],
  );

  return {
    esquemaMigrado: true,
    modeloActivado: esModeloIdentidadActivado(),
    idPersona: objetivo.idPersona,
    idUsuario: objetivo.idUsuario,
    tieneCuenta: Boolean(objetivo.idUsuario),
    institucionId: objetivo.institucionId,
    tipoMembresia,
    clasificadoEn,
    motivoClasificacion,
    vinculos: vRes.rows.map((r) => mapearFilaVinculo(r, objetivo.idUsuario)),
  };
}

async function verificarScopeInstitucionalActor(
  db: Conexion,
  actorId: string,
  institucionObjetivoId: string,
): Promise<{ idPersonaActor: string; idDocumentoActor: string | null }> {
  const actorRes = await db.query<{
    id_persona: string;
    id_documento?: string | null;
    misma_institucion: boolean;
  }>(
    `SELECT cu.id_persona::text,
            (SELECT p.id_documento FROM sigd_auth.persona p WHERE p.id_persona = cu.id_persona LIMIT 1) AS id_documento,
            EXISTS (
              SELECT 1
                FROM sigd_auth.usuario_institucion ui
               WHERE ui.id_usuario = cu.id_usuario
                 AND ui.institucion_id = $2::uuid
                 AND ui.activo = TRUE
            ) AS misma_institucion
       FROM sigd_auth.cuenta_usuario cu
      WHERE cu.id_usuario = $1::uuid AND cu.activo = TRUE
      LIMIT 1`,
    [actorId, institucionObjetivoId],
  );
  if (actorRes.rows.length !== 1) {
    throw new ForbiddenError({ message: 'Cuenta del operador institucional inactiva o inexistente.' });
  }
  if (!actorRes.rows[0].misma_institucion) {
    throw new AppError({
      status: 403,
      code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO',
      message: 'Operación denegada entre instituciones distintas.',
      detail: 'El operador no pertenece de forma activa a la institución titular del vínculo.',
    });
  }
  return {
    idPersonaActor: actorRes.rows[0].id_persona,
    idDocumentoActor: actorRes.rows[0].id_documento ?? null,
  };
}

async function exigirNoAutovalidacionPersona(
  db: Conexion,
  idPersonaActor: string,
  idPersonaObjetivo: string,
  idDocumentoActor: string | null,
): Promise<void> {
  if (idPersonaActor === idPersonaObjetivo) {
    throw new AppError({
      status: 403,
      code: 'AUTOVALIDACION_PROHIBIDA',
      message: 'Está prohibida la verificación, validación o modificación de vínculo sobre la propia persona (incluso mediante otra cuenta).',
    });
  }
  if (idDocumentoActor) {
    try {
      const docObj = await db.query<{ mismo_doc: boolean }>(
        `SELECT EXISTS (
           SELECT 1
             FROM sigd_auth.persona p
            WHERE p.id_persona = $1::uuid
              AND p.id_documento = $2
         ) AS mismo_doc`,
        [idPersonaObjetivo, idDocumentoActor],
      );
      if (docObj.rows[0]?.mismo_doc === true) {
        throw new AppError({
          status: 403,
          code: 'AUTOVALIDACION_PROHIBIDA',
          message: 'Está prohibida la autovalidación mediante una cuenta o registro civil alternativo de la misma persona.',
        });
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
    }
  }
}

/**
 * Paso 1 (A1 + A3): Registro de solicitud de vínculo en estado PENDIENTE_VALIDACION
 * asociado a id_persona + institucion_id (con o sin cuenta de usuario).
 */
export async function registrarVinculoPendiente(
  pool: Pool,
  idPersonaOUsuario: string,
  payloadRaw: unknown,
  actorId: string,
  tipoObjetivo: 'USUARIO' | 'PERSONA' = 'USUARIO',
): Promise<VinculoInstitucionalDTO> {
  if (payloadRaw && typeof payloadRaw === 'object' && 'tipoVinculo' in payloadRaw) {
    validarNoPostulante((payloadRaw as { tipoVinculo?: unknown }).tipoVinculo);
  }
  const datos = registrarVinculoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaIdentidadM41(pool);
  exigirMigracion41Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const objetivo = await resolverObjetivoPersonaOUsuario(client, idPersonaOUsuario, tipoObjetivo);
    const institucionId = datos.institucionId ?? objetivo.institucionId;
    if (datos.institucionId && datos.institucionId !== objetivo.institucionId && objetivo.idUsuario) {
      throw new AppError({
        status: 403,
        code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO',
        message: 'La institución solicitada no corresponde a la membresía institucional de la cuenta.',
      });
    }

    await verificarScopeInstitucionalActor(client, actorId, institucionId);

    const lockPersona = await client.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.persona WHERE id_persona = $1::uuid FOR UPDATE`,
      [objetivo.idPersona],
    );
    if (lockPersona.rows.length !== 1) {
      throw new NotFoundError({ message: 'La identidad civil de persona no existe.' });
    }

    if (objetivo.idUsuario) {
      await client.query(
        `INSERT INTO sigd_auth.usuario_institucion (id_usuario, institucion_id, activo, tipo_membresia)
         VALUES ($1::uuid, $2::uuid, TRUE, 'SIN_CLASIFICAR')
         ON CONFLICT (id_usuario, institucion_id) DO NOTHING`,
        [objetivo.idUsuario, institucionId],
      );
    }

    const esPracticante = datos.tipoVinculo === 'PRACTICANTE_INTERNO';
    if (esPracticante) {
      const areaRes = await client.query<{ area_id: string; vigente: boolean; institucion_id: string }>(
        `SELECT area_id::text, vigente, institucion_id::text
           FROM sigd_org.area
          WHERE area_id = $1::uuid
          LIMIT 1`,
        [datos.areaReceptoraId],
      );
      if (areaRes.rows.length !== 1 || !areaRes.rows[0].vigente || areaRes.rows[0].institucion_id !== institucionId) {
        throw new AppError({
          status: 422,
          code: 'AREA_RECEPTORA_INVALIDA',
          message: 'El área receptora indicada no existe, está inactiva o pertenece a otra institución.',
        });
      }

      const supRes = await client.query<{ activo: boolean; misma_inst: boolean; habilitado_institucional: boolean }>(
        `SELECT cu.activo,
                EXISTS (
                  SELECT 1 FROM sigd_auth.usuario_institucion ui
                   WHERE ui.id_usuario = cu.id_usuario AND ui.institucion_id = $2::uuid AND ui.activo = TRUE
                ) AS misma_inst,
                (
                  EXISTS (
                    SELECT 1 FROM sigd_org.usuario_rol ur
                    JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                   WHERE ur.id_usuario = cu.id_usuario
                     AND ur.vigente_desde <= now()
                     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                     AND r.codigo NOT IN ('CIUDADANO', 'ESTUDIANTE')
                  )
                  OR EXISTS (
                    SELECT 1 FROM sigd_org.asignacion_personal ap
                   WHERE ap.id_usuario = cu.id_usuario
                     AND ap.institucion_id = $2::uuid
                     AND ap.vigente_desde <= now()
                     AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
                  )
                ) AS habilitado_institucional
           FROM sigd_auth.cuenta_usuario cu
          WHERE cu.id_usuario = $1::uuid
          LIMIT 1`,
        [datos.supervisorId, institucionId],
      );
      const sup = supRes.rows[0];
      if (!sup || !sup.activo || !sup.misma_inst || !sup.habilitado_institucional) {
        throw new AppError({
          status: 422,
          code: 'SUPERVISOR_NO_HABILITADO',
          message: 'El supervisor indicado no existe, está inactivo, pertenece a otra institución o no posee habilitación institucional vigente.',
        });
      }
    }
    const insertado = esPracticante
      ? await client.query<Record<string, unknown>>(
          `INSERT INTO sigd_auth.vinculo_institucional (
             id_persona, institucion_id, tipo_vinculo, estado,
             programa_codigo, codigo_matricula_o_modular,
             fecha_inicio, fecha_fin, modalidad_practica, area_receptora_id, supervisor_id, observaciones, creado_por
           )
           VALUES ($1::uuid, $2::uuid, $3, 'PENDIENTE_VALIDACION', $4, $5, COALESCE($6::timestamptz, now()), $7::timestamptz, $8, $9::uuid, $10::uuid, $11, $12::uuid)
           RETURNING vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
                     programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
                     fecha_cese, motivo_cese, validado_por::text, validado_en, fuente_validacion,
                     documento_sustento, evidencia_verificada, evidencia_referencia,
                     evidencia_verificada_por::text, evidencia_verificada_en,
                     modalidad_practica, area_receptora_id::text, supervisor_id::text, observaciones`,
          [
            objetivo.idPersona,
            institucionId,
            datos.tipoVinculo,
            datos.programaCodigo ?? null,
            datos.codigoMatriculaOModular ?? null,
            datos.fechaInicio ?? null,
            datos.fechaFin ?? null,
            datos.modalidadPractica ?? null,
            datos.areaReceptoraId ?? null,
            datos.supervisorId ?? null,
            datos.observaciones ?? null,
            actorId,
          ],
        )
      : await client.query<Record<string, unknown>>(
          `INSERT INTO sigd_auth.vinculo_institucional (
             id_persona, institucion_id, tipo_vinculo, estado,
             programa_codigo, codigo_matricula_o_modular,
             fecha_inicio, fecha_fin, observaciones, creado_por
           )
           VALUES ($1::uuid, $2::uuid, $3, 'PENDIENTE_VALIDACION', $4, $5, COALESCE($6::timestamptz, now()), $7::timestamptz, $8, $9::uuid)
           RETURNING vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
                     programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
                     fecha_cese, motivo_cese, validado_por::text, validado_en, fuente_validacion,
                     documento_sustento, evidencia_verificada, evidencia_referencia,
                     evidencia_verificada_por::text, evidencia_verificada_en, observaciones`,
          [
            objetivo.idPersona,
            institucionId,
            datos.tipoVinculo,
            datos.programaCodigo ?? null,
            datos.codigoMatriculaOModular ?? null,
            datos.fechaInicio ?? null,
            datos.fechaFin ?? null,
            datos.observaciones ?? null,
            actorId,
          ],
        );

    const vinculo = mapearFilaVinculo(insertado.rows[0], objetivo.idUsuario);
    await registrarMutacion(client, {
      esquema: 'sigd_auth',
      tabla: 'vinculo_institucional',
      operacion: 'INSERT',
      usuario_id: actorId,
      datos_despues: { ...vinculo, reglaSinInternoPorDefecto: true },
    });

    await client.query('COMMIT');
    return vinculo;
  } catch (err) {
    await client.query('ROLLBACK');
    const pg = err as { code?: string };
    if (pg?.code === '23505') {
      throw new ConflictError({
        code: 'VINCULO_DUPLICADO',
        detail: 'Ya existe un vínculo pendiente o activo equivalente para esta persona e institución.',
      });
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Alta controlada de persona con vínculo pendiente sin crear cuenta de usuario (A1).
 * Si la persona ya existe por (tipo, numero_documento), reutiliza su id_persona sin duplicarla.
 */
export async function registrarPersonaConVinculoPendiente(
  pool: Pool,
  payloadRaw: unknown,
  actorId: string,
): Promise<{ idPersona: string; personaReutilizada: boolean; vinculo: VinculoInstitucionalDTO }> {
  if (payloadRaw && typeof payloadRaw === 'object' && 'vinculo' in payloadRaw) {
    const v = (payloadRaw as { vinculo?: unknown }).vinculo;
    if (v && typeof v === 'object' && 'tipoVinculo' in v) {
      validarNoPostulante((v as { tipoVinculo?: unknown }).tipoVinculo, 'vinculo.tipoVinculo');
    }
  }
  const datos = registrarPersonaConVinculoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaIdentidadM41(pool);
  exigirMigracion41Aplicada(esquema);

  const client = await pool.connect();
  let idPersona = '';
  let personaReutilizada = false;

  try {
    await client.query('BEGIN');
    const instId = datos.vinculo.institucionId ?? (await resolverInstitucionSuizaId(client));
    await verificarScopeInstitucionalActor(client, actorId, instId);

    const existente = await client.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.persona WHERE tipo = $1 AND id_documento = $2 FOR UPDATE`,
      [datos.tipoPersona, datos.numeroDocumento],
    );

    if (existente.rows[0]?.id_persona) {
      idPersona = existente.rows[0].id_persona;
      personaReutilizada = true;
    } else {
      const nueva = await client.query<{ id_persona: string }>(
        `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ($1, $2) RETURNING id_persona::text`,
        [datos.tipoPersona, datos.numeroDocumento],
      );
      idPersona = nueva.rows[0].id_persona;
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
         VALUES ($1::uuid, $2, $3, $4, $5, $6)
         ON CONFLICT (id_persona) DO NOTHING`,
        [
          idPersona,
          datos.nombres,
          datos.apellidos,
          `${datos.nombres} ${datos.apellidos}`.trim(),
          datos.correo ?? null,
          datos.telefono ?? null,
        ],
      );
      await client.query(
        `INSERT INTO sigd_auth.persona_documento_historial (id_persona, id_documento, tipo_documento, origen)
         SELECT $1::uuid, $2::varchar, td.id_tipo_documento, 'MANUAL'
           FROM sigd_auth.tipos_documento td
          WHERE td.codigo = $3
         ON CONFLICT DO NOTHING`,
        [idPersona, datos.numeroDocumento, datos.tipoDocumentoCodigo],
      );
    }

    const insertado = await client.query<Record<string, unknown>>(
      `INSERT INTO sigd_auth.vinculo_institucional (
         id_persona, institucion_id, tipo_vinculo, estado,
         programa_codigo, codigo_matricula_o_modular,
         fecha_inicio, fecha_fin, observaciones, creado_por
       )
       VALUES ($1::uuid, $2::uuid, $3, 'PENDIENTE_VALIDACION', $4, $5, COALESCE($6::timestamptz, now()), $7::timestamptz, $8, $9::uuid)
       RETURNING vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
                 programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
                 fecha_cese, motivo_cese, validado_por::text, validado_en, fuente_validacion,
                 documento_sustento, evidencia_verificada, evidencia_referencia,
                 evidencia_verificada_por::text, evidencia_verificada_en, observaciones`,
      [
        idPersona,
        instId,
        datos.vinculo.tipoVinculo,
        datos.vinculo.programaCodigo ?? null,
        datos.vinculo.codigoMatriculaOModular ?? null,
        datos.vinculo.fechaInicio ?? null,
        datos.vinculo.fechaFin ?? null,
        datos.vinculo.observaciones ?? null,
        actorId,
      ],
    );

    const vinculo = mapearFilaVinculo(insertado.rows[0], null);
    await registrarMutacion(client, {
      esquema: 'sigd_auth',
      tabla: 'vinculo_institucional',
      operacion: 'INSERT',
      usuario_id: actorId,
      datos_despues: { ...vinculo, sinCuenta: true, personaReutilizada },
    });

    await client.query('COMMIT');
    return { idPersona, personaReutilizada, vinculo };
  } catch (err) {
    await client.query('ROLLBACK');
    const pg = err as { code?: string };
    if (pg?.code === '23505') {
      throw new ConflictError({
        code: 'VINCULO_DUPLICADO',
        detail: 'Ya existe un vínculo equivalente registrado para esa persona.',
      });
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Paso 2 (A3): Verificación previa de evidencia documental, separada de la validación institucional definitiva.
 * No promueve el estado a ACTIVO ni otorga INTERNO_VALIDADO.
 */
export async function verificarEvidenciaVinculo(
  pool: Pool,
  idPersonaOUsuario: string,
  vinculoId: string,
  payloadRaw: unknown,
  actorId: string,
  tipoObjetivo: 'USUARIO' | 'PERSONA' = 'USUARIO',
): Promise<VinculoInstitucionalDTO> {
  const datos = verificarEvidenciaVinculoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaIdentidadM41(pool);
  exigirMigracion41Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const objetivo = await resolverObjetivoPersonaOUsuario(client, idPersonaOUsuario, tipoObjetivo);

    const actualRes = await client.query<Record<string, unknown>>(
      `SELECT ${SELECT_COLUMNAS_VINCULO}
         FROM sigd_auth.vinculo_institucional v
        WHERE v.vinculo_id = $1::uuid AND v.id_persona = $2::uuid
          FOR UPDATE`,
      [vinculoId, objetivo.idPersona],
    );
    if (actualRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'El vínculo institucional indicado no existe para esta identidad.' });
    }
    const filaActual = actualRes.rows[0];
    const institucionVinculo = String(filaActual.institucion_id);
    if (datos.institucionId && datos.institucionId !== institucionVinculo) {
      throw new AppError({
        status: 403,
        code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO',
        message: 'La institución solicitada no coincide con la institución del vínculo.',
      });
    }

    const { idPersonaActor, idDocumentoActor } = await verificarScopeInstitucionalActor(client, actorId, institucionVinculo);
    await exigirNoAutovalidacionPersona(client, idPersonaActor, objetivo.idPersona, idDocumentoActor);

    const actualizadoRes = await client.query<Record<string, unknown>>(
      `UPDATE sigd_auth.vinculo_institucional
          SET evidencia_verificada = TRUE,
              evidencia_referencia = $3,
              evidencia_verificada_por = $4::uuid,
              evidencia_verificada_en = now(),
              observaciones = COALESCE($5, observaciones),
              actualizado_en = now()
        WHERE vinculo_id = $1::uuid AND id_persona = $2::uuid
       RETURNING vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
                 programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
                 fecha_cese, motivo_cese, validado_por::text, validado_en, fuente_validacion,
                 documento_sustento, evidencia_verificada, evidencia_referencia,
                 evidencia_verificada_por::text, evidencia_verificada_en, observaciones`,
      [vinculoId, objetivo.idPersona, datos.evidenciaReferencia, actorId, datos.observaciones ?? null],
    );

    const vinculo = mapearFilaVinculo(actualizadoRes.rows[0], objetivo.idUsuario);
    await registrarMutacion(client, {
      esquema: 'sigd_auth',
      tabla: 'vinculo_institucional',
      operacion: 'UPDATE',
      usuario_id: actorId,
      datos_antes: { evidenciaVerificada: filaActual.evidencia_verificada },
      datos_despues: vinculo,
    });
    await client.query('COMMIT');
    return vinculo;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Paso 3 (A3): Validación institucional autorizada.
 * - ADMIN_USUARIOS genérico NO autoriza validar pertenencia institucional.
 * - Reutiliza el motor RBAC exigiendo el permiso formal PERMISO_VALIDACION_VINCULO_INSTITUCIONAL
 *   (no concedido por defecto hasta aprobación institucional).
 * - Impide autovalidación y acceso entre instituciones.
 */
export async function validarVinculoInstitucional(
  pool: Pool,
  idPersonaOUsuario: string,
  vinculoId: string,
  payloadRaw: unknown,
  actorId: string,
  tipoObjetivo: 'USUARIO' | 'PERSONA' = 'USUARIO',
  contextoActorId?: string | null,
  sesionContexto?: { sid?: string | null; tv?: number | null },
): Promise<VinculoInstitucionalDTO> {
  const autorizacionActor = await obtenerAutorizacionCuenta(
    pool,
    actorId,
    contextoActorId,
    sesionContexto?.sid,
    sesionContexto?.tv,
  );
  const tieneAutoridadValidacion = Boolean(
    autorizacionActor &&
    !autorizacionActor.contextoRevocado &&
    !autorizacionActor.requiereSeleccionContexto &&
    autorizacionActor.permisos.some((p) => p.codigo === PERMISO_VALIDACION_VINCULO_INSTITUCIONAL),
  );
  if (!tieneAutoridadValidacion) {
    throw new AppError({
      status: 403,
      code: 'AUTORIDAD_VALIDACION_NO_CONFIGURADA',
      message: 'Validación institucional denegada: la cuenta no dispone de la autoridad formal aprobada.',
      detail: `Administrar cuentas (ADMIN_USUARIOS) no autoriza aprobar vínculos institucionales. Se requiere la facultad ${PERMISO_VALIDACION_VINCULO_INSTITUCIONAL} en un contexto vigente.`,
    });
  }

  const datos = validarVinculoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaIdentidadM41(pool);
  exigirMigracion41Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const objetivo = await resolverObjetivoPersonaOUsuario(client, idPersonaOUsuario, tipoObjetivo);

    const actualRes = await client.query<Record<string, unknown>>(
      `SELECT vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
              programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
              evidencia_verificada, evidencia_referencia,
              evidencia_verificada_por::text, evidencia_verificada_en,
              to_jsonb(vinculo_institucional)->>'modalidad_practica' AS modalidad_practica,
              to_jsonb(vinculo_institucional)->>'area_receptora_id' AS area_receptora_id,
              to_jsonb(vinculo_institucional)->>'supervisor_id' AS supervisor_id
         FROM sigd_auth.vinculo_institucional
        WHERE vinculo_id = $1::uuid AND id_persona = $2::uuid
          FOR UPDATE`,
      [vinculoId, objetivo.idPersona],
    );
    if (actualRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'El vínculo institucional indicado no existe para esta persona.' });
    }

    const filaActual = actualRes.rows[0];
    const institucionVinculo = String(filaActual.institucion_id);
    const tipoVinculoActual = filaActual.tipo_vinculo as TipoVinculoInstitucional;
    const modalidadPracticaActual = (filaActual.modalidad_practica as ModalidadPracticaInterna | null) ?? null;
    await exigirCompetenciaValidacionVinculo(client, autorizacionActor, tipoVinculoActual, modalidadPracticaActual);

    if (datos.institucionId && datos.institucionId !== institucionVinculo) {
      throw new AppError({
        status: 403,
        code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO',
        message: 'La institución indicada en la solicitud no coincide con el vínculo.',
      });
    }

    const { idPersonaActor, idDocumentoActor } = await verificarScopeInstitucionalActor(client, actorId, institucionVinculo);
    await exigirNoAutovalidacionPersona(client, idPersonaActor, objetivo.idPersona, idDocumentoActor);

    if (filaActual.estado === 'CESADO' || filaActual.estado === 'EGRESADO_HISTORICO') {
      throw new ConflictError({
        code: 'VINCULO_CERRADO',
        detail: `No se puede validar directamente un vínculo en estado ${String(filaActual.estado)}; registre un nuevo vínculo institucional.`,
      });
    }
    if (
      filaActual.evidencia_verificada !== true ||
      !String(filaActual.evidencia_referencia ?? '').trim() ||
      !filaActual.evidencia_verificada_por ||
      !filaActual.evidencia_verificada_en
    ) {
      throw new ConflictError({
        code: 'EVIDENCIA_NO_VERIFICADA',
        detail: 'No se puede activar el vínculo institucional sin verificación previa completa de la evidencia (evidencia_verificada, referencia, verificador y fecha).',
      });
    }
    if (filaActual.tipo_vinculo === 'DOCENTE_CONTRATADO') {
      const fin = filaActual.fecha_fin ? new Date(String(filaActual.fecha_fin)) : null;
      if (!fin || fin <= new Date()) {
        throw new ConflictError({
          code: 'CONTRATO_DOCENTE_VENCIDO',
          detail: 'Un vínculo DOCENTE_CONTRATADO requiere fechaFin vigente mayor a la fecha actual para validarse como ACTIVO.',
        });
      }
    }
    if (filaActual.tipo_vinculo === 'PRACTICANTE_INTERNO') {
      const fin = filaActual.fecha_fin ? new Date(String(filaActual.fecha_fin)) : null;
      if (!fin || fin <= new Date()) {
        throw new ConflictError({
          code: 'PRACTICA_INTERNA_VENCIDA',
          detail: 'Un vínculo PRACTICANTE_INTERNO requiere fechaFin vigente mayor a la fecha actual para validarse como ACTIVO.',
        });
      }
      if (!filaActual.area_receptora_id || !filaActual.supervisor_id) {
        throw new ConflictError({
          code: 'PRACTICA_INTERNA_INCOMPLETA',
          detail: 'Un vínculo PRACTICANTE_INTERNO requiere área receptora y supervisor formalmente registrados.',
        });
      }
    }

    const actualizadoRes = await client.query<Record<string, unknown>>(
      `UPDATE sigd_auth.vinculo_institucional
          SET estado = 'ACTIVO',
              validado_por = $3::uuid,
              validado_en = now(),
              fuente_validacion = $4,
              documento_sustento = $5,
              fecha_cese = NULL,
              motivo_cese = NULL,
              cesado_por = NULL,
              observaciones = COALESCE($6, observaciones),
              actualizado_en = now()
        WHERE vinculo_id = $1::uuid AND id_persona = $2::uuid
       RETURNING vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
                 programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
                 fecha_cese, motivo_cese, validado_por::text, validado_en, fuente_validacion,
                 documento_sustento, evidencia_verificada, evidencia_referencia,
                 evidencia_verificada_por::text, evidencia_verificada_en,
                 to_jsonb(vinculo_institucional)->>'modalidad_practica' AS modalidad_practica,
                 to_jsonb(vinculo_institucional)->>'area_receptora_id' AS area_receptora_id,
                 to_jsonb(vinculo_institucional)->>'supervisor_id' AS supervisor_id,
                 observaciones`,
      [
        vinculoId,
        objetivo.idPersona,
        actorId,
        datos.fuenteValidacion,
        datos.documentoSustento,
        datos.observaciones ?? null,
      ],
    );

    if (objetivo.idUsuario && TIPOS_VINCULO_INTERNO_CON_CASILLA.has(tipoVinculoActual)) {
      await client.query(
        `UPDATE sigd_auth.usuario_institucion
            SET tipo_membresia = 'INTERNO_VALIDADO',
                clasificado_por = $3::uuid,
                clasificado_en = now(),
                motivo_clasificacion = $4
          WHERE id_usuario = $1::uuid AND institucion_id = $2::uuid`,
        [
          objetivo.idUsuario,
          institucionVinculo,
          actorId,
          `Validación formal (${datos.fuenteValidacion}): ${datos.documentoSustento}`,
        ],
      );
    }

    const vinculo = mapearFilaVinculo(actualizadoRes.rows[0], objetivo.idUsuario);
    await registrarMutacion(client, {
      esquema: 'sigd_auth',
      tabla: 'vinculo_institucional',
      operacion: 'UPDATE',
      usuario_id: actorId,
      datos_antes: { estado: filaActual.estado },
      datos_despues: { ...vinculo, tipoMembresia: objetivo.idUsuario ? 'INTERNO_VALIDADO' : 'PERSONA_SIN_CUENTA' },
    });

    if (objetivo.idUsuario) {
      await client.query(
        `INSERT INTO sigd_auth.auditoria_usuarios (correlation_id, id_usuario, operacion, detalle)
         VALUES ($1::uuid, $2::uuid, 'VALIDAR_VINCULO_INSTITUCIONAL', $3::jsonb)`,
        [
          crypto.randomUUID(),
          objetivo.idUsuario,
          JSON.stringify({
            vinculoId,
            idPersona: objetivo.idPersona,
            tipoVinculo: vinculo.tipoVinculo,
            fuenteValidacion: datos.fuenteValidacion,
            documentoSustento: datos.documentoSustento,
            actorId,
          }),
        ],
      );
    }

    await client.query('COMMIT');
    return vinculo;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function cambiarEstadoVinculoInstitucional(
  pool: Pool,
  idPersonaOUsuario: string,
  vinculoId: string,
  payloadRaw: unknown,
  actorId: string,
  tipoObjetivo: 'USUARIO' | 'PERSONA' = 'USUARIO',
  contextoActorId?: string | null,
  sesionContexto?: { sid?: string | null; tv?: number | null },
): Promise<VinculoInstitucionalDTO> {
  const autorizacionActor = await obtenerAutorizacionCuenta(
    pool,
    actorId,
    contextoActorId,
    sesionContexto?.sid,
    sesionContexto?.tv,
  );
  const tieneAutoridadValidacion = Boolean(
    autorizacionActor &&
    !autorizacionActor.contextoRevocado &&
    !autorizacionActor.requiereSeleccionContexto &&
    autorizacionActor.permisos.some((p) => p.codigo === PERMISO_VALIDACION_VINCULO_INSTITUCIONAL),
  );
  if (!tieneAutoridadValidacion) {
    throw new AppError({
      status: 403,
      code: 'AUTORIDAD_VALIDACION_NO_CONFIGURADA',
      message: 'Cambio de estado de vínculo denegado: la cuenta no dispone de la autoridad formal aprobada.',
      detail: `Se requiere la facultad ${PERMISO_VALIDACION_VINCULO_INSTITUCIONAL} en un contexto vigente.`,
    });
  }

  const datos = cambiarEstadoVinculoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaIdentidadM41(pool);
  exigirMigracion41Aplicada(esquema);

  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const objetivo = await resolverObjetivoPersonaOUsuario(client, idPersonaOUsuario, tipoObjetivo);

    const actualRes = await client.query<Record<string, unknown>>(
      `SELECT vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
              to_jsonb(vinculo_institucional)->>'modalidad_practica' AS modalidad_practica
         FROM sigd_auth.vinculo_institucional
        WHERE vinculo_id = $1::uuid AND id_persona = $2::uuid
          FOR UPDATE`,
      [vinculoId, objetivo.idPersona],
    );
    if (actualRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'El vínculo institucional indicado no existe para esta persona.' });
    }
    const anterior = actualRes.rows[0];
    const institucionVinculo = String(anterior.institucion_id);
    const tipoVinculoAnterior = anterior.tipo_vinculo as TipoVinculoInstitucional;
    const modalidadAnterior = (anterior.modalidad_practica as ModalidadPracticaInterna | null) ?? null;
    await exigirCompetenciaValidacionVinculo(client, autorizacionActor, tipoVinculoAnterior, modalidadAnterior);

    if (datos.institucionId && datos.institucionId !== institucionVinculo) {
      throw new AppError({
        status: 403,
        code: 'ACCESO_ENTRE_INSTITUCIONES_DENEGADO',
        message: 'La institución indicada no coincide con el vínculo institucional.',
      });
    }
    const { idPersonaActor, idDocumentoActor } = await verificarScopeInstitucionalActor(client, actorId, institucionVinculo);
    await exigirNoAutovalidacionPersona(client, idPersonaActor, objetivo.idPersona, idDocumentoActor);

    const actualizadoRes = await client.query<Record<string, unknown>>(
      `UPDATE sigd_auth.vinculo_institucional
          SET estado = $3::text,
              fecha_cese = CASE WHEN $3::text IN ('CESADO', 'SUSPENDIDO') THEN now() ELSE fecha_cese END,
              motivo_cese = $4,
              cesado_por = CASE WHEN $3::text IN ('CESADO', 'SUSPENDIDO') THEN $5::uuid ELSE cesado_por END,
              actualizado_en = now()
        WHERE vinculo_id = $1::uuid AND id_persona = $2::uuid
       RETURNING vinculo_id::text, id_persona::text, institucion_id::text, tipo_vinculo, estado,
                 programa_codigo, codigo_matricula_o_modular, fecha_inicio, fecha_fin,
                 fecha_cese, motivo_cese, validado_por::text, validado_en, fuente_validacion,
                 documento_sustento, evidencia_verificada, evidencia_referencia,
                 evidencia_verificada_por::text, evidencia_verificada_en, observaciones`,
      [vinculoId, objetivo.idPersona, datos.estado, datos.motivoCese, actorId],
    );

    const restantesRes = await client.query<{ tipo_vinculo: TipoVinculoInstitucional }>(
      `SELECT tipo_vinculo
         FROM sigd_auth.vinculo_institucional
        WHERE id_persona = $1::uuid
          AND institucion_id = $2::uuid
          AND estado = 'ACTIVO'
          AND validado_por IS NOT NULL
          AND fecha_inicio <= now()
          AND (fecha_fin IS NULL OR fecha_fin > now())`,
      [objetivo.idPersona, institucionVinculo],
    );

    const tiposRestantes = new Set(restantesRes.rows.map((r) => r.tipo_vinculo));
    const totalActivos = restantesRes.rows.length;

    // Regla A4 corregida (revocación estrictamente selectiva por dependencia causal):
    // 1. Cesar un vínculo que nunca estuvo ACTIVO (p. ej. PENDIENTE_VALIDACION) jamás cierra
    //    roles operativos, capacidades ni asignaciones independientes.
    // 2. Al suspender o cesar un vínculo ACTIVO, únicamente se retiran roles/capacidades que
    //    dependen explícitamente del tipo de vínculo cesado (tipoVinculoAnterior) y que dejan
    //    de tener otro vínculo ACTIVO compatible en tiposRestantes.
    // 3. Una asignación laboral (asignacion_personal) únicamente se cierra si el vínculo cesado
    //    era un vínculo laboral operativo (nunca por un vínculo académico como EGRESADO/ESTUDIANTE)
    //    y no subsiste ningún otro vínculo laboral activo.
    const eraVinculoActivo = String(anterior.estado) === 'ACTIVO';
    const esVinculoLaboralCesado =
      VINCULOS_LABORALES_OPERATIVOS.has(tipoVinculoAnterior) &&
      !(tipoVinculoAnterior === 'PRACTICANTE_INTERNO' && modalidadAnterior === 'ACADEMICA');

    if (objetivo.idUsuario && datos.cerrarAsignacionesOperativasSiSinVinculoLaboral) {
      if (eraVinculoActivo) {
        const codigosDependientesDelVinculoCesado = Object.entries(VINCULOS_COMPATIBLES_POR_CONTEXTO)
          .filter(([codigo, tiposPermitidos]) =>
            codigo !== 'CIUDADANO' &&
            codigo !== 'PERSONAL' &&
            tiposPermitidos.includes(tipoVinculoAnterior) &&
            !tiposPermitidos.some((t) => tiposRestantes.has(t)),
          )
          .map(([codigo]) => codigo);

        if (codigosDependientesDelVinculoCesado.length > 0) {
          const rolesCompatiblesConservar = Object.entries(VINCULOS_COMPATIBLES_POR_CONTEXTO)
            .filter(([codigo, tiposPermitidos]) =>
              codigo === 'CIUDADANO' ||
              codigo === 'PERSONAL' ||
              tiposPermitidos.some((t) => tiposRestantes.has(t)),
            )
            .map(([codigo]) => codigo);

          await client.query(
            `UPDATE sigd_org.usuario_rol ur
                SET vigente_hasta = now()
               FROM sigd_org.rol_sistema r
              WHERE ur.rol_id = r.rol_id
                AND ur.id_usuario = $1::uuid
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                AND NOT (r.codigo = ANY($2::text[]))
                AND r.codigo = ANY($3::text[])`,
            [objetivo.idUsuario, rolesCompatiblesConservar, codigosDependientesDelVinculoCesado],
          );

          await client.query(
            `UPDATE sigd_org.usuario_capacidad uc
                SET activo = FALSE,
                    vigente_hasta = now(),
                    desactivado_por = $2::uuid,
                    desactivado_en = now(),
                    motivo_desactivacion = $3
               FROM sigd_org.capacidad_sistema cs
              WHERE uc.id_capacidad = cs.id_capacidad
                AND uc.id_usuario = $1::uuid
                AND uc.activo = TRUE
                AND cs.codigo = ANY($4::text[])`,
            [objetivo.idUsuario, actorId, datos.motivoCese, codigosDependientesDelVinculoCesado],
          );
        }

        const laboralesActivos = [...tiposRestantes].filter((t) => VINCULOS_LABORALES_OPERATIVOS.has(t)).length;
        if (esVinculoLaboralCesado && laboralesActivos === 0) {
          await client.query(
            `UPDATE sigd_org.asignacion_personal
                SET vigente_hasta = now()
              WHERE id_usuario = $1::uuid AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
            [objetivo.idUsuario],
          );
        }

        if (totalActivos === 0) {
          await client.query(
            `UPDATE sigd_auth.usuario_institucion ui
                SET tipo_membresia = CASE
                      WHEN EXISTS (
                        SELECT 1 FROM sigd_org.usuario_rol ur
                        JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
                        WHERE ur.id_usuario = ui.id_usuario
                          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
                          AND r.codigo = 'CIUDADANO'
                      ) THEN 'EXTERNO_PORTAL'
                      ELSE 'SIN_CLASIFICAR'
                    END,
                    clasificado_por = $3::uuid,
                    clasificado_en = now(),
                    motivo_clasificacion = $4
              WHERE ui.id_usuario = $1::uuid AND ui.institucion_id = $2::uuid`,
            [objetivo.idUsuario, institucionVinculo, actorId, `Cese/suspensión de vínculo (${datos.estado}): ${datos.motivoCese}`],
          );
        }
      }

      // Política B (M47): revocar sesiones y rotar token_version para que los tokens reflejen
      // exactamente los contextos y elegibilidad vigentes.
      await revocarSesionesYRotarTokenVersion(client, objetivo.idUsuario);
    }

    const vinculo = mapearFilaVinculo(actualizadoRes.rows[0], objetivo.idUsuario);
    await registrarMutacion(client, {
      esquema: 'sigd_auth',
      tabla: 'vinculo_institucional',
      operacion: 'UPDATE',
      usuario_id: actorId,
      datos_antes: { estado: anterior.estado },
      datos_despues: vinculo,
    });

    await client.query('COMMIT');
    return vinculo;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Regla B4 reutilizable: Ningún funcionario puede evaluar, calificar, aprobar,
 * proyectar, derivar, rechazar o firmar su propio expediente.
 */
export async function exigirNoAutoActuacionSobreExpedientePropio(
  db: Conexion,
  actorId: string,
  expedienteId: string,
  accion = 'actuar administrativamente sobre',
): Promise<void> {
  if (!z.string().uuid().safeParse(actorId).success || !z.string().uuid().safeParse(expedienteId).success) {
    throw new ForbiddenError({
      detail: 'Identidad o expediente inválido para validar ausencia de conflicto de intereses.',
    });
  }
  const res = await db.query<{
    cuenta_valida: boolean;
    expediente_existe: boolean;
    es_propio: boolean;
  }>(
    `SELECT
       EXISTS (
         SELECT 1
           FROM sigd_auth.cuenta_usuario cu
          WHERE cu.id_usuario = $1::uuid
            AND cu.activo = TRUE
       ) AS cuenta_valida,
       (
         EXISTS (SELECT 1 FROM sigd_tra.expediente te_ex WHERE te_ex.expediente_id = $2::uuid)
         OR EXISTS (SELECT 1 FROM sigd_doc.expediente de_ex WHERE de_ex.expediente_id = $2::uuid)
         OR EXISTS (SELECT 1 FROM sigd_tra.vinculacion_expediente_cuenta vec_ex WHERE vec_ex.expediente_id = $2::uuid)
       ) AS expediente_existe,
       EXISTS (
         SELECT 1
           FROM sigd_auth.cuenta_usuario cu
           LEFT JOIN sigd_auth.persona p_actor ON p_actor.id_persona = cu.id_persona
           LEFT JOIN sigd_tra.expediente te ON te.expediente_id = $2::uuid
           LEFT JOIN sigd_doc.expediente de ON de.expediente_id = $2::uuid
           LEFT JOIN sigd_auth.persona p_te ON p_te.id_persona = te.solicitante_id
           LEFT JOIN sigd_auth.persona p_de ON p_de.id_persona = de.solicitante_id
          WHERE cu.id_usuario = $1::uuid
            AND (
              cu.id_persona = te.solicitante_id
              OR cu.id_persona = de.solicitante_id
              OR (
                p_actor.id_documento IS NOT NULL
                AND (
                  (p_te.id_documento IS NOT NULL AND p_te.tipo = p_actor.tipo AND p_te.id_documento = p_actor.id_documento)
                  OR (p_de.id_documento IS NOT NULL AND p_de.tipo = p_actor.tipo AND p_de.id_documento = p_actor.id_documento)
                )
              )
              OR EXISTS (
                SELECT 1
                  FROM sigd_tra.vinculacion_expediente_cuenta vec
                  LEFT JOIN sigd_auth.cuenta_usuario cu_vec ON cu_vec.id_usuario = vec.id_usuario
                 WHERE vec.expediente_id = $2::uuid
                   AND vec.estado = 'APROBADA'
                   AND (
                     vec.id_usuario = cu.id_usuario
                     OR (cu.id_persona IS NOT NULL AND (vec.id_persona = cu.id_persona OR cu_vec.id_persona = cu.id_persona))
                   )
              )
            )
       ) AS es_propio`,
    [actorId, expedienteId],
  );
  if (res.rows.length !== 1 || res.rows[0]?.cuenta_valida !== true) {
    throw new ForbiddenError({
      detail: 'No es posible verificar la identidad activa del funcionario frente a conflictos de intereses.',
    });
  }
  if (res.rows[0]?.expediente_existe !== true) {
    throw new NotFoundError({
      message: 'El expediente especificado no existe para validar conflicto de intereses.',
    });
  }
  if (res.rows[0]?.es_propio === true) {
    throw new AppError({
      status: 403,
      code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
      message: `Conflicto de interés: no está autorizado a ${accion} su propio expediente.`,
      detail: 'Un funcionario debe usar su contexto personal como solicitante y abstenerse de intervenir operativamente sobre su propio trámite.',
    });
  }
}
