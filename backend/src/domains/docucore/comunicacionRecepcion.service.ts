import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  ESTADOS_COMUNICACION,
  ESTADOS_DESTINATARIO,
  ETIQUETAS_NATURALES_ESTADO_COMUNICACION,
  ETIQUETAS_NATURALES_ESTADO_DESTINATARIO,
  ETIQUETAS_NATURALES_FINALIDAD,
  FINALIDADES_COMUNICACION,
  ROLES_DESTINATARIO,
  validarTransicionEstadoDestinatario,
  type EstadoComunicacion,
  type EstadoDestinatario,
  type FinalidadComunicacion,
  type RolDestinatario,
  type TipoRespaldoEmision,
} from './comunicacion.types.js';
import {
  esAutoridadCompetenteEnDependencia,
  evaluarAutorizacionComunicacion,
  exigirAutorizacionComunicacion,
} from './autorizacionComunicacion.service.js';
import {
  type ActorResueltoEnriquecido,
  type DistribucionDocumentoDTO,
  type EntregaDistribucionDTO,
  verificarAccesoDocumentoOComunicacion,
} from './comunicacionEnvio.service.js';
import { crearAlmacenAdjuntosMinioPorDefecto, listarAdjuntosDocumento, type AdjuntoDocumentoDTO, type AlmacenAdjuntosS3Adapter } from './documentoAdjuntos.service.js';
import { listarItemsSolicitudDocumento, type ItemSolicitudDTO } from './documentoItems.service.js';
import {
  consultarItemsConAtencion,
  type ItemSolicitudConAtencionDTO,
} from './comunicacionAtencionCierre.service.js';
import { esDocumentoSinteticoDemo, generarVistaPreviaDocumentoPdf } from './documentosEditor.service.js';
import { obtenerPlantillaDocumental } from './plantillasCatalogo.js';
import {
  consultarRelacionesComunicacionSeguras,
  type DerivacionRegistradaDTO,
  type DocumentoRelacionadoDTO,
  type SolicitudInfoComplementariaDTO,
} from './comunicacionContinuidad.service.js';

type Conexion = Pool | PoolClient;

export const FILTROS_ESTADO_RECIBIDOS = [
  ...ESTADOS_DESTINATARIO,
  'PENDIENTE_CONFIRMACION',
  'PENDIENTE_ATENCION',
  'PENDIENTE_RESPUESTA',
  'ASIGNADOS',
  'OBSERVADOS',
  'SUBSANADOS',
  'ATENDIDOS',
  'ARCHIVADOS',
] as const;

