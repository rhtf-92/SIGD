import type { PoolClient, Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { UnauthorizedError, NotFoundError, DomainError, ForbiddenError, ConflictError } from '../../shared/domain/errors/index.js';
import { AppError } from '../../shared/domain/errors/app-error.js';

function esEntornoLaboratorioActivo(): boolean {
  const fuentes = `${process.env.DATABASE_URL ?? ''} ${process.env.PGDATABASE ?? ''} ${process.env.LAB_DATABASE ?? ''}`;
  return /\bsigd_lab\b/i.test(fuentes);
}
import type { DerivarExpedienteDTO } from './dto/derivarExpediente.dto.js';
import type { ArchivarExpedienteDTO } from './dto/archivarExpediente.dto.js';
import type { AtenderExpedienteDTO } from './dto/atenderExpediente.dto.js';
import { documentoStorageService } from '../../core/storage/documento-storage.service.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { ExpedienteAsignacionService } from './expedienteAsignacion.service.js';
import { ExpedienteObservacionService } from './expedienteObservacion.service.js';
import { verificarFacultadFirma } from '../../core/auth/auth.guard.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import {
  prevalidacionArchivo,
  type PrevalidacionArchivoDto,
} from './prevalidacionArchivo.service.js';
import {
  generarCodigoAcuseInterno,
  registrarAcuseRecepcionEnTransaccion,
  type AcuseRecepcionDto,
  type IdentidadInstitucionalSnapshot,
} from './derivacionInteligente.service.js';

export async function rollbackSavepointSeguro(cliente: PoolClient, savepoint: string): Promise<void> {
  if (!/^[a-zA-Z0-9_]+$/.test(savepoint)) return;
  try {
    const resultado = cliente.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    if (resultado && typeof (resultado as Promise<unknown>).then === 'function') {
      await resultado;
    }
  } catch (errRb) {
    if ((errRb as { code?: string } | null)?.code !== '3B001') {
      throw errRb;
    }
  }
}

export function resolverOperadorBigInt(id: string | number | undefined | null): string {
  if (!id) return '1';
  if (typeof id === 'number') return Math.max(1, Math.floor(id)).toString();
  const limpio = String(id).trim();
  if (/^\d+$/.test(limpio)) return limpio;
  try {
    const hex = limpio.replace(/[^0-9a-fA-F]/g, '').slice(0, 15);
    if (hex.length > 0) {
      const num = BigInt('0x' + hex) & 0x7fffffffffffffffn;
      return num === 0n ? '1' : num.toString();
    }
  } catch {
    // fallback
  }
  return '1';
}

export interface EstadoEtapaTecnicaExpediente {
  requiereEvaluacionTecnica: boolean;
  tieneAsignacion: boolean;
  tieneDictamenTecnico: boolean;
  completada: boolean;
  areaResponsableId: string | null;
  areaResolutivaId: string | null;
  areaActualId: string | null;
}

/**
 * Evalúa si un expediente con procedimiento TUPA de etapa técnica intermedia
 * (unidad responsable != unidad resolutiva, ej. SDA != DIR) cuenta con
 * asignación formal y dictamen técnico completado en workflow_instancia.
 */
export async function verificarEvidenciaEtapaTecnica(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<{ tieneAsignacion: boolean; tieneDictamenTecnico: boolean; completada: boolean }> {
  const res = await db.query<{
    tiene_asignacion: boolean;
    historial_pasos: any;
  }>(
    `SELECT
       EXISTS (
         SELECT 1
           FROM sigd_rut.expediente_asignacion ea
          WHERE ea.expediente_id = $1::uuid
       ) AS tiene_asignacion,
       (
         SELECT wi.historial_pasos
           FROM sigd_rut.workflow_instancia wi
          WHERE wi.expediente_id = $1::uuid
          LIMIT 1
       ) AS historial_pasos`,
    [expedienteId],
  );
  const row = res.rows[0];
  const tieneAsignacion = Boolean(row?.tiene_asignacion);
  const historial = row?.historial_pasos ?? [];
  const tieneDictamenTecnico =
    Array.isArray(historial) &&
    historial.some((h: any) => h?.evento === 'ATENCION_TECNICA' || h?.evento === 'ATENCION');

  return {
    tieneAsignacion,
    tieneDictamenTecnico,
    completada: tieneAsignacion && tieneDictamenTecnico,
  };
}

export async function consultarEstadoEtapaTecnicaTupa(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<EstadoEtapaTecnicaExpediente> {
  const resWf = await db.query<{
    unidad_responsable_id: string | null;
    unidad_resolutiva_id: string | null;
    area_actual_id: string | null;
  }>(
    `SELECT
       COALESCE(tp.unidad_responsable_id, v.unidad_responsable_id)::text AS unidad_responsable_id,
       COALESCE(tp.unidad_resolutiva_id, v.unidad_resolutiva_id, (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR'))::text AS unidad_resolutiva_id,
       COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_actual_id
     FROM sigd_tra.expediente e
     LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
     LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
     LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
     WHERE e.expediente_id = $1::uuid
     ORDER BY v.vinculado_en DESC NULLS LAST
     LIMIT 1`,
    [expedienteId],
  );
  if (resWf.rows.length === 0) {
    return {
      requiereEvaluacionTecnica: false,
      tieneAsignacion: false,
      tieneDictamenTecnico: false,
      completada: true,
      areaResponsableId: null,
      areaResolutivaId: null,
      areaActualId: null,
    };
  }
  const w = resWf.rows[0];
  const requiereEvaluacionTecnica = Boolean(
    w.unidad_responsable_id &&
    w.unidad_resolutiva_id &&
    w.unidad_responsable_id !== w.unidad_resolutiva_id,
  );
  if (!requiereEvaluacionTecnica) {
    return {
      requiereEvaluacionTecnica: false,
      tieneAsignacion: false,
      tieneDictamenTecnico: false,
      completada: true,
      areaResponsableId: w.unidad_responsable_id,
      areaResolutivaId: w.unidad_resolutiva_id,
      areaActualId: w.area_actual_id,
    };
  }
  const evidencia = await verificarEvidenciaEtapaTecnica(db, expedienteId);
  return {
    requiereEvaluacionTecnica: true,
    tieneAsignacion: evidencia.tieneAsignacion,
    tieneDictamenTecnico: evidencia.tieneDictamenTecnico,
    completada: evidencia.completada,
    areaResponsableId: w.unidad_responsable_id,
    areaResolutivaId: w.unidad_resolutiva_id,
    areaActualId: w.area_actual_id,
  };
}

/**
 * Servicio exclusivo de la tarea T-BE-RD-06 (Derivaciones y Pases Internos).
 * Adaptado al baseline canónico BASELINE_2026_V1 y FSM formal de RutaDoc.
 * Utiliza únicamente SELECT e INSERT sobre las particiones de movimiento (WORM).
 */
export interface MovimientoDerivacionResultado {
  movimientoId: string;
  fechaHora: string;
  areaDestinoId: string;
}

const UUID_RE_IDEM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function consultarReintentoIdempotenteDerivacion(
  cliente: PoolClient,
  expedienteId: string,
  usuarioActorId: string,
  datos: {
    clave_idempotencia?: string;
    destinos: Array<{ area_destino_id: string; es_copia?: boolean }>;
    proveido: string;
    generar_proveido_automatico?: boolean;
    documento_interno_id?: string | null;
    version_documental_esperada?: number | null;
    sha256_documento_esperado?: string | null;
    es_correccion?: boolean;
    motivo?: string;
    justificacion_desviacion?: string | null;
  },
): Promise<{
  id_movimiento: string;
  area_origen_id: string | null;
  area_destino_id: string | null;
  estado_anterior: string | null;
  datos: Record<string, unknown> | null;
} | null> {
  if (!datos.clave_idempotencia) return null;
  const operadorId = resolverOperadorBigInt(usuarioActorId);
  const resIdem = await cliente.query<{
    id_movimiento: string;
    expediente_id: string;
    evento?: string;
    estado_anterior?: string;
    usuario_operador_id: string;
    datos: any;
  }>(
    `SELECT id_movimiento::text, expediente_id::text, evento, estado_anterior, usuario_operador_id::text, datos
       FROM sigd_rut.movimiento_tramite
      WHERE clave_idempotencia = $1
      LIMIT 1`,
    [datos.clave_idempotencia],
  );
  if (!resIdem.rowCount || resIdem.rowCount === 0) return null;

  const fila = resIdem.rows[0];
  if (fila.evento && fila.evento !== 'DERIVACION') {
    throw new ConflictError({
      code: 'IDEMPOTENCY_CONFLICT',
      message: 'Conflicto de idempotencia: la clave pertenece a otro tipo de actuación.',
    });
  }
  if (fila.expediente_id !== expedienteId || fila.usuario_operador_id !== operadorId) {
    throw new ConflictError({
      code: 'IDEMPOTENCY_CONFLICT',
      message: 'Conflicto de idempotencia: la clave pertenece a otro expediente o a un operador diferente.',
    });
  }

  // Mitigar colisiones BigInt de 60 bits / fallback '1' verificando UUID exacto en outbox cuando exista evidencia
  if (UUID_RE_IDEM.test(usuarioActorId)) {
    let resOutbox: { rows?: Array<{ usuario_actor_id: string | null }> } | undefined;
    try {
      resOutbox = await cliente.query<{ usuario_actor_id: string | null }>(
        `SELECT payload->'contexto'->>'usuario_actor_id' AS usuario_actor_id
           FROM sigd_audit.evento_outbox
          WHERE payload->'identidad'->>'movimiento_id' = $1
            AND tipo_evento = 'ExpedienteDerivado'
          LIMIT 1`,
        [fila.id_movimiento],
      );
    } catch (err) {
      if (err instanceof ConflictError || err instanceof AppError) throw err;
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
        message: 'No fue posible verificar la autoría previa de la clave de idempotencia.',
        detail: 'Error de infraestructura al consultar la bitácora outbox para validar la idempotencia de derivación.',
      });
    }
    if (!resOutbox || !Array.isArray(resOutbox.rows)) {
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
        message: 'No fue posible verificar la autoría previa de la clave de idempotencia.',
        detail: 'La consulta de verificación de outbox devolvió una respuesta inválida.',
      });
    }
    const actorUuidPrevio = resOutbox.rows[0]?.usuario_actor_id;
    if (actorUuidPrevio && actorUuidPrevio !== usuarioActorId) {
      throw new ConflictError({
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Conflicto de idempotencia: la clave pertenece a un operador diferente.',
      });
    }
  }

  const datosExistentes = fila.datos;
  const primerDestino = datos.destinos[0]?.area_destino_id;
  const esCopiaSolicitada0 = Boolean(datos.destinos[0]?.es_copia);
  const esCopiaExistente0 = typeof datosExistentes?.es_copia === 'boolean' ? datosExistentes.es_copia : false;

  const docExistenteId =
    typeof datosExistentes?.documento_interno_id === 'string'
      ? datosExistentes.documento_interno_id
      : null;
  const docSolicitadoId = datos.documento_interno_id ?? null;
  const esReintentoAutoProveido = Boolean(
    datos.generar_proveido_automatico === true &&
      !docSolicitadoId &&
      datosExistentes?.generado_proveido_automatico === true &&
      docExistenteId,
  );
  const mismoDocSustento = esReintentoAutoProveido || docExistenteId === docSolicitadoId;
  const verExistente =
    typeof datosExistentes?.version_documental_sustento === 'number'
      ? datosExistentes.version_documental_sustento
      : null;
  const verSolicitada = datos.version_documental_esperada ?? null;
  const mismaVersion =
    verSolicitada === null || (verExistente !== null && verExistente === verSolicitada);

  const shaExistente =
    typeof datosExistentes?.sha256_documento_sustento === 'string'
      ? datosExistentes.sha256_documento_sustento.trim().toLowerCase()
      : null;
  const shaSolicitado =
    typeof datos.sha256_documento_esperado === 'string' && datos.sha256_documento_esperado.trim()
      ? datos.sha256_documento_esperado.trim().toLowerCase()
      : null;
  const mismoSha =
    shaSolicitado === null || (shaExistente !== null && shaExistente === shaSolicitado);

  const esCorreccionExistente = Boolean(datosExistentes?.es_correccion);
  const esCorreccionSolicitada = Boolean(
    datos.es_correccion || datos.motivo === 'CORRECCION_DERIVACION',
  );
  const justExistente =
    typeof datosExistentes?.justificacion_desviacion === 'string' &&
    datosExistentes.justificacion_desviacion.trim()
      ? datosExistentes.justificacion_desviacion.trim()
      : null;
  const justSolicitada =
    typeof datos.justificacion_desviacion === 'string' && datos.justificacion_desviacion.trim()
      ? datos.justificacion_desviacion.trim()
      : null;

  let mismosDestinosCopia = true;
  if (datos.destinos.length > 1 || (await existeDerivacionConCopias(cliente, expedienteId, datos.clave_idempotencia))) {
    let resCopias: { rowCount?: number | null; rows?: Array<{ clave_idempotencia: string; datos: any }> } | undefined;
    try {
      resCopias = await cliente.query<{ clave_idempotencia: string; datos: any }>(
        `SELECT clave_idempotencia, datos
           FROM sigd_rut.movimiento_tramite
          WHERE expediente_id = $1::uuid
            AND clave_idempotencia LIKE $2
          ORDER BY clave_idempotencia ASC`,
        [expedienteId, `${datos.clave_idempotencia}:copia:%`],
      );
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
        message: 'No fue posible verificar las copias asociadas a la derivación idempotente.',
        detail: 'Error de infraestructura al consultar los destinos en copia de la derivación previa.',
      });
    }
    if (!resCopias || !Array.isArray(resCopias.rows)) {
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
        message: 'No fue posible verificar las copias asociadas a la derivación idempotente.',
        detail: 'La consulta de destinos en copia devolvió una respuesta inválida.',
      });
    }
    const copias = resCopias.rows;
    if (copias.length !== datos.destinos.length - 1) {
      mismosDestinosCopia = false;
    } else {
      for (let idx = 1; idx < datos.destinos.length; idx++) {
        const expectedKey = `${datos.clave_idempotencia}:copia:${idx}`;
        const rowCopia = copias.find((c) => c.clave_idempotencia === expectedKey);
        if (
          !rowCopia ||
          rowCopia.datos?.areaId !== datos.destinos[idx].area_destino_id ||
          Boolean(rowCopia.datos?.es_copia) !== Boolean(datos.destinos[idx].es_copia)
        ) {
          mismosDestinosCopia = false;
          break;
        }
      }
    }
  }

  if (
    datosExistentes?.areaId === primerDestino &&
    esCopiaExistente0 === esCopiaSolicitada0 &&
    mismosDestinosCopia &&
    datosExistentes?.proveido === datos.proveido &&
    mismoDocSustento &&
    mismaVersion &&
    mismoSha &&
    esCorreccionExistente === esCorreccionSolicitada &&
    justExistente === justSolicitada
  ) {
    return {
      id_movimiento: fila.id_movimiento,
      area_origen_id: typeof datosExistentes?.areaOrigenId === 'string' ? datosExistentes.areaOrigenId : null,
      area_destino_id: typeof datosExistentes?.areaId === 'string' ? datosExistentes.areaId : null,
      estado_anterior: typeof fila.estado_anterior === 'string' ? fila.estado_anterior : null,
      datos: datosExistentes && typeof datosExistentes === 'object' ? datosExistentes : null,
    };
  }

  throw new ConflictError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: 'Conflicto de idempotencia: La clave ya fue utilizada con una carga de datos o documento diferente.',
  });
}

async function existeDerivacionConCopias(
  cliente: PoolClient,
  expedienteId: string,
  claveBase: string,
): Promise<boolean> {
  let res: { rows?: Array<{ existe?: boolean }> } | undefined;
  try {
    res = await cliente.query<{ existe: boolean }>(
      `SELECT EXISTS(
         SELECT 1
           FROM sigd_rut.movimiento_tramite
          WHERE expediente_id = $1::uuid
            AND clave_idempotencia LIKE $2
       ) AS existe`,
      [expedienteId, `${claveBase}:copia:%`],
    );
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError({
      status: 503,
      code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
      message: 'No fue posible comprobar si la derivación original registró copias.',
      detail: 'Error de infraestructura al consultar copias vinculadas a la clave de idempotencia.',
    });
  }
  if (!res || !Array.isArray(res.rows)) {
    throw new AppError({
      status: 503,
      code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
      message: 'No fue posible comprobar si la derivación original registró copias.',
      detail: 'La verificación de copias vinculadas devolvió una respuesta inválida.',
    });
  }
  return Boolean(res.rows[0]?.existe);
}

