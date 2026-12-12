import type {
  FinalidadComunicacion,
  NivelActuacionComunicacion,
  RolDestinatario,
} from './comunicacion.types.js';

// ============================================================================
// 1. Política documental de revisión, aprobación, firma y autonomía operativa
// ============================================================================
export interface PoliticaComunicacionDocumental {
  tipoCodigo: string;
  nivelActuacionPorDefecto: NivelActuacionComunicacion;
  puedeElaborarPersonalOperativo: boolean;
  permiteAutogestionOperativaSinJefe: boolean;
  requiereRevision: boolean;
  requiereAprobacion: boolean;
  requiereFirmaDigital: boolean;
  permiteConfirmacionAutenticadaOperativa: boolean;
  exigeAutoridadParaEnvio: boolean;
  requiereConformidadRemitentePorDefecto: boolean;
  admiteItemsEstructurados: boolean;
  admiteComunicacionHorizontalDirecta: boolean;
  reglaEscalamientoSuperior: string;
}

const POLITICAS_BASE: Readonly<Record<string, PoliticaComunicacionDocumental>> = {
  // Operativos con autonomía del personal autorizado (sin cuello de botella en jefatura)
  SOLICITUD_INTERNA: {
    tipoCodigo: 'SOLICITUD_INTERNA',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: true,
    admiteItemsEstructurados: true,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior:
      'Escala a coordinación/jefatura solo cuando el requerimiento sea excepcional, implique presupuesto extraordinario o requiera autorización especial.',
  },
  REQUERIMIENTO_MATERIALES: {
    tipoCodigo: 'REQUERIMIENTO_MATERIALES',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: true,
    admiteItemsEstructurados: true,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior:
      'Entregas ordinarias (p. ej. agua, útiles, insumos) se tramitan directamente entre la dependencia solicitante y Abastecimiento. Bienes mayores o excedentes requieren aprobación superior.',
  },
  PROVEIDO_DERIVACION: {
    tipoCodigo: 'PROVEIDO_DERIVACION',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Solo registra derivación con sustento; no sustituye actos resolutivos ni disposiciones directivas.',
  },
  DOCUMENTO_ENTREGA: {
    tipoCodigo: 'DOCUMENTO_ENTREGA',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: true,
    admiteItemsEstructurados: true,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Sustenta la entrega material o documental por el personal operativo responsable.',
  },
  PAPELETA_ENTREGA: {
    tipoCodigo: 'PAPELETA_ENTREGA',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: true,
    admiteItemsEstructurados: true,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Requiere visto bueno de jefatura inmediata cuando se trate de salida de personal en comisión.',
  },
  ACUSE_RECEPCION: {
    tipoCodigo: 'ACUSE_RECEPCION',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'No requiere escalamiento superior.',
  },

  // Técnicos / Especializados
  INFORME: {
    tipoCodigo: 'INFORME',
    nivelActuacionPorDefecto: 'TECNICO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: true,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior:
      'El especialista, docente o técnico competente puede elaborar y suscribir su informe técnico; requiere aprobación superior solo si la finalidad es directiva o compromete presupuesto/política institucional.',
  },
  DICTAMEN: {
    tipoCodigo: 'DICTAMEN',
    nivelActuacionPorDefecto: 'TECNICO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Requiere evaluación especializada y firma digital de la autoridad o comité técnico competente.',
  },
  ACTA: {
    tipoCodigo: 'ACTA',
    nivelActuacionPorDefecto: 'TECNICO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Requiere firmas de los participantes competentes.',
  },

  // Comunicaciones formales y Directivas
  MEMORANDUM: {
    tipoCodigo: 'MEMORANDUM',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior:
      'Puede redactarlo personal de apoyo, pero la firma digital y envío formal corresponden a la autoridad o encargado competente de la dependencia emisora.',
  },
  MEMORANDUM_MULTIPLE: {
    tipoCodigo: 'MEMORANDUM_MULTIPLE',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior:
      'Disposición múltiple reservada a autoridades con alcance funcional o jerárquico sobre las dependencias destinatarias.',
  },
  CARTA: {
    tipoCodigo: 'CARTA',
    nivelActuacionPorDefecto: 'TECNICO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Comunicación formal interna o externa suscrita por quien la emite según competencia.',
  },
  OFICIO: {
    tipoCodigo: 'OFICIO',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Representación oficial externa reservada a Dirección General o autoridad delegada.',
  },
  OFICIO_MULTIPLE: {
    tipoCodigo: 'OFICIO_MULTIPLE',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Representación oficial externa múltiple reservada a Dirección General o autoridad delegada.',
  },
  RESOLUCION_DIRECTORAL: {
    tipoCodigo: 'RESOLUCION_DIRECTORAL',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Competencia exclusiva de Dirección General.',
  },
  AUTORIZACION_ALQUILER: {
    tipoCodigo: 'AUTORIZACION_ALQUILER',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: true,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Competencia de Unidad Administrativa / área competente previa verificación administrativa y Tesorería.',
  },
  CONSTANCIA: {
    tipoCodigo: 'CONSTANCIA',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Certificación académica/administrativa con firma digital obligatoria.',
  },
  CONSTANCIA_EXPEDITO: {
    tipoCodigo: 'CONSTANCIA_EXPEDITO',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Exclusivamente académica (titulación); nunca usar para solicitudes de materiales.',
  },
  CERTIFICADO: {
    tipoCodigo: 'CERTIFICADO',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Certificación institucional con aprobación y firma digital obligatoria.',
  },
  CERTIFICADO_ESTUDIOS: {
    tipoCodigo: 'CERTIFICADO_ESTUDIOS',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Certificación académica oficial gestionada por Secretaría Académica; requiere firma digital del Coordinador del Programa de Estudios (Orden 1) y Director General (Orden 2).',
  },
  CERTIFICADO_IDIOMAS: {
    tipoCodigo: 'CERTIFICADO_IDIOMAS',
    nivelActuacionPorDefecto: 'DIRECTIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: false,
    reglaEscalamientoSuperior: 'Certificación de idioma extranjero; requiere verificación académica y Dirección General.',
  },
  OBSERVACION_DOCUMENTAL: {
    tipoCodigo: 'OBSERVACION_DOCUMENTAL',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Actuación operativa de formulación de observaciones vinculada al expediente.',
  },
  SUBSANACION_DOCUMENTAL: {
    tipoCodigo: 'SUBSANACION_DOCUMENTAL',
    nivelActuacionPorDefecto: 'OPERATIVO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: true,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: false,
    permiteConfirmacionAutenticadaOperativa: true,
    exigeAutoridadParaEnvio: false,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Actuación operativa de levantamiento y subsanación de observaciones vinculada al expediente.',
  },
  ACTA_CIERRE_ARCHIVO: {
    tipoCodigo: 'ACTA_CIERRE_ARCHIVO',
    nivelActuacionPorDefecto: 'TECNICO',
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: false,
    requiereAprobacion: false,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'El cierre y archivamiento definitivo requiere autoridad competente; no se ejecuta automáticamente sin autorización.',
  },
};

