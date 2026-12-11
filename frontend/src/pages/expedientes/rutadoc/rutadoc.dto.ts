import { z } from "zod";

export const PESTANAS = ["PENDIENTES", "DERIVADOS", "EN_TRAMITE", "POR_FIRMAR", "ATENDIDOS", "ARCHIVADOS"] as const;
export type Pestana = typeof PESTANAS[number];
export const ETIQUETAS: Record<Pestana, string> = {
  PENDIENTES: "Pendientes",
  DERIVADOS: "Derivados",
  EN_TRAMITE: "En atención / Observados",
  POR_FIRMAR: "Por firmar",
  ATENDIDOS: "Resueltos",
  ARCHIVADOS: "Archivados",
};
export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const fecha = z.string().refine(v => Number.isFinite(Date.parse(v)), "Fecha inválida");
const entero = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const decimal = z.string().max(19).refine(v =>
  /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n, "Secuencia u operador inválido");
const estado = z.enum(["REGISTRADO", "RECEPCIONADO", "EN_CALIFICACION", "EN_REVISION", "OBSERVADO", "SUBSANADO", "DERIVADO", "EN_FIRMA", "RESUELTO", "ARCHIVADO"]);
export const resumenSchema = z.object({
  idExpediente: uuid, cut: z.string(), asunto: z.string(), fechaRadicacion: fecha,
  estadoActual: estado, areaActualId: z.string().nullable(),
  areaActualNombre: z.string().nullable().optional(),
  areaActualCodigo: z.string().nullable().optional(),
  areaOrigenId: z.string().nullable().optional(),
  areaOrigenNombre: z.string().nullable().optional(),
  areaOrigenCodigo: z.string().nullable().optional(),
  estadoRecepcion: z.enum(["EN_TRANSITO", "RECIBIDO", "CONCLUIDO", "PENDIENTE_CALIFICACION"]).optional(),
  estadoEntrega: z.enum(["ENTREGADO", "NOTIFICADO", "DISPONIBLE_PARA_ENTREGA", "PENDIENTE_ENTREGA", "NO_APLICA"]).optional(),
  estadoEntregaDetalle: z.string().nullable().optional(),
  personaAsignadaId: z.string().nullable().optional(),
  usuarioAsignadoId: z.string().nullable().optional(),
  usuarioAsignadoNombre: z.string().nullable().optional(),
  fechaPresentacion: fecha.nullable().optional(),
  fueraDeHorario: z.boolean().optional(),
  canalIngreso: z.string().nullable().optional(),
  numeroRegistro: z.string().nullable().optional(),
  programaEstudioId: z.string().nullable().optional(),
  programaEstudioCodigo: z.string().nullable().optional(),
  programaEstudioNombre: z.string().nullable().optional(),
  modalidadEntrega: z.string().nullable().optional(),
});
export const detalleSchema = resumenSchema.extend({
  solicitanteId: uuid.nullable(),
  resumenDocumentos: z.object({
    cantidadDocumentos: entero,
    totalFolios: entero,
    cantidadFoliados: entero.optional(),
  }).nullable(),
  ultimoMovimiento: z.object({
    idMovimiento: uuid,
    evento: z.string(),
    estadoNuevo: estado,
    fechaHora: fecha,
    usuarioOperadorId: decimal,
    operadorNombre: z.string().nullable().optional(),
    operadorCargo: z.string().nullable().optional(),
    operadorRol: z.string().nullable().optional(),
    areaOrigenId: z.string().nullable().optional(),
    areaOrigenNombre: z.string().nullable().optional(),
    areaDestinoId: z.string().nullable().optional(),
    areaDestinoNombre: z.string().nullable().optional(),
    motivo: z.string().nullable().optional(),
    estadoRecepcion: z.enum(["EN_TRANSITO_PENDIENTE_RECEPCION", "RECIBIDO", "NO_APLICA"]).optional(),
  }).nullable(),
  sla: z.null(),
  archivoInstitucional: z.object({
    codigoArchivo: z.string().nullable(),
    serieCodigo: z.string().nullable(),
    serieNombre: z.string().nullable(),
    estante: z.string().nullable(),
    balda: z.string().nullable(),
    caja: z.string().nullable(),
    fechaArchivado: z.string().nullable(),
    resumenHistorial: z.string().nullable(),
    archivadoAutomatico: z.boolean(),
  }).nullable().optional(),
});
export const bandejaSchema = z.object({
  elementos: z.array(resumenSchema), siguienteCursor: z.string().min(1).nullable(), tieneMas: z.boolean(),
  contadores: z.object({ PENDIENTES: entero, EN_TRAMITE: entero, DERIVADOS: entero,
    POR_FIRMAR: entero, ATENDIDOS: entero, ARCHIVADOS: entero }),
}).refine(v => v.tieneMas === (v.siguienteCursor !== null), "Paginación inválida");
export const trazabilidadSchema = z.object({
  expedienteId: uuid,
  eventos: z.array(z.object({
    id: z.string().min(1),
    tipo: z.enum(["RADICACION", "ORDEN_PAGO", "PAGO_CONFIRMADO", "MOVIMIENTO", "NOTIFICACION", "DEVOLUCION_SOLICITADA", "DEVOLUCION_APROBADA", "DEVOLUCION_PROCESADA"]),
    fechaHora: fecha,
    titulo: z.string().min(1),
    detalle: z.string().nullable(),
  })).default([]),
  actuaciones: z.array(z.object({
    movimientoId: uuid,
    codigoExpediente: z.string().nullable().optional(),
    secuencia: decimal,
    fechaHora: fecha,
    estadoAnterior: estado,
    evento: z.string(),
    estadoNuevo: estado,
    usuarioOperadorId: decimal,
    usuarioResponsableNombre: z.string().nullable().optional(),
    actorRol: z.string().nullable().optional(),
    actorCargo: z.string().nullable().optional(),
    codigoVerificacionProveido: z.string().nullable().optional(),
    acuseRecepcionCodigo: z.string().nullable().optional(),
    acuseRecepcionFechaHora: z.string().nullable().optional(),
    receptorNombre: z.string().nullable().optional(),
    receptorRol: z.string().nullable().optional(),
    receptorCargo: z.string().nullable().optional(),
    areaAnteriorId: z.string().nullable(),
    areaAnteriorNombre: z.string().nullable().optional(),
    areaAnteriorCodigo: z.string().nullable().optional(),
    areaDestinoId: z.string().nullable(),
    areaDestinoNombre: z.string().nullable().optional(),
    areaDestinoCodigo: z.string().nullable().optional(),
    custodiaActual: z.string().nullable().optional(),
    estadoRecepcion: z.enum(["EN_TRANSITO_PENDIENTE_RECEPCION", "RECIBIDO", "NO_APLICA"]).optional(),
    motivo: z.string().nullable().optional(),
    documentoRelacionado: z.string().nullable().optional(),
    documentoInternoId: z.string().nullable().optional(),
    documentoInternoTipo: z.string().nullable().optional(),
    documentoInternoNumero: z.string().nullable().optional(),
    documentoInternoAsunto: z.string().nullable().optional(),
    documentoInternoEstado: z.string().nullable().optional(),
    documentoInternoEstadoHistorico: z.string().nullable().optional(),
    documentoInternoEstadoActual: z.string().nullable().optional(),
    documentoInternoVersion: z.number().int().nullable().optional(),
    documentoInternoVersionActual: z.number().int().nullable().optional(),
    documentoInternoSha256: z.string().nullable().optional(),
    documentoInternoAreaCodigo: z.string().nullable().optional(),
    documentoInternoEstadoRevisionHistorico: z.string().nullable().optional(),
    documentoInternoEstadoRevisionActual: z.string().nullable().optional(),
    remitente: z.string().nullable(),
    destinatario: z.string().nullable(),
    proveido: z.unknown(),
    datosAsociados: z.record(z.string(), z.unknown()),
    duracionMs: z.number().nonnegative().nullable(),
    duracionMinutos: z.number().nonnegative().nullable(),
    tipoActuacion: z.enum(["NORMAL", "COMPENSATORIA"]),
  })),
});
export const foliacionSchema = z.array(z.object({
  idDocumento: uuid, nombre: z.string().nullable(), tipo: z.string().nullable(),
  folioInicio: entero.positive(), folioFin: entero.positive(), cantidadFolios: entero.positive(),
  rango: z.string(), checksumSha256: z.string().nullable(),
}).refine(v => v.folioFin >= v.folioInicio && v.cantidadFolios === v.folioFin - v.folioInicio + 1, "Rango inválido"));
export const slaSchema = z.object({
  fechaInicio: fecha, fechaCalculo: fecha, fechaLimite: fecha,
  diasHabilesLimite: entero.positive(), diasHabilesTranscurridos: entero,
  diasHabilesRestantes: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  porcentaje: z.number().finite(), estado: z.enum(["VERDE", "AMARILLO", "ROJO"]),
  diasHabilesSuspendidos: entero.optional(),
  suspendidoActualmente: z.boolean().optional(),
  estadoCalendario: z.enum(["OFICIAL_INSTITUCIONAL", "PROVISIONAL_BASE_LEGAL_PERU"]).optional(),
  notaCalendario: z.string().nullable().optional(),
  feriadosExcluidos: z.array(z.string()).optional(),
});
export type Resumen = z.infer<typeof resumenSchema>;
export type Detalle = z.infer<typeof detalleSchema>;
export type Bandeja = z.infer<typeof bandejaSchema>;
export type Trazabilidad = z.infer<typeof trazabilidadSchema>;
export type Folios = z.infer<typeof foliacionSchema>;
export type Sla = z.infer<typeof slaSchema>;
export const documentoAdjuntoSchema = z.object({
  idDocumento: uuid,
  nombreArchivo: z.string(),
  s3Key: z.string().nullable().optional(),
  tamanoBytes: z.number().int().nonnegative(),
  mimeType: z.string(),
  sha256: z.string().nullable(),
  tipoDocumental: z.string(),
  categoriaDocumental: z.string().optional(),
  origenDocumental: z.enum(["APORTADO_CIUDADANO", "GENERADO_SISTEMA", "EMITIDO_AREA", "RESULTADO_FINAL"]).optional(),
  origenEtiqueta: z.string().optional(),
  clasificacionRectificada: z.object({
    aplicada: z.boolean(),
    tipoCatalogoHistorico: z.string(),
    nombreCatalogoHistorico: z.string().nullable(),
    motivo: z.string(),
  }).nullable().optional(),
  creadoEn: z.string(),
  foliado: z.boolean(),
  folios: z.string().nullable(),
});
export type DocumentoAdjuntoDto = z.infer<typeof documentoAdjuntoSchema>;

