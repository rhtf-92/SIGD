import { z } from 'zod';
import { AppError, ConflictError, ValidationError } from '../../shared/domain/errors/index.js';

// ============================================================================
// CAPA 2 — Estado general de la comunicación institucional (agregado)
// ============================================================================
export const ESTADOS_COMUNICACION = [
  'ENVIADA',
  'EN_CURSO',
  'ATENDIDA_PARCIALMENTE',
  'ATENDIDA',
  'FINALIZADA',
  'ARCHIVADA',
  'SUSTITUIDA',
  'DEJADA_SIN_EFECTO',
] as const;

export type EstadoComunicacion = (typeof ESTADOS_COMUNICACION)[number];

// ============================================================================
// CAPA 3 — Estado individual por destinatario (independiente por entrega)
// ============================================================================
export const ESTADOS_DESTINATARIO = [
  'ENTREGADO',
  'LEIDO',
  'RECEPCION_CONFIRMADA',
  'EN_ATENCION',
  'PENDIENTE_INFO_COMPLEMENTARIA',
  'ATENCION_PARCIAL',
  'RESPONDIDO',
  'ATENDIDO_CONFORME',
  'CERRADO_CONOCIMIENTO',
  'CERRADO_DESFAVORABLE',
  'DEVUELTO',
  'ARCHIVADO',
  'SUSTITUIDO_O_SIN_EFECTO',
] as const;

export type EstadoDestinatario = (typeof ESTADOS_DESTINATARIO)[number];

export const ROLES_DESTINATARIO = ['PRINCIPAL', 'COPIA'] as const;
export type RolDestinatario = (typeof ROLES_DESTINATARIO)[number];

export const FINALIDADES_COMUNICACION = [
  'PARA_CONOCIMIENTO',
  'PARA_ATENCION',
  'PARA_RESPUESTA',
  'PARA_APROBACION',
  'PARA_COORDINACION',
  'PARA_CUMPLIMIENTO',
] as const;
export type FinalidadComunicacion = (typeof FINALIDADES_COMUNICACION)[number];

export const RESULTADOS_ATENCION = [
  'NO_APLICA',
  'PENDIENTE',
  'PARCIAL',
  'FAVORABLE',
  'DESFAVORABLE',
  'DEVUELTO',
] as const;
export type ResultadoAtencion = (typeof RESULTADOS_ATENCION)[number];

export const NIVELES_ACTUACION = ['OPERATIVO', 'TECNICO', 'DIRECTIVO'] as const;
export type NivelActuacionComunicacion = (typeof NIVELES_ACTUACION)[number];

export const TIPOS_RESPALDO_EMISION = [
  'CONFIRMACION_AUTENTICADA',
  'APROBACION_INSTITUCIONAL',
  'FIRMA_DIGITAL_DNIE_DEMO',
  'FIRMA_DIGITAL_DNIE_OFICIAL',
] as const;
export type TipoRespaldoEmision = (typeof TIPOS_RESPALDO_EMISION)[number];

export const TIPOS_ACTUACION_COMUNICACION = [
  'ENVIO_REGISTRADO',
  'LECTURA_REGISTRADA',
  'RECEPCION_CONFIRMADA',
  'ATENCION_INICIADA',
  'SOLICITUD_INFO_COMPLEMENTARIA',
  'SUBSANACION_RECIBIDA',
  'ATENCION_PARCIAL_REGISTRADA',
  'RESPUESTA_DOCUMENTAL_VINCULADA',
  'CUMPLIMIENTO_REGISTRADO',
  'CONFORMIDAD_CONFIRMADA',
  'NO_CONFORMIDAD_REGISTRADA',
  'RESPUESTA_DESFAVORABLE_REGISTRADA',
  'DEVOLUCION_ERROR_DESTINO',
  'CIERRE_CONOCIMIENTO',
  'COMUNICACION_FINALIZADA',
  'COMUNICACION_ARCHIVADA',
  'SUSTITUCION_NOTIFICADA',
  'DEJADA_SIN_EFECTO_NOTIFICADA',
  'GESTION_POR_VACANCIA_POSTERIOR',
] as const;
export type TipoActuacionComunicacion = (typeof TIPOS_ACTUACION_COMUNICACION)[number];

