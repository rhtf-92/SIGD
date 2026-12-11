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
  MemorandosService,
  type OpcionesMemorandosService,
} from './memorandos.service.js';
import {
  consultarReglasActuacionRutaDoc,
  esEntornoLaboratorioPlantillas,
  evaluarPoliticaDocumentalUnidad,
  listarConfiguracionesTiposDocumentales,
  obtenerConfiguracionTipoPorCodigoOId,
  verificarTablasM61,
} from './politicasDocumentales.service.js';
import type {
  ConfiguracionTipoDocumentoDto,
  ConsolidarSinFirmaDto,
  ContextoDocumentalExpedienteDto,
  CrearDocumentoInstitucionalDto,
  DocumentoExpedienteResumenDto,
  VincularExpedienteDocumentoDto,
  VinculoActuacionDocumentalDto,
  VistaPreviaEnVivoDto,
} from './motorDocumental.types.js';
import type { MemorandoInstitucionalDto } from './memorandos.types.js';
import {
  evaluarSustentoAtencionExpediente,
  InformesTecnicosService,
} from './informesTecnicos.service.js';
import { validarRespuestaDocumental } from './reglasRespuestaDocumental.js';
import {
  evaluarCapacidadesExpediente,
  evaluarElegibilidadDerivacion,
  consultarEstadoEtapaTecnicaTupa,
} from '../rutadoc/derivaciones.service.js';
import type { ActorRutaDoc } from '../rutadoc/rutadoc.types.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class MotorDocumentalService {
  public readonly baseService: MemorandosService;

  public async obtenerPrevalidacionFirmaResolucion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
  ) {
    return await this.baseService.obtenerPrevalidacionFirmaResolucion(pool, actor, documentoId);
  }

  public async obtenerEvidenciaFirmaResolucion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
  ) {
    return await this.baseService.obtenerEvidenciaFirmaResolucion(pool, actor, documentoId);
  }

  constructor(baseServiceOrOptions?: MemorandosService | S3Client | OpcionesMemorandosService) {
    if (baseServiceOrOptions instanceof MemorandosService) {
      this.baseService = baseServiceOrOptions;
    } else {
      this.baseService = new MemorandosService(baseServiceOrOptions);
    }
  }

  public async obtenerCatalogo(
    pool: Pool,
    actor: ActorDocuCore,
    areaId?: string,
  ): Promise<{
    migracion_m61_instalada: boolean;
    tipos: Array<ConfiguracionTipoDocumentoDto & { puede_redactar_en_area?: boolean; puede_preparar_o_emitir?: boolean }>;
  }> {
    const catalogo = await listarConfiguracionesTiposDocumentales(pool);
    if (!areaId || !UUID_RE.test(areaId)) {
      return catalogo;
    }

    const tiposEnriquecidos = await Promise.all(
      catalogo.tipos.map(async (tipo) => {
        if (!tipo.es_operativo) {
          return {
            ...tipo,
            puede_redactar_en_area: false,
            puede_preparar_o_emitir: false,
          };
        }
        const [polRed, polAccionFinal] = await Promise.all([
          evaluarPoliticaDocumentalUnidad(pool, actor, {
            areaEmisoraId: areaId,
            tipoDocumentalCodigo: tipo.codigo,
            accion: 'REDACTAR',
          }),
          evaluarPoliticaDocumentalUnidad(pool, actor, {
            areaEmisoraId: areaId,
            tipoDocumentalCodigo: tipo.codigo,
            accion: tipo.firma_requerida ? 'PREPARAR_FIRMA' : 'EMITIR',
          }),
        ]);
        return {
          ...tipo,
          puede_redactar_en_area: polRed.autorizado,
          puede_preparar_o_emitir: polAccionFinal.autorizado,
        };
      }),
    );

    return {
      migracion_m61_instalada: catalogo.migracion_m61_instalada,
      tipos: tiposEnriquecidos,
    };
  }

  public async buscarExpedientes(
    pool: Pool,
    _actor: ActorDocuCore,
    termino: string,
    limite = 12,
  ): Promise<
    Array<{
      expediente_id: string;
      codigo_expediente: string;
      numero: string;
      estado_actual: string;
      area_actual_id: string | null;
      area_actual_codigo: string | null;
      area_actual_nombre: string | null;
      tupa_denominacion: string | null;
      fecha_radicacion: string;
    }>
  > {
    const lim = Math.min(Math.max(1, limite), 25);
    const q = termino.trim();
    const res = await pool.query<{
      expediente_id: string;
      codigo_expediente: string;
      numero: string;
      estado_actual: string;
      area_actual_id: string | null;
      area_actual_codigo: string | null;
      area_actual_nombre: string | null;
      tupa_codigo: string | null;
      tupa_denominacion: string | null;
      solicitante_persona_id: string | null;
      solicitante_nombre: string | null;
      solicitante_dni: string | null;
      programa_estudio_id: string | null;
      programa_estudio_nombre: string | null;
      fecha_radicacion: string;
    }>(
      `SELECT e.expediente_id::text,
              e.codigo_expediente,
              e.numero,
              COALESCE(ea.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
              COALESCE(ea.area_actual_id, e.area_destino_id::text) AS area_actual_id,
              a.codigo AS area_actual_codigo,
              a.nombre AS area_actual_nombre,
              etv.codigo_ref AS tupa_codigo,
              etv.denominacion_snapshot AS tupa_denominacion,
              e.solicitante_id::text AS solicitante_persona_id,
              COALESCE(pn.nombre_completo, TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), NULL) AS solicitante_nombre,
              TRIM(COALESCE(e.dni_solicitante, p.id_documento, '')) AS solicitante_dni,
              e.programa_estudios_id::text AS programa_estudio_id,
              CASE WHEN pe.programa_id IS NOT NULL THEN pe.nombre_oficial || ' (' || pe.codigo || ')' ELSE NULL END AS programa_estudio_nombre,
              e.fecha_radicacion::text
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_org.programa_estudio pe ON pe.programa_id = e.programa_estudios_id
    LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
    LEFT JOIN sigd_org.area a ON a.area_id = COALESCE(
      CASE WHEN ea.area_actual_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           THEN ea.area_actual_id::uuid
           ELSE NULL END,
      e.area_destino_id
    )
    LEFT JOIN sigd_doc.expediente_tupa_vinculo etv
           ON etv.expediente_id = e.expediente_id AND etv.reemplaza_vinculo_id IS NULL
        WHERE ($1 = ''
               OR e.codigo_expediente ILIKE $2
               OR e.numero ILIKE $2
               OR COALESCE(etv.denominacion_snapshot, '') ILIKE $2)
        ORDER BY e.fecha_radicacion DESC
        LIMIT $3`,
      [q, `%${q}%`, lim],
    );
    return res.rows;
  }

  public async crearDocumentoBorrador(
    pool: Pool,
    actor: ActorDocuCore,
    dto: CrearDocumentoInstitucionalDto,
  ): Promise<MemorandoInstitucionalDto> {
    let dtoNormalizado = dto;
    if (dto.documento_origen_id) {
      const origRes = await pool.query<{
        tipo_codigo: string;
        numero_documento: string | null;
        expediente_id: string | null;
      }>(
        `SELECT td.codigo AS tipo_codigo,
                di.numero_documento,
                di.expediente_id::text
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
          WHERE di.documento_interno_id = $1::uuid
          LIMIT 1`,
        [dto.documento_origen_id],
      );
      if (origRes.rowCount === 0) {
        throw new NotFoundError({
          detail: 'El documento origen indicado para responder no existe.',
        });
      }
      const orig = origRes.rows[0];
      validarRespuestaDocumental(orig.tipo_codigo, dto.tipo_documental_codigo);
      const refBase = orig.numero_documento?.trim() || `${orig.tipo_codigo} (${dto.documento_origen_id.slice(0, 8)})`;
      dtoNormalizado = {
        ...dto,
        referencia: dto.referencia?.trim() || refBase,
        expediente_id: dto.expediente_id ?? orig.expediente_id ?? null,
      };
    }
    return await this.baseService.crearBorrador(pool, actor, dtoNormalizado);
  }

  public async generarVistaPreviaPdfEnVivo(
    pool: Pool,
    actor: ActorDocuCore,
    dto: VistaPreviaEnVivoDto,
  ): Promise<Buffer> {
    return await this.baseService.generarVistaPreviaPdfEnVivo(pool, actor, dto);
  }

  public async consolidarSinFirma(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    dto: ConsolidarSinFirmaDto,
    claveIdempotencia?: string | null,
  ): Promise<MemorandoInstitucionalDto> {
    return await this.baseService.consolidarSinFirma(pool, actor, documentoId, {
      sha256_esperado: dto.sha256_esperado,
      clave_idempotencia: claveIdempotencia?.trim() || dto.clave_idempotencia || null,
    });
  }

  /**
   * Vincula un documento interno en borrador/preparado/emitido a un expediente
   * SIN ejecutar transiciones FSM de RutaDoc ni mover custodia.
   */
  public async vincularAExpediente(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    dto: VincularExpedienteDocumentoDto,
  ): Promise<MemorandoInstitucionalDto> {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');

      const resDoc = await cliente.query<{
        documento_interno_id: string;
        expediente_id: string | null;
        area_emisora_id: string;
        estado: string;
        creado_por: string;
        sha256_preliminar: string | null;
        sha256_firmado: string | null;
        tipo_codigo: string;
      }>(
        `SELECT di.documento_interno_id::text, di.expediente_id::text, di.area_emisora_id::text,
                di.estado, di.creado_por::text, di.sha256_preliminar, di.sha256_firmado,
                td.codigo AS tipo_codigo
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
          WHERE di.documento_interno_id = $1::uuid
          FOR UPDATE OF di`,
        [documentoId],
      );

      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Documento institucional no encontrado.' });
      }
      const doc = resDoc.rows[0];
      if (doc.estado === 'ANULADO') {
        throw new ConflictError({
          code: 'DOCUMENTO_ANULADO',
          message: 'No se puede vincular un documento anulado a un expediente.',
        });
      }

      const comp = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: doc.tipo_codigo,
        accion: 'REDACTAR',
      });
      if (doc.tipo_codigo === 'RES') {
        if (!comp.autorizado) {
          throw new ForbiddenError({
            code: comp.codigo_denegacion ?? 'POLITICA_RES_EXPLICITA_AUSENTE',
            detail:
              comp.motivo_denegacion ??
              'Denegación por defecto: no cuenta con política explícita REDACTAR para vincular esta Resolución Institucional.',
          });
        }
      } else if (!comp.autorizado && doc.creado_por !== actor.idUsuario) {
        throw new ForbiddenError({
          code: comp.codigo_denegacion ?? 'SIN_COMPETENCIA_VINCULACION',
          detail: comp.motivo_denegacion ?? 'No autorizado para vincular documentos de esta área.',
        });
      }

      let custodiaRes:
        | { expediente_id: string; codigo_expediente: string; estado_actual: string; area_actual_id: string }
        | null = null;
      if (doc.tipo_codigo === 'RES') {
        custodiaRes = await this.baseService
          .obtenerResolucionesService()
          .validarAccesoCustodiaExpedienteParaRes(cliente, actor, dto.expediente_id);
      } else {
        const resExp = await cliente.query<{ expediente_id: string }>(
          `SELECT expediente_id::text FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
          [dto.expediente_id],
        );
        if (resExp.rowCount === 0) {
          throw new NotFoundError({ detail: 'El expediente destino para vinculación no existe.' });
        }
      }

      if (doc.expediente_id && doc.expediente_id !== dto.expediente_id) {
        throw new ConflictError({
          code: 'DOCUMENTO_YA_VINCULADO_A_OTRO_EXPEDIENTE',
          message: 'El documento interno ya se encuentra vinculado a otro expediente distinto.',
        });
      }

      if (!doc.expediente_id) {
        await cliente.query(
          `UPDATE sigd_doc.documento_interno
              SET expediente_id = $1::uuid,
                  actualizado_en = now()
            WHERE documento_interno_id = $2::uuid`,
          [dto.expediente_id, documentoId],
        );
      }

      let versionResLabel = '';
      if (doc.tipo_codigo === 'RES' && custodiaRes) {
        const regRes = await this.baseService
          .obtenerResolucionesService()
          .registrarVinculoExpedienteHistorial(cliente, actor, {
            documentoId,
            expedienteId: dto.expediente_id,
            custodiaAreaId: custodiaRes.area_actual_id,
            custodiaEstado: custodiaRes.estado_actual,
            sha256Documento: doc.sha256_firmado ?? doc.sha256_preliminar,
            observacion: dto.observacion ?? null,
          });
        versionResLabel = ` · Versión v${regRes.version_documental} · Custodia ${custodiaRes.area_actual_id} (${custodiaRes.estado_actual})`;
      } else if (doc.tipo_codigo === 'INF') {
        const resInfM74 = await cliente.query<{ version_documental: number; estado_revision: string }>(
          `SELECT version_documental, estado_revision
             FROM sigd_doc.informe_tecnico_detalle
            WHERE documento_interno_id = $1::uuid`,
          [documentoId],
        ).catch(() => ({ rowCount: 0, rows: [] }));
        if ((resInfM74.rowCount ?? 0) > 0) {
          const resCustInf = await cliente.query<{ area_actual_id: string | null }>(
            `SELECT COALESCE(ea.area_actual_id, e.area_destino_id::text) AS area_actual_id
               FROM sigd_tra.expediente e
          LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
              WHERE e.expediente_id = $1::uuid`,
            [dto.expediente_id],
          );
          if (resCustInf.rows[0]?.area_actual_id && resCustInf.rows[0].area_actual_id !== doc.area_emisora_id) {
            throw new ForbiddenError({
              code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
              detail: 'La unidad emisora del informe técnico no tiene custodia vigente sobre el expediente.',
            });
          }
          await cliente.query(
            `UPDATE sigd_doc.informe_tecnico_detalle
                SET expediente_id = COALESCE(expediente_id, $2::uuid)
              WHERE documento_interno_id = $1::uuid`,
            [documentoId, dto.expediente_id],
          );
          versionResLabel = ` · Informe v${resInfM74.rows[0].version_documental} (${resInfM74.rows[0].estado_revision})`;
        }
      }

      const m61Ok = await verificarTablasM61(cliente);
      if (m61Ok) {
        await cliente.query(
          `INSERT INTO sigd_doc.documento_interno_actuacion_vinculo (
             documento_interno_id,
             expediente_id,
             accion_rutadoc,
             movimiento_id,
             movimiento_fecha_hora,
             estado_documento_al_vincular,
             sha256_documento,
             observacion,
             creado_por
           ) VALUES ($1::uuid, $2::uuid, $3, NULL, NULL, $4, $5, $6, $7::uuid)`,
          [
            documentoId,
            dto.expediente_id,
            dto.accion_rutadoc ?? 'VINCULACION_BORRADOR',
            doc.estado,
            doc.sha256_firmado ?? doc.sha256_preliminar,
            (dto.observacion ?? 'Vinculación previa sin movimiento de custodia') + versionResLabel,
            actor.idUsuario,
          ],
        );
      }

      await cliente.query('COMMIT');
      return await this.baseService.obtenerBorradorPorId(pool, actor, documentoId);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Construye el contexto documental vivo de un expediente RutaDoc:
   * - Estado real, custodia, TUPA y diagnóstico honesto de capacidades/bloqueos por acción.
   * - Reglas de sustento por actuación y tipos documentales permitidos al actor.
   * - Lista de documentos internos vinculados + trazabilidad con movimientos RutaDoc.
   */
  public async obtenerContextoDocumentalExpediente(
    pool: Pool,
    actorRuta: ActorRutaDoc,
    actorDocu: ActorDocuCore,
    contextoOperacion: 'INSTITUCIONAL' | 'PERSONAL',
    expedienteId: string,
  ): Promise<ContextoDocumentalExpedienteDto> {
    const resExp = await pool.query<{
      expediente_id: string;
      codigo_expediente: string;
      estado_actual: string;
      area_actual_id: string | null;
      area_actual_codigo: string | null;
      area_actual_nombre: string | null;
      solicitante_id: string | null;
      tupa_codigo: string | null;
      tupa_denominacion: string | null;
      unidad_responsable_id: string | null;
      unidad_resolutiva_id: string | null;
      vinculado_tupa: boolean;
    }>(
      `SELECT e.expediente_id::text,
              e.codigo_expediente,
              COALESCE(ea.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
              COALESCE(ea.area_actual_id, e.area_destino_id::text) AS area_actual_id,
              a.codigo AS area_actual_codigo,
              a.nombre AS area_actual_nombre,
              e.solicitante_id::text AS solicitante_id,
              etv.codigo_ref AS tupa_codigo,
              etv.denominacion_snapshot AS tupa_denominacion,
              COALESCE(etv.unidad_responsable_id, tp.unidad_responsable_id)::text AS unidad_responsable_id,
              COALESCE(etv.unidad_resolutiva_id, tp.unidad_resolutiva_id)::text AS unidad_resolutiva_id,
              (etv.vinculo_id IS NOT NULL) AS vinculado_tupa
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
    LEFT JOIN sigd_org.area a ON a.area_id = COALESCE(
      CASE WHEN ea.area_actual_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           THEN ea.area_actual_id::uuid
           ELSE NULL END,
      e.area_destino_id
    )
    LEFT JOIN sigd_doc.expediente_tupa_vinculo etv
           ON etv.expediente_id = e.expediente_id AND etv.reemplaza_vinculo_id IS NULL
    LEFT JOIN sigd_doc.tupa_procedimiento tp
           ON tp.registro_version_id = etv.registro_version_id AND tp.activo = true
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );

    if (resExp.rowCount === 0) {
      throw new NotFoundError({ detail: 'Expediente no encontrado para consulta de contexto documental.' });
    }
    const exp = resExp.rows[0];

    const [elegibilidad, etapaTecnica, m61Ok, catalogo, reglas] = await Promise.all([
      evaluarElegibilidadDerivacion(pool, expedienteId).catch(() => null),
      consultarEstadoEtapaTecnicaTupa(pool, expedienteId).catch(() => null),
      verificarTablasM61(pool),
      listarConfiguracionesTiposDocumentales(pool),
      consultarReglasActuacionRutaDoc(pool, exp.area_actual_id),
    ]);

    const capacidades = await evaluarCapacidadesExpediente(pool, expedienteId, actorRuta, contextoOperacion, {
      estadoActual: exp.estado_actual,
      areaActualId: exp.area_actual_id,
      solicitanteId: exp.solicitante_id,
      elegibilidad,
      etapaTecnica,
    });

    const motivosBloqueo = [
      { actuacion: 'DERIVAR', ...capacidades.derivar },
      { actuacion: 'ENVIAR_A_FIRMA', ...capacidades.enviarAFirma },
      { actuacion: 'ASIGNAR', ...capacidades.asignar },
      { actuacion: 'ATENDER', ...capacidades.atender },
      { actuacion: 'OBSERVAR', ...capacidades.observar },
      { actuacion: 'ACUMULAR', ...capacidades.acumular },
      { actuacion: 'RESOLVER', ...capacidades.resolver },
    ].map((item) => ({
      actuacion: item.actuacion,
      visible: item.visible,
      habilitado: item.habilitado,
      codigo: item.codigo ?? null,
      motivo: item.motivo ?? '',
    }));

    // Encargatura activa
    const resEnc = exp.area_actual_id && UUID_RE.test(exp.area_actual_id) && UUID_RE.test(actorRuta.id)
      ? await pool.query(
          `SELECT 1 FROM sigd_org.responsabilidad_temporal
            WHERE id_usuario = $1::uuid AND area_id = $2::uuid AND estado = 'ACTIVO'
              AND tipo_responsabilidad IN ('ENCARGATURA', 'DELEGACION', 'SUPLENCIA', 'DESIGNACION_ESPECIFICA')
              AND vigente_desde <= now() AND (vigente_hasta IS NULL OR vigente_hasta > now())
            LIMIT 1`,
          [actorRuta.id, exp.area_actual_id],
        )
      : { rowCount: 0 };
    const encargaturaActiva = (resEnc.rowCount ?? 0) > 0;
    const custodiaActiva = Boolean(
      (actorRuta.unidadOrganicaId && exp.area_actual_id && actorRuta.unidadOrganicaId === exp.area_actual_id) ||
        encargaturaActiva,
    );

    // Tipos documentales operativos que el actor puede redactar en el área actual
    const tiposPermitidos: ConfiguracionTipoDocumentoDto[] = [];
    for (const tipo of catalogo.tipos) {
      if (!tipo.es_operativo || !tipo.admite_expediente) continue;
      if (exp.area_actual_id && UUID_RE.test(exp.area_actual_id)) {
        const pol = await evaluarPoliticaDocumentalUnidad(pool, actorDocu, {
          areaEmisoraId: exp.area_actual_id,
          tipoDocumentalCodigo: tipo.codigo,
          accion: 'REDACTAR',
        });
        if (pol.autorizado) {
          tiposPermitidos.push(tipo);
        }
      }
    }

    // Documentos internos vinculados al expediente
    const tieneM74 = await new InformesTecnicosService().verificarTablasM74(pool);
    const sqlDocs = m61Ok
      ? `SELECT di.documento_interno_id::text,
                di.tipo_documental_id::text,
                td.codigo AS tipo_documental_codigo,
                td.nombre AS tipo_documental_nombre,
                COALESCE(c.firma_requerida, td.exige_firma) AS firma_requerida,
                COALESCE(c.requiere_numeracion, true) AS requiere_numeracion,
                di.area_emisora_id::text,
                ae.codigo AS area_emisora_codigo,
                ae.nombre AS area_emisora_nombre,
                di.area_destinataria_id::text,
                ad.codigo AS area_destinataria_codigo,
                ad.nombre AS area_destinataria_nombre,
                di.asunto,
                di.estado,
                di.numero_documento,
                di.cvd,
                di.sha256_preliminar,
                di.sha256_firmado,
                di.creado_en::text,
                di.emitido_en::text,
                COALESCE(pn_cr.nombre_completo, cu_cr.usuario) AS creado_por_nombre,
                ${tieneM74 ? 'infd.version_documental, infd.estado_revision' : 'NULL::integer AS version_documental, NULL::text AS estado_revision'}
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
      LEFT JOIN sigd_doc.configuracion_tipo_documento c ON c.tipo_documental_id = di.tipo_documental_id
           JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
      LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
      LEFT JOIN sigd_auth.cuenta_usuario cu_cr ON cu_cr.id_usuario = di.creado_por
      LEFT JOIN sigd_auth.persona_natural pn_cr ON pn_cr.id_persona = cu_cr.id_persona
      ${tieneM74 ? 'LEFT JOIN sigd_doc.informe_tecnico_detalle infd ON infd.documento_interno_id = di.documento_interno_id' : ''}
          WHERE di.expediente_id = $1::uuid
             OR EXISTS (
                  SELECT 1 FROM sigd_doc.documento_interno_actuacion_vinculo v
                   WHERE v.documento_interno_id = di.documento_interno_id
                     AND v.expediente_id = $1::uuid
                )
          ORDER BY di.creado_en DESC`
      : `SELECT di.documento_interno_id::text,
                di.tipo_documental_id::text,
                td.codigo AS tipo_documental_codigo,
                td.nombre AS tipo_documental_nombre,
                td.exige_firma AS firma_requerida,
                true AS requiere_numeracion,
                di.area_emisora_id::text,
                ae.codigo AS area_emisora_codigo,
                ae.nombre AS area_emisora_nombre,
                di.area_destinataria_id::text,
                ad.codigo AS area_destinataria_codigo,
                ad.nombre AS area_destinataria_nombre,
                di.asunto,
                di.estado,
                di.numero_documento,
                di.cvd,
                di.sha256_preliminar,
                di.sha256_firmado,
                di.creado_en::text,
                di.emitido_en::text
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
           JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
      LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
          WHERE di.expediente_id = $1::uuid
          ORDER BY di.creado_en DESC`;

    const resDocs = await pool.query<Omit<DocumentoExpedienteResumenDto, 'vinculos_actuacion'>>(sqlDocs, [expedienteId]);

    let vinculosPorDoc = new Map<string, VinculoActuacionDocumentalDto[]>();
    if (m61Ok && resDocs.rows.length > 0) {
      const resVinc = await pool.query<VinculoActuacionDocumentalDto>(
        `SELECT vinculo_actuacion_id::text,
                documento_interno_id::text,
                expediente_id::text,
                accion_rutadoc,
                movimiento_id::text,
                movimiento_fecha_hora::text,
                estado_documento_al_vincular,
                sha256_documento,
                observacion,
                creado_en::text
           FROM sigd_doc.documento_interno_actuacion_vinculo
          WHERE expediente_id = $1::uuid
          ORDER BY creado_en ASC`,
        [expedienteId],
      );
      for (const v of resVinc.rows) {
        const lista = vinculosPorDoc.get(v.documento_interno_id) ?? [];
        lista.push(v);
        vinculosPorDoc.set(v.documento_interno_id, lista);
      }
    }

    const documentos_vinculados: DocumentoExpedienteResumenDto[] = resDocs.rows.map((d) => ({
      ...d,
      vinculos_actuacion: vinculosPorDoc.get(d.documento_interno_id) ?? [],
    }));

    const sustentoAtencion = await evaluarSustentoAtencionExpediente(pool, expedienteId).catch(() => null);

    return {
      expediente: {
        expediente_id: exp.expediente_id,
        codigo_expediente: exp.codigo_expediente,
        asunto: exp.tupa_denominacion || `Expediente ${exp.codigo_expediente}`,
        estado_actual: exp.estado_actual,
        area_actual_id: exp.area_actual_id,
        area_actual_codigo: exp.area_actual_codigo,
        area_actual_nombre: exp.area_actual_nombre,
        tupa_codigo: exp.tupa_codigo,
        tupa_denominacion: exp.tupa_denominacion,
        unidad_responsable_id: exp.unidad_responsable_id,
        unidad_resolutiva_id: exp.unidad_resolutiva_id,
        vinculado_tupa: exp.vinculado_tupa,
      },
      diagnostico_actor: {
        id_usuario: actorRuta.id,
        roles: [...actorRuta.roles],
        custodia_activa: custodiaActiva,
        encargatura_activa: encargaturaActiva,
        motivos_bloqueo_actuacion: motivosBloqueo,
      },
      reglas_actuacion: reglas,
      tipos_permitidos_area: tiposPermitidos,
      documentos_vinculados,
      sustento_atencion: sustentoAtencion,
      migracion_m61_instalada: m61Ok,
    };
  }
}

