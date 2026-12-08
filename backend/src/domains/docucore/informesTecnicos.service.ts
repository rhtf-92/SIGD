import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ActorDocuCore } from './docucore.auth.js';
import { obtenerUnidadesVigentesActor } from './memorandos.auth.js';

function esAuditorSoloLectura(actor: ActorDocuCore): boolean {
  return Boolean(
    actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
  );
}
import {
  esEntornoLaboratorioPlantillas,
  evaluarPoliticaDocumentalUnidad,
} from './politicasDocumentales.service.js';
import { contieneAutoOtorgamientoPrivilegios } from './oficiosInstitucionales.types.js';
import {
  datosInformeTecnicoSchema,
  LIMITACION_ACADEMICA_OFICIAL_DEFECTO,
  MOTIVO_BLOQUEO_OFICIAL_INF,
  type CapacidadesInformeActorDto,
  type DatosInformeTecnicoDto,
  type EstadoRevisionInformeTecnico,
  type InformeTecnicoDetalleDto,
  type InformeTecnicoHistorialItemDto,
  type SustentoAtencionExpedienteDto,
} from './informesTecnicos.types.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

function lockKeyInforme(documentoId: string): [number, number] {
  const hash = crypto.createHash('sha256').update(`informe_tec:${documentoId}`).digest();
  return [hash.readInt32BE(0), hash.readInt32BE(4)];
}