export const solicitanteResumenSchema = z.object({
  idPersona: uuid,
  nombreCompleto: z.string(),
  tipoDocumento: z.string(),
  numeroDocumento: z.string(),
  documentoEnmascarado: z.string(),
  correo: z.string().nullable().optional(),
  telefono: z.string().nullable().optional(),
  direccion: z.string().nullable().optional(),
  condicionInstitucional: z.string().nullable().optional(),
  cuentaActiva: z.boolean().optional(),
  vinculoVerificado: z.boolean().optional(),
  cuentaVerificada: z.boolean().optional(),
  estadoVinculacion: z.enum(["VINCULO_VERIFICADO", "VINCULO_POR_VERIFICAR", "SOLO_CUENTA_CIUDADANA", "SIN_CUENTA"]).optional(),
  vinculosInstitucionales: z.array(z.object({
    codigo: z.string(),
    nombre: z.string(),
    verificado: z.boolean(),
  })).optional(),
});
export type SolicitanteResumenDto = z.infer<typeof solicitanteResumenSchema>;
export interface Filtros {
  pestana: Pestana;
  limite: number;
  terminoBusqueda?: string;
  areaId?: string;
  estadoEspecifico?: z.infer<typeof estado>;
  fechaDesde?: string;
  fechaHasta?: string;
  cursor?: string;
  bandeja?: "PERSONAL" | "AREA";
}