export interface DocumentoSustentoVerificado {
  documento_interno_id: string;
  tipo_documental_codigo: string;
  numero_documento: string | null;
  estado: string;
  sha256_documento: string | null;
  version_documental: number;
  estado_revision?: string | null;
}

/**
 * Valida dentro de la transacción RutaDoc si una actuación requiere o recibe
 * un documento interno institucional como sustento formal, garantizando:
 *  - Si no hay documento_interno_id y la regla aplicable no lo exige obligatorio -> permite actuar sin documentos falsos.
 *  - Si hay regla OBLIGATORIO vigente para (accion, area_origen) -> exige documento_interno_id válido.
 *  - Si se proporciona documento_interno_id -> bloquea BORRADOR / PENDIENTE_FIRMA / ANULADO / expediente ajeno / área emisora distinta / tipo no habilitado / versión o hash desactualizado.
 */
export async function validarSustentoDocumentalParaActuacion(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    accionRutaDoc:
      | 'DERIVAR'
      | 'ENVIAR_A_FIRMA'
      | 'ATENDER'
      | 'ARCHIVAR'
      | 'OBSERVAR_INTERNA'
      | 'DEVOLVER_INTERNA'
      | 'RESPONDER_OBSERVACION_INTERNA';
    areaOrigenId: string | null | undefined;
    areaDestinoId?: string | null | undefined;
    documentoInternoId?: string | null | undefined;
    versionDocumentalEsperada?: number | null | undefined;
    sha256DocumentoEsperado?: string | null | undefined;
  },
): Promise<DocumentoSustentoVerificado | null> {
  const m61Ok = await verificarTablasM61(cliente);
  const docId = params.documentoInternoId?.trim() || null;
  const accionRegla =
    params.accionRutaDoc === 'DEVOLVER_INTERNA'
      ? 'DERIVAR'
      : params.accionRutaDoc === 'OBSERVAR_INTERNA' || params.accionRutaDoc === 'RESPONDER_OBSERVACION_INTERNA'
        ? 'OBSERVAR'
        : params.accionRutaDoc;

  if (!docId) {
    if (
      m61Ok &&
      params.areaOrigenId &&
      UUID_RE.test(params.areaOrigenId) &&
      (accionRegla === 'DERIVAR' || accionRegla === 'OBSERVAR' || accionRegla === 'ARCHIVAR')
    ) {
      const resOblig = await cliente.query<{ tipo_codigo: string; tipo_nombre: string }>(
        `SELECT td.codigo AS tipo_codigo, td.nombre AS tipo_nombre
           FROM sigd_doc.regla_actuacion_documental_rutadoc r
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = r.tipo_documental_id
          WHERE r.accion_rutadoc = $1
            AND r.vigente = true
            AND r.modo_sustento = 'OBLIGATORIO'
            AND (r.area_origen_id = $2::uuid OR r.area_origen_id IS NULL)
          LIMIT 1`,
        [accionRegla, params.areaOrigenId],
      );
      if ((resOblig.rowCount ?? 0) > 0) {
        const regla = resOblig.rows[0];
        throw new ConflictError({
          code: 'DOCUMENTO_SUSTENTO_REQUERIDO',
          message: `La actuación '${params.accionRutaDoc}' exige adjuntar un documento institucional (${regla.tipo_codigo} - ${regla.tipo_nombre}) consolidado/emitido para mover custodia.`,
        });
      }
    }
    return null;
  }

  if (!UUID_RE.test(docId)) {
    throw new ValidationError({
      invalidParams: [{ name: 'documento_interno_id', reason: 'El ID del documento de sustento debe ser UUID válido.' }],
    });
  }

  const resDoc = await cliente.query<{
    documento_interno_id: string;
    tipo_documental_codigo: string;
    area_emisora_id: string;
    area_destinataria_id: string;
    expediente_id: string | null;
    estado: string;
    numero_documento: string | null;
    sha256_preliminar: string | null;
    sha256_firmado: string | null;
  }>(
    `SELECT di.documento_interno_id::text,
            td.codigo AS tipo_documental_codigo,
            di.area_emisora_id::text,
            di.area_destinataria_id::text,
            di.expediente_id::text,
            di.estado,
            di.numero_documento,
            di.sha256_preliminar,
            di.sha256_firmado
       FROM sigd_doc.documento_interno di
       JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
      WHERE di.documento_interno_id = $1::uuid
      FOR UPDATE OF di`,
    [docId],
  );

  if (resDoc.rowCount === 0) {
    throw new NotFoundError({
      detail: 'DOCUMENTO_SUSTENTO_NO_ENCONTRADO: El documento interno indicado no existe.',
    });
  }

  const doc = resDoc.rows[0];

  if (doc.expediente_id !== params.expedienteId) {
    throw new ConflictError({
      code: 'DOCUMENTO_NO_VINCULADO_AL_EXPEDIENTE',
      message:
        'El documento institucional seleccionado no se encuentra vinculado a este expediente. Vincule o redacte el documento dentro del expediente correspondiente.',
    });
  }

  if (params.accionRutaDoc === 'ARCHIVAR' && (!params.areaOrigenId || !UUID_RE.test(params.areaOrigenId))) {
    throw new ConflictError({
      code: 'CUSTODIA_NO_VERIFICABLE_PARA_ARCHIVO',
      message:
        'No se pudo determinar la unidad de custodia vigente del expediente para validar el sustento documental de archivamiento.',
    });
  }

  if (params.areaOrigenId && UUID_RE.test(params.areaOrigenId) && doc.area_emisora_id !== params.areaOrigenId) {
    throw new ConflictError({
      code: 'DOCUMENTO_AREA_EMISORA_INCOMPATIBLE',
      message:
        'El documento seleccionado pertenece a otra unidad emisora y no puede sustentar una actuación desde el área de custodia actual.',
    });
  }

  if (doc.estado === 'ANULADO') {
    throw new ConflictError({
      code: 'DOCUMENTO_SUSTENTO_ANULADO',
      message: 'Un documento anulado no puede sustentar una actuación administrativa.',
    });
  }

  const codigoTipoNoHabilitado =
    params.accionRutaDoc === 'ARCHIVAR'
      ? 'TIPO_DOCUMENTO_NO_HABILITADO_ARCHIVO'
      : 'TIPO_DOCUMENTO_NO_HABILITADO_DERIVACION';

  const cfg = await obtenerConfiguracionTipoPorCodigoOId(cliente, doc.tipo_documental_codigo);
  if (cfg && (!cfg.es_operativo || !cfg.admite_expediente)) {
    throw new ConflictError({
      code: codigoTipoNoHabilitado,
      message: `El tipo documental ${doc.tipo_documental_codigo} no se encuentra operativo ni habilitado para respaldar actuaciones sobre expedientes.`,
    });
  }

  if (
    (params.accionRutaDoc === 'DERIVAR' ||
      params.accionRutaDoc === 'DEVOLVER_INTERNA' ||
      params.accionRutaDoc === 'ARCHIVAR') &&
    m61Ok
  ) {
    const accionConsulta = params.accionRutaDoc === 'ARCHIVAR' ? 'ARCHIVAR' : 'DERIVAR';
    const resHayReglas = await cliente.query<{ existe: boolean }>(
      `SELECT EXISTS(
         SELECT 1
           FROM sigd_doc.regla_actuacion_documental_rutadoc
          WHERE accion_rutadoc = $1
            AND vigente = true
       ) AS existe`,
      [accionConsulta],
    );
    if (resHayReglas.rows[0]?.existe) {
      const resHabilitado = await cliente.query<{ modo_sustento: string }>(
        `SELECT r.modo_sustento
           FROM sigd_doc.regla_actuacion_documental_rutadoc r
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = r.tipo_documental_id
          WHERE r.accion_rutadoc = $1
            AND td.codigo = $2
            AND r.vigente = true
            AND r.modo_sustento <> 'NO_REQUIERE'
            AND ($3::uuid IS NULL OR r.area_origen_id = $3::uuid OR r.area_origen_id IS NULL)
          ORDER BY (r.area_origen_id IS NOT NULL) DESC
          LIMIT 1`,
        [
          accionConsulta,
          doc.tipo_documental_codigo,
          params.areaOrigenId && UUID_RE.test(params.areaOrigenId) ? params.areaOrigenId : null,
        ],
      );
      if ((resHabilitado.rowCount ?? 0) === 0) {
        throw new ConflictError({
          code: codigoTipoNoHabilitado,
          message:
            accionConsulta === 'ARCHIVAR'
              ? `El tipo documental ${doc.tipo_documental_codigo} no está habilitado por las reglas RutaDoc para sustentar archivamientos.`
              : `El tipo documental ${doc.tipo_documental_codigo} no está habilitado por las reglas RutaDoc para sustentar derivaciones.`,
        });
      }
    }
  }

  const shaActual = doc.sha256_firmado ?? doc.sha256_preliminar ?? null;
  if (!shaActual) {
    throw new ConflictError({
      code: 'DOCUMENTO_SIN_HASH_INTEGRIDAD',
      message: `El documento ${doc.tipo_documental_codigo} carece de huella SHA-256 de integridad y no puede sustentar una actuación RutaDoc.`,
    });
  }

  let versionDocumental = 1;
  let estadoRevisionInf: string | null = null;
  let revisadoPorInf: string | null = null;
  let creadoPorInf: string | null = null;

  if (doc.tipo_documental_codigo === 'INF') {
    const resInfDet = await cliente.query<{
      estado_revision: string;
      version_documental: number;
      revisado_por: string | null;
      creado_por: string;
    }>(
      `SELECT infd.estado_revision,
              COALESCE(infd.version_documental, 1) AS version_documental,
              infd.revisado_por::text,
              di.creado_por::text
         FROM sigd_doc.informe_tecnico_detalle infd
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = infd.documento_interno_id
        WHERE infd.documento_interno_id = $1::uuid`,
      [doc.documento_interno_id],
    ).catch(() => ({ rowCount: 0, rows: [] }));
    const det = resInfDet.rows[0];
    if (det) {
      versionDocumental = Number(det.version_documental ?? 1);
      estadoRevisionInf = det.estado_revision;
      revisadoPorInf = det.revisado_por;
      creadoPorInf = det.creado_por;
    }
  }

  if (
    params.versionDocumentalEsperada !== undefined &&
    params.versionDocumentalEsperada !== null &&
    versionDocumental !== params.versionDocumentalEsperada
  ) {
    throw new ConflictError({
      code: 'CONFLICTO_VERSION_DOCUMENTO_SUSTENTO',
      message: `La versión del documento de sustento cambió (v${versionDocumental} vigente vs v${params.versionDocumentalEsperada} solicitada). Recargue el expediente antes de continuar.`,
    });
  }

  if (
    params.sha256DocumentoEsperado &&
    params.sha256DocumentoEsperado.trim().toLowerCase() !== shaActual.toLowerCase()
  ) {
    throw new ConflictError({
      code: 'CONFLICTO_INTEGRIDAD_DOCUMENTO_SUSTENTO',
      message:
        'La huella SHA-256 del documento de sustento ya no coincide con la versión seleccionada. Verifique el documento antes de derivar.',
    });
  }

  const ordenEstados: Record<string, number> = {
    BORRADOR: 1,
    PENDIENTE_FIRMA: 2,
    FIRMADO: 3,
    EMITIDO: 4,
  };

  let estadoMinimo = 'EMITIDO';
  if (m61Ok && accionRegla !== 'OBSERVAR') {
    const resRegla = await cliente.query<{ exige_estado_minimo: string }>(
      `SELECT exige_estado_minimo
         FROM sigd_doc.regla_actuacion_documental_rutadoc r
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = r.tipo_documental_id
        WHERE r.accion_rutadoc = $1
          AND td.codigo = $2
          AND r.vigente = true
          AND (r.area_origen_id = $3::uuid OR r.area_origen_id IS NULL)
        ORDER BY (r.area_origen_id IS NOT NULL) DESC
        LIMIT 1`,
      [
        accionRegla,
        doc.tipo_documental_codigo,
        params.areaOrigenId && UUID_RE.test(params.areaOrigenId) ? params.areaOrigenId : null,
      ],
    );
    if (resRegla.rows[0]?.exige_estado_minimo) {
      estadoMinimo = resRegla.rows[0].exige_estado_minimo;
    }
  }

  const nivelActual = ordenEstados[doc.estado] ?? 0;
  const nivelRequerido = ordenEstados[estadoMinimo] ?? 4;
  if (nivelActual < nivelRequerido) {
    // Bloque 6A-1/6A-2/6A-4: Un Informe Técnico estructurado con REVISION_CONFORME (SoD sin firma DNIe)
    // puede sustentar provisionalmente actuaciones internas en sigd_lab; BORRADOR puro sigue rechazado.
    let sustentoInfProvisionalValido = false;
    if (
      (params.accionRutaDoc === 'ATENDER' ||
        params.accionRutaDoc === 'DERIVAR' ||
        params.accionRutaDoc === 'ARCHIVAR' ||
        params.accionRutaDoc === 'OBSERVAR_INTERNA' ||
        params.accionRutaDoc === 'DEVOLVER_INTERNA' ||
        params.accionRutaDoc === 'RESPONDER_OBSERVACION_INTERNA') &&
      doc.tipo_documental_codigo === 'INF' &&
      esEntornoLaboratorioPlantillas()
    ) {
      if (
        estadoRevisionInf === 'REVISION_CONFORME' &&
        revisadoPorInf &&
        creadoPorInf &&
        revisadoPorInf !== creadoPorInf
      ) {
        sustentoInfProvisionalValido = true;
      }
    }

    if (!sustentoInfProvisionalValido) {
      throw new ConflictError({
        code: 'DOCUMENTO_SUSTENTO_NO_CONSOLIDADO',
        message:
          doc.tipo_documental_codigo === 'INF'
            ? `El Informe Técnico INF aún no cuenta con conformidad de revisión independiente (estado actual: ${estadoRevisionInf ?? doc.estado}). Un borrador sin revisión conforme no puede sustentar esta actuación.`
            : `El documento ${doc.tipo_documental_codigo} aún se encuentra en estado ${doc.estado}. Se requiere al menos estado ${estadoMinimo} (${cfg?.firma_requerida === false ? 'consolidarlo' : 'firmarlo y emitirlo'}) antes de mover la custodia del expediente.`,
      });
    }
  }

  return {
    documento_interno_id: doc.documento_interno_id,
    tipo_documental_codigo: doc.tipo_documental_codigo,
    numero_documento: doc.numero_documento,
    estado: doc.estado,
    sha256_documento: shaActual,
    version_documental: versionDocumental,
    estado_revision: estadoRevisionInf,
  };
}

