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
  deduplicarDestinatarios,
  detectarEsquemaM42,
  exigirMigracion42Aplicada,
  formatearNumeroOficial,
  generarVistaPreviaDocumentoPdf,
  obtenerContextoAutomaticoDocumento,
  obtenerPoliticaPorTipoDocumental,
  validarTransicionCicloDocumental,
  type ActorEdicionDocumento,
  type DocumentoElaboradoDTO,
  type EstadoCicloDocumental,
} from './documentosEditor.service.js';
import { obtenerPlantillaDocumental } from './plantillasCatalogo.js';
import { obtenerDetallePlantillaVersionada } from './plantillasAdmin.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  construirUrlVerificacionPublica,
  generarCvdUnicoSeguro,
  generarQrVerificacionPng,
} from './cvdGenerator.service.js';
import { congelarAdjuntosVersionDocumental } from './documentoAdjuntos.service.js';
import { listarItemsSolicitudDocumento } from './documentoItems.service.js';
import {
  consultarContextoDemoAutorizadoEnBd,
  esEntornoOficialInstitucional,
  esModoDemoMultiDnieHabilitado,
  validarAutorizacionDemoEnPreparacion,
} from './politicaModalidadFirma.service.js';
import { obtenerAnioPeru } from '../../shared/utils/fechaPeru.js';

type Conexion = Pool | PoolClient;

export type CategoriaBandejaDocumental =
  | 'ACTIVOS'
  | 'TODOS'
  | 'RECIBIDOS'
  | 'ENVIADOS'
  | 'MIS_BORRADORES'
  | 'PENDIENTES_REVISION'
  | 'OBSERVADOS'
  | 'APROBADOS'
  | 'PENDIENTES_FIRMA'
  | 'EN_FIRMA_OTROS'
  | 'FIRMAS_INCIDENCIAS'
  | 'EMITIDOS'
  | 'ANULADOS_DESCARTADOS';

export type CategoriaDocumentalContexto =
  | 'COMUNICACION_INTERNA'
  | 'VINCULADO_TRAMITE'
  | 'COMUNICACION_EXTERNA';

export interface AccionesDocumentoDTO {
  ver: boolean;
  editar: boolean;
  enviarRevision: boolean;
  observar: boolean;
  aprobar: boolean;
  prepararFirma: boolean;
  firmarConDnie: boolean;
  anularDocumento: boolean;
  verPdfFirmado: boolean;
  descargarPdf: boolean;
  verHistorial: boolean;
  descartarBorrador: boolean;
}

export interface FirmantePlanDTO {
  orden: number;
  rolEsperado: string;
  usuarioId: string;
  nombre: string;
  cargo: string;
  areaCodigo: string;
  obligatorio: boolean;
  estadoFirma: 'PENDIENTE' | 'FIRMADO';
  tipoAutoridad: 'DIRECTOR' | 'TITULAR' | 'ENCARGADO' | 'DELEGADO' | 'OPERATIVO_COMPETENTE';
  motivo?: string;
}

export interface ObservacionDocumentalDTO {
  eventoId: string;
  fecha: string;
  autorId: string;
  autorNombre: string;
  autorCargo: string;
  motivo: string;
  versionObservada: number;
}

export interface AprobacionVersionDTO {
  versionAprobada: number;
  sha256Contenido: string;
  plantillaCodigo: string;
  plantillaVersion: number;
  aprobadorId: string;
  aprobadorNombre: string;
  aprobadorCargo: string;
  aprobadoEn: string;
  comentario: string | null;
}

export interface PreparacionFirmaDTO {
  documentoId: string;
  versionAprobada: number;
  numeroOficial: string;
  numeroCorrelativo: number;
  serieAnio: number;
  prefijoSerie: string;
  cvd?: string;
  urlVerificacionPublica?: string;
  sha256Pdf: string;
  s3Bucket: string;
  s3Key: string;
  estado: string;
  esPruebaSintetica: boolean;
  emisionInstitucionalValida: boolean;
  plantillaOficial: boolean;
  plantillaVersion: number;
  firmantes: FirmantePlanDTO[];
  firmasPendientes: number;
  reintentoIdempotente: boolean;
  preparadoEn: string;
}

export type EstadoFirmaResumenDTO =
  | 'SIN_PLAN'
  | 'PENDIENTE_FIRMA'
  | 'FIRMA_PARCIAL'
  | 'FIRMADO';

export interface DocumentoBandejaItemDTO extends DocumentoElaboradoDTO {
  creadoPor: string | null;
  creadorNombre: string | null;
  categoriaDocumental: CategoriaDocumentalContexto;
  plantillaVersion: number;
  sha256Pdf: string | null;
  s3Key: string | null;
  firmasRequeridas: number;
  firmantesPendientes: number;
  firmasCompletadas: number;
  estadoFirmaResumen: EstadoFirmaResumenDTO;
  firmaTecnicaCompletada: boolean;
  emisionOficialBloqueada: boolean;
  siguienteFirmanteCargo: string | null;
  siguienteFirmanteNombre: string | null;
  pendienteDeMiFirma: boolean;
  yaFirmeDocumento: boolean;
  tienePdfFirmado: boolean;
  accionesPermitidas: AccionesDocumentoDTO;
}

export interface ContadoresBandejaDTO {
  activos: number;
  todos: number;
  recibidos: number;
  enviados: number;
  misBorradores: number;
  pendientesRevision: number;
  observados: number;
  aprobados: number;
  pendientesFirma: number;
  enFirmaOtros: number;
  firmasIncidencias: number;
  emitidos: number;
  anuladosDescartados: number;
}

export interface RespuestaBandejaDocumentalDTO {
  esquemaM42Disponible: boolean;
  documentos: DocumentoBandejaItemDTO[];
  contadores: ContadoresBandejaDTO;
  paginacion: {
    pagina: number;
    limite: number;
    total: number;
    totalPaginas: number;
  };
}

export interface ActorFlujoDocumental extends ActorEdicionDocumento {
  roles: string[];
  permisos: string[];
  puedeRevisar: boolean;
  puedeAprobar: boolean;
  puedePrepararFirma: boolean;
  puedeFirmar?: boolean;
  puedeAnular?: boolean;
  accesoGlobalAnulacion?: boolean;
  areaId?: string | null;
}

export const enviarRevisionSchema = z.object({
  revisorId: z.string().uuid().optional().nullable(),
  comentario: z.string().trim().max(400).optional(),
}).strict();

export const observarDocumentoSchema = z.object({
  motivo: z.string().trim().min(10, 'El motivo de observación es obligatorio (mínimo 10 caracteres).').max(1000),
}).strict();

export const aprobarDocumentoSchema = z.object({
  comentario: z.string().trim().max(400).optional(),
  versionEsperada: z.number().int().positive().optional(),
}).strict();

export const prepararFirmaSchema = z.object({
  anio: z.number().int().min(2020).max(2100).optional(),
  prefijoSerie: z.string().trim().min(2).max(40).optional(),
  patronNomenclatura: z.string().trim().min(5).max(120).optional(),
  modoPruebaSintetica: z.boolean().optional(),
  esModoDemoDnie: z.boolean().optional(),
}).strict();

export const bandejaQuerySchema = z.object({
  categoria: z.enum([
    'ACTIVOS',
    'TODOS',
    'RECIBIDOS',
    'ENVIADOS',
    'MIS_BORRADORES',
    'PENDIENTES_REVISION',
    'OBSERVADOS',
    'APROBADOS',
    'PENDIENTES_FIRMA',
    'EN_FIRMA_OTROS',
    'FIRMAS_INCIDENCIAS',
    'EMITIDOS',
    'ANULADOS_DESCARTADOS',
  ]).optional().default('ACTIVOS'),
  categoriaDocumental: z.enum([
    'COMUNICACION_INTERNA',
    'VINCULADO_TRAMITE',
    'COMUNICACION_EXTERNA',
  ]).optional(),
  busqueda: z.string().trim().max(160).optional(),
  tipoCodigo: z.string().trim().max(60).optional(),
  estado: z.string().trim().max(40).optional(),
  areaCodigo: z.string().trim().max(40).optional(),
  redactorId: z.string().uuid().optional(),
  expediente: z.string().trim().max(60).optional(),
  fechaDesde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  fechaHasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  orden: z.enum(['actualizado_desc', 'actualizado_asc', 'fecha_desc', 'fecha_asc', 'asunto_asc']).optional().default('actualizado_desc'),
  pagina: z.coerce.number().int().min(1).max(500).optional().default(1),
  limite: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export function calcularHashContenidoDocumento(row: Record<string, unknown>, metaJson?: Record<string, unknown>): string {
  const canonico = {
    tipoCodigo: String(row.tipo_codigo ?? ''),
    areaEmisoraCodigo: String(row.area_emisora_codigo ?? ''),
    destinatario: String(row.destinatario ?? ''),
    cargoDestinatario: row.cargo_destinatario ? String(row.cargo_destinatario) : null,
    destinatariosMultiples: Array.isArray(row.destinatarios_multiples)
      ? deduplicarDestinatarios(row.destinatarios_multiples.map(String))
      : [],
    asunto: String(row.asunto ?? ''),
    referencia: row.referencia ? String(row.referencia) : null,
    cutReferencia: row.cut_referencia ? String(row.cut_referencia) : null,
    cuerpo: String(row.cuerpo ?? ''),
    antecedentes: row.antecedentes ? String(row.antecedentes) : null,
    conclusiones: row.conclusiones ? String(row.conclusiones) : null,
    camposEspecificos: metaJson?.camposEspecificos ?? {},
    anexos: Array.isArray(metaJson?.anexos) ? metaJson.anexos : [],
    plantillaVersion: Number(metaJson?.plantillaVersion ?? 1),
  };
  return createHash('sha256').update(JSON.stringify(canonico)).digest('hex');
}

function parseJsonSeguro(texto: unknown): Record<string, unknown> {
  if (typeof texto !== 'string' || !texto.trim().startsWith('{')) return {};
  try {
    const parsed = JSON.parse(texto);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function verificarAutoridadActivaParaAccion(
  db: Conexion,
  actorId: string,
  tipoCodigo: string,
  areaDocumento: string,
  accion: 'REVISAR' | 'APROBAR',
): Promise<{
  nombre: string;
  cargo: string;
  areaCodigo: string;
  roles: string[];
  esDirector: boolean;
  esAutoridadArea: boolean;
}> {
  const res = await db.query<{
    activo: boolean;
    nombre: string;
    cargo: string | null;
    area_codigo: string | null;
    roles: string[] | null;
    es_encargado_dg: boolean;
    es_autoridad_area: boolean;
  }>(
    `SELECT u.activo,
            COALESCE(pn.nombre_completo, u.usuario) AS nombre,
            COALESCE(
              (SELECT c.nombre FROM sigd_org.asignacion_personal ap JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
                WHERE ap.id_usuario = u.id_usuario AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                ORDER BY ap.vigente_desde DESC LIMIT 1),
              (SELECT rs2.nombre FROM sigd_org.usuario_rol ur2 JOIN sigd_org.rol_sistema rs2 ON rs2.rol_id = ur2.rol_id
                WHERE ur2.id_usuario = u.id_usuario AND (ur2.vigente_hasta IS NULL OR ur2.vigente_hasta > NOW())
                ORDER BY ur2.vigente_desde DESC LIMIT 1),
              'Personal Operativo'
            ) AS cargo,
            COALESCE(
              (SELECT a2.codigo FROM sigd_org.asignacion_personal ap JOIN sigd_org.area a2 ON a2.area_id = ap.area_id
                WHERE ap.id_usuario = u.id_usuario AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
                ORDER BY ap.vigente_desde DESC LIMIT 1),
              (SELECT a3.codigo FROM sigd_org.usuario_rol ur3 JOIN sigd_org.area a3 ON a3.area_id = ur3.area_id
                WHERE ur3.id_usuario = u.id_usuario AND (ur3.vigente_hasta IS NULL OR ur3.vigente_hasta > NOW()) AND ur3.area_id IS NOT NULL
                ORDER BY ur3.vigente_desde DESC LIMIT 1),
              'GENERAL'
            ) AS area_codigo,
            (SELECT ARRAY_AGG(DISTINCT rs.codigo)
               FROM sigd_org.usuario_rol ur
               JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
              WHERE ur.id_usuario = u.id_usuario
                AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
            ) AS roles,
            (
              EXISTS (
                SELECT 1 FROM sigd_org.encargatura_despacho ed
                 WHERE ed.usuario_id = u.id_usuario AND ed.vigente = TRUE AND ed.revocado_en IS NULL
                   AND ed.inicio <= NOW() AND (ed.fin IS NULL OR ed.fin >= NOW())
              ) OR EXISTS (
                SELECT 1 FROM sigd_org.delegacion_facultad df
                 WHERE df.usuario_delegado_id = u.id_usuario AND df.estado = 'ACTIVA' AND df.revocado_en IS NULL
                   AND df.vigente_desde <= NOW() AND (df.vigente_hasta IS NULL OR df.vigente_hasta >= NOW())
              )
            ) AS es_encargado_dg,
            (
              EXISTS (
                SELECT 1 FROM sigd_org.unidad_responsable urp
                  JOIN sigd_org.area a ON a.area_id = urp.area_id
                 WHERE urp.id_usuario = u.id_usuario AND UPPER(a.codigo) = UPPER($2)
                   AND urp.revocado_en IS NULL AND urp.vigente_desde <= NOW()
                   AND (urp.vigente_hasta IS NULL OR urp.vigente_hasta >= NOW())
              ) OR EXISTS (
                SELECT 1 FROM sigd_org.unidad_encargatura ue
                  JOIN sigd_org.area a ON a.area_id = ue.area_id
                 WHERE ue.id_usuario_encargado = u.id_usuario AND UPPER(a.codigo) = UPPER($2)
                   AND ue.estado_registro = 'ACTIVA' AND ue.revocado_en IS NULL
                   AND ue.fecha_inicio <= NOW() AND (ue.fecha_fin IS NULL OR ue.fecha_fin >= NOW())
              ) OR EXISTS (
                SELECT 1 FROM sigd_org.usuario_rol ur
                  JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
                  LEFT JOIN sigd_org.area a ON a.area_id = ur.area_id
                 WHERE ur.id_usuario = u.id_usuario
                   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
                   AND rs.codigo IN ('DIRECTOR', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO')
                   AND (ur.area_id IS NULL OR UPPER(a.codigo) = UPPER($2))
              )
            ) AS es_autoridad_area
       FROM sigd_auth.cuenta_usuario u
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
      WHERE u.id_usuario = $1::uuid
      LIMIT 1`,
    [actorId, areaDocumento],
  );

  const row = res.rows[0];
  const roles = Array.isArray(row?.roles) ? row.roles.map(String) : [];
  if (!row || !row.activo || roles.length === 0) {
    throw new AppError({
      status: 403,
      code: 'AUTORIDAD_NO_VIGENTE',
      message: 'La autoridad institucional se encuentra cesada, inactiva o sin rol vigente en Organicore.',
    });
  }

  const esDirector = roles.includes('DIRECTOR') || Boolean(row.es_encargado_dg);
  const politica = obtenerPoliticaPorTipoDocumental(tipoCodigo);
  const rolesConFacultadRevision = ['DIRECTOR', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO'];
  const tieneRolRevisar = esDirector || roles.some((r) => rolesConFacultadRevision.includes(r));

  if (accion === 'REVISAR') {
    if (!tieneRolRevisar || (!esDirector && !row.es_autoridad_area)) {
      throw new ForbiddenError({
        detail: `No cuenta con facultad vigente para revisar u observar documentos de la unidad orgánica ${areaDocumento}.`,
      });
    }
  } else if (accion === 'APROBAR') {
    if (politica.claseDocumental === 'ACTO_RESOLUTIVO' && !esDirector) {
      throw new ForbiddenError({
        detail: `El tipo documental ${tipoCodigo} es un acto resolutivo cuya aprobación compete exclusivamente a Dirección General (o encargado/delegado vigente).`,
      });
    }
    if (!esDirector && (!tieneRolRevisar || !row.es_autoridad_area)) {
      throw new ForbiddenError({
        detail: `No cuenta con autoridad competente vigente en la unidad ${areaDocumento} para aprobar ${tipoCodigo}.`,
      });
    }
  }

  return {
    nombre: row.nombre,
    cargo: row.cargo ?? 'Autoridad Institucional',
    areaCodigo: row.area_codigo ?? 'GENERAL',
    roles,
    esDirector,
    esAutoridadArea: Boolean(row.es_autoridad_area),
  };
}

export async function enviarDocumentoARevision(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<{ documentoId: string; estado: EstadoCicloDocumental; version: number; sha256Contenido: string }> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const datos = enviarRevisionSchema.parse(payloadRaw ?? {});
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT d.*,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
                ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json
         FROM sigd_doc.documento_institucional d
        WHERE d.documento_id = $1::uuid
        FOR UPDATE OF d`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    const row = cur.rows[0];
    if (!actorCtx?.accesoGlobal && String(row.creado_por) !== actorId) {
      throw new ForbiddenError({ detail: 'Solo el redactor del borrador o una autoridad global puede enviarlo a revisión.' });
    }
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, String(row.expediente_id), 'enviar a revisión un documento de');
    }

    const estadoActual = String(row.estado) as EstadoCicloDocumental;
    validarTransicionCicloDocumental(String(row.tipo_codigo), estadoActual, 'EN_REVISION');

    const meta = parseJsonSeguro(row.estructura_json);
    const sha256Contenido = calcularHashContenidoDocumento(row, meta);
    const versionActual = Number(row.version ?? 1);

    await client.query(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'EN_REVISION',
              revisado_por = COALESCE($2::uuid, revisado_por),
              actualizado_en = now()
        WHERE documento_id = $1::uuid`,
      [documentoId, datos.revisorId ?? null],
    );

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'ENVIADO_A_REVISION', $2, 'EN_REVISION', $3, $4::uuid)`,
      [
        documentoId,
        estadoActual,
        JSON.stringify({
          versionEnviada: versionActual,
          sha256Contenido,
          revisorDesignadoId: datos.revisorId ?? row.revisado_por ?? null,
          comentario: datos.comentario ?? 'Enviado a revisión institucional',
        }),
        actorId,
      ],
    );

    await client.query('COMMIT');
    return { documentoId, estado: 'EN_REVISION', version: versionActual, sha256Contenido };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function observarDocumentoInstitucional(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorId: string,
): Promise<{ documentoId: string; estado: EstadoCicloDocumental; observacion: ObservacionDocumentalDTO }> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const { motivo } = observarDocumentoSchema.parse(payloadRaw);
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT * FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid FOR UPDATE`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    const row = cur.rows[0];
    const estadoActual = String(row.estado) as EstadoCicloDocumental;
    const tipoCodigo = String(row.tipo_codigo);
    const areaDoc = String(row.area_emisora_codigo ?? 'GENERAL');

    const autoridad = await verificarAutoridadActivaParaAccion(client, actorId, tipoCodigo, areaDoc, 'REVISAR');
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, String(row.expediente_id), 'observar un documento de');
    }
    validarTransicionCicloDocumental(tipoCodigo, estadoActual, 'OBSERVADO');

    const versionObservada = Number(row.version ?? 1);
    await client.query(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'OBSERVADO',
              revisado_por = $2::uuid,
              actualizado_en = now()
        WHERE documento_id = $1::uuid`,
      [documentoId, actorId],
    );

    const payloadEvento = {
      motivo,
      versionObservada,
      autorId: actorId,
      autorNombre: autoridad.nombre,
      autorCargo: autoridad.cargo,
      fecha: new Date().toISOString(),
    };
    const evRes = await client.query<{ evento_id: string; creado_en: string }>(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'OBSERVACION_DOCUMENTAL', $2, 'OBSERVADO', $3, $4::uuid)
       RETURNING evento_id::text, creado_en::text`,
      [documentoId, estadoActual, JSON.stringify(payloadEvento), actorId],
    );

    await client.query('COMMIT');
    return {
      documentoId,
      estado: 'OBSERVADO',
      observacion: {
        eventoId: evRes.rows[0].evento_id,
        fecha: evRes.rows[0].creado_en,
        autorId: actorId,
        autorNombre: autoridad.nombre,
        autorCargo: autoridad.cargo,
        motivo,
        versionObservada,
      },
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function aprobarDocumentoInstitucional(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorId: string,
): Promise<{ documentoId: string; estado: EstadoCicloDocumental; aprobacion: AprobacionVersionDTO }> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const { comentario, versionEsperada } = aprobarDocumentoSchema.parse(payloadRaw ?? {});
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<Record<string, unknown>>(
      `SELECT d.*,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
                ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json
         FROM sigd_doc.documento_institucional d
        WHERE d.documento_id = $1::uuid
        FOR UPDATE OF d`,
      [documentoId],
    );
    if (cur.rows.length !== 1) throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    const row = cur.rows[0];
    const estadoActual = String(row.estado) as EstadoCicloDocumental;
    const tipoCodigo = String(row.tipo_codigo);
    const areaDoc = String(row.area_emisora_codigo ?? 'GENERAL');
    const versionActual = Number(row.version ?? 1);

    if (versionEsperada !== undefined && versionEsperada !== versionActual) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA_APROBACION',
        detail: `El documento cambió durante la revisión (versión esperada v${versionEsperada}, vigente v${versionActual}). Revise la versión actualizada antes de aprobar.`,
      });
    }

    const autoridad = await verificarAutoridadActivaParaAccion(client, actorId, tipoCodigo, areaDoc, 'APROBAR');
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, String(row.expediente_id), 'aprobar un documento de');
    }
    validarTransicionCicloDocumental(tipoCodigo, estadoActual, 'APROBADO');

    const meta = parseJsonSeguro(row.estructura_json);
    const sha256Contenido = calcularHashContenidoDocumento(row, meta);
    const plantillaVersion = Number(meta.plantillaVersion ?? 1);
    const aprobadoEn = new Date().toISOString();

    await client.query(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'APROBADO',
              aprobado_por = $2::uuid,
              aprobado_en = now(),
              actualizado_en = now()
        WHERE documento_id = $1::uuid`,
      [documentoId, actorId],
    );

    const aprobacion: AprobacionVersionDTO = {
      versionAprobada: versionActual,
      sha256Contenido,
      plantillaCodigo: tipoCodigo,
      plantillaVersion,
      aprobadorId: actorId,
      aprobadorNombre: autoridad.nombre,
      aprobadorCargo: autoridad.cargo,
      aprobadoEn,
      comentario: comentario ?? null,
    };

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'APROBACION_VERSION', $2, 'APROBADO', $3, $4::uuid)`,
      [documentoId, estadoActual, JSON.stringify(aprobacion), actorId],
    );

    await client.query('COMMIT');
    return { documentoId, estado: 'APROBADO', aprobacion };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface ProgramaCoordinacionMapa {
  areaCodigo: string;
  sigla: string;
  nombre: string;
  patrones: readonly RegExp[];
}