export function obtenerPoliticaComunicacionDocumental(
  tipoCodigo: string,
  opciones?: {
    finalidad?: FinalidadComunicacion;
    esActuacionExcepcional?: boolean;
  },
): PoliticaComunicacionDocumental {
  const codigo = String(tipoCodigo ?? '').trim().toUpperCase();
  const base = POLITICAS_BASE[codigo] ?? {
    tipoCodigo: codigo,
    nivelActuacionPorDefecto: 'TECNICO' as const,
    puedeElaborarPersonalOperativo: true,
    permiteAutogestionOperativaSinJefe: false,
    requiereRevision: true,
    requiereAprobacion: true,
    requiereFirmaDigital: true,
    permiteConfirmacionAutenticadaOperativa: false,
    exigeAutoridadParaEnvio: true,
    requiereConformidadRemitentePorDefecto: false,
    admiteItemsEstructurados: false,
    admiteComunicacionHorizontalDirecta: true,
    reglaEscalamientoSuperior: 'Política conservadora por defecto para tipos documentales no clasificados.',
  };

  // Si una solicitud operativa es marcada como excepcional o requiere aprobación formal,
  // activa aprobación superior sin alterar la política base para casos ordinarios.
  if (opciones?.esActuacionExcepcional || opciones?.finalidad === 'PARA_APROBACION') {
    if (base.nivelActuacionPorDefecto === 'OPERATIVO') {
      return {
        ...base,
        permiteAutogestionOperativaSinJefe: false,
        requiereAprobacion: true,
        exigeAutoridadParaEnvio: true,
      };
    }
  }

  return base;
}

export function listarPoliticasComunicacionDocumental(): PoliticaComunicacionDocumental[] {
  return Object.values(POLITICAS_BASE);
}

