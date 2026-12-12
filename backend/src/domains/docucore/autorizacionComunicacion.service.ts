import { ForbiddenError } from '../../shared/domain/errors/index.js';
import type {
  EstadoComunicacion,
  EstadoDestinatario,
  FinalidadComunicacion,
  NivelActuacionComunicacion,
  RolDestinatario,
} from './comunicacion.types.js';
import {
  obtenerPoliticaComunicacionDocumental,
  type PoliticaComunicacionDocumental,
} from './politicasComunicacion.service.js';

// ============================================================================
// Matriz de 16 facultades diferenciadas de comunicación institucional (§13)
// ============================================================================
export const FACULTADES_COMUNICACION = [
  'ELABORAR',
  'REVISAR',
  'APROBAR',
  'FIRMAR',
  'ENVIAR',
  'RECIBIR',
  'DESCARGAR_DOCUMENTO',
  'DESCARGAR_ANEXO',
  'CONFIRMAR_RECEPCION',
  'INICIAR_ATENCION',
  'RESPONDER',
  'REGISTRAR_CUMPLIMIENTO',
  'CONFIRMAR_CONFORMIDAD',
  'FINALIZAR',
  'ARCHIVAR',
  'SUSTITUIR',
] as const;

export type FacultadComunicacion = (typeof FACULTADES_COMUNICACION)[number];

export interface ActorComunicacionContexto {
  usuarioId: string;
  contextoId: string | null;
  contextoEsPersonal: boolean;
  contextoRevocado: boolean;
  requiereSeleccionContexto: boolean;
  /** Roles del sistema provenientes de PostgreSQL (nunca del cliente) */
  roles: readonly string[];
  /** Capacidades operativas vigentes (p. ej. GESTOR_APOYO_AREA) */
  capacidades: readonly string[];
  /** Permisos explícitos vigentes (p. ej. DOCUMENTO_EDITAR, FIRMA_FIRMAR, COMUNICACION_SUPERVISAR) */
  permisos: readonly Array<{ codigo: string; ambito: string; areaId: string | null }>[number][];
  /** Dependencia orgánica activa en el contexto actual */
  areaActivaId: string | null;
  areaActivaCodigo: string | null;
  /** Cargo real vigente en la dependencia activa (p. ej. SECRETARIA_APOYO, RESP_ABAST, DOCENTE) */
  cargoCodigo: string | null;
  cargoNombre: string | null;
  /** Asignación laboral/operativa vigente en la dependencia activa */
  tieneAsignacionVigenteEnArea: boolean;
  /** Condición efectiva de autoridad en la dependencia activa (titular, encargado o delegado) */
  esTitularArea: boolean;
  esEncargadoArea: boolean;
  tieneDelegacionVigente: boolean;
  /** Aislamiento de cuentas temporales de firma DEMO */
  esCuentaTemporalFirmaDemo: boolean;
  /** Permiso explícito de supervisión o auditoría documental (nunca derivado de EXPEDIENTE_LEER) */
  tienePermisoAuditoriaComunicacion?: boolean;
}

export interface ContextoObjetoComunicacion {
  tipoCodigo: string;
  nivelActuacion?: NivelActuacionComunicacion;
  finalidad?: FinalidadComunicacion;
  esActuacionExcepcional?: boolean;
  areaEmisoraId: string;
  creadoPorUsuarioId?: string | null;
  enviadoPorUsuarioId?: string | null;
  estadoComunicacion?: EstadoComunicacion | null;
  /** Datos de la entrega específica cuando el actor consulta/opera como destinatario */
  entregaDestino?: {
    areaDestinoId: string;
    usuarioDestinoId: string | null;
    esEnvioNominado: boolean;
    rolDestinatario: RolDestinatario;
    estadoDestinatario: EstadoDestinatario;
  } | null;
  /** Indicador explícito si el documento es una prueba sintética DEMO aislada */
  esDocumentoSinteticoDemo?: boolean;
}

export interface ResultadoAutorizacionComunicacion {
  autorizado: boolean;
  codigoMotivo: string;
  detalle: string;
  esAutoridadCompetente: boolean;
  esPersonalOperativoAutorizado: boolean;
  politicaAplicada: PoliticaComunicacionDocumental;
}

