import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { S3Client } from '@aws-sdk/client-s3';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import type { ActorDocuCore } from './docucore.auth.js';
import {
  evaluarCompetenciaDocumental,
  obtenerUnidadesVigentesActor,
} from './memorandos.auth.js';
import {
  evaluarPoliticaDocumentalUnidad,
  formatearNumeroPorConfiguracion,
  obtenerConfiguracionTipoPorCodigoOId,
  resolverPlantillaDocumentalPermitida,
  verificarTablasM61,
} from './politicasDocumentales.service.js';
import type { VerificadorRevocacionCertificado } from './memorandosEmision.service.js';
import type { PadesVerifierService } from './padesVerifier.service.js';
import {
  type ActualizarMemorandoBorradorDto,
  type CapacidadesMemorandoActor,
  type CrearMemorandoBorradorDto,
  type DatosPlantillaNspDto,
  type MemorandoContenidoBorrador,
  type MemorandoContenidoCongelado,
  type MemorandoInstitucionalDto,
  PLANTILLA_MEMORANDO_DEFAULT,
  PLANTILLA_MEMORANDO_NSP_V1,
  type PrepararParaFirmaDto,
  tieneDatosNspCompletosOParciales,
  UUID_MEM_TIPO_DOCUMENTO,
} from './memorandos.types.js';
import {
  MemorandoStorageService,
  type OpcionesMemorandoStorage,
} from './memorandoStorage.service.js';
import { MemorandoPdfService } from './memorandoPdf.service.js';
import { CertificadoEstudiosService } from './certificadoEstudios.service.js';
import { OficiosInstitucionalesService } from './oficiosInstitucionales.service.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  datosOficioSchema,
  type DatosOficioDto,
} from './oficiosInstitucionales.types.js';
import { ConstanciasInstitucionalesService } from './constanciasInstitucionales.service.js';
import {
  datosConstanciaSchema,
  type DatosConstanciaDto,
} from './constanciasInstitucionales.types.js';
import {
  extraerTextoResumenResolucion,
  ResolucionesInstitucionalesService,
} from './resolucionesInstitucionales.service.js';
import {
  extraerTextoResumenInforme,
  InformesTecnicosService,
} from './informesTecnicos.service.js';
import type { DatosInformeTecnicoDto } from './informesTecnicos.types.js';
import { VerificadorEvidenciaFirmaResService } from './verificadorEvidenciaFirmaRes.service.js';
import {
  datosResolucionInstitucionalSchema,
  type DatosResolucionInstitucionalDto,
} from './resolucionesInstitucionales.types.js';
import type { DniePreparationStore } from './dniePreparation.store.js';
import {
  admiteTablasTipoDocumental,
  contieneTablasEnContenido,
  extraerTextoPlanoDeContenidoEstructurado,
  type ContenidoEstructuradoDoc,
} from './documentoContenido.schema.js';

export interface OpcionesMemorandosService {
  s3Client?: S3Client;
  storage?: MemorandoStorageService;
  opcionesStorage?: OpcionesMemorandoStorage;
  prepStore?: DniePreparationStore;
  portalPublico?: string;
  padesVerifier?: PadesVerifierService;
  verificadorRevocacion?: VerificadorRevocacionCertificado;
  ahora?: () => Date;
}

export function esOpcionesMemorandosService(valor: unknown): valor is OpcionesMemorandosService {
  if (!valor || typeof valor !== 'object') return false;
  if ('send' in valor && typeof (valor as { send?: unknown }).send === 'function') {
    return false;
  }
  return (
    's3Client' in valor ||
    'storage' in valor ||
    'opcionesStorage' in valor ||
    'prepStore' in valor ||
    'portalPublico' in valor ||
    'padesVerifier' in valor ||
    'verificadorRevocacion' in valor ||
    'ahora' in valor
  );
}

export class MemorandosService {
  private readonly storage: MemorandoStorageService;
  private readonly pdfService: MemorandoPdfService;
  private readonly oficiosService: OficiosInstitucionalesService;
  private readonly constanciasService: ConstanciasInstitucionalesService;
  private readonly resolucionesService: ResolucionesInstitucionalesService;
  private readonly informesService: InformesTecnicosService;
  private readonly verificadorEvidenciaFirmaRes: VerificadorEvidenciaFirmaResService;
  private readonly ahora: () => Date;

  constructor(s3ClientOrOptions?: S3Client | OpcionesMemorandosService) {
    let padesVerifier: PadesVerifierService | undefined;
    let verificadorRevocacion: VerificadorRevocacionCertificado | undefined;
    if (esOpcionesMemorandosService(s3ClientOrOptions)) {
      this.storage =
        s3ClientOrOptions.storage ??
        new MemorandoStorageService(
          s3ClientOrOptions.s3Client,
          s3ClientOrOptions.opcionesStorage,
        );
      this.ahora = s3ClientOrOptions.ahora ?? (() => new Date());
      padesVerifier = s3ClientOrOptions.padesVerifier;
      verificadorRevocacion = s3ClientOrOptions.verificadorRevocacion;
    } else {
      this.storage = new MemorandoStorageService(s3ClientOrOptions as S3Client | undefined);
      this.ahora = () => new Date();
    }
    this.pdfService = new MemorandoPdfService();
    this.oficiosService = new OficiosInstitucionalesService(this.storage, this.ahora);
    this.constanciasService = new ConstanciasInstitucionalesService(this.storage, this.ahora);
    this.resolucionesService = new ResolucionesInstitucionalesService(this.ahora);
    this.informesService = new InformesTecnicosService(this.ahora);
    this.verificadorEvidenciaFirmaRes = new VerificadorEvidenciaFirmaResService({
      storage: this.storage,
      padesVerifier,
      verificadorRevocacion,
      resolucionesService: this.resolucionesService,
      ahora: this.ahora,
    });
  }

  public obtenerOficiosService(): OficiosInstitucionalesService {
    return this.oficiosService;
  }

  public obtenerConstanciasService(): ConstanciasInstitucionalesService {
    return this.constanciasService;
  }

  public obtenerResolucionesService(): ResolucionesInstitucionalesService {
    return this.resolucionesService;
  }

  public obtenerInformesService(): InformesTecnicosService {
    return this.informesService;
  }