export async function derivarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: DerivarExpedienteDTO & {
    documento_sustento_meta?: {
      documento_interno_id: string;
      tipo_documental_codigo: string;
      numero_documento: string | null;
      sha256_documento: string | null;
      version_documental?: number;
    } | null;
    remitente_snapshot?: IdentidadInstitucionalSnapshot | null;
    area_origen_meta?: {
      id: string | null;
      codigo: string | null;
      nombre: string | null;
    } | null;
    area_destino_meta?: {
      id: string;
      codigo: string | null;
      nombre: string | null;
      destinatarioNombre?: string | null;
      destinatarioCargo?: string | null;
    } | null;
    proveido_meta?: {
      codigo_verificacion?: string | null;
      asunto?: string | null;
      entrega_id?: string | null;
      fecha_emision?: string | null;
      correlativo?: number | null;
      anio_fiscal?: number | null;
      sigla_emisor?: string | null;
    } | null;
  },
): Promise<{ movimientos: MovimientoDerivacionResultado[]; idempotente?: boolean; movimientoIdExistente?: string }> {
  // 1. Validación de contexto y tenencia de usuario
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para registrar el movimiento.' });
  }

  // 1.1 Idempotencia: Verificar si la clave ya fue registrada (incluyendo documento de sustento, versión, SHA y destinos)
  const reintento = await consultarReintentoIdempotenteDerivacion(cliente, expedienteId, usuarioActorId, {
    clave_idempotencia: datos.clave_idempotencia,
    destinos: datos.destinos,
    proveido: datos.proveido,
    generar_proveido_automatico: datos.generar_proveido_automatico,
    documento_interno_id: datos.documento_sustento_meta?.documento_interno_id ?? datos.documento_interno_id ?? null,
    version_documental_esperada:
      datos.version_documental_esperada ?? datos.documento_sustento_meta?.version_documental ?? null,
    sha256_documento_esperado:
      datos.sha256_documento_esperado ?? datos.documento_sustento_meta?.sha256_documento ?? null,
    es_correccion: datos.es_correccion,
    motivo: datos.motivo,
    justificacion_desviacion: datos.justificacion_desviacion ?? null,
  });
  if (reintento) {
    return {
      movimientos: [],
      idempotente: true,
      movimientoIdExistente: reintento.id_movimiento,
    };
  }

  // 2. Obtener estado y área actual del expediente desde la proyección de baseline
  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
  }>(`
    SELECT
      CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
  `, [expedienteId]);

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaOrigenId,
    codigo_expediente: codigoExpediente,
    solicitante_id: solicitanteId,
  } = resEstadoActual.rows[0];

  const estadosPermitidosDerivacion = ['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION'];
  if (!estadosPermitidosDerivacion.includes(estadoActual)) {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${estadoActual} no puede ser derivado.${
        estadoActual === 'SUBSANADO' ? ' Debe iniciar formalmente la revisión institucional antes de derivarlo.' : ''
      }`,
    });
  }

  const operadorId = resolverOperadorBigInt(usuarioActorId);

  // 3. FSM de RutaDoc: garantizar transición válida hacia DERIVADO
  let estadoPrevioDerivacion = estadoActual;
  if (estadoActual === 'REGISTRADO') {
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Recepción inicial en Mesa de Partes' })]);

    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Calificación previa a derivación' })]);

    estadoPrevioDerivacion = 'EN_CALIFICACION';
  } else if (estadoActual === 'RECEPCIONADO') {
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Calificación previa a derivación' })]);

    estadoPrevioDerivacion = 'EN_CALIFICACION';
  } else if (estadoActual === 'DERIVADO') {
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Recepción previa a re-derivación' })]);

    estadoPrevioDerivacion = 'EN_REVISION';
  }

  // 4. Procesar cada destino e insertar movimiento append-only
  const movimientos: MovimientoDerivacionResultado[] = [];
  for (let idx = 0; idx < datos.destinos.length; idx++) {
    const destino = datos.destinos[idx];
    const esCorreccion = Boolean(datos.es_correccion || datos.motivo === 'CORRECCION_DERIVACION');
    // La FK sigd_rut.fk_movimiento_transicion exige el evento canónico 'DERIVACION';
    // el carácter correctivo queda auditado en datos.es_correccion, workflow y outbox.
    const eventoMov = 'DERIVACION';
    const claveMov = datos.clave_idempotencia
      ? idx === 0
        ? datos.clave_idempotencia
        : `${datos.clave_idempotencia}:copia:${idx}`
      : randomUUID();

    const datosMovimiento = {
      areaId: destino.area_destino_id,
      areaOrigenId: areaOrigenId || null,
      proveido: datos.proveido,
      motivo: datos.proveido,
      es_copia: destino.es_copia,
      es_correccion: esCorreccion,
      justificacion_desviacion: datos.justificacion_desviacion ?? null,
      ...(datos.generar_proveido_automatico ? { generado_proveido_automatico: true } : {}),
      ...(datos.remitente_snapshot
        ? {
            remitente_usuario_id: datos.remitente_snapshot.usuarioId,
            remitente_nombre: datos.remitente_snapshot.nombreCompleto,
            remitente_rol: datos.remitente_snapshot.rolNombre,
            remitente_cargo: datos.remitente_snapshot.cargoNombre,
            usuarioNombre: datos.remitente_snapshot.nombreCompleto,
            remitente: `${datos.remitente_snapshot.nombreCompleto} (${datos.remitente_snapshot.cargoNombre})`,
          }
        : {}),
      ...(datos.area_origen_meta?.codigo || datos.area_origen_meta?.nombre
        ? {
            area_origen_codigo: datos.area_origen_meta.codigo ?? null,
            area_origen_nombre: datos.area_origen_meta.nombre ?? null,
          }
        : {}),
      ...(idx === 0 && datos.area_destino_meta
        ? {
            area_destino_codigo: datos.area_destino_meta.codigo ?? null,
            area_destino_nombre: datos.area_destino_meta.nombre ?? null,
            destinatario:
              datos.area_destino_meta.destinatarioNombre ??
              datos.area_destino_meta.nombre ??
              null,
          }
        : {}),
      ...(datos.proveido_meta
        ? {
            codigo_verificacion_proveido: datos.proveido_meta.codigo_verificacion ?? null,
            asunto_proveido: datos.proveido_meta.asunto ?? null,
            entrega_documento_id: datos.proveido_meta.entrega_id ?? null,
            fecha_emision_proveido: datos.proveido_meta.fecha_emision ?? null,
            correlativo_proveido: datos.proveido_meta.correlativo ?? null,
            anio_fiscal_proveido: datos.proveido_meta.anio_fiscal ?? null,
            sigla_emisor_proveido: datos.proveido_meta.sigla_emisor ?? null,
          }
        : {}),
      ...(datos.documento_sustento_meta
        ? {
            documento_interno_id: datos.documento_sustento_meta.documento_interno_id,
            tipo_documental_codigo: datos.documento_sustento_meta.tipo_documental_codigo,
            numero_documento_sustento: datos.documento_sustento_meta.numero_documento,
            version_documental_sustento: datos.documento_sustento_meta.version_documental ?? 1,
            sha256_documento_sustento: datos.documento_sustento_meta.sha256_documento ?? null,
          }
        : {}),
    };

    const resMovimiento = await cliente.query<{ movimiento_id: string; fecha_hora: string }>(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id,
        estado_anterior,
        evento,
        estado_nuevo,
        usuario_operador_id,
        clave_idempotencia,
        datos
      ) VALUES (
        $1::uuid,
        $2,
        $3,
        'DERIVADO',
        $4::bigint,
        $5,
        $6::jsonb
      ) RETURNING id_movimiento AS movimiento_id, fecha_hora::text AS fecha_hora
    `, [
      expedienteId,
      estadoPrevioDerivacion,
      eventoMov,
      operadorId,
      claveMov,
      JSON.stringify(datosMovimiento),
    ]);

    const movimientoId = resMovimiento.rows[0].movimiento_id;
    const fechaHora = resMovimiento.rows[0].fecha_hora;
    movimientos.push({
      movimientoId,
      fechaHora,
      areaDestinoId: destino.area_destino_id,
    });

    // 5. GENERAR EVENTO OUTBOX EN LA MISMA TRANSACCIÓN
    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteDerivado',
      payload: {
        identidad: { 
          expediente_id: expedienteId, 
          movimiento_id: movimientoId 
        },
        contexto: { 
          usuario_actor_id: usuarioActorId, 
          area_origen_id: areaOrigenId, 
          area_destino_id: destino.area_destino_id 
        },
        datos_especificos: {
          motivo: datos.proveido,
          es_copia: destino.es_copia,
          ...(datos.documento_sustento_meta
            ? { documento_interno_id: datos.documento_sustento_meta.documento_interno_id }
            : {}),
        }
      }
    });
  }
  return { movimientos };
}

export interface OpcionesRecepcionExpediente {
  receptorSnapshot?: IdentidadInstitucionalSnapshot | null;
  observacionRecepcion?: string | null;
  claveIdempotencia?: string | null;
  correlationId?: string;
  registrarAcuse?: boolean;
}

export interface ResultadoRecepcionExpediente {
  idempotente: boolean;
  movimientoId: string | null;
  fechaHora: string | null;
  estadoAnterior: string;
  estadoNuevo: string;
  acuseRecepcion: AcuseRecepcionDto | null;
}

/**
 * Servicio de Recepción Formal en Área de Destino (RutaDoc FSM y LPAG).
 * Mapea la acción desde 'DERIVADO' hacia 'EN_REVISION' y genera acuse interno trazable.
 */