export const PROGRAMAS_ESTUDIO_COORDINACION_11: readonly ProgramaCoordinacionMapa[] = [
  {
    areaCodigo: 'COORD_AOT',
    sigla: 'AOT',
    nombre: 'Administración de Operaciones Turísticas',
    patrones: [/\bCOORD_AOT\b/i, /\bAOT\b/i, /operaciones\s+tur[ií]sticas/i, /turismo/i],
  },
  {
    areaCodigo: 'COORD_ASAD',
    sigla: 'ASAD',
    nombre: 'Asistencia Administrativa',
    patrones: [/\bCOORD_ASAD\b/i, /\bASAD\b/i, /asistencia\s+administrativa/i],
  },
  {
    areaCodigo: 'COORD_CCIV',
    sigla: 'CCIV',
    nombre: 'Construcción Civil',
    patrones: [/\bCOORD_CCIV\b/i, /\bCCIV\b/i, /construcci[oó]n\s+civil/i],
  },
  {
    areaCodigo: 'COORD_CONT',
    sigla: 'CONT',
    nombre: 'Contabilidad',
    patrones: [/\bCOORD_CONT\b/i, /\bCONT\b/i, /\bcontabilidad\b/i],
  },
  {
    areaCodigo: 'COORD_DSI',
    sigla: 'DSI',
    nombre: 'Desarrollo de Sistemas de Información',
    patrones: [/\bCOORD_DSI\b/i, /\bDSI\b/i, /desarrollo\s+de\s+sistemas(?:\s+de\s+informaci[oó]n)?/i, /computaci[oó]n\s+e\s+inform[aá]tica/i],
  },
  {
    areaCodigo: 'COORD_EIND',
    sigla: 'EIND',
    nombre: 'Electricidad Industrial',
    patrones: [/\bCOORD_EIND\b/i, /\bEIND\b/i, /electricidad\s+industrial/i],
  },
  {
    areaCodigo: 'COORD_ENF',
    sigla: 'ENF',
    nombre: 'Enfermería Técnica',
    patrones: [/\bCOORD_ENF\b/i, /\bENF\b/i, /enfermer[ií]a\s+t[eé]cnica/i, /\benfermer[ií]a\b/i],
  },
  {
    areaCodigo: 'COORD_GAD',
    sigla: 'GAD',
    nombre: 'Gestión Administrativa',
    patrones: [/\bCOORD_GAD\b/i, /\bGAD\b/i, /gesti[oó]n\s+administrativa/i],
  },
  {
    areaCodigo: 'COORD_MAUT',
    sigla: 'MAUT',
    nombre: 'Mecatrónica Automotriz',
    patrones: [/\bCOORD_MAUT\b/i, /\bMAUT\b/i, /mecatr[oó]nica\s+automotriz/i, /mec[aá]nica\s+automotriz/i],
  },
  {
    areaCodigo: 'COORD_MFOR',
    sigla: 'MFOR',
    nombre: 'Manejo Forestal',
    patrones: [/\bCOORD_MFOR\b/i, /\bMFOR\b/i, /manejo\s+forestal/i],
  },
  {
    areaCodigo: 'COORD_PAGR',
    sigla: 'PAGR',
    nombre: 'Producción Agropecuaria',
    patrones: [/\bCOORD_PAGR\b/i, /\bPAGR\b/i, /producci[oó]n\s+agropecuaria/i],
  },
];

export function resolverCoordinacionProgramaPorTexto(
  texto: string | null | undefined,
): { areaCodigo: string; sigla: string; programaNombre: string } | null {
  const limpio = (texto ?? '').trim();
  if (!limpio) return null;
  for (const prog of PROGRAMAS_ESTUDIO_COORDINACION_11) {
    if (prog.patrones.some((re) => re.test(limpio))) {
      return { areaCodigo: prog.areaCodigo, sigla: prog.sigla, programaNombre: prog.nombre };
    }
  }
  return null;
}

export interface ContextoCertificadoEstudiosFirmantes {
  expedienteId?: string | null;
  programaAreaCodigo?: string | null;
  cargoDestinatario?: string | null;
  asunto?: string | null;
  cuerpo?: string | null;
  antecedentes?: string | null;
  camposEspecificos?: Record<string, string> | null;
}

async function resolverAreaCoordinacionCertificadoEstudios(
  db: Conexion,
  areaCodigo: string,
  firmanteDesignadoId: string | null,
  ctx?: ContextoCertificadoEstudiosFirmantes,
): Promise<{ areaCodigo: string; programaNombre: string }> {
  // 1. Prioridad máxima: expediente TUPA vinculado (programa_estudio -> area de coordinación)
  if (ctx?.expedienteId && z.string().uuid().safeParse(ctx.expedienteId).success) {
    const expProgRes = await db
      .query<{
        coord_area_codigo: string | null;
        programa_codigo: string | null;
        programa_nombre: string | null;
        cert_programa: string | null;
        exp_asunto: string | null;
      }>(
        `SELECT a_coord.codigo AS coord_area_codigo,
                pe.codigo AS programa_codigo,
                pe.nombre AS programa_nombre,
                (SELECT c.programa_estudios
                   FROM sigd_doc.certificado_estudios_superiores c
                  WHERE c.expediente_id = e.expediente_id AND c.estado <> 'ANULADO'
                  ORDER BY c.creado_en DESC LIMIT 1) AS cert_programa,
                e.asunto AS exp_asunto
           FROM sigd_doc.expediente e
           LEFT JOIN sigd_tra.expediente te ON te.expediente_id = e.expediente_id
           LEFT JOIN sigd_org.programa_estudio pe
             ON pe.programa_id = COALESCE(e.programa_id, te.programa_id) AND pe.vigente = TRUE
           LEFT JOIN sigd_org.area a_coord
             ON a_coord.programa_id = pe.programa_id AND a_coord.vigente = TRUE
          WHERE e.expediente_id = $1::uuid
          LIMIT 1`,
        [ctx.expedienteId],
      )
      .catch(() => ({
        rows: [] as Array<{
          coord_area_codigo: string | null;
          programa_codigo: string | null;
          programa_nombre: string | null;
          cert_programa: string | null;
          exp_asunto: string | null;
        }>,
      }));
    const ep = expProgRes.rows[0];
    if (ep?.coord_area_codigo && ep.coord_area_codigo.toUpperCase().startsWith('COORD_')) {
      return {
        areaCodigo: ep.coord_area_codigo.toUpperCase(),
        programaNombre: ep.programa_nombre || ep.programa_codigo || ep.coord_area_codigo,
      };
    }
    const porExp =
      resolverCoordinacionProgramaPorTexto(ep?.programa_nombre) ??
      resolverCoordinacionProgramaPorTexto(ep?.programa_codigo) ??
      resolverCoordinacionProgramaPorTexto(ep?.cert_programa) ??
      resolverCoordinacionProgramaPorTexto(ep?.exp_asunto);
    if (porExp) {
      return { areaCodigo: porExp.areaCodigo, programaNombre: porExp.programaNombre };
    }
  }

  // 2. Área emisora explícita (si el documento ya nace en una COORD_*), metadatos o campos del documento
  const candidatosTexto = [
    ctx?.programaAreaCodigo,
    areaCodigo.toUpperCase().startsWith('COORD_') ? areaCodigo : null,
    ctx?.camposEspecificos?.programaEstudios,
    ctx?.camposEspecificos?.programa,
    ctx?.cargoDestinatario,
    ctx?.asunto,
    ctx?.antecedentes,
    ctx?.cuerpo,
  ];
  for (const candidato of candidatosTexto) {
    const match = resolverCoordinacionProgramaPorTexto(candidato);
    if (match) {
      return { areaCodigo: match.areaCodigo, programaNombre: match.programaNombre };
    }
  }

  // 3. Si el firmante designado explícitamente pertenece a una de las 11 áreas COORD_*
  if (firmanteDesignadoId && z.string().uuid().safeParse(firmanteDesignadoId).success) {
    const fCoordRes = await db
      .query<{ area_codigo: string; area_nombre: string | null }>(
        `SELECT a.codigo AS area_codigo, a.nombre AS area_nombre
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.area a ON a.area_id = ur.area_id AND a.vigente = TRUE
          WHERE ur.id_usuario = $1::uuid
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
            AND UPPER(a.codigo) LIKE 'COORD_%'
          LIMIT 1`,
        [firmanteDesignadoId],
      )
      .catch(() => ({ rows: [] as Array<{ area_codigo: string; area_nombre: string | null }> }));
    const fc = fCoordRes.rows[0];
    if (fc?.area_codigo) {
      const m = resolverCoordinacionProgramaPorTexto(fc.area_codigo);
      return {
        areaCodigo: fc.area_codigo.toUpperCase(),
        programaNombre: m?.programaNombre || fc.area_nombre || fc.area_codigo,
      };
    }
  }

  // Nunca usar un coordinador fijo ni sustituir automáticamente por Secretaría Académica (SEC).
  throw new ConflictError({
    code: 'COORDINADOR_PROGRAMA_REQUERIDO',
    detail:
      'No se pudo determinar el Programa de Estudios del Certificado de Estudios Superiores (SUZ26-035). Indique el programa correspondiente (uno de los 11 programas oficiales) o vincule el expediente TUPA para asignar automáticamente al Coordinador del Programa como primer firmante.',
  });
}