// ============================================================================
// 2. Política de unidades vacantes (5 estados operativos diferenciados — §4.2)
// ============================================================================
export type EstadoOperativoDependencia =
  | 'VACANTE_SIN_PERSONAL'
  | 'OPERATIVA_SIN_TITULAR'
  | 'UNIPERSONAL'
  | 'MULTIPERSONAL'
  | 'CON_AUTORIDAD_VIGENTE';

export interface InfoOperativaDependencia {
  areaId: string;
  codigo: string;
  nombre: string;
  areaPadreId: string | null;
  areaPadreCodigo: string | null;
  nivel: number;
  path: string;
  personalActivoCount: number;
  tieneTitularOEncargado: boolean;
}

export interface DiagnosticoOperativoDependencia {
  estadoOperativo: EstadoOperativoDependencia;
  tienePersonalOperativo: boolean;
  tieneAutoridadDesignada: boolean;
  esUnipersonal: boolean;
  esMultipersonal: boolean;
  puedeRecibirOperativo: boolean;
  mensajeInstitucional: string;
}

export function clasificarEstadoOperativoDependencia(
  dep: Pick<InfoOperativaDependencia, 'codigo' | 'personalActivoCount' | 'tieneTitularOEncargado'>,
): DiagnosticoOperativoDependencia {
  if (dep.personalActivoCount <= 0) {
    return {
      estadoOperativo: 'VACANTE_SIN_PERSONAL',
      tienePersonalOperativo: false,
      tieneAutoridadDesignada: false,
      esUnipersonal: false,
      esMultipersonal: false,
      puedeRecibirOperativo: false,
      mensajeInstitucional: `Dependencia vacante (${dep.codigo}): no cuenta con personal operativo vigente para recibir ni atender comunicaciones.`,
    };
  }

  const esUnipersonal = dep.personalActivoCount === 1;
  const esMultipersonal = dep.personalActivoCount > 1;

  if (dep.tieneTitularOEncargado) {
    return {
      estadoOperativo: 'CON_AUTORIDAD_VIGENTE',
      tienePersonalOperativo: true,
      tieneAutoridadDesignada: true,
      esUnipersonal,
      esMultipersonal,
      puedeRecibirOperativo: true,
      mensajeInstitucional: esUnipersonal
        ? `Dependencia unipersonal (${dep.codigo}) con autoridad vigente.`
        : `Dependencia operativa (${dep.codigo}) con autoridad vigente y ${dep.personalActivoCount} integrantes.`,
    };
  }

  return {
    estadoOperativo: 'OPERATIVA_SIN_TITULAR',
    tienePersonalOperativo: true,
    tieneAutoridadDesignada: false,
    esUnipersonal,
    esMultipersonal,
    puedeRecibirOperativo: true,
    mensajeInstitucional: `Dependencia operativa sin titular formal (${dep.codigo}): cuenta con ${dep.personalActivoCount} integrante(s) activo(s) que pueden recibir y atender comunicaciones operativas.`,
  };
}

export interface ResultadoEvaluacionEnvioDependencia {
  permitido: boolean;
  bloqueadoPorVacancia: boolean;
  requiereConfirmacionExplicita: boolean;
  superiorVigenteSugerido: {
    areaId: string;
    codigo: string;
    nombre: string;
  } | null;
  motivo: string | null;
}

/**
 * Evalúa si una dependencia puede recibir un envío según su estado operativo real
 * y su condición (`PRINCIPAL` vs `COPIA`).
 * - NUNCA redirige automáticamente a Dirección General ni inventa responsables.
 * - Si está vacante y es `PRINCIPAL`: bloquea envío y sugiere expresamente al superior
 *   jerárquico competente vigente más cercano (si existe) para decisión del remitente.
 * - Si está vacante y es `COPIA`: advierte y exige retirarla o confirmar explícitamente
 *   una alternativa (p. ej. copiar al superior competente), evitando copias huérfanas.
 * - Si tiene personal operativo pero sin titular formal (`OPERATIVA_SIN_TITULAR`):
 *   PERMITE envío operativo sin bloquear innecesariamente.
 */
