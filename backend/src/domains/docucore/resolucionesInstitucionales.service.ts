import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import type { ActorDocuCore } from './docucore.auth.js';
import { obtenerUnidadesVigentesActor } from './memorandos.auth.js';
import {
  esEntornoLaboratorioPlantillas,
  evaluarPoliticaDocumentalUnidad,
} from './politicasDocumentales.service.js';
import { contieneAutoOtorgamientoPrivilegios } from './oficiosInstitucionales.types.js';
import {
  aprobarRevisionResolucionSchema,
  datosResolucionInstitucionalSchema,
  devolverBorradorResolucionSchema,
  enviarRevisionResolucionSchema,
  observarResolucionSchema,
  type ArticuloResolucionInstitucionalDto,
  type BloqueoPrevalidacionFirmaResDto,
  type CapacidadesResolucionActorDto,
  type CondicionPrevalidacionFirmaResDto,
  type DatosResolucionInstitucionalDto,
  type EstadoResolucionInstitucional,
  type PrevalidacionFirmaResolucionDto,
  type ReferenciaResolucionInstitucionalDto,
  type ResolucionDetalleDto,
  type ResolucionHistorialItemDto,
  type TipoResolucionInstitucional,
} from './resolucionesInstitucionales.types.js';
import type { MemorandoStorageService } from './memorandoStorage.service.js';
import { evaluarSustentoAtencionExpediente } from './informesTecnicos.service.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEPENDENCIAS_FASE2B_RES: readonly string[] = [
  'Homologación oficial de la plantilla RESOLUCION_A4_V1 y tipo RES (aprobado_oficial = true).',
  'Definición institucional única del formato de numeración (RD-YYYY-NNNNNN vs RESOLUCIÓN N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}) y aprobación oficial de sigla DIR.',
  'Configuración PKI oficial RENIEC / IOFE (DNIE_ROOT_CA_PEM) y pasarela local de firma digital.',
  'Matriz oficial de facultades resolutivas y encargaturas (facultad_despacho / encargatura_despacho) por tipo de resolución.',
  'Integración transaccional Fase 2B con RutaDoc (EN_FIRMA -> RESUELTO), Outbox y Casilla Electrónica sin alterar el histórico sigd_doc.resolucion.',
];

export const MOTIVO_BLOQUEO_OFICIAL_RES =
  'La firma digital, numeración correlativa oficial, emisión oficial y transición RutaDoc de Resoluciones Institucionales (RES) están deshabilitadas en Bloque 5B-3 Fase 2A.';

function esCiudadanoActor(actor: ActorDocuCore): boolean {
  return (
    actor.contexto !== 'INSTITUCIONAL' ||
    (actor.roles.length > 0 && actor.roles.every((r) => r.toUpperCase() === 'CIUDADANO'))
  );
}

function esAuditorSoloLectura(actor: ActorDocuCore): boolean {
  return Boolean(
    actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
  );
}

function lockKeyResolucion(documentoId: string): [number, number] {
  const hash = crypto.createHash('sha256').update(`resolucion_inst:${documentoId}`).digest();
  return [hash.readInt32BE(0), hash.readInt32BE(4)];
}