export async function resolverPlanFirmantesOrganicore(
  db: Conexion,
  tipoCodigo: string,
  areaCodigo: string,
  firmanteDesignadoId: string | null,
  esModoDemoDnie?: boolean,
  contextoCertificado?: ContextoCertificadoEstudiosFirmantes,
): Promise<FirmantePlanDTO[]> {
  const buscarPorRol = async (
    rolCodigo: string,
    areaPreferida: string | null,
  ): Promise<Omit<FirmantePlanDTO, 'orden' | 'rolEsperado' | 'obligatorio' | 'estadoFirma'> | null> => {
    const res = await db.query<{
      id_usuario: string;
      nombre: string;
      cargo: string;
      area_codigo: string;
      tipo_autoridad: string;
    }>(
      `SELECT u.id_usuario::text,
              COALESCE(pn.nombre_completo, u.usuario) AS nombre,
              COALESCE(c.nombre, rs.nombre) AS cargo,
              COALESCE(a.codigo, $2, 'GENERAL') AS area_codigo,
              CASE WHEN rs.codigo = 'DIRECTOR' THEN 'DIRECTOR' ELSE 'OPERATIVO_COMPETENTE' END AS tipo_autoridad
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
         JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ur.id_usuario AND u.activo = TRUE
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
         LEFT JOIN sigd_org.area a ON a.area_id = ur.area_id
         LEFT JOIN sigd_org.asignacion_personal ap
           ON ap.id_usuario = u.id_usuario AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
         LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE rs.codigo = $1
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
          AND ($2::text IS NULL OR ur.area_id IS NULL OR UPPER(a.codigo) = UPPER($2))
        ORDER BY CASE WHEN a.codigo IS NOT NULL AND UPPER(a.codigo) = UPPER($2) THEN 0 ELSE 1 END,
                 CASE WHEN ap.id_usuario IS NOT NULL AND c.cargo_id IS NOT NULL THEN 0 ELSE 1 END,
                 ur.vigente_desde ASC
        LIMIT 1`,
      [rolCodigo, areaPreferida],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      usuarioId: r.id_usuario,
      nombre: r.nombre,
      cargo: r.cargo,
      areaCodigo: r.area_codigo,
      tipoAutoridad: r.tipo_autoridad === 'DIRECTOR' ? 'DIRECTOR' : 'OPERATIVO_COMPETENTE',
    };
  };

  const buscarAutoridadDeArea = async (areaCod: string) => {
    const res = await db.query<{
      id_usuario: string;
      nombre: string;
      cargo: string;
      area_codigo: string;
      tipo_autoridad: string;
    }>(
      `SELECT u.id_usuario::text,
              COALESCE(pn.nombre_completo, u.usuario) AS nombre,
              COALESCE(c.nombre, rs.nombre, 'Responsable de Unidad') AS cargo,
              a.codigo AS area_codigo,
              CASE
                WHEN rs.codigo = 'DIRECTOR' THEN 'DIRECTOR'
                ELSE 'OPERATIVO_COMPETENTE'
              END AS tipo_autoridad
         FROM sigd_org.area a
         JOIN sigd_org.usuario_rol ur ON ur.area_id = a.area_id AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
         JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = ur.id_usuario AND u.activo = TRUE
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
         LEFT JOIN sigd_org.asignacion_personal ap
           ON ap.id_usuario = u.id_usuario AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
         LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
        WHERE UPPER(a.codigo) = UPPER($1)
          AND a.vigente = TRUE
          AND rs.codigo IN ('DIRECTOR', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO')
        ORDER BY CASE rs.codigo
          WHEN 'DIRECTOR' THEN 1
          WHEN 'JEFE_UNIDAD_ACADEMICA' THEN 2
          WHEN 'SECRETARIO' THEN 3
          WHEN 'COORDINADOR_AREA' THEN 4
          ELSE 5
        END
        LIMIT 1`,
      [areaCod],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      usuarioId: r.id_usuario,
      nombre: r.nombre,
      cargo: r.cargo,
      areaCodigo: r.area_codigo,
      tipoAutoridad: (r.tipo_autoridad === 'DIRECTOR' ? 'DIRECTOR' : 'OPERATIVO_COMPETENTE') as FirmantePlanDTO['tipoAutoridad'],
    };
  };

  const firmantes: FirmantePlanDTO[] = [];
  const politica = obtenerPoliticaPorTipoDocumental(tipoCodigo);

  // Modalidad DEMO Multi-DNIe: compatible con Render (NODE_ENV=production) siempre que SIGD_ENTORNO_OFICIAL != true
  // Permite usar el firmante designado/autenticado o el plan normal de autoridades y firmar con cualquier DNIe real en DEMO.
  // Para CERTIFICADO_ESTUDIOS nunca colapsa a un único firmante: siempre exige Orden 1 (Coordinador del Programa) + Orden 2 (DG).
  if (tipoCodigo !== 'CERTIFICADO_ESTUDIOS' && esModoDemoMultiDnieHabilitado() && esModoDemoDnie) {
    if (firmanteDesignadoId) {
      const designadoDemoRes = await db.query<{
        id_usuario: string;
        nombre: string;
        cargo: string;
        area_codigo: string;
      }>(
        `SELECT u.id_usuario::text,
                COALESCE(pn.nombre_completo, u.usuario) AS nombre,
                COALESCE(r.nombre, 'Titular de Firma de Demostración DNIe') AS cargo,
                COALESCE(a.codigo, $2) AS area_codigo
           FROM sigd_auth.cuenta_usuario u
           LEFT JOIN sigd_auth.persona p ON p.id_persona = u.id_persona
           LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
           LEFT JOIN sigd_org.usuario_rol ur ON ur.id_usuario = u.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
           LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
           LEFT JOIN sigd_org.area a ON a.area_id = ur.area_id
          WHERE u.id_usuario = $1::uuid
            AND u.activo = TRUE
          LIMIT 1`,
        [firmanteDesignadoId, areaCodigo],
      );
      const designadoDemo = designadoDemoRes.rows[0];
      if (designadoDemo) {
        firmantes.push({
          usuarioId: designadoDemo.id_usuario,
          nombre: designadoDemo.nombre,
          cargo: designadoDemo.cargo,
          areaCodigo: designadoDemo.area_codigo,
          tipoAutoridad: 'OPERATIVO_COMPETENTE',
          orden: 1,
          rolEsperado: `${designadoDemo.cargo} (MODO DEMO Multi-DNIe)`,
          obligatorio: true,
          estadoFirma: 'PENDIENTE',
        });
        return firmantes;
      }
    }
  }

  // SUZ26-035 — Certificado de Estudios Superiores:
  // Orden 1: Coordinador(a) del Programa de Estudios correspondiente (resuelto automáticamente entre los 11 programas).
  // Orden 2: Director(a) General (DG).
  // Secretaría Académica (SEC) gestiona y proyecta el certificado, pero NO es firmante ni sustituye al Coordinador.
  if (tipoCodigo === 'CERTIFICADO_ESTUDIOS') {
    const coordObjetivo = await resolverAreaCoordinacionCertificadoEstudios(
      db,
      areaCodigo,
      firmanteDesignadoId,
      contextoCertificado,
    );
    const coordinador =
      (await buscarPorRol('COORDINADOR_AREA', coordObjetivo.areaCodigo)) ??
      (await buscarAutoridadDeArea(coordObjetivo.areaCodigo));
    if (!coordinador || coordinador.areaCodigo.toUpperCase() !== coordObjetivo.areaCodigo.toUpperCase()) {
      throw new ConflictError({
        code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
        detail: `No existe Coordinador(a) vigente en Organicore para el área ${coordObjetivo.areaCodigo} (${coordObjetivo.programaNombre}) para la firma obligatoria de orden 1.`,
      });
    }
    const dir = await buscarPorRol('DIRECTOR', 'DG');
    if (!dir) {
      throw new ConflictError({
        code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
        detail: 'No existe Director General vigente en Organicore (DG) para la firma obligatoria de orden 2.',
      });
    }
    firmantes.push(
      {
        ...coordinador,
        areaCodigo: coordObjetivo.areaCodigo,
        orden: 1,
        rolEsperado: `Coordinador(a) del Programa de Estudios — ${coordObjetivo.programaNombre}`,
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        motivo: 'Conformidad académica',
      },
      {
        ...dir,
        orden: 2,
        rolEsperado: 'Director General',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        motivo: 'Aprobación del certificado académico',
      },
    );
    return firmantes;
  }

  if (tipoCodigo === 'CERTIFICADO_IDIOMAS') {
    const sec = await buscarPorRol('SECRETARIO', 'SEC');
    const dir = await buscarPorRol('DIRECTOR', 'DG');
    if (!sec) {
      throw new ConflictError({
        code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
        detail: 'No existe Secretario Académico vigente en Organicore (SEC) para la firma obligatoria de orden 1.',
      });
    }
    if (!dir) {
      throw new ConflictError({
        code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
        detail: 'No existe Director General vigente en Organicore (DG) para la firma obligatoria de orden 2.',
      });
    }
    firmantes.push(
      {
        ...sec,
        orden: 1,
        rolEsperado: 'Secretario Académico',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        motivo: 'Conformidad académica de idiomas',
      },
      {
        ...dir,
        orden: 2,
        rolEsperado: 'Director General',
        obligatorio: true,
        estadoFirma: 'PENDIENTE',
        motivo: 'Aprobación del certificado de idiomas',
      },
    );
    return firmantes;
  }

  if (politica.claseDocumental === 'ACTO_RESOLUTIVO') {
    const dir = await buscarPorRol('DIRECTOR', 'DG');
    if (!dir) {
      throw new ConflictError({
        code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
        detail: `No existe Director General vigente en Organicore para preparar la firma de ${tipoCodigo}.`,
      });
    }
    firmantes.push({
      ...dir,
      orden: 1,
      rolEsperado: 'Director General',
      obligatorio: true,
      estadoFirma: 'PENDIENTE',
    });
    return firmantes;
  }

  if (firmanteDesignadoId) {
    const ctx = await db.query<{ activo: boolean; nombre: string; cargo: string | null; area_codigo: string | null }>(
      `SELECT u.activo,
              COALESCE(pn.nombre_completo, u.usuario) AS nombre,
              COALESCE(c.nombre, rs.nombre) AS cargo,
              COALESCE(a.codigo, $2) AS area_codigo
         FROM sigd_auth.cuenta_usuario u
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
         LEFT JOIN sigd_org.asignacion_personal ap
           ON ap.id_usuario = u.id_usuario AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > NOW())
         LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
         LEFT JOIN sigd_org.usuario_rol ur
           ON ur.id_usuario = u.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > NOW())
         LEFT JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
         LEFT JOIN sigd_org.area a ON a.area_id = COALESCE(ap.area_id, ur.area_id)
        WHERE u.id_usuario = $1::uuid
        LIMIT 1`,
      [firmanteDesignadoId, areaCodigo],
    );
    const f = ctx.rows[0];
    if (!f || !f.activo || !f.cargo) {
      throw new ConflictError({
        code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
        detail: 'El firmante designado está cesado, inactivo o carece de cargo/rol vigente en Organicore.',
      });
    }
    firmantes.push({
      orden: 1,
      rolEsperado: f.cargo,
      usuarioId: firmanteDesignadoId,
      nombre: f.nombre,
      cargo: f.cargo,
      areaCodigo: f.area_codigo ?? areaCodigo,
      obligatorio: politica.requiereFirmaDigital,
      estadoFirma: 'PENDIENTE',
      tipoAutoridad: 'OPERATIVO_COMPETENTE',
    });
    return firmantes;
  }

  const deArea = await buscarAutoridadDeArea(areaCodigo);
  if (!deArea) {
    throw new ConflictError({
      code: 'AUTORIDAD_FIRMANTE_NO_VIGENTE',
      detail: `La unidad orgánica ${areaCodigo} no cuenta con una autoridad firmante vigente en Organicore (área vacante o sin responsable activo).`,
    });
  }
  firmantes.push({
    ...deArea,
    orden: 1,
    rolEsperado: deArea.cargo,
    obligatorio: politica.requiereFirmaDigital,
    estadoFirma: 'PENDIENTE',
  });
  return firmantes;
}

/**
 * B8 — Preparación integral para firma digital:
 * valida aprobación vigente, resuelve firmantes obligatorios y orden desde Organicore,
 * reserva correlativo atómico (sin crear nueva secuencia), genera PDF pre-firma con número incorporado,
 * calcula SHA-256 definitivo y garantiza reintentos idempotentes sin consumir doble correlativo.
 */