export async function recepcionarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  opciones?: OpcionesRecepcionExpediente,
): Promise<ResultadoRecepcionExpediente> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para registrar la recepción.' });
  }

  const enriquecerAcuse = Boolean(opciones?.registrarAcuse || opciones?.receptorSnapshot);

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente?: string | null;
  }>(
    `SELECT
      COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid`,
    [expedienteId]
  );

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const estadoActual = resEstadoActual.rows[0].estado_actual_id;
  const areaActualId = resEstadoActual.rows[0].area_contexto_id;
  const codigoExpediente = resEstadoActual.rows[0].codigo_expediente ?? '';

  if (estadoActual === 'EN_REVISION') {
    if (!enriquecerAcuse) {
      return {
        idempotente: true,
        movimientoId: null,
        fechaHora: null,
        estadoAnterior: 'DERIVADO',
        estadoNuevo: 'EN_REVISION',
        acuseRecepcion: null,
      };
    }

    const resPrev = await cliente.query<{
      id_movimiento: string;
      fecha_hora: Date | string;
      datos: Record<string, unknown> | null;
    }>(
      `SELECT id_movimiento::text, fecha_hora, datos
         FROM sigd_rut.movimiento_tramite
        WHERE expediente_id = $1::uuid
          AND evento = 'RECEPCION'
          AND estado_nuevo = 'EN_REVISION'
        ORDER BY secuencia DESC, fecha_hora DESC
        LIMIT 1`,
      [expedienteId],
    );
    const prev = resPrev.rows[0];
    const prevFecha = prev
      ? prev.fecha_hora instanceof Date
        ? prev.fecha_hora.toISOString()
        : String(prev.fecha_hora)
      : null;
    const pd = prev?.datos ?? {};
    const acusePrevio: AcuseRecepcionDto | null =
      prev && typeof pd.acuse_recepcion === 'object' && pd.acuse_recepcion !== null
        ? (pd.acuse_recepcion as AcuseRecepcionDto)
        : prev
          ? {
              codigo_acuse:
                (typeof pd.acuse_codigo === 'string' && pd.acuse_codigo) ||
                generarCodigoAcuseInterno(new Date(prevFecha!).getUTCFullYear() || 2026, prev.id_movimiento),
              expediente_id: expedienteId,
              expediente_cut: codigoExpediente,
              movimiento_recepcion_id: prev.id_movimiento,
              movimiento_derivacion_id:
                typeof pd.movimiento_derivacion_id === 'string' ? pd.movimiento_derivacion_id : null,
              fecha_hora_recepcion: prevFecha!,
              estado_anterior: 'DERIVADO',
              estado_nuevo: 'EN_REVISION',
              area_origen_id: typeof pd.area_origen_id === 'string' ? pd.area_origen_id : null,
              area_origen_codigo: typeof pd.area_origen_codigo === 'string' ? pd.area_origen_codigo : null,
              area_origen_nombre: typeof pd.area_origen_nombre === 'string' ? pd.area_origen_nombre : null,
              remitente_nombre: typeof pd.remitente_nombre === 'string' ? pd.remitente_nombre : null,
              remitente_rol: typeof pd.remitente_rol === 'string' ? pd.remitente_rol : null,
              remitente_cargo: typeof pd.remitente_cargo === 'string' ? pd.remitente_cargo : null,
              fecha_hora_derivacion: typeof pd.fecha_hora_derivacion === 'string' ? pd.fecha_hora_derivacion : null,
              area_receptora_id:
                (typeof pd.area_recepcion_id === 'string' && pd.area_recepcion_id) || areaActualId || '',
              area_receptora_codigo:
                (typeof pd.area_recepcion_codigo === 'string' && pd.area_recepcion_codigo) || '',
              area_receptora_nombre:
                (typeof pd.area_recepcion_nombre === 'string' && pd.area_recepcion_nombre) || '',
              receptor_usuario_id: typeof pd.receptor_usuario_id === 'string' ? pd.receptor_usuario_id : usuarioActorId,
              receptor_nombre:
                (typeof pd.receptor_nombre === 'string' && pd.receptor_nombre) ||
                (typeof pd.usuarioNombre === 'string' && pd.usuarioNombre) ||
                usuarioActorId,
              receptor_rol: typeof pd.receptor_rol === 'string' ? pd.receptor_rol : 'PERSONAL',
              receptor_cargo: typeof pd.receptor_cargo === 'string' ? pd.receptor_cargo : 'Personal de recepción',
              proveido_documento_id:
                typeof pd.proveido_documento_id === 'string' ? pd.proveido_documento_id : null,
              proveido_numero: typeof pd.proveido_numero === 'string' ? pd.proveido_numero : null,
              proveido_asunto: typeof pd.proveido_asunto === 'string' ? pd.proveido_asunto : null,
              proveido_sha256: typeof pd.proveido_sha256 === 'string' ? pd.proveido_sha256 : null,
              observacion_recepcion:
                typeof pd.observacion_recepcion === 'string' ? pd.observacion_recepcion : null,
            }
          : null;

    return {
      idempotente: true,
      movimientoId: prev?.id_movimiento ?? null,
      fechaHora: prevFecha,
      estadoAnterior: 'DERIVADO',
      estadoNuevo: 'EN_REVISION',
      acuseRecepcion: acusePrevio,
    };
  }

  if (estadoActual !== 'DERIVADO') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${estadoActual} no puede ser recepcionado. Solo expedientes en estado DERIVADO pueden recepcionarse.`,
    });
  }

  const operadorId = resolverOperadorBigInt(usuarioActorId);
  const correlationId = opciones?.correlationId ?? contexto?.correlation_id ?? randomUUID();

  let derivacionOrigen: {
    movimientoId: string | null;
    fechaHoraIso: string | null;
    areaOrigenId: string | null;
    areaOrigenCodigo: string | null;
    areaOrigenNombre: string | null;
    remitenteNombre: string | null;
    remitenteRol: string | null;
    remitenteCargo: string | null;
    proveidoDocumentoId: string | null;
    proveidoNumero: string | null;
    proveidoAsunto: string | null;
    proveidoSha256: string | null;
    areaReceptoraCodigo: string;
    areaReceptoraNombre: string;
  } = {
    movimientoId: null,
    fechaHoraIso: null,
    areaOrigenId: null,
    areaOrigenCodigo: null,
    areaOrigenNombre: null,
    remitenteNombre: null,
    remitenteRol: null,
    remitenteCargo: null,
    proveidoDocumentoId: null,
    proveidoNumero: null,
    proveidoAsunto: null,
    proveidoSha256: null,
    areaReceptoraCodigo: opciones?.receptorSnapshot?.areaCodigo ?? '',
    areaReceptoraNombre: opciones?.receptorSnapshot?.areaNombre ?? '',
  };

  if (enriquecerAcuse) {
    await cliente.query('SAVEPOINT sp_meta_recepcion');
    try {
      const resMeta = await cliente.query<{
        deriv_id: string | null;
        deriv_fecha: Date | string | null;
        deriv_datos: Record<string, unknown> | null;
        ao_id: string | null;
        ao_codigo: string | null;
        ao_nombre: string | null;
        ad_codigo: string | null;
        ad_nombre: string | null;
        doc_id: string | null;
        doc_num: string | null;
        doc_asunto: string | null;
        doc_sha256: string | null;
      }>(
        `SELECT mt.id_movimiento::text AS deriv_id,
                mt.fecha_hora AS deriv_fecha,
                mt.datos AS deriv_datos,
                ao.area_id::text AS ao_id,
                ao.codigo AS ao_codigo,
                ao.nombre AS ao_nombre,
                ad.codigo AS ad_codigo,
                ad.nombre AS ad_nombre,
                di.documento_interno_id::text AS doc_id,
                di.numero_documento AS doc_num,
                di.asunto AS doc_asunto,
                di.sha256_preliminar AS doc_sha256
           FROM sigd_org.area ad
      LEFT JOIN LATERAL (
        SELECT m.*
          FROM sigd_rut.movimiento_tramite m
         WHERE m.expediente_id = $1::uuid
           AND m.evento = 'DERIVACION'
         ORDER BY m.secuencia DESC, m.fecha_hora DESC
         LIMIT 1
      ) mt ON TRUE
      LEFT JOIN sigd_org.area ao ON ao.area_id::text = COALESCE(mt.datos->>'areaOrigenId', mt.datos->>'area_origen_id')
      LEFT JOIN sigd_doc.documento_interno di
             ON di.documento_interno_id::text = COALESCE(mt.datos->>'documento_interno_id', '')
          WHERE ad.area_id = $2::uuid
          LIMIT 1`,
        [expedienteId, areaActualId],
      );
      const rm = resMeta.rows[0];
      if (rm) {
        const dd = rm.deriv_datos ?? {};
        derivacionOrigen = {
          movimientoId: rm.deriv_id,
          fechaHoraIso: rm.deriv_fecha
            ? rm.deriv_fecha instanceof Date
              ? rm.deriv_fecha.toISOString()
              : String(rm.deriv_fecha)
            : null,
          areaOrigenId: (typeof dd.areaOrigenId === 'string' && dd.areaOrigenId) || rm.ao_id,
          areaOrigenCodigo: (typeof dd.area_origen_codigo === 'string' && dd.area_origen_codigo) || rm.ao_codigo,
          areaOrigenNombre: (typeof dd.area_origen_nombre === 'string' && dd.area_origen_nombre) || rm.ao_nombre,
          remitenteNombre: typeof dd.remitente_nombre === 'string' ? dd.remitente_nombre : null,
          remitenteRol: typeof dd.remitente_rol === 'string' ? dd.remitente_rol : null,
          remitenteCargo: typeof dd.remitente_cargo === 'string' ? dd.remitente_cargo : null,
          proveidoDocumentoId: rm.doc_id,
          proveidoNumero: rm.doc_num,
          proveidoAsunto: rm.doc_asunto,
          proveidoSha256: rm.doc_sha256,
          areaReceptoraCodigo: rm.ad_codigo ?? derivacionOrigen.areaReceptoraCodigo,
          areaReceptoraNombre: rm.ad_nombre ?? derivacionOrigen.areaReceptoraNombre,
        };
      }
      await cliente.query('RELEASE SAVEPOINT sp_meta_recepcion');
    } catch {
      await rollbackSavepointSeguro(cliente, 'sp_meta_recepcion');
    }
  }

  const fechaServidorIso = new Date().toISOString();
  const movimientoRecepcionIdPre = enriquecerAcuse ? randomUUID() : null;
  const anioAcuse = new Date(fechaServidorIso).getUTCFullYear() || 2026;
  const codigoAcuse = movimientoRecepcionIdPre
    ? generarCodigoAcuseInterno(anioAcuse, movimientoRecepcionIdPre)
    : null;

  const datosMovimiento: Record<string, unknown> = {
    areaId: areaActualId || null,
    detalle: 'Recepción formal en área de destino',
    ...(enriquecerAcuse && opciones?.receptorSnapshot
      ? {
          expediente_cut: codigoExpediente,
          area_recepcion_id: areaActualId || null,
          area_recepcion_codigo: derivacionOrigen.areaReceptoraCodigo || opciones.receptorSnapshot.areaCodigo || null,
          area_recepcion_nombre: derivacionOrigen.areaReceptoraNombre || opciones.receptorSnapshot.areaNombre || null,
          receptor_usuario_id: opciones.receptorSnapshot.usuarioId,
          receptor_nombre: opciones.receptorSnapshot.nombreCompleto,
          receptor_rol: opciones.receptorSnapshot.rolNombre,
          receptor_cargo: opciones.receptorSnapshot.cargoNombre,
          usuarioNombre: opciones.receptorSnapshot.nombreCompleto,
          movimiento_derivacion_id: derivacionOrigen.movimientoId,
          fecha_hora_derivacion: derivacionOrigen.fechaHoraIso,
          area_origen_id: derivacionOrigen.areaOrigenId,
          area_origen_codigo: derivacionOrigen.areaOrigenCodigo,
          area_origen_nombre: derivacionOrigen.areaOrigenNombre,
          remitente_nombre: derivacionOrigen.remitenteNombre,
          remitente_rol: derivacionOrigen.remitenteRol,
          remitente_cargo: derivacionOrigen.remitenteCargo,
          proveido_documento_id: derivacionOrigen.proveidoDocumentoId,
          proveido_numero: derivacionOrigen.proveidoNumero,
          proveido_asunto: derivacionOrigen.proveidoAsunto,
          proveido_sha256: derivacionOrigen.proveidoSha256,
          acuse_codigo: codigoAcuse,
          fecha_hora_recepcion: fechaServidorIso,
          observacion_recepcion: opciones.observacionRecepcion?.trim() || null,
          estado_anterior: 'DERIVADO',
          estado_nuevo: 'EN_REVISION',
        }
      : {}),
  };

  const resMovimiento = movimientoRecepcionIdPre
    ? await cliente.query<{ movimiento_id: string; fecha_hora?: Date | string }>(
        `INSERT INTO sigd_rut.movimiento_tramite (
          id_movimiento,
          expediente_id,
          estado_anterior,
          evento,
          estado_nuevo,
          usuario_operador_id,
          clave_idempotencia,
          datos
        ) VALUES (
          $1::uuid,
          $2::uuid,
          'DERIVADO',
          'RECEPCION',
          'EN_REVISION',
          $3::bigint,
          $4,
          $5::jsonb
        ) RETURNING id_movimiento AS movimiento_id, fecha_hora`,
        [
          movimientoRecepcionIdPre,
          expedienteId,
          operadorId,
          opciones?.claveIdempotencia?.trim() || randomUUID(),
          JSON.stringify(datosMovimiento),
        ],
      )
    : await cliente.query<{ movimiento_id: string; fecha_hora?: Date | string }>(
        `INSERT INTO sigd_rut.movimiento_tramite (
          expediente_id,
          estado_anterior,
          evento,
          estado_nuevo,
          usuario_operador_id,
          clave_idempotencia,
          datos
        ) VALUES (
          $1::uuid,
          'DERIVADO',
          'RECEPCION',
          'EN_REVISION',
          $2::bigint,
          $3,
          $4::jsonb
        ) RETURNING id_movimiento AS movimiento_id`,
        [
          expedienteId,
          operadorId,
          randomUUID(),
          JSON.stringify(datosMovimiento),
        ],
      );

  const movimientoId = resMovimiento.rows[0].movimiento_id;
  const fechaMovRaw = resMovimiento.rows[0].fecha_hora;
  const fechaMovIso = fechaMovRaw
    ? fechaMovRaw instanceof Date
      ? fechaMovRaw.toISOString()
      : String(fechaMovRaw)
    : fechaServidorIso;

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'EN_REVISION'
      WHERE expediente_id = $1::uuid
        AND estado = 'DERIVADO'`,
    [expedienteId],
  );

  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a EN_REVISION para el expediente ${expedienteId}.`,
    });
  }

  let acuseRecepcion: AcuseRecepcionDto | null = null;
  if (enriquecerAcuse && opciones?.receptorSnapshot) {
    acuseRecepcion = await registrarAcuseRecepcionEnTransaccion(cliente, {
      expedienteId,
      expedienteCut: codigoExpediente,
      movimientoRecepcionId: movimientoId,
      fechaHoraRecepcionIso: fechaMovIso,
      receptor: opciones.receptorSnapshot,
      areaReceptoraId: areaActualId || opciones.receptorSnapshot.areaId || '',
      areaReceptoraCodigo:
        derivacionOrigen.areaReceptoraCodigo || opciones.receptorSnapshot.areaCodigo || 'DESTINO',
      areaReceptoraNombre:
        derivacionOrigen.areaReceptoraNombre || opciones.receptorSnapshot.areaNombre || 'Área de Destino',
      estadoAnterior: 'DERIVADO',
      estadoNuevo: 'EN_REVISION',
      movimientoDerivacionId: derivacionOrigen.movimientoId,
      fechaHoraDerivacionIso: derivacionOrigen.fechaHoraIso,
      areaOrigenId: derivacionOrigen.areaOrigenId,
      areaOrigenCodigo: derivacionOrigen.areaOrigenCodigo,
      areaOrigenNombre: derivacionOrigen.areaOrigenNombre,
      remitenteNombre: derivacionOrigen.remitenteNombre,
      remitenteRol: derivacionOrigen.remitenteRol,
      remitenteCargo: derivacionOrigen.remitenteCargo,
      proveidoDocumentoId: derivacionOrigen.proveidoDocumentoId,
      proveidoNumero: derivacionOrigen.proveidoNumero,
      proveidoAsunto: derivacionOrigen.proveidoAsunto,
      proveidoSha256: derivacionOrigen.proveidoSha256,
      observacionRecepcion: opciones.observacionRecepcion?.trim() || null,
      correlationId,
    });
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteRecepcionado',
    payload: {
      identidad: {
        expediente_id: expedienteId,
        movimiento_id: movimientoId,
        ...(acuseRecepcion ? { codigo_acuse: acuseRecepcion.codigo_acuse } : {}),
      },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualId },
      datos_especificos: {
        detalle: 'Expediente recepcionado en área de destino',
        ...(acuseRecepcion ? { acuse_recepcion: acuseRecepcion } : {}),
      },
    },
  });

  return {
    idempotente: false,
    movimientoId,
    fechaHora: fechaMovIso,
    estadoAnterior: 'DERIVADO',
    estadoNuevo: 'EN_REVISION',
    acuseRecepcion,
  };
}

/**
 * Servicio de Atención Resolutiva (T-BE-RD-07).
 * Mapea la acción formalmente hacia 'RESUELTO', emitiendo pase a firma y firma digital,
 * vinculando documento PDF si existe, y depositando notificación en Casilla Electrónica.
 */
// =============================================================================
// Transición FSM Canónica: EN_REVISION -> ENVIAR_A_FIRMA -> EN_FIRMA (5G)
// =============================================================================
export async function enviarAFirmaExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: {
    resultado_resumen: string;
    observacion_interna?: string | null;
    actor_unidad_organica_id?: string | null;
    actor_roles?: readonly string[] | string[];
    exigir_custodia?: boolean;
    actor_id?: string | null;
    actor_id_persona?: string | null;
    documento_sustento_meta?: {
      documento_interno_id: string;
      tipo_documental_codigo: string;
      numero_documento: string | null;
      sha256_documento: string | null;
    } | null;
  },
): Promise<{ movimiento_id: string; fecha_hora: string; estado: 'EN_FIRMA' }> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para enviar a firma.' });
  }

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
    unidad_responsable_id?: string | null;
    unidad_resolutiva_id?: string | null;
  }>(
    `SELECT
      COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id,
      COALESCE(tp.unidad_responsable_id, v.unidad_responsable_id) AS unidad_responsable_id,
      COALESCE(tp.unidad_resolutiva_id, v.unidad_resolutiva_id, (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR')) AS unidad_resolutiva_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
    LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
    WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaActual,
    solicitante_id: solicitanteId,
    unidad_responsable_id: areaResponsable,
    unidad_resolutiva_id: areaResolutivaRaw,
  } = resEstadoActual.rows[0];
  const operadorId = resolverOperadorBigInt(usuarioActorId);
  const areaResolutiva = areaResolutivaRaw || 'a0000000-0000-0000-0000-000000000002';

  if (datos.exigir_custodia) {
    if (
      solicitanteId &&
      ((datos.actor_id_persona && datos.actor_id_persona === solicitanteId) ||
        (datos.actor_id && datos.actor_id === solicitanteId) ||
        usuarioActorId === solicitanteId)
    ) {
      throw new ForbiddenError({
        code: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
        detail: 'AUTOATENCION_PROHIBIDA: El solicitante no puede elevar a firma su propio expediente.',
      });
    }

    const enAreaCustodia = Boolean(
      datos.actor_unidad_organica_id && areaActual && datos.actor_unidad_organica_id === areaActual,
    );
    if (!enAreaCustodia) {
      let tieneEncargatura = false;
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (areaActual && uuidRegex.test(areaActual) && datos.actor_id && uuidRegex.test(datos.actor_id)) {
        const resEnc = await cliente
          .query(
            `SELECT 1
               FROM sigd_org.responsabilidad_temporal rt
              WHERE (rt.id_usuario = $1::uuid OR ($3::uuid IS NOT NULL AND rt.id_persona = $3::uuid))
                AND rt.area_id = $2::uuid
                AND rt.estado = 'ACTIVO'
                AND rt.tipo_responsabilidad IN ('ENCARGATURA', 'DELEGACION', 'SUPLENCIA', 'DESIGNACION_ESPECIFICA')
                AND rt.vigente_desde <= now()
                AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > now())
              LIMIT 1`,
            [
              datos.actor_id,
              areaActual,
              datos.actor_id_persona && uuidRegex.test(datos.actor_id_persona) ? datos.actor_id_persona : null,
            ],
          )
          .catch(() => ({ rowCount: 0 }));
        tieneEncargatura = (resEnc.rowCount ?? 0) > 0;
      }
      if (!tieneEncargatura) {
        throw new ForbiddenError({
          code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
          detail: 'No pertenece al área de custodia del expediente para remitirlo a despacho de firma.',
        });
      }
    }
  } else if (datos.actor_unidad_organica_id) {
    if (areaActual && datos.actor_unidad_organica_id !== areaActual) {
      throw new ForbiddenError({
        code: 'BOLA_VIOLATION_CUSTODIA_AJENA',
        detail: 'No pertenece al área de custodia del expediente para remitirlo a despacho de firma.',
      });
    }
  }

  if (estadoActual === 'DERIVADO') {
    await cliente.query(
      `INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::bigint, $3::jsonb)`,
      [expedienteId, operadorId, JSON.stringify({ detalle: 'Recepción previa a pase para firma' })],
    );
  } else if (estadoActual !== 'EN_REVISION') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${estadoActual} no puede ser enviado a firma. Se requiere estado EN_REVISION o DERIVADO.`,
    });
  }

  // Si el procedimiento tiene un área intermedia responsable técnica diferente de la resolutiva,
  // exigir asignación formal y dictamen técnico completado sin importar en qué área se encuentre actualmente.
  if (areaResponsable && areaResolutiva && areaResponsable !== areaResolutiva) {
    const evidencia = await verificarEvidenciaEtapaTecnica(cliente, expedienteId);
    if (!evidencia.completada) {
      throw new DomainError({
        code: 'ATENCION_TECNICA_REQUERIDA',
        message: !evidencia.tieneAsignacion
          ? 'ATENCION_TECNICA_REQUERIDA: El expediente requiere asignación formal y dictamen técnico válido en la unidad responsable TUPA antes de ser elevado a firma.'
          : 'ATENCION_TECNICA_REQUERIDA: El expediente requiere dictamen y evaluación técnica completada en la unidad responsable TUPA antes de ser enviado a firma resolutiva.',
      });
    }
  }

  const resMov = await cliente.query<{ movimiento_id: string; fecha_hora: string }>(
    `INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      'EN_REVISION',
      'ENVIAR_A_FIRMA',
      'EN_FIRMA',
      $2::bigint,
      $3,
      $4::jsonb
    ) RETURNING id_movimiento AS movimiento_id, fecha_hora::text AS fecha_hora`,
    [
      expedienteId,
      operadorId,
      randomUUID(),
      JSON.stringify({
        detalle: 'Pase formal para emisión y firma de resolución',
        resultado_resumen: datos.resultado_resumen,
        observacion_interna: datos.observacion_interna || null,
        areaId: areaResolutiva,
        areaOrigenId: areaActual,
        ...(datos.documento_sustento_meta
          ? {
              documento_interno_id: datos.documento_sustento_meta.documento_interno_id,
              tipo_documental_codigo: datos.documento_sustento_meta.tipo_documental_codigo,
              numero_documento_sustento: datos.documento_sustento_meta.numero_documento,
            }
          : {}),
      }),
    ],
  );

  const movimientoId = resMov.rows[0]?.movimiento_id || randomUUID();
  const fechaHora = resMov.rows[0]?.fecha_hora || new Date().toISOString();

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'EN_FIRMA',
            area_destino_id = $2::uuid
      WHERE expediente_id = $1::uuid
        AND estado IN ('EN_REVISION', 'DERIVADO')`,
    [expedienteId, areaResolutiva],
  );

  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a EN_FIRMA para el expediente ${expedienteId}.`,
    });
  }

  if (areaResolutiva && areaActual && areaResolutiva !== areaActual) {
    await cliente.query(
      `UPDATE sigd_rut.estado_actual_expediente
          SET persona_asignada_id = NULL,
              usuario_asignado_id = NULL
        WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteEnviadoAFirma',
    payload: {
      identidad: { expediente_id: expedienteId, movimiento_id: movimientoId },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActual },
      datos_especificos: {
        resultado_resumen: datos.resultado_resumen,
        observacion_interna: datos.observacion_interna || null,
      },
    },
  });

  return { movimiento_id: movimientoId, fecha_hora: fechaHora, estado: 'EN_FIRMA' };
}

