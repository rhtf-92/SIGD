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
  formatearNumeroPorConfiguracion,
  obtenerConfiguracionTipoPorCodigoOId,
} from './politicasDocumentales.service.js';
import type { MemorandoStorageService } from './memorandoStorage.service.js';
import { renderizarOficioInstitucionalA4 } from './oficioPdf.helper.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  type CapacidadesOficioActorDto,
  type DatosOficioDto,
  type OficioAnexoDto,
  type OficioDetalleDto,
  type OficioHistorialItemDto,
  type OficioReferenciaDocDto,
} from './oficiosInstitucionales.types.js';
import type { MemorandoContenidoBorrador, MemorandoContenidoCongelado } from './memorandos.types.js';

const UUID_OFI_TIPO = 'a373f0c7-8d3e-4328-aec1-78409b53915d';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esAuditorSoloLectura(actor: ActorDocuCore): boolean {
  return Boolean(
    actor.perfilesActivos?.includes('AUDITOR_INSTITUCIONAL') &&
      !actor.permisosActivos?.has('DOCUMENTO_REDACTAR'),
  );
}

function lockKeyOficio(documentoId: string): [number, number] {
  const hash = crypto.createHash('sha256').update(`oficio:${documentoId}`).digest();
  return [hash.readInt32BE(0), hash.readInt32BE(4)];
}