export async function prepararDocumentoParaFirma(
  pool: Pool,
  documentoId: string,
  payloadRaw: unknown,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<PreparacionFirmaDTO> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const cfg = prepararFirmaSchema.parse(payloadRaw ?? {});
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const docRes = await client.query<Record<string, unknown>>(
      `SELECT d.*,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
                ORDER BY e.creado_en DESC LIMIT 1) AS estructura_json,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'APROBACION_VERSION'
                ORDER BY e.creado_en DESC LIMIT 1) AS aprobacion_json,
              (SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
                WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
                ORDER BY e.creado_en DESC LIMIT 1) AS preparacion_json
         FROM sigd_doc.documento_institucional d
        WHERE d.documento_id = $1::uuid
        FOR UPDATE OF d`,
      [documentoId],
    );
    if (docRes.rows.length !== 1) throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    const row = docRes.rows[0];
    if (
      actorCtx?.institucionId &&
      typeof row.institucion_id === 'string' &&
      row.institucion_id !== actorCtx.institucionId
    ) {
      throw new ForbiddenError({ detail: 'No está autorizado a preparar documentos de otra institución.' });
    }
    if (!actorCtx?.accesoGlobal && String(row.creado_por) !== actorId && String(row.aprobado_por) !== actorId) {
      throw new ForbiddenError({ detail: 'No cuenta con autorización para preparar este documento para firma.' });
    }
    if (row.expediente_id) {
      await exigirNoAutoActuacionSobreExpedientePropio(client, actorId, String(row.expediente_id), 'preparar para firma un documento de');
    }

    const estadoActual = String(row.estado) as EstadoCicloDocumental;
    const tipoCodigo = String(row.tipo_codigo);

    // Reintento idempotente: si ya fue preparado y tiene correlativo + SHA-256, devolver exactamente lo mismo sin consumir otro correlativo
    if (
      (estadoActual === 'RESERVADO_PARA_FIRMA' || estadoActual === 'FALLO_FIRMA') &&
      row.numero_oficial &&
      row.numero_correlativo != null &&
      row.sha256_pdf
    ) {
      const prevPrep = parseJsonSeguro(row.preparacion_json);
      const firmantesPrev = Array.isArray(prevPrep.firmantes) ? (prevPrep.firmantes as FirmantePlanDTO[]) : [];
      await client.query('COMMIT');
      return {
        documentoId,
        versionAprobada: Number(prevPrep.versionAprobada ?? row.version ?? 1),
        numeroOficial: String(row.numero_oficial),
        numeroCorrelativo: Number(row.numero_correlativo),
        serieAnio: Number(prevPrep.serieAnio ?? new Date().getUTCFullYear()),
        prefijoSerie: String(prevPrep.prefijoSerie ?? tipoCodigo),
        ...(typeof prevPrep.cvd === 'string' && prevPrep.cvd.trim()
          ? {
              cvd: prevPrep.cvd.trim().toUpperCase(),
              urlVerificacionPublica:
                typeof prevPrep.urlVerificacionPublica === 'string' && prevPrep.urlVerificacionPublica.trim()
                  ? prevPrep.urlVerificacionPublica.trim()
                  : construirUrlVerificacionPublica(prevPrep.cvd.trim().toUpperCase()),
            }
          : {}),
        sha256Pdf: String(row.sha256_pdf),
        s3Bucket: String(row.s3_bucket ?? 'sigd-docucore-prefirma'),
        s3Key: String(row.s3_key ?? ''),
        estado: estadoActual,
        esPruebaSintetica: Boolean(prevPrep.esPruebaSintetica),
        emisionInstitucionalValida: Boolean(prevPrep.emisionInstitucionalValida),
        plantillaOficial: Boolean(prevPrep.plantillaOficial),
        plantillaVersion: Number(prevPrep.plantillaVersion ?? 1),
        firmantes: firmantesPrev,
        firmasPendientes: firmantesPrev.filter((f) => f.estadoFirma === 'PENDIENTE').length,
        reintentoIdempotente: true,
        preparadoEn: String(row.reservado_en ?? new Date().toISOString()),
      };
    }

    if (estadoActual !== 'APROBADO') {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_APROBADO_PARA_FIRMA',
        detail: `El documento se encuentra en estado ${estadoActual}. Solo un documento en estado APROBADO puede prepararse para firma digital.`,
      });
    }

    const meta = parseJsonSeguro(row.estructura_json);
    const aprobacion = parseJsonSeguro(row.aprobacion_json);
    const hashActual = calcularHashContenidoDocumento(row, meta);
    if (
      typeof aprobacion.sha256Contenido === 'string' &&
      aprobacion.sha256Contenido !== hashActual
    ) {
      throw new ConflictError({
        code: 'APROBACION_INVALIDADA',
        detail: 'El contenido del documento fue modificado después de su aprobación; requiere nueva revisión y aprobación antes de preparar para firma.',
      });
    }

    // Verificar ratificación institucional de la plantilla en BD
    const plantDbRes = await client.query<{ es_oficial: boolean; patron_nomenclatura: string; prefijo_serie: string }>(
      `SELECT es_oficial, patron_nomenclatura, prefijo_serie
         FROM sigd_doc.plantilla_documento
        WHERE UPPER(codigo) = UPPER($1)
        LIMIT 1`,
      [tipoCodigo],
    );
    const plantillaOficial = Boolean(plantDbRes.rows[0]?.es_oficial);
    const esPruebaSintetica = Boolean(cfg.modoPruebaSintetica);
    const solicitaModalidadAcademica =
      !esPruebaSintetica &&
      Boolean(cfg.esModoDemoDnie) &&
      esModoDemoMultiDnieHabilitado() &&
      !esEntornoOficialInstitucional();

    if (!plantillaOficial && !esPruebaSintetica && !solicitaModalidadAcademica) {
      throw new ConflictError({
        code: 'PLANTILLA_NO_RATIFICADA_PARA_EMISION_OFICIAL',
        detail: `La plantilla ${tipoCodigo} tiene estado técnico preliminar (es_oficial = FALSE) y no puede generar una emisión institucional válida. Para pruebas técnicas en DEMO utilice modoPruebaSintetica con serie sintética (año 2099).`,
      });
    }
    if (actorCtx?.soloSinteticosDemo && (!esPruebaSintetica || (cfg.anio !== undefined && cfg.anio < 2090))) {
      throw new ForbiddenError({
        detail: 'Las cuentas temporales de firma DEMO están restringidas exclusivamente a documentos sintéticos con serie >= 2090 (año 2099).',
      });
    }

    const anioSerie = cfg.anio ?? (esPruebaSintetica ? 2099 : obtenerAnioPeru());
    if (esPruebaSintetica && anioSerie < 2090) {
      throw new ValidationError({
        invalidParams: [{
          name: 'anio',
          reason: 'Las pruebas técnicas sintéticas deben emplear un año sintético (>= 2090, ej. 2099) para no consumir correlativos operativos del año en curso.',
        }],
      });
    }

    const areaCodigo = String(row.area_emisora_codigo || 'GENERAL').toUpperCase();
    const firmanteDesignadoId =
      typeof meta.firmanteId === 'string'
        ? meta.firmanteId
        : (areaCodigo === 'GENERAL' && row.autoridad_emisora_id ? String(row.autoridad_emisora_id) : null);
    const ctxDemoPrep = await consultarContextoDemoAutorizadoEnBd(client, {
      usuarioId: actorId,
      expedienteId: row.expediente_id ? String(row.expediente_id) : null,
      numeroOficial: row.numero_oficial ? String(row.numero_oficial) : null,
      preparacionJson: typeof row.preparacion_json === 'string' ? row.preparacion_json : null,
    });
    const { esModoAcademicoAutorizado: esDemoDnieActivo } = validarAutorizacionDemoEnPreparacion({
      usuario: ctxDemoPrep.usuario,
      correo: ctxDemoPrep.correo,
      expedienteId: row.expediente_id ? String(row.expediente_id) : null,
      expedienteEsOficialProtegidoEnBd: false,
      solicitaModoDemoFrontend: Boolean(cfg.esModoDemoDnie),
      solicitaPruebaSinteticaFrontend: Boolean(cfg.modoPruebaSintetica),
      anioSerie,
    });
    const firmantes = await resolverPlanFirmantesOrganicore(
      client,
      tipoCodigo,
      areaCodigo,
      firmanteDesignadoId,
      false,
      {
        expedienteId: row.expediente_id ? String(row.expediente_id) : null,
        programaAreaCodigo: typeof meta.programaAreaCodigo === 'string' ? meta.programaAreaCodigo : null,
        cargoDestinatario: row.cargo_destinatario ? String(row.cargo_destinatario) : null,
        asunto: row.asunto ? String(row.asunto) : null,
        cuerpo: row.cuerpo ? String(row.cuerpo) : null,
        antecedentes: row.antecedentes ? String(row.antecedentes) : null,
        camposEspecificos: (meta.camposEspecificos as Record<string, string> | undefined) ?? null,
      },
    );

    const plantillaCatalogo = obtenerPlantillaDocumental(tipoCodigo);
    const prefijoBase = cfg.prefijoSerie || plantDbRes.rows[0]?.prefijo_serie || plantillaCatalogo?.prefijoSugerido || tipoCodigo.slice(0, 10);
    const prefijoSerie = (esPruebaSintetica && !prefijoBase.toUpperCase().includes('TEST') ? `${prefijoBase}_TEST` : prefijoBase).toUpperCase();
    const patron = cfg.patronNomenclatura || plantDbRes.rows[0]?.patron_nomenclatura || plantillaCatalogo?.nomenclaturaSerie || '{PREFIJO}-{ANIO}-{AREA}-{CORRELATIVO}';

    validarTransicionCicloDocumental(tipoCodigo, estadoActual, 'RESERVADO_PARA_FIRMA');

    // Reutilizar la infraestructura exacta de numeración de Punto A (sigd_doc.correlativo_serie UPSERT atómico)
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
      [row.institucion_id, tipoCodigo, areaCodigo, anioSerie, prefijoSerie, patron],
    );
    const serie = serieRes.rows[0];
    const numeroOficial = formatearNumeroOficial(serie.patron_nomenclatura, {
      prefijo: serie.prefijo_serie,
      anio: anioSerie,
      area: areaCodigo,
      correlativo: serie.ultimo_correlativo,
    });

    const versionAprobada = Number(aprobacion.versionAprobada ?? row.version ?? 1);
    const plantillaVersion = Number(meta.plantillaVersion ?? 1);

    // Generar CVD único impredecible + URL pública configurable + QR PNG ANTES de generar PDF y calcular SHA-256
    const cvd = await generarCvdUnicoSeguro(client, anioSerie);
    const urlVerificacionPublica = construirUrlVerificacionPublica(cvd);
    const qrPngBytes = await generarQrVerificacionPng(urlVerificacionPublica);

    // Congelar adjuntos binarios y cargar ítems estructurados ANTES de generar PDF y calcular SHA-256 pre-firma
    const itemsPreFirma = await listarItemsSolicitudDocumento(client, documentoId, versionAprobada).catch(() => []);
    const adjPreFirma = await congelarAdjuntosVersionDocumental(client, documentoId, versionAprobada).catch(() => ({
      adjuntos: [],
      manifiestoSha256: null,
    }));

    // Generar PDF pre-firma exacto incorporando correlativo + ítems + manifiesto de anexos + QR/CVD ANTES de la firma
    const pdfPreparado = await generarVistaPreviaDocumentoPdf(
      client,
      {
        tipoCodigo,
        areaEmisoraCodigo: areaCodigo,
        autoridadEmisoraId: row.autoridad_emisora_id ? String(row.autoridad_emisora_id) : undefined,
        revisorId: row.revisado_por ? String(row.revisado_por) : undefined,
        aprobadorId: row.aprobado_por ? String(row.aprobado_por) : undefined,
        firmanteId: firmantes[0]?.usuarioId,
        destinatario: String(row.destinatario ?? ''),
        cargoDestinatario: row.cargo_destinatario ? String(row.cargo_destinatario) : undefined,
        destinatariosMultiples: Array.isArray(row.destinatarios_multiples) ? row.destinatarios_multiples.map(String) : undefined,
        asunto: String(row.asunto ?? ''),
        referencia: row.referencia ? String(row.referencia) : undefined,
        cutReferencia: row.cut_referencia ? String(row.cut_referencia) : undefined,
        cuerpo: String(row.cuerpo ?? ''),
        antecedentes: row.antecedentes ? String(row.antecedentes) : undefined,
        conclusiones: row.conclusiones ? String(row.conclusiones) : undefined,
        camposEspecificos: (meta.camposEspecificos as Record<string, string> | undefined) ?? undefined,
        anexos: Array.isArray(meta.anexos) ? (meta.anexos as string[]) : undefined,
        margenesMm: (meta.margenesMm as { superior: number; inferior: number; izquierdo: number; derecho: number } | undefined) ?? undefined,
        fechaDocumento:
          row.fecha_documento instanceof Date
            ? row.fecha_documento.toISOString().slice(0, 10)
            : String(row.fecha_documento ?? '').slice(0, 10),
      },
      actorId,
      {
        esBorrador: false,
        numeroOficial,
        verificacionCvd: {
          cvd,
          urlPublica: urlVerificacionPublica,
          qrPngBytes,
        },
        cantidadFirmantes: Math.max(1, firmantes.length),
        firmantesResumen:
          tipoCodigo === 'CERTIFICADO_ESTUDIOS'
            ? firmantes.map((f) => `${f.orden}. ${f.rolEsperado} — ${f.nombre}`)
            : undefined,
        itemsSolicitud: itemsPreFirma,
        adjuntosManifiesto: adjPreFirma.adjuntos,
        esModoDemoDnie: esDemoDnieActivo,
        etiquetaDemostracion: esDemoDnieActivo ? 'DOCUMENTO DE DEMOSTRACIÓN — SIN VALIDEZ LEGAL' : undefined,
      },
    );

    const s3Bucket = 'sigd-docucore-prefirma';
    const s3Key = `docucore/prefirma/${anioSerie}/${tipoCodigo.toLowerCase()}/${documentoId}_v${versionAprobada}.pdf`;
    const preparadoEn = new Date().toISOString();

    await client.query(
      `UPDATE sigd_doc.documento_institucional
          SET estado = 'RESERVADO_PARA_FIRMA',
              serie_id = $2::uuid,
              numero_correlativo = $3,
              numero_oficial = $4,
              s3_bucket = $5,
              s3_key = $6,
              sha256_pdf = $7,
              reservado_en = now(),
              actualizado_en = now()
        WHERE documento_id = $1::uuid`,
      [documentoId, serie.serie_id, serie.ultimo_correlativo, numeroOficial, s3Bucket, s3Key, pdfPreparado.sha256],
    );

    const resumenPreparacion = {
      versionAprobada,
      numeroOficial,
      numeroCorrelativo: serie.ultimo_correlativo,
      serieAnio: anioSerie,
      prefijoSerie: serie.prefijo_serie,
      cvd,
      urlVerificacionPublica,
      sha256Pdf: pdfPreparado.sha256,
      s3Bucket,
      s3Key,
      esPruebaSintetica,
      esModoDemoDnie: esDemoDnieActivo,
      emisionInstitucionalValida: plantillaOficial && !esPruebaSintetica,
      plantillaOficial,
      plantillaVersion,
      firmantes,
      preparadoEn,
    };

    await client.query(
      `INSERT INTO sigd_doc.documento_institucional_evento
         (documento_id, tipo_evento, estado_anterior, estado_nuevo, detalle, actor_id)
       VALUES ($1::uuid, 'PREPARADO_PARA_FIRMA', $2, 'RESERVADO_PARA_FIRMA', $3, $4::uuid)`,
      [documentoId, estadoActual, JSON.stringify(resumenPreparacion), actorId],
    );

    await client.query('COMMIT');
    return {
      documentoId,
      ...resumenPreparacion,
      estado: 'RESERVADO_PARA_FIRMA',
      firmasPendientes: firmantes.length,
      reintentoIdempotente: false,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface EstadoPlanFirmasReconstruido {
  firmantes: FirmantePlanDTO[];
  firmasCompletadas: number;
  firmasPendientes: number;
  firmantesCompletadosIds: string[];
  siguienteFirmante: FirmantePlanDTO | null;
  finalizacionTecnicaDemo: boolean;
  ultimoSha256PdfFirmado: string | null;
}

export function formatearEtiquetaFirmanteInstitucional(
  f: Pick<FirmantePlanDTO, 'rolEsperado' | 'cargo' | 'areaCodigo' | 'nombre'>,
): string {
  const area = String(f.areaCodigo ?? '').trim().toUpperCase();
  const rol = String(f.rolEsperado ?? '').replace(/\s*\(MODO DEMO[^)]*\)/gi, '').trim();
  const cargo = String(f.cargo ?? '').trim();

  if (area === 'DG' || /^director(\(a\))?\s+general$/i.test(rol) || /^director(\(a\))?\s+general$/i.test(cargo)) {
    return 'Director General';
  }
  if (area.startsWith('COORD_')) {
    const prog = PROGRAMAS_ESTUDIO_COORDINACION_11.find((p) => p.areaCodigo === area);
    if (prog) {
      return `Coordinador de ${prog.nombre}`;
    }
  }
  if (area === 'SEC' || /^secretari[oa](\(a\))?\s+acad[eé]mic[oa]$/i.test(rol) || /^secretari[oa](\(a\))?\s+acad[eé]mic[oa]$/i.test(cargo)) {
    return 'Secretario Académico';
  }
  if (rol && !/firmante\s+demo|autoridad$/i.test(rol)) {
    return rol;
  }
  if (cargo && !/firmante\s+demo/i.test(cargo)) {
    return cargo;
  }
  const nombre = String(f.nombre ?? '').trim();
  if (nombre && !/firmante\s+demo/i.test(nombre)) {
    return nombre;
  }
  return area ? `Responsable de ${area}` : 'Autoridad competente';
}