export const TIPOS_RELACION_DOCUMENTAL = [
  'RESPUESTA',
  'DISPOSICION',
  'DERIVACION_SUSTENTADA',
  'OBSERVACION',
  'SOLICITUD_INFO_COMPLEMENTARIA',
  'SUBSANACION',
  'CUMPLIMIENTO',
  'CONFORMIDAD',
  'REFERENCIA',
  'SUSTITUCION',
] as const;
export type TipoRelacionDocumental = (typeof TIPOS_RELACION_DOCUMENTAL)[number];

export const CATEGORIAS_ADJUNTO_INSTITUCIONAL = [
  'PDF_DOCUMENTAL',
  'IMAGEN',
  'INFORME_TECNICO',
  'COTIZACION',
  'FOTOGRAFIA',
  'INVENTARIO',
  'EVIDENCIA_DOCUMENTAL',
  'OTRO_AUTORIZADO',
] as const;
export type CategoriaAdjuntoInstitucional = (typeof CATEGORIAS_ADJUNTO_INSTITUCIONAL)[number];

export const RESULTADOS_ITEM_ATENCION = [
  'ATENDIDO_TOTAL',
  'ATENDIDO_PARCIAL',
  'SIN_DISPONIBILIDAD',
  'NO_ATENDIBLE',
  'PENDIENTE',
] as const;
export type ResultadoItemAtencion = (typeof RESULTADOS_ITEM_ATENCION)[number];

export const ESTADOS_CONFORMIDAD_ITEM = ['PENDIENTE', 'CONFORME', 'NO_CONFORME'] as const;
export type EstadoConformidadItem = (typeof ESTADOS_CONFORMIDAD_ITEM)[number];

// ============================================================================
// Etiquetas en lenguaje institucional natural (para vistas ordinarias 5D-5G)
// ============================================================================
export const ETIQUETAS_NATURALES_ESTADO_COMUNICACION: Readonly<Record<EstadoComunicacion, string>> = {
  ENVIADA: 'Enviada',
  EN_CURSO: 'En curso',
  ATENDIDA_PARCIALMENTE: 'Atendida parcialmente',
  ATENDIDA: 'Atendida',
  FINALIZADA: 'Finalizada',
  ARCHIVADA: 'Archivada',
  SUSTITUIDA: 'Sustituida por nuevo documento',
  DEJADA_SIN_EFECTO: 'Dejada sin efecto',
};

export const ETIQUETAS_NATURALES_ESTADO_DESTINATARIO: Readonly<Record<EstadoDestinatario, string>> = {
  ENTREGADO: 'Pendiente de lectura',
  LEIDO: 'Leído — pendiente de confirmar recepción',
  RECEPCION_CONFIRMADA: 'Recepción confirmada',
  EN_ATENCION: 'En atención',
  PENDIENTE_INFO_COMPLEMENTARIA: 'Pendiente de información complementaria',
  ATENCION_PARCIAL: 'Atendido parcialmente',
  RESPONDIDO: 'Respondido — pendiente de conformidad',
  ATENDIDO_CONFORME: 'Atendido conforme',
  CERRADO_CONOCIMIENTO: 'Conocimiento confirmado',
  CERRADO_DESFAVORABLE: 'Cerrado con respuesta desfavorable',
  DEVUELTO: 'Devuelto al remitente',
  ARCHIVADO: 'Archivado',
  SUSTITUIDO_O_SIN_EFECTO: 'Documento sustituido o sin efecto',
};

export const ETIQUETAS_NATURALES_FINALIDAD: Readonly<Record<FinalidadComunicacion, string>> = {
  PARA_CONOCIMIENTO: 'Para conocimiento',
  PARA_ATENCION: 'Para atención',
  PARA_RESPUESTA: 'Para respuesta formal',
  PARA_APROBACION: 'Para aprobación',
  PARA_COORDINACION: 'Para coordinación',
  PARA_CUMPLIMIENTO: 'Para cumplimiento',
};

// ============================================================================
// Máquina de estados individual por destinatario (Capa 3)
// ============================================================================
export const TRANSICIONES_ESTADO_DESTINATARIO: Readonly<
  Record<EstadoDestinatario, readonly EstadoDestinatario[]>
