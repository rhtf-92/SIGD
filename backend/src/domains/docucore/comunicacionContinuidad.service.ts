import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  calcularEstadoComunicacionAgregado,
  esRelacionContinuidadFormal,
  ETIQUETAS_NATURALES_ESTADO_COMUNICACION,
  ETIQUETAS_NATURALES_ESTADO_DESTINATARIO,
  ETIQUETAS_NATURALES_FINALIDAD,
  validarGrafoContinuidadSinCiclos,
  validarTransicionEstadoDestinatario,
  type AristaRelacionDocumental,
  type EstadoComunicacion,
  type EstadoDestinatario,
  type FinalidadComunicacion,
  type RolDestinatario,
  type TipoRelacionDocumental,
} from './comunicacion.types.js';
import {
  esAutoridadCompetenteEnDependencia,
  evaluarAutorizacionComunicacion,
  exigirAutorizacionComunicacion,
} from './autorizacionComunicacion.service.js';
import {
  evaluarCompetenciaRutaComunicacion,
  evaluarEnvioADependenciaDestino,
  obtenerPoliticaComunicacionDocumental,
  type InfoOperativaDependencia,
} from './politicasComunicacion.service.js';
import {
  crearAlmacenAdjuntosMinioPorDefecto,
  type AlmacenAdjuntosS3Adapter,
} from './documentoAdjuntos.service.js';
import {
  esCuentaTemporalFirmaDemo,
  esDocumentoSinteticoDemo,
  generarVistaPreviaDocumentoPdf,
  obtenerDirectorioOrganicoreDocumental,
} from './documentosEditor.service.js';
import type { ActorResueltoEnriquecido } from './comunicacionEnvio.service.js';
import { obtenerPlantillaDocumental } from './plantillasCatalogo.js';

type Conexion = Pool | PoolClient;

export const continuidadOrigenSchema = z
  .object({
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
  })
  .strict();

export type ContinuidadOrigenInput = z.infer<typeof continuidadOrigenSchema>;

export const iniciarAtencionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(6).max(120).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    observacion: z.string().trim().max(600).optional().nullable(),
  })
  .strict()
  .optional()
  .default({});

export const solicitarInfoComplementariaSchema = z
  .object({
    idempotencyKey: z.string().trim().min(6).max(120).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    detalleSolicitud: z
      .string()
      .trim()
      .min(10, 'Debe detallar con claridad la información complementaria requerida (mínimo 10 caracteres).')
      .max(1200),
    documentoSolicitudId: z.string().uuid().optional().nullable(),
  })
  .strict();

export const responderInfoComplementariaSchema = z
  .object({
    idempotencyKey: z.string().trim().min(6).max(120).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    detalleRespuesta: z
      .string()
      .trim()
      .min(10, 'Debe sustentar la información complementaria proporcionada (mínimo 10 caracteres).')
      .max(1500),
    documentoSubsanacionId: z.string().uuid().optional().nullable(),
  })
  .strict();

export const derivarComunicacionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(6).max(120),
    versionConcurrencia: z.number().int().positive().optional(),
    areaDestinoId: z.string().uuid().optional(),
    areaDestinoCodigo: z.string().trim().min(1).max(40).optional(),
    usuarioDestinoId: z.string().uuid().optional().nullable(),
    finalidad: z
      .enum(['PARA_ATENCION', 'PARA_RESPUESTA', 'PARA_COORDINACION', 'PARA_CUMPLIMIENTO', 'PARA_APROBACION'])
      .default('PARA_ATENCION'),
    fechaLimite: z.string().datetime().optional().nullable(),
    motivo: z
      .string()
      .trim()
      .min(10, 'La derivación institucional requiere un motivo sustentado (mínimo 10 caracteres).')
      .max(1200),
  })
  .strict()
  .refine((d) => Boolean(d.areaDestinoId || d.areaDestinoCodigo), {
    message: 'Debe indicar la dependencia destinataria de la derivación.',
  });

export const ETIQUETAS_TIPO_RELACION: Readonly<Record<TipoRelacionDocumental, string>> = {
  RESPUESTA: 'Respuesta formal',
  DISPOSICION: 'Disposición emitida',
  DERIVACION_SUSTENTADA: 'Derivación sustentada',
  OBSERVACION: 'Observación documental',
  SOLICITUD_INFO_COMPLEMENTARIA: 'Solicitud de información complementaria',
  SUBSANACION: 'Respuesta de información complementaria',
  CUMPLIMIENTO: 'Constancia de cumplimiento',
  CONFORMIDAD: 'Conformidad registrada',
  REFERENCIA: 'Referencia documental',
  SUSTITUCION: 'Sustitución documental',
};

export interface DocumentoRelacionadoDTO {
  relacionId: string;
  documentoOrigenId: string;
  documentoDestinoId: string;
  comunicacionOrigenId: string | null;
  entregaOrigenId: string | null;
  tipoRelacion: TipoRelacionDocumental;
  tipoRelacionEtiqueta: string;
  esContinuidadFormal: boolean;
  observacion: string | null;
  direccion: 'ANTECEDENTE' | 'CONTINUIDAD';
  documentoRelacionado: {
    documentoId: string;
    tipoCodigo: string;
    tipoNombre: string;
    numeroOficial: string | null;
    asunto: string;
    estado: string;
    areaEmisoraCodigo: string;
    emisorNombre: string;
    emisorCargo: string | null;
    fechaDocumento: string;
    comunicacionId: string | null;
    estadoComunicacion: string | null;
    estadoComunicacionEtiqueta: string | null;
    puedeDescargarPdf: boolean;
  };
  creadoEn: string;
}

export interface SolicitudInfoComplementariaDTO {
  actuacionId: string;
  entregaId: string | null;
  estado: 'PENDIENTE' | 'RESPONDIDA';
  actorNombre: string;
  actorCargo: string;
  detalle: string;
  documentoSustentoId: string | null;
  creadoEn: string;
  respuestaDetalle: string | null;
  respuestaActorNombre: string | null;
  respuestaFecha: string | null;
}

export interface DerivacionRegistradaDTO {
  actuacionId: string;
  entregaId: string | null;
  actorNombre: string;
  actorCargo: string;
  areaOrigenNombre: string;
  areaDestinoCodigo: string | null;
  areaDestinoNombre: string | null;
  usuarioDestinoNombre: string | null;
  motivo: string;
  documentoProveidoId: string | null;
  comunicacionDerivadaId: string | null;
  puedeDescargarProveido: boolean;
  creadoEn: string;
}

function esTipoRespaldoDemoOAutenticado(tipoRespaldo: string | null | undefined): boolean {
  return tipoRespaldo === 'FIRMA_DIGITAL_DNIE_DEMO' || tipoRespaldo === 'CONFIRMACION_AUTENTICADA';
}

