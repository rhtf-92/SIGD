import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ForbiddenError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import {
  ETIQUETAS_NATURALES_ESTADO_COMUNICACION,
  ETIQUETAS_NATURALES_ESTADO_DESTINATARIO,
  ETIQUETAS_NATURALES_FINALIDAD,
  type EstadoComunicacion,
  type EstadoDestinatario,
  type FinalidadComunicacion,
  type RolDestinatario,
  type TipoRelacionDocumental,
  type TipoRespaldoEmision,
} from './comunicacion.types.js';

const ETIQUETAS_RELACION_DOC: Readonly<Record<string, string>> = {
  RESPUESTA: 'En respuesta a',
  SOLICITUD_INFO_COMPLEMENTARIA: 'Solicitud de información complementaria',
  SUBSANACION: 'Subsanación de',
  DERIVACION_SUSTENTADA: 'Derivación sustentada de',
  CUMPLIMIENTO: 'Cumplimiento de',
  REFERENCIA: 'En referencia a',
  SUSTITUCION: 'Sustituye a',
};
import {
  esAutoridadCompetenteEnDependencia,
  evaluarAutorizacionComunicacion,
} from './autorizacionComunicacion.service.js';
import type { ActorResueltoEnriquecido } from './comunicacionEnvio.service.js';
import { obtenerPlantillaDocumental } from './plantillasCatalogo.js';
import { obtenerResultadoFinalProcedimiento, type DefinicionResultadoFinalTupa } from '../tramicore/resultadosFinalesTupa.js';

type Conexion = Pool | PoolClient;

export interface RelacionExpedienteDocDTO {
  relacionId: string;
  tipoRelacion: TipoRelacionDocumental;
  tipoRelacionEtiqueta: string;
  direccion: 'PADRE' | 'RESPUESTA';
  documentoRelacionadoId: string;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  asunto: string;
  areaEmisoraCodigo: string;
  comunicacionId: string | null;
  observacion: string | null;
}

export interface DestinatarioExpedienteDocDTO {
  entregaId: string;
  areaDestinoId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  usuarioDestinoId: string | null;
  usuarioDestinoNombre: string | null;
  rolDestinatario: RolDestinatario;
  finalidad: FinalidadComunicacion;
  finalidadEtiqueta: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  recibidoEn: string | null;
  recibidoPorNombre: string | null;
}

export interface DocumentoExpedienteTrazabilidadDTO {
  documentoId: string;
  comunicacionId: string | null;
  tipoCodigo: string;
  tipoNombre: string;
  numeroOficial: string | null;
  cutReferencia: string | null;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  emisorNombre: string;
  emisorCargo: string | null;
  asunto: string;
  referencia: string | null;
  fechaDocumento: string;
  creadoEn: string;
  enviadoEn: string | null;
  estadoDocumento: string;
  estadoComunicacion: EstadoComunicacion | null;
  estadoComunicacionEtiqueta: string | null;
  version: number;
  sha256: string | null;
  folioInicio: number | null;
  folioFin: number | null;
  cantidadAdjuntos: number;
  tipoRespaldoEmision: TipoRespaldoEmision | null;
  firmadoDigitalmente: boolean;
  esBorrador: boolean;
  destinatarios: DestinatarioExpedienteDocDTO[];
  relaciones: RelacionExpedienteDocDTO[];
  accionesPermitidas: {
    descargarPdf: boolean;
    editarBorrador: boolean;
    confirmarRecepcion: boolean;
    responderDocumento: boolean;
    entregaPropiaId: string | null;
    entregaPropiaVersionConcurrencia: number | null;
  };
}

export interface EventoLineaTiempoDocumentalDTO {
  id: string;
  fecha: string;
  origen: 'DOCUMENTO' | 'COMUNICACION';
  tipoEvento: string;
  etiqueta: string;
  detalle: string;
  actorNombre: string;
  actorCargo: string | null;
  areaCodigo: string | null;
  documentoId: string | null;
  numeroOficial: string | null;
  tipoDocumentoNombre: string | null;
  puedeDescargarPdf: boolean;
}

export interface TrazabilidadDocumentalExpedienteDTO {
  expediente: {
    expedienteId: string;
    cut: string;
    asunto: string | null;
    estadoActual: string;
    areaActualId: string | null;
    areaActualCodigo: string | null;
    areaActualNombre: string | null;
    tipoTramiteCodigo?: string | null;
  };
  resultadoFinalTupa?: DefinicionResultadoFinalTupa | null;
  resumen: {
    totalDocumentos: number;
    emitidosOEnviados: number;
    borradoresPropios: number;
    pendientesRecepcionArea: number;
    pendientesRespuestaArea: number;
  };
  documentos: DocumentoExpedienteTrazabilidadDTO[];
  lineaTiempo: EventoLineaTiempoDocumentalDTO[];
}

/**
 * Incorpora de manera idempotente el PDF emitido/confirmado de una comunicación institucional
 * vinculada a un expediente dentro de sigd_doc.documento_adjunto y sigd_tra.expediente_documento_folio,
 * asignando foliación continua sin duplicar registros ni alterar documentos previos.
 * Usa SAVEPOINT para garantizar que si las tablas de foliación no existen en un entorno reducido de test,
 * no aborte la transacción principal de envío de comunicación.
 */
