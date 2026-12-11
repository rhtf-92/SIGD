import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { esModoEstrictoAutorizacion } from '../../core/auth/authorization.service.js';
import type { ActorDocuCore } from './docucore.auth.js';
import { obtenerUnidadesVigentesActor } from './memorandos.auth.js';
import {
  esEntornoLaboratorioPlantillas,
  evaluarPoliticaDocumentalUnidad,
  formatearNumeroPorConfiguracion,
  obtenerConfiguracionTipoPorCodigoOId,
} from './politicasDocumentales.service.js';
import type { OpcionesMemorandosService } from './memorandos.service.js';
import {
  RequerimientoInternoPdfService,
  type ItemRequerimientoPdfDto,
} from './requerimientoInternoPdf.service.js';
import {
  clasificarParaArchivoAutomatico,
  type ClasificacionArchivoAutomatico,
} from '../rutadoc/clasificadorArchivoAutomatico.service.js';

export type EstadoRequerimientoInterno =
  | 'BORRADOR'
  | 'EMITIDO'
  | 'PENDIENTE_REVISION'
  | 'OBSERVADO'
  | 'CORRECCION_SOLICITADA'
  | 'APROBADO'
  | 'RECHAZADO'
  | 'ATENDIDO_PARCIAL'
  | 'ATENDIDO_TOTAL'
  | 'ENTREGADO'
  | 'CERRADO'
  | 'ANULADO';

export type DecisionAutorizacionRequerimiento =
  | 'APROBAR'
  | 'RECHAZAR'
  | 'OBSERVAR'
  | 'SOLICITAR_CORRECCION';

export interface ItemAprobacionInput {
  itemId: string;
  cantidadAprobada: number;
}

export interface RegistrarAbastecimientoInput {
  items: Array<{
    itemId: string;
    disponibilidadInformada: number;
    cantidadAtendida: number;
    motivoAtencionParcial?: string | null;
    motivoRechazo?: string | null;
    evidenciaSustentoId?: string | null;
  }>;
  evidenciaSustentoId?: string | null;
  observacionGeneral?: string | null;
  versionEsperada?: number;
  idempotencyKey?: string | null;
}

export interface RegistrarEntregaInput {
  responsableEntregaId?: string | null;
  responsableRecepcionId: string;
  items: Array<{
    itemId: string;
    cantidadEntregada: number;
    estadoBien?: 'CONFORME' | 'PARCIAL' | 'OBSERVADO' | 'NO_CONFORME';
  }>;
  observaciones?: string | null;
  estadoBien?: 'CONFORME' | 'PARCIAL' | 'OBSERVADO' | 'NO_CONFORME';
  evidenciaSustentoId?: string | null;
  conformidadEstado?: 'PENDIENTE' | 'OTORGADA' | 'DISCONFORME';
  conformidadObservacion?: string | null;
  cerrarAlConfirmar?: boolean;
  versionEsperada?: number;
  idempotencyKey: string;
}

export interface RegistrarConformidadInput {
  entregaId: string;
  conformidadEstado: 'OTORGADA' | 'DISCONFORME';
  conformidadObservacion?: string | null;
  evidenciaSustentoId?: string | null;
  cerrarRequerimiento?: boolean;
  versionEsperada?: number;
  idempotencyKey?: string | null;
}

export type PrioridadRequerimiento = 'BAJA' | 'NORMAL' | 'ALTA' | 'URGENTE';

export interface ItemRequerimientoInput {
  tipoItem: 'BIEN' | 'SERVICIO';
  nombreBienServicio: string;
  descripcion: string;
  cantidad: number;
  unidadMedida: string;
  observacion?: string | null;
}

export interface CrearRequerimientoBorradorInput {
  areaSolicitanteId: string;
  areaDestinatariaId?: string | null;
  responsableSolicitanteId?: string | null;
  asunto: string;
  justificacion: string;
  prioridad?: PrioridadRequerimiento;
  observaciones?: string | null;
  items: ItemRequerimientoInput[];
  idempotencyKey?: string | null;
}

export interface ActualizarRequerimientoBorradorInput {
  areaDestinatariaId?: string | null;
  responsableSolicitanteId?: string | null;
  asunto?: string;
  justificacion?: string;
  prioridad?: PrioridadRequerimiento;
  observaciones?: string | null;
  items?: ItemRequerimientoInput[];
  versionEsperada: number;
}

export interface RequerimientoInternoDetalleDto {
  requerimientoId: string;
  codigoBorrador: string;
  documentoInternoId: string;
  numeroDocumento: string | null;
  numeroCorrelativo: number | null;
  estadoDocumentoInterno: string;
  plantillaCodigo: string;
  plantillaVersion: number;
  plantillaAprobadaOficial: boolean;
  siglaProvisional: string | null;
  siglaAprobadaOficial: boolean;
  estado: EstadoRequerimientoInterno;
  etapaRevisionEstado: string;
  etapaAutorizacionEstado: string;
  etapaAbastecimientoEstado: string;
  etapaEntregaEstado: string;
  configCircuito: {
    configId: string;
    codigoCircuito: string;
    version: number;
    unidadRevisionAreaId: string | null;
    unidadRevisionCodigo: string | null;
    unidadRevisionNombre: string | null;
    observacionProvisionalLabHabilitada: boolean;
    unidadAprobadoraAreaId: string | null;
    unidadAprobadoraCodigo: string | null;
    unidadAprobadoraNombre: string | null;
    permisoAprobacionRequerido: string | null;
    autorizacionConfirmadaInstitucional: boolean;
    unidadAbastecimientoAreaId: string | null;
    unidadAbastecimientoCodigo: string | null;
    unidadAbastecimientoNombre: string | null;
    unidadAlmacenAreaId: string | null;
    unidadAlmacenCodigo: string | null;
    unidadAlmacenNombre: string | null;
    unidadAdministrativaAreaId: string | null;
    unidadAdministrativaCodigo: string | null;
    unidadAdministrativaNombre: string | null;
    unidadEjecutoraAreaId: string | null;
    unidadEjecutoraCodigo: string | null;
    unidadEjecutoraNombre: string | null;
    abastecimientoConfirmadoInstitucional: boolean;
    unidadEntregaAreaId: string | null;
    unidadEntregaCodigo: string | null;
    unidadEntregaNombre: string | null;
    entregaConfirmadaInstitucional: boolean;
    conformidadCargoCodigo: string | null;
    conformidadPerfilCodigo: string | null;
    conformidadConfirmadaInstitucional: boolean;
    documentosRequeridosPorActuacion: Record<string, string[]>;
    permisosPorTransicion: Record<string, string>;
    esProvisionalLab: boolean;
    aprobadoOficial: boolean;
    observacionInstitucional: string | null;
  };
  areaSolicitanteId: string;
  areaSolicitanteCodigo: string;
  areaSolicitanteNombre: string;
  areaDestinatariaId: string | null;
  areaDestinatariaCodigo: string | null;
  areaDestinatariaNombre: string | null;
  responsableSolicitanteId: string;
  responsableSolicitanteNombre: string;
  creadoPor: string;
  creadoPorNombre: string;
  emitidoPor: string | null;
  emitidoEn: string | null;
  asunto: string;
  justificacion: string;
  prioridad: PrioridadRequerimiento;
  observaciones: string | null;
  observacionRevisionActual: string | null;
  respuestaObservacionActual: string | null;
  motivoSolicitudCorreccion: string | null;
  disponibilidadInformada: number | null;
  cantidadAprobada: number | null;
  cantidadAtendida: number | null;
  motivoRechazo: string | null;
  fechaEntrega: string | null;
  conformidadObservacion: string | null;
  sha256Pdf: string | null;
  archivoAutomatico: ClasificacionArchivoAutomatico | null;
  versionConcurrencia: number;
  creadoEn: string;
  actualizadoEn: string;
  items: Array<{
    itemId: string;
    orden: number;
    tipoItem: 'BIEN' | 'SERVICIO';
    nombreBienServicio: string;
    descripcion: string;
    cantidad: number;
    unidadMedida: string;
    cantidadAprobada: number | null;
    disponibilidadInformada: number | null;
    cantidadAtendida: number | null;
    saldoPendiente: number | null;
    motivoAtencionParcial: string | null;
    motivoRechazo: string | null;
    evidenciaSustentoId: string | null;
    observacion: string | null;
  }>;
  sustentos: Array<{
    sustentoId: string;
    nombreArchivo: string;
    mimeType: string;
    tamanoBytes: number;
    sha256: string;
    subidoPor: string;
    creadoEn: string;
  }>;
  entregas: Array<{
    entregaId: string;
    responsableEntregaId: string;
    responsableEntregaNombre: string;
    responsableRecepcionId: string;
    responsableRecepcionNombre: string;
    unidadEntregaAreaId: string | null;
    fechaEntrega: string;
    detalleItems: Array<{
      itemId: string;
      nombreBienServicio: string;
      cantidadEntregada: number;
      unidadMedida: string;
      estadoBien: string;
    }>;
    observaciones: string | null;
    estadoBien: string;
    conformidadEstado: string;
    conformidadActorId: string | null;
    conformidadActorNombre: string | null;
    conformidadFecha: string | null;
    conformidadObservacion: string | null;
    evidenciaSustentoId: string | null;
    cantidadesInmutables: boolean;
    cerradoEn: string | null;
    cerradoPor: string | null;
  }>;
  historial: Array<{
    historialId: string;
    tipoEvento: string;
    estadoAnterior: string | null;
    estadoPosterior: string;
    etapaAutorizacionSnap: string | null;
    actorUsuarioId: string | null;
    actorNombre: string | null;
    actorAreaCodigo: string | null;
    detalle: string | null;
    creadoEn: string;
  }>;
  capacidades: {
    puedeEditarBorrador: boolean;
    puedeEmitir: boolean;
    puedeObservar: boolean;
    puedeResponderObservacion: boolean;
    puedeAprobar: boolean;
    puedeRechazar: boolean;
    puedeSolicitarCorreccion: boolean;
    motivoBloqueoAprobacion: string | null;
    puedeAbastecerOEntregar: boolean;
    motivoBloqueoAbastecimiento: string | null;
    puedeEntregar: boolean;
    motivoBloqueoEntrega: string | null;
    puedeDarConformidad: boolean;
    motivoBloqueoConformidad: string | null;
    puedeAtenderDirecto: boolean;
  };
}

export interface NotificacionInternaRequerimientoDto {
  id: string;
  asunto: string;
  tipoActo: string;
  numeroDocumento: string | null;
  estado: string;
  fechaDeposito: string;
  fechaLectura: string | null;
  cuerpo: Record<string, unknown>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function crearClienteS3Opcional(s3Externo?: S3Client): { s3?: S3Client; bucket: string; dirLocal: string } {
  const moduloActual = path.dirname(fileURLToPath(import.meta.url));
  const dirLocal = process.env.MEMORANDO_STORAGE_DIR?.trim()
    ? path.resolve(process.env.MEMORANDO_STORAGE_DIR.trim(), 'requerimientos-internos')
    : path.resolve(moduloActual, '../../../storage/requerimientos-internos');

  let bucket = process.env.S3_BUCKET_DOCUMENTOS || process.env.S3_BUCKET || 'sigd-lab-documentos';
  let s3 = s3Externo;

  if (!s3 && process.env.MEMORANDO_STORAGE_MODE?.trim().toLowerCase() !== 'local') {
    const tieneEndpoint = Boolean(process.env.S3_ENDPOINT || process.env.MINIO_ENDPOINT);
    const esTest = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
    if (tieneEndpoint && (!esTest || process.env.MEMORANDO_STORAGE_S3_AUTO === 'true')) {
      try {
        const cfg = obtenerConfiguracionS3();
        bucket = cfg.bucketDocumentos ?? cfg.bucket;
        s3 = new S3Client({
          endpoint: cfg.endpoint,
          region: cfg.region,
          credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
          forcePathStyle: cfg.forcePathStyle,
        });
      } catch {
        s3 = undefined;
      }
    }
  } else if (s3) {
    try {
      const cfg = obtenerConfiguracionS3();
      bucket = cfg.bucketDocumentos ?? cfg.bucket;
    } catch {
      // mantener fallback
    }
  }

  return { s3, bucket, dirLocal };
}

function esAuditorSoloLectura(actor: ActorDocuCore): boolean {
  return Boolean(
    actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
  );
}

export class RequerimientosInternosService {
  private readonly pdfService = new RequerimientoInternoPdfService();
  private readonly s3?: S3Client;
  private readonly bucket: string;
  private readonly dirLocal: string;

  constructor(opciones?: OpcionesMemorandosService | S3Client) {
    const s3Ext =
      opciones && typeof (opciones as S3Client).send === 'function'
        ? (opciones as S3Client)
        : (opciones as OpcionesMemorandosService | undefined)?.s3Client;
    const storageCfg = crearClienteS3Opcional(s3Ext);
    this.s3 = storageCfg.s3;
    this.bucket = storageCfg.bucket;
    this.dirLocal = storageCfg.dirLocal;
  }

