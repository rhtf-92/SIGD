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
} from './politicasDocumentales.service.js';
import type { OpcionesMemorandosService } from './memorandos.service.js';
import {
  CertificadoEstudiosPdfService,
  type UnidadDidacticaCertificadoPdfDto,
} from './certificadoEstudiosPdf.service.js';
import {
  NullAcademicRecordProvider,
  consultarAcademicoFailClosed,
  type AcademicRecordProviderStatus,
  type IAcademicRecordProvider,
} from './academicRecordProvider.js';

export interface OpcionesCertificadoEstudiosService extends OpcionesMemorandosService {
  academicProvider?: IAcademicRecordProvider;
}

export type EstadoCertificadoEstudios =
  | 'BORRADOR'
  | 'PENDIENTE_VALIDACION_INSTITUCIONAL'
  | 'REVISION_ACADEMICA_PENDIENTE'
  | 'ANULADO';

export type FuenteDatosAcademicos =
  | 'NO_INTEGRADO'
  | 'DEMO_SINTETICA_LAB'
  | 'SISTEMA_ACADEMICO_VERIFICADO';

export interface PrepararCertificadoEstudiosInput {
  fuenteDatosAcademicos?: 'NO_INTEGRADO' | 'DEMO_SINTETICA_LAB';
  periodoAcademico?: string | null;
  semestresCursados?: string | null;
  codigoEstudiante?: string | null;
  unidadesDidacticas?: UnidadDidacticaCertificadoPdfDto[];
  observaciones?: string | null;
}

export interface ContextoCertificadoExpedienteDto {
  expedienteId: string;
  cut: string;
  tupaCodigoRef: string | null;
  tupaDenominacion: string | null;
  aplicaCertificadoEstudios: boolean;
  pagoValidado: boolean;
  estadoRutaDoc: string | null;
  areaCustodiaCodigo: string | null;
  secAcadRecibio: boolean;
  esSoloLaboratorio: boolean;
  requiereResolucionDirectoral: false;
  estadoFuenteAcademica: AcademicRecordProviderStatus;
  fuenteAcademicaCodigo: string;
  fuenteAcademicaMensaje: string;
  datosDisponibles: {
    estudianteNombre: string;
    estudianteDni: string | null;
    programaEstudioId: string | null;
    programaEstudioCodigo: string | null;
    programaEstudioNombre: string | null;
    nivelFormacion: string | null;
    duracionSemestres: number | null;
    unidadEmisoraCodigo: string;
    unidadEmisoraNombre: string;
  };
  datosFaltantes: string[];
  dependenciasPendientes: string[];
  capacidades: {
    puedeConsultar: boolean;
    puedePrepararBorrador: boolean;
    motivoBloqueoPreparacion: string | null;
    puedePrepararFirmaOficial: boolean;
    puedeEmitirOficial: boolean;
    motivoBloqueoOficial: string;
  };
  certificado: CertificadoEstudiosDetalleDto | null;
}

export interface CertificadoEstudiosDetalleDto {
  certificadoId: string;
  expedienteId: string;
  cut: string;
  documentoInternoId: string;
  tipoDocumentalCodigo: string;
  plantillaCodigo: string;
  plantillaVersion: number;
  numeroDocumento: string | null;
  numeroCorrelativo: number | null;
  estadoDocumental: EstadoCertificadoEstudios;
  estadoDocumentoInterno: string;
  fuenteDatosAcademicos: FuenteDatosAcademicos;
  esDemoSintetica: boolean;
  esSoloLaboratorio: boolean;
  formatoAprobadoOficial: boolean;
  firmaHabilitadaOficial: boolean;
  codigoVerificacion: string;
  versionDocumental: number;
  sha256Pdf: string | null;
  datosEstudiante: Record<string, unknown>;
  datosAcademicos: Record<string, unknown>;
  datosFaltantes: string[];
  observacionRevision: string | null;
  creadoEn: string;
  actualizadoEn: string;
  historial: Array<{
    historialId: string;
    versionDocumental: number;
    tipoEvento: string;
    estadoAnterior: string | null;
    estadoPosterior: string;
    actorNombre: string | null;
    sha256Pdf: string | null;
    metadatos: Record<string, unknown>;
    creadoEn: string;
  }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DATOS_ACADEMICOS_FALTANTES_BASE = [
  'Sistema académico / actas de notas no integrado',
  'Periodo académico oficial cursado',
  'Semestres y unidades didácticas cursadas',
  'Calificaciones verificables y créditos aprobados',
  'Código de estudiante / registro MINEDU',
  'Formato institucional oficial homologado (CERTIFICADO_ESTUDIOS)',
  'Sigla documental y autoridad de firma confirmadas para SEC_ACAD',
];

function esAuditorSoloLectura(actor: ActorDocuCore): boolean {
  return Boolean(
    actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
  );
}

function crearStorageCertificados(s3Externo?: S3Client): { s3?: S3Client; bucket: string; dirLocal: string } {
  const moduloActual = path.dirname(fileURLToPath(import.meta.url));
  const dirLocal = process.env.MEMORANDO_STORAGE_DIR?.trim()
    ? path.resolve(process.env.MEMORANDO_STORAGE_DIR.trim(), 'certificados-estudios')
    : path.resolve(moduloActual, '../../../storage/certificados-estudios');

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
      // fallback
    }
  }

  return { s3, bucket, dirLocal };
}

export class CertificadoEstudiosService {
  private readonly pdfService = new CertificadoEstudiosPdfService();
  private readonly s3?: S3Client;
  private readonly bucket: string;
  private readonly dirLocal: string;
  private readonly academicProvider: IAcademicRecordProvider;

