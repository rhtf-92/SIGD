import { createHash } from 'node:crypto';
import { obtenerAnioPeru } from '../../shared/utils/fechaPeru.js';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  ETIQUETAS_NATURALES_ESTADO_COMUNICACION,
  ETIQUETAS_NATURALES_ESTADO_DESTINATARIO,
  ETIQUETAS_NATURALES_FINALIDAD,
  evaluarDistribucionModoAcademico,
  FINALIDADES_COMUNICACION,
  ROLES_DESTINATARIO,
  type EstadoComunicacion,
  type EstadoDestinatario,
  type FinalidadComunicacion,
  type RolDestinatario,
  type TipoRespaldoEmision,
} from './comunicacion.types.js';
import {
  evaluarCompetenciaRutaComunicacion,
  evaluarEnvioADependenciaDestino,
  obtenerPoliticaComunicacionDocumental,
  type InfoOperativaDependencia,
} from './politicasComunicacion.service.js';
import {
  esAutoridadCompetenteEnDependencia,
  evaluarAutorizacionComunicacion,
  exigirAutorizacionComunicacion,
  type ActorComunicacionContexto,
} from './autorizacionComunicacion.service.js';
import {
  congelarAdjuntosVersionDocumental,
  crearAlmacenAdjuntosMinioPorDefecto,
  listarAdjuntosDocumento,
  type AlmacenAdjuntosS3Adapter,
} from './documentoAdjuntos.service.js';
import { listarItemsSolicitudDocumento } from './documentoItems.service.js';
import {
  esCuentaTemporalFirmaDemo,
  esDocumentoSinteticoDemo,
  generarVistaPreviaDocumentoPdf,
  obtenerDirectorioOrganicoreDocumental,
} from './documentosEditor.service.js';
import { reconstruirPlanFirmasDesdeEventos } from './flujoDocumental.service.js';
import {
  aplicarContinuidadAlEnviar,
  continuidadOrigenSchema,
} from './comunicacionContinuidad.service.js';
import { obtenerPlantillaDocumental } from './plantillasCatalogo.js';
import { incorporarDocumentoComunicacionAlExpediente } from './trazabilidadExpedienteDocumental.service.js';
import { derivarExpediente } from '../rutadoc/derivaciones.service.js';
import type { TipoDocumentoSustento } from '../rutadoc/dto/derivarExpediente.dto.js';

type Conexion = Pool | PoolClient;

export const destinatarioEnvioSchema = z.object({
  areaId: z.string().uuid().optional(),
  areaCodigo: z.string().trim().min(1).max(40).optional(),
  usuarioDestinoId: z.string().uuid().optional().nullable(),
  rolDestinatario: z.enum(ROLES_DESTINATARIO).default('PRINCIPAL'),
  finalidad: z.enum(FINALIDADES_COMUNICACION).default('PARA_ATENCION'),
  fechaLimite: z.string().datetime().optional().nullable(),
  usuarioConfirmoCopiaVacante: z.boolean().optional(),
}).strict().refine((d) => Boolean(d.areaId || d.areaCodigo), {
  message: 'Cada destinatario debe especificar areaId o areaCodigo.',
});

export const derivarConEnvioSchema = z
  .object({
    areaDestinoId: z.string().uuid('El área de destino para derivar el expediente debe ser un UUID válido.'),
    proveido: z
      .string()
      .trim()
      .min(5, 'El proveído de derivación debe tener al menos 5 caracteres.')
      .max(1000),
    prioridad: z.enum(['NORMAL', 'URGENTE', 'MUY_URGENTE']).optional().default('NORMAL'),
    plazoDias: z.number().int().min(1).max(120).optional(),
    instrucciones: z.string().trim().max(1000).optional(),
  })
  .strict();

export const enviarComunicacionSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  destinatarios: z.array(destinatarioEnvioSchema).max(60).default([]),
  incluirTodasCoordinaciones: z.boolean().optional().default(false),
  rolCoordinaciones: z.enum(ROLES_DESTINATARIO).optional().default('PRINCIPAL'),
  finalidadCoordinaciones: z.enum(FINALIDADES_COMUNICACION).optional().default('PARA_ATENCION'),
  fechaLimiteCoordinaciones: z.string().datetime().optional().nullable(),
  observacionEnvio: z.string().trim().max(1000).optional().nullable(),
  esActuacionExcepcional: z.boolean().optional().default(false),
  versionEsperada: z.number().int().positive().optional(),
  confirmacionExplicita: z.boolean().default(true),
  continuidadOrigen: continuidadOrigenSchema.optional().nullable(),
  derivarExpedienteConEnvio: derivarConEnvioSchema.optional().nullable(),
}).strict();

export type EnviarComunicacionInput = z.infer<typeof enviarComunicacionSchema>;

export const confirmarOperativoSchema = z.object({
  confirmacionExplicita: z.literal(true, {
    errorMap: () => ({ message: 'Debe confirmar explícitamente la versión definitiva del requerimiento operativo.' }),
  }),
  esActuacionExcepcional: z.boolean().optional().default(false),
  versionEsperada: z.number().int().positive().optional(),
  observacion: z.string().trim().max(600).optional().nullable(),
}).strict();

export interface EntregaDistribucionDTO {
  entregaId: string;
  areaDestinoId: string;
  areaDestinoCodigo: string;
  areaDestinoNombre: string;
  usuarioDestinoId: string | null;
  usuarioDestinoNombre: string | null;
  usuarioDestinoCargo: string | null;
  esEnvioNominado: boolean;
  rolDestinatario: RolDestinatario;
  finalidad: FinalidadComunicacion;
  finalidadEtiqueta: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  fechaLimite: string | null;
  creadoEn: string;
}

export interface DistribucionDocumentoDTO {
  comunicacionId: string;
  documentoId: string;
  versionDocumento: number;
  areaEmisoraId: string;
  areaEmisoraCodigo: string;
  areaEmisoraNombre: string;
  enviadoPorUsuarioId: string;
  enviadoPorNombre: string;
  enviadoPorCargo: string;
  nivelActuacion: 'OPERATIVO' | 'TECNICO' | 'DIRECTIVO';
  tipoRespaldoEmision: TipoRespaldoEmision;
  expedienteId: string | null;
  cutReferencia: string | null;
  asunto: string;
  estadoComunicacion: EstadoComunicacion;
  estadoComunicacionEtiqueta: string;
  esDemostracionAcademica: boolean;
  emisionOficial: boolean;
  observacionEnvio: string | null;
  enviadoEn: string;
  cantidadAdjuntos: number;
  reutilizadoPorIdempotencia?: boolean;
  entregas: EntregaDistribucionDTO[];
  continuidadAplicada?: {
    relacionId: string;
    tipoRelacion: string;
    estadoEntregaOrigenNuevo: EstadoDestinatario;
    estadoComunicacionOrigenNuevo: EstadoComunicacion;
  } | null;
  derivacionAplicada?: {
    derivacionId: string;
    nuevoEstado: string;
    areaDestinoId: string;
    documentoSustentoId: string;
    numeroDocumentoSustento: string | null;
  } | null;
}

export interface ActorResueltoEnriquecido {
  actor: ActorComunicacionContexto;
  nombreCompleto: string;
  areaNombre: string;
  institucionId: string | null;
}

/**
 * Resuelve el contexto completo de autorización de comunicación institucional
 * desde PostgreSQL (nunca desde cabeceras o roles declarados por el cliente).
 */