export function evaluarEnvioADependenciaDestino(params: {
  destino: InfoOperativaDependencia;
  rolDestinatario: RolDestinatario;
  requiereAutoridadEnDestino?: boolean;
  todasLasDependencias: readonly InfoOperativaDependencia[];
  usuarioConfirmoCopiaVacante?: boolean;
}): ResultadoEvaluacionEnvioDependencia {
  const diag = clasificarEstadoOperativoDependencia(params.destino);

  const encontrarSuperiorVigente = (): { areaId: string; codigo: string; nombre: string } | null => {
    const porId = new Map(params.todasLasDependencias.map((d) => [d.areaId, d]));
    let padreId = params.destino.areaPadreId;
    let saltos = 0;
    while (padreId && saltos < 10) {
      const padre = porId.get(padreId);
      if (!padre) break;
      if (padre.personalActivoCount > 0) {
        return { areaId: padre.areaId, codigo: padre.codigo, nombre: padre.nombre };
      }
      padreId = padre.areaPadreId;
      saltos += 1;
    }
    return null;
  };

  if (diag.estadoOperativo === 'VACANTE_SIN_PERSONAL') {
    const superior = encontrarSuperiorVigente();
    if (params.rolDestinatario === 'PRINCIPAL') {
      return {
        permitido: false,
        bloqueadoPorVacancia: true,
        requiereConfirmacionExplicita: false,
        superiorVigenteSugerido: superior,
        motivo: superior
          ? `La dependencia ${params.destino.nombre} (${params.destino.codigo}) no tiene personal operativo vigente. Si corresponde por competencia, puede dirigir expresamente la comunicación a su superior jerárquico vigente: ${superior.nombre} (${superior.codigo}).`
          : `La dependencia ${params.destino.nombre} (${params.destino.codigo}) no tiene personal operativo vigente y no existe un superior inmediato activo para recibirla.`,
      };
    }

    // Destinatario EN COPIA vacante: nunca silenciar; pedir acción explícita o retiro
    if (!params.usuarioConfirmoCopiaVacante) {
      return {
        permitido: false,
        bloqueadoPorVacancia: true,
        requiereConfirmacionExplicita: true,
        superiorVigenteSugerido: superior,
        motivo: superior
          ? `La dependencia en copia ${params.destino.nombre} (${params.destino.codigo}) está vacante. Retírela o seleccione explícitamente a ${superior.nombre} (${superior.codigo}) si requiere conocimiento superior.`
          : `La dependencia en copia ${params.destino.nombre} (${params.destino.codigo}) está vacante y no podrá registrar lectura ni conocimiento.`,
      };
    }

    return {
      permitido: true,
      bloqueadoPorVacancia: false,
      requiereConfirmacionExplicita: false,
      superiorVigenteSugerido: superior,
      motivo: `Copia informativa registrada con constancia expresa de vacancia en ${params.destino.codigo}.`,
    };
  }

  if (params.requiereAutoridadEnDestino && !diag.tieneAutoridadDesignada) {
    return {
      permitido: true,
      bloqueadoPorVacancia: false,
      requiereConfirmacionExplicita: true,
      superiorVigenteSugerido: encontrarSuperiorVigente(),
      motivo: `La dependencia ${params.destino.codigo} cuenta con personal operativo activo, pero no tiene un titular formal designado. El personal asignado podrá recibir y gestionar conforme a sus facultades vigentes.`,
    };
  }

  return {
    permitido: true,
    bloqueadoPorVacancia: false,
    requiereConfirmacionExplicita: false,
    superiorVigenteSugerido: null,
    motivo: null,
  };
}

// ============================================================================
// 3. Política de comunicación horizontal directa, ascendente y descendente (§5)
// ============================================================================
export type DireccionComunicacion = 'DESCENDENTE' | 'ASCENDENTE' | 'HORIZONTAL' | 'INTERNA_MISMA_AREA';

export function clasificarDireccionJerarquica(
  origen: Pick<InfoOperativaDependencia, 'areaId' | 'path'>,
  destino: Pick<InfoOperativaDependencia, 'areaId' | 'path'>,
): DireccionComunicacion {
  if (origen.areaId === destino.areaId) {
    return 'INTERNA_MISMA_AREA';
  }
  const pOrigen = origen.path.trim();
  const pDestino = destino.path.trim();
  if (pDestino.startsWith(`${pOrigen}.`)) {
    return 'DESCENDENTE';
  }
  if (pOrigen.startsWith(`${pDestino}.`)) {
    return 'ASCENDENTE';
  }
  return 'HORIZONTAL';
}

export interface ResultadoCompetenciaRuta {
  permitida: boolean;
  direccion: DireccionComunicacion;
  requiereIntermediacionSuperior: false;
  motivo: string | null;
}