export const recibidosQuerySchema = z.object({
  busqueda: z.string().trim().max(160).optional(),
  tipoCodigo: z.string().trim().max(60).optional(),
  expedienteId: z.string().uuid().optional(),
  estadoDestinatario: z.enum(FILTROS_ESTADO_RECIBIDOS).optional(),
  finalidad: z.enum(FINALIDADES_COMUNICACION).optional(),
  rolDestinatario: z.enum(ROLES_DESTINATARIO).optional(),
  areaEmisoraCodigo: z.string().trim().max(40).optional(),
  fechaDesde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  fechaHasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  orden: z.enum(['enviado_desc', 'enviado_asc', 'limite_asc', 'asunto_asc']).optional().default('enviado_desc'),
  pagina: z.coerce.number().int().min(1).max(500).optional().default(1),
  limite: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const enviadosQuerySchema = z.object({
  busqueda: z.string().trim().max(160).optional(),
  tipoCodigo: z.string().trim().max(60).optional(),
  expedienteId: z.string().uuid().optional(),
  estadoComunicacion: z.enum(ESTADOS_COMUNICACION).optional(),
  areaDestinoCodigo: z.string().trim().max(40).optional(),
  fechaDesde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  fechaHasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  orden: z.enum(['enviado_desc', 'enviado_asc', 'asunto_asc']).optional().default('enviado_desc'),
  pagina: z.coerce.number().int().min(1).max(500).optional().default(1),
  limite: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export const confirmarRecepcionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(6).max(120).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    observacion: z.string().trim().max(600).optional().nullable(),
  })
  .strict()
  .optional()
  .default({});

export interface BandejaRecibidoItemDTO {
  entregaId: string;
  comunicacionId: string;
  documentoId: string;
  versionDocumento: number;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  asunto: string;
  cutReferencia: string | null;
  expedienteId: string | null;
  areaEmisoraId: string;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  enviadoPorUsuarioId: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  enviadoEn: string;
  areaDestinoId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  usuarioDestinoId: string | null;
  usuarioDestinoNombre: string | null;
  esEnvioNominado: boolean;
  rolDestinatario: RolDestinatario;
  finalidad: FinalidadComunicacion;
  finalidadEtiqueta: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  estadoComunicacion: EstadoComunicacion;
  estadoComunicacionEtiqueta: string;
  pendienteLectura: boolean;
  leido: boolean;
  pendienteConfirmacionRecepcion: boolean;
  recepcionConfirmada: boolean;
  pendienteAtencion: boolean;
  fechaLimite: string | null;
  leidoEn: string | null;
  leidoPorNombre: string | null;
  recibidoEn: string | null;
  recibidoPorUsuarioId: string | null;
  recibidoPorNombre: string | null;
  recibidoPorCargo: string | null;
  versionConcurrencia: number;
  cantidadAdjuntos: number;
  cantidadItems: number;
  tienePdfDisponible: boolean;
  sha256Documento: string;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  tipoRespaldoEmision: TipoRespaldoEmision;
  observacionEnvio: string | null;
  accionesPermitidas: {
    verDetalle: boolean;
    marcarLeido: boolean;
    confirmarRecepcion: boolean;
    descargarPdf: boolean;
    verAdjuntos: boolean;
    iniciarAtencion?: boolean;
    responder?: boolean;
    solicitarInfoComplementaria?: boolean;
    derivar?: boolean;
    atender?: boolean;
  };
}

export interface ContadoresRecibidosDTO {
  total: number;
  pendienteLectura: number;
  leidosPendienteConfirmar: number;
  pendienteConfirmacion: number;
  recepcionConfirmada: number;
  pendienteAtencion: number;
  pendienteRespuesta: number;
  asignadosAMi: number;
  observados: number;
  subsanados: number;
  atendidos: number;
  archivados: number;
  enCopiaInformativa: number;
}

export interface EntregaSeguimientoEnviadoDTO extends EntregaDistribucionDTO {
  leidoEn: string | null;
  recibidoEn: string | null;
  recibidoPorNombre: string | null;
  recibidoPorCargo: string | null;
  pendienteLectura: boolean;
  pendienteConfirmacion: boolean;
  recepcionConfirmada: boolean;
  pendienteAtencion: boolean;
}

export interface BandejaEnviadoItemDTO extends Omit<DistribucionDocumentoDTO, 'entregas'> {
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  cantidadItems: number;
  tienePdfDisponible: boolean;
  entregas: EntregaSeguimientoEnviadoDTO[];
  resumenSeguimiento: {
    totalDestinatarios: number;
    pendientesLectura: number;
    leidosPendienteConfirmar: number;
    recepcionesConfirmadas: number;
    pendientesAtencion: number;
    finalizadosOCerrados: number;
  };
}

export interface ActuacionComunicacionDTO {
  actuacionId: string;
  comunicacionId: string;
  entregaId: string | null;
  tipoActuacion: string;
  estadoAnterior: string | null;
  estadoNuevo: string;
  actorUsuarioId: string;
  actorNombre: string;
  actorCargo: string;
  detalle: string;
  creadoEn: string;
}

export interface DetalleComunicacionDTO {
  comunicacionId: string;
  documentoId: string;
  versionDocumento: number;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  fechaDocumento: string;
  asunto: string;
  referencia: string | null;
  cutReferencia: string | null;
  cuerpoHtml: string;
  antecedentesHtml: string | null;
  conclusionesHtml: string | null;
  areaEmisoraId: string;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  enviadoPorUsuarioId: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  enviadoEn: string;
  estadoComunicacion: EstadoComunicacion;
  estadoComunicacionEtiqueta: string;
  tipoRespaldoEmision: TipoRespaldoEmision;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  observacionEnvio: string | null;
  sha256Documento: string;
  tienePdfDisponible: boolean;
  esRemitente: boolean;
  entregaPropia: EntregaSeguimientoEnviadoDTO | null;
  entregas: EntregaSeguimientoEnviadoDTO[];
  items: ItemSolicitudConAtencionDTO[];
  adjuntos: AdjuntoDocumentoDTO[];
  actuaciones: ActuacionComunicacionDTO[];
  relacionesDocumentales?: DocumentoRelacionadoDTO[];
  solicitudesInfoComplementaria?: SolicitudInfoComplementariaDTO[];
  derivaciones?: DerivacionRegistradaDTO[];
  accionesPermitidas?: {
    iniciarAtencion: boolean;
    responder: boolean;
    solicitarInfoComplementaria: boolean;
    responderInfoComplementaria: boolean;
    derivar: boolean;
    atender: boolean;
    darConformidad: boolean;
    finalizar: boolean;
    cerrarConocimiento: boolean;
  };
}

export interface ResultadoConfirmacionRecepcionDTO {
  entregaId: string;
  comunicacionId: string;
  documentoId: string;
  estadoAnterior: EstadoDestinatario;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  estadoComunicacion: EstadoComunicacion;
  recibidoPorUsuarioId: string;
  recibidoPorNombre: string;
  recibidoPorCargo: string;
  areaDestinoId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  recibidoEn: string;
  versionConcurrencia: number;
  actuacionId: string | null;
  actuacionRegistrada: boolean;
  reutilizadoPorIdempotencia: boolean;
}

const ESTADOS_PENDIENTES_ATENCION = new Set<EstadoDestinatario>([
  'RECEPCION_CONFIRMADA',
  'EN_ATENCION',
  'ATENCION_PARCIAL',
  'PENDIENTE_INFO_COMPLEMENTARIA',
]);

function esEntregaPendienteAtencion(
  rol: RolDestinatario,
  finalidad: FinalidadComunicacion,
  estado: EstadoDestinatario,
): boolean {
  return rol === 'PRINCIPAL' && finalidad !== 'PARA_CONOCIMIENTO' && ESTADOS_PENDIENTES_ATENCION.has(estado);
}

function esTipoRespaldoDemoOAutenticado(tipoRespaldo: string): boolean {
  return tipoRespaldo === 'FIRMA_DIGITAL_DNIE_DEMO' || tipoRespaldo === 'CONFIRMACION_AUTENTICADA';
}

function extraerIdempotencyKeyDeActuacion(metadatos: unknown): string | null {
  if (metadatos && typeof metadatos === 'object' && !Array.isArray(metadatos)) {
    const val = (metadatos as Record<string, unknown>).idempotencyKey;
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  }
  return null;
}

/**
 * Bandeja real de comunicaciones RECIBIDAS desde sigd_doc.comunicacion_destinatario.
 * Mantiene aislamiento estricto por dependencia activa y destinatario nominado (sin acceso global por EXPEDIENTE_LEER).
 */
export async function listarBandejaRecibidos(
  db: Conexion,
  queryRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  recibidos: BandejaRecibidoItemDTO[];
  contadores: ContadoresRecibidosDTO;
  paginacion: { pagina: number; limite: number; total: number; totalPaginas: number };
}> {
  const q = recibidosQuerySchema.parse(queryRaw ?? {});
  const { actor } = actorResuelto;
  const esAutoridad = esAutoridadCompetenteEnDependencia(actor);

  const scopeParams: unknown[] = [actor.usuarioId, actor.areaActivaId, esAutoridad, actor.esCuentaTemporalFirmaDemo];
  const filtroLimpiezaAcademica = process.env.SIGD_ENTORNO_OFICIAL !== 'true'
    ? `AND NOT EXISTS (
         SELECT 1 FROM sigd_doc.documento_institucional_evento ev_excl
          WHERE ev_excl.documento_id = d.documento_id
            AND ev_excl.tipo_evento = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA'
       )`
    : '';

  const scopeWhere = `
    (
      (cd.es_envio_nominado = TRUE AND cd.usuario_destino_id = $1::uuid)
      OR ($2::uuid IS NOT NULL AND cd.area_destino_id = $2::uuid AND (cd.es_envio_nominado = FALSE OR $3::boolean))
    )
    AND (
      $4::boolean = FALSE
      OR d.creado_por = $1::uuid
      OR d.numero_oficial ~ '-(209[0-9]|2[1-9][0-9]{2})-'
      OR ci.tipo_respaldo_emision = 'FIRMA_DIGITAL_DNIE_DEMO'
    )
    AND ci.estado_comunicacion NOT IN ('SUSTITUIDA', 'DEJADA_SIN_EFECTO')
    ${filtroLimpiezaAcademica}
  `;

  const contRes = await db.query<{
    total: string;
    pendiente_lectura: string;
    leidos_pendiente_confirmar: string;
    pendiente_confirmacion: string;
    recepcion_confirmada: string;
    pendiente_atencion: string;
    pendiente_respuesta?: string;
    asignados_a_mi?: string;
    observados?: string;
    subsanados?: string;
    atendidos?: string;
    archivados?: string;
    en_copia_informativa: string;
  }>(
    `SELECT COUNT(*)::text AS total,
            COUNT(*) FILTER (WHERE cd.estado_destinatario = 'ENTREGADO')::text AS pendiente_lectura,
            COUNT(*) FILTER (WHERE cd.estado_destinatario = 'LEIDO')::text AS leidos_pendiente_confirmar,
            COUNT(*) FILTER (WHERE cd.estado_destinatario IN ('ENTREGADO', 'LEIDO'))::text AS pendiente_confirmacion,
            COUNT(*) FILTER (WHERE cd.estado_destinatario = 'RECEPCION_CONFIRMADA')::text AS recepcion_confirmada,
            COUNT(*) FILTER (
              WHERE cd.rol_destinatario = 'PRINCIPAL'
                AND cd.finalidad <> 'PARA_CONOCIMIENTO'
                AND cd.estado_destinatario IN ('RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL', 'PENDIENTE_INFO_COMPLEMENTARIA')
            )::text AS pendiente_atencion,
            COUNT(*) FILTER (
              WHERE cd.rol_destinatario = 'PRINCIPAL'
                AND (cd.requiere_respuesta_documental = TRUE OR cd.finalidad IN ('PARA_RESPUESTA', 'PARA_APROBACION'))
                AND cd.estado_destinatario IN ('ENTREGADO', 'LEIDO', 'RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL', 'PENDIENTE_INFO_COMPLEMENTARIA')
            )::text AS pendiente_respuesta,
            COUNT(*) FILTER (
              WHERE cd.usuario_destino_id = $1::uuid
                 OR COALESCE(cd.asignado_a_usuario_id, '00000000-0000-0000-0000-000000000000'::uuid) = $1::uuid
            )::text AS asignados_a_mi,
            COUNT(*) FILTER (
              WHERE cd.estado_destinatario = 'PENDIENTE_INFO_COMPLEMENTARIA' OR cd.observado_en IS NOT NULL
            )::text AS observados,
            COUNT(*) FILTER (
              WHERE cd.subsanado_en IS NOT NULL
            )::text AS subsanados,
            COUNT(*) FILTER (
              WHERE cd.estado_destinatario IN ('RESPONDIDO', 'ATENDIDO_CONFORME', 'CERRADO_CONOCIMIENTO', 'CERRADO_DESFAVORABLE')
            )::text AS atendidos,
            COUNT(*) FILTER (
              WHERE cd.estado_destinatario = 'ARCHIVADO' OR ci.estado_comunicacion = 'ARCHIVADA'
            )::text AS archivados,
            COUNT(*) FILTER (WHERE cd.rol_destinatario = 'COPIA' OR cd.finalidad = 'PARA_CONOCIMIENTO')::text AS en_copia_informativa
       FROM sigd_doc.comunicacion_destinatario cd
       JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
      WHERE ${scopeWhere}`,
    scopeParams,
  );

  const cr = contRes.rows[0];
  const contadores: ContadoresRecibidosDTO = {
    total: Number(cr?.total ?? 0),
    pendienteLectura: Number(cr?.pendiente_lectura ?? 0),
    leidosPendienteConfirmar: Number(cr?.leidos_pendiente_confirmar ?? 0),
    pendienteConfirmacion: Number(cr?.pendiente_confirmacion ?? 0),
    recepcionConfirmada: Number(cr?.recepcion_confirmada ?? 0),
    pendienteAtencion: Number(cr?.pendiente_atencion ?? 0),
    pendienteRespuesta: Number(cr?.pendiente_respuesta ?? 0),
    asignadosAMi: Number(cr?.asignados_a_mi ?? 0),
    observados: Number(cr?.observados ?? 0),
    subsanados: Number(cr?.subsanados ?? 0),
    atendidos: Number(cr?.atendidos ?? 0),
    archivados: Number(cr?.archivados ?? 0),
    enCopiaInformativa: Number(cr?.en_copia_informativa ?? 0),
  };

  const params: unknown[] = [...scopeParams];
  const condiciones: string[] = [scopeWhere];

  if (q.busqueda) {
    params.push(`%${q.busqueda}%`);
    const p = `$${params.length}`;
    condiciones.push(
      `(ci.asunto_snapshot ILIKE ${p} OR COALESCE(d.numero_oficial, '') ILIKE ${p} OR ci.enviado_por_nombre_snapshot ILIKE ${p} OR ci.area_emisora_nombre_snapshot ILIKE ${p} OR COALESCE(ci.cut_referencia, '') ILIKE ${p})`,
    );
  }
  if (q.tipoCodigo) {
    params.push(q.tipoCodigo.toUpperCase());
    condiciones.push(`UPPER(d.tipo_codigo) = $${params.length}`);
  }
  if (q.expedienteId) {
    params.push(q.expedienteId);
    condiciones.push(`(ci.expediente_id = $${params.length}::uuid OR d.expediente_id = $${params.length}::uuid)`);
  }
  if (q.estadoDestinatario === 'PENDIENTE_CONFIRMACION') {
    condiciones.push(`cd.estado_destinatario IN ('ENTREGADO', 'LEIDO')`);
  } else if (q.estadoDestinatario === 'PENDIENTE_ATENCION') {
    condiciones.push(
      `cd.rol_destinatario = 'PRINCIPAL' AND cd.finalidad <> 'PARA_CONOCIMIENTO' AND cd.estado_destinatario IN ('RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL', 'PENDIENTE_INFO_COMPLEMENTARIA')`,
    );
  } else if (q.estadoDestinatario === 'PENDIENTE_RESPUESTA') {
    condiciones.push(
      `cd.rol_destinatario = 'PRINCIPAL' AND (cd.requiere_respuesta_documental = TRUE OR cd.finalidad IN ('PARA_RESPUESTA', 'PARA_APROBACION')) AND cd.estado_destinatario IN ('ENTREGADO', 'LEIDO', 'RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL', 'PENDIENTE_INFO_COMPLEMENTARIA')`,
    );
  } else if (q.estadoDestinatario === 'ASIGNADOS') {
    condiciones.push(
      `(cd.usuario_destino_id = $1::uuid OR COALESCE(cd.asignado_a_usuario_id, '00000000-0000-0000-0000-000000000000'::uuid) = $1::uuid)`,
    );
  } else if (q.estadoDestinatario === 'OBSERVADOS') {
    condiciones.push(`(cd.estado_destinatario = 'PENDIENTE_INFO_COMPLEMENTARIA' OR cd.observado_en IS NOT NULL)`);
  } else if (q.estadoDestinatario === 'SUBSANADOS') {
    condiciones.push(`cd.subsanado_en IS NOT NULL`);
  } else if (q.estadoDestinatario === 'ATENDIDOS') {
    condiciones.push(
      `cd.estado_destinatario IN ('RESPONDIDO', 'ATENDIDO_CONFORME', 'CERRADO_CONOCIMIENTO', 'CERRADO_DESFAVORABLE')`,
    );
  } else if (q.estadoDestinatario === 'ARCHIVADOS') {
    condiciones.push(`(cd.estado_destinatario = 'ARCHIVADO' OR ci.estado_comunicacion = 'ARCHIVADA')`);
  } else if (q.estadoDestinatario) {
    params.push(q.estadoDestinatario);
    condiciones.push(`cd.estado_destinatario = $${params.length}`);
  }
  if (q.finalidad) {
    params.push(q.finalidad);
    condiciones.push(`cd.finalidad = $${params.length}`);
  }
  if (q.rolDestinatario) {
    params.push(q.rolDestinatario);
    condiciones.push(`cd.rol_destinatario = $${params.length}`);
  }
  if (q.areaEmisoraCodigo) {
    params.push(q.areaEmisoraCodigo.toUpperCase());
    condiciones.push(`UPPER(ci.area_emisora_codigo) = $${params.length}`);
  }
  if (q.fechaDesde) {
    params.push(q.fechaDesde);
    condiciones.push(`ci.enviado_en >= $${params.length}::date`);
  }
  if (q.fechaHasta) {
    params.push(q.fechaHasta);
    condiciones.push(`ci.enviado_en < ($${params.length}::date + INTERVAL '1 day')`);
  }

  const whereSql = condiciones.join(' AND ');
  const orderSql: Record<typeof q.orden, string> = {
    enviado_desc: 'ci.enviado_en DESC, cd.creado_en DESC',
    enviado_asc: 'ci.enviado_en ASC, cd.creado_en ASC',
    limite_asc: 'cd.fecha_limite ASC NULLS LAST, ci.enviado_en DESC',
    asunto_asc: 'LOWER(ci.asunto_snapshot) ASC, ci.enviado_en DESC',
  };

  const totalRes = await db.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total
       FROM sigd_doc.comunicacion_destinatario cd
       JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
      WHERE ${whereSql}`,
    params,
  );
  const total = Number(totalRes.rows[0]?.total ?? 0);
  const offset = (q.pagina - 1) * q.limite;
  const listParams = [...params, q.limite, offset];

  const rowsRes = await db.query<{
    entrega_id: string;
    comunicacion_id: string;
    documento_id: string;
    version_documento: number;
    tipo_codigo: string;
    numero_oficial: string | null;
    asunto_snapshot: string;
    cut_referencia: string | null;
    expediente_id: string | null;
    area_emisora_id: string;
    area_emisora_codigo: string;
    area_emisora_nombre_snapshot: string;
    enviado_por_usuario_id: string;
    enviado_por_nombre_snapshot: string;
    enviado_por_cargo_snapshot: string;
    enviado_en: Date;
    area_destino_id: string;
    area_destino_codigo: string;
    area_destino_nombre_snapshot: string;
    usuario_destino_id: string | null;
    usuario_destino_nombre_snapshot: string | null;
    es_envio_nominado: boolean;
    rol_destinatario: RolDestinatario;
    finalidad: FinalidadComunicacion;
    estado_destinatario: EstadoDestinatario;
    estado_comunicacion: EstadoComunicacion;
    fecha_limite: Date | null;
    leido_en: Date | null;
    leido_por_nombre: string | null;
    recibido_en: Date | null;
    recibido_por_usuario_id: string | null;
    recibido_por_nombre_snapshot: string | null;
    recibido_por_cargo_snapshot: string | null;
    version_concurrencia: number;
    cantidad_adjuntos: string;
    cantidad_items: string;
    tiene_pdf_disponible: boolean;
    sha256_documento: string;
    es_demostracion_academica: boolean;
    emision_oficial: boolean;
    tipo_respaldo_emision: TipoRespaldoEmision;
    observacion_envio: string | null;
  }>(
    `SELECT cd.entrega_id::text,
            ci.comunicacion_id::text,
            ci.documento_id::text,
            ci.version_documento,
            d.tipo_codigo,
            d.numero_oficial,
            ci.asunto_snapshot,
            ci.cut_referencia,
            ci.expediente_id::text,
            ci.area_emisora_id::text,
            ci.area_emisora_codigo,
            ci.area_emisora_nombre_snapshot,
            ci.enviado_por_usuario_id::text,
            ci.enviado_por_nombre_snapshot,
            ci.enviado_por_cargo_snapshot,
            ci.enviado_en,
            cd.area_destino_id::text,
            cd.area_destino_codigo,
            cd.area_destino_nombre_snapshot,
            cd.usuario_destino_id::text,
            cd.usuario_destino_nombre_snapshot,
            cd.es_envio_nominado,
            cd.rol_destinatario,
            cd.finalidad,
            cd.estado_destinatario,
            ci.estado_comunicacion,
            cd.fecha_limite,
            cd.leido_en,
            COALESCE(pn_l.nombre_completo, u_l.usuario) AS leido_por_nombre,
            cd.recibido_en,
            cd.recibido_por_usuario_id::text,
            cd.recibido_por_nombre_snapshot,
            cd.recibido_por_cargo_snapshot,
            cd.version_concurrencia,
            (SELECT COUNT(*)::text FROM sigd_doc.documento_institucional_adjunto adj
              WHERE adj.documento_id = ci.documento_id AND adj.version_documento = ci.version_documento AND adj.eliminado_en IS NULL) AS cantidad_adjuntos,
            (SELECT COUNT(*)::text FROM sigd_doc.documento_item_solicitud it
              WHERE it.documento_id = ci.documento_id AND it.version_documento = ci.version_documento) AS cantidad_items,
            (d.s3_key IS NOT NULL OR ci.sha256_documento IS NOT NULL) AS tiene_pdf_disponible,
            ci.sha256_documento,
            ci.es_demostracion_academica,
            ci.emision_oficial,
            ci.tipo_respaldo_emision,
            ci.observacion_envio
       FROM sigd_doc.comunicacion_destinatario cd
       JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
       LEFT JOIN sigd_auth.cuenta_usuario u_l ON u_l.id_usuario = cd.leido_por_usuario_id
       LEFT JOIN sigd_auth.persona_natural pn_l ON pn_l.id_persona = u_l.id_persona
      WHERE ${whereSql}
      ORDER BY ${orderSql[q.orden]}
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );

  const recibidos: BandejaRecibidoItemDTO[] = rowsRes.rows.map((r) => {
    const plantilla = obtenerPlantillaDocumental(r.tipo_codigo);
    const entregaAuth = {
      areaDestinoId: r.area_destino_id,
      usuarioDestinoId: r.usuario_destino_id,
      esEnvioNominado: Boolean(r.es_envio_nominado),
      rolDestinatario: r.rol_destinatario,
      estadoDestinatario: r.estado_destinatario,
    };
    const objCtx = {
      tipoCodigo: r.tipo_codigo,
      areaEmisoraId: r.area_emisora_id,
      enviadoPorUsuarioId: r.enviado_por_usuario_id,
      estadoComunicacion: r.estado_comunicacion,
      entregaDestino: entregaAuth,
      esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(r.tipo_respaldo_emision),
    };
    const puedeConfirmarAuth = evaluarAutorizacionComunicacion(actor, 'CONFIRMAR_RECEPCION', objCtx).autorizado;
    const puedeDescargarPdf = evaluarAutorizacionComunicacion(actor, 'DESCARGAR_DOCUMENTO', objCtx).autorizado;
    const puedeVerAdjuntos = evaluarAutorizacionComunicacion(actor, 'DESCARGAR_ANEXO', objCtx).autorizado;
    const puedeResponderAuth =
      r.rol_destinatario === 'PRINCIPAL' && evaluarAutorizacionComunicacion(actor, 'RESPONDER', objCtx).autorizado;
    const puedeIniciarAuth =
      r.rol_destinatario === 'PRINCIPAL' && evaluarAutorizacionComunicacion(actor, 'INICIAR_ATENCION', objCtx).autorizado;
    const estadoPermiteGestion = ['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL'].includes(r.estado_destinatario);

    const esPendienteLectura = r.estado_destinatario === 'ENTREGADO';
    const estaLeido = r.estado_destinatario === 'LEIDO' || r.leido_en !== null;
    const estaPendienteConfirmacion = r.estado_destinatario === 'ENTREGADO' || r.estado_destinatario === 'LEIDO';
    const estaRecepcionConfirmada = r.estado_destinatario === 'RECEPCION_CONFIRMADA' || r.recibido_en !== null;
    const estaPendienteAtencion = esEntregaPendienteAtencion(r.rol_destinatario, r.finalidad, r.estado_destinatario);

    return {
      entregaId: r.entrega_id,
      comunicacionId: r.comunicacion_id,
      documentoId: r.documento_id,
      versionDocumento: Number(r.version_documento),
      tipoCodigo: r.tipo_codigo,
      tipoNombre: plantilla?.nombre ?? r.tipo_codigo,
      numeroOficial: r.numero_oficial,
      asunto: r.asunto_snapshot,
      cutReferencia: r.cut_referencia,
      expedienteId: r.expediente_id,
      areaEmisoraId: r.area_emisora_id,
      areaEmisoraCodigo: r.area_emisora_codigo,
      areaEmisoraNombre: r.area_emisora_nombre_snapshot,
      enviadoPorUsuarioId: r.enviado_por_usuario_id,
      enviadoPorNombre: r.enviado_por_nombre_snapshot,
      enviadoPorCargo: r.enviado_por_cargo_snapshot,
      enviadoEn: r.enviado_en.toISOString(),
      areaDestinoId: r.area_destino_id,
      areaDestinoCodigo: r.area_destino_codigo,
      areaDestinoNombre: r.area_destino_nombre_snapshot,
      usuarioDestinoId: r.usuario_destino_id,
      usuarioDestinoNombre: r.usuario_destino_nombre_snapshot,
      esEnvioNominado: Boolean(r.es_envio_nominado),
      rolDestinatario: r.rol_destinatario,
      finalidad: r.finalidad,
      finalidadEtiqueta: ETIQUETAS_NATURALES_FINALIDAD[r.finalidad],
      estadoDestinatario: r.estado_destinatario,
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[r.estado_destinatario],
      estadoComunicacion: r.estado_comunicacion,
      estadoComunicacionEtiqueta: ETIQUETAS_NATURALES_ESTADO_COMUNICACION[r.estado_comunicacion],
      pendienteLectura: esPendienteLectura,
      leido: estaLeido,
      pendienteConfirmacionRecepcion: estaPendienteConfirmacion,
      recepcionConfirmada: estaRecepcionConfirmada,
      pendienteAtencion: estaPendienteAtencion,
      fechaLimite: r.fecha_limite ? r.fecha_limite.toISOString() : null,
      leidoEn: r.leido_en ? r.leido_en.toISOString() : null,
      leidoPorNombre: r.leido_por_nombre,
      recibidoEn: r.recibido_en ? r.recibido_en.toISOString() : null,
      recibidoPorUsuarioId: r.recibido_por_usuario_id,
      recibidoPorNombre: r.recibido_por_nombre_snapshot,
      recibidoPorCargo: r.recibido_por_cargo_snapshot,
      versionConcurrencia: Number(r.version_concurrencia),
      cantidadAdjuntos: Number(r.cantidad_adjuntos ?? 0),
      cantidadItems: Number(r.cantidad_items ?? 0),
      tienePdfDisponible: Boolean(r.tiene_pdf_disponible),
      sha256Documento: r.sha256_documento,
      esDemostracionAcademica: Boolean(r.es_demostracion_academica),
      emisionOficial: Boolean(r.emision_oficial),
      tipoRespaldoEmision: r.tipo_respaldo_emision,
      observacionEnvio: r.observacion_envio,
      accionesPermitidas: {
        verDetalle: true,
        marcarLeido: esPendienteLectura,
        confirmarRecepcion: estaPendienteConfirmacion && puedeConfirmarAuth,
        descargarPdf: puedeDescargarPdf && Boolean(r.tiene_pdf_disponible),
        verAdjuntos: puedeVerAdjuntos && Number(r.cantidad_adjuntos ?? 0) > 0,
        iniciarAtencion: r.estado_destinatario === 'RECEPCION_CONFIRMADA' && puedeIniciarAuth,
        responder: estadoPermiteGestion && puedeResponderAuth,
        solicitarInfoComplementaria: estadoPermiteGestion && puedeResponderAuth,
        derivar: estadoPermiteGestion && puedeIniciarAuth,
        atender: r.rol_destinatario === 'PRINCIPAL' && ['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL'].includes(r.estado_destinatario) && puedeIniciarAuth,
      },
    };
  });

  return {
    recibidos,
    contadores,
    paginacion: {
      pagina: q.pagina,
      limite: q.limite,
      total,
      totalPaginas: total > 0 ? Math.ceil(total / q.limite) : 0,
    },
  };
}

/**
 * Bandeja real de comunicaciones ENVIADAS desde sigd_doc.comunicacion_institucional,
 * con seguimiento individual por cada destinatario principal o en copia.
 */
export async function listarBandejaEnviados(
  db: Conexion,
  queryRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  enviados: BandejaEnviadoItemDTO[];
  contadores: {
    total: number;
    pendientesRecepcion: number;
    enCurso: number;
    finalizadas: number;
  };
  paginacion: { pagina: number; limite: number; total: number; totalPaginas: number };
}> {
  const q = enviadosQuerySchema.parse(queryRaw ?? {});
  const { actor } = actorResuelto;

  const filtroLimpiezaAcademica = process.env.SIGD_ENTORNO_OFICIAL !== 'true'
    ? `AND NOT EXISTS (
         SELECT 1 FROM sigd_doc.documento_institucional_evento ev_excl
          WHERE ev_excl.documento_id = ci.documento_id
            AND ev_excl.tipo_evento = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA'
       )`
    : '';

  const scopeParams: unknown[] = [actor.areaActivaId, actor.usuarioId, actor.esCuentaTemporalFirmaDemo];
  const scopeWhere = `
    (
      ($1::uuid IS NOT NULL AND ci.area_emisora_id = $1::uuid)
      OR ci.enviado_por_usuario_id = $2::uuid
    )
    AND ($3::boolean = FALSE OR ci.enviado_por_usuario_id = $2::uuid)
    ${filtroLimpiezaAcademica}
  `;

  const contRes = await db.query<{
    total: string;
    pendientes_recepcion: string;
    en_curso: string;
    finalizadas: string;
  }>(
    `SELECT COUNT(*)::text AS total,
            COUNT(*) FILTER (
              WHERE EXISTS (
                SELECT 1 FROM sigd_doc.comunicacion_destinatario cd2
                 WHERE cd2.comunicacion_id = ci.comunicacion_id
                   AND cd2.estado_destinatario IN ('ENTREGADO', 'LEIDO')
              )
            )::text AS pendientes_recepcion,
            COUNT(*) FILTER (WHERE ci.estado_comunicacion IN ('ENVIADA', 'EN_CURSO', 'ATENDIDA_PARCIALMENTE'))::text AS en_curso,
            COUNT(*) FILTER (WHERE ci.estado_comunicacion IN ('ATENDIDA', 'FINALIZADA', 'ARCHIVADA'))::text AS finalizadas
       FROM sigd_doc.comunicacion_institucional ci
      WHERE ${scopeWhere}`,
    scopeParams,
  );
  const cr = contRes.rows[0];
  const contadores = {
    total: Number(cr?.total ?? 0),
    pendientesRecepcion: Number(cr?.pendientes_recepcion ?? 0),
    enCurso: Number(cr?.en_curso ?? 0),
    finalizadas: Number(cr?.finalizadas ?? 0),
  };

  const params: unknown[] = [...scopeParams];
  const condiciones: string[] = [scopeWhere];

  if (q.busqueda) {
    params.push(`%${q.busqueda}%`);
    const p = `$${params.length}`;
    condiciones.push(
      `(ci.asunto_snapshot ILIKE ${p} OR COALESCE(d.numero_oficial, '') ILIKE ${p} OR COALESCE(ci.cut_referencia, '') ILIKE ${p} OR ci.enviado_por_nombre_snapshot ILIKE ${p})`,
    );
  }
  if (q.tipoCodigo) {
    params.push(q.tipoCodigo.toUpperCase());
    condiciones.push(`UPPER(d.tipo_codigo) = $${params.length}`);
  }
  if (q.expedienteId) {
    params.push(q.expedienteId);
    condiciones.push(`(ci.expediente_id = $${params.length}::uuid OR d.expediente_id = $${params.length}::uuid)`);
  }
  if (q.estadoComunicacion) {
    params.push(q.estadoComunicacion);
    condiciones.push(`ci.estado_comunicacion = $${params.length}`);
  }
  if (q.areaDestinoCodigo) {
    params.push(q.areaDestinoCodigo.toUpperCase());
    condiciones.push(
      `EXISTS (SELECT 1 FROM sigd_doc.comunicacion_destinatario cd3 WHERE cd3.comunicacion_id = ci.comunicacion_id AND UPPER(cd3.area_destino_codigo) = $${params.length})`,
    );
  }
  if (q.fechaDesde) {
    params.push(q.fechaDesde);
    condiciones.push(`ci.enviado_en >= $${params.length}::date`);
  }
  if (q.fechaHasta) {
    params.push(q.fechaHasta);
    condiciones.push(`ci.enviado_en < ($${params.length}::date + INTERVAL '1 day')`);
  }

  const whereSql = condiciones.join(' AND ');
  const orderSql: Record<typeof q.orden, string> = {
    enviado_desc: 'ci.enviado_en DESC',
    enviado_asc: 'ci.enviado_en ASC',
    asunto_asc: 'LOWER(ci.asunto_snapshot) ASC, ci.enviado_en DESC',
  };

  const totalRes = await db.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total
       FROM sigd_doc.comunicacion_institucional ci
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
      WHERE ${whereSql}`,
    params,
  );
  const total = Number(totalRes.rows[0]?.total ?? 0);
  const offset = (q.pagina - 1) * q.limite;
  const listParams = [...params, q.limite, offset];

  const comRes = await db.query<{
    comunicacion_id: string;
    documento_id: string;
    version_documento: number;
    tipo_codigo: string;
    numero_oficial: string | null;
    area_emisora_id: string;
    area_emisora_codigo: string;
    area_emisora_nombre_snapshot: string;
    enviado_por_usuario_id: string;
    enviado_por_nombre_snapshot: string;
    enviado_por_cargo_snapshot: string;
    nivel_actuacion: 'OPERATIVO' | 'TECNICO' | 'DIRECTIVO';
    tipo_respaldo_emision: TipoRespaldoEmision;
    expediente_id: string | null;
    cut_referencia: string | null;
    asunto_snapshot: string;
    estado_comunicacion: EstadoComunicacion;
    es_demostracion_academica: boolean;
    emision_oficial: boolean;
    observacion_envio: string | null;
    enviado_en: Date;
    cantidad_adjuntos: string;
    cantidad_items: string;
    tiene_pdf_disponible: boolean;
  }>(
    `SELECT ci.comunicacion_id::text,
            ci.documento_id::text,
            ci.version_documento,
            d.tipo_codigo,
            d.numero_oficial,
            ci.area_emisora_id::text,
            ci.area_emisora_codigo,
            ci.area_emisora_nombre_snapshot,
            ci.enviado_por_usuario_id::text,
            ci.enviado_por_nombre_snapshot,
            ci.enviado_por_cargo_snapshot,
            ci.nivel_actuacion,
            ci.tipo_respaldo_emision,
            ci.expediente_id::text,
            ci.cut_referencia,
            ci.asunto_snapshot,
            ci.estado_comunicacion,
            ci.es_demostracion_academica,
            ci.emision_oficial,
            ci.observacion_envio,
            ci.enviado_en,
            (SELECT COUNT(*)::text FROM sigd_doc.documento_institucional_adjunto adj
              WHERE adj.documento_id = ci.documento_id AND adj.version_documento = ci.version_documento AND adj.eliminado_en IS NULL) AS cantidad_adjuntos,
            (SELECT COUNT(*)::text FROM sigd_doc.documento_item_solicitud it
              WHERE it.documento_id = ci.documento_id AND it.version_documento = ci.version_documento) AS cantidad_items,
            (d.s3_key IS NOT NULL OR ci.sha256_documento IS NOT NULL) AS tiene_pdf_disponible
       FROM sigd_doc.comunicacion_institucional ci
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
      WHERE ${whereSql}
      ORDER BY ${orderSql[q.orden]}
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );

  const comIds = comRes.rows.map((r) => r.comunicacion_id);
  const entregasMap = new Map<string, EntregaSeguimientoEnviadoDTO[]>();
  if (comIds.length > 0) {
    const entRes = await db.query<{
      comunicacion_id: string;
      entrega_id: string;
      area_destino_id: string;
      area_destino_codigo: string;
      area_destino_nombre_snapshot: string;
      usuario_destino_id: string | null;
      usuario_destino_nombre_snapshot: string | null;
      usuario_destino_cargo_snapshot: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      estado_destinatario: EstadoDestinatario;
      fecha_limite: Date | null;
      leido_en: Date | null;
      recibido_en: Date | null;
      recibido_por_nombre_snapshot: string | null;
      recibido_por_cargo_snapshot: string | null;
      creado_en: Date;
    }>(
      `SELECT comunicacion_id::text, entrega_id::text, area_destino_id::text, area_destino_codigo,
              area_destino_nombre_snapshot, usuario_destino_id::text, usuario_destino_nombre_snapshot,
              usuario_destino_cargo_snapshot, es_envio_nominado, rol_destinatario, finalidad,
              estado_destinatario, fecha_limite, leido_en, recibido_en,
              recibido_por_nombre_snapshot, recibido_por_cargo_snapshot, creado_en
         FROM sigd_doc.comunicacion_destinatario
        WHERE comunicacion_id = ANY($1::uuid[])
        ORDER BY (rol_destinatario = 'PRINCIPAL') DESC, area_destino_codigo ASC`,
      [comIds],
    );
    for (const e of entRes.rows) {
      const lista = entregasMap.get(e.comunicacion_id) ?? [];
      lista.push(mapearEntregaSeguimiento(e));
      entregasMap.set(e.comunicacion_id, lista);
    }
  }

  const enviados: BandejaEnviadoItemDTO[] = comRes.rows.map((c) => {
    const plantilla = obtenerPlantillaDocumental(c.tipo_codigo);
    const entregas = entregasMap.get(c.comunicacion_id) ?? [];
    return {
      comunicacionId: c.comunicacion_id,
      documentoId: c.documento_id,
      versionDocumento: Number(c.version_documento),
      tipoCodigo: c.tipo_codigo,
      tipoNombre: plantilla?.nombre ?? c.tipo_codigo,
      numeroOficial: c.numero_oficial,
      areaEmisoraId: c.area_emisora_id,
      areaEmisoraCodigo: c.area_emisora_codigo,
      areaEmisoraNombre: c.area_emisora_nombre_snapshot,
      enviadoPorUsuarioId: c.enviado_por_usuario_id,
      enviadoPorNombre: c.enviado_por_nombre_snapshot,
      enviadoPorCargo: c.enviado_por_cargo_snapshot,
      nivelActuacion: c.nivel_actuacion,
      tipoRespaldoEmision: c.tipo_respaldo_emision,
      expedienteId: c.expediente_id,
      cutReferencia: c.cut_referencia,
      asunto: c.asunto_snapshot,
      estadoComunicacion: c.estado_comunicacion,
      estadoComunicacionEtiqueta: ETIQUETAS_NATURALES_ESTADO_COMUNICACION[c.estado_comunicacion],
      esDemostracionAcademica: Boolean(c.es_demostracion_academica),
      emisionOficial: Boolean(c.emision_oficial),
      observacionEnvio: c.observacion_envio,
      enviadoEn: c.enviado_en.toISOString(),
      cantidadAdjuntos: Number(c.cantidad_adjuntos ?? 0),
      cantidadItems: Number(c.cantidad_items ?? 0),
      tienePdfDisponible: Boolean(c.tiene_pdf_disponible),
      entregas,
      resumenSeguimiento: {
        totalDestinatarios: entregas.length,
        pendientesLectura: entregas.filter((e) => e.estadoDestinatario === 'ENTREGADO').length,
        leidosPendienteConfirmar: entregas.filter((e) => e.estadoDestinatario === 'LEIDO').length,
        recepcionesConfirmadas: entregas.filter((e) => e.recepcionConfirmada).length,
        pendientesAtencion: entregas.filter((e) => e.pendienteAtencion).length,
        finalizadosOCerrados: entregas.filter((e) =>
          ['ATENDIDO_CONFORME', 'CERRADO_CONOCIMIENTO', 'CERRADO_DESFAVORABLE', 'DEVUELTO', 'ARCHIVADO'].includes(
            e.estadoDestinatario,
          ),
        ).length,
      },
    };
  });

  return {
    enviados,
    contadores,
    paginacion: {
      pagina: q.pagina,
      limite: q.limite,
      total,
      totalPaginas: total > 0 ? Math.ceil(total / q.limite) : 0,
    },
  };
}