  constructor(opciones?: OpcionesCertificadoEstudiosService | S3Client) {
    const s3Ext =
      opciones && typeof (opciones as S3Client).send === 'function'
        ? (opciones as S3Client)
        : (opciones as OpcionesCertificadoEstudiosService | undefined)?.s3Client;
    const providerExt =
      opciones && typeof (opciones as S3Client).send !== 'function'
        ? (opciones as OpcionesCertificadoEstudiosService | undefined)?.academicProvider
        : undefined;
    const cfg = crearStorageCertificados(s3Ext);
    this.s3 = cfg.s3;
    this.bucket = cfg.bucket;
    this.dirLocal = cfg.dirLocal;
    this.academicProvider = providerExt ?? new NullAcademicRecordProvider();
  }

  private exigirNotAuditor(actor: ActorDocuCore): void {
    if (esModoEstrictoAutorizacion() && esAuditorSoloLectura(actor)) {
      throw new ForbiddenError({
        code: 'PERFIL_SOLO_LECTURA_AUDITORIA',
        detail: 'El perfil AUDITOR_INSTITUCIONAL es estrictamente de solo lectura.',
      });
    }
  }

  private async guardarPdf(keyRelativa: string, bytes: Buffer): Promise<string> {
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const s3Key = `certificados-estudios/${keyRelativa}`;

    if (this.s3) {
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: s3Key,
          Body: bytes,
          ContentType: 'application/pdf',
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

  private async leerPdf(keyRelativa: string): Promise<Buffer | null> {
    const s3Key = keyRelativa.startsWith('certificados-estudios/')
      ? keyRelativa
      : `certificados-estudios/${keyRelativa}`;

    if (this.s3) {
      try {
        const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: s3Key }));
        if (res.Body) {
          return Buffer.from(await res.Body.transformToByteArray());
        }
      } catch {
        // continuar a almacenamiento local
      }
    }

    const limpia = keyRelativa.replace(/^certificados-estudios\//, '');
    const rutaLocal = path.resolve(this.dirLocal, limpia);
    if (fs.existsSync(rutaLocal)) {
      return fs.readFileSync(rutaLocal);
    }
    return null;
  }