/**
 * Evalúa la validez funcional de una ruta entre dependencias SIN imponer
 * intermediación obligatoria de UA, ADM o DG para actuaciones operativas o técnicas.
 * - Ejemplo validado: `COORD_DSI -> ABAST -> COORD_DSI`, `COORD_DSI -> TI`, `SEC -> AC`, `UFC -> TES`.
 * - Mantiene controles estrictos para actos `DIRECTIVO` (p. ej. disposiciones múltiples o resoluciones).
 */
export function evaluarCompetenciaRutaComunicacion(params: {
  origen: Pick<InfoOperativaDependencia, 'areaId' | 'codigo' | 'path'>;
  destino: Pick<InfoOperativaDependencia, 'areaId' | 'codigo' | 'path'>;
  tipoCodigo: string;
  nivelActuacion: NivelActuacionComunicacion;
  actorEsAutoridadCompetente: boolean;
  actorEsDirectorGeneral: boolean;
}): ResultadoCompetenciaRuta {
  const direccion = clasificarDireccionJerarquica(params.origen, params.destino);
  const politica = obtenerPoliticaComunicacionDocumental(params.tipoCodigo);

  // Actos resolutivos exclusivos de Dirección General
  if (
    politica.tipoCodigo === 'RESOLUCION_DIRECTORAL' &&
    !params.actorEsDirectorGeneral
  ) {
    return {
      permitida: false,
      direccion,
      requiereIntermediacionSuperior: false,
      motivo: `El tipo documental ${politica.tipoCodigo} corresponde exclusivamente a Dirección General.`,
    };
  }

  // Disposiciones múltiples directivas requieren autoridad con alcance jerárquico (no horizontal arbitrario)
  if (politica.tipoCodigo === 'MEMORANDUM_MULTIPLE') {
    if (!params.actorEsAutoridadCompetente) {
      return {
        permitida: false,
        direccion,
        requiereIntermediacionSuperior: false,
        motivo: 'Un memorándum múltiple de disposición requiere una autoridad competente.',
      };
    }
    if (!params.actorEsDirectorGeneral && direccion === 'ASCENDENTE') {
      return {
        permitida: false,
        direccion,
        requiereIntermediacionSuperior: false,
        motivo: 'No corresponde emitir un memorándum múltiple de disposición en sentido ascendente.',
      };
    }
  }

  // Comunicación horizontal directa: permitida para actuaciones operativas, técnicas y coordinación directa
  if (direccion === 'HORIZONTAL') {
    if (params.nivelActuacion === 'DIRECTIVO' && !politica.admiteComunicacionHorizontalDirecta) {
      return {
        permitida: false,
        direccion,
        requiereIntermediacionSuperior: false,
        motivo: `El documento ${politica.tipoCodigo} no corresponde a una comunicación horizontal directa entre estas dependencias.`,
      };
    }
    if (politica.exigeAutoridadParaEnvio && !params.actorEsAutoridadCompetente) {
      return {
        permitida: false,
        direccion,
        requiereIntermediacionSuperior: false,
        motivo: `El envío de ${politica.tipoCodigo} requiere autoridad competente de la dependencia emisora.`,
      };
    }
    return {
      permitida: true,
      direccion,
      requiereIntermediacionSuperior: false,
      motivo: null,
    };
  }

  // Comunicación descendente: disposiciones requieren autoridad; comunicaciones operativas son libres
  if (direccion === 'DESCENDENTE' && politica.exigeAutoridadParaEnvio && !params.actorEsAutoridadCompetente) {
    return {
      permitida: false,
      direccion,
      requiereIntermediacionSuperior: false,
      motivo: `Emitir una disposición descendente mediante ${politica.tipoCodigo} requiere facultad de autoridad competente.`,
    };
  }

  // Comunicación ascendente: informes, solicitudes, respuestas, cartas y requerimientos están permitidos
  if (direccion === 'ASCENDENTE' && politica.tipoCodigo === 'MEMORANDUM' && !params.actorEsAutoridadCompetente) {
    return {
      permitida: false,
      direccion,
      requiereIntermediacionSuperior: false,
      motivo: 'Para remitir un requerimiento ascendente sin cargo de autoridad utilice Solicitud Interna o Informe.',
    };
  }

  return {
    permitida: true,
    direccion,
    requiereIntermediacionSuperior: false,
    motivo: null,
  };
}