export async function resolverActorComunicacionDesdeBd(
  db: Conexion,
  params: {
    usuarioId: string;
    contextoId: string | null;
    contextoEsPersonal: boolean;
    contextoRevocado: boolean;
    requiereSeleccionContexto: boolean;
    roles: readonly string[];
    permisos: readonly Array<{ codigo: string; ambito: string; areaId: string | null }>[number][];
    unidadOrganicaId: string | null;
  },
): Promise<ActorResueltoEnriquecido> {
  const [cuentaRes, asigRes, capsRes, instRes] = await Promise.all([
    db.query<{ usuario: string; nombre: string }>(
      `SELECT u.usuario, COALESCE(pn.nombre_completo, u.usuario) AS nombre
         FROM sigd_auth.cuenta_usuario u
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
        WHERE u.id_usuario = $1::uuid AND u.activo = TRUE
        LIMIT 1`,
      [params.usuarioId],
    ),
    db.query<{
      area_id: string;
      area_codigo: string;
      area_nombre: string;
      cargo_codigo: string | null;
      cargo_nombre: string | null;
      es_titular: boolean;
      es_encargado: boolean;
      tiene_delegacion: boolean;
    }>(
      `SELECT a.area_id::text,
              a.codigo AS area_codigo,
              a.nombre AS area_nombre,
              c.codigo AS cargo_codigo,
              c.nombre AS cargo_nombre,
              EXISTS (
                SELECT 1 FROM sigd_org.unidad_responsable urp
                 WHERE urp.id_usuario = $1::uuid
                   AND urp.area_id = a.area_id
                   AND urp.revocado_en IS NULL
                   AND urp.vigente_desde <= NOW()
                   AND (urp.vigente_hasta IS NULL OR urp.vigente_hasta >= NOW())
              ) AS es_titular,
              (
                EXISTS (
                  SELECT 1 FROM sigd_org.unidad_encargatura ue
                   WHERE ue.id_usuario_encargado = $1::uuid
                     AND ue.area_id = a.area_id
                     AND ue.estado_registro = 'ACTIVA'
                     AND ue.revocado_en IS NULL
                     AND ue.fecha_inicio <= NOW()
                     AND (ue.fecha_fin IS NULL OR ue.fecha_fin >= NOW())
                ) OR EXISTS (
                  SELECT 1 FROM sigd_org.encargatura_despacho ed
                   WHERE ed.usuario_id = $1::uuid
                     AND ed.area_despacho_id = a.area_id
                     AND ed.vigente = TRUE
                     AND ed.revocado_en IS NULL
                     AND ed.inicio <= NOW()
                     AND (ed.fin IS NULL OR ed.fin >= NOW())
                )
              ) AS es_encargado,
              EXISTS (
                SELECT 1 FROM sigd_org.delegacion_facultad df
                 WHERE df.usuario_delegado_id = $1::uuid
                   AND df.estado = 'ACTIVA'
                   AND df.revocado_en IS NULL
                   AND df.vigente_desde <= NOW()
                   AND (df.vigente_hasta IS NULL OR df.vigente_hasta >= NOW())
              ) AS tiene_delegacion
         FROM sigd_org.asignacion_personal ap
         JOIN sigd_org.area a ON a.area_id = ap.area_id AND a.vigente = TRUE
         LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE ap.id_usuario = $1::uuid
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
          AND ($2::uuid IS NULL OR ap.area_id = $2::uuid)
        ORDER BY (ap.area_id = $2::uuid) DESC NULLS LAST, ap.vigente_desde DESC NULLS LAST
        LIMIT 1`,
      [params.usuarioId, params.unidadOrganicaId],
    ),
    db
      .query<{ codigo: string }>(
        `SELECT cs.codigo
           FROM sigd_org.usuario_capacidad uc
           JOIN sigd_org.capacidad_sistema cs ON cs.id_capacidad = uc.id_capacidad
          WHERE uc.id_usuario = $1::uuid
            AND (uc.vigente_hasta IS NULL OR uc.vigente_hasta > NOW())`,
        [params.usuarioId],
      )
      .catch(() => ({ rows: [] as Array<{ codigo: string }> })),
    db
      .query<{ institucion_id: string }>(
        `SELECT institucion_id::text FROM sigd_org.institucion WHERE activo = TRUE ORDER BY creado_en ASC LIMIT 1`,
      )
      .catch(() => ({ rows: [] as Array<{ institucion_id: string }> })),
  ]);

  let areaId = asigRes.rows[0]?.area_id ?? params.unidadOrganicaId ?? null;
  let areaCodigo = asigRes.rows[0]?.area_codigo ?? null;
  let areaNombre = asigRes.rows[0]?.area_nombre ?? 'Dependencia Institucional';
  const tieneAsignacionVigenteEnArea = asigRes.rows.length > 0;

  // Fallback de nombre/código si el usuario opera por usuario_rol con unidadOrganicaId sin fila en asignacion_personal
  if (areaId && !areaCodigo) {
    const aRes = await db
      .query<{ codigo: string; nombre: string }>(
        `SELECT codigo, nombre FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
        [areaId],
      )
      .catch(() => ({ rows: [] as Array<{ codigo: string; nombre: string }> }));
    areaCodigo = aRes.rows[0]?.codigo ?? null;
    areaNombre = aRes.rows[0]?.nombre ?? areaNombre;
  }

  const usuarioLogin = cuentaRes.rows[0]?.usuario ?? null;
  const nombreCompleto = cuentaRes.rows[0]?.nombre ?? 'Usuario Institucional';
  const capacidades = capsRes.rows.map((r) => r.codigo);
  const tieneAuditoria = params.permisos.some(
    (p) => p.codigo === 'COMUNICACION_AUDITAR' || p.codigo === 'COMUNICACION_SUPERVISAR',
  );

  const actor: ActorComunicacionContexto = {
    usuarioId: params.usuarioId,
    contextoId: params.contextoId,
    contextoEsPersonal: params.contextoEsPersonal,
    contextoRevocado: params.contextoRevocado,
    requiereSeleccionContexto: params.requiereSeleccionContexto,
    roles: params.roles,
    capacidades,
    permisos: params.permisos,
    areaActivaId: areaId,
    areaActivaCodigo: areaCodigo,
    cargoCodigo: asigRes.rows[0]?.cargo_codigo ?? null,
    cargoNombre: asigRes.rows[0]?.cargo_nombre ?? (params.roles[0] ?? 'Personal Operativo'),
    tieneAsignacionVigenteEnArea,
    esTitularArea: Boolean(asigRes.rows[0]?.es_titular),
    esEncargadoArea: Boolean(asigRes.rows[0]?.es_encargado),
    tieneDelegacionVigente: Boolean(asigRes.rows[0]?.tiene_delegacion),
    esCuentaTemporalFirmaDemo: esCuentaTemporalFirmaDemo(usuarioLogin),
    tienePermisoAuditoriaComunicacion: tieneAuditoria,
  };

  return {
    actor,
    nombreCompleto,
    areaNombre,
    institucionId: instRes.rows[0]?.institucion_id ?? null,
  };
}

/**
 * Política académica de confirmación autenticada para requerimientos operativos ordinarios
 * (p. ej. REQUERIMIENTO_MATERIALES / SOLICITUD_INTERNA), sin constituir firma digital ni emisión oficial.
 */
export async function confirmarDocumentoOperativoParaEnvio(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
  almacen: AlmacenAdjuntosS3Adapter = crearAlmacenAdjuntosMinioPorDefecto(),
): Promise<{
  documentoId: string;
  version: number;
  estado: string;
  sha256Pdf: string;
  anexosManifiestoSha256: string | null;
  cantidadItems: number;
  cantidadAdjuntos: number;
  confirmacionAutenticada: true;
  esFirmaDigital: false;
  emisionOficial: false;
  politicaAcademica: string;
}> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID de documento inválido.' }] });
  }
  const datos = confirmarOperativoSchema.parse(payloadRaw);
  const { actor, nombreCompleto } = actorResuelto;

  const client = await pool.connect();
  let s3KeySubido: { s3Key: string; bucket: string } | null = null;
  try {
    await client.query('BEGIN');

    const docRes = await client.query<{
      documento_id: string;
      institucion_id: string;
      tipo_codigo: string;
      estado: string;
      version: number;
      creado_por: string;
      area_emisora_codigo: string;
      area_emisora_id: string | null;
      emisor_nombre: string;
      emisor_cargo: string | null;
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
      numero_oficial: string | null;
      estructura_json: string | null;
    }>(
      `SELECT d.documento_id::text, d.institucion_id::text, d.tipo_codigo, d.estado, d.version,
              d.creado_por::text, d.area_emisora_codigo, a.area_id::text AS area_emisora_id,
              d.emisor_nombre, d.emisor_cargo, d.destinatario, d.cargo_destinatario,
              d.destinatarios_multiples, d.asunto, d.referencia, d.cut_referencia,
              d.expediente_id::text, d.cuerpo, d.antecedentes, d.conclusiones,
              d.fecha_documento, d.numero_oficial,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
                ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json
         FROM sigd_doc.documento_institucional d
         LEFT JOIN sigd_org.area a ON UPPER(a.codigo) = UPPER(d.area_emisora_codigo) AND a.vigente = TRUE
        WHERE d.documento_id = $1::uuid
        FOR UPDATE OF d`,
      [documentoId],
    );

    if (docRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    }
    const doc = docRes.rows[0];
    if (datos.versionEsperada !== undefined && datos.versionEsperada !== Number(doc.version)) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_VERSION',
        message: 'El documento fue modificado antes de confirmarlo. Recargue la versión vigente.',
      });
    }

    const politica = obtenerPoliticaComunicacionDocumental(doc.tipo_codigo, {
      esActuacionExcepcional: datos.esActuacionExcepcional,
    });
    if (!politica.permiteConfirmacionAutenticadaOperativa || politica.requiereFirmaDigital) {
      throw new ConflictError({
        code: 'FIRMA_DIGITAL_OBLIGATORIA',
        message: `El tipo documental ${doc.tipo_codigo} requiere firma digital verificada y no admite confirmación operativa simplificada.`,
      });
    }

    const areaEmisoraId = doc.area_emisora_id ?? actor.areaActivaId ?? '';
    exigirAutorizacionComunicacion(actor, 'ENVIAR', {
      tipoCodigo: doc.tipo_codigo,
      areaEmisoraId,
      creadoPorUsuarioId: doc.creado_por,
      esActuacionExcepcional: datos.esActuacionExcepcional,
    });

    if (!['BORRADOR', 'CORREGIDO', 'APROBADO'].includes(doc.estado)) {
      throw new ConflictError({
        code: 'ESTADO_NO_CONFIRMABLE',
        message: `No se puede confirmar para envío un documento en estado ${doc.estado}.`,
      });
    }

    const items = await listarItemsSolicitudDocumento(client, documentoId, doc.version);
    if (doc.tipo_codigo === 'REQUERIMIENTO_MATERIALES' && items.length === 0) {
      throw new ValidationError({
        message: 'Un Requerimiento de materiales debe registrar al menos un ítem antes de confirmarlo.',
        invalidParams: [{ name: 'itemsSolicitud', reason: 'Agregue al menos un bien o material solicitado.' }],
      });
    }

    const { adjuntos, manifiestoSha256 } = await congelarAdjuntosVersionDocumental(
      client,
      documentoId,
      doc.version,
    );

    const estructura = parsearJsonObjeto(doc.estructura_json);
    const fechaDocIso =
      doc.fecha_documento instanceof Date
        ? doc.fecha_documento.toISOString().slice(0, 10)
        : String(doc.fecha_documento).slice(0, 10);

    // En estado APROBADO (pre-emisión) se respeta chk_doc_inst_correlativo_no_borrador (Migración 42):
    // el correlativo oficial se reserva únicamente al emitir/enviar, nunca en estado APROBADO.
    const pdf = await generarVistaPreviaDocumentoPdf(
      client,
      {
        tipoCodigo: doc.tipo_codigo,
        areaEmisoraCodigo: doc.area_emisora_codigo,
        autoridadEmisoraId: actor.usuarioId,
        destinatario: doc.destinatario,
        cargoDestinatario: doc.cargo_destinatario ?? undefined,
        destinatariosMultiples: Array.isArray(doc.destinatarios_multiples)
          ? doc.destinatarios_multiples.map(String)
          : undefined,
        asunto: doc.asunto,
        referencia: doc.referencia ?? undefined,
        cutReferencia: doc.cut_referencia ?? undefined,
        expedienteId: doc.expediente_id ?? undefined,
        cuerpo: doc.cuerpo,
        antecedentes: doc.antecedentes ?? undefined,
        conclusiones: doc.conclusiones ?? undefined,
        camposEspecificos:
          estructura.camposEspecificos && typeof estructura.camposEspecificos === 'object'
            ? (estructura.camposEspecificos as Record<string, string>)
            : undefined,
        anexos: Array.isArray(estructura.anexos) ? estructura.anexos.map(String) : undefined,
        fechaDocumento: fechaDocIso,
      },
      actor.usuarioId,
      {
        esBorrador: false,
        numeroOficial: doc.numero_oficial ?? `OP-${doc.area_emisora_codigo}-V${doc.version}`,
        itemsSolicitud: items,
        adjuntosManifiesto: adjuntos,
        confirmacionOperativaAutenticada: true,
      },
    );

    const s3Key = `docucore/confirmados/${documentoId}/v${doc.version}_${pdf.sha256.slice(0, 12)}.pdf`;
    s3KeySubido = await almacen.subir(s3Key, pdf.bytes, 'application/pdf');

    // Nunca se marca EMITIDO oficial ni se asigna correlativo en estado APROBADO (chk_doc_inst_correlativo_no_borrador)
    await client.query(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'APROBADO',
              emisor_nombre = $2,
              emisor_cargo = $3,
              autoridad_emisora_id = $4::uuid,
              aprobado_por = $4::uuid,
              aprobado_en = NOW(),
              s3_bucket = $5,
              s3_key = $6,
              sha256_pdf = $7,
              actualizado_en = NOW()
        WHERE documento_id = $1::uuid`,
      [
        documentoId,
        nombreCompleto,
        actor.cargoNombre ?? 'Personal Operativo',
        actor.usuarioId,
        s3KeySubido.bucket,
        s3KeySubido.s3Key,
        pdf.sha256,
      ],
    );

    const detalleEvento = {
      version: doc.version,
      sha256Pdf: pdf.sha256,
      s3Bucket: s3KeySubido.bucket,
      s3Key: s3KeySubido.s3Key,
      anexosManifiestoSha256: manifiestoSha256,
      cantidadItems: items.length,
      cantidadAdjuntos: adjuntos.length,
      confirmacionAutenticada: true,
      esFirmaDigital: false,
      emisionOficial: false,
      politicaAcademicaPendienteRatificacion: true,
      actorNombre: nombreCompleto,
      actorCargo: actor.cargoNombre ?? 'Personal Operativo',
      observacion: datos.observacion ?? null,
    };

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'CONFIRMACION_AUTENTICADA_OPERATIVA', $2, 'APROBADO', $3, $4::uuid)`,
      [documentoId, doc.estado, JSON.stringify(detalleEvento), actor.usuarioId],
    );

    await client.query('COMMIT');
    return {
      documentoId,
      version: doc.version,
      estado: 'APROBADO',
      sha256Pdf: pdf.sha256,
      anexosManifiestoSha256: manifiestoSha256,
      cantidadItems: items.length,
      cantidadAdjuntos: adjuntos.length,
      confirmacionAutenticada: true,
      esFirmaDigital: false,
      emisionOficial: false,
      politicaAcademica:
        'Confirmación autenticada operativa registrada (no constituye firma digital ni emisión oficial; política académica sujeta a ratificación institucional).',
    };
  } catch (err) {
    await client.query('ROLLBACK');
    if (s3KeySubido) {
      await almacen.eliminar(s3KeySubido.s3Key, s3KeySubido.bucket);
    }
    throw err;
  } finally {
    client.release();
  }
}

function calcularPayloadIdempotenciaSha256(
  documentoId: string,
  destinatariosCanonicos: Array<{
    areaId: string;
    usuarioDestinoId: string | null;
    rolDestinatario: RolDestinatario;
    finalidad: FinalidadComunicacion;
    fechaLimite: string | null;
  }>,
  observacionEnvio: string | null,
  esActuacionExcepcional: boolean,
): string {
  const ordenados = [...destinatariosCanonicos].sort((a, b) =>
    `${a.areaId}|${a.usuarioDestinoId ?? ''}`.localeCompare(`${b.areaId}|${b.usuarioDestinoId ?? ''}`),
  );
  return createHash('sha256')
    .update(
      JSON.stringify({
        documentoId,
        destinatarios: ordenados,
        observacionEnvio: observacionEnvio ?? '',
        esActuacionExcepcional,
      }),
      'utf8',
    )
    .digest('hex');
}

function parsearJsonObjeto(raw: string | null | undefined): Record<string, unknown> {
  if (!raw || !raw.trim().startsWith('{')) return {};
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Envío real, atómico, persistente e idempotente de una comunicación institucional.
 * Registra comunicacion_institucional + comunicacion_destinatario (1 por destinatario) +
 * comunicacion_actuacion (WORM) + documento_institucional_evento (WORM).
 * Mantiene siempre emision_oficial = FALSE en entorno académico y NUNCA altera RutaDoc.
 */
export async function enviarComunicacionInstitucional(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<DistribucionDocumentoDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID de documento inválido.' }] });
  }
  const input = enviarComunicacionSchema.parse(payloadRaw);
  const { actor, nombreCompleto } = actorResuelto;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Bloqueo de fila sobre el documento (evita carrera entre edición concurrente y envío)
    const docRes = await client.query<{
      documento_id: string;
      institucion_id: string;
      tipo_codigo: string;
      estado: string;
      version: number;
      creado_por: string;
      area_emisora_codigo: string;
      area_emisora_id: string | null;
      area_emisora_nombre: string | null;
      asunto: string;
      expediente_id: string | null;
      cut_referencia: string | null;
      numero_oficial: string | null;
      s3_bucket: string | null;
      s3_key: string | null;
      sha256_pdf: string | null;
      estructura_json: string | null;
      preparacion_json: string | null;
      firma_demo_json: string | null;
      pdf_firmado_json: string | null;
      confirmacion_op_json: string | null;
    }>(
      `SELECT d.documento_id::text, d.institucion_id::text, d.tipo_codigo, d.estado, d.version,
              d.creado_por::text, d.area_emisora_codigo,
              a.area_id::text AS area_emisora_id, a.nombre AS area_emisora_nombre,
              d.asunto, d.expediente_id::text, d.cut_referencia, d.numero_oficial,
              d.s3_bucket, d.s3_key, d.sha256_pdf,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
                ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'FIRMA_TECNICA_DEMO_COMPLETADA'
                ORDER BY e.creado_en DESC LIMIT 1) AS firma_demo_json,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION'
                ORDER BY e.creado_en DESC LIMIT 1) AS pdf_firmado_json,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'CONFIRMACION_AUTENTICADA_OPERATIVA'
                ORDER BY e.creado_en DESC LIMIT 1) AS confirmacion_op_json
         FROM sigd_doc.documento_institucional d
         LEFT JOIN sigd_org.area a ON UPPER(a.codigo) = UPPER(d.area_emisora_codigo) AND a.vigente = TRUE
        WHERE d.documento_id = $1::uuid
        FOR UPDATE OF d`,
      [documentoId],
    );

    if (docRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    }
    const doc = docRes.rows[0];

    if (!doc.area_emisora_id) {
      throw new ValidationError({
        message: `La dependencia emisora (${doc.area_emisora_codigo}) no se encuentra vigente en el directorio institucional.`,
        invalidParams: [{ name: 'areaEmisoraCodigo', reason: 'Dependencia emisora no vigente.' }],
      });
    }

    if (input.versionEsperada !== undefined && input.versionEsperada !== Number(doc.version)) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_VERSION',
        message: `La versión del documento cambió antes del envío (esperada v${input.versionEsperada}, vigente v${doc.version}).`,
      });
    }

    // 2. Cargar directorio Organicore vivo (jerarquía, vacancias y coordinaciones)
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
    const depPorId = new Map(depsInfo.map((d) => [d.areaId, d]));
    const depPorCodigo = new Map(depsInfo.map((d) => [d.codigo.toUpperCase(), d]));
    const areaEmisora = depPorId.get(doc.area_emisora_id);
    if (!areaEmisora) {
      throw new ValidationError({
        message: 'Dependencia emisora no disponible en Organicore.',
        invalidParams: [{ name: 'areaEmisoraId', reason: 'Dependencia emisora inexistente.' }],
      });
    }

    // 3. Expandir destinatarios (incluyendo grupo Todas las Coordinaciones) y deduplicar
    type DestinatarioResuelto = {
      dep: InfoOperativaDependencia;
      usuarioDestinoId: string | null;
      usuarioDestinoNombre: string | null;
      usuarioDestinoCargo: string | null;
      rolDestinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      fechaLimite: string | null;
      usuarioConfirmoCopiaVacante: boolean;
    };
    const mapaUnicos = new Map<string, DestinatarioResuelto>();

    const agregarDestinatario = (item: {
      areaId?: string;
      areaCodigo?: string;
      usuarioDestinoId?: string | null;
      rolDestinatario: RolDestinatario;
      finalidad: FinalidadComunicacion;
      fechaLimite?: string | null;
      usuarioConfirmoCopiaVacante?: boolean;
    }) => {
      const dep = item.areaId
        ? depPorId.get(item.areaId)
        : item.areaCodigo
          ? depPorCodigo.get(item.areaCodigo.trim().toUpperCase())
          : undefined;
      if (!dep) {
        throw new ValidationError({
          message: `La dependencia destinataria (${item.areaCodigo ?? item.areaId}) no existe o no está vigente.`,
          invalidParams: [{ name: 'destinatarios', reason: 'Dependencia destinataria no vigente.' }],
        });
      }
      const rol = item.rolDestinatario;
      const finalidad: FinalidadComunicacion =
        rol === 'COPIA' ? 'PARA_CONOCIMIENTO' : item.finalidad;
      const uid = item.usuarioDestinoId ?? null;
      const clave = `${dep.areaId}|${uid ?? 'AREA'}`;
      if (mapaUnicos.has(clave)) {
        // Si ya existe como COPIA y llega como PRINCIPAL, prevalece PRINCIPAL
        const prev = mapaUnicos.get(clave)!;
        if (prev.rolDestinatario === 'COPIA' && rol === 'PRINCIPAL') {
          prev.rolDestinatario = 'PRINCIPAL';
          prev.finalidad = finalidad;
        }
        return;
      }
      mapaUnicos.set(clave, {
        dep,
        usuarioDestinoId: uid,
        usuarioDestinoNombre: null,
        usuarioDestinoCargo: null,
        rolDestinatario: rol,
        finalidad,
        fechaLimite: item.fechaLimite ?? null,
        usuarioConfirmoCopiaVacante: Boolean(item.usuarioConfirmoCopiaVacante),
      });
    };

    for (const d of input.destinatarios) {
      agregarDestinatario(d);
    }

    if (input.incluirTodasCoordinaciones) {
      for (const coord of directorio.coordinacionesPrograma) {
        if (!coord.esVacante) {
          agregarDestinatario({
            areaId: coord.areaId,
            rolDestinatario: input.rolCoordinaciones,
            finalidad: input.finalidadCoordinaciones,
            fechaLimite: input.fechaLimiteCoordinaciones ?? null,
          });
        }
      }
    }

    const destinatariosResueltos = Array.from(mapaUnicos.values());
    if (destinatariosResueltos.length === 0) {
      throw new ValidationError({
        message: 'Debe seleccionar al menos un destinatario vigente para enviar el documento.',
        invalidParams: [{ name: 'destinatarios', reason: 'No hay destinatarios activos seleccionados.' }],
      });
    }
    if (!destinatariosResueltos.some((d) => d.rolDestinatario === 'PRINCIPAL')) {
      throw new ValidationError({
        message: 'La comunicación debe incluir al menos un destinatario principal.',
        invalidParams: [{ name: 'destinatarios', reason: 'Se requiere al menos un destinatario con rol PRINCIPAL.' }],
      });
    }

    // 4. Calcular huella de idempotencia y validar reintento vs conflicto de payload
    const payloadSha256 = calcularPayloadIdempotenciaSha256(
      documentoId,
      destinatariosResueltos.map((d) => ({
        areaId: d.dep.areaId,
        usuarioDestinoId: d.usuarioDestinoId,
        rolDestinatario: d.rolDestinatario,
        finalidad: d.finalidad,
        fechaLimite: d.fechaLimite,
      })),
      input.observacionEnvio ?? null,
      input.esActuacionExcepcional,
    );

    const idemRes = await client.query<{
      comunicacion_id: string;
      idempotency_payload_sha256: string;
    }>(
      `SELECT comunicacion_id::text, idempotency_payload_sha256
         FROM sigd_doc.comunicacion_institucional
        WHERE institucion_id = $1::uuid
          AND idempotency_key = $2
        LIMIT 1`,
      [doc.institucion_id, input.idempotencyKey],
    );

    if (idemRes.rows.length === 1) {
      if (idemRes.rows[0].idempotency_payload_sha256 !== payloadSha256) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_KEY_CONFLICT',
          message: 'La clave de idempotencia ya fue utilizada con destinatarios o datos distintos.',
        });
      }
      const existente = await obtenerDistribucionPorId(client, idemRes.rows[0].comunicacion_id);
      await client.query('COMMIT');
      return { ...existente, reutilizadoPorIdempotencia: true };
    }

    // 5. Autorización efectiva (políticas 5B + aislamiento DEMO)
    const esSintetico = esDocumentoSinteticoDemo(doc.numero_oficial, doc.preparacion_json);
    const authRes = exigirAutorizacionComunicacion(actor, 'ENVIAR', {
      tipoCodigo: doc.tipo_codigo,
      areaEmisoraId: areaEmisora.areaId,
      creadoPorUsuarioId: doc.creado_por,
      esActuacionExcepcional: input.esActuacionExcepcional,
      esDocumentoSinteticoDemo: esSintetico,
    });
    const politica = authRes.politicaAplicada;

    // 6. Verificar respaldo documental e integridad (firma DNIe completa o confirmación operativa)
    const metaFirmaDemo = parsearJsonObjeto(doc.firma_demo_json);
    const metaPdfFirmado = parsearJsonObjeto(doc.pdf_firmado_json);
    const metaConfirmOp = parsearJsonObjeto(doc.confirmacion_op_json);
    const metaPrep = parsearJsonObjeto(doc.preparacion_json);
    const firmantesBase = Array.isArray(metaPrep.firmantes)
      ? (metaPrep.firmantes as Parameters<typeof reconstruirPlanFirmasDesdeEventos>[0])
      : [];
    const eventosPlan = await client.query<{ tipo_evento: string; detalle: string; actor_id: string | null }>(
      `SELECT tipo_evento, detalle, actor_id::text
         FROM sigd_doc.documento_institucional_evento
        WHERE documento_id = $1::uuid
          AND tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
        ORDER BY creado_en ASC`,
      [documentoId],
    );
    const planFirmas =
      firmantesBase.length > 0
        ? reconstruirPlanFirmasDesdeEventos(
            firmantesBase,
            eventosPlan.rows.map((e) => ({
              tipoEvento: e.tipo_evento,
              detalle: e.detalle,
              actorId: e.actor_id,
            })),
          )
        : null;

    const firmaTecnicaDemoCompletada =
      Boolean(doc.firma_demo_json) &&
      (planFirmas ? planFirmas.firmasPendientes === 0 : true);
    const sha256PdfFirmado =
      planFirmas?.ultimoSha256PdfFirmado ??
      (typeof metaPdfFirmado.sha256PdfFirmado === 'string'
        ? metaPdfFirmado.sha256PdfFirmado
        : typeof metaFirmaDemo.sha256PdfFirmado === 'string'
          ? metaFirmaDemo.sha256PdfFirmado
          : null);
    const tienePdfFirmadoCustodiado = Boolean(
      sha256PdfFirmado &&
        (typeof metaPdfFirmado.s3KeyFirmado === 'string' || doc.s3_key),
    );
    const confirmacionOpValida =
      Boolean(doc.confirmacion_op_json) &&
      Number(metaConfirmOp.version ?? -1) === Number(doc.version) &&
      typeof metaConfirmOp.sha256Pdf === 'string' &&
      Boolean(doc.s3_key);

    const evalModo = evaluarDistribucionModoAcademico({
      esEntornoDemo: true,
      esCuentaTemporalFirmaDemo: actor.esCuentaTemporalFirmaDemo,
      tieneDiscrepanciaIdentidadAutoridad: false,
      requiereFirmaDigital: politica.requiereFirmaDigital,
      firmaTecnicaDemoCompletada,
      firmantesPendientes: planFirmas ? planFirmas.firmasPendientes : firmaTecnicaDemoCompletada ? 0 : 1,
      pdfCustodiadoVerificable: tienePdfFirmadoCustodiado,
      permiteConfirmacionAutenticadaOperativa: politica.permiteConfirmacionAutenticadaOperativa,
      confirmacionAutenticadaRegistrada: confirmacionOpValida,
      estadoDocumento: doc.estado,
    });

    if (!evalModo.habilitadoParaEnvio) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_HABILITADO_PARA_ENVIO',
        message: evalModo.motivoRechazo ?? 'El documento no cumple los requisitos para su distribución.',
      });
    }

    const sha256Definitivo = politica.requiereFirmaDigital
      ? sha256PdfFirmado!
      : (metaConfirmOp.sha256Pdf as string) || doc.sha256_pdf || '';
    if (!/^[a-fA-F0-9]{64}$/.test(sha256Definitivo)) {
      throw new ConflictError({
        code: 'HUELLA_DOCUMENTAL_FALTANTE',
        message: 'El documento no cuenta con una huella de integridad válida para su envío.',
      });
    }

    // 7. Congelar y verificar coherencia del manifiesto de anexos
    const { adjuntos, manifiestoSha256 } = await congelarAdjuntosVersionDocumental(
      client,
      documentoId,
      doc.version,
    );
    if (
      confirmacionOpValida &&
      metaConfirmOp.anexosManifiestoSha256 !== undefined &&
      metaConfirmOp.anexosManifiestoSha256 !== manifiestoSha256
    ) {
      throw new ConflictError({
        code: 'MANIFIESTO_ANEXOS_MODIFICADO',
        message: 'Los anexos del documento cambiaron después de la confirmación definitiva.',
      });
    }

    // 8. Coherencia de destinatarios respecto al documento preparado/firmado (Sección 9 y 13)
    const estructura = parsearJsonObjeto(doc.estructura_json);
    const destAreaDeclarada =
      typeof estructura.destinatarioAreaCodigo === 'string' && estructura.destinatarioAreaCodigo.trim()
        ? estructura.destinatarioAreaCodigo.trim().toUpperCase()
        : null;
    const principalesCodigos = destinatariosResueltos
      .filter((d) => d.rolDestinatario === 'PRINCIPAL')
      .map((d) => d.dep.codigo.toUpperCase());

    if (
      destAreaDeclarada &&
      !input.incluirTodasCoordinaciones &&
      principalesCodigos.length === 1 &&
      principalesCodigos[0] !== destAreaDeclarada
    ) {
      // Permitir únicamente si la dependencia declarada quedó vacante y se eligió expresamente su superior
      const depDeclarada = depPorCodigo.get(destAreaDeclarada);
      const esRedireccionJustificadaPorVacancia =
        depDeclarada &&
        depDeclarada.personalActivoCount === 0 &&
        principalesCodigos[0] === depDeclarada.areaPadreCodigo?.toUpperCase();
      if (!esRedireccionJustificadaPorVacancia) {
        throw new ConflictError({
          code: 'DESTINATARIOS_INCONSISTENTES_CON_PDF',
          message: `El destinatario principal seleccionado (${principalesCodigos[0]}) no coincide con la dependencia declarada en el documento (${destAreaDeclarada}).`,
        });
      }
    }

    // 9. Validar cada destinatario: competencia de ruta, política de vacancia y usuario nominado
    const esAutoridad = esAutoridadCompetenteEnDependencia(actor);
    const esDirector = actor.roles.includes('DIRECTOR') || actor.cargoCodigo?.toUpperCase() === 'DIR_GEN';

    for (const dest of destinatariosResueltos) {
      const ruta = evaluarCompetenciaRutaComunicacion({
        origen: areaEmisora,
        destino: dest.dep,
        tipoCodigo: doc.tipo_codigo,
        nivelActuacion: politica.nivelActuacionPorDefecto,
        actorEsAutoridadCompetente: esAutoridad,
        actorEsDirectorGeneral: esDirector,
      });
      if (!ruta.permitida) {
        throw new ForbiddenError({
          message: ruta.motivo ?? 'La ruta de comunicación no está autorizada para su competencia.',
          detail: ruta.motivo ?? undefined,
        });
      }

      const evalVac = evaluarEnvioADependenciaDestino({
        destino: dest.dep,
        rolDestinatario: dest.rolDestinatario,
        todasLasDependencias: depsInfo,
        usuarioConfirmoCopiaVacante: dest.usuarioConfirmoCopiaVacante,
      });
      if (!evalVac.permitido) {
        throw new ConflictError({
          code: 'DESTINO_VACANTE_SIN_PERSONAL',
          message: evalVac.motivo ?? `La dependencia ${dest.dep.codigo} no tiene personal vigente.`,
          detail: evalVac.superiorVigenteSugerido
            ? `Superior jerárquico vigente sugerido: ${evalVac.superiorVigenteSugerido.nombre} (${evalVac.superiorVigenteSugerido.codigo}).`
            : undefined,
        });
      }

      if (dest.usuarioDestinoId) {
        const uDest = await client.query<{
          nombre: string;
          usuario: string;
          cargo: string | null;
          pertenece: boolean;
        }>(
          `SELECT COALESCE(pn.nombre_completo, u.usuario) AS nombre,
                  u.usuario,
                  (SELECT c.nombre
                     FROM sigd_org.asignacion_personal ap
                     LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                    WHERE ap.id_usuario = u.id_usuario
                      AND ap.area_id = $2::uuid
                      AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                    LIMIT 1) AS cargo,
                  (
                    EXISTS (
                      SELECT 1 FROM sigd_org.asignacion_personal ap
                       WHERE ap.id_usuario = u.id_usuario
                         AND ap.area_id = $2::uuid
                         AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                    ) OR EXISTS (
                      SELECT 1 FROM sigd_org.usuario_rol ur
                       WHERE ur.id_usuario = u.id_usuario
                         AND ur.area_id = $2::uuid
                         AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
                    )
                  ) AS pertenece
             FROM sigd_auth.cuenta_usuario u
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
            WHERE u.id_usuario = $1::uuid AND u.activo = TRUE
            LIMIT 1`,
          [dest.usuarioDestinoId, dest.dep.areaId],
        );
        if (uDest.rows.length !== 1 || !uDest.rows[0].pertenece) {
          throw new ValidationError({
            message: `El trabajador seleccionado no tiene asignación vigente en ${dest.dep.nombre}.`,
            invalidParams: [{ name: 'usuarioDestinoId', reason: 'Trabajador no asignado a la dependencia destino.' }],
          });
        }
        if (esCuentaTemporalFirmaDemo(uDest.rows[0].usuario)) {
          throw new ForbiddenError({
            message: 'No se pueden distribuir comunicaciones institucionales a cuentas temporales de prueba DEMO.',
          });
        }
        dest.usuarioDestinoNombre = uDest.rows[0].nombre;
        dest.usuarioDestinoCargo = uDest.rows[0].cargo ?? 'Personal Operativo';
      }
    }

    // 10. Prevenir envío duplicado con distinta clave para exactamente el mismo documento/versión/destinatarios activos
    const dupRes = await client.query<{ comunicacion_id: string }>(
      `SELECT comunicacion_id::text
         FROM sigd_doc.comunicacion_institucional
        WHERE documento_id = $1::uuid
          AND version_documento = $2
          AND idempotency_payload_sha256 = $3
          AND estado_comunicacion NOT IN ('SUSTITUIDA', 'DEJADA_SIN_EFECTO')
        LIMIT 1`,
      [documentoId, doc.version, payloadSha256],
    );
    if (dupRes.rows.length > 0) {
      throw new ConflictError({
        code: 'ENVIO_DUPLICADO_DETECTADO',
        message: 'Esta versión del documento ya fue enviada a los mismos destinatarios.',
      });
    }

    // 11. Inserción atómica: reserva de correlativo al emitir (si aún era APROBADO sin correlativo)
    //     + cabecera + entregas individuales + actuaciones WORM + evento documental WORM
    let numeroOficialEfectivo = doc.numero_oficial;
    if (doc.estado === 'APROBADO' && !numeroOficialEfectivo) {
      await client.query('SAVEPOINT sp_correlativo_envio');
      try {
        const anio = obtenerAnioPeru();
        const plantilla = obtenerPlantillaDocumental(doc.tipo_codigo);
        const prefijo = (plantilla?.prefijoSugerido || doc.tipo_codigo.slice(0, 8)).toUpperCase();
        const areaCod = doc.area_emisora_codigo.toUpperCase();
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `serie_doc_${doc.institucion_id}:${doc.tipo_codigo}:${areaCod}:${anio}`,
        ]);
        const serieRes = await client.query<{ serie_id?: string; ultimo_correlativo: number }>(
          `INSERT INTO sigd_doc.correlativo_serie (
             institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie, patron_nomenclatura, ultimo_correlativo
           ) VALUES ($1::uuid, $2, $3, $4, $5, '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}', 1)
           ON CONFLICT (institucion_id, tipo_codigo, area_codigo, anio, prefijo_serie)
           DO UPDATE SET ultimo_correlativo = sigd_doc.correlativo_serie.ultimo_correlativo + 1, actualizado_en = now()
           RETURNING serie_id::text, ultimo_correlativo`,
          [doc.institucion_id, doc.tipo_codigo, areaCod, anio, prefijo],
        );
        if (serieRes.rows.length === 1 && serieRes.rows[0]?.ultimo_correlativo) {
          const numCorr = Number(serieRes.rows[0].ultimo_correlativo);
          const corr = String(numCorr).padStart(4, '0');
          numeroOficialEfectivo = `${prefijo}-${anio}-${areaCod}-${corr}`;
          await client.query(
            `UPDATE sigd_doc.documento_institucional
                SET estado = 'ENTREGADO',
                    serie_id = $2::uuid,
                    numero_correlativo = $3,
                    numero_oficial = $4,
                    emitido_en = COALESCE(emitido_en, NOW()),
                    entregado_en = NOW(),
                    actualizado_en = NOW()
              WHERE documento_id = $1::uuid`,
            [documentoId, serieRes.rows[0].serie_id ?? null, numCorr, numeroOficialEfectivo],
          );
        }
        await client.query('RELEASE SAVEPOINT sp_correlativo_envio');
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT sp_correlativo_envio');
        await client.query('RELEASE SAVEPOINT sp_correlativo_envio');
      }
    }

    const insCom = await client.query<{ comunicacion_id: string; enviado_en: Date }>(
      `INSERT INTO sigd_doc.comunicacion_institucional (
         institucion_id, documento_id, version_documento, sha256_documento,
         anexos_snapshot_sha256, area_emisora_id, area_emisora_codigo, area_emisora_nombre_snapshot,
         enviado_por_usuario_id, enviado_por_nombre_snapshot, enviado_por_cargo_snapshot,
         nivel_actuacion, tipo_respaldo_emision, expediente_id, cut_referencia,
         asunto_snapshot, estado_comunicacion, es_demostracion_academica, emision_oficial,
         idempotency_key, idempotency_payload_sha256, observacion_envio
       )
       VALUES (
         $1::uuid, $2::uuid, $3, $4,
         $5, $6::uuid, $7, $8,
         $9::uuid, $10, $11,
         $12, $13, $14::uuid, $15,
         $16, 'ENVIADA', TRUE, FALSE,
         $17, $18, $19
       )
       RETURNING comunicacion_id::text, enviado_en`,
      [
        doc.institucion_id,
        documentoId,
        doc.version,
        sha256Definitivo,
        manifiestoSha256,
        areaEmisora.areaId,
        areaEmisora.codigo,
        areaEmisora.nombre,
        actor.usuarioId,
        nombreCompleto,
        actor.cargoNombre ?? 'Personal Operativo',
        politica.nivelActuacionPorDefecto,
        evalModo.tipoRespaldoEmision,
        doc.expediente_id,
        doc.cut_referencia,
        doc.asunto,
        input.idempotencyKey,
        payloadSha256,
        input.observacionEnvio?.trim() || null,
      ],
    );
    const comunicacionId = insCom.rows[0].comunicacion_id;

    for (const dest of destinatariosResueltos) {
      const requiereResp = ['PARA_RESPUESTA', 'PARA_APROBACION'].includes(dest.finalidad);
      const requiereConf =
        dest.rolDestinatario === 'PRINCIPAL' &&
        politica.requiereConformidadRemitentePorDefecto &&
        dest.finalidad !== 'PARA_CONOCIMIENTO';
      const resultadoInicial = dest.finalidad === 'PARA_CONOCIMIENTO' ? 'NO_APLICA' : 'PENDIENTE';

      const insEnt = await client.query<{ entrega_id: string }>(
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
           $8, $9, $10,
           $11, $12,
           'ENTREGADO', $13, $14::timestamptz
         )
         RETURNING entrega_id::text`,
        [
          comunicacionId,
          dest.dep.areaId,
          dest.dep.codigo,
          dest.dep.nombre,
          dest.usuarioDestinoId,
          dest.usuarioDestinoNombre,
          dest.usuarioDestinoCargo,
          dest.usuarioDestinoId !== null,
          dest.rolDestinatario,
          dest.finalidad,
          requiereResp,
          requiereConf,
          resultadoInicial,
          dest.fechaLimite,
        ],
      );

      await client.query(
        `INSERT INTO sigd_doc.comunicacion_actuacion (
           comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
           documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
           actor_area_id, detalle, metadatos
         )
         VALUES (
           $1::uuid, $2::uuid, 'ENVIO_REGISTRADO', NULL, 'ENTREGADO',
           $3::uuid, $4::uuid, $5, $6,
           $7::uuid, $8, $9::jsonb
         )`,
        [
          comunicacionId,
          insEnt.rows[0].entrega_id,
          documentoId,
          actor.usuarioId,
          nombreCompleto,
          actor.cargoNombre ?? 'Personal Operativo',
          areaEmisora.areaId,
          `Documento enviado a ${dest.dep.nombre} (${dest.rolDestinatario === 'COPIA' ? 'En copia' : ETIQUETAS_NATURALES_FINALIDAD[dest.finalidad]}).`,
          JSON.stringify({
            rolDestinatario: dest.rolDestinatario,
            finalidad: dest.finalidad,
            esDemostracionAcademica: true,
            emisionOficial: false,
            cantidadAdjuntos: adjuntos.length,
          }),
        ],
      );
    }

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'COMUNICACION_DISTRIBUIDA', $2, $2, $3, $4::uuid)`,
      [
        documentoId,
        doc.estado,
        JSON.stringify({
          comunicacionId,
          version: doc.version,
          destinatarios: destinatariosResueltos.map((d) => ({
            areaCodigo: d.dep.codigo,
            rolDestinatario: d.rolDestinatario,
            finalidad: d.finalidad,
          })),
          tipoRespaldoEmision: evalModo.tipoRespaldoEmision,
          esDemostracionAcademica: true,
          emisionOficial: false,
          anexosManifiestoSha256: manifiestoSha256,
        }),
        actor.usuarioId,
      ],
    );

    let continuidadAplicada: DistribucionDocumentoDTO['continuidadAplicada'] = null;
    const continuidadCruda = input.continuidadOrigen ?? estructura.continuidadOrigen ?? null;
    if (continuidadCruda) {
      const continuidadValidada = continuidadOrigenSchema.parse(continuidadCruda);
      continuidadAplicada = await aplicarContinuidadAlEnviar(client, {
        institucionId: doc.institucion_id,
        documentoNuevoId: documentoId,
        comunicacionNuevaId: comunicacionId,
        destinatariosNuevos: destinatariosResueltos.map((d) => ({
          areaId: d.dep.areaId,
          areaCodigo: d.dep.codigo,
          areaNombre: d.dep.nombre,
          usuarioDestinoId: d.usuarioDestinoId,
        })),
        continuidad: continuidadValidada,
        actorResuelto,
      });
    }

    // 12. Si el documento está vinculado a un expediente, incorporarlo y foliarlo de forma idempotente
    const s3KeyEfectivo =
      typeof metaPdfFirmado.s3KeyFirmado === 'string'
        ? metaPdfFirmado.s3KeyFirmado
        : doc.s3_key;
    const s3BucketEfectivo =
      typeof metaPdfFirmado.s3BucketFirmado === 'string'
        ? metaPdfFirmado.s3BucketFirmado
        : doc.s3_bucket;

    if (doc.expediente_id) {
      await incorporarDocumentoComunicacionAlExpediente(client, {
        expedienteId: doc.expediente_id,
        documentoId,
        tipoCodigo: doc.tipo_codigo,
        numeroOficial: numeroOficialEfectivo,
        asunto: doc.asunto,
        s3Bucket: s3BucketEfectivo,
        s3Key: s3KeyEfectivo,
        sha256: sha256Definitivo,
        usuarioId: actor.usuarioId,
      });
    }

    // 13. Si el funcionario confirmó explícitamente ENVIAR Y DERIVAR, ejecutar el movimiento del expediente
    //     en la MISMA transacción PostgreSQL (si falla cualquier paso, el ROLLBACK evita estados parciales).
    let derivacionAplicada: DistribucionDocumentoDTO['derivacionAplicada'] = null;
    if (input.derivarExpedienteConEnvio) {
      if (!doc.expediente_id) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'derivarExpedienteConEnvio',
              reason: 'El documento no está vinculado a ningún expediente; no puede derivar un expediente inexistente.',
            },
          ],
        });
      }
      const destinoPrincipalCoincide = destinatariosResueltos.some(
        (d) => d.rolDestinatario === 'PRINCIPAL' && d.dep.areaId === input.derivarExpedienteConEnvio!.areaDestinoId,
      );
      if (!destinoPrincipalCoincide) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'derivarExpedienteConEnvio.areaDestinoId',
              reason: 'El área destino de la derivación debe coincidir con un destinatario principal de la comunicación.',
            },
          ],
        });
      }

      const mapTipoSustento = (codigo: string): TipoDocumentoSustento => {
        const up = codigo.toUpperCase();
        if (up.startsWith('MEMORANDUM')) return 'MEMORANDO';
        if (up.startsWith('INFORME')) return 'INFORME';
        if (up.startsWith('OFICIO')) return 'OFICIO';
        if (up === 'DICTAMEN') return 'DICTAMEN';
        if (up === 'ACTA_CIERRE_ARCHIVO') return 'DOCUMENTO_CIERRE';
        if (up === 'ACTA') return 'ACTA';
        if (up.startsWith('CONSTANCIA')) return 'CONSTANCIA';
        if (up.startsWith('RESOLUCION')) return 'RESOLUCION';
        if (up.startsWith('AUTORIZACION')) return 'AUTORIZACION';
        if (up === 'OBSERVACION_DOCUMENTAL') return 'OBSERVACION';
        if (up === 'SUBSANACION_DOCUMENTAL') return 'SUBSANACION';
        return 'PROVEIDO';
      };

      const resDer = await derivarExpediente(
        client,
        doc.expediente_id,
        {
          destinos: [{ area_destino_id: input.derivarExpedienteConEnvio.areaDestinoId, es_copia: false }],
          proveido: input.derivarExpedienteConEnvio.proveido,
          tipo_documento_sustento: mapTipoSustento(doc.tipo_codigo),
          numero_documento_sustento: numeroOficialEfectivo ?? undefined,
          documento_sustento_id: documentoId,
          comunicacion_sustento_id: comunicacionId,
          idempotency_key: input.idempotencyKey,
          prioridad: input.derivarExpedienteConEnvio.prioridad ?? 'NORMAL',
          plazo_dias: input.derivarExpedienteConEnvio.plazoDias,
          instrucciones: input.derivarExpedienteConEnvio.instrucciones,
        },
        {
          usuarioActorIdOverride: actor.usuarioId,
          sustentoPrevalidado: {
            origen: 'DOCUMENTO_INSTITUCIONAL',
            documentoId,
            tipoCodigo: doc.tipo_codigo,
            numeroOficial: numeroOficialEfectivo ?? `DOC-${documentoId.slice(0, 8)}`,
            sha256: sha256Definitivo,
            s3Key: s3KeyEfectivo ?? '',
            modalidadFirma: politica.requiereFirmaDigital ? 'FIRMA_DIGITAL' : 'CONFIRMACION_AUTENTICADA',
          },
        },
      );

      derivacionAplicada = {
        derivacionId: resDer.derivacionId,
        nuevoEstado: resDer.nuevoEstado,
        areaDestinoId: input.derivarExpedienteConEnvio.areaDestinoId,
        documentoSustentoId: documentoId,
        numeroDocumentoSustento: numeroOficialEfectivo ?? null,
      };
    }

    const resultado = await obtenerDistribucionPorId(client, comunicacionId);
    await client.query('COMMIT');
    return {
      ...resultado,
      ...(continuidadAplicada ? { continuidadAplicada } : {}),
      ...(derivacionAplicada ? { derivacionAplicada } : {}),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function obtenerDistribucionPorId(
  db: Conexion,
  comunicacionId: string,
): Promise<DistribucionDocumentoDTO> {
  const comRes = await db.query<{
    comunicacion_id: string;
    documento_id: string;
    version_documento: number;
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
  }>(
    `SELECT ci.comunicacion_id::text, ci.documento_id::text, ci.version_documento,
            ci.area_emisora_id::text, ci.area_emisora_codigo, ci.area_emisora_nombre_snapshot,
            ci.enviado_por_usuario_id::text, ci.enviado_por_nombre_snapshot, ci.enviado_por_cargo_snapshot,
            ci.nivel_actuacion, ci.tipo_respaldo_emision, ci.expediente_id::text, ci.cut_referencia,
            ci.asunto_snapshot, ci.estado_comunicacion, ci.es_demostracion_academica, ci.emision_oficial,
            ci.observacion_envio, ci.enviado_en,
            (SELECT COUNT(*)::text
               FROM sigd_doc.documento_institucional_adjunto adj
              WHERE adj.documento_id = ci.documento_id
                AND adj.version_documento = ci.version_documento
                AND adj.eliminado_en IS NULL) AS cantidad_adjuntos
       FROM sigd_doc.comunicacion_institucional ci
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
    creado_en: Date;
  }>(
    `SELECT entrega_id::text, area_destino_id::text, area_destino_codigo, area_destino_nombre_snapshot,
            usuario_destino_id::text, usuario_destino_nombre_snapshot, usuario_destino_cargo_snapshot,
            es_envio_nominado, rol_destinatario, finalidad, estado_destinatario, fecha_limite, creado_en
       FROM sigd_doc.comunicacion_destinatario
      WHERE comunicacion_id = $1::uuid
      ORDER BY (rol_destinatario = 'PRINCIPAL') DESC, area_destino_codigo ASC`,
    [comunicacionId],
  );

  return {
    comunicacionId: c.comunicacion_id,
    documentoId: c.documento_id,
    versionDocumento: Number(c.version_documento),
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
    entregas: entRes.rows.map((e) => ({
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
    })),
  };
}