/**
 * Persiste el vínculo formal documento <-> movimiento WORM de RutaDoc dentro de la misma transacción.
 */
export async function registrarVinculoMovimientoActuacion(
  cliente: PoolClient,
  params: {
    documento: DocumentoSustentoVerificado;
    expedienteId: string;
    accionRutaDoc: 'DERIVAR' | 'ENVIAR_A_FIRMA' | 'ATENDER' | 'OBSERVAR' | 'ARCHIVAR';
    movimientoId?: string | null;
    movimientoFechaHora?: string | Date | null;
    creadoPor: string;
    claveIdempotencia?: string | null;
    observacion?: string | null;
  },
): Promise<void> {
  const m61Ok = await verificarTablasM61(cliente);
  if (!m61Ok) {
    throw new ConflictError({
      code: 'MIGRACION_61_REQUERIDA_PARA_VINCULO',
      message: 'La tabla sigd_doc.documento_interno_actuacion_vinculo (Migración 61) es requerida para consolidar vínculos formales de actuación.',
    });
  }

  const movId = params.movimientoId ?? null;
  const movFecha =
    movId && params.movimientoFechaHora
      ? params.movimientoFechaHora instanceof Date
        ? params.movimientoFechaHora.toISOString()
        : params.movimientoFechaHora
      : null;

  await cliente.query(
    `INSERT INTO sigd_doc.documento_interno_actuacion_vinculo (
       documento_interno_id,
       expediente_id,
       accion_rutadoc,
       movimiento_id,
       movimiento_fecha_hora,
       estado_documento_al_vincular,
       sha256_documento,
       clave_idempotencia,
       observacion,
       creado_por
     ) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, $7, $8, $9, $10::uuid)
     ON CONFLICT (documento_interno_id, accion_rutadoc, movimiento_id) WHERE movimiento_id IS NOT NULL DO NOTHING`,
    [
      params.documento.documento_interno_id,
      params.expedienteId,
      params.accionRutaDoc,
      movId,
      movFecha,
      params.documento.estado,
      params.documento.sha256_documento,
      params.claveIdempotencia ?? null,
      params.observacion ?? `Actuación ${params.accionRutaDoc} sustentada formalmente`,
      params.creadoPor,
    ],
  );
}