export async function incorporarDocumentoComunicacionAlExpediente(
  client: PoolClient,
  params: {
    expedienteId: string;
    documentoId: string;
    tipoCodigo: string;
    numeroOficial: string | null;
    asunto: string;
    s3Bucket: string | null;
    s3Key: string | null;
    sha256: string;
    usuarioId: string;
    tamanoBytes?: number;
    paginas?: number;
  },
): Promise<{ incorporado: boolean; documentoAdjuntoId?: string; folioInicio?: number; folioFin?: number }> {
  if (!params.s3Key || !params.s3Bucket) {
    return { incorporado: false };
  }

  await client.query('SAVEPOINT sp_doc_com_expediente');
  try {
    // 1. Verificar existencia del expediente en sigd_doc.expediente (FK de documento_adjunto)
    const expRes = await client.query<{ existe: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM sigd_doc.expediente WHERE expediente_id = $1::uuid) AS existe`,
      [params.expedienteId],
    );
    if (!expRes.rows[0]?.existe) {
      await client.query('RELEASE SAVEPOINT sp_doc_com_expediente');
      return { incorporado: false };
    }

    // 2. Idempotencia: no duplicar si ya fue incorporado el mismo s3_key o sha256 en este expediente
    const dupAdj = await client.query<{ documento_adjunto_id: string }>(
      `SELECT documento_adjunto_id::text
         FROM sigd_doc.documento_adjunto
        WHERE expediente_id = $1::uuid
          AND (s3_key = $2 OR sha256 = $3)
        LIMIT 1`,
      [params.expedienteId, params.s3Key, params.sha256],
    );
    if (dupAdj.rows.length > 0) {
      await client.query('RELEASE SAVEPOINT sp_doc_com_expediente');
      return { incorporado: false, documentoAdjuntoId: dupAdj.rows[0].documento_adjunto_id };
    }

    // 3. Resolver tipo_documental_id del catálogo sigd_doc.tipo_documento (fallback seguro a INFORME o ANEXO)
    const tipoRes = await client.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text
         FROM sigd_doc.tipo_documento
        WHERE UPPER(codigo) IN ($1, 'INFORME', 'MEMORANDUM', 'ANEXO')
          AND vigente = TRUE
        ORDER BY (UPPER(codigo) = $1) DESC
        LIMIT 1`,
      [params.tipoCodigo.toUpperCase()],
    );
    const tipoDocId = tipoRes.rows[0]?.tipo_documental_id;
    if (!tipoDocId) {
      await client.query('RELEASE SAVEPOINT sp_doc_com_expediente');
      return { incorporado: false };
    }

    const baseNombre = (params.numeroOficial || `${params.tipoCodigo}_${params.documentoId.slice(0, 8)}`)
      .replace(/[^A-Za-z0-9._-]+/g, '_');
    const nombreArchivo = `${baseNombre}.pdf`;

    const insAdj = await client.query<{ documento_adjunto_id: string }>(
      `INSERT INTO sigd_doc.documento_adjunto (
         expediente_id, tipo_documental_id, s3_bucket, s3_key,
         nombre_archivo, mime_type, tamano_bytes, sha256, subido_por
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4,
         $5, 'application/pdf', $6, $7, $8::uuid
       ) RETURNING documento_adjunto_id::text`,
      [
        params.expedienteId,
        tipoDocId,
        params.s3Bucket,
        params.s3Key,
        nombreArchivo,
        Math.max(1, params.tamanoBytes ?? 1024),
        params.sha256,
        params.usuarioId,
      ],
    );
    const documentoAdjuntoId = insAdj.rows[0].documento_adjunto_id;

    // 4. Asignar foliación continua AGN en sigd_tra.expediente_documento_folio
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`foliacion_exp_${params.expedienteId}`]);
    const folRes = await client.query<{ folio_inicio: number }>(
      `SELECT COALESCE(MAX(folio_fin), 0) + 1 AS folio_inicio
         FROM sigd_tra.expediente_documento_folio
        WHERE expediente_id = $1::uuid`,
      [params.expedienteId],
    );
    const folioInicio = Number(folRes.rows[0]?.folio_inicio ?? 1);
    const paginas = Math.max(1, params.paginas ?? 1);
    const folioFin = folioInicio + paginas - 1;

    await client.query(
      `INSERT INTO sigd_tra.expediente_documento_folio (
         expediente_id, id_documento, folio_inicio, folio_fin, asignado_por
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid)`,
      [params.expedienteId, documentoAdjuntoId, folioInicio, folioFin, params.usuarioId],
    );

    await client.query('RELEASE SAVEPOINT sp_doc_com_expediente');
    return { incorporado: true, documentoAdjuntoId, folioInicio, folioFin };
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT sp_doc_com_expediente');
    await client.query('RELEASE SAVEPOINT sp_doc_com_expediente');
    return { incorporado: false };
  }
}