/**
 * Verifica autorización de lectura/descarga sobre un documento y sus anexos/distribuciones,
 * contemplando remitente, destinatario real en comunicacion_destinatario o auditoría explícita
 * (NUNCA otorga acceso por EXPEDIENTE_LEER global).
 */
export async function verificarAccesoDocumentoOComunicacion(
  db: Conexion,
  documentoId: string,
  actor: ActorComunicacionContexto,
  facultad: 'RECIBIR' | 'DESCARGAR_DOCUMENTO' | 'DESCARGAR_ANEXO' = 'RECIBIR',
): Promise<{
  documentoId: string;
  tipoCodigo: string;
  areaEmisoraId: string;
  creadoPor: string;
  version: number;
}> {
  const docRes = await db.query<{
    documento_id: string;
    tipo_codigo: string;
    creado_por: string;
    version: number;
    numero_oficial: string | null;
    area_emisora_id: string | null;
    preparacion_json: string | null;
  }>(
    `SELECT d.documento_id::text, d.tipo_codigo, d.creado_por::text, d.version, d.numero_oficial,
            a.area_id::text AS area_emisora_id,
            (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
              WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
              ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
       FROM sigd_doc.documento_institucional d
       LEFT JOIN sigd_org.area a ON UPPER(a.codigo) = UPPER(d.area_emisora_codigo) AND a.vigente = TRUE
      WHERE d.documento_id = $1::uuid
      LIMIT 1`,
    [documentoId],
  );
  if (docRes.rows.length !== 1) {
    throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
  }
  const d = docRes.rows[0];
  const areaEmisoraId = d.area_emisora_id ?? '00000000-0000-0000-0000-000000000000';
  const esSintetico = esDocumentoSinteticoDemo(d.numero_oficial, d.preparacion_json);

  // Buscar si el actor tiene alguna entrega real asociada a este documento
  const entRes = await db.query<{
    area_destino_id: string;
    usuario_destino_id: string | null;
    es_envio_nominado: boolean;
    rol_destinatario: RolDestinatario;
    estado_destinatario: EstadoDestinatario;
  }>(
    `SELECT cd.area_destino_id::text, cd.usuario_destino_id::text,
            cd.es_envio_nominado, cd.rol_destinatario, cd.estado_destinatario
       FROM sigd_doc.comunicacion_destinatario cd
       JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
      WHERE ci.documento_id = $1::uuid
        AND (
          ($2::uuid IS NOT NULL AND cd.area_destino_id = $2::uuid)
          OR cd.usuario_destino_id = $3::uuid
        )
      ORDER BY (cd.usuario_destino_id = $3::uuid) DESC NULLS LAST, cd.creado_en DESC
      LIMIT 1`,
    [documentoId, actor.areaActivaId, actor.usuarioId],
  );

  const entregaMatch = entRes.rows[0]
    ? {
        areaDestinoId: entRes.rows[0].area_destino_id,
        usuarioDestinoId: entRes.rows[0].usuario_destino_id,
        esEnvioNominado: Boolean(entRes.rows[0].es_envio_nominado),
        rolDestinatario: entRes.rows[0].rol_destinatario,
        estadoDestinatario: entRes.rows[0].estado_destinatario,
      }
    : null;

  const evalAuth = evaluarAutorizacionComunicacion(actor, facultad, {
    tipoCodigo: d.tipo_codigo,
    areaEmisoraId,
    creadoPorUsuarioId: d.creado_por,
    entregaDestino: entregaMatch,
    esDocumentoSinteticoDemo: esSintetico,
  });

  if (!evalAuth.autorizado) {
    throw new ForbiddenError({
      message: evalAuth.detalle,
      detail: `${evalAuth.detalle} [${evalAuth.codigoMotivo}]`,
    });
  }

  return {
    documentoId: d.documento_id,
    tipoCodigo: d.tipo_codigo,
    areaEmisoraId,
    creadoPor: d.creado_por,
    version: Number(d.version),
  };
}

export async function consultarDistribucionesDocumento(
  pool: Pool,
  documentoId: string,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<DistribucionDocumentoDTO[]> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  await verificarAccesoDocumentoOComunicacion(pool, documentoId, actorResuelto.actor, 'RECIBIR');

  const idsRes = await pool.query<{ comunicacion_id: string }>(
    `SELECT comunicacion_id::text
       FROM sigd_doc.comunicacion_institucional
      WHERE documento_id = $1::uuid
      ORDER BY enviado_en DESC`,
    [documentoId],
  );

  const resultados: DistribucionDocumentoDTO[] = [];
  for (const row of idsRes.rows) {
    resultados.push(await obtenerDistribucionPorId(pool, row.comunicacion_id));
  }
  return resultados;
}