export function reconstruirPlanFirmasDesdeEventos(
  firmantesBase: FirmantePlanDTO[],
  eventos: Array<{ tipoEvento: string; detalle: string; actorId?: string | null }>,
): EstadoPlanFirmasReconstruido {
  const firmantesOrdenados = [...firmantesBase]
    .sort((a, b) => a.orden - b.orden)
    .map((f) => ({ ...f, estadoFirma: f.estadoFirma ?? 'PENDIENTE' }));

  const completadosSet = new Set<string>();
  const completadosPorOrden = new Set<number>();
  let ultimoSha256PdfFirmado: string | null = null;
  let eventoFinalizacionDemo = false;

  for (const ev of eventos) {
    if (ev.tipoEvento === 'PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION') {
      const p = parseJsonSeguro(ev.detalle);
      const uid = typeof p.firmanteUsuarioId === 'string' ? p.firmanteUsuarioId : (ev.actorId ?? null);
      if (uid) completadosSet.add(uid);
      const ordenNum = Number(p.firmanteOrden);
      if (Number.isInteger(ordenNum) && ordenNum > 0) {
        completadosPorOrden.add(ordenNum);
      }
      if (typeof p.sha256PdfFirmado === 'string' && p.sha256PdfFirmado.length === 64) {
        ultimoSha256PdfFirmado = p.sha256PdfFirmado;
      }
    } else if (ev.tipoEvento === 'FIRMA_TECNICA_DEMO_COMPLETADA') {
      eventoFinalizacionDemo = true;
    }
  }

  for (const f of firmantesOrdenados) {
    if (completadosSet.has(f.usuarioId) || completadosPorOrden.has(f.orden)) {
      f.estadoFirma = 'FIRMADO';
    }
  }

  const obligatoriosPendientes = firmantesOrdenados.filter(
    (f) => f.obligatorio !== false && f.estadoFirma !== 'FIRMADO',
  );
  const firmasCompletadas = firmantesOrdenados.filter((f) => f.estadoFirma === 'FIRMADO').length;
  const firmasPendientes = obligatoriosPendientes.length;
  const siguienteFirmante = obligatoriosPendientes[0] ?? null;
  // Un documento sin plan de firmantes válido (> 0) jamás se considera firmado por tener 0 pendientes.
  const tienePlanValido = firmantesOrdenados.length > 0;
  const finalizacionTecnicaDemo =
    tienePlanValido &&
    firmasPendientes === 0 &&
    firmasCompletadas > 0 &&
    (eventoFinalizacionDemo || firmasCompletadas >= firmantesOrdenados.length);

  return {
    firmantes: firmantesOrdenados,
    firmasCompletadas,
    firmasPendientes,
    firmantesCompletadosIds: [...completadosSet],
    siguienteFirmante,
    finalizacionTecnicaDemo,
    ultimoSha256PdfFirmado,
  };
}