// =============================================================================
// Transición FSM Canónica: EN_FIRMA -> FIRMA -> RESUELTO (5G)
// Requiere evidencia canónica de firma digital/criptográfica antes de transicionar
// =============================================================================
export async function resolverExpedienteConFirma(
  cliente: PoolClient,
  expedienteId: string,
  datos: AtenderExpedienteDTO,
): Promise<{ movimiento_id: string; estado: 'RESUELTO' }> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para resolver el expediente.' });
  }

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
    unidad_responsable_id?: string | null;
    unidad_resolutiva_id?: string | null;
  }>(
    `SELECT
      COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id,
      COALESCE(tp.unidad_responsable_id, v.unidad_responsable_id)::text AS unidad_responsable_id,
      COALESCE(tp.unidad_resolutiva_id, v.unidad_resolutiva_id)::text AS unidad_resolutiva_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
    LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
    WHERE e.expediente_id = $1::uuid
    ORDER BY v.vinculado_en DESC NULLS LAST
    LIMIT 1`,
    [expedienteId],
  );

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaActual,
    codigo_expediente: codigoExpediente,
    solicitante_id: solicitanteId,
    unidad_responsable_id: areaResponsableTupa,
    unidad_resolutiva_id: areaResolutivaTupa,
  } = resEstadoActual.rows[0];

  if (estadoActual !== 'EN_FIRMA') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${estadoActual} no puede ser resuelto directamente. Se requiere estado EN_FIRMA con evidencia de firma válida.`,
    });
  }

  if (areaResponsableTupa && areaResolutivaTupa && areaResponsableTupa !== areaResolutivaTupa) {
    const evidencia = await verificarEvidenciaEtapaTecnica(cliente, expedienteId);
    if (!evidencia.completada) {
      throw new DomainError({
        code: 'ATENCION_TECNICA_REQUERIDA',
        message: 'ATENCION_TECNICA_REQUERIDA: No se puede resolver el expediente sin asignación formal y dictamen técnico válido de la unidad responsable.',
      });
    }
  }

  // Comprobar evidencia canónica de firma digital/criptográfica
  let tieneEvidenciaFirma = false;
  let documentoFirmadoId: string | null = null;
  let cvdFirmado: string | null = null;
  let s3KeyFirmado: string | null = null;
  let sha256Firmado: string | null = null;

  // Evidencia 1: Si se especificó documento_respuesta_id, verificar que sea un acto institucional válido
  if (datos.documento_respuesta_id) {
    const resDocResp = await cliente.query<{
      documento_id: string;
      cvd: string | null;
      s3_key?: string | null;
      sha256_firmado?: string | null;
      id_requisito: string | null;
      s3_key_adjunto: string;
    }>(
      `SELECT f.documento_id, f.cvd, f.s3_key, f.sha256_firmado, a.id_requisito, a.s3_key AS s3_key_adjunto
         FROM sigd_doc.firma_digital_documento f
         JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = f.documento_id
        WHERE f.documento_id = $1::uuid
          AND f.estado = 'FIRMADO_DIGITALMENTE'
        LIMIT 1`,
      [datos.documento_respuesta_id],
    );
    if (resDocResp.rowCount && resDocResp.rowCount > 0) {
      const resp = resDocResp.rows[0];
      if (resp.id_requisito !== null || resp.s3_key_adjunto.startsWith('expedientes/')) {
        throw new DomainError({
          code: 'DOCUMENTO_NO_ES_ACTO_RESOLUTIVO',
          message: 'El documento especificado como respuesta corresponde a un recaudo de entrada y no a un acto resolutivo institucional válido.',
        });
      }
      tieneEvidenciaFirma = true;
      documentoFirmadoId = resp.documento_id;
      cvdFirmado = resp.cvd;
      s3KeyFirmado = resp.s3_key ?? resp.s3_key_adjunto ?? null;
      sha256Firmado = resp.sha256_firmado ?? null;
    }
  }

  // Evidencia 2: Registro formal institucional en sigd_doc.firma_digital_documento (excluye recaudos del ciudadano)
  if (!tieneEvidenciaFirma) {
    const resFirmaDoc = await cliente.query<{
      documento_id: string;
      cvd: string | null;
      s3_key?: string | null;
      sha256_firmado?: string | null;
    }>(
      `SELECT f.documento_id, f.cvd, f.s3_key, f.sha256_firmado
         FROM sigd_doc.firma_digital_documento f
         JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = f.documento_id
        WHERE (a.expediente_id = $1::uuid OR a.expediente_tra_id = $1::uuid)
          AND f.estado = 'FIRMADO_DIGITALMENTE'
          AND a.id_requisito IS NULL
          AND NOT (a.s3_key LIKE 'expedientes/%')
        ORDER BY f.fecha_registro DESC
        LIMIT 1`,
      [expedienteId],
    );
    if (resFirmaDoc.rowCount && resFirmaDoc.rowCount > 0) {
      tieneEvidenciaFirma = true;
      documentoFirmadoId = resFirmaDoc.rows[0].documento_id;
      cvdFirmado = resFirmaDoc.rows[0].cvd;
      s3KeyFirmado = resFirmaDoc.rows[0].s3_key ?? null;
      sha256Firmado = resFirmaDoc.rows[0].sha256_firmado ?? null;
    }
  }

  // Evidencia 3: Resolución oficial firmada en sigd_doc.resolucion
  if (!tieneEvidenciaFirma) {
    const resResolucion = await cliente.query<{ resolucion_id: string }>(
      `SELECT resolucion_id
         FROM sigd_doc.resolucion
        WHERE (expediente_id = $1::uuid OR expediente_tra_id = $1::uuid)
          AND estado IN ('FIRMADA', 'NOTIFICADA')
          AND firmado_en IS NOT NULL
        ORDER BY creado_en DESC
        LIMIT 1`,
      [expedienteId],
    );
    if (resResolucion.rowCount && resResolucion.rowCount > 0) {
      tieneEvidenciaFirma = true;
      documentoFirmadoId = resResolucion.rows[0].resolucion_id;
    }
  }

  if (!tieneEvidenciaFirma) {
    throw new ConflictError({
      code: 'EVIDENCIA_FIRMA_REQUERIDA',
      message: 'No se puede resolver el expediente: se requiere evidencia canónica de firma digitalizada/criptográfica válida antes de transicionar a RESUELTO.',
    });
  }

  const operadorId = resolverOperadorBigInt(usuarioActorId);

  // Paso FSM: EN_FIRMA -> FIRMA -> RESUELTO
  const resMovimiento = await cliente.query<{ movimiento_id: string }>(
    `INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      'EN_FIRMA',
      'FIRMA',
      'RESUELTO',
      $2::bigint,
      $3,
      $4::jsonb
    ) RETURNING id_movimiento AS movimiento_id`,
    [
      expedienteId,
      operadorId,
      randomUUID(),
      JSON.stringify({
        detalle: 'Atención resolutiva aprobada y firmada formalmente',
        resultado_resumen: datos.resultado_resumen,
        observacion_interna: datos.observacion_interna || null,
        documento_respuesta_id: datos.documento_respuesta_id || null,
        nombre_archivo: datos.nombre_archivo || null,
      }),
    ],
  );

  const movimientoId = resMovimiento.rows[0]?.movimiento_id || randomUUID();

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'RESUELTO'
      WHERE expediente_id = $1::uuid
        AND estado = 'EN_FIRMA'`,
    [expedienteId],
  );

  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a RESUELTO para el expediente ${expedienteId}.`,
    });
  }

  // Actualizar resolución institucional a NOTIFICADA si existía en estado FIRMADA
  await cliente.query(
    `UPDATE sigd_doc.resolucion
        SET estado = 'NOTIFICADA'
      WHERE (expediente_tra_id = $1::uuid OR expediente_id = $1::uuid)
        AND estado = 'FIRMADA'`,
    [expedienteId],
  );

  // FASE 5K.1 / REGLA: RutaDoc NO escribe directamente en Casilla.
  // El evento canónico transaccional ExpedienteAtendido alimenta al Transactional Outbox.
  // Privacidad estricta: NO incluir observacion_interna ni notas privadas en el payload ciudadano.
  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteAtendido',
    payload: {
      cut: codigoExpediente,
      persona_id: solicitanteId,
      expediente_id: expedienteId,
      movimiento_id: movimientoId,
      documento_id: documentoFirmadoId || datos.documento_respuesta_id || null,
      cvd: cvdFirmado || null,
      sha256: sha256Firmado || null,
      asunto: `Resolución de Trámite: ${codigoExpediente}`,
      tipo_acto: 'RESOLUCION',
      subtipo: 'RESOLUCION_FIRMADA',
      resultado_resumen: datos.resultado_resumen,
      documento_url: s3KeyFirmado || (documentoFirmadoId ? `firmados/${documentoFirmadoId}.pdf` : null),
      identidad: {
        expediente_id: expedienteId,
        movimiento_id: movimientoId,
        codigo_expediente: codigoExpediente,
        persona_id: solicitanteId,
      },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActual },
      datos_especificos: {
        resultado_resumen: datos.resultado_resumen,
        subtipo: 'RESOLUCION_FIRMADA',
        cut: codigoExpediente,
        persona_id: solicitanteId,
      },
    },
  });

  return { movimiento_id: movimientoId, estado: 'RESUELTO' };
}

export async function atenderExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: AtenderExpedienteDTO & {
    actor_roles?: readonly string[] | string[];
    actor_id_persona?: string | null;
  },
): Promise<void> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para registrar la atención.' });
  }

  // FASE 5K.1 / INVARIANTE GLOBAL DE RESOLUCIÓN (§19, §20, §21, §22 / TC-5K-11, TC-5K-12):
  // Es imposible que cualquier endpoint lleve un expediente a RESUELTO sin satisfacer:
  // estado previo = EN_FIRMA + evidencia de firma válida según contrato 5I.
  // Queda prohibido producir RESUELTO sin firma o fabricar resoluciones en PDF mock.
  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
    tipo_documental_id: string;
    unidad_responsable_id?: string | null;
    unidad_resolutiva_id?: string | null;
    registro_version_id?: string | null;
  }>(
    `SELECT
      COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id,
      e.tipo_documental_id::text AS tipo_documental_id,
      COALESCE(tp.unidad_responsable_id, v.unidad_responsable_id) AS unidad_responsable_id,
      COALESCE(tp.unidad_resolutiva_id, v.unidad_resolutiva_id, (SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR')) AS unidad_resolutiva_id,
      v.registro_version_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    LEFT JOIN sigd_doc.expediente_tupa_vinculo v ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
    LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = v.registro_version_id
    WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaActual,
    unidad_responsable_id: areaResponsable,
    unidad_resolutiva_id: areaResolutivaRaw,
    registro_version_id: registroVersionId,
  } = resEstadoActual.rows[0];

  const areaResolutiva = areaResolutivaRaw || 'a0000000-0000-0000-0000-000000000002';
  const esIntermediaTecnica = Boolean(areaResponsable && areaResolutiva && areaResponsable !== areaResolutiva);
  const areasEquivalentesSdaCi = new Set([
    'a0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000013',
    'a0000000-0000-0000-0000-000000000003',
  ]);

  if (datos.es_inasistencia_nsp === true && estadoActual !== 'EN_REVISION') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `No se puede registrar cierre por inasistencia (NSP) cuando el expediente se encuentra en estado ${estadoActual}. Se requiere estado EN_REVISION.`,
    });
  }

  if (estadoActual === 'EN_REVISION' && (esIntermediaTecnica || datos.es_inasistencia_nsp === true)) {
    if (esIntermediaTecnica && areaResponsable) {
      const sonAreasCompatibles =
        areaActual === areaResponsable ||
        (areasEquivalentesSdaCi.has(areaActual) && areasEquivalentesSdaCi.has(areaResponsable));

      if (!sonAreasCompatibles) {
        throw new DomainError({
          code: 'AREA_TECNICA_REQUERIDA',
          message: 'El dictamen técnico de este procedimiento debe registrarse en la unidad responsable asignada según TUPA, no en la unidad resolutiva.',
        });
      }
    }

    const resAsignacion = await cliente.query<{ id_usuario: string }>(
      `SELECT id_usuario::text AS id_usuario
         FROM sigd_rut.expediente_asignacion
        WHERE expediente_id = $1::uuid AND activo = true
        ORDER BY asignado_en DESC
        LIMIT 1`,
      [expedienteId],
    );
    const asignacionActiva = resAsignacion.rows[0];
    const rolesActor = datos.actor_roles ?? [];
    const puedeAutoAtenderUnidadResponsable =
      rolesActor.includes('SECRETARIO') || rolesActor.includes('TESORERIA');

    if (!asignacionActiva) {
      if (!puedeAutoAtenderUnidadResponsable) {
        throw new ForbiddenError({
          code: 'EXPEDIENTE_NO_ASIGNADO_AL_ESPECIALISTA',
          message: 'El expediente no cuenta con asignación formal vigente para registrar dictamen técnico.',
        });
      }
      // Registro trazable de autoasignación operativa para jefe/secretario/responsable directo de unidad TUPA
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      let idPersonaAsig =
        datos.actor_id_persona && uuidRe.test(datos.actor_id_persona)
          ? datos.actor_id_persona
          : null;
      if (!idPersonaAsig && uuidRe.test(usuarioActorId)) {
        const resPer = await cliente.query<{ id_persona: string | null }>(
          'SELECT id_persona::text AS id_persona FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid',
          [usuarioActorId],
        );
        idPersonaAsig = resPer.rows[0]?.id_persona ?? null;
      }
      if (idPersonaAsig && areaResponsable && uuidRe.test(usuarioActorId)) {
        await cliente.query(
          `INSERT INTO sigd_rut.expediente_asignacion (
             expediente_id, id_usuario, id_persona, id_area, asignado_por, motivo, activo
           ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $2::uuid, 'Atención directa de unidad responsable TUPA', true)`,
          [expedienteId, usuarioActorId, idPersonaAsig, areaResponsable],
        );
      }
    } else if (asignacionActiva.id_usuario !== usuarioActorId) {
      throw new ForbiddenError({
        code: 'EXPEDIENTE_NO_ASIGNADO_AL_ESPECIALISTA',
        message: 'Solo el especialista formalmente asignado al expediente puede emitir el dictamen técnico.',
      });
    }

    // 1. Asegurar que existe instancia de workflow inicializada
    const resInstancia = await cliente.query<{ id_instancia: string }>(
      `SELECT id_instancia FROM sigd_rut.workflow_instancia WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );

    if (resInstancia.rows.length === 0 && registroVersionId) {
      const versionWf = await cliente.query<{ id_version: string; total_pasos: number }>(
        `SELECT v.id_version, jsonb_array_length(v.pasos) AS total_pasos
           FROM sigd_rut.workflow_procedimiento_config c
           JOIN sigd_rut.workflow_version v ON v.id_version = c.id_version_workflow
          WHERE (c.id_procedimiento = $1::uuid OR c.id_procedimiento IN (
            SELECT p.id_procedimiento FROM sigd_doc.tupa_procedimiento p WHERE p.registro_version_id = $1::uuid
          )) AND c.activo = true AND v.activo = true LIMIT 1`,
        [registroVersionId],
      );
      if (versionWf.rows.length > 0) {
        await cliente.query(
          `INSERT INTO sigd_rut.workflow_instancia (
            expediente_id, id_version_workflow, paso_actual, total_pasos, estado_instancia
          ) VALUES ($1::uuid, $2::uuid, 4, $3, 'EN_CURSO')
          ON CONFLICT (expediente_id) DO NOTHING`,
          [expedienteId, versionWf.rows[0].id_version, versionWf.rows[0].total_pasos],
        );
      }
    }

    // 2. Registrar atención técnica en historial de workflow
    await cliente.query(
      `UPDATE sigd_rut.workflow_instancia
          SET paso_actual = GREATEST(paso_actual, 4),
              historial_pasos = COALESCE(historial_pasos, '[]'::jsonb) || jsonb_build_array(
                jsonb_build_object(
                  'paso', 4,
                  'evento', 'ATENCION_TECNICA',
                  'usuarioId', $2::text,
                  'areaId', $3::text,
                  'detalle', $4::text,
                  'completadoEn', now()
                )
              )
        WHERE expediente_id = $1::uuid`,
      [expedienteId, usuarioActorId, areaActual, datos.resultado_resumen],
    );

    // 2.1 Si se adjuntó un documento de dictamen técnico / informe, persistirlo en sigd_doc.documento_adjunto
    if (datos.s3_key && datos.sha256 && datos.nombre_archivo) {
      const configS3 = obtenerConfiguracionS3();
      const resTipo = await cliente.query<{ tipo_documental_id: string }>(
        `SELECT tipo_documental_id FROM sigd_doc.tipo_documento
          WHERE vigente = true
          ORDER BY CASE WHEN codigo IN ('INF', 'INFORME', 'DICTAMEN') THEN 0 ELSE 1 END, nombre ASC
          LIMIT 1`,
      );
      const tipoDocId = resTipo.rows[0]?.tipo_documental_id;
      if (tipoDocId) {
        const docId = datos.documento_respuesta_id || randomUUID();
        await cliente.query(
          `INSERT INTO sigd_doc.documento_adjunto (
             documento_adjunto_id,
             expediente_tra_id,
             tipo_documental_id,
             nombre_archivo,
             s3_bucket,
             s3_key,
             sha256,
             tamano_bytes,
             mime_type,
             subido_por,
             id_requisito
           ) VALUES (
             $1::uuid,
             $2::uuid,
             $3::uuid,
             $4,
             $5,
             $6,
             $7,
             $8,
             $9,
             $10::uuid,
             NULL
           ) ON CONFLICT (documento_adjunto_id) DO NOTHING`,
          [
            docId,
            expedienteId,
            tipoDocId,
            datos.nombre_archivo,
            configS3.bucket,
            datos.s3_key,
            datos.sha256,
            datos.tamano_bytes || 0,
            datos.mime_type || 'application/pdf',
            usuarioActorId,
          ],
        );
      }
    }

    // 2.2 En caso de inasistencia (NSP) explícita y estructurada, el trámite se cierra formalmente como RESUELTO (INASISTENCIA_NSP)
    const esInasistencia = datos.es_inasistencia_nsp === true;
    if (esInasistencia) {
      await cliente.query(
        `UPDATE sigd_rut.estado_actual_expediente
            SET estado_nuevo = 'RESUELTO',
                evento = 'INASISTENCIA_NSP',
                fecha_hora = now()
          WHERE expediente_id = $1::uuid`,
        [expedienteId],
      );
      await cliente.query(
        `UPDATE sigd_tra.expediente
            SET estado = 'RESUELTO'
          WHERE expediente_id = $1::uuid`,
        [expedienteId],
      );
      try {
        await cliente.query('SAVEPOINT sp_flujo_nsp');
        await cliente.query(
          `UPDATE sigd_rut.expediente_flujo_certificado
              SET estado_flujo = 'IMPROCEDENTE',
                  asistencia_evaluacion = 'NO_SE_PRESENTO',
                  resultado_evaluacion = 'NSP',
                  tipo_informe = 'INASISTENCIA_NSP',
                  documento_valido = false,
                  descarga_habilitada = false,
                  motivo_cierre = $2,
                  notificado_en = now(),
                  finalizado_en = now(),
                  actualizado_en = now()
            WHERE expediente_id = $1::uuid`,
          [expedienteId, datos.resultado_resumen],
        );
        await cliente.query('RELEASE SAVEPOINT sp_flujo_nsp');
      } catch {
        await rollbackSavepointSeguro(cliente, 'sp_flujo_nsp');
      }
    }

    // 3. Emitir evento outbox
    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: esInasistencia ? 'ExpedienteCerradoInasistenciaNsp' : 'ExpedienteAtendidoTecnicamente',
      payload: {
        identidad: { expediente_id: expedienteId },
        contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActual },
        datos_especificos: {
          resultado_resumen: datos.resultado_resumen,
          observacion_interna: datos.observacion_interna,
          es_inasistencia_nsp: esInasistencia,
        },
      },
    });

    return;
  }

  if (estadoActual !== 'EN_FIRMA') {
    throw new DomainError({
      code: 'FLUJO_RESOLUTIVO_REQUIERE_FIRMA',
      message: `FLUJO_RESOLUTIVO_REQUIERE_FIRMA: El expediente en estado ${estadoActual} no puede ser resuelto directamente mediante /atender. Todo expediente resolutivo requiere pase formal a EN_FIRMA y firma digital válida (Fase 5I). Use el endpoint /resolver.`,
    });
  }

  // Si está formalmente en EN_FIRMA, delega a resolverExpedienteConFirma para validar evidencia 5I
  await resolverExpedienteConFirma(cliente, expedienteId, datos);
}

/**
 * Servicio de Archivado Formal (T-BE-RD-08).
 * Mapea la acción al estado 'ARCHIVADO' desde 'RESUELTO', registrando ubicación física.
 */
export async function archivarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: ArchivarExpedienteDTO & {
    documento_sustento_meta?: {
      documento_interno_id: string;
      tipo_documental_codigo: string;
      numero_documento: string | null;
      estado: string;
      sha256_documento: string | null;
      version_documental?: number;
      estado_revision?: string | null;
    } | null;
  },
): Promise<{ movimiento_id: string; fecha_hora: Date | string }> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para registrar el archivado.' });
  }

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
  }>(
    `SELECT
      COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid`,
    [expedienteId]
  );

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaActualExpediente,
  } = resEstadoActual.rows[0];

  if (estadoActual !== 'RESUELTO') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${estadoActual} no puede ser archivado. Solo se pueden archivar expedientes en estado RESUELTO.`,
    });
  }

  const operadorId = resolverOperadorBigInt(usuarioActorId);
  const sustentoMeta = datos.documento_sustento_meta ?? null;
  const estanteFinal = datos.estante?.trim() || 'EST-GEN01';
  const baldaFinal = datos.balda?.trim() || 'B-01';
  const cajaFinal = datos.caja?.trim() || `CAJ-${new Date().getFullYear()}-GEN-01`;

  const datosMovimiento = {
    areaId: areaActualExpediente || null,
    estante: estanteFinal,
    balda: baldaFinal,
    caja: cajaFinal,
    observaciones: datos.observaciones || null,
    detalle:
      datos.resumen_historial ||
      `Archivado físico formal en Estante: ${estanteFinal}, Balda: ${baldaFinal}, Caja: ${cajaFinal}`,
    ...(datos.codigo_archivo ? { codigo_archivo: datos.codigo_archivo } : {}),
    ...(datos.serie_codigo ? { serie_codigo: datos.serie_codigo } : {}),
    ...(datos.serie_nombre ? { serie_nombre: datos.serie_nombre } : {}),
    ...(datos.resumen_historial ? { resumen_historial: datos.resumen_historial } : {}),
    ...(datos.archivado_automatico !== undefined ? { archivado_automatico: datos.archivado_automatico } : {}),
    ...(sustentoMeta
      ? {
          documento_interno_id: sustentoMeta.documento_interno_id,
          tipo_documental_codigo: sustentoMeta.tipo_documental_codigo,
          numero_documento_sustento: sustentoMeta.numero_documento,
          estado_documento_sustento: sustentoMeta.estado,
          estado_revision_sustento: sustentoMeta.estado_revision ?? null,
          version_documental_sustento: sustentoMeta.version_documental ?? 1,
          sha256_documento_sustento: sustentoMeta.sha256_documento ?? null,
        }
      : {}),
  };

  const resMovimiento = await cliente.query<{ movimiento_id: string; fecha_hora?: Date | string }>(
    `INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      'RESUELTO',
      'CIERRE',
      'ARCHIVADO',
      $2::bigint,
      $3,
      $4::jsonb
    ) RETURNING id_movimiento AS movimiento_id, fecha_hora`,
    [
      expedienteId,
      operadorId,
      randomUUID(),
      JSON.stringify(datosMovimiento),
    ]
  );

  const movimientoId = resMovimiento.rows[0].movimiento_id;
  const fechaHora = resMovimiento.rows[0].fecha_hora ?? new Date();

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'ARCHIVADO'
      WHERE expediente_id = $1::uuid
        AND estado = 'RESUELTO'`,
    [expedienteId],
  );

  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a ARCHIVADO para el expediente ${expedienteId}.`,
    });
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteArchivado',
    payload: {
      identidad: {
        expediente_id: expedienteId,
        movimiento_id: movimientoId,
        ...(sustentoMeta ? { documento_interno_id: sustentoMeta.documento_interno_id } : {}),
      },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualExpediente },
      datos_especificos: {
        estante: estanteFinal,
        balda: baldaFinal,
        caja: cajaFinal,
        observaciones: datos.observaciones,
        ...(datos.codigo_archivo ? { codigo_archivo: datos.codigo_archivo } : {}),
        ...(datos.serie_codigo ? { serie_codigo: datos.serie_codigo } : {}),
        ...(datos.serie_nombre ? { serie_nombre: datos.serie_nombre } : {}),
        ...(sustentoMeta
          ? {
              documento_interno_id: sustentoMeta.documento_interno_id,
              tipo_documental_codigo: sustentoMeta.tipo_documental_codigo,
              numero_documento: sustentoMeta.numero_documento,
              version_documental: sustentoMeta.version_documental ?? 1,
            }
          : {}),
      },
    },
  });

  return {
    movimiento_id: movimientoId,
    fecha_hora: fechaHora,
  };
}