> = {
  ENTREGADO: ['LEIDO', 'RECEPCION_CONFIRMADA', 'SUSTITUIDO_O_SIN_EFECTO'],
  LEIDO: ['RECEPCION_CONFIRMADA', 'SUSTITUIDO_O_SIN_EFECTO'],
  RECEPCION_CONFIRMADA: [
    'EN_ATENCION',
    'CERRADO_CONOCIMIENTO',
    'DEVUELTO',
    'SUSTITUIDO_O_SIN_EFECTO',
  ],
  EN_ATENCION: [
    'PENDIENTE_INFO_COMPLEMENTARIA',
    'ATENCION_PARCIAL',
    'RESPONDIDO',
    'ATENDIDO_CONFORME',
    'CERRADO_DESFAVORABLE',
    'DEVUELTO',
    'SUSTITUIDO_O_SIN_EFECTO',
  ],
  PENDIENTE_INFO_COMPLEMENTARIA: [
    'EN_ATENCION',
    'CERRADO_DESFAVORABLE',
    'DEVUELTO',
    'SUSTITUIDO_O_SIN_EFECTO',
  ],
  ATENCION_PARCIAL: [
    'EN_ATENCION',
    'PENDIENTE_INFO_COMPLEMENTARIA',
    'RESPONDIDO',
    'ATENDIDO_CONFORME',
    'CERRADO_DESFAVORABLE',
    'SUSTITUIDO_O_SIN_EFECTO',
  ],
  RESPONDIDO: [
    'EN_ATENCION', // No conformidad del solicitante reabre atención sustentada
    'ATENDIDO_CONFORME',
    'CERRADO_DESFAVORABLE',
    'ARCHIVADO',
    'SUSTITUIDO_O_SIN_EFECTO',
  ],
  ATENDIDO_CONFORME: ['ARCHIVADO', 'SUSTITUIDO_O_SIN_EFECTO'],
  CERRADO_CONOCIMIENTO: ['ARCHIVADO', 'SUSTITUIDO_O_SIN_EFECTO'],
  CERRADO_DESFAVORABLE: ['ARCHIVADO', 'SUSTITUIDO_O_SIN_EFECTO'],
  DEVUELTO: ['ARCHIVADO', 'SUSTITUIDO_O_SIN_EFECTO'],
  ARCHIVADO: ['SUSTITUIDO_O_SIN_EFECTO'],
  SUSTITUIDO_O_SIN_EFECTO: [],
};

export interface ContextoTransicionDestinatario {
  estadoActual: EstadoDestinatario;
  estadoDestino: EstadoDestinatario;
  rolDestinatario: RolDestinatario;
  finalidad: FinalidadComunicacion;
  requiereRespuestaDocumental: boolean;
  requiereConformidadRemitente: boolean;
  tieneDocumentoSustento?: boolean;
  motivo?: string | null;
}

/**
 * Valida la coherencia estricta de una transición de estado individual por destinatario.
 * Diferencia recepción documental, inicio de atención, respuesta, cumplimiento material,
 * conformidad, cierre por conocimiento y pronunciamiento desfavorable.
 */