  private async guardarBinario(keyRelativa: string, bytes: Buffer, contentType: string): Promise<string> {
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const s3Key = `requerimientos-internos/${keyRelativa}`;

    if (this.s3) {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: s3Key,
          Body: bytes,
          ContentType: contentType,
          Metadata: { sha256 },
        }),
      );
    }

    const rutaLocal = path.resolve(this.dirLocal, keyRelativa);
    fs.mkdirSync(path.dirname(rutaLocal), { recursive: true });
    const tmp = `${rutaLocal}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, rutaLocal);

    return sha256;
  }

  private async leerBinario(keyRelativa: string, bucketOverride?: string): Promise<Buffer | null> {
    const s3Key = keyRelativa.startsWith('requerimientos-internos/')
      ? keyRelativa
      : `requerimientos-internos/${keyRelativa}`;

    if (this.s3) {
      try {
        const res = await this.s3.send(
          new GetObjectCommand({ Bucket: bucketOverride || this.bucket, Key: s3Key }),
        );
        if (res.Body) {
          return Buffer.from(await res.Body.transformToByteArray());
        }
      } catch {
        // continuar a disco local
      }
    }

    const limpia = keyRelativa.replace(/^requerimientos-internos\//, '');
    const rutaLocal = path.resolve(this.dirLocal, limpia);
    if (fs.existsSync(rutaLocal)) {
      return fs.readFileSync(rutaLocal);
    }
    return null;
  }

  private exigirNotAuditor(actor: ActorDocuCore): void {
    if (esModoEstrictoAutorizacion() && esAuditorSoloLectura(actor)) {
      throw new ForbiddenError({
        code: 'PERFIL_SOLO_LECTURA_AUDITORIA',
        detail: 'El perfil AUDITOR_INSTITUCIONAL es estrictamente de solo lectura y no puede crear, modificar ni emitir requerimientos.',
      });
    }
  }

  private async verificarLaboratorioParaPlantilla(
    db: Pool | PoolClient,
    codigoTipo = 'REQ_INT',
  ): Promise<void> {
    const cfg = await obtenerConfiguracionTipoPorCodigoOId(db, codigoTipo);
    if (!cfg) {
      throw new AppError({
        status: 500,
        code: 'CONFIG_REQ_INT_AUSENTE',
        message: 'El tipo documental REQ_INT no está configurado en el esquema actual.',
      });
    }
    if (!cfg.aprobado_oficial && !esEntornoLaboratorioPlantillas()) {
      throw new AppError({
        status: 403,
        code: 'PLANTILLA_PROVISIONAL_SOLO_LAB',
        message: 'La plantilla provisional REQUERIMIENTO_INTERNO_A4_V1 solo está habilitada en laboratorio sigd_lab.',
      });
    }
  }

  private async generarCodigoBorrador(cliente: PoolClient): Promise<string> {
    const anio = new Date().getFullYear();
    const pref = `BORR-REQ-${anio}-`;
    const res = await cliente.query<{ seq: string }>(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(codigo_borrador, '^BORR-REQ-[0-9]+-', ''), '')::int), 0) + 1 AS seq
         FROM sigd_doc.requerimiento_interno
        WHERE codigo_borrador LIKE $1`,
      [`${pref}%`],
    );
    const seq = Number(res.rows[0]?.seq ?? 1);
    return `${pref}${String(seq).padStart(6, '0')}`;
  }

  private async cargarCircuitoParaArea(
    db: Pool | PoolClient,
    areaSolicitanteId: string,
  ) {
    const res = await db.query<{
      config_id: string;
      codigo_circuito: string;
      version: number;
      area_solicitante_id: string | null;
      unidad_revision_area_id: string | null;
      observacion_provisional_lab_habilitada: boolean;
      unidad_aprobadora_area_id: string | null;
      permiso_aprobacion_requerido: string | null;
      autorizacion_confirmada_institucional: boolean;
      etapa_autorizacion_estado_defecto: string;
      unidad_abastecimiento_area_id: string | null;
      unidad_almacen_area_id: string | null;
      unidad_administrativa_area_id: string | null;
      unidad_ejecutora_area_id: string | null;
      abastecimiento_confirmado_institucional: boolean;
      etapa_abastecimiento_estado_defecto: string;
      unidad_entrega_area_id: string | null;
      entrega_confirmada_institucional: boolean;
      etapa_entrega_estado_defecto: string;
      conformidad_cargo_codigo: string | null;
      conformidad_perfil_codigo: string | null;
      conformidad_confirmada_institucional: boolean;
      documentos_requeridos_por_actuacion: Record<string, string[]> | null;
      permisos_por_transicion: Record<string, string> | null;
      es_provisional_lab: boolean;
      aprobado_oficial: boolean;
      observacion_institucional: string | null;
    }>(
      `SELECT config_id::text, codigo_circuito, version, area_solicitante_id::text,
              unidad_revision_area_id::text, observacion_provisional_lab_habilitada,
              unidad_aprobadora_area_id::text, permiso_aprobacion_requerido,
              autorizacion_confirmada_institucional, etapa_autorizacion_estado_defecto,
              unidad_abastecimiento_area_id::text, unidad_almacen_area_id::text,
              unidad_administrativa_area_id::text, unidad_ejecutora_area_id::text,
              abastecimiento_confirmado_institucional, etapa_abastecimiento_estado_defecto,
              unidad_entrega_area_id::text, entrega_confirmada_institucional,
              etapa_entrega_estado_defecto, conformidad_cargo_codigo,
              conformidad_perfil_codigo, conformidad_confirmada_institucional,
              documentos_requeridos_por_actuacion, permisos_por_transicion,
              es_provisional_lab, aprobado_oficial, observacion_institucional
         FROM sigd_doc.configuracion_requerimiento_circuito
        WHERE activo = TRUE
          AND (area_solicitante_id = $1::uuid OR area_solicitante_id IS NULL)
        ORDER BY (area_solicitante_id = $1::uuid) DESC, version DESC
        LIMIT 1`,
      [areaSolicitanteId],
    );
    if (res.rowCount === 0) {
      throw new AppError({
        status: 422,
        code: 'CIRCUITO_REQUERIMIENTO_NO_CONFIGURADO',
        message: 'La unidad solicitante no cuenta con un circuito configurado para requerimientos internos.',
      });
    }
    return res.rows[0];
  }

  private resolverPermisoTransicion(
    cfg: {
      permisos_por_transicion?: Record<string, string> | null;
      permiso_aprobacion_requerido?: string | null;
    },
    transicion: string,
    fallback: string,
  ): string {
    const mapa = cfg.permisos_por_transicion ?? {};
    const explicito = typeof mapa[transicion] === 'string' ? mapa[transicion].trim() : '';
    if (explicito) return explicito;
    if (transicion === 'APROBAR' && cfg.permiso_aprobacion_requerido) {
      return cfg.permiso_aprobacion_requerido;
    }
    return fallback;
  }

  private async validarDocumentosRequeridos(
    cliente: PoolClient,
    requerimientoId: string,
    cfg: { documentos_requeridos_por_actuacion?: Record<string, string[]> | null },
    transicion: string,
  ): Promise<void> {
    const mapa = cfg.documentos_requeridos_por_actuacion ?? {};
    const requeridos = Array.isArray(mapa[transicion]) ? mapa[transicion] : [];
    if (requeridos.length === 0) return;

    for (const codigoDoc of requeridos) {
      if (codigoDoc === 'REQ_INT') {
        const docRes = await cliente.query<{ numero_documento: string | null; sha256_preliminar: string | null }>(
          `SELECT di.numero_documento, di.sha256_preliminar
             FROM sigd_doc.requerimiento_interno ri
             JOIN sigd_doc.documento_interno di ON di.documento_interno_id = ri.documento_interno_id
            WHERE ri.requerimiento_id = $1::uuid`,
          [requerimientoId],
        );
        const doc = docRes.rows[0];
        if (!doc?.numero_documento || !doc?.sha256_preliminar) {
          throw new ConflictError({
            code: 'DOCUMENTO_REQUERIDO_FALTANTE',
            message: `La actuación ${transicion} exige documento REQ_INT emitido con correlativo e integridad SHA-256.`,
          });
        }
      } else {
        const sustRes = await cliente.query<{ sustento_id: string }>(
          `SELECT sustento_id::text
             FROM sigd_doc.requerimiento_interno_sustento
            WHERE requerimiento_id = $1::uuid
            LIMIT 1`,
          [requerimientoId],
        );
        if ((sustRes.rowCount ?? 0) === 0) {
          throw new ConflictError({
            code: 'DOCUMENTO_REQUERIDO_FALTANTE',
            message: `La actuación ${transicion} requiere documento o sustento (${codigoDoc}) adjunto.`,
          });
        }
      }
    }
  }

  private async emitirOutboxInterno(
    cliente: PoolClient,
    params: {
      requerimientoId: string;
      documentoInternoId: string;
      numeroDocumento: string | null;
      codigoBorrador: string;
      areaSolicitanteId: string;
      usuarioDestinatarioId: string;
      tipoActo: string;
      asunto: string;
      mensaje: string;
      estadoNuevo: string;
      idempotencyKey?: string | null;
    },
  ): Promise<void> {
    const payload = {
      requerimiento_id: params.requerimientoId,
      documento_interno_id: params.documentoInternoId,
      numero_documento: params.numeroDocumento ?? params.codigoBorrador,
      area_solicitante_id: params.areaSolicitanteId,
      usuario_id: params.usuarioDestinatarioId,
      tipo_acto: params.tipoActo,
      asunto: params.asunto,
      mensaje: params.mensaje,
      estado: params.estadoNuevo,
      solo_interno: true,
    };

    const corrRes = await cliente.query<{ id: string }>('SELECT gen_random_uuid()::text AS id');
    const correlationId = corrRes.rows[0].id;

    await cliente.query(
      `INSERT INTO sigd_audit.evento_outbox (
         correlation_id, agregado, tipo_evento, payload, estado
       ) VALUES (
         $1::uuid, 'REQUERIMIENTO_INTERNO', 'RequerimientoInternoActualizado', $2::jsonb, 'PENDIENTE'
       )`,
      [correlationId, JSON.stringify(payload)],
    );
  }

  private async obtenerUsuariosInternosDeAreas(
    cliente: PoolClient,
    areaIds: Array<string | null | undefined>,
  ): Promise<string[]> {
    const validos = Array.from(new Set(areaIds.filter((x): x is string => Boolean(x && UUID_RE.test(x)))));
    if (validos.length === 0) return [];
    const res = await cliente.query<{ id_usuario: string }>(
      `SELECT DISTINCT apo.id_usuario::text AS id_usuario
         FROM sigd_org.asignacion_perfil_operativo apo
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = apo.id_usuario AND cu.activo = true
         JOIN sigd_org.perfil_operativo po ON po.perfil_id = apo.perfil_id AND po.vigente = true
        WHERE apo.area_id = ANY($1::uuid[])
          AND apo.estado = 'ACTIVO'
          AND apo.vigente_desde <= clock_timestamp()
          AND (apo.vigente_hasta IS NULL OR apo.vigente_hasta > clock_timestamp())
          AND po.codigo NOT IN ('CIUDADANO_PORTAL', 'AUDITOR_INSTITUCIONAL', 'ADMINISTRADOR_SIGD')`,
      [validos],
    );
    return res.rows.map((r) => r.id_usuario);
  }

  private async verificarIdempotenciaOVerificarConcurrencia(
    cliente: PoolClient,
    reqId: string,
    versionActual: number,
    versionEsperada?: number,
    idempotencyKey?: string | null,
  ): Promise<{ yaProcesado: boolean }> {
    if (idempotencyKey) {
      const histRes = await cliente.query<{ historial_id: string }>(
        `SELECT historial_id::text FROM sigd_doc.requerimiento_interno_historial
          WHERE requerimiento_id = $1::uuid AND idempotency_key = $2 LIMIT 1`,
        [reqId, idempotencyKey],
      );
      if (histRes.rowCount && histRes.rowCount > 0) {
        return { yaProcesado: true };
      }
    }
    if (versionEsperada !== undefined && versionActual !== versionEsperada) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA',
        message: 'El requerimiento fue modificado por otra operación reciente. Recargue antes de reintentar.',
      });
    }
    return { yaProcesado: false };
  }

  public async crearBorrador(
    pool: Pool,
    actor: ActorDocuCore,
    input: CrearRequerimientoBorradorInput,
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);
    await this.verificarLaboratorioParaPlantilla(pool, 'REQ_INT');

    if (!input.items || input.items.length === 0) {
      throw new ValidationError({
        message: 'Debe registrar al menos un bien o servicio estructurado en el requerimiento.',
        invalidParams: [{ name: 'items', reason: 'ITEMS_REQUERIDOS' }],
      });
    }

    const politica = await evaluarPoliticaDocumentalUnidad(pool, actor, {
      areaEmisoraId: input.areaSolicitanteId,
      tipoDocumentalCodigo: 'REQ_INT',
      accion: 'REDACTAR',
    });
    if (!politica.autorizado) {
      throw new ForbiddenError({
        code: politica.codigo_denegacion ?? 'SIN_COMPETENCIA_UNIDAD_SOLICITANTE',
        detail:
          politica.motivo_denegacion ??
          'No posee competencia vigente en la unidad solicitante para redactar requerimientos internos.',
      });
    }

    if (input.idempotencyKey) {
      const prev = await pool.query<{ requerimiento_id: string }>(
        `SELECT requerimiento_id::text FROM sigd_doc.requerimiento_interno
          WHERE idempotency_key_creacion = $1 LIMIT 1`,
        [input.idempotencyKey],
      );
      if (prev.rows[0]?.requerimiento_id) {
        return this.obtenerPorId(pool, actor, prev.rows[0].requerimiento_id);
      }
    }

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const areaRes = await cliente.query<{ area_id: string; vigente: boolean }>(
        `SELECT area_id::text, vigente FROM sigd_org.area WHERE area_id = $1::uuid`,
        [input.areaSolicitanteId],
      );
      if (!areaRes.rows[0]?.vigente) {
        throw new ValidationError({
          message: 'La unidad solicitante no existe o no está vigente.',
          invalidParams: [{ name: 'areaSolicitanteId', reason: 'AREA_INVALIDA' }],
        });
      }

      if (input.areaDestinatariaId) {
        if (input.areaDestinatariaId === input.areaSolicitanteId) {
          throw new ValidationError({
            message: 'La unidad destinataria debe ser distinta a la unidad solicitante.',
            invalidParams: [{ name: 'areaDestinatariaId', reason: 'DESTINO_IGUAL_ORIGEN' }],
          });
        }
        const destRes = await cliente.query<{ vigente: boolean }>(
          `SELECT vigente FROM sigd_org.area WHERE area_id = $1::uuid`,
          [input.areaDestinatariaId],
        );
        if (!destRes.rows[0]?.vigente) {
          throw new ValidationError({
            message: 'La unidad destinataria indicada no existe o no está vigente.',
            invalidParams: [{ name: 'areaDestinatariaId', reason: 'AREA_DESTINO_INVALIDA' }],
          });
        }
      }

      const responsableId = input.responsableSolicitanteId || actor.idUsuario;
      const cfg = await this.cargarCircuitoParaArea(cliente, input.areaSolicitanteId);
      const codigoBorrador = await this.generarCodigoBorrador(cliente);

      const tipoRes = await cliente.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'REQ_INT' LIMIT 1`,
      );
      if (!tipoRes.rows[0]) {
        throw new AppError({
          status: 500,
          code: 'TIPO_REQ_INT_AUSENTE',
          message: 'El tipo documental REQ_INT no existe en sigd_doc.tipo_documento.',
        });
      }

      // 1. Documento interno DocuCore en BORRADOR (SIN correlativo ni número oficial todavía)
      const docIns = await cliente.query<{ documento_interno_id: string }>(
        `INSERT INTO sigd_doc.documento_interno (
           tipo_documental_id, area_emisora_id, area_destinataria_id,
           asunto, referencia, creado_por, estado, plantilla_codigo, plantilla_version
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid,
           $4, $5, $6::uuid, 'BORRADOR', 'REQUERIMIENTO_INTERNO_A4_V1', 1
         )
         RETURNING documento_interno_id::text`,
        [
          tipoRes.rows[0].tipo_documental_id,
          input.areaSolicitanteId,
          input.areaDestinatariaId ?? null,
          input.asunto.trim(),
          `Requerimiento interno borrador ${codigoBorrador}`,
          actor.idUsuario,
        ],
      );
      const docInternoId = docIns.rows[0].documento_interno_id;

      // 2. Requerimiento interno estructurado
      const reqIns = await cliente.query<{ requerimiento_id: string }>(
        `INSERT INTO sigd_doc.requerimiento_interno (
           codigo_borrador, documento_interno_id, config_circuito_id,
           area_solicitante_id, area_destinataria_id, responsable_solicitante_id,
           creado_por, estado, etapa_autorizacion_estado, etapa_abastecimiento_estado,
           etapa_entrega_estado, asunto, justificacion, prioridad, observaciones, idempotency_key_creacion
         ) VALUES (
           $1, $2::uuid, $3::uuid,
           $4::uuid, $5::uuid, $6::uuid,
           $7::uuid, 'BORRADOR', $8, $9,
           $10, $11, $12, $13, $14, $15
         )
         RETURNING requerimiento_id::text`,
        [
          codigoBorrador,
          docInternoId,
          cfg.config_id,
          input.areaSolicitanteId,
          input.areaDestinatariaId ?? null,
          responsableId,
          actor.idUsuario,
          cfg.etapa_autorizacion_estado_defecto,
          cfg.etapa_abastecimiento_estado_defecto,
          cfg.etapa_entrega_estado_defecto ?? 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
          input.asunto.trim(),
          input.justificacion.trim(),
          input.prioridad ?? 'NORMAL',
          input.observaciones?.trim() || null,
          input.idempotencyKey ?? null,
        ],
      );
      const reqId = reqIns.rows[0].requerimiento_id;

      for (let i = 0; i < input.items.length; i++) {
        const it = input.items[i];
        await cliente.query(
          `INSERT INTO sigd_doc.requerimiento_interno_item (
             requerimiento_id, orden, tipo_item, nombre_bien_servicio,
             descripcion, cantidad, unidad_medida, observacion
           ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8)`,
          [
            reqId,
            i + 1,
            it.tipoItem,
            it.nombreBienServicio.trim(),
            it.descripcion.trim(),
            it.cantidad,
            it.unidadMedida.trim(),
            it.observacion?.trim() || null,
          ],
        );
      }

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, metadatos
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'BORRADOR_CREADO', NULL, 'BORRADOR', $4, $5, $6::jsonb)`,
        [
          reqId,
          actor.idUsuario,
          input.areaSolicitanteId,
          cfg.etapa_autorizacion_estado_defecto,
          `Borrador ${codigoBorrador} creado con ${input.items.length} ítem(s) estructurado(s), sin correlativo oficial.`,
          JSON.stringify({ itemsCount: input.items.length, documentoInternoId: docInternoId }),
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, reqId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async actualizarBorrador(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    input: ActualizarRequerimientoBorradorInput,
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        documento_interno_id: string;
        area_solicitante_id: string;
        estado: string;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, documento_interno_id::text, area_solicitante_id::text,
                estado, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];

      const pol = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: reqRow.area_solicitante_id,
        tipoDocumentalCodigo: 'REQ_INT',
        accion: 'REDACTAR',
      });
      if (!pol.autorizado) {
        throw new ForbiddenError({
          code: pol.codigo_denegacion ?? 'SIN_COMPETENCIA_EDICION_BORRADOR',
          detail: pol.motivo_denegacion ?? 'No pertenece a la unidad solicitante para editar este requerimiento.',
        });
      }

      if (reqRow.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'REQUERIMIENTO_YA_EMITIDO',
          message: `El requerimiento ya fue emitido/tramitado (${reqRow.estado}) y es inmutable como borrador.`,
        });
      }

      await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        input.versionEsperada,
      );

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET area_destinataria_id = CASE WHEN $2::boolean THEN $3::uuid ELSE area_destinataria_id END,
                responsable_solicitante_id = COALESCE($4::uuid, responsable_solicitante_id),
                asunto = COALESCE($5, asunto),
                justificacion = COALESCE($6, justificacion),
                prioridad = COALESCE($7, prioridad),
                observaciones = CASE WHEN $8::boolean THEN $9 ELSE observaciones END,
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [
          requerimientoId,
          input.areaDestinatariaId !== undefined,
          input.areaDestinatariaId ?? null,
          input.responsableSolicitanteId ?? null,
          input.asunto?.trim() ?? null,
          input.justificacion?.trim() ?? null,
          input.prioridad ?? null,
          input.observaciones !== undefined,
          input.observaciones?.trim() || null,
        ],
      );

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET asunto = COALESCE($2, asunto),
                area_destinataria_id = CASE WHEN $3::boolean THEN $4::uuid ELSE area_destinataria_id END,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid AND estado = 'BORRADOR'`,
        [
          reqRow.documento_interno_id,
          input.asunto?.trim() ?? null,
          input.areaDestinatariaId !== undefined,
          input.areaDestinatariaId ?? null,
        ],
      );

      if (input.items) {
        if (input.items.length === 0) {
          throw new ValidationError({
            message: 'El requerimiento debe mantener al menos un ítem estructurado.',
            invalidParams: [{ name: 'items', reason: 'ITEMS_REQUERIDOS' }],
          });
        }
        await cliente.query(`DELETE FROM sigd_doc.requerimiento_interno_item WHERE requerimiento_id = $1::uuid`, [
          requerimientoId,
        ]);
        for (let i = 0; i < input.items.length; i++) {
          const it = input.items[i];
          await cliente.query(
            `INSERT INTO sigd_doc.requerimiento_interno_item (
               requerimiento_id, orden, tipo_item, nombre_bien_servicio,
               descripcion, cantidad, unidad_medida, observacion
             ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8)`,
            [
              requerimientoId,
              i + 1,
              it.tipoItem,
              it.nombreBienServicio.trim(),
              it.descripcion.trim(),
              it.cantidad,
              it.unidadMedida.trim(),
              it.observacion?.trim() || null,
            ],
          );
        }
      }

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, detalle
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'BORRADOR_EDITADO', 'BORRADOR', 'BORRADOR', $4)`,
        [
          requerimientoId,
          actor.idUsuario,
          reqRow.area_solicitante_id,
          'Borrador de requerimiento actualizado previo a su emisión.',
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async emitirRequerimiento(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    params: { versionEsperada?: number; idempotencyKey?: string | null } = {},
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);
    await this.verificarLaboratorioParaPlantilla(pool, 'REQ_INT');

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const reqRes = await cliente.query<{
        requerimiento_id: string;
        codigo_borrador: string;
        documento_interno_id: string;
        config_circuito_id: string;
        area_solicitante_id: string;
        area_destinataria_id: string | null;
        estado: string;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, codigo_borrador, documento_interno_id::text,
                config_circuito_id::text, area_solicitante_id::text, area_destinataria_id::text,
                estado, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];

      const pol = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: reqRow.area_solicitante_id,
        tipoDocumentalCodigo: 'REQ_INT',
        accion: 'EMITIR',
      });
      if (!pol.autorizado) {
        throw new ForbiddenError({
          code: pol.codigo_denegacion ?? 'SIN_COMPETENCIA_EMISION',
          detail:
            pol.motivo_denegacion ??
            'No cuenta con facultades vigentes en la unidad origen para emitir el requerimiento.',
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        params.versionEsperada,
        params.idempotencyKey,
      );
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      if (reqRow.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo un requerimiento en BORRADOR puede emitirse. Estado actual: ${reqRow.estado}.`,
        });
      }

      // Validar que existan ítems
      const itemCnt = await cliente.query<{ c: string }>(
        `SELECT count(*)::text AS c FROM sigd_doc.requerimiento_interno_item WHERE requerimiento_id = $1::uuid`,
        [requerimientoId],
      );
      if (Number(itemCnt.rows[0]?.c ?? 0) === 0) {
        throw new ValidationError({
          message: 'No se puede emitir un requerimiento sin ítems estructurados.',
        });
      }

      // Bloquear y obtener correlativo único al emitir en sigd_doc.secuencia_documental_unidad
      const tipoRes = await cliente.query<{ tipo_documental_id: string; formato_numeracion: string | null }>(
        `SELECT td.tipo_documental_id::text, c.formato_numeracion
           FROM sigd_doc.tipo_documento td
           JOIN sigd_doc.configuracion_tipo_documento c ON c.tipo_documental_id = td.tipo_documental_id
          WHERE td.codigo = 'REQ_INT'
          LIMIT 1`,
      );
      const tipoDoc = tipoRes.rows[0];
      if (!tipoDoc) {
        throw new AppError({ status: 500, code: 'TIPO_REQ_INT_AUSENTE', message: 'Falta tipo REQ_INT.' });
      }

      const siglaRes = await cliente.query<{ sigla_documental: string }>(
        `SELECT sigla_documental FROM sigd_doc.sigla_documental_area WHERE area_id = $1::uuid LIMIT 1`,
        [reqRow.area_solicitante_id],
      );
      const siglaEmisor = siglaRes.rows[0]?.sigla_documental;
      if (!siglaEmisor) {
        throw new AppError({
          status: 422,
          code: 'SIGLA_PROVISIONAL_AUSENTE',
          message: 'La unidad solicitante requiere una sigla documental registrada en sigd_doc.sigla_documental_area.',
        });
      }

      const anioFiscal = new Date().getFullYear();
      const seqRes = await cliente.query<{ ultimo_correlativo: number }>(
        `INSERT INTO sigd_doc.secuencia_documental_unidad (
           tipo_documental_id, anio_fiscal, area_id, ultimo_correlativo
         ) VALUES ($1::uuid, $2, $3::uuid, 1)
         ON CONFLICT (tipo_documental_id, anio_fiscal, area_id) DO UPDATE
           SET ultimo_correlativo = sigd_doc.secuencia_documental_unidad.ultimo_correlativo + 1,
               actualizado_en = now()
         RETURNING ultimo_correlativo`,
        [tipoDoc.tipo_documental_id, anioFiscal, reqRow.area_solicitante_id],
      );
      const correlativo = seqRes.rows[0].ultimo_correlativo;
      const numeroDocumento = formatearNumeroPorConfiguracion(
        tipoDoc.formato_numeracion,
        correlativo,
        anioFiscal,
        siglaEmisor,
      );

      // Generar PDF definitivo al emitir y persistir su SHA-256 en documento_interno
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'EMITIDO',
                emitido_por = $2::uuid,
                emitido_en = now(),
                anio_fiscal = $3,
                numero_correlativo = $4,
                sigla_emisor = $5,
                numero_documento = $6,
                referencia = $7,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [
          reqRow.documento_interno_id,
          actor.idUsuario,
          anioFiscal,
          correlativo,
          siglaEmisor,
          numeroDocumento,
          `Requerimiento ${reqRow.codigo_borrador}`,
        ],
      );

      const datosPdf = await this.recopilarDatosPdf(cliente, requerimientoId);
      const pdfBytes = await this.pdfService.generarPdfA4(datosPdf);
      const shaPdf = await this.guardarBinario(
        `emitidos/${reqRow.documento_interno_id}.pdf`,
        pdfBytes,
        'application/pdf',
      );

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET sha256_preliminar = $2,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [reqRow.documento_interno_id, shaPdf],
      );

      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = 'PENDIENTE_REVISION',
                emitido_por = $2::uuid,
                emitido_en = now(),
                etapa_autorizacion_estado = $3,
                etapa_abastecimiento_estado = $4,
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [
          requerimientoId,
          actor.idUsuario,
          cfg.etapa_autorizacion_estado_defecto,
          cfg.etapa_abastecimiento_estado_defecto,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, metadatos
         ) VALUES
         ($1::uuid, $2::uuid, $3::uuid, 'EMITIDO', 'BORRADOR', 'EMITIDO', $4, $5, $6::jsonb),
         ($1::uuid, $2::uuid, $3::uuid, 'ENVIADO_A_REVISION', 'EMITIDO', 'PENDIENTE_REVISION', $4, $7, $8::jsonb)`,
        [
          requerimientoId,
          actor.idUsuario,
          reqRow.area_solicitante_id,
          cfg.etapa_autorizacion_estado_defecto,
          `Requerimiento emitido con documento interno ${numeroDocumento} (correlativo ${correlativo}).`,
          JSON.stringify({ numeroDocumento, correlativo, shaPdf }),
          `Requerimiento puesto en revisión. Autorización institucional: ${cfg.etapa_autorizacion_estado_defecto}.`,
          JSON.stringify({ unidadRevisionAreaId: cfg.unidad_revision_area_id }),
        ],
      );

      if (params.idempotencyKey) {
        await cliente.query(
          `INSERT INTO sigd_doc.requerimiento_interno_historial (
             requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
             estado_anterior, estado_posterior, detalle, idempotency_key
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'EMITIDO_IDEMP', 'EMITIDO', 'PENDIENTE_REVISION', 'Marca de idempotencia', $4)
           ON CONFLICT DO NOTHING`,
          [requerimientoId, actor.idUsuario, reqRow.area_solicitante_id, params.idempotencyKey],
        );
      }

      // Notificación interna únicamente (nunca a ciudadanos ni a unidades ajenas)
      const destinatarios = await this.obtenerUsuariosInternosDeAreas(cliente, [
        reqRow.area_destinataria_id,
        cfg.unidad_revision_area_id,
      ]);
      for (const uid of destinatarios) {
        if (uid === actor.idUsuario) continue;
        await this.emitirOutboxInterno(cliente, {
          requerimientoId,
          documentoInternoId: reqRow.documento_interno_id,
          numeroDocumento,
          codigoBorrador: reqRow.codigo_borrador,
          areaSolicitanteId: reqRow.area_solicitante_id,
          usuarioDestinatarioId: uid,
          tipoActo: 'REQUERIMIENTO_INTERNO_EMITIDO',
          asunto: `Nuevo requerimiento interno ${numeroDocumento}`,
          mensaje: `La unidad solicitante emitió ${numeroDocumento}. Etapa autorización: ${cfg.etapa_autorizacion_estado_defecto}.`,
          estadoNuevo: 'PENDIENTE_REVISION',
          idempotencyKey: params.idempotencyKey ?? `${requerimientoId}:emit`,
        });
      }

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async registrarObservacion(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    params: { motivoObservacion: string; versionEsperada?: number; idempotencyKey?: string | null },
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        codigo_borrador: string;
        documento_interno_id: string;
        area_solicitante_id: string;
        creado_por: string;
        emitido_por: string | null;
        estado: string;
        etapa_autorizacion_estado: string;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, codigo_borrador, documento_interno_id::text,
                area_solicitante_id::text, creado_por::text, emitido_por::text,
                estado, etapa_autorizacion_estado, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];
      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);

      // Separación de funciones (SoD): autor o emisor jamás pueden observarse a sí mismos
      if (actor.idUsuario === reqRow.creado_por || actor.idUsuario === reqRow.emitido_por) {
        throw new ForbiddenError({
          code: 'SEPARACION_FUNCIONES_SOD',
          detail: 'El autor o emisor del requerimiento no puede observar ni revisar su propio requerimiento.',
        });
      }

      const unidadesActor = await obtenerUnidadesVigentesActor(cliente, actor);
      const areaRevisoraPermitida =
        cfg.unidad_revision_area_id && unidadesActor.has(cfg.unidad_revision_area_id);
      if (!cfg.observacion_provisional_lab_habilitada || !areaRevisoraPermitida) {
        throw new ForbiddenError({
          code: 'UNIDAD_REVISORA_NO_AUTORIZADA',
          detail: 'Su unidad orgánica no está configurada explícitamente como revisora de este requerimiento.',
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        params.versionEsperada,
        params.idempotencyKey,
      );
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      if (reqRow.estado !== 'PENDIENTE_REVISION' && reqRow.estado !== 'EMITIDO') {
        throw new ConflictError({
          code: 'ESTADO_NO_OBSERVABLE',
          message: `Solo se pueden observar requerimientos en PENDIENTE_REVISION o EMITIDO. Estado actual: ${reqRow.estado}.`,
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = 'OBSERVADO',
                observacion_revision_actual = $2,
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId, params.motivoObservacion.trim()],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'OBSERVADO', $4, 'OBSERVADO', $5, $6, $7)`,
        [
          requerimientoId,
          actor.idUsuario,
          cfg.unidad_revision_area_id,
          reqRow.estado,
          reqRow.etapa_autorizacion_estado,
          params.motivoObservacion.trim(),
          params.idempotencyKey ?? null,
        ],
      );

      const docRow = await cliente.query<{ numero_documento: string | null }>(
        `SELECT numero_documento FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid`,
        [reqRow.documento_interno_id],
      );

      const miembrosOrigen = await this.obtenerUsuariosInternosDeAreas(cliente, [reqRow.area_solicitante_id]);
      const targets = Array.from(new Set([reqRow.creado_por, ...miembrosOrigen]));
      for (const uid of targets) {
        await this.emitirOutboxInterno(cliente, {
          requerimientoId,
          documentoInternoId: reqRow.documento_interno_id,
          numeroDocumento: docRow.rows[0]?.numero_documento ?? null,
          codigoBorrador: reqRow.codigo_borrador,
          areaSolicitanteId: reqRow.area_solicitante_id,
          usuarioDestinatarioId: uid,
          tipoActo: 'REQUERIMIENTO_INTERNO_OBSERVADO',
          asunto: `Observación en requerimiento ${docRow.rows[0]?.numero_documento ?? reqRow.codigo_borrador}`,
          mensaje: params.motivoObservacion.trim(),
          estadoNuevo: 'OBSERVADO',
          idempotencyKey: params.idempotencyKey ?? `${requerimientoId}:obs:${reqRow.version_concurrencia}`,
        });
      }

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async responderObservacion(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    params: { respuestaTexto: string; versionEsperada?: number; idempotencyKey?: string | null },
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        codigo_borrador: string;
        documento_interno_id: string;
        area_solicitante_id: string;
        estado: string;
        etapa_autorizacion_estado: string;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, codigo_borrador, documento_interno_id::text,
                area_solicitante_id::text, estado, etapa_autorizacion_estado, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];

      const pol = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: reqRow.area_solicitante_id,
        tipoDocumentalCodigo: 'REQ_INT',
        accion: 'REDACTAR',
      });
      if (!pol.autorizado) {
        throw new ForbiddenError({
          code: pol.codigo_denegacion ?? 'SIN_COMPETENCIA_SUBSANACION',
          detail: 'Solo un integrante vigente de la unidad solicitante puede responder observaciones.',
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        params.versionEsperada,
        params.idempotencyKey,
      );
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      if (reqRow.estado !== 'OBSERVADO' && reqRow.estado !== 'CORRECCION_SOLICITADA') {
        throw new ConflictError({
          code: 'ESTADO_NO_OBSERVADO',
          message: `Solo puede responder observaciones o correcciones cuando el requerimiento está en OBSERVADO o CORRECCION_SOLICITADA. Estado actual: ${reqRow.estado}.`,
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = 'PENDIENTE_REVISION',
                respuesta_observacion_actual = $2,
                etapa_autorizacion_estado = CASE
                  WHEN etapa_autorizacion_estado IN ('OBSERVADA', 'CORRECCION_SOLICITADA') THEN 'PENDIENTE'
                  ELSE etapa_autorizacion_estado
                END,
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId, params.respuestaTexto.trim()],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'OBSERVACION_RESPONDIDA', $4, 'PENDIENTE_REVISION', $5, $6, $7)`,
        [
          requerimientoId,
          actor.idUsuario,
          reqRow.area_solicitante_id,
          reqRow.estado,
          reqRow.etapa_autorizacion_estado,
          params.respuestaTexto.trim(),
          params.idempotencyKey ?? null,
        ],
      );

      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);
      const docRow = await cliente.query<{ numero_documento: string | null }>(
        `SELECT numero_documento FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid`,
        [reqRow.documento_interno_id],
      );

      const revisores = await this.obtenerUsuariosInternosDeAreas(cliente, [cfg.unidad_revision_area_id]);
      for (const uid of revisores) {
        await this.emitirOutboxInterno(cliente, {
          requerimientoId,
          documentoInternoId: reqRow.documento_interno_id,
          numeroDocumento: docRow.rows[0]?.numero_documento ?? null,
          codigoBorrador: reqRow.codigo_borrador,
          areaSolicitanteId: reqRow.area_solicitante_id,
          usuarioDestinatarioId: uid,
          tipoActo: 'REQUERIMIENTO_INTERNO_SUBSANADO',
          asunto: `Respuesta a observación en ${docRow.rows[0]?.numero_documento ?? reqRow.codigo_borrador}`,
          mensaje: params.respuestaTexto.trim(),
          estadoNuevo: 'PENDIENTE_REVISION',
          idempotencyKey: params.idempotencyKey ?? `${requerimientoId}:resp:${reqRow.version_concurrencia}`,
        });
      }

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Evalúa la decisión de autorización institucional (APROBAR, RECHAZAR, OBSERVAR o SOLICITAR_CORRECCION).
   * Bloquea terminantemente (409 AUTORIDAD_NO_CONFIGURADA) mientras la etapa de autorización
   * siga en PENDIENTE_CONFIGURACION_INSTITUCIONAL, y bloquea (403) al propio autor/emisor (SoD)
   * o a usuarios sin pertenencia orgánica competente ni permiso RBAC específico por transición.
   */
  public async resolverAutorizacion(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    params: {
      decision: DecisionAutorizacionRequerimiento;
      motivo?: string;
      itemsAprobados?: ItemAprobacionInput[];
      versionEsperada?: number;
      idempotencyKey?: string | null;
    },
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        codigo_borrador: string;
        documento_interno_id: string;
        area_solicitante_id: string;
        creado_por: string;
        emitido_por: string | null;
        estado: string;
        etapa_autorizacion_estado: string;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, codigo_borrador, documento_interno_id::text,
                area_solicitante_id::text, creado_por::text, emitido_por::text,
                estado, etapa_autorizacion_estado, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];
      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);

      if (actor.idUsuario === reqRow.creado_por || actor.idUsuario === reqRow.emitido_por) {
        throw new ForbiddenError({
          code: 'SEPARACION_FUNCIONES_SOD',
          detail: 'El autor o emisor no puede aprobar, rechazar ni observar como autoridad su propio requerimiento.',
        });
      }

      if (
        !cfg.autorizacion_confirmada_institucional ||
        !cfg.unidad_aprobadora_area_id ||
        reqRow.etapa_autorizacion_estado === 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'
      ) {
        throw new ConflictError({
          code: 'AUTORIDAD_NO_CONFIGURADA',
          message:
            'Bloqueo institucional: la etapa de autorización permanece en PENDIENTE_CONFIGURACION_INSTITUCIONAL hasta definir oficialmente la unidad y autoridad competente.',
        });
      }

      const unidades = await obtenerUnidadesVigentesActor(cliente, actor);
      if (!unidades.has(cfg.unidad_aprobadora_area_id)) {
        throw new ForbiddenError({
          code: 'AUTORIDAD_AREA_INCOMPETENTE',
          detail: 'No pertenece a la unidad orgánica configurada como autoridad aprobadora.',
        });
      }

      const fallbackPerm = params.decision === 'APROBAR' ? 'DOCUMENTO_FIRMAR' : 'EXPEDIENTE_RESOLVER';
      const permisoReq = this.resolverPermisoTransicion(cfg, params.decision, fallbackPerm);
      if (!actor.permisosActivos?.has(permisoReq)) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_APROBACION',
          detail: `El permiso de redactar/emitir o la jefatura de unidad no otorga ${params.decision} automáticamente. Se requiere permiso explícito (${permisoReq}).`,
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        params.versionEsperada,
        params.idempotencyKey,
      );
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      if (reqRow.estado !== 'PENDIENTE_REVISION') {
        throw new ConflictError({
          code: 'ESTADO_INVALIDO_AUTORIZACION',
          message: `El requerimiento en estado ${reqRow.estado} no admite la decisión ${params.decision}.`,
        });
      }

      const motivoLimpio = params.motivo?.trim() || null;
      if (params.decision !== 'APROBAR' && (!motivoLimpio || motivoLimpio.length < 5)) {
        throw new ValidationError({
          message: `Debe indicar un motivo o sustento válido (mínimo 5 caracteres) para ${params.decision}.`,
          invalidParams: [{ name: 'motivo', reason: 'MOTIVO_DECISION_REQUERIDO' }],
        });
      }

      await this.validarDocumentosRequeridos(cliente, requerimientoId, cfg, params.decision);

      let nuevoEstado: EstadoRequerimientoInterno;
      let nuevaEtapaAuth: string;
      let totalAprobado: number | null = null;

      if (params.decision === 'APROBAR') {
        nuevoEstado = 'APROBADO';
        nuevaEtapaAuth = 'APROBADA';

        const itemsDbRes = await cliente.query<{ item_id: string; cantidad: string; cantidad_atendida: string | null }>(
          `SELECT item_id::text, cantidad, cantidad_atendida
             FROM sigd_doc.requerimiento_interno_item
            WHERE requerimiento_id = $1::uuid
            ORDER BY orden ASC`,
          [requerimientoId],
        );
        const mapaAprob = new Map<string, number>();
        for (const itIn of params.itemsAprobados ?? []) {
          mapaAprob.set(itIn.itemId, Number(itIn.cantidadAprobada));
        }

        let sumaAprob = 0;
        for (const dbIt of itemsDbRes.rows) {
          const solicitada = Number(dbIt.cantidad);
          const cantAprob = mapaAprob.has(dbIt.item_id) ? mapaAprob.get(dbIt.item_id)! : solicitada;
          if (!Number.isFinite(cantAprob) || cantAprob < 0 || cantAprob > solicitada) {
            throw new ValidationError({
              message: `La cantidad aprobada (${cantAprob}) no puede ser negativa ni superar lo solicitado (${solicitada}).`,
              invalidParams: [{ name: 'itemsAprobados', reason: 'CANTIDAD_APROBADA_INVALIDA' }],
            });
          }
          const yaAtendida = Number(dbIt.cantidad_atendida ?? 0);
          const saldo = Number(Math.max(0, cantAprob - yaAtendida).toFixed(2));
          await cliente.query(
            `UPDATE sigd_doc.requerimiento_interno_item
                SET cantidad_aprobada = $2,
                    saldo_pendiente = $3
              WHERE item_id = $1::uuid`,
            [dbIt.item_id, cantAprob, saldo],
          );
          sumaAprob += cantAprob;
        }
        if (sumaAprob <= 0) {
          throw new ValidationError({
            message: 'Para aprobar el requerimiento debe autorizar una cantidad positiva en al menos un ítem.',
            invalidParams: [{ name: 'itemsAprobados', reason: 'SIN_CANTIDAD_APROBADA_POSITIVA' }],
          });
        }
        totalAprobado = Number(sumaAprob.toFixed(2));
      } else if (params.decision === 'RECHAZAR') {
        nuevoEstado = 'RECHAZADO';
        nuevaEtapaAuth = 'RECHAZADA';
      } else if (params.decision === 'OBSERVAR') {
        nuevoEstado = 'OBSERVADO';
        nuevaEtapaAuth = 'OBSERVADA';
      } else {
        nuevoEstado = 'CORRECCION_SOLICITADA';
        nuevaEtapaAuth = 'CORRECCION_SOLICITADA';
      }

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = $2::varchar(40),
                etapa_autorizacion_estado = $3::varchar(50),
                autoridad_aprobadora_id = CASE WHEN $2::text IN ('APROBADO', 'RECHAZADO') THEN $4::uuid ELSE autoridad_aprobadora_id END,
                cantidad_aprobada = COALESCE($5::numeric, cantidad_aprobada),
                motivo_rechazo = CASE WHEN $2::text = 'RECHAZADO' THEN $6::text ELSE motivo_rechazo END,
                observacion_revision_actual = CASE WHEN $2::text = 'OBSERVADO' THEN $6::text ELSE observacion_revision_actual END,
                motivo_solicitud_correccion = CASE WHEN $2::text = 'CORRECCION_SOLICITADA' THEN $6::text ELSE motivo_solicitud_correccion END,
                ultima_clave_idempotencia = COALESCE($7::varchar(160), ultima_clave_idempotencia),
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [
          requerimientoId,
          nuevoEstado,
          nuevaEtapaAuth,
          actor.idUsuario,
          totalAprobado,
          motivoLimpio,
          params.idempotencyKey ?? null,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, idempotency_key, metadatos
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
        [
          requerimientoId,
          actor.idUsuario,
          cfg.unidad_aprobadora_area_id,
          params.decision,
          reqRow.estado,
          nuevoEstado,
          nuevaEtapaAuth,
          motivoLimpio || `Decisión institucional registrada: ${params.decision}.`,
          params.idempotencyKey ?? null,
          JSON.stringify({
            decision: params.decision,
            totalAprobado,
            timestamp: new Date().toISOString(),
          }),
        ],
      );

      const miembrosOrigen = await this.obtenerUsuariosInternosDeAreas(cliente, [reqRow.area_solicitante_id]);
      const targets = Array.from(new Set([reqRow.creado_por, ...miembrosOrigen]));
      const docRow = await cliente.query<{ numero_documento: string | null }>(
        `SELECT numero_documento FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid`,
        [reqRow.documento_interno_id],
      );
      for (const uid of targets) {
        await this.emitirOutboxInterno(cliente, {
          requerimientoId,
          documentoInternoId: reqRow.documento_interno_id,
          numeroDocumento: docRow.rows[0]?.numero_documento ?? null,
          codigoBorrador: reqRow.codigo_borrador,
          areaSolicitanteId: reqRow.area_solicitante_id,
          usuarioDestinatarioId: uid,
          tipoActo: `REQUERIMIENTO_INTERNO_${params.decision}`,
          asunto: `Decisión ${params.decision} en ${docRow.rows[0]?.numero_documento ?? reqRow.codigo_borrador}`,
          mensaje: motivoLimpio || `El requerimiento pasó a estado ${nuevoEstado}.`,
          estadoNuevo: nuevoEstado,
          idempotencyKey: params.idempotencyKey ?? `${requerimientoId}:${params.decision}:${reqRow.version_concurrencia}`,
        });
      }

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Registra evaluación técnica y atención de abastecimiento diferenciando estrictamente:
   * cantidad solicitada, cantidad aprobada, disponibilidad informada, cantidad atendida y saldo pendiente.
   * No descuenta stock ficticio y bloquea con 409 mientras la unidad ejecutora no esté confirmada.
   */
  public async registrarAbastecimiento(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    input?: RegistrarAbastecimientoInput,
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        codigo_borrador: string;
        documento_interno_id: string;
        area_solicitante_id: string;
        creado_por: string;
        estado: string;
        etapa_autorizacion_estado: string;
        etapa_abastecimiento_estado: string;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, codigo_borrador, documento_interno_id::text,
                area_solicitante_id::text, creado_por::text, estado,
                etapa_autorizacion_estado, etapa_abastecimiento_estado, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];
      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);

      const areaAbastCompetente = cfg.unidad_abastecimiento_area_id || cfg.unidad_ejecutora_area_id;
      if (
        !cfg.abastecimiento_confirmado_institucional ||
        !areaAbastCompetente ||
        reqRow.etapa_abastecimiento_estado === 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'
      ) {
        throw new ConflictError({
          code: 'UNIDAD_ABASTECIMIENTO_NO_CONFIGURADA',
          message:
            'Bloqueo institucional: las unidades de Abastecimiento/Almacén/Ejecutora permanecen en PENDIENTE_CONFIGURACION_INSTITUCIONAL.',
        });
      }

      const unidades = await obtenerUnidadesVigentesActor(cliente, actor);
      const perteneceEjecutora =
        (cfg.unidad_abastecimiento_area_id && unidades.has(cfg.unidad_abastecimiento_area_id)) ||
        (cfg.unidad_ejecutora_area_id && unidades.has(cfg.unidad_ejecutora_area_id));
      if (!perteneceEjecutora) {
        throw new ForbiddenError({
          code: 'UNIDAD_ABASTECIMIENTO_INCOMPETENTE',
          detail: 'No pertenece a la unidad orgánica competente configurada para Abastecimiento.',
        });
      }

      const permisoAbast = this.resolverPermisoTransicion(cfg, 'ATENDER_ABASTECIMIENTO', 'EXPEDIENTE_RESOLVER');
      if (!actor.permisosActivos?.has(permisoAbast)) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_ABASTECIMIENTO',
          detail: `Se requiere permiso explícito (${permisoAbast}) para registrar atención de abastecimiento.`,
        });
      }

      if (!input || !Array.isArray(input.items) || input.items.length === 0) {
        throw new ValidationError({
          message: 'Debe detallar la evaluación de abastecimiento por ítem.',
          invalidParams: [{ name: 'items', reason: 'ITEMS_ABASTECIMIENTO_REQUERIDOS' }],
        });
      }

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        input.versionEsperada,
        input.idempotencyKey,
      );
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      if (reqRow.estado !== 'APROBADO' && reqRow.estado !== 'ATENDIDO_PARCIAL') {
        throw new ConflictError({
          code: 'ESTADO_INVALIDO_ABASTECIMIENTO',
          message: `Solo se puede registrar abastecimiento cuando el requerimiento está en APROBADO o ATENDIDO_PARCIAL. Estado actual: ${reqRow.estado}.`,
        });
      }

      await this.validarDocumentosRequeridos(cliente, requerimientoId, cfg, 'ATENDER_ABASTECIMIENTO');

      if (input.evidenciaSustentoId) {
        const evRes = await cliente.query(
          `SELECT 1 FROM sigd_doc.requerimiento_interno_sustento
            WHERE sustento_id = $1::uuid AND requerimiento_id = $2::uuid LIMIT 1`,
          [input.evidenciaSustentoId, requerimientoId],
        );
        if ((evRes.rowCount ?? 0) === 0) {
          throw new ValidationError({
            message: 'La evidencia de sustento indicada no pertenece a este requerimiento.',
            invalidParams: [{ name: 'evidenciaSustentoId', reason: 'EVIDENCIA_INVALIDA' }],
          });
        }
      }

      const itemsDbRes = await cliente.query<{
        item_id: string;
        cantidad: string;
        cantidad_aprobada: string | null;
      }>(
        `SELECT item_id::text, cantidad, cantidad_aprobada
           FROM sigd_doc.requerimiento_interno_item
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId],
      );
      const dbPorId = new Map(itemsDbRes.rows.map((r) => [r.item_id, r]));

      for (const it of input.items) {
        const dbRow = dbPorId.get(it.itemId);
        if (!dbRow) {
          throw new ValidationError({
            message: `Ítem ${it.itemId} no pertenece al requerimiento.`,
            invalidParams: [{ name: 'items', reason: 'ITEM_INEXISTENTE' }],
          });
        }
        const aprobada = Number(dbRow.cantidad_aprobada ?? 0);
        const disp = Number(it.disponibilidadInformada);
        const atendida = Number(it.cantidadAtendida);
        if (!Number.isFinite(disp) || disp < 0 || !Number.isFinite(atendida) || atendida < 0) {
          throw new ValidationError({
            message: 'Las cantidades de disponibilidad y atención no pueden ser negativas.',
            invalidParams: [{ name: 'items', reason: 'CANTIDAD_NEGATIVA' }],
          });
        }
        if (atendida > aprobada) {
          throw new ValidationError({
            message: `La cantidad atendida (${atendida}) no puede superar la cantidad aprobada (${aprobada}).`,
            invalidParams: [{ name: 'items', reason: 'ATENDIDA_SUPERA_APROBADA' }],
          });
        }
        const saldo = Number((aprobada - atendida).toFixed(2));
        if (atendida > 0 && saldo > 0 && (!it.motivoAtencionParcial || it.motivoAtencionParcial.trim().length < 3)) {
          throw new ValidationError({
            message: 'La atención parcial requiere indicar el motivo de atención parcial.',
            invalidParams: [{ name: 'motivoAtencionParcial', reason: 'MOTIVO_PARCIAL_REQUERIDO' }],
          });
        }
        if (atendida === 0 && (!it.motivoRechazo || it.motivoRechazo.trim().length < 3)) {
          throw new ValidationError({
            message: 'Cuando no se atiende cantidad del ítem debe indicar el motivo de rechazo o indisponibilidad.',
            invalidParams: [{ name: 'motivoRechazo', reason: 'MOTIVO_RECHAZO_ABASTECIMIENTO_REQUERIDO' }],
          });
        }

        const sustentoItem = it.evidenciaSustentoId ?? input.evidenciaSustentoId ?? null;
        if (sustentoItem) {
          const evIt = await cliente.query(
            `SELECT 1 FROM sigd_doc.requerimiento_interno_sustento
              WHERE sustento_id = $1::uuid AND requerimiento_id = $2::uuid LIMIT 1`,
            [sustentoItem, requerimientoId],
          );
          if ((evIt.rowCount ?? 0) === 0) {
            throw new ValidationError({
              message: 'La evidencia del ítem no pertenece a este requerimiento.',
              invalidParams: [{ name: 'evidenciaSustentoId', reason: 'EVIDENCIA_INVALIDA' }],
            });
          }
        }

        await cliente.query(
          `UPDATE sigd_doc.requerimiento_interno_item
              SET disponibilidad_informada = $2,
                  cantidad_atendida = $3,
                  saldo_pendiente = $4,
                  motivo_atencion_parcial = $5,
                  motivo_rechazo = $6,
                  evidencia_sustento_id = COALESCE($7::uuid, evidencia_sustento_id)
            WHERE item_id = $1::uuid`,
          [
            it.itemId,
            disp,
            atendida,
            saldo,
            it.motivoAtencionParcial?.trim() || null,
            it.motivoRechazo?.trim() || null,
            sustentoItem,
          ],
        );
      }

      const totalsRes = await cliente.query<{
        tot_disp: string;
        tot_atend: string;
        tot_saldo: string;
      }>(
        `SELECT COALESCE(SUM(disponibilidad_informada), 0)::text AS tot_disp,
                COALESCE(SUM(cantidad_atendida), 0)::text AS tot_atend,
                COALESCE(SUM(COALESCE(saldo_pendiente, GREATEST(0, COALESCE(cantidad_aprobada, 0) - COALESCE(cantidad_atendida, 0)))), 0)::text AS tot_saldo
           FROM sigd_doc.requerimiento_interno_item
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId],
      );
      const totDisp = Number(totalsRes.rows[0]?.tot_disp ?? 0);
      const totAtend = Number(totalsRes.rows[0]?.tot_atend ?? 0);
      const totSaldo = Number(totalsRes.rows[0]?.tot_saldo ?? 0);

      let nuevoEstado: EstadoRequerimientoInterno;
      let nuevaEtapaAbast: string;
      if (totAtend === 0) {
        nuevoEstado = 'RECHAZADO';
        nuevaEtapaAbast = 'RECHAZADA';
      } else if (totSaldo > 0) {
        nuevoEstado = 'ATENDIDO_PARCIAL';
        nuevaEtapaAbast = 'ATENDIDA_PARCIAL';
      } else {
        nuevoEstado = 'ATENDIDO_TOTAL';
        nuevaEtapaAbast = 'ATENDIDA_TOTAL';
      }

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = $2,
                etapa_abastecimiento_estado = $3,
                disponibilidad_informada = $4,
                cantidad_atendida = $5,
                ultima_clave_idempotencia = COALESCE($6, ultima_clave_idempotencia),
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [
          requerimientoId,
          nuevoEstado,
          nuevaEtapaAbast,
          totDisp,
          totAtend,
          input.idempotencyKey ?? null,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, idempotency_key, metadatos
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'ABASTECIMIENTO_REGISTRADO', $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          requerimientoId,
          actor.idUsuario,
          areaAbastCompetente,
          reqRow.estado,
          nuevoEstado,
          reqRow.etapa_autorizacion_estado,
          input.observacionGeneral?.trim() || `Abastecimiento registrado (${nuevoEstado}).`,
          input.idempotencyKey ?? null,
          JSON.stringify({ totDisp, totAtend, totSaldo }),
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Registra entrega estructurada con control anti-duplicidad por idempotencia,
   * tope <= cantidad_aprobada, exigencia de autorización vigente y bloqueo 409
   * mientras la unidad de entrega institucional no esté confirmada.
   */
  public async registrarEntregaYConformidad(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    input?: RegistrarEntregaInput,
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        area_solicitante_id: string;
        autoridad_aprobadora_id: string | null;
        estado: string;
        etapa_autorizacion_estado: string;
        etapa_entrega_estado: string;
        documento_conformidad_sustento_id: string | null;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, area_solicitante_id::text, autoridad_aprobadora_id::text,
                estado, etapa_autorizacion_estado, etapa_entrega_estado,
                documento_conformidad_sustento_id::text, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];
      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);

      const areaEntregaCfg = cfg.unidad_entrega_area_id || cfg.unidad_almacen_area_id || cfg.unidad_abastecimiento_area_id;
      if (
        !cfg.entrega_confirmada_institucional ||
        !areaEntregaCfg ||
        reqRow.etapa_entrega_estado === 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'
      ) {
        throw new ConflictError({
          code: 'UNIDAD_ENTREGA_NO_CONFIGURADA',
          message:
            'Entrega bloqueada: la unidad de entrega/almacén permanece en PENDIENTE_CONFIGURACION_INSTITUCIONAL.',
        });
      }

      const unidades = await obtenerUnidadesVigentesActor(cliente, actor);
      const perteneceEntrega =
        (cfg.unidad_entrega_area_id && unidades.has(cfg.unidad_entrega_area_id)) ||
        (cfg.unidad_almacen_area_id && unidades.has(cfg.unidad_almacen_area_id)) ||
        (cfg.unidad_abastecimiento_area_id && unidades.has(cfg.unidad_abastecimiento_area_id));
      if (!perteneceEntrega) {
        throw new ForbiddenError({
          code: 'UNIDAD_ENTREGA_INCOMPETENTE',
          detail: 'No pertenece a la unidad competente configurada para entregar bienes.',
        });
      }

      const permisoEnt = this.resolverPermisoTransicion(cfg, 'ENTREGAR', 'DOCUMENTO_RECEPCIONAR');
      if (!actor.permisosActivos?.has(permisoEnt)) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_ENTREGA',
          detail: `Se requiere permiso explícito (${permisoEnt}) para registrar entregas.`,
        });
      }

      if (!input || !input.idempotencyKey?.trim() || !Array.isArray(input.items) || input.items.length === 0) {
        throw new ValidationError({
          message: 'La entrega estructurada requiere responsable de recepción, ítems y clave de idempotencia.',
          invalidParams: [{ name: 'idempotencyKey', reason: 'DATOS_ENTREGA_INCOMPLETOS' }],
        });
      }

      const dupRes = await cliente.query<{ entrega_id: string }>(
        `SELECT entrega_id::text
           FROM sigd_doc.requerimiento_interno_entrega
          WHERE requerimiento_id = $1::uuid AND clave_idempotencia = $2
          LIMIT 1`,
        [requerimientoId, input.idempotencyKey.trim()],
      );
      if ((dupRes.rowCount ?? 0) > 0) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      if (
        !reqRow.autoridad_aprobadora_id ||
        (reqRow.estado !== 'APROBADO' && reqRow.estado !== 'ATENDIDO_PARCIAL' && reqRow.estado !== 'ATENDIDO_TOTAL')
      ) {
        throw new ConflictError({
          code: 'ENTREGA_SIN_AUTORIZACION_INSTITUCIONAL',
          message: `Entrega bloqueada: el requerimiento en estado ${reqRow.estado} no posee autorización institucional habilitante.`,
        });
      }

      if (input.versionEsperada !== undefined && reqRow.version_concurrencia !== input.versionEsperada) {
        throw new ConflictError({
          code: 'CONFLICTO_CONCURRENCIA',
          message: 'El requerimiento cambió antes de registrar esta entrega.',
        });
      }

      await this.validarDocumentosRequeridos(cliente, requerimientoId, cfg, 'ENTREGAR');

      const respEntregaId = input.responsableEntregaId || actor.idUsuario;
      const usrCheck = await cliente.query<{ id_usuario: string }>(
        `SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = ANY($1::uuid[]) AND activo = TRUE`,
        [[respEntregaId, input.responsableRecepcionId]],
      );
      if (new Set(usrCheck.rows.map((r) => r.id_usuario)).size < (respEntregaId === input.responsableRecepcionId ? 1 : 2)) {
        throw new ValidationError({
          message: 'Los responsables de entrega o recepción indicados no existen o están inactivos.',
          invalidParams: [{ name: 'responsableRecepcionId', reason: 'RESPONSABLES_INVALIDOS' }],
        });
      }

      if (input.evidenciaSustentoId) {
        const evRes = await cliente.query(
          `SELECT 1 FROM sigd_doc.requerimiento_interno_sustento
            WHERE sustento_id = $1::uuid AND requerimiento_id = $2::uuid LIMIT 1`,
          [input.evidenciaSustentoId, requerimientoId],
        );
        if ((evRes.rowCount ?? 0) === 0) {
          throw new ValidationError({
            message: 'La evidencia de entrega indicada no existe en este requerimiento.',
            invalidParams: [{ name: 'evidenciaSustentoId', reason: 'EVIDENCIA_INVALIDA' }],
          });
        }
      }

      const itemsDbRes = await cliente.query<{
        item_id: string;
        nombre_bien_servicio: string;
        unidad_medida: string;
        cantidad_aprobada: string | null;
      }>(
        `SELECT item_id::text, nombre_bien_servicio, unidad_medida, cantidad_aprobada
           FROM sigd_doc.requerimiento_interno_item
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId],
      );
      const itemMap = new Map(itemsDbRes.rows.map((r) => [r.item_id, r]));

      const prevEntRes = await cliente.query<{ detalle_items: Array<{ itemId: string; cantidadEntregada: number }> }>(
        `SELECT detalle_items FROM sigd_doc.requerimiento_interno_entrega WHERE requerimiento_id = $1::uuid`,
        [requerimientoId],
      );
      const yaEntregado = new Map<string, number>();
      for (const prev of prevEntRes.rows) {
        for (const d of prev.detalle_items ?? []) {
          yaEntregado.set(d.itemId, (yaEntregado.get(d.itemId) ?? 0) + Number(d.cantidadEntregada ?? 0));
        }
      }

      const detalleSanitizado: Array<{
        itemId: string;
        nombreBienServicio: string;
        cantidadEntregada: number;
        unidadMedida: string;
        estadoBien: string;
      }> = [];

      for (const it of input.items) {
        const dbIt = itemMap.get(it.itemId);
        if (!dbIt) {
          throw new ValidationError({
            message: `Ítem ${it.itemId} no pertenece al requerimiento.`,
            invalidParams: [{ name: 'items', reason: 'ITEM_INEXISTENTE' }],
          });
        }
        const aprobada = Number(dbIt.cantidad_aprobada ?? 0);
        const cant = Number(it.cantidadEntregada);
        if (!Number.isFinite(cant) || cant <= 0) {
          throw new ValidationError({
            message: 'La cantidad entregada por ítem debe ser positiva.',
            invalidParams: [{ name: 'items', reason: 'CANTIDAD_ENTREGA_INVALIDA' }],
          });
        }
        const acumulado = Number(((yaEntregado.get(it.itemId) ?? 0) + cant).toFixed(2));
        if (acumulado > aprobada) {
          throw new ValidationError({
            message: `La entrega acumulada (${acumulado}) supera la cantidad aprobada (${aprobada}) para ${dbIt.nombre_bien_servicio}.`,
            invalidParams: [{ name: 'items', reason: 'CANTIDAD_ENTREGA_EXCEDE_APROBADA' }],
          });
        }
        detalleSanitizado.push({
          itemId: it.itemId,
          nombreBienServicio: dbIt.nombre_bien_servicio,
          cantidadEntregada: cant,
          unidadMedida: dbIt.unidad_medida,
          estadoBien: it.estadoBien ?? input.estadoBien ?? 'CONFORME',
        });
      }

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_entrega (
           requerimiento_id, responsable_entrega_id, responsable_recepcion_id, unidad_entrega_area_id,
           detalle_items, observaciones, estado_bien, conformidad_estado,
           evidencia_sustento_id, clave_idempotencia, cantidades_inmutables
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid,
           $5::jsonb, $6, $7, 'PENDIENTE',
           $8::uuid, $9, TRUE
         )`,
        [
          requerimientoId,
          respEntregaId,
          input.responsableRecepcionId,
          areaEntregaCfg,
          JSON.stringify(detalleSanitizado),
          input.observaciones?.trim() || null,
          input.estadoBien ?? 'CONFORME',
          input.evidenciaSustentoId ?? null,
          input.idempotencyKey.trim(),
        ],
      );

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = 'ENTREGADO',
                etapa_entrega_estado = 'ENTREGADO',
                fecha_entrega = now(),
                recibido_por_id = $2::uuid,
                documento_conformidad_sustento_id = COALESCE($3::uuid, documento_conformidad_sustento_id),
                ultima_clave_idempotencia = $4,
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId, input.responsableRecepcionId, input.evidenciaSustentoId ?? null, input.idempotencyKey.trim()],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'ENTREGA_REGISTRADA', $4, 'ENTREGADO', $5, $6, $7)`,
        [
          requerimientoId,
          actor.idUsuario,
          areaEntregaCfg,
          reqRow.estado,
          reqRow.etapa_autorizacion_estado,
          input.observaciones?.trim() || 'Entrega interna registrada con cantidades inmutables.',
          input.idempotencyKey.trim(),
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Registra conformidad o disconformidad únicamente por actor competente y con
   * evidencia obligatoria antes de permitir cierre (`CERRADO`). Jamás modifica cantidades entregadas.
   */
  public async registrarConformidad(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    input: RegistrarConformidadInput,
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const reqRes = await cliente.query<{
        requerimiento_id: string;
        area_solicitante_id: string;
        estado: string;
        etapa_autorizacion_estado: string;
        documento_conformidad_sustento_id: string | null;
        version_concurrencia: number;
      }>(
        `SELECT requerimiento_id::text, area_solicitante_id::text, estado,
                etapa_autorizacion_estado, documento_conformidad_sustento_id::text, version_concurrencia
           FROM sigd_doc.requerimiento_interno
          WHERE requerimiento_id = $1::uuid
          FOR UPDATE`,
        [requerimientoId],
      );
      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];
      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);

      if (!cfg.entrega_confirmada_institucional || !cfg.conformidad_confirmada_institucional) {
        throw new ConflictError({
          code: 'CONFORMIDAD_NO_CONFIGURADA',
          message:
            'Bloqueo institucional: la etapa de entrega o el rol competente de conformidad aún no están confirmados.',
        });
      }

      const entRes = await cliente.query<{
        entrega_id: string;
        responsable_entrega_id: string;
        conformidad_estado: string;
        evidencia_sustento_id: string | null;
      }>(
        `SELECT entrega_id::text, responsable_entrega_id::text, conformidad_estado, evidencia_sustento_id::text
           FROM sigd_doc.requerimiento_interno_entrega
          WHERE entrega_id = $1::uuid AND requerimiento_id = $2::uuid
          FOR UPDATE`,
        [input.entregaId, requerimientoId],
      );
      if (entRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Registro de entrega no encontrado para este requerimiento.' });
      }
      const entRow = entRes.rows[0];

      const { yaProcesado } = await this.verificarIdempotenciaOVerificarConcurrencia(
        cliente,
        requerimientoId,
        reqRow.version_concurrencia,
        input.versionEsperada,
        input.idempotencyKey,
      );
      if (yaProcesado) {
        await cliente.query('COMMIT');
        return this.obtenerPorId(pool, actor, requerimientoId);
      }

      const permisoConf = this.resolverPermisoTransicion(cfg, 'CONFORMIDAD', 'DOCUMENTO_ACUSAR');
      const unidades = await obtenerUnidadesVigentesActor(cliente, actor);
      const perteneceSolicitante = unidades.has(reqRow.area_solicitante_id);
      const perfilValido =
        !cfg.conformidad_perfil_codigo || Boolean(actor.perfilesActivos?.includes(cfg.conformidad_perfil_codigo));
      let cargoValido = true;
      if (cfg.conformidad_cargo_codigo) {
        const cargoRes = await cliente.query(
          `SELECT 1
             FROM sigd_org.asignacion_personal ap
             JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
            WHERE ap.id_usuario = $1::uuid
              AND ap.estado = 'ACTIVO'
              AND ap.vigente_desde <= clock_timestamp()
              AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
              AND c.codigo = $2
            LIMIT 1`,
          [actor.idUsuario, cfg.conformidad_cargo_codigo],
        );
        cargoValido = (cargoRes.rowCount ?? 0) > 0;
      }

      if (
        actor.idUsuario === entRow.responsable_entrega_id ||
        !perteneceSolicitante ||
        !actor.permisosActivos?.has(permisoConf) ||
        !perfilValido ||
        !cargoValido
      ) {
        throw new ForbiddenError({
          code: 'ACTOR_SIN_COMPETENCIA_CONFORMIDAD',
          detail:
            'Solo un integrante competente de la unidad receptora (distinto al entregador, con permiso y cargo/perfil autorizado) puede registrar conformidad.',
        });
      }

      if (input.conformidadEstado === 'DISCONFORME' && (!input.conformidadObservacion || input.conformidadObservacion.trim().length < 5)) {
        throw new ValidationError({
          message: 'Debe detallar el motivo de disconformidad (mínimo 5 caracteres).',
          invalidParams: [{ name: 'conformidadObservacion', reason: 'OBSERVACION_DISCONFORMIDAD_REQUERIDA' }],
        });
      }

      if (input.evidenciaSustentoId) {
        const evRes = await cliente.query(
          `SELECT 1 FROM sigd_doc.requerimiento_interno_sustento
            WHERE sustento_id = $1::uuid AND requerimiento_id = $2::uuid LIMIT 1`,
          [input.evidenciaSustentoId, requerimientoId],
        );
        if ((evRes.rowCount ?? 0) === 0) {
          throw new ValidationError({
            message: 'La evidencia de conformidad indicada no pertenece a este requerimiento.',
            invalidParams: [{ name: 'evidenciaSustentoId', reason: 'EVIDENCIA_INVALIDA' }],
          });
        }
      }

      const evidenciaEfectiva =
        input.evidenciaSustentoId ?? entRow.evidencia_sustento_id ?? reqRow.documento_conformidad_sustento_id;

      if (input.cerrarRequerimiento) {
        if (input.conformidadEstado !== 'OTORGADA') {
          throw new ConflictError({
            code: 'CIERRE_IMPOSIBLE_DISCONFORME',
            message: 'No se puede cerrar el requerimiento mientras exista disconformidad en la entrega.',
          });
        }
        if (!evidenciaEfectiva) {
          throw new ValidationError({
            message: 'No se puede cerrar el requerimiento sin evidencia documental obligatoria adjunta.',
            invalidParams: [{ name: 'evidenciaSustentoId', reason: 'EVIDENCIA_OBLIGATORIA_CIERRE' }],
          });
        }
      }

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno_entrega
            SET conformidad_estado = $2::varchar(30),
                conformidad_actor_id = $3::uuid,
                conformidad_fecha = now(),
                conformidad_observacion = $4::text,
                evidencia_sustento_id = COALESCE($5::uuid, evidencia_sustento_id),
                cerrado_en = CASE WHEN $6::boolean THEN now() ELSE cerrado_en END,
                cerrado_por = CASE WHEN $6::boolean THEN $3::uuid ELSE cerrado_por END,
                actualizado_en = now()
          WHERE entrega_id = $1::uuid`,
        [
          input.entregaId,
          input.conformidadEstado,
          actor.idUsuario,
          input.conformidadObservacion?.trim() || null,
          evidenciaEfectiva,
          Boolean(input.cerrarRequerimiento),
        ],
      );

      const nuevoEstado: EstadoRequerimientoInterno =
        input.conformidadEstado === 'DISCONFORME'
          ? 'OBSERVADO'
          : input.cerrarRequerimiento
            ? 'CERRADO'
            : 'ENTREGADO';
      const nuevaEtapaEntrega =
        input.conformidadEstado === 'DISCONFORME'
          ? 'DISCONFORME'
          : input.cerrarRequerimiento
            ? 'CERRADA'
            : 'CONFORMIDAD_OTORGADA';

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = $2,
                etapa_entrega_estado = $3,
                conformidad_observacion = $4,
                documento_conformidad_sustento_id = COALESCE($5::uuid, documento_conformidad_sustento_id),
                ultima_clave_idempotencia = COALESCE($6, ultima_clave_idempotencia),
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [
          requerimientoId,
          nuevoEstado,
          nuevaEtapaEntrega,
          input.conformidadObservacion?.trim() || null,
          evidenciaEfectiva,
          input.idempotencyKey ?? null,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)`,
        [
          requerimientoId,
          actor.idUsuario,
          reqRow.area_solicitante_id,
          input.conformidadEstado === 'DISCONFORME'
            ? 'DISCONFORMIDAD_REGISTRADA'
            : input.cerrarRequerimiento
              ? 'REQUERIMIENTO_CERRADO'
              : 'CONFORMIDAD_OTORGADA',
          reqRow.estado,
          nuevoEstado,
          reqRow.etapa_autorizacion_estado,
          input.conformidadObservacion?.trim() || `Conformidad registrada: ${input.conformidadEstado}.`,
          input.idempotencyKey ?? null,
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Atención directa por Abastecimiento (sin Secretaría Académica ni Dirección General):
   * aprueba, atiende al 100%, suscribe institucionalmente, entrega y archiva de forma automática.
   */
  public async atenderFirmarYArchivarDirecto(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    input?: { observacion?: string | null; receptorNombre?: string | null },
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const reqRes = await cliente.query<{
        requerimiento_id: string;
        codigo_borrador: string;
        documento_interno_id: string;
        numero_documento: string | null;
        numero_correlativo: string | null;
        area_solicitante_id: string;
        area_destinataria_id: string | null;
        area_destinataria_codigo: string | null;
        responsable_solicitante_id: string;
        responsable_nombre: string | null;
        estado: string;
        etapa_autorizacion_estado: string;
        asunto: string;
      }>(
        `SELECT ri.requerimiento_id::text, ri.codigo_borrador, ri.documento_interno_id::text,
                di.numero_documento, di.numero_correlativo::text,
                ri.area_solicitante_id::text, ri.area_destinataria_id::text,
                ad.codigo AS area_destinataria_codigo,
                ri.responsable_solicitante_id::text,
                COALESCE(pn.nombre_completo, cu.usuario) AS responsable_nombre,
                ri.estado, ri.etapa_autorizacion_estado, ri.asunto
           FROM sigd_doc.requerimiento_interno ri
           JOIN sigd_doc.documento_interno di ON di.documento_interno_id = ri.documento_interno_id
      LEFT JOIN sigd_org.area ad ON ad.area_id = ri.area_destinataria_id
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ri.responsable_solicitante_id
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE ri.requerimiento_id = $1::uuid
          FOR UPDATE OF ri`,
        [requerimientoId],
      );

      if (reqRes.rowCount === 0) {
        throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
      }
      const reqRow = reqRes.rows[0];
      const estadosPermitidos = new Set([
        'EMITIDO',
        'PENDIENTE_REVISION',
        'APROBADO',
        'ATENDIDO_PARCIAL',
        'ATENDIDO_TOTAL',
        'ENTREGADO',
      ]);
      if (!estadosPermitidos.has(reqRow.estado)) {
        throw new ConflictError({
          code: 'ESTADO_INVALIDO_ATENCION_DIRECTA',
          message: `El requerimiento en estado ${reqRow.estado} no puede atenderse directamente.`,
        });
      }

      const cfg = await this.cargarCircuitoParaArea(cliente, reqRow.area_solicitante_id);
      const unidades = await obtenerUnidadesVigentesActor(cliente, actor);
      const autorizadoDirecto =
        Boolean(reqRow.area_destinataria_id && unidades.has(reqRow.area_destinataria_id)) ||
        Boolean(cfg.unidad_abastecimiento_area_id && unidades.has(cfg.unidad_abastecimiento_area_id)) ||
        Boolean(cfg.unidad_ejecutora_area_id && unidades.has(cfg.unidad_ejecutora_area_id)) ||
        Boolean(cfg.unidad_entrega_area_id && unidades.has(cfg.unidad_entrega_area_id));

      if (!autorizadoDirecto) {
        throw new ForbiddenError({
          code: 'ATENCION_DIRECTA_NO_AUTORIZADA',
          detail: 'Solo la unidad de Abastecimiento o área destinataria competente puede firmar y archivar directamente este requerimiento.',
        });
      }

      const itemsRes = await cliente.query<{
        item_id: string;
        nombre_bien_servicio: string;
        cantidad: string;
        unidad_medida: string;
      }>(
        `SELECT item_id::text, nombre_bien_servicio, cantidad::text, unidad_medida
           FROM sigd_doc.requerimiento_interno_item
          WHERE requerimiento_id = $1::uuid
          ORDER BY orden ASC`,
        [requerimientoId],
      );

      let totalCantidad = 0;
      const detalleItems = itemsRes.rows.map((it) => {
        const cant = Number(it.cantidad);
        totalCantidad += cant;
        return {
          itemId: it.item_id,
          nombreBienServicio: it.nombre_bien_servicio,
          cantidadEntregada: cant,
          unidadMedida: it.unidad_medida,
          estadoBien: 'CONFORME',
        };
      });
      totalCantidad = Number(totalCantidad.toFixed(2));

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno_item
            SET cantidad_aprobada = cantidad,
                disponibilidad_informada = cantidad,
                cantidad_atendida = cantidad,
                saldo_pendiente = 0
          WHERE requerimiento_id = $1::uuid`,
        [requerimientoId],
      );

      const obsTexto =
        input?.observacion?.trim() ||
        'Atendido, firmado y cerrado directamente por Jefatura de Abastecimiento sin mediación de Secretaría.';
      const receptorTexto = input?.receptorNombre?.trim() || reqRow.responsable_nombre || 'Unidad solicitante';
      const areaEntregaEfectiva =
        reqRow.area_destinataria_id ?? cfg.unidad_entrega_area_id ?? cfg.unidad_abastecimiento_area_id ?? reqRow.area_solicitante_id;
      const idempKey = `directo-abast-${requerimientoId}`;

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_entrega (
           requerimiento_id, responsable_entrega_id, responsable_recepcion_id, unidad_entrega_area_id,
           detalle_items, observaciones, estado_bien, conformidad_estado,
           conformidad_actor_id, conformidad_fecha, conformidad_observacion,
           clave_idempotencia, cantidades_inmutables, cerrado_en, cerrado_por
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid,
           $5::jsonb, $6, 'CONFORME', 'OTORGADA',
           $2::uuid, now(), $7,
           $8, TRUE, now(), $2::uuid
         )
         ON CONFLICT DO NOTHING`,
        [
          requerimientoId,
          actor.idUsuario,
          reqRow.responsable_solicitante_id,
          areaEntregaEfectiva,
          JSON.stringify(detalleItems),
          obsTexto,
          `Recepción conforme verificada por ${receptorTexto}.`,
          idempKey,
        ],
      );

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'FIRMADO',
                firmado_en = COALESCE(firmado_en, now()),
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [reqRow.documento_interno_id],
      );

      await cliente.query(
        `UPDATE sigd_doc.requerimiento_interno
            SET estado = 'CERRADO',
                etapa_autorizacion_estado = 'APROBADA',
                etapa_abastecimiento_estado = 'ATENDIDO_TOTAL',
                etapa_entrega_estado = 'CERRADA',
                autoridad_aprobadora_id = COALESCE(autoridad_aprobadora_id, $2::uuid),
                disponibilidad_informada = $3,
                cantidad_aprobada = $3,
                cantidad_atendida = $3,
                fecha_entrega = COALESCE(fecha_entrega, now()),
                recibido_por_id = COALESCE(recibido_por_id, $4::uuid),
                conformidad_observacion = $5,
                ultima_clave_idempotencia = $6,
                version_concurrencia = version_concurrencia + 1,
                actualizado_en = now()
          WHERE requerimiento_id = $1::uuid`,
        [
          requerimientoId,
          actor.idUsuario,
          totalCantidad,
          reqRow.responsable_solicitante_id,
          obsTexto,
          idempKey,
        ],
      );

      const datosPdf = await this.recopilarDatosPdf(cliente, requerimientoId);
      const pdfBytes = await this.pdfService.generarPdfA4(datosPdf);
      const shaPdf = await this.guardarBinario(
        `emitidos/${reqRow.documento_interno_id}.pdf`,
        pdfBytes,
        'application/pdf',
      );
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET sha256_preliminar = $2,
                sha256_firmado = COALESCE(sha256_firmado, $2),
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [reqRow.documento_interno_id, shaPdf],
      );

      const numCorr = reqRow.numero_correlativo ? Number(reqRow.numero_correlativo) : undefined;
      const archivoAuto = clasificarParaArchivoAutomatico({
        tipoTramite: 'Requerimiento Interno de Abastecimiento',
        codigoDocumento: reqRow.numero_documento ?? reqRow.codigo_borrador,
        anio: new Date().getFullYear(),
        correlativoNumero: Number.isFinite(numCorr) ? numCorr : undefined,
        totalFolios: Math.max(1, detalleItems.length),
        totalMovimientos: 3,
        areaResponsable: reqRow.area_destinataria_codigo ?? 'ABAST',
        documentoFinal: reqRow.numero_documento ?? reqRow.codigo_borrador,
      });

      await cliente.query(
        `INSERT INTO sigd_doc.requerimiento_interno_historial (
           requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
           estado_anterior, estado_posterior, etapa_autorizacion_snap, detalle, metadatos
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, 'ARCHIVADO_AUTOMATICO',
           $4, 'CERRADO', 'APROBADA', $5, $6::jsonb
         )`,
        [
          requerimientoId,
          actor.idUsuario,
          areaEntregaEfectiva,
          reqRow.estado,
          `${obsTexto} Archivador automático asignado: ${archivoAuto.codigoArchivo} (${archivoAuto.estante}/${archivoAuto.balda}/${archivoAuto.caja}).`,
          JSON.stringify(archivoAuto),
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerPorId(pool, actor, requerimientoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Mantiene compatibilidad para llamadas directas de bloqueo sin payload.
   */
  public async intentarEntregaOAbastecimiento(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
  ): Promise<never> {
    await this.registrarAbastecimiento(pool, actor, requerimientoId);
    throw new ConflictError({
      code: 'ETAPA_PENDIENTE_BLOQUE_4B',
      message: 'La ejecución operativa corresponde a la etapa institucional confirmada.',
    });
  }

  public async adjuntarSustentoPdf(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    archivo: { nombre: string; mimeType: string; bytes: Buffer },
  ): Promise<RequerimientoInternoDetalleDto> {
    this.exigirNotAuditor(actor);

    if (archivo.mimeType !== 'application/pdf' || archivo.bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new ValidationError({
        message: 'Solo se admiten documentos de sustento en formato PDF válido.',
      });
    }

    const req = await this.obtenerPorId(pool, actor, requerimientoId);
    const pol = await evaluarPoliticaDocumentalUnidad(pool, actor, {
      areaEmisoraId: req.areaSolicitanteId,
      tipoDocumentalCodigo: 'REQ_INT',
      accion: 'REDACTAR',
    });
    if (!pol.autorizado) {
      throw new ForbiddenError({
        detail: 'Solo el personal autorizado de la unidad solicitante puede adjuntar sustentos.',
      });
    }
    if (
      req.estado !== 'BORRADOR' &&
      req.estado !== 'OBSERVADO' &&
      req.estado !== 'CORRECCION_SOLICITADA' &&
      req.estado !== 'APROBADO' &&
      req.estado !== 'ATENDIDO_PARCIAL' &&
      req.estado !== 'ATENDIDO_TOTAL' &&
      req.estado !== 'ENTREGADO'
    ) {
      throw new ConflictError({
        code: 'SUSTENTO_BLOQUEADO_POR_ESTADO',
        message: `No se pueden adjuntar sustentos en estado ${req.estado}.`,
      });
    }

    const keyRel = `sustentos/${requerimientoId}/${Date.now()}-${archivo.nombre.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const sha256 = await this.guardarBinario(keyRel, archivo.bytes, 'application/pdf');

    await pool.query(
      `INSERT INTO sigd_doc.requerimiento_interno_sustento (
         requerimiento_id, nombre_archivo, mime_type, tamano_bytes,
         sha256, s3_bucket, s3_key, subido_por
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::uuid)`,
      [
        requerimientoId,
        archivo.nombre,
        'application/pdf',
        archivo.bytes.length,
        sha256,
        this.bucket,
        `requerimientos-internos/${keyRel}`,
        actor.idUsuario,
      ],
    );

    await pool.query(
      `INSERT INTO sigd_doc.requerimiento_interno_historial (
         requerimiento_id, actor_usuario_id, actor_area_id, tipo_evento,
         estado_anterior, estado_posterior, detalle
       ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'SUSTENTO_ADJUNTADO', $4, $4, $5)`,
      [
        requerimientoId,
        actor.idUsuario,
        req.areaSolicitanteId,
        req.estado,
        `Documento de sustento adjunto: ${archivo.nombre}`,
      ],
    );

    return this.obtenerPorId(pool, actor, requerimientoId);
  }

  public async listarBandeja(
    pool: Pool,
    actor: ActorDocuCore,
    filtros: { modo?: 'ENVIADOS' | 'RECIBIDOS' | 'TODOS'; estado?: string } = {},
  ): Promise<RequerimientoInternoDetalleDto[]> {
    const modo = filtros.modo ?? 'TODOS';
    const auditor = esAuditorSoloLectura(actor);
    const unidades = Array.from(await obtenerUnidadesVigentesActor(pool, actor));

    if (!auditor && unidades.length === 0) {
      return [];
    }

    const conds: string[] = [];
    const params: unknown[] = [];

    if (!auditor) {
      params.push(unidades);
      const uParam = `$${params.length}::uuid[]`;
      if (modo === 'ENVIADOS') {
        conds.push(`ri.area_solicitante_id = ANY(${uParam})`);
      } else if (modo === 'RECIBIDOS') {
        conds.push(
          `ri.estado <> 'BORRADOR' AND (ri.area_destinataria_id = ANY(${uParam}) OR cfg.unidad_revision_area_id = ANY(${uParam}) OR cfg.unidad_aprobadora_area_id = ANY(${uParam}) OR cfg.unidad_abastecimiento_area_id = ANY(${uParam}) OR cfg.unidad_ejecutora_area_id = ANY(${uParam}) OR cfg.unidad_entrega_area_id = ANY(${uParam}) OR cfg.unidad_almacen_area_id = ANY(${uParam}))`,
        );
      } else {
        conds.push(
          `(ri.area_solicitante_id = ANY(${uParam}) OR (ri.estado <> 'BORRADOR' AND (ri.area_destinataria_id = ANY(${uParam}) OR cfg.unidad_revision_area_id = ANY(${uParam}) OR cfg.unidad_aprobadora_area_id = ANY(${uParam}) OR cfg.unidad_abastecimiento_area_id = ANY(${uParam}) OR cfg.unidad_ejecutora_area_id = ANY(${uParam}) OR cfg.unidad_entrega_area_id = ANY(${uParam}) OR cfg.unidad_almacen_area_id = ANY(${uParam}))))`,
        );
      }
    }

    if (filtros.estado && filtros.estado !== 'TODOS') {
      params.push(filtros.estado);
      conds.push(`ri.estado = $${params.length}`);
    }

    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await pool.query<{ requerimiento_id: string }>(
      `SELECT ri.requerimiento_id::text
         FROM sigd_doc.requerimiento_interno ri
         JOIN sigd_doc.configuracion_requerimiento_circuito cfg ON cfg.config_id = ri.config_circuito_id
        ${where}
        ORDER BY ri.actualizado_en DESC
        LIMIT 100`,
      params,
    );

    const out: RequerimientoInternoDetalleDto[] = [];
    for (const r of res.rows) {
      out.push(await this.obtenerPorId(pool, actor, r.requerimiento_id));
    }
    return out;
  }

  public async obtenerPorId(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
  ): Promise<RequerimientoInternoDetalleDto> {
    if (!UUID_RE.test(requerimientoId)) {
      throw new ValidationError({ message: 'ID de requerimiento inválido.' });
    }

    const res = await pool.query<any>(
      `SELECT ri.*,
              di.numero_documento, di.numero_correlativo, di.estado AS doc_estado,
              di.plantilla_codigo, di.plantilla_version, di.sha256_preliminar,
              pd.aprobado_oficial AS plantilla_aprobada_oficial,
              sda.sigla_documental AS sigla_provisional,
              COALESCE(sda.aprobado_oficial, FALSE) AS sigla_aprobada_oficial,
              as_a.codigo AS area_solicitante_codigo, as_a.nombre AS area_solicitante_nombre,
              ad_a.codigo AS area_destinataria_codigo, ad_a.nombre AS area_destinataria_nombre,
              COALESCE(p_resp.nombre_completo, cu_resp.usuario) AS responsable_nombre,
              COALESCE(p_cre.nombre_completo, cu_cre.usuario) AS creador_nombre,
              cfg.codigo_circuito, cfg.version AS cfg_version,
              cfg.unidad_revision_area_id::text, cfg.observacion_provisional_lab_habilitada,
              rev_a.codigo AS unidad_revision_codigo, rev_a.nombre AS unidad_revision_nombre,
              cfg.unidad_aprobadora_area_id::text, cfg.permiso_aprobacion_requerido, cfg.autorizacion_confirmada_institucional,
              apr_a.codigo AS unidad_aprobadora_codigo, apr_a.nombre AS unidad_aprobadora_nombre,
              cfg.unidad_abastecimiento_area_id::text, cfg.abastecimiento_confirmado_institucional,
              aba_a.codigo AS unidad_abastecimiento_codigo, aba_a.nombre AS unidad_abastecimiento_nombre,
              cfg.unidad_almacen_area_id::text,
              alm_a.codigo AS unidad_almacen_codigo, alm_a.nombre AS unidad_almacen_nombre,
              cfg.unidad_administrativa_area_id::text,
              adm_a.codigo AS unidad_administrativa_codigo, adm_a.nombre AS unidad_administrativa_nombre,
              cfg.unidad_ejecutora_area_id::text,
              eje_a.codigo AS unidad_ejecutora_codigo, eje_a.nombre AS unidad_ejecutora_nombre,
              cfg.unidad_entrega_area_id::text, cfg.entrega_confirmada_institucional,
              ent_a.codigo AS unidad_entrega_codigo, ent_a.nombre AS unidad_entrega_nombre,
              cfg.conformidad_cargo_codigo, cfg.conformidad_perfil_codigo, cfg.conformidad_confirmada_institucional,
              cfg.documentos_requeridos_por_actuacion, cfg.permisos_por_transicion,
              cfg.es_provisional_lab, cfg.aprobado_oficial AS cfg_aprobado_oficial,
              cfg.observacion_institucional
         FROM sigd_doc.requerimiento_interno ri
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = ri.documento_interno_id
    LEFT JOIN sigd_doc.plantilla_documental pd ON pd.codigo = di.plantilla_codigo AND pd.version = di.plantilla_version
         JOIN sigd_doc.configuracion_requerimiento_circuito cfg ON cfg.config_id = ri.config_circuito_id
         JOIN sigd_org.area as_a ON as_a.area_id = ri.area_solicitante_id
    LEFT JOIN sigd_org.area ad_a ON ad_a.area_id = ri.area_destinataria_id
    LEFT JOIN sigd_org.area rev_a ON rev_a.area_id = cfg.unidad_revision_area_id
    LEFT JOIN sigd_org.area apr_a ON apr_a.area_id = cfg.unidad_aprobadora_area_id
    LEFT JOIN sigd_org.area aba_a ON aba_a.area_id = cfg.unidad_abastecimiento_area_id
    LEFT JOIN sigd_org.area alm_a ON alm_a.area_id = cfg.unidad_almacen_area_id
    LEFT JOIN sigd_org.area adm_a ON adm_a.area_id = cfg.unidad_administrativa_area_id
    LEFT JOIN sigd_org.area eje_a ON eje_a.area_id = cfg.unidad_ejecutora_area_id
    LEFT JOIN sigd_org.area ent_a ON ent_a.area_id = cfg.unidad_entrega_area_id
    LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = ri.area_solicitante_id
         JOIN sigd_auth.cuenta_usuario cu_resp ON cu_resp.id_usuario = ri.responsable_solicitante_id
    LEFT JOIN sigd_auth.persona_natural p_resp ON p_resp.id_persona = cu_resp.id_persona
         JOIN sigd_auth.cuenta_usuario cu_cre ON cu_cre.id_usuario = ri.creado_por
    LEFT JOIN sigd_auth.persona_natural p_cre ON p_cre.id_persona = cu_cre.id_persona
        WHERE ri.requerimiento_id = $1::uuid
        LIMIT 1`,
      [requerimientoId],
    );

    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Requerimiento interno no encontrado.' });
    }
    const row = res.rows[0];

    const auditor = esAuditorSoloLectura(actor);
    const unidades = await obtenerUnidadesVigentesActor(pool, actor);
    const esSolicitante = unidades.has(row.area_solicitante_id);
    const esDestino = Boolean(row.area_destinataria_id && unidades.has(row.area_destinataria_id));
    const esRevisorCfg = Boolean(row.unidad_revision_area_id && unidades.has(row.unidad_revision_area_id));
    const esAprobadorCfg = Boolean(row.unidad_aprobadora_area_id && unidades.has(row.unidad_aprobadora_area_id));
    const esEjecutorCfg = Boolean(
      (row.unidad_abastecimiento_area_id && unidades.has(row.unidad_abastecimiento_area_id)) ||
        (row.unidad_ejecutora_area_id && unidades.has(row.unidad_ejecutora_area_id)),
    );
    const esEntregadorCfg = Boolean(
      (row.unidad_entrega_area_id && unidades.has(row.unidad_entrega_area_id)) ||
        (row.unidad_almacen_area_id && unidades.has(row.unidad_almacen_area_id)) ||
        (row.unidad_abastecimiento_area_id && unidades.has(row.unidad_abastecimiento_area_id)),
    );

    const autorizadoLectura =
      auditor ||
      esSolicitante ||
      (row.estado !== 'BORRADOR' && (esDestino || esRevisorCfg || esAprobadorCfg || esEjecutorCfg || esEntregadorCfg));

    if (!autorizadoLectura) {
      throw new ForbiddenError({
        code: 'REQUERIMIENTO_RESTRINGIDO_UNIDAD',
        detail: 'No posee competencia ni pertenencia orgánica para consultar este requerimiento interno.',
      });
    }

    const [itemsRes, sustRes, entRes, histRes] = await Promise.all([
      pool.query<any>(
        `SELECT item_id::text, orden, tipo_item, nombre_bien_servicio, descripcion,
                cantidad, unidad_medida, cantidad_aprobada, disponibilidad_informada,
                cantidad_atendida, saldo_pendiente, motivo_atencion_parcial,
                motivo_rechazo, evidencia_sustento_id::text, observacion
           FROM sigd_doc.requerimiento_interno_item
          WHERE requerimiento_id = $1::uuid
          ORDER BY orden ASC`,
        [requerimientoId],
      ),
      pool.query<any>(
        `SELECT sustento_id::text, nombre_archivo, mime_type, tamano_bytes,
                sha256, subido_por::text, creado_en::text
           FROM sigd_doc.requerimiento_interno_sustento
          WHERE requerimiento_id = $1::uuid
          ORDER BY creado_en DESC`,
        [requerimientoId],
      ),
      pool.query<any>(
        `SELECT e.entrega_id::text, e.responsable_entrega_id::text,
                COALESCE(pe.nombre_completo, cue.usuario) AS responsable_entrega_nombre,
                e.responsable_recepcion_id::text,
                COALESCE(pr.nombre_completo, cur.usuario) AS responsable_recepcion_nombre,
                e.unidad_entrega_area_id::text,
                e.fecha_entrega::text, e.detalle_items, e.observaciones, e.estado_bien,
                e.conformidad_estado, e.conformidad_actor_id::text,
                COALESCE(pc.nombre_completo, cuc.usuario) AS conformidad_actor_nombre,
                e.conformidad_fecha::text, e.conformidad_observacion,
                e.evidencia_sustento_id::text, e.cantidades_inmutables,
                e.cerrado_en::text, e.cerrado_por::text
           FROM sigd_doc.requerimiento_interno_entrega e
           JOIN sigd_auth.cuenta_usuario cue ON cue.id_usuario = e.responsable_entrega_id
      LEFT JOIN sigd_auth.persona_natural pe ON pe.id_persona = cue.id_persona
           JOIN sigd_auth.cuenta_usuario cur ON cur.id_usuario = e.responsable_recepcion_id
      LEFT JOIN sigd_auth.persona_natural pr ON pr.id_persona = cur.id_persona
      LEFT JOIN sigd_auth.cuenta_usuario cuc ON cuc.id_usuario = e.conformidad_actor_id
      LEFT JOIN sigd_auth.persona_natural pc ON pc.id_persona = cuc.id_persona
          WHERE e.requerimiento_id = $1::uuid
          ORDER BY e.creado_en DESC`,
        [requerimientoId],
      ),
      pool.query<any>(
        `SELECT h.historial_id::text, h.tipo_evento, h.estado_anterior, h.estado_posterior,
                h.etapa_autorizacion_snap, h.actor_usuario_id::text,
                COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
                a.codigo AS actor_area_codigo, h.detalle, h.creado_en::text
           FROM sigd_doc.requerimiento_interno_historial h
      LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      LEFT JOIN sigd_org.area a ON a.area_id = h.actor_area_id
          WHERE h.requerimiento_id = $1::uuid
          ORDER BY h.creado_en DESC`,
        [requerimientoId],
      ),
    ]);

    const etapaRevisionEstado =
      row.estado === 'BORRADOR'
        ? 'BORRADOR'
        : row.estado === 'OBSERVADO'
          ? 'OBSERVADO'
          : row.estado === 'CORRECCION_SOLICITADA'
            ? 'CORRECCION_SOLICITADA'
            : row.estado === 'PENDIENTE_REVISION' || row.estado === 'EMITIDO'
              ? row.observacion_provisional_lab_habilitada && row.unidad_revision_area_id
                ? 'EN_REVISION_PROVISIONAL_LAB'
                : 'PENDIENTE_CONFIGURACION_INSTITUCIONAL'
              : 'COMPLETADA';

    const permAprob = this.resolverPermisoTransicion(row, 'APROBAR', 'DOCUMENTO_FIRMAR');
    const permRech = this.resolverPermisoTransicion(row, 'RECHAZAR', 'EXPEDIENTE_RESOLVER');
    const permCorr = this.resolverPermisoTransicion(row, 'SOLICITAR_CORRECCION', 'EXPEDIENTE_OBSERVAR');
    const permAbast = this.resolverPermisoTransicion(row, 'ATENDER_ABASTECIMIENTO', 'EXPEDIENTE_RESOLVER');
    const permEntr = this.resolverPermisoTransicion(row, 'ENTREGAR', 'DOCUMENTO_RECEPCIONAR');
    const permConf = this.resolverPermisoTransicion(row, 'CONFORMIDAD', 'DOCUMENTO_ACUSAR');

    const esAutorOEmisor = actor.idUsuario === row.creado_por || actor.idUsuario === row.emitido_por;
    const aprobacionBloqueadaMotivo = !row.autorizacion_confirmada_institucional || !row.unidad_aprobadora_area_id
      ? 'Pendiente de configuración institucional: autoridad y unidad competente no confirmadas.'
      : esAutorOEmisor
        ? 'Restricción de separación de funciones (SoD): autor o emisor no puede aprobar su propio requerimiento.'
        : !esAprobadorCfg
          ? 'No pertenece a la unidad orgánica competente para autorizar.'
          : !actor.permisosActivos?.has(permAprob)
            ? `Sin facultad explícita (${permAprob}): el perfil de solicitante no otorga aprobación.`
            : null;

    const abastBloqueadoMotivo = !row.abastecimiento_confirmado_institucional || !(row.unidad_abastecimiento_area_id || row.unidad_ejecutora_area_id)
      ? 'Pendiente de configuración institucional: Abastecimiento/Almacén/Ejecutora no confirmados en el organigrama oficial.'
      : !esEjecutorCfg
        ? 'No pertenece a la unidad ejecutora competente de Abastecimiento.'
        : !actor.permisosActivos?.has(permAbast)
          ? `Sin facultad explícita (${permAbast}) para atender abastecimiento.`
          : null;

    const entregaBloqueadaMotivo = !row.entrega_confirmada_institucional || !(row.unidad_entrega_area_id || row.unidad_almacen_area_id || row.unidad_abastecimiento_area_id)
      ? 'Pendiente de configuración institucional: unidad responsable de entrega no confirmada.'
      : !esEntregadorCfg
        ? 'No pertenece a la unidad competente de entrega.'
        : !actor.permisosActivos?.has(permEntr)
          ? `Sin facultad explícita (${permEntr}) para registrar entregas.`
          : null;

    const conformidadBloqueadaMotivo = !row.entrega_confirmada_institucional || !row.conformidad_confirmada_institucional
      ? 'Pendiente de configuración institucional: rol o unidad de conformidad no confirmados.'
      : !esSolicitante
        ? 'Solo la unidad receptora competente puede registrar conformidad.'
        : !actor.permisosActivos?.has(permConf)
          ? `Sin facultad explícita (${permConf}) para otorgar conformidad.`
          : null;

    const archivoAutomatico =
      row.estado === 'CERRADO'
        ? clasificarParaArchivoAutomatico({
            tipoTramite: 'Requerimiento Interno de Abastecimiento',
            codigoDocumento: row.numero_documento ?? row.codigo_borrador,
            anio: new Date(row.actualizado_en ?? row.creado_en).getFullYear(),
            correlativoNumero: row.numero_correlativo !== null ? Number(row.numero_correlativo) : undefined,
            totalFolios: Math.max(1, itemsRes.rows.length),
            totalMovimientos: Math.max(1, histRes.rows.length),
            areaResponsable: row.area_destinataria_codigo ?? 'ABAST',
            documentoFinal: row.numero_documento ?? row.codigo_borrador,
          })
        : null;

    return {
      requerimientoId: row.requerimiento_id,
      codigoBorrador: row.codigo_borrador,
      documentoInternoId: row.documento_interno_id,
      numeroDocumento: row.numero_documento ?? null,
      numeroCorrelativo: row.numero_correlativo !== null ? Number(row.numero_correlativo) : null,
      estadoDocumentoInterno: row.doc_estado,
      plantillaCodigo: row.plantilla_codigo,
      plantillaVersion: Number(row.plantilla_version ?? 1),
      plantillaAprobadaOficial: row.plantilla_aprobada_oficial === true,
      siglaProvisional: row.sigla_provisional ?? null,
      siglaAprobadaOficial: row.sigla_aprobada_oficial === true,
      estado: row.estado,
      etapaRevisionEstado,
      etapaAutorizacionEstado: row.etapa_autorizacion_estado,
      etapaAbastecimientoEstado: row.etapa_abastecimiento_estado,
      etapaEntregaEstado: row.etapa_entrega_estado ?? 'PENDIENTE_CONFIGURACION_INSTITUCIONAL',
      configCircuito: {
        configId: row.config_circuito_id,
        codigoCircuito: row.codigo_circuito,
        version: Number(row.cfg_version),
        unidadRevisionAreaId: row.unidad_revision_area_id ?? null,
        unidadRevisionCodigo: row.unidad_revision_codigo ?? null,
        unidadRevisionNombre: row.unidad_revision_nombre ?? null,
        observacionProvisionalLabHabilitada: row.observacion_provisional_lab_habilitada === true,
        unidadAprobadoraAreaId: row.unidad_aprobadora_area_id ?? null,
        unidadAprobadoraCodigo: row.unidad_aprobadora_codigo ?? null,
        unidadAprobadoraNombre: row.unidad_aprobadora_nombre ?? null,
        permisoAprobacionRequerido: row.permiso_aprobacion_requerido ?? null,
        autorizacionConfirmadaInstitucional: row.autorizacion_confirmada_institucional === true,
        unidadAbastecimientoAreaId: row.unidad_abastecimiento_area_id ?? null,
        unidadAbastecimientoCodigo: row.unidad_abastecimiento_codigo ?? null,
        unidadAbastecimientoNombre: row.unidad_abastecimiento_nombre ?? null,
        unidadAlmacenAreaId: row.unidad_almacen_area_id ?? null,
        unidadAlmacenCodigo: row.unidad_almacen_codigo ?? null,
        unidadAlmacenNombre: row.unidad_almacen_nombre ?? null,
        unidadAdministrativaAreaId: row.unidad_administrativa_area_id ?? null,
        unidadAdministrativaCodigo: row.unidad_administrativa_codigo ?? null,
        unidadAdministrativaNombre: row.unidad_administrativa_nombre ?? null,
        unidadEjecutoraAreaId: row.unidad_ejecutora_area_id ?? null,
        unidadEjecutoraCodigo: row.unidad_ejecutora_codigo ?? null,
        unidadEjecutoraNombre: row.unidad_ejecutora_nombre ?? null,
        abastecimientoConfirmadoInstitucional: row.abastecimiento_confirmado_institucional === true,
        unidadEntregaAreaId: row.unidad_entrega_area_id ?? null,
        unidadEntregaCodigo: row.unidad_entrega_codigo ?? null,
        unidadEntregaNombre: row.unidad_entrega_nombre ?? null,
        entregaConfirmadaInstitucional: row.entrega_confirmada_institucional === true,
        conformidadCargoCodigo: row.conformidad_cargo_codigo ?? null,
        conformidadPerfilCodigo: row.conformidad_perfil_codigo ?? null,
        conformidadConfirmadaInstitucional: row.conformidad_confirmada_institucional === true,
        documentosRequeridosPorActuacion: row.documentos_requeridos_por_actuacion ?? {},
        permisosPorTransicion: row.permisos_por_transicion ?? {},
        esProvisionalLab: row.es_provisional_lab === true,
        aprobadoOficial: row.cfg_aprobado_oficial === true,
        observacionInstitucional: row.observacion_institucional ?? null,
      },
      areaSolicitanteId: row.area_solicitante_id,
      areaSolicitanteCodigo: row.area_solicitante_codigo,
      areaSolicitanteNombre: row.area_solicitante_nombre,
      areaDestinatariaId: row.area_destinataria_id ?? null,
      areaDestinatariaCodigo: row.area_destinataria_codigo ?? null,
      areaDestinatariaNombre: row.area_destinataria_nombre ?? null,
      responsableSolicitanteId: row.responsable_solicitante_id,
      responsableSolicitanteNombre: row.responsable_nombre,
      creadoPor: row.creado_por,
      creadoPorNombre: row.creador_nombre,
      emitidoPor: row.emitido_por ?? null,
      emitidoEn: row.emitido_en ? new Date(row.emitido_en).toISOString() : null,
      asunto: row.asunto,
      justificacion: row.justificacion,
      prioridad: row.prioridad,
      observaciones: row.observaciones ?? null,
      observacionRevisionActual: row.observacion_revision_actual ?? null,
      respuestaObservacionActual: row.respuesta_observacion_actual ?? null,
      motivoSolicitudCorreccion: row.motivo_solicitud_correccion ?? null,
      disponibilidadInformada: row.disponibilidad_informada !== null ? Number(row.disponibilidad_informada) : null,
      cantidadAprobada: row.cantidad_aprobada !== null ? Number(row.cantidad_aprobada) : null,
      cantidadAtendida: row.cantidad_atendida !== null ? Number(row.cantidad_atendida) : null,
      motivoRechazo: row.motivo_rechazo ?? null,
      fechaEntrega: row.fecha_entrega ? new Date(row.fecha_entrega).toISOString() : null,
      conformidadObservacion: row.conformidad_observacion ?? null,
      sha256Pdf: row.sha256_preliminar ?? null,
      archivoAutomatico,
      versionConcurrencia: Number(row.version_concurrencia),
      creadoEn: new Date(row.creado_en).toISOString(),
      actualizadoEn: new Date(row.actualizado_en).toISOString(),
      items: itemsRes.rows.map((it) => {
        const cantAprob = it.cantidad_aprobada !== null ? Number(it.cantidad_aprobada) : null;
        const cantAtend = it.cantidad_atendida !== null ? Number(it.cantidad_atendida) : null;
        const saldoCalc =
          it.saldo_pendiente !== null
            ? Number(it.saldo_pendiente)
            : cantAprob !== null
              ? Number(Math.max(0, cantAprob - (cantAtend ?? 0)).toFixed(2))
              : null;
        return {
          itemId: it.item_id,
          orden: Number(it.orden),
          tipoItem: it.tipo_item,
          nombreBienServicio: it.nombre_bien_servicio,
          descripcion: it.descripcion,
          cantidad: Number(it.cantidad),
          unidadMedida: it.unidad_medida,
          cantidadAprobada: cantAprob,
          disponibilidadInformada:
            it.disponibilidad_informada !== null ? Number(it.disponibilidad_informada) : null,
          cantidadAtendida: cantAtend,
          saldoPendiente: saldoCalc,
          motivoAtencionParcial: it.motivo_atencion_parcial ?? null,
          motivoRechazo: it.motivo_rechazo ?? null,
          evidenciaSustentoId: it.evidencia_sustento_id ?? null,
          observacion: it.observacion ?? null,
        };
      }),
      sustentos: sustRes.rows.map((s) => ({
        sustentoId: s.sustento_id,
        nombreArchivo: s.nombre_archivo,
        mimeType: s.mime_type,
        tamanoBytes: Number(s.tamano_bytes),
        sha256: s.sha256,
        subidoPor: s.subido_por,
        creadoEn: s.creado_en,
      })),
      entregas: entRes.rows.map((e) => ({
        entregaId: e.entrega_id,
        responsableEntregaId: e.responsable_entrega_id,
        responsableEntregaNombre: e.responsable_entrega_nombre,
        responsableRecepcionId: e.responsable_recepcion_id,
        responsableRecepcionNombre: e.responsable_recepcion_nombre,
        unidadEntregaAreaId: e.unidad_entrega_area_id ?? null,
        fechaEntrega: e.fecha_entrega,
        detalleItems: Array.isArray(e.detalle_items) ? e.detalle_items : [],
        observaciones: e.observaciones ?? null,
        estadoBien: e.estado_bien,
        conformidadEstado: e.conformidad_estado,
        conformidadActorId: e.conformidad_actor_id ?? null,
        conformidadActorNombre: e.conformidad_actor_nombre ?? null,
        conformidadFecha: e.conformidad_fecha ?? null,
        conformidadObservacion: e.conformidad_observacion ?? null,
        evidenciaSustentoId: e.evidencia_sustento_id ?? null,
        cantidadesInmutables: e.cantidades_inmutables !== false,
        cerradoEn: e.cerrado_en ?? null,
        cerradoPor: e.cerrado_por ?? null,
      })),
      historial: histRes.rows.map((h) => ({
        historialId: h.historial_id,
        tipoEvento: h.tipo_evento,
        estadoAnterior: h.estado_anterior ?? null,
        estadoPosterior: h.estado_posterior,
        etapaAutorizacionSnap: h.etapa_autorizacion_snap ?? null,
        actorUsuarioId: h.actor_usuario_id ?? null,
        actorNombre: h.actor_nombre ?? null,
        actorAreaCodigo: h.actor_area_codigo ?? null,
        detalle: h.detalle ?? null,
        creadoEn: h.creado_en,
      })),
      capacidades: {
        puedeEditarBorrador: !auditor && esSolicitante && row.estado === 'BORRADOR',
        puedeEmitir: !auditor && esSolicitante && row.estado === 'BORRADOR',
        puedeObservar:
          !auditor &&
          esRevisorCfg &&
          row.observacion_provisional_lab_habilitada === true &&
          (row.estado === 'PENDIENTE_REVISION' || row.estado === 'EMITIDO') &&
          !esAutorOEmisor,
        puedeResponderObservacion:
          !auditor &&
          esSolicitante &&
          (row.estado === 'OBSERVADO' || row.estado === 'CORRECCION_SOLICITADA'),
        puedeAprobar:
          !auditor &&
          aprobacionBloqueadaMotivo === null &&
          row.estado === 'PENDIENTE_REVISION',
        puedeRechazar:
          !auditor &&
          row.autorizacion_confirmada_institucional === true &&
          esAprobadorCfg &&
          !esAutorOEmisor &&
          Boolean(actor.permisosActivos?.has(permRech)) &&
          row.estado === 'PENDIENTE_REVISION',
        puedeSolicitarCorreccion:
          !auditor &&
          row.autorizacion_confirmada_institucional === true &&
          esAprobadorCfg &&
          !esAutorOEmisor &&
          Boolean(actor.permisosActivos?.has(permCorr)) &&
          row.estado === 'PENDIENTE_REVISION',
        motivoBloqueoAprobacion: aprobacionBloqueadaMotivo,
        puedeAbastecerOEntregar:
          !auditor &&
          abastBloqueadoMotivo === null &&
          (row.estado === 'APROBADO' || row.estado === 'ATENDIDO_PARCIAL'),
        motivoBloqueoAbastecimiento: abastBloqueadoMotivo,
        puedeEntregar:
          !auditor &&
          entregaBloqueadaMotivo === null &&
          Boolean(row.autoridad_aprobadora_id) &&
          (row.estado === 'APROBADO' || row.estado === 'ATENDIDO_PARCIAL' || row.estado === 'ATENDIDO_TOTAL'),
        motivoBloqueoEntrega: entregaBloqueadaMotivo,
        puedeDarConformidad:
          !auditor &&
          conformidadBloqueadaMotivo === null &&
          row.estado === 'ENTREGADO',
        motivoBloqueoConformidad: conformidadBloqueadaMotivo,
        puedeAtenderDirecto:
          !auditor &&
          (esDestino || esEjecutorCfg || esEntregadorCfg) &&
          (row.estado === 'EMITIDO' ||
            row.estado === 'PENDIENTE_REVISION' ||
            row.estado === 'APROBADO' ||
            row.estado === 'ATENDIDO_PARCIAL' ||
            row.estado === 'ATENDIDO_TOTAL' ||
            row.estado === 'ENTREGADO'),
      },
    };
  }

  private async recopilarDatosPdf(
    db: Pool | PoolClient,
    requerimientoId: string,
  ) {
    const res = await db.query<any>(
      `SELECT ri.*,
              di.numero_documento, di.plantilla_codigo, di.plantilla_version, di.sha256_preliminar,
              as_a.codigo AS area_solicitante_codigo, as_a.nombre AS area_solicitante_nombre,
              ad_a.nombre AS area_destinataria_nombre,
              COALESCE(p_resp.nombre_completo, cu_resp.usuario) AS responsable_nombre,
              COALESCE(sda.sigla_documental, 'SIN-SIGLA') AS sigla_provisional
         FROM sigd_doc.requerimiento_interno ri
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = ri.documento_interno_id
         JOIN sigd_org.area as_a ON as_a.area_id = ri.area_solicitante_id
    LEFT JOIN sigd_org.area ad_a ON ad_a.area_id = ri.area_destinataria_id
    LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = ri.area_solicitante_id
         JOIN sigd_auth.cuenta_usuario cu_resp ON cu_resp.id_usuario = ri.responsable_solicitante_id
    LEFT JOIN sigd_auth.persona_natural p_resp ON p_resp.id_persona = cu_resp.id_persona
        WHERE ri.requerimiento_id = $1::uuid`,
      [requerimientoId],
    );
    const row = res.rows[0];
    const itemsRes = await db.query<any>(
      `SELECT orden, tipo_item, nombre_bien_servicio, descripcion, cantidad, unidad_medida
         FROM sigd_doc.requerimiento_interno_item
        WHERE requerimiento_id = $1::uuid
        ORDER BY orden ASC`,
      [requerimientoId],
    );
    const sustRes = await db.query<{ nombre_archivo: string; sha256: string }>(
      `SELECT nombre_archivo, sha256 FROM sigd_doc.requerimiento_interno_sustento WHERE requerimiento_id = $1::uuid`,
      [requerimientoId],
    );

    const items: ItemRequerimientoPdfDto[] = itemsRes.rows.map((it) => ({
      orden: Number(it.orden),
      tipoItem: it.tipo_item,
      nombreBienServicio: it.nombre_bien_servicio,
      descripcion: it.descripcion,
      cantidad: Number(it.cantidad),
      unidadMedida: it.unidad_medida,
    }));

    return {
      requerimientoId: row.requerimiento_id,
      documentoInternoId: row.documento_interno_id,
      codigoBorrador: row.codigo_borrador,
      numeroDocumento: row.numero_documento ?? null,
      estado: row.estado,
      etapaAutorizacionEstado: row.etapa_autorizacion_estado,
      etapaAbastecimientoEstado: row.etapa_abastecimiento_estado,
      areaSolicitanteCodigo: row.area_solicitante_codigo,
      areaSolicitanteNombre: row.area_solicitante_nombre,
      areaDestinatariaNombre: row.area_destinataria_nombre ?? null,
      responsableNombre: row.responsable_nombre,
      siglaProvisional: row.sigla_provisional,
      asunto: row.asunto,
      justificacion: row.justificacion,
      prioridad: row.prioridad,
      observaciones: row.observaciones,
      observacionRevisionActual: row.observacion_revision_actual,
      respuestaObservacionActual: row.respuesta_observacion_actual,
      items,
      sustentos: sustRes.rows.map((s) => ({ nombreArchivo: s.nombre_archivo, sha256: s.sha256 })),
      versionConcurrencia: Number(row.version_concurrencia),
      fechaDocumento: row.emitido_en ?? row.creado_en,
      sha256Referencia: row.sha256_preliminar ?? null,
      plantillaCodigo: row.plantilla_codigo,
      plantillaVersion: Number(row.plantilla_version ?? 1),
    };
  }

  public async obtenerPdf(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
  ): Promise<{ buffer: Buffer; nombreArchivo: string; sha256: string }> {
    const det = await this.obtenerPorId(pool, actor, requerimientoId);

    if (det.estado !== 'BORRADOR' && det.sha256Pdf) {
      const guardado = await this.leerBinario(`emitidos/${det.documentoInternoId}.pdf`);
      if (guardado) {
        const shaActual = crypto.createHash('sha256').update(guardado).digest('hex');
        if (shaActual.toLowerCase() === det.sha256Pdf.toLowerCase()) {
          return {
            buffer: guardado,
            nombreArchivo: `${(det.numeroDocumento ?? det.codigoBorrador).replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`,
            sha256: shaActual,
          };
        }
      }
    }

    const datosPdf = await this.recopilarDatosPdf(pool, requerimientoId);
    const buffer = await this.pdfService.generarPdfA4(datosPdf);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    return {
      buffer,
      nombreArchivo: `${(det.numeroDocumento ?? det.codigoBorrador).replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`,
      sha256,
    };
  }

  public async descargarSustentoPdf(
    pool: Pool,
    actor: ActorDocuCore,
    requerimientoId: string,
    sustentoId: string,
  ): Promise<{ buffer: Buffer; nombreArchivo: string }> {
    await this.obtenerPorId(pool, actor, requerimientoId);
    const res = await pool.query<{ nombre_archivo: string; s3_key: string; s3_bucket: string; sha256: string }>(
      `SELECT nombre_archivo, s3_key, s3_bucket, sha256
         FROM sigd_doc.requerimiento_interno_sustento
        WHERE sustento_id = $1::uuid AND requerimiento_id = $2::uuid
        LIMIT 1`,
      [sustentoId, requerimientoId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Sustento documental no encontrado.' });
    }
    const row = res.rows[0];
    const buffer = await this.leerBinario(row.s3_key, row.s3_bucket);
    if (!buffer) {
      throw new NotFoundError({ detail: 'El archivo PDF del sustento no está disponible.' });
    }
    return { buffer, nombreArchivo: row.nombre_archivo };
  }

  public async listarNotificacionesInternas(
    pool: Pool,
    actor: ActorDocuCore,
  ): Promise<NotificacionInternaRequerimientoDto[]> {
    const res = await pool.query<any>(
      `SELECT id::text, asunto, tipo_acto, numero_documento, estado,
              fecha_deposito::text, fecha_lectura::text, cuerpo
         FROM sigd_auth.notificacion_casilla
        WHERE usuario_id = $1::uuid
          AND tipo_acto LIKE 'REQUERIMIENTO_INTERNO%'
        ORDER BY fecha_deposito DESC
        LIMIT 50`,
      [actor.idUsuario],
    );
    return res.rows.map((r) => ({
      id: r.id,
      asunto: r.asunto,
      tipoActo: r.tipo_acto,
      numeroDocumento: r.numero_documento ?? null,
      estado: r.estado,
      fechaDeposito: r.fecha_deposito,
      fechaLectura: r.fecha_lectura ?? null,
      cuerpo: typeof r.cuerpo === 'object' && r.cuerpo ? r.cuerpo : {},
    }));
  }

  public async marcarNotificacionLeida(
    pool: Pool,
    actor: ActorDocuCore,
    notificacionId: string,
  ): Promise<{ ok: true }> {
    const res = await pool.query(
      `UPDATE sigd_auth.notificacion_casilla
          SET estado = 'LEIDO',
              fecha_lectura = COALESCE(fecha_lectura, now())
        WHERE id = $1::uuid
          AND usuario_id = $2::uuid
          AND tipo_acto LIKE 'REQUERIMIENTO_INTERNO%'`,
      [notificacionId, actor.idUsuario],
    );
    if ((res.rowCount ?? 0) === 0) {
      throw new NotFoundError({ detail: 'Notificación interna no encontrada.' });
    }
    return { ok: true };
  }
}