function mapearEntregaSeguimiento(e: {
  entrega_id: string;
  area_destino_id: string;
  area_destino_codigo: string;
  area_destino_nombre_snapshot: string;
  usuario_destino_id: string | null;
  usuario_destino_nombre_snapshot: string | null;
  usuario_destino_cargo_snapshot: string | null;
  es_envio_nominado: boolean;
  rol_destinatario: RolDestinatario;
  finalidad: FinalidadComunicacion;
  estado_destinatario: EstadoDestinatario;
  fecha_limite: Date | null;
  leido_en: Date | null;
  recibido_en: Date | null;
  recibido_por_nombre_snapshot: string | null;
  recibido_por_cargo_snapshot: string | null;
  creado_en: Date;
}): EntregaSeguimientoEnviadoDTO {
  return {
    entregaId: e.entrega_id,
    areaDestinoId: e.area_destino_id,
    areaDestinoCodigo: e.area_destino_codigo,
    areaDestinoNombre: e.area_destino_nombre_snapshot,
    usuarioDestinoId: e.usuario_destino_id,
    usuarioDestinoNombre: e.usuario_destino_nombre_snapshot,
    usuarioDestinoCargo: e.usuario_destino_cargo_snapshot,
    esEnvioNominado: Boolean(e.es_envio_nominado),
    rolDestinatario: e.rol_destinatario,
    finalidad: e.finalidad,
    finalidadEtiqueta: ETIQUETAS_NATURALES_FINALIDAD[e.finalidad],
    estadoDestinatario: e.estado_destinatario,
    estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[e.estado_destinatario],
    fechaLimite: e.fecha_limite ? e.fecha_limite.toISOString() : null,
    creadoEn: e.creado_en.toISOString(),
    leidoEn: e.leido_en ? e.leido_en.toISOString() : null,
    recibidoEn: e.recibido_en ? e.recibido_en.toISOString() : null,
    recibidoPorNombre: e.recibido_por_nombre_snapshot,
    recibidoPorCargo: e.recibido_por_cargo_snapshot,
    pendienteLectura: e.estado_destinatario === 'ENTREGADO',
    pendienteConfirmacion: e.estado_destinatario === 'ENTREGADO' || e.estado_destinatario === 'LEIDO',
    recepcionConfirmada: e.estado_destinatario === 'RECEPCION_CONFIRMADA' || e.recibido_en !== null,
    pendienteAtencion: esEntregaPendienteAtencion(e.rol_destinatario, e.finalidad, e.estado_destinatario),
  };
}