export function generarCodigoTrazabilidadInforme(documentoId: string): string {
  const anio = new Date().getFullYear();
  return `INF-TRZ-${anio}-${documentoId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function extraerTextoResumenInforme(datos: DatosInformeTecnicoDto, asunto: string): string {
  const partes = [
    `ASUNTO: ${asunto}`,
    `ANTECEDENTES: ${datos.antecedentes}`,
    `DOCUMENTOS EVALUADOS: ${datos.documentos_evaluados.join('; ')}`,
    `ANÁLISIS TÉCNICO: ${datos.analisis_tecnico}`,
    datos.observaciones_tecnicas ? `OBSERVACIONES: ${datos.observaciones_tecnicas}` : null,
    `CONCLUSIONES: ${datos.conclusiones}`,
    `RECOMENDACIONES: ${datos.recomendaciones.join('; ')}`,
    `ALCANCE: ${datos.limitacion_datos_academicos?.trim() || LIMITACION_ACADEMICA_OFICIAL_DEFECTO}`,
  ].filter(Boolean);
  return partes.join('\n\n').slice(0, 19500);
}

export class InformesTecnicosService {
  private readonly ahora: () => Date;

  constructor(ahora: () => Date = () => new Date()) {
    this.ahora = ahora;
  }

  public async verificarTablasM74(db: Pool | PoolClient): Promise<boolean> {
    const res = await db.query<{ det: string | null; hist: string | null }>(
      `SELECT to_regclass('sigd_doc.informe_tecnico_detalle')::text AS det,
              to_regclass('sigd_doc.informe_tecnico_historial')::text AS hist`,
    );
    return Boolean(res.rows[0]?.det && res.rows[0]?.hist);
  }

  private async verificarEntornoLaboratorioStrict(db: Pool | PoolClient): Promise<void> {
    if (!esEntornoLaboratorioPlantillas()) {
      throw new ForbiddenError({
        code: 'SOLO_LABORATORIO_SIGD_LAB',
        detail: 'La revisión técnica provisional de informes en Bloque 6A-1 opera exclusivamente en sigd_lab.',
      });
    }
    const resDb = await db.query<{ db: string }>(`SELECT current_database() AS db`);
    if (resDb.rows[0]?.db !== 'sigd_lab') {
      throw new ForbiddenError({
        code: 'BASE_DATOS_NO_AUTORIZADA_LAB',
        detail: 'La operación provisional solo puede ejecutarse sobre la base sigd_lab.',
      });
    }
  }

  private exigirActorInstitucionalNoAuditor(actor: ActorDocuCore): void {
    if (actor.contexto !== 'INSTITUCIONAL' || actor.roles.every((r) => r.toUpperCase() === 'CIUDADANO')) {
      throw new ForbiddenError({
        code: 'ACCESO_CIUDADANO_DENEGADO',
        detail: 'Un administrado externo no puede acceder ni operar informes técnicos internos.',
      });
    }
    if (esAuditorSoloLectura(actor)) {
      throw new ForbiddenError({
        code: 'ROL_AUDITOR_SOLO_LECTURA',
        detail: 'El perfil AUDITOR_INSTITUCIONAL es de solo lectura y no sustituye al funcionario técnico.',
      });
    }
  }

  public async evaluarCapacidadesInforme(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    areaEmisoraId: string,
  ): Promise<CapacidadesInformeActorDto> {
    const resArea = await db.query<{ codigo: string }>(
      `SELECT codigo FROM sigd_org.area WHERE area_id = $1::uuid`,
      [areaEmisoraId],
    );
    const areaCodigo = resArea.rows[0]?.codigo ?? 'DESCONOCIDA';
    const esLab = esEntornoLaboratorioPlantillas();

    if (actor.contexto !== 'INSTITUCIONAL' || esAuditorSoloLectura(actor)) {
      return {
        area_id: areaEmisoraId,
        area_codigo: areaCodigo,
        puede_redactar: false,
        puede_revisar: false,
        puede_firmar_oficial: false,
        puede_emitir_oficial: false,
        es_entorno_laboratorio: esLab,
        motivo_bloqueo_oficial: MOTIVO_BLOQUEO_OFICIAL_INF,
      };
    }

    const [polRedactar, polRevisar] = await Promise.all([
      evaluarPoliticaDocumentalUnidad(db, actor, {
        areaEmisoraId,
        tipoDocumentalCodigo: 'INF',
        accion: 'REDACTAR',
      }),
      evaluarPoliticaDocumentalUnidad(db, actor, {
        areaEmisoraId,
        areaDestinatariaId: areaEmisoraId,
        tipoDocumentalCodigo: 'INF',
        accion: 'REVISAR',
      }),
    ]);

    return {
      area_id: areaEmisoraId,
      area_codigo: areaCodigo,
      puede_redactar: polRedactar.autorizado,
      puede_revisar: polRevisar.autorizado,
      puede_firmar_oficial: false,
      puede_emitir_oficial: false,
      es_entorno_laboratorio: esLab,
      motivo_bloqueo_oficial: MOTIVO_BLOQUEO_OFICIAL_INF,
    };
  }

  public validarDatosInforme(raw: unknown): DatosInformeTecnicoDto {
    if (contieneAutoOtorgamientoPrivilegios(raw)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'Ningún actor puede autoasignarse facultades ni aprobar oficialmente documentos técnicos.',
      });
    }
    const parsed = datosInformeTecnicoSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError({
        invalidParams: parsed.error.issues.map((i) => ({
          name: `datos_informe.${i.path.join('.')}`,
          reason: i.message,
        })),
      });
    }
    return {
      ...parsed.data,
      limitacion_datos_academicos:
        parsed.data.limitacion_datos_academicos?.trim() || LIMITACION_ACADEMICA_OFICIAL_DEFECTO,
    };
  }

  public async registrarCreacionInforme(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      expedienteId: string | null;
      asunto: string;
      datosInforme: DatosInformeTecnicoDto;
      sha256Preliminar: string | null;
    },
  ): Promise<void> {
    if (!(await this.verificarTablasM74(cliente))) return;
    const codigoTraz = generarCodigoTrazabilidadInforme(params.documentoId);
    let procRef = params.datosInforme.procedimiento_codigo_ref ?? null;
    if (!procRef && params.expedienteId) {
      const resProc = await cliente.query<{ codigo_ref: string | null }>(
        `SELECT tp.codigo_ref
           FROM sigd_doc.expediente_tupa_vinculo v
           JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
          WHERE v.expediente_id = $1::uuid AND v.reemplaza_vinculo_id IS NULL
          LIMIT 1`,
        [params.expedienteId],
      );
      procRef = resProc.rows[0]?.codigo_ref ?? null;
    }

    await cliente.query(
      `INSERT INTO sigd_doc.informe_tecnico_detalle (
         documento_interno_id,
         codigo_trazabilidad,
         expediente_id,
         procedimiento_codigo_ref,
         unidad_revision_area_id,
         antecedentes,
         documentos_evaluados,
         analisis_tecnico,
         observaciones_tecnicas,
         conclusiones,
         recomendaciones,
         referencias_anexos,
         limitacion_datos_academicos,
         estado_revision,
         version_documental,
         es_solo_laboratorio,
         motivo_bloqueo_oficial
       ) VALUES ($1::uuid, $2, $3::uuid, $4, $5::uuid, $6, $7::jsonb, $8, $9, $10, $11::jsonb, $12::jsonb, $13, 'BORRADOR', 1, true, $14)`,
      [
        params.documentoId,
        codigoTraz,
        params.expedienteId,
        procRef,
        params.datosInforme.unidad_revision_area_id ?? params.areaEmisoraId,
        params.datosInforme.antecedentes,
        JSON.stringify(params.datosInforme.documentos_evaluados),
        params.datosInforme.analisis_tecnico,
        params.datosInforme.observaciones_tecnicas ?? null,
        params.datosInforme.conclusiones,
        JSON.stringify(params.datosInforme.recomendaciones),
        JSON.stringify(params.datosInforme.referencias_anexos),
        params.datosInforme.limitacion_datos_academicos ?? LIMITACION_ACADEMICA_OFICIAL_DEFECTO,
        MOTIVO_BLOQUEO_OFICIAL_INF,
      ],
    );

    await cliente.query(
      `INSERT INTO sigd_doc.informe_tecnico_historial (
         documento_interno_id, version_documental, tipo_evento,
         estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
         sha256_pdf, snapshot_datos, detalle
       ) VALUES ($1::uuid, 1, 'CREACION', NULL, 'BORRADOR', $2::uuid, $3::uuid, $4, $5::jsonb, $6)`,
      [
        params.documentoId,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Preliminar,
        JSON.stringify({ asunto: params.asunto, ...params.datosInforme }),
        'Creación de borrador estructurado de Informe Técnico de Atención (sin validez oficial, sin firma DNIe).',
      ],
    );
  }

  public async registrarActualizacionInforme(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      expedienteId: string | null;
      asunto: string;
      datosInforme: DatosInformeTecnicoDto;
      sha256Preliminar: string | null;
      versionEsperada?: number | null;
    },
  ): Promise<{ version_documental: number }> {
    if (!(await this.verificarTablasM74(cliente))) {
      return { version_documental: 1 };
    }
    const resActual = await cliente.query<{
      estado_revision: EstadoRevisionInformeTecnico;
      version_documental: number;
    }>(
      `SELECT estado_revision, version_documental
         FROM sigd_doc.informe_tecnico_detalle
        WHERE documento_interno_id = $1::uuid
        FOR UPDATE`,
      [params.documentoId],
    );

    if (resActual.rowCount === 0) {
      await this.registrarCreacionInforme(cliente, actor, params);
      return { version_documental: 1 };
    }

    const actual = resActual.rows[0];
    if (params.versionEsperada !== undefined && params.versionEsperada !== null && actual.version_documental !== params.versionEsperada) {
      throw new ConflictError({
        code: 'CONFLICTO_VERSION_INFORME',
        message: `El informe cambió de versión (${actual.version_documental} vs esperada ${params.versionEsperada}). Recargue antes de guardar.`,
      });
    }
    if (actual.estado_revision === 'ANULADO') {
      throw new ConflictError({
        code: 'INFORME_ANULADO_NO_EDITABLE',
        message: 'Un informe anulado no puede modificarse.',
      });
    }

    const nuevaVersion = actual.version_documental + 1;
    await cliente.query(
      `UPDATE sigd_doc.informe_tecnico_detalle
          SET expediente_id = COALESCE($2::uuid, expediente_id),
              procedimiento_codigo_ref = COALESCE($3, procedimiento_codigo_ref),
              unidad_revision_area_id = $4::uuid,
              antecedentes = $5,
              documentos_evaluados = $6::jsonb,
              analisis_tecnico = $7,
              observaciones_tecnicas = $8,
              conclusiones = $9,
              recomendaciones = $10::jsonb,
              referencias_anexos = $11::jsonb,
              limitacion_datos_academicos = $12,
              estado_revision = 'BORRADOR',
              version_documental = $13,
              revisado_por = NULL,
              revisado_en = NULL,
              actualizado_en = now()
        WHERE documento_interno_id = $1::uuid`,
      [
        params.documentoId,
        params.expedienteId,
        params.datosInforme.procedimiento_codigo_ref ?? null,
        params.datosInforme.unidad_revision_area_id ?? params.areaEmisoraId,
        params.datosInforme.antecedentes,
        JSON.stringify(params.datosInforme.documentos_evaluados),
        params.datosInforme.analisis_tecnico,
        params.datosInforme.observaciones_tecnicas ?? null,
        params.datosInforme.conclusiones,
        JSON.stringify(params.datosInforme.recomendaciones),
        JSON.stringify(params.datosInforme.referencias_anexos),
        params.datosInforme.limitacion_datos_academicos ?? LIMITACION_ACADEMICA_OFICIAL_DEFECTO,
        nuevaVersion,
      ],
    );

    await cliente.query(
      `INSERT INTO sigd_doc.informe_tecnico_historial (
         documento_interno_id, version_documental, tipo_evento,
         estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
         sha256_pdf, snapshot_datos, detalle
       ) VALUES ($1::uuid, $2, 'EDICION_BORRADOR', $3, 'BORRADOR', $4::uuid, $5::uuid, $6, $7::jsonb, $8)`,
      [
        params.documentoId,
        nuevaVersion,
        actual.estado_revision,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Preliminar,
        JSON.stringify({ asunto: params.asunto, ...params.datosInforme }),
        `Actualización de Informe Técnico (v${actual.version_documental} -> v${nuevaVersion}). Toda revisión previa queda invalidada.`,
      ],
    );

    return { version_documental: nuevaVersion };
  }

  public async obtenerDetalleYHistorial(
    db: Pool | PoolClient,
    documentoId: string,
  ): Promise<{ detalle: InformeTecnicoDetalleDto | null; historial: InformeTecnicoHistorialItemDto[] }> {
    if (!(await this.verificarTablasM74(db))) {
      return { detalle: null, historial: [] };
    }
    const [resDet, resHist] = await Promise.all([
      db.query<InformeTecnicoDetalleDto>(
        `SELECT d.documento_interno_id::text,
                d.codigo_trazabilidad,
                d.expediente_id::text,
                d.procedimiento_codigo_ref,
                d.unidad_revision_area_id::text,
                ar.codigo AS unidad_revision_codigo,
                ar.nombre AS unidad_revision_nombre,
                d.antecedentes,
                d.documentos_evaluados,
                d.analisis_tecnico,
                d.observaciones_tecnicas,
                d.conclusiones,
                d.recomendaciones,
                d.referencias_anexos,
                d.limitacion_datos_academicos,
                d.estado_revision,
                d.version_documental,
                d.ultima_observacion,
                d.es_solo_laboratorio,
                d.motivo_bloqueo_oficial,
                d.revisado_por::text,
                COALESCE(pn_rev.nombre_completo, cu_rev.usuario) AS revisado_por_nombre,
                d.revisado_en::text,
                d.actualizado_en::text
           FROM sigd_doc.informe_tecnico_detalle d
      LEFT JOIN sigd_org.area ar ON ar.area_id = d.unidad_revision_area_id
      LEFT JOIN sigd_auth.cuenta_usuario cu_rev ON cu_rev.id_usuario = d.revisado_por
      LEFT JOIN sigd_auth.persona_natural pn_rev ON pn_rev.id_persona = cu_rev.id_persona
          WHERE d.documento_interno_id = $1::uuid`,
        [documentoId],
      ),
      db.query<InformeTecnicoHistorialItemDto>(
        `SELECT h.historial_id::text,
                h.documento_interno_id::text,
                h.version_documental,
                h.tipo_evento,
                h.estado_anterior,
                h.estado_posterior,
                h.actor_usuario_id::text,
                COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
                h.area_actor_id::text,
                a.codigo AS area_actor_codigo,
                h.sha256_pdf,
                h.detalle,
                h.creado_en::text
           FROM sigd_doc.informe_tecnico_historial h
      LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
      LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
      LEFT JOIN sigd_org.area a ON a.area_id = h.area_actor_id
          WHERE h.documento_interno_id = $1::uuid
          ORDER BY h.version_documental DESC, h.creado_en DESC`,
        [documentoId],
      ),
    ]);

    return {
      detalle: resDet.rows[0] ?? null,
      historial: resHist.rows,
    };
  }

  public async cambiarEstadoRevisionInforme(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    accion: 'ENVIAR_REVISION' | 'OBSERVAR' | 'DEVOLVER_BORRADOR' | 'APROBAR_REVISION_LAB',
    rawBody: unknown,
    claveIdempotencia?: string | null,
  ): Promise<{ estado_revision: EstadoRevisionInformeTecnico; mensaje: string }> {
    this.exigirActorInstitucionalNoAuditor(actor);
    if (contieneAutoOtorgamientoPrivilegios(rawBody)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'No está permitido autoasignarse privilegios.',
      });
    }
    if (accion === 'APROBAR_REVISION_LAB') {
      await this.verificarEntornoLaboratorioStrict(pool);
    }

    const body = (rawBody ?? {}) as { observacion?: string; version_esperada?: number };
    const obs = typeof body.observacion === 'string' ? body.observacion.trim() : '';
    if ((accion === 'OBSERVAR' || accion === 'DEVOLVER_BORRADOR') && obs.length < 5) {
      throw new ValidationError({
        invalidParams: [{ name: 'observacion', reason: 'Debe ingresar un motivo o comentario de al menos 5 caracteres.' }],
      });
    }

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyInforme(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const resDoc = await cliente.query<{
        area_emisora_id: string;
        creado_por: string;
        sha256_preliminar: string | null;
        estado_doc: string;
        tipo_codigo: string;
        unidad_revision_area_id: string | null;
        estado_revision: EstadoRevisionInformeTecnico;
        version_documental: number;
      }>(
        `SELECT di.area_emisora_id::text,
                di.creado_por::text,
                di.sha256_preliminar,
                di.estado AS estado_doc,
                td.codigo AS tipo_codigo,
                d.unidad_revision_area_id::text,
                d.estado_revision,
                d.version_documental
           FROM sigd_doc.documento_interno di
           JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
           JOIN sigd_doc.informe_tecnico_detalle d ON d.documento_interno_id = di.documento_interno_id
          WHERE di.documento_interno_id = $1::uuid
          FOR UPDATE OF di, d`,
        [documentoId],
      );

      if (resDoc.rowCount === 0) {
        throw new NotFoundError({ detail: 'Informe técnico estructurado no encontrado.' });
      }
      const doc = resDoc.rows[0];
      if (doc.tipo_codigo !== 'INF') {
        throw new AppError({ status: 422, code: 'TIPO_DOCUMENTAL_INCOMPATIBLE', message: 'Solo aplica a documentos INF.' });
      }
      if (body.version_esperada && body.version_esperada !== doc.version_documental) {
        throw new ConflictError({
          code: 'CONFLICTO_VERSION_INFORME',
          message: `La versión del informe (${doc.version_documental}) cambió respecto a la esperada (${body.version_esperada}).`,
        });
      }

      const unidadesActor = await obtenerUnidadesVigentesActor(cliente, actor);
      const areaRev = doc.unidad_revision_area_id ?? doc.area_emisora_id;

      if (accion === 'ENVIAR_REVISION') {
        if (!['BORRADOR', 'OBSERVADA'].includes(doc.estado_revision)) {
          throw new ConflictError({
            code: 'TRANSICION_INFORME_NO_PERMITIDA',
            message: `Solo informes en BORRADOR u OBSERVADA pueden enviarse a revisión (actual: ${doc.estado_revision}).`,
          });
        }
        const pol = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
          areaEmisoraId: doc.area_emisora_id,
          tipoDocumentalCodigo: 'INF',
          accion: 'REDACTAR',
        });
        if (!pol.autorizado || !unidadesActor.has(doc.area_emisora_id)) {
          throw new ForbiddenError({
            code: pol.codigo_denegacion ?? 'SIN_PERMISO_INFORME',
            detail: pol.motivo_denegacion ?? 'No pertenece a la unidad emisora para enviar el informe a revisión.',
          });
        }
        await cliente.query(
          `UPDATE sigd_doc.informe_tecnico_detalle
              SET estado_revision = 'PENDIENTE_REVISION', actualizado_en = now()
            WHERE documento_interno_id = $1::uuid`,
          [documentoId],
        );
        await cliente.query(
          `INSERT INTO sigd_doc.informe_tecnico_historial (
             documento_interno_id, version_documental, tipo_evento,
             estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
             sha256_pdf, clave_idempotencia, snapshot_datos, detalle
           ) VALUES ($1::uuid, $2, 'ENVIO_REVISION', $3, 'PENDIENTE_REVISION', $4::uuid, $5::uuid, $6, $7, '{}'::jsonb, $8)`,
          [
            documentoId,
            doc.version_documental,
            doc.estado_revision,
            actor.idUsuario,
            doc.area_emisora_id,
            doc.sha256_preliminar,
            claveIdempotencia ?? null,
            obs || 'Enviado a revisión técnica interna (no genera movimiento ATENCION automático en RutaDoc).',
          ],
        );
        await cliente.query('COMMIT');
        return {
          estado_revision: 'PENDIENTE_REVISION',
          mensaje: 'Informe enviado a revisión interna sin alterar el estado del expediente RutaDoc.',
        };
      }

      // Acciones del revisor (OBSERVAR, DEVOLVER_BORRADOR, APROBAR_REVISION_LAB)
      const polRev = await evaluarPoliticaDocumentalUnidad(cliente, actor, {
        areaEmisoraId: doc.area_emisora_id,
        areaDestinatariaId: areaRev,
        tipoDocumentalCodigo: 'INF',
        accion: 'REVISAR',
      });
      if (!polRev.autorizado || (!unidadesActor.has(areaRev) && !unidadesActor.has(doc.area_emisora_id))) {
        throw new ForbiddenError({
          code: polRev.codigo_denegacion ?? 'SIN_PERMISO_REVISION_INFORME',
          detail: polRev.motivo_denegacion ?? 'El actor no tiene competencia para revisar informes técnicos en esta unidad.',
        });
      }

      if (accion === 'APROBAR_REVISION_LAB' || accion === 'OBSERVAR') {
        if (doc.creado_por === actor.idUsuario) {
          throw new ForbiddenError({
            code: 'SOD_AUTOAPROBACION_PROHIBIDA',
            detail: 'Segregación de funciones: el responsable que elaboró el informe no puede aprobar ni observar su propia revisión.',
          });
        }
      }

      if (accion === 'APROBAR_REVISION_LAB') {
        if (doc.estado_revision !== 'PENDIENTE_REVISION') {
          throw new ConflictError({
            code: 'TRANSICION_INFORME_NO_PERMITIDA',
            message: `Solo informes en PENDIENTE_REVISION pueden recibir conformidad técnica (actual: ${doc.estado_revision}).`,
          });
        }
        await cliente.query(
          `UPDATE sigd_doc.informe_tecnico_detalle
              SET estado_revision = 'REVISION_CONFORME',
                  ultima_observacion = NULL,
                  revisado_por = $2::uuid,
                  revisado_en = now(),
                  actualizado_en = now()
            WHERE documento_interno_id = $1::uuid`,
          [documentoId, actor.idUsuario],
        );
        await cliente.query(
          `INSERT INTO sigd_doc.informe_tecnico_historial (
             documento_interno_id, version_documental, tipo_evento,
             estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
             sha256_pdf, clave_idempotencia, snapshot_datos, detalle
           ) VALUES ($1::uuid, $2, 'REVISION_CONFORME_LAB', $3, 'REVISION_CONFORME', $4::uuid, $5::uuid, $6, $7, '{}'::jsonb, $8)`,
          [
            documentoId,
            doc.version_documental,
            doc.estado_revision,
            actor.idUsuario,
            unidadesActor.has(areaRev) ? areaRev : doc.area_emisora_id,
            doc.sha256_preliminar,
            claveIdempotencia ?? null,
            obs || 'Conformidad de revisión técnica provisional de laboratorio (sin firma DNIe ni emisión oficial).',
          ],
        );
        await cliente.query('COMMIT');
        return {
          estado_revision: 'REVISION_CONFORME',
          mensaje: 'Conformidad de revisión técnica registrada (carácter provisional de laboratorio, pendiente DNIe e integración académica).',
        };
      }

      const nuevoEstado: EstadoRevisionInformeTecnico = accion === 'OBSERVAR' ? 'OBSERVADA' : 'BORRADOR';
      const tipoEvento = accion === 'OBSERVAR' ? 'OBSERVACION' : 'DEVOLUCION_BORRADOR';
      await cliente.query(
        `UPDATE sigd_doc.informe_tecnico_detalle
            SET estado_revision = $2::varchar(30),
                ultima_observacion = CASE WHEN $3 <> '' THEN $3 ELSE ultima_observacion END,
                revisado_por = CASE WHEN $2::text = 'BORRADOR' THEN NULL ELSE $4::uuid END,
                revisado_en = CASE WHEN $2::text = 'BORRADOR' THEN NULL ELSE now() END,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId, nuevoEstado, obs, actor.idUsuario],
      );
      await cliente.query(
        `INSERT INTO sigd_doc.informe_tecnico_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
           sha256_pdf, clave_idempotencia, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7::uuid, $8, $9, '{}'::jsonb, $10)`,
        [
          documentoId,
          doc.version_documental,
          tipoEvento,
          doc.estado_revision,
          nuevoEstado,
          actor.idUsuario,
          unidadesActor.has(areaRev) ? areaRev : doc.area_emisora_id,
          doc.sha256_preliminar,
          claveIdempotencia ?? null,
          obs,
        ],
      );
      await cliente.query('COMMIT');
      return {
        estado_revision: nuevoEstado,
        mensaje:
          nuevoEstado === 'OBSERVADA'
            ? 'Observación técnica registrada sobre el informe.'
            : 'Informe devuelto a estado BORRADOR para subsanación.',
      };
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }
}