/**
 * Consulta segura y cronológica de todos los documentos institucionales, comunicaciones entre áreas,
 * relaciones padre-hijo y eventos de trazabilidad documental asociados a un expediente.
 * Respeta permisos del actor:
 * - Solo personal institucional con acceso al expediente (área actual, remitente/destinatario de comunicaciones
 *   del expediente, o permiso global de lectura) puede consultar esta vista.
 * - Nunca expone borradores ajenos de otras áreas o usuarios.
 */
export async function obtenerTrazabilidadDocumentalExpediente(
  db: Conexion,
  expedienteId: string,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<TrazabilidadDocumentalExpedienteDTO> {
  if (!z.string().uuid().safeParse(expedienteId).success) {
    throw new ValidationError({
      invalidParams: [{ name: 'expedienteId', reason: 'Identificador UUID de expediente no válido.' }],
    });
  }

  const { actor } = actorResuelto;
  if (actor.contextoEsPersonal || actor.contextoRevocado || actor.requiereSeleccionContexto) {
    throw new ForbiddenError({
      detail: 'Debe operar bajo un contexto institucional vigente para consultar la trazabilidad documental del expediente.',
    });
  }

  // 1. Obtener cabecera del expediente
  const expRes = await db.query<{
    expediente_id: string;
    cut: string;
    asunto: string | null;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    area_actual_nombre: string | null;
    tipo_tramite_codigo: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente AS cut,
            e.asunto,
            COALESCE(ultimo.estado_nuevo, e.estado) AS estado_actual,
            COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text) AS area_actual_id,
            a.codigo AS area_actual_codigo,
            a.nombre AS area_actual_nombre,
            tt.codigo AS tipo_tramite_codigo
       FROM sigd_doc.expediente e
       LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = e.tipo_tramite_id
       LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id::text = e.expediente_id::text
       LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(ultimo.area_actual_id::text, e.area_actual_id::text)
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );

  if (expRes.rows.length !== 1) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }
  const exp = expRes.rows[0];

  // 2. Validar competencia / acceso autorizado del actor sobre el expediente
  const tieneLecturaGlobal =
    actor.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'SECRETARIA_GENERAL', 'JEFE_TRAMITE', 'ADMINISTRADOR'].includes(r)) ||
    actor.permisos.some((p) => p.codigo === 'EXPEDIENTE_LEER' && p.ambito === 'GLOBAL' && p.areaId === null);

  const esAreaActual = Boolean(actor.areaActivaId && exp.area_actual_id && actor.areaActivaId === exp.area_actual_id);
  const tienePermisoAreaActual = Boolean(
    exp.area_actual_id &&
      actor.permisos.some((p) => p.codigo === 'EXPEDIENTE_LEER' && p.areaId === exp.area_actual_id),
  );

  if (!tieneLecturaGlobal && !esAreaActual && !tienePermisoAreaActual) {
    const partRes = await db.query<{ participa: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1
             FROM sigd_doc.comunicacion_institucional ci
             LEFT JOIN sigd_doc.comunicacion_destinatario cd ON cd.comunicacion_id = ci.comunicacion_id
            WHERE (ci.expediente_id = $1::uuid OR UPPER(COALESCE(ci.cut_referencia, '')) = UPPER($2))
              AND (
                ci.enviado_por_usuario_id = $3::uuid
                OR ($4::uuid IS NOT NULL AND ci.area_emisora_id = $4::uuid)
                OR cd.usuario_destino_id = $3::uuid
                OR ($4::uuid IS NOT NULL AND cd.area_destino_id = $4::uuid)
              )
         )
         OR EXISTS (
           SELECT 1
             FROM sigd_rut.movimiento_tramite mt
            WHERE mt.expediente_id = $1::uuid
              AND mt.evento = 'DERIVACION'
              AND (
                $4::uuid IS NOT NULL
                AND (
                  mt.datos->>'areaOrigenId' = $4::text
                  OR mt.datos->>'areaDestinoId' = $4::text
                  OR mt.datos->>'areaId' = $4::text
                )
              )
         )
         OR EXISTS (
           SELECT 1
             FROM sigd_tra.disponibilidad_tramite dt
            WHERE dt.expediente_id = $1::uuid
              AND $4::uuid IS NOT NULL
              AND dt.area_responsable_id = $4::uuid
         )
         OR (
           $4::uuid = (SELECT area_id FROM sigd_org.area WHERE codigo = 'CI' AND vigente = TRUE LIMIT 1)
           AND EXISTS (
             SELECT 1
               FROM sigd_doc.expediente de_ci
               JOIN sigd_doc.tipo_tramite_tupa tt_ci ON tt_ci.tipo_tramite_id = de_ci.tipo_tramite_id
              WHERE de_ci.expediente_id = $1::uuid
                AND tt_ci.codigo IN ('SUZ26-006', 'SUZ26-007', 'SUZ26-008', 'SUZ26-009')
           )
         )
       ) AS participa`,
      [expedienteId, exp.cut, actor.usuarioId, actor.areaActivaId],
    );
    if (!partRes.rows[0]?.participa) {
      throw new ForbiddenError({
        detail: 'No cuenta con autorización para consultar la trazabilidad documental interna de este expediente.',
      });
    }
  }

  const esAutoridad = esAutoridadCompetenteEnDependencia(actor);

  // 3. Consultar documentos institucionales y comunicaciones vinculados al expediente (o a su CUT)
  const docsRes = await db.query<{
    documento_id: string;
    comunicacion_id: string | null;
    tipo_codigo: string;
    numero_oficial: string | null;
    cut_referencia: string | null;
    area_emisora_id: string | null;
    area_emisora_codigo: string;
    area_emisora_nombre: string | null;
    creado_por: string;
    emisor_nombre: string;
    emisor_cargo: string | null;
    asunto: string;
    referencia: string | null;
    fecha_documento: Date | string;
    creado_en: Date;
    enviado_en: Date | null;
    estado_documento: string;
    estado_comunicacion: EstadoComunicacion | null;
    version: number;
    sha256_pdf: string | null;
    sha256_com: string | null;
    s3_key: string | null;
    tipo_respaldo_emision: TipoRespaldoEmision | null;
    folio_inicio: number | null;
    folio_fin: number | null;
    cantidad_adjuntos: string;
  }>(
    `SELECT d.documento_id::text,
            ci.comunicacion_id::text,
            d.tipo_codigo,
            d.numero_oficial,
            COALESCE(ci.cut_referencia, d.cut_referencia) AS cut_referencia,
            COALESCE(ci.area_emisora_id, a_em.area_id)::text AS area_emisora_id,
            COALESCE(ci.area_emisora_codigo, d.area_emisora_codigo) AS area_emisora_codigo,
            COALESCE(ci.area_emisora_nombre_snapshot, a_em.nombre, d.area_emisora_codigo) AS area_emisora_nombre,
            d.creado_por::text,
            COALESCE(ci.enviado_por_nombre_snapshot, d.emisor_nombre) AS emisor_nombre,
            COALESCE(ci.enviado_por_cargo_snapshot, d.emisor_cargo) AS emisor_cargo,
            COALESCE(ci.asunto_snapshot, d.asunto) AS asunto,
            d.referencia,
            d.fecha_documento,
            d.creado_en,
            ci.enviado_en,
            d.estado AS estado_documento,
            ci.estado_comunicacion,
            COALESCE(ci.version_documento, d.version) AS version,
            d.sha256_pdf,
            ci.sha256_documento AS sha256_com,
            d.s3_key,
            ci.tipo_respaldo_emision,
            fol.folio_inicio,
            fol.folio_fin,
            (SELECT COUNT(*)::text
               FROM sigd_doc.documento_institucional_adjunto adj
              WHERE adj.documento_id = d.documento_id
                AND adj.version_documento = COALESCE(ci.version_documento, d.version)
                AND adj.eliminado_en IS NULL) AS cantidad_adjuntos
       FROM sigd_doc.documento_institucional d
       LEFT JOIN LATERAL (
         SELECT c.*
           FROM sigd_doc.comunicacion_institucional c
          WHERE c.documento_id = d.documento_id
            AND c.estado_comunicacion NOT IN ('SUSTITUIDA', 'DEJADA_SIN_EFECTO')
          ORDER BY c.enviado_en DESC
          LIMIT 1
       ) ci ON TRUE
       LEFT JOIN sigd_org.area a_em ON UPPER(a_em.codigo) = UPPER(d.area_emisora_codigo) AND a_em.vigente = TRUE
       LEFT JOIN LATERAL (
         SELECT f.folio_inicio, f.folio_fin
           FROM sigd_doc.documento_adjunto da
           JOIN sigd_tra.expediente_documento_folio f ON f.id_documento = da.documento_adjunto_id
          WHERE da.expediente_id = $1::uuid
            AND (
              (d.s3_key IS NOT NULL AND da.s3_key = d.s3_key)
              OR (COALESCE(ci.sha256_documento, d.sha256_pdf) IS NOT NULL AND da.sha256 = COALESCE(ci.sha256_documento, d.sha256_pdf))
            )
          ORDER BY f.folio_inicio ASC
          LIMIT 1
       ) fol ON TRUE
      WHERE (
        d.expediente_id = $1::uuid
        OR UPPER(COALESCE(d.cut_referencia, '')) = UPPER($2)
        OR ci.expediente_id = $1::uuid
        OR UPPER(COALESCE(ci.cut_referencia, '')) = UPPER($2)
      )
        AND d.estado NOT IN ('DESCARTADO', 'SUSTITUIDO')
        AND (
          ci.comunicacion_id IS NOT NULL
          OR d.estado NOT IN ('BORRADOR', 'OBSERVADO', 'CORREGIDO')
          OR d.creado_por = $3::uuid
          OR ($4::uuid IS NOT NULL AND a_em.area_id = $4::uuid)
        )
      ORDER BY COALESCE(ci.enviado_en, d.creado_en) ASC, d.creado_en ASC`,
    [expedienteId, exp.cut, actor.usuarioId, actor.areaActivaId],
  );

  const docIds = docsRes.rows.map((r) => r.documento_id);
  const comIds = docsRes.rows.map((r) => r.comunicacion_id).filter((x): x is string => Boolean(x));

  // 4. Cargar entregas de destinatarios por comunicación
  const entregasPorCom = new Map<string, Array<{
    entregaId: string;
    areaDestinoId: string;
    areaDestinoCodigo: string;
    areaDestinoNombre: string;
    usuarioDestinoId: string | null;
    usuarioDestinoNombre: string | null;
    esEnvioNominado: boolean;
    rolDestinatario: RolDestinatario;
    finalidad: FinalidadComunicacion;
    estadoDestinatario: EstadoDestinatario;
    recibidoEn: string | null;
    recibidoPorNombre: string | null;
    versionConcurrencia: number;
    requiereRespuesta: boolean;
  }>>();

  if (comIds.length > 0) {
    const entRes = await db.query<{
      comunicacion_id: string;
      entrega_id: string;
      area_destino_id: string;
      area_destino_codigo: string;
      area_destino_nombre_snapshot: string;
      usuario_destino_id: string | null;
      usuario_destino_nombre_snapshot: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      estado_destinatario: EstadoDestinatario;
      recibido_en: Date | null;
      recibido_por_nombre_snapshot: string | null;
      version_concurrencia: number;
      requiere_respuesta_documental: boolean;
    }>(
      `SELECT comunicacion_id::text, entrega_id::text, area_destino_id::text,
              area_destino_codigo, area_destino_nombre_snapshot,
              usuario_destino_id::text, usuario_destino_nombre_snapshot,
              es_envio_nominado, rol_destinatario, finalidad, estado_destinatario,
              recibido_en, recibido_por_nombre_snapshot, version_concurrencia,
              requiere_respuesta_documental
         FROM sigd_doc.comunicacion_destinatario
        WHERE comunicacion_id = ANY($1::uuid[])
        ORDER BY (rol_destinatario = 'PRINCIPAL') DESC, creado_en ASC`,
      [comIds],
    );
    for (const e of entRes.rows) {
      const lista = entregasPorCom.get(e.comunicacion_id) ?? [];
      lista.push({
        entregaId: e.entrega_id,
        areaDestinoId: e.area_destino_id,
        areaDestinoCodigo: e.area_destino_codigo,
        areaDestinoNombre: e.area_destino_nombre_snapshot,
        usuarioDestinoId: e.usuario_destino_id,
        usuarioDestinoNombre: e.usuario_destino_nombre_snapshot,
        esEnvioNominado: Boolean(e.es_envio_nominado),
        rolDestinatario: e.rol_destinatario,
        finalidad: e.finalidad,
        estadoDestinatario: e.estado_destinatario,
        recibidoEn: e.recibido_en ? e.recibido_en.toISOString() : null,
        recibidoPorNombre: e.recibido_por_nombre_snapshot,
        versionConcurrencia: Number(e.version_concurrencia),
        requiereRespuesta: Boolean(e.requiere_respuesta_documental),
      });
      entregasPorCom.set(e.comunicacion_id, lista);
    }
  }

  // 5. Cargar relaciones padre-hijo entre documentos (sigd_doc.documento_relacion)
  const relacionesPorDoc = new Map<string, RelacionExpedienteDocDTO[]>();
  if (docIds.length > 0) {
    const relRes = await db.query<{
      relacion_id: string;
      documento_origen_id: string;
      documento_relacionado_id: string;
      tipo_relacion: TipoRelacionDocumental;
      observacion: string | null;
      orig_tipo: string;
      orig_num: string | null;
      orig_asunto: string;
      orig_area: string;
      orig_com_id: string | null;
      rel_tipo: string;
      rel_num: string | null;
      rel_asunto: string;
      rel_area: string;
      rel_com_id: string | null;
    }>(
      `SELECT r.relacion_id::text,
              r.documento_origen_id::text,
              r.documento_destino_id::text AS documento_relacionado_id,
              r.tipo_relacion,
              r.observacion,
              d_orig.tipo_codigo AS orig_tipo,
              d_orig.numero_oficial AS orig_num,
              d_orig.asunto AS orig_asunto,
              d_orig.area_emisora_codigo AS orig_area,
              (SELECT c1.comunicacion_id::text FROM sigd_doc.comunicacion_institucional c1 WHERE c1.documento_id = d_orig.documento_id ORDER BY c1.enviado_en DESC LIMIT 1) AS orig_com_id,
              d_rel.tipo_codigo AS rel_tipo,
              d_rel.numero_oficial AS rel_num,
              d_rel.asunto AS rel_asunto,
              d_rel.area_emisora_codigo AS rel_area,
              (SELECT c2.comunicacion_id::text FROM sigd_doc.comunicacion_institucional c2 WHERE c2.documento_id = d_rel.documento_id ORDER BY c2.enviado_en DESC LIMIT 1) AS rel_com_id
         FROM sigd_doc.documento_relacion r
         JOIN sigd_doc.documento_institucional d_orig ON d_orig.documento_id = r.documento_origen_id
         JOIN sigd_doc.documento_institucional d_rel ON d_rel.documento_id = r.documento_destino_id
        WHERE r.documento_origen_id = ANY($1::uuid[])
           OR r.documento_destino_id = ANY($1::uuid[])
        ORDER BY r.creado_en ASC`,
      [docIds],
    );

    const docIdSet = new Set(docIds);
    for (const r of relRes.rows) {
      // documento_relacionado_id responde/continúa a documento_origen_id
      if (docIdSet.has(r.documento_relacionado_id)) {
        const list = relacionesPorDoc.get(r.documento_relacionado_id) ?? [];
        list.push({
          relacionId: r.relacion_id,
          tipoRelacion: r.tipo_relacion,
          tipoRelacionEtiqueta: ETIQUETAS_RELACION_DOC[r.tipo_relacion] ?? r.tipo_relacion,
          direccion: 'PADRE',
          documentoRelacionadoId: r.documento_origen_id,
          tipoCodigo: r.orig_tipo,
          tipoNombre: obtenerPlantillaDocumental(r.orig_tipo)?.nombre ?? r.orig_tipo,
          numeroOficial: r.orig_num,
          asunto: r.orig_asunto,
          areaEmisoraCodigo: r.orig_area,
          comunicacionId: r.orig_com_id,
          observacion: r.observacion,
        });
        relacionesPorDoc.set(r.documento_relacionado_id, list);
      }
      if (docIdSet.has(r.documento_origen_id)) {
        const list = relacionesPorDoc.get(r.documento_origen_id) ?? [];
        list.push({
          relacionId: r.relacion_id,
          tipoRelacion: r.tipo_relacion,
          tipoRelacionEtiqueta: ETIQUETAS_RELACION_DOC[r.tipo_relacion] ?? r.tipo_relacion,
          direccion: 'RESPUESTA',
          documentoRelacionadoId: r.documento_relacionado_id,
          tipoCodigo: r.rel_tipo,
          tipoNombre: obtenerPlantillaDocumental(r.rel_tipo)?.nombre ?? r.rel_tipo,
          numeroOficial: r.rel_num,
          asunto: r.rel_asunto,
          areaEmisoraCodigo: r.rel_area,
          comunicacionId: r.rel_com_id,
          observacion: r.observacion,
        });
        relacionesPorDoc.set(r.documento_origen_id, list);
      }
    }
  }

  let emitidosOEnviados = 0;
  let borradoresPropios = 0;
  let pendientesRecepcionArea = 0;
  let pendientesRespuestaArea = 0;

  const docMetaMap = new Map<string, { numeroOficial: string | null; tipoNombre: string; puedeDescargarPdf: boolean }>();

  const documentos: DocumentoExpedienteTrazabilidadDTO[] = docsRes.rows.map((row) => {
    const plantilla = obtenerPlantillaDocumental(row.tipo_codigo);
    const tipoNombre = plantilla?.nombre ?? row.tipo_codigo;
    const entregas = row.comunicacion_id ? (entregasPorCom.get(row.comunicacion_id) ?? []) : [];
    const esBorrador = ['BORRADOR', 'OBSERVADO', 'CORREGIDO'].includes(row.estado_documento) && !row.comunicacion_id;
    if (esBorrador) borradoresPropios += 1;
    else emitidosOEnviados += 1;

    const entregaPropia =
      entregas.find(
        (e) =>
          (e.esEnvioNominado && e.usuarioDestinoId === actor.usuarioId) ||
          (actor.areaActivaId && e.areaDestinoId === actor.areaActivaId && (!e.esEnvioNominado || esAutoridad)),
      ) ?? null;

    if (entregaPropia) {
      if (entregaPropia.estadoDestinatario === 'ENTREGADO' || entregaPropia.estadoDestinatario === 'LEIDO') {
        pendientesRecepcionArea += 1;
      }
      if (
        entregaPropia.rolDestinatario === 'PRINCIPAL' &&
        (entregaPropia.requiereRespuesta || ['PARA_RESPUESTA', 'PARA_APROBACION'].includes(entregaPropia.finalidad)) &&
        ['ENTREGADO', 'LEIDO', 'RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL', 'PENDIENTE_INFO_COMPLEMENTARIA'].includes(
          entregaPropia.estadoDestinatario,
        )
      ) {
        pendientesRespuestaArea += 1;
      }
    }

    const objCtx = {
      tipoCodigo: row.tipo_codigo,
      areaEmisoraId: row.area_emisora_id ?? '',
      enviadoPorUsuarioId: row.creado_por,
      estadoComunicacion: row.estado_comunicacion ?? undefined,
      entregaDestino: entregaPropia
        ? {
            areaDestinoId: entregaPropia.areaDestinoId,
            usuarioDestinoId: entregaPropia.usuarioDestinoId,
            esEnvioNominado: entregaPropia.esEnvioNominado,
            rolDestinatario: entregaPropia.rolDestinatario,
            estadoDestinatario: entregaPropia.estadoDestinatario,
          }
        : undefined,
      esDocumentoSinteticoDemo:
        row.tipo_respaldo_emision === 'FIRMA_DIGITAL_DNIE_DEMO' ||
        row.tipo_respaldo_emision === 'CONFIRMACION_AUTENTICADA',
    };

    const tienePdf = Boolean(row.s3_key || row.sha256_com || row.sha256_pdf);
    const puedeDescargarPdf =
      tienePdf &&
      (tieneLecturaGlobal ||
        esAreaActual ||
        Boolean(entregaPropia) ||
        row.creado_por === actor.usuarioId ||
        (Boolean(actor.areaActivaId) && row.area_emisora_id === actor.areaActivaId));

    const puedeConfirmarRecepcion = Boolean(
      entregaPropia &&
        ['ENTREGADO', 'LEIDO'].includes(entregaPropia.estadoDestinatario) &&
        evaluarAutorizacionComunicacion(actor, 'CONFIRMAR_RECEPCION', objCtx).autorizado,
    );

    const puedeResponderDocumento = Boolean(
      row.comunicacion_id &&
        entregaPropia &&
        entregaPropia.rolDestinatario === 'PRINCIPAL' &&
        ['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL'].includes(entregaPropia.estadoDestinatario) &&
        evaluarAutorizacionComunicacion(actor, 'RESPONDER', objCtx).autorizado,
    );

    const puedeEditarBorrador = Boolean(
      esBorrador &&
        (row.creado_por === actor.usuarioId || (actor.areaActivaId && row.area_emisora_id === actor.areaActivaId)),
    );

    docMetaMap.set(row.documento_id, {
      numeroOficial: row.numero_oficial,
      tipoNombre,
      puedeDescargarPdf,
    });

    return {
      documentoId: row.documento_id,
      comunicacionId: row.comunicacion_id,
      tipoCodigo: row.tipo_codigo,
      tipoNombre,
      numeroOficial: row.numero_oficial,
      cutReferencia: row.cut_referencia ?? exp.cut,
      areaEmisoraCodigo: row.area_emisora_codigo,
      areaEmisoraNombre: row.area_emisora_nombre ?? row.area_emisora_codigo,
      emisorNombre: row.emisor_nombre,
      emisorCargo: row.emisor_cargo,
      asunto: row.asunto,
      referencia: row.referencia,
      fechaDocumento:
        row.fecha_documento instanceof Date
          ? row.fecha_documento.toISOString().slice(0, 10)
          : String(row.fecha_documento).slice(0, 10),
      creadoEn: row.creado_en.toISOString(),
      enviadoEn: row.enviado_en ? row.enviado_en.toISOString() : null,
      estadoDocumento: row.estado_documento,
      estadoComunicacion: row.estado_comunicacion,
      estadoComunicacionEtiqueta: row.estado_comunicacion
        ? ETIQUETAS_NATURALES_ESTADO_COMUNICACION[row.estado_comunicacion]
        : null,
      version: Number(row.version),
      sha256: row.sha256_com ?? row.sha256_pdf ?? null,
      folioInicio: row.folio_inicio !== null ? Number(row.folio_inicio) : null,
      folioFin: row.folio_fin !== null ? Number(row.folio_fin) : null,
      cantidadAdjuntos: Number(row.cantidad_adjuntos ?? 0),
      tipoRespaldoEmision: row.tipo_respaldo_emision,
      firmadoDigitalmente:
        row.tipo_respaldo_emision === 'FIRMA_DIGITAL_DNIE_OFICIAL' ||
        row.tipo_respaldo_emision === 'FIRMA_DIGITAL_DNIE_DEMO' ||
        row.estado_documento === 'EMITIDO_FIRMADO',
      esBorrador,
      destinatarios: entregas.map((e) => ({
        entregaId: e.entregaId,
        areaDestinoId: e.areaDestinoId,
        areaDestinoCodigo: e.areaDestinoCodigo,
        areaDestinoNombre: e.areaDestinoNombre,
        usuarioDestinoId: e.usuarioDestinoId,
        usuarioDestinoNombre: e.usuarioDestinoNombre,
        rolDestinatario: e.rolDestinatario,
        finalidad: e.finalidad,
        finalidadEtiqueta: ETIQUETAS_NATURALES_FINALIDAD[e.finalidad],
        estadoDestinatario: e.estadoDestinatario,
        estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[e.estadoDestinatario],
        recibidoEn: e.recibidoEn,
        recibidoPorNombre: e.recibidoPorNombre,
      })),
      relaciones: relacionesPorDoc.get(row.documento_id) ?? [],
      accionesPermitidas: {
        descargarPdf: puedeDescargarPdf,
        editarBorrador: puedeEditarBorrador,
        confirmarRecepcion: puedeConfirmarRecepcion,
        responderDocumento: puedeResponderDocumento,
        entregaPropiaId: entregaPropia?.entregaId ?? null,
        entregaPropiaVersionConcurrencia: entregaPropia?.versionConcurrencia ?? null,
      },
    };
  });

  // 6. Construir línea de tiempo cronológica consolidada (actuaciones de comunicaciones vinculadas)
  const lineaTiempo: EventoLineaTiempoDocumentalDTO[] = [];
  if (comIds.length > 0) {
    const actRes = await db.query<{
      actuacion_id: string;
      comunicacion_id: string;
      documento_id: string;
      tipo_actuacion: string;
      detalle: string;
      actor_nombre_snapshot: string;
      actor_cargo_snapshot: string;
      area_codigo: string | null;
      creado_en: Date;
    }>(
      `SELECT ca.actuacion_id::text,
              ca.comunicacion_id::text,
              COALESCE(ca.documento_sustento_id, ci.documento_id)::text AS documento_id,
              ca.tipo_actuacion,
              ca.detalle,
              ca.actor_nombre_snapshot,
              ca.actor_cargo_snapshot,
              a.codigo AS area_codigo,
              ca.creado_en
         FROM sigd_doc.comunicacion_actuacion ca
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = ca.comunicacion_id
         LEFT JOIN sigd_org.area a ON a.area_id = ca.actor_area_id
        WHERE ca.comunicacion_id = ANY($1::uuid[])
        ORDER BY ca.creado_en ASC`,
      [comIds],
    );

    const etiquetasAct: Record<string, string> = {
      ENVIO_REGISTRADO: 'Documento emitido y enviado',
      LECTURA_REGISTRADA: 'Lectura registrada',
      RECEPCION_CONFIRMADA: 'Recepción confirmada',
      ATENCION_INICIADA: 'Atención iniciada',
      SOLICITUD_INFO_COMPLEMENTARIA: 'Información complementaria solicitada',
      SUBSANACION_RECIBIDA: 'Subsanación recibida',
      ATENCION_PARCIAL_REGISTRADA: 'Atención parcial registrada',
      RESPUESTA_DOCUMENTAL_VINCULADA: 'Respuesta documental vinculada',
      CUMPLIMIENTO_REGISTRADO: 'Cumplimiento registrado',
      CONFORMIDAD_CONFIRMADA: 'Conformidad registrada',
      RESPUESTA_DESFAVORABLE_REGISTRADA: 'Respuesta desfavorable registrada',
      DEVOLUCION_ERROR_DESTINO: 'Devuelto por error de destino',
      CIERRE_CONOCIMIENTO: 'Cerrado por conocimiento',
      COMUNICACION_FINALIZADA: 'Comunicación finalizada',
      COMUNICACION_ARCHIVADA: 'Comunicación archivada',
    };

    for (const act of actRes.rows) {
      const meta = docMetaMap.get(act.documento_id);
      lineaTiempo.push({
        id: act.actuacion_id,
        fecha: act.creado_en.toISOString(),
        origen: 'COMUNICACION',
        tipoEvento: act.tipo_actuacion,
        etiqueta: etiquetasAct[act.tipo_actuacion] ?? act.tipo_actuacion,
        detalle: act.detalle,
        actorNombre: act.actor_nombre_snapshot,
        actorCargo: act.actor_cargo_snapshot,
        areaCodigo: act.area_codigo,
        documentoId: act.documento_id,
        numeroOficial: meta?.numeroOficial ?? null,
        tipoDocumentoNombre: meta?.tipoNombre ?? null,
        puedeDescargarPdf: meta?.puedeDescargarPdf ?? false,
      });
    }
  }

  // Añadir eventos de creación/emisión para documentos que aún no tengan comunicación enviada
  for (const doc of documentos) {
    if (!doc.comunicacionId) {
      lineaTiempo.push({
        id: `doc-${doc.documentoId}`,
        fecha: doc.creadoEn,
        origen: 'DOCUMENTO',
        tipoEvento: doc.esBorrador ? 'BORRADOR_REGISTRADO' : 'DOCUMENTO_EMITIDO',
        etiqueta: doc.esBorrador ? 'Borrador en elaboración' : 'Documento emitido',
        detalle: `${doc.tipoNombre}${doc.numeroOficial ? ` ${doc.numeroOficial}` : ''} — ${doc.asunto}`,
        actorNombre: doc.emisorNombre,
        actorCargo: doc.emisorCargo,
        areaCodigo: doc.areaEmisoraCodigo,
        documentoId: doc.documentoId,
        numeroOficial: doc.numeroOficial,
        tipoDocumentoNombre: doc.tipoNombre,
        puedeDescargarPdf: doc.accionesPermitidas.descargarPdf,
      });
    }
  }

  lineaTiempo.sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime());

  const resultadoFinalTupa = exp.tipo_tramite_codigo
    ? obtenerResultadoFinalProcedimiento(exp.tipo_tramite_codigo) ?? null
    : null;

  return {
    expediente: {
      expedienteId: exp.expediente_id,
      cut: exp.cut,
      asunto: exp.asunto,
      estadoActual: exp.estado_actual,
      areaActualId: exp.area_actual_id,
      areaActualCodigo: exp.area_actual_codigo,
      areaActualNombre: exp.area_actual_nombre,
      tipoTramiteCodigo: exp.tipo_tramite_codigo,
    },
    resultadoFinalTupa,
    resumen: {
      totalDocumentos: documentos.length,
      emitidosOEnviados,
      borradoresPropios,
      pendientesRecepcionArea,
      pendientesRespuestaArea,
    },
    documentos,
    lineaTiempo,
  };
}