/**
 * Servicio de Observación Formal (RutaDoc FSM y LPAG).
 * Mapea la acción al estado 'OBSERVADO', pausando el cómputo de SLA.
 */
export async function observarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  motivo: string,
  opciones?: {
    personaId?: string;
    areaId?: string;
    requisitosAfectados?: string[];
  }
): Promise<void> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para registrar la observación.' });
  }

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
  }>(`
    SELECT
      CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
  `, [expedienteId]);

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaOrigenId,
    codigo_expediente: codigoExpediente,
    solicitante_id: solicitanteId,
  } = resEstadoActual.rows[0];

  const estadosPermitidosObservacion = ['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION'];
  if (!estadosPermitidosObservacion.includes(estadoActual)) {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${estadoActual} no puede ser observado.`,
    });
  }

  const operadorId = resolverOperadorBigInt(usuarioActorId);

  // FSM formal: transición hacia OBSERVADO
  let estadoPrevioObservacion = estadoActual;
  if (estadoActual === 'REGISTRADO') {
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'REGISTRADO', 'RECEPCION', 'RECEPCIONADO', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Recepción inicial en Mesa de Partes' })]);

    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Calificación previa a observación' })]);

    estadoPrevioObservacion = 'EN_CALIFICACION';
  } else if (estadoActual === 'RECEPCIONADO') {
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'RECEPCIONADO', 'INICIAR_CALIFICACION', 'EN_CALIFICACION', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Calificación previa a observación' })]);

    estadoPrevioObservacion = 'EN_CALIFICACION';
  } else if (estadoActual === 'DERIVADO') {
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo, usuario_operador_id, datos
      ) VALUES ($1::uuid, 'DERIVADO', 'RECEPCION', 'EN_REVISION', $2::bigint, $3::jsonb)
    `, [expedienteId, operadorId, JSON.stringify({ detalle: 'Recepción previa a observación' })]);

    estadoPrevioObservacion = 'EN_REVISION';
  }

  const datosMovimiento = {
    motivo,
    detalle: motivo,
    areaId: areaOrigenId || null,
    requisitosAfectados: opciones?.requisitosAfectados ?? [],
    slaPaused: true,
  };

  const resMovimiento = await cliente.query<{ movimiento_id: string }>(`
    INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      $2,
      'OBSERVACION',
      'OBSERVADO',
      $3::bigint,
      $4,
      $5::jsonb
    ) RETURNING id_movimiento AS movimiento_id
  `, [
    expedienteId,
    estadoPrevioObservacion,
    operadorId,
    randomUUID(),
    JSON.stringify(datosMovimiento),
  ]);

  const movimientoId = resMovimiento.rows[0].movimiento_id;

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'OBSERVADO'
      WHERE expediente_id = $1::uuid
        AND estado IN ('REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION')`,
    [expedienteId],
  );
  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a OBSERVADO para el expediente ${expedienteId}.`,
    });
  }

  // Registrar observación estructurada en sigd_rut.expediente_observacion
  if (opciones && (opciones.personaId || (opciones.requisitosAfectados && opciones.requisitosAfectados.length > 0))) {
    try {
      const obsSvc = new ExpedienteObservacionService(cliente as any);
      const personaId = opciones.personaId ?? usuarioActorId;

      let areaIdValida = areaOrigenId || opciones.areaId;
      if (!areaIdValida || areaIdValida === '00000000-0000-0000-0000-000000000000') {
        const areaRes = await cliente.query<{ area_id: string }>(
          `SELECT area_id FROM sigd_org.area WHERE codigo = 'DIR' LIMIT 1`,
        );
        areaIdValida = areaRes.rows[0]?.area_id || 'a0000000-0000-0000-0000-000000000002';
      }

      const fechaLimite = calcularFechaLimiteHabiles(new Date(), 2);
      await obsSvc.registrarObservacion(
        {
          expedienteId,
          motivo,
          requisitosAfectados: opciones.requisitosAfectados,
          usuarioId: usuarioActorId,
          personaId,
          areaId: areaIdValida,
          estadoAnterior: estadoActual,
          idMovimientoObservacion: movimientoId,
          fechaLimiteSubsanacion: fechaLimite,
        },
        cliente,
      );
    } catch {
      // Registro estructurado auxiliar
    }
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteObservado',
    payload: {
      cut: codigoExpediente,
      persona_id: solicitanteId,
      expediente_id: expedienteId,
      movimiento_id: movimientoId,
      asunto: `Observación de Trámite: ${codigoExpediente}`,
      tipo_acto: 'NOTIFICACION_OBSERVACION',
      motivo,
      area_observacion_id: areaOrigenId || opciones?.areaId || null,
      requisitos_afectados: opciones?.requisitosAfectados ?? [],
      identidad: {
        expediente_id: expedienteId,
        movimiento_id: movimientoId,
        codigo_expediente: codigoExpediente,
        persona_id: solicitanteId,
      },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaOrigenId },
      datos_especificos: {
        motivo,
        cut: codigoExpediente,
        persona_id: solicitanteId,
        slaPaused: true,
        ...(opciones?.requisitosAfectados && opciones.requisitosAfectados.length > 0
          ? { requisitosAfectados: opciones.requisitosAfectados }
          : {}),
      },
    },
  });
}

function calcularFechaLimiteHabiles(fechaBase: Date, diasHabiles: number): Date {
  const cursor = new Date(fechaBase.getTime());
  let restantes = Math.max(1, diasHabiles);
  while (restantes > 0) {
    cursor.setDate(cursor.getDate() + 1);
    const dia = cursor.getDay();
    if (dia !== 0 && dia !== 6) {
      restantes -= 1;
    }
  }
  cursor.setHours(23, 59, 59, 999);
  return cursor;
}

/**
 * Servicio de Subsanación Formal (RutaDoc FSM y LPAG).
 * Mapea la acción desde 'OBSERVADO' hacia 'SUBSANADO' preservando el área de custodia.
 */