/**
 * Consulta detallada de una comunicación recibida o enviada (documento, ítems, adjuntos,
 * entregas visibles según rol y bitácora inmutable de actuaciones WORM).
 */
export async function obtenerDetalleComunicacion(
  db: Conexion,
  comunicacionId: string,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<DetalleComunicacionDTO> {
  if (!z.string().uuid().safeParse(comunicacionId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'comunicacionId', reason: 'UUID de comunicación inválido.' }] });
  }
  const { actor } = actorResuelto;

  const comRes = await db.query<{
    comunicacion_id: string;
    documento_id: string;
    version_documento: number;
    sha256_documento: string;
    area_emisora_id: string;
    area_emisora_codigo: string;
    area_emisora_nombre_snapshot: string;
    enviado_por_usuario_id: string;
    enviado_por_nombre_snapshot: string;
    enviado_por_cargo_snapshot: string;
    tipo_respaldo_emision: TipoRespaldoEmision;
    cut_referencia: string | null;
    asunto_snapshot: string;
    estado_comunicacion: EstadoComunicacion;
    es_demostracion_academica: boolean;
    emision_oficial: boolean;
    observacion_envio: string | null;
    enviado_en: Date;
    tipo_codigo: string;
    numero_oficial: string | null;
    fecha_documento: Date | string;
    referencia: string | null;
    cuerpo: string;
    antecedentes: string | null;
    conclusiones: string | null;
    creado_por: string;
    s3_key: string | null;
  }>(
    `SELECT ci.comunicacion_id::text, ci.documento_id::text, ci.version_documento, ci.sha256_documento,
            ci.area_emisora_id::text, ci.area_emisora_codigo, ci.area_emisora_nombre_snapshot,
            ci.enviado_por_usuario_id::text, ci.enviado_por_nombre_snapshot, ci.enviado_por_cargo_snapshot,
            ci.tipo_respaldo_emision, ci.cut_referencia, ci.asunto_snapshot, ci.estado_comunicacion,
            ci.es_demostracion_academica, ci.emision_oficial, ci.observacion_envio, ci.enviado_en,
            d.tipo_codigo, d.numero_oficial, d.fecha_documento, d.referencia, d.cuerpo,
            d.antecedentes, d.conclusiones, d.creado_por::text, d.s3_key
       FROM sigd_doc.comunicacion_institucional ci
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
      WHERE ci.comunicacion_id = $1::uuid
      LIMIT 1`,
    [comunicacionId],
  );
  if (comRes.rows.length !== 1) {
    throw new NotFoundError({ message: 'Comunicación institucional no encontrada.' });
  }
  const c = comRes.rows[0];

  const entRes = await db.query<{
    entrega_id: string;
    area_destino_id: string;
    area_destino_codigo: string;
    area_destino_nombre_snapshot: string;
    usuario_destino_id: string | null;
    usuario_destino_nombre_snapshot: string | null;
    usuario_destino_cargo_snapshot: string | null;
    es_envio_nominado: boolean;
    rol_destinatario: RolDestinatario;
    finalidad: FinalidadComunicacion;
    estado_destinatario: EstadoDestinatario;
    fecha_limite: Date | null;
    leido_en: Date | null;
    recibido_en: Date | null;
    recibido_por_nombre_snapshot: string | null;
    recibido_por_cargo_snapshot: string | null;
    creado_en: Date;
  }>(
    `SELECT entrega_id::text, area_destino_id::text, area_destino_codigo, area_destino_nombre_snapshot,
            usuario_destino_id::text, usuario_destino_nombre_snapshot, usuario_destino_cargo_snapshot,
            es_envio_nominado, rol_destinatario, finalidad, estado_destinatario, fecha_limite,
            leido_en, recibido_en, recibido_por_nombre_snapshot, recibido_por_cargo_snapshot, creado_en
       FROM sigd_doc.comunicacion_destinatario
      WHERE comunicacion_id = $1::uuid
      ORDER BY (rol_destinatario = 'PRINCIPAL') DESC, area_destino_codigo ASC`,
    [comunicacionId],
  );

  const entregaActor = entRes.rows.find(
    (e) =>
      (e.es_envio_nominado && e.usuario_destino_id === actor.usuarioId) ||
      (actor.areaActivaId !== null && e.area_destino_id === actor.areaActivaId),
  );

  exigirAutorizacionComunicacion(actor, 'RECIBIR', {
    tipoCodigo: c.tipo_codigo,
    areaEmisoraId: c.area_emisora_id,
    creadoPorUsuarioId: c.creado_por,
    enviadoPorUsuarioId: c.enviado_por_usuario_id,
    estadoComunicacion: c.estado_comunicacion,
    esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(c.tipo_respaldo_emision),
    entregaDestino: entregaActor
      ? {
          areaDestinoId: entregaActor.area_destino_id,
          usuarioDestinoId: entregaActor.usuario_destino_id,
          esEnvioNominado: Boolean(entregaActor.es_envio_nominado),
          rolDestinatario: entregaActor.rol_destinatario,
          estadoDestinatario: entregaActor.estado_destinatario,
        }
      : null,
  });

  const esRemitente =
    (actor.areaActivaId !== null && actor.areaActivaId === c.area_emisora_id) ||
    actor.usuarioId === c.enviado_por_usuario_id ||
    actor.usuarioId === c.creado_por;

  const [items, adjuntos, actRes, relRes] = await Promise.all([
    consultarItemsConAtencion(db, c.documento_id, c.version_documento, entregaActor?.entrega_id),
    listarAdjuntosDocumento(db, c.documento_id, c.version_documento),
    db.query<{
      actuacion_id: string;
      comunicacion_id: string;
      entrega_id: string | null;
      tipo_actuacion: string;
      estado_anterior: string | null;
      estado_nuevo: string;
      documento_sustento_id: string | null;
      actor_usuario_id: string;
      actor_nombre_snapshot: string;
      actor_cargo_snapshot: string;
      detalle: string;
      metadatos: Record<string, unknown> | null;
      creado_en: Date;
    }>(
      `SELECT actuacion_id::text, comunicacion_id::text, entrega_id::text, tipo_actuacion,
              estado_anterior, estado_nuevo, documento_sustento_id::text, actor_usuario_id::text,
              actor_nombre_snapshot, actor_cargo_snapshot, detalle, metadatos, creado_en
         FROM sigd_doc.comunicacion_actuacion
        WHERE comunicacion_id = $1::uuid
          AND ($2::boolean OR entrega_id IS NULL OR entrega_id = $3::uuid)
        ORDER BY creado_en ASC`,
      [comunicacionId, esRemitente, entregaActor?.entrega_id ?? '00000000-0000-0000-0000-000000000000'],
    ),
    consultarRelacionesComunicacionSeguras(db, c.documento_id, actorResuelto),
  ]);

  const entregasVisibles = (esRemitente ? entRes.rows : entregaActor ? [entregaActor] : []).map(mapearEntregaSeguimiento);
  const plantilla = obtenerPlantillaDocumental(c.tipo_codigo);

  const relacionPorDocId = new Map(
    relRes.relacionesDocumentales.map((rel) => [rel.documentoRelacionado.documentoId, rel] as const),
  );

  // Reconstruir solicitudes de información complementaria y sus respuestas
  const solicitudesInfoComplementaria: SolicitudInfoComplementariaDTO[] = [];
  for (const act of actRes.rows) {
    if (act.tipo_actuacion === 'SOLICITUD_INFO_COMPLEMENTARIA') {
      const sub = actRes.rows.find(
        (s) =>
          s.tipo_actuacion === 'SUBSANACION_RECIBIDA' &&
          s.entrega_id === act.entrega_id &&
          s.creado_en.getTime() >= act.creado_en.getTime(),
      );
      solicitudesInfoComplementaria.push({
        actuacionId: act.actuacion_id,
        entregaId: act.entrega_id,
        estado: sub ? 'RESPONDIDA' : 'PENDIENTE',
        actorNombre: act.actor_nombre_snapshot,
        actorCargo: act.actor_cargo_snapshot,
        detalle: act.detalle,
        documentoSustentoId: act.documento_sustento_id ?? null,
        creadoEn: act.creado_en.toISOString(),
        respuestaDetalle: sub ? sub.detalle : null,
        respuestaActorNombre: sub ? sub.actor_nombre_snapshot : null,
        respuestaFecha: sub ? sub.creado_en.toISOString() : null,
      });
    }
  }

  // Reconstruir derivaciones institucionales sustentadas
  const derivaciones: DerivacionRegistradaDTO[] = [];
  for (const act of actRes.rows) {
    const meta = act.metadatos && typeof act.metadatos === 'object' ? act.metadatos : {};
    if (meta.subtipoActuacion === 'DERIVACION_SUSTENTADA') {
      const docProvId = typeof meta.documentoProveidoId === 'string'
        ? meta.documentoProveidoId
        : typeof meta.documentoRelacionadoId === 'string'
          ? meta.documentoRelacionadoId
          : act.documento_sustento_id ?? null;
      const relProv = docProvId ? relacionPorDocId.get(docProvId) : undefined;
      const destArr = Array.isArray(meta.destinatariosDerivados) ? meta.destinatariosDerivados : [];
      const firstDest = destArr[0] && typeof destArr[0] === 'object' ? (destArr[0] as Record<string, unknown>) : null;
      derivaciones.push({
        actuacionId: act.actuacion_id,
        entregaId: act.entrega_id,
        actorNombre: act.actor_nombre_snapshot,
        actorCargo: act.actor_cargo_snapshot,
        areaOrigenNombre: typeof meta.areaOrigenNombre === 'string' ? meta.areaOrigenNombre : c.area_emisora_nombre_snapshot,
        areaDestinoCodigo: typeof meta.areaDestinoCodigo === 'string'
          ? meta.areaDestinoCodigo
          : typeof firstDest?.areaCodigo === 'string'
            ? firstDest.areaCodigo
            : null,
        areaDestinoNombre: typeof meta.areaDestinoNombre === 'string'
          ? meta.areaDestinoNombre
          : typeof firstDest?.areaNombre === 'string'
            ? firstDest.areaNombre
            : null,
        usuarioDestinoNombre: typeof meta.usuarioDestinoNombre === 'string' ? meta.usuarioDestinoNombre : null,
        motivo: typeof meta.motivo === 'string' && meta.motivo ? meta.motivo : act.detalle,
        documentoProveidoId: docProvId,
        comunicacionDerivadaId:
          typeof meta.comunicacionDerivadaId === 'string'
            ? meta.comunicacionDerivadaId
            : typeof meta.comunicacionRelacionadaId === 'string'
              ? meta.comunicacionRelacionadaId
              : null,
        puedeDescargarProveido: Boolean(relProv?.documentoRelacionado.puedeDescargarPdf),
        creadoEn: act.creado_en.toISOString(),
      });
    }
  }

  const objAuthDetalle = {
    tipoCodigo: c.tipo_codigo,
    areaEmisoraId: c.area_emisora_id,
    creadoPorUsuarioId: c.creado_por,
    enviadoPorUsuarioId: c.enviado_por_usuario_id,
    estadoComunicacion: c.estado_comunicacion,
    esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(c.tipo_respaldo_emision),
    entregaDestino: entregaActor
      ? {
          areaDestinoId: entregaActor.area_destino_id,
          usuarioDestinoId: entregaActor.usuario_destino_id,
          esEnvioNominado: Boolean(entregaActor.es_envio_nominado),
          rolDestinatario: entregaActor.rol_destinatario,
          estadoDestinatario: entregaActor.estado_destinatario,
        }
      : null,
  };
  const esPrincipalActor = Boolean(entregaActor && entregaActor.rol_destinatario === 'PRINCIPAL');
  const estadoEntregaActor = entregaActor?.estado_destinatario ?? null;
  const puedeGestionarEstado =
    estadoEntregaActor !== null && ['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL'].includes(estadoEntregaActor);
  const puedeResponderAuth =
    esPrincipalActor && puedeGestionarEstado && evaluarAutorizacionComunicacion(actor, 'RESPONDER', objAuthDetalle).autorizado;
  const puedeIniciarAuth =
    esPrincipalActor && evaluarAutorizacionComunicacion(actor, 'INICIAR_ATENCION', objAuthDetalle).autorizado;
  const tienePendienteInfo = entRes.rows.some((e) => e.estado_destinatario === 'PENDIENTE_INFO_COMPLEMENTARIA');

  return {
    comunicacionId: c.comunicacion_id,
    documentoId: c.documento_id,
    versionDocumento: Number(c.version_documento),
    tipoCodigo: c.tipo_codigo,
    tipoNombre: plantilla?.nombre ?? c.tipo_codigo,
    numeroOficial: c.numero_oficial,
    fechaDocumento:
      c.fecha_documento instanceof Date
        ? c.fecha_documento.toISOString().slice(0, 10)
        : String(c.fecha_documento).slice(0, 10),
    asunto: c.asunto_snapshot,
    referencia: c.referencia,
    cutReferencia: c.cut_referencia,
    cuerpoHtml: c.cuerpo,
    antecedentesHtml: c.antecedentes,
    conclusionesHtml: c.conclusiones,
    areaEmisoraId: c.area_emisora_id,
    areaEmisoraCodigo: c.area_emisora_codigo,
    areaEmisoraNombre: c.area_emisora_nombre_snapshot,
    enviadoPorUsuarioId: c.enviado_por_usuario_id,
    enviadoPorNombre: c.enviado_por_nombre_snapshot,
    enviadoPorCargo: c.enviado_por_cargo_snapshot,
    enviadoEn: c.enviado_en.toISOString(),
    estadoComunicacion: c.estado_comunicacion,
    estadoComunicacionEtiqueta: ETIQUETAS_NATURALES_ESTADO_COMUNICACION[c.estado_comunicacion],
    tipoRespaldoEmision: c.tipo_respaldo_emision,
    esDemostracionAcademica: Boolean(c.es_demostracion_academica),
    emisionOficial: Boolean(c.emision_oficial),
    observacionEnvio: c.observacion_envio,
    sha256Documento: c.sha256_documento,
    tienePdfDisponible: Boolean(c.s3_key || c.sha256_documento),
    esRemitente,
    entregaPropia: entregaActor ? mapearEntregaSeguimiento(entregaActor) : null,
    entregas: entregasVisibles,
    items,
    adjuntos,
    actuaciones: actRes.rows.map((a) => ({
      actuacionId: a.actuacion_id,
      comunicacionId: a.comunicacion_id,
      entregaId: a.entrega_id,
      tipoActuacion: a.tipo_actuacion,
      estadoAnterior: a.estado_anterior,
      estadoNuevo: a.estado_nuevo,
      actorUsuarioId: a.actor_usuario_id,
      actorNombre: a.actor_nombre_snapshot,
      actorCargo: a.actor_cargo_snapshot,
      detalle: a.detalle,
      creadoEn: a.creado_en.toISOString(),
    })),
    relacionesDocumentales: relRes.relacionesDocumentales,
    solicitudesInfoComplementaria,
    derivaciones,
    accionesPermitidas: {
      iniciarAtencion: estadoEntregaActor === 'RECEPCION_CONFIRMADA' && puedeIniciarAuth,
      responder: puedeResponderAuth,
      solicitarInfoComplementaria: puedeResponderAuth,
      responderInfoComplementaria: esRemitente && tienePendienteInfo,
      derivar: puedeGestionarEstado && puedeIniciarAuth,
      atender:
        esPrincipalActor &&
        puedeGestionarEstado &&
        ['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL'].includes(estadoEntregaActor ?? '') &&
        puedeIniciarAuth,
      darConformidad:
        esRemitente &&
        entRes.rows.some(
          (e) =>
            e.rol_destinatario === 'PRINCIPAL' &&
            (e.estado_destinatario === 'RESPONDIDO' || e.estado_destinatario === 'ATENCION_PARCIAL'),
        ),
      finalizar:
        esRemitente &&
        c.estado_comunicacion !== 'FINALIZADA' &&
        c.estado_comunicacion !== 'ARCHIVADA' &&
        entRes.rows
          .filter((e) => e.rol_destinatario === 'PRINCIPAL')
          .every((e) =>
            ['ATENDIDO_CONFORME', 'CERRADO_CONOCIMIENTO', 'CERRADO_DESFAVORABLE', 'DEVUELTO', 'ARCHIVADO'].includes(
              e.estado_destinatario,
            ),
          ),
      cerrarConocimiento: Boolean(
        entregaActor &&
          (entregaActor.rol_destinatario === 'COPIA' || entregaActor.finalidad === 'PARA_CONOCIMIENTO') &&
          ['ENTREGADO', 'LEIDO', 'RECEPCION_CONFIRMADA'].includes(entregaActor.estado_destinatario),
      ),
    },
  };
}

