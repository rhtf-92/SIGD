import type { Pool, PoolClient } from 'pg';
import type { ActorDocuCore } from './docucore.auth.js';
import type { MemorandoStorageService } from './memorandoStorage.service.js';
import { PadesVerifierService, type ResultadoVerificacionPades } from './padesVerifier.service.js';
import {
  VerificadorRevocacionPorDefecto,
  type VerificadorRevocacionCertificado,
} from './memorandosEmision.service.js';
import { evaluarPoliticaDocumentalUnidad } from './politicasDocumentales.service.js';
import {
  generarCodigoTrazabilidadResolucion,
  ResolucionesInstitucionalesService,
} from './resolucionesInstitucionales.service.js';
import type {
  ClasificacionEvidenciaFirmaRes,
  EstadoResolucionInstitucional,
  EvidenciaFirmaResolucionDto,
  MotivoEvidenciaFirmaResDto,
} from './resolucionesInstitucionales.types.js';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';

export interface OpcionesVerificadorEvidenciaFirmaRes {
  storage?: MemorandoStorageService;
  padesVerifier?: Pick<PadesVerifierService, 'verificarPdfFirmado'>;
  verificadorRevocacion?: VerificadorRevocacionCertificado;
  resolucionesService?: ResolucionesInstitucionalesService;
  ahora?: () => Date;
  entorno?: string;
}

interface FilaDocResEvidencia {
  documento_interno_id: string;
  tipo_codigo: string;
  area_emisora_id: string;
  expediente_id: string | null;
  estado: string;
  cvd: string | null;
  sha256_preliminar: string | null;
  sha256_firmado: string | null;
  version_documental: number;
  estado_resolucion: EstadoResolucionInstitucional;
  tipo_resolucion: string;
  codigo_trazabilidad: string;
  unidad_revision_area_id: string | null;
  autoridad_confirmada_oficial: boolean;
  actualizado_en: string;
  unidad_resolutiva_id: string | null;
}

interface FilaFirmaDocInterno {
  firma_documento_interno_id: string;
  documento_interno_id: string;
  cvd: string | null;
  persona_id: string | null;
  cuenta_usuario_id: string | null;
  firmante_nombre: string | null;
  firmante_dni: string | null;
  certificado_emisor: string | null;
  certificado_serial: string | null;
  certificado_thumbprint: string | null;
  certificado_valido_desde: string | null;
  certificado_valido_hasta: string | null;
  certificado_publico_pem: string | null;
  algoritmo_firma: string | null;
  proveedor_firma: string | null;
  nivel_confianza: string | null;
  naturaleza_firma: string | null;
  estado_verificacion: string | null;
  estado_revocacion: string | null;
  sha256_preparado: string | null;
  sha256_firmado: string | null;
  sha256_byte_range: string | null;
  fecha_sello_firma: string | null;
}

interface EvaluacionCompetenciaFirmante {
  id_usuario_evaluado: string | null;
  dni_esperado: string | null;
  area_resolutiva_id: string | null;
  area_resolutiva_codigo: string | null;
  es_auditor_o_admin_excluido: boolean;
  tiene_cargo_directivo_o_titular_valido: boolean;
  facultad_despacho_vigente: boolean;
  politica_res_firmar_autorizada: boolean;
  competente_estructura: boolean;
  detalle: string;
}

const CODIGOS_PKI_NO_DISPONIBLE = new Set([
  'CADENA_NO_VERIFICABLE',
  'IDENTIDAD_CERTIFICADO_NO_CONFIGURADA',
]);

const CODIGOS_EVIDENCIA_LABORATORIO = new Set([
  'CERTIFICADO_TEST_NO_PERMITIDO_EN_PRODUCCION',
]);

const CODIGOS_RECHAZO_CRIPTO = new Set([
  'PDF_SUSTITUIDO_O_ALTERADO',
  'PADES_BYTERANGE_AUSENTE',
  'PADES_BYTERANGE_INVALIDO',
  'CMS_PKCS7_INVALIDO',
  'CERTIFICADO_AUSENTE_EN_FIRMA',
  'SIGNER_INFO_INVALIDO',
  'ALGORITMO_FIRMA_DEBIL_PROHIBIDO',
  'ALGORITMO_FIRMA_NO_PERMITIDO',
  'DIGEST_PKCS7_NO_COINCIDE',
  'FIRMA_MATEMATICA_INVALIDA',
  'CERTIFICADO_EXPIRADO_O_NO_VIGENTE',
  'FIRMANTE_IDENTIDAD_NO_COINCIDE',
  'CERTIFICADO_AUTOFIRMADO_NO_CONFIABLE',
  'CERTIFICADO_NO_CONFIABLE',
  'DNI_AUSENTE_EN_CERTIFICADO',
]);

function contieneMarcaLaboratorio(texto: string | null | undefined): boolean {
  if (!texto) return false;
  const upper = texto.toUpperCase();
  return (
    upper.includes('TEST_ONLY') ||
    upper.includes('SIGD TEST ROOT CA') ||
    upper.includes('SIGD LAB') ||
    upper.includes('LABORATORIO') ||
    upper.includes('SIMULAD') ||
    /\bTEST\b/.test(upper) ||
    /\bLAB\b/.test(upper)
  );
}

function esErrorNoEncontradoStorage(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code ?? '').toUpperCase();
  const name = String((err as { name?: unknown }).name ?? '').toUpperCase();
  return (
    code.includes('NO_ENCONTRADO') ||
    code === 'ENOENT' ||
    name === 'NOSUCHKEY' ||
    name === 'NOTFOUND'
  );
}