export async function subsanarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  motivo: string,
  opciones?: {
    personaId?: string;
    usuarioActorId?: string | null;
    numeroConstancia?: string | null;
    canalSubsanacion?: string | null;
    documentosSubsanacion?: Array<{
      documentoAdjuntoId: string;
      idRequisito?: string | null;
      nombreArchivo: string;
      sha256: string;
      tamanoBytes: number;
      folios?: number;
    }>;
  }
): Promise<{ movimientoId: string; areaCustodiaId: string | null; cut: string; numeroConstancia: string }> {
  const contexto = getRequestContext();
  const usuarioActorId = opciones?.usuarioActorId !== undefined
    ? (opciones.usuarioActorId || null)
    : (contexto?.usuario_id ?? null);
  const actorOperadorSeed = usuarioActorId ?? opciones?.personaId ?? null;

  if (!actorOperadorSeed) {
    throw new UnauthorizedError({ detail: 'No se encontró identidad autorizada en el contexto para registrar la subsanación.' });
  }

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
  }>(`
    SELECT
      CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
  `, [expedienteId]);

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaOrigenId,
    codigo_expediente: codigoExpediente,
    solicitante_id: solicitanteId,
  } = resEstadoActual.rows[0];

  if (estadoActual === 'SUBSANADO') {
    throw new ConflictError({
      code: 'SUBSANACION_DUPLICADA',
      message: `El expediente ${codigoExpediente} ya fue subsanado y se encuentra pendiente de revisión institucional.`,
    });
  }

  if (estadoActual !== 'OBSERVADO') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `Solo se pueden subsanar expedientes en estado OBSERVADO (actual: ${estadoActual}).`,
    });
  }

  const operadorId = resolverOperadorBigInt(actorOperadorSeed);
  const numeroConstancia =
    opciones?.numeroConstancia?.trim() ||
    `SUB-${codigoExpediente}-${Date.now().toString().slice(-6)}`;
  const canalSubsanacion = opciones?.canalSubsanacion ?? (usuarioActorId ? 'CUENTA_AUTENTICADA' : 'CONSULTA_VERIFICADA_OTP');
  const documentosSubsanacion = opciones?.documentosSubsanacion ?? [];

  // FSM formal: OBSERVADO -> CORRECCION -> SUBSANADO (preservando custodia en areaOrigenId)
  const resMov = await cliente.query<{ movimiento_id: string }>(`
    INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      'OBSERVADO',
      'CORRECCION',
      'SUBSANADO',
      $2::bigint,
      $3,
      $4::jsonb
    ) RETURNING id_movimiento AS movimiento_id
  `, [
    expedienteId,
    operadorId,
    randomUUID(),
    JSON.stringify({
      motivo,
      detalle: motivo,
      areaId: areaOrigenId || null,
      numeroConstancia,
      canalSubsanacion,
      cantidadAdjuntos: documentosSubsanacion.length,
      documentosSubsanacion,
    }),
  ]);

  const movimientoId = resMov.rows[0].movimiento_id;

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'SUBSANADO'
      WHERE expediente_id = $1::uuid
        AND estado = 'OBSERVADO'`,
    [expedienteId],
  );
  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a SUBSANADO para el expediente ${expedienteId}.`,
    });
  }

  // Actualizar observación en sigd_rut.expediente_observacion
  let areaObservacionId: string | null = areaOrigenId || null;
  if (opciones && opciones.personaId) {
    try {
      const obsSvc = new ExpedienteObservacionService(cliente as any);
      const obsAct = await obsSvc.subsanarObservacion(
        {
          expedienteId,
          motivo,
          usuarioId: usuarioActorId,
          personaId: opciones.personaId,
          idMovimientoSubsanacion: movimientoId,
          numeroConstancia,
          canalSubsanacion,
          documentosSubsanacion,
        },
        cliente,
      );
      areaObservacionId = obsAct.areaObservacionId || areaObservacionId;
    } catch {
      // Si no había observación estructurada en mocks, no falla la transición FSM
    }
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteSubsanado',
    payload: {
      cut: codigoExpediente,
      expediente_id: expedienteId,
      movimiento_id: movimientoId,
      persona_id: solicitanteId,
      area_contexto_id: areaObservacionId || areaOrigenId || null,
      area_observacion_id: areaObservacionId || areaOrigenId || null,
      numero_constancia: numeroConstancia,
      canal_subsanacion: canalSubsanacion,
      cantidad_adjuntos: documentosSubsanacion.length,
      asunto: `Constancia de Subsanación: ${codigoExpediente}`,
      tipo_acto: 'CONSTANCIA',
      motivo,
      identidad: { expediente_id: expedienteId, movimiento_id: movimientoId, codigo_expediente: codigoExpediente, persona_id: solicitanteId },
      contexto: { usuario_actor_id: usuarioActorId, persona_actor_id: opciones?.personaId ?? solicitanteId, area_contexto_id: areaObservacionId || areaOrigenId || null },
      datos_especificos: {
        motivo,
        ...(opciones?.numeroConstancia
          ? {
              numeroConstancia,
              canalSubsanacion,
              cantidadAdjuntos: documentosSubsanacion.length,
              documentosSubsanacion,
            }
          : {}),
      },
    },
  });

  return {
    movimientoId,
    areaCustodiaId: areaObservacionId || areaOrigenId || null,
    cut: codigoExpediente,
    numeroConstancia,
  };
}

/**
 * Servicio de Inicio Formal de Revisión (RutaDoc FSM y LPAG).
 * Mapea la acción formal institucional desde 'SUBSANADO' hacia 'EN_REVISION'.
 */