function formatearFechaCortaPeru(fecha: Date | string): string {
  try {
    const d = fecha instanceof Date ? fecha : new Date(fecha);
    return new Intl.DateTimeFormat('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(d);
  } catch {
    return String(fecha).slice(0, 10);
  }
}

async function verificarSinCicloGrafoFormal(
  db: Conexion,
  institucionId: string,
  documentoOrigenId: string,
  documentoDestinoId: string,
  tipoRelacion: TipoRelacionDocumental,
): Promise<void> {
  const aristasRes = await db.query<{
    documento_origen_id: string;
    documento_destino_id: string;
    es_continuidad_formal: boolean;
  }>(
    `SELECT documento_origen_id::text, documento_destino_id::text, es_continuidad_formal
       FROM sigd_doc.documento_relacion
      WHERE institucion_id = $1::uuid
        AND es_continuidad_formal = TRUE`,
    [institucionId],
  );
  const aristas: AristaRelacionDocumental[] = aristasRes.rows.map((r) => ({
    documentoOrigenId: r.documento_origen_id,
    documentoDestinoId: r.documento_destino_id,
    esContinuidadFormal: Boolean(r.es_continuidad_formal),
  }));
  validarGrafoContinuidadSinCiclos(aristas, documentoOrigenId, documentoDestinoId, tipoRelacion);
}

async function recalcularYActualizarEstadoComunicacionTx(
  client: PoolClient,
  comunicacionId: string,
  estadoActual: EstadoComunicacion,
): Promise<EstadoComunicacion> {
  const entRes = await client.query<{
    rol_destinatario: RolDestinatario;
    estado_destinatario: EstadoDestinatario;
    resultado_atencion: 'NO_APLICA' | 'PENDIENTE' | 'PARCIAL' | 'FAVORABLE' | 'DESFAVORABLE' | 'DEVUELTO';
  }>(
    `SELECT rol_destinatario, estado_destinatario, resultado_atencion
       FROM sigd_doc.comunicacion_destinatario
      WHERE comunicacion_id = $1::uuid`,
    [comunicacionId],
  );
  const { estadoComunicacion } = calcularEstadoComunicacionAgregado(
    entRes.rows.map((e) => ({
      rolDestinatario: e.rol_destinatario,
      estadoDestinatario: e.estado_destinatario,
      resultadoAtencion: e.resultado_atencion,
    })),
    estadoActual,
  );
  if (estadoComunicacion !== estadoActual) {
    await client.query(
      `UPDATE sigd_doc.comunicacion_institucional
          SET estado_comunicacion = $2,
              actualizado_en = NOW()
        WHERE comunicacion_id = $1::uuid`,
      [comunicacionId, estadoComunicacion],
    );
  }
  return estadoComunicacion;
}

/**
 * Devuelve el contexto prellenado para abrir el editor documental en modo
 * Respuesta, Solicitud de Información Complementaria, Subsanación o Derivación formal.
 */
export async function obtenerContextoContinuidadParaEditor(
  db: Conexion,
  comunicacionId: string,
  queryRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  continuidadOrigen: ContinuidadOrigenInput;
  comunicacionOrigen: {
    comunicacionId: string;
    documentoId: string;
    tipoCodigo: string;
    tipoNombre: string;
    numeroOficial: string | null;
    asunto: string;
    fechaEnvio: string;
    areaEmisoraCodigo: string;
    areaEmisoraNombre: string;
    enviadoPorNombre: string;
    enviadoPorCargo: string;
  };
  tiposCompatibles: string[];
  tipoCodigoSugerido: string;
  asuntoSugerido: string;
  referenciaSugerida: string;
  antecedentesSugeridos: string;
  cutReferencia: string | null;
  expedienteId: string | null;
  destinatarioSugerido: {
    areaCodigo: string;
    areaNombre: string;
    usuarioDestinoId: string | null;
    nombre: string;
    cargo: string | null;
  } | null;
}> {
  if (!z.string().uuid().safeParse(comunicacionId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'comunicacionId', reason: 'UUID inválido.' }] });
  }
  const qSchema = z.object({
    tipoRelacion: z
      .enum(['RESPUESTA', 'SOLICITUD_INFO_COMPLEMENTARIA', 'SUBSANACION', 'DERIVACION_SUSTENTADA', 'CUMPLIMIENTO'])
      .default('RESPUESTA'),
    entregaId: z.string().uuid().optional(),
  });
  const q = qSchema.parse(queryRaw ?? {});
  const { actor } = actorResuelto;

  const comRes = await db.query<{
    comunicacion_id: string;
    documento_id: string;
    tipo_codigo: string;
    numero_oficial: string | null;
    asunto_snapshot: string;
    area_emisora_id: string;
    area_emisora_codigo: string;
    area_emisora_nombre_snapshot: string;
    enviado_por_usuario_id: string;
    enviado_por_nombre_snapshot: string;
    enviado_por_cargo_snapshot: string;
    creado_por: string;
    estado_comunicacion: EstadoComunicacion;
    tipo_respaldo_emision: string;
    expediente_id: string | null;
    cut_referencia: string | null;
    enviado_en: Date;
  }>(
    `SELECT ci.comunicacion_id::text, ci.documento_id::text, d.tipo_codigo, d.numero_oficial,
            ci.asunto_snapshot, ci.area_emisora_id::text, ci.area_emisora_codigo,
            ci.area_emisora_nombre_snapshot, ci.enviado_por_usuario_id::text,
            ci.enviado_por_nombre_snapshot, ci.enviado_por_cargo_snapshot,
            d.creado_por::text, ci.estado_comunicacion, ci.tipo_respaldo_emision,
            ci.expediente_id::text, ci.cut_referencia, ci.enviado_en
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
  }>(
    `SELECT entrega_id::text, area_destino_id::text, area_destino_codigo, area_destino_nombre_snapshot,
            usuario_destino_id::text, usuario_destino_nombre_snapshot, usuario_destino_cargo_snapshot,
            es_envio_nominado, rol_destinatario, finalidad, estado_destinatario
       FROM sigd_doc.comunicacion_destinatario
      WHERE comunicacion_id = $1::uuid
      ORDER BY (rol_destinatario = 'PRINCIPAL') DESC, creado_en ASC`,
    [comunicacionId],
  );

  const entrega = q.entregaId
    ? entRes.rows.find((e) => e.entrega_id === q.entregaId)
    : entRes.rows.find(
        (e) =>
          (e.es_envio_nominado && e.usuario_destino_id === actor.usuarioId) ||
          (actor.areaActivaId !== null && e.area_destino_id === actor.areaActivaId),
      ) ?? entRes.rows.find((e) => e.estado_destinatario === 'PENDIENTE_INFO_COMPLEMENTARIA');

  const esRemitenteOriginal =
    (actor.areaActivaId !== null && actor.areaActivaId === c.area_emisora_id) ||
    actor.usuarioId === c.enviado_por_usuario_id ||
    actor.usuarioId === c.creado_por;

  if (q.tipoRelacion === 'SUBSANACION') {
    if (!esRemitenteOriginal) {
      throw new ForbiddenError({
        message: 'Solo personal autorizado de la dependencia remitente original puede emitir una respuesta de información complementaria.',
      });
    }
    if (!entrega || entrega.estado_destinatario !== 'PENDIENTE_INFO_COMPLEMENTARIA') {
      throw new ConflictError({
        code: 'SIN_SOLICITUD_INFO_PENDIENTE',
        message: 'La entrega seleccionada no tiene una solicitud de información complementaria pendiente.',
      });
    }
  } else {
    if (!entrega) {
      throw new ForbiddenError({
        message: 'No cuenta con una entrega destinataria en esta comunicación para elaborar continuidad.',
      });
    }
    exigirAutorizacionComunicacion(
      actor,
      q.tipoRelacion === 'DERIVACION_SUSTENTADA' ? 'INICIAR_ATENCION' : 'RESPONDER',
      {
        tipoCodigo: c.tipo_codigo,
        areaEmisoraId: c.area_emisora_id,
        creadoPorUsuarioId: c.creado_por,
        enviadoPorUsuarioId: c.enviado_por_usuario_id,
        estadoComunicacion: c.estado_comunicacion,
        esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(c.tipo_respaldo_emision),
        entregaDestino: {
          areaDestinoId: entrega.area_destino_id,
          usuarioDestinoId: entrega.usuario_destino_id,
          esEnvioNominado: Boolean(entrega.es_envio_nominado),
          rolDestinatario: entrega.rol_destinatario,
          estadoDestinatario: entrega.estado_destinatario,
        },
      },
    );
    if (entrega.rol_destinatario === 'COPIA') {
      throw new ForbiddenError({
        message: 'Un destinatario en copia solo toma conocimiento y no puede responder ni derivar la comunicación.',
      });
    }
  }

  const esAutoridad = esAutoridadCompetenteEnDependencia(actor);
  const tiposCompatibles =
    q.tipoRelacion === 'DERIVACION_SUSTENTADA'
      ? esAutoridad
        ? ['PROVEIDO_DERIVACION', 'MEMORANDUM', 'INFORME']
        : ['PROVEIDO_DERIVACION', 'INFORME']
      : esAutoridad
        ? ['INFORME', 'MEMORANDUM', 'SOLICITUD_INTERNA', 'DOCUMENTO_ENTREGA', 'CARTA']
        : ['INFORME', 'SOLICITUD_INTERNA', 'DOCUMENTO_ENTREGA', 'ACUSE_RECEPCION'];

  const tipoCodigoSugerido =
    q.tipoRelacion === 'DERIVACION_SUSTENTADA'
      ? 'PROVEIDO_DERIVACION'
      : q.tipoRelacion === 'SOLICITUD_INFO_COMPLEMENTARIA' || q.tipoRelacion === 'SUBSANACION'
        ? (esAutoridad ? 'MEMORANDUM' : 'SOLICITUD_INTERNA')
        : 'SOLICITUD_INTERNA';

  const plantillaOrig = obtenerPlantillaDocumental(c.tipo_codigo);
  const nombreTipoOrig = plantillaOrig?.nombre ?? c.tipo_codigo;
  const identDocOrig = c.numero_oficial ? `${nombreTipoOrig} ${c.numero_oficial}` : `${nombreTipoOrig} (${c.documento_id.slice(0, 8)})`;
  const fechaOrig = formatearFechaCortaPeru(c.enviado_en);

  const prefijoAsunto =
    q.tipoRelacion === 'SOLICITUD_INFO_COMPLEMENTARIA'
      ? 'Solicitud de información complementaria: '
      : q.tipoRelacion === 'SUBSANACION'
        ? 'Información complementaria remitida: '
        : q.tipoRelacion === 'DERIVACION_SUSTENTADA'
          ? 'Derivación para atención: '
          : 'Respuesta: ';

  const asuntoBase = c.asunto_snapshot.replace(/^(Respuesta:|Derivación para atención:|Solicitud de información complementaria:|Información complementaria remitida:)\s*/i, '');
  const asuntoSugerido = `${prefijoAsunto}${asuntoBase}`.slice(0, 480);
  const referenciaSugerida = `${identDocOrig} — ${c.area_emisora_nombre_snapshot} (${fechaOrig})`;
  const antecedentesSugeridos = `<p>En atención a <strong>${identDocOrig}</strong> remitido el ${fechaOrig} por <strong>${c.enviado_por_nombre_snapshot}</strong> (${c.enviado_por_cargo_snapshot}, ${c.area_emisora_nombre_snapshot}), con asunto: «${c.asunto_snapshot}».</p>`;

  const destinatarioSugerido =
    q.tipoRelacion === 'DERIVACION_SUSTENTADA'
      ? null
      : q.tipoRelacion === 'SUBSANACION' && entrega
        ? {
            areaCodigo: entrega.area_destino_codigo,
            areaNombre: entrega.area_destino_nombre_snapshot,
            usuarioDestinoId: entrega.usuario_destino_id,
            nombre: entrega.usuario_destino_nombre_snapshot ?? entrega.area_destino_nombre_snapshot,
            cargo: entrega.usuario_destino_cargo_snapshot,
          }
        : {
            areaCodigo: c.area_emisora_codigo,
            areaNombre: c.area_emisora_nombre_snapshot,
            usuarioDestinoId: c.enviado_por_usuario_id,
            nombre: c.enviado_por_nombre_snapshot,
            cargo: c.enviado_por_cargo_snapshot,
          };

  return {
    continuidadOrigen: {
      comunicacionOrigenId: c.comunicacion_id,
      entregaOrigenId: entrega?.entrega_id ?? null,
      documentoOrigenId: c.documento_id,
      tipoRelacion: q.tipoRelacion,
      motivo: null,
    },
    comunicacionOrigen: {
      comunicacionId: c.comunicacion_id,
      documentoId: c.documento_id,
      tipoCodigo: c.tipo_codigo,
      tipoNombre: nombreTipoOrig,
      numeroOficial: c.numero_oficial,
      asunto: c.asunto_snapshot,
      fechaEnvio: c.enviado_en.toISOString(),
      areaEmisoraCodigo: c.area_emisora_codigo,
      areaEmisoraNombre: c.area_emisora_nombre_snapshot,
      enviadoPorNombre: c.enviado_por_nombre_snapshot,
      enviadoPorCargo: c.enviado_por_cargo_snapshot,
    },
    tiposCompatibles,
    tipoCodigoSugerido,
    asuntoSugerido,
    referenciaSugerida,
    antecedentesSugeridos,
    cutReferencia: c.cut_referencia,
    expedienteId: c.expediente_id,
    destinatarioSugerido,
  };
}

/**
 * Ejecutado atómicamente dentro de `enviarComunicacionInstitucional` cuando el documento
 * enviado da continuidad formal a una comunicación existente (respuesta, solicitud de info,
 * subsanación o derivación). Nunca se dispara mientras el documento permanezca en borrador.
 */
export async function aplicarContinuidadAlEnviar(
  client: PoolClient,
  params: {
    institucionId: string;
    documentoNuevoId: string;
    comunicacionNuevaId: string;
    destinatariosNuevos: Array<{
      areaId: string;
      areaCodigo: string;
      areaNombre: string;
      usuarioDestinoId: string | null;
    }>;
    continuidad: ContinuidadOrigenInput;
    actorResuelto: ActorResueltoEnriquecido;
  },
): Promise<{
  relacionId: string;
  tipoRelacion: TipoRelacionDocumental;
  estadoEntregaOrigenNuevo: EstadoDestinatario;
  estadoComunicacionOrigenNuevo: EstadoComunicacion;
}> {
  const { actor, nombreCompleto } = params.actorResuelto;
  const cont = continuidadOrigenSchema.parse(params.continuidad);
  const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';

  const origRes = await client.query<{
    comunicacion_id: string;
    institucion_id: string;
    documento_id: string;
    tipo_codigo: string;
    creado_por: string;
    area_emisora_id: string;
    area_emisora_codigo: string;
    enviado_por_usuario_id: string;
    estado_comunicacion: EstadoComunicacion;
    tipo_respaldo_emision: string;
  }>(
    `SELECT ci.comunicacion_id::text, ci.institucion_id::text, ci.documento_id::text,
            d.tipo_codigo, d.creado_por::text, ci.area_emisora_id::text, ci.area_emisora_codigo,
            ci.enviado_por_usuario_id::text, ci.estado_comunicacion, ci.tipo_respaldo_emision
       FROM sigd_doc.comunicacion_institucional ci
       JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
      WHERE ci.comunicacion_id = $1::uuid
      FOR UPDATE OF ci`,
    [cont.comunicacionOrigenId],
  );
  if (origRes.rows.length !== 1) {
    throw new NotFoundError({ message: 'La comunicación original a vincular no existe.' });
  }
  const orig = origRes.rows[0];
  if (orig.documento_id !== cont.documentoOrigenId) {
    throw new ValidationError({
      message: 'El documento origen indicado no corresponde a la comunicación original seleccionada.',
      invalidParams: [{ name: 'documentoOrigenId', reason: 'Inconsistencia entre documentoOrigenId y comunicacionOrigenId.' }],
    });
  }
  if (['SUSTITUIDA', 'DEJADA_SIN_EFECTO', 'ARCHIVADA'].includes(orig.estado_comunicacion)) {
    throw new ConflictError({
      code: 'COMUNICACION_ORIGEN_NO_VIGENTE',
      message: `La comunicación original se encuentra en estado ${orig.estado_comunicacion} y no admite nuevas actuaciones de continuidad.`,
    });
  }

  let entregaQuery = `
    SELECT entrega_id::text, area_destino_id::text, area_destino_codigo, area_destino_nombre_snapshot,
           usuario_destino_id::text, es_envio_nominado, rol_destinatario, finalidad,
           requiere_respuesta_documental, requiere_conformidad_remitente,
           estado_destinatario, recibido_en
      FROM sigd_doc.comunicacion_destinatario
     WHERE comunicacion_id = $1::uuid`;
  const entregaParams: unknown[] = [cont.comunicacionOrigenId];
  if (cont.entregaOrigenId) {
    entregaQuery += ` AND entrega_id = $2::uuid FOR UPDATE`;
    entregaParams.push(cont.entregaOrigenId);
  } else {
    entregaQuery += ` AND (($2::uuid IS NOT NULL AND area_destino_id = $2::uuid) OR usuario_destino_id = $3::uuid)
                      ORDER BY (rol_destinatario = 'PRINCIPAL') DESC, creado_en ASC LIMIT 1 FOR UPDATE`;
    entregaParams.push(actor.areaActivaId, actor.usuarioId);
  }
  const entRes = await client.query<{
    entrega_id: string;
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
    recibido_en: Date | null;
  }>(entregaQuery, entregaParams);

  if (entRes.rows.length !== 1) {
    throw new ForbiddenError({
      message: 'No se encontró una entrega autorizada en la comunicación original para vincular esta continuidad.',
    });
  }
  const cd = entRes.rows[0];

  if (cont.tipoRelacion === 'SUBSANACION') {
    const esRemitenteOriginal =
      (actor.areaActivaId !== null && actor.areaActivaId === orig.area_emisora_id) ||
      actor.usuarioId === orig.enviado_por_usuario_id ||
      actor.usuarioId === orig.creado_por;
    if (!esRemitenteOriginal) {
      throw new ForbiddenError({
        message: 'Solo la dependencia remitente original puede enviar una subsanación o información complementaria.',
      });
    }
    if (cd.estado_destinatario !== 'PENDIENTE_INFO_COMPLEMENTARIA') {
      throw new ConflictError({
        code: 'ENTREGA_NO_PENDIENTE_INFO',
        message: 'La entrega original no se encuentra en espera de información complementaria.',
      });
    }
  } else {
    const facultad = cont.tipoRelacion === 'DERIVACION_SUSTENTADA' ? 'INICIAR_ATENCION' : 'RESPONDER';
    exigirAutorizacionComunicacion(actor, facultad, {
      tipoCodigo: orig.tipo_codigo,
      areaEmisoraId: orig.area_emisora_id,
      creadoPorUsuarioId: orig.creado_por,
      enviadoPorUsuarioId: orig.enviado_por_usuario_id,
      estadoComunicacion: orig.estado_comunicacion,
      esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(orig.tipo_respaldo_emision),
      entregaDestino: {
        areaDestinoId: cd.area_destino_id,
        usuarioDestinoId: cd.usuario_destino_id,
        esEnvioNominado: Boolean(cd.es_envio_nominado),
        rolDestinatario: cd.rol_destinatario,
        estadoDestinatario: cd.estado_destinatario,
      },
    });
    if (cd.rol_destinatario === 'COPIA') {
      throw new ForbiddenError({
        message: 'Un destinatario en copia no tiene responsabilidad de atención, respuesta ni derivación.',
      });
    }
    if (!cd.recibido_en || cd.estado_destinatario === 'ENTREGADO' || cd.estado_destinatario === 'LEIDO') {
      throw new ConflictError({
        code: 'RECEPCION_PREVIA_REQUERIDA',
        message: 'Debe confirmar primero la recepción de la comunicación original antes de responderla o derivarla.',
      });
    }
  }

  // Prevenir ciclos formales tanto en grafo documental como en derivaciones a misma dependencia
  await verificarSinCicloGrafoFormal(
    client,
    params.institucionId,
    cont.documentoOrigenId,
    params.documentoNuevoId,
    cont.tipoRelacion,
  );

  if (cont.tipoRelacion === 'DERIVACION_SUSTENTADA') {
    if (params.destinatariosNuevos.some((d) => d.areaId === cd.area_destino_id)) {
      throw new ConflictError({
        code: 'CICLO_DERIVACION_MISMA_DEPENDENCIA',
        message: 'No se permite derivar una comunicación hacia la misma dependencia que actualmente tiene la entrega.',
      });
    }
    const cadenaPrevRes = await client.query<{ area_emisora_id: string; area_destino_id: string }>(
      `WITH RECURSIVE cadena AS (
         SELECT $1::uuid AS doc_id, 0 AS prof
         UNION ALL
         SELECT r.documento_origen_id, c.prof + 1
           FROM sigd_doc.documento_relacion r
           JOIN cadena c ON r.documento_destino_id = c.doc_id
          WHERE r.tipo_relacion = 'DERIVACION_SUSTENTADA' AND c.prof < 20
       )
       SELECT DISTINCT ci.area_emisora_id::text, cd2.area_destino_id::text
         FROM cadena ca
         JOIN sigd_doc.comunicacion_institucional ci ON ci.documento_id = ca.doc_id
         JOIN sigd_doc.comunicacion_destinatario cd2 ON cd2.comunicacion_id = ci.comunicacion_id
        WHERE ca.prof > 0 OR ci.comunicacion_id = $2::uuid`,
      [cont.documentoOrigenId, cont.comunicacionOrigenId],
    );
    const areasVisitadasEnDerivacion = new Set<string>();
    for (const row of cadenaPrevRes.rows) {
      areasVisitadasEnDerivacion.add(row.area_emisora_id);
    }
    if (params.destinatariosNuevos.some((d) => areasVisitadasEnDerivacion.has(d.areaId))) {
      throw new ConflictError({
        code: 'CICLO_DERIVACION_DETECTADO',
        message: 'La dependencia seleccionada ya intervino en la cadena de derivación de este documento; no se permiten ciclos de retorno.',
      });
    }
  }

  const insRel = await client.query<{ relacion_id: string }>(
    `INSERT INTO sigd_doc.documento_relacion (
       institucion_id, documento_origen_id, documento_destino_id,
       comunicacion_origen_id, entrega_origen_id, tipo_relacion,
       es_continuidad_formal, observacion, creado_por
     )
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, TRUE, $7, $8::uuid)
     ON CONFLICT (documento_origen_id, documento_destino_id, tipo_relacion) DO NOTHING
     RETURNING relacion_id::text`,
    [
      params.institucionId,
      cont.documentoOrigenId,
      params.documentoNuevoId,
      cont.comunicacionOrigenId,
      cd.entrega_id,
      cont.tipoRelacion,
      cont.motivo?.trim() || null,
      actor.usuarioId,
    ],
  );
  if (insRel.rows.length !== 1) {
    throw new ConflictError({
      code: 'RELACION_DOCUMENTAL_DUPLICADA',
      message: 'Ya existe un vínculo formal del mismo tipo entre ambos documentos.',
    });
  }

  let estadoActualEntrega = cd.estado_destinatario;
  if (
    estadoActualEntrega === 'RECEPCION_CONFIRMADA' &&
    ['RESPUESTA', 'SOLICITUD_INFO_COMPLEMENTARIA', 'DERIVACION_SUSTENTADA', 'CUMPLIMIENTO'].includes(cont.tipoRelacion)
  ) {
    validarTransicionEstadoDestinatario({
      estadoActual: estadoActualEntrega,
      estadoDestino: 'EN_ATENCION',
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
    });
    await client.query(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'EN_ATENCION',
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid`,
      [cd.entrega_id],
    );
    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES ($1::uuid, $2::uuid, 'ATENCION_INICIADA', $3, 'EN_ATENCION', $4::uuid, $5::uuid, $6, $7, $8::uuid, $9, $10::jsonb)`,
      [
        cont.comunicacionOrigenId,
        cd.entrega_id,
        estadoActualEntrega,
        params.documentoNuevoId,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        actor.areaActivaId,
        `Atención iniciada en ${cd.area_destino_nombre_snapshot} por ${nombreCompleto} (${cargoSnapshot}).`,
        JSON.stringify({ origenAutomatico: cont.tipoRelacion }),
      ],
    );
    estadoActualEntrega = 'EN_ATENCION';
  }

  let estadoDestino: EstadoDestinatario = estadoActualEntrega;
  let tipoActuacion = 'ATENCION_PARCIAL_REGISTRADA';
  let detalleActuacion = '';
  let actualizarDocRespuesta = false;

  if (cont.tipoRelacion === 'RESPUESTA' || cont.tipoRelacion === 'CUMPLIMIENTO') {
    estadoDestino = 'RESPONDIDO';
    tipoActuacion = cont.tipoRelacion === 'CUMPLIMIENTO' ? 'CUMPLIMIENTO_REGISTRADO' : 'RESPUESTA_DOCUMENTAL_VINCULADA';
    detalleActuacion = `Respuesta formal vinculada desde ${cd.area_destino_nombre_snapshot} por ${nombreCompleto} (${cargoSnapshot}).`;
    actualizarDocRespuesta = true;
  } else if (cont.tipoRelacion === 'SOLICITUD_INFO_COMPLEMENTARIA') {
    estadoDestino = 'PENDIENTE_INFO_COMPLEMENTARIA';
    tipoActuacion = 'SOLICITUD_INFO_COMPLEMENTARIA';
    detalleActuacion = `Solicitud formal de información complementaria emitida por ${nombreCompleto} (${cargoSnapshot})${cont.motivo ? `: ${cont.motivo}` : '.'}`;
  } else if (cont.tipoRelacion === 'SUBSANACION') {
    estadoDestino = 'EN_ATENCION';
    tipoActuacion = 'SUBSANACION_RECIBIDA';
    detalleActuacion = `Información complementaria remitida mediante documento formal por ${nombreCompleto} (${cargoSnapshot}).`;
  } else if (cont.tipoRelacion === 'DERIVACION_SUSTENTADA') {
    estadoDestino = estadoActualEntrega;
    tipoActuacion = 'ATENCION_PARCIAL_REGISTRADA';
    const nombresDest = params.destinatariosNuevos.map((d) => `${d.areaNombre} (${d.areaCodigo})`).join(', ');
    detalleActuacion = `Comunicación derivada formalmente a ${nombresDest} por ${nombreCompleto} (${cargoSnapshot})${cont.motivo ? `. Motivo: ${cont.motivo}` : '.'}`;
  }

  if (estadoDestino !== estadoActualEntrega) {
    validarTransicionEstadoDestinatario({
      estadoActual: estadoActualEntrega,
      estadoDestino,
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
      tieneDocumentoSustento: true,
      motivo: cont.motivo ?? null,
    });
    await client.query(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = $2::varchar,
              documento_respuesta_principal_id = CASE
                WHEN $3::boolean AND documento_respuesta_principal_id IS NULL THEN $4::uuid
                ELSE documento_respuesta_principal_id
              END,
              resultado_atencion = CASE
                WHEN $2::varchar = 'RESPONDIDO' AND resultado_atencion = 'PENDIENTE' THEN 'PARCIAL'
                ELSE resultado_atencion
              END,
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid`,
      [cd.entrega_id, estadoDestino, actualizarDocRespuesta, params.documentoNuevoId],
    );
  }

  await client.query(
    `INSERT INTO sigd_doc.comunicacion_actuacion (
       comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
       documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
       actor_area_id, detalle, metadatos
     )
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::uuid, $8, $9, $10::uuid, $11, $12::jsonb)`,
    [
      cont.comunicacionOrigenId,
      cd.entrega_id,
      tipoActuacion,
      estadoActualEntrega,
      estadoDestino,
      params.documentoNuevoId,
      actor.usuarioId,
      nombreCompleto,
      cargoSnapshot,
      actor.areaActivaId,
      detalleActuacion,
      JSON.stringify({
        subtipoActuacion: cont.tipoRelacion,
        relacionId: insRel.rows[0].relacion_id,
        documentoRelacionadoId: params.documentoNuevoId,
        comunicacionRelacionadaId: params.comunicacionNuevaId,
        motivo: cont.motivo ?? null,
        destinatariosDerivados:
          cont.tipoRelacion === 'DERIVACION_SUSTENTADA'
            ? params.destinatariosNuevos.map((d) => ({ areaCodigo: d.areaCodigo, areaNombre: d.areaNombre }))
            : undefined,
      }),
    ],
  );

  const estadoComunicacionOrigenNuevo = await recalcularYActualizarEstadoComunicacionTx(
    client,
    cont.comunicacionOrigenId,
    orig.estado_comunicacion,
  );

  return {
    relacionId: insRel.rows[0].relacion_id,
    tipoRelacion: cont.tipoRelacion,
    estadoEntregaOrigenNuevo: estadoDestino,
    estadoComunicacionOrigenNuevo,
  };
}