  public async obtenerPrevalidacionFirmaResolucion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
  ) {
    return await this.resolucionesService.evaluarPrevalidacionFirmaResolucion(
      pool,
      actor,
      documentoId,
      this.storage,
    );
  }

  public async obtenerEvidenciaFirmaResolucion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
  ) {
    return await this.verificadorEvidenciaFirmaRes.evaluarEvidenciaFirmaResolucion(
      pool,
      actor,
      documentoId,
    );
  }

  public obtenerStorage(): MemorandoStorageService {
    return this.storage;
  }

  private async verificarColumnasPlantillaM64(db: Pool | PoolClient): Promise<boolean> {
    try {
      const res = await db.query<{ existe: boolean }>(
        `SELECT EXISTS (
           SELECT 1
             FROM information_schema.columns
            WHERE table_schema = 'sigd_doc'
              AND table_name = 'documento_interno'
              AND column_name = 'plantilla_codigo'
         ) AS existe`,
      );
      return Boolean(res.rows[0]?.existe);
    } catch {
      return false;
    }
  }

  private formatearNumeroMemorando(
    correlativo: number,
    anioFiscal: number,
    siglaEmisor: string,
  ): string {
    return `MEMORANDO N.º ${String(correlativo).padStart(6, '0')}-${anioFiscal}-IESTP-SUIZA/${siglaEmisor}`;
  }

  private calcularHuellaPrepararFirma(
    documentoId: string,
    dto: PrepararParaFirmaDto,
  ): string {
    return crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          operacion: 'PREPARAR_FIRMA',
          documento_interno_id: documentoId,
          confirmar_numeracion: dto.confirmar_numeracion,
          sha256_esperado: dto.sha256_esperado ?? null,
        }),
        'utf8',
      )
      .digest('hex');
  }

  /**
   * Evalúa las capacidades reales del actor sobre una unidad o memorando específico.
   */
  public async obtenerCapacidadesActor(
    pool: Pool,
    actor: ActorDocuCore,
    params: { areaId?: string; documentoId?: string },
  ): Promise<CapacidadesMemorandoActor> {
    let areaIdObjetivo = params.areaId ?? null;

    if (!areaIdObjetivo && params.documentoId) {
      const resDoc = await pool.query<{ area_emisora_id: string }>(
        `SELECT area_emisora_id::text FROM sigd_doc.documento_interno WHERE documento_interno_id = $1::uuid`,
        [params.documentoId],
      );
      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Memorando institucional no encontrado.' });
      }
      areaIdObjetivo = resDoc.rows[0].area_emisora_id;
    }

    if (!areaIdObjetivo) {
      const primeraArea = Array.from(actor.areasActivas)[0] ?? null;
      areaIdObjetivo = primeraArea;
    }

    if (!areaIdObjetivo) {
      return {
        area_id: null,
        area_codigo: null,
        area_nombre: null,
        tipo_documental_codigo: 'MEM',
        puede_redactar: false,
        puede_revisar: false,
        puede_preparar_firma: false,
        puede_emitir_oficial: false,
        motivo_no_preparar_firma: 'El usuario no posee ninguna unidad orgánica activa asociada.',
        sigla_documental: null,
        sigla_aprobada_oficial: false,
        motivo_bloqueo_sigla: 'Sin unidad orgánica asociada.',
        bloqueado_por_gobernanza: true,
        firma_dnie_habilitada: false,
        emision_oficial_habilitada: false,
      };
    }

    const resArea = await pool.query<{
      area_id: string;
      codigo: string;
      nombre: string;
      vigente: boolean;
      sigla_documental: string | null;
      aprobado_oficial: boolean | null;
      observaciones: string | null;
    }>(
      `SELECT a.area_id::text, a.codigo, a.nombre, a.vigente,
              s.sigla_documental, s.aprobado_oficial, s.observaciones
         FROM sigd_org.area a
    LEFT JOIN sigd_doc.sigla_documental_area s ON s.area_id = a.area_id
        WHERE a.area_id = $1::uuid`,
      [areaIdObjetivo],
    );

    if (resArea.rowCount === 0) {
      throw new NotFoundError({ detail: 'Área institucional no encontrada.' });
    }
    const infoArea = resArea.rows[0];

    const [compRedactar, compRevisar, compPreparar] = await Promise.all([
      evaluarCompetenciaDocumental(pool, actor, { areaEmisoraId: areaIdObjetivo, accion: 'REDACTAR' }),
      evaluarCompetenciaDocumental(pool, actor, { areaEmisoraId: areaIdObjetivo, accion: 'REVISAR' }),
      evaluarCompetenciaDocumental(pool, actor, {
        areaEmisoraId: areaIdObjetivo,
        tipoDocumentalCodigo: 'MEM',
        accion: 'PREPARAR_FIRMA',
      }),
    ]);

    const siglaAprobada = infoArea.aprobado_oficial === true && Boolean(infoArea.sigla_documental);
    let motivoBloqueoSigla: string | null = null;
    if (!infoArea.sigla_documental) {
      motivoBloqueoSigla = `El área ${infoArea.nombre} no posee sigla documental registrada en sigd_doc.sigla_documental_area.`;
    } else if (!siglaAprobada) {
      motivoBloqueoSigla = `La sigla documental '${infoArea.sigla_documental}' permanece como propuesta técnica pendiente de aprobación oficial (aprobado_oficial = false).`;
    }

    const resTablas = await pool.query<{ m59: string | null; m60: string | null }>(
      `SELECT to_regclass('sigd_doc.firma_documento_interno')::text AS m59,
              to_regclass('sigd_doc.entrega_documento_interno')::text AS m60`,
    );
    const tablaM59Ok = Boolean(resTablas.rows[0]?.m59);
    const tablaM60Ok = Boolean(resTablas.rows[0]?.m60);
    const emisionOficialHabilitada = siglaAprobada && tablaM59Ok && tablaM60Ok;

    return {
      area_id: infoArea.area_id,
      area_codigo: infoArea.codigo,
      area_nombre: infoArea.nombre,
      tipo_documental_codigo: 'MEM',
      puede_redactar: compRedactar.autorizado,
      puede_revisar: compRevisar.autorizado,
      puede_preparar_firma: compPreparar.autorizado,
      puede_emitir_oficial: compPreparar.autorizado && emisionOficialHabilitada,
      motivo_no_preparar_firma: compPreparar.motivoDenegacion,
      sigla_documental: infoArea.sigla_documental,
      sigla_aprobada_oficial: siglaAprobada,
      motivo_bloqueo_sigla: motivoBloqueoSigla,
      bloqueado_por_gobernanza: !siglaAprobada,
      firma_dnie_habilitada: compPreparar.autorizado && tablaM59Ok,
      emision_oficial_habilitada: emisionOficialHabilitada,
    };
  }

  /**
   * Crea un nuevo documento institucional de tipo Memorando en estado BORRADOR.
   * Garantiza sigla_emisor, anio_fiscal, numero_documento, numero_correlativo, emitido_por y emitido_en en NULL.
   */
  public async crearBorrador(
    pool: Pool,
    actor: ActorDocuCore,
    dto: Omit<CrearMemorandoBorradorDto, 'area_destinataria_id'> & {
      area_destinataria_id?: string | null;
      tipo_documental_codigo?: string;
      plantilla_codigo?: string;
      datos_nsp?: DatosPlantillaNspDto | null;
      datos_oficio?: DatosOficioDto | null;
      datos_constancia?: DatosConstanciaDto | null;
      datos_resolucion?: DatosResolucionInstitucionalDto | null;
      datos_informe?: Partial<DatosInformeTecnicoDto> | null;
    },
  ): Promise<MemorandoInstitucionalDto> {
    if (contieneAutoOtorgamientoPrivilegios(dto)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'Ningún usuario puede otorgarse facultades de firma, aprobación o autoridad oficial.',
      });
    }

    const codigoTipoSolicitado = (dto.tipo_documental_codigo ?? 'MEM').trim().toUpperCase();
    const esOficio = codigoTipoSolicitado === 'OFI';
    const esConstancia = codigoTipoSolicitado === 'CONST';
    const esResolucion = codigoTipoSolicitado === 'RES';
    const validacionOficio = esOficio
      ? this.oficiosService.validarDatosDestinatarioOficio({
          areaEmisoraId: dto.area_emisora_id,
          areaDestinatariaId: dto.area_destinataria_id,
          destinatarioCargo: dto.destinatario_cargo,
          destinatarioNombre: dto.destinatario_nombre,
          datosOficio: dto.datos_oficio,
        })
      : null;

    let datosConstanciaValidados: DatosConstanciaDto | null = null;
    if (esConstancia) {
      const parsedConst = datosConstanciaSchema.safeParse(dto.datos_constancia);
      if (!parsedConst.success) {
        throw new ValidationError({
          invalidParams: parsedConst.error.issues.map((issue) => ({
            name: `datos_constancia.${issue.path.join('.')}`,
            reason: issue.message,
          })),
        });
      }
      datosConstanciaValidados = parsedConst.data;
    }

    let datosResolucionValidados: DatosResolucionInstitucionalDto | null = null;
    if (esResolucion) {
      datosResolucionValidados = await this.resolucionesService.validarDatosResolucion(
        pool,
        dto.area_emisora_id,
        dto.datos_resolucion,
      );
    }

    const esInforme = codigoTipoSolicitado === 'INF';
    let datosInformeValidados: DatosInformeTecnicoDto | null = null;
    if (esInforme && dto.datos_informe !== undefined && dto.datos_informe !== null) {
      datosInformeValidados = this.informesService.validarDatosInforme(dto.datos_informe);
    }

    const areaDestinatariaEfectiva = esOficio
      ? validacionOficio!.areaDestinatariaId
      : esConstancia || esResolucion
        ? null
        : (dto.area_destinataria_id ?? null);

    if (!esOficio && !esConstancia && !esResolucion && !areaDestinatariaEfectiva) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'area_destinataria_id',
            reason: 'Debe seleccionar el área destinataria.',
          },
        ],
      });
    }

    if (areaDestinatariaEfectiva && dto.area_emisora_id === areaDestinatariaEfectiva) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'area_destinataria_id',
            reason: 'El área destinataria no puede ser idéntica al área emisora.',
          },
        ],
      });
    }

    const configTipo = await obtenerConfiguracionTipoPorCodigoOId(pool, codigoTipoSolicitado);
    if (!configTipo || !configTipo.vigente) {
      throw new ValidationError({
        invalidParams: [
          { name: 'tipo_documental_codigo', reason: `El tipo documental '${codigoTipoSolicitado}' no existe o no está vigente.` },
        ],
      });
    }
    if (!configTipo.es_operativo || configTipo.estado_implementacion !== 'OPERATIVO') {
      throw new AppError({
        status: 422,
        code: 'TIPO_DOCUMENTAL_EN_DISENO',
        message: `El tipo documental '${configTipo.codigo}' (${configTipo.nombre}) se encuentra en estado '${configTipo.estado_implementacion}' y aún no está habilitado para emisión operativa.`,
      });
    }
    if (configTipo.requiere_expediente && !dto.expediente_id) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'expediente_id',
            reason: `El tipo documental ${configTipo.codigo} requiere estar vinculado a un expediente.`,
          },
        ],
      });
    }
    if (!configTipo.admite_autonomo && !dto.expediente_id) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'expediente_id',
            reason: `El tipo documental ${configTipo.codigo} no admite emisión autónoma sin expediente.`,
          },
        ],
      });
    }

    const politicaRedactar = await evaluarPoliticaDocumentalUnidad(pool, actor, {
      areaEmisoraId: dto.area_emisora_id,
      tipoDocumentalCodigo: configTipo.codigo,
      accion: 'REDACTAR',
    });
    if (!politicaRedactar.autorizado) {
      throw new ForbiddenError({
        code: politicaRedactar.codigo_denegacion ?? 'AREA_EMISORA_NO_AUTORIZADA',
        detail: politicaRedactar.motivo_denegacion ?? 'No autorizado para redactar borradores en esta unidad.',
      });
    }

    const cliente = await pool.connect();
    let documentoCreadoId: string | null = null;
    try {
      await cliente.query('BEGIN');

      const idsAreasConsultar = areaDestinatariaEfectiva
        ? [dto.area_emisora_id, areaDestinatariaEfectiva]
        : [dto.area_emisora_id];
      const resAreas = await cliente.query<{ area_id: string; codigo: string; nombre: string; vigente: boolean }>(
        `SELECT area_id::text, codigo, nombre, vigente
           FROM sigd_org.area
          WHERE area_id = ANY($1::uuid[])`,
        [idsAreasConsultar],
      );

      const areaEmisora = resAreas.rows.find((a) => a.area_id === dto.area_emisora_id);
      const areaDestinataria = areaDestinatariaEfectiva
        ? resAreas.rows.find((a) => a.area_id === areaDestinatariaEfectiva)
        : undefined;

      if (!areaEmisora || !areaEmisora.vigente) {
        throw new ValidationError({
          invalidParams: [
            { name: 'area_emisora_id', reason: 'El área emisora no existe o no está vigente en el organigrama.' },
          ],
        });
      }
      if (areaDestinatariaEfectiva && (!areaDestinataria || !areaDestinataria.vigente)) {
        throw new ValidationError({
          invalidParams: [
            { name: 'area_destinataria_id', reason: 'El área destinataria no existe o no está vigente en el organigrama.' },
          ],
        });
      }

      let cutExpediente: string | null = null;
      if (dto.expediente_id) {
        const resExp = await cliente.query<{ expediente_id: string; codigo_expediente: string }>(
          `SELECT expediente_id::text, codigo_expediente
             FROM sigd_tra.expediente
            WHERE expediente_id = $1::uuid`,
          [dto.expediente_id],
        );
        if (resExp.rowCount === 0) {
          throw new ValidationError({
            invalidParams: [
              { name: 'expediente_id', reason: 'El expediente relacionado especificado no existe en el sistema.' },
            ],
          });
        }
        cutExpediente = resExp.rows[0].codigo_expediente;
      }

      // Consultar sigla de propuesta/aprobación solo para informar en DTO (NO congelar en documento_interno en BORRADOR)
      const resSigla = await cliente.query<{
        sigla_documental: string;
        aprobado_oficial: boolean;
        observaciones: string | null;
      }>(
        `SELECT sigla_documental, aprobado_oficial, observaciones
           FROM sigd_doc.sigla_documental_area
          WHERE area_id = $1::uuid`,
        [dto.area_emisora_id],
      );
      const infoSigla = resSigla.rows[0];

      if (!admiteTablasTipoDocumental(configTipo.codigo) && contieneTablasEnContenido(dto.contenido_estructurado)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'contenido_estructurado',
              reason: `El tipo documental ${configTipo.codigo} no admite tablas en el cuerpo de disposición.`,
            },
          ],
        });
      }

      const cuerpoEfectivo =
        dto.cuerpo && dto.cuerpo.trim().length > 0
          ? dto.cuerpo.trim()
          : esResolucion && datosResolucionValidados
            ? extraerTextoResumenResolucion(datosResolucionValidados, dto.asunto)
            : esInforme && datosInformeValidados
              ? extraerTextoResumenInforme(datosInformeValidados, dto.asunto)
              : extraerTextoPlanoDeContenidoEstructurado(dto.contenido_estructurado).trim();

      if (cuerpoEfectivo.length < 10) {
        throw new ValidationError({
          invalidParams: [{ name: 'cuerpo', reason: 'El cuerpo del documento debe tener al menos 10 caracteres.' }],
        });
      }

      const plantillaResuelta = await resolverPlantillaDocumentalPermitida(
        cliente,
        configTipo,
        dto.plantilla_codigo,
      );
      if (
        plantillaResuelta.codigo !== PLANTILLA_MEMORANDO_NSP_V1 &&
        tieneDatosNspCompletosOParciales(dto.datos_nsp)
      ) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'datos_nsp',
              reason: 'Los datos específicos NSP solo están permitidos en la plantilla MEMORANDO_NSP_A4_V1.',
            },
          ],
        });
      }
      const datosNspEfectivos =
        plantillaResuelta.codigo === PLANTILLA_MEMORANDO_NSP_V1 ? (dto.datos_nsp ?? null) : null;
      const tieneColumnasM64 = await this.verificarColumnasPlantillaM64(cliente);

      // Generar UUID y contenido canónico ANTES del INSERT para calcular sha256_preliminar consistente
      documentoCreadoId = crypto.randomUUID();
      const ahoraIso = new Date().toISOString();
      const datosOficioEfectivos: DatosOficioDto | null = esOficio && validacionOficio
        ? {
            tipo_destinatario: validacionOficio.tipoDestinatario,
            destinatario_entidad: validacionOficio.entidad,
            destinatario_direccion: validacionOficio.direccion,
            anexos: validacionOficio.anexos,
            referencias_documentales: validacionOficio.referencias,
            fecha_documento: validacionOficio.fechaDocumento,
          }
        : null;

      const contenidoBorrador: MemorandoContenidoBorrador = {
        documento_interno_id: documentoCreadoId,
        plantilla_codigo: plantillaResuelta.codigo,
        plantilla_version: plantillaResuelta.version,
        datos_nsp: datosNspEfectivos,
        datos_oficio: datosOficioEfectivos,
        datos_constancia: datosConstanciaValidados,
        datos_resolucion: datosResolucionValidados,
        datos_informe: datosInformeValidados,
        cuerpo: cuerpoEfectivo,
        contenido_estructurado: dto.contenido_estructurado ?? null,
        remitente_cargo: dto.remitente_cargo ?? null,
        remitente_nombre: dto.remitente_nombre ?? null,
        destinatario_cargo: dto.destinatario_cargo ?? null,
        destinatario_nombre: dto.destinatario_nombre ?? null,
        actualizado_en: ahoraIso,
      };
      const sha256Preliminar = this.storage.calcularSha256(contenidoBorrador);

      // Insertar documento en BORRADOR: sigla_emisor, anio_fiscal, numero_documento, numero_correlativo, emitido_por, emitido_en EN NULL
      const sqlColsM64 = tieneColumnasM64 ? ', plantilla_codigo, plantilla_version' : '';
      const sqlValsM64 = tieneColumnasM64 ? ', $10, $11::smallint' : '';
      const paramsInsert: unknown[] = [
        documentoCreadoId,
        configTipo.tipo_documental_id || UUID_MEM_TIPO_DOCUMENTO,
        dto.area_emisora_id,
        areaDestinatariaEfectiva,
        dto.expediente_id ?? null,
        dto.asunto,
        dto.referencia ?? null,
        actor.idUsuario,
        sha256Preliminar,
      ];
      if (tieneColumnasM64) {
        paramsInsert.push(plantillaResuelta.codigo, plantillaResuelta.version);
      }

      const resInsert = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_id: string;
        area_emisora_id: string;
        area_destinataria_id: string;
        expediente_id: string | null;
        asunto: string;
        referencia: string | null;
        creado_por: string;
        estado: string;
        creado_en: string;
        actualizado_en: string;
      }>(
        `INSERT INTO sigd_doc.documento_interno (
           documento_interno_id,
           tipo_documental_id,
           area_emisora_id,
           area_destinataria_id,
           expediente_id,
           asunto,
           referencia,
           creado_por,
           estado,
           sigla_emisor,
           anio_fiscal,
           numero_documento,
           numero_correlativo,
           emitido_por,
           emitido_en,
           sha256_preliminar,
           creado_en,
           actualizado_en${sqlColsM64}
         ) VALUES (
           $1::uuid,
           $2::uuid,
           $3::uuid,
           $4::uuid,
           $5::uuid,
           $6,
           $7,
           $8::uuid,
           'BORRADOR',
           NULL,
           NULL,
           NULL,
           NULL,
           NULL,
           NULL,
           $9,
           now(),
           now()${sqlValsM64}
         )
         RETURNING documento_interno_id::text, tipo_documental_id::text, area_emisora_id::text,
                   area_destinataria_id::text, expediente_id::text, asunto, referencia,
                   creado_por::text, estado, creado_en::text, actualizado_en::text`,
        paramsInsert,
      );

      const nuevoDoc = resInsert.rows[0];

      // Persistir contenido en storage (si falla, se lanza error y PostgreSQL hace ROLLBACK)
      await this.storage.guardarContenido(contenidoBorrador);

      if (esOficio && validacionOficio) {
        await this.oficiosService.registrarCreacionOficio(cliente, actor, {
          documentoId: nuevoDoc.documento_interno_id,
          areaEmisoraId: dto.area_emisora_id,
          validado: validacionOficio,
          asunto: dto.asunto,
          referencia: dto.referencia ?? null,
          sha256Preliminar,
        });
      }

      if (esConstancia && datosConstanciaValidados) {
        await this.constanciasService.registrarCreacionConstancia(cliente, actor, {
          documentoId: nuevoDoc.documento_interno_id,
          areaEmisoraId: dto.area_emisora_id,
          expedienteId: dto.expediente_id ?? null,
          datosConstancia: datosConstanciaValidados,
          asunto: dto.asunto,
          sha256Preliminar,
        });
      }

      if (esResolucion && datosResolucionValidados) {
        await this.resolucionesService.registrarCreacionResolucion(cliente, actor, {
          documentoId: nuevoDoc.documento_interno_id,
          areaEmisoraId: dto.area_emisora_id,
          expedienteId: dto.expediente_id ?? null,
          datosResolucion: datosResolucionValidados,
          asunto: dto.asunto,
          sha256Preliminar,
        });
      }

      if (esInforme && datosInformeValidados) {
        await this.informesService.registrarCreacionInforme(cliente, actor, {
          documentoId: nuevoDoc.documento_interno_id,
          areaEmisoraId: dto.area_emisora_id,
          expedienteId: dto.expediente_id ?? null,
          asunto: dto.asunto,
          datosInforme: datosInformeValidados,
          sha256Preliminar,
        });
      }

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria,
           correlation_id,
           usuario_id,
           esquema,
           tabla,
           operacion,
           datos_despues,
           fecha_hora
         ) VALUES (
           gen_random_uuid(),
           gen_random_uuid(),
           $1::uuid,
           'sigd_doc',
           'documento_interno',
           'INSERT',
           $2::jsonb,
           now()
         )`,
        [
          actor.idUsuario,
          JSON.stringify({
            documento_interno_id: nuevoDoc.documento_interno_id,
            tipo: configTipo.codigo,
            plantilla_codigo: plantillaResuelta.codigo,
            plantilla_version: plantillaResuelta.version,
            estado: 'BORRADOR',
            area_emisora_id: dto.area_emisora_id,
            area_destinataria_id: dto.area_destinataria_id,
            asunto: dto.asunto,
            sha256_preliminar: sha256Preliminar,
            fuente_autoridad: politicaRedactar.fuente_politica,
          }),
        ],
      );

      await cliente.query('COMMIT');

      const oficioExtra = esOficio
        ? await this.oficiosService.obtenerDetalleYHistorial(pool, nuevoDoc.documento_interno_id)
        : null;
      const constanciaExtra = esConstancia
        ? await this.constanciasService.obtenerDetalleYHistorial(pool, actor, nuevoDoc.documento_interno_id)
        : null;
      const resolucionExtra = esResolucion
        ? await this.resolucionesService.obtenerDetalleYHistorial(pool, actor, nuevoDoc.documento_interno_id)
        : null;
      const informeExtra = esInforme
        ? await this.informesService.obtenerDetalleYHistorial(pool, nuevoDoc.documento_interno_id)
        : null;

      return {
        documento_interno_id: nuevoDoc.documento_interno_id,
        tipo_documental_id: nuevoDoc.tipo_documental_id,
        tipo_documental_codigo: configTipo.codigo,
        tipo_documental_nombre: configTipo.nombre,
        plantilla_codigo: plantillaResuelta.codigo,
        plantilla_version: plantillaResuelta.version,
        datos_nsp: datosNspEfectivos,
        datos_oficio: datosOficioEfectivos,
        oficio_detalle: oficioExtra?.detalle ?? null,
        oficio_historial: oficioExtra?.historial ?? undefined,
        datos_constancia: datosConstanciaValidados,
        constancia_detalle: constanciaExtra?.detalle ?? null,
        constancia_historial: constanciaExtra?.historial ?? undefined,
        datos_resolucion: datosResolucionValidados,
        resolucion_detalle: resolucionExtra?.detalle ?? null,
        resolucion_historial: resolucionExtra?.historial ?? undefined,
        datos_informe: datosInformeValidados,
        informe_detalle: informeExtra?.detalle ?? null,
        informe_historial: informeExtra?.historial ?? undefined,
        area_emisora_id: nuevoDoc.area_emisora_id,
        area_emisora_nombre: areaEmisora.nombre,
        area_emisora_codigo: areaEmisora.codigo,
        sigla_emisor: null,
        sigla_area_propuesta: infoSigla?.sigla_documental ?? null,
        sigla_aprobada_oficial: infoSigla?.aprobado_oficial === true,
        sigla_observaciones: infoSigla?.observaciones ?? null,
        area_destinataria_id: nuevoDoc.area_destinataria_id,
        area_destinataria_nombre: areaDestinataria?.nombre ?? null,
        area_destinataria_codigo: areaDestinataria?.codigo ?? null,
        expediente_id: nuevoDoc.expediente_id,
        expediente_cut: cutExpediente,
        asunto: nuevoDoc.asunto,
        referencia: nuevoDoc.referencia,
        cuerpo: cuerpoEfectivo,
        contenido_estructurado: dto.contenido_estructurado ?? null,
        remitente_cargo: dto.remitente_cargo ?? null,
        remitente_nombre: dto.remitente_nombre ?? null,
        destinatario_cargo: dto.destinatario_cargo ?? null,
        destinatario_nombre: dto.destinatario_nombre ?? null,
        creado_por: nuevoDoc.creado_por,
        creado_por_nombre: actor.nombreCompleto,
        emitido_por: null,
        estado: 'BORRADOR',
        creado_en: nuevoDoc.creado_en,
        actualizado_en: nuevoDoc.actualizado_en,
        emitido_en: null,
        firmado_en: null,
        anio_fiscal: null,
        numero_correlativo: null,
        numero_documento: null,
        clave_idempotencia: null,
        sha256_preliminar: sha256Preliminar,
        sha256_contenido: sha256Preliminar,
        sha256_firmado: null,
        cvd: null,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (documentoCreadoId) {
        await this.storage.eliminarBorradorCompensatorio(documentoCreadoId).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Actualiza los campos permitidos de un borrador existente.
   * Rechaza cualquier edición sobre documentos congelados (PENDIENTE_FIRMA, FIRMADO, EMITIDO, ANULADO).
   */
  public async actualizarBorrador(
    pool: Pool,
    actor: ActorDocuCore,
    id: string,
    dto: ActualizarMemorandoBorradorDto,
  ): Promise<MemorandoInstitucionalDto> {
    if (contieneAutoOtorgamientoPrivilegios(dto)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'Ningún usuario puede otorgarse facultades de firma, aprobación o autoridad oficial.',
      });
    }
    const cliente = await pool.connect();
    let contenidoPrevio: MemorandoContenidoBorrador | null = null;
    let contenidoNuevoEscrito = false;

    try {
      await cliente.query('BEGIN');

      const tieneColumnasM64 = await this.verificarColumnasPlantillaM64(cliente);
      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_id: string;
        tipo_documental_codigo: string;
        plantilla_codigo: string | null;
        plantilla_version: number | null;
        area_emisora_id: string;
        area_destinataria_id: string;
        expediente_id: string | null;
        asunto: string;
        referencia: string | null;
        creado_por: string;
        estado: string;
        sigla_emisor: string | null;
        sha256_preliminar: string | null;
        creado_en: string;
        actualizado_en: string;
      }>(
        `SELECT di.documento_interno_id::text, di.tipo_documental_id::text, td.codigo AS tipo_documental_codigo,
                ${tieneColumnasM64 ? 'di.plantilla_codigo, di.plantilla_version,' : 'NULL::text AS plantilla_codigo, NULL::smallint AS plantilla_version,'}
                di.area_emisora_id::text, di.area_destinataria_id::text, di.expediente_id::text, di.asunto, di.referencia,
                di.creado_por::text, di.estado, di.sigla_emisor, di.sha256_preliminar,
                di.creado_en::text, di.actualizado_en::text
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
          WHERE di.documento_interno_id = $1::uuid
          FOR UPDATE OF di`,
        [id],
      );

      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'El memorando solicitado no existe.' });
      }

      const doc = resDoc.rows[0];

      if (doc.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'DOCUMENTO_CONGELADO_NO_EDITABLE',
          message: `El documento se encuentra en estado ${doc.estado} (congelado) y no admite modificaciones posteriores.`,
        });
      }

      // Control optimista de edición concurrente
      if (
        dto.sha256_esperado &&
        doc.sha256_preliminar &&
        dto.sha256_esperado.trim().toLowerCase() !== doc.sha256_preliminar.toLowerCase()
      ) {
        throw new ConflictError({
          code: 'CONFLICTO_EDICION_CONCURRENTE',
          message:
            'El borrador fue modificado en otra sesión antes de guardar sus cambios. Recargue el documento para evitar sobreescrituras.',
        });
      }
      if (dto.actualizado_en_esperado) {
        const tsActual = new Date(doc.actualizado_en).getTime();
        const tsEsperado = new Date(dto.actualizado_en_esperado).getTime();
        if (
          !Number.isNaN(tsActual) &&
          !Number.isNaN(tsEsperado) &&
          Math.abs(tsActual - tsEsperado) > 5
        ) {
          throw new ConflictError({
            code: 'CONFLICTO_EDICION_CONCURRENTE',
            message:
              'El documento fue actualizado recientemente por otro usuario o pestaña. Recargue la última versión antes de guardar.',
          });
        }
      }

      if (doc.tipo_documental_codigo === 'RES') {
        const polRedactarRes = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
          areaEmisoraId: doc.area_emisora_id,
          tipoDocumentalCodigo: 'RES',
          accion: 'REDACTAR',
        });
        if (!polRedactarRes.autorizado) {
          throw new ForbiddenError({
            code: polRedactarRes.codigo_denegacion ?? 'POLITICA_RES_EXPLICITA_AUSENTE',
            detail:
              polRedactarRes.motivo_denegacion ??
              'Denegación por defecto: no cuenta con política explícita REDACTAR para editar esta Resolución Institucional.',
          });
        }
      } else {
        const compRedactar = await evaluarCompetenciaDocumental(cliente, actor, {
          areaEmisoraId: doc.area_emisora_id,
          tipoDocumentalCodigo: doc.tipo_documental_codigo,
          accion: 'REDACTAR',
        });
        if (!compRedactar.autorizado && doc.creado_por !== actor.idUsuario) {
          throw new ForbiddenError({
            code: 'ACCESO_DENEGADO_EDICION',
            detail: 'No posee facultades para editar borradores pertenecientes a otra unidad orgánica.',
          });
        }
      }

      let nuevaAreaDestino: string | null = doc.area_destinataria_id;
      if (dto.area_destinataria_id !== undefined) {
        if (dto.area_destinataria_id === null) {
          if (!['OFI', 'CONST', 'RES'].includes(doc.tipo_documental_codigo)) {
            throw new ValidationError({
              invalidParams: [
                { name: 'area_destinataria_id', reason: 'El área destinataria es obligatoria para este tipo documental.' },
              ],
            });
          }
          nuevaAreaDestino = null;
        } else {
          if (dto.area_destinataria_id === doc.area_emisora_id) {
            throw new ValidationError({
              invalidParams: [
                { name: 'area_destinataria_id', reason: 'El área destinataria no puede ser la misma área emisora.' },
              ],
            });
          }
          const resDest = await cliente.query<{ vigente: boolean }>(
            `SELECT vigente FROM sigd_org.area WHERE area_id = $1::uuid`,
            [dto.area_destinataria_id],
          );
          if (!resDest.rows[0]?.vigente) {
            throw new ValidationError({
              invalidParams: [{ name: 'area_destinataria_id', reason: 'El área destinataria no existe o no está vigente.' }],
            });
          }
          nuevaAreaDestino = dto.area_destinataria_id;
        }
      }

      let custodiaResCambioExp: {
        expediente_id: string;
        codigo_expediente: string;
        estado_actual: string;
        area_actual_id: string;
      } | null = null;
      let nuevoExpedienteId = doc.expediente_id;
      if (dto.expediente_id !== undefined) {
        if (dto.expediente_id !== null) {
          if (doc.tipo_documental_codigo === 'RES') {
            custodiaResCambioExp = await this.resolucionesService.validarAccesoCustodiaExpedienteParaRes(
              cliente,
              actor,
              dto.expediente_id,
            );
          } else {
            const resExp = await cliente.query(
              `SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
              [dto.expediente_id],
            );
            if (resExp.rowCount === 0) {
              throw new ValidationError({
                invalidParams: [{ name: 'expediente_id', reason: 'El expediente relacionado especificado no existe.' }],
              });
            }
          }
        }
        nuevoExpedienteId = dto.expediente_id;
      }

      const nuevoAsunto = dto.asunto ?? doc.asunto;
      const nuevaReferencia = dto.referencia !== undefined ? dto.referencia : doc.referencia;

      if (!admiteTablasTipoDocumental(doc.tipo_documental_codigo) && contieneTablasEnContenido(dto.contenido_estructurado)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'contenido_estructurado',
              reason: `El tipo documental ${doc.tipo_documental_codigo} no admite tablas en el cuerpo de disposición.`,
            },
          ],
        });
      }

      // Verificar integridad del contenido previo antes de modificar
      contenidoPrevio = await this.storage.obtenerContenido(id, doc.sha256_preliminar);
      let nuevoContenidoEstructurado: ContenidoEstructuradoDoc | null =
        contenidoPrevio?.contenido_estructurado ?? null;
      let nuevoCuerpo = contenidoPrevio?.cuerpo ?? '';

      if (dto.contenido_estructurado !== undefined) {
        nuevoContenidoEstructurado = dto.contenido_estructurado ?? null;
        if (dto.cuerpo !== undefined && dto.cuerpo.trim().length > 0) {
          nuevoCuerpo = dto.cuerpo.trim();
        } else if (dto.contenido_estructurado) {
          nuevoCuerpo = extraerTextoPlanoDeContenidoEstructurado(dto.contenido_estructurado).trim();
        }
      } else if (dto.cuerpo !== undefined) {
        nuevoCuerpo = dto.cuerpo.trim();
        nuevoContenidoEstructurado = null;
      }

      if (!nuevoCuerpo || nuevoCuerpo.trim().length < 10) {
        throw new ValidationError({
          invalidParams: [{ name: 'cuerpo', reason: 'El cuerpo del memorando no puede estar vacío.' }],
        });
      }

      const remCargo = dto.remitente_cargo !== undefined ? dto.remitente_cargo : contenidoPrevio?.remitente_cargo;
      const remNombre = dto.remitente_nombre !== undefined ? dto.remitente_nombre : contenidoPrevio?.remitente_nombre;
      const destCargo = dto.destinatario_cargo !== undefined ? dto.destinatario_cargo : contenidoPrevio?.destinatario_cargo;
      const destNombre = dto.destinatario_nombre !== undefined ? dto.destinatario_nombre : contenidoPrevio?.destinatario_nombre;

      const configTipo = await obtenerConfiguracionTipoPorCodigoOId(cliente, doc.tipo_documental_codigo);
      const plantillaActual =
        doc.plantilla_codigo ?? contenidoPrevio?.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT;
      const plantillaVersionActual =
        doc.plantilla_version ?? contenidoPrevio?.plantilla_version ?? 1;

      let plantillaCodigoFinal = plantillaActual;
      let plantillaVersionFinal = plantillaVersionActual;
      if (dto.plantilla_codigo !== undefined && configTipo) {
        const resuelta = await resolverPlantillaDocumentalPermitida(
          cliente,
          configTipo,
          dto.plantilla_codigo,
        );
        plantillaCodigoFinal = resuelta.codigo;
        plantillaVersionFinal = resuelta.version;
      } else if (
        plantillaCodigoFinal !== PLANTILLA_MEMORANDO_DEFAULT &&
        configTipo
      ) {
        await resolverPlantillaDocumentalPermitida(cliente, configTipo, plantillaCodigoFinal);
      }

      if (
        plantillaCodigoFinal !== PLANTILLA_MEMORANDO_NSP_V1 &&
        dto.datos_nsp !== undefined &&
        tieneDatosNspCompletosOParciales(dto.datos_nsp)
      ) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'datos_nsp',
              reason: 'Los datos específicos NSP solo están permitidos en la plantilla MEMORANDO_NSP_A4_V1.',
            },
          ],
        });
      }

      const datosNspFinal =
        plantillaCodigoFinal === PLANTILLA_MEMORANDO_NSP_V1
          ? dto.datos_nsp !== undefined
            ? dto.datos_nsp
            : (contenidoPrevio?.datos_nsp ?? null)
          : null;

      let datosOficioFinal: DatosOficioDto | null = contenidoPrevio?.datos_oficio ?? null;
      let validacionOficioAct: ReturnType<OficiosInstitucionalesService['validarDatosDestinatarioOficio']> | null = null;
      if (doc.tipo_documental_codigo === 'OFI') {
        let datosOficioInput = datosOficioFinal;
        if (dto.datos_oficio !== undefined) {
          if (dto.datos_oficio === null) {
            datosOficioInput = null;
          } else {
            const parsedOfi = datosOficioSchema.safeParse(dto.datos_oficio);
            if (!parsedOfi.success) {
              throw new ValidationError({
                invalidParams: parsedOfi.error.issues.map((issue) => ({
                  name: `datos_oficio.${issue.path.join('.')}`,
                  reason: issue.message,
                })),
              });
            }
            datosOficioInput = parsedOfi.data;
          }
        }
        validacionOficioAct = this.oficiosService.validarDatosDestinatarioOficio({
          areaEmisoraId: doc.area_emisora_id,
          areaDestinatariaId: nuevaAreaDestino,
          destinatarioCargo: destCargo,
          destinatarioNombre: destNombre,
          datosOficio: datosOficioInput,
        });
        nuevaAreaDestino = validacionOficioAct.areaDestinatariaId;
        datosOficioFinal = {
          tipo_destinatario: validacionOficioAct.tipoDestinatario,
          destinatario_entidad: validacionOficioAct.entidad,
          destinatario_direccion: validacionOficioAct.direccion,
          anexos: validacionOficioAct.anexos,
          referencias_documentales: validacionOficioAct.referencias,
          fecha_documento: validacionOficioAct.fechaDocumento,
        };
      }

      let datosConstanciaFinal: DatosConstanciaDto | null = contenidoPrevio?.datos_constancia ?? null;
      if (doc.tipo_documental_codigo === 'CONST') {
        if (dto.datos_constancia !== undefined && dto.datos_constancia !== null) {
          const combinado = {
            ...(datosConstanciaFinal ?? {}),
            ...(dto.datos_constancia as Record<string, unknown>),
          };
          const parsedConst = datosConstanciaSchema.safeParse(combinado);
          if (!parsedConst.success) {
            throw new ValidationError({
              invalidParams: parsedConst.error.issues.map((issue) => ({
                name: `datos_constancia.${issue.path.join('.')}`,
                reason: issue.message,
              })),
            });
          }
          datosConstanciaFinal = parsedConst.data;
        }
        if (!datosConstanciaFinal) {
          throw new ValidationError({
            invalidParams: [
              { name: 'datos_constancia', reason: 'Los datos estructurados de la Constancia son obligatorios.' },
            ],
          });
        }
        nuevaAreaDestino = null;
      }

      let datosResolucionFinal: DatosResolucionInstitucionalDto | null = contenidoPrevio?.datos_resolucion ?? null;
      if (doc.tipo_documental_codigo === 'RES') {
        if (dto.datos_resolucion !== undefined && dto.datos_resolucion !== null) {
          const combinadoRes = {
            ...(datosResolucionFinal ?? {}),
            ...(dto.datos_resolucion as Record<string, unknown>),
          };
          datosResolucionFinal = await this.resolucionesService.validarDatosResolucion(
            cliente,
            doc.area_emisora_id,
            combinadoRes,
          );
        }
        if (!datosResolucionFinal) {
          throw new ValidationError({
            invalidParams: [
              { name: 'datos_resolucion', reason: 'Los datos estructurados de la Resolución son obligatorios.' },
            ],
          });
        }
        if (!nuevoCuerpo || nuevoCuerpo.trim().length < 10) {
          nuevoCuerpo = extraerTextoResumenResolucion(datosResolucionFinal, nuevoAsunto);
        }
        nuevaAreaDestino = null;
      }

      let datosInformeFinal: DatosInformeTecnicoDto | null = contenidoPrevio?.datos_informe ?? null;
      if (doc.tipo_documental_codigo === 'INF') {
        if (dto.datos_informe !== undefined && dto.datos_informe !== null) {
          const combinadoInf = {
            ...(datosInformeFinal ?? {}),
            ...(dto.datos_informe as Record<string, unknown>),
          };
          datosInformeFinal = this.informesService.validarDatosInforme(combinadoInf);
          if (!nuevoCuerpo || nuevoCuerpo.trim().length < 10) {
            nuevoCuerpo = extraerTextoResumenInforme(datosInformeFinal, nuevoAsunto);
          }
        }
      }

      const contenidoNuevo: MemorandoContenidoBorrador = {
        documento_interno_id: id,
        plantilla_codigo: plantillaCodigoFinal,
        plantilla_version: plantillaVersionFinal,
        datos_nsp: datosNspFinal,
        datos_oficio: datosOficioFinal,
        datos_constancia: datosConstanciaFinal,
        datos_resolucion: datosResolucionFinal,
        datos_informe: datosInformeFinal,
        cuerpo: nuevoCuerpo,
        contenido_estructurado: nuevoContenidoEstructurado,
        remitente_cargo: remCargo,
        remitente_nombre: remNombre,
        destinatario_cargo: destCargo,
        destinatario_nombre: destNombre,
        actualizado_en: new Date().toISOString(),
      };
      const nuevoSha256 = this.storage.calcularSha256(contenidoNuevo);

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET asunto = $1,
                referencia = $2,
                area_destinataria_id = $3::uuid,
                expediente_id = $4::uuid,
                sha256_preliminar = $5,
                ${tieneColumnasM64 ? 'plantilla_codigo = $7, plantilla_version = $8::smallint,' : ''}
                actualizado_en = now()
          WHERE documento_interno_id = $6::uuid`,
        tieneColumnasM64
          ? [
              nuevoAsunto,
              nuevaReferencia,
              nuevaAreaDestino,
              nuevoExpedienteId,
              nuevoSha256,
              id,
              plantillaCodigoFinal,
              plantillaVersionFinal,
            ]
          : [nuevoAsunto, nuevaReferencia, nuevaAreaDestino, nuevoExpedienteId, nuevoSha256, id],
      );

      await this.storage.guardarContenido(contenidoNuevo);
      contenidoNuevoEscrito = true;

      if (doc.tipo_documental_codigo === 'OFI' && validacionOficioAct) {
        await this.oficiosService.registrarActualizacionOficio(cliente, actor, {
          documentoId: id,
          areaEmisoraId: doc.area_emisora_id,
          validado: validacionOficioAct,
          asunto: nuevoAsunto,
          referencia: nuevaReferencia ?? null,
          sha256Nuevo: nuevoSha256,
        });
      }

      if (doc.tipo_documental_codigo === 'CONST' && datosConstanciaFinal) {
        await this.constanciasService.registrarActualizacionConstancia(cliente, actor, {
          documentoId: id,
          areaEmisoraId: doc.area_emisora_id,
          expedienteId: nuevoExpedienteId,
          datosConstancia: datosConstanciaFinal,
          asunto: nuevoAsunto,
          sha256Nuevo: nuevoSha256,
        });
      }

      if (doc.tipo_documental_codigo === 'RES' && datosResolucionFinal) {
        await this.resolucionesService.registrarActualizacionResolucion(cliente, actor, {
          documentoId: id,
          areaEmisoraId: doc.area_emisora_id,
          datosResolucion: datosResolucionFinal,
          asunto: nuevoAsunto,
          sha256Preliminar: nuevoSha256,
          versionEsperada: dto.version_esperada ?? undefined,
        });
        if (custodiaResCambioExp && nuevoExpedienteId && nuevoExpedienteId !== doc.expediente_id) {
          await this.resolucionesService.registrarVinculoExpedienteHistorial(cliente, actor, {
            documentoId: id,
            expedienteId: nuevoExpedienteId,
            custodiaAreaId: custodiaResCambioExp.area_actual_id,
            custodiaEstado: custodiaResCambioExp.estado_actual,
            sha256Documento: nuevoSha256,
            observacion: 'Vinculación con expediente registrada al guardar borrador RES.',
          });
          if (await verificarTablasM61(cliente)) {
            await cliente.query(
              `INSERT INTO sigd_doc.documento_interno_actuacion_vinculo (
                 documento_interno_id,
                 expediente_id,
                 accion_rutadoc,
                 estado_documento_al_vincular,
                 sha256_documento,
                 observacion,
                 creado_por
               ) VALUES ($1::uuid, $2::uuid, 'VINCULACION_BORRADOR', $3, $4, $5, $6::uuid)`,
              [
                id,
                nuevoExpedienteId,
                doc.estado,
                nuevoSha256,
                'Vinculación con expediente desde edición controlada de borrador RES.',
                actor.idUsuario,
              ],
            );
          }
        }
      }

      if (doc.tipo_documental_codigo === 'INF' && datosInformeFinal) {
        await this.informesService.registrarActualizacionInforme(cliente, actor, {
          documentoId: id,
          areaEmisoraId: doc.area_emisora_id,
          expedienteId: nuevoExpedienteId,
          asunto: nuevoAsunto,
          datosInforme: datosInformeFinal,
          sha256Preliminar: nuevoSha256,
          versionEsperada: dto.version_esperada ?? undefined,
        });
      }

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria,
           correlation_id,
           usuario_id,
           esquema,
           tabla,
           operacion,
           datos_antes,
           datos_despues,
           fecha_hora
         ) VALUES (
           gen_random_uuid(),
           gen_random_uuid(),
           $1::uuid,
           'sigd_doc',
           'documento_interno',
           'UPDATE',
           $2::jsonb,
           $3::jsonb,
           now()
         )`,
        [
          actor.idUsuario,
          JSON.stringify({
            documento_interno_id: id,
            asunto: doc.asunto,
            referencia: doc.referencia,
            area_destinataria_id: doc.area_destinataria_id,
            expediente_id: doc.expediente_id,
            sha256_preliminar: doc.sha256_preliminar,
          }),
          JSON.stringify({
            documento_interno_id: id,
            asunto: nuevoAsunto,
            referencia: nuevaReferencia,
            area_destinataria_id: nuevaAreaDestino,
            expediente_id: nuevoExpedienteId,
            sha256_preliminar: nuevoSha256,
          }),
        ],
      );

      await cliente.query('COMMIT');

      return await this.obtenerBorradorPorId(pool, actor, id);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (contenidoNuevoEscrito && contenidoPrevio) {
        await this.storage.guardarContenido(contenidoPrevio).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * FASE 5C.2: Prepara formalmente un borrador para firma (BORRADOR -> PENDIENTE_FIRMA).
   * - Evalúa facultades estrictas del actor sobre (unidad emisora, tipo MEM).
   * - Exige aprobación oficial previa de la sigla documental (aprobado_oficial = true).
   * - Garantiza idempotencia HTTP real por Clave de Idempotencia y huella de payload.
   * - Reserva correlativo atómicamente vía sigd_doc.fn_asignar_siguiente_correlativo_documental.
   * - Genera y congela el PDF definitivo aún sin firma (sin marca de borrador ni firma ficticia ni CVD).
   */
  public async prepararParaFirma(
    pool: Pool,
    actor: ActorDocuCore,
    id: string,
    dto: PrepararParaFirmaDto,
    claveIdempotencia?: string | null,
  ): Promise<MemorandoInstitucionalDto> {
    const claveEfectiva = claveIdempotencia?.trim() || dto.clave_idempotencia?.trim() || null;
    if (claveIdempotencia && dto.clave_idempotencia && claveIdempotencia.trim() !== dto.clave_idempotencia.trim()) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'clave_idempotencia',
            reason: 'La cabecera Idempotency-Key no coincide con la clave_idempotencia enviada en el cuerpo.',
          },
        ],
      });
    }

    const huellaPeticion = this.calcularHuellaPrepararFirma(id, dto);
    const cliente = await pool.connect();
    let artefactosCongeladosEscritos = false;

    try {
      await cliente.query('BEGIN');

      // Verificar si la clave de idempotencia ya fue utilizada en otro documento distinto
      if (claveEfectiva) {
        const resOtro = await cliente.query<{ documento_interno_id: string }>(
          `SELECT documento_interno_id::text
             FROM sigd_doc.documento_interno
            WHERE clave_idempotencia = $1
            LIMIT 1`,
          [claveEfectiva],
        );
        if ((resOtro.rowCount ?? 0) > 0 && resOtro.rows[0].documento_interno_id !== id) {
          throw new ConflictError({
            code: 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
            message: 'La clave de idempotencia ya fue empleada en la preparación de otro documento interno.',
          });
        }
      }

      // 1. Bloqueo exclusivo de fila sobre documento_interno
      const tieneColumnasM64 = await this.verificarColumnasPlantillaM64(cliente);
      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_id: string;
        tipo_documental_codigo: string;
        plantilla_codigo: string | null;
        plantilla_version: number | null;
        area_emisora_id: string;
        area_destinataria_id: string;
        expediente_id: string | null;
        asunto: string;
        referencia: string | null;
        creado_por: string;
        estado: string;
        sigla_emisor: string | null;
        anio_fiscal: number | null;
        numero_correlativo: number | null;
        numero_documento: string | null;
        clave_idempotencia: string | null;
        sha256_preliminar: string | null;
        creado_en: string;
        actualizado_en: string;
      }>(
        `SELECT di.documento_interno_id::text, di.tipo_documental_id::text, td.codigo AS tipo_documental_codigo,
                ${tieneColumnasM64 ? 'di.plantilla_codigo, di.plantilla_version,' : 'NULL::text AS plantilla_codigo, NULL::smallint AS plantilla_version,'}
                di.area_emisora_id::text, di.area_destinataria_id::text, di.expediente_id::text,
                di.asunto, di.referencia, di.creado_por::text, di.estado, di.sigla_emisor, di.anio_fiscal,
                di.numero_correlativo, di.numero_documento, di.clave_idempotencia,
                di.sha256_preliminar, di.creado_en::text, di.actualizado_en::text
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
          WHERE di.documento_interno_id = $1::uuid
          FOR UPDATE OF di`,
        [id],
      );

      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Documento institucional no encontrado.' });
      }

      const doc = resDoc.rows[0];
      if (doc.tipo_documental_codigo === 'CONST') {
        await this.constanciasService.intentarEmisionOficialBloqueada(
          cliente,
          actor,
          id,
          'PREPARAR_FIRMA',
          dto,
        );
      }
      if (doc.tipo_documental_codigo === 'RES') {
        await this.resolucionesService.intentarEmisionOficialBloqueada(
          cliente,
          actor,
          id,
          'PREPARAR_FIRMA',
          dto,
        );
      }

      const configTipo = await obtenerConfiguracionTipoPorCodigoOId(cliente, doc.tipo_documental_codigo);
      if (configTipo && !configTipo.firma_requerida) {
        throw new AppError({
          status: 422,
          code: 'TIPO_NO_REQUIERE_FIRMA_NI_PREPARACION',
          message: `El tipo documental ${doc.tipo_documental_codigo} no requiere firma digital ni reserva de correlativo. Utilice la consolidación directa.`,
        });
      }

      // 2. Manejo estricto de Idempotencia en reintentos del mismo documento
      if (claveEfectiva && doc.clave_idempotencia === claveEfectiva && doc.estado !== 'BORRADOR') {
        const resAudit = await cliente.query<{ huella: string | null }>(
          `SELECT datos_despues->>'huella_peticion_idempotencia' AS huella
             FROM sigd_audit.bitacora_auditoria
            WHERE esquema = 'sigd_doc'
              AND tabla = 'documento_interno'
              AND operacion = 'UPDATE'
              AND datos_despues->>'documento_interno_id' = $1
              AND datos_despues->>'estado_nuevo' = 'PENDIENTE_FIRMA'
            ORDER BY fecha_hora DESC
            LIMIT 1`,
          [id],
        );

        let huellaGuardada = resAudit.rows[0]?.huella ?? null;
        if (!huellaGuardada) {
          const congeladoExistente = await this.storage.obtenerContenidoPreparado(id).catch(() => null);
          huellaGuardada = congeladoExistente?.huella_peticion_idempotencia ?? null;
        }

        if (huellaGuardada !== huellaPeticion) {
          throw new ConflictError({
            code: 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
            message:
              'La clave de idempotencia ya fue procesada para este documento con parámetros o hash distintos.',
          });
        }

        // Verificar que la facultad del actor siga vigente en reintento idempotente
        const compRetry = await evaluarCompetenciaDocumental(cliente, actor, {
          areaEmisoraId: doc.area_emisora_id,
          tipoDocumentalCodigo: 'MEM',
          accion: 'PREPARAR_FIRMA',
        });
        if (!compRetry.autorizado) {
          throw new ForbiddenError({
            code: compRetry.codigoDenegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
            detail: compRetry.motivoDenegacion ?? 'No posee facultades vigentes para preparar para firma.',
          });
        }

        await cliente.query('COMMIT');
        const dtoIdem = await this.obtenerBorradorPorId(pool, actor, id);
        return { ...dtoIdem, idempotente: true };
      }

      // 3. Verificar que el estado actual sea estrictamente BORRADOR
      if (doc.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo un documento en estado BORRADOR puede prepararse para firma. Estado actual: ${doc.estado}.`,
        });
      }

      // 4. Verificar áreas emisora y destinataria vigentes y distintas
      if (doc.area_destinataria_id && doc.area_emisora_id === doc.area_destinataria_id) {
        throw new ValidationError({
          invalidParams: [{ name: 'area_destinataria_id', reason: 'Emisor y destinatario no pueden ser iguales.' }],
        });
      }

      const idsAreasPrep = doc.area_destinataria_id
        ? [doc.area_emisora_id, doc.area_destinataria_id]
        : [doc.area_emisora_id];
      const resAreas = await cliente.query<{ area_id: string; codigo: string; nombre: string; vigente: boolean }>(
        `SELECT area_id::text, codigo, nombre, vigente
           FROM sigd_org.area
          WHERE area_id = ANY($1::uuid[])`,
        [idsAreasPrep],
      );
      const areaEmisora = resAreas.rows.find((a) => a.area_id === doc.area_emisora_id);
      const areaDestinataria = doc.area_destinataria_id
        ? resAreas.rows.find((a) => a.area_id === doc.area_destinataria_id)
        : undefined;

      if (!areaEmisora?.vigente || (doc.tipo_documental_codigo !== 'OFI' && !areaDestinataria?.vigente)) {
        throw new AppError({
          status: 422,
          code: 'AREA_NO_VIGENTE',
          message: 'El área emisora o destinataria ya no se encuentra vigente en el organigrama.',
        });
      }

      // 5. Verificar competencia del actor para PREPARAR_FIRMA sobre (área emisora, tipo)
      const compFirma = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'PREPARAR_FIRMA',
      });
      if (!compFirma.autorizado) {
        throw new ForbiddenError({
          code: compFirma.codigo_denegacion ?? 'SIN_COMPETENCIA_FIRMA_UNIDAD',
          detail: compFirma.motivo_denegacion ?? 'El actor no está facultado para preparar documentos para firma en esta unidad.',
        });
      }

      if (doc.tipo_documental_codigo === 'OFI' && !configTipo?.aprobado_oficial) {
        throw new AppError({
          status: 422,
          code: 'AUTORIDAD_OFICIO_NO_CONFIRMADA',
          message:
            'La preparación y firma oficial de Oficios Institucionales está bloqueada mientras la plantilla, las siglas y la autoridad competente no cuenten con confirmación oficial.',
        });
      }

      // 6. Verificar aprobación oficial de la sigla documental (aprobado_oficial = true)
      const resSigla = await cliente.query<{
        sigla_documental: string;
        aprobado_oficial: boolean;
        observaciones: string | null;
      }>(
        `SELECT sigla_documental, aprobado_oficial, observaciones
           FROM sigd_doc.sigla_documental_area
          WHERE area_id = $1::uuid`,
        [doc.area_emisora_id],
      );
      if (resSigla.rowCount === 0) {
        throw new AppError({
          status: 422,
          code: 'SIGLA_NO_CONFIGURADA',
          message: `El área emisora (${areaEmisora.nombre}) no tiene sigla documental configurada.`,
        });
      }
      const registroSigla = resSigla.rows[0];
      if (registroSigla.aprobado_oficial !== true) {
        throw new AppError({
          status: 422,
          code: 'SIGLA_PENDIENTE_APROBACION_OFICIAL',
          message:
            `Bloqueo normativo: la sigla '${registroSigla.sigla_documental}' se encuentra pendiente de aprobación oficial ` +
            `(aprobado_oficial = false). No se consumirá ningún correlativo ni se preparará para firma.`,
        });
      }
      const siglaEmisor = registroSigla.sigla_documental;

      // 7. Recuperar contenido del borrador validando su SHA-256 y protección anti-TOCTOU
      const contenidoBorrador = await this.storage.obtenerContenido(id, doc.sha256_preliminar);
      if (!contenidoBorrador || contenidoBorrador.cuerpo.trim().length < 10) {
        throw new AppError({
          status: 422,
          code: 'CONTENIDO_INSUFICIENTE_PARA_FIRMA',
          message: 'El borrador carece de contenido textual válido para ser congelado.',
        });
      }

      if (
        dto.sha256_esperado &&
        doc.sha256_preliminar &&
        dto.sha256_esperado.toLowerCase() !== doc.sha256_preliminar.toLowerCase()
      ) {
        throw new ConflictError({
          code: 'CONTENIDO_MODIFICADO_RECIENTEMENTE',
          message:
            'El contenido del borrador cambió respecto a la versión que visualizó el usuario. Recargue el documento antes de numerar.',
        });
      }

      let cutExpediente: string | null = null;
      if (doc.expediente_id) {
        const resExp = await cliente.query<{ codigo_expediente: string }>(
          `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [doc.expediente_id],
        );
        cutExpediente = resExp.rows[0]?.codigo_expediente ?? null;
      }

      // 8. Asignar correlativo de forma atómica usando EXCLUSIVAMENTE la función instalada en M58
      const fechaPreparacion = this.ahora();
      const anioFiscal = fechaPreparacion.getFullYear();
      const resCorr = await cliente.query<{ correlativo: number }>(
        `SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1::uuid, $2::smallint, $3::uuid) AS correlativo`,
        [doc.tipo_documental_id, anioFiscal, doc.area_emisora_id],
      );
      const numeroCorrelativo = Number(resCorr.rows[0]?.correlativo ?? 0);
      if (!Number.isInteger(numeroCorrelativo) || numeroCorrelativo <= 0) {
        throw new AppError({
          status: 500,
          code: 'ERROR_ASIGNACION_CORRELATIVO',
          message: 'La función de secuencia documental no retornó un correlativo válido.',
        });
      }

      const numeroDocumento = configTipo
        ? formatearNumeroPorConfiguracion(
            configTipo.formato_numeracion,
            numeroCorrelativo,
            anioFiscal,
            siglaEmisor,
          )
        : this.formatearNumeroMemorando(numeroCorrelativo, anioFiscal, siglaEmisor);

      const plantillaCodigoDoc =
        doc.plantilla_codigo ?? contenidoBorrador.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT;
      const plantillaVersionDoc =
        doc.plantilla_version ?? contenidoBorrador.plantilla_version ?? 1;
      if (configTipo && plantillaCodigoDoc !== configTipo.plantilla_codigo) {
        await resolverPlantillaDocumentalPermitida(cliente, configTipo, plantillaCodigoDoc);
      }

      // 9. Generar PDF definitivo preparado (aún sin firma digital, sin marca BORRADOR ni CVD)
      const pdfBytes = await this.pdfService.generarPdfPreparadoParaFirmaA4({
        documento_interno_id: id,
        tipo_documental_codigo: doc.tipo_documental_codigo,
        plantilla_codigo: plantillaCodigoDoc,
        plantilla_version: plantillaVersionDoc,
        datos_nsp: contenidoBorrador.datos_nsp ?? null,
        titulo_documento: configTipo?.prefijo_titulo_pdf ?? 'MEMORANDO',
        subtitulo_documento: configTipo?.subtitulo_pdf ?? 'DOCUMENTO INTERNO',
        firma_requerida: configTipo?.firma_requerida ?? true,
        numero_documento: numeroDocumento,
        sigla_emisor: siglaEmisor,
        anio_fiscal: anioFiscal,
        asunto: doc.asunto,
        referencia: doc.referencia,
        cuerpo: contenidoBorrador.cuerpo,
        contenido_estructurado: contenidoBorrador.contenido_estructurado ?? null,
        area_emisora_nombre: areaEmisora.nombre,
        area_emisora_codigo: areaEmisora.codigo,
        area_destinataria_nombre: areaDestinataria?.nombre ?? null,
        area_destinataria_codigo: areaDestinataria?.codigo ?? null,
        remitente_cargo: contenidoBorrador.remitente_cargo ?? null,
        remitente_nombre: contenidoBorrador.remitente_nombre ?? null,
        destinatario_cargo: contenidoBorrador.destinatario_cargo ?? null,
        destinatario_nombre: contenidoBorrador.destinatario_nombre ?? null,
        expediente_cut: cutExpediente,
        creado_en: doc.creado_en,
        fecha_preparacion: fechaPreparacion,
      });

      const sha256Pdf = this.storage.calcularSha256Buffer(pdfBytes);
      const sha256Contenido = this.storage.calcularSha256(contenidoBorrador);
      const preparadoEnIso = fechaPreparacion.toISOString();

      const contenidoCongelado: MemorandoContenidoCongelado = {
        ...contenidoBorrador,
        tipo_documental_id: doc.tipo_documental_id,
        tipo_documental_codigo: doc.tipo_documental_codigo,
        area_emisora_id: doc.area_emisora_id,
        area_emisora_codigo: areaEmisora.codigo,
        area_emisora_nombre: areaEmisora.nombre,
        sigla_emisor: siglaEmisor,
        area_destinataria_id: doc.area_destinataria_id,
        area_destinataria_codigo: areaDestinataria?.codigo ?? null,
        area_destinataria_nombre: areaDestinataria?.nombre ?? null,
        expediente_id: doc.expediente_id,
        expediente_cut: cutExpediente,
        asunto: doc.asunto,
        referencia: doc.referencia,
        anio_fiscal: anioFiscal,
        numero_correlativo: numeroCorrelativo,
        numero_documento: numeroDocumento,
        preparado_por: actor.idUsuario,
        preparado_por_nombre: actor.nombreCompleto,
        preparado_en: preparadoEnIso,
        sha256_contenido: sha256Contenido,
        sha256_pdf_preparado: sha256Pdf,
        huella_peticion_idempotencia: huellaPeticion,
      };

      // Congelar en almacenamiento durable (si falla, lanza error y PostgreSQL revierte el correlativo)
      const almacenRes = await this.storage.guardarPreparadoCongelado({
        documento_interno_id: id,
        contenidoCongelado,
        pdfBytes,
      });
      artefactosCongeladosEscritos = true;

      // 10. Registrar transición oficial a PENDIENTE_FIRMA en PostgreSQL (sin firma ni emisión ni CVD)
      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'PENDIENTE_FIRMA',
                anio_fiscal = $1::smallint,
                numero_correlativo = $2::integer,
                sigla_emisor = $3,
                numero_documento = $4,
                clave_idempotencia = $5,
                sha256_preliminar = $6,
                actualizado_en = now()
          WHERE documento_interno_id = $7::uuid`,
        [
          anioFiscal,
          numeroCorrelativo,
          siglaEmisor,
          numeroDocumento,
          claveEfectiva,
          almacenRes.sha256Pdf,
          id,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria,
           correlation_id,
           usuario_id,
           esquema,
           tabla,
           operacion,
           datos_antes,
           datos_despues,
           fecha_hora
         ) VALUES (
           gen_random_uuid(),
           gen_random_uuid(),
           $1::uuid,
           'sigd_doc',
           'documento_interno',
           'UPDATE',
           $2::jsonb,
           $3::jsonb,
           now()
         )`,
        [
          actor.idUsuario,
          JSON.stringify({
            documento_interno_id: id,
            estado_anterior: 'BORRADOR',
            sha256_contenido_previo: doc.sha256_preliminar,
          }),
          JSON.stringify({
            documento_interno_id: id,
            estado_nuevo: 'PENDIENTE_FIRMA',
            plantilla_codigo: plantillaCodigoDoc,
            plantilla_version: plantillaVersionDoc,
            numero_documento: numeroDocumento,
            numero_correlativo: numeroCorrelativo,
            anio_fiscal: anioFiscal,
            sigla_emisor: siglaEmisor,
            clave_idempotencia: claveEfectiva,
            huella_peticion_idempotencia: huellaPeticion,
            sha256_contenido: sha256Contenido,
            sha256_pdf_preparado: almacenRes.sha256Pdf,
            clave_s3_pdf: almacenRes.claveS3Pdf,
            clave_s3_json: almacenRes.claveS3Json,
            fuente_autoridad: compFirma.fuente_politica,
          }),
        ],
      );

      await cliente.query('COMMIT');

      const dtoFinal = await this.obtenerBorradorPorId(pool, actor, id);
      return { ...dtoFinal, idempotente: false };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (artefactosCongeladosEscritos) {
        await this.storage.eliminarPreparadoCompensatorio(id).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Obtiene un documento interno por identificador, verificando alcance de lectura e integridad.
   */
  public async obtenerBorradorPorId(
    pool: Pool,
    actor: ActorDocuCore,
    id: string,
  ): Promise<MemorandoInstitucionalDto> {
    const resM60 = await pool.query<{ existe: string | null; tiene_m64?: boolean }>(
      `SELECT to_regclass('sigd_doc.entrega_documento_interno')::text AS existe,
              EXISTS (
                SELECT 1
                  FROM information_schema.columns
                 WHERE table_schema = 'sigd_doc'
                   AND table_name = 'documento_interno'
                   AND column_name = 'plantilla_codigo'
              ) AS tiene_m64`,
    );
    const tieneM60 = Boolean(resM60.rows[0]?.existe);
    const tieneM64 = Boolean(resM60.rows[0]?.tiene_m64);

    const res = await pool.query<{
      documento_interno_id: string;
      tipo_documental_id: string;
      tipo_documental_codigo: string;
      tipo_documental_nombre: string;
      plantilla_codigo: string | null;
      plantilla_version: number | null;
      area_emisora_id: string;
      area_emisora_nombre: string;
      area_emisora_codigo: string;
      sigla_emisor: string | null;
      sigla_area_propuesta: string | null;
      sigla_aprobada_oficial: boolean | null;
      sigla_observaciones: string | null;
      area_destinataria_id: string;
      area_destinataria_nombre: string;
      area_destinataria_codigo: string;
      expediente_id: string | null;
      expediente_cut: string | null;
      asunto: string;
      referencia: string | null;
      creado_por: string;
      creado_por_nombre: string | null;
      emitido_por: string | null;
      estado: string;
      creado_en: string;
      actualizado_en: string;
      emitido_en: string | null;
      firmado_en: string | null;
      anio_fiscal: number | null;
      numero_correlativo: number | null;
      numero_documento: string | null;
      clave_idempotencia: string | null;
      sha256_preliminar: string | null;
      sha256_firmado: string | null;
      cvd: string | null;
      estado_entrega: MemorandoInstitucionalDto['estado_entrega'];
      enviado_en: string | null;
      recibido_en: string | null;
      acuse_en: string | null;
    }>(
      `SELECT di.documento_interno_id::text,
              di.tipo_documental_id::text,
              td.codigo AS tipo_documental_codigo,
              td.nombre AS tipo_documental_nombre,
              ${tieneM64 ? 'di.plantilla_codigo, di.plantilla_version,' : 'NULL::text AS plantilla_codigo, NULL::smallint AS plantilla_version,'}
              di.area_emisora_id::text,
              ae.nombre AS area_emisora_nombre,
              ae.codigo AS area_emisora_codigo,
              di.sigla_emisor,
              sda.sigla_documental AS sigla_area_propuesta,
              sda.aprobado_oficial AS sigla_aprobada_oficial,
              sda.observaciones AS sigla_observaciones,
              di.area_destinataria_id::text,
              ad.nombre AS area_destinataria_nombre,
              ad.codigo AS area_destinataria_codigo,
              di.expediente_id::text,
              exp.codigo_expediente AS expediente_cut,
              di.asunto,
              di.referencia,
              di.creado_por::text,
              COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), cu.usuario) AS creado_por_nombre,
              di.emitido_por::text,
              di.estado,
              di.creado_en::text,
              di.actualizado_en::text,
              di.emitido_en::text,
              di.firmado_en::text,
              di.anio_fiscal,
              di.numero_correlativo,
              di.numero_documento,
              di.clave_idempotencia,
              di.sha256_preliminar,
              di.sha256_firmado,
              di.cvd
              ${
                tieneM60
                  ? ', ent.estado_entrega, ent.enviado_en::text AS enviado_en, ent.recibido_en::text AS recibido_en, ent.acuse_en::text AS acuse_en'
                  : ', NULL::text AS estado_entrega, NULL::text AS enviado_en, NULL::text AS recibido_en, NULL::text AS acuse_en'
              }
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
    LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = di.area_emisora_id
    LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = di.creado_por
    LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_tra.expediente exp ON exp.expediente_id = di.expediente_id
    ${tieneM60 ? 'LEFT JOIN sigd_doc.entrega_documento_interno ent ON ent.documento_interno_id = di.documento_interno_id' : ''}
        WHERE di.documento_interno_id = $1::uuid`,
      [id],
    );

    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Memorando institucional no encontrado.' });
    }

    const doc = res.rows[0];

    if (doc.tipo_documental_codigo === 'RES') {
      await this.resolucionesService.verificarAccesoLecturaRes(pool, actor, id, doc.area_emisora_id);
    } else {
      let areaRevisionDoc = doc.area_destinataria_id;
      if (doc.tipo_documental_codigo === 'INF') {
        const detInf = await this.informesService.obtenerDetalleYHistorial(pool, id);
        if (detInf.detalle?.unidad_revision_area_id) {
          areaRevisionDoc = detInf.detalle.unidad_revision_area_id;
        }
      }
      const compRevisar = await evaluarCompetenciaDocumental(pool, actor, {
        areaEmisoraId: doc.area_emisora_id,
        areaDestinatariaId: areaRevisionDoc,
        estadoDocumento: doc.estado,
        creadoPor: doc.creado_por,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'REVISAR',
      });

      if (!compRevisar.autorizado) {
        const esVerificadorConst =
          doc.tipo_documental_codigo === 'CONST' &&
          (await this.constanciasService.actorPerteneceAVerificacionConstancia(pool, actor, id));
        if (!esVerificadorConst) {
          throw new ForbiddenError({
            code: compRevisar.codigoDenegacion ?? 'BORRADOR_RESTRINGIDO_UNIDAD',
            detail: compRevisar.motivoDenegacion ?? 'No posee acceso para revisar este documento interno.',
          });
        }
      }
    }

    let cuerpo = '';
    let contenidoEstructurado: ContenidoEstructuradoDoc | null = null;
    let remitenteCargo: string | null = null;
    let remitenteNombre: string | null = null;
    let destinatarioCargo: string | null = null;
    let destinatarioNombre: string | null = null;
    let plantillaCodigo = doc.plantilla_codigo ?? undefined;
    let plantillaVersion = doc.plantilla_version ?? undefined;
    let datosNsp: DatosPlantillaNspDto | null = null;
    let datosOficio: DatosOficioDto | null = null;
    let datosConstancia: DatosConstanciaDto | null = null;
    let datosResolucion: DatosResolucionInstitucionalDto | null = null;
    let datosInforme: DatosInformeTecnicoDto | null = null;
    let sha256Contenido: string | null = doc.sha256_preliminar;

    if (doc.estado === 'BORRADOR' && doc.tipo_documental_codigo === 'CERT_ESTUDIOS') {
      cuerpo = doc.referencia ?? doc.asunto;
      sha256Contenido = null;
    } else if (doc.estado === 'BORRADOR' || doc.estado === 'PENDIENTE_REVISION') {
      const contenido = await this.storage.obtenerContenido(id, doc.sha256_preliminar);
      if (contenido) {
        cuerpo = contenido.cuerpo;
        contenidoEstructurado = contenido.contenido_estructurado ?? null;
        remitenteCargo = contenido.remitente_cargo ?? null;
        remitenteNombre = contenido.remitente_nombre ?? null;
        destinatarioCargo = contenido.destinatario_cargo ?? null;
        destinatarioNombre = contenido.destinatario_nombre ?? null;
        plantillaCodigo = plantillaCodigo ?? contenido.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT;
        plantillaVersion = plantillaVersion ?? contenido.plantilla_version ?? 1;
        datosNsp = contenido.datos_nsp ?? null;
        datosOficio = contenido.datos_oficio ?? null;
        datosConstancia = contenido.datos_constancia ?? null;
        datosResolucion = contenido.datos_resolucion ?? null;
        datosInforme = contenido.datos_informe ?? null;
      }
    } else {
      const congelado = await this.storage.obtenerContenidoPreparado(id);
      if (
        doc.sha256_preliminar &&
        congelado.sha256_pdf_preparado.toLowerCase() !== doc.sha256_preliminar.toLowerCase()
      ) {
        throw new AppError({
          status: 500,
          code: 'INTEGRIDAD_DOCUMENTO_CONGELADO_COMPROMETIDA',
          message: 'El manifiesto congelado no coincide con la huella PDF registrada en PostgreSQL.',
        });
      }
      cuerpo = congelado.cuerpo;
      contenidoEstructurado = congelado.contenido_estructurado ?? null;
      remitenteCargo = congelado.remitente_cargo ?? null;
      remitenteNombre = congelado.remitente_nombre ?? null;
      destinatarioCargo = congelado.destinatario_cargo ?? null;
      destinatarioNombre = congelado.destinatario_nombre ?? null;
      plantillaCodigo = plantillaCodigo ?? congelado.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT;
      plantillaVersion = plantillaVersion ?? congelado.plantilla_version ?? 1;
      datosNsp = congelado.datos_nsp ?? null;
      datosOficio = congelado.datos_oficio ?? null;
      datosConstancia = congelado.datos_constancia ?? null;
      datosResolucion = congelado.datos_resolucion ?? null;
      datosInforme = congelado.datos_informe ?? null;
      sha256Contenido = congelado.sha256_contenido;
    }

    const oficioExtra =
      doc.tipo_documental_codigo === 'OFI'
        ? await this.oficiosService.obtenerDetalleYHistorial(pool, id)
        : null;
    const constanciaExtra =
      doc.tipo_documental_codigo === 'CONST'
        ? await this.constanciasService.obtenerDetalleYHistorial(pool, actor, id)
        : null;
    const resolucionExtra =
      doc.tipo_documental_codigo === 'RES'
        ? await this.resolucionesService.obtenerDetalleYHistorial(pool, actor, id)
        : null;
    const informeExtra =
      doc.tipo_documental_codigo === 'INF'
        ? await this.informesService.obtenerDetalleYHistorial(pool, id)
        : null;

    return {
      ...doc,
      plantilla_codigo: plantillaCodigo ?? PLANTILLA_MEMORANDO_DEFAULT,
      plantilla_version: plantillaVersion ?? 1,
      datos_nsp: datosNsp,
      datos_oficio: datosOficio,
      oficio_detalle: oficioExtra?.detalle ?? null,
      oficio_historial: oficioExtra?.historial ?? undefined,
      datos_constancia: datosConstancia,
      constancia_detalle: constanciaExtra?.detalle ?? null,
      constancia_historial: constanciaExtra?.historial ?? undefined,
      datos_resolucion: datosResolucion,
      resolucion_detalle: resolucionExtra?.detalle ?? null,
      resolucion_historial: resolucionExtra?.historial ?? undefined,
      datos_informe: datosInforme,
      informe_detalle: informeExtra?.detalle ?? null,
      informe_historial: informeExtra?.historial ?? undefined,
      sigla_aprobada_oficial: doc.sigla_aprobada_oficial === true,
      cuerpo,
      contenido_estructurado: contenidoEstructurado,
      remitente_cargo: remitenteCargo,
      remitente_nombre: remitenteNombre,
      destinatario_cargo: destinatarioCargo,
      destinatario_nombre: destinatarioNombre,
      sha256_contenido: sha256Contenido,
      estado: doc.estado as MemorandoInstitucionalDto['estado'],
    };
  }

  /**
   * Lista los documentos internos según el alcance autorizado del actor institucional,
   * soportando filtros opcionales por tipo documental, alcance de expediente o búsqueda por CUT/asunto.
   */
  public async listarMemorandos(
    pool: Pool,
    actor: ActorDocuCore,
    opciones: {
      estado?: string;
      tipo_documental_codigo?: string;
      alcance?: 'TODOS' | 'AUTONOMOS' | 'EXPEDIENTE';
      expediente_id?: string;
      q?: string;
      limite?: number;
      offset?: number;
    } = {},
  ): Promise<{ total: number; registros: MemorandoInstitucionalDto[] }> {
    const limite = Math.min(Math.max(1, opciones.limite ?? 50), 100);
    const offset = Math.max(0, opciones.offset ?? 0);
    const unidadesActor = await obtenerUnidadesVigentesActor(pool, actor);
    const areasUsuario = Array.from(unidadesActor);

    const resM60 = await pool.query<{
      existe: string | null;
      tiene_m64?: boolean;
      tiene_m72?: boolean;
      tiene_m73?: boolean;
      tiene_m74?: boolean;
    }>(
      `SELECT to_regclass('sigd_doc.entrega_documento_interno')::text AS existe,
              EXISTS (
                SELECT 1
                  FROM information_schema.columns
                 WHERE table_schema = 'sigd_doc'
                   AND table_name = 'documento_interno'
                   AND column_name = 'plantilla_codigo'
              ) AS tiene_m64,
              to_regclass('sigd_doc.constancia_verificacion_area')::text IS NOT NULL AS tiene_m72,
              to_regclass('sigd_doc.resolucion_institucional_detalle')::text IS NOT NULL AS tiene_m73,
              to_regclass('sigd_doc.informe_tecnico_detalle')::text IS NOT NULL AS tiene_m74`,
    );
    const tieneM60 = Boolean(resM60.rows[0]?.existe);
    const tieneM64 = Boolean(resM60.rows[0]?.tiene_m64);
    const tieneM72 = Boolean(resM60.rows[0]?.tiene_m72);
    const tieneM73 = Boolean(resM60.rows[0]?.tiene_m73);
    const tieneM74 = Boolean(resM60.rows[0]?.tiene_m74);

    const esSoloAuditorOCiudadano =
      actor.contexto !== 'INSTITUCIONAL' ||
      (actor.roles.length > 0 && actor.roles.every((r) => r.toUpperCase() === 'CIUDADANO')) ||
      Boolean(
        actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
          !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
      );

    const paramsFiltro: unknown[] = [actor.idUsuario];
    let filtroAreaSql = 'di.creado_por = $1::uuid';

    if (areasUsuario.length > 0) {
      paramsFiltro.push(areasUsuario);
      const areasParamIdx = paramsFiltro.length;
      const constVerifOr = tieneM72
        ? ` OR EXISTS (SELECT 1 FROM sigd_doc.constancia_verificacion_area cva WHERE cva.documento_interno_id = di.documento_interno_id AND cva.area_competente_id = ANY($${areasParamIdx}::uuid[]))`
        : '';
      const resRevOr = tieneM73
        ? ` OR (td.codigo = 'RES' AND rid.unidad_revision_area_id = ANY($${areasParamIdx}::uuid[]))`
        : '';
      const infRevOr = tieneM74
        ? ` OR (td.codigo = 'INF' AND infd.unidad_revision_area_id = ANY($${areasParamIdx}::uuid[]))`
        : '';
      filtroAreaSql = `(di.creado_por = $1::uuid OR di.area_emisora_id = ANY($${areasParamIdx}::uuid[]) OR (di.estado = 'EMITIDO' AND di.area_destinataria_id = ANY($${areasParamIdx}::uuid[]))${constVerifOr}${resRevOr}${infRevOr})`;
    }

    const filtrosExtra: string[] = [];
    if (tieneM73) {
      if (esSoloAuditorOCiudadano || areasUsuario.length === 0 || actor.roles.length === 0) {
        filtrosExtra.push(`td.codigo <> 'RES'`);
      } else {
        paramsFiltro.push(areasUsuario);
        const idxAreasRes = paramsFiltro.length;
        paramsFiltro.push(actor.roles.map((r) => r.toUpperCase()));
        const idxRolesRes = paramsFiltro.length;
        filtrosExtra.push(
          `(td.codigo <> 'RES' OR EXISTS (
             SELECT 1
               FROM sigd_doc.politica_documental_unidad pres
              WHERE pres.tipo_documental_id = di.tipo_documental_id
                AND pres.vigente = true
                AND jsonb_array_length(pres.roles_permitidos) > 0
                AND EXISTS (
                  SELECT 1
                    FROM jsonb_array_elements_text(pres.roles_permitidos) pr(r)
                   WHERE UPPER(pr.r) = ANY($${idxRolesRes}::text[])
                )
                AND (
                  (pres.accion = 'REDACTAR' AND pres.area_id = di.area_emisora_id AND di.area_emisora_id = ANY($${idxAreasRes}::uuid[]))
                  OR
                  (pres.accion = 'REVISAR' AND pres.area_id = COALESCE(rid.unidad_revision_area_id, di.area_emisora_id) AND COALESCE(rid.unidad_revision_area_id, di.area_emisora_id) = ANY($${idxAreasRes}::uuid[]))
                )
           ))`,
        );
      }
    }
    if (opciones.estado) {
      paramsFiltro.push(opciones.estado);
      filtrosExtra.push(`di.estado = $${paramsFiltro.length}`);
    }
    if (opciones.tipo_documental_codigo) {
      paramsFiltro.push(opciones.tipo_documental_codigo.trim().toUpperCase());
      filtrosExtra.push(`td.codigo = $${paramsFiltro.length}`);
    }
    if (opciones.alcance === 'AUTONOMOS') {
      filtrosExtra.push(`di.expediente_id IS NULL`);
    } else if (opciones.alcance === 'EXPEDIENTE') {
      filtrosExtra.push(`di.expediente_id IS NOT NULL`);
    }
    if (opciones.expediente_id) {
      paramsFiltro.push(opciones.expediente_id);
      filtrosExtra.push(`di.expediente_id = $${paramsFiltro.length}::uuid`);
    }
    if (opciones.q && opciones.q.trim().length > 0) {
      paramsFiltro.push(`%${opciones.q.trim()}%`);
      filtrosExtra.push(
        `(di.asunto ILIKE $${paramsFiltro.length} OR COALESCE(di.numero_documento, '') ILIKE $${paramsFiltro.length} OR COALESCE(exp.codigo_expediente, '') ILIKE $${paramsFiltro.length})`,
      );
    }

    const whereExtraSql = filtrosExtra.length > 0 ? `AND ${filtrosExtra.join(' AND ')}` : '';

    const sqlConteo = `
      SELECT count(*) AS total
        FROM sigd_doc.documento_interno di
        JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
   LEFT JOIN sigd_tra.expediente exp ON exp.expediente_id = di.expediente_id
   ${tieneM73 ? 'LEFT JOIN sigd_doc.resolucion_institucional_detalle rid ON rid.documento_interno_id = di.documento_interno_id' : ''}
   ${tieneM74 ? 'LEFT JOIN sigd_doc.informe_tecnico_detalle infd ON infd.documento_interno_id = di.documento_interno_id' : ''}
       WHERE ${filtroAreaSql} ${whereExtraSql}
    `;

    const paramsConsulta = [...paramsFiltro, limite, offset];
    const limiteIdx = paramsFiltro.length + 1;
    const offsetIdx = paramsFiltro.length + 2;

    const sqlConsulta = `
      SELECT di.documento_interno_id::text,
              di.tipo_documental_id::text,
              td.codigo AS tipo_documental_codigo,
              td.nombre AS tipo_documental_nombre,
              ${tieneM64 ? 'di.plantilla_codigo, di.plantilla_version,' : 'NULL::text AS plantilla_codigo, NULL::smallint AS plantilla_version,'}
              di.area_emisora_id::text,
              ae.nombre AS area_emisora_nombre,
              ae.codigo AS area_emisora_codigo,
              di.sigla_emisor,
              sda.sigla_documental AS sigla_area_propuesta,
              sda.aprobado_oficial AS sigla_aprobada_oficial,
              sda.observaciones AS sigla_observaciones,
              di.area_destinataria_id::text,
              ad.nombre AS area_destinataria_nombre,
              ad.codigo AS area_destinataria_codigo,
              di.expediente_id::text,
              exp.codigo_expediente AS expediente_cut,
              di.asunto,
              di.referencia,
              di.creado_por::text,
              COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), cu.usuario) AS creado_por_nombre,
              di.emitido_por::text,
              di.estado,
              di.creado_en::text,
              di.actualizado_en::text,
              di.emitido_en::text,
              di.firmado_en::text,
              di.anio_fiscal,
              di.numero_correlativo,
              di.numero_documento,
              di.clave_idempotencia,
              di.sha256_preliminar,
              di.sha256_firmado,
              di.cvd
              ${
                tieneM60
                  ? ', ent.estado_entrega, ent.enviado_en::text AS enviado_en, ent.recibido_en::text AS recibido_en, ent.acuse_en::text AS acuse_en'
                  : ', NULL::text AS estado_entrega, NULL::text AS enviado_en, NULL::text AS recibido_en, NULL::text AS acuse_en'
              }
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
    LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = di.area_emisora_id
    LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = di.creado_por
    LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_tra.expediente exp ON exp.expediente_id = di.expediente_id
    ${tieneM73 ? 'LEFT JOIN sigd_doc.resolucion_institucional_detalle rid ON rid.documento_interno_id = di.documento_interno_id' : ''}
    ${tieneM74 ? 'LEFT JOIN sigd_doc.informe_tecnico_detalle infd ON infd.documento_interno_id = di.documento_interno_id' : ''}
    ${tieneM60 ? 'LEFT JOIN sigd_doc.entrega_documento_interno ent ON ent.documento_interno_id = di.documento_interno_id' : ''}
        WHERE ${filtroAreaSql} ${whereExtraSql}
        ORDER BY di.actualizado_en DESC
        LIMIT $${limiteIdx} OFFSET $${offsetIdx}
    `;

    const [resConteo, resRows] = await Promise.all([
      pool.query<{ total: string }>(sqlConteo, paramsFiltro),
      pool.query(sqlConsulta, paramsConsulta),
    ]);

    const total = parseInt(resConteo.rows[0]?.total ?? '0', 10);
    const registros: MemorandoInstitucionalDto[] = resRows.rows.map((row) => ({
      ...row,
      plantilla_codigo: row.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT,
      plantilla_version: row.plantilla_version ?? 1,
      sigla_aprobada_oficial: row.sigla_aprobada_oficial === true,
      estado: row.estado as MemorandoInstitucionalDto['estado'],
    }));

    return { total, registros };
  }

  /**
   * Genera la vista previa A4 en estado BORRADOR, o devuelve el PDF congelado si ya fue preparado/consolidado.
   */
  public async generarVistaPreviaPdf(
    pool: Pool,
    actor: ActorDocuCore,
    id: string,
  ): Promise<Buffer> {
    const doc = await this.obtenerBorradorPorId(pool, actor, id);

    if (doc.tipo_documental_codigo === 'CERT_ESTUDIOS') {
      const certSvc = new CertificadoEstudiosService();
      const pdfCert = await certSvc.obtenerPdfPorDocumentoInterno(pool, actor, id);
      return pdfCert.buffer;
    }

    if ((doc.estado === 'FIRMADO' || doc.estado === 'EMITIDO') && doc.sha256_firmado) {
      try {
        return await this.storage.obtenerPdfFirmado(id, doc.sha256_firmado);
      } catch (err) {
        if (!(err instanceof AppError && err.code === 'PDF_FIRMADO_NO_ENCONTRADO')) {
          throw err;
        }
      }
    }

    if (doc.estado !== 'BORRADOR' && doc.estado !== 'PENDIENTE_REVISION' && doc.sha256_preliminar) {
      return await this.storage.obtenerPdfPreparado(id, doc.sha256_preliminar);
    }

    const configTipo = await obtenerConfiguracionTipoPorCodigoOId(pool, doc.tipo_documental_codigo);

    return await this.pdfService.generarVistaPreviaA4({
      documento_interno_id: doc.documento_interno_id,
      tipo_documental_codigo: doc.tipo_documental_codigo,
      plantilla_codigo: doc.plantilla_codigo ?? PLANTILLA_MEMORANDO_DEFAULT,
      plantilla_version: doc.plantilla_version ?? 1,
      datos_nsp: doc.datos_nsp ?? null,
      datos_oficio: doc.datos_oficio ?? null,
      datos_constancia: doc.datos_constancia ?? null,
      constancia_detalle: doc.constancia_detalle ?? null,
      datos_resolucion: doc.datos_resolucion ?? null,
      resolucion_detalle: doc.resolucion_detalle ?? null,
      datos_informe: doc.datos_informe ?? null,
      informe_detalle: doc.informe_detalle ?? null,
      version_documental:
        doc.resolucion_detalle?.version_documental ??
        doc.informe_detalle?.version_documental ??
        doc.constancia_detalle?.version_documental ??
        1,
      codigo_trazabilidad:
        doc.oficio_detalle?.codigo_trazabilidad ??
        doc.constancia_detalle?.codigo_trazabilidad ??
        doc.resolucion_detalle?.codigo_trazabilidad ??
        doc.informe_detalle?.codigo_trazabilidad ??
        null,
      titulo_documento: configTipo?.prefijo_titulo_pdf ?? 'MEMORANDO',
      subtitulo_documento: configTipo?.subtitulo_pdf ?? 'DOCUMENTO INTERNO',
      firma_requerida: configTipo?.firma_requerida ?? true,
      asunto: doc.asunto,
      referencia: doc.referencia,
      cuerpo: doc.cuerpo ?? '',
      contenido_estructurado: doc.contenido_estructurado ?? null,
      area_emisora_nombre: doc.area_emisora_nombre,
      area_emisora_codigo: doc.area_emisora_codigo,
      sigla_emisor: doc.sigla_emisor,
      area_destinataria_nombre: doc.area_destinataria_nombre,
      area_destinataria_codigo: doc.area_destinataria_codigo,
      remitente_cargo: doc.remitente_cargo,
      remitente_nombre: doc.remitente_nombre,
      destinatario_cargo: doc.destinatario_cargo,
      destinatario_nombre: doc.destinatario_nombre,
      expediente_cut: doc.expediente_cut,
      creado_en: doc.creado_en,
      usuario_creador: doc.creado_por_nombre,
    });
  }

  /**
   * Genera una vista previa A4 en tiempo real (sin estado) a partir del contenido no guardado del editor.
   * No crea registros en PostgreSQL, no escribe en MinIO ni consume correlativos.
   */
  public async generarVistaPreviaPdfEnVivo(
    pool: Pool,
    actor: ActorDocuCore,
    datos: {
      documento_interno_id?: string | null;
      tipo_documental_codigo?: string;
      plantilla_codigo?: string;
      datos_nsp?: DatosPlantillaNspDto | null;
      datos_oficio?: DatosOficioDto | null;
      datos_constancia?: Partial<DatosConstanciaDto> | null;
      datos_resolucion?: Partial<DatosResolucionInstitucionalDto> | null;
      datos_informe?: Partial<DatosInformeTecnicoDto> | null;
      area_emisora_id: string;
      area_destinataria_id?: string | null;
      expediente_id?: string | null;
      asunto?: string;
      referencia?: string | null;
      cuerpo?: string;
      contenido_estructurado?: ContenidoEstructuradoDoc | null;
      remitente_cargo?: string | null;
      remitente_nombre?: string | null;
      destinatario_cargo?: string | null;
      destinatario_nombre?: string | null;
    },
  ): Promise<Buffer> {
    const codigoTipo = (datos.tipo_documental_codigo ?? 'MEM').trim().toUpperCase();
    const configTipo = await obtenerConfiguracionTipoPorCodigoOId(pool, codigoTipo);
    if (!configTipo || !configTipo.vigente) {
      throw new ValidationError({
        invalidParams: [
          { name: 'tipo_documental_codigo', reason: `El tipo documental '${codigoTipo}' no existe o no está vigente.` },
        ],
      });
    }

    if (!admiteTablasTipoDocumental(configTipo.codigo) && contieneTablasEnContenido(datos.contenido_estructurado)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'contenido_estructurado',
            reason: `El tipo documental ${configTipo.codigo} no admite tablas en el cuerpo.`,
          },
        ],
      });
    }

    let docExistente: MemorandoInstitucionalDto | null = null;
    if (datos.documento_interno_id) {
      docExistente = await this.obtenerBorradorPorId(pool, actor, datos.documento_interno_id);
      if (
        docExistente.estado !== 'BORRADOR' &&
        docExistente.estado !== 'PENDIENTE_REVISION' &&
        docExistente.sha256_preliminar
      ) {
        return await this.storage.obtenerPdfPreparado(docExistente.documento_interno_id, docExistente.sha256_preliminar);
      }
    } else {
      const pol = await evaluarPoliticaDocumentalUnidad(pool, actor, {
        areaEmisoraId: datos.area_emisora_id,
        tipoDocumentalCodigo: configTipo.codigo,
        accion: 'REDACTAR',
      });
      if (!pol.autorizado) {
        throw new ForbiddenError({
          code: pol.codigo_denegacion ?? 'AREA_EMISORA_NO_AUTORIZADA',
          detail: pol.motivo_denegacion ?? 'No autorizado para previsualizar documentos en esta unidad.',
        });
      }
    }

    const idsAreas = [datos.area_emisora_id];
    if (datos.area_destinataria_id) {
      idsAreas.push(datos.area_destinataria_id);
    }
    const resAreas = await pool.query<{ area_id: string; codigo: string; nombre: string }>(
      `SELECT area_id::text, codigo, nombre FROM sigd_org.area WHERE area_id = ANY($1::uuid[])`,
      [idsAreas],
    );
    const areaEmisora = resAreas.rows.find((a) => a.area_id === datos.area_emisora_id);
    if (!areaEmisora) {
      throw new ValidationError({
        invalidParams: [{ name: 'area_emisora_id', reason: 'Área emisora no encontrada.' }],
      });
    }
    const areaDestinataria = datos.area_destinataria_id
      ? resAreas.rows.find((a) => a.area_id === datos.area_destinataria_id)
      : undefined;

    let cutExpediente = docExistente?.expediente_cut ?? null;
    if (datos.expediente_id) {
      const resExp = await pool.query<{ codigo_expediente: string }>(
        `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
        [datos.expediente_id],
      );
      cutExpediente = resExp.rows[0]?.codigo_expediente ?? null;
    } else if (datos.expediente_id === null) {
      cutExpediente = null;
    }

    const plantillaSolicitada = datos.plantilla_codigo ?? docExistente?.plantilla_codigo;
    const plantillaResuelta = await resolverPlantillaDocumentalPermitida(
      pool,
      configTipo,
      plantillaSolicitada,
    );
    if (
      plantillaResuelta.codigo !== PLANTILLA_MEMORANDO_NSP_V1 &&
      tieneDatosNspCompletosOParciales(datos.datos_nsp)
    ) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'datos_nsp',
            reason: 'Los datos específicos NSP solo están permitidos en la plantilla MEMORANDO_NSP_A4_V1.',
          },
        ],
      });
    }
    const datosNspEfectivos =
      plantillaResuelta.codigo === PLANTILLA_MEMORANDO_NSP_V1
        ? (datos.datos_nsp !== undefined ? datos.datos_nsp : (docExistente?.datos_nsp ?? null))
        : null;

    const cuerpoEfectivo =
      datos.cuerpo && datos.cuerpo.trim().length > 0
        ? datos.cuerpo
        : extraerTextoPlanoDeContenidoEstructurado(datos.contenido_estructurado);

    return await this.pdfService.generarVistaPreviaA4({
      documento_interno_id: docExistente?.documento_interno_id ?? '00000000-vista-previa',
      tipo_documental_codigo: configTipo.codigo,
      plantilla_codigo: plantillaResuelta.codigo,
      plantilla_version: plantillaResuelta.version,
      datos_nsp: datosNspEfectivos,
      datos_oficio: datos.datos_oficio ?? docExistente?.datos_oficio ?? null,
      datos_constancia: (datos.datos_constancia as DatosConstanciaDto | null | undefined) ?? docExistente?.datos_constancia ?? null,
      constancia_detalle: docExistente?.constancia_detalle ?? null,
      datos_resolucion: (datos.datos_resolucion as DatosResolucionInstitucionalDto | null | undefined) ?? docExistente?.datos_resolucion ?? null,
      resolucion_detalle: docExistente?.resolucion_detalle ?? null,
      datos_informe: (datos.datos_informe as Partial<DatosInformeTecnicoDto> | null | undefined) ?? docExistente?.datos_informe ?? null,
      informe_detalle: docExistente?.informe_detalle ?? null,
      version_documental:
        docExistente?.resolucion_detalle?.version_documental ??
        docExistente?.informe_detalle?.version_documental ??
        docExistente?.constancia_detalle?.version_documental ??
        1,
      codigo_trazabilidad:
        docExistente?.oficio_detalle?.codigo_trazabilidad ??
        docExistente?.constancia_detalle?.codigo_trazabilidad ??
        docExistente?.resolucion_detalle?.codigo_trazabilidad ??
        docExistente?.informe_detalle?.codigo_trazabilidad ??
        null,
      titulo_documento: configTipo.prefijo_titulo_pdf,
      subtitulo_documento: configTipo.subtitulo_pdf,
      firma_requerida: configTipo.firma_requerida,
      asunto: datos.asunto ?? '',
      referencia: datos.referencia ?? null,
      cuerpo: cuerpoEfectivo,
      contenido_estructurado: datos.contenido_estructurado ?? null,
      area_emisora_nombre: areaEmisora.nombre,
      area_emisora_codigo: areaEmisora.codigo,
      sigla_emisor: docExistente?.sigla_emisor ?? null,
      area_destinataria_nombre:
        areaDestinataria?.nombre ??
        (['OFI', 'CONST', 'RES'].includes(configTipo.codigo) ? null : 'UNIDAD DESTINATARIA POR SELECCIONAR'),
      area_destinataria_codigo:
        areaDestinataria?.codigo ?? (['OFI', 'CONST', 'RES'].includes(configTipo.codigo) ? null : 'DEST'),
      remitente_cargo: datos.remitente_cargo ?? null,
      remitente_nombre: datos.remitente_nombre ?? null,
      destinatario_cargo: datos.destinatario_cargo ?? null,
      destinatario_nombre: datos.destinatario_nombre ?? null,
      expediente_cut: cutExpediente,
      creado_en: docExistente?.creado_en ?? new Date().toISOString(),
      usuario_creador: actor.nombreCompleto,
    });
  }

  /**
   * Consolida y emite documentos que NO requieren firma digital ni numeración correlativa (ej. Proveído).
   */
  public async consolidarSinFirma(
    pool: Pool,
    actor: ActorDocuCore,
    id: string,
    opciones: { sha256_esperado?: string | null; clave_idempotencia?: string | null } = {},
  ): Promise<MemorandoInstitucionalDto> {
    const claveEfectiva = opciones.clave_idempotencia?.trim() || null;
    const cliente = await pool.connect();
    let artefactosEscritos = false;

    try {
      await cliente.query('BEGIN');

      const resDoc = await cliente.query<{
        documento_interno_id: string;
        tipo_documental_id: string;
        tipo_documental_codigo: string;
        area_emisora_id: string;
        area_destinataria_id: string;
        expediente_id: string | null;
        asunto: string;
        referencia: string | null;
        creado_por: string;
        estado: string;
        clave_idempotencia: string | null;
        sha256_preliminar: string | null;
        creado_en: string;
      }>(
        `SELECT di.documento_interno_id::text, di.tipo_documental_id::text, td.codigo AS tipo_documental_codigo,
                di.area_emisora_id::text, di.area_destinataria_id::text, di.expediente_id::text,
                di.asunto, di.referencia, di.creado_por::text, di.estado,
                di.clave_idempotencia, di.sha256_preliminar, di.creado_en::text
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
          WHERE di.documento_interno_id = $1::uuid
          FOR UPDATE OF di`,
        [id],
      );

      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Documento institucional no encontrado.' });
      }
      const doc = resDoc.rows[0];

      const configTipo = await obtenerConfiguracionTipoPorCodigoOId(cliente, doc.tipo_documental_codigo);
      if (!configTipo || !configTipo.es_operativo) {
        throw new AppError({
          status: 422,
          code: 'TIPO_DOCUMENTAL_NO_OPERATIVO',
          message: `El tipo documental ${doc.tipo_documental_codigo} no está operativo para consolidación.`,
        });
      }
      if (configTipo.firma_requerida || configTipo.requiere_numeracion) {
        throw new AppError({
          status: 422,
          code: 'TIPO_EXIGE_FIRMA_Y_NUMERACION',
          message: `El tipo documental ${doc.tipo_documental_codigo} exige numeración oficial y firma digital. Utilice el flujo de preparación y firma.`,
        });
      }

      if (claveEfectiva && doc.clave_idempotencia === claveEfectiva && doc.estado === 'EMITIDO') {
        await cliente.query('COMMIT');
        const dtoIdem = await this.obtenerBorradorPorId(pool, actor, id);
        return { ...dtoIdem, idempotente: true };
      }

      if (doc.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo un documento en BORRADOR puede consolidarse. Estado actual: ${doc.estado}.`,
        });
      }

      const polEmitir = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_documental_codigo,
        accion: 'EMITIR',
      });
      if (!polEmitir.autorizado) {
        throw new ForbiddenError({
          code: polEmitir.codigo_denegacion ?? 'SIN_FACULTAD_CONSOLIDACION',
          detail: polEmitir.motivo_denegacion ?? 'No autorizado para consolidar documentos sin firma en esta unidad.',
        });
      }

      const resAreas = await cliente.query<{ area_id: string; codigo: string; nombre: string; vigente: boolean }>(
        `SELECT area_id::text, codigo, nombre, vigente
           FROM sigd_org.area
          WHERE area_id IN ($1::uuid, $2::uuid)`,
        [doc.area_emisora_id, doc.area_destinataria_id],
      );
      const areaEmisora = resAreas.rows.find((a) => a.area_id === doc.area_emisora_id);
      const areaDestinataria = resAreas.rows.find((a) => a.area_id === doc.area_destinataria_id);
      if (!areaEmisora?.vigente || !areaDestinataria?.vigente) {
        throw new AppError({ status: 422, code: 'AREA_NO_VIGENTE', message: 'Área emisora o destinataria inactiva.' });
      }

      const contenidoBorrador = await this.storage.obtenerContenido(id, doc.sha256_preliminar);
      if (!contenidoBorrador || contenidoBorrador.cuerpo.trim().length < 10) {
        throw new AppError({ status: 422, code: 'CONTENIDO_INSUFICIENTE', message: 'El contenido está vacío.' });
      }
      if (
        opciones.sha256_esperado &&
        doc.sha256_preliminar &&
        opciones.sha256_esperado.toLowerCase() !== doc.sha256_preliminar.toLowerCase()
      ) {
        throw new ConflictError({ code: 'CONTENIDO_MODIFICADO_RECIENTEMENTE', message: 'El borrador cambió desde su lectura.' });
      }

      let cutExpediente: string | null = null;
      if (doc.expediente_id) {
        const resExp = await cliente.query<{ codigo_expediente: string }>(
          `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [doc.expediente_id],
        );
        cutExpediente = resExp.rows[0]?.codigo_expediente ?? null;
      }

      const fechaEmision = this.ahora();
      const pdfBytes = await this.pdfService.generarPdfConsolidadoSinFirmaA4({
        documento_interno_id: id,
        tipo_documental_codigo: doc.tipo_documental_codigo,
        titulo_documento: configTipo.prefijo_titulo_pdf,
        subtitulo_documento: configTipo.subtitulo_pdf,
        firma_requerida: false,
        asunto: doc.asunto,
        referencia: doc.referencia,
        cuerpo: contenidoBorrador.cuerpo,
        contenido_estructurado: contenidoBorrador.contenido_estructurado ?? null,
        area_emisora_nombre: areaEmisora.nombre,
        area_emisora_codigo: areaEmisora.codigo,
        area_destinataria_nombre: areaDestinataria?.nombre ?? null,
        area_destinataria_codigo: areaDestinataria?.codigo ?? null,
        remitente_cargo: contenidoBorrador.remitente_cargo ?? null,
        remitente_nombre: contenidoBorrador.remitente_nombre ?? null,
        destinatario_cargo: contenidoBorrador.destinatario_cargo ?? null,
        destinatario_nombre: contenidoBorrador.destinatario_nombre ?? null,
        expediente_cut: cutExpediente,
        creado_en: doc.creado_en,
        fecha_emision: fechaEmision,
      });

      const sha256Pdf = this.storage.calcularSha256Buffer(pdfBytes);
      const sha256Contenido = this.storage.calcularSha256(contenidoBorrador);
      const almacenRes = await this.storage.guardarPreparadoCongelado({
        documento_interno_id: id,
        contenidoCongelado: {
          ...contenidoBorrador,
          tipo_documental_id: doc.tipo_documental_id,
          tipo_documental_codigo: doc.tipo_documental_codigo,
          area_emisora_id: doc.area_emisora_id,
          area_emisora_codigo: areaEmisora.codigo,
          area_emisora_nombre: areaEmisora.nombre,
          sigla_emisor: 'SIN_SIGLA',
          area_destinataria_id: doc.area_destinataria_id,
          area_destinataria_codigo: areaDestinataria.codigo,
          area_destinataria_nombre: areaDestinataria.nombre,
          expediente_id: doc.expediente_id,
          expediente_cut: cutExpediente,
          asunto: doc.asunto,
          referencia: doc.referencia,
          anio_fiscal: fechaEmision.getFullYear(),
          numero_correlativo: 0,
          numero_documento: 'SIN_NUMERACION',
          preparado_por: actor.idUsuario,
          preparado_por_nombre: actor.nombreCompleto,
          preparado_en: fechaEmision.toISOString(),
          sha256_contenido: sha256Contenido,
          sha256_pdf_preparado: sha256Pdf,
          huella_peticion_idempotencia: claveEfectiva ?? sha256Pdf,
        },
        pdfBytes,
      });
      artefactosEscritos = true;

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'EMITIDO',
                emitido_por = $1::uuid,
                emitido_en = $2::timestamptz,
                clave_idempotencia = COALESCE($3, clave_idempotencia),
                sha256_preliminar = $4,
                actualizado_en = now()
          WHERE documento_interno_id = $5::uuid`,
        [actor.idUsuario, fechaEmision.toISOString(), claveEfectiva, almacenRes.sha256Pdf, id],
      );

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora
         ) VALUES (gen_random_uuid(), gen_random_uuid(), $1::uuid, 'sigd_doc', 'documento_interno', 'UPDATE', $2::jsonb, $3::jsonb, now())`,
        [
          actor.idUsuario,
          JSON.stringify({ documento_interno_id: id, estado_anterior: 'BORRADOR' }),
          JSON.stringify({
            documento_interno_id: id,
            estado_nuevo: 'EMITIDO',
            tipo_documental_codigo: doc.tipo_documental_codigo,
            sin_firma_por_politica: true,
            sha256_pdf: almacenRes.sha256Pdf,
            fuente_politica: polEmitir.fuente_politica,
          }),
        ],
      );

      await cliente.query('COMMIT');
      const dto = await this.obtenerBorradorPorId(pool, actor, id);
      return { ...dto, idempotente: false };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (artefactosEscritos) {
        await this.storage.eliminarPreparadoCompensatorio(id).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Retorna exclusivamente el binario del PDF preparado congelado (PENDIENTE_FIRMA o posterior),
   * validando permisos de revisión y verificación SHA-256 estricta.
   */
  public async obtenerPdfPreparado(
    pool: Pool,
    actor: ActorDocuCore,
    id: string,
  ): Promise<{ buffer: Buffer; numeroDocumento: string; sha256Pdf: string }> {
    const doc = await this.obtenerBorradorPorId(pool, actor, id);

    if (doc.estado === 'BORRADOR') {
      throw new ConflictError({
        code: 'DOCUMENTO_AUN_EN_BORRADOR',
        message: 'El documento continúa en estado BORRADOR y no posee un PDF preparado congelado ni numeración.',
      });
    }

    const configTipo = await obtenerConfiguracionTipoPorCodigoOId(pool, doc.tipo_documental_codigo);
    const exigeNumero = configTipo ? configTipo.requiere_numeracion : true;
    if (!doc.sha256_preliminar || (exigeNumero && !doc.numero_documento)) {
      throw new AppError({
        status: 500,
        code: 'METADATA_PREPARADO_INCOMPLETA',
        message: 'El documento carece de hash o número asignado en base de datos.',
      });
    }

    const buffer = await this.storage.obtenerPdfPreparado(id, doc.sha256_preliminar);
    return {
      buffer,
      numeroDocumento: doc.numero_documento ?? `${doc.tipo_documental_codigo}-${id.slice(0, 8)}`,
      sha256Pdf: doc.sha256_preliminar,
    };
  }
}