export function generarCodigoTrazabilidadOficio(documentoId: string): string {
  const anio = new Date().getFullYear();
  return `OFI-TRZ-${anio}-${documentoId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export class OficiosInstitucionalesService {
  private readonly storage: MemorandoStorageService;
  private readonly ahora: () => Date;

  constructor(storage: MemorandoStorageService, ahora: () => Date = () => new Date()) {
    this.storage = storage;
    this.ahora = ahora;
  }

  public async verificarTablasM71(db: Pool | PoolClient): Promise<boolean> {
    const res = await db.query<{ det: string | null; hist: string | null }>(
      `SELECT to_regclass('sigd_doc.oficio_institucional_detalle')::text AS det,
              to_regclass('sigd_doc.oficio_institucional_historial')::text AS hist`,
    );
    return Boolean(res.rows[0]?.det && res.rows[0]?.hist);
  }

  private async verificarEntornoLaboratorioStrict(db: Pool | PoolClient): Promise<void> {
    if (!esEntornoLaboratorioPlantillas()) {
      throw new ForbiddenError({
        code: 'SOLO_LABORATORIO_SIGD_LAB',
        detail: 'La emisión sintética de Oficios Institucionales está restringida exclusivamente al entorno aislado sigd_lab.',
      });
    }
    const resDb = await db.query<{ db: string }>(`SELECT current_database() AS db`);
    if (resDb.rows[0]?.db !== 'sigd_lab') {
      throw new ForbiddenError({
        code: 'BASE_DATOS_NO_AUTORIZADA_LAB',
        detail: 'La operación sintética solo puede ejecutarse conectado a la base sigd_lab.',
      });
    }
  }

  private exigirNoAutoPrivilegio(rawBody: unknown): void {
    if (contieneAutoOtorgamientoPrivilegios(rawBody)) {
      throw new ForbiddenError({
        code: 'AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO',
        detail: 'Ningún usuario puede otorgarse ni modificar facultades de firma, aprobación o autoridad oficial.',
      });
    }
  }

  /**
   * Evalúa de forma estricta (sin bypass de permisos globales) si un actor tiene
   * facultad explícita para PREPARAR_FIRMA o EMITIR un OFI dentro de una unidad emisora.
   */
  public async evaluarCapacidadesOficio(
    db: Pool | PoolClient,
    actor: ActorDocuCore,
    areaEmisoraId: string,
  ): Promise<CapacidadesOficioActorDto> {
    const resArea = await db.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = true`,
      [areaEmisoraId],
    );
    const areaCodigo = resArea.rows[0]?.codigo ?? 'DESCONOCIDA';
    const unidadesActor = await obtenerUnidadesVigentesActor(db, actor);
    const perteneceArea = unidadesActor.has(areaEmisoraId);
    const esAuditor = esAuditorSoloLectura(actor);
    const esLab = esEntornoLaboratorioPlantillas();

    const baseDenegado: CapacidadesOficioActorDto = {
      area_id: areaEmisoraId,
      area_codigo: areaCodigo,
      puede_redactar: false,
      puede_enviar_revision: false,
      puede_preparar_firma_lab: false,
      puede_emitir_sintetico_lab: false,
      puede_firmar_oficial: false,
      puede_emitir_oficial: false,
      es_entorno_laboratorio: esLab,
      autoridad_oficial_confirmada: false,
      motivo_bloqueo_oficial:
        'La firma y emisión oficial de Oficios Institucionales permanece bloqueada mientras las siglas, plantillas y autoridades competentes de cada unidad no estén confirmadas oficialmente.',
      motivo_bloqueo_emision_lab: null,
    };

    if (esAuditor || !perteneceArea) {
      baseDenegado.motivo_bloqueo_emision_lab = esAuditor
        ? 'El perfil AUDITOR_INSTITUCIONAL es estrictamente de solo lectura.'
        : 'El usuario no posee adscripción vigente en la unidad emisora del oficio.';
      return baseDenegado;
    }

    const resPols = await db.query<{ accion: string; roles_permitidos: unknown }>(
      `SELECT p.accion, p.roles_permitidos
         FROM sigd_doc.politica_documental_unidad p
        WHERE p.area_id = $1::uuid
          AND p.tipo_documental_id = $2::uuid
          AND p.vigente = true
          AND p.accion IN ('REDACTAR', 'REVISAR', 'PREPARAR_FIRMA', 'EMITIR')`,
      [areaEmisoraId, UUID_OFI_TIPO],
    );

    const rolesActorUpper = new Set(actor.roles.map((r) => r.toUpperCase()));
    const cumpleAccionEstricta = (accion: string): boolean => {
      const fila = resPols.rows.find((r) => r.accion === accion);
      if (!fila) return false;
      const roles = Array.isArray(fila.roles_permitidos)
        ? fila.roles_permitidos.map((x) => String(x).toUpperCase())
        : [];
      if (roles.length === 0) return false;
      return roles.some((rol) => rolesActorUpper.has(rol));
    };

    const puedeRedactar =
      cumpleAccionEstricta('REDACTAR') &&
      (!actor.permisosActivos || actor.permisosActivos.has('DOCUMENTO_REDACTAR'));
    const puedeEnviarRevision = puedeRedactar || cumpleAccionEstricta('REVISAR');
    const puedePrepararLab =
      esLab &&
      cumpleAccionEstricta('PREPARAR_FIRMA') &&
      (!actor.permisosActivos ||
        actor.permisosActivos.has('DOCUMENTO_PREPARAR_FIRMA') ||
        actor.permisosActivos.has('DOCUMENTO_EMITIR') ||
        actor.permisosActivos.has('DOCUMENTO_FIRMAR'));
    const puedeEmitirLab =
      esLab &&
      cumpleAccionEstricta('EMITIR') &&
      (!actor.permisosActivos ||
        actor.permisosActivos.has('DOCUMENTO_EMITIR') ||
        actor.permisosActivos.has('DOCUMENTO_FIRMAR'));

    let motivoBloqueoLab: string | null = null;
    if (!esLab) {
      motivoBloqueoLab = 'La emisión sintética solo está permitida en sigd_lab.';
    } else if (!puedeEmitirLab) {
      motivoBloqueoLab = `La unidad ${areaCodigo} o su perfil actual no cuenta con facultad de emisión para OFI en sigd_lab (autoridad competente pendiente de confirmación).`;
    }

    return {
      ...baseDenegado,
      puede_redactar: puedeRedactar,
      puede_enviar_revision: puedeEnviarRevision,
      puede_preparar_firma_lab: puedePrepararLab,
      puede_emitir_sintetico_lab: puedeEmitirLab,
      motivo_bloqueo_emision_lab: motivoBloqueoLab,
    };
  }

  public validarDatosDestinatarioOficio(params: {
    areaEmisoraId: string;
    areaDestinatariaId?: string | null;
    destinatarioCargo?: string | null;
    destinatarioNombre?: string | null;
    datosOficio?: DatosOficioDto | null;
  }): {
    tipoDestinatario: 'INTERNO' | 'EXTERNO';
    areaDestinatariaId: string | null;
    entidad: string | null;
    cargo: string | null;
    nombre: string | null;
    direccion: string | null;
    anexos: OficioAnexoDto[];
    referencias: OficioReferenciaDocDto[];
    fechaDocumento: string;
  } {
    const tipoDest = params.datosOficio?.tipo_destinatario ?? (params.areaDestinatariaId ? 'INTERNO' : 'EXTERNO');
    const entidad = params.datosOficio?.destinatario_entidad?.trim() || null;
    const cargo = params.destinatarioCargo?.trim() || null;
    const nombre = params.destinatarioNombre?.trim() || null;
    const direccion = params.datosOficio?.destinatario_direccion?.trim() || null;
    const areaDest = tipoDest === 'INTERNO' ? (params.areaDestinatariaId?.trim() || null) : null;

    if (tipoDest === 'INTERNO') {
      if (!areaDest || !UUID_RE.test(areaDest)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'area_destinataria_id',
              reason: 'Para un oficio con destinatario interno debe seleccionar la unidad orgánica destinataria.',
            },
          ],
        });
      }
      if (areaDest === params.areaEmisoraId) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'area_destinataria_id',
              reason: 'La unidad destinataria del oficio no puede ser la misma unidad emisora.',
            },
          ],
        });
      }
    } else {
      if (!entidad || entidad.length < 3) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'datos_oficio.destinatario_entidad',
              reason: 'Para un oficio externo debe indicar la entidad u organización destinataria (mínimo 3 caracteres).',
            },
          ],
        });
      }
      if ((!cargo || cargo.length < 2) && (!nombre || nombre.length < 2)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'destinatario_cargo',
              reason: 'Debe indicar el cargo o nombre completo del destinatario externo del oficio.',
            },
          ],
        });
      }
    }

    const hoyIso = this.ahora().toISOString().slice(0, 10);
    return {
      tipoDestinatario: tipoDest,
      areaDestinatariaId: areaDest,
      entidad,
      cargo,
      nombre,
      direccion,
      anexos: params.datosOficio?.anexos ?? [],
      referencias: params.datosOficio?.referencias_documentales ?? [],
      fechaDocumento: params.datosOficio?.fecha_documento?.trim() || hoyIso,
    };
  }

  public async registrarCreacionOficio(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      validado: ReturnType<OficiosInstitucionalesService['validarDatosDestinatarioOficio']>;
      asunto: string;
      referencia: string | null;
      sha256Preliminar: string;
    },
  ): Promise<void> {
    if (!(await this.verificarTablasM71(cliente))) return;
    const codigoTrazabilidad = generarCodigoTrazabilidadOficio(params.documentoId);

    await cliente.query(
      `INSERT INTO sigd_doc.oficio_institucional_detalle (
         documento_interno_id,
         codigo_trazabilidad,
         tipo_destinatario,
         destinatario_entidad,
         destinatario_cargo,
         destinatario_nombre,
         destinatario_direccion,
         anexos,
         referencias_documentales,
         fecha_documento,
         version_documental,
         es_solo_laboratorio,
         emision_sintetica_lab,
         autoridad_confirmada_oficial,
         estado_remision
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::date, 1, TRUE, FALSE, FALSE, 'NO_PREPARADA')`,
      [
        params.documentoId,
        codigoTrazabilidad,
        params.validado.tipoDestinatario,
        params.validado.entidad,
        params.validado.cargo,
        params.validado.nombre,
        params.validado.direccion,
        JSON.stringify(params.validado.anexos),
        JSON.stringify(params.validado.referencias),
        params.validado.fechaDocumento,
      ],
    );

    await cliente.query(
      `INSERT INTO sigd_doc.oficio_institucional_historial (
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
       ) VALUES ($1::uuid, 1, 'BORRADOR_CREADO', NULL, 'BORRADOR', $2::uuid, $3::uuid, $4, $5::jsonb, $6)`,
      [
        params.documentoId,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Preliminar,
        JSON.stringify({
          asunto: params.asunto,
          referencia: params.referencia,
          tipo_destinatario: params.validado.tipoDestinatario,
          destinatario_entidad: params.validado.entidad,
          destinatario_cargo: params.validado.cargo,
          destinatario_nombre: params.validado.nombre,
          anexos_count: params.validado.anexos.length,
          referencias_count: params.validado.referencias.length,
        }),
        `Borrador de oficio creado (${codigoTrazabilidad}) sin correlativo asignado.`,
      ],
    );
  }

  public async registrarActualizacionOficio(
    cliente: PoolClient,
    actor: ActorDocuCore,
    params: {
      documentoId: string;
      areaEmisoraId: string;
      validado: ReturnType<OficiosInstitucionalesService['validarDatosDestinatarioOficio']>;
      asunto: string;
      referencia: string | null;
      sha256Nuevo: string;
    },
  ): Promise<void> {
    if (!(await this.verificarTablasM71(cliente))) return;
    const resUpd = await cliente.query<{ version_documental: number }>(
      `UPDATE sigd_doc.oficio_institucional_detalle
          SET tipo_destinatario = $1,
              destinatario_entidad = $2,
              destinatario_cargo = $3,
              destinatario_nombre = $4,
              destinatario_direccion = $5,
              anexos = $6::jsonb,
              referencias_documentales = $7::jsonb,
              fecha_documento = $8::date,
              version_documental = version_documental + 1,
              actualizado_en = now()
        WHERE documento_interno_id = $9::uuid
        RETURNING version_documental`,
      [
        params.validado.tipoDestinatario,
        params.validado.entidad,
        params.validado.cargo,
        params.validado.nombre,
        params.validado.direccion,
        JSON.stringify(params.validado.anexos),
        JSON.stringify(params.validado.referencias),
        params.validado.fechaDocumento,
        params.documentoId,
      ],
    );

    const version = Number(resUpd.rows[0]?.version_documental ?? 1);
    await cliente.query(
      `INSERT INTO sigd_doc.oficio_institucional_historial (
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
       ) VALUES ($1::uuid, $2, 'BORRADOR_EDITADO', 'BORRADOR', 'BORRADOR', $3::uuid, $4::uuid, $5, $6::jsonb, $7)`,
      [
        params.documentoId,
        version,
        actor.idUsuario,
        params.areaEmisoraId,
        params.sha256Nuevo,
        JSON.stringify({
          asunto: params.asunto,
          referencia: params.referencia,
          tipo_destinatario: params.validado.tipoDestinatario,
          destinatario_entidad: params.validado.entidad,
          destinatario_cargo: params.validado.cargo,
          destinatario_nombre: params.validado.nombre,
          anexos_count: params.validado.anexos.length,
          referencias_count: params.validado.referencias.length,
        }),
        `Actualización de borrador versión ${version}.`,
      ],
    );
  }

  public async obtenerDetalleYHistorial(
    db: Pool | PoolClient,
    documentoId: string,
  ): Promise<{ detalle: OficioDetalleDto | null; historial: OficioHistorialItemDto[] }> {
    if (!(await this.verificarTablasM71(db))) {
      return { detalle: null, historial: [] };
    }
    const resDet = await db.query<{
      codigo_trazabilidad: string;
      tipo_destinatario: 'INTERNO' | 'EXTERNO';
      destinatario_entidad: string | null;
      destinatario_cargo: string | null;
      destinatario_nombre: string | null;
      destinatario_direccion: string | null;
      anexos: OficioAnexoDto[];
      referencias_documentales: OficioReferenciaDocDto[];
      fecha_documento: string;
      version_documental: number;
      es_solo_laboratorio: boolean;
      emision_sintetica_lab: boolean;
      autoridad_confirmada_oficial: boolean;
      estado_remision: OficioDetalleDto['estado_remision'];
      canal_remision_previsto: string | null;
      observacion_remision: string | null;
      remision_preparada_por: string | null;
      remision_preparada_en: string | null;
      revisado_por: string | null;
      revisado_en: string | null;
      observacion_revision: string | null;
    }>(
      `SELECT codigo_trazabilidad,
              tipo_destinatario,
              destinatario_entidad,
              destinatario_cargo,
              destinatario_nombre,
              destinatario_direccion,
              anexos,
              referencias_documentales,
              to_char(fecha_documento, 'YYYY-MM-DD') AS fecha_documento,
              version_documental,
              es_solo_laboratorio,
              emision_sintetica_lab,
              autoridad_confirmada_oficial,
              estado_remision,
              canal_remision_previsto,
              observacion_remision,
              remision_preparada_por::text,
              remision_preparada_en::text,
              revisado_por::text,
              revisado_en::text,
              observacion_revision
         FROM sigd_doc.oficio_institucional_detalle
        WHERE documento_interno_id = $1::uuid`,
      [documentoId],
    );

    if (resDet.rowCount === 0) {
      return { detalle: null, historial: [] };
    }

    const resHist = await db.query<OficioHistorialItemDto>(
      `SELECT h.historial_id::text,
              h.version_documental,
              h.tipo_evento,
              h.estado_anterior,
              h.estado_posterior,
              h.actor_usuario_id::text,
              COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
              h.area_actor_id::text,
              a.codigo AS area_actor_codigo,
              h.sha256_pdf,
              h.snapshot_datos,
              h.detalle,
              h.creado_en::text
         FROM sigd_doc.oficio_institucional_historial h
    LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = h.actor_usuario_id
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
    LEFT JOIN sigd_org.area a ON a.area_id = h.area_actor_id
        WHERE h.documento_interno_id = $1::uuid
        ORDER BY h.creado_en DESC`,
      [documentoId],
    );

    const fila = resDet.rows[0];
    return {
      detalle: {
        ...fila,
        anexos: Array.isArray(fila.anexos) ? fila.anexos : [],
        referencias_documentales: Array.isArray(fila.referencias_documentales)
          ? fila.referencias_documentales
          : [],
      },
      historial: resHist.rows,
    };
  }

  private async cargarDocumentoOficioParaTransicion(
    cliente: PoolClient,
    documentoId: string,
  ) {
    const res = await cliente.query<{
      documento_interno_id: string;
      tipo_documental_id: string;
      tipo_documental_codigo: string;
      area_emisora_id: string;
      area_emisora_codigo: string;
      area_emisora_nombre: string;
      area_destinataria_id: string | null;
      area_destinataria_nombre: string | null;
      expediente_id: string | null;
      expediente_cut: string | null;
      asunto: string;
      referencia: string | null;
      estado: string;
      numero_documento: string | null;
      numero_correlativo: number | null;
      anio_fiscal: number | null;
      sigla_emisor: string | null;
      sha256_preliminar: string | null;
      clave_idempotencia: string | null;
      creado_en: string;
    }>(
      `SELECT di.documento_interno_id::text,
              di.tipo_documental_id::text,
              td.codigo AS tipo_documental_codigo,
              di.area_emisora_id::text,
              ae.codigo AS area_emisora_codigo,
              ae.nombre AS area_emisora_nombre,
              di.area_destinataria_id::text,
              ad.nombre AS area_destinataria_nombre,
              di.expediente_id::text,
              exp.codigo_expediente AS expediente_cut,
              di.asunto,
              di.referencia,
              di.estado,
              di.numero_documento,
              di.numero_correlativo,
              di.anio_fiscal,
              di.sigla_emisor,
              di.sha256_preliminar,
              di.clave_idempotencia,
              di.creado_en::text
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
         JOIN sigd_org.area ae ON ae.area_id = di.area_emisora_id
    LEFT JOIN sigd_org.area ad ON ad.area_id = di.area_destinataria_id
    LEFT JOIN sigd_tra.expediente exp ON exp.expediente_id = di.expediente_id
        WHERE di.documento_interno_id = $1::uuid
        FOR UPDATE OF di`,
      [documentoId],
    );
    if (res.rowCount === 0) {
      throw new NotFoundError({ detail: 'Oficio institucional no encontrado.' });
    }
    const doc = res.rows[0];
    if (doc.tipo_documental_codigo !== 'OFI') {
      throw new AppError({
        status: 422,
        code: 'TIPO_DOCUMENTO_NO_ES_OFICIO',
        message: `El documento ${documentoId} es de tipo ${doc.tipo_documental_codigo} y no corresponde a Oficios Institucionales.`,
      });
    }
    return doc;
  }

  public async enviarARevision(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    rawBody: unknown,
  ): Promise<{ estado: string; version_documental: number }> {
    this.exigirNoAutoPrivilegio(rawBody);
    const observacion =
      rawBody && typeof rawBody === 'object' && 'observacion' in rawBody && typeof (rawBody as { observacion?: unknown }).observacion === 'string'
        ? (rawBody as { observacion: string }).observacion.trim() || null
        : null;

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyOficio(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoOficioParaTransicion(cliente, documentoId);
      if (doc.estado !== 'BORRADOR') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo un oficio en estado BORRADOR puede enviarse a revisión (estado actual: ${doc.estado}).`,
        });
      }

      const caps = await this.evaluarCapacidadesOficio(cliente, actor, doc.area_emisora_id);
      if (!caps.puede_enviar_revision) {
        throw new ForbiddenError({
          code: 'SIN_COMPETENCIA_REVISION_OFICIO',
          detail: 'No posee competencia vigente en la unidad emisora para enviar este oficio a revisión.',
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'PENDIENTE_REVISION',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      const resDet = await cliente.query<{ version_documental: number }>(
        `UPDATE sigd_doc.oficio_institucional_detalle
            SET observacion_revision = COALESCE($1, observacion_revision),
                actualizado_en = now()
          WHERE documento_interno_id = $2::uuid
          RETURNING version_documental`,
        [observacion, documentoId],
      );
      const version = Number(resDet.rows[0]?.version_documental ?? 1);

      await cliente.query(
        `INSERT INTO sigd_doc.oficio_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
           sha256_pdf, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, 'ENVIADO_A_REVISION', 'BORRADOR', 'PENDIENTE_REVISION', $3::uuid, $4::uuid, $5, $6::jsonb, $7)`,
        [
          documentoId,
          version,
          actor.idUsuario,
          doc.area_emisora_id,
          doc.sha256_preliminar,
          JSON.stringify({ asunto: doc.asunto, sin_correlativo: true }),
          observacion ?? 'Oficio enviado a revisión sin consumir correlativo.',
        ],
      );

      await cliente.query('COMMIT');
      return { estado: 'PENDIENTE_REVISION', version_documental: version };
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
    observacion: string,
    rawBody?: unknown,
  ): Promise<{ estado: string; version_documental: number }> {
    this.exigirNoAutoPrivilegio(rawBody);
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const [k1, k2] = lockKeyOficio(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoOficioParaTransicion(cliente, documentoId);
      if (doc.estado !== 'PENDIENTE_REVISION') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo un oficio en estado PENDIENTE_REVISION puede devolverse a borrador (estado actual: ${doc.estado}).`,
        });
      }

      const caps = await this.evaluarCapacidadesOficio(cliente, actor, doc.area_emisora_id);
      if (!caps.puede_enviar_revision) {
        throw new ForbiddenError({
          code: 'SIN_COMPETENCIA_DEVOLUCION_OFICIO',
          detail: 'No posee competencia vigente en la unidad emisora para observar/devolver este oficio.',
        });
      }

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'BORRADOR',
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid`,
        [documentoId],
      );

      const resDet = await cliente.query<{ version_documental: number }>(
        `UPDATE sigd_doc.oficio_institucional_detalle
            SET observacion_revision = $1,
                revisado_por = $2::uuid,
                revisado_en = now(),
                actualizado_en = now()
          WHERE documento_interno_id = $3::uuid
          RETURNING version_documental`,
        [observacion, actor.idUsuario, documentoId],
      );
      const version = Number(resDet.rows[0]?.version_documental ?? 1);

      await cliente.query(
        `INSERT INTO sigd_doc.oficio_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
           sha256_pdf, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, 'DEVUELTO_A_BORRADOR', 'PENDIENTE_REVISION', 'BORRADOR', $3::uuid, $4::uuid, $5, $6::jsonb, $7)`,
        [
          documentoId,
          version,
          actor.idUsuario,
          doc.area_emisora_id,
          doc.sha256_preliminar,
          JSON.stringify({ asunto: doc.asunto }),
          observacion,
        ],
      );

      await cliente.query('COMMIT');
      return { estado: 'BORRADOR', version_documental: version };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  public async prepararFirmaLaboratorio(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    opts: { sha256_esperado?: string | null; clave_idempotencia?: string | null },
    rawBody?: unknown,
  ): Promise<{ estado: string; numero_documento: string; numero_correlativo: number; sha256_pdf: string }> {
    this.exigirNoAutoPrivilegio(rawBody);
    const cliente = await pool.connect();
    let artefactosEscritos = false;
    try {
      await cliente.query('BEGIN');
      await this.verificarEntornoLaboratorioStrict(cliente);
      const [k1, k2] = lockKeyOficio(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoOficioParaTransicion(cliente, documentoId);
      const caps = await this.evaluarCapacidadesOficio(cliente, actor, doc.area_emisora_id);
      if (!caps.puede_preparar_firma_lab) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_PREPARACION_OFICIO',
          detail:
            caps.motivo_bloqueo_emision_lab ??
            'No cuenta con competencia autorizada para preparar este oficio para firma en esta unidad.',
        });
      }

      if (doc.estado === 'PENDIENTE_FIRMA' && opts.clave_idempotencia && doc.clave_idempotencia === opts.clave_idempotencia && doc.numero_documento && doc.numero_correlativo && doc.sha256_preliminar) {
        await cliente.query('COMMIT');
        return {
          estado: 'PENDIENTE_FIRMA',
          numero_documento: doc.numero_documento,
          numero_correlativo: doc.numero_correlativo,
          sha256_pdf: doc.sha256_preliminar,
        };
      }

      if (doc.estado !== 'BORRADOR' && doc.estado !== 'PENDIENTE_REVISION') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `Solo oficios en BORRADOR o PENDIENTE_REVISION pueden prepararse para firma en laboratorio (actual: ${doc.estado}).`,
        });
      }

      const contenidoBorrador = await this.storage.obtenerContenido(documentoId, doc.sha256_preliminar);
      if (!contenidoBorrador || contenidoBorrador.cuerpo.trim().length < 10) {
        throw new AppError({
          status: 422,
          code: 'CONTENIDO_INSUFICIENTE',
          message: 'El oficio no posee contenido textual suficiente para congelarse.',
        });
      }
      if (
        opts.sha256_esperado &&
        doc.sha256_preliminar &&
        opts.sha256_esperado.toLowerCase() !== doc.sha256_preliminar.toLowerCase()
      ) {
        throw new ConflictError({
          code: 'CONTENIDO_MODIFICADO_RECIENTEMENTE',
          message: 'El contenido del borrador cambió respecto a su lectura previa.',
        });
      }

      const resSigla = await cliente.query<{ sigla_documental: string }>(
        `SELECT sigla_documental FROM sigd_doc.sigla_documental_area WHERE area_id = $1::uuid`,
        [doc.area_emisora_id],
      );
      const siglaEmisor = resSigla.rows[0]?.sigla_documental ?? doc.area_emisora_codigo;
      const anioFiscal = this.ahora().getFullYear();

      const resCorr = await cliente.query<{ correlativo: number }>(
        `SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1::uuid, $2::smallint, $3::uuid) AS correlativo`,
        [doc.tipo_documental_id, anioFiscal, doc.area_emisora_id],
      );
      const numeroCorrelativo = Number(resCorr.rows[0]?.correlativo ?? 0);
      const configTipo = await obtenerConfiguracionTipoPorCodigoOId(cliente, 'OFI');
      const numeroBase = formatearNumeroPorConfiguracion(
        configTipo?.formato_numeracion ?? 'OFICIO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
        numeroCorrelativo,
        anioFiscal,
        siglaEmisor,
      );
      const numeroDocumento = `${numeroBase} [LAB]`;

      const { detalle } = await this.obtenerDetalleYHistorial(cliente, documentoId);
      const sha256Contenido = this.storage.calcularSha256(contenidoBorrador);

      const pdfBytes = await renderizarOficioInstitucionalA4({
        documento_interno_id: documentoId,
        codigo_trazabilidad: detalle?.codigo_trazabilidad ?? generarCodigoTrazabilidadOficio(documentoId),
        modo: 'PREPARADO_PARA_FIRMA',
        numero_documento: numeroDocumento,
        sigla_emisor: siglaEmisor,
        fecha_documento: detalle?.fecha_documento ?? this.ahora(),
        area_emisora_nombre: doc.area_emisora_nombre,
        area_emisora_codigo: doc.area_emisora_codigo,
        remitente_cargo: contenidoBorrador.remitente_cargo ?? null,
        remitente_nombre: contenidoBorrador.remitente_nombre ?? null,
        tipo_destinatario: detalle?.tipo_destinatario ?? (doc.area_destinataria_id ? 'INTERNO' : 'EXTERNO'),
        area_destinataria_nombre: doc.area_destinataria_nombre,
        destinatario_entidad: detalle?.destinatario_entidad ?? null,
        destinatario_cargo: detalle?.destinatario_cargo ?? contenidoBorrador.destinatario_cargo ?? null,
        destinatario_nombre: detalle?.destinatario_nombre ?? contenidoBorrador.destinatario_nombre ?? null,
        destinatario_direccion: detalle?.destinatario_direccion ?? null,
        asunto: doc.asunto,
        referencia: doc.referencia,
        referencias_documentales: detalle?.referencias_documentales ?? [],
        anexos: detalle?.anexos ?? [],
        expediente_cut: doc.expediente_cut,
        cuerpo: contenidoBorrador.cuerpo,
        contenido_estructurado: contenidoBorrador.contenido_estructurado ?? null,
        sha256_referencia: sha256Contenido,
      });

      const sha256Pdf = this.storage.calcularSha256Buffer(pdfBytes);
      const contenidoCongelado: MemorandoContenidoCongelado = {
        ...contenidoBorrador,
        tipo_documental_id: doc.tipo_documental_id,
        tipo_documental_codigo: 'OFI',
        area_emisora_id: doc.area_emisora_id,
        area_emisora_codigo: doc.area_emisora_codigo,
        area_emisora_nombre: doc.area_emisora_nombre,
        sigla_emisor: siglaEmisor,
        area_destinataria_id: doc.area_destinataria_id ?? doc.area_emisora_id,
        area_destinataria_codigo: doc.area_destinataria_id ? 'INTERNA' : 'EXTERNO',
        area_destinataria_nombre: doc.area_destinataria_nombre ?? (detalle?.destinatario_entidad ?? 'EXTERNO'),
        expediente_id: doc.expediente_id,
        expediente_cut: doc.expediente_cut,
        asunto: doc.asunto,
        referencia: doc.referencia,
        anio_fiscal: anioFiscal,
        numero_correlativo: numeroCorrelativo,
        numero_documento: numeroDocumento,
        preparado_por: actor.idUsuario,
        preparado_por_nombre: actor.nombreCompleto,
        preparado_en: this.ahora().toISOString(),
        sha256_contenido: sha256Contenido,
        sha256_pdf_preparado: sha256Pdf,
        huella_peticion_idempotencia: opts.clave_idempotencia ?? sha256Pdf,
      };

      await this.storage.guardarPreparadoCongelado({
        documento_interno_id: documentoId,
        contenidoCongelado,
        pdfBytes,
      });
      artefactosEscritos = true;

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'PENDIENTE_FIRMA',
                anio_fiscal = $1::smallint,
                numero_correlativo = $2::integer,
                sigla_emisor = $3,
                numero_documento = $4,
                clave_idempotencia = COALESCE($5, clave_idempotencia),
                sha256_preliminar = $6,
                actualizado_en = now()
          WHERE documento_interno_id = $7::uuid`,
        [anioFiscal, numeroCorrelativo, siglaEmisor, numeroDocumento, opts.clave_idempotencia ?? null, sha256Pdf, documentoId],
      );

      const resDetUpd = await cliente.query<{ version_documental: number }>(
        `UPDATE sigd_doc.oficio_institucional_detalle
            SET revisado_por = COALESCE(revisado_por, $1::uuid),
                revisado_en = COALESCE(revisado_en, now()),
                version_documental = version_documental + 1,
                actualizado_en = now()
          WHERE documento_interno_id = $2::uuid
          RETURNING version_documental`,
        [actor.idUsuario, documentoId],
      );
      const version = Number(resDetUpd.rows[0]?.version_documental ?? 1);

      await cliente.query(
        `INSERT INTO sigd_doc.oficio_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
           sha256_pdf, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, 'PREPARADO_FIRMA_LAB', $3, 'PENDIENTE_FIRMA', $4::uuid, $5::uuid, $6, $7::jsonb, $8)`,
        [
          documentoId,
          version,
          doc.estado,
          actor.idUsuario,
          doc.area_emisora_id,
          sha256Pdf,
          JSON.stringify({ numero_documento: numeroDocumento, correlativo: numeroCorrelativo, solo_laboratorio: true }),
          `Preparado y numerado provisionalmente en sigd_lab (${numeroDocumento}). Firma oficial bloqueada.`,
        ],
      );

      await cliente.query('COMMIT');
      return {
        estado: 'PENDIENTE_FIRMA',
        numero_documento: numeroDocumento,
        numero_correlativo: numeroCorrelativo,
        sha256_pdf: sha256Pdf,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (artefactosEscritos) {
        await this.storage.eliminarPreparadoCompensatorio(documentoId).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Emisión sintética controlada exclusiva de `sigd_lab`.
   * - Asigna correlativo único si aún no estaba en PENDIENTE_FIRMA.
   * - Genera el PDF definitivo de laboratorio `OFICIO_A4_V1` con SHA-256 y sin firma/sello falso.
   * - Congela el documento en estado `EMITIDO` impidiendo ediciones posteriores.
   */
  public async emitirLaboratorio(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    opts: { sha256_esperado?: string | null; clave_idempotencia?: string | null; observacion?: string | null },
    rawBody?: unknown,
  ): Promise<{
    idempotente: boolean;
    estado: string;
    numero_documento: string;
    numero_correlativo: number;
    sha256_pdf: string;
    emision_sintetica_lab: boolean;
  }> {
    this.exigirNoAutoPrivilegio(rawBody);
    const cliente = await pool.connect();
    let artefactosEscritos = false;
    try {
      await cliente.query('BEGIN');
      await this.verificarEntornoLaboratorioStrict(cliente);
      const [k1, k2] = lockKeyOficio(documentoId);
      await cliente.query('SELECT pg_advisory_xact_lock($1, $2)', [k1, k2]);

      const doc = await this.cargarDocumentoOficioParaTransicion(cliente, documentoId);
      const caps = await this.evaluarCapacidadesOficio(cliente, actor, doc.area_emisora_id);
      if (!caps.puede_emitir_sintetico_lab) {
        throw new ForbiddenError({
          code: 'SIN_FACULTAD_EMISION_OFICIO',
          detail:
            caps.motivo_bloqueo_emision_lab ??
            'No cuenta con autoridad competente confirmada para emitir oficios desde esta unidad.',
        });
      }

      if (doc.estado === 'EMITIDO') {
        if (opts.clave_idempotencia && doc.clave_idempotencia === opts.clave_idempotencia && doc.numero_documento && doc.numero_correlativo && doc.sha256_preliminar) {
          await cliente.query('COMMIT');
          return {
            idempotente: true,
            estado: 'EMITIDO',
            numero_documento: doc.numero_documento,
            numero_correlativo: doc.numero_correlativo,
            sha256_pdf: doc.sha256_preliminar,
            emision_sintetica_lab: true,
          };
        }
        throw new ConflictError({
          code: 'OFICIO_YA_EMITIDO',
          message: 'Este oficio ya fue emitido en laboratorio y es inmutable.',
        });
      }

      if (doc.estado !== 'BORRADOR' && doc.estado !== 'PENDIENTE_REVISION' && doc.estado !== 'PENDIENTE_FIRMA') {
        throw new ConflictError({
          code: 'TRANSICION_ESTADO_INVALIDA',
          message: `No es posible emitir el oficio desde el estado actual (${doc.estado}).`,
        });
      }

      let contenidoBase: MemorandoContenidoBorrador;
      if (doc.estado === 'PENDIENTE_FIRMA') {
        contenidoBase = await this.storage.obtenerContenidoPreparado(documentoId);
      } else {
        const obtenido = await this.storage.obtenerContenido(documentoId, doc.sha256_preliminar);
        if (!obtenido) {
          throw new AppError({
            status: 500,
            code: 'CONTENIDO_DOCUMENTAL_NO_ENCONTRADO',
            message: 'No se encontró el contenido del borrador para emisión de laboratorio.',
          });
        }
        contenidoBase = obtenido;
      }

      if (
        opts.sha256_esperado &&
        doc.sha256_preliminar &&
        opts.sha256_esperado.toLowerCase() !== doc.sha256_preliminar.toLowerCase()
      ) {
        throw new ConflictError({
          code: 'CONTENIDO_MODIFICADO_RECIENTEMENTE',
          message: 'El hash esperado no coincide con el estado vigente del documento.',
        });
      }

      let numeroCorrelativo = doc.numero_correlativo ?? 0;
      let anioFiscal = doc.anio_fiscal ?? this.ahora().getFullYear();
      let siglaEmisor = doc.sigla_emisor ?? doc.area_emisora_codigo;
      let numeroDocumento = doc.numero_documento ?? '';

      if (!numeroDocumento || numeroCorrelativo <= 0) {
        const resSigla = await cliente.query<{ sigla_documental: string }>(
          `SELECT sigla_documental FROM sigd_doc.sigla_documental_area WHERE area_id = $1::uuid`,
          [doc.area_emisora_id],
        );
        siglaEmisor = resSigla.rows[0]?.sigla_documental ?? doc.area_emisora_codigo;
        anioFiscal = this.ahora().getFullYear();
        const resCorr = await cliente.query<{ correlativo: number }>(
          `SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1::uuid, $2::smallint, $3::uuid) AS correlativo`,
          [doc.tipo_documental_id, anioFiscal, doc.area_emisora_id],
        );
        numeroCorrelativo = Number(resCorr.rows[0]?.correlativo ?? 0);
        const configTipo = await obtenerConfiguracionTipoPorCodigoOId(cliente, 'OFI');
        const numBase = formatearNumeroPorConfiguracion(
          configTipo?.formato_numeracion ?? 'OFICIO N.º {CORRELATIVO}-{ANIO}-IESTP-SUIZA/{SIGLA}',
          numeroCorrelativo,
          anioFiscal,
          siglaEmisor,
        );
        numeroDocumento = `${numBase} [LAB]`;
      }

      const { detalle } = await this.obtenerDetalleYHistorial(cliente, documentoId);
      const fechaEmision = this.ahora();
      let sha256Pdf = doc.sha256_preliminar ?? '';

      if (doc.estado !== 'PENDIENTE_FIRMA' || !sha256Pdf) {
        const sha256Contenido = this.storage.calcularSha256(contenidoBase);
        const pdfBytes = await renderizarOficioInstitucionalA4({
          documento_interno_id: documentoId,
          codigo_trazabilidad: detalle?.codigo_trazabilidad ?? generarCodigoTrazabilidadOficio(documentoId),
          modo: 'EMITIDO_LABORATORIO',
          numero_documento: numeroDocumento,
          sigla_emisor: siglaEmisor,
          fecha_documento: detalle?.fecha_documento ?? fechaEmision,
          area_emisora_nombre: doc.area_emisora_nombre,
          area_emisora_codigo: doc.area_emisora_codigo,
          remitente_cargo: contenidoBase.remitente_cargo ?? null,
          remitente_nombre: contenidoBase.remitente_nombre ?? null,
          tipo_destinatario: detalle?.tipo_destinatario ?? (doc.area_destinataria_id ? 'INTERNO' : 'EXTERNO'),
          area_destinataria_nombre: doc.area_destinataria_nombre,
          destinatario_entidad: detalle?.destinatario_entidad ?? null,
          destinatario_cargo: detalle?.destinatario_cargo ?? contenidoBase.destinatario_cargo ?? null,
          destinatario_nombre: detalle?.destinatario_nombre ?? contenidoBase.destinatario_nombre ?? null,
          destinatario_direccion: detalle?.destinatario_direccion ?? null,
          asunto: doc.asunto,
          referencia: doc.referencia,
          referencias_documentales: detalle?.referencias_documentales ?? [],
          anexos: detalle?.anexos ?? [],
          expediente_cut: doc.expediente_cut,
          cuerpo: contenidoBase.cuerpo,
          contenido_estructurado: contenidoBase.contenido_estructurado ?? null,
          sha256_referencia: sha256Contenido,
        });

        sha256Pdf = this.storage.calcularSha256Buffer(pdfBytes);
        const contenidoCongelado: MemorandoContenidoCongelado = {
          ...contenidoBase,
          tipo_documental_id: doc.tipo_documental_id,
          tipo_documental_codigo: 'OFI',
          area_emisora_id: doc.area_emisora_id,
          area_emisora_codigo: doc.area_emisora_codigo,
          area_emisora_nombre: doc.area_emisora_nombre,
          sigla_emisor: siglaEmisor,
          area_destinataria_id: doc.area_destinataria_id ?? doc.area_emisora_id,
          area_destinataria_codigo: doc.area_destinataria_id ? 'INTERNA' : 'EXTERNO',
          area_destinataria_nombre: doc.area_destinataria_nombre ?? (detalle?.destinatario_entidad ?? 'EXTERNO'),
          expediente_id: doc.expediente_id,
          expediente_cut: doc.expediente_cut,
          asunto: doc.asunto,
          referencia: doc.referencia,
          anio_fiscal: anioFiscal,
          numero_correlativo: numeroCorrelativo,
          numero_documento: numeroDocumento,
          preparado_por: actor.idUsuario,
          preparado_por_nombre: actor.nombreCompleto,
          preparado_en: fechaEmision.toISOString(),
          sha256_contenido: sha256Contenido,
          sha256_pdf_preparado: sha256Pdf,
          huella_peticion_idempotencia: opts.clave_idempotencia ?? sha256Pdf,
        };

        await this.storage.guardarPreparadoCongelado({
          documento_interno_id: documentoId,
          contenidoCongelado,
          pdfBytes,
        });
        artefactosEscritos = true;
      } else {
        // Verificar integridad estricta del artefacto ya congelado en PENDIENTE_FIRMA sin sobrescribirlo (protección WORM)
        await this.storage.obtenerPdfPreparado(documentoId, sha256Pdf);
      }

      await cliente.query(
        `UPDATE sigd_doc.documento_interno
            SET estado = 'EMITIDO',
                anio_fiscal = $1::smallint,
                numero_correlativo = $2::integer,
                sigla_emisor = $3,
                numero_documento = $4,
                emitido_por = $5::uuid,
                emitido_en = $6::timestamptz,
                clave_idempotencia = COALESCE($7, clave_idempotencia),
                sha256_preliminar = $8,
                actualizado_en = now()
          WHERE documento_interno_id = $9::uuid`,
        [
          anioFiscal,
          numeroCorrelativo,
          siglaEmisor,
          numeroDocumento,
          actor.idUsuario,
          fechaEmision.toISOString(),
          opts.clave_idempotencia ?? null,
          sha256Pdf,
          documentoId,
        ],
      );

      const resDetUpd = await cliente.query<{ version_documental: number }>(
        `UPDATE sigd_doc.oficio_institucional_detalle
            SET emision_sintetica_lab = TRUE,
                es_solo_laboratorio = TRUE,
                autoridad_confirmada_oficial = FALSE,
                version_documental = version_documental + 1,
                actualizado_en = now()
          WHERE documento_interno_id = $1::uuid
          RETURNING version_documental`,
        [documentoId],
      );
      const version = Number(resDetUpd.rows[0]?.version_documental ?? 1);

      await cliente.query(
        `INSERT INTO sigd_doc.oficio_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
           sha256_pdf, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, 'EMISION_SINTETICA_LAB', $3, 'EMITIDO', $4::uuid, $5::uuid, $6, $7::jsonb, $8)`,
        [
          documentoId,
          version,
          doc.estado,
          actor.idUsuario,
          doc.area_emisora_id,
          sha256Pdf,
          JSON.stringify({
            numero_documento: numeroDocumento,
            numero_correlativo: numeroCorrelativo,
            emision_sintetica_lab: true,
            exclusivo_sigd_lab: true,
          }),
          opts.observacion?.trim() || `Emisión sintética exclusiva sigd_lab (${numeroDocumento}).`,
        ],
      );

      await cliente.query(
        `INSERT INTO sigd_audit.bitacora_auditoria (
           id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion, datos_antes, datos_despues, fecha_hora
         ) VALUES (gen_random_uuid(), gen_random_uuid(), $1::uuid, 'sigd_doc', 'documento_interno', 'UPDATE', $2::jsonb, $3::jsonb, now())`,
        [
          actor.idUsuario,
          JSON.stringify({ documento_interno_id: documentoId, estado_anterior: doc.estado }),
          JSON.stringify({
            documento_interno_id: documentoId,
            estado_nuevo: 'EMITIDO',
            numero_documento: numeroDocumento,
            sha256_pdf: sha256Pdf,
            emision_sintetica_lab: true,
          }),
        ],
      );

      await cliente.query('COMMIT');
      return {
        idempotente: false,
        estado: 'EMITIDO',
        numero_documento: numeroDocumento,
        numero_correlativo: numeroCorrelativo,
        sha256_pdf: sha256Pdf,
        emision_sintetica_lab: true,
      };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (artefactosEscritos && (err as { code?: string })?.code !== 'OFICIO_YA_EMITIDO') {
        await this.storage.eliminarPreparadoCompensatorio(documentoId).catch(() => undefined);
      }
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Prepara metadatos de futura remisión interna o externa SIN realizar despachos reales
   * ni crear expedientes CUT artificiales.
   */
  public async prepararRemision(
    pool: Pool,
    actor: ActorDocuCore,
    documentoId: string,
    dto: {
      estado_remision: 'PREPARADA_INTERNA' | 'PREPARADA_EXTERNA';
      canal_remision_previsto: string;
      observacion_remision?: string | null;
    },
    rawBody?: unknown,
  ): Promise<OficioDetalleDto> {
    this.exigirNoAutoPrivilegio(rawBody);
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const doc = await this.cargarDocumentoOficioParaTransicion(cliente, documentoId);
      const caps = await this.evaluarCapacidadesOficio(cliente, actor, doc.area_emisora_id);
      if (!caps.puede_enviar_revision) {
        throw new ForbiddenError({
          code: 'SIN_COMPETENCIA_REMISION_OFICIO',
          detail: 'No posee competencia en la unidad emisora para preparar la remisión de este oficio.',
        });
      }

      if (doc.estado !== 'PENDIENTE_FIRMA' && doc.estado !== 'EMITIDO') {
        throw new ConflictError({
          code: 'REMISION_REQUIERE_OFICIO_PREPARADO_O_EMITIDO',
          message: `La futura remisión solo puede prepararse cuando el oficio se encuentra en PENDIENTE_FIRMA o EMITIDO (estado actual: ${doc.estado}).`,
        });
      }

      const resUpd = await cliente.query<{ version_documental: number }>(
        `UPDATE sigd_doc.oficio_institucional_detalle
            SET estado_remision = $1,
                canal_remision_previsto = $2,
                observacion_remision = $3,
                remision_preparada_por = $4::uuid,
                remision_preparada_en = now(),
                actualizado_en = now()
          WHERE documento_interno_id = $5::uuid
          RETURNING version_documental`,
        [
          dto.estado_remision,
          dto.canal_remision_previsto,
          dto.observacion_remision?.trim() || null,
          actor.idUsuario,
          documentoId,
        ],
      );
      const version = Number(resUpd.rows[0]?.version_documental ?? 1);

      await cliente.query(
        `INSERT INTO sigd_doc.oficio_institucional_historial (
           documento_interno_id, version_documental, tipo_evento,
           estado_anterior, estado_posterior, actor_usuario_id, area_actor_id,
           sha256_pdf, snapshot_datos, detalle
         ) VALUES ($1::uuid, $2, 'REMISION_PREPARADA', $3, $3, $4::uuid, $5::uuid, $6, $7::jsonb, $8)`,
        [
          documentoId,
          version,
          doc.estado,
          actor.idUsuario,
          doc.area_emisora_id,
          doc.sha256_preliminar,
          JSON.stringify({
            estado_remision: dto.estado_remision,
            canal_remision_previsto: dto.canal_remision_previsto,
            despacho_real_ejecutado: false,
          }),
          `Remisión preparada para ${dto.canal_remision_previsto} (solo registro preparatorio, sin envío externo real).`,
        ],
      );

      await cliente.query('COMMIT');
      const { detalle } = await this.obtenerDetalleYHistorial(pool, documentoId);
      if (!detalle) {
        throw new NotFoundError({ detail: 'Detalle de oficio no encontrado.' });
      }
      return detalle;
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }
}