export function validarTransicionEstadoDestinatario(ctx: ContextoTransicionDestinatario): void {
  const permitidos = TRANSICIONES_ESTADO_DESTINATARIO[ctx.estadoActual] ?? [];
  if (!permitidos.includes(ctx.estadoDestino)) {
    throw new ConflictError({
      code: 'TRANSICION_ESTADO_DESTINATARIO_INVALIDA',
      message: 'La acción solicitada no es válida para el estado actual de esta entrega.',
      detail: `No es posible pasar de ${ctx.estadoActual} a ${ctx.estadoDestino}.`,
    });
  }

  if (ctx.estadoDestino === 'CERRADO_CONOCIMIENTO') {
    if (ctx.rolDestinatario !== 'COPIA' && ctx.finalidad !== 'PARA_CONOCIMIENTO') {
      throw new ConflictError({
        code: 'CIERRE_CONOCIMIENTO_NO_APLICABLE',
        message: 'Solo las comunicaciones para conocimiento o en copia pueden cerrarse sin atención adicional.',
        detail: `La entrega tiene rol ${ctx.rolDestinatario} y finalidad ${ctx.finalidad}.`,
      });
    }
  }

  if (ctx.estadoDestino === 'RESPONDIDO' && ctx.requiereRespuestaDocumental && !ctx.tieneDocumentoSustento) {
    throw new ValidationError({
      message: 'Esta comunicación requiere vincular un documento formal de respuesta.',
      invalidParams: [
        {
          name: 'documentoRespuestaId',
          reason: 'Debe asociar el documento de respuesta o pronunciamiento correspondiente.',
        },
      ],
    });
  }

  if (
    ctx.estadoDestino === 'ATENDIDO_CONFORME' &&
    ctx.estadoActual === 'EN_ATENCION' &&
    ctx.requiereConformidadRemitente
  ) {
    throw new ConflictError({
      code: 'CONFORMIDAD_REMITENTE_REQUERIDA',
      message: 'Esta comunicación requiere registrar primero la respuesta o entrega para que el remitente confirme conformidad.',
    });
  }

  if (ctx.estadoDestino === 'CERRADO_DESFAVORABLE') {
    const motivoLimpio = (ctx.motivo ?? '').trim();
    if (!ctx.tieneDocumentoSustento && motivoLimpio.length < 10) {
      throw new ValidationError({
        message: 'Una respuesta desfavorable debe contar con sustento documental o justificación detallada.',
        invalidParams: [
          {
            name: 'motivo',
            reason: 'Adjunte el documento de sustento o ingrese una justificación de al menos 10 caracteres.',
          },
        ],
      });
    }
  }

  if (ctx.estadoDestino === 'DEVUELTO') {
    const motivoLimpio = (ctx.motivo ?? '').trim();
    if (motivoLimpio.length < 10) {
      throw new ValidationError({
        message: 'Para devolver una comunicación debe sustentar el motivo (error de destino o incompetencia).',
        invalidParams: [
          {
            name: 'motivo',
            reason: 'El motivo de devolución debe tener al menos 10 caracteres.',
          },
        ],
      });
    }
  }
}

// ============================================================================
// Cálculo determinístico del estado agregado de la comunicación (Capa 2)
// ============================================================================
export interface ResumenEntregaParaAgregado {
  rolDestinatario: RolDestinatario;
  estadoDestinatario: EstadoDestinatario;
  resultadoAtencion: ResultadoAtencion;
}

const ESTADOS_CONCLUIDOS_DESTINATARIO = new Set<EstadoDestinatario>([
  'ATENDIDO_CONFORME',
  'CERRADO_CONOCIMIENTO',
  'CERRADO_DESFAVORABLE',
  'DEVUELTO',
  'ARCHIVADO',
]);

const ESTADOS_GESTION_ACTIVA = new Set<EstadoDestinatario>([
  'LEIDO',
  'RECEPCION_CONFIRMADA',
  'EN_ATENCION',
  'PENDIENTE_INFO_COMPLEMENTARIA',
  'ATENCION_PARCIAL',
  'RESPONDIDO',
]);

/**
 * Calcula el estado agregado de la comunicación a partir de las entregas individuales.
 * Reglas clave:
 * - Los estados terminales de comunicación (`FINALIZADA`, `ARCHIVADA`, `SUSTITUIDA`, `DEJADA_SIN_EFECTO`)
 *   se respetan explícitamente salvo transición autorizada.
 * - Las copias (`COPIA`) pendientes NO bloquean que la comunicación pase a `ATENDIDA` cuando todos los
 *   destinatarios `PRINCIPAL` concluyeron, pero sí pueden mover `ENVIADA` -> `EN_CURSO` si solo hay copias.
 * - Un pronunciamiento `CERRADO_DESFAVORABLE` o `DEVUELTO` cierra la entrega individual pero nunca
 *   se reporta como cumplimiento favorable (se expone explícitamente en los contadores detallados).
 */