/**
 * Inicia atención de una entrega cuya recepción ya fue confirmada (RECEPCION_CONFIRMADA -> EN_ATENCION).
 */
export async function iniciarAtencionEntrega(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  estadoComunicacion: EstadoComunicacion;
  versionConcurrencia: number;
  reutilizadoPorIdempotencia: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = iniciarAtencionSchema.parse(payloadRaw ?? {});
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';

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
      tipo_respaldo_emision: string;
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
      version_concurrencia: number;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, ci.documento_id::text, d.tipo_codigo,
              ci.area_emisora_id::text, ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.tipo_respaldo_emision, ci.estado_comunicacion,
              cd.area_destino_id::text, cd.area_destino_nombre_snapshot,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.version_concurrencia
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

    exigirAutorizacionComunicacion(actor, 'INICIAR_ATENCION', {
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

    if (cd.estado_destinatario === 'EN_ATENCION') {
      await client.query('COMMIT');
      return {
        entregaId: cd.entrega_id,
        estadoDestinatario: 'EN_ATENCION',
        estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.EN_ATENCION,
        estadoComunicacion: cd.estado_comunicacion,
        versionConcurrencia: Number(cd.version_concurrencia),
        reutilizadoPorIdempotencia: true,
      };
    }

    if (
      input.versionConcurrencia !== undefined &&
      input.versionConcurrencia !== Number(cd.version_concurrencia)
    ) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_ENTREGA',
        message: 'La entrega cambió de estado antes de iniciar la atención. Recargue la bandeja.',
      });
    }

    validarTransicionEstadoDestinatario({
      estadoActual: cd.estado_destinatario,
      estadoDestino: 'EN_ATENCION',
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
    });

    const upd = await client.query<{ version_concurrencia: number }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'EN_ATENCION',
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING version_concurrencia`,
      [entregaId],
    );

    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES ($1::uuid, $2::uuid, 'ATENCION_INICIADA', $3, 'EN_ATENCION', $4::uuid, $5::uuid, $6, $7, $8::uuid, $9, $10::jsonb)`,
      [
        cd.comunicacion_id,
        entregaId,
        cd.estado_destinatario,
        cd.documento_id,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        cd.area_destino_id,
        `Atención iniciada en ${cd.area_destino_nombre_snapshot} por ${nombreCompleto} (${cargoSnapshot})${input.observacion ? `: ${input.observacion}` : '.'}`,
        JSON.stringify({ idempotencyKey: input.idempotencyKey ?? null, observacion: input.observacion ?? null }),
      ],
    );

    const estadoComunicacion = await recalcularYActualizarEstadoComunicacionTx(
      client,
      cd.comunicacion_id,
      cd.estado_comunicacion,
    );

    await client.query('COMMIT');
    return {
      entregaId: cd.entrega_id,
      estadoDestinatario: 'EN_ATENCION',
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.EN_ATENCION,
      estadoComunicacion,
      versionConcurrencia: Number(upd.rows[0].version_concurrencia),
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
 * Solicita información complementaria de forma motivada e inmutable sin cerrar la comunicación original.
 */
export async function solicitarInformacionComplementaria(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  comunicacionId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  estadoComunicacion: EstadoComunicacion;
  actuacionId: string;
  versionConcurrencia: number;
  reutilizadoPorIdempotencia: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = solicitarInfoComplementariaSchema.parse(payloadRaw ?? {});
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      documento_id: string;
      institucion_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      creado_por: string;
      tipo_respaldo_emision: string;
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
      version_concurrencia: number;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, ci.documento_id::text, ci.institucion_id::text,
              d.tipo_codigo, ci.area_emisora_id::text, ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.tipo_respaldo_emision, ci.estado_comunicacion,
              cd.area_destino_id::text, cd.area_destino_nombre_snapshot,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.version_concurrencia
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

    exigirAutorizacionComunicacion(actor, 'RESPONDER', {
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
    if (cd.rol_destinatario === 'COPIA') {
      throw new ForbiddenError({
        message: 'Un destinatario en copia no puede solicitar información complementaria.',
      });
    }

    if (input.idempotencyKey) {
      const idemRes = await client.query<{ actuacion_id: string }>(
        `SELECT actuacion_id::text
           FROM sigd_doc.comunicacion_actuacion
          WHERE entrega_id = $1::uuid
            AND tipo_actuacion = 'SOLICITUD_INFO_COMPLEMENTARIA'
            AND metadatos->>'idempotencyKey' = $2
          LIMIT 1`,
        [entregaId, input.idempotencyKey],
      );
      if (idemRes.rows.length === 1) {
        await client.query('COMMIT');
        return {
          entregaId: cd.entrega_id,
          comunicacionId: cd.comunicacion_id,
          estadoDestinatario: cd.estado_destinatario,
          estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[cd.estado_destinatario],
          estadoComunicacion: cd.estado_comunicacion,
          actuacionId: idemRes.rows[0].actuacion_id,
          versionConcurrencia: Number(cd.version_concurrencia),
          reutilizadoPorIdempotencia: true,
        };
      }
    }

    if (cd.estado_destinatario === 'PENDIENTE_INFO_COMPLEMENTARIA') {
      throw new ConflictError({
        code: 'SOLICITUD_INFO_YA_PENDIENTE',
        message: 'Esta entrega ya se encuentra pendiente de información complementaria por parte del remitente.',
      });
    }

    if (
      input.versionConcurrencia !== undefined &&
      input.versionConcurrencia !== Number(cd.version_concurrencia)
    ) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_ENTREGA',
        message: 'La entrega fue actualizada por otro usuario antes de registrar la solicitud.',
      });
    }

    let estadoBase = cd.estado_destinatario;
    if (estadoBase === 'RECEPCION_CONFIRMADA') {
      validarTransicionEstadoDestinatario({
        estadoActual: 'RECEPCION_CONFIRMADA',
        estadoDestino: 'EN_ATENCION',
        rolDestinatario: cd.rol_destinatario,
        finalidad: cd.finalidad,
        requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
        requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
      });
      await client.query(
        `INSERT INTO sigd_doc.comunicacion_actuacion (
           comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
           documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
           actor_area_id, detalle, metadatos
         )
         VALUES ($1::uuid, $2::uuid, 'ATENCION_INICIADA', 'RECEPCION_CONFIRMADA', 'EN_ATENCION', $3::uuid, $4::uuid, $5, $6, $7::uuid, $8, $9::jsonb)`,
        [
          cd.comunicacion_id,
          entregaId,
          cd.documento_id,
          actor.usuarioId,
          nombreCompleto,
          cargoSnapshot,
          cd.area_destino_id,
          `Atención iniciada en ${cd.area_destino_nombre_snapshot} previa a solicitud de información complementaria.`,
          JSON.stringify({ automatico: true }),
        ],
      );
      estadoBase = 'EN_ATENCION';
    }

    validarTransicionEstadoDestinatario({
      estadoActual: estadoBase,
      estadoDestino: 'PENDIENTE_INFO_COMPLEMENTARIA',
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
      motivo: input.detalleSolicitud,
    });

    if (input.documentoSolicitudId) {
      await verificarSinCicloGrafoFormal(
        client,
        cd.institucion_id,
        cd.documento_id,
        input.documentoSolicitudId,
        'SOLICITUD_INFO_COMPLEMENTARIA',
      );
      await client.query(
        `INSERT INTO sigd_doc.documento_relacion (
           institucion_id, documento_origen_id, documento_destino_id,
           comunicacion_origen_id, entrega_origen_id, tipo_relacion,
           es_continuidad_formal, observacion, creado_por
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'SOLICITUD_INFO_COMPLEMENTARIA', TRUE, $6, $7::uuid)
         ON CONFLICT (documento_origen_id, documento_destino_id, tipo_relacion) DO NOTHING`,
        [
          cd.institucion_id,
          cd.documento_id,
          input.documentoSolicitudId,
          cd.comunicacion_id,
          entregaId,
          input.detalleSolicitud,
          actor.usuarioId,
        ],
      );
    }

    const upd = await client.query<{ version_concurrencia: number }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'PENDIENTE_INFO_COMPLEMENTARIA',
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING version_concurrencia`,
      [entregaId],
    );

    const insAct = await client.query<{ actuacion_id: string }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES ($1::uuid, $2::uuid, 'SOLICITUD_INFO_COMPLEMENTARIA', $3, 'PENDIENTE_INFO_COMPLEMENTARIA', $4::uuid, $5::uuid, $6, $7, $8::uuid, $9, $10::jsonb)
       RETURNING actuacion_id::text`,
      [
        cd.comunicacion_id,
        entregaId,
        estadoBase,
        input.documentoSolicitudId ?? cd.documento_id,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        cd.area_destino_id,
        input.detalleSolicitud,
        JSON.stringify({
          idempotencyKey: input.idempotencyKey ?? null,
          detalleSolicitud: input.detalleSolicitud,
          documentoSolicitudId: input.documentoSolicitudId ?? null,
          areaDestinoNombre: cd.area_destino_nombre_snapshot,
        }),
      ],
    );

    const estadoComunicacion = await recalcularYActualizarEstadoComunicacionTx(
      client,
      cd.comunicacion_id,
      cd.estado_comunicacion,
    );

    await client.query('COMMIT');
    return {
      entregaId: cd.entrega_id,
      comunicacionId: cd.comunicacion_id,
      estadoDestinatario: 'PENDIENTE_INFO_COMPLEMENTARIA',
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.PENDIENTE_INFO_COMPLEMENTARIA,
      estadoComunicacion,
      actuacionId: insAct.rows[0].actuacion_id,
      versionConcurrencia: Number(upd.rows[0].version_concurrencia),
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
 * Permite al remitente original responder una solicitud de información complementaria
 * (ya sea mediante aclaración sustentada o adjuntando un documento de subsanación).
 */
export async function responderInformacionComplementaria(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  comunicacionId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  estadoComunicacion: EstadoComunicacion;
  actuacionId: string;
  versionConcurrencia: number;
  reutilizadoPorIdempotencia: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = responderInfoComplementariaSchema.parse(payloadRaw ?? {});
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      documento_id: string;
      institucion_id: string;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      creado_por: string;
      estado_comunicacion: EstadoComunicacion;
      rol_destinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      requiere_respuesta_documental: boolean;
      requiere_conformidad_remitente: boolean;
      estado_destinatario: EstadoDestinatario;
      version_concurrencia: number;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, ci.documento_id::text, ci.institucion_id::text,
              ci.area_emisora_id::text, ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.estado_comunicacion, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.version_concurrencia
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

    const esRemitenteOriginal =
      !actor.contextoEsPersonal &&
      !actor.contextoRevocado &&
      !actor.requiereSeleccionContexto &&
      ((actor.areaActivaId !== null && actor.areaActivaId === cd.area_emisora_id) ||
        actor.usuarioId === cd.enviado_por_usuario_id ||
        actor.usuarioId === cd.creado_por);

    if (!esRemitenteOriginal) {
      throw new ForbiddenError({
        message: 'Solo personal vigente de la dependencia remitente original puede responder una solicitud de información complementaria.',
      });
    }

    if (input.idempotencyKey) {
      const idemRes = await client.query<{ actuacion_id: string }>(
        `SELECT actuacion_id::text
           FROM sigd_doc.comunicacion_actuacion
          WHERE entrega_id = $1::uuid
            AND tipo_actuacion = 'SUBSANACION_RECIBIDA'
            AND metadatos->>'idempotencyKey' = $2
          LIMIT 1`,
        [entregaId, input.idempotencyKey],
      );
      if (idemRes.rows.length === 1) {
        await client.query('COMMIT');
        return {
          entregaId: cd.entrega_id,
          comunicacionId: cd.comunicacion_id,
          estadoDestinatario: cd.estado_destinatario,
          estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[cd.estado_destinatario],
          estadoComunicacion: cd.estado_comunicacion,
          actuacionId: idemRes.rows[0].actuacion_id,
          versionConcurrencia: Number(cd.version_concurrencia),
          reutilizadoPorIdempotencia: true,
        };
      }
    }

    if (cd.estado_destinatario !== 'PENDIENTE_INFO_COMPLEMENTARIA') {
      throw new ConflictError({
        code: 'ENTREGA_NO_PENDIENTE_INFO',
        message: 'La entrega no tiene una solicitud de información complementaria pendiente por responder.',
      });
    }

    if (
      input.versionConcurrencia !== undefined &&
      input.versionConcurrencia !== Number(cd.version_concurrencia)
    ) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_ENTREGA',
        message: 'La entrega fue actualizada antes de enviar su información complementaria.',
      });
    }

    validarTransicionEstadoDestinatario({
      estadoActual: cd.estado_destinatario,
      estadoDestino: 'EN_ATENCION',
      rolDestinatario: cd.rol_destinatario,
      finalidad: cd.finalidad,
      requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
      requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
      motivo: input.detalleRespuesta,
    });

    if (input.documentoSubsanacionId) {
      await verificarSinCicloGrafoFormal(
        client,
        cd.institucion_id,
        cd.documento_id,
        input.documentoSubsanacionId,
        'SUBSANACION',
      );
      await client.query(
        `INSERT INTO sigd_doc.documento_relacion (
           institucion_id, documento_origen_id, documento_destino_id,
           comunicacion_origen_id, entrega_origen_id, tipo_relacion,
           es_continuidad_formal, observacion, creado_por
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'SUBSANACION', TRUE, $6, $7::uuid)
         ON CONFLICT (documento_origen_id, documento_destino_id, tipo_relacion) DO NOTHING`,
        [
          cd.institucion_id,
          cd.documento_id,
          input.documentoSubsanacionId,
          cd.comunicacion_id,
          entregaId,
          input.detalleRespuesta,
          actor.usuarioId,
        ],
      );
    }

    const upd = await client.query<{ version_concurrencia: number }>(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'EN_ATENCION',
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = NOW()
        WHERE entrega_id = $1::uuid
        RETURNING version_concurrencia`,
      [entregaId],
    );

    const insAct = await client.query<{ actuacion_id: string }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES ($1::uuid, $2::uuid, 'SUBSANACION_RECIBIDA', 'PENDIENTE_INFO_COMPLEMENTARIA', 'EN_ATENCION', $3::uuid, $4::uuid, $5, $6, $7::uuid, $8, $9::jsonb)
       RETURNING actuacion_id::text`,
      [
        cd.comunicacion_id,
        entregaId,
        input.documentoSubsanacionId ?? cd.documento_id,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        cd.area_emisora_id,
        input.detalleRespuesta,
        JSON.stringify({
          idempotencyKey: input.idempotencyKey ?? null,
          detalleRespuesta: input.detalleRespuesta,
          documentoSubsanacionId: input.documentoSubsanacionId ?? null,
        }),
      ],
    );

    const estadoComunicacion = await recalcularYActualizarEstadoComunicacionTx(
      client,
      cd.comunicacion_id,
      cd.estado_comunicacion,
    );

    await client.query('COMMIT');
    return {
      entregaId: cd.entrega_id,
      comunicacionId: cd.comunicacion_id,
      estadoDestinatario: 'EN_ATENCION',
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.EN_ATENCION,
      estadoComunicacion,
      actuacionId: insAct.rows[0].actuacion_id,
      versionConcurrencia: Number(upd.rows[0].version_concurrencia),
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
 * Derivación institucional formal desde una entrega principal recibida:
 * - Crea un Proveído de Derivación (`PROVEIDO_DERIVACION`) nuevo conservando remitente original y antecedentes.
 * - Lo confirma con la cuenta autenticada y distribuye a la dependencia/destinatario competente (sin requerir DG).
 * - Registra `documento_relacion` ('DERIVACION_SUSTENTADA') y actuaciones WORM en origen y destino.
 * - Impide ciclos, autoderivaciones y envíos a áreas vacantes; nunca muta el área del documento original.
 */
export async function derivarComunicacionInstitucional(
  pool: Pool,
  entregaId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
  almacen: AlmacenAdjuntosS3Adapter = crearAlmacenAdjuntosMinioPorDefecto(),
): Promise<{
  entregaOrigenId: string;
  comunicacionOrigenId: string;
  documentoProveidoId: string;
  comunicacionDerivadaId: string;
  entregaDerivadaId: string;
  relacionId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  estadoEntregaOrigen: EstadoDestinatario;
  estadoComunicacionOrigen: EstadoComunicacion;
  reutilizadoPorIdempotencia: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }
  const input = derivarComunicacionSchema.parse(payloadRaw ?? {});
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? 'Personal Operativo';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      institucion_id: string;
      documento_id: string;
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
      creado_por: string;
      tipo_respaldo_emision: string;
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
      recibido_en: Date | null;
      version_concurrencia: number;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, ci.institucion_id::text,
              ci.documento_id::text, d.tipo_codigo, d.numero_oficial, ci.asunto_snapshot,
              ci.cut_referencia, ci.expediente_id::text, ci.area_emisora_id::text,
              ci.area_emisora_codigo, ci.area_emisora_nombre_snapshot,
              ci.enviado_por_usuario_id::text, ci.enviado_por_nombre_snapshot, ci.enviado_por_cargo_snapshot,
              ci.enviado_en, d.creado_por::text, ci.tipo_respaldo_emision, ci.estado_comunicacion,
              cd.area_destino_id::text, cd.area_destino_codigo, cd.area_destino_nombre_snapshot,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.recibido_en, cd.version_concurrencia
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

    exigirAutorizacionComunicacion(actor, 'INICIAR_ATENCION', {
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
    if (cd.rol_destinatario === 'COPIA') {
      throw new ForbiddenError({
        message: 'Un destinatario en copia no puede derivar la comunicación institucional.',
      });
    }
    if (!cd.recibido_en || cd.estado_destinatario === 'ENTREGADO' || cd.estado_destinatario === 'LEIDO') {
      throw new ConflictError({
        code: 'RECEPCION_PREVIA_REQUERIDA',
        message: 'Debe confirmar primero la recepción de la comunicación antes de derivarla.',
      });
    }

    // Idempotencia sobre clave de derivación
    const idemPrev = await client.query<{
      comunicacion_id: string;
      documento_id: string;
      entrega_id: string;
      area_destino_codigo: string;
      area_destino_nombre_snapshot: string;
      relacion_id: string | null;
    }>(
      `SELECT ci.comunicacion_id::text, ci.documento_id::text,
              cd2.entrega_id::text, cd2.area_destino_codigo, cd2.area_destino_nombre_snapshot,
              dr.relacion_id::text
         FROM sigd_doc.comunicacion_institucional ci
         JOIN sigd_doc.comunicacion_destinatario cd2 ON cd2.comunicacion_id = ci.comunicacion_id
         LEFT JOIN sigd_doc.documento_relacion dr
           ON dr.documento_destino_id = ci.documento_id AND dr.tipo_relacion = 'DERIVACION_SUSTENTADA'
        WHERE ci.institucion_id = $1::uuid
          AND ci.idempotency_key = $2
        LIMIT 1`,
      [cd.institucion_id, `deriv-${input.idempotencyKey}`],
    );
    if (idemPrev.rows.length === 1) {
      const p = idemPrev.rows[0];
      await client.query('COMMIT');
      return {
        entregaOrigenId: cd.entrega_id,
        comunicacionOrigenId: cd.comunicacion_id,
        documentoProveidoId: p.documento_id,
        comunicacionDerivadaId: p.comunicacion_id,
        entregaDerivadaId: p.entrega_id,
        relacionId: p.relacion_id ?? '',
        areaDestinoCodigo: p.area_destino_codigo,
        areaDestinoNombre: p.area_destino_nombre_snapshot,
        estadoEntregaOrigen: cd.estado_destinatario,
        estadoComunicacionOrigen: cd.estado_comunicacion,
        reutilizadoPorIdempotencia: true,
      };
    }

    if (
      input.versionConcurrencia !== undefined &&
      input.versionConcurrencia !== Number(cd.version_concurrencia)
    ) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_ENTREGA',
        message: 'La entrega fue actualizada por otro usuario antes de derivar. Recargue la bandeja.',
      });
    }

    const directorio = await obtenerDirectorioOrganicoreDocumental(client, actor.usuarioId);
    const depsInfo: InfoOperativaDependencia[] = directorio.areas.map((a) => ({
      areaId: a.areaId,
      codigo: a.codigo,
      nombre: a.nombre,
      areaPadreId: a.areaPadreId,
      areaPadreCodigo: a.areaPadreCodigo,
      nivel: a.nivel,
      path: a.path,
      personalActivoCount: a.personalActivoCount,
      tieneTitularOEncargado: a.tieneTitularOEncargado,
    }));

    const depOrigen = depsInfo.find((d) => d.areaId === cd.area_destino_id);
    const depDestino = input.areaDestinoId
      ? depsInfo.find((d) => d.areaId === input.areaDestinoId)
      : depsInfo.find((d) => d.codigo.toUpperCase() === input.areaDestinoCodigo?.trim().toUpperCase());

    if (!depOrigen || !depDestino) {
      throw new ValidationError({
        message: 'La dependencia destinataria de la derivación no existe o no está vigente.',
        invalidParams: [{ name: 'areaDestinoId', reason: 'Dependencia no vigente.' }],
      });
    }
    if (depDestino.areaId === depOrigen.areaId) {
      throw new ConflictError({
        code: 'CICLO_DERIVACION_MISMA_DEPENDENCIA',
        message: 'No puede derivar una comunicación a la misma dependencia que actualmente atiende la entrega.',
      });
    }

    // Bloquear ciclos de retorno a áreas ya participantes como emisoras en la cadena de derivación
    const cadenaPrevRes = await client.query<{ area_emisora_id: string }>(
      `WITH RECURSIVE cadena AS (
         SELECT $1::uuid AS doc_id, 0 AS prof
         UNION ALL
         SELECT r.documento_origen_id, c.prof + 1
           FROM sigd_doc.documento_relacion r
           JOIN cadena c ON r.documento_destino_id = c.doc_id
          WHERE r.tipo_relacion = 'DERIVACION_SUSTENTADA' AND c.prof < 20
       )
       SELECT DISTINCT ci.area_emisora_id::text
         FROM cadena ca
         JOIN sigd_doc.comunicacion_institucional ci ON ci.documento_id = ca.doc_id`,
      [cd.documento_id],
    );
    const areasCadena = new Set(cadenaPrevRes.rows.map((r) => r.area_emisora_id));
    if (areasCadena.has(depDestino.areaId)) {
      throw new ConflictError({
        code: 'CICLO_DERIVACION_DETECTADO',
        message: `La dependencia ${depDestino.nombre} ya forma parte previa de esta cadena de comunicación; para devolver por error de competencia utilice devolución o solicitud de información complementaria.`,
      });
    }

    const evalVac = evaluarEnvioADependenciaDestino({
      destino: depDestino,
      rolDestinatario: 'PRINCIPAL',
      todasLasDependencias: depsInfo,
      usuarioConfirmoCopiaVacante: false,
    });
    if (!evalVac.permitido) {
      throw new ConflictError({
        code: 'DESTINO_VACANTE_SIN_PERSONAL',
        message: evalVac.motivo ?? `La dependencia ${depDestino.nombre} no cuenta con personal autorizado vigente.`,
      });
    }

    const esAutoridad = esAutoridadCompetenteEnDependencia(actor);
    const esDirector = actor.roles.includes('DIRECTOR') || actor.cargoCodigo?.toUpperCase() === 'DIR_GEN';
    const politicaProveido = obtenerPoliticaComunicacionDocumental('PROVEIDO_DERIVACION');
    const ruta = evaluarCompetenciaRutaComunicacion({
      origen: depOrigen,
      destino: depDestino,
      tipoCodigo: 'PROVEIDO_DERIVACION',
      nivelActuacion: politicaProveido.nivelActuacionPorDefecto,
      actorEsAutoridadCompetente: esAutoridad,
      actorEsDirectorGeneral: esDirector,
    });
    if (!ruta.permitida) {
      throw new ForbiddenError({
        message: ruta.motivo ?? 'No está autorizado para derivar a la dependencia indicada.',
      });
    }

    let usuarioDestNombre: string | null = null;
    let usuarioDestCargo: string | null = null;
    if (input.usuarioDestinoId) {
      const uDest = await client.query<{ nombre: string; usuario: string; cargo: string | null; pertenece: boolean }>(
        `SELECT COALESCE(pn.nombre_completo, u.usuario) AS nombre,
                u.usuario,
                (SELECT c.nombre FROM sigd_org.asignacion_personal ap LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                  WHERE ap.id_usuario = u.id_usuario AND ap.area_id = $2::uuid AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW()) LIMIT 1) AS cargo,
                (EXISTS (SELECT 1 FROM sigd_org.asignacion_personal ap WHERE ap.id_usuario = u.id_usuario AND ap.area_id = $2::uuid AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW()))
                 OR EXISTS (SELECT 1 FROM sigd_org.usuario_rol ur WHERE ur.id_usuario = u.id_usuario AND ur.area_id = $2::uuid AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW()))) AS pertenece
           FROM sigd_auth.cuenta_usuario u
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
          WHERE u.id_usuario = $1::uuid AND u.activo = TRUE LIMIT 1`,
        [input.usuarioDestinoId, depDestino.areaId],
      );
      if (uDest.rows.length !== 1 || !uDest.rows[0].pertenece) {
        throw new ValidationError({
          message: `El trabajador seleccionado no tiene asignación vigente en ${depDestino.nombre}.`,
          invalidParams: [{ name: 'usuarioDestinoId', reason: 'Destinatario ajeno a la dependencia destino.' }],
        });
      }
      if (esCuentaTemporalFirmaDemo(uDest.rows[0].usuario)) {
        throw new ForbiddenError({
          message: 'No se permite derivar comunicaciones a cuentas temporales de prueba DEMO.',
        });
      }
      usuarioDestNombre = uDest.rows[0].nombre;
      usuarioDestCargo = uDest.rows[0].cargo ?? 'Personal Operativo';
    }

    const tipoOrigPlant = obtenerPlantillaDocumental(cd.tipo_codigo);
    const etiquetaOrig = tipoOrigPlant?.nombre ?? cd.tipo_codigo;
    const fechaOrigStr = formatearFechaCortaPeru(cd.enviado_en);
    const refStr = cd.numero_oficial
      ? `${etiquetaOrig} ${cd.numero_oficial} (${cd.area_emisora_codigo}, ${fechaOrigStr})`
      : `${etiquetaOrig} (${cd.area_emisora_codigo}, ${fechaOrigStr})`;
    const asuntoProv = `Derivación: ${cd.asunto_snapshot}`.slice(0, 480);
    const antecedentesProv = `<p>Documento original: <strong>${refStr}</strong> remitido por <strong>${cd.enviado_por_nombre_snapshot}</strong> (${cd.enviado_por_cargo_snapshot}, ${cd.area_emisora_nombre_snapshot}). Asunto original: «${cd.asunto_snapshot}».</p>`;
    const cuerpoProv = `<p>Se deriva el presente documento a <strong>${depDestino.nombre} (${depDestino.codigo})</strong>${usuarioDestNombre ? ` — atención ${usuarioDestNombre}` : ''} para su evaluación y atención conforme a competencia funcional.</p><p><strong>Motivo de derivación:</strong> ${input.motivo}</p>`;
    const conclusionesProv = `Finalidad: ${ETIQUETAS_NATURALES_FINALIDAD[input.finalidad]}. Conservar trazabilidad y antecedentes originales.`;

    const insDoc = await client.query<{ documento_id: string }>(
      `INSERT INTO sigd_doc.documento_institucional (
         institucion_id, tipo_codigo, expediente_id, cut_referencia, creado_por,
         autoridad_emisora_id, aprobado_por, aprobado_en,
         area_emisora_codigo, emisor_nombre, emisor_cargo,
         destinatario, cargo_destinatario, destinatarios_multiples,
         asunto, referencia, cuerpo, antecedentes, conclusiones,
         estado, numero_correlativo, numero_oficial, fecha_documento
       )
       VALUES (
         $1::uuid, 'PROVEIDO_DERIVACION', $2::uuid, $3, $4::uuid,
         $4::uuid, $4::uuid, NOW(),
         $5, $6, $7,
         $8, $9, '[]'::jsonb,
         $10, $11, $12, $13, $14,
         'APROBADO', NULL, NULL, CURRENT_DATE
       )
       RETURNING documento_id::text`,
      [
        cd.institucion_id,
        cd.expediente_id,
        cd.cut_referencia,
        actor.usuarioId,
        depOrigen.codigo,
        nombreCompleto,
        cargoSnapshot,
        usuarioDestNombre ?? depDestino.nombre,
        usuarioDestCargo ?? depDestino.nombre,
        asuntoProv,
        refStr,
        cuerpoProv,
        antecedentesProv,
        conclusionesProv,
      ],
    );
    const documentoProveidoId = insDoc.rows[0].documento_id;

    const pdf = await generarVistaPreviaDocumentoPdf(
      client,
      {
        tipoCodigo: 'PROVEIDO_DERIVACION',
        areaEmisoraCodigo: depOrigen.codigo,
        autoridadEmisoraId: actor.usuarioId,
        destinatario: usuarioDestNombre ?? depDestino.nombre,
        cargoDestinatario: usuarioDestCargo ?? depDestino.nombre,
        asunto: asuntoProv,
        referencia: refStr,
        cutReferencia: cd.cut_referencia ?? undefined,
        expedienteId: cd.expediente_id ?? undefined,
        cuerpo: cuerpoProv,
        antecedentes: antecedentesProv,
        conclusiones: conclusionesProv,
        fechaDocumento: new Date().toISOString().slice(0, 10),
      },
      actor.usuarioId,
      {
        esBorrador: false,
        numeroOficial: `OP-${depOrigen.codigo}-DRV`,
        confirmacionOperativaAutenticada: true,
      },
    );

    const s3Key = `docucore/confirmados/${documentoProveidoId}/v1_${pdf.sha256.slice(0, 12)}.pdf`;
    const subido = await almacen.subir(s3Key, pdf.bytes, 'application/pdf');
    await client.query(
      `UPDATE sigd_doc.documento_institucional
          SET s3_bucket = $2, s3_key = $3, sha256_pdf = $4
        WHERE documento_id = $1::uuid`,
      [documentoProveidoId, subido.bucket, subido.s3Key, pdf.sha256],
    );

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'CONFIRMACION_AUTENTICADA_OPERATIVA', 'BORRADOR', 'APROBADO', $2, $3::uuid)`,
      [
        documentoProveidoId,
        JSON.stringify({
          version: 1,
          sha256Pdf: pdf.sha256,
          s3Bucket: subido.bucket,
          s3Key: subido.s3Key,
          confirmacionAutenticada: true,
          esFirmaDigital: false,
          emisionOficial: false,
          subtipo: 'PROVEIDO_DERIVACION',
          documentoOrigenId: cd.documento_id,
        }),
        actor.usuarioId,
      ],
    );

    const payloadSha = createHash('sha256')
      .update(
        JSON.stringify({
          documentoProveidoId,
          entregaOrigenId: entregaId,
          areaDestinoId: depDestino.areaId,
          usuarioDestinoId: input.usuarioDestinoId ?? null,
          motivo: input.motivo,
        }),
      )
      .digest('hex');

    const insComDeriv = await client.query<{ comunicacion_id: string }>(
      `INSERT INTO sigd_doc.comunicacion_institucional (
         institucion_id, documento_id, version_documento, sha256_documento,
         anexos_snapshot_sha256, area_emisora_id, area_emisora_codigo, area_emisora_nombre_snapshot,
         enviado_por_usuario_id, enviado_por_nombre_snapshot, enviado_por_cargo_snapshot,
         nivel_actuacion, tipo_respaldo_emision, expediente_id, cut_referencia,
         asunto_snapshot, estado_comunicacion, es_demostracion_academica, emision_oficial,
         idempotency_key, idempotency_payload_sha256, observacion_envio
       )
       VALUES (
         $1::uuid, $2::uuid, 1, $3,
         NULL, $4::uuid, $5, $6,
         $7::uuid, $8, $9,
         'OPERATIVO', 'CONFIRMACION_AUTENTICADA', $10::uuid, $11,
         $12, 'ENVIADA', TRUE, FALSE,
         $13, $14, $15
       )
       RETURNING comunicacion_id::text`,
      [
        cd.institucion_id,
        documentoProveidoId,
        pdf.sha256,
        depOrigen.areaId,
        depOrigen.codigo,
        depOrigen.nombre,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        cd.expediente_id,
        cd.cut_referencia,
        asuntoProv,
        `deriv-${input.idempotencyKey}`,
        payloadSha,
        input.motivo,
      ],
    );
    const comunicacionDerivadaId = insComDeriv.rows[0].comunicacion_id;

    const requiereResp = ['PARA_RESPUESTA', 'PARA_APROBACION'].includes(input.finalidad);
    const insEntDeriv = await client.query<{ entrega_id: string }>(
      `INSERT INTO sigd_doc.comunicacion_destinatario (
         comunicacion_id, area_destino_id, area_destino_codigo, area_destino_nombre_snapshot,
         usuario_destino_id, usuario_destino_nombre_snapshot, usuario_destino_cargo_snapshot,
         es_envio_nominado, rol_destinatario, finalidad,
         requiere_respuesta_documental, requiere_conformidad_remitente,
         estado_destinatario, resultado_atencion, fecha_limite
       )
       VALUES (
         $1::uuid, $2::uuid, $3, $4,
         $5::uuid, $6, $7,
         $8, 'PRINCIPAL', $9,
         $10, FALSE,
         'ENTREGADO', 'PENDIENTE', $11::timestamptz
       )
       RETURNING entrega_id::text`,
      [
        comunicacionDerivadaId,
        depDestino.areaId,
        depDestino.codigo,
        depDestino.nombre,
        input.usuarioDestinoId ?? null,
        usuarioDestNombre,
        usuarioDestCargo,
        Boolean(input.usuarioDestinoId),
        input.finalidad,
        requiereResp,
        input.fechaLimite ?? null,
      ],
    );
    const entregaDerivadaId = insEntDeriv.rows[0].entrega_id;

    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES ($1::uuid, $2::uuid, 'ENVIO_REGISTRADO', NULL, 'ENTREGADO', $3::uuid, $4::uuid, $5, $6, $7::uuid, $8, $9::jsonb)`,
      [
        comunicacionDerivadaId,
        entregaDerivadaId,
        documentoProveidoId,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        depOrigen.areaId,
        `Derivación institucional recibida desde ${depOrigen.nombre}. Motivo: ${input.motivo}`,
        JSON.stringify({
          derivacionDeComunicacionId: cd.comunicacion_id,
          derivacionDeDocumentoId: cd.documento_id,
          areaOrigenCodigo: depOrigen.codigo,
          areaOrigenNombre: depOrigen.nombre,
        }),
      ],
    );

    const insRel = await client.query<{ relacion_id: string }>(
      `INSERT INTO sigd_doc.documento_relacion (
         institucion_id, documento_origen_id, documento_destino_id,
         comunicacion_origen_id, entrega_origen_id, tipo_relacion,
         es_continuidad_formal, observacion, creado_por
       )
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'DERIVACION_SUSTENTADA', TRUE, $6, $7::uuid)
       RETURNING relacion_id::text`,
      [
        cd.institucion_id,
        cd.documento_id,
        documentoProveidoId,
        cd.comunicacion_id,
        entregaId,
        input.motivo,
        actor.usuarioId,
      ],
    );

    let estadoOrigenActual = cd.estado_destinatario;
    if (estadoOrigenActual === 'RECEPCION_CONFIRMADA') {
      validarTransicionEstadoDestinatario({
        estadoActual: 'RECEPCION_CONFIRMADA',
        estadoDestino: 'EN_ATENCION',
        rolDestinatario: cd.rol_destinatario,
        finalidad: cd.finalidad,
        requiereRespuestaDocumental: Boolean(cd.requiere_respuesta_documental),
        requiereConformidadRemitente: Boolean(cd.requiere_conformidad_remitente),
      });
      await client.query(
        `UPDATE sigd_doc.comunicacion_destinatario
            SET estado_destinatario = 'EN_ATENCION',
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = NOW()
          WHERE entrega_id = $1::uuid`,
        [entregaId],
      );
      estadoOrigenActual = 'EN_ATENCION';
    }

    await client.query(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       )
       VALUES ($1::uuid, $2::uuid, 'ATENCION_PARCIAL_REGISTRADA', $3, $4, $5::uuid, $6::uuid, $7, $8, $9::uuid, $10, $11::jsonb)`,
      [
        cd.comunicacion_id,
        entregaId,
        cd.estado_destinatario,
        estadoOrigenActual,
        documentoProveidoId,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        depOrigen.areaId,
        `Derivado formalmente a ${depDestino.nombre} (${depDestino.codigo})${usuarioDestNombre ? ` — ${usuarioDestNombre}` : ''}. Motivo: ${input.motivo}`,
        JSON.stringify({
          subtipoActuacion: 'DERIVACION_SUSTENTADA',
          relacionId: insRel.rows[0].relacion_id,
          documentoProveidoId,
          comunicacionDerivadaId,
          entregaDerivadaId,
          areaOrigenNombre: depOrigen.nombre,
          areaDestinoCodigo: depDestino.codigo,
          areaDestinoNombre: depDestino.nombre,
          usuarioDestinoNombre: usuarioDestNombre,
          motivo: input.motivo,
        }),
      ],
    );

    const estadoComunicacionOrigen = await recalcularYActualizarEstadoComunicacionTx(
      client,
      cd.comunicacion_id,
      cd.estado_comunicacion,
    );

    await client.query('COMMIT');
    return {
      entregaOrigenId: cd.entrega_id,
      comunicacionOrigenId: cd.comunicacion_id,
      documentoProveidoId,
      comunicacionDerivadaId,
      entregaDerivadaId,
      relacionId: insRel.rows[0].relacion_id,
      areaDestinoCodigo: depDestino.codigo,
      areaDestinoNombre: depDestino.nombre,
      estadoEntregaOrigen: estadoOrigenActual,
      estadoComunicacionOrigen,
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
 * Construye la red de relaciones documentales (originales, respuestas, solicitudes de info
 * complementaria, subsanaciones y derivaciones) y actuaciones relacionadas evaluando la
 * autorización específica de descarga por cada documento individual.
 */
export async function consultarRelacionesComunicacionSeguras(
  db: Conexion,
  documentoId: string,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  relacionesDocumentales: DocumentoRelacionadoDTO[];
}> {
  const { actor } = actorResuelto;
  const relRes = await db.query<{
    relacion_id: string;
    documento_origen_id: string;
    documento_destino_id: string;
    comunicacion_origen_id: string | null;
    entrega_origen_id: string | null;
    tipo_relacion: TipoRelacionDocumental;
    es_continuidad_formal: boolean;
    observacion: string | null;
    creado_en: Date;
    direccion: 'ANTECEDENTE' | 'CONTINUIDAD';
    rel_doc_id: string;
    rel_tipo_codigo: string;
    rel_numero_oficial: string | null;
    rel_asunto: string;
    rel_estado: string;
    rel_area_emisora_codigo: string;
    rel_area_emisora_id: string | null;
    rel_emisor_nombre: string;
    rel_emisor_cargo: string | null;
    rel_creado_por: string;
    rel_fecha_documento: Date | string;
    rel_com_id: string | null;
    rel_estado_com: EstadoComunicacion | null;
    rel_tipo_respaldo: string | null;
  }>(
    `SELECT r.relacion_id::text,
            r.documento_origen_id::text,
            r.documento_destino_id::text,
            r.comunicacion_origen_id::text,
            r.entrega_origen_id::text,
            r.tipo_relacion,
            r.es_continuidad_formal,
            r.observacion,
            r.creado_en,
            CASE WHEN r.documento_destino_id = $1::uuid THEN 'ANTECEDENTE' ELSE 'CONTINUIDAD' END AS direccion,
            d.documento_id::text AS rel_doc_id,
            d.tipo_codigo AS rel_tipo_codigo,
            d.numero_oficial AS rel_numero_oficial,
            d.asunto AS rel_asunto,
            d.estado AS rel_estado,
            d.area_emisora_codigo AS rel_area_emisora_codigo,
            a.area_id::text AS rel_area_emisora_id,
            d.emisor_nombre AS rel_emisor_nombre,
            d.emisor_cargo AS rel_emisor_cargo,
            d.creado_por::text AS rel_creado_por,
            d.fecha_documento AS rel_fecha_documento,
            ci.comunicacion_id::text AS rel_com_id,
            ci.estado_comunicacion AS rel_estado_com,
            ci.tipo_respaldo_emision AS rel_tipo_respaldo
       FROM sigd_doc.documento_relacion r
       JOIN sigd_doc.documento_institucional d
         ON d.documento_id = CASE WHEN r.documento_destino_id = $1::uuid THEN r.documento_origen_id ELSE r.documento_destino_id END
       LEFT JOIN sigd_org.area a ON UPPER(a.codigo) = UPPER(d.area_emisora_codigo) AND a.vigente = TRUE
       LEFT JOIN LATERAL (
         SELECT c2.comunicacion_id, c2.estado_comunicacion, c2.tipo_respaldo_emision
           FROM sigd_doc.comunicacion_institucional c2
          WHERE c2.documento_id = d.documento_id
          ORDER BY c2.enviado_en DESC
          LIMIT 1
       ) ci ON TRUE
      WHERE r.documento_origen_id = $1::uuid
         OR r.documento_destino_id = $1::uuid
      ORDER BY r.creado_en ASC`,
    [documentoId],
  ).catch(() => ({ rows: [] }));

  if (relRes.rows.length === 0) {
    return { relacionesDocumentales: [] };
  }

  const relDocIds = Array.from(new Set(relRes.rows.map((r) => r.rel_doc_id)));
  const entregasRelRes = await db.query<{
    documento_id: string;
    area_destino_id: string;
    usuario_destino_id: string | null;
    es_envio_nominado: boolean;
    rol_destinatario: RolDestinatario;
    estado_destinatario: EstadoDestinatario;
  }>(
    `SELECT ci.documento_id::text, cd.area_destino_id::text, cd.usuario_destino_id::text,
            cd.es_envio_nominado, cd.rol_destinatario, cd.estado_destinatario
       FROM sigd_doc.comunicacion_destinatario cd
       JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
      WHERE ci.documento_id = ANY($1::uuid[])
        AND (($2::uuid IS NOT NULL AND cd.area_destino_id = $2::uuid) OR cd.usuario_destino_id = $3::uuid)`,
    [relDocIds, actor.areaActivaId, actor.usuarioId],
  ).catch(() => ({ rows: [] }));

  const entregaPorDoc = new Map<
    string,
    {
      areaDestinoId: string;
      usuarioDestinoId: string | null;
      esEnvioNominado: boolean;
      rolDestinatario: RolDestinatario;
      estadoDestinatario: EstadoDestinatario;
    }
  >();
  for (const row of entregasRelRes.rows) {
    if (!entregaPorDoc.has(row.documento_id) || row.usuario_destino_id === actor.usuarioId) {
      entregaPorDoc.set(row.documento_id, {
        areaDestinoId: row.area_destino_id,
        usuarioDestinoId: row.usuario_destino_id,
        esEnvioNominado: Boolean(row.es_envio_nominado),
        rolDestinatario: row.rol_destinatario,
        estadoDestinatario: row.estado_destinatario,
      });
    }
  }

  const relacionesDocumentales: DocumentoRelacionadoDTO[] = relRes.rows.map((r) => {
    const plantilla = obtenerPlantillaDocumental(r.rel_tipo_codigo);
    const entregaRel = entregaPorDoc.get(r.rel_doc_id) ?? null;
    const authDescarga = evaluarAutorizacionComunicacion(actor, 'DESCARGAR_DOCUMENTO', {
      tipoCodigo: r.rel_tipo_codigo,
      areaEmisoraId: r.rel_area_emisora_id ?? '00000000-0000-0000-0000-000000000000',
      creadoPorUsuarioId: r.rel_creado_por,
      entregaDestino: entregaRel,
      esDocumentoSinteticoDemo: esTipoRespaldoDemoOAutenticado(r.rel_tipo_respaldo),
    });

    const fechaDoc =
      r.rel_fecha_documento instanceof Date
        ? r.rel_fecha_documento.toISOString().slice(0, 10)
        : String(r.rel_fecha_documento).slice(0, 10);

    return {
      relacionId: r.relacion_id,
      documentoOrigenId: r.documento_origen_id,
      documentoDestinoId: r.documento_destino_id,
      comunicacionOrigenId: r.comunicacion_origen_id,
      entregaOrigenId: r.entrega_origen_id,
      tipoRelacion: r.tipo_relacion,
      tipoRelacionEtiqueta: ETIQUETAS_TIPO_RELACION[r.tipo_relacion] ?? r.tipo_relacion,
      esContinuidadFormal: Boolean(r.es_continuidad_formal),
      observacion: r.observacion,
      direccion: r.direccion,
      documentoRelacionado: {
        documentoId: r.rel_doc_id,
        tipoCodigo: r.rel_tipo_codigo,
        tipoNombre: plantilla?.nombre ?? r.rel_tipo_codigo,
        numeroOficial: r.rel_numero_oficial,
        asunto: r.rel_asunto,
        estado: r.rel_estado,
        areaEmisoraCodigo: r.rel_area_emisora_codigo,
        emisorNombre: r.rel_emisor_nombre,
        emisorCargo: r.rel_emisor_cargo,
        fechaDocumento: fechaDoc,
        comunicacionId: r.rel_com_id,
        estadoComunicacion: r.rel_estado_com,
        estadoComunicacionEtiqueta: r.rel_estado_com
          ? ETIQUETAS_NATURALES_ESTADO_COMUNICACION[r.rel_estado_com]
          : null,
        puedeDescargarPdf: authDescarga.autorizado,
      },
      creadoEn: r.creado_en.toISOString(),
    };
  });

  return { relacionesDocumentales };
}