export function generarCodigoTrazabilidadResolucion(documentoId: string): string {
  const anio = new Date().getFullYear();
  return `RES-TRZ-${anio}-${documentoId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function extraerTextoResumenResolucion(
  datos: DatosResolucionInstitucionalDto,
  asunto: string,
): string {
  const art1 = datos.articulos[0]?.texto ?? '';
  const cons1 = datos.considerandos[0] ?? '';
  const resumen = `ASUNTO: ${asunto}\nVISTO: ${datos.vistos}\nCONSIDERANDO: ${cons1}\nSE RESUELVE: Artículo 1.- ${art1}`;
  return resumen.slice(0, 19500);
}

export class ResolucionesInstitucionalesService {
  private readonly ahora: () => Date;

  constructor(ahora: () => Date = () => new Date()) {
    this.ahora = ahora;
  }

  public async verificarTablasM73(db: Pool | PoolClient): Promise<boolean> {
    const res = await db.query<{ det: string | null; hist: string | null }>(
      `SELECT to_regclass('sigd_doc.resolucion_institucional_detalle')::text AS det,
              to_regclass('sigd_doc.resolucion_institucional_historial')::text AS hist`,
    );
    return Boolean(res.rows[0]?.det && res.rows[0]?.hist);
  }

  private async verificarEntornoLaboratorioStrict(db: Pool | PoolClient): Promise<void> {
    if (!esEntornoLaboratorioPlantillas()) {
      throw new ForbiddenError({
        code: 'SOLO_LABORATORIO_SIGD_LAB',
        detail: 'La preparación de Resoluciones Institucionales en Fase 2A está restringida exclusivamente al entorno aislado sigd_lab.',
      });
    }
    const resDb = await db.query<{ db: string }>(`SELECT current_database() AS db`);
    if (resDb.rows[0]?.db !== 'sigd_lab') {
      throw new ForbiddenError({
        code: 'BASE_DATOS_NO_AUTORIZADA_LAB',
        detail: 'La operación provisional de Resoluciones solo puede ejecutarse conectada a la base sigd_lab.',
      });
    }
  }

  private exigirNoAutoPrivilegio(rawBody: unknown): void {
    if (contieneAutoOtorgamientoPrivilegios(rawBody)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'Ningún usuario puede otorgarse ni modificar facultades de firma, aprobación o autoridad resolutiva.',
      });
    }
  }

  public exigirActorInstitucionalNoAuditor(actor: ActorDocuCore): void {
    if (esCiudadanoActor(actor)) {
      throw new ForbiddenError({
        code: 'ACCESO_CIUDADANO_DENEGADO',
        detail: 'Un solicitante ciudadano no tiene acceso a borradores ni flujos internos de Resoluciones Institucionales.',
      });
    }
    if (esAuditorSoloLectura(actor)) {
      throw new ForbiddenError({
        code: 'PERFIL_SOLO_LECTURA_AUDITORIA',
        detail: 'Los auditores sin facultades de modificación tienen acceso denegado a la gestión de Resoluciones Institucionales (RES).',
      });
    }
  }

  public async validarAccesoCustodiaExpedienteParaRes(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    expedienteId: string,
  ): Promise<{
    expediente_id: string;
    codigo_expediente: string;
    estado_actual: string;
    area_actual_id: string;
  }> {
    this.exigirActorInstitucionalNoAuditor(actor);
    const resExp = await db.query<{
      expediente_id: string;
      codigo_expediente: string;
      solicitante_id: string | null;
      estado_actual: string | null;
      area_actual_id: string | null;
    }>(
      `SELECT e.expediente_id::text,
              e.codigo_expediente,
              e.solicitante_id::text,
              COALESCE(ea.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
              COALESCE(ea.area_actual_id, e.area_destino_id::text) AS area_actual_id
         FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );

    if (resExp.rowCount === 0) {
      throw new NotFoundError({ detail: 'El expediente destino para vincular la resolución no existe.' });
    }

    const exp = resExp.rows[0];
    if (actor.idPersona && exp.solicitante_id && actor.idPersona === exp.solicitante_id) {
      throw new ForbiddenError({
        code: 'AUTOATENCION_PROHIBIDA',
        detail: 'El actor no puede vincular ni proyectar una resolución sobre un expediente donde figura como solicitante.',
      });
    }

    const estadoActual = (exp.estado_actual ?? 'REGISTRADO').toUpperCase();
    if (['EN_FIRMA', 'RESUELTO', 'ARCHIVADO'].includes(estadoActual)) {
      throw new ConflictError({
        code: 'EXPEDIENTE_ESTADO_NO_VINCULABLE_RES',
        message: `El expediente ${exp.codigo_expediente} se encuentra en estado ${estadoActual}. En Fase 2A no se permite vincular borradores RES sobre expedientes EN_FIRMA, RESUELTO ni ARCHIVADO.`,
      });
    }

    const areaActualId = exp.area_actual_id;
    const unidadesActor = await obtenerUnidadesVigentesActor(db, actor);
    if (!areaActualId || !UUID_RE.test(areaActualId) || !unidadesActor.has(areaActualId)) {
      throw new ForbiddenError({
        code: 'CUSTODIA_EXPEDIENTE_REQUERIDA',
        detail: `Acceso denegado: el expediente ${exp.codigo_expediente} no se encuentra bajo custodia vigente de su unidad orgánica.`,
      });
    }

    return {
      expediente_id: exp.expediente_id,
      codigo_expediente: exp.codigo_expediente,
      estado_actual: estadoActual,
      area_actual_id: areaActualId,
    };
  }

  public async evaluarCapacidadesResolucion(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    areaEmisoraId: string,
  ): Promise<CapacidadesResolucionActorDto> {
    const resArea = await db.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = true`,
      [areaEmisoraId],
    );
    const areaCodigo = resArea.rows[0]?.codigo ?? 'DESCONOCIDA';
    const esLab = esEntornoLaboratorioPlantillas();

    if (esCiudadanoActor(actor) || esAuditorSoloLectura(actor)) {
      return {
        area_id: areaEmisoraId,
        area_codigo: areaCodigo,
        puede_redactar: false,
        puede_revisar: false,
        puede_enviar_revision: false,
        puede_devolver: false,
        puede_preparar_firma_oficial: false,
        puede_firmar_oficial: false,
        puede_emitir_oficial: false,
        es_entorno_laboratorio: esLab,
        motivo_denegacion_redactar: 'Acceso denegado: el actor no posee facultades para redactar Resoluciones Institucionales.',
        motivo_denegacion_revisar: 'Acceso denegado: el actor no posee facultades para revisar Resoluciones Institucionales.',
        motivo_bloqueo_emision_oficial: MOTIVO_BLOQUEO_OFICIAL_RES,
        dependencias_fase2b: [...DEPENDENCIAS_FASE2B_RES],
      };
    }

    const [polRedactar, polRevisar] = await Promise.all([
      evaluarPoliticaDocumentalUnidad(db, actor, {
        areaEmisoraId,
        tipoDocumentalCodigo: 'RES',
        accion: 'REDACTAR',
      }),
      evaluarPoliticaDocumentalUnidad(db, actor, {
        areaEmisoraId,
        areaDestinatariaId: areaEmisoraId,
        tipoDocumentalCodigo: 'RES',
        accion: 'REVISAR',
      }),
    ]);

    return {
      area_id: areaEmisoraId,
      area_codigo: areaCodigo,
      puede_redactar: polRedactar.autorizado,
      puede_revisar: polRevisar.autorizado,
      puede_enviar_revision: polRedactar.autorizado,
      puede_devolver: polRevisar.autorizado,
      puede_preparar_firma_oficial: false,
      puede_firmar_oficial: false,
      puede_emitir_oficial: false,
      es_entorno_laboratorio: esLab,
      motivo_denegacion_redactar: polRedactar.motivo_denegacion,
      motivo_denegacion_revisar: polRevisar.motivo_denegacion,
      motivo_bloqueo_emision_oficial: MOTIVO_BLOQUEO_OFICIAL_RES,
      dependencias_fase2b: [...DEPENDENCIAS_FASE2B_RES],
    };
  }

  public async validarDatosResolucion(
    db: Pool | PoolClient,
    areaEmisoraId: string,
    rawDatos: unknown,
  ): Promise<DatosResolucionInstitucionalDto> {
    const parsed = datosResolucionInstitucionalSchema.safeParse(rawDatos);
    if (!parsed.success) {
      throw new ValidationError({
        invalidParams: parsed.error.issues.map((issue) => ({
          name: `datos_resolucion.${issue.path.join('.')}`,
          reason: issue.message,
        })),
      });
    }

    const datos = parsed.data;
    if (datos.unidad_revision_area_id) {
      const resRev = await db.query<{ area_id: string; vigente: boolean }>(
        `SELECT area_id::text, vigente FROM sigd_org.area WHERE area_id = $1::uuid`,
        [datos.unidad_revision_area_id],
      );
      if (resRev.rowCount === 0 || !resRev.rows[0].vigente) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'datos_resolucion.unidad_revision_area_id',
              reason: 'La unidad de revisión seleccionada no existe o no está vigente.',
            },
          ],
        });
      }
    }

    // Normalizar fecha si no fue enviada
    return {
      ...datos,
      unidad_revision_area_id: datos.unidad_revision_area_id ?? null,
      fecha_borrador: datos.fecha_borrador || this.ahora().toISOString().slice(0, 10),
    };
  }

  public async registrarCreacionResolucion(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      expedienteId: string | null;
      datosResolucion: DatosResolucionInstitucionalDto;
      asunto: string;
      sha256Preliminar: string;
    },
  ): Promise<void> {
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(cliente);

    const m73Ok = await this.verificarTablasM73(cliente);
    if (!m73Ok) {
      throw new AppError({
        status: 500,
        code: 'ESQUEMA_RESOLUCION_M73_AUSENTE',
        message: 'Las tablas de Resoluciones Institucionales (M73) no están instaladas en sigd_lab.',
      });
    }

    let custodiaAreaId: string | null = null;
    let custodiaEstado: string | null = null;
    let vinculadoEn: Date | null = null;

    if (params.expedienteId) {
      const custodia = await this.validarAccesoCustodiaExpedienteParaRes(
        cliente,
        actor,
        params.expedienteId,
      );
      custodiaAreaId = custodia.area_actual_id;
      custodiaEstado = custodia.estado_actual;
      vinculadoEn = this.ahora();
    }

    const codigoTrazabilidad = generarCodigoTrazabilidadResolucion(params.documentoId);
    const fechaBorrador = params.datosResolucion.fecha_borrador || this.ahora().toISOString().slice(0, 10);

    await cliente.query(
      `INSERT INTO sigd_doc.resolucion_institucional_detalle (
         documento_interno_id,
         codigo_trazabilidad,
         tipo_resolucion,
         unidad_proyectista_area_id,
         unidad_revision_area_id,
         estado_resolucion,
         vistos,
         considerandos,
         articulos,
         disposiciones_finales,
         referencias_documentales,
         distribucion,
         fecha_borrador,
         version_documental,
         expediente_custodia_area_id,
         expediente_custodia_estado,
         vinculado_expediente_en,
         es_solo_laboratorio,
         autoridad_confirmada_oficial,
         motivo_bloqueo_emision,
         actualizado_por
       ) VALUES (
         $1::uuid, $2, $3, $4::uuid, $5::uuid, 'BORRADOR',
         $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb,
         $12::date, 1, $13::uuid, $14, $15, TRUE, FALSE, $16, $17::uuid
       )`,
      [
        params.documentoId,
        codigoTrazabilidad,
        params.datosResolucion.tipo_resolucion,
        params.areaEmisoraId,
        params.datosResolucion.unidad_revision_area_id ?? null,
        params.datosResolucion.vistos,
        JSON.stringify(params.datosResolucion.considerandos),
        JSON.stringify(params.datosResolucion.articulos),
        JSON.stringify(params.datosResolucion.disposiciones_finales),
        JSON.stringify(params.datosResolucion.referencias_documentales),
        JSON.stringify(params.datosResolucion.distribucion),
        fechaBorrador,
        custodiaAreaId,
        custodiaEstado,
        vinculadoEn,
        MOTIVO_BLOQUEO_OFICIAL_RES,
        actor.idUsuario,
      ],
    );

    if (params.expedienteId) {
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
         ) VALUES ($1::uuid, $2::uuid, 'VINCULACION_BORRADOR', NULL, NULL, 'BORRADOR', $3, $4, $5::uuid)`,
        [
          params.documentoId,
          params.expedienteId,
          params.sha256Preliminar,
          `Vinculación inicial de borrador RES v1 bajo custodia ${custodiaAreaId} (${custodiaEstado})`,
          actor.idUsuario,
        ],
      );
    }

    await cliente.query(
      `INSERT INTO sigd_doc.resolucion_institucional_historial (
         documento_interno_id,
         version_documental,
         tipo_evento,
         estado_anterior,
         estado_posterior,
         actor_usuario_id,
         area_actor_id,
         sha256_pdf,
         snapshot_datos,
         detalle
       ) VALUES ($1::uuid, 1, 'CREACION', NULL, 'BORRADOR', $2::uuid, $3::uuid, $4, $5::jsonb, $6)`,
      [
        params.documentoId,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Preliminar,
        JSON.stringify({
          asunto: params.asunto,
          tipo_resolucion: params.datosResolucion.tipo_resolucion,
          unidad_revision_area_id: params.datosResolucion.unidad_revision_area_id ?? null,
          expediente_id: params.expedienteId,
          custodia_area_id: custodiaAreaId,
          custodia_estado: custodiaEstado,
          vistos: params.datosResolucion.vistos,
          considerandos: params.datosResolucion.considerandos,
          articulos: params.datosResolucion.articulos,
          disposiciones_finales: params.datosResolucion.disposiciones_finales,
          referencias_documentales: params.datosResolucion.referencias_documentales,
          distribucion: params.datosResolucion.distribucion,
        }),
        'Creación de borrador provisional de Resolución Institucional (v1, sin correlativo oficial).',
      ],
    );
  }

  public async registrarActualizacionResolucion(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      datosResolucion: DatosResolucionInstitucionalDto;
      asunto: string;
      sha256Preliminar: string;
      versionEsperada?: number;
    },
  ): Promise<void> {
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(cliente);

    const resDet = await cliente.query<{
      version_documental: number;
      estado_resolucion: EstadoResolucionInstitucional;
    }>(
      `SELECT version_documental, estado_resolucion
         FROM sigd_doc.resolucion_institucional_detalle
        WHERE documento_interno_id = $1::uuid
        FOR UPDATE`,
      [params.documentoId],
    );

    if (resDet.rowCount === 0) {
      throw new NotFoundError({ detail: 'Detalle de Resolución Institucional no encontrado.' });
    }
    const actual = resDet.rows[0];
    if (actual.estado_resolucion !== 'BORRADOR') {
      throw new ConflictError({
        code: 'RESOLUCION_CONGELADA_NO_EDITABLE',
        message: `El borrador de resolución se encuentra en estado ${actual.estado_resolucion} y no puede editarse sin devolución previa.`,
      });
    }
    if (params.versionEsperada !== undefined && params.versionEsperada !== actual.version_documental) {
      throw new ConflictError({
        code: 'CONFLICTO_EDICION_CONCURRENTE',
        message: `Conflicto de concurrencia: se esperaba la versión v${params.versionEsperada}, pero la versión vigente es v${actual.version_documental}.`,
      });
    }

    const nuevaVersion = actual.version_documental + 1;
    const fechaBorrador = params.datosResolucion.fecha_borrador || this.ahora().toISOString().slice(0, 10);

    await cliente.query(
      `UPDATE sigd_doc.resolucion_institucional_detalle
          SET tipo_resolucion = $2,
              unidad_revision_area_id = $3::uuid,
              vistos = $4,
              considerandos = $5::jsonb,
              articulos = $6::jsonb,
              disposiciones_finales = $7::jsonb,
              referencias_documentales = $8::jsonb,
              distribucion = $9::jsonb,
              fecha_borrador = $10::date,
              version_documental = $11,
              revisado_por = NULL,
              revisado_en = NULL,
              actualizado_por = $12::uuid,
              actualizado_en = now()
        WHERE documento_interno_id = $1::uuid`,
      [
        params.documentoId,
        params.datosResolucion.tipo_resolucion,
        params.datosResolucion.unidad_revision_area_id ?? null,
        params.datosResolucion.vistos,
        JSON.stringify(params.datosResolucion.considerandos),
        JSON.stringify(params.datosResolucion.articulos),
        JSON.stringify(params.datosResolucion.disposiciones_finales),
        JSON.stringify(params.datosResolucion.referencias_documentales),
        JSON.stringify(params.datosResolucion.distribucion),
        fechaBorrador,
        nuevaVersion,
        actor.idUsuario,
      ],
    );

    await cliente.query(
      `INSERT INTO sigd_doc.resolucion_institucional_historial (
         documento_interno_id,
         version_documental,
         tipo_evento,
         estado_anterior,
         estado_posterior,
         actor_usuario_id,
         area_actor_id,
         sha256_pdf,
         snapshot_datos,
         detalle
       ) VALUES ($1::uuid, $2, 'EDICION_BORRADOR', 'BORRADOR', 'BORRADOR', $3::uuid, $4::uuid, $5, $6::jsonb, $7)`,
      [
        params.documentoId,
        nuevaVersion,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Preliminar,
        JSON.stringify({
          asunto: params.asunto,
          tipo_resolucion: params.datosResolucion.tipo_resolucion,
          unidad_revision_area_id: params.datosResolucion.unidad_revision_area_id ?? null,
          vistos: params.datosResolucion.vistos,
          considerandos: params.datosResolucion.considerandos,
          articulos: params.datosResolucion.articulos,
          disposiciones_finales: params.datosResolucion.disposiciones_finales,
          referencias_documentales: params.datosResolucion.referencias_documentales,
          distribucion: params.datosResolucion.distribucion,
        }),
        `Actualización de borrador de Resolución Institucional (v${actual.version_documental} -> v${nuevaVersion}, sin alterar versiones previas).`,
      ],
    );
  }

  public async registrarVinculoExpedienteHistorial(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      expedienteId: string;
      custodiaAreaId: string;
      custodiaEstado: string;
      sha256Documento: string | null;
      observacion?: string | null;
    },
  ): Promise<{ version_documental: number }> {
    const resDet = await cliente.query<{
      version_documental: number;
      estado_resolucion: EstadoResolucionInstitucional;
    }>(
      `UPDATE sigd_doc.resolucion_institucional_detalle
          SET expediente_custodia_area_id = $2::uuid,
              expediente_custodia_estado = $3,
              vinculado_expediente_en = now(),
              actualizado_por = $4::uuid,
              actualizado_en = now()
        WHERE documento_interno_id = $1::uuid
        RETURNING version_documental, estado_resolucion`,
      [params.documentoId, params.custodiaAreaId, params.custodiaEstado, actor.idUsuario],
    );

    if (resDet.rowCount === 0) {
      throw new NotFoundError({ detail: 'Detalle de Resolución Institucional no encontrado al vincular expediente.' });
    }
    const { version_documental, estado_resolucion } = resDet.rows[0];

    await cliente.query(
      `INSERT INTO sigd_doc.resolucion_institucional_historial (
         documento_interno_id,
         version_documental,
         tipo_evento,
         estado_anterior,
         estado_posterior,
         actor_usuario_id,
         area_actor_id,
         sha256_pdf,
         snapshot_datos,
         detalle
       ) VALUES ($1::uuid, $2, 'VINCULADA_A_EXPEDIENTE', $3, $3, $4::uuid, $5::uuid, $6, $7::jsonb, $8)`,
      [
        params.documentoId,
        version_documental,
        estado_resolucion,
        actor.idUsuario,
        params.custodiaAreaId,
        params.sha256Documento,
        JSON.stringify({
          expediente_id: params.expedienteId,
          custodia_area_id: params.custodiaAreaId,
          custodia_estado: params.custodiaEstado,
          version_documental,
        }),
        params.observacion?.trim() ||
          `Borrador RES v${version_documental} vinculado al expediente ${params.expedienteId} bajo custodia ${params.custodiaAreaId} (${params.custodiaEstado}).`,
      ],
    );

    return { version_documental };
  }

  public async verificarAccesoLecturaRes(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
    areaEmisoraId: string,
  ): Promise<{
    puedeRedactar: boolean;
    puedeRevisar: boolean;
    unidadRevisionAreaId: string | null;
    estadoResolucion: EstadoResolucionInstitucional;
    creadoPor: string;
  }> {
    this.exigirActorInstitucionalNoAuditor(actor);

    const resMeta = await db.query<{
      unidad_revision_area_id: string | null;
      estado_resolucion: EstadoResolucionInstitucional;
      creado_por: string;
    }>(
      `SELECT d.unidad_revision_area_id::text,
              d.estado_resolucion,
              di.creado_por::text
         FROM sigd_doc.resolucion_institucional_detalle d
         JOIN sigd_doc.documento_interno di ON di.documento_interno_id = d.documento_interno_id
        WHERE d.documento_interno_id = $1::uuid`,
      [documentoId],
    );

    if (resMeta.rowCount === 0) {
      throw new NotFoundError({ detail: 'Resolución Institucional no encontrada.' });
    }
    const meta = resMeta.rows[0];

    const [polRedactar, polRevisar] = await Promise.all([
      evaluarPoliticaDocumentalUnidad(db, actor, {
        areaEmisoraId,
        tipoDocumentalCodigo: 'RES',
        accion: 'REDACTAR',
      }),
      evaluarPoliticaDocumentalUnidad(db, actor, {
        areaEmisoraId,
        areaDestinatariaId: meta.unidad_revision_area_id ?? areaEmisoraId,
        tipoDocumentalCodigo: 'RES',
        accion: 'REVISAR',
      }),
    ]);

    const puedeRedactar = polRedactar.autorizado;
    const puedeRevisar = polRevisar.autorizado;

    if (!puedeRedactar && !puedeRevisar) {
      throw new ForbiddenError({
        code: polRevisar.codigo_denegacion ?? polRedactar.codigo_denegacion ?? 'POLITICA_RES_EXPLICITA_AUSENTE',
        detail:
          polRevisar.motivo_denegacion ??
          polRedactar.motivo_denegacion ??
          'Denegación por defecto: el usuario no cuenta con política explícita REDACTAR o REVISAR para esta Resolución Institucional.',
      });
    }

    return {
      puedeRedactar,
      puedeRevisar,
      unidadRevisionAreaId: meta.unidad_revision_area_id,
      estadoResolucion: meta.estado_resolucion,
      creadoPor: meta.creado_por,
    };
  }

  public async obtenerDetalleYHistorial(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
  ): Promise<{ detalle: ResolucionDetalleDto | null; historial: ResolucionHistorialItemDto[] }> {
    this.exigirActorInstitucionalNoAuditor(actor);
    if (!(await this.verificarTablasM73(db))) {
      return { detalle: null, historial: [] };
    }

    const resDet = await db.query<{
      documento_interno_id: string;
      codigo_trazabilidad: string;
      tipo_resolucion: TipoResolucionInstitucional;
      unidad_proyectista_area_id: string;
      unidad_proyectista_codigo: string | null;
      unidad_proyectista_nombre: string | null;
      unidad_revision_area_id: string | null;
      unidad_revision_codigo: string | null;
      unidad_revision_nombre: string | null;
      estado_resolucion: EstadoResolucionInstitucional;
      vistos: string;
      considerandos: string[];
      articulos: ArticuloResolucionInstitucionalDto[];
      disposiciones_finales: string[];
      referencias_documentales: ReferenciaResolucionInstitucionalDto[];
      distribucion: string[];
      fecha_borrador: string;
      version_documental: number;
      expediente_custodia_area_id: string | null;
      expediente_custodia_area_codigo: string | null;
      expediente_custodia_estado: string | null;
      vinculado_expediente_en: string | null;
      ultima_observacion: string | null;
      es_solo_laboratorio: boolean;
      autoridad_confirmada_oficial: boolean;
      motivo_bloqueo_emision: string | null;
      revisado_por: string | null;
      revisado_por_nombre: string | null;
      revisado_en: string | null;
      actualizado_en: string;
    }>(
      `SELECT d.documento_interno_id::text,
              d.codigo_trazabilidad,
              d.tipo_resolucion,
              d.unidad_proyectista_area_id::text,
              ap.codigo AS unidad_proyectista_codigo,
              ap.nombre AS unidad_proyectista_nombre,
              d.unidad_revision_area_id::text,
              ar.codigo AS unidad_revision_codigo,
              ar.nombre AS unidad_revision_nombre,
              d.estado_resolucion,
              d.vistos,
              d.considerandos,
              d.articulos,
              d.disposiciones_finales,
              d.referencias_documentales,
              d.distribucion,
              d.fecha_borrador::text,
              d.version_documental,
              d.expediente_custodia_area_id::text,
              ac.codigo AS expediente_custodia_area_codigo,
              d.expediente_custodia_estado,
              d.vinculado_expediente_en::text,
              d.ultima_observacion,
              d.es_solo_laboratorio,
              d.autoridad_confirmada_oficial,
              d.motivo_bloqueo_emision,
              d.revisado_por::text,
              COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), cu.usuario) AS revisado_por_nombre,
              d.revisado_en::text,
              d.actualizado_en::text
         FROM sigd_doc.resolucion_institucional_detalle d
         JOIN sigd_org.area ap ON ap.area_id = d.unidad_proyectista_area_id
    LEFT JOIN sigd_org.area ar ON ar.area_id = d.unidad_revision_area_id
    LEFT JOIN sigd_org.area ac ON ac.area_id = d.expediente_custodia_area_id
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = d.revisado_por
    LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
        WHERE d.documento_interno_id = $1::uuid`,
      [documentoId],
    );

    if (resDet.rowCount === 0) {
      return { detalle: null, historial: [] };
    }
    const row = resDet.rows[0];
    await this.verificarAccesoLecturaRes(db, actor, documentoId, row.unidad_proyectista_area_id);

    const resHist = await db.query<{
      historial_id: string;
      version_documental: number;
      tipo_evento: string;
      estado_anterior: string | null;
      estado_posterior: string;
      actor_usuario_id: string | null;
      actor_nombre: string | null;
      area_actor_id: string | null;
      area_actor_codigo: string | null;
      sha256_pdf: string | null;
      snapshot_datos: Record<string, unknown>;
      detalle: string | null;
      creado_en: string;
    }>(
      `SELECT h.historial_id::text,
              h.version_documental,
              h.tipo_evento,
              h.estado_anterior,
              h.estado_posterior,
              h.actor_usuario_id::text,
              COALESCE(pn.nombre_completo, TRIM(pn.nombres || ' ' || pn.apellidos), cu.usuario) AS actor_nombre,
              h.area_actor_id::text,
              a.codigo AS area_actor_codigo,
              h.sha256_pdf,
              h.snapshot_datos,
              h.detalle,
              h.creado_en::text
         FROM sigd_doc.resolucion_institucional_historial h
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
    LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
    LEFT JOIN sigd_org.area a ON a.area_id = h.area_actor_id
        WHERE h.documento_interno_id = $1::uuid
        ORDER BY h.creado_en DESC, h.version_documental DESC`,
      [documentoId],
    );

    const detalle: ResolucionDetalleDto = {
      ...row,
      considerandos: Array.isArray(row.considerandos) ? row.considerandos : [],
      articulos: Array.isArray(row.articulos) ? row.articulos : [],
      disposiciones_finales: Array.isArray(row.disposiciones_finales) ? row.disposiciones_finales : [],
      referencias_documentales: Array.isArray(row.referencias_documentales) ? row.referencias_documentales : [],
      distribucion: Array.isArray(row.distribucion) ? row.distribucion : [],
      motivos_bloqueo: [
        MOTIVO_BLOQUEO_OFICIAL_RES,
        'Formato RESOLUCION_A4_V1 y sigla DIR pendientes de aprobación oficial.',
      ],
      dependencias_pendientes: [...DEPENDENCIAS_FASE2B_RES],
    };

    return {
      detalle,
      historial: resHist.rows,
    };
  }

  private async cargarDocumentoResParaTransicion(cliente: PoolClient, documentoId: string) {
    const res = await cliente.query<{
      documento_interno_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      expediente_id: string | null;
      asunto: string;
      estado: string;
      creado_por: string;
      sha256_preliminar: string | null;
      codigo_trazabilidad: string;
      tipo_resolucion: TipoResolucionInstitucional;
      unidad_proyectista_area_id: string;
      unidad_revision_area_id: string | null;
      estado_resolucion: EstadoResolucionInstitucional;
      version_documental: number;
      ultima_clave_idempotencia: string | null;
      vistos: string;
      considerandos: string[];
      articulos: ArticuloResolucionInstitucionalDto[];
      disposiciones_finales: string[];
      referencias_documentales: ReferenciaResolucionInstitucionalDto[];
      distribucion: string[];
    }>(
      `SELECT di.documento_interno_id::text,
              td.codigo AS tipo_codigo,
              di.area_emisora_id::text,
              di.expediente_id::text,
              di.asunto,
              di.estado,
              di.creado_por::text,
              di.sha256_preliminar,
              d.codigo_trazabilidad,
              d.tipo_resolucion,
              d.unidad_proyectista_area_id::text,
              d.unidad_revision_area_id::text,
              d.estado_resolucion,
              d.version_documental,
              d.ultima_clave_idempotencia,
              d.vistos,
              d.considerandos,
              d.articulos,
              d.disposiciones_finales,
              d.referencias_documentales,
              d.distribucion
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_doc.resolucion_institucional_detalle d ON d.documento_interno_id = di.documento_interno_id
        WHERE di.documento_interno_id = $1::uuid
        FOR UPDATE OF di`,
      [documentoId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Resolución Institucional no encontrada.' });
    }
    const row = res.rows[0];
    if (row.tipo_codigo !== 'RES') {
      throw new AppError({
        status: 422,
        code: 'TIPO_DOCUMENTO_NO_ES_RESOLUCION',
        message: `El documento ${documentoId} es de tipo ${row.tipo_codigo} y no corresponde a Resoluciones Institucionales (RES).`,
      });
    }
    return row;
  }

  public async enviarARevision(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
    claveHeader?: string | null,
  ): Promise<{ estado: string; estado_resolucion: EstadoResolucionInstitucional; version_documental: number; idempotente: boolean }> {
    this.exigirNoAutoPrivilegio(rawBody ?? {});
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const parsed = enviarRevisionResolucionSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ValidationError({
        invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
      });
    }
    const dto = parsed.data;
    const claveIdempotencia = claveHeader?.trim() || dto.clave_idempotencia?.trim() || null;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyResolucion(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoResParaTransicion(cliente, documentoId);
      const polRedactar = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        tipoDocumentalCodigo: 'RES',
        accion: 'REDACTAR',
      });
      if (!polRedactar.autorizado) {
        throw new ForbiddenError({
          code: polRedactar.codigo_denegacion ?? 'SIN_COMPETENCIA_REDACTAR_RES',
          detail: polRedactar.motivo_denegacion ?? 'No cuenta con política explícita para enviar este borrador RES a revisión.',
        });
      }

      if (
        claveIdempotencia &&
        doc.ultima_clave_idempotencia === claveIdempotencia &&
        doc.estado_resolucion === 'PENDIENTE_REVISION'
      ) {
        await cliente.query('COMMIT');
        return {
          estado: doc.estado,
          estado_resolucion: doc.estado_resolucion,
          version_documental: doc.version_documental,
          idempotente: true,
        };
      }

      if (doc.estado !== 'BORRADOR' || doc.estado_resolucion !== 'BORRADOR') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo un borrador en estado BORRADOR puede enviarse a revisión (actual: ${doc.estado}/${doc.estado_resolucion}).`,
        });
      }

      if (dto.version_esperada !== undefined && dto.version_esperada !== doc.version_documental) {
        throw new ConflictError({
          code: 'CONFLICTO_EDICION_CONCURRENTE',
          message: `Conflicto de concurrencia: versión esperada v${dto.version_esperada}, versión actual v${doc.version_documental}.`,
        });
      }

      let unidadRevisionId = dto.unidad_revision_area_id ?? doc.unidad_revision_area_id ?? null;
      if (!unidadRevisionId) {
        const resDir = await cliente.query<{ area_id: string }>(
          `SELECT area_id::text FROM sigd_org.area WHERE codigo = 'DIR' AND vigente = true LIMIT 1`,
        );
        unidadRevisionId = resDir.rows[0]?.area_id ?? doc.area_emisora_id;
      } else {
        const resAreaRev = await cliente.query<{ area_id: string }>(
          `SELECT area_id::text FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = true`,
          [unidadRevisionId],
        );
        if (resAreaRev.rowCount === 0) {
          throw new ValidationError({
            invalidParams: [{ name: 'unidad_revision_area_id', reason: 'La unidad de revisión no existe o no está vigente.' }],
          });
        }
      }

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'PENDIENTE_REVISION',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      await cliente.query(
        `UPDATE sigd_doc.resolucion_institucional_detalle
            SET estado_resolucion = 'PENDIENTE_REVISION',
                unidad_revision_area_id = $2::uuid,
                ultima_clave_idempotencia = COALESCE($3, ultima_clave_idempotencia),
                actualizado_por = $4::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, unidadRevisionId, claveIdempotencia, actor.idUsuario],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.resolucion_institucional_historial (
           documento_interno_id,
           version_documental,
           tipo_evento,
           estado_anterior,
           estado_posterior,
           actor_usuario_id,
           area_actor_id,
           sha256_pdf,
           clave_idempotencia,
           snapshot_datos,
           detalle
         ) VALUES ($1::uuid, $2, 'ENVIADA_A_REVISION', 'BORRADOR', 'PENDIENTE_REVISION', $3::uuid, $4::uuid, $5, $6, $7::jsonb, $8)`,
        [
          documentoId,
          doc.version_documental,
          actor.idUsuario,
          doc.area_emisora_id,
          doc.sha256_preliminar,
          claveIdempotencia,
          JSON.stringify({
            unidad_revision_area_id: unidadRevisionId,
            asunto: doc.asunto,
            vistos: doc.vistos,
            considerandos: doc.considerandos,
            articulos: doc.articulos,
          }),
          dto.observacion?.trim() ||
            `Borrador v${doc.version_documental} enviado a revisión interna provisional (sin correlativo oficial).`,
        ],
      );

      await cliente.query('COMMIT');
      return {
        estado: 'PENDIENTE_REVISION',
        estado_resolucion: 'PENDIENTE_REVISION',
        version_documental: doc.version_documental,
        idempotente: false,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async observarResolucion(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
    claveHeader?: string | null,
  ): Promise<{ estado: string; estado_resolucion: EstadoResolucionInstitucional; version_documental: number; idempotente: boolean }> {
    this.exigirNoAutoPrivilegio(rawBody ?? {});
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const parsed = observarResolucionSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ValidationError({
        invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
      });
    }
    const dto = parsed.data;
    const claveIdempotencia = claveHeader?.trim() || dto.clave_idempotencia?.trim() || null;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyResolucion(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoResParaTransicion(cliente, documentoId);
      const areaRevisionObjetivo = doc.unidad_revision_area_id ?? doc.area_emisora_id;
      const polRevisar = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        areaDestinatariaId: areaRevisionObjetivo,
        tipoDocumentalCodigo: 'RES',
        accion: 'REVISAR',
      });
      if (!polRevisar.autorizado) {
        throw new ForbiddenError({
          code: polRevisar.codigo_denegacion ?? 'SIN_COMPETENCIA_REVISAR_RES',
          detail: polRevisar.motivo_denegacion ?? 'No cuenta con política explícita REVISAR para observar esta Resolución Institucional.',
        });
      }
      if (doc.creado_por === actor.idUsuario) {
        throw new ForbiddenError({
          code: 'AUTO_APROBACION_PROHIBIDA',
          detail: 'Separación de funciones: quien redactó el borrador de resolución no puede actuar como revisor del mismo.',
        });
      }

      const nuevoEstadoRes: EstadoResolucionInstitucional = dto.devolver_a_borrador ? 'BORRADOR' : 'OBSERVADA';
      const nuevoEstadoDoc = dto.devolver_a_borrador ? 'BORRADOR' : 'PENDIENTE_REVISION';

      if (
        claveIdempotencia &&
        doc.ultima_clave_idempotencia === claveIdempotencia &&
        doc.estado_resolucion === nuevoEstadoRes
      ) {
        await cliente.query('COMMIT');
        return {
          estado: doc.estado,
          estado_resolucion: doc.estado_resolucion,
          version_documental: doc.version_documental,
          idempotente: true,
        };
      }

      if (doc.estado_resolucion !== 'PENDIENTE_REVISION') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo puede registrarse observación cuando la resolución está en PENDIENTE_REVISION (actual: ${doc.estado_resolucion}).`,
        });
      }

      if (dto.version_esperada !== undefined && dto.version_esperada !== doc.version_documental) {
        throw new ConflictError({
          code: 'CONFLICTO_EDICION_CONCURRENTE',
          message: `Conflicto de concurrencia: versión esperada v${dto.version_esperada}, versión actual v${doc.version_documental}.`,
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = $2,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, nuevoEstadoDoc],
      );

      await cliente.query(
        `UPDATE sigd_doc.resolucion_institucional_detalle
            SET estado_resolucion = $2,
                ultima_observacion = $3,
                ultima_clave_idempotencia = COALESCE($4, ultima_clave_idempotencia),
                revisado_por = $5::uuid,
                revisado_en = now(),
                actualizado_por = $5::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, nuevoEstadoRes, dto.observacion, claveIdempotencia, actor.idUsuario],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.resolucion_institucional_historial (
           documento_interno_id,
           version_documental,
           tipo_evento,
           estado_anterior,
           estado_posterior,
           actor_usuario_id,
           area_actor_id,
           sha256_pdf,
           clave_idempotencia,
           snapshot_datos,
           detalle
         ) VALUES ($1::uuid, $2, $3, 'PENDIENTE_REVISION', $4, $5::uuid, $6::uuid, $7, $8, $9::jsonb, $10)`,
        [
          documentoId,
          doc.version_documental,
          dto.devolver_a_borrador ? 'OBSERVADA_Y_DEVUELTA' : 'OBSERVACION_REGISTRADA',
          nuevoEstadoRes,
          actor.idUsuario,
          areaRevisionObjetivo,
          doc.sha256_preliminar,
          claveIdempotencia,
          JSON.stringify({
            observacion: dto.observacion,
            devolver_a_borrador: dto.devolver_a_borrador,
            version_documental: doc.version_documental,
          }),
          dto.observacion,
        ],
      );

      await cliente.query('COMMIT');
      return {
        estado: nuevoEstadoDoc,
        estado_resolucion: nuevoEstadoRes,
        version_documental: doc.version_documental,
        idempotente: false,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async devolverABorrador(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
    claveHeader?: string | null,
  ): Promise<{ estado: string; estado_resolucion: EstadoResolucionInstitucional; version_documental: number; idempotente: boolean }> {
    this.exigirNoAutoPrivilegio(rawBody ?? {});
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const parsed = devolverBorradorResolucionSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ValidationError({
        invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
      });
    }
    const dto = parsed.data;
    const claveIdempotencia = claveHeader?.trim() || dto.clave_idempotencia?.trim() || null;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyResolucion(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoResParaTransicion(cliente, documentoId);
      if (
        claveIdempotencia &&
        doc.ultima_clave_idempotencia === claveIdempotencia &&
        doc.estado_resolucion === 'BORRADOR'
      ) {
        await cliente.query('COMMIT');
        return {
          estado: doc.estado,
          estado_resolucion: doc.estado_resolucion,
          version_documental: doc.version_documental,
          idempotente: true,
        };
      }

      if (!['PENDIENTE_REVISION', 'OBSERVADA', 'REVISION_CONFORME'].includes(doc.estado_resolucion)) {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `No se puede devolver a borrador desde el estado actual ${doc.estado_resolucion}.`,
        });
      }

      const areaRevisionObjetivo = doc.unidad_revision_area_id ?? doc.area_emisora_id;
      const [polRevisar, polRedactar] = await Promise.all([
        evaluarPoliticaDocumentalUnidad(cliente, actor, {
          areaEmisoraId: doc.area_emisora_id,
          areaDestinatariaId: areaRevisionObjetivo,
          tipoDocumentalCodigo: 'RES',
          accion: 'REVISAR',
        }),
        evaluarPoliticaDocumentalUnidad(cliente, actor, {
          areaEmisoraId: doc.area_emisora_id,
          tipoDocumentalCodigo: 'RES',
          accion: 'REDACTAR',
        }),
      ]);

      // Si ya fue OBSERVADA por el revisor, el redactor puede retomar el borrador para subsanar;
      // de lo contrario se exige política explícita REVISAR y separación de funciones.
      const permitidoPorObservacion = doc.estado_resolucion === 'OBSERVADA' && polRedactar.autorizado;
      const permitidoPorRevisor = polRevisar.autorizado && doc.creado_por !== actor.idUsuario;

      if (!permitidoPorObservacion && !permitidoPorRevisor) {
        if (polRevisar.autorizado && doc.creado_por === actor.idUsuario) {
          throw new ForbiddenError({
            code: 'AUTO_APROBACION_PROHIBIDA',
            detail: 'Separación de funciones: el creador no puede autorizar ni devolver su propia revisión.',
          });
        }
        throw new ForbiddenError({
          code: polRevisar.codigo_denegacion ?? 'SIN_COMPETENCIA_DEVOLVER_RES',
          detail: polRevisar.motivo_denegacion ?? 'No posee facultad explícita REVISAR para devolver este borrador.',
        });
      }

      if (dto.version_esperada !== undefined && dto.version_esperada !== doc.version_documental) {
        throw new ConflictError({
          code: 'CONFLICTO_EDICION_CONCURRENTE',
          message: `Conflicto de concurrencia: versión esperada v${dto.version_esperada}, versión actual v${doc.version_documental}.`,
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'BORRADOR',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      await cliente.query(
        `UPDATE sigd_doc.resolucion_institucional_detalle
            SET estado_resolucion = 'BORRADOR',
                ultima_observacion = $2,
                ultima_clave_idempotencia = COALESCE($3, ultima_clave_idempotencia),
                actualizado_por = $4::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, dto.observacion, claveIdempotencia, actor.idUsuario],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.resolucion_institucional_historial (
           documento_interno_id,
           version_documental,
           tipo_evento,
           estado_anterior,
           estado_posterior,
           actor_usuario_id,
           area_actor_id,
           sha256_pdf,
           clave_idempotencia,
           snapshot_datos,
           detalle
         ) VALUES ($1::uuid, $2, 'DEVUELTA_A_BORRADOR', $3, 'BORRADOR', $4::uuid, $5::uuid, $6, $7, $8::jsonb, $9)`,
        [
          documentoId,
          doc.version_documental,
          doc.estado_resolucion,
          actor.idUsuario,
          permitidoPorRevisor ? areaRevisionObjetivo : doc.area_emisora_id,
          doc.sha256_preliminar,
          claveIdempotencia,
          JSON.stringify({ observacion: dto.observacion, version_documental: doc.version_documental }),
          dto.observacion,
        ],
      );

      await cliente.query('COMMIT');
      return {
        estado: 'BORRADOR',
        estado_resolucion: 'BORRADOR',
        version_documental: doc.version_documental,
        idempotente: false,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async aprobarRevisionLab(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
    claveHeader?: string | null,
  ): Promise<{ estado: string; estado_resolucion: EstadoResolucionInstitucional; version_documental: number; idempotente: boolean }> {
    this.exigirNoAutoPrivilegio(rawBody ?? {});
    this.exigirActorInstitucionalNoAuditor(actor);
    await this.verificarEntornoLaboratorioStrict(pool);

    const parsed = aprobarRevisionResolucionSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ValidationError({
        invalidParams: parsed.error.issues.map((i) => ({ name: i.path.join('.'), reason: i.message })),
      });
    }
    const dto = parsed.data;
    const claveIdempotencia = claveHeader?.trim() || dto.clave_idempotencia?.trim() || null;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyResolucion(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoResParaTransicion(cliente, documentoId);
      const areaRevisionObjetivo = doc.unidad_revision_area_id ?? doc.area_emisora_id;
      const polRevisar = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        areaDestinatariaId: areaRevisionObjetivo,
        tipoDocumentalCodigo: 'RES',
        accion: 'REVISAR',
      });
      if (!polRevisar.autorizado) {
        throw new ForbiddenError({
          code: polRevisar.codigo_denegacion ?? 'SIN_COMPETENCIA_REVISAR_RES',
          detail: polRevisar.motivo_denegacion ?? 'No cuenta con política explícita REVISAR para dar conformidad provisional.',
        });
      }
      if (doc.creado_por === actor.idUsuario) {
        throw new ForbiddenError({
          code: 'AUTO_APROBACION_PROHIBIDA',
          detail: 'Separación de funciones: quien proyectó el borrador no puede autoaprobar su revisión.',
        });
      }

      if (
        claveIdempotencia &&
        doc.ultima_clave_idempotencia === claveIdempotencia &&
        doc.estado_resolucion === 'REVISION_CONFORME'
      ) {
        await cliente.query('COMMIT');
        return {
          estado: doc.estado,
          estado_resolucion: doc.estado_resolucion,
          version_documental: doc.version_documental,
          idempotente: true,
        };
      }

      if (doc.estado_resolucion !== 'PENDIENTE_REVISION') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo puede aprobarse la revisión provisional desde PENDIENTE_REVISION (actual: ${doc.estado_resolucion}).`,
        });
      }

      if (dto.version_esperada !== undefined && dto.version_esperada !== doc.version_documental) {
        throw new ConflictError({
          code: 'CONFLICTO_EDICION_CONCURRENTE',
          message: `Conflicto de concurrencia: versión esperada v${dto.version_esperada}, versión actual v${doc.version_documental}.`,
        });
      }

      // Nunca pasa documento_interno a PENDIENTE_FIRMA ni EMITIDO ni FIRMADO ni asigna correlativo.
      await cliente.query(
        `UPDATE sigd_doc.resolucion_institucional_detalle
            SET estado_resolucion = 'REVISION_CONFORME',
                revisado_por = $2::uuid,
                revisado_en = now(),
                ultima_clave_idempotencia = COALESCE($3, ultima_clave_idempotencia),
                actualizado_por = $2::uuid,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, actor.idUsuario, claveIdempotencia],
      );

      await cliente.query(
        `INSERT INTO sigd_doc.resolucion_institucional_historial (
           documento_interno_id,
           version_documental,
           tipo_evento,
           estado_anterior,
           estado_posterior,
           actor_usuario_id,
           area_actor_id,
           sha256_pdf,
           clave_idempotencia,
           snapshot_datos,
           detalle
         ) VALUES ($1::uuid, $2, 'REVISION_CONFORME_LAB', 'PENDIENTE_REVISION', 'REVISION_CONFORME', $3::uuid, $4::uuid, $5, $6, $7::jsonb, $8)`,
        [
          documentoId,
          doc.version_documental,
          actor.idUsuario,
          areaRevisionObjetivo,
          doc.sha256_preliminar,
          claveIdempotencia,
          JSON.stringify({
            observacion: dto.observacion?.trim() || null,
            nota: 'Conformidad técnica de laboratorio; firma y emisión oficial reservadas a Fase 2B.',
          }),
          dto.observacion?.trim() ||
            'Revisión interna provisional conforme en sigd_lab (firma digital y emisión oficial deshabilitadas en Fase 2A).',
        ],
      );

      await cliente.query('COMMIT');
      return {
        estado: 'PENDIENTE_REVISION',
        estado_resolucion: 'REVISION_CONFORME',
        version_documental: doc.version_documental,
        idempotente: false,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async intentarEmisionOficialBloqueada(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
    accionIntentada: 'PREPARAR_FIRMA' | 'FIRMAR_OFICIAL' | 'EMITIR_OFICIAL',
    rawBody?: unknown,
  ): Promise<never> {
    this.exigirNoAutoPrivilegio(rawBody ?? {});
    this.exigirActorInstitucionalNoAuditor(actor);

    const resDoc = await db.query<{
      creado_por: string;
      estado_resolucion: string;
      unidad_proyectista_area_id: string;
    }>(
      `SELECT di.creado_por::text,
              d.estado_resolucion,
              d.unidad_proyectista_area_id::text
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.resolucion_institucional_detalle d ON d.documento_interno_id = di.documento_interno_id
        WHERE di.documento_interno_id = $1::uuid`,
      [documentoId],
    );

    if (resDoc.rowCount === 0) {
      throw new NotFoundError({ detail: 'Resolución Institucional no encontrada.' });
    }
    const meta = resDoc.rows[0];
    if (meta.creado_por === actor.idUsuario && !actor.esMockUnitarioSinBd) {
      throw new ForbiddenError({
        code: 'AUTO_APROBACION_PROHIBIDA',
        detail: 'Separación de funciones: quien redactó el borrador de resolución no puede autoaprobarlo ni firmarlo/emitirlo.',
      });
    }

    throw new AppError({
      status: 422,
      code: 'EMISION_RESOLUCION_BLOQUEADA_FASE2A',
      message: `Operación ${accionIntentada} rechazada: ${MOTIVO_BLOQUEO_OFICIAL_RES}`,
      detail: JSON.stringify({
        estado_resolucion: meta.estado_resolucion,
        motivos_bloqueo: [MOTIVO_BLOQUEO_OFICIAL_RES],
        dependencias_fase2b: DEPENDENCIAS_FASE2B_RES,
      }),
    });
  }

  /**
   * Bloque 5B-3 Fase 2B-1: Prevalidación de solo lectura entre DocuCore (`RES`) y RutaDoc.
   * Evalúa las 10 condiciones de elegibilidad sin mutar estados, sin emitir firmas digitales
   * ni correlativos, y diferenciando `PREPARACION_DOCUMENTAL_COMPLETA` de `FIRMA_OFICIAL_HABILITADA`.
   */
  public async evaluarPrevalidacionFirmaResolucion(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    documentoId: string,
    storage?: MemorandoStorageService,
  ): Promise<PrevalidacionFirmaResolucionDto> {
    this.exigirActorInstitucionalNoAuditor(actor);
    if (!(await this.verificarTablasM73(db))) {
      throw new NotFoundError({ detail: 'Tablas M73 de Resoluciones Institucionales no disponibles.' });
    }

    const resDoc = await db.query<{
      documento_interno_id: string;
      tipo_codigo: string;
      area_emisora_id: string;
      area_emisora_codigo: string;
      area_emisora_nombre: string;
      expediente_id: string | null;
      asunto: string;
      estado: string;
      numero_documento: string | null;
      numero_correlativo: number | null;
      cvd: string | null;
      sha256_preliminar: string | null;
      sha256_firmado: string | null;
      plantilla_doc: string | null;
      creado_por: string;
      codigo_trazabilidad: string;
      tipo_resolucion: TipoResolucionInstitucional;
      unidad_proyectista_area_id: string;
      unidad_revision_area_id: string | null;
      area_rev_codigo: string | null;
      area_rev_nombre: string | null;
      estado_resolucion: EstadoResolucionInstitucional;
      version_documental: number;
      expediente_custodia_area_id: string | null;
      expediente_custodia_estado: string | null;
      ultima_observacion: string | null;
      es_solo_laboratorio: boolean;
      autoridad_confirmada_oficial: boolean;
      revisado_por: string | null;
      revisado_en: string | null;
      tipo_aprobado_oficial: boolean | null;
      cfg_plantilla_codigo: string | null;
      plantilla_aprobada_oficial: boolean | null;
    }>(
      `SELECT di.documento_interno_id::text,
              td.codigo AS tipo_codigo,
              di.area_emisora_id::text,
              ap.codigo AS area_emisora_codigo,
              ap.nombre AS area_emisora_nombre,
              di.expediente_id::text,
              di.asunto,
              di.estado,
              di.numero_documento,
              di.numero_correlativo,
              di.cvd,
              di.sha256_preliminar,
              di.sha256_firmado,
              di.plantilla_codigo AS plantilla_doc,
              di.creado_por::text,
              d.codigo_trazabilidad,
              d.tipo_resolucion,
              d.unidad_proyectista_area_id::text,
              d.unidad_revision_area_id::text,
              ar.codigo AS area_rev_codigo,
              ar.nombre AS area_rev_nombre,
              d.estado_resolucion,
              d.version_documental,
              d.expediente_custodia_area_id::text,
              d.expediente_custodia_estado,
              d.ultima_observacion,
              d.es_solo_laboratorio,
              d.autoridad_confirmada_oficial,
              d.revisado_por::text,
              d.revisado_en::text,
              cfg.aprobado_oficial AS tipo_aprobado_oficial,
              cfg.plantilla_codigo AS cfg_plantilla_codigo,
              pl.aprobado_oficial AS plantilla_aprobada_oficial
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_doc.resolucion_institucional_detalle d ON d.documento_interno_id = di.documento_interno_id
         JOIN sigd_org.area ap ON ap.area_id = d.unidad_proyectista_area_id
    LEFT JOIN sigd_org.area ar ON ar.area_id = d.unidad_revision_area_id
    LEFT JOIN sigd_doc.configuracion_tipo_documento cfg ON cfg.tipo_documental_id = di.tipo_documental_id
    LEFT JOIN sigd_doc.plantilla_documental pl ON pl.codigo = COALESCE(di.plantilla_codigo, cfg.plantilla_codigo) AND pl.vigente = true
        WHERE di.documento_interno_id = $1::uuid
        LIMIT 1`,
      [documentoId],
    );

    if (resDoc.rowCount === 0 || resDoc.rows[0].tipo_codigo.toUpperCase() !== 'RES') {
      throw new NotFoundError({ detail: 'Resolución Institucional (RES) no encontrada en DocuCore.' });
    }
    const doc = resDoc.rows[0];
    await this.verificarAccesoLecturaRes(db, actor, documentoId, doc.unidad_proyectista_area_id);

    // Historial para verificar versión vigente, conformidades y observaciones abiertas
    const resHist = await db.query<{
      version_documental: number;
      tipo_evento: string;
      estado_posterior: string;
      sha256_pdf: string | null;
      creado_en: string;
    }>(
      `SELECT version_documental, tipo_evento, estado_posterior, sha256_pdf, creado_en::text
         FROM sigd_doc.resolucion_institucional_historial
        WHERE documento_interno_id = $1::uuid
        ORDER BY creado_en DESC, version_documental DESC`,
      [documentoId],
    );
    const historial = resHist.rows;
    const ultimoHist = historial[0] ?? null;
    const ultimaConformidad = historial.find((h) => h.tipo_evento === 'REVISION_CONFORME_LAB') ?? null;
    const ultimaObsIdx = historial.findIndex((h) => h.tipo_evento === 'OBSERVACION_REGISTRADA');
    const ultimaSubsanacionIdx = historial.findIndex((h) =>
      ['DEVUELTA_A_BORRADOR', 'REVISION_CONFORME_LAB', 'EDICION_BORRADOR'].includes(h.tipo_evento),
    );
    const tieneObsAbierta =
      doc.estado_resolucion === 'OBSERVADA' ||
      (ultimaObsIdx >= 0 && (ultimaSubsanacionIdx < 0 || ultimaObsIdx < ultimaSubsanacionIdx));

    // Expediente, custodia RutaDoc, TUPA y unicidad en sigd_doc.resolucion
    let expData: {
      expediente_id: string;
      codigo_expediente: string;
      estado_actual: string;
      area_actual_id: string | null;
      area_actual_codigo: string | null;
      area_actual_nombre: string | null;
      solicitante_id: string | null;
      unidad_responsable_id: string | null;
      unidad_resolutiva_id: string | null;
    } | null = null;
    let vinculosActuacion: Array<{
      vinculo_actuacion_id: string;
      accion_rutadoc: string;
      estado_documento_al_vincular: string;
      sha256_documento: string | null;
      movimiento_id: string | null;
      creado_en: string;
    }> = [];
    let resolucionesHeredadas = 0;
    let otrosBorradoresRes = 0;
    let etapaTecnicaRequeridaPendiente = false;
    let motivosAtencionPendiente: string[] = [];

    if (doc.expediente_id) {
      const [resExp, resVinc, resHer, resOtrosRes] = await Promise.all([
        db.query<{
          expediente_id: string;
          codigo_expediente: string;
          estado_actual: string;
          area_actual_id: string | null;
          area_actual_codigo: string | null;
          area_actual_nombre: string | null;
          solicitante_id: string | null;
          unidad_responsable_id: string | null;
          unidad_resolutiva_id: string | null;
        }>(
          `SELECT e.expediente_id::text,
                  e.codigo_expediente,
                  COALESCE(ea.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
                  COALESCE(ea.area_actual_id, e.area_destino_id::text) AS area_actual_id,
                  ac.codigo AS area_actual_codigo,
                  ac.nombre AS area_actual_nombre,
                  e.solicitante_id::text,
                  COALESCE(tp.unidad_responsable_id, etv.unidad_responsable_id)::text AS unidad_responsable_id,
                  COALESCE(tp.unidad_resolutiva_id, etv.unidad_resolutiva_id)::text AS unidad_resolutiva_id
             FROM sigd_tra.expediente e
        LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = e.expediente_id
        LEFT JOIN sigd_org.area ac ON ac.area_id = COALESCE(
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
            ORDER BY etv.vinculado_en DESC NULLS LAST
            LIMIT 1`,
          [doc.expediente_id],
        ),
        db.query<{
          vinculo_actuacion_id: string;
          accion_rutadoc: string;
          estado_documento_al_vincular: string;
          sha256_documento: string | null;
          movimiento_id: string | null;
          creado_en: string;
        }>(
          `SELECT vinculo_actuacion_id::text,
                  accion_rutadoc,
                  estado_documento_al_vincular,
                  sha256_documento,
                  movimiento_id::text,
                  creado_en::text
             FROM sigd_doc.documento_interno_actuacion_vinculo
            WHERE documento_interno_id = $1::uuid
              AND expediente_id = $2::uuid
            ORDER BY creado_en DESC`,
          [documentoId, doc.expediente_id],
        ),
        db.query<{ c: string }>(
          `SELECT count(*)::text AS c
             FROM sigd_doc.resolucion
            WHERE expediente_id = $1::uuid OR expediente_tra_id = $1::uuid`,
          [doc.expediente_id],
        ),
        db.query<{ c: string }>(
          `SELECT count(*)::text AS c
             FROM sigd_doc.documento_interno di2
             JOIN sigd_doc.tipo_documento td2 ON td2.tipo_documental_id = di2.tipo_documental_id
            WHERE di2.expediente_id = $1::uuid
              AND di2.documento_interno_id <> $2::uuid
              AND di2.estado <> 'ANULADO'
              AND td2.codigo = 'RES'`,
          [doc.expediente_id, documentoId],
        ),
      ]);
      expData = resExp.rows[0] ?? null;
      vinculosActuacion = resVinc.rows;
      resolucionesHeredadas = Number(resHer.rows[0]?.c ?? 0);
      otrosBorradoresRes = Number(resOtrosRes.rows[0]?.c ?? 0);

      if (
        expData?.unidad_responsable_id &&
        expData?.unidad_resolutiva_id &&
        expData.unidad_responsable_id !== expData.unidad_resolutiva_id
      ) {
        const sustentoAt = await evaluarSustentoAtencionExpediente(db, doc.expediente_id);
        etapaTecnicaRequeridaPendiente =
          !sustentoAt.actuacion_atencion_registrada || !sustentoAt.informe_sustento_valido;
        motivosAtencionPendiente = sustentoAt.bloqueos.map((b) => b.detalle);
      }
    }

    // Determinar autoridad firmante requerida (TUPA resolutiva o Dirección General DIR)
    const resAreaResol = await db.query<{
      area_id: string;
      codigo: string;
      nombre: string;
      sigla_aprobada: boolean | null;
      responsable_nombre: string | null;
      responsable_cargo: string | null;
    }>(
      `SELECT a.area_id::text,
              a.codigo,
              a.nombre,
              sda.aprobado_oficial AS sigla_aprobada,
              resp.nombre_completo AS responsable_nombre,
              resp.cargo AS responsable_cargo
         FROM sigd_org.area a
    LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = a.area_id
    LEFT JOIN LATERAL (
      SELECT sub.nombre_completo, sub.cargo
        FROM (
          SELECT COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                 COALESCE(c_dir.nombre, rs.nombre) AS cargo,
                 1 AS orden,
                 ur.vigente_desde AS ord_fecha
            FROM sigd_org.usuario_rol ur
            JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
            JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
       LEFT JOIN sigd_org.asignacion_personal ap_dir
              ON ap_dir.id_usuario = cu.id_usuario
             AND ap_dir.area_id = a.area_id
             AND ap_dir.estado = 'ACTIVO'
       LEFT JOIN sigd_org.cargo c_dir ON c_dir.cargo_id = ap_dir.cargo_id
           WHERE ur.area_id = a.area_id
             AND rs.codigo = 'DIRECTOR'
             AND ur.vigente_desde <= clock_timestamp()
             AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
          UNION ALL
          SELECT COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
                 COALESCE(c.nombre, 'Titular de Unidad') AS cargo,
                 2 AS orden,
                 ap.vigente_desde AS ord_fecha
            FROM sigd_org.asignacion_personal ap
            JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
       LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
           WHERE ap.area_id = a.area_id
             AND ap.estado = 'ACTIVO'
             AND COALESCE(c.codigo, '') NOT ILIKE '%AUDITOR%'
             AND COALESCE(c.codigo, '') NOT ILIKE '%ADMIN%'
             AND COALESCE(c.nombre, '') NOT ILIKE '%AUDITOR%'
             AND COALESCE(c.nombre, '') NOT ILIKE '%ADMINISTRADOR%'
             AND ap.vigente_desde <= clock_timestamp()
             AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
        ) sub
       ORDER BY sub.orden ASC, sub.ord_fecha DESC
       LIMIT 1
    ) resp ON TRUE
        WHERE ($1::uuid IS NOT NULL AND a.area_id = $1::uuid)
           OR ($1::uuid IS NULL AND a.codigo = 'DIR')
        ORDER BY (a.area_id = $1::uuid) DESC NULLS LAST
        LIMIT 1`,
      [expData?.unidad_resolutiva_id ?? null],
    );
    const areaResol = resAreaResol.rows[0] ?? null;

    // Políticas de firma y emisión para RES en la unidad resolutiva + facultades reales de firma
    const resPolFirma = areaResol
      ? await db.query<{ accion: string; roles_permitidos: string[] }>(
          `SELECT p.accion, p.roles_permitidos
             FROM sigd_doc.politica_documental_unidad p
             JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = p.tipo_documental_id
            WHERE td.codigo = 'RES'
              AND p.area_id = $1::uuid
              AND p.vigente = true
              AND p.accion IN ('PREPARAR_FIRMA', 'FIRMAR', 'EMITIR')`,
          [areaResol.area_id],
        )
      : { rows: [] as Array<{ accion: string; roles_permitidos: string[] }> };
    const firmaPoliticaHabilitada = resPolFirma.rows.some(
      (r) =>
        ['FIRMAR', 'EMITIR'].includes(r.accion) &&
        Array.isArray(r.roles_permitidos) &&
        r.roles_permitidos.length > 0,
    );

    // Verificar evidencia de firma existente (nunca confundir firma LAB o PDF provisional con firma oficial)
    const [resFirmaDocInt, resFirmaDigExp] = await Promise.all([
      db.query<{
        nivel_confianza: string;
        estado_verificacion: string;
        sha256_firmado: string;
        cvd: string;
      }>(
        `SELECT nivel_confianza, estado_verificacion, sha256_firmado, cvd
           FROM sigd_doc.firma_documento_interno
          WHERE documento_interno_id = $1::uuid
          ORDER BY fecha_sello_firma DESC
          LIMIT 1`,
        [documentoId],
      ),
      doc.expediente_id
        ? db.query<{
            documento_id: string;
            certificado_emisor: string | null;
            proveedor_firma: string;
            estado: string;
          }>(
            `SELECT f.documento_id::text, f.certificado_emisor, f.proveedor_firma, f.estado
               FROM sigd_doc.firma_digital_documento f
               JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = f.documento_id
              WHERE (a.expediente_id = $1::uuid OR a.expediente_tra_id = $1::uuid)
                AND f.estado = 'FIRMADO_DIGITALMENTE'
              ORDER BY f.fecha_registro DESC
              LIMIT 1`,
            [doc.expediente_id],
          )
        : Promise.resolve({
            rows: [] as Array<{
              documento_id: string;
              certificado_emisor: string | null;
              proveedor_firma: string;
              estado: string;
            }>,
          }),
    ]);

    const firmaIntRow = resFirmaDocInt.rows[0] ?? null;
    const firmaDigRow = resFirmaDigExp.rows[0] ?? null;
    const esFirmaLab =
      Boolean(
        firmaIntRow && firmaIntRow.nivel_confianza !== 'OFICIAL_RENIEC',
      ) ||
      Boolean(
        firmaDigRow &&
          (String(firmaDigRow.certificado_emisor ?? '').toUpperCase().includes('TEST') ||
            String(firmaDigRow.certificado_emisor ?? '').toUpperCase().includes('LAB') ||
            String(firmaDigRow.proveedor_firma ?? '').toUpperCase().includes('SIMUL')),
      );
    const tieneFirmaOficialReal = Boolean(
      firmaIntRow &&
        firmaIntRow.nivel_confianza === 'OFICIAL_RENIEC' &&
        firmaIntRow.estado_verificacion === 'VERIFICADO',
    );
    const nivelConfianzaFirma: 'NO_FIRMADO' | 'SOLO_LABORATORIO' | 'OFICIAL_RENIEC' = tieneFirmaOficialReal
      ? 'OFICIAL_RENIEC'
      : firmaIntRow || esFirmaLab
        ? 'SOLO_LABORATORIO'
        : 'NO_FIRMADO';

    // Integridad de contenido almacenado (sin generar firmas)
    let sha256Integro = false;
    let pdfDisponible = false;
    if (storage && doc.sha256_preliminar) {
      try {
        const contenidoAlmacenado = await storage.obtenerContenido(documentoId, doc.sha256_preliminar);
        sha256Integro = Boolean(contenidoAlmacenado);
        pdfDisponible = Boolean(contenidoAlmacenado && doc.estado !== 'ANULADO');
      } catch {
        sha256Integro = false;
        pdfDisponible = false;
      }
    } else if (doc.sha256_preliminar && doc.estado !== 'ANULADO') {
      sha256Integro = /^[0-9a-f]{64}$/i.test(doc.sha256_preliminar);
      pdfDisponible = sha256Integro;
    }

    const ultimoVinculo = vinculosActuacion[0] ?? null;
    const ultimoVinculoVigente =
      ultimoVinculo && doc.sha256_preliminar
        ? (ultimoVinculo.sha256_documento ?? '').toLowerCase() === doc.sha256_preliminar.toLowerCase()
        : null;

    // Evaluar las 10 condiciones obligatorias de Fase 3
    const condiciones: CondicionPrevalidacionFirmaResDto[] = [];
    const agregarCondicion = (c: CondicionPrevalidacionFirmaResDto) => {
      condiciones.push(c);
    };

    const docExisteValido = doc.estado !== 'ANULADO' && doc.estado_resolucion !== 'ANULADO';
    agregarCondicion({
      codigo: 'EXISTENCIA_DOCUMENTO_RES',
      nombre: 'Existencia y vigencia del borrador RES',
      categoria: 'DOCUMENTAL',
      cumplida: docExisteValido,
      estado: docExisteValido ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: docExisteValido
        ? `Documento RES ${doc.codigo_trazabilidad} vigente en estado documental ${doc.estado}.`
        : 'El borrador se encuentra ANULADO y no puede evaluarse para firma.',
    });

    const vinculadoExpOk = Boolean(doc.expediente_id && expData && vinculosActuacion.length > 0);
    agregarCondicion({
      codigo: 'VINCULACION_EXPEDIENTE',
      nombre: 'Vinculación controlada con expediente RutaDoc',
      categoria: 'EXPEDIENTE_RUTADOC',
      cumplida: vinculadoExpOk,
      estado: vinculadoExpOk ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: vinculadoExpOk
        ? `Vinculado al expediente ${expData!.codigo_expediente} (${vinculosActuacion.length} vínculo(s) en documento_interno_actuacion_vinculo, sin duplicar filas en sigd_doc.resolucion).`
        : doc.expediente_id
          ? 'Existe expediente_id pero falta el vínculo formal en sigd_doc.documento_interno_actuacion_vinculo.'
          : 'Resolución autónoma sin expediente vinculado; requiere vinculación controlada previa.',
    });

    const estadoExpUpper = (expData?.estado_actual ?? '').toUpperCase();
    const areasLegitimasCustodia = new Set(
      [doc.unidad_proyectista_area_id, doc.unidad_revision_area_id, areaResol?.area_id].filter(
        (v): v is string => Boolean(v),
      ),
    );
    const custodiaCoherente = Boolean(
      vinculadoExpOk &&
        expData?.area_actual_id &&
        areasLegitimasCustodia.has(expData.area_actual_id) &&
        (!doc.expediente_custodia_area_id || doc.expediente_custodia_area_id === expData.area_actual_id) &&
        !['ARCHIVADO', 'RESUELTO'].includes(estadoExpUpper) &&
        resolucionesHeredadas === 0,
    );
    agregarCondicion({
      codigo: 'CUSTODIA_LEGITIMA_RUTADOC',
      nombre: 'Custodia legítima y unicidad del acto en RutaDoc',
      categoria: 'EXPEDIENTE_RUTADOC',
      cumplida: custodiaCoherente,
      estado: custodiaCoherente ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: !vinculadoExpOk
        ? 'Pendiente de vinculación con un expediente bajo custodia vigente.'
        : resolucionesHeredadas > 0
          ? `Conflicto de unicidad: el expediente ${expData!.codigo_expediente} ya registra ${resolucionesHeredadas} fila(s) en sigd_doc.resolucion.`
          : custodiaCoherente
            ? `Custodia activa en ${expData!.area_actual_codigo ?? expData!.area_actual_id} (${estadoExpUpper}) y unicidad verificada.`
            : `Custodia divergente o estado incompatible: expediente en ${expData?.area_actual_codigo ?? 'DESCONOCIDA'} (${estadoExpUpper || 'N/A'}) mientras la custodia vinculada era ${doc.expediente_custodia_area_id ?? 'N/A'}.`,
    });

    const conformidadParaVersionActual = Boolean(
      ultimaConformidad && ultimaConformidad.version_documental === doc.version_documental,
    );
    const cambioVersionInvalidoEvaluacion = Boolean(
      ultimaConformidad && ultimaConformidad.version_documental < doc.version_documental,
    );
    const vinculoDesactualizadoPorVersion = ultimoVinculoVigente === false;
    const versionVigenteOk =
      Boolean(ultimoHist && ultimoHist.version_documental === doc.version_documental) &&
      !cambioVersionInvalidoEvaluacion &&
      !vinculoDesactualizadoPorVersion;
    agregarCondicion({
      codigo: 'VERSION_DOCUMENTAL_VIGENTE',
      nombre: 'Vigencia de versión e invalidación de evaluaciones previas',
      categoria: 'DOCUMENTAL',
      cumplida: versionVigenteOk,
      estado: versionVigenteOk ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: cambioVersionInvalidoEvaluacion
        ? `La edición a v${doc.version_documental} invalidó la conformidad previa otorgada a v${ultimaConformidad!.version_documental}; requiere nueva revisión.`
        : vinculoDesactualizadoPorVersion
          ? `La versión v${doc.version_documental} modificó el hash SHA-256 posterior al vínculo con expediente; requiere actualizar vínculo antes de firmar.`
          : `Versión vigente v${doc.version_documental} consistente con el historial inmutable.`,
    });

    const estadoRevisionOk = doc.estado_resolucion === 'REVISION_CONFORME' && conformidadParaVersionActual;
    agregarCondicion({
      codigo: 'ESTADO_REVISION_COMPATIBLE',
      nombre: 'Estado de revisión interna compatible',
      categoria: 'DOCUMENTAL',
      cumplida: estadoRevisionOk,
      estado: estadoRevisionOk ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: estadoRevisionOk
        ? `Revisión interna conforme (REVISION_CONFORME) para la versión v${doc.version_documental}.`
        : `Estado actual '${doc.estado_resolucion}' (v${doc.version_documental}) no acredita revisión conforme vigente.`,
    });

    const sinObservacionesOk = !tieneObsAbierta;
    agregarCondicion({
      codigo: 'SIN_OBSERVACIONES_PENDIENTES',
      nombre: 'Ausencia de observaciones pendientes de subsanación',
      categoria: 'DOCUMENTAL',
      cumplida: sinObservacionesOk,
      estado: sinObservacionesOk ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: sinObservacionesOk
        ? 'No existen observaciones abiertas ni subsanaciones pendientes.'
        : `Existen observaciones pendientes${doc.ultima_observacion ? `: "${doc.ultima_observacion}"` : '.'}`,
    });

    const autoridadOficialOk = Boolean(
      doc.autoridad_confirmada_oficial === true &&
        doc.tipo_aprobado_oficial === true &&
        doc.plantilla_aprobada_oficial === true &&
        areaResol?.sigla_aprobada === true &&
        areaResol?.responsable_nombre,
    );
    agregarCondicion({
      codigo: 'AUTORIDAD_COMPETENTE_CONFIGURADA',
      nombre: 'Autoridad resolutiva, plantilla y sigla aprobadas oficialmente',
      categoria: 'AUTORIDAD_RBAC',
      cumplida: autoridadOficialOk,
      estado: autoridadOficialOk ? 'CUMPLIDA' : 'PENDIENTE',
      detalle: autoridadOficialOk
        ? `Autoridad ${areaResol!.codigo} (${areaResol!.responsable_nombre}) y plantilla oficial confirmadas.`
        : `Pendiente confirmación oficial: tipo RES (${doc.tipo_aprobado_oficial === true ? 'OFICIAL' : 'NO_OFICIAL'}), plantilla RESOLUCION_A4_V1 (${doc.plantilla_aprobada_oficial === true ? 'OFICIAL' : 'NO_OFICIAL'}) y sigla ${areaResol?.codigo ?? 'DIR'} (${areaResol?.sigla_aprobada === true ? 'OFICIAL' : 'PROPUESTA_NO_OFICIAL'}).`,
    });

    const facultadesFirmanteOk = Boolean(firmaPoliticaHabilitada && doc.autoridad_confirmada_oficial === true);
    agregarCondicion({
      codigo: 'FACULTADES_VIGENTES_FIRMANTE',
      nombre: 'Facultades vigentes de firma/emisión para RES',
      categoria: 'AUTORIDAD_RBAC',
      cumplida: facultadesFirmanteOk,
      estado: facultadesFirmanteOk ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle: facultadesFirmanteOk
        ? 'Política explícita FIRMAR/EMITIR vigente para la autoridad resolutiva.'
        : 'Las acciones PREPARAR_FIRMA, FIRMAR y EMITIR para RES tienen roles_permitidos = [] por diseño estricto deny-by-default hasta Fase 2B-2.',
    });

    const esLabRuntime =
      esEntornoLaboratorioPlantillas() ||
      String(process.env.LAB_SIGNATURE_MODE ?? '').toUpperCase() === 'SIMULATED' ||
      process.env.NODE_ENV !== 'production';
    const tieneInfraFirmaOficial = Boolean(
      !esLabRuntime &&
        process.env.DNIE_ROOT_CA_PEM?.trim() &&
        tieneFirmaOficialReal === true,
    );
    agregarCondicion({
      codigo: 'CONFIGURACION_INSTITUCIONAL_FIRMA',
      nombre: 'Configuración PKI institucional y puente RutaDoc Fase 2B-2',
      categoria: 'INFRAESTRUCTURA_OFICIAL',
      cumplida: tieneInfraFirmaOficial,
      estado: tieneInfraFirmaOficial ? 'CUMPLIDA' : 'PENDIENTE',
      detalle:
        nivelConfianzaFirma === 'SOLO_LABORATORIO'
          ? 'Existe evidencia de firma simulada de laboratorio (SOLO_LABORATORIO), la cual NO acredita firma institucional oficial.'
          : 'Infraestructura PKI RENIEC (DNIE_ROOT_CA_PEM), correlativo oficial y puente Fase 2B-2 en resolverExpedienteConFirma aún pendientes.',
    });

    agregarCondicion({
      codigo: 'INTEGRIDAD_Y_DISPONIBILIDAD_PDF',
      nombre: 'Integridad SHA-256 y disponibilidad de borrador PDF A4',
      categoria: 'DOCUMENTAL',
      cumplida: pdfDisponible && sha256Integro,
      estado: pdfDisponible && sha256Integro ? 'CUMPLIDA' : 'BLOQUEADA',
      detalle:
        pdfDisponible && sha256Integro
          ? `Contenido íntegro (SHA-256 ${doc.sha256_preliminar!.slice(0, 12)}…) y PDF A4 provisional disponible (SIN VALIDEZ OFICIAL; un PDF provisional o SHA-256 no acredita firma digital).`
          : 'No se pudo verificar el contenido íntegro o el PDF provisional en almacenamiento.',
    });

    const condicionesDocumentalesOk = condiciones
      .filter((c) =>
        [
          'EXISTENCIA_DOCUMENTO_RES',
          'VINCULACION_EXPEDIENTE',
          'CUSTODIA_LEGITIMA_RUTADOC',
          'VERSION_DOCUMENTAL_VIGENTE',
          'ESTADO_REVISION_COMPATIBLE',
          'SIN_OBSERVACIONES_PENDIENTES',
          'INTEGRIDAD_Y_DISPONIBILIDAD_PDF',
        ].includes(c.codigo),
      )
      .every((c) => c.cumplida);

    const condicionesOficialesOk = condiciones
      .filter((c) =>
        [
          'AUTORIDAD_COMPETENTE_CONFIGURADA',
          'FACULTADES_VIGENTES_FIRMANTE',
          'CONFIGURACION_INSTITUCIONAL_FIRMA',
        ].includes(c.codigo),
      )
      .every((c) => c.cumplida);

    const firmaOficialHabilitada = condicionesDocumentalesOk && condicionesOficialesOk;
    const estadoResumen: PrevalidacionFirmaResolucionDto['estado_resumen'] = firmaOficialHabilitada
      ? 'FIRMA_OFICIAL_HABILITADA'
      : condicionesDocumentalesOk
        ? 'PREPARACION_DOCUMENTAL_COMPLETA'
        : 'BLOQUEADA';

    const bloqueos: BloqueoPrevalidacionFirmaResDto[] = condiciones
      .filter((c) => !c.cumplida)
      .map((c) => ({
        codigo: c.codigo,
        categoria: c.categoria,
        mensaje: c.detalle,
      }));

    if (etapaTecnicaRequeridaPendiente && expData) {
      bloqueos.push({
        codigo: 'ATENCION_TECNICA_RUTADOC_PENDIENTE',
        categoria: 'EXPEDIENTE_RUTADOC',
        mensaje:
          motivosAtencionPendiente.length > 0
            ? `El procedimiento TUPA de ${expData.codigo_expediente} requiere sustento y atención técnica completa en RutaDoc: ${motivosAtencionPendiente.join(' ')}`
            : `El procedimiento TUPA de ${expData.codigo_expediente} tiene unidad técnica distinta de la resolutiva y requiere dictamen de atención técnica e informe técnico válido antes de enviar a firma.`,
      });
    }

    const motivosRutaDocBloqueantes: string[] = [];
    if (!vinculadoExpOk) {
      motivosRutaDocBloqueantes.push('El borrador RES no tiene expediente vinculado en documento_interno_actuacion_vinculo.');
    } else {
      if (!['EN_REVISION', 'DERIVADO'].includes(estadoExpUpper)) {
        motivosRutaDocBloqueantes.push(
          `enviarAFirmaExpediente exige estado RutaDoc EN_REVISION o DERIVADO (estado actual: ${estadoExpUpper}).`,
        );
      }
      if (etapaTecnicaRequeridaPendiente) {
        motivosRutaDocBloqueantes.push('Falta evidencia de atención técnica previa en unidad responsable TUPA.');
      }
      if (resolucionesHeredadas > 0) {
        motivosRutaDocBloqueantes.push('Existen filas en sigd_doc.resolucion para el expediente; riesgo de duplicidad del acto.');
      }
    }
    motivosRutaDocBloqueantes.push(
      'resolverExpedienteConFirma solo reconoce sigd_doc.firma_digital_documento o sigd_doc.resolucion; aún no reconoce sigd_doc.firma_documento_interno para RES (pendiente Fase 2B-2).',
    );

    return {
      documento_interno_id: doc.documento_interno_id,
      codigo_trazabilidad: doc.codigo_trazabilidad,
      es_solo_consulta: true,
      estado_resumen: estadoResumen,
      preparacion_documental_completa: condicionesDocumentalesOk,
      firma_oficial_habilitada: false,
      apto_para_firma: false,
      motivo_general_bloqueo_firma: condicionesDocumentalesOk
        ? 'Preparación documental completa en laboratorio (PREPARACION_DOCUMENTAL_COMPLETA), pero la firma oficial permanece deshabilitada hasta confirmar autoridad/plantilla oficial, PKI RENIEC e integración RutaDoc Fase 2B-2.'
        : 'El borrador presenta bloqueos documentales o de custodia para pasar a preparación de firma.',
      identificacion_acto: {
        documento_interno_id: doc.documento_interno_id,
        expediente_id: doc.expediente_id,
        expediente_cut: expData?.codigo_expediente ?? null,
        unidad_proyectista: {
          area_id: doc.unidad_proyectista_area_id,
          codigo: doc.area_emisora_codigo,
          nombre: doc.area_emisora_nombre,
        },
        unidad_revision: doc.unidad_revision_area_id
          ? {
              area_id: doc.unidad_revision_area_id,
              codigo: doc.area_rev_codigo ?? 'REV',
              nombre: doc.area_rev_nombre ?? 'Unidad Revisora',
            }
          : null,
        unidad_custodia_expediente: expData?.area_actual_id
          ? {
              area_id: expData.area_actual_id,
              codigo: expData.area_actual_codigo ?? 'CUSTODIA',
              nombre: expData.area_actual_nombre ?? 'Unidad en Custodia',
            }
          : null,
        version_borrador: doc.version_documental,
        estado_documento: doc.estado,
        estado_resolucion: doc.estado_resolucion,
        estado_expediente: expData?.estado_actual ?? null,
        codigo_trazabilidad: doc.codigo_trazabilidad,
        autoridad_firmante_requerida: {
          area_id: areaResol?.area_id ?? null,
          area_codigo: areaResol?.codigo ?? 'DIR',
          area_nombre: areaResol?.nombre ?? 'Dirección General',
          cargo_requerido: areaResol?.responsable_cargo ?? 'Director General (pendiente confirmación oficial)',
          responsable_actual_nombre: areaResol?.responsable_nombre ?? null,
          confirmada_oficial: doc.autoridad_confirmada_oficial === true,
          origen: expData?.unidad_resolutiva_id ? 'TUPA_UNIDAD_RESOLUTIVA' : 'DIRECCION_GENERAL_DEFAULT',
        },
        evidencia_documental: {
          pdf_disponible: pdfDisponible,
          es_pdf_provisional: doc.numero_correlativo === null || doc.estado !== 'EMITIDO',
          sha256_preliminar: doc.sha256_preliminar,
          sha256_integro: sha256Integro,
          sha256_firmado: doc.sha256_firmado,
          cvd: doc.cvd,
          numero_documento: doc.numero_documento,
          nivel_confianza_firma: nivelConfianzaFirma,
          nota_evidencia:
            'Un PDF provisional, hash SHA-256, vínculo de borrador o firma de laboratorio NO acredita firma digital oficial.',
        },
        unicidad_acto: {
          sin_duplicidad_heredada: resolucionesHeredadas === 0 && otrosBorradoresRes === 0,
          resoluciones_heredadas_expediente: resolucionesHeredadas,
          otros_borradores_res_expediente: otrosBorradoresRes,
          vinculos_actuacion_registrados: vinculosActuacion.length,
          ultimo_vinculo_version_sha_vigente: ultimoVinculoVigente,
          observacion:
            resolucionesHeredadas === 0
              ? 'Identificación unificada mediante documento_interno_id + documento_interno_actuacion_vinculo sin duplicar registros en sigd_doc.resolucion.'
              : `Se detectaron ${resolucionesHeredadas} registro(s) en el circuito heredado sigd_doc.resolucion para este expediente.`,
        },
        vinculos_actuacion: vinculosActuacion,
      },
      condiciones,
      condiciones_cumplidas: condiciones.filter((c) => c.cumplida).map((c) => c.codigo),
      bloqueos,
      compatibilidad_rutadoc: {
        enviar_a_firma_compatible:
          vinculadoExpOk &&
          ['EN_REVISION', 'DERIVADO'].includes(estadoExpUpper) &&
          !etapaTecnicaRequeridaPendiente &&
          resolucionesHeredadas === 0,
        motivos_rutadoc_bloqueantes: motivosRutaDocBloqueantes,
        requiere_cambios_fase2b2: true,
        servicios_sin_modificar: [
          'enviarAFirmaExpediente (derivaciones.service.ts)',
          'resolverExpedienteConFirma (derivaciones.service.ts)',
          'dnieFirma.service.ts',
          'sigd_doc.resolucion (circuito heredado)',
        ],
        requisitos_fase2b2: [...DEPENDENCIAS_FASE2B_RES],
      },
    };
  }
}