/**
 * Registra lectura real de una entrega (ENTREGADO -> LEIDO) de forma idempotente y segura
 * bajo bloqueo transaccional SELECT ... FOR UPDATE, sin duplicar actuaciones WORM.
 */
export async function registrarLecturaEntrega(
  pool: Pool,
  entregaId: string,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  leidoEn: string;
  actuacionRegistrada: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const { actor, nombreCompleto } = actorResuelto;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      documento_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      creado_por: string;
      tipo_respaldo_emision: TipoRespaldoEmision;
      estado_comunicacion: EstadoComunicacion;
      area_destino_id: string;
      area_destino_nombre_snapshot: string;
      usuario_destino_id: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      requiere_respuesta_documental: boolean;
      requiere_conformidad_remitente: boolean;
      estado_destinatario: EstadoDestinatario;
      leido_en: Date | null;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, ci.documento_id::text, d.tipo_codigo,
              ci.area_emisora_id::text, ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.tipo_respaldo_emision, ci.estado_comunicacion,
              cd.area_destino_id::text, cd.area_destino_nombre_snapshot, cd.usuario_destino_id::text,
              cd.es_envio_nominado, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.leido_en
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE cd.entrega_id = $1::uuid
        FOR UPDATE OF cd`,
      [entregaId],
    );

    if (lockRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Entrega destinataria no encontrada.' });
    }
    const cd = lockRes.rows[0];

    exigirAutorizacionComunicacion(actor, 'RECIBIR', {
      tipoCodigo: cd.tipo_codigo,
      areaEmisoraId: cd.area_emisora_id,
      creadoPorUsuarioId: cd.creado_por,
      enviadoPorUsuarioId: cd.enviado_por_usuario_id,
      estadoComunicacion: cd.estado_comunicacion,
      esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(cd.tipo_respaldo_emision),
      entregaDestino: {
        areaDestinoId: cd.area_destino_id,
        usuarioDestinoId: cd.usuario_destino_id,
        esEnvioNominado: Boolean(cd.es_envio_nominado),
        rolDestinatario: cd.rol_destinatario,
        estadoDestinatario: cd.estado_destinatario,
      },
    });

    // Solo el destinatario (no el remitente ajeno al área destino) transiciona a LEIDO
    const esDestinatarioReal =
      (cd.es_envio_nominado && cd.usuario_destino_id === actor.usuarioId) ||
      (!cd.es_envio_nominado && actor.areaActivaId === cd.area_destino_id);

    if (!esDestinatarioReal || cd.estado_destinatario !== 'ENTREGADO') {
      await client.query('COMMIT');
      return {
        entregaId: cd.entrega_id,
        estadoDestinatario: cd.estado_destinatario,
        estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[cd.estado_destinatario],
        leidoEn: (cd.leido_en ?? new Date()).toISOString(),
        actuacionRegistrada: false,
      };
    }

    validarTransicionEstadoDestinatario({
      estadoActual: cd.estado_destinatario,
      estadoDestino: 'LEIDO',
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
    });

    const upd = await client.query<{ leido_en: Date }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'LEIDO',
              leido_por_usuario_id = $2::uuid,
              leido_en = NOW(),
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING leido_en`,
      [entregaId, actor.usuarioId],
    );

    const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';
    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES (
         $1::uuid, $2::uuid, 'LECTURA_REGISTRADA', 'ENTREGADO', 'LEIDO',
         $3::uuid, $4::uuid, $5, $6,
         $7::uuid, $8, $9::jsonb
       )`,
      [
        cd.comunicacion_id,
        entregaId,
        cd.documento_id,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        cd.area_destino_id,
        `Lectura registrada en ${cd.area_destino_nombre_snapshot} por ${nombreCompleto} (${cargoSnapshot}).`,
        JSON.stringify({ esDemostracionAcademica: true }),
      ],
    );

    await client.query('COMMIT');
    return {
      entregaId: cd.entrega_id,
      estadoDestinatario: 'LEIDO',
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.LEIDO,
      leidoEn: upd.rows[0].leido_en.toISOString(),
      actuacionRegistrada: true,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Confirma formalmente la recepción de una entrega (usuario, cargo, dependencia, fecha/hora),
 * con bloqueo transaccional FOR UPDATE, control de concurrencia optimista, idempotencia controlada
 * y prevención absoluta de confirmaciones/actuaciones WORM duplicadas.
 */
export async function confirmarRecepcionEntrega(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<ResultadoConfirmacionRecepcionDTO> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = confirmarRecepcionSchema.parse(payloadRaw ?? {});
  const { actor, nombreCompleto } = actorResuelto;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      documento_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      creado_por: string;
      tipo_respaldo_emision: TipoRespaldoEmision;
      estado_comunicacion: EstadoComunicacion;
      area_destino_id: string;
      area_destino_codigo: string;
      area_destino_nombre_snapshot: string;
      usuario_destino_id: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      requiere_respuesta_documental: boolean;
      requiere_conformidad_remitente: boolean;
      estado_destinatario: EstadoDestinatario;
      recibido_por_usuario_id: string | null;
      recibido_por_nombre_snapshot: string | null;
      recibido_por_cargo_snapshot: string | null;
      recibido_en: Date | null;
      version_concurrencia: number;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, ci.documento_id::text, d.tipo_codigo,
              ci.area_emisora_id::text, ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.tipo_respaldo_emision, ci.estado_comunicacion,
              cd.area_destino_id::text, cd.area_destino_codigo, cd.area_destino_nombre_snapshot,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.recibido_por_usuario_id::text,
              cd.recibido_por_nombre_snapshot, cd.recibido_por_cargo_snapshot,
              cd.recibido_en, cd.version_concurrencia
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE cd.entrega_id = $1::uuid
        FOR UPDATE OF cd, ci`,
      [entregaId],
    );

    if (lockRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Entrega destinataria no encontrada.' });
    }
    const cd = lockRes.rows[0];

    exigirAutorizacionComunicacion(actor, 'CONFIRMAR_RECEPCION', {
      tipoCodigo: cd.tipo_codigo,
      areaEmisoraId: cd.area_emisora_id,
      creadoPorUsuarioId: cd.creado_por,
      enviadoPorUsuarioId: cd.enviado_por_usuario_id,
      estadoComunicacion: cd.estado_comunicacion,
      esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(cd.tipo_respaldo_emision),
      entregaDestino: {
        areaDestinoId: cd.area_destino_id,
        usuarioDestinoId: cd.usuario_destino_id,
        esEnvioNominado: Boolean(cd.es_envio_nominado),
        rolDestinatario: cd.rol_destinatario,
        estadoDestinatario: cd.estado_destinatario,
      },
    });

    if (['SUSTITUIDA', 'DEJADA_SIN_EFECTO'].includes(cd.estado_comunicacion) || cd.estado_destinatario === 'SUSTITUIDO_O_SIN_EFECTO') {
      throw new ConflictError({
        code: 'COMUNICACION_SIN_EFECTO',
        message: 'La comunicación fue sustituida o dejada sin efecto y no admite confirmación de recepción.',
      });
    }

    // Buscar si ya existe una actuación inmutable previa de RECEPCION_CONFIRMADA para esta entrega
    const actPrevRes = await client.query<{
      actuacion_id: string;
      metadatos: unknown;
      creado_en: Date;
    }>(
      `SELECT actuacion_id::text, metadatos, creado_en
         FROM sigd_doc.comunicacion_actuacion
        WHERE entrega_id = $1::uuid
          AND tipo_actuacion = 'RECEPCION_CONFIRMADA'
        ORDER BY creado_en ASC
        LIMIT 1`,
      [entregaId],
    );

    if (cd.recibido_en !== null || actPrevRes.rows.length > 0 || !['ENTREGADO', 'LEIDO'].includes(cd.estado_destinatario)) {
      const clavePrevia = extraerIdempotencyKeyDeActuacion(actPrevRes.rows[0]?.metadatos);
      if (
        input.idempotencyKey &&
        clavePrevia &&
        clavePrevia === input.idempotencyKey &&
        cd.recibido_por_usuario_id === actor.usuarioId
      ) {
        await client.query('COMMIT');
        return {
          entregaId: cd.entrega_id,
          comunicacionId: cd.comunicacion_id,
          documentoId: cd.documento_id,
          estadoAnterior: cd.estado_destinatario,
          estadoDestinatario: cd.estado_destinatario,
          estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[cd.estado_destinatario],
          estadoComunicacion: cd.estado_comunicacion,
          recibidoPorUsuarioId: cd.recibido_por_usuario_id ?? actor.usuarioId,
          recibidoPorNombre: cd.recibido_por_nombre_snapshot ?? nombreCompleto,
          recibidoPorCargo: cd.recibido_por_cargo_snapshot ?? (actor.cargoNombre ?? 'Personal Operativo'),
          areaDestinoId: cd.area_destino_id,
          areaDestinoCodigo: cd.area_destino_codigo,
          areaDestinoNombre: cd.area_destino_nombre_snapshot,
          recibidoEn: (cd.recibido_en ?? actPrevRes.rows[0].creado_en).toISOString(),
          versionConcurrencia: Number(cd.version_concurrencia),
          actuacionId: actPrevRes.rows[0]?.actuacion_id ?? null,
          actuacionRegistrada: false,
          reutilizadoPorIdempotencia: true,
        };
      }

      throw new ConflictError({
        code: 'RECEPCION_YA_CONFIRMADA',
        message: 'La recepción de esta entrega ya fue confirmada previamente; no se admiten confirmaciones duplicadas.',
        detail: cd.recibido_por_nombre_snapshot
          ? `Confirmada anteriormente por ${cd.recibido_por_nombre_snapshot}.`
          : undefined,
      });
    }

    if (input.versionConcurrencia !== undefined && input.versionConcurrencia !== Number(cd.version_concurrencia)) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_RECEPCION',
        message: 'La entrega fue actualizada de forma concurrente antes de confirmar su recepción. Actualice la bandeja.',
      });
    }

    validarTransicionEstadoDestinatario({
      estadoActual: cd.estado_destinatario,
      estadoDestino: 'RECEPCION_CONFIRMADA',
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
    });

    const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';
    const updEnt = await client.query<{
      recibido_en: Date;
      version_concurrencia: number;
    }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'RECEPCION_CONFIRMADA',
              recibido_por_usuario_id = $2::uuid,
              recibido_por_nombre_snapshot = $3,
              recibido_por_cargo_snapshot = $4,
              recibido_en = NOW(),
              leido_por_usuario_id = COALESCE(leido_por_usuario_id, $2::uuid),
              leido_en = COALESCE(leido_en, NOW()),
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING recibido_en, version_concurrencia`,
      [entregaId, actor.usuarioId, nombreCompleto, cargoSnapshot],
    );

    let estadoComunicacionNuevo: EstadoComunicacion = cd.estado_comunicacion;
    if (cd.estado_comunicacion === 'ENVIADA') {
      estadoComunicacionNuevo = 'EN_CURSO';
      await client.query(
        `UPDATE sigd_doc.comunicacion_institucional
            SET estado_comunicacion = 'EN_CURSO',
                actualizado_en = NOW()
          WHERE comunicacion_id = $1::uuid`,
        [cd.comunicacion_id],
      );
    }

    const obs = input.observacion?.trim() || null;
    const detalleAct = `Recepción confirmada en ${cd.area_destino_nombre_snapshot} por ${nombreCompleto} (${cargoSnapshot})${obs ? ` — Observación: ${obs}` : ''}.`;
    const insAct = await client.query<{ actuacion_id: string }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES (
         $1::uuid, $2::uuid, 'RECEPCION_CONFIRMADA', $3, 'RECEPCION_CONFIRMADA',
         $4::uuid, $5::uuid, $6, $7,
         $8::uuid, $9, $10::jsonb
       )
       RETURNING actuacion_id::text`,
      [
        cd.comunicacion_id,
        entregaId,
        cd.estado_destinatario,
        cd.documento_id,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        cd.area_destino_id,
        detalleAct,
        JSON.stringify({
          idempotencyKey: input.idempotencyKey ?? null,
          observacion: obs,
          rolDestinatario: cd.rol_destinatario,
          finalidad: cd.finalidad,
          areaDestinoCodigo: cd.area_destino_codigo,
          areaDestinoNombre: cd.area_destino_nombre_snapshot,
          esDemostracionAcademica: true,
        }),
      ],
    );

    await client.query('COMMIT');
    return {
      entregaId: cd.entrega_id,
      comunicacionId: cd.comunicacion_id,
      documentoId: cd.documento_id,
      estadoAnterior: cd.estado_destinatario,
      estadoDestinatario: 'RECEPCION_CONFIRMADA',
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.RECEPCION_CONFIRMADA,
      estadoComunicacion: estadoComunicacionNuevo,
      recibidoPorUsuarioId: actor.usuarioId,
      recibidoPorNombre: nombreCompleto,
      recibidoPorCargo: cargoSnapshot,
      areaDestinoId: cd.area_destino_id,
      areaDestinoCodigo: cd.area_destino_codigo,
      areaDestinoNombre: cd.area_destino_nombre_snapshot,
      recibidoEn: updEnt.rows[0].recibido_en.toISOString(),
      versionConcurrencia: Number(updEnt.rows[0].version_concurrencia),
      actuacionId: insAct.rows[0].actuacion_id,
      actuacionRegistrada: true,
      reutilizadoPorIdempotencia: false,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Descarga/visualización segura del PDF de un documento distribuido para remitente,
 * destinatario real o auditor explícito (reutiliza custodia S3 + verificación SHA-256).
 */
export async function obtenerPdfDocumentoComunicacion(
  pool: Pool,
  documentoId: string,
  actorResuelto: ActorResueltoEnriquecido,
  almacen: AlmacenAdjuntosS3Adapter = crearAlmacenAdjuntosMinioPorDefecto(),
): Promise<{ bytes: Buffer; sha256: string; nombreArchivo: string }> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  await verificarAccesoDocumentoOComunicacion(pool, documentoId, actorResuelto.actor, 'DESCARGAR_DOCUMENTO');

  const docRes = await pool.query<{
    documento_id: string;
    tipo_codigo: string;
    area_emisora_codigo: string;
    creado_por: string;
    autoridad_emisora_id: string | null;
    destinatario: string;
    cargo_destinatario: string | null;
    destinatarios_multiples: unknown;
    asunto: string;
    referencia: string | null;
    cut_referencia: string | null;
    expediente_id: string | null;
    cuerpo: string;
    antecedentes: string | null;
    conclusiones: string | null;
    fecha_documento: Date | string;
    version: number;
    numero_oficial: string | null;
    s3_bucket: string | null;
    s3_key: string | null;
    sha256_pdf: string | null;
    firmado_detalle: string | null;
  }>(
    `SELECT d.documento_id::text, d.tipo_codigo, d.area_emisora_codigo, d.creado_por::text,
            d.autoridad_emisora_id::text, d.destinatario, d.cargo_destinatario, d.destinatarios_multiples,
            d.asunto, d.referencia, d.cut_referencia, d.expediente_id::text, d.cuerpo,
            d.antecedentes, d.conclusiones, d.fecha_documento, d.version,
            d.numero_oficial, d.s3_bucket, d.s3_key, d.sha256_pdf,
            (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'
              ORDER BY e.creado_en DESC LIMIT 1) AS firmado_detalle
       FROM sigd_doc.documento_institucional d
      WHERE d.documento_id = $1::uuid
      LIMIT 1`,
    [documentoId],
  );
  if (docRes.rows.length !== 1) {
    throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
  }
  const d = docRes.rows[0];
  let metaFirma: Record<string, unknown> = {};
  if (d.firmado_detalle && d.firmado_detalle.trim().startsWith('{')) {
    try {
      metaFirma = JSON.parse(d.firmado_detalle) as Record<string, unknown>;
    } catch {
      metaFirma = {};
    }
  }

  const s3KeyPrioritario =
    typeof metaFirma.s3KeyFirmado === 'string' && metaFirma.s3KeyFirmado ? metaFirma.s3KeyFirmado : d.s3_key;
  const s3BucketPrioritario =
    typeof metaFirma.s3BucketFirmado === 'string' && metaFirma.s3BucketFirmado ? metaFirma.s3BucketFirmado : d.s3_bucket;
  const shaEsperado =
    typeof metaFirma.sha256PdfFirmado === 'string' && metaFirma.sha256PdfFirmado
      ? metaFirma.sha256PdfFirmado
      : d.sha256_pdf;

  const nombreSeguro = (d.numero_oficial ?? `${d.tipo_codigo}_v${d.version}`).replace(/[^A-Za-z0-9._-]/g, '_');

  if (s3KeyPrioritario) {
    const bytes = await almacen.descargar(s3KeyPrioritario, s3BucketPrioritario ?? undefined);
    if (!bytes) {
      throw new AppError({
        status: 503,
        code: 'PDF_NO_DISPONIBLE_EN_CUSTODIA',
        message: 'El documento PDF custodiado no se encuentra disponible temporalmente.',
      });
    }
    const shaReal = createHash('sha256').update(bytes).digest('hex');
    if (shaEsperado && shaReal !== shaEsperado) {
      throw new AppError({
        status: 409,
        code: 'PDF_INTEGRIDAD_FALLIDA',
        message: 'Integridad comprometida: la huella SHA-256 del documento no coincide con el registro inmutable.',
      });
    }
    return { bytes, sha256: shaReal, nombreArchivo: `${nombreSeguro}.pdf` };
  }

  const items = await listarItemsSolicitudDocumento(pool, documentoId, d.version);
  const adjuntos = await listarAdjuntosDocumento(pool, documentoId, d.version);
  const fechaIso =
    d.fecha_documento instanceof Date ? d.fecha_documento.toISOString().slice(0, 10) : String(d.fecha_documento).slice(0, 10);

  const gen = await generarVistaPreviaDocumentoPdf(
    pool,
    {
      tipoCodigo: d.tipo_codigo,
      areaEmisoraCodigo: d.area_emisora_codigo,
      autoridadEmisoraId: d.autoridad_emisora_id ?? undefined,
      destinatario: d.destinatario,
      cargoDestinatario: d.cargo_destinatario ?? undefined,
      destinatariosMultiples: Array.isArray(d.destinatarios_multiples) ? d.destinatarios_multiples.map(String) : undefined,
      asunto: d.asunto,
      referencia: d.referencia ?? undefined,
      cutReferencia: d.cut_referencia ?? undefined,
      expedienteId: d.expediente_id ?? undefined,
      cuerpo: d.cuerpo,
      antecedentes: d.antecedentes ?? undefined,
      conclusiones: d.conclusiones ?? undefined,
      fechaDocumento: fechaIso,
    },
    d.creado_por,
    {
      esBorrador: false,
      numeroOficial: d.numero_oficial ?? `OP-${d.area_emisora_codigo}-V${d.version}`,
      itemsSolicitud: items,
      adjuntosManifiesto: adjuntos,
      confirmacionOperativaAutenticada: true,
    },
  );
  return { bytes: gen.bytes, sha256: gen.sha256, nombreArchivo: `${nombreSeguro}.pdf` };
}