const ROLES_BLOQUEADOS_COMUNICACION = new Set(['CIUDADANO', 'ESTUDIANTE', 'ADMINISTRADOR', 'PERSONAL']);
const ROLES_AUTORIDAD_INSTITUCIONAL = new Set([
  'DIRECTOR',
  'JEFE_UNIDAD_ACADEMICA',
  'COORDINADOR_AREA',
  'SECRETARIO',
]);
const ROLES_OPERATIVOS_INSTITUCIONALES = new Set([
  'DIRECTOR',
  'JEFE_UNIDAD_ACADEMICA',
  'COORDINADOR_AREA',
  'SECRETARIO',
  'MESA_PARTES',
  'TESORERO',
  'DOCENTE',
  'CAJERO',
  'SUPERVISOR_TESORERIA',
]);
const CARGOS_AUTORIDAD = new Set([
  'DIR_GEN',
  'JEFE_UA',
  'JEFE_ADM',
  'JEFE_UBE',
  'JEFE_UFC',
  'JEFE_UI',
  'SEC_ACAD',
  'COORDINADOR_ACADEMICO',
  'COORD_CAL',
  'RESP_ABAST',
  'RESP_TI',
  'RESP_PER',
  'RESP_PAT',
  'RESP_SG',
  'RESP_CP',
  'TESORERO',
]);

/**
 * Determina si el actor cuenta con condición de autoridad efectiva en su dependencia activa.
 * Pertenecer a una dependencia como apoyo/docente/técnico NO concede automáticamente facultades de autoridad.
 */
export function esAutoridadCompetenteEnDependencia(actor: ActorComunicacionContexto): boolean {
  if (actor.esTitularArea || actor.esEncargadoArea || actor.tieneDelegacionVigente) {
    return true;
  }
  if (actor.cargoCodigo && CARGOS_AUTORIDAD.has(actor.cargoCodigo.toUpperCase())) {
    return actor.tieneAsignacionVigenteEnArea;
  }
  return actor.roles.some((r) => ROLES_AUTORIDAD_INSTITUCIONAL.has(r));
}

/**
 * Determina si el actor es personal institucional operativo habilitado para participar
 * en comunicaciones de su dependencia (incluyendo secretarias, asistentes, docentes, técnicos,
 * personal de Abastecimiento, TI, Tesorería, coordinadores, jefes y directivos) SIN depender
 * de permisos legacy EXPEDIENTE_*.
 */
export function esPersonalOperativoInstitucionalHabilitado(actor: ActorComunicacionContexto): boolean {
  if (actor.roles.some((r) => ROLES_BLOQUEADOS_COMUNICACION.has(r))) {
    return false;
  }
  if (actor.tieneAsignacionVigenteEnArea && actor.areaActivaId !== null) {
    return true;
  }
  if (actor.capacidades.includes('GESTOR_APOYO_AREA') && actor.areaActivaId !== null) {
    return true;
  }
  return actor.roles.some((r) => ROLES_OPERATIVOS_INSTITUCIONALES.has(r));
}

/**
 * Servicio centralizado de autorización para las 16 facultades de comunicación institucional.
 * Reglas de seguridad obligatorias (§13 y §15):
 * 1. Rechaza contexto PERSONAL, revocado, pendiente de selección o roles CIUDADANO/ESTUDIANTE/ADMINISTRADOR.
 * 2. NUNCA otorga acceso global por `EXPEDIENTE_LEER` global.
 * 3. Aísla cuentas temporales de firma DEMO (`esCuentaTemporalFirmaDemo`).
 * 4. Verifica pertenencia efectiva al área emisora o destinataria; un trabajador no puede actuar
 *    desde una dependencia no autorizada.
 * 5. Respeta envíos nominados a una persona específica (`esEnvioNominado = true`).
 * 6. Distingue autonomía operativa (secretaria/asistente/docente/técnico) de facultades de autoridad.
 */