export function calcularEstadoComunicacionAgregado(
  entregas: readonly ResumenEntregaParaAgregado[],
  estadoActual: EstadoComunicacion = 'ENVIADA',
): {
  estadoComunicacion: EstadoComunicacion;
  resumen: {
    totalPrincipales: number;
    totalCopias: number;
    principalesConcluidos: number;
    principalesFavorablesOConocimiento: number;
    principalesDesfavorables: number;
    principalesDevueltos: number;
    principalesEnAtencionParcial: number;
    copiasPendientes: number;
  };
} {
  const principales = entregas.filter((e) => e.rolDestinatario === 'PRINCIPAL');
  const copias = entregas.filter((e) => e.rolDestinatario === 'COPIA');
  const grupoBase = principales.length > 0 ? principales : copias;

  const principalesConcluidos = principales.filter((e) =>
    ESTADOS_CONCLUIDOS_DESTINATARIO.has(e.estadoDestinatario),
  ).length;
  const principalesFavorablesOConocimiento = principales.filter(
    (e) =>
      e.estadoDestinatario === 'ATENDIDO_CONFORME' ||
      e.estadoDestinatario === 'CERRADO_CONOCIMIENTO' ||
      (e.estadoDestinatario === 'ARCHIVADO' &&
        (e.resultadoAtencion === 'FAVORABLE' || e.resultadoAtencion === 'NO_APLICA')),
  ).length;
  const principalesDesfavorables = principales.filter(
    (e) => e.estadoDestinatario === 'CERRADO_DESFAVORABLE' || e.resultadoAtencion === 'DESFAVORABLE',
  ).length;
  const principalesDevueltos = principales.filter(
    (e) => e.estadoDestinatario === 'DEVUELTO' || e.resultadoAtencion === 'DEVUELTO',
  ).length;
  const principalesEnAtencionParcial = principales.filter(
    (e) => e.estadoDestinatario === 'ATENCION_PARCIAL',
  ).length;
  const copiasPendientes = copias.filter(
    (e) => !ESTADOS_CONCLUIDOS_DESTINATARIO.has(e.estadoDestinatario) && e.estadoDestinatario !== 'SUSTITUIDO_O_SIN_EFECTO',
  ).length;

  const resumen = {
    totalPrincipales: principales.length,
    totalCopias: copias.length,
    principalesConcluidos,
    principalesFavorablesOConocimiento,
    principalesDesfavorables,
    principalesDevueltos,
    principalesEnAtencionParcial,
    copiasPendientes,
  };

  if (estadoActual === 'SUSTITUIDA' || estadoActual === 'DEJADA_SIN_EFECTO') {
    return { estadoComunicacion: estadoActual, resumen };
  }

  if (entregas.length === 0) {
    return { estadoComunicacion: estadoActual, resumen };
  }

  if (entregas.every((e) => e.estadoDestinatario === 'SUSTITUIDO_O_SIN_EFECTO')) {
    return { estadoComunicacion: 'DEJADA_SIN_EFECTO', resumen };
  }

  if (estadoActual === 'ARCHIVADA' || entregas.every((e) => e.estadoDestinatario === 'ARCHIVADO')) {
    return { estadoComunicacion: 'ARCHIVADA', resumen };
  }

  if (estadoActual === 'FINALIZADA') {
    return { estadoComunicacion: 'FINALIZADA', resumen };
  }

  const concluidosBase = grupoBase.filter((e) =>
    ESTADOS_CONCLUIDOS_DESTINATARIO.has(e.estadoDestinatario),
  ).length;

  if (concluidosBase === grupoBase.length) {
    return { estadoComunicacion: 'ATENDIDA', resumen };
  }

  if (
    concluidosBase > 0 ||
    grupoBase.some((e) => e.estadoDestinatario === 'ATENCION_PARCIAL' || e.estadoDestinatario === 'RESPONDIDO')
  ) {
    return { estadoComunicacion: 'ATENDIDA_PARCIALMENTE', resumen };
  }

  if (grupoBase.some((e) => ESTADOS_GESTION_ACTIVA.has(e.estadoDestinatario))) {
    return { estadoComunicacion: 'EN_CURSO', resumen };
  }

  return { estadoComunicacion: 'ENVIADA', resumen };
}

// ============================================================================
// Continuidad documental: distinción formal vs referencia y detección de ciclos
// ============================================================================
export function esRelacionContinuidadFormal(tipoRelacion: TipoRelacionDocumental): boolean {
  return tipoRelacion !== 'REFERENCIA';
}

export interface AristaRelacionDocumental {
  documentoOrigenId: string;
  documentoDestinoId: string;
  esContinuidadFormal: boolean;
}

/**
 * Valida en memoria que una nueva relación documental no produzca autorreferencias
 * ni ciclos en relaciones de continuidad formal (complementa al trigger M50 en PostgreSQL).
 */