  private async cargarExpedienteYVerificarAcceso(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    expedienteId: string,
  ) {
    if (!UUID_RE.test(expedienteId)) {
      throw new ValidationError({ message: 'ID de expediente inválido.' });
    }

    const expRes = await db.query<any>(
      `SELECT e.expediente_id::text, e.codigo_expediente, e.dni_solicitante, e.solicitante_id::text,
              COALESCE(p.id_documento, e.dni_solicitante) AS documento_numero_persona, p.tipo AS persona_tipo,
              e.estado AS estado_expediente, e.programa_estudios_id::text,
              COALESCE(pn.nombre_completo, 'Solicitante') AS estudiante_nombre,
              pe.codigo AS programa_codigo, pe.nombre_oficial AS programa_nombre,
              pe.nivel_formacion, pe.duracion_periodos,
              COALESCE(etv.codigo_ref, tp.codigo_ref) AS tupa_codigo_ref,
              COALESCE(etv.denominacion_snapshot, tp.denominacion) AS tupa_denominacion,
              ea.estado_nuevo AS estado_rutadoc, ea.area_actual_id::text AS area_actual_id,
              area_act.codigo AS area_actual_codigo,
              sec.area_id::text AS sec_acad_area_id, sec.nombre AS sec_acad_nombre,
              dir_a.area_id::text AS dir_area_id,
              EXISTS (
                SELECT 1 FROM sigd_tra.orden_pago op
                 WHERE op.expediente_id = e.expediente_id
                   AND op.tipo_orden = 'PRINCIPAL'
                   AND op.estado = 'CONFIRMADO'
              ) AS pago_confirmado,
              (
                (ea.area_actual_id = sec.area_id::text AND ea.estado_nuevo NOT IN ('REGISTRADO', 'PENDIENTE_PAGO', 'DERIVADO'))
                OR EXISTS (
                  SELECT 1 FROM sigd_rut.movimiento_tramite mt
                   WHERE mt.expediente_id = e.expediente_id
                     AND (mt.datos->>'area_origen_id' = sec.area_id::text OR (mt.evento IN ('RECEPCIONAR', 'ATENDER') AND mt.datos->>'area_actual_id' = sec.area_id::text))
                )
              ) AS paso_por_sec_acad
         FROM sigd_tra.expediente e
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = e.programa_estudios_id
    LEFT JOIN sigd_doc.expediente_tupa_vinculo etv ON etv.expediente_id = e.expediente_id AND etv.reemplaza_vinculo_id IS NULL
    LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = etv.registro_version_id
    LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
    LEFT JOIN sigd_org.area area_act ON area_act.area_id::text = ea.area_actual_id
    LEFT JOIN sigd_org.area sec ON sec.codigo = 'SEC_ACAD'
    LEFT JOIN sigd_org.area dir_a ON dir_a.codigo = 'DIR'
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );

    if (expRes.rowCount === 0) {
      throw new NotFoundError({ detail: 'Expediente no encontrado.' });
    }
    const row = expRes.rows[0];

    const auditor = esAuditorSoloLectura(actor);
    const unidades = await obtenerUnidadesVigentesActor(db, actor);
    const esSecAcad = Boolean(row.sec_acad_area_id && unidades.has(row.sec_acad_area_id));
    const esDir = Boolean(row.dir_area_id && unidades.has(row.dir_area_id));
    const enCustodiaActor = Boolean(row.area_actual_id && unidades.has(row.area_actual_id));

    if (!auditor && !esSecAcad && !esDir && !enCustodiaActor) {
      throw new ForbiddenError({
        code: 'ACCESO_CERTIFICADO_DENEGADO',
        detail: 'Su unidad orgánica no tiene competencia ni custodia sobre este expediente académico.',
      });
    }

    return { row, auditor, unidades, esSecAcad, esDir, enCustodiaActor };
  }

  private async construirDetalleCertificado(
    db: Pool | PoolClient,
    certRow: any,
  ): Promise<CertificadoEstudiosDetalleDto> {
    const histRes = await db.query<any>(
      `SELECT h.historial_id::text, h.version_documental, h.tipo_evento,
              h.estado_anterior, h.estado_posterior,
              COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
              h.sha256_pdf, h.metadatos, h.creado_en::text
         FROM sigd_doc.certificado_estudios_historial h
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
        WHERE h.certificado_id = $1::uuid
        ORDER BY h.creado_en DESC, h.version_documental DESC`,
      [certRow.certificado_id],
    );

    return {
      certificadoId: certRow.certificado_id,
      expedienteId: certRow.expediente_id,
      cut: certRow.codigo_expediente,
      documentoInternoId: certRow.documento_interno_id,
      tipoDocumentalCodigo: certRow.tipo_codigo ?? 'CERT_ESTUDIOS',
      plantillaCodigo: certRow.plantilla_codigo ?? 'CERTIFICADO_ESTUDIOS_A4_V1',
      plantillaVersion: Number(certRow.plantilla_version ?? 1),
      numeroDocumento: certRow.numero_documento ?? null,
      numeroCorrelativo: certRow.numero_correlativo !== null ? Number(certRow.numero_correlativo) : null,
      estadoDocumental: certRow.estado_documental,
      estadoDocumentoInterno: certRow.doc_estado,
      fuenteDatosAcademicos: certRow.fuente_datos_academicos,
      esDemoSintetica: certRow.es_demo_sintetica === true,
      esSoloLaboratorio: certRow.es_solo_laboratorio === true,
      formatoAprobadoOficial: certRow.formato_aprobado_oficial === true,
      firmaHabilitadaOficial: certRow.firma_habilitada_oficial === true,
      codigoVerificacion: certRow.codigo_verificacion,
      versionDocumental: Number(certRow.version_documental),
      sha256Pdf: certRow.sha256_ultimo_pdf ?? null,
      datosEstudiante: certRow.datos_estudiante ?? {},
      datosAcademicos: certRow.datos_academicos ?? {},
      datosFaltantes: Array.isArray(certRow.datos_faltantes) ? certRow.datos_faltantes : [],
      observacionRevision: certRow.observacion_revision ?? null,
      creadoEn: new Date(certRow.creado_en).toISOString(),
      actualizadoEn: new Date(certRow.actualizado_en).toISOString(),
      historial: histRes.rows.map((h) => ({
        historialId: h.historial_id,
        versionDocumental: Number(h.version_documental),
        tipoEvento: h.tipo_evento,
        estadoAnterior: h.estado_anterior ?? null,
        estadoPosterior: h.estado_posterior,
        actorNombre: h.actor_nombre ?? null,
        sha256Pdf: h.sha256_pdf ?? null,
        metadatos: h.metadatos ?? {},
        creadoEn: h.creado_en,
      })),
    };
  }

  public async obtenerContextoPorExpediente(
    pool: Pool,
    actor: ActorDocuCore,
    expedienteId: string,
  ): Promise<ContextoCertificadoExpedienteDto> {
    const { row, auditor, esSecAcad } = await this.cargarExpedienteYVerificarAcceso(
      pool,
      actor,
      expedienteId,
    );

    const consultaAcad = await consultarAcademicoFailClosed(this.academicProvider, {
      expedienteId,
      solicitantePersonaId: row.solicitante_id,
      documentoTipo: row.persona_tipo ?? 'DNI',
      documentoNumero: row.documento_numero_persona ?? row.dni_solicitante ?? null,
      programaCodigo: row.programa_codigo ?? null,
      programaNombre: row.programa_nombre ?? null,
      actorUsuarioId: actor.idUsuario,
      actorAreaCodigo: row.area_actual_codigo ?? null,
    });

    const aplica = row.tupa_codigo_ref === 'p4-fila-06';
    const pagoValidado = row.pago_confirmado === true;
    const secAcadRecibio =
      row.area_actual_codigo === 'SEC_ACAD' || row.paso_por_sec_acad === true;

    const certRes = await pool.query<any>(
      `SELECT cb.*, e.codigo_expediente,
              di.numero_documento, di.numero_correlativo, di.estado AS doc_estado,
              di.plantilla_codigo, di.plantilla_version, td.codigo AS tipo_codigo
         FROM sigd_doc.certificado_estudios_borrador cb
         JOIN sigd_tra.expediente e ON e.expediente_id = cb.expediente_id
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = cb.documento_interno_id
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
        WHERE cb.expediente_id = $1::uuid AND cb.estado_documental <> 'ANULADO'
        LIMIT 1`,
      [expedienteId],
    );

    const certDto = certRes.rowCount && certRes.rows[0]
      ? await this.construirDetalleCertificado(pool, certRes.rows[0])
      : null;

    const datosFaltantes: string[] = [...DATOS_ACADEMICOS_FALTANTES_BASE];
    if (consultaAcad.status !== 'NO_INTEGRADO' && consultaAcad.status !== 'VERIFICABLE') {
      datosFaltantes.unshift(consultaAcad.mensaje);
    }
    if (!row.programa_estudios_id) {
      datosFaltantes.unshift('Programa de estudios vinculado al expediente');
    }

    let motivoBloqueoPreparacion: string | null = null;
    if (auditor) {
      motivoBloqueoPreparacion = 'Perfil auditor estrictamente de solo lectura.';
    } else if (actor.idPersona && row.solicitante_id && actor.idPersona === row.solicitante_id) {
      motivoBloqueoPreparacion = 'No puede preparar borradores sobre un expediente donde figura como solicitante.';
    } else if (!aplica) {
      motivoBloqueoPreparacion = 'El procedimiento del expediente no corresponde a Certificado de Estudios (p4-fila-06).';
    } else if (!esSecAcad) {
      motivoBloqueoPreparacion = 'Solo Secretaría Académica (SEC_ACAD) está habilitada para preparar el borrador de Certificado de Estudios.';
    } else if (!pagoValidado) {
      motivoBloqueoPreparacion = 'Pago del derecho en Tesorería aún no validado.';
    } else if (!secAcadRecibio) {
      motivoBloqueoPreparacion = 'El expediente aún no ha sido derivado ni recibido en Secretaría Académica (SEC_ACAD).';
    }

    return {
      expedienteId: row.expediente_id,
      cut: row.codigo_expediente,
      tupaCodigoRef: row.tupa_codigo_ref ?? null,
      tupaDenominacion: row.tupa_denominacion ?? null,
      aplicaCertificadoEstudios: aplica,
      pagoValidado,
      estadoRutaDoc: row.estado_rutadoc ?? row.estado_expediente ?? null,
      areaCustodiaCodigo: row.area_actual_codigo ?? null,
      secAcadRecibio,
      esSoloLaboratorio: true,
      requiereResolucionDirectoral: false,
      estadoFuenteAcademica: consultaAcad.status,
      fuenteAcademicaCodigo: consultaAcad.fuenteCodigo,
      fuenteAcademicaMensaje: consultaAcad.mensaje,
      datosDisponibles: {
        estudianteNombre: row.estudiante_nombre,
        estudianteDni: row.dni_solicitante ?? null,
        programaEstudioId: row.programa_estudios_id ?? null,
        programaEstudioCodigo: row.programa_codigo ?? null,
        programaEstudioNombre: row.programa_nombre ?? null,
        nivelFormacion: row.nivel_formacion ?? null,
        duracionSemestres: row.duracion_periodos !== null && row.duracion_periodos !== undefined ? Number(row.duracion_periodos) : 6,
        unidadEmisoraCodigo: 'SEC_ACAD',
        unidadEmisoraNombre: row.sec_acad_nombre ?? 'Secretaría Académica',
      },
      datosFaltantes,
      dependenciasPendientes: [
        'SISTEMA_ACADEMICO_NO_INTEGRADO',
        'FORMATO_CERTIFICADO_OFICIAL_NO_HOMOLOGADO',
        'SIGLA_DOCUMENTAL_SEC_ACAD_PENDIENTE',
        'AUTORIDAD_Y_FIRMA_DIGITAL_NO_CONFIGURADAS',
      ],
      capacidades: {
        puedeConsultar: true,
        puedePrepararBorrador: motivoBloqueoPreparacion === null,
        motivoBloqueoPreparacion,
        puedePrepararFirmaOficial: false,
        puedeEmitirOficial: false,
        motivoBloqueoOficial:
          'Bloqueado institucionalmente: faltan datos académicos verificables, formato oficial homologado y facultad/firma institucional confirmada.',
      },
      certificado: certDto,
    };
  }

  public async prepararBorrador(
    pool: Pool,
    actor: ActorDocuCore,
    expedienteId: string,
    input: PrepararCertificadoEstudiosInput = {},
  ): Promise<ContextoCertificadoExpedienteDto> {
    this.exigirNotAuditor(actor);

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const { row, esSecAcad } = await this.cargarExpedienteYVerificarAcceso(cliente, actor, expedienteId);

      if (row.tupa_codigo_ref !== 'p4-fila-06') {
        throw new AppError({
          status: 422,
          code: 'PROCEDIMIENTO_NO_ES_CERTIFICADO',
          message: 'Solo los expedientes de Certificado de Estudios (p4-fila-06) admiten esta preparación.',
        });
      }
      if (!esSecAcad || !row.sec_acad_area_id) {
        throw new ForbiddenError({
          code: 'UNIDAD_INCOMPETENTE_CERTIFICADO',
          detail: 'Solo Secretaría Académica (SEC_ACAD) puede preparar borradores de Certificado de Estudios.',
        });
      }

      const pol = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: row.sec_acad_area_id,
        tipoDocumentalCodigo: 'CERT_ESTUDIOS',
        accion: 'REDACTAR',
      });
      if (!pol.autorizado) {
        throw new ForbiddenError({
          code: pol.codigo_denegacion ?? 'SIN_POLITICA_CERT_ESTUDIOS',
          detail: pol.motivo_denegacion ?? 'Sin competencia documental en SEC_ACAD para preparar CERT_ESTUDIOS.',
        });
      }

      if (!row.pago_confirmado) {
        throw new ConflictError({
          code: 'PAGO_NO_VALIDADO',
          message: 'No se puede preparar el certificado mientras Tesorería no valide el pago del derecho TUPA.',
        });
      }

      if (actor.idPersona && row.solicitante_id && actor.idPersona === row.solicitante_id) {
        throw new ForbiddenError({
          code: 'AUTOATENCION_PROHIBIDA',
          detail: 'No puede preparar un borrador de certificado para su propio expediente.',
        });
      }

      const secAcadRecibio = row.area_actual_codigo === 'SEC_ACAD' || row.paso_por_sec_acad === true;
      if (!secAcadRecibio) {
        throw new ConflictError({
          code: 'PENDIENTE_RECEPCION_SEC_ACAD',
          message: 'El expediente aún no ha ingresado a Secretaría Académica (SEC_ACAD).',
        });
      }

      const consultaAcad = await consultarAcademicoFailClosed(this.academicProvider, {
        expedienteId,
        solicitantePersonaId: row.solicitante_id,
        documentoTipo: row.persona_tipo ?? 'DNI',
        documentoNumero: row.documento_numero_persona ?? row.dni_solicitante ?? null,
        programaCodigo: row.programa_codigo ?? null,
        programaNombre: row.programa_nombre ?? null,
        actorUsuarioId: actor.idUsuario,
        actorAreaCodigo: row.area_actual_codigo ?? null,
      });

      const fuenteSolicitada: FuenteDatosAcademicos = input.fuenteDatosAcademicos ?? 'NO_INTEGRADO';
      if (fuenteSolicitada === 'DEMO_SINTETICA_LAB' && !esEntornoLaboratorioPlantillas()) {
        throw new ForbiddenError({
          code: 'DEMO_SOLO_EN_LABORATORIO',
          detail: 'Los datos sintéticos DEMO solo están permitidos dentro del laboratorio sigd_lab.',
        });
      }
      if ((fuenteSolicitada as string) === 'SISTEMA_ACADEMICO_VERIFICADO') {
        if (consultaAcad.status === 'NO_INTEGRADO') {
          throw new ConflictError({
            code: 'SISTEMA_ACADEMICO_NO_INTEGRADO',
            message: 'No existe un sistema académico oficial conectado para certificar notas reales.',
          });
        }
        if (consultaAcad.status === 'IDENTIDAD_INCOMPATIBLE') {
          throw new ConflictError({
            code: 'IDENTIDAD_ACADEMICA_INCOMPATIBLE',
            message: consultaAcad.mensaje,
          });
        }
        if (consultaAcad.status === 'ESTUDIANTE_NO_ENCONTRADO') {
          throw new ConflictError({
            code: 'ESTUDIANTE_ACADEMICO_NO_ENCONTRADO',
            message: consultaAcad.mensaje,
          });
        }
        if (consultaAcad.status === 'HISTORIAL_INCOMPLETO') {
          throw new ConflictError({
            code: 'HISTORIAL_ACADEMICO_INCOMPLETO',
            message: consultaAcad.mensaje,
          });
        }
        if (consultaAcad.status === 'DATOS_SIN_EVIDENCIA_SUFICIENTE') {
          throw new ConflictError({
            code: 'DATOS_ACADEMICOS_SIN_EVIDENCIA',
            message: consultaAcad.mensaje,
          });
        }
        if (consultaAcad.status === 'ERROR_CONSULTA' || consultaAcad.status !== 'VERIFICABLE') {
          throw new ConflictError({
            code: 'ERROR_CONSULTA_FUENTE_ACADEMICA',
            message: consultaAcad.mensaje,
          });
        }
        if (
          (input.unidadesDidacticas && input.unidadesDidacticas.length > 0) ||
          input.periodoAcademico ||
          input.semestresCursados ||
          input.codigoEstudiante
        ) {
          throw new ForbiddenError({
            code: 'MODIFICACION_MANUAL_NOTAS_OFICIALES_PROHIBIDA',
            detail: 'No está permitido ingresar o modificar manualmente calificaciones, periodos o códigos cuando se declara fuente oficial.',
          });
        }
      }

      const esDemo = fuenteSolicitada === 'DEMO_SINTETICA_LAB';
      const tipoRes = await cliente.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id::text FROM sigd_doc.tipo_documento WHERE codigo = 'CERT_ESTUDIOS' LIMIT 1`,
      );
      if (!tipoRes.rows[0]) {
        throw new AppError({
          status: 500,
          code: 'TIPO_CERT_ESTUDIOS_AUSENTE',
          message: 'La migración M70 (CERT_ESTUDIOS) no está aplicada en esta base de datos.',
        });
      }
      const tipoDocId = tipoRes.rows[0].tipo_documental_id;

      const existingRes = await cliente.query<any>(
        `SELECT cb.* FROM sigd_doc.certificado_estudios_borrador cb
          WHERE cb.expediente_id = $1::uuid AND cb.estado_documental <> 'ANULADO'
          FOR UPDATE`,
        [expedienteId],
      );

      const datosEstudiante = {
        nombreCompleto: row.estudiante_nombre,
        dni: row.dni_solicitante ?? null,
        codigoEstudiante: esDemo ? (input.codigoEstudiante?.trim() || 'EST-DEMO-LAB-001') : null,
      };
      const unidades = esDemo ? (input.unidadesDidacticas ?? []) : [];
      const datosAcademicos = {
        programaEstudio: row.programa_nombre ?? null,
        codigoPrograma: row.programa_codigo ?? null,
        nivelFormacion: row.nivel_formacion ?? 'PROFESIONAL_TECNICO',
        duracionSemestres: row.duracion_periodos !== null && row.duracion_periodos !== undefined ? Number(row.duracion_periodos) : 6,
        periodoAcademico: esDemo ? (input.periodoAcademico?.trim() || '2026-I [DEMO LAB]') : null,
        semestresCursados: esDemo ? (input.semestresCursados?.trim() || 'I al VI [DEMO LAB]') : null,
        unidadesDidacticas: unidades,
        observaciones: input.observaciones?.trim() || null,
      };

      const faltantes = [...DATOS_ACADEMICOS_FALTANTES_BASE];
      if (!row.programa_estudios_id) {
        faltantes.unshift('Programa de estudios vinculado al expediente');
      }

      let certId: string;
      let docInternoId: string;
      let codigoVerificacion: string;
      let nuevaVersion = 1;
      const estadoDoc: EstadoCertificadoEstudios = esDemo
        ? 'REVISION_ACADEMICA_PENDIENTE'
        : 'PENDIENTE_VALIDACION_INSTITUCIONAL';

      if ((existingRes.rowCount ?? 0) === 0) {
        // Documento interno DocuCore en BORRADOR SIN correlativo ni numeración definitiva
        const docIns = await cliente.query<{ documento_interno_id: string }>(
          `INSERT INTO sigd_doc.documento_interno (
             tipo_documental_id, area_emisora_id, area_destinataria_id, expediente_id,
             asunto, referencia, creado_por, estado, plantilla_codigo, plantilla_version
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid,
             $5, $6, $7::uuid, 'BORRADOR', 'CERTIFICADO_ESTUDIOS_A4_V1', 1
           ) RETURNING documento_interno_id::text`,
          [
            tipoDocId,
            row.sec_acad_area_id,
            row.dir_area_id ?? null,
            expedienteId,
            `Certificado de Estudios Provisional [Lab] — ${row.codigo_expediente}`,
            `Expediente ${row.codigo_expediente} (p4-fila-06)`,
            actor.idUsuario,
          ],
        );
        docInternoId = docIns.rows[0].documento_interno_id;

        // Asociación documental limpia al expediente en DocuCore (VINCULACION_BORRADOR, sin mover custodia FSM)
        const esProduccionCert =
          process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production';
        await cliente.query(
          `INSERT INTO sigd_doc.documento_interno_actuacion_vinculo (
             documento_interno_id, expediente_id, accion_rutadoc, estado_documento_al_vincular,
             observacion, creado_por
           ) VALUES ($1::uuid, $2::uuid, 'VINCULACION_BORRADOR', 'BORRADOR', $3, $4::uuid)`,
          [
            docInternoId,
            expedienteId,
            esProduccionCert
              ? 'Asociación inicial de Certificado de Estudios en Secretaría Académica.'
              : 'Asociación inicial de borrador provisional de Certificado de Estudios (Bloque 5A sigd_lab).',
            actor.idUsuario,
          ],
        );

        const prefijoCert = esProduccionCert ? 'CERT' : 'CERT-LAB';
        codigoVerificacion = `${prefijoCert}-${row.codigo_expediente}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const certIns = await cliente.query<{ certificado_id: string }>(
          `INSERT INTO sigd_doc.certificado_estudios_borrador (
             expediente_id, documento_interno_id, area_emisora_id, creado_por, actualizado_por,
             programa_estudio_id, estado_documental, fuente_datos_academicos, es_demo_sintetica,
             es_solo_laboratorio, formato_aprobado_oficial, firma_habilitada_oficial,
             datos_estudiante, datos_academicos, datos_faltantes, codigo_verificacion,
             version_documental, observacion_revision
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $4::uuid,
             $5::uuid, $6, $7, $8,
             TRUE, FALSE, FALSE,
             $9::jsonb, $10::jsonb, $11::jsonb, $12,
             1, $13
           ) RETURNING certificado_id::text`,
          [
            expedienteId,
            docInternoId,
            row.sec_acad_area_id,
            actor.idUsuario,
            row.programa_estudios_id ?? null,
            estadoDoc,
            fuenteSolicitada,
            esDemo,
            JSON.stringify(datosEstudiante),
            JSON.stringify(datosAcademicos),
            JSON.stringify(faltantes),
            codigoVerificacion,
            input.observaciones?.trim() || null,
          ],
        );
        certId = certIns.rows[0].certificado_id;
      } else {
        const prev = existingRes.rows[0];
        certId = prev.certificado_id;
        docInternoId = prev.documento_interno_id;
        codigoVerificacion = prev.codigo_verificacion;
        nuevaVersion = Number(prev.version_documental) + 1;

        await cliente.query(
          `UPDATE sigd_doc.certificado_estudios_borrador
              SET actualizado_por = $2::uuid,
                  estado_documental = $3,
                  fuente_datos_academicos = $4,
                  es_demo_sintetica = $5,
                  datos_estudiante = $6::jsonb,
                  datos_academicos = $7::jsonb,
                  datos_faltantes = $8::jsonb,
                  version_documental = $9,
                  observacion_revision = $10,
                  actualizado_en = now()
            WHERE certificado_id = $1::uuid`,
          [
            certId,
            actor.idUsuario,
            estadoDoc,
            fuenteSolicitada,
            esDemo,
            JSON.stringify(datosEstudiante),
            JSON.stringify(datosAcademicos),
            JSON.stringify(faltantes),
            nuevaVersion,
            input.observaciones?.trim() || null,
          ],
        );
      }

      // Generar PDF provisional A4 sin firma ni correlativo definitivo y registrar SHA-256
      const keyRel = `${certId}/v${nuevaVersion}-${row.codigo_expediente}.pdf`;
      const pdfPrelim = await this.pdfService.generarPdfA4({
        certificadoId: certId,
        documentoInternoId: docInternoId,
        cutExpediente: row.codigo_expediente,
        numeroDocumento: null,
        codigoVerificacion,
        estadoDocumental: estadoDoc,
        fuenteDatosAcademicos: fuenteSolicitada,
        esDemoSintetica: esDemo,
        areaEmisoraCodigo: 'SEC_ACAD',
        areaEmisoraNombre: row.sec_acad_nombre ?? 'Secretaría Académica',
        fechaDocumento: new Date(),
        versionDocumental: nuevaVersion,
        datosEstudiante,
        datosAcademicos,
        datosFaltantes: faltantes,
      });
      const sha256 = await this.guardarPdf(keyRel, pdfPrelim);

      await cliente.query(
        `UPDATE sigd_doc.certificado_estudios_borrador
            SET sha256_ultimo_pdf = $2, s3_key_ultimo_pdf = $3
          WHERE certificado_id = $1::uuid`,
        [certId, sha256, `certificados-estudios/${keyRel}`],
      );
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [docInternoId],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.certificado_estudios_historial (
           certificado_id, version_documental, tipo_evento, estado_anterior,
           estado_posterior, actor_usuario_id, sha256_pdf, metadatos
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, $8::jsonb)`,
        [
          certId,
          nuevaVersion,
          nuevaVersion === 1 ? 'BORRADOR_PREPARADO' : esDemo ? 'MODO_DEMO_ACTUALIZADO' : 'VERSION_ACTUALIZADA',
          nuevaVersion === 1 ? null : existingRes.rows[0]?.estado_documental ?? null,
          estadoDoc,
          actor.idUsuario,
          sha256,
          JSON.stringify({
            fuenteDatosAcademicos: fuenteSolicitada,
            esDemo,
            estadoFuenteAcademica: consultaAcad.status,
            fuenteAcademicaCodigo: consultaAcad.fuenteCodigo,
          }),
        ],
      );

      await cliente.query('COMMIT');
      return this.obtenerContextoPorExpediente(pool, actor, expedienteId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async obtenerPdfPorDocumentoInterno(
    pool: Pool,
    actor: ActorDocuCore,
    documentoInternoId: string,
  ): Promise<{ buffer: Buffer; nombreArchivo: string; sha256: string }> {
    if (!UUID_RE.test(documentoInternoId)) {
      throw new ValidationError({ message: 'ID de documento interno inválido.' });
    }
    const res = await pool.query<{ certificado_id: string }>(
      `SELECT certificado_id::text
         FROM sigd_doc.certificado_estudios_borrador
        WHERE documento_interno_id = $1::uuid AND estado_documental <> 'ANULADO'
        ORDER BY actualizado_en DESC
        LIMIT 1`,
      [documentoInternoId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Certificado de estudios no encontrado para este documento.' });
    }
    return this.obtenerPdf(pool, actor, res.rows[0].certificado_id);
  }

  public async obtenerPdf(
    pool: Pool,
    actor: ActorDocuCore,
    certificadoId: string,
  ): Promise<{ buffer: Buffer; nombreArchivo: string; sha256: string }> {
    if (!UUID_RE.test(certificadoId)) {
      throw new ValidationError({ message: 'ID de certificado inválido.' });
    }

    const res = await pool.query<any>(
      `SELECT cb.*, e.codigo_expediente
         FROM sigd_doc.certificado_estudios_borrador cb
         JOIN sigd_tra.expediente e ON e.expediente_id = cb.expediente_id
        WHERE cb.certificado_id = $1::uuid`,
      [certificadoId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Certificado de estudios en preparación no encontrado.' });
    }
    const certRow = res.rows[0];
    await this.cargarExpedienteYVerificarAcceso(pool, actor, certRow.expediente_id);

    if (certRow.s3_key_ultimo_pdf) {
      const buf = await this.leerPdf(certRow.s3_key_ultimo_pdf);
      if (buf && certRow.sha256_ultimo_pdf) {
        const calc = crypto.createHash('sha256').update(buf).digest('hex');
        if (calc !== certRow.sha256_ultimo_pdf) {
          throw new ConflictError({
            code: 'INTEGRIDAD_PDF_COMPROMETIDA',
            message: 'El hash SHA-256 del PDF almacenado no coincide con el registro de integridad.',
          });
        }
        return {
          buffer: buf,
          nombreArchivo: `CERTIFICADO-PROVISIONAL-${certRow.codigo_expediente}-v${certRow.version_documental}.pdf`,
          sha256: calc,
        };
      }
    }

    const reg = await this.pdfService.generarPdfA4({
      certificadoId: certRow.certificado_id,
      documentoInternoId: certRow.documento_interno_id,
      cutExpediente: certRow.codigo_expediente,
      numeroDocumento: null,
      codigoVerificacion: certRow.codigo_verificacion,
      estadoDocumental: certRow.estado_documental,
      fuenteDatosAcademicos: certRow.fuente_datos_academicos,
      esDemoSintetica: certRow.es_demo_sintetica === true,
      areaEmisoraCodigo: 'SEC_ACAD',
      areaEmisoraNombre: 'Secretaría Académica',
      fechaDocumento: certRow.actualizado_en,
      versionDocumental: Number(certRow.version_documental),
      datosEstudiante: certRow.datos_estudiante ?? { nombreCompleto: 'Estudiante', dni: null, codigoEstudiante: null },
      datosAcademicos: certRow.datos_academicos ?? {},
      datosFaltantes: Array.isArray(certRow.datos_faltantes) ? certRow.datos_faltantes : [],
      sha256Referencia: certRow.sha256_ultimo_pdf ?? null,
    });
    const sha256 = crypto.createHash('sha256').update(reg).digest('hex');
    return {
      buffer: reg,
      nombreArchivo: `CERTIFICADO-PROVISIONAL-${certRow.codigo_expediente}-v${certRow.version_documental}.pdf`,
      sha256,
    };
  }

  /**
   * Bloquea terminantemente cualquier emisión, firma digital o entrega oficial
   * mientras falten requisitos institucionales (datos académicos reales, formato oficial
   * homologado o facultad/autoridad de firma confirmada).
   */
  public async intentarEmisionOFirmaOficial(
    pool: Pool,
    actor: ActorDocuCore,
    certificadoId: string,
    modo: 'PREPARAR_FIRMA' | 'EMITIR_OFICIAL' | 'ENTREGAR_OFICIAL',
  ): Promise<never> {
    this.exigirNotAuditor(actor);

    if (!UUID_RE.test(certificadoId)) {
      throw new ValidationError({ message: 'ID de certificado inválido.' });
    }

    const res = await pool.query<any>(
      `SELECT cb.* FROM sigd_doc.certificado_estudios_borrador cb WHERE cb.certificado_id = $1::uuid`,
      [certificadoId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Certificado de estudios no encontrado.' });
    }
    const cert = res.rows[0];
    const { row } = await this.cargarExpedienteYVerificarAcceso(pool, actor, cert.expediente_id);

    if (!esEntornoLaboratorioPlantillas()) {
      throw new ForbiddenError({
        code: 'EMISION_OFICIAL_BLOQUEADA_FUERA_LAB',
        detail: 'La preparación de certificados provisionales está restringida exclusivamente al entorno sigd_lab.',
      });
    }

    const consultaAcad = await consultarAcademicoFailClosed(this.academicProvider, {
      expedienteId: cert.expediente_id,
      solicitantePersonaId: row.solicitante_id,
      documentoTipo: row.persona_tipo ?? 'DNI',
      documentoNumero: row.documento_numero_persona ?? row.dni_solicitante ?? null,
      programaCodigo: row.programa_codigo ?? null,
      programaNombre: row.programa_nombre ?? null,
      actorUsuarioId: actor.idUsuario,
      actorAreaCodigo: row.area_actual_codigo ?? null,
    });

    let code = 'EMISION_OFICIAL_BLOQUEADA';
    let message = 'Emisión oficial bloqueada: faltan requisitos institucionales obligatorios.';

    if (
      cert.fuente_datos_academicos !== 'SISTEMA_ACADEMICO_VERIFICADO' ||
      cert.es_demo_sintetica === true ||
      consultaAcad.status !== 'VERIFICABLE'
    ) {
      code = 'DATOS_ACADEMICOS_OFICIALES_FALTANTES';
      message =
        'Bloqueo institucional: no es posible emitir o firmar oficialmente un certificado sin datos académicos verificados (no se aceptan datos DEMO ni vacíos para emisión oficial).';
    } else if (!cert.formato_aprobado_oficial) {
      code = 'FORMATO_CERTIFICADO_NO_HOMOLOGADO';
      message =
        'Bloqueo institucional: el formato CERTIFICADO_ESTUDIOS_A4_V1 carece de homologación oficial.';
    } else if (!cert.firma_habilitada_oficial) {
      code = 'FIRMA_INSTITUCIONAL_NO_CONFIGURADA';
      message =
        'Bloqueo institucional: la competencia de firma oficial para Certificados de Estudios aún no está configurada.';
    }

    await pool.query(
      `INSERT INTO sigd_doc.certificado_estudios_historial (
         certificado_id, version_documental, tipo_evento, estado_anterior,
         estado_posterior, actor_usuario_id, metadatos
       ) VALUES ($1::uuid, $2, $3, $4, $4, $5::uuid, $6::jsonb)`,
      [
        cert.certificado_id,
        cert.version_documental,
        `${modo}_BLOQUEADO`,
        cert.estado_documental,
        actor.idUsuario,
        JSON.stringify({ code, modo }),
      ],
    );

    throw new ConflictError({ code, message });
  }

  public async consultarTrazabilidadPorCodigo(
    pool: Pool,
    actor: ActorDocuCore,
    codigoVerificacion: string,
  ): Promise<CertificadoEstudiosDetalleDto> {
    const limpio = String(codigoVerificacion ?? '').trim();
    if (!limpio) {
      throw new ValidationError({ message: 'Código de verificación requerido.' });
    }
    const res = await pool.query<any>(
      `SELECT cb.*, e.codigo_expediente,
              di.numero_documento, di.numero_correlativo, di.estado AS doc_estado,
              di.plantilla_codigo, di.plantilla_version, td.codigo AS tipo_codigo
         FROM sigd_doc.certificado_estudios_borrador cb
         JOIN sigd_tra.expediente e ON e.expediente_id = cb.expediente_id
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = cb.documento_interno_id
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
        WHERE cb.codigo_verificacion = $1
        LIMIT 1`,
      [limpio],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'No existe trazabilidad registrada para ese código de verificación.' });
    }
    await this.cargarExpedienteYVerificarAcceso(pool, actor, res.rows[0].expediente_id);
    return this.construirDetalleCertificado(pool, res.rows[0]);
  }
}