/**
 * Evaluación integral de solo lectura del sustento documental de atención técnica (`INF` + RutaDoc)
 * compartida por el contexto del expediente, `ATENDER` y `ATENCION_TECNICA_RUTADOC_PENDIENTE`.
 * Nunca crea movimientos ni aprueba oficialmente.
 */
export async function evaluarSustentoAtencionExpediente(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<SustentoAtencionExpedienteDto> {
  const resExp = await db.query<{
    expediente_id: string;
    estado_actual: string;
    area_actual_id: string | null;
    tupa_codigo_ref: string | null;
    unidad_responsable_id: string | null;
    unidad_resolutiva_id: string | null;
  }>(
    `SELECT e.expediente_id::text,
            COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
            COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_actual_id,
            tp.codigo_ref AS tupa_codigo_ref,
            COALESCE(tp.unidad_responsable_id, v.unidad_responsable_id)::text AS unidad_responsable_id,
            COALESCE(
              tp.unidad_resolutiva_id,
              v.unidad_resolutiva_id,
              (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR' LIMIT 1)
            )::text AS unidad_resolutiva_id
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v
         ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
  LEFT JOIN sigd_doc.tupa_procedimiento tp
         ON tp.registro_version_id = v.registro_version_id AND tp.activo = true
      WHERE e.expediente_id = $1::uuid
      ORDER BY v.vinculado_en DESC NULLS LAST
      LIMIT 1`,
    [expedienteId],
  );

  const exp = resExp.rows[0];
  if (!exp) {
    return {
      expediente_id: expedienteId,
      procedimiento_codigo_ref: null,
      requiere_atencion_tecnica: false,
      actuacion_atencion_registrada: false,
      tiene_asignacion_activa: false,
      custodia_legitima_area_actual: false,
      informe_sustento_valido: false,
      informe_principal: null,
      puede_registrar_atencion_provisional_lab: false,
      atencion_tecnica_completa_oficial: false,
      bloqueos: [{ codigo: 'EXPEDIENTE_NO_ENCONTRADO', detalle: 'El expediente no existe.' }],
      dependencias_pendientes: [],
    };
  }

  const requiereAtencionTecnica = Boolean(
    exp.unidad_responsable_id &&
      exp.unidad_resolutiva_id &&
      exp.unidad_responsable_id !== exp.unidad_resolutiva_id,
  );

  const m74Res = await db.query<{ det: string | null }>(
    `SELECT to_regclass('sigd_doc.informe_tecnico_detalle')::text AS det`,
  );
  const tieneM74 = Boolean(m74Res.rows[0]?.det);

  const [resAsig, resWf, resMov, resInf] = await Promise.all([
    db.query<{ existe: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM sigd_rut.expediente_asignacion WHERE expediente_id = $1::uuid
       ) AS existe`,
      [expedienteId],
    ),
    db.query<{ historial_pasos: unknown }>(
      `SELECT historial_pasos FROM sigd_rut.workflow_instancia WHERE expediente_id = $1::uuid LIMIT 1`,
      [expedienteId],
    ),
    db.query<{ existe: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM sigd_rut.movimiento_tramite WHERE expediente_id = $1::uuid AND evento = 'ATENCION'
       ) AS existe`,
      [expedienteId],
    ),
    tieneM74
      ? db.query<{
          documento_interno_id: string;
          asunto: string;
          estado_documento: string;
          area_emisora_id: string;
          sha256_preliminar: string | null;
          sha256_firmado: string | null;
          creado_por: string;
          autor_nombre: string;
          creado_en: string;
          estado_revision: EstadoRevisionInformeTecnico | null;
          version_documental: number | null;
          revisado_por: string | null;
          revisado_por_nombre: string | null;
          limitacion_datos_academicos: string | null;
          vinculo_sha: string | null;
          vinculo_atencion: boolean;
        }>(
          `SELECT di.documento_interno_id::text,
                  di.asunto,
                  di.estado AS estado_documento,
                  di.area_emisora_id::text,
                  di.sha256_preliminar,
                  di.sha256_firmado,
                  di.creado_por::text,
                  COALESCE(pn_au.nombre_completo, cu_au.usuario) AS autor_nombre,
                  di.creado_en::text,
                  d.estado_revision,
                  d.version_documental,
                  d.revisado_por::text,
                  COALESCE(pn_rv.nombre_completo, cu_rv.usuario) AS revisado_por_nombre,
                  d.limitacion_datos_academicos,
                  (SELECT v.sha256_documento
                     FROM sigd_doc.documento_interno_actuacion_vinculo v
                    WHERE v.documento_interno_id = di.documento_interno_id
                      AND v.expediente_id = $1::uuid
                    ORDER BY v.creado_en DESC
                    LIMIT 1) AS vinculo_sha,
                  EXISTS(
                    SELECT 1
                      FROM sigd_doc.documento_interno_actuacion_vinculo v2
                     WHERE v2.documento_interno_id = di.documento_interno_id
                       AND v2.expediente_id = $1::uuid
                       AND v2.accion_rutadoc = 'ATENDER'
                  ) AS vinculo_atencion
             FROM sigd_doc.documento_interno di
             JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
        LEFT JOIN sigd_doc.informe_tecnico_detalle d ON d.documento_interno_id = di.documento_interno_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_au ON cu_au.id_usuario = di.creado_por
        LEFT JOIN sigd_auth.persona_natural pn_au ON pn_au.id_persona = cu_au.id_persona
        LEFT JOIN sigd_auth.cuenta_usuario cu_rv ON cu_rv.id_usuario = d.revisado_por
        LEFT JOIN sigd_auth.persona_natural pn_rv ON pn_rv.id_persona = cu_rv.id_persona
            WHERE td.codigo = 'INF'
              AND di.estado <> 'ANULADO'
              AND (
                di.expediente_id = $1::uuid
                OR EXISTS(
                  SELECT 1 FROM sigd_doc.documento_interno_actuacion_vinculo v3
                   WHERE v3.documento_interno_id = di.documento_interno_id
                     AND v3.expediente_id = $1::uuid
                )
              )
            ORDER BY (d.documento_interno_id IS NOT NULL) DESC, di.actualizado_en DESC
            LIMIT 1`,
          [expedienteId],
        )
      : Promise.resolve({ rows: [] }),
  ]);

  const historial = resWf.rows[0]?.historial_pasos;
  const tieneDictamenWf =
    Array.isArray(historial) &&
    historial.some((h: { evento?: string }) => h?.evento === 'ATENCION_TECNICA' || h?.evento === 'ATENCION');
  const tieneAsignacion = Boolean(resAsig.rows[0]?.existe);
  const actuacionAtencionRegistrada = (Boolean(resMov.rows[0]?.existe) || tieneDictamenWf) && tieneAsignacion;

  const custodiaAreaActual = Boolean(
    !requiereAtencionTecnica ||
      (exp.area_actual_id && exp.unidad_responsable_id && exp.area_actual_id === exp.unidad_responsable_id) ||
      actuacionAtencionRegistrada,
  );

  const infRow = resInf.rows[0] ?? null;
  const shaActual = infRow ? (infRow.sha256_firmado ?? infRow.sha256_preliminar ?? null) : null;
  const shaVinculoVigente = Boolean(
    infRow &&
      (!infRow.vinculo_sha ||
        !shaActual ||
        infRow.vinculo_sha.toLowerCase() === shaActual.toLowerCase()),
  );
  const estadoRevInf: EstadoRevisionInformeTecnico = infRow?.estado_revision ?? 'BORRADOR';
  const revisadoSodValido = Boolean(
    infRow &&
      ((infRow.estado_documento === 'EMITIDO' || infRow.estado_documento === 'FIRMADO') ||
        (estadoRevInf === 'REVISION_CONFORME' &&
          infRow.revisado_por &&
          infRow.revisado_por !== infRow.creado_por)),
  );
  const areaEmisoraCoincide = Boolean(
    infRow && (!exp.unidad_responsable_id || infRow.area_emisora_id === exp.unidad_responsable_id),
  );
  const informeSustentoValido = Boolean(infRow && revisadoSodValido && shaVinculoVigente && areaEmisoraCoincide);

  const bloqueos: Array<{ codigo: string; detalle: string }> = [];
  if (requiereAtencionTecnica) {
    if (!infRow) {
      bloqueos.push({
        codigo: 'SIN_INFORME_TECNICO_VINCULADO',
        detalle: 'No existe un Informe Técnico (INF) vinculado al expediente para sustentar la atención técnica.',
      });
    } else {
      if (!areaEmisoraCoincide) {
        bloqueos.push({
          codigo: 'INFORME_AREA_NO_RESPONSABLE',
          detalle: 'El informe vinculado no fue emitido por la unidad responsable TUPA del procedimiento.',
        });
      }
      if (!shaVinculoVigente) {
        bloqueos.push({
          codigo: 'INFORME_EDITADO_TRAS_VINCULACION',
          detalle: 'El informe fue modificado tras su última vinculación; requiere nueva revisión y actualización de vínculo.',
        });
      }
      if (!revisadoSodValido) {
        bloqueos.push({
          codigo: 'INFORME_TECNICO_SIN_CONFORMIDAD_REVISION',
          detalle: `Un informe en estado ${estadoRevInf} (o sin revisión independiente) no constituye atención administrativa concluida.`,
        });
      }
    }

    if (!actuacionAtencionRegistrada) {
      bloqueos.push({
        codigo: 'ACTUACION_ATENCION_RUTADOC_PENDIENTE',
        detalle:
          'Aún no se registra asignación y actuación formal ATENCION en RutaDoc; redactar o revisar un informe no cambia automáticamente el estado del expediente.',
      });
    }
  }

  const dependenciasPendientes =
    exp.tupa_codigo_ref === 'p4-fila-06'
      ? [
          'Integración oficial con sistema académico (notas, matrículas, créditos y actas de estudios concluidos).',
          'Firma digital oficial con DNIe y emisión institucional del informe técnico.',
        ]
      : ['Firma digital oficial con DNIe y emisión institucional del informe técnico.'];

  return {
    expediente_id: expedienteId,
    procedimiento_codigo_ref: exp.tupa_codigo_ref,
    requiere_atencion_tecnica: requiereAtencionTecnica,
    actuacion_atencion_registrada: actuacionAtencionRegistrada,
    tiene_asignacion_activa: tieneAsignacion,
    custodia_legitima_area_actual: custodiaAreaActual,
    informe_sustento_valido: informeSustentoValido,
    informe_principal: infRow
      ? {
          documento_interno_id: infRow.documento_interno_id,
          asunto: infRow.asunto,
          estado_documento: infRow.estado_documento,
          estado_revision: estadoRevInf,
          version_documental: infRow.version_documental ?? 1,
          sha256_actual: shaActual,
          creado_por: infRow.creado_por,
          autor_nombre: infRow.autor_nombre,
          revisado_por: infRow.revisado_por,
          revisado_por_nombre: infRow.revisado_por_nombre,
          fecha_creacion: infRow.creado_en,
          vinculado_con_sha_vigente: shaVinculoVigente,
          vinculado_en_atencion: infRow.vinculo_atencion,
          limitacion_datos_academicos: infRow.limitacion_datos_academicos,
        }
      : null,
    puede_registrar_atencion_provisional_lab:
      !requiereAtencionTecnica ||
      (custodiaAreaActual && exp.estado_actual === 'EN_REVISION' && informeSustentoValido),
    atencion_tecnica_completa_oficial: false,
    bloqueos,
    dependencias_pendientes: dependenciasPendientes,
  };
}