export function validarGrafoContinuidadSinCiclos(
  aristasExistentes: readonly AristaRelacionDocumental[],
  documentoOrigenId: string,
  documentoDestinoId: string,
  tipoRelacion: TipoRelacionDocumental,
): void {
  if (documentoOrigenId === documentoDestinoId) {
    throw new ValidationError({
      message: 'Un documento no puede relacionarse consigo mismo.',
      invalidParams: [{ name: 'documentoDestinoId', reason: 'Autorreferencia prohibida.' }],
    });
  }

  if (!esRelacionContinuidadFormal(tipoRelacion)) {
    return;
  }

  // Verificar si documentoDestinoId es ancestro de documentoOrigenId en el grafo formal
  const padresPorNodo = new Map<string, string[]>();
  for (const arista of aristasExistentes) {
    if (!arista.esContinuidadFormal) continue;
    const lista = padresPorNodo.get(arista.documentoDestinoId) ?? [];
    lista.push(arista.documentoOrigenId);
    padresPorNodo.set(arista.documentoDestinoId, lista);
  }

  const visitados = new Set<string>();
  const cola: string[] = [documentoOrigenId];
  while (cola.length > 0) {
    const actual = cola.shift()!;
    if (actual === documentoDestinoId) {
      throw new ConflictError({
        code: 'CICLO_CONTINUIDAD_DOCUMENTAL',
        message: 'La relación documental solicitada generaría un ciclo indebido en la cadena de continuidad.',
        detail: `El documento destino ${documentoDestinoId} ya es antecesor de ${documentoOrigenId}.`,
      });
    }
    if (visitados.has(actual)) continue;
    visitados.add(actual);
    for (const padre of padresPorNodo.get(actual) ?? []) {
      if (!visitados.has(padre)) cola.push(padre);
    }
  }
}

// ============================================================================
// Validación de ítems estructurados y control de cantidades atendidas (Sección 8)
// ============================================================================
export const itemSolicitudSchema = z.object({
  numeroItem: z.number().int().positive().max(200),
  codigoBien: z.string().trim().max(60).optional().nullable(),
  descripcion: z.string().trim().min(2).max(300),
  unidadMedida: z.string().trim().min(1).max(40),
  cantidadSolicitada: z.number().positive().max(1_000_000),
  justificacion: z.string().trim().min(3).max(2000),
  observaciones: z.string().trim().max(1000).optional().nullable(),
}).strict();

export type ItemSolicitudInput = z.infer<typeof itemSolicitudSchema>;

export const itemAtencionSchema = z.object({
  itemId: z.string().uuid(),
  cantidadAtendida: z.number().min(0).max(1_000_000),
  resultadoItem: z.enum(RESULTADOS_ITEM_ATENCION),
  esActuacionAdicionalJustificada: z.boolean().default(false),
  justificacionExcedente: z.string().trim().max(1000).optional().nullable(),
  observaciones: z.string().trim().max(1000).optional().nullable(),
}).strict();

export type ItemAtencionInput = z.infer<typeof itemAtencionSchema>;

export function validarCantidadAtendidaItem(params: {
  cantidadSolicitada: number;
  cantidadAcumuladaPrevia: number;
  cantidadNuevaAtendida: number;
  esActuacionAdicionalJustificada?: boolean;
  justificacionExcedente?: string | null;
}): {
  cantidadTotalAtendida: number;
  cantidadPendiente: number;
  excedeSolicitado: boolean;
} {
  if (params.cantidadNuevaAtendida < 0) {
    throw new ValidationError({
      message: 'La cantidad atendida no puede ser negativa.',
      invalidParams: [{ name: 'cantidadAtendida', reason: 'Debe ser mayor o igual a cero.' }],
    });
  }

  const cantidadTotalAtendida = Number(
    (params.cantidadAcumuladaPrevia + params.cantidadNuevaAtendida).toFixed(3),
  );
  const excedeSolicitado = cantidadTotalAtendida > params.cantidadSolicitada;

  if (excedeSolicitado) {
    const justificacion = (params.justificacionExcedente ?? '').trim();
    if (!params.esActuacionAdicionalJustificada || justificacion.length < 10) {
      throw new ConflictError({
        code: 'CANTIDAD_ATENDIDA_EXCEDE_SOLICITADA',
        message: 'La cantidad atendida acumulada supera la cantidad solicitada en el pedido original.',
        detail: `Solicitado: ${params.cantidadSolicitada}; acumulado propuesto: ${cantidadTotalAtendida}. Requiere actuación adicional debidamente justificada.`,
      });
    }
  }

  const cantidadPendiente = Math.max(
    0,
    Number((params.cantidadSolicitada - cantidadTotalAtendida).toFixed(3)),
  );

  return { cantidadTotalAtendida, cantidadPendiente, excedeSolicitado };
}