export async function obtenerHistorialDocumental(
  pool: Pool,
  documentoId: string,
  actorId: string,
  actorCtx?: ActorEdicionDocumento,
): Promise<{
  documentoId: string;
  tipoCodigo: string;
  estado: string;
  versionActual: number;
  numeroOficial: string | null;
  sha256Pdf: string | null;
  s3Key: string | null;
  observaciones: ObservacionDocumentalDTO[];
  aprobacionVigente: AprobacionVersionDTO | null;
  preparacionFirma: PreparacionFirmaDTO | null;
  eventos: Array<{
    eventoId: string;
    tipoEvento: string;
    estadoAnterior: string | null;
    estadoNuevo: string | null;
    detalle: string;
    actorId: string;
    actorNombre: string;
    creadoEn: string;
  }>;
}> {
  if (!z.string().uuid().safeParse(documentoId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'id', reason: 'UUID inválido.' }] });
  }
  const esquema = await detectarEsquemaM42(pool);
  exigirMigracion42Aplicada(esquema);

  const docRes = await pool.query<Record<string, unknown>>(
    `SELECT * FROM sigd_doc.documento_institucional WHERE documento_id = $1::uuid`,
    [documentoId],
  );
  if (docRes.rows.length !== 1) {
    const resRes = await pool
      .query<{
        resolucion_id: string;
        expediente_id: string | null;
        cut: string | null;
        numero_borrador: string;
        numero_resolucion: string | null;
        tipo_resolucion: string;
        estado: string;
        asunto: string | null;
        fecha_proyeccion: string | null;
        creado_en: string;
        firmado_en: string | null;
        hash_pades: string | null;
        proyectado_por: string | null;
        proyectado_por_nombre: string | null;
        firmado_por: string | null;
        firmado_por_nombre: string | null;
        s3_key_adj: string | null;
        sha256_adj: string | null;
      }>(
        `SELECT r.resolucion_id::text,
                r.expediente_id::text,
                e.codigo_expediente AS cut,
                r.numero_borrador,
                r.numero_resolucion,
                r.tipo_resolucion,
                r.estado,
                r.asunto,
                r.fecha_proyeccion::text,
                r.creado_en::text,
                r.firmado_en::text,
                r.hash_pades,
                r.proyectado_por::text,
                COALESCE(pn_p.nombre_completo, u_p.usuario, 'Secretaría Académica') AS proyectado_por_nombre,
                r.firmado_por::text,
                COALESCE(pn_f.nombre_completo, u_f.usuario, 'Director General') AS firmado_por_nombre,
                adj.s3_key AS s3_key_adj,
                adj.sha256 AS sha256_adj
           FROM sigd_doc.resolucion r
           LEFT JOIN sigd_tra.expediente e ON e.expediente_id = r.expediente_id
           LEFT JOIN sigd_auth.cuenta_usuario u_p ON u_p.id_usuario = r.proyectado_por
           LEFT JOIN sigd_auth.persona_natural pn_p ON pn_p.id_persona = u_p.id_persona
           LEFT JOIN sigd_auth.cuenta_usuario u_f ON u_f.id_usuario = r.firmado_por
           LEFT JOIN sigd_auth.persona_natural pn_f ON pn_f.id_persona = u_f.id_persona
           LEFT JOIN sigd_doc.documento_adjunto adj
             ON adj.expediente_id = r.expediente_id
            AND (
              (r.numero_resolucion IS NOT NULL AND adj.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
              OR adj.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
            )
          WHERE (r.resolucion_id = $1::uuid OR adj.documento_adjunto_id = $1::uuid)
            AND r.estado <> 'ANULADA'
          ORDER BY CASE WHEN r.numero_resolucion IS NOT NULL AND adj.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf') THEN 0 ELSE 1 END
          LIMIT 1`,
        [documentoId],
      )
      .catch(() => ({ rows: [] as Array<never> }));

    if (resRes.rows.length !== 1) {
      throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
    }
    const rr = resRes.rows[0];
    if (!actorCtx?.accesoGlobal) {
      const autorizadoRes =
        rr.proyectado_por === actorId ||
        rr.firmado_por === actorId ||
        actorCtx?.areaCodigo?.toUpperCase() === 'SEC' ||
        actorCtx?.areaCodigo?.toUpperCase() === 'DG';
      if (!autorizadoRes) {
        throw new ForbiddenError({ detail: 'No tiene autorización para consultar el historial de esta resolución.' });
      }
    }
    const numOficialRes = rr.numero_resolucion ?? rr.numero_borrador;
    const estaFirmada = ['FIRMADA', 'NOTIFICADA'].includes(rr.estado);
    const firmantesRes: FirmantePlanDTO[] = [
      {
        orden: 1,
        rolEsperado: 'DIRECTOR',
        usuarioId: rr.firmado_por ?? actorId,
        nombre: rr.firmado_por_nombre ?? 'Director General',
        cargo: 'Director General',
        areaCodigo: 'DG',
        obligatorio: true,
        estadoFirma: estaFirmada ? 'FIRMADO' : 'PENDIENTE',
        tipoAutoridad: 'TITULAR',
      },
    ];
    const eventosRes = [
      {
        eventoId: `${rr.resolucion_id}-proy`,
        tipoEvento: 'PROYECCION_RESOLUCION',
        estadoAnterior: null as string | null,
        estadoNuevo: 'BORRADOR_PENDIENTE_FIRMA' as string | null,
        detalle: `Proyección de resolución ${numOficialRes}${rr.cut ? ` · Expediente ${rr.cut}` : ''}`,
        actorId: rr.proyectado_por ?? actorId,
        actorNombre: rr.proyectado_por_nombre ?? 'Secretaría Académica',
        creadoEn: rr.creado_en,
      },
    ];
    if (estaFirmada && rr.firmado_en) {
      eventosRes.push({
        eventoId: `${rr.resolucion_id}-firma`,
        tipoEvento: 'FIRMA_DIGITAL_PADES',
        estadoAnterior: 'EN_FIRMA',
        estadoNuevo: rr.estado,
        detalle: `Firma digital PAdES verificada para ${numOficialRes}`,
        actorId: rr.firmado_por ?? actorId,
        actorNombre: rr.firmado_por_nombre ?? 'Director General',
        creadoEn: rr.firmado_en,
      });
    }
    return {
      documentoId: rr.resolucion_id,
      tipoCodigo: 'RESOLUCION_DIRECTORAL',
      estado: estaFirmada ? 'FIRMADO' : 'RESERVADO_PARA_FIRMA',
      versionActual: 1,
      numeroOficial: numOficialRes,
      sha256Pdf: rr.hash_pades ?? rr.sha256_adj ?? null,
      s3Key: rr.s3_key_adj ?? `resoluciones/${numOficialRes}.pdf`,
      observaciones: [],
      aprobacionVigente: null,
      preparacionFirma: {
        documentoId: rr.resolucion_id,
        versionAprobada: 1,
        numeroOficial: numOficialRes,
        numeroCorrelativo: 1,
        serieAnio: obtenerAnioPeru(),
        prefijoSerie: 'RD',
        sha256Pdf: rr.hash_pades ?? rr.sha256_adj ?? '',
        s3Bucket: 'sigd-expedientes',
        s3Key: rr.s3_key_adj ?? `resoluciones/${numOficialRes}.pdf`,
        estado: estaFirmada ? 'FIRMADO' : 'RESERVADO_PARA_FIRMA',
        esPruebaSintetica: false,
        emisionInstitucionalValida: true,
        plantillaOficial: true,
        plantillaVersion: 1,
        firmantes: firmantesRes,
        firmasPendientes: estaFirmada ? 0 : 1,
        reintentoIdempotente: false,
        preparadoEn: rr.creado_en,
      },
      eventos: eventosRes,
    };
  }
  const row = docRes.rows[0];

  if (!actorCtx?.accesoGlobal) {
    let esFirmanteRegistrado = false;
    if (String(row.firmado_por ?? '') === actorId) {
      esFirmanteRegistrado = true;
    } else {
      const prepRes = await pool.query<{ detalle: string }>(
        `SELECT detalle FROM sigd_doc.documento_institucional_evento
          WHERE documento_id = $1::uuid AND tipo_evento = 'PREPARADO_PARA_FIRMA'
          ORDER BY creado_en DESC LIMIT 1`,
        [documentoId],
      );
      if (prepRes.rows.length > 0) {
        const prep = parseJsonSeguro(prepRes.rows[0].detalle);
        if (Array.isArray(prep.firmantes)) {
          esFirmanteRegistrado = prep.firmantes.some(
            (f: any) =>
              String(f.usuarioId) === actorId ||
              (actorCtx?.areaCodigo && String(f.areaCodigo ?? '').toUpperCase() === actorCtx.areaCodigo.toUpperCase()),
          );
        }
      }
      if (!esFirmanteRegistrado) {
        const evActorRes = await pool.query<{ ok: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM sigd_doc.documento_institucional_evento
              WHERE documento_id = $1::uuid AND actor_id = $2::uuid
           ) AS ok`,
          [documentoId, actorId],
        );
        esFirmanteRegistrado = Boolean(evActorRes.rows[0]?.ok);
      }
    }

    const esRelacionado =
      String(row.creado_por) === actorId ||
      String(row.revisado_por ?? '') === actorId ||
      String(row.aprobado_por ?? '') === actorId ||
      String(row.autoridad_emisora_id ?? '') === actorId ||
      String(row.firmado_por ?? '') === actorId ||
      esFirmanteRegistrado ||
      (actorCtx?.areaCodigo && String(row.area_emisora_codigo).toUpperCase() === actorCtx.areaCodigo.toUpperCase());
    if (!esRelacionado) {
      throw new ForbiddenError({ detail: 'No tiene autorización para consultar el historial de este documento.' });
    }
  }

  const evRes = await pool.query<{
    evento_id: string;
    tipo_evento: string;
    estado_anterior: string | null;
    estado_nuevo: string | null;
    detalle: string;
    actor_id: string;
    actor_nombre: string;
    creado_en: string;
  }>(
    `SELECT e.evento_id::text,
            e.tipo_evento,
            e.estado_anterior,
            e.estado_nuevo,
            e.detalle,
            e.actor_id::text,
            COALESCE(pn.nombre_completo, u.usuario, 'Sistema') AS actor_nombre,
            e.creado_en::text
       FROM sigd_doc.documento_institucional_evento e
       LEFT JOIN sigd_auth.cuenta_usuario u ON u.id_usuario = e.actor_id
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = u.id_persona
      WHERE e.documento_id = $1::uuid
      ORDER BY e.creado_en ASC`,
    [documentoId],
  );

  const observaciones: ObservacionDocumentalDTO[] = [];
  let aprobacionVigente: AprobacionVersionDTO | null = null;
  let preparacionFirma: PreparacionFirmaDTO | null = null;

  for (const ev of evRes.rows) {
    if (ev.tipo_evento === 'OBSERVACION_DOCUMENTAL') {
      const p = parseJsonSeguro(ev.detalle);
      observaciones.push({
        eventoId: ev.evento_id,
        fecha: ev.creado_en,
        autorId: String(p.autorId ?? ev.actor_id),
        autorNombre: String(p.autorNombre ?? ev.actor_nombre),
        autorCargo: String(p.autorCargo ?? 'Revisor'),
        motivo: String(p.motivo ?? ev.detalle),
        versionObservada: Number(p.versionObservada ?? 1),
      });
    } else if (ev.tipo_evento === 'APROBACION_VERSION') {
      const p = parseJsonSeguro(ev.detalle);
      aprobacionVigente = {
        versionAprobada: Number(p.versionAprobada ?? 1),
        sha256Contenido: String(p.sha256Contenido ?? ''),
        plantillaCodigo: String(p.plantillaCodigo ?? row.tipo_codigo),
        plantillaVersion: Number(p.plantillaVersion ?? 1),
        aprobadorId: String(p.aprobadorId ?? ev.actor_id),
        aprobadorNombre: String(p.aprobadorNombre ?? ev.actor_nombre),
        aprobadorCargo: String(p.aprobadorCargo ?? 'Autoridad'),
        aprobadoEn: String(p.aprobadoEn ?? ev.creado_en),
        comentario: p.comentario ? String(p.comentario) : null,
      };
    } else if (ev.tipo_evento === 'APROBACION_INVALIDADA') {
      aprobacionVigente = null;
    } else if (ev.tipo_evento === 'PREPARADO_PARA_FIRMA') {
      const p = parseJsonSeguro(ev.detalle);
      const firmantes = Array.isArray(p.firmantes) ? (p.firmantes as FirmantePlanDTO[]) : [];
      preparacionFirma = {
        documentoId,
        versionAprobada: Number(p.versionAprobada ?? row.version ?? 1),
        numeroOficial: String(p.numeroOficial ?? row.numero_oficial ?? ''),
        numeroCorrelativo: Number(p.numeroCorrelativo ?? row.numero_correlativo ?? 0),
        serieAnio: Number(p.serieAnio ?? obtenerAnioPeru()),
        prefijoSerie: String(p.prefijoSerie ?? ''),
        sha256Pdf: String(p.sha256Pdf ?? row.sha256_pdf ?? ''),
        s3Bucket: String(p.s3Bucket ?? row.s3_bucket ?? ''),
        s3Key: String(p.s3Key ?? row.s3_key ?? ''),
        estado: String(row.estado),
        esPruebaSintetica: Boolean(p.esPruebaSintetica),
        emisionInstitucionalValida: Boolean(p.emisionInstitucionalValida),
        plantillaOficial: Boolean(p.plantillaOficial),
        plantillaVersion: Number(p.plantillaVersion ?? 1),
        firmantes,
        firmasPendientes: firmantes.filter((f) => f.estadoFirma === 'PENDIENTE').length,
        reintentoIdempotente: false,
        preparadoEn: String(p.preparadoEn ?? ev.creado_en),
      };
    }
  }

  if (preparacionFirma) {
    const planVivo = reconstruirPlanFirmasDesdeEventos(
      preparacionFirma.firmantes,
      evRes.rows.map((e) => ({ tipoEvento: e.tipo_evento, detalle: e.detalle, actorId: e.actor_id })),
    );
    preparacionFirma = {
      ...preparacionFirma,
      firmantes: planVivo.firmantes,
      firmasPendientes: ['ANULADO', 'SUSTITUIDO'].includes(String(row.estado)) ? 0 : planVivo.firmasPendientes,
    };
  }

  return {
    documentoId,
    tipoCodigo: String(row.tipo_codigo),
    estado: String(row.estado),
    versionActual: Number(row.version ?? 1),
    numeroOficial: row.numero_oficial ? String(row.numero_oficial) : null,
    sha256Pdf: row.sha256_pdf ? String(row.sha256_pdf) : null,
    s3Key: row.s3_key ? String(row.s3_key) : null,
    observaciones,
    aprobacionVigente,
    preparacionFirma,
    eventos: evRes.rows
      .filter((e) => e.tipo_evento !== 'BORRADOR_ESTRUCTURA')
      .map((e) => ({
        eventoId: e.evento_id,
        tipoEvento: e.tipo_evento,
        estadoAnterior: e.estado_anterior,
        estadoNuevo: e.estado_nuevo,
        detalle: e.detalle,
        actorId: e.actor_id,
        actorNombre: e.actor_nombre,
        creadoEn: e.creado_en,
      })),
  };
}

export function esPendienteDeFirmaDelActor(
  row: Record<string, unknown>,
  actorId: string,
  actor: ActorFlujoDocumental,
  planVivo?: EstadoPlanFirmasReconstruido,
  opts?: { incluirFalloFirma?: boolean },
): boolean {
  const estado = String(row.estado ?? '');
  const estadoValido = opts?.incluirFalloFirma
    ? estado === 'RESERVADO_PARA_FIRMA' || estado === 'FALLO_FIRMA'
    : estado === 'RESERVADO_PARA_FIRMA';
  if (!estadoValido) return false;
  if (!row.numero_oficial) return false;
  if (!planVivo || planVivo.finalizacionTecnicaDemo) return false;
  if (planVivo.firmasPendientes <= 0 || !planVivo.siguienteFirmante) return false;

  const esDirector = actor.roles.includes('DIRECTOR');
  const tieneFacultadFirma =
    esDirector ||
    Boolean(actor.puedeFirmar) ||
    actor.roles.some((r) => ['SECRETARIO', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA'].includes(r)) ||
    actor.permisos.includes('FIRMA_FIRMAR');
  if (!tieneFacultadFirma) return false;

  // Si el usuario conectado ya completó su firma en este documento, no cuenta como pendiente suyo.
  if (planVivo.firmantesCompletadosIds.includes(actorId)) return false;

  const areaSiguiente = planVivo.siguienteFirmante.areaCodigo?.toUpperCase() ?? null;
  const esMismaAreaTurno = Boolean(
    areaSiguiente && actor.areaCodigo && areaSiguiente === actor.areaCodigo.toUpperCase(),
  );
  return Boolean(
    planVivo.siguienteFirmante.usuarioId === actorId ||
      (areaSiguiente === 'DG' && esDirector) ||
      esMismaAreaTurno ||
      (!areaSiguiente && planVivo.firmantes.length === 1 && planVivo.firmasCompletadas === 0 && esDirector),
  );
}

function calcularAccionesPermitidas(
  row: Record<string, unknown>,
  actorId: string,
  actor: ActorFlujoDocumental,
  planVivo?: EstadoPlanFirmasReconstruido,
): AccionesDocumentoDTO {
  const estado = String(row.estado ?? 'BORRADOR');
  const tipoCodigo = String(row.tipo_codigo ?? '');
  const esPropietario = String(row.creado_por ?? '') === actorId;
  const esAprobador = String(row.aprobado_por ?? '') === actorId;
  const mismaArea =
    Boolean(actor.areaCodigo) &&
    String(row.area_emisora_codigo ?? '').toUpperCase() === actor.areaCodigo!.toUpperCase();
  const esDirector = actor.roles.includes('DIRECTOR');
  const politica = obtenerPoliticaPorTipoDocumental(tipoCodigo);
  const puedeAprobarTipo =
    politica.claseDocumental === 'ACTO_RESOLUTIVO'
      ? esDirector
      : esDirector || (actor.puedeAprobar && (actor.accesoGlobal || mismaArea));
  const puedeRevisarDoc = esDirector || (actor.puedeRevisar && (actor.accesoGlobal || mismaArea));

  const firmasCompletadas = planVivo?.firmasCompletadas ?? 0;
  const firmarConDnie = esPendienteDeFirmaDelActor(row, actorId, actor, planVivo, {
    incluirFalloFirma: true,
  });

  const tieneFacultadAnulacion =
    esDirector ||
    Boolean(actor.puedeAnular) ||
    actor.permisos.some((p) => p === 'EXPEDIENTE_RESOLVER' || p === 'DOCUMENTO_ANULAR');
  const estadoAdmiteAnulacionOrdinaria = [
    'EN_REVISION',
    'OBSERVADO',
    'CORREGIDO',
    'APROBADO',
    'RESERVADO_PARA_FIRMA',
    'FALLO_FIRMA',
  ].includes(estado);
  const dentroAlcanceAnulacion =
    esDirector || Boolean(actor.accesoGlobalAnulacion) || esPropietario || esAprobador || mismaArea;
  const anularDocumento =
    estadoAdmiteAnulacionOrdinaria &&
    firmasCompletadas === 0 &&
    !row.firmado_en &&
    !row.emitido_en &&
    tieneFacultadAnulacion &&
    dentroAlcanceAnulacion;

  return {
    ver: true,
    editar: (estado === 'BORRADOR' || estado === 'OBSERVADO') && (esPropietario || Boolean(actor.accesoGlobal)),
    enviarRevision: (estado === 'BORRADOR' || estado === 'CORREGIDO') && (esPropietario || Boolean(actor.accesoGlobal)),
    observar: estado === 'EN_REVISION' && puedeRevisarDoc,
    aprobar: (estado === 'EN_REVISION' || estado === 'CORREGIDO') && puedeAprobarTipo,
    // No mostrar Preparar para firma cuando el documento ya está RESERVADO_PARA_FIRMA
    prepararFirma:
      (estado === 'APROBADO' || estado === 'FALLO_FIRMA') &&
      (esDirector || (actor.puedePrepararFirma && (esPropietario || esAprobador || Boolean(actor.accesoGlobal)))),
    firmarConDnie,
    anularDocumento,
    verPdfFirmado: firmasCompletadas > 0 && !['ANULADO', 'SUSTITUIDO'].includes(estado),
    descargarPdf: Boolean(row.numero_oficial && (estado === 'RESERVADO_PARA_FIRMA' || estado === 'FIRMADO' || estado === 'EMITIDO')),
    verHistorial: true,
    descartarBorrador: estado === 'BORRADOR' && esPropietario && !row.numero_oficial,
  };
}

export async function consultarBandejaDocumental(
  pool: Pool,
  queryRaw: unknown,
  actorId: string,
  actor: ActorFlujoDocumental,
): Promise<RespuestaBandejaDocumentalDTO> {
  const q = bandejaQuerySchema.parse(queryRaw ?? {});
  const esquema = await detectarEsquemaM42(pool);
  if (!esquema.disponible) {
    return {
      esquemaM42Disponible: false,
      documentos: [],
      contadores: {
        activos: 0,
        todos: 0,
        recibidos: 0,
        enviados: 0,
        misBorradores: 0,
        pendientesRevision: 0,
        observados: 0,
        aprobados: 0,
        pendientesFirma: 0,
        enFirmaOtros: 0,
        firmasIncidencias: 0,
        emitidos: 0,
        anuladosDescartados: 0,
      },
      paginacion: { pagina: q.pagina, limite: q.limite, total: 0, totalPaginas: 0 },
    };
  }

  const areaActor = actor.areaCodigo ? actor.areaCodigo.toUpperCase() : null;
  const joinEstructuraSql = `
       LEFT JOIN LATERAL (
         SELECT e.detalle,
                CASE WHEN e.detalle LIKE '{%' THEN (e.detalle::jsonb ->> 'tipoDestinatario') ELSE NULL END AS tipo_destinatario,
                CASE WHEN e.detalle LIKE '{%' THEN (e.detalle::jsonb ->> 'destinatarioAreaCodigo') ELSE NULL END AS dest_area
           FROM sigd_doc.documento_institucional_evento e
          WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'BORRADOR_ESTRUCTURA'
          ORDER BY e.creado_en DESC LIMIT 1
       ) ev_est ON TRUE
       LEFT JOIN LATERAL (
         SELECT e.detalle AS preparacion_detalle
           FROM sigd_doc.documento_institucional_evento e
          WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
          ORDER BY e.creado_en DESC LIMIT 1
       ) ev_prep_alc ON TRUE
       LEFT JOIN LATERAL (
         SELECT EXISTS (
           SELECT 1 FROM sigd_doc.documento_institucional_evento ef
            WHERE ef.documento_id = d.documento_id
              AND ef.tipo_evento = 'FIRMA_TECNICA_DEMO_COMPLETADA'
         ) AS firma_tecnica_completada
       ) ev_fin_demo ON TRUE`;

  const excluirLimpiezaAcademica = process.env.SIGD_ENTORNO_OFICIAL !== 'true';
  const filtroExclusionLimpiezaSql = excluirLimpiezaAcademica
    ? ` AND NOT EXISTS (
    SELECT 1 FROM sigd_doc.documento_institucional_evento ev_excl
     WHERE ev_excl.documento_id = d.documento_id
       AND ev_excl.tipo_evento = 'EXCLUIDO_BANDEJA_LIMPIEZA_ACADEMICA'
  )`
    : '';

  // Un documento entregado formalmente (EMITIDO/ENTREGADO/ARCHIVADO) dirigido al área del actor también forma parte de su alcance de lectura.
  // Para cuentas temporales de firma DEMO: acceso restringido exclusivamente a documentos sintéticos asignados (creados por el usuario o con su ID en PREPARADO_PARA_FIRMA).
  const alcanceSql = (actor.soloSinteticosDemo
    ? `(($1::boolean IS NOT NULL) AND ($3::text IS NULL OR $3::text IS NOT NULL) AND (d.creado_por = $2::uuid OR COALESCE(ev_prep_alc.preparacion_detalle, '') LIKE '%' || ($2::uuid)::text || '%') AND (d.numero_oficial IS NULL OR d.numero_oficial ~ '-(209[0-9]|2[1-9][0-9]{2})-' OR COALESCE(ev_prep_alc.preparacion_detalle, '') LIKE '%"esPruebaSintetica":true%'))`
    : `($1::boolean OR d.creado_por = $2::uuid OR d.revisado_por = $2::uuid OR d.aprobado_por = $2::uuid OR COALESCE(ev_prep_alc.preparacion_detalle, '') LIKE '%' || ($2::uuid)::text || '%' OR ($3::text IS NOT NULL AND UPPER(COALESCE(ev_prep_alc.preparacion_detalle, '')) LIKE '%"AREACODIGO":"' || $3::text || '"%') OR ($3::text IS NOT NULL AND UPPER(d.area_emisora_codigo) = $3::text) OR ($3::text IS NOT NULL AND d.estado IN ('EMITIDO', 'ENTREGADO', 'ARCHIVADO') AND UPPER(COALESCE(ev_est.dest_area, '')) = $3::text))`)
    + filtroExclusionLimpiezaSql;

  // Contadores exactos según alcance autorizado del usuario (NO simula recibidos/enviados para documentos no entregados formalmente)
  const contRes = await pool.query<{
    activos: string;
    todos: string;
    recibidos: string;
    enviados: string;
    mis_borradores: string;
    pendientes_revision: string;
    observados: string;
    aprobados: string;
    pendientes_firma: string;
    firmas_incidencias: string;
    emitidos: string;
    anulados_descartados: string;
  }>(
    `SELECT COUNT(*) FILTER (WHERE d.estado NOT IN ('ANULADO', 'SUSTITUIDO'))::text AS activos,
            COUNT(*)::text AS todos,
            COUNT(*) FILTER (WHERE d.estado IN ('EMITIDO', 'ENTREGADO', 'ARCHIVADO') AND $3::text IS NOT NULL AND UPPER(COALESCE(ev_est.dest_area, '')) = $3::text)::text AS recibidos,
            COUNT(*) FILTER (WHERE d.estado IN ('EMITIDO', 'ENTREGADO', 'ARCHIVADO') AND ($1::boolean OR ($3::text IS NOT NULL AND UPPER(d.area_emisora_codigo) = $3::text)))::text AS enviados,
            COUNT(*) FILTER (WHERE d.creado_por = $2::uuid AND d.estado IN ('ELABORACION', 'BORRADOR'))::text AS mis_borradores,
            COUNT(*) FILTER (WHERE d.estado IN ('EN_REVISION', 'CORREGIDO'))::text AS pendientes_revision,
            COUNT(*) FILTER (WHERE d.estado = 'OBSERVADO')::text AS observados,
            COUNT(*) FILTER (WHERE d.estado = 'APROBADO')::text AS aprobados,
            COUNT(*) FILTER (WHERE d.estado = 'RESERVADO_PARA_FIRMA' AND NOT ev_fin_demo.firma_tecnica_completada)::text AS pendientes_firma,
            COUNT(*) FILTER (WHERE d.estado = 'FALLO_FIRMA')::text AS firmas_incidencias,
            COUNT(*) FILTER (WHERE d.estado IN ('FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO'))::text AS emitidos,
            COUNT(*) FILTER (WHERE d.estado IN ('ANULADO', 'SUSTITUIDO'))::text AS anulados_descartados
       FROM sigd_doc.documento_institucional d
       ${joinEstructuraSql}
      WHERE ${alcanceSql}`,
    [Boolean(actor.accesoGlobal), actorId, areaActor],
  );
  const cr = contRes.rows[0];
  let recibidosReales = Number(cr?.recibidos ?? 0);
  let enviadosReales = Number(cr?.enviados ?? 0);
  try {
    const areaIdScope =
      actor.areaId ??
      (areaActor
        ? (
            await pool.query<{ area_id: string }>(
              `SELECT area_id::text FROM sigd_org.area WHERE UPPER(codigo) = $1 LIMIT 1`,
              [areaActor],
            )
          ).rows[0]?.area_id ?? null
        : null);
    const esAutoridadArea = actor.roles.some((r) =>
      ['DIRECTOR', 'JEFE_UNIDAD_ACADEMICA', 'COORDINADOR_AREA', 'SECRETARIO'].includes(r),
    );
    const comCounts = await pool.query<{ rec: string; env: string }>(
      `SELECT
         (SELECT COUNT(*)::text
            FROM sigd_doc.comunicacion_destinatario cd
            JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
            JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
           WHERE (
             (cd.es_envio_nominado = TRUE AND cd.usuario_destino_id = $1::uuid)
             OR ($2::uuid IS NOT NULL AND cd.area_destino_id = $2::uuid AND (cd.es_envio_nominado = FALSE OR $3::boolean))
           )
           AND ci.estado_comunicacion NOT IN ('SUSTITUIDA', 'DEJADA_SIN_EFECTO')
         ) AS rec,
         (SELECT COUNT(*)::text
            FROM sigd_doc.comunicacion_institucional ci
           WHERE (
             ($2::uuid IS NOT NULL AND ci.area_emisora_id = $2::uuid)
             OR ci.enviado_por_usuario_id = $1::uuid
           )
         ) AS env`,
      [actorId, areaIdScope, esAutoridadArea],
    );
    if (comCounts.rows[0]) {
      recibidosReales = Number(comCounts.rows[0].rec ?? 0);
      enviadosReales = Number(comCounts.rows[0].env ?? 0);
    }
  } catch {
    // Mantiene compatibilidad si un entorno unitario simulado no incluye tablas M50
  }

  // Clasificación individual por turno de firma sobre los documentos en RESERVADO_PARA_FIRMA:
  // separa estrictamente «Pendientes de mi firma» (turno actual del usuario conectado)
  // de «En firma de otros» (documentos parciales o pendientes esperando a otro funcionario).
  const idsPendientesMiFirma: string[] = [];
  const idsEnFirmaOtros: string[] = [];
  const candidatosFirmaRes = await pool.query<Record<string, unknown>>(
    `SELECT d.documento_id::text AS documento_id,
            d.estado,
            d.numero_oficial,
            ev_prep_alc.preparacion_detalle AS preparacion_json,
            ev_firmas.eventos_firma AS firmas_eventos_json
       FROM sigd_doc.documento_institucional d
       ${joinEstructuraSql}
       LEFT JOIN LATERAL (
         SELECT COALESCE(
                  json_agg(
                    json_build_object('tipoEvento', e.tipo_evento, 'detalle', e.detalle, 'actorId', e.actor_id::text)
                    ORDER BY e.creado_en ASC
                  ),
                  '[]'::json
                ) AS eventos_firma
           FROM sigd_doc.documento_institucional_evento e
          WHERE e.documento_id = d.documento_id
            AND e.tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
       ) ev_firmas ON TRUE
      WHERE ${alcanceSql}
        AND d.estado = 'RESERVADO_PARA_FIRMA'
        AND NOT ev_fin_demo.firma_tecnica_completada`,
    [Boolean(actor.accesoGlobal), actorId, areaActor],
  );
  for (const cand of candidatosFirmaRes.rows) {
    if (String(cand.estado ?? '') !== 'RESERVADO_PARA_FIRMA') continue;
    const prepCand = parseJsonSeguro(cand.preparacion_json);
    const firmantesCand = Array.isArray(prepCand.firmantes) ? (prepCand.firmantes as FirmantePlanDTO[]) : [];
    const firmasEvsCand = Array.isArray(cand.firmas_eventos_json)
      ? (cand.firmas_eventos_json as Array<{ tipoEvento: string; detalle: string; actorId?: string | null }>)
      : [];
    const planCand = reconstruirPlanFirmasDesdeEventos(firmantesCand, firmasEvsCand);
    if (planCand.finalizacionTecnicaDemo) continue;
    const docIdStr = String(cand.documento_id ?? '');
    if (!docIdStr) continue;
    if (esPendienteDeFirmaDelActor(cand, actorId, actor, planCand)) {
      idsPendientesMiFirma.push(docIdStr);
    } else {
      idsEnFirmaOtros.push(docIdStr);
    }
  }

  // Resoluciones Directorales proyectadas/firmadas (sigd_doc.resolucion) unificadas en la misma bandeja
  interface ResolucionBandejaRaw {
    resolucion_id: string;
    numero_resolucion: string | null;
    numero_borrador: string;
    tipo_resolucion: string;
    expediente_id: string | null;
    cut: string | null;
    estado: string;
    asunto: string | null;
    fecha_proyeccion: string | null;
    actualizado_en: string;
    proyectado_por: string | null;
    proyectado_por_nombre: string | null;
    firmado_por: string | null;
    hash_pades: string | null;
    adj_s3_key: string | null;
    adj_sha256: string | null;
    solicitante_nombre: string | null;
  }
  const resolucionesBandeja: Array<{ dto: DocumentoBandejaItemDTO; esPendiente: boolean; esPendienteMio: boolean; esFirmada: boolean }> = [];
  if (!actor.soloSinteticosDemo) {
    try {
      let tieneDespachoDirector = actor.roles.includes('DIRECTOR');
      if (!tieneDespachoDirector) {
        const encRes = await pool
          .query<{ ok: boolean }>(
            `SELECT (
               EXISTS (
                 SELECT 1 FROM sigd_org.encargatura_despacho ed
                  WHERE ed.usuario_id = $1::uuid AND ed.vigente = TRUE AND ed.revocado_en IS NULL
                    AND ed.inicio <= now() AND (ed.fin IS NULL OR ed.fin > now())
               )
             ) AS ok`,
            [actorId],
          )
          .catch(() => ({ rows: [{ ok: false }] }));
        tieneDespachoDirector = Boolean(encRes?.rows?.[0]?.ok);
      }

      const resRowsQuery = await pool
        .query<ResolucionBandejaRaw>(
          `SELECT r.resolucion_id::text,
                  r.numero_resolucion,
                  r.numero_borrador,
                  r.tipo_resolucion,
                  r.expediente_id::text,
                  e.codigo_expediente AS cut,
                  r.estado,
                  r.asunto,
                  r.fecha_proyeccion::text,
                  COALESCE(r.firmado_en, r.creado_en)::text AS actualizado_en,
                  r.proyectado_por::text,
                  COALESCE(pn_p.nombre_completo, u_p.usuario, 'Secretaría Académica') AS proyectado_por_nombre,
                  r.firmado_por::text,
                  r.hash_pades,
                  adj.s3_key AS adj_s3_key,
                  adj.sha256 AS adj_sha256,
                  s.nombre_completo AS solicitante_nombre
             FROM sigd_doc.resolucion r
             LEFT JOIN sigd_doc.expediente e ON e.expediente_id = r.expediente_id
             LEFT JOIN sigd_auth.persona_natural s ON s.id_persona = e.solicitante_id
             LEFT JOIN sigd_auth.cuenta_usuario u_p ON u_p.id_usuario = r.proyectado_por
             LEFT JOIN sigd_auth.persona_natural pn_p ON pn_p.id_persona = u_p.id_persona
             LEFT JOIN LATERAL (
               SELECT a.s3_key, a.sha256
                 FROM sigd_doc.documento_adjunto a
                WHERE a.expediente_id = r.expediente_id
                  AND (
                    (r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf'))
                    OR a.s3_key = ('resoluciones/' || r.numero_borrador || '.pdf')
                  )
                ORDER BY CASE WHEN r.numero_resolucion IS NOT NULL AND a.s3_key = ('resoluciones/' || r.numero_resolucion || '.pdf') THEN 0 ELSE 1 END
                LIMIT 1
             ) adj ON TRUE
            WHERE r.estado IN ('BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA', 'FIRMADA', 'NOTIFICADA')
              AND NOT EXISTS (
                SELECT 1 FROM sigd_tra.asiento_registro ar_clean
                 WHERE ar_clean.expediente_id = r.expediente_id
                   AND ar_clean.anulado = TRUE
                   AND ar_clean.motivo_anulacion = 'TEST_CLEANUP'
              )
            ORDER BY COALESCE(r.firmado_en, r.creado_en) DESC
            LIMIT 30`,
        )
        .catch(() => ({ rows: [] as ResolucionBandejaRaw[] }));

      for (const rr of resRowsQuery?.rows ?? []) {
        const visibleParaActor =
          Boolean(actor.accesoGlobal) ||
          tieneDespachoDirector ||
          rr.proyectado_por === actorId ||
          rr.firmado_por === actorId ||
          areaActor === 'SEC' ||
          areaActor === 'DG';
        if (!visibleParaActor) continue;

        const esPendiente = ['BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(rr.estado);
        const esFirmada = ['FIRMADA', 'NOTIFICADA'].includes(rr.estado);
        const esPendienteMio = esPendiente && tieneDespachoDirector;
        const numeroOficial = rr.numero_resolucion ?? rr.numero_borrador;
        const fechaDoc = String(rr.fecha_proyeccion ?? rr.actualizado_en).slice(0, 10);
        const asuntoBase = String(rr.asunto ?? 'Proyecto de Resolución Directoral');
        const asuntoDisplay =
          rr.solicitante_nombre && !asuntoBase.toUpperCase().includes(rr.solicitante_nombre.toUpperCase())
            ? `${asuntoBase} — ${rr.solicitante_nombre}`
            : asuntoBase;

        const dto: DocumentoBandejaItemDTO = {
          documentoId: rr.resolucion_id,
          fuente: 'sigd_doc.resolucion',
          soloLecturaEditor: true,
          tipoCodigo: 'RESOLUCION_DIRECTORAL',
          tipoNombre: 'Resolución Directoral',
          estado: esFirmada ? 'FIRMADO' : 'RESERVADO_PARA_FIRMA',
          oficial: esFirmada,
          esBorrador: false,
          areaEmisoraCodigo: 'DG',
          autoridadEmisoraId: null,
          revisorId: null,
          aprobadorId: null,
          firmanteId: rr.firmado_por ?? null,
          emisorNombre: 'Dirección General',
          emisorCargo: 'Director General',
          tipoDestinatario: 'INTERNO',
          destinatarioAreaCodigo: null,
          destinatario: rr.solicitante_nombre ?? 'Dependencias e interesado',
          cargoDestinatario: null,
          destinatariosMultiples: [],
          asunto: asuntoDisplay.slice(0, 220),
          referencia: rr.cut ?? rr.numero_borrador,
          cutReferencia: rr.cut,
          expedienteId: rr.expediente_id,
          cuerpo: asuntoBase,
          antecedentes: null,
          conclusiones: null,
          camposEspecificos: {},
          anexos: [],
          margenesMm: null,
          numeroOficial,
          numeroCorrelativo: null,
          fechaDocumento: fechaDoc,
          ultimoFalloFirma: null,
          version: 1,
          actualizadoEn: rr.actualizado_en,
          creadoPor: rr.proyectado_por,
          creadorNombre: rr.proyectado_por_nombre,
          categoriaDocumental: rr.expediente_id ? 'VINCULADO_TRAMITE' : 'COMUNICACION_INTERNA',
          plantillaVersion: 1,
          sha256Pdf: rr.hash_pades ?? rr.adj_sha256 ?? null,
          s3Key: rr.adj_s3_key ?? `resoluciones/${numeroOficial}.pdf`,
          firmasRequeridas: 1,
          firmantesPendientes: esPendiente ? 1 : 0,
          firmasCompletadas: esFirmada ? 1 : 0,
          estadoFirmaResumen: esFirmada ? 'FIRMADO' : 'PENDIENTE_FIRMA',
          firmaTecnicaCompletada: esFirmada,
          emisionOficialBloqueada: false,
          siguienteFirmanteCargo: esPendiente ? 'Director General' : null,
          siguienteFirmanteNombre: esPendiente ? 'Director General' : null,
          pendienteDeMiFirma: esPendienteMio,
          yaFirmeDocumento: esFirmada && rr.firmado_por === actorId,
          tienePdfFirmado: esFirmada || Boolean(rr.hash_pades),
          accionesPermitidas: {
            ver: true,
            editar: false,
            enviarRevision: false,
            observar: false,
            aprobar: false,
            prepararFirma: false,
            firmarConDnie: esPendienteMio,
            anularDocumento: false,
            verPdfFirmado: esFirmada || Boolean(rr.hash_pades),
            descargarPdf: false,
            verHistorial: true,
            descartarBorrador: false,
          },
        };
        resolucionesBandeja.push({ dto, esPendiente, esPendienteMio, esFirmada });
      }
    } catch {
      // Mantiene compatibilidad en suites unitarias sin sigd_doc.resolucion
    }
  }

  const resPendientesMiasCount = resolucionesBandeja.filter((r) => r.esPendienteMio).length;
  const resEnFirmaOtrosCount = resolucionesBandeja.filter((r) => r.esPendiente && !r.esPendienteMio).length;
  const resFirmadasCount = resolucionesBandeja.filter((r) => r.esFirmada).length;

  const contadores: ContadoresBandejaDTO = {
    activos: Number(cr?.activos ?? 0) + resolucionesBandeja.length,
    todos: Number(cr?.todos ?? 0) + resolucionesBandeja.length,
    recibidos: recibidosReales,
    enviados: enviadosReales,
    misBorradores: Number(cr?.mis_borradores ?? 0),
    pendientesRevision: Number(cr?.pendientes_revision ?? 0),
    observados: Number(cr?.observados ?? 0),
    aprobados: Number(cr?.aprobados ?? 0),
    pendientesFirma: idsPendientesMiFirma.length + resPendientesMiasCount,
    enFirmaOtros: idsEnFirmaOtros.length + resEnFirmaOtrosCount,
    firmasIncidencias: Number(cr?.firmas_incidencias ?? 0),
    emitidos: Number(cr?.emitidos ?? 0) + resFirmadasCount,
    anuladosDescartados: Number(cr?.anulados_descartados ?? 0),
  };

  const params: unknown[] = [Boolean(actor.accesoGlobal), actorId, areaActor];
  const condiciones: string[] = [alcanceSql];

  if (q.categoria === 'ACTIVOS') {
    condiciones.push(`d.estado NOT IN ('ANULADO', 'SUSTITUIDO')`);
  } else if (q.categoria === 'RECIBIDOS') {
    condiciones.push(`d.estado IN ('EMITIDO', 'ENTREGADO', 'ARCHIVADO') AND $3::text IS NOT NULL AND UPPER(COALESCE(ev_est.dest_area, '')) = $3::text`);
  } else if (q.categoria === 'ENVIADOS') {
    condiciones.push(`d.estado IN ('EMITIDO', 'ENTREGADO', 'ARCHIVADO') AND ($1::boolean OR ($3::text IS NOT NULL AND UPPER(d.area_emisora_codigo) = $3::text))`);
  } else if (q.categoria === 'MIS_BORRADORES') {
    condiciones.push(`d.creado_por = $2::uuid AND d.estado IN ('ELABORACION', 'BORRADOR')`);
  } else if (q.categoria === 'PENDIENTES_REVISION') {
    condiciones.push(`d.estado IN ('EN_REVISION', 'CORREGIDO')`);
  } else if (q.categoria === 'OBSERVADOS') {
    condiciones.push(`d.estado = 'OBSERVADO'`);
  } else if (q.categoria === 'APROBADOS') {
    condiciones.push(`d.estado = 'APROBADO'`);
  } else if (q.categoria === 'PENDIENTES_FIRMA') {
    if (idsPendientesMiFirma.length === 0) {
      condiciones.push('FALSE');
    } else {
      params.push(idsPendientesMiFirma);
      condiciones.push(`d.documento_id = ANY($${params.length}::uuid[])`);
    }
  } else if (q.categoria === 'EN_FIRMA_OTROS') {
    if (idsEnFirmaOtros.length === 0) {
      condiciones.push('FALSE');
    } else {
      params.push(idsEnFirmaOtros);
      condiciones.push(`d.documento_id = ANY($${params.length}::uuid[])`);
    }
  } else if (q.categoria === 'FIRMAS_INCIDENCIAS') {
    condiciones.push(`d.estado = 'FALLO_FIRMA'`);
  } else if (q.categoria === 'EMITIDOS') {
    condiciones.push(`d.estado IN ('FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO')`);
  } else if (q.categoria === 'ANULADOS_DESCARTADOS') {
    condiciones.push(`d.estado IN ('ANULADO', 'SUSTITUIDO')`);
  }

  if (q.categoriaDocumental === 'VINCULADO_TRAMITE') {
    condiciones.push(`d.expediente_id IS NOT NULL`);
  } else if (q.categoriaDocumental === 'COMUNICACION_EXTERNA') {
    condiciones.push(`d.expediente_id IS NULL AND UPPER(COALESCE(ev_est.tipo_destinatario, 'INTERNO')) = 'EXTERNO'`);
  } else if (q.categoriaDocumental === 'COMUNICACION_INTERNA') {
    condiciones.push(`d.expediente_id IS NULL AND UPPER(COALESCE(ev_est.tipo_destinatario, 'INTERNO')) <> 'EXTERNO'`);
  }

  if (q.busqueda) {
    params.push(`%${q.busqueda}%`);
    const p = `$${params.length}`;
    condiciones.push(`(d.asunto ILIKE ${p} OR COALESCE(d.numero_oficial, '') ILIKE ${p} OR COALESCE(d.cut_referencia, '') ILIKE ${p})`);
  }
  if (q.tipoCodigo) {
    params.push(q.tipoCodigo.toUpperCase());
    condiciones.push(`UPPER(d.tipo_codigo) = $${params.length}`);
  }
  if (q.estado) {
    params.push(q.estado.toUpperCase());
    condiciones.push(`UPPER(d.estado) = $${params.length}`);
  }
  if (q.areaCodigo) {
    params.push(q.areaCodigo.toUpperCase());
    condiciones.push(`UPPER(d.area_emisora_codigo) = $${params.length}`);
  }
  if (q.redactorId) {
    params.push(q.redactorId);
    condiciones.push(`d.creado_por = $${params.length}::uuid`);
  }
  if (q.expediente) {
    params.push(`%${q.expediente}%`);
    condiciones.push(`(COALESCE(d.cut_referencia, '') ILIKE $${params.length} OR COALESCE(d.expediente_id::text, '') ILIKE $${params.length})`);
  }
  if (q.fechaDesde) {
    params.push(q.fechaDesde);
    condiciones.push(`d.fecha_documento >= $${params.length}::date`);
  }
  if (q.fechaHasta) {
    params.push(q.fechaHasta);
    condiciones.push(`d.fecha_documento <= $${params.length}::date`);
  }

  const orderMap: Record<typeof q.orden, string> = {
    actualizado_desc: 'd.actualizado_en DESC',
    actualizado_asc: 'd.actualizado_en ASC',
    fecha_desc: 'd.fecha_documento DESC, d.actualizado_en DESC',
    fecha_asc: 'd.fecha_documento ASC, d.actualizado_en ASC',
    asunto_asc: 'LOWER(d.asunto) ASC',
  };
  const whereSql = condiciones.join(' AND ');

  const totalRes = await pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM sigd_doc.documento_institucional d ${joinEstructuraSql} WHERE ${whereSql}`,
    params,
  );
  const resFiltradas = resolucionesBandeja
    .filter((r) => {
      if (q.categoria === 'PENDIENTES_FIRMA' && !r.esPendienteMio) return false;
      if (q.categoria === 'EN_FIRMA_OTROS' && (!r.esPendiente || r.esPendienteMio)) return false;
      if (q.categoria === 'EMITIDOS' && !r.esFirmada) return false;
      if (
        ['RECIBIDOS', 'ENVIADOS', 'MIS_BORRADORES', 'PENDIENTES_REVISION', 'OBSERVADOS', 'APROBADOS', 'FIRMAS_INCIDENCIAS', 'ANULADOS_DESCARTADOS'].includes(
          q.categoria,
        )
      ) {
        return false;
      }
      if (q.categoriaDocumental === 'VINCULADO_TRAMITE' && !r.dto.expedienteId) return false;
      if (q.categoriaDocumental === 'COMUNICACION_EXTERNA') return false;
      if (q.categoriaDocumental === 'COMUNICACION_INTERNA' && r.dto.expedienteId) return false;
      if (q.tipoCodigo && q.tipoCodigo.toUpperCase() !== 'RESOLUCION_DIRECTORAL') return false;
      if (q.estado && r.dto.estado.toUpperCase() !== q.estado.toUpperCase()) return false;
      if (q.areaCodigo && q.areaCodigo.toUpperCase() !== 'DG') return false;
      if (q.redactorId && r.dto.creadoPor !== q.redactorId) return false;
      if (q.expediente) {
        const needle = q.expediente.toLowerCase();
        if (
          !(r.dto.cutReferencia ?? '').toLowerCase().includes(needle) &&
          !(r.dto.expedienteId ?? '').toLowerCase().includes(needle)
        ) {
          return false;
        }
      }
      if (q.busqueda) {
        const needle = q.busqueda.toLowerCase();
        if (
          !r.dto.asunto.toLowerCase().includes(needle) &&
          !(r.dto.numeroOficial ?? '').toLowerCase().includes(needle) &&
          !(r.dto.cutReferencia ?? '').toLowerCase().includes(needle)
        ) {
          return false;
        }
      }
      if (q.fechaDesde && r.dto.fechaDocumento < q.fechaDesde) return false;
      if (q.fechaHasta && r.dto.fechaDocumento > q.fechaHasta) return false;
      return true;
    })
    .map((r) => r.dto);

  const totalInst = Number(totalRes.rows[0]?.total ?? 0);
  const total = totalInst + resFiltradas.length;
  const offset = (q.pagina - 1) * q.limite;

  const listParams = resFiltradas.length > 0 ? [...params, offset + q.limite, 0] : [...params, q.limite, offset];
  const rowsRes = await pool.query<Record<string, unknown>>(
    `SELECT d.*,
            COALESCE(pn_c.nombre_completo, u_c.usuario) AS creador_nombre,
            ev_est.detalle AS estructura_json,
            ev_prep.detalle AS preparacion_json,
            ev_firmas.eventos_firma AS firmas_eventos_json
       FROM sigd_doc.documento_institucional d
       LEFT JOIN sigd_auth.cuenta_usuario u_c ON u_c.id_usuario = d.creado_por
       LEFT JOIN sigd_auth.persona_natural pn_c ON pn_c.id_persona = u_c.id_persona
       ${joinEstructuraSql}
       LEFT JOIN LATERAL (
         SELECT e.detalle FROM sigd_doc.documento_institucional_evento e
          WHERE e.documento_id = d.documento_id AND e.tipo_evento = 'PREPARADO_PARA_FIRMA'
          ORDER BY e.creado_en DESC LIMIT 1
       ) ev_prep ON TRUE
       LEFT JOIN LATERAL (
         SELECT COALESCE(
                  json_agg(
                    json_build_object('tipoEvento', e.tipo_evento, 'detalle', e.detalle, 'actorId', e.actor_id::text)
                    ORDER BY e.creado_en ASC
                  ),
                  '[]'::json
                ) AS eventos_firma
           FROM sigd_doc.documento_institucional_evento e
          WHERE e.documento_id = d.documento_id
            AND e.tipo_evento IN ('PDF_FIRMADO_RECIBIDO_PENDIENTE_VALIDACION', 'FIRMA_TECNICA_DEMO_COMPLETADA')
       ) ev_firmas ON TRUE
      WHERE ${whereSql}
      ORDER BY ${orderMap[q.orden]}
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );

  const documentosInst: DocumentoBandejaItemDTO[] = rowsRes.rows.map((row) => {
    const tipoCodigo = String(row.tipo_codigo ?? '');
    const plantilla = obtenerPlantillaDocumental(tipoCodigo);
    const meta = parseJsonSeguro(row.estructura_json);
    const prep = parseJsonSeguro(row.preparacion_json);
    const firmantes = Array.isArray(prep.firmantes) ? (prep.firmantes as FirmantePlanDTO[]) : [];
    const firmasEvs = Array.isArray(row.firmas_eventos_json)
      ? (row.firmas_eventos_json as Array<{ tipoEvento: string; detalle: string; actorId?: string | null }>)
      : [];
    const planVivo = reconstruirPlanFirmasDesdeEventos(firmantes, firmasEvs);
    const estado = String(row.estado ?? 'BORRADOR');
    const tipoDest = (meta.tipoDestinatario as 'INTERNO' | 'EXTERNO' | 'MULTIPLE') ?? 'INTERNO';
    const categoriaDocumental: CategoriaDocumentalContexto = row.expediente_id
      ? 'VINCULADO_TRAMITE'
      : (tipoDest === 'EXTERNO' ? 'COMUNICACION_EXTERNA' : 'COMUNICACION_INTERNA');

    const esInactivoDoc = ['ANULADO', 'SUSTITUIDO'].includes(estado);
    const firmasRequeridas = planVivo.firmantes.length;
    const firmantesPendientes = esInactivoDoc ? 0 : planVivo.firmasPendientes;
    const firmaTecnicaCompletada = !esInactivoDoc && planVivo.finalizacionTecnicaDemo;
    const estadoFirmaResumen: EstadoFirmaResumenDTO =
      firmasRequeridas === 0
        ? 'SIN_PLAN'
        : firmaTecnicaCompletada || (estado === 'FIRMADO' && planVivo.firmasCompletadas >= firmasRequeridas)
          ? 'FIRMADO'
          : planVivo.firmasCompletadas > 0 && firmantesPendientes > 0
            ? 'FIRMA_PARCIAL'
            : 'PENDIENTE_FIRMA';
    const siguienteEtiqueta =
      !esInactivoDoc && planVivo.siguienteFirmante
        ? formatearEtiquetaFirmanteInstitucional(planVivo.siguienteFirmante)
        : null;
    const emisionOficialBloqueada =
      prep.emisionInstitucionalValida === false ||
      prep.plantillaOficial === false ||
      prep.esPruebaSintetica === true;

    return {
      documentoId: String(row.documento_id),
      fuente: 'sigd_doc.documento_institucional',
      soloLecturaEditor: false,
      tipoCodigo,
      tipoNombre: plantilla?.nombre ?? tipoCodigo,
      estado,
      oficial: estado === 'EMITIDO' || (estado === 'FIRMADO' && !emisionOficialBloqueada),
      esBorrador: estado === 'BORRADOR' || estado === 'OBSERVADO',
      areaEmisoraCodigo: String(row.area_emisora_codigo ?? 'GENERAL'),
      autoridadEmisoraId: row.autoridad_emisora_id ? String(row.autoridad_emisora_id) : null,
      revisorId: row.revisado_por ? String(row.revisado_por) : null,
      aprobadorId: row.aprobado_por ? String(row.aprobado_por) : null,
      firmanteId: typeof meta.firmanteId === 'string' ? meta.firmanteId : (row.firmado_por ? String(row.firmado_por) : null),
      emisorNombre: String(row.emisor_nombre ?? ''),
      emisorCargo: row.emisor_cargo ? String(row.emisor_cargo) : null,
      tipoDestinatario: tipoDest,
      destinatarioAreaCodigo: typeof meta.destinatarioAreaCodigo === 'string' ? meta.destinatarioAreaCodigo : null,
      destinatario: String(row.destinatario ?? ''),
      cargoDestinatario: row.cargo_destinatario ? String(row.cargo_destinatario) : null,
      destinatariosMultiples: Array.isArray(row.destinatarios_multiples) ? row.destinatarios_multiples.map(String) : [],
      asunto: String(row.asunto ?? ''),
      referencia: row.referencia ? String(row.referencia) : null,
      cutReferencia: row.cut_referencia ? String(row.cut_referencia) : null,
      expedienteId: row.expediente_id ? String(row.expediente_id) : null,
      cuerpo: String(row.cuerpo ?? ''),
      antecedentes: row.antecedentes ? String(row.antecedentes) : null,
      conclusiones: row.conclusiones ? String(row.conclusiones) : null,
      camposEspecificos: (meta.camposEspecificos as Record<string, string>) ?? {},
      anexos: Array.isArray(meta.anexos) ? (meta.anexos as string[]) : [],
      margenesMm: (meta.margenesMm as { superior: number; inferior: number; izquierdo: number; derecho: number }) ?? null,
      numeroOficial: row.numero_oficial ? String(row.numero_oficial) : null,
      numeroCorrelativo: row.numero_correlativo != null ? Number(row.numero_correlativo) : null,
      fechaDocumento:
        row.fecha_documento instanceof Date
          ? row.fecha_documento.toISOString().slice(0, 10)
          : String(row.fecha_documento ?? '').slice(0, 10),
      ultimoFalloFirma: row.ultimo_fallo_firma ? String(row.ultimo_fallo_firma) : null,
      version: Number(row.version ?? 1),
      actualizadoEn: String(row.actualizado_en ?? ''),
      creadoPor: row.creado_por ? String(row.creado_por) : null,
      creadorNombre: row.creador_nombre ? String(row.creador_nombre) : null,
      categoriaDocumental,
      plantillaVersion: Number(meta.plantillaVersion ?? 1),
      sha256Pdf: row.sha256_pdf ? String(row.sha256_pdf) : null,
      s3Key: row.s3_key ? String(row.s3_key) : null,
      firmasRequeridas,
      firmantesPendientes,
      firmasCompletadas: planVivo.firmasCompletadas,
      estadoFirmaResumen,
      firmaTecnicaCompletada,
      emisionOficialBloqueada,
      siguienteFirmanteCargo: siguienteEtiqueta,
      siguienteFirmanteNombre: siguienteEtiqueta,
      pendienteDeMiFirma: esPendienteDeFirmaDelActor(row, actorId, actor, planVivo),
      yaFirmeDocumento: planVivo.firmantesCompletadosIds.includes(actorId),
      tienePdfFirmado: planVivo.firmasCompletadas > 0 && !esInactivoDoc,
      accionesPermitidas: calcularAccionesPermitidas(row, actorId, actor, planVivo),
    };
  });

  const documentosCombinados =
    resFiltradas.length === 0
      ? documentosInst
      : [...documentosInst, ...resFiltradas]
          .sort((a, b) => {
            if (q.orden === 'actualizado_asc') return a.actualizadoEn.localeCompare(b.actualizadoEn);
            if (q.orden === 'fecha_desc') return (b.fechaDocumento || b.actualizadoEn).localeCompare(a.fechaDocumento || a.actualizadoEn) || b.actualizadoEn.localeCompare(a.actualizadoEn);
            if (q.orden === 'fecha_asc') return (a.fechaDocumento || a.actualizadoEn).localeCompare(b.fechaDocumento || b.actualizadoEn) || a.actualizadoEn.localeCompare(b.actualizadoEn);
            if (q.orden === 'asunto_asc') return a.asunto.toLowerCase().localeCompare(b.asunto.toLowerCase());
            return b.actualizadoEn.localeCompare(a.actualizadoEn);
          })
          .slice(offset, offset + q.limite);

  return {
    esquemaM42Disponible: true,
    documentos: documentosCombinados,
    contadores,
    paginacion: {
      pagina: q.pagina,
      limite: q.limite,
      total,
      totalPaginas: total > 0 ? Math.ceil(total / q.limite) : 0,
    },
  };
}

export async function obtenerVersionVigentePlantillaNumero(db: Conexion, tipoCodigo: string): Promise<number> {
  try {
    const det = await obtenerDetallePlantillaVersionada(db, tipoCodigo);
    return det.versionVigente;
  } catch {
    return 1;
  }
}

export { obtenerContextoAutomaticoDocumento };