function parseIsoMs(valor: string | null | undefined): number | null {
  if (!valor) return null;
  const ms = Date.parse(valor);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Verificador reutilizable y de solo lectura de evidencia de firma digital
 * para Resoluciones Institucionales (`RES`) en DocuCore ↔ RutaDoc (Bloque 5B-3 Fase 2B-2A).
 *
 * Nunca muta tablas de firmas, WORM/S3, correlativos ni expedientes RutaDoc.
 * En Fase 2B-2A jamás habilita firma oficial ni autoriza resolver expedientes.
 */
export class VerificadorEvidenciaFirmaResService {
  private readonly storage?: MemorandoStorageService;
  private readonly padesVerifier: Pick<PadesVerifierService, 'verificarPdfFirmado'>;
  private readonly verificadorRevocacion: VerificadorRevocacionCertificado;
  private readonly resolucionesService: ResolucionesInstitucionalesService;
  private readonly ahora: () => Date;
  private readonly entorno: string;

  constructor(opciones: OpcionesVerificadorEvidenciaFirmaRes = {}) {
    this.ahora = opciones.ahora ?? (() => new Date());
    this.storage = opciones.storage;
    this.padesVerifier = opciones.padesVerifier ?? new PadesVerifierService();
    this.verificadorRevocacion =
      opciones.verificadorRevocacion ?? new VerificadorRevocacionPorDefecto();
    this.resolucionesService =
      opciones.resolucionesService ?? new ResolucionesInstitucionalesService(this.ahora);
    // Por defecto exige trust store PKI oficial ('production') para evitar que la Root CA DEV
    // valide accidentalmente un certificado como firma oficial en laboratorio.
    this.entorno = opciones.entorno ?? 'production';
  }

  public async evaluarEvidenciaFirmaResolucion(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
  ): Promise<EvidenciaFirmaResolucionDto> {
    this.resolucionesService.exigirActorInstitucionalNoAuditor(actor);
    if (!(await this.resolucionesService.verificarTablasM73(db))) {
      throw new NotFoundError({
        detail: 'Tablas M73 de Resoluciones Institucionales no disponibles.',
      });
    }

    const resDoc = await db.query<FilaDocResEvidencia>(
      `SELECT di.documento_interno_id::text,
              td.codigo AS tipo_codigo,
              di.area_emisora_id::text,
              di.expediente_id::text,
              di.estado,
              di.cvd,
              di.sha256_preliminar,
              di.sha256_firmado,
              d.version_documental,
              d.estado_resolucion,
              d.tipo_resolucion,
              d.codigo_trazabilidad,
              d.unidad_revision_area_id::text,
              d.autoridad_confirmada_oficial,
              d.actualizado_en::text,
              COALESCE(tp.unidad_resolutiva_id, etv.unidad_resolutiva_id)::text AS unidad_resolutiva_id
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_doc.resolucion_institucional_detalle d
           ON d.documento_interno_id = di.documento_interno_id
    LEFT JOIN sigd_tra.expediente e ON e.expediente_id = di.expediente_id
    LEFT JOIN sigd_doc.expediente_tupa_vinculo etv
           ON etv.expediente_id = e.expediente_id AND etv.reemplaza_vinculo_id IS NULL
    LEFT JOIN sigd_doc.tupa_procedimiento tp
           ON tp.registro_version_id = etv.registro_version_id AND tp.activo = true
        WHERE di.documento_interno_id = $1::uuid
        ORDER BY etv.vinculado_en DESC NULLS LAST
        LIMIT 1`,
      [documentoId],
    );

    if (resDoc.rowCount === 0) {
      throw new NotFoundError({ detail: 'Resolución Institucional no encontrada.' });
    }
    const doc = resDoc.rows[0];
    if (doc.tipo_codigo !== 'RES') {
      throw new AppError({
        status: 422,
        code: 'DOCUMENTO_NO_ES_RESOLUCION',
        message: 'Solo se puede verificar evidencia de firma sobre documentos tipo RES.',
      });
    }

    await this.resolucionesService.verificarAccesoLecturaRes(
      db,
      actor,
      documentoId,
      doc.area_emisora_id,
    );

    const [resFirmas, resHistEdicion, resVinculos, resFirmasHistExp] = await Promise.all([
      db.query<FilaFirmaDocInterno>(
        `SELECT firma_documento_interno_id::text,
                documento_interno_id::text,
                cvd,
                persona_id::text,
                cuenta_usuario_id::text,
                firmante_nombre,
                firmante_dni,
                certificado_emisor,
                certificado_serial,
                certificado_thumbprint,
                certificado_valido_desde::text,
                certificado_valido_hasta::text,
                certificado_publico_pem,
                algoritmo_firma,
                proveedor_firma,
                nivel_confianza,
                naturaleza_firma,
                estado_verificacion,
                estado_revocacion,
                sha256_preparado,
                sha256_firmado,
                sha256_byte_range,
                fecha_sello_firma::text
           FROM sigd_doc.firma_documento_interno
          WHERE documento_interno_id = $1::uuid
          ORDER BY fecha_sello_firma DESC NULLS LAST, creado_en DESC
          LIMIT 1`,
        [documentoId],
      ),
      db.query<{
        max_version: number | null;
        ultima_edicion_en: string | null;
      }>(
        `SELECT MAX(version_documental) AS max_version,
                MAX(creado_en) FILTER (
                  WHERE tipo_evento IN ('CREACION', 'CREACION_BORRADOR', 'EDICION_BORRADOR', 'SUBSANACION')
                )::text AS ultima_edicion_en
           FROM sigd_doc.resolucion_institucional_historial
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      ),
      db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
           FROM sigd_doc.documento_interno_actuacion_vinculo
          WHERE documento_interno_id = $1::uuid
            AND ($2::text IS NULL OR sha256_documento = $2::text)`,
        [documentoId, doc.sha256_preliminar],
      ),
      doc.expediente_id
        ? db.query<{ total: string }>(
            `SELECT COUNT(*)::text AS total
               FROM sigd_doc.firma_digital_documento f
               JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = f.documento_id
              WHERE a.expediente_id = $1::uuid OR a.expediente_tra_id = $1::uuid`,
            [doc.expediente_id],
          )
        : Promise.resolve({ rows: [{ total: '0' }] }),
    ]);

    const firmaRow = resFirmas.rows[0] ?? null;
    const histRow = resHistEdicion.rows[0] ?? { max_version: null, ultima_edicion_en: null };
    const vinculosVigentes = Number(resVinculos.rows[0]?.count ?? 0);
    const firmasHistoricasExp = Number(resFirmasHistExp.rows[0]?.total ?? 0);
    const codigoTrazabilidad =
      doc.codigo_trazabilidad || generarCodigoTrazabilidadResolucion(doc.documento_interno_id);

    const areaResolId = await this.resolverAreaResolutivaId(db, doc.unidad_resolutiva_id);
    const competencia = await this.evaluarCompetenciaFirmante(
      db,
      actor,
      doc,
      areaResolId,
      firmaRow,
    );

    const motivos: MotivoEvidenciaFirmaResDto[] = [];
    const agregarMotivo = (
      codigo: string,
      severidad: MotivoEvidenciaFirmaResDto['severidad'],
      detalle: string,
    ) => {
      motivos.push({ codigo, severidad, detalle });
    };

    const contextoDocumental = {
      estado_documento: doc.estado,
      estado_resolucion: doc.estado_resolucion,
      version_documental: doc.version_documental,
      sha256_preliminar: doc.sha256_preliminar,
      sha256_firmado_doc: doc.sha256_firmado,
      cvd_doc: doc.cvd,
      ultima_edicion_borrador_en: histRow.ultima_edicion_en,
      vinculos_actuacion_vigentes: vinculosVigentes,
      firmas_historicas_expediente: firmasHistoricasExp,
    };

    // Caso 1: Sin registro alguno en sigd_doc.firma_documento_interno
    if (!firmaRow) {
      agregarMotivo(
        'SIN_EVIDENCIA_FIRMA_DIGITAL',
        'BLOQUEANTE',
        doc.sha256_preliminar
          ? `El borrador RES v${doc.version_documental} cuenta con PDF provisional preparado (SHA-256 ${doc.sha256_preliminar.slice(0, 12)}...), pero no registra ninguna firma digital oficial.`
          : 'El borrador RES no registra evidencia de firma digital en sigd_doc.firma_documento_interno.',
      );
      if (firmasHistoricasExp > 0) {
        agregarMotivo(
          'FIRMAS_HISTORICAS_EXPEDIENTE_NO_REUTILIZABLES',
          'ADVERTENCIA',
          `El expediente registra ${firmasHistoricasExp} firma(s) histórica(s) en documentos heredados; dichas firmas no son transferibles ni válidas para este nuevo borrador RES.`,
        );
      }

      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'SIN_EVIDENCIA',
        etiquetaEstado: 'Sin evidencia de firma digital',
        resumenDiagnostico:
          'Solo existe borrador documental sin firma digital. Un PDF provisional no equivale a firma electrónica válida ni habilita emisión oficial.',
        motivos,
        firmaRow: null,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: false,
          coincide_documento_interno: false,
          coincide_cvd: false,
          coincide_sha256_documento: false,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: Boolean(doc.sha256_preliminar),
          pades_cms_integro: null,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    // Hay fila en firma_documento_interno: evaluar correspondencia, anti-reuso, versión y laboratorio.
    const coincideDocumento =
      firmaRow.documento_interno_id.toLowerCase() === doc.documento_interno_id.toLowerCase();
    const coincideCvd =
      Boolean(firmaRow.cvd) &&
      (!doc.cvd || doc.cvd.trim().toUpperCase() === firmaRow.cvd!.trim().toUpperCase());
    const coincideShaFirmado =
      Boolean(firmaRow.sha256_firmado) &&
      (!doc.sha256_firmado ||
        doc.sha256_firmado.trim().toLowerCase() === firmaRow.sha256_firmado!.trim().toLowerCase());
    const coincideShaPreparado =
      !doc.sha256_preliminar ||
      !firmaRow.sha256_preparado ||
      doc.sha256_preliminar.trim().toLowerCase() === firmaRow.sha256_preparado.trim().toLowerCase();
    const coincideHashDocumento = coincideShaFirmado && coincideShaPreparado;

    const fechaFirmaMs = parseIsoMs(firmaRow.fecha_sello_firma);
    const fechaEdicionMs = parseIsoMs(histRow.ultima_edicion_en);
    const editadoDespuesDeFirma =
      fechaFirmaMs !== null && fechaEdicionMs !== null && fechaEdicionMs > fechaFirmaMs;
    const versionDesactualizada =
      doc.estado === 'ANULADO' ||
      doc.estado_resolucion === 'ANULADO' ||
      editadoDespuesDeFirma ||
      !coincideShaPreparado ||
      (histRow.max_version !== null && histRow.max_version > doc.version_documental);

    const reusoDetectado = await this.detectarReusoFirma(db, documentoId, firmaRow);
    const sinReuso = !reusoDetectado.reutilizada;

    const esLab =
      firmaRow.nivel_confianza !== 'OFICIAL_RENIEC' ||
      firmaRow.naturaleza_firma !== 'CRIPTOGRAFICA_REAL' ||
      contieneMarcaLaboratorio(firmaRow.certificado_emisor) ||
      contieneMarcaLaboratorio(firmaRow.proveedor_firma);

    let rechazoInmediato = false;
    if (!coincideDocumento) {
      rechazoInmediato = true;
      agregarMotivo(
        'FIRMA_OTRO_DOCUMENTO',
        'BLOQUEANTE',
        'El registro de firma pertenece a un documento_interno_id distinto.',
      );
    }
    if (!sinReuso) {
      rechazoInmediato = true;
      agregarMotivo(
        'REUSO_FIRMA_OTRO_ORIGEN',
        'BLOQUEANTE',
        reusoDetectado.motivo ??
          'La evidencia de firma (CVD o SHA-256) ya figura asociada a otro documento o resolución histórica.',
      );
    }
    if (!coincideCvd) {
      rechazoInmediato = true;
      agregarMotivo(
        'CVD_NO_COINCIDE',
        'BLOQUEANTE',
        'El CVD registrado en la evidencia no coincide con el CVD del documento RES.',
      );
    }
    if (!coincideHashDocumento) {
      rechazoInmediato = true;
      agregarMotivo(
        'SHA256_DOCUMENTO_NO_COINCIDE',
        'BLOQUEANTE',
        'El hash SHA-256 del documento o PDF preparado no coincide con la evidencia de firma registrada.',
      );
    }
    if (versionDesactualizada) {
      rechazoInmediato = true;
      agregarMotivo(
        'FIRMA_CORRESPONDE_A_VERSION_ANTERIOR',
        'BLOQUEANTE',
        'El borrador fue editado o anulado después del sello de firma o su versión vigente difiere de la firmada.',
      );
    }
    if (competencia.es_auditor_o_admin_excluido) {
      rechazoInmediato = true;
      agregarMotivo(
        'FIRMANTE_SIN_COMPETENCIA_AUDITOR_O_ADMIN',
        'BLOQUEANTE',
        competencia.detalle,
      );
    }

    if (rechazoInmediato) {
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada',
        resumenDiagnostico:
          'La evidencia de firma asociada al borrador presenta inconsistencias de documento, versión, hash, reuso o falta de competencia del firmante.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: coincideDocumento,
          coincide_cvd: coincideCvd,
          coincide_sha256_documento: coincideHashDocumento,
          version_vigente_sin_edicion_posterior: !versionDesactualizada,
          sin_reuso_firma_otra_fuente: sinReuso,
          es_evidencia_laboratorio: esLab,
          archivos_pdf_disponibles: Boolean(firmaRow.sha256_firmado),
          pades_cms_integro: null,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    // Caso 2: Evidencia generada en laboratorio / no oficial
    if (esLab) {
      agregarMotivo(
        'EVIDENCIA_MODO_LABORATORIO',
        'BLOQUEANTE',
        `La firma registrada tiene nivel de confianza '${firmaRow.nivel_confianza ?? 'DESCONOCIDO'}' / naturaleza '${firmaRow.naturaleza_firma ?? 'DESCONOCIDA'}' (emisor '${firmaRow.certificado_emisor ?? 'N/A'}'), válida solo para pruebas y rechazada para uso oficial.`,
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_LABORATORIO',
        etiquetaEstado: 'Evidencia de laboratorio (no oficial)',
        resumenDiagnostico:
          'Se detectó evidencia sintética o de laboratorio. No acredita firma digital oficial ni autoriza emisión o resolución del expediente.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: true,
          archivos_pdf_disponibles: false,
          pades_cms_integro: null,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    // Rechazo si BD ya marca firma no verificada o revocada
    if (firmaRow.estado_verificacion !== 'VERIFICADO') {
      agregarMotivo(
        'ESTADO_VERIFICACION_BD_NO_VERIFICADO',
        'BLOQUEANTE',
        `El registro de firma indica estado_verificacion='${firmaRow.estado_verificacion ?? 'NULL'}' (se requiere VERIFICADO).`,
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada',
        resumenDiagnostico:
          'El estado de verificación registrado en base de datos no acredita una firma válida.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: false,
          pades_cms_integro: false,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    if (firmaRow.estado_revocacion === 'REVOCADO') {
      agregarMotivo(
        'CERTIFICADO_REVOCADO_EN_REGISTRO',
        'BLOQUEANTE',
        'El certificado del firmante figura como REVOCADO.',
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada (certificado revocado)',
        resumenDiagnostico:
          'La firma registrada utiliza un certificado marcado como revocado.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: false,
          pades_cms_integro: null,
          certificado_x509_vigente: false,
          cadena_pki_confiable: null,
          estado_revocacion: 'REVOCADO',
          fuente_revocacion: 'REGISTRO_BD',
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    if (!competencia.competente_estructura) {
      agregarMotivo(
        'FIRMANTE_SIN_COMPETENCIA_RESOLUTIVA',
        'BLOQUEANTE',
        competencia.detalle,
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada (firmante sin competencia)',
        resumenDiagnostico:
          'El firmante declarado no cuenta con asignación directiva o facultad resolutiva válida sobre la unidad competente.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: false,
          pades_cms_integro: null,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: false,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    // Recuperar PDF firmado y PDF firmable original
    if (!this.storage || !firmaRow.sha256_firmado || !firmaRow.cvd) {
      agregarMotivo(
        'EVIDENCIA_BINARIA_O_STORAGE_INCOMPLETA',
        'BLOQUEANTE',
        'Falta almacenamiento configurado, hash SHA-256 firmado o CVD para verificar el contenedor PAdES.',
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_INCOMPLETA',
        etiquetaEstado: 'Evidencia incompleta',
        resumenDiagnostico:
          'No es posible completar la validación criptográfica porque faltan artefactos PDF o metadatos obligatorios.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: false,
          pades_cms_integro: null,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    let pdfFirmado: Buffer;
    let pdfFirmableOriginal: Buffer;
    try {
      pdfFirmado = await this.storage.obtenerPdfFirmado(documentoId, firmaRow.sha256_firmado);
    } catch (err) {
      return this.manejarErrorLecturaPdf(
        err,
        'PDF_FIRMADO',
        doc,
        codigoTrazabilidad,
        firmaRow,
        competencia,
        contextoDocumental,
        motivos,
      );
    }

    try {
      pdfFirmableOriginal = await this.obtenerPdfOriginalPreparado(documentoId, firmaRow.sha256_preparado);
    } catch (err) {
      return this.manejarErrorLecturaPdf(
        err,
        'PDF_PREPARADO',
        doc,
        codigoTrazabilidad,
        firmaRow,
        competencia,
        contextoDocumental,
        motivos,
      );
    }

    // Validación PAdES + X.509
    let padesRes: ResultadoVerificacionPades;
    try {
      padesRes = this.padesVerifier.verificarPdfFirmado({
        pdfFirmado,
        pdfPreparadoOriginal: pdfFirmableOriginal,
        dniFirmanteEsperado: firmaRow.firmante_dni ?? competencia.dni_esperado ?? '',
        entorno: this.entorno,
      });
    } catch (err) {
      return this.manejarErrorPades(
        err,
        doc,
        codigoTrazabilidad,
        firmaRow,
        competencia,
        contextoDocumental,
        motivos,
      );
    }

    const nowMs = this.ahora().getTime();
    const validFromMs = parseIsoMs(padesRes.certificadoValidoDesde);
    const validToMs = parseIsoMs(padesRes.certificadoValidoHasta);
    const certificadoVigente =
      validFromMs !== null && validToMs !== null
        ? nowMs >= validFromMs && nowMs <= validToMs
        : true;

    if (padesRes.esFirmaLaboratorio || contieneMarcaLaboratorio(padesRes.certificadoEmisor)) {
      agregarMotivo(
        'CERTIFICADO_LABORATORIO_EN_PDF',
        'BLOQUEANTE',
        `El certificado embebido en el PDF (${padesRes.certificadoEmisor}) pertenece a un entorno de prueba/laboratorio y no es válido para emisión oficial.`,
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_LABORATORIO',
        etiquetaEstado: 'Evidencia de laboratorio (no oficial)',
        resumenDiagnostico:
          'El PDF contiene un certificado X.509 de pruebas/laboratorio y no puede validarse como firma oficial.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: true,
          archivos_pdf_disponibles: true,
          pades_cms_integro: true,
          certificado_x509_vigente: certificadoVigente,
          cadena_pki_confiable: false,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    if (
      firmaRow.sha256_byte_range &&
      padesRes.sha256ByteRange.toLowerCase() !== firmaRow.sha256_byte_range.toLowerCase()
    ) {
      agregarMotivo(
        'BYTERANGE_NO_COINCIDE',
        'BLOQUEANTE',
        'El digest ByteRange calculado sobre el PDF firmado no coincide con el registrado en PostgreSQL.',
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada',
        resumenDiagnostico:
          'El rango ByteRange del contenedor PAdES no coincide con la evidencia registrada.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: true,
          pades_cms_integro: false,
          certificado_x509_vigente: certificadoVigente,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    // Validación real de revocación (OCSP/CRL) fail-closed
    const revocacion = await this.verificadorRevocacion.verificar({
      certificadoPem: padesRes.certificadoPem || firmaRow.certificado_publico_pem || '',
      certificadoSerial: padesRes.certificadoSerial || firmaRow.certificado_serial || '',
      certificadoEmisor: padesRes.certificadoEmisor || firmaRow.certificado_emisor || '',
      certificadoThumbprint:
        padesRes.certificadoThumbprint || firmaRow.certificado_thumbprint || '',
    });

    if (revocacion.estado === 'REVOCADO') {
      agregarMotivo(
        'CERTIFICADO_REVOCADO_OCSP_CRL',
        'BLOQUEANTE',
        `El servicio de revocación (${revocacion.fuente}) reportó el certificado como REVOCADO.`,
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada (certificado revocado)',
        resumenDiagnostico:
          'El certificado digital fue revocado según verificación OCSP/CRL y la firma es inválida.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: true,
          pades_cms_integro: true,
          certificado_x509_vigente: certificadoVigente,
          cadena_pki_confiable: true,
          estado_revocacion: 'REVOCADO',
          fuente_revocacion: revocacion.fuente,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    if (revocacion.estado === 'REVOCACION_NO_VERIFICABLE') {
      agregarMotivo(
        'REVOCACION_OCSP_CRL_NO_VERIFICABLE',
        'BLOQUEANTE',
        `Integridad PAdES verificada, pero la revocación del certificado no es verificable en línea (${revocacion.fuente}): fail-closed hasta contar con OCSP/CRL oficial.`,
      );
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'VERIFICACION_NO_DISPONIBLE',
        etiquetaEstado: 'Verificación PKI/OCSP no disponible',
        resumenDiagnostico:
          'La firma PAdES está íntegra, pero no existe proveedor OCSP/CRL operativo para comprobar no-revocación en este entorno; no puede validarse para uso oficial.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: true,
          pades_cms_integro: true,
          certificado_x509_vigente: certificadoVigente,
          cadena_pki_confiable: true,
          estado_revocacion: 'REVOCACION_NO_VERIFICABLE',
          fuente_revocacion: revocacion.fuente,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    // Evidencia criptográfica PAdES + X.509 + cadena PKI + OCSP/CRL totalmente verificada
    agregarMotivo(
      'EVIDENCIA_CRIPTOGRAFICA_AUTENTICA',
      'INFO',
      `Contenedor PAdES/CMS SHA-256 íntegro, cadena X.509 confiable y revocación ${revocacion.estado} (${revocacion.fuente}).`,
    );

    const gatesInstitucionalesPendientes =
      !competencia.politica_res_firmar_autorizada || !doc.autoridad_confirmada_oficial;
    if (gatesInstitucionalesPendientes) {
      agregarMotivo(
        'HABILITACION_INSTITUCIONAL_Y_FASE2B2B_PENDIENTES',
        'ADVERTENCIA',
        'La firma es criptográficamente válida, pero la autorización oficial de emisión y la resolución automática de expedientes siguen bloqueadas por configuración institucional y Fase 2B-2B.',
      );
    }

    return this.construirRespuesta({
      doc,
      codigoTrazabilidad,
      clasificacion: 'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA',
      etiquetaEstado: gatesInstitucionalesPendientes
        ? 'Evidencia criptográfica verificada (autoridad/emisión pendiente)'
        : 'Evidencia criptográfica verificada',
      resumenDiagnostico: gatesInstitucionalesPendientes
        ? 'Evidencia criptográfica PAdES/X.509 verificada con OCSP/CRL válido. Siguen bloqueadas la emisión oficial y la resolución del expediente mientras falten habilitaciones institucionales y Fase 2B-2B.'
        : 'Evidencia criptográfica PAdES/X.509 verificada con OCSP/CRL válido. La emisión oficial y resolución en RutaDoc continúan deshabilitadas en Fase 2B-2A.',
      motivos,
      firmaRow,
      competencia,
      contextoDocumental,
      verificaciones: {
        existe_registro_firma: true,
        coincide_documento_interno: true,
        coincide_cvd: true,
        coincide_sha256_documento: true,
        version_vigente_sin_edicion_posterior: true,
        sin_reuso_firma_otra_fuente: true,
        es_evidencia_laboratorio: false,
        archivos_pdf_disponibles: true,
        pades_cms_integro: true,
        certificado_x509_vigente: certificadoVigente,
        cadena_pki_confiable: true,
        estado_revocacion: revocacion.estado,
        fuente_revocacion: revocacion.fuente,
        competencia_institucional_firmante: competencia.competente_estructura,
        politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
      },
    });
  }

  private async obtenerPdfOriginalPreparado(
    documentoId: string,
    sha256Preparado: string | null,
  ): Promise<Buffer> {
    if (!this.storage) {
      throw new AppError({
        status: 500,
        code: 'PDF_FIRMABLE_NO_ENCONTRADO',
        message: 'Almacenamiento no configurado.',
      });
    }
    try {
      return await this.storage.obtenerPdfFirmableCvd(
        documentoId,
        sha256Preparado ?? undefined,
      );
    } catch (err) {
      if (esErrorNoEncontradoStorage(err) && sha256Preparado) {
        return await this.storage.obtenerPdfPreparado(documentoId, sha256Preparado);
      }
      throw err;
    }
  }

  private manejarErrorLecturaPdf(
    err: unknown,
    origen: 'PDF_FIRMADO' | 'PDF_PREPARADO',
    doc: FilaDocResEvidencia,
    codigoTrazabilidad: string,
    firmaRow: FilaFirmaDocInterno,
    competencia: EvaluacionCompetenciaFirmante,
    contextoDocumental: EvidenciaFirmaResolucionDto['contexto_documental'],
    motivos: MotivoEvidenciaFirmaResDto[],
  ): EvidenciaFirmaResolucionDto {
    const appCode = err instanceof AppError ? err.code : '';
    const detail = err instanceof Error ? err.message : String(err);

    if (appCode === 'INTEGRIDAD_PDF_COMPROMETIDA') {
      motivos.push({
        codigo: `${origen}_CORRUPTO_O_HASH_DISTINTO`,
        severidad: 'BLOQUEANTE',
        detalle: detail,
      });
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_RECHAZADA',
        etiquetaEstado: 'Evidencia rechazada (integridad PDF comprometida)',
        resumenDiagnostico:
          'El archivo PDF recuperado del almacenamiento no coincide con el hash SHA-256 registrado o su estructura PDF está comprometida.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: false,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: true,
          pades_cms_integro: false,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    if (appCode === 'ERROR_LECTURA_ALMACENAMIENTO_S3') {
      motivos.push({
        codigo: 'ALMACENAMIENTO_NO_DISPONIBLE',
        severidad: 'BLOQUEANTE',
        detalle: detail,
      });
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'VERIFICACION_NO_DISPONIBLE',
        etiquetaEstado: 'Verificación temporalmente no disponible',
        resumenDiagnostico:
          'No se pudo acceder al almacenamiento documental para leer la evidencia binaria.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: false,
          pades_cms_integro: null,
          certificado_x509_vigente: null,
          cadena_pki_confiable: null,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    motivos.push({
      codigo: `${origen}_FALTANTE`,
      severidad: 'BLOQUEANTE',
      detalle: `Archivo ${origen} no disponible para validación criptográfica (${detail}).`,
    });
    return this.construirRespuesta({
      doc,
      codigoTrazabilidad,
      clasificacion: 'EVIDENCIA_INCOMPLETA',
      etiquetaEstado: 'Evidencia incompleta',
      resumenDiagnostico:
        'Existe registro de firma en base de datos, pero falta el PDF firmado o el PDF preparado original para validar la firma PAdES.',
      motivos,
      firmaRow,
      competencia,
      contextoDocumental,
      verificaciones: {
        existe_registro_firma: true,
        coincide_documento_interno: true,
        coincide_cvd: true,
        coincide_sha256_documento: true,
        version_vigente_sin_edicion_posterior: true,
        sin_reuso_firma_otra_fuente: true,
        es_evidencia_laboratorio: false,
        archivos_pdf_disponibles: false,
        pades_cms_integro: null,
        certificado_x509_vigente: null,
        cadena_pki_confiable: null,
        estado_revocacion: 'NO_EVALUADA',
        fuente_revocacion: null,
        competencia_institucional_firmante: competencia.competente_estructura,
        politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
      },
    });
  }

  private manejarErrorPades(
    err: unknown,
    doc: FilaDocResEvidencia,
    codigoTrazabilidad: string,
    firmaRow: FilaFirmaDocInterno,
    competencia: EvaluacionCompetenciaFirmante,
    contextoDocumental: EvidenciaFirmaResolucionDto['contexto_documental'],
    motivos: MotivoEvidenciaFirmaResDto[],
  ): EvidenciaFirmaResolucionDto {
    const code = err instanceof AppError ? err.code : 'ERROR_VERIFICACION_PADES';
    const message = err instanceof Error ? err.message : String(err);

    if (CODIGOS_EVIDENCIA_LABORATORIO.has(code)) {
      motivos.push({
        codigo: code,
        severidad: 'BLOQUEANTE',
        detalle: message,
      });
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'EVIDENCIA_LABORATORIO',
        etiquetaEstado: 'Evidencia de laboratorio (no oficial)',
        resumenDiagnostico:
          'El certificado X.509 del PDF pertenece a un emisor de pruebas/laboratorio y no es válido para uso oficial.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: true,
          archivos_pdf_disponibles: true,
          pades_cms_integro: true,
          certificado_x509_vigente: true,
          cadena_pki_confiable: false,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    if (CODIGOS_PKI_NO_DISPONIBLE.has(code)) {
      motivos.push({
        codigo: code,
        severidad: 'BLOQUEANTE',
        detalle: message,
      });
      return this.construirRespuesta({
        doc,
        codigoTrazabilidad,
        clasificacion: 'VERIFICACION_NO_DISPONIBLE',
        etiquetaEstado: 'Verificación PKI no disponible',
        resumenDiagnostico:
          'La infraestructura PKI oficial (CA raíz RENIEC / extractor de identidad) no está disponible para validar esta cadena; no se acepta como firma oficial.',
        motivos,
        firmaRow,
        competencia,
        contextoDocumental,
        verificaciones: {
          existe_registro_firma: true,
          coincide_documento_interno: true,
          coincide_cvd: true,
          coincide_sha256_documento: true,
          version_vigente_sin_edicion_posterior: true,
          sin_reuso_firma_otra_fuente: true,
          es_evidencia_laboratorio: false,
          archivos_pdf_disponibles: true,
          pades_cms_integro: true,
          certificado_x509_vigente: true,
          cadena_pki_confiable: false,
          estado_revocacion: 'NO_EVALUADA',
          fuente_revocacion: null,
          competencia_institucional_firmante: competencia.competente_estructura,
          politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
        },
      });
    }

    motivos.push({
      codigo: CODIGOS_RECHAZO_CRIPTO.has(code) ? code : 'FIRMA_PADES_RECHAZADA',
      severidad: 'BLOQUEANTE',
      detalle: message,
    });
    return this.construirRespuesta({
      doc,
      codigoTrazabilidad,
      clasificacion: 'EVIDENCIA_RECHAZADA',
      etiquetaEstado: 'Evidencia rechazada',
      resumenDiagnostico:
        'La validación criptográfica PAdES/X.509 falló (firma alterada, digest inconsistente, certificado expirado o no confiable).',
      motivos,
      firmaRow,
      competencia,
      contextoDocumental,
      verificaciones: {
        existe_registro_firma: true,
        coincide_documento_interno: true,
        coincide_cvd: true,
        coincide_sha256_documento: true,
        version_vigente_sin_edicion_posterior: true,
        sin_reuso_firma_otra_fuente: true,
        es_evidencia_laboratorio: false,
        archivos_pdf_disponibles: true,
        pades_cms_integro: false,
        certificado_x509_vigente: code === 'CERTIFICADO_EXPIRADO_O_NO_VIGENTE' ? false : null,
        cadena_pki_confiable:
          code === 'CERTIFICADO_AUTOFIRMADO_NO_CONFIABLE' || code === 'CERTIFICADO_NO_CONFIABLE'
            ? false
            : null,
        estado_revocacion: 'NO_EVALUADA',
        fuente_revocacion: null,
        competencia_institucional_firmante: competencia.competente_estructura,
        politica_firma_res_habilitada: competencia.politica_res_firmar_autorizada,
      },
    });
  }

  private async detectarReusoFirma(
    db: Pool | PoolClient,
    documentoId: string,
    firmaRow: FilaFirmaDocInterno,
  ): Promise<{ reutilizada: boolean; motivo: string | null }> {
    const cvd = firmaRow.cvd?.trim() ?? null;
    const sha256Firmado = firmaRow.sha256_firmado?.trim() ?? null;
    if (!cvd && !sha256Firmado) {
      return { reutilizada: false, motivo: null };
    }

    const [resOtrosInternos, resLegacy] = await Promise.all([
      db.query<{ documento_interno_id: string }>(
        `SELECT documento_interno_id::text
           FROM sigd_doc.firma_documento_interno
          WHERE documento_interno_id <> $1::uuid
            AND (
              ($2::text IS NOT NULL AND UPPER(cvd) = UPPER($2::text))
              OR ($3::text IS NOT NULL AND LOWER(sha256_firmado) = LOWER($3::text))
            )
          LIMIT 1`,
        [documentoId, cvd, sha256Firmado],
      ),
      db.query<{ documento_id: string }>(
        `SELECT documento_id::text
           FROM sigd_doc.firma_digital_documento
          WHERE ($1::text IS NOT NULL AND UPPER(cvd) = UPPER($1::text))
             OR ($2::text IS NOT NULL AND LOWER(sha256_firmado) = LOWER($2::text))
          LIMIT 1`,
        [cvd, sha256Firmado],
      ),
    ]);

    if (resOtrosInternos.rowCount && resOtrosInternos.rowCount > 0) {
      return {
        reutilizada: true,
        motivo: `La evidencia de firma ya fue usada en otro documento interno (${resOtrosInternos.rows[0].documento_interno_id}).`,
      };
    }

    if (resLegacy.rowCount && resLegacy.rowCount > 0) {
      return {
        reutilizada: true,
        motivo: `La evidencia coincide con una firma histórica de firma_digital_documento (${resLegacy.rows[0].documento_id}); prohibido reutilizar firmas heredadas.`,
      };
    }

    return { reutilizada: false, motivo: null };
  }

  private async resolverAreaResolutivaId(
    db: Pool | PoolClient,
    unidadResolutivaId: string | null,
  ): Promise<string | null> {
    if (unidadResolutivaId) return unidadResolutivaId;
    const resDir = await db.query<{ area_id: string }>(
      `SELECT area_id::text
         FROM sigd_org.area
        WHERE codigo = 'DIR'
        LIMIT 1`,
    );
    return resDir.rows[0]?.area_id ?? null;
  }

  private async evaluarCompetenciaFirmante(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    doc: FilaDocResEvidencia,
    areaResolId: string | null,
    firmaRow: FilaFirmaDocInterno | null,
  ): Promise<EvaluacionCompetenciaFirmante> {
    // 1. Verificar si política documental habilita FIRMAR RES (en Fase 2A/2B-2A siempre bloqueada por política y regla estricta)
    let politicaHabilitada = false;
    let areaResolCodigo: string | null = 'DIR';

    if (areaResolId) {
      const [resArea, resPol, resEval] = await Promise.all([
        db.query<{ codigo: string }>(`SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid`, [
          areaResolId,
        ]),
        db.query<{ accion: string; roles_permitidos: string[] }>(
          `SELECT p.accion, p.roles_permitidos
             FROM sigd_doc.politica_documental_unidad p
             JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = p.tipo_documental_id
            WHERE td.codigo = 'RES'
              AND p.area_id = $1::uuid
              AND p.vigente = true
              AND p.accion IN ('FIRMAR', 'EMITIR')`,
          [areaResolId],
        ),
        evaluarPoliticaDocumentalUnidad(db, actor, {
          areaEmisoraId: areaResolId,
          tipoDocumentalCodigo: 'RES',
          accion: 'FIRMAR',
        }),
      ]);

      areaResolCodigo = resArea.rows[0]?.codigo ?? 'DIR';
      const tieneRolExplicito = resPol.rows.some(
        (r) => Array.isArray(r.roles_permitidos) && r.roles_permitidos.length > 0,
      );
      politicaHabilitada = resEval.autorizado && tieneRolExplicito;
    }

    // 2. Identificar usuario a evaluar (el de la firma si existe, o el candidato director vigente de DIR)
    let idUsuarioEvaluado = firmaRow?.cuenta_usuario_id ?? null;
    let dniEsperado = firmaRow?.firmante_dni ?? null;

    if (!idUsuarioEvaluado && firmaRow?.firmante_dni) {
      const resUsrDni = await db.query<{ id_usuario: string }>(
        `SELECT cu.id_usuario::text
           FROM sigd_auth.cuenta_usuario cu
           JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE pn.numero_documento = $1
          LIMIT 1`,
        [firmaRow.firmante_dni],
      );
      idUsuarioEvaluado = resUsrDni.rows[0]?.id_usuario ?? null;
    }

    if (!idUsuarioEvaluado || !areaResolId) {
      return {
        id_usuario_evaluado: idUsuarioEvaluado,
        dni_esperado: dniEsperado,
        area_resolutiva_id: areaResolId,
        area_resolutiva_codigo: areaResolCodigo,
        es_auditor_o_admin_excluido: false,
        tiene_cargo_directivo_o_titular_valido: false,
        facultad_despacho_vigente: false,
        politica_res_firmar_autorizada: politicaHabilitada,
        competente_estructura: false,
        detalle: firmaRow
          ? 'No existe cuenta_usuario_id ni asignación institucional vinculada al firmante en la unidad resolutiva.'
          : `Sin firma digital registrada; la política FIRMAR para RES en ${areaResolCodigo ?? 'DIR'} permanece cerrada por defecto.`,
      };
    }

    const [resRoles, resAsignaciones, resFacultad, resPersona] = await Promise.all([
      db.query<{ rol_codigo: string; area_id: string | null }>(
        `SELECT rs.codigo AS rol_codigo, ur.area_id::text
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
          WHERE ur.id_usuario = $1::uuid
            AND ur.vigente_desde <= clock_timestamp()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())`,
        [idUsuarioEvaluado],
      ),
      db.query<{ area_id: string; cargo_codigo: string | null; cargo_nombre: string | null }>(
        `SELECT ap.area_id::text, c.codigo AS cargo_codigo, c.nombre AS cargo_nombre
           FROM sigd_org.asignacion_personal ap
      LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
          WHERE ap.id_usuario = $1::uuid
            AND ap.estado = 'ACTIVO'
            AND ap.vigente_desde <= clock_timestamp()
            AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())`,
        [idUsuarioEvaluado],
      ),
      db.query<{ facultad_id: string }>(
        `SELECT fd.facultad_id::text
           FROM sigd_org.facultad_despacho fd
          WHERE fd.usuario_id = $1::uuid
            AND fd.vigente = true
            AND (fd.tipo_resolucion IS NULL OR UPPER(fd.tipo_resolucion) = UPPER($2::text))
          LIMIT 1`,
        [idUsuarioEvaluado, doc.tipo_resolucion],
      ),
      db.query<{ numero_documento: string | null }>(
        `SELECT pn.numero_documento
           FROM sigd_auth.cuenta_usuario cu
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
          WHERE cu.id_usuario = $1::uuid
          LIMIT 1`,
        [idUsuarioEvaluado],
      ),
    ]);

    if (!dniEsperado) {
      dniEsperado = resPersona.rows[0]?.numero_documento ?? null;
    }

    const tieneRolDirectorEnArea = resRoles.rows.some(
      (r) => r.rol_codigo.toUpperCase() === 'DIRECTOR' && (!r.area_id || r.area_id === areaResolId),
    );
    const asignacionesArea = resAsignaciones.rows.filter((a) => a.area_id === areaResolId);
    const esAuditorOAdmin =
      resRoles.rows.some((r) =>
        ['AUDITOR_INSTITUCIONAL', 'ADMINISTRADOR'].includes(r.rol_codigo.toUpperCase()),
      ) ||
      asignacionesArea.some((a) => {
        const c = `${a.cargo_codigo ?? ''} ${a.cargo_nombre ?? ''}`.toUpperCase();
        return c.includes('AUDITOR') || c.includes('ADMINISTRADOR');
      });

    const facultadVigente = (resFacultad.rowCount ?? 0) > 0;
    const excluidosSinDirector = esAuditorOAdmin && !tieneRolDirectorEnArea;
    const tieneCargoDirectivoValido =
      !excluidosSinDirector && (tieneRolDirectorEnArea || facultadVigente);

    const detalle = excluidosSinDirector
      ? `El usuario evaluado tiene perfil/cargo AUDITOR o ADMINISTRADOR y no posee rol DIRECTOR vigente en ${areaResolCodigo}; la pertenencia a Dirección no otorga permiso de firma.`
      : tieneCargoDirectivoValido
        ? `Autoridad directiva identificada en ${areaResolCodigo}; política oficial FIRMAR de RES aún ${politicaHabilitada ? 'habilitada' : 'bloqueada hasta Fase 2B-2B'}.`
        : `El usuario no posee rol DIRECTOR en ${areaResolCodigo} ni facultad_despacho vigente; pertenecer a la unidad no autoriza firmar resoluciones.`;

    return {
      id_usuario_evaluado: idUsuarioEvaluado,
      dni_esperado: dniEsperado,
      area_resolutiva_id: areaResolId,
      area_resolutiva_codigo: areaResolCodigo,
      es_auditor_o_admin_excluido: excluidosSinDirector,
      tiene_cargo_directivo_o_titular_valido: tieneCargoDirectivoValido,
      facultad_despacho_vigente: facultadVigente,
      politica_res_firmar_autorizada: politicaHabilitada,
      competente_estructura: tieneCargoDirectivoValido,
      detalle,
    };
  }

  private construirRespuesta(params: {
    doc: FilaDocResEvidencia;
    codigoTrazabilidad: string;
    clasificacion: ClasificacionEvidenciaFirmaRes;
    etiquetaEstado: string;
    resumenDiagnostico: string;
    motivos: MotivoEvidenciaFirmaResDto[];
    firmaRow: FilaFirmaDocInterno | null;
    competencia: EvaluacionCompetenciaFirmante;
    contextoDocumental: EvidenciaFirmaResolucionDto['contexto_documental'];
    verificaciones: EvidenciaFirmaResolucionDto['verificaciones'];
  }): EvidenciaFirmaResolucionDto {
    const firmaCriptograficaValida = params.clasificacion === 'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA';
    const aptaParaUsoOficial =
      firmaCriptograficaValida &&
      params.verificaciones.competencia_institucional_firmante &&
      params.verificaciones.politica_firma_res_habilitada &&
      params.doc.autoridad_confirmada_oficial === true;

    return {
      evaluado_en: this.ahora().toISOString(),
      entorno: this.entorno,
      documento_interno_id: params.doc.documento_interno_id,
      codigo_trazabilidad: params.codigoTrazabilidad,
      expediente_id: params.doc.expediente_id,
      clasificacion: params.clasificacion,
      firma_criptografica_valida: firmaCriptograficaValida,
      apta_para_uso_oficial: aptaParaUsoOficial,
      // Regla estricta Bloque 5B-3 Fase 2B-2A: prohibido habilitar firma oficial o resolución automática
      habilitada_firma_oficial: false,
      autoriza_resolver_expediente: false,
      etiqueta_estado: params.etiquetaEstado,
      resumen_diagnostico: params.resumenDiagnostico,
      motivos_clasificacion: params.motivos,
      verificaciones: params.verificaciones,
      firma_evaluada: params.firmaRow
        ? {
            firma_documento_interno_id: params.firmaRow.firma_documento_interno_id,
            cvd: params.firmaRow.cvd,
            sha256_preparado: params.firmaRow.sha256_preparado,
            sha256_firmado: params.firmaRow.sha256_firmado,
            sha256_byte_range: params.firmaRow.sha256_byte_range,
            firmante_nombre: params.firmaRow.firmante_nombre,
            firmante_dni: params.firmaRow.firmante_dni,
            nivel_confianza: params.firmaRow.nivel_confianza,
            naturaleza_firma: params.firmaRow.naturaleza_firma,
            estado_verificacion_bd: params.firmaRow.estado_verificacion,
            estado_revocacion_bd: params.firmaRow.estado_revocacion,
            algoritmo_firma: params.firmaRow.algoritmo_firma,
            proveedor_firma: params.firmaRow.proveedor_firma,
            certificado_emisor: params.firmaRow.certificado_emisor,
            certificado_serial: params.firmaRow.certificado_serial,
            certificado_valido_desde: params.firmaRow.certificado_valido_desde,
            certificado_valido_hasta: params.firmaRow.certificado_valido_hasta,
            fecha_sello_firma: params.firmaRow.fecha_sello_firma,
          }
        : null,
      competencia_firmante: {
        id_usuario_evaluado: params.competencia.id_usuario_evaluado,
        dni_esperado: params.competencia.dni_esperado,
        area_resolutiva_id: params.competencia.area_resolutiva_id,
        area_resolutiva_codigo: params.competencia.area_resolutiva_codigo,
        es_auditor_o_admin_excluido: params.competencia.es_auditor_o_admin_excluido,
        facultad_despacho_vigente: params.competencia.facultad_despacho_vigente,
        politica_res_firmar_autorizada: params.competencia.politica_res_firmar_autorizada,
        detalle: params.competencia.detalle,
      },
      contexto_documental: params.contextoDocumental,
    };
  }
}