// ============================================================================
// Aislamiento académico y verificación de respaldo de emisión (Sección 15)
// ============================================================================
export interface EvaluacionModoAcademicoInput {
  esEntornoDemo: boolean;
  esCuentaTemporalFirmaDemo: boolean;
  tieneDiscrepanciaIdentidadAutoridad: boolean;
  requiereFirmaDigital: boolean;
  firmaTecnicaDemoCompletada: boolean;
  firmantesPendientes: number;
  pdfCustodiadoVerificable: boolean;
  permiteConfirmacionAutenticadaOperativa: boolean;
  confirmacionAutenticadaRegistrada: boolean;
  estadoDocumento: string;
}

export interface ResultadoModoAcademico {
  habilitadoParaEnvio: boolean;
  esDemostracionAcademica: boolean;
  emisionOficial: false;
  tipoRespaldoEmision: Exclude<TipoRespaldoEmision, 'FIRMA_DIGITAL_DNIE_OFICIAL'>;
  motivoRechazo: string | null;
}

/**
 * Evalúa si un documento puede distribuirse en modo académico SIN desactivar el bloqueo
 * de emisión oficial (`emisionOficial` permanece siempre en `false`) y SIN depender únicamente
 * del año 2099 o etiquetas de texto.
 */
export function evaluarDistribucionModoAcademico(
  input: EvaluacionModoAcademicoInput,
): ResultadoModoAcademico {
  if (input.tieneDiscrepanciaIdentidadAutoridad || input.esCuentaTemporalFirmaDemo) {
    return {
      habilitadoParaEnvio: false,
      esDemostracionAcademica: true,
      emisionOficial: false,
      tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
      motivoRechazo:
        'Las cuentas temporales de prueba o con discrepancia de identidad no pueden representar autoridades ni distribuir comunicaciones institucionales.',
    };
  }

  if (['ANULADO', 'SUSTITUIDO', 'BORRADOR', 'ELABORACION', 'OBSERVADO'].includes(input.estadoDocumento)) {
    return {
      habilitadoParaEnvio: false,
      esDemostracionAcademica: input.esEntornoDemo,
      emisionOficial: false,
      tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
      motivoRechazo: `El documento en estado ${input.estadoDocumento} no está listo para envío institucional.`,
    };
  }

  if (input.requiereFirmaDigital) {
    if (!input.firmaTecnicaDemoCompletada || input.firmantesPendientes > 0 || !input.pdfCustodiadoVerificable) {
      return {
        habilitadoParaEnvio: false,
        esDemostracionAcademica: true,
        emisionOficial: false,
        tipoRespaldoEmision: 'FIRMA_DIGITAL_DNIE_DEMO',
        motivoRechazo:
          'Este tipo documental requiere firma digital completa (cero firmantes pendientes) y PDF custodiado verificable antes de su envío.',
      };
    }

    return {
      habilitadoParaEnvio: true,
      esDemostracionAcademica: true,
      emisionOficial: false,
      tipoRespaldoEmision: 'FIRMA_DIGITAL_DNIE_DEMO',
      motivoRechazo: null,
    };
  }

  if (input.permiteConfirmacionAutenticadaOperativa && input.confirmacionAutenticadaRegistrada) {
    return {
      habilitadoParaEnvio: true,
      esDemostracionAcademica: input.esEntornoDemo,
      emisionOficial: false,
      tipoRespaldoEmision:
        input.estadoDocumento === 'APROBADO' ? 'APROBACION_INSTITUCIONAL' : 'CONFIRMACION_AUTENTICADA',
      motivoRechazo: null,
    };
  }

  return {
    habilitadoParaEnvio: false,
    esDemostracionAcademica: input.esEntornoDemo,
    emisionOficial: false,
    tipoRespaldoEmision: 'CONFIRMACION_AUTENTICADA',
    motivoRechazo:
      'Se requiere confirmación autenticada o aprobación vigente conforme a la política documental aplicable.',
  };
}

export function exigirAislamientoEmisionOficialBloqueada(emisionOficial: boolean): void {
  if (emisionOficial) {
    throw new AppError({
      status: 403,
      code: 'EMISION_OFICIAL_BLOQUEADA',
      message: 'La emisión oficial institucional se encuentra bloqueada en el entorno académico actual.',
    });
  }
}