export function evaluarAutorizacionComunicacion(
  actor: ActorComunicacionContexto,
  facultad: FacultadComunicacion,
  objeto: ContextoObjetoComunicacion,
): ResultadoAutorizacionComunicacion {
  const politica = obtenerPoliticaComunicacionDocumental(objeto.tipoCodigo, {
    finalidad: objeto.finalidad,
    esActuacionExcepcional: objeto.esActuacionExcepcional,
  });

  const esAutoridad = esAutoridadCompetenteEnDependencia(actor);
  const esOperativo = esPersonalOperativoInstitucionalHabilitado(actor);
  const esDirector = actor.roles.includes('DIRECTOR') || actor.cargoCodigo?.toUpperCase() === 'DIR_GEN';

  const denegar = (codigoMotivo: string, detalle: string): ResultadoAutorizacionComunicacion => ({
    autorizado: false,
    codigoMotivo,
    detalle,
    esAutoridadCompetente: esAutoridad,
    esPersonalOperativoAutorizado: esOperativo,
    politicaAplicada: politica,
  });

  const permitir = (codigoMotivo: string, detalle: string): ResultadoAutorizacionComunicacion => ({
    autorizado: true,
    codigoMotivo,
    detalle,
    esAutoridadCompetente: esAutoridad,
    esPersonalOperativoAutorizado: esOperativo,
    politicaAplicada: politica,
  });

  // 1. Integridad del contexto institucional
  if (actor.contextoRevocado) {
    return denegar('CONTEXTO_REVOCADO', 'El contexto institucional activo fue revocado o perdió vigencia.');
  }
  if (actor.contextoEsPersonal || actor.requiereSeleccionContexto) {
    return denegar(
      'CONTEXTO_OPERATIVO_REQUERIDO',
      'Debe seleccionar un contexto institucional operativo vigente (no PERSONAL) para gestionar comunicaciones.',
    );
  }
  if (actor.roles.some((r) => ROLES_BLOQUEADOS_COMUNICACION.has(r))) {
    return denegar(
      'ROL_SIN_ALCANCE_COMUNICACION',
      'El perfil actual no tiene alcance para operar comunicaciones internas institucionales.',
    );
  }
  if (!esOperativo) {
    return denegar(
      'SIN_ASIGNACION_OPERATIVA_VIGENTE',
      'No cuenta con una asignación institucional vigente que habilite operaciones de comunicación.',
    );
  }

  // 2. Aislamiento estricto de cuentas temporales DEMO
  if (actor.esCuentaTemporalFirmaDemo) {
    if (!objeto.esDocumentoSinteticoDemo) {
      return denegar(
        'AISLAMIENTO_DEMO_ESTRICTO',
        'Las cuentas temporales de prueba DEMO no pueden acceder ni operar sobre comunicaciones institucionales reales.',
      );
    }
    if (['ENVIAR', 'APROBAR', 'FINALIZAR', 'SUSTITUIR'].includes(facultad)) {
      return denegar(
        'CUENTA_DEMO_NO_REPRESENTA_AUTORIDAD',
        'Las cuentas temporales DEMO no pueden emitir, aprobar, finalizar ni sustituir comunicaciones institucionales.',
      );
    }
  }

  // 3. Relación del actor con el documento/comunicación (sin acceso global por EXPEDIENTE_LEER)
  const perteneceAreaEmisora =
    actor.areaActivaId !== null && actor.areaActivaId === objeto.areaEmisoraId;
  const esCreadorOEmisor =
    actor.usuarioId === objeto.creadoPorUsuarioId || actor.usuarioId === objeto.enviadoPorUsuarioId;

  const entrega = objeto.entregaDestino ?? null;
  const perteneceAreaDestinataria =
    entrega !== null && actor.areaActivaId !== null && actor.areaActivaId === entrega.areaDestinoId;
  const esDestinatarioNominado =
    entrega !== null &&
    entrega.esEnvioNominado &&
    entrega.usuarioDestinoId !== null &&
    entrega.usuarioDestinoId === actor.usuarioId;
  const bloqueadoPorNominacionAjena =
    entrega !== null &&
    entrega.esEnvioNominado &&
    entrega.usuarioDestinoId !== null &&
    entrega.usuarioDestinoId !== actor.usuarioId;

  const tieneAuditoriaExplicita =
    actor.tienePermisoAuditoriaComunicacion === true ||
    actor.permisos.some((p) => p.codigo === 'COMUNICACION_AUDITAR' || p.codigo === 'COMUNICACION_SUPERVISAR');

  // 4. Evaluación específica por facultad
  switch (facultad) {
    case 'ELABORAR': {
      if (!perteneceAreaEmisora) {
        return denegar(
          'DEPENDENCIA_EMISORA_NO_AUTORIZADA',
          'No puede elaborar documentos a nombre de una dependencia distinta a su contexto institucional activo.',
        );
      }
      if (!politica.puedeElaborarPersonalOperativo && !esAutoridad) {
        return denegar(
          'FACULTAD_ELABORACION_RESERVADA',
          `La elaboración de ${politica.tipoCodigo} requiere facultad de autoridad competente.`,
        );
      }
      return permitir('ELABORACION_AUTORIZADA', 'Personal institucional vigente habilitado para elaborar el documento en su dependencia.');
    }

    case 'REVISAR': {
      if (!perteneceAreaEmisora && !esDirector) {
        return denegar('DEPENDENCIA_NO_AUTORIZADA', 'Solo personal autorizado de la dependencia emisora puede revisar el documento.');
      }
      return permitir('REVISION_AUTORIZADA', 'Revisión habilitada dentro del alcance de la dependencia.');
    }

    case 'APROBAR': {
      if (!perteneceAreaEmisora && !esDirector) {
        return denegar('DEPENDENCIA_NO_AUTORIZADA', 'No pertenece a la dependencia competente para aprobar este documento.');
      }
      if (!esAutoridad && !esDirector) {
        return denegar(
          'AUTORIDAD_REQUERIDA_APROBACION',
          'La aprobación institucional requiere condición de autoridad, encargado o delegación vigente.',
        );
      }
      return permitir('APROBACION_AUTORIZADA', 'Autoridad competente habilitada para aprobar el documento.');
    }

    case 'FIRMAR': {
      if (politica.tipoCodigo === 'RESOLUCION_DIRECTORAL' && !esDirector) {
        return denegar(
          'FIRMA_EXCLUSIVA_DIRECTOR',
          `La firma de ${politica.tipoCodigo} corresponde exclusivamente a Dirección General.`,
        );
      }
      if (!perteneceAreaEmisora && !esDirector) {
        return denegar('DEPENDENCIA_NO_AUTORIZADA', 'No puede firmar un documento desde una dependencia no autorizada.');
      }
      const tienePermisoFirma = actor.permisos.some((p) => p.codigo === 'FIRMA_FIRMAR' || p.codigo === 'RESOLUCION_FIRMAR');
      if (politica.exigeAutoridadParaEnvio && !esAutoridad && !tienePermisoFirma) {
        return denegar(
          'AUTORIDAD_REQUERIDA_FIRMA',
          `La firma de ${politica.tipoCodigo} requiere autoridad competente o facultad expresa de firma.`,
        );
      }
      return permitir('FIRMA_AUTORIZADA', 'Actor habilitado para suscribir el documento conforme a su competencia.');
    }

    case 'ENVIAR': {
      if (!perteneceAreaEmisora) {
        return denegar(
          'DEPENDENCIA_EMISORA_NO_AUTORIZADA',
          'Solo personal vigente de la dependencia emisora puede distribuir esta comunicación.',
        );
      }
      if (
        !politica.permiteAutogestionOperativaSinJefe &&
        politica.nivelActuacionPorDefecto === 'OPERATIVO' &&
        !esAutoridad
      ) {
        return denegar(
          'APROBACION_SUPERIOR_REQUERIDA',
          'Esta actuación operativa excepcional requiere autorización superior antes de su envío.',
        );
      }
      if (politica.exigeAutoridadParaEnvio && !esAutoridad) {
        return denegar(
          'AUTORIDAD_REQUERIDA_ENVIO',
          `El envío de ${politica.tipoCodigo} requiere facultad de autoridad competente; un trabajador de apoyo no puede emitir disposiciones directivas por cuenta propia.`,
        );
      }
      return permitir('ENVIO_AUTORIZADO', 'Actor habilitado para enviar la comunicación institucional.');
    }

    case 'RECIBIR':
    case 'DESCARGAR_DOCUMENTO':
    case 'DESCARGAR_ANEXO': {
      if (perteneceAreaEmisora || esCreadorOEmisor) {
        return permitir('ACCESO_REMITENTE', 'Acceso permitido como dependencia emisora o creador del documento.');
      }
      if (perteneceAreaDestinataria && (!bloqueadoPorNominacionAjena || esAutoridad)) {
        return permitir('ACCESO_DESTINATARIO', 'Acceso permitido como destinatario formal de la comunicación.');
      }
      if (esDestinatarioNominado) {
        return permitir('ACCESO_DESTINATARIO_NOMINADO', 'Acceso permitido como destinatario personal nominado.');
      }
      if (tieneAuditoriaExplicita) {
        return permitir('ACCESO_AUDITORIA_EXPLICITA', 'Acceso permitido por facultad explícita de supervisión/auditoría.');
      }
      return denegar(
        'AISLAMIENTO_DEPENDENCIA_AJENA',
        'No cuenta con autorización para consultar ni descargar comunicaciones de otras dependencias.',
      );
    }

    case 'CONFIRMAR_RECEPCION':
    case 'INICIAR_ATENCION':
    case 'RESPONDER':
    case 'REGISTRAR_CUMPLIMIENTO': {
      if (!entrega) {
        return denegar('ENTREGA_NO_ESPECIFICADA', 'Se requiere una entrega destinataria válida para ejecutar esta actuación.');
      }
      if (bloqueadoPorNominacionAjena) {
        return denegar(
          'ENVIO_NOMINADO_NO_REASIGNABLE',
          'Esta comunicación fue dirigida nominativamente a una persona específica y no puede atenderse ni reasignarse silenciosamente por otro usuario.',
        );
      }
      if (!perteneceAreaDestinataria && !esDestinatarioNominado) {
        return denegar(
          'DEPENDENCIA_DESTINO_NO_AUTORIZADA',
          'Solo personal vigente de la dependencia destinataria puede confirmar recepción, atender o responder esta comunicación.',
        );
      }
      if (
        entrega.rolDestinatario === 'COPIA' &&
        (facultad === 'INICIAR_ATENCION' || facultad === 'REGISTRAR_CUMPLIMIENTO')
      ) {
        return denegar(
          'COPIA_SOLO_CONOCIMIENTO',
          'Un destinatario en copia solo registra toma de conocimiento; no le corresponde ejecutar cumplimiento principal.',
        );
      }
      return permitir('ACTUACION_DESTINATARIO_AUTORIZADA', 'Personal operativo de la dependencia destinataria habilitado para gestionar la entrega.');
    }

    case 'CONFIRMAR_CONFORMIDAD': {
      if (!perteneceAreaEmisora && !esCreadorOEmisor) {
        return denegar(
          'SOLO_DEPENDENCIA_SOLICITANTE',
          'La conformidad de atención debe ser registrada por el solicitante o personal autorizado de la dependencia emisora.',
        );
      }
      return permitir('CONFORMIDAD_AUTORIZADA', 'Dependencia remitente habilitada para confirmar conformidad de la atención.');
    }

    case 'FINALIZAR':
    case 'ARCHIVAR': {
      if (objeto.finalidad === 'PARA_CONOCIMIENTO' && perteneceAreaDestinataria && !bloqueadoPorNominacionAjena) {
        return permitir('CIERRE_CONOCIMIENTO_AUTORIZADO', 'Destinatario habilitado para concluir o archivar su copia informativa.');
      }
      if (!perteneceAreaEmisora) {
        return denegar(
          'FINALIZACION_RESERVADA_EMISOR',
          'Solo la dependencia emisora (o destinatario para su propio archivo informativo) puede finalizar o archivar la comunicación.',
        );
      }
      if (politica.exigeAutoridadParaEnvio && !esAutoridad) {
        return denegar(
          'AUTORIDAD_REQUERIDA_CIERRE',
          `La finalización de comunicaciones de tipo ${politica.tipoCodigo} requiere autoridad competente.`,
        );
      }
      return permitir('CIERRE_AUTORIZADO', 'Actor habilitado para finalizar o archivar la comunicación.');
    }

    case 'SUSTITUIR': {
      if (!perteneceAreaEmisora && !esDirector) {
        return denegar(
          'SUSTITUCION_RESERVADA_EMISOR',
          'Solo la autoridad competente de la dependencia emisora o Dirección General puede sustituir un documento distribuido.',
        );
      }
      if (!esAutoridad && !esDirector) {
        return denegar(
          'AUTORIDAD_REQUERIDA_SUSTITUCION',
          'La sustitución de un documento ya distribuido requiere facultad expresa de autoridad competente.',
        );
      }
      return permitir('SUSTITUCION_AUTORIZADA', 'Autoridad competente habilitada para sustituir el documento distribuido.');
    }
  }
}

export function exigirAutorizacionComunicacion(
  actor: ActorComunicacionContexto,
  facultad: FacultadComunicacion,
  objeto: ContextoObjetoComunicacion,
): ResultadoAutorizacionComunicacion {
  const resultado = evaluarAutorizacionComunicacion(actor, facultad, objeto);
  if (!resultado.autorizado) {
    throw new ForbiddenError({
      message: resultado.detalle,
      detail: `${resultado.detalle} [${resultado.codigoMotivo}]`,
    });
  }
  return resultado;
}