export async function iniciarRevisionExpediente(
  cliente: PoolClient,
  expedienteId: string,
  motivo?: string,
): Promise<{ movimientoId: string }> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto para iniciar la revisión.' });
  }

  const resEstadoActual = await cliente.query<{
    estado_actual_id: string;
    area_contexto_id: string;
    codigo_expediente: string;
    solicitante_id: string;
  }>(`
    SELECT
      CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END AS estado_actual_id,
      COALESCE(u.area_actual_id, e.area_destino_id::text, '') AS area_contexto_id,
      e.codigo_expediente,
      e.solicitante_id::text AS solicitante_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
  `, [expedienteId]);

  if (resEstadoActual.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const {
    estado_actual_id: estadoActual,
    area_contexto_id: areaOrigenId,
  } = resEstadoActual.rows[0];

  if (estadoActual !== 'SUBSANADO') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `Solo se puede iniciar revisión de expedientes en estado SUBSANADO (actual: ${estadoActual}).`,
    });
  }

  const operadorId = resolverOperadorBigInt(usuarioActorId);

  const resMov = await cliente.query<{ movimiento_id: string }>(`
    INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      'SUBSANADO',
      'INICIAR_REVISION',
      'EN_REVISION',
      $2::bigint,
      $3,
      $4::jsonb
    ) RETURNING id_movimiento AS movimiento_id
  `, [
    expedienteId,
    operadorId,
    randomUUID(),
    JSON.stringify({
      detalle: motivo ?? 'Inicio formal de revisión tras subsanación',
      areaId: areaOrigenId || null,
    }),
  ]);

  const movimientoId = resMov.rows[0].movimiento_id;

  const updateRes = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'EN_REVISION'
      WHERE expediente_id = $1::uuid
        AND estado = 'SUBSANADO'`,
    [expedienteId],
  );
  if ((updateRes?.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: `No se pudo actualizar el estado a EN_REVISION para el expediente ${expedienteId}.`,
    });
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteRevisionIniciada',
    payload: {
      identidad: { expediente_id: expedienteId, movimiento_id: movimientoId },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaOrigenId },
      datos_especificos: { motivo: motivo ?? 'Inicio formal de revisión' },
    },
  });

  return { movimientoId };
}

export interface ElegibilidadDerivacion {
  puedeDerivar: boolean;
  requisitosConformes: boolean;
  pagoConforme: boolean;
  bloqueos: string[];
  totalRequisitosDocumentalesObligatorios: number;
  totalRequisitosDocumentalesConformes: number;
  montoRequerido: number;
  pagoRegistrado: boolean;
}

/**
 * Evalúa centralizadamente la elegibilidad formal para la derivación institucional de un expediente.
 * Regla de Negocio C3.6.2:
 * 1. Todos los requisitos DOCUMENTALES obligatorios y activos de la versión snapshot vinculada al expediente
 *    deben contar con evidencia en estado VALIDADO (o CONFORME).
 * 2. Si el procedimiento arancelado requiere pago, debe contar con al menos una orden de pago en estado CONFIRMADO.
 * 3. Si 0 requisitos documentales obligatorios aplican, el gate documental se considera plenamente satisfecho.
 */
export async function evaluarElegibilidadDerivacion(
  cliente: PoolClient | Pool,
  expedienteId: string,
): Promise<ElegibilidadDerivacion> {
  const bloqueos: string[] = [];

  // 1. Obtener vínculo TUPA del expediente (o snapshot asociado)
  const { rows: vincRows } = await cliente.query<{
    registro_version_id: string;
    id_procedimiento: string | null;
    monto_efectivo: string | null;
    monto_proc: string | null;
    intervencion_financiera: string | null;
  }>(`
    SELECT
      v.registro_version_id,
      p.id_procedimiento,
      v.monto_efectivo,
      p.monto AS monto_proc,
      p.intervencion_financiera
    FROM sigd_doc.expediente_tupa_vinculo v
    LEFT JOIN sigd_doc.tupa_procedimiento p ON p.registro_version_id = v.registro_version_id
    WHERE v.expediente_id = $1::uuid
    ORDER BY v.vinculado_en DESC
    LIMIT 1
  `, [expedienteId]);

  if (vincRows.length === 0) {
    return {
      puedeDerivar: true,
      requisitosConformes: true,
      pagoConforme: true,
      bloqueos: [],
      totalRequisitosDocumentalesObligatorios: 0,
      totalRequisitosDocumentalesConformes: 0,
      montoRequerido: 0,
      pagoRegistrado: true,
    };
  }

  const vinculo = vincRows[0];
  const registroVersionId = vinculo.registro_version_id;
  const idProcedimiento = vinculo.id_procedimiento;

  // 2. Requisitos documentales obligatorios y activos de la versión snapshot exacta
  const { rows: reqDocObligatorios } = await cliente.query<{
    id_requisito: string;
    nombre: string;
    regla_condicional: unknown;
  }>(`
    SELECT r.id_requisito, r.nombre, r.regla_condicional
      FROM sigd_doc.tupa_requisito_documental r
     WHERE (r.registro_version_id = $1::uuid OR (r.registro_version_id IS NULL AND r.id_procedimiento = $2::uuid))
       AND r.tipo_requisito = 'DOCUMENTAL'
       AND r.obligatorio = true
       AND r.activo = true
     ORDER BY r.orden ASC
  `, [registroVersionId, idProcedimiento]);

  const totalObligatorios = reqDocObligatorios.length;
  let totalConformes = 0;
  let requisitosConformes = true;

  if (totalObligatorios > 0) {
    const reqIds = reqDocObligatorios.map((r: { id_requisito: string }) => r.id_requisito);
    const { rows: evidencias } = await cliente.query<{
      id_requisito: string;
      estado_validacion: string;
      creado_en: Date;
    }>(`
      SELECT e.id_requisito, e.estado_validacion, e.creado_en
        FROM sigd_doc.expediente_evidencia_requisito e
       WHERE e.expediente_id = $1::uuid
         AND e.id_requisito = ANY($2::uuid[])
       ORDER BY e.creado_en ASC
    `, [expedienteId, reqIds]);

    const ultimasEvidencias = new Map<string, string>();
    for (const ev of evidencias) {
      ultimasEvidencias.set(ev.id_requisito, ev.estado_validacion);
    }

    for (const req of reqDocObligatorios) {
      const estado = ultimasEvidencias.get(req.id_requisito);
      if (estado === 'VALIDADO' || estado === 'CONFORME') {
        totalConformes++;
      } else {
        requisitosConformes = false;
      }
    }

    if (!requisitosConformes) {
      bloqueos.push('REQUISITOS_DOCUMENTALES_PENDIENTES');
    }
  }

  // 3. Validación financiera (Pago)
  const { rows: reqFinancieros } = await cliente.query<{ id_requisito: string }>(`
    SELECT r.id_requisito
      FROM sigd_doc.tupa_requisito_documental r
     WHERE (r.registro_version_id = $1::uuid OR (r.registro_version_id IS NULL AND r.id_procedimiento = $2::uuid))
       AND r.tipo_requisito = 'FINANCIERO'
       AND r.obligatorio = true
       AND r.activo = true
       AND (r.estado_homologacion = 'HOMOLOGADO' OR r.estado_homologacion IS NULL)
  `, [registroVersionId, idProcedimiento]);

  const montoEfectivo = Number(vinculo.monto_efectivo ?? vinculo.monto_proc ?? 0);
  const exigePago = reqFinancieros.length > 0 || (montoEfectivo > 0 && vinculo.intervencion_financiera === 'REQUIERE_PAGO');

  let pagoConforme = true;
  let pagoRegistrado = false;

  if (exigePago) {
    const { rows: pagosConfirmados } = await cliente.query<{ orden_pago_id: string }>(`
      SELECT orden_pago_id
        FROM sigd_tra.orden_pago
       WHERE expediente_id = $1::uuid
         AND estado = 'CONFIRMADO'
       LIMIT 1
    `, [expedienteId]);

    pagoRegistrado = pagosConfirmados.length > 0;
    if (!pagoRegistrado) {
      pagoConforme = false;
      bloqueos.push('PAGO_PENDIENTE');
    }
  }

  const puedeDerivar = requisitosConformes && pagoConforme;

  return {
    puedeDerivar,
    requisitosConformes,
    pagoConforme,
    bloqueos,
    totalRequisitosDocumentalesObligatorios: totalObligatorios,
    totalRequisitosDocumentalesConformes: totalConformes,
    montoRequerido: montoEfectivo,
    pagoRegistrado,
  };
}

export async function verificarObservacionesInternasPendientes(
  db: Pool | PoolClient,
  expedienteId: string,
  opciones?: { exigirM75?: boolean },
): Promise<{ pendientes: number }> {
  try {
    const res = await db.query<{ pendientes: string }>(
      `SELECT count(*)::text AS pendientes
         FROM sigd_rut.observacion_interna_expediente
        WHERE expediente_id = $1::uuid
          AND estado <> 'VERIFICADA_CONFORME'`,
      [expedienteId],
    );
    if (!res || !Array.isArray(res.rows)) {
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE',
        message: 'No fue posible verificar las observaciones internas pendientes del expediente.',
        detail: 'La consulta de observaciones internas devolvió un resultado inválido.',
      });
    }
    return { pendientes: Number(res.rows[0]?.pendientes ?? 0) };
  } catch (err: any) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err?.code === '42P01') {
      const exigeM75Env = opciones?.exigirM75 === true || esEntornoLaboratorioActivo();
      if (!exigeM75Env) {
        try {
          const metaRes = await db.query<{ db?: string | null; tiene_m75?: boolean }>(
            `SELECT current_database()::text AS db,
                    CASE
                      WHEN to_regclass('public.sigd_migraciones') IS NULL THEN false
                      ELSE EXISTS (
                        SELECT 1
                          FROM public.sigd_migraciones
                         WHERE nombre_script LIKE '75_%observaciones_devoluciones_internas%'
                      )
                    END AS tiene_m75`,
          );
          if (metaRes && Array.isArray(metaRes.rows)) {
            const metaRow = metaRes.rows[0];
            if (!metaRow || (metaRow.tiene_m75 !== true && metaRow.db !== 'sigd_lab')) {
              return { pendientes: 0 };
            }
          }
        } catch {
          // Si falla verificar metadatos (p. ej. transacción abortada o caída BD), fallar cerrado abajo.
        }
      }
    }
    throw new AppError({
      status: 503,
      code: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE',
      message: 'No fue posible verificar si existen observaciones internas pendientes.',
      detail:
        err instanceof Error && err.message
          ? `Error de infraestructura al consultar observaciones internas: ${err.message}`
          : 'Error de infraestructura al consultar observaciones internas.',
    });
  }
}

export interface CapacidadAccionDto {
  visible: boolean;
  habilitado: boolean;
  codigo?: string;
  motivo?: string;
  prevalidacion?: PrevalidacionArchivoDto;
}

export interface CapacidadesExpedienteDto {
  derivar: CapacidadAccionDto;
  recepcionar: CapacidadAccionDto;
  observar: CapacidadAccionDto;
  observarInterna?: CapacidadAccionDto;
  devolver?: CapacidadAccionDto;
  subsanar: CapacidadAccionDto;
  iniciarRevision: CapacidadAccionDto;
  asignar: CapacidadAccionDto;
  atender: CapacidadAccionDto;
  enviarAFirma: CapacidadAccionDto;
  resolver: CapacidadAccionDto;
  archivar: CapacidadAccionDto;
  acumular: CapacidadAccionDto;
}

const AREA_DIR_CANONICA = 'a0000000-0000-0000-0000-000000000002';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function verificarEncargaturaDespacho(
  poolOrClient: Pool | PoolClient,
  idUsuario: string,
  areaId: string,
  idPersona?: string | null,
  propagarErrores = false,
): Promise<boolean> {
  if (!areaId || !UUID_REGEX.test(areaId) || !UUID_REGEX.test(idUsuario)) {
    return false;
  }
  try {
    const res = await poolOrClient.query(
      `SELECT 1
         FROM sigd_org.responsabilidad_temporal rt
        WHERE (rt.id_usuario = $1::uuid OR ($3::uuid IS NOT NULL AND rt.id_persona = $3::uuid))
          AND rt.area_id = $2::uuid
          AND rt.estado = 'ACTIVO'
          AND rt.tipo_responsabilidad IN ('ENCARGATURA', 'DELEGACION', 'SUPLENCIA', 'DESIGNACION_ESPECIFICA')
          AND rt.vigente_desde <= now()
          AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > now())
        LIMIT 1`,
      [idUsuario, areaId, idPersona && UUID_REGEX.test(idPersona) ? idPersona : null],
    );
    return (res.rowCount ?? 0) > 0;
  } catch (err) {
    if (propagarErrores) throw err;
    return false;
  }
}

export async function tieneAsignacionActivaExpediente(
  poolOrClient: Pool | PoolClient,
  expedienteId: string,
  actorId: string,
  idPersonaActor?: string | null,
): Promise<boolean> {
  if (!UUID_REGEX.test(expedienteId) || !UUID_REGEX.test(actorId)) {
    return false;
  }
  const personaParam = idPersonaActor && UUID_REGEX.test(idPersonaActor) ? idPersonaActor : null;
  try {
    const res = await poolOrClient.query(
      `SELECT 1
         FROM sigd_rut.expediente_asignacion
        WHERE expediente_id = $1::uuid
          AND activo = true
          AND (
            id_usuario = $2::uuid
            OR ($3::uuid IS NOT NULL AND id_persona = $3::uuid)
          )
        LIMIT 1`,
      [expedienteId, actorId, personaParam],
    );
    return (res.rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function tieneCustodiaEfectiva(
  poolOrClient: Pool | PoolClient,
  actor: ActorRutaDoc,
  areaActualId: string | null | undefined,
  opcionesCustodia?: {
    permitirMesaEnAreaInicial?: boolean;
    idPersonaActor?: string | null;
    propagarErrores?: boolean;
    expedienteId?: string;
    permitirAsignadoIndividual?: boolean;
  },
): Promise<boolean> {
  if (actor.unidadOrganicaId && areaActualId && actor.unidadOrganicaId === areaActualId) {
    return true;
  }
  if (
    opcionesCustodia?.permitirMesaEnAreaInicial &&
    actor.roles.includes('MESA_PARTES') &&
    (!areaActualId ||
      areaActualId === AREA_DIR_CANONICA ||
      areaActualId === 'DIR' ||
      areaActualId === 'Mesa de Partes')
  ) {
    return true;
  }
  if (areaActualId) {
    const tieneEncargatura = await verificarEncargaturaDespacho(
      poolOrClient,
      actor.id,
      areaActualId,
      opcionesCustodia?.idPersonaActor,
      Boolean(opcionesCustodia?.propagarErrores),
    );
    if (tieneEncargatura) {
      return true;
    }
  }
  if (
    opcionesCustodia?.permitirAsignadoIndividual &&
    opcionesCustodia.expedienteId &&
    actor.roles.some((r) => ['ESPECIALISTA', 'SECRETARIO'].includes(r))
  ) {
    return tieneAsignacionActivaExpediente(
      poolOrClient,
      opcionesCustodia.expedienteId,
      actor.id,
      opcionesCustodia.idPersonaActor,
    );
  }
  return false;
}

/**
 * Verifica si el actor posee facultad explícita de derivación para el área dada.
 * DIRECTOR, SECRETARIO y MESA_PARTES poseen facultad por rol de despacho/recepción.
 * ESPECIALISTA requiere perfil operativo con EXPEDIENTE_DERIVAR o DELEGACION vigente
 * de tipo DERIVACION/TODAS; pertenecer al área NO otorga facultad de derivación por sí solo.
 */
export async function verificarFacultadDerivacion(
  db: Pool | PoolClient,
  actor: ActorRutaDoc,
  areaActualId: string | null | undefined,
  idPersonaActor?: string | null,
): Promise<boolean> {
  const roles = actor.roles ?? [];
  if (roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES'].includes(r))) {
    return true;
  }
  if (!roles.includes('ESPECIALISTA')) {
    return false;
  }
  if (!UUID_REGEX.test(actor.id)) {
    return false;
  }

  const areaParam = areaActualId && UUID_REGEX.test(areaActualId) ? areaActualId : null;
  const personaParam = idPersonaActor && UUID_REGEX.test(idPersonaActor) ? idPersonaActor : null;

  try {
    const resPerfil = await db.query(
      `SELECT 1
         FROM sigd_org.asignacion_perfil_operativo ap
         JOIN sigd_org.perfil_operativo p ON p.perfil_id = ap.perfil_id
         JOIN sigd_org.perfil_permiso pp ON pp.perfil_id = p.perfil_id
         JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = pp.permiso_id
        WHERE ap.id_usuario = $1::uuid
          AND ap.estado = 'ACTIVO'
          AND p.vigente = TRUE
          AND ap.vigente_desde <= now()
          AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
          AND ps.codigo = 'EXPEDIENTE_DERIVAR'
          AND (ap.scope = 'INSTITUCIONAL' OR $2::uuid IS NULL OR ap.area_id = $2::uuid)
        LIMIT 1`,
      [actor.id, areaParam],
    );
    if ((resPerfil.rowCount ?? 0) > 0) {
      return true;
    }

    const resDelegacion = await db.query(
      `SELECT 1
         FROM sigd_org.responsabilidad_temporal rt
        WHERE (rt.id_usuario = $1::uuid OR ($3::uuid IS NOT NULL AND rt.id_persona = $3::uuid))
          AND rt.estado = 'ACTIVO'
          AND rt.tipo_responsabilidad = 'DELEGACION'
          AND rt.vigente_desde <= now()
          AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > now())
          AND UPPER(COALESCE(rt.alcance->>'tipoActuacion', '')) IN ('DERIVACION', 'TODAS')
          AND ($2::uuid IS NULL OR rt.area_id = $2::uuid)
        LIMIT 1`,
      [actor.id, areaParam, personaParam],
    );
    return (resDelegacion.rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function evaluarCapacidadesExpediente(
  db: Pool | PoolClient,
  expedienteId: string,
  actor: ActorRutaDoc,
  contextoOperacion: 'INSTITUCIONAL' | 'PERSONAL',
  precalculados?: {
    estadoActual?: string;
    areaActualId?: string | null;
    solicitanteId?: string | null;
    elegibilidad?: Awaited<ReturnType<typeof evaluarElegibilidadDerivacion>> | null;
    etapaTecnica?: EstadoEtapaTecnicaExpediente | null;
  },
): Promise<CapacidadesExpedienteDto> {
  const resExp = await db.query<{
    solicitante_id: string | null;
    estado_actual: string;
    area_actual_id: string | null;
  }>(
    `SELECT e.solicitante_id::text AS solicitante_id,
            COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
            COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_actual_id
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid`,
    [expedienteId],
  );

  const rowExp = resExp.rows?.[0];
  const estadoActual = rowExp?.estado_actual ?? precalculados?.estadoActual ?? 'REGISTRADO';
  const areaActualId = rowExp?.area_actual_id ?? precalculados?.areaActualId ?? null;
  const solicitanteId = rowExp?.solicitante_id ?? precalculados?.solicitanteId ?? null;

  let idPersonaActor = actor.idPersona ?? null;
  if (!idPersonaActor) {
    const resPer = await db
      .query<{ id_persona: string | null }>(
        'SELECT id_persona::text AS id_persona FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid',
        [actor.id],
      )
      .catch(() => ({ rows: [] as Array<{ id_persona: string | null }> }));
    idPersonaActor = resPer.rows[0]?.id_persona ?? null;
  }

  const elegibilidad =
    precalculados?.elegibilidad ??
    (await evaluarElegibilidadDerivacion(db, expedienteId).catch(() => null));
  const etapa =
    precalculados?.etapaTecnica ??
    (await consultarEstadoEtapaTecnicaTupa(db, expedienteId).catch(() => null));

  const resAsig = await db
    .query<{ id_usuario: string | null; id_persona: string | null }>(
      `SELECT id_usuario::text AS id_usuario, id_persona::text AS id_persona
         FROM sigd_rut.expediente_asignacion
        WHERE expediente_id = $1::uuid AND activo = true
        ORDER BY asignado_en DESC
        LIMIT 1`,
      [expedienteId],
    )
    .catch(() => ({ rows: [] as Array<{ id_usuario: string | null; id_persona: string | null }> }));
  const asignacionActiva = resAsig.rows[0] ?? null;

  let tieneEncargaturaArea = false;
  const uuidRegexCap = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (areaActualId && uuidRegexCap.test(areaActualId) && uuidRegexCap.test(actor.id)) {
    const resEnc = await db
      .query(
        `SELECT 1
           FROM sigd_org.responsabilidad_temporal rt
          WHERE (rt.id_usuario = $1::uuid OR ($3::uuid IS NOT NULL AND rt.id_persona = $3::uuid))
            AND rt.area_id = $2::uuid
            AND rt.estado = 'ACTIVO'
            AND rt.tipo_responsabilidad IN ('ENCARGATURA', 'DELEGACION', 'SUPLENCIA', 'DESIGNACION_ESPECIFICA')
            AND rt.vigente_desde <= now()
            AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > now())
          LIMIT 1`,
        [actor.id, areaActualId, idPersonaActor && uuidRegexCap.test(idPersonaActor) ? idPersonaActor : null],
      )
      .catch(() => ({ rowCount: 0 }));
    tieneEncargaturaArea = (resEnc.rowCount ?? 0) > 0;
  }

  const roles = actor.roles ?? [];
  const rolesNoAdmin = roles.filter((r) => r !== 'ADMINISTRADOR' && r !== 'SUPERADMINISTRADOR');
  const facultadFirma = await verificarFacultadFirma(db as Pool, actor.id, rolesNoAdmin).catch(() => ({
    puedeFirmar: rolesNoAdmin.includes('DIRECTOR'),
    roles: rolesNoAdmin,
    facultadGlobal: rolesNoAdmin.includes('DIRECTOR'),
    tiposAutorizados: [] as string[],
    motivo: null as string | null,
  }));

  const rolesNegocio = ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES'];
  const esContextoPersonal =
    contextoOperacion === 'PERSONAL' ||
    (roles.some((r) => ['CIUDADANO', 'ESTUDIANTE'].includes(r)) &&
      !roles.some((r) => [...rolesNegocio, 'ADMINISTRADOR', 'SUPERADMINISTRADOR', 'TESORERIA'].includes(r)));
  const esTitular = Boolean(
    solicitanteId &&
      ((idPersonaActor && idPersonaActor === solicitanteId) || actor.id === solicitanteId),
  );
  const esSoloAdminTecnico =
    roles.some((r) => ['ADMINISTRADOR', 'SUPERADMINISTRADOR'].includes(r)) &&
    !roles.some((r) => rolesNegocio.includes(r));
  const esSoloTesoreria =
    roles.includes('TESORERIA') && !roles.some((r) => rolesNegocio.includes(r));

  const tieneCustodiaArea = Boolean(
    (actor.unidadOrganicaId && areaActualId && actor.unidadOrganicaId === areaActualId) ||
      tieneEncargaturaArea,
  );
  const enAreaMesaODir = Boolean(
    !areaActualId || areaActualId === AREA_DIR_CANONICA || areaActualId === 'DIR' || areaActualId === 'Mesa de Partes',
  );
  const tieneCustodiaMesaIntake = roles.includes('MESA_PARTES') && enAreaMesaODir;

  const requiereEvaluacionTecnica = Boolean(etapa?.requiereEvaluacionTecnica);
  const atencionTecnicaYaCompletada = Boolean(etapa?.requiereEvaluacionTecnica && etapa.completada);
  const estaEnAreaTecnica = Boolean(
    requiereEvaluacionTecnica && areaActualId && etapa?.areaResponsableId && areaActualId === etapa.areaResponsableId,
  );
  const esUsuarioAsignado = Boolean(
    asignacionActiva &&
      ((asignacionActiva.id_usuario && asignacionActiva.id_usuario === actor.id) ||
        (idPersonaActor && asignacionActiva.id_persona && asignacionActiva.id_persona === idPersonaActor)),
  );

  const requisitosConformes = elegibilidad ? elegibilidad.requisitosConformes : true;
  const pagoConforme = elegibilidad ? elegibilidad.pagoConforme : true;

  const motivoNoOperativo = (permisoFallback: string): { codigo: string; motivo: string } => {
    if (esTitular) {
      return {
        codigo: 'CONFLICTO_INTERES_EXPEDIENTE_PROPIO',
        motivo: 'Autoatención no permitida en expedientes propios. No cuenta con permisos para operar este expediente.',
      };
    }
    if (esContextoPersonal) {
      return {
        codigo: 'CONTEXTO_PERSONAL_SIN_FACULTADES_INSTITUCIONALES',
        motivo: 'Cambie al contexto Institucional para operar este expediente. No cuenta con permisos en este contexto.',
      };
    }
    if (esSoloAdminTecnico) {
      return {
        codigo: 'PODER_TECNICO_SIN_AUTORIDAD_NEGOCIO',
        motivo: 'El perfil técnico administra la plataforma y no otorga facultades sustantivas de tramitación.',
      };
    }
    if (esSoloTesoreria) {
      return {
        codigo: 'ROL_FINANCIERO_SIN_FACULTAD_DOCUMENTAL',
        motivo: 'El rol TESORERIA únicamente gestiona cobros y recibos, sin custodia documental.',
      };
    }
    return { codigo: 'SIN_FACULTAD', motivo: permisoFallback };
  };

  const esTesoreriaResponsableTupa = Boolean(
    esSoloTesoreria &&
      actor.unidadOrganicaId &&
      areaActualId &&
      actor.unidadOrganicaId === areaActualId &&
      etapa?.areaResponsableId &&
      etapa.areaResponsableId === areaActualId,
  );
  const puedeBaseInstitucional =
    !esContextoPersonal &&
    !esTitular &&
    !esSoloAdminTecnico &&
    (!esSoloTesoreria || esTesoreriaResponsableTupa);
  const tieneRolOperativo = roles.some((r) => rolesNegocio.includes(r)) || esTesoreriaResponsableTupa;
  const esEstadoConcluido = estadoActual === 'RESUELTO' || estadoActual === 'ARCHIVADO';

  // 1. DERIVAR (oculta en estados concluidos RESUELTO / ARCHIVADO)
  const facultadDerivar = puedeBaseInstitucional && tieneRolOperativo;
  const tieneFacultadDerivacion =
    facultadDerivar &&
    (esTesoreriaResponsableTupa ||
      (await verificarFacultadDerivacion(db, actor, areaActualId, idPersonaActor)));
  const custodiaDerivar =
    tieneCustodiaArea || (estadoActual === 'REGISTRADO' && tieneCustodiaMesaIntake);
  const estadoDerivarOk = ['REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'DERIVADO', 'EN_REVISION'].includes(estadoActual);
  const derivar: CapacidadAccionDto = esEstadoConcluido
    ? {
        visible: false,
        habilitado: false,
        codigo: 'ESTADO_CONCLUIDO',
        motivo:
          estadoActual === 'ARCHIVADO'
            ? 'El expediente se encuentra archivado y no admite derivaciones.'
            : 'El expediente ya fue resuelto y no admite derivaciones ordinarias.',
      }
    : !facultadDerivar
    ? { visible: esContextoPersonal || esTitular, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para derivar este expediente.') }
    : !tieneFacultadDerivacion
      ? {
          visible: false,
          habilitado: false,
          codigo: 'SIN_FACULTAD_DERIVACION',
          motivo: 'El rol ESPECIALISTA no posee facultad explícita ni delegación vigente para derivar este expediente.',
        }
      : !custodiaDerivar
        ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No pertenece al área de custodia actual para derivar este expediente.' }
        : !estadoDerivarOk
        ? {
            visible: true,
            habilitado: false,
            codigo: 'ESTADO_INVALIDO',
            motivo:
              estadoActual === 'SUBSANADO'
                ? 'El expediente se encuentra subsanado. Debe iniciar formalmente la revisión antes de poder derivarlo.'
                : `No es posible derivar un expediente en estado ${estadoActual}.`,
          }
        : !requisitosConformes
          ? { visible: true, habilitado: false, codigo: 'REQUISITOS_DOCUMENTALES_PENDIENTES', motivo: 'Faltan requisitos documentales obligatorios por validar o conformar.' }
          : !pagoConforme
            ? { visible: true, habilitado: false, codigo: 'PAGO_PENDIENTE', motivo: 'El expediente requiere pago confirmado en Tesorería antes de continuar.' }
            : { visible: true, habilitado: true, motivo: 'Derivar el expediente hacia otra unidad orgánica para su atención.' };

  // 2. RECEPCIONAR (solo aplica en DERIVADO, nunca en RESUELTO / ARCHIVADO)
  const recepcionar: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya se encuentra concluido.' }
    : !facultadDerivar
    ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para recepcionar este expediente.') }
    : !tieneCustodiaArea
      ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'Solo personal del área de custodia puede recepcionar el expediente.' }
      : estadoActual !== 'DERIVADO'
        ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se pueden recepcionar expedientes en estado DERIVADO.' }
        : { visible: true, habilitado: true, motivo: 'Confirmar recepción formal en el área.' };

  // 3. OBSERVAR (oculta en RESUELTO / ARCHIVADO)
  const custodiaObservar = tieneCustodiaArea || (estadoActual === 'EN_CALIFICACION' && tieneCustodiaMesaIntake);
  const observar: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente concluido no admite observaciones.' }
    : !facultadDerivar
    ? { visible: esContextoPersonal || esTitular, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para observar este expediente.') }
    : !custodiaObservar
      ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No tiene custodia activa en el área para registrar observaciones.' }
      : !['EN_CALIFICACION', 'EN_REVISION'].includes(estadoActual)
        ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se pueden observar expedientes en estado EN_CALIFICACION o EN_REVISION.' }
        : { visible: true, habilitado: true, motivo: 'Registrar pliego de observaciones formales para el administrado.' };

  // 4. SUBSANAR (oculta en RESUELTO / ARCHIVADO)
  const facultadSubsanar =
    esTitular || (!esContextoPersonal && roles.includes('MESA_PARTES') && tieneCustodiaMesaIntake);
  const subsanar: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya concluyó.' }
    : !facultadSubsanar
    ? { visible: false, habilitado: false, codigo: 'SIN_FACULTAD_SUBSANACION', motivo: 'Solo el titular administrado o personal de Mesa de Partes puede subsanar el expediente.' }
    : estadoActual !== 'OBSERVADO'
      ? { visible: estadoActual === 'OBSERVADO', habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se pueden subsanar expedientes en estado OBSERVADO.' }
      : { visible: true, habilitado: true, motivo: 'Registrar la corrección y subsanación de las observaciones.' };

  // 5. INICIAR REVISIÓN (oculta salvo estado SUBSANADO)
  const custodiaIniciarRev = tieneCustodiaArea || tieneCustodiaMesaIntake;
  const iniciarRevision: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya concluyó.' }
    : !facultadDerivar
    ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para iniciar revisión.') }
    : !custodiaIniciarRev
      ? { visible: estadoActual === 'SUBSANADO', habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No cuenta con custodia en el área para iniciar revisión.' }
      : estadoActual !== 'SUBSANADO'
        ? { visible: false, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se puede iniciar revisión cuando el expediente está SUBSANADO.' }
        : { visible: true, habilitado: true, motivo: 'Iniciar revisión formal tras subsanación.' };

  // 6. ASIGNAR (oculta en RESUELTO / ARCHIVADO)
  const facultadAsignarRol =
    roles.includes('SECRETARIO') || (roles.includes('DIRECTOR') && tieneEncargaturaArea);
  const puedeAsignarBase = puedeBaseInstitucional && facultadAsignarRol;
  const asignar: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'Un expediente concluido no admite nuevas asignaciones.' }
    : !facultadAsignarRol
    ? { visible: false, habilitado: false, codigo: 'SIN_FACULTAD_ASIGNACION', motivo: 'Solo el Secretario del área con custodia o funcionario con encargatura vigente posee facultades para asignar especialistas.' }
    : !puedeAsignarBase
      ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para asignar especialistas.') }
      : !tieneCustodiaArea
        ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'El expediente está en custodia de otra área.' }
        : estadoActual !== 'EN_REVISION'
          ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se pueden asignar especialistas en estado EN_REVISION.' }
          : requiereEvaluacionTecnica && !estaEnAreaTecnica
            ? { visible: true, habilitado: false, codigo: 'AREA_TECNICA_REQUERIDA', motivo: 'La asignación corresponde al área responsable una vez derivado el expediente.' }
            : { visible: true, habilitado: true, motivo: 'Asignar expediente a un especialista o responsable técnico del área.' };

  // 7. ATENDER (Dictamen técnico; oculta en RESUELTO / ARCHIVADO)
  const rolAtencionSecretarioUnitario = Boolean(
    requiereEvaluacionTecnica &&
      roles.includes('SECRETARIO') &&
      !roles.includes('ESPECIALISTA') &&
      estaEnAreaTecnica &&
      (!asignacionActiva || esUsuarioAsignado),
  );
  const rolAtencionTecnica = Boolean(
    requiereEvaluacionTecnica &&
      (roles.includes('ESPECIALISTA') || esTesoreriaResponsableTupa || rolAtencionSecretarioUnitario),
  );
  const puedeAtenderBase = puedeBaseInstitucional && rolAtencionTecnica;
  const exigeAsignacionIndividual =
    roles.includes('ESPECIALISTA') &&
    !roles.includes('SECRETARIO') &&
    !esTesoreriaResponsableTupa;
  const tieneCustodiaAtencion = Boolean(
    tieneCustodiaArea ||
      (esUsuarioAsignado && (roles.includes('ESPECIALISTA') || roles.includes('SECRETARIO'))),
  );
  const atender: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya se encuentra concluido.' }
    : !rolAtencionTecnica
    ? {
        visible: false,
        habilitado: false,
        codigo: roles.includes('DIRECTOR') ? 'DIRECTOR_SIN_FACULTAD_DICTAMEN' : 'ROL_SIN_FACULTAD_ATENCION',
        motivo: !requiereEvaluacionTecnica
          ? 'Este procedimiento no requiere dictamen técnico intermedio; eleve directamente a Dirección con Enviar a Firma.'
          : 'El dictamen técnico corresponde al especialista o responsable de la unidad técnica TUPA.',
      }
    : !puedeAtenderBase
      ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para atender este expediente.') }
      : !tieneCustodiaAtencion
        ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No cuenta con custodia ni asignación vigente para atender el expediente.' }
        : estadoActual !== 'EN_REVISION'
          ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se puede registrar dictamen técnico cuando el expediente se encuentra EN_REVISION.' }
          : !estaEnAreaTecnica
            ? { visible: true, habilitado: false, codigo: 'AREA_TECNICA_REQUERIDA', motivo: 'El dictamen técnico debe registrarse en la unidad técnica responsable.' }
            : atencionTecnicaYaCompletada
              ? { visible: true, habilitado: false, codigo: 'ETAPA_COMPLETADA', motivo: 'El dictamen de atención técnica ya fue registrado; proceda con Enviar a Firma.' }
              : exigeAsignacionIndividual && !esUsuarioAsignado
                ? {
                    visible: true,
                    habilitado: false,
                    codigo: 'EXPEDIENTE_NO_ASIGNADO_AL_ESPECIALISTA',
                    motivo: asignacionActiva
                      ? 'El expediente se encuentra asignado a otro especialista.'
                      : 'El expediente aún no ha sido asignado formalmente para su atención técnica.',
                  }
                : asignacionActiva && !esUsuarioAsignado
                  ? {
                      visible: true,
                      habilitado: false,
                      codigo: 'EXPEDIENTE_NO_ASIGNADO_AL_ESPECIALISTA',
                      motivo: 'El expediente se encuentra asignado a otro responsable.',
                    }
                  : { visible: true, habilitado: true, motivo: 'Registrar dictamen e informe de atención técnica del expediente.' };

  // 8. ENVIAR A FIRMA (oculta en RESUELTO / ARCHIVADO)
  let obsInternasPendientes = 0;
  let verificacionObsInternasError = false;
  try {
    ({ pendientes: obsInternasPendientes } = await verificarObservacionesInternasPendientes(db, expedienteId));
  } catch {
    verificacionObsInternasError = true;
  }
  const resIngresoPrevio =
    areaActualId && UUID_REGEX.test(areaActualId)
      ? await db
          .query<{ tiene_remitente: boolean }>(
            `SELECT EXISTS (
               SELECT 1
                 FROM sigd_rut.movimiento_tramite mt
                WHERE mt.expediente_id = $1::uuid
                  AND mt.evento = 'DERIVACION'
                  AND mt.datos->>'areaId' = $2
                  AND NULLIF(mt.datos->>'areaOrigenId', '') IS NOT NULL
                  AND mt.datos->>'areaOrigenId' <> $2
             ) AS tiene_remitente`,
            [expedienteId, areaActualId],
          )
          .catch(() => ({ rows: [{ tiene_remitente: false }] }))
      : { rows: [{ tiene_remitente: false }] };
  const tieneRemitenteParaDevolucion = Boolean(resIngresoPrevio?.rows?.[0]?.tiene_remitente);

  const observarInterna: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente concluido no admite observaciones internas.' }
    : !facultadDerivar
    ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con rol operativo para registrar observaciones internas.') }
    : !custodiaObservar
      ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No cuenta con custodia vigente para registrar observaciones internas.' }
      : !['EN_CALIFICACION', 'EN_REVISION'].includes(estadoActual)
        ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se permiten observaciones internas cuando el expediente está EN_CALIFICACION o EN_REVISION.' }
        : { visible: true, habilitado: true, motivo: 'Registrar observación interna dirigida a otra unidad participante del expediente.' };

  const devolver: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente concluido no admite devoluciones internas.' }
    : !facultadDerivar
    ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con permisos operativos para devolver expedientes.') }
    : !tieneFacultadDerivacion
      ? { visible: true, habilitado: false, codigo: 'SIN_FACULTAD_DERIVACION', motivo: 'No posee facultad explícita ni delegación vigente para devolver este expediente.' }
      : !tieneCustodiaArea
        ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'Solo personal del área en custodia vigente puede devolver el expediente.' }
        : !['EN_CALIFICACION', 'EN_REVISION'].includes(estadoActual)
          ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'El expediente debe estar recepcionado EN_REVISION o EN_CALIFICACION para devolverse internamente.' }
          : !tieneRemitenteParaDevolucion
            ? { visible: true, habilitado: false, codigo: 'DEVOLUCION_SIN_ORIGEN_PREVIO', motivo: 'No existe unidad remitente previa en la ruta actual para ejecutar devolución.' }
            : { visible: true, habilitado: true, motivo: 'Ejecutar devolución formal controlada hacia la unidad remitente inmediata.' };

  const facultadDespachoRol =
    roles.some((r) => ['SECRETARIO', 'DIRECTOR'].includes(r)) || esTesoreriaResponsableTupa;
  const puedeDespachoBase = puedeBaseInstitucional && facultadDespachoRol;
  const enviarAFirma: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya se encuentra resuelto o archivado.' }
    : !facultadDespachoRol
    ? {
        visible: false,
        habilitado: false,
        codigo: roles.includes('ESPECIALISTA') ? 'ESPECIALISTA_NO_PUEDE_ELEVAR_A_FIRMA' : 'SIN_FACULTAD_DESPACHO_FIRMA',
        motivo: 'Solo Secretaría o Dirección del área con custodia posee facultad de despacho para elevar a firma.',
      }
    : !puedeDespachoBase
      ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con facultades de despacho para elevar a firma.') }
      : !tieneCustodiaArea
        ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No pertenece al área de custodia para elevar este expediente a firma.' }
        : estadoActual !== 'EN_REVISION'
          ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se puede enviar a firma cuando el expediente se encuentra EN_REVISION.' }
          : verificacionObsInternasError
            ? { visible: true, habilitado: false, codigo: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE', motivo: 'No fue posible verificar las observaciones internas pendientes del expediente.' }
            : obsInternasPendientes > 0
            ? { visible: true, habilitado: false, codigo: 'OBSERVACION_INTERNA_PENDIENTE', motivo: `Existen ${obsInternasPendientes} observación(es) interna(s) pendiente(s) de verificación conforme antes de elevar a firma.` }
            : requiereEvaluacionTecnica && !atencionTecnicaYaCompletada
              ? { visible: true, habilitado: false, codigo: 'ATENCION_TECNICA_REQUERIDA', motivo: 'Requiere asignación formal y dictamen técnico previo antes de elevar a Dirección.' }
              : { visible: true, habilitado: true, motivo: 'Elevar expediente evaluado a Despacho de Dirección para suscripción formal.' };

  // 9. RESOLVER CON FIRMA (oculta en RESUELTO / ARCHIVADO)
  const facultadResolverRol = facultadFirma.puedeFirmar;
  const puedeResolverBase = puedeBaseInstitucional && facultadResolverRol;
  const resolver: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya cuenta con decisión final.' }
    : !facultadResolverRol
    ? { visible: false, habilitado: false, codigo: 'SIN_FACULTAD_RESOLUTIVA', motivo: 'Acceso reservado a autoridad directiva con facultad de firma.' }
    : !puedeResolverBase
      ? { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con facultades resolutivas institucionales.') }
      : !tieneCustodiaArea
        ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'La resolución requiere custodia activa del área resolutiva.' }
        : verificacionObsInternasError
          ? { visible: true, habilitado: false, codigo: 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE', motivo: 'No fue posible verificar las observaciones internas pendientes del expediente.' }
          : obsInternasPendientes > 0
          ? { visible: true, habilitado: false, codigo: 'OBSERVACION_INTERNA_PENDIENTE', motivo: `Existen ${obsInternasPendientes} observación(es) interna(s) pendiente(s) de verificación conforme.` }
          : requiereEvaluacionTecnica && !atencionTecnicaYaCompletada
            ? { visible: true, habilitado: false, codigo: 'ATENCION_TECNICA_REQUERIDA', motivo: 'Falta asignación formal y dictamen técnico de la unidad responsable antes de resolver.' }
          : estadoActual !== 'EN_FIRMA'
            ? { visible: true, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se pueden resolver expedientes en estado EN_FIRMA.' }
            : { visible: true, habilitado: true, motivo: 'Emitir acto resolutivo formal suscrito y notificar a Casilla Electrónica.' };

  // 10. ARCHIVAR (visible únicamente en RESUELTO si hay facultad; oculta en ARCHIVADO; prevalidación fail-closed)
  const facultadArchivarRol = roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'MESA_PARTES'].includes(r));
  const puedeArchivarBase = puedeBaseInstitucional && facultadArchivarRol;
  const custodiaArchivar = tieneCustodiaArea || tieneCustodiaMesaIntake;
  let archivar: CapacidadAccionDto;
  if (estadoActual === 'ARCHIVADO') {
    archivar = { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'El expediente ya se encuentra archivado en historial inmutable.' };
  } else if (!facultadArchivarRol) {
    archivar = { visible: false, habilitado: false, codigo: 'SIN_FACULTAD_ARCHIVO', motivo: 'El rol activo no posee facultades para el archivado formal.' };
  } else if (!puedeArchivarBase) {
    archivar = { visible: false, habilitado: false, ...motivoNoOperativo('No cuenta con facultades para archivar el expediente.') };
  } else if (!custodiaArchivar) {
    archivar = { visible: estadoActual === 'RESUELTO', habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No tiene custodia sobre el área actual del expediente para archivarlo.' };
  } else if (estadoActual !== 'RESUELTO') {
    archivar = { visible: false, habilitado: false, codigo: 'ESTADO_INVALIDO', motivo: 'Solo se pueden archivar expedientes en estado RESUELTO.' };
  } else {
    try {
      const prevArchivo = await prevalidacionArchivo(db, {
        expedienteId,
        actor,
        contextoOperacion,
        idPersonaActor,
      });
      archivar = prevArchivo.elegible
        ? {
            visible: true,
            habilitado: true,
            motivo: 'Prevalidación completada: expediente apto para inventario físico y archivo.',
            prevalidacion: prevArchivo,
          }
        : {
            visible: true,
            habilitado: false,
            codigo: prevArchivo.codigoBloqueoPrincipal ?? 'PREVALIDACION_ARCHIVO_BLOQUEADA',
            motivo:
              prevArchivo.motivoBloqueoPrincipal ??
              'El expediente presenta condiciones pendientes o no verificables para ser archivado.',
            prevalidacion: prevArchivo,
          };
    } catch {
      archivar = {
        visible: true,
        habilitado: false,
        codigo: 'PREVALIDACION_ARCHIVO_NO_DISPONIBLE',
        motivo: 'No fue posible ejecutar la prevalidación segura de archivamiento.',
      };
    }
  }

  // 11. ACUMULAR (oculta en RESUELTO / ARCHIVADO)
  const custodiaAcumular = tieneCustodiaArea || tieneCustodiaMesaIntake;
  const acumular: CapacidadAccionDto = esEstadoConcluido
    ? { visible: false, habilitado: false, codigo: 'ESTADO_CONCLUIDO', motivo: 'Los expedientes resueltos o archivados no admiten acumulación.' }
    : !facultadDerivar
    ? { visible: esContextoPersonal || esTitular, habilitado: false, ...motivoNoOperativo('No cuenta con permisos para acumular este expediente.') }
    : !custodiaAcumular
      ? { visible: true, habilitado: false, codigo: 'BOLA_VIOLATION_CUSTODIA_AJENA', motivo: 'No pertenece al área de custodia para acumular este expediente.' }
      : { visible: true, habilitado: true, motivo: 'Acumular expedientes conexos bajo este expediente principal (Art. 160 LPAG).' };

  return {
    derivar,
    recepcionar,
    observar,
    observarInterna,
    devolver,
    subsanar,
    iniciarRevision,
    asignar,
    atender,
    enviarAFirma,
    resolver,
    archivar,
    acumular,
  };
}
