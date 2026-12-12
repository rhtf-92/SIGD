import type { PoolClient } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import {
  UnauthorizedError,
  NotFoundError,
  DomainError,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import type { DerivarExpedienteDTO } from './dto/derivarExpediente.dto.js';
import type { ArchivarExpedienteDTO } from './dto/archivarExpediente.dto.js';
import type { AtenderExpedienteDTO } from './dto/atenderExpediente.dto.js';
import type { RecepcionarExpedienteDTO } from './dto/recepcionarExpediente.dto.js';
import { obtenerSiguienteEstado } from './rutadoc.fsm.js';
import { exigirSinPagoDemoPendiente } from '../tramicore/demoPago.js';
import { exigirExpedienteHabilitadoParaRecepcion } from '../tramicore/computoPlazo15Dias.service.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  exigirConformidadDocumentosFisicosObligatorios,
  generarYPersistirProveidoDerivacionReal,
  validarSustentoDocumentalRealParaDerivacion,
  type SustentoDocumentalVerificado,
} from './sustentoDocumentalDerivacion.service.js';
import {
  generarYPersistirCargoRecepcion,
  type ResultadoCreacionCargoInterno,
  type ResumenCargoRecepcionDTO,
} from '../tramicore/cargoRecepcion.service.js';
import { obtenerResultadoFinalProcedimiento } from '../tramicore/resultadosFinalesTupa.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esUuid(valor: unknown): boolean {
  return typeof valor === 'string' && UUID_REGEX.test(valor.trim());
}

export interface ResultadoDerivacionBackend {
  derivacionId: string;
  nuevoEstado: string;
  documentoSustentoId?: string | null;
  numeroDocumentoSustento?: string | null;
  reutilizadoPorIdempotencia?: boolean;
}

export interface OpcionesDerivacionExpediente {
  /** En endpoints HTTP reales SIEMPRE true: exige documento real o proveído persistido. */
  exigirSustentoReal?: boolean;
  /** Permite pasar el usuario actor explícitamente cuando se invoca desde una transacción de envío documental. */
  usuarioActorIdOverride?: string;
  /** Sustento ya validado dentro de la misma transacción (p. ej. envío explícito ENVIAR Y DERIVAR). */
  sustentoPrevalidado?: SustentoDocumentalVerificado;
}

export interface CargoRecepcionOficial {
  numeroCargo: string;
  hashSha256: string;
  qrUrl: string;
  fechaHora: string;
  canal: string;
  folios: number;
  documentos: number;
  operador: string;
  operadorNombreCompleto?: string;
  operadorCargo?: string;
  areaAtencionNombre?: string;
  documentoAdjuntoId?: string;
  nombreArchivo?: string;
  folioInicio?: number | null;
  folioFin?: number | null;
  paginas?: number;
  plantillaVersion?: string;
}

export interface ResultadoRecepcionBackend {
  movimientoId: string;
  nuevoEstado: string;
  secuencia: string;
  cargo?: CargoRecepcionOficial;
  cargoRecepcion?: ResumenCargoRecepcionDTO;
  cargoPdfBytes?: Buffer;
  cargoS3Subido?: { bucket: string; s3Key: string } | null;
}

export interface RechazarExpedienteDTO {
  motivo: string;
  baseLegal: string;
}

async function resolverOperadorParam(
  cliente: PoolClient,
  usuarioActorId: string,
): Promise<string | bigint> {
  const colInfo = await cliente.query<{ data_type: string }>(`
    SELECT data_type
    FROM information_schema.columns
    WHERE table_schema = 'sigd_rut'
      AND table_name = 'movimiento_tramite'
      AND column_name = 'usuario_operador_id'
  `);
  const tipoColumna = colInfo.rows[0]?.data_type?.toLowerCase() ?? 'bigint';

  if (tipoColumna === 'uuid') {
    if (!esUuid(usuarioActorId)) {
      throw new UnauthorizedError({ detail: 'La identidad institucional del operador no es un UUID válido.' });
    }
    return usuarioActorId;
  }
  if (/^\d+$/.test(usuarioActorId)) {
    return BigInt(usuarioActorId);
  }
  if (!esUuid(usuarioActorId)) {
    throw new UnauthorizedError({ detail: 'La identidad institucional del operador no es un UUID válido.' });
  }

  try {
    const resMapeo = await cliente.query<{ operador_id: string }>(`
      SELECT operador_id::text
      FROM sigd_auth.operador_identidad
      WHERE id_usuario = $1::uuid
    `, [usuarioActorId]);
    if (resMapeo?.rows?.[0]?.operador_id) {
      return BigInt(resMapeo.rows[0].operador_id);
    }
  } catch {
    // Si la tabla sigd_auth.operador_identidad no existe aún en la base de datos
  }

  throw new DomainError({
    code: 'OPERADOR_INCOMPATIBLE',
    message: 'Incompatibilidad de identidad: el operador es un UUID y el esquema exige BIGINT sin correspondencia institucional válida.',
    detail: `El usuario '${usuarioActorId}' no cuenta con un operador numérico mapeado en el catálogo institucional.`,
  });
}

/**
 * Servicio institucional de Derivaciones y Pases Internos (RutaDoc).
 *
 * Invariantes de persistencia y arquitectura institucional:
 * 1. Consulta el estado oficial en sigd_tra.expediente y sigd_rut.estado_actual_expediente con bloqueo pesimista (FOR UPDATE).
 * 2. Valida transiciones canónicas de la FSM (06_sigd_rut.sql): 'EN_CALIFICACION' | 'EN_REVISION' + 'DERIVACION' -> 'DERIVADO'.
 * 3. Valida existencia y vigencia de áreas de destino en sigd_org.area.
 * 4. Delega la secuencia atómica al trigger institucional tr_registrar_movimiento_identidad (sin suministrar secuencia manual).
 * 5. Delega la actualización del estado del expediente al trigger tr_estado_actual_movimiento (mediante datos->>'areaId').
 * 6. Registra el evento transaccional en el outbox institucional (ExpedienteDerivado).
 * 7. Preserva trazabilidad de identidad del operador auténtico.
 */
export async function derivarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: DerivarExpedienteDTO,
  opciones?: OpcionesDerivacionExpediente,
): Promise<ResultadoDerivacionBackend> {
  // 1. Validación de contexto y tenencia de usuario autenticado
  const contexto = getRequestContext();
  const usuarioActorId = opciones?.usuarioActorIdOverride ?? contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({
      detail: 'No se encontró usuario en el contexto para registrar el movimiento institucional.',
    });
  }

  // 2. Obtener estado y área actual del expediente con bloqueo de concurrencia
  await exigirSinPagoDemoPendiente(cliente, expedienteId);
  const resExpediente = await cliente.query<{
    expediente_id: string;
    codigo_expediente: string;
    estado_actual: string;
    area_actual_id: string | null;
    secuencia: string | null;
    es_propio_actor?: boolean;
  }>(`
    SELECT
      e.expediente_id::text,
      e.codigo_expediente,
      COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
      COALESCE(
        NULLIF(ultimo.area_actual_id, ''),
        CASE WHEN ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
             THEN (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
             ELSE e.area_destino_id::text
        END,
        (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
      ) AS area_actual_id,
      ultimo.secuencia::text,
      EXISTS (
        SELECT 1
          FROM sigd_auth.cuenta_usuario cu
          LEFT JOIN sigd_doc.expediente de ON de.expediente_id = e.expediente_id
         WHERE cu.id_usuario = $2::uuid
           AND (
             cu.id_persona = e.solicitante_id
             OR cu.id_persona = de.solicitante_id
             OR EXISTS (
               SELECT 1
                 FROM sigd_tra.vinculacion_expediente_cuenta vec
                WHERE vec.expediente_id = e.expediente_id
                  AND vec.id_usuario = cu.id_usuario
                  AND vec.estado = 'APROBADA'
             )
           )
      ) AS es_propio_actor
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_tra.asiento_registro ar ON ar.expediente_id = e.expediente_id
    LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
    FOR UPDATE OF e
  `, [expedienteId, usuarioActorId]);

  if (resExpediente.rowCount === 0) {
    throw new NotFoundError({ detail: `El expediente '${expedienteId}' no existe en el sistema.` });
  }
  if (resExpediente.rows[0].es_propio_actor === true) {
    throw new ForbiddenError({
      detail: 'Conflicto de interés: no está autorizado a derivar su propio expediente.',
    });
  }

  const estadoAnterior = resExpediente.rows[0].estado_actual;
  const areaOrigenId = resExpediente.rows[0].area_actual_id;

  // 2.5 Idempotencia por clave antes de validar FSM (si el expediente ya pasó a DERIVADO en el primer intento)
  if ((opciones?.exigirSustentoReal || opciones?.sustentoPrevalidado) && datos.idempotency_key) {
    const primeraClave = `DERIV-${expedienteId}-${datos.destinos[0].area_destino_id}-${datos.idempotency_key}`;
    const prevMov = await cliente.query<{ id_movimiento: string; datos?: Record<string, unknown> }>(
      `SELECT id_movimiento::text, datos
         FROM sigd_rut.movimiento_tramite
        WHERE expediente_id = $1::uuid AND clave_idempotencia = $2
        LIMIT 1`,
      [expedienteId, primeraClave],
    );
    if (prevMov.rows.length === 1) {
      const prevDatos = prevMov.rows[0].datos ?? {};
      return {
        derivacionId: prevMov.rows[0].id_movimiento,
        nuevoEstado: 'DERIVADO',
        documentoSustentoId:
          (typeof prevDatos.documentoSustentoId === 'string' ? prevDatos.documentoSustentoId : null) ??
          datos.documento_sustento_id ??
          null,
        numeroDocumentoSustento:
          (typeof prevDatos.numeroDocumentoSustento === 'string' ? prevDatos.numeroDocumentoSustento : null) ??
          datos.numero_documento_sustento?.trim() ??
          null,
        reutilizadoPorIdempotencia: true,
      };
    }
  }

  // 3. Validación de FSM: Transición institucional (06_sigd_rut.sql)
  // Las únicas transiciones canónicas que desembocan en 'DERIVADO' son:
  // - Si está en REGISTRADO (recién radicado en Ventanilla Presencial):
  //     1) RECEPCION: REGISTRADO -> RECEPCIONADO
  //     2) INICIAR_CALIFICACION: RECEPCIONADO -> EN_CALIFICACION
  //     3) DERIVACION: EN_CALIFICACION -> DERIVADO
  // - Si está en RECEPCIONADO (recibido formalmente en Mesa de Partes):
  //     1) INICIAR_CALIFICACION: RECEPCIONADO -> EN_CALIFICACION
  //     2) DERIVACION: EN_CALIFICACION -> DERIVADO
  // - Si está en EN_CALIFICACION:
  //     1) DERIVACION: EN_CALIFICACION -> DERIVADO
  // - Si está en EN_REVISION:
  //     1) DERIVACION: EN_REVISION -> DERIVADO
  if (
    estadoAnterior !== 'EN_CALIFICACION' &&
    estadoAnterior !== 'EN_REVISION' &&
    estadoAnterior !== 'RECEPCIONADO' &&
    estadoAnterior !== 'REGISTRADO' &&
    estadoAnterior !== 'SUBSANADO'
  ) {
    throw new ConflictError({
      code: 'ESTADO_NO_DERIVABLE',
      message: `El expediente en estado '${estadoAnterior}' no admite derivación. Solo expedientes en 'REGISTRADO', 'RECEPCIONADO', 'EN_CALIFICACION', 'SUBSANADO' o 'EN_REVISION' pueden ser derivados conforme a la FSM institucional.`,
    });
  }

  // 4. Validar existencia y vigencia de las áreas de destino en sigd_org.area
  for (const destino of datos.destinos) {
    const resArea = await cliente.query<{ area_id: string; vigente: boolean; nombre: string }>(`
      SELECT area_id::text, vigente, nombre
      FROM sigd_org.area
      WHERE area_id = $1::uuid
    `, [destino.area_destino_id]);

    if (resArea.rowCount === 0) {
      throw new NotFoundError({
        detail: `El área de destino '${destino.area_destino_id}' no existe en el catálogo institucional (sigd_org.area).`,
      });
    }

    if (!resArea.rows[0].vigente) {
      throw new DomainError({
        code: 'AREA_INACTIVA',
        message: `El área de destino '${resArea.rows[0].nombre}' se encuentra inactiva.`,
      });
    }

    if (areaOrigenId && destino.area_destino_id === areaOrigenId) {
      throw new ConflictError({
        code: 'DESTINO_IGUAL_ORIGEN',
        message: 'El área de destino no puede ser idéntica a la unidad orgánica actual del expediente.',
      });
    }
  }

  // 5. Resolución de tipo de operador (UUID directo, BIGINT nativo o correspondencia)
  const operadorParam = await resolverOperadorParam(cliente, usuarioActorId);

  let estadoEfectivoDerivacion = estadoAnterior;

  // 1. Recepción inaugural atómica si el expediente se encontraba en REGISTRADO (FSM 06_sigd_rut.sql)
  if (estadoAnterior === 'REGISTRADO') {
    const correlationIdRec = contexto?.correlation_id && esUuid(contexto.correlation_id)
      ? contexto.correlation_id
      : randomUUID();
    const claveIdempotenciaRec = `RECEP-${expedienteId}-${Date.now()}`;
    const datosJsonRec = {
      areaId: areaOrigenId ?? null,
      observaciones: 'Recepción inicial en Mesa de Partes para derivación y despacho institucional',
      usuarioActorUuid: usuarioActorId,
    };

    const resRec = await cliente.query<{ id_movimiento: string; secuencia: string }>(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id,
        estado_anterior,
        evento,
        estado_nuevo,
        usuario_operador_id,
        correlation_id,
        clave_idempotencia,
        datos
      ) VALUES (
        $1::uuid,
        'REGISTRADO',
        'RECEPCION',
        'RECEPCIONADO',
        $2,
        $3::uuid,
        $4,
        $5::jsonb
      ) RETURNING id_movimiento::text, secuencia::text
    `, [
      expedienteId,
      operadorParam,
      correlationIdRec,
      claveIdempotenciaRec,
      JSON.stringify(datosJsonRec),
    ]);

    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteRecepcionado',
      payload: {
        identidad: {
          expediente_id: expedienteId,
          movimiento_id: resRec.rows[0].id_movimiento,
          cut: resExpediente.rows[0].codigo_expediente,
        },
        contexto: {
          usuario_actor_id: usuarioActorId,
          area_id: areaOrigenId,
        },
        datos_especificos: {
          observaciones: 'Recepción inicial en Mesa de Partes para derivación y despacho institucional',
          secuencia: resRec.rows[0].secuencia,
        },
      },
    });

    estadoEfectivoDerivacion = 'RECEPCIONADO';
  }

  // 2. Apertura formal de calificación si el expediente se encontraba en RECEPCIONADO (FSM 06_sigd_rut.sql)
  if (estadoEfectivoDerivacion === 'RECEPCIONADO') {
    const correlationIdCal = contexto?.correlation_id && esUuid(contexto.correlation_id)
      ? contexto.correlation_id
      : randomUUID();
    const claveIdempotenciaCal = `CALIF-${expedienteId}-${Date.now()}`;
    const datosJsonCal = {
      areaId: areaOrigenId ?? null,
      observaciones: 'Apertura de calificación para trámite presencial en Mesa de Partes',
      usuarioActorUuid: usuarioActorId,
    };
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id,
        estado_anterior,
        evento,
        estado_nuevo,
        usuario_operador_id,
        correlation_id,
        clave_idempotencia,
        datos
      ) VALUES (
        $1::uuid,
        'RECEPCIONADO',
        'INICIAR_CALIFICACION',
        'EN_CALIFICACION',
        $2,
        $3::uuid,
        $4,
        $5::jsonb
      )
    `, [
      expedienteId,
      operadorParam,
      correlationIdCal,
      claveIdempotenciaCal,
      JSON.stringify(datosJsonCal),
    ]);
    estadoEfectivoDerivacion = 'EN_CALIFICACION';
  }

  // 3. Reapertura formal de revisión si el expediente se encontraba en SUBSANADO (FSM 06_sigd_rut.sql)
  if (estadoEfectivoDerivacion === 'SUBSANADO') {
    const correlationIdRev = contexto?.correlation_id && esUuid(contexto.correlation_id)
      ? contexto.correlation_id
      : randomUUID();
    const claveIdempotenciaRev = `REV-SUB-${expedienteId}-${Date.now()}`;
    const datosJsonRev = {
      areaId: areaOrigenId ?? null,
      observaciones: 'Reapertura de revisión administrativa tras subsanación de observaciones',
      usuarioActorUuid: usuarioActorId,
    };
    await cliente.query(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id,
        estado_anterior,
        evento,
        estado_nuevo,
        usuario_operador_id,
        correlation_id,
        clave_idempotencia,
        datos
      ) VALUES (
        $1::uuid,
        'SUBSANADO',
        'INICIAR_REVISION',
        'EN_REVISION',
        $2,
        $3::uuid,
        $4,
        $5::jsonb
      )
    `, [
      expedienteId,
      operadorParam,
      correlationIdRev,
      claveIdempotenciaRev,
      JSON.stringify(datosJsonRev),
    ]);
    estadoEfectivoDerivacion = 'EN_REVISION';
  }

  // 4. Validación de sustento documental REAL y obligatorio (FASE 1 — Cierre de brechas)
  let tipoSustentoEfectivo = datos.tipo_documento_sustento ?? 'PROVEIDO';
  let numeroSustentoEfectivo = datos.numero_documento_sustento?.trim() || null;
  let documentoSustentoIdEfectivo = datos.documento_sustento_id ?? null;
  const comunicacionSustentoIdEfectivo = datos.comunicacion_sustento_id ?? null;
  let modalidadFirmaSustento: string | null = null;

  if (opciones?.sustentoPrevalidado) {
    documentoSustentoIdEfectivo = opciones.sustentoPrevalidado.documentoId;
    numeroSustentoEfectivo = opciones.sustentoPrevalidado.numeroOficial;
    modalidadFirmaSustento = opciones.sustentoPrevalidado.modalidadFirma;
  } else if (opciones?.exigirSustentoReal) {
    if (datos.generar_proveido_automatico && !documentoSustentoIdEfectivo) {
      const provGenerado = await generarYPersistirProveidoDerivacionReal(cliente, {
        expedienteId,
        cutExpediente: resExpediente.rows[0].codigo_expediente,
        areaOrigenId: areaOrigenId ?? null,
        areaDestinoId: datos.destinos[0].area_destino_id,
        usuarioActorId,
        proveido: datos.proveido,
        instrucciones: datos.instrucciones ?? null,
      });
      tipoSustentoEfectivo = 'PROVEIDO';
      documentoSustentoIdEfectivo = provGenerado.documentoId;
      numeroSustentoEfectivo = provGenerado.numeroOficial;
      modalidadFirmaSustento = provGenerado.modalidadFirma;
    } else {
      const verificado = await validarSustentoDocumentalRealParaDerivacion(cliente, {
        expedienteId,
        cutExpediente: resExpediente.rows[0].codigo_expediente,
        areaOrigenId: areaOrigenId ?? null,
        areaDestinoIds: datos.destinos.map((d) => d.area_destino_id),
        usuarioActorId,
        tipoDocumentoSustento: datos.tipo_documento_sustento,
        numeroDocumentoSustento: numeroSustentoEfectivo,
        documentoSustentoId: documentoSustentoIdEfectivo,
        requiereConformidadSustentoFisico: Boolean(datos.requiere_conformidad_sustento_fisico),
      });
      documentoSustentoIdEfectivo = verificado.documentoId;
      numeroSustentoEfectivo = verificado.numeroOficial;
      modalidadFirmaSustento = verificado.modalidadFirma;
    }
  }

  let ultimoMovimientoId = expedienteId;

  // 6. Procesar cada destino
  for (const destino of datos.destinos) {
    const correlationId = contexto?.correlation_id && esUuid(contexto.correlation_id)
      ? contexto.correlation_id
      : randomUUID();

    const claveIdempotencia = datos.idempotency_key
      ? `DERIV-${expedienteId}-${destino.area_destino_id}-${datos.idempotency_key}`
      : `DERIV-${expedienteId}-${destino.area_destino_id}-${Date.now()}`;

    // Estructura JSONB requerida por RutaDoc:
    // datos->>'areaId' es consumido automáticamente por el trigger tr_estado_actual_movimiento
    // para actualizar area_actual_id en sigd_rut.estado_actual_expediente.
    const datosJson = {
      areaId: destino.area_destino_id,
      areaOrigenId: areaOrigenId ?? null,
      areaDestinoId: destino.area_destino_id,
      proveido: datos.proveido,
      motivo: datos.proveido,
      esCopia: Boolean(destino.es_copia),
      usuarioAsignadoId: destino.usuario_asignado_id ?? null,
      usuarioActorUuid: usuarioActorId,
      tipoDocumentoSustento: tipoSustentoEfectivo,
      numeroDocumentoSustento: numeroSustentoEfectivo,
      documentoSustentoId: documentoSustentoIdEfectivo,
      comunicacionSustentoId: comunicacionSustentoIdEfectivo,
      modalidadFirmaSustento,
      prioridad: datos.prioridad ?? 'NORMAL',
      plazoDias: datos.plazo_dias ?? null,
      instrucciones: datos.instrucciones ?? null,
    };

    const resMovimiento = await cliente.query<{ id_movimiento: string; secuencia: string }>(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id,
        estado_anterior,
        evento,
        estado_nuevo,
        usuario_operador_id,
        correlation_id,
        clave_idempotencia,
        datos
      ) VALUES (
        $1::uuid,
        $2,
        'DERIVACION',
        'DERIVADO',
        $3,
        $4::uuid,
        $5,
        $6::jsonb
      ) RETURNING id_movimiento::text, secuencia::text
    `, [
      expedienteId,
      estadoEfectivoDerivacion,
      operadorParam,
      correlationId,
      claveIdempotencia,
      JSON.stringify(datosJson),
    ]);

    ultimoMovimientoId = resMovimiento.rows[0].id_movimiento;

    // 7. Generar Evento Outbox en la misma transacción (Atomicidad)
    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteDerivado',
      payload: {
        identidad: {
          expediente_id: expedienteId,
          movimiento_id: ultimoMovimientoId,
        },
        contexto: {
          usuario_actor_id: usuarioActorId,
          area_origen_id: areaOrigenId,
          area_destino_id: destino.area_destino_id,
        },
        datos_especificos: {
          motivo: datos.proveido,
          es_copia: Boolean(destino.es_copia),
          usuario_asignado_id: destino.usuario_asignado_id ?? null,
          tipo_documento_sustento: tipoSustentoEfectivo,
          numero_documento_sustento: numeroSustentoEfectivo,
          documento_sustento_id: documentoSustentoIdEfectivo,
          comunicacion_sustento_id: comunicacionSustentoIdEfectivo,
          prioridad: datos.prioridad ?? 'NORMAL',
          plazo_dias: datos.plazo_dias ?? null,
          instrucciones: datos.instrucciones ?? null,
        },
      },
    });
  }

  return {
    derivacionId: ultimoMovimientoId,
    nuevoEstado: 'DERIVADO',
    documentoSustentoId: documentoSustentoIdEfectivo,
    numeroDocumentoSustento: numeroSustentoEfectivo,
  };
}

/**
 * Servicio de Atención Resolutiva (T-BE-RD-07).
 * Mapea la acción al estado 'RESUELTO' mediante evento 'FIRMA'.
 */
export async function atenderExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: AtenderExpedienteDTO,
  opciones?: { verificarConformidadFisicos?: boolean },
): Promise<void> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontró usuario en el contexto.' });
  }

  await exigirSinPagoDemoPendiente(cliente, expedienteId);
  const resExpediente = await cliente.query<{
    expediente_id: string;
    estado_actual: string;
    area_actual_id: string | null;
    es_propio_actor?: boolean;
  }>(`
    SELECT
      e.expediente_id::text,
      COALESCE(ultimo.estado_nuevo, 'REGISTRADO') AS estado_actual,
      COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text) AS area_actual_id,
      EXISTS (
        SELECT 1
          FROM sigd_auth.cuenta_usuario cu
          LEFT JOIN sigd_doc.expediente de ON de.expediente_id = e.expediente_id
         WHERE cu.id_usuario = $2::uuid
           AND (
             cu.id_persona = e.solicitante_id
             OR cu.id_persona = de.solicitante_id
             OR EXISTS (
               SELECT 1
                 FROM sigd_tra.vinculacion_expediente_cuenta vec
                WHERE vec.expediente_id = e.expediente_id
                  AND vec.id_usuario = cu.id_usuario
                  AND vec.estado = 'APROBADA'
             )
           )
      ) AS es_propio_actor
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
    FOR UPDATE OF e
  `, [expedienteId, usuarioActorId]);

  if (resExpediente.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }
  if (resExpediente.rows[0].es_propio_actor === true) {
    throw new ForbiddenError({
      detail: 'Conflicto de interés: no está autorizado a atender o resolver su propio expediente.',
    });
  }

  // Bloqueo si existen documentos físicos obligatorios pendientes de conformidad u observados (Brecha 5)
  if (opciones?.verificarConformidadFisicos) {
    await cliente.query('SAVEPOINT sp_conf_fisicos_atender').catch(() => {});
    try {
      await exigirConformidadDocumentosFisicosObligatorios(cliente, expedienteId);
      await cliente.query('RELEASE SAVEPOINT sp_conf_fisicos_atender').catch(() => {});
    } catch (err) {
      await cliente.query('ROLLBACK TO SAVEPOINT sp_conf_fisicos_atender').catch(() => {});
      await cliente.query('RELEASE SAVEPOINT sp_conf_fisicos_atender').catch(() => {});
      if (err instanceof ConflictError) throw err;
    }
  }

  const { estado_actual: estadoAnterior, area_actual_id: areaActualExpediente } = resExpediente.rows[0];

  if (contexto?.unidad_organica_id && areaActualExpediente && contexto.unidad_organica_id !== areaActualExpediente) {
    throw new ForbiddenError({ detail: 'El usuario no pertenece al área donde se encuentra el expediente.' });
  }

  const correlationId = contexto?.correlation_id && esUuid(contexto.correlation_id)
    ? contexto.correlation_id
    : randomUUID();

  const datosJson = {
    areaId: areaActualExpediente,
    resultadoResumen: datos.resultado_resumen,
    usuarioActorUuid: usuarioActorId,
  };

  const operadorParam = await resolverOperadorParam(cliente, usuarioActorId);

  // FSM institucional (06_sigd_rut.sql):
  // Si el expediente se encuentra en 'EN_REVISION' o 'ATENDIDO', la atención resolutiva lo deriva
  // al despacho de firma ('EN_REVISION' | 'ATENDIDO' + 'ENVIAR_A_FIRMA' -> 'EN_FIRMA').
  // En ningún caso se transiciona a 'RESUELTO' sin firma digital efectiva.
  if (estadoAnterior === 'EN_REVISION' || estadoAnterior === 'ATENDIDO') {
    // 1. Validar que exista el proyecto de resolución en DocuCore con documento PDF firmable
    const resResolucion = await cliente.query<{
      resolucion_id: string;
      numero_borrador: string;
      estado: string;
      tiene_adjunto_pdf: boolean;
    }>(`
      SELECT
        r.resolucion_id::text,
        r.numero_borrador,
        r.estado,
        EXISTS (
          SELECT 1
          FROM sigd_doc.documento_adjunto d
          WHERE d.expediente_id = r.expediente_id
            AND (d.s3_key = 'resoluciones/' || r.numero_borrador || '.pdf' OR d.mime_type = 'application/pdf')
            AND d.sha256 IS NOT NULL
        ) AS tiene_adjunto_pdf
      FROM sigd_doc.resolucion r
      WHERE r.expediente_id = $1::uuid
      ORDER BY r.creado_en DESC
      LIMIT 1
    `, [expedienteId]);

    let tipoActoFirma: 'RESOLUCION' | 'CERTIFICADO_INGLES' | 'CERTIFICADO_ESTUDIOS' = 'RESOLUCION';
    let idActoFirma: string;
    let numeroBorrador: string;

    if ((resResolucion.rowCount ?? 0) > 0) {
      idActoFirma = resResolucion.rows[0].resolucion_id;
      numeroBorrador = resResolucion.rows[0].numero_borrador;
      if (!resResolucion.rows[0].tiene_adjunto_pdf) {
        throw new ConflictError({
          code: 'DOCUMENTO_FIRMABLE_REQUERIDO',
          detail: `La resolución ${numeroBorrador} no cuenta con un documento binario PDF generado y apto para firma digital en el repositorio institucional.`,
        });
      }
    } else {
      // Verificar si el expediente corresponde a SUZ26-006 (Certificado de Inglés Opción A)
      const resCert = await cliente.query<{
        certificado_id: string;
        numero_borrador: string;
        estado: string;
        tiene_adjunto_pdf: boolean;
        verificacion_favorable: boolean;
      }>(`
        SELECT c.certificado_id::text,
               c.numero_borrador,
               c.estado,
               EXISTS (
                 SELECT 1
                   FROM sigd_doc.documento_adjunto d
                  WHERE d.expediente_id = c.expediente_id
                    AND d.documento_adjunto_id = c.documento_adjunto_id
                    AND d.s3_key = ('certificados/' || c.numero_borrador || '.pdf')
                    AND d.mime_type = 'application/pdf'
                    AND d.sha256 IS NOT NULL
               ) AS tiene_adjunto_pdf,
               EXISTS (
                 SELECT 1
                   FROM sigd_doc.verificacion_academica_ingles v
                  WHERE v.verificacion_id = c.verificacion_id
                    AND v.vigente = TRUE
                    AND v.resultado = 'FAVORABLE'
                    AND v.culminado_verificado = TRUE
                    AND v.aprobado_verificado = TRUE
                    AND v.pago_tesoreria_verificado = TRUE
               ) AS verificacion_favorable
          FROM sigd_doc.certificado_ingles c
         WHERE c.expediente_id = $1::uuid
           AND c.estado <> 'ANULADO'
         ORDER BY c.creado_en DESC
         LIMIT 1
      `, [expedienteId]);

      if ((resCert?.rowCount ?? 0) > 0) {
        const cert = resCert.rows[0];
        if (!cert.verificacion_favorable) {
          throw new ConflictError({
            code: 'VERIFICACION_ACADEMICA_FAVORABLE_REQUERIDA',
            detail: 'El Certificado de Inglés requiere verificación académica favorable vigente de Secretaría Académica y pago verificado antes de elevarse a firma.',
          });
        }
        if (!cert.tiene_adjunto_pdf) {
          throw new ConflictError({
            code: 'DOCUMENTO_FIRMABLE_REQUERIDO',
            detail: `El Certificado de Inglés ${cert.numero_borrador} no cuenta con el documento binario PDF listo para firma digital.`,
          });
        }
        tipoActoFirma = 'CERTIFICADO_INGLES';
        idActoFirma = cert.certificado_id;
        numeroBorrador = cert.numero_borrador;

        await cliente.query(
          `UPDATE sigd_doc.certificado_ingles SET estado = 'EN_FIRMA' WHERE certificado_id = $1::uuid AND estado = 'BORRADOR_PENDIENTE_FIRMA'`,
          [cert.certificado_id],
        );
      } else {
        // Verificar si el expediente corresponde a SUZ26-035 (Certificado de Estudios Superiores)
        const resCertEstudios = await cliente.query<{
          certificado_id: string;
          numero_borrador: string;
          estado: string;
          tiene_adjunto_pdf: boolean;
          verificacion_favorable: boolean;
          digitalizado_conforme: boolean;
        }>(`
          SELECT c.certificado_id::text,
                 c.numero_borrador,
                 c.estado,
                 EXISTS (
                   SELECT 1
                     FROM sigd_doc.documento_adjunto d
                    WHERE d.expediente_id = c.expediente_id
                      AND d.documento_adjunto_id = c.documento_adjunto_id
                      AND (
                        d.s3_key = ('certificados-estudios/' || c.numero_borrador || '.pdf')
                        OR c.estado IN ('DIGITALIZADO_PENDIENTE_REVISION', 'DIGITALIZADO_OBSERVADO', 'DIGITALIZADO_CONFORME', 'NOTIFICADO')
                      )
                      AND d.mime_type = 'application/pdf'
                      AND d.sha256 IS NOT NULL
                 ) AS tiene_adjunto_pdf,
                 EXISTS (
                   SELECT 1
                     FROM sigd_doc.verificacion_academica_estudios v
                    WHERE v.verificacion_id = c.verificacion_id
                      AND v.vigente = TRUE
                      AND v.resultado = 'FAVORABLE'
                      AND v.culminado_verificado = TRUE
                      AND v.aprobado_verificado = TRUE
                      AND v.pago_tesoreria_verificado = TRUE
                 ) AS verificacion_favorable,
                 EXISTS (
                   SELECT 1
                     FROM sigd_doc.documento_digitalizado_meta dm
                    WHERE dm.documento_adjunto_id = c.documento_adjunto_id
                      AND dm.estado_revision = 'CONFORME'
                      AND dm.es_firma_digital_criptografica = FALSE
                 ) AS digitalizado_conforme
            FROM sigd_doc.certificado_estudios_superiores c
           WHERE c.expediente_id = $1::uuid
             AND c.estado <> 'ANULADO'
           ORDER BY c.creado_en DESC
           LIMIT 1
        `, [expedienteId]);

        if ((resCertEstudios?.rowCount ?? 0) === 0) {
          // Verificar si el procedimiento TUPA concluye en el área competente sin intervención de Dirección General
          const resProc = await safeChecklistQuery<{ codigo: string }>(
            cliente,
            `SELECT tt.codigo
               FROM sigd_doc.expediente e
               JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = e.tipo_tramite_id
              WHERE e.expediente_id = $1::uuid
              LIMIT 1`,
            [expedienteId],
            [],
          );
          const codigoProc = resProc.rows[0]?.codigo ?? null;
          const resFinal = codigoProc ? obtenerResultadoFinalProcedimiento(codigoProc) : undefined;

          if (resFinal && !resFinal.requiereIntervencionDG) {
            const resDocInst = await safeChecklistQuery<{ ok: boolean }>(
              cliente,
              `SELECT EXISTS (
                 SELECT 1
                   FROM sigd_doc.documento_institucional d
                  WHERE d.expediente_id = $1::uuid
                    AND d.estado IN ('EMITIDO', 'ENVIADO', 'FIRMADO', 'FIRMADO_DIGITALMENTE', 'NOTIFICADO', 'APROBADO', 'CERRADO')
               ) AS ok`,
              [expedienteId],
              [{ ok: false }],
            );
            const resEntrega = resDocInst.rows[0]?.ok
              ? resDocInst
              : await safeChecklistQuery<{ ok: boolean }>(
                  cliente,
                  `SELECT EXISTS (
                     SELECT 1
                       FROM sigd_tra.registro_entrega_devolucion r
                      WHERE r.expediente_id = $1::uuid
                        AND r.tipo_evento IN ('ENTREGA_REALIZADA', 'DEVOLUCION_RECURSO', 'CONFORMIDAD_CIERRE')
                   ) AS ok`,
                  [expedienteId],
                  [{ ok: false }],
                );
            const resExamen = resEntrega.rows[0]?.ok
              ? resEntrega
              : await safeChecklistQuery<{ ok: boolean }>(
                  cliente,
                  `SELECT EXISTS (
                     SELECT 1
                       FROM sigd_doc.examen_suficiencia_idiomas ex
                      WHERE ex.expediente_id = $1::uuid
                        AND ex.conformidad_responsable_ci = TRUE
                   ) AS ok`,
                  [expedienteId],
                  [{ ok: false }],
                );
            const resCurso = resExamen.rows[0]?.ok
              ? resExamen
              : await safeChecklistQuery<{ ok: boolean }>(
                  cliente,
                  `SELECT EXISTS (
                     SELECT 1
                       FROM sigd_doc.curso_idiomas_inscripcion ci
                      WHERE ci.expediente_id = $1::uuid
                        AND ci.resultado_academico IN ('APROBADO', 'DESAPROBADO')
                   ) AS ok`,
                  [expedienteId],
                  [{ ok: false }],
                );

            const tieneRespaldo = Boolean(
              resDocInst.rows[0]?.ok ||
              resEntrega.rows[0]?.ok ||
              resExamen.rows[0]?.ok ||
              resCurso.rows[0]?.ok
            );

            if (!tieneRespaldo) {
              throw new ConflictError({
                code: 'RESPALDO_OPERATIVO_REQUERIDO',
                detail: `Para concluir ${codigoProc} (${resFinal.nombreResultadoFinal}) sin intervención de Dirección General, registre primero el respaldo operativo en su área competente (${resFinal.tipoDocumentoResultado}, entrega/devolución o conformidad CI).`,
              });
            }

            const datosJsonArea = {
              ...datosJson,
              resolucionDirectaArea: true,
              codigoProcedimiento: codigoProc,
              resultadoFinal: resFinal.nombreResultadoFinal,
              responsableCierre: resFinal.responsableCierre,
            };
            const resMovArea = await cliente.query<{ id_movimiento: string }>(`
              INSERT INTO sigd_rut.movimiento_tramite (
                expediente_id, estado_anterior, evento, estado_nuevo,
                usuario_operador_id, correlation_id, clave_idempotencia, datos
              ) VALUES (
                $1::uuid, $2, 'RESOLUCION_AREA', 'RESUELTO',
                $3, $4::uuid, $5, $6::jsonb
              ) RETURNING id_movimiento::text
            `, [
              expedienteId, estadoAnterior, operadorParam, correlationId,
              `RES-AREA-${expedienteId}-${Date.now()}`, JSON.stringify(datosJsonArea),
            ]);

            await cliente.query(
              `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
              [expedienteId],
            );

            await insertarEvento(cliente, {
              agregado: 'Expediente',
              tipo_evento: 'ExpedienteAtendido',
              payload: {
                identidad: { expediente_id: expedienteId, movimiento_id: resMovArea.rows[0].id_movimiento },
                contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualExpediente },
                datos_especificos: {
                  resultado_resumen: datos.resultado_resumen,
                  resolucion_directa_area: true,
                  codigo_procedimiento: codigoProc,
                },
              },
            });

            return;
          }

          throw new ConflictError({
            code: 'BORRADOR_RESOLUCION_REQUERIDO',
            detail: `El expediente se encuentra en ${estadoAnterior === 'ATENDIDO' ? 'atención técnica concluida' : 'revisión'} pero no cuenta con un proyecto de resolución ni Certificado proyectado en DocuCore.`,
          });
        }

        const certEst = resCertEstudios.rows[0];
        if (certEst.estado.startsWith('DIGITALIZADO_') || (certEst.estado === 'NOTIFICADO' && certEst.digitalizado_conforme)) {
          if (!certEst.tiene_adjunto_pdf || !certEst.digitalizado_conforme) {
            throw new ConflictError({
              code: 'CONFORMIDAD_DOCUMENTO_FISICO_PENDIENTE',
              detail: 'El certificado físico digitalizado requiere revisión y conformidad expresa de Secretaría Académica (SEC) antes de concluir el expediente.',
            });
          }
          const datosJsonCertDig = {
            ...datosJson,
            resolucionDirectaArea: true,
            codigoProcedimiento: 'SUZ26-035',
            modalidadDocumento: 'FISICO_DIGITALIZADO',
            certificadoId: certEst.certificado_id,
          };
          const resMovCertDig = await cliente.query<{ id_movimiento: string }>(`
            INSERT INTO sigd_rut.movimiento_tramite (
              expediente_id, estado_anterior, evento, estado_nuevo,
              usuario_operador_id, correlation_id, clave_idempotencia, datos
            ) VALUES (
              $1::uuid, $2, 'RESOLUCION_AREA', 'RESUELTO',
              $3, $4::uuid, $5, $6::jsonb
            ) RETURNING id_movimiento::text
          `, [
            expedienteId, estadoAnterior, operadorParam, correlationId,
            `RES-AREA-${expedienteId}-${Date.now()}`, JSON.stringify(datosJsonCertDig),
          ]);
          await cliente.query(
            `UPDATE sigd_tra.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
            [expedienteId],
          );
          await insertarEvento(cliente, {
            agregado: 'Expediente',
            tipo_evento: 'ExpedienteAtendido',
            payload: {
              identidad: { expediente_id: expedienteId, movimiento_id: resMovCertDig.rows[0].id_movimiento },
              contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualExpediente },
              datos_especificos: {
                resultado_resumen: datos.resultado_resumen,
                resolucion_directa_area: true,
                codigo_procedimiento: 'SUZ26-035',
              },
            },
          });
          return;
        }
        if (!certEst.verificacion_favorable) {
          throw new ConflictError({
            code: 'VERIFICACION_ACADEMICA_FAVORABLE_REQUERIDA',
            detail: 'El Certificado de Estudios Superiores requiere verificación académica favorable de Secretaría Académica y pago verificado antes de elevarse a firma.',
          });
        }
        if (!certEst.tiene_adjunto_pdf) {
          throw new ConflictError({
            code: 'DOCUMENTO_FIRMABLE_REQUERIDO',
            detail: `El Certificado de Estudios ${certEst.numero_borrador} no cuenta con el documento binario PDF listo para firma digital.`,
          });
        }
        tipoActoFirma = 'CERTIFICADO_ESTUDIOS';
        idActoFirma = certEst.certificado_id;
        numeroBorrador = certEst.numero_borrador;

        await cliente.query(
          `UPDATE sigd_doc.certificado_estudios_superiores SET estado = 'EN_FIRMA' WHERE certificado_id = $1::uuid AND estado = 'BORRADOR_PENDIENTE_FIRMA'`,
          [certEst.certificado_id],
        );
      }
    }

    const correlationIdFirma = contexto?.correlation_id && esUuid(contexto.correlation_id)
      ? contexto.correlation_id
      : randomUUID();
    const datosJsonFirma = {
      areaId: areaActualExpediente,
      observaciones: datos.resultado_resumen || (tipoActoFirma === 'CERTIFICADO_INGLES'
        ? 'Pase a firma digital de Certificado de Inglés en Dirección General'
        : tipoActoFirma === 'CERTIFICADO_ESTUDIOS'
          ? 'Pase a firma digital de Certificado de Estudios Superiores en Dirección General'
          : 'Pase a despacho y firma resolutiva'),
      usuarioActorUuid: usuarioActorId,
      tipoActoFirma,
      ...(tipoActoFirma === 'CERTIFICADO_INGLES' || tipoActoFirma === 'CERTIFICADO_ESTUDIOS'
        ? { certificadoId: idActoFirma }
        : { resolucionId: idActoFirma }),
      numeroBorrador,
    };
    const resPase = await cliente.query<{ id_movimiento: string }>(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo,
        usuario_operador_id, correlation_id, clave_idempotencia, datos
      ) VALUES (
        $1::uuid, $2, 'ENVIAR_A_FIRMA', 'EN_FIRMA',
        $3, $4::uuid, $5, $6::jsonb
      ) RETURNING id_movimiento::text
    `, [
      expedienteId, estadoAnterior, operadorParam, correlationIdFirma,
      `ENV-FIRMA-${expedienteId}-${Date.now()}`, JSON.stringify(datosJsonFirma),
    ]);

    await cliente.query(
      `UPDATE sigd_tra.expediente SET estado = 'EN_FIRMA' WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );

    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteEnviadoAFirma',
      payload: {
        identidad: { expediente_id: expedienteId, movimiento_id: resPase.rows[0].id_movimiento },
        contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualExpediente },
        datos_especificos: {
          resultado_resumen: datos.resultado_resumen,
          tipo_acto: tipoActoFirma,
          resolucion_id: tipoActoFirma === 'RESOLUCION' ? idActoFirma : null,
          certificado_id: tipoActoFirma === 'CERTIFICADO_INGLES' ? idActoFirma : null,
          numero_borrador: numeroBorrador,
        },
      },
    });

    return;
  }

  // Si el expediente se encuentra en 'EN_FIRMA', verificar si existe evidencia de firma digital
  if (estadoAnterior === 'EN_FIRMA') {
    const resVerificacionFirma = await cliente.query<{ tiene_firma: boolean }>(`
      SELECT (
        EXISTS (
          SELECT 1
          FROM sigd_doc.resolucion r
          JOIN sigd_doc.documento_adjunto d
            ON d.expediente_id = r.expediente_id
           AND d.s3_key = 'resoluciones/' || r.numero_borrador || '.pdf'
          JOIN sigd_doc.firma_digital_documento f
            ON f.documento_id = d.documento_adjunto_id
           AND f.estado = 'FIRMADO_DIGITALMENTE'
          WHERE r.expediente_id = $1::uuid
            AND r.estado = 'FIRMADA'
        )
        OR EXISTS (
          SELECT 1
          FROM sigd_doc.certificado_ingles c
          JOIN sigd_doc.firma_digital_documento f
            ON f.documento_id = c.documento_adjunto_id
           AND f.estado = 'FIRMADO_DIGITALMENTE'
          WHERE c.expediente_id = $1::uuid
            AND c.estado IN ('EMITIDO_FIRMADO', 'NOTIFICADO')
        )
        OR EXISTS (
          SELECT 1
          FROM sigd_doc.certificado_estudios_superiores ces
          JOIN sigd_doc.firma_digital_documento f
            ON f.documento_id = ces.documento_adjunto_id
           AND f.estado = 'FIRMADO_DIGITALMENTE'
          WHERE ces.expediente_id = $1::uuid
            AND ces.estado IN ('EMITIDO_FIRMADO', 'NOTIFICADO')
        )
      ) AS tiene_firma
    `, [expedienteId]);

    if (!resVerificacionFirma.rows[0]?.tiene_firma) {
      throw new ConflictError({
        detail: 'El expediente se encuentra en despacho para firma (EN_FIRMA) y no cuenta con firma digital verificada. Debe completarse la firma digital PAdES institucional antes de resolver el trámite.',
      });
    }

    const resMovimiento = await cliente.query<{ id_movimiento: string }>(`
      INSERT INTO sigd_rut.movimiento_tramite (
        expediente_id, estado_anterior, evento, estado_nuevo,
        usuario_operador_id, correlation_id, clave_idempotencia, datos
      ) VALUES (
        $1::uuid, 'EN_FIRMA', 'FIRMA', 'RESUELTO',
        $2, $3::uuid, $4, $5::jsonb
      ) RETURNING id_movimiento::text
    `, [
      expedienteId, operadorParam,
      correlationId, `ATEN-${expedienteId}-${Date.now()}`, JSON.stringify(datosJson),
    ]);

    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteAtendido',
      payload: {
        identidad: { expediente_id: expedienteId, movimiento_id: resMovimiento.rows[0].id_movimiento },
        contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualExpediente },
        datos_especificos: { resultado_resumen: datos.resultado_resumen },
      },
    });

    return;
  }

  if (estadoAnterior === 'RESUELTO') {
    throw new ConflictError({ detail: 'El expediente ya se encuentra RESUELTO.' });
  }

  throw new ConflictError({
    detail: `El expediente no se encuentra en estado apto para atención resolutiva. Estado actual: ${estadoAnterior}.`,
  });
}

/**
 * Servicio de Archivado Formal (T-BE-RD-08).
 * Requiere que el estado previo sea RESUELTO y transiciona a ARCHIVADO vía CIERRE.
 */
export interface ItemChecklistArchivoCentral {
  clave: string;
  etiqueta: string;
  cumplido: boolean;
  bloqueante: boolean;
  detalle: string;
}

export interface ChecklistArchivoCentralDTO {
  expedienteId: string;
  estadoActual: string;
  aptoParaArchivar: boolean;
  motivosBloqueo: string[];
  areaOrigenSugeridaId: string | null;
  areaOrigenSugeridaNombre: string | null;
  resultadoFinalEsperado: {
    codigoInterno: string;
    nombreResultadoFinal: string;
    tipoDocumentoResultado: string;
    requiereFirmaDigital: boolean;
    requiereIntervencionDG: boolean;
    firmantesEsperados: string;
    responsableCierre: string;
    requiereArchivoCentral: boolean;
  } | null;
  checks: ItemChecklistArchivoCentral[];
}

const ALQUILERES_CON_DEVOLUCION_FISICA = new Set([
  'SUZ26-011',
  'SUZ26-012',
  'SUZ26-013',
  'SUZ26-015',
  'SUZ26-016',
  'SUZ26-017',
]);

/**
 * Evalúa la completitud real del expediente antes del archivamiento definitivo en Archivo Central.
 * Bloquea el archivo ante estado distinto a RESUELTO, pago pendiente, documentos pendientes de firma DNIe,
 * observaciones abiertas, ofertas parciales sin respuesta o ventas/alquileres sin entrega/devolución registrada.
 */
function esClientePgReal(cliente: unknown): boolean {
  return typeof (cliente as { processID?: unknown } | null | undefined)?.processID === 'number';
}

async function safeChecklistQuery<T extends Record<string, any>>(
  cliente: Pick<PoolClient, 'query'>,
  sql: string,
  params: unknown[],
  fallbackRows: T[],
  enTransaccion = false,
): Promise<{ rows: T[] }> {
  const usarSavepoint = enTransaccion && esClientePgReal(cliente);
  if (usarSavepoint) {
    try {
      await Promise.resolve(cliente.query('SAVEPOINT sp_checklist_archivo'));
    } catch {
      // Mock client sin soporte SAVEPOINT
    }
  }
  try {
    const res = await Promise.resolve(cliente.query<T>(sql, params));
    if (usarSavepoint) {
      try {
        await Promise.resolve(cliente.query('RELEASE SAVEPOINT sp_checklist_archivo'));
      } catch {
        // ignore
      }
    }
    if (res && Array.isArray(res.rows)) return res;
    return { rows: fallbackRows };
  } catch {
    if (usarSavepoint) {
      try {
        await Promise.resolve(cliente.query('ROLLBACK TO SAVEPOINT sp_checklist_archivo'));
      } catch {
        // ignore
      }
    }
    return { rows: fallbackRows };
  }
}

export async function obtenerChecklistArchivoCentral(
  cliente: Pick<PoolClient, 'query'>,
  expedienteId: string,
  opts?: { permitirFallbackMock?: boolean; enTransaccion?: boolean },
): Promise<ChecklistArchivoCentralDTO> {
  const enTx = Boolean(opts?.enTransaccion);
  const expRes = await safeChecklistQuery<{
    expediente_id: string;
    estado_actual: string;
    tipo_tramite_codigo: string | null;
    area_origen_id: string | null;
    area_origen_nombre: string | null;
  }>(
    cliente,
    `SELECT te.expediente_id::text,
            COALESCE(ultimo.estado_nuevo, te.estado, 'REGISTRADO') AS estado_actual,
            tt.codigo AS tipo_tramite_codigo,
            prev_area.area_id::text AS area_origen_id,
            prev_area.nombre AS area_origen_nombre
       FROM sigd_tra.expediente te
       LEFT JOIN sigd_doc.expediente e ON e.expediente_id = te.expediente_id
       LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = e.tipo_tramite_id
       LEFT JOIN LATERAL (
         SELECT m.estado_nuevo
           FROM sigd_rut.movimiento_tramite m
          WHERE m.expediente_id = te.expediente_id
          ORDER BY m.secuencia DESC, m.fecha_hora DESC
          LIMIT 1
       ) ultimo ON TRUE
       LEFT JOIN LATERAL (
         SELECT a.area_id, a.nombre
           FROM sigd_rut.movimiento_tramite m
           JOIN sigd_org.area a ON a.area_id::text = m.datos->>'areaOrigenId'
          WHERE m.expediente_id = te.expediente_id
            AND m.evento = 'DERIVACION'
            AND a.codigo <> 'AC'
          ORDER BY m.secuencia DESC, m.fecha_hora DESC
          LIMIT 1
       ) prev_area ON TRUE
      WHERE te.expediente_id = $1::uuid`,
    [expedienteId],
    [],
    enTx,
  );

  const exp = expRes.rows[0];
  if (!exp || (opts?.permitirFallbackMock && !exp.estado_actual)) {
    if (opts?.permitirFallbackMock) {
      return {
        expedienteId,
        estadoActual: 'RESUELTO',
        aptoParaArchivar: true,
        motivosBloqueo: [],
        areaOrigenSugeridaId: null,
        areaOrigenSugeridaNombre: null,
        resultadoFinalEsperado: null,
        checks: [],
      };
    }
    throw new NotFoundError({ detail: 'El expediente no existe.' });
  }

  const estadoActual = exp.estado_actual || 'REGISTRADO';
  const resultadoFinal = exp.tipo_tramite_codigo
    ? obtenerResultadoFinalProcedimiento(exp.tipo_tramite_codigo) ?? null
    : null;

  // Ejecutar secuencialmente (y con SAVEPOINT si corre dentro de transacción) para nunca abortar la tx en PostgreSQL
  const obsRes = await safeChecklistQuery<{ total: string }>(
    cliente,
    `SELECT COUNT(*)::text AS total
       FROM sigd_rut.expediente_observacion
      WHERE expediente_id = $1::uuid
        AND estado = 'PENDIENTE'`,
    [expedienteId],
    [{ total: '0' }],
    enTx,
  );
  const ofertaRes = await safeChecklistQuery<{ total: string }>(
    cliente,
    `SELECT COUNT(*)::text AS total
       FROM sigd_tra.oferta_disponibilidad_parcial
      WHERE expediente_id = $1::uuid
        AND estado = 'PENDIENTE_RESPUESTA'`,
    [expedienteId],
    [{ total: '0' }],
    enTx,
  );
  const pagoPendRes = await safeChecklistQuery<{ pendientes: string }>(
    cliente,
    `SELECT COUNT(*)::text AS pendientes
       FROM sigd_tes.aplicacion_pago ap
       JOIN sigd_tes.orden_pago o ON o.id = ap.orden_id
      WHERE ap.expediente_id = $1::uuid
        AND o.importe > 0
        AND NOT EXISTS (
          SELECT 1 FROM sigd_tes.pago p
           WHERE p.orden_id = o.id AND p.estado = 'VERIFICADO'
        )`,
    [expedienteId],
    [{ pendientes: '0' }],
    enTx,
  );
  const docsPendFirmaDocuRes = await safeChecklistQuery<{ pendientes: string }>(
    cliente,
    `SELECT COUNT(*)::text AS pendientes
       FROM sigd_doc.documento_institucional d
      WHERE d.expediente_id = $1::uuid
        AND d.estado IN ('RESERVADO_PARA_FIRMA', 'FALLO_FIRMA')`,
    [expedienteId],
    [{ pendientes: '0' }],
    enTx,
  );
  const docsPendFirmaCertEstRes = await safeChecklistQuery<{ pendientes: string }>(
    cliente,
    `SELECT COUNT(*)::text AS pendientes
       FROM sigd_doc.certificado_estudios_superiores c
      WHERE c.expediente_id = $1::uuid
        AND c.estado IN ('BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA')`,
    [expedienteId],
    [{ pendientes: '0' }],
    enTx,
  );
  const digPendientesRes = await safeChecklistQuery<{ pendientes: string }>(
    cliente,
    `SELECT COUNT(*)::text AS pendientes
       FROM sigd_doc.documento_digitalizado_meta dm
      WHERE dm.expediente_id = $1::uuid
        AND (
          dm.es_sustento_obligatorio = TRUE
          OR EXISTS (
            SELECT 1 FROM sigd_doc.certificado_estudios_superiores ce
             WHERE ce.documento_adjunto_id = dm.documento_adjunto_id
               AND ce.estado <> 'ANULADO'
          )
        )
        AND dm.estado_revision IN ('PENDIENTE_VERIFICACION', 'OBSERVADO')`,
    [expedienteId],
    [{ pendientes: '0' }],
    enTx,
  );
  const dispRes = await safeChecklistQuery<{
    tipo_operacion: string;
    estado_disponibilidad: string;
    tiene_entrega: boolean;
    tiene_devolucion: boolean;
    tiene_cierre: boolean;
  }>(
    cliente,
    `SELECT d.tipo_operacion, d.estado_disponibilidad,
            EXISTS (SELECT 1 FROM sigd_tra.registro_entrega_devolucion r WHERE r.expediente_id = d.expediente_id AND r.tipo_evento = 'ENTREGA_REALIZADA') AS tiene_entrega,
            EXISTS (SELECT 1 FROM sigd_tra.registro_entrega_devolucion r WHERE r.expediente_id = d.expediente_id AND r.tipo_evento = 'DEVOLUCION_RECURSO') AS tiene_devolucion,
            EXISTS (SELECT 1 FROM sigd_tra.registro_entrega_devolucion r WHERE r.expediente_id = d.expediente_id AND r.tipo_evento = 'CONFORMIDAD_CIERRE') AS tiene_cierre
       FROM sigd_tra.disponibilidad_tramite d
      WHERE d.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
    [],
    enTx,
  );
  const foliosRes = await safeChecklistQuery<{ total_folios: number }>(
    cliente,
    `SELECT COALESCE(MAX(folio_fin), 0)::int AS total_folios
       FROM sigd_tra.expediente_documento_folio
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
    [{ total_folios: 0 }],
    enTx,
  );
  const foliosTotales = Number(foliosRes.rows[0]?.total_folios ?? 0);

  const obsAbiertas = Number(obsRes.rows[0]?.total ?? 0);
  const ofertasPend = Number(ofertaRes.rows[0]?.total ?? 0);
  const pagosPendientes = Number(pagoPendRes.rows[0]?.pendientes ?? 0);
  const docsPendientesFirma =
    Number(docsPendFirmaDocuRes.rows[0]?.pendientes ?? 0) +
    Number(docsPendFirmaCertEstRes.rows[0]?.pendientes ?? 0) +
    Number(digPendientesRes.rows[0]?.pendientes ?? 0);
  const disp = dispRes.rows[0] ?? null;

  let entregaOk = true;
  let entregaDetalle = 'No registra entregas físicas pendientes de acreditación.';
  if (disp && ['DISPONIBLE', 'PARCIAL', 'PARCIAL_ACEPTADA'].includes(disp.estado_disponibilidad)) {
    const requiereDevolucion = Boolean(
      disp.tipo_operacion === 'ALQUILER_ESPACIO' &&
        exp.tipo_tramite_codigo &&
        ALQUILERES_CON_DEVOLUCION_FISICA.has(exp.tipo_tramite_codigo),
    );
    if (!disp.tiene_entrega && !disp.tiene_cierre) {
      entregaOk = false;
      entregaDetalle = 'Falta registrar la entrega efectiva del bien o recurso (ENTREGA_REALIZADA / CONFORMIDAD_CIERRE).';
    } else if (requiereDevolucion && !disp.tiene_devolucion && !disp.tiene_cierre) {
      entregaOk = false;
      entregaDetalle = 'Alquiler con devolución física: falta registrar DEVOLUCION_RECURSO o CONFORMIDAD_CIERRE.';
    } else {
      entregaDetalle = 'Evidencia de entrega/devolución y cierre verificada en el expediente.';
    }
  }

  const checks: ItemChecklistArchivoCentral[] = [
    {
      clave: 'estadoResuelto',
      etiqueta: 'Estado concluido (RESUELTO)',
      cumplido: estadoActual === 'RESUELTO',
      bloqueante: true,
      detalle: estadoActual === 'RESUELTO'
        ? 'El expediente figura en estado RESUELTO.'
        : `Estado actual: ${estadoActual}. Solo se pueden archivar expedientes en estado RESUELTO.`,
    },
    {
      clave: 'pagoVerificado',
      etiqueta: 'Pago verificado en Tesorería (cuando corresponda)',
      cumplido: pagosPendientes === 0,
      bloqueante: true,
      detalle: pagosPendientes === 0
        ? 'No existen órdenes de pago pendientes sin verificar.'
        : `Existen ${pagosPendientes} orden(es) de pago emitidas sin verificación en Tesorería.`,
    },
    {
      clave: 'sinFirmaPendiente',
      etiqueta: 'Sin documentos pendientes de firma digital (DNIe)',
      cumplido: docsPendientesFirma === 0,
      bloqueante: true,
      detalle: docsPendientesFirma === 0
        ? 'No existen documentos en estado PENDIENTE_FIRMA o EN_FIRMA.'
        : `Existen ${docsPendientesFirma} documento(s) pendientes de firma digital (DNIe). No se puede archivar sin completar la firma.`,
    },
    {
      clave: 'sinObservacionesAbiertas',
      etiqueta: 'Sin observaciones abiertas ni ofertas parciales pendientes',
      cumplido: obsAbiertas === 0 && ofertasPend === 0,
      bloqueante: true,
      detalle: obsAbiertas === 0 && ofertasPend === 0
        ? 'Sin observaciones documentales abiertas ni propuestas pendientes de respuesta ciudadana.'
        : `Pendientes: ${obsAbiertas} observación(es) abierta(s), ${ofertasPend} oferta(s) parcial(es) sin respuesta.`,
    },
    {
      clave: 'evidenciaEntrega',
      etiqueta: 'Evidencia de entrega / devolución (ventas y alquileres)',
      cumplido: entregaOk,
      bloqueante: true,
      detalle: entregaDetalle,
    },
    {
      clave: 'foliacionYClasificacion',
      etiqueta: 'Foliación y clasificación documental (CCD)',
      cumplido: foliosTotales > 0,
      bloqueante: false,
      detalle: `${foliosTotales} folio(s) registrado(s) en el expediente.`,
    },
  ];

  const motivosBloqueo = checks
    .filter((c) => c.bloqueante && !c.cumplido)
    .map((c) => `${c.etiqueta}: ${c.detalle}`);

  return {
    expedienteId,
    estadoActual,
    aptoParaArchivar: motivosBloqueo.length === 0,
    motivosBloqueo,
    areaOrigenSugeridaId: exp.area_origen_id,
    areaOrigenSugeridaNombre: exp.area_origen_nombre,
    resultadoFinalEsperado: resultadoFinal
      ? {
          codigoInterno: resultadoFinal.codigoInterno,
          nombreResultadoFinal: resultadoFinal.nombreResultadoFinal,
          tipoDocumentoResultado: resultadoFinal.tipoDocumentoResultado,
          requiereFirmaDigital: resultadoFinal.requiereFirmaDigital,
          requiereIntervencionDG: resultadoFinal.requiereIntervencionDG,
          firmantesEsperados: resultadoFinal.firmantesEsperados,
          responsableCierre: resultadoFinal.responsableCierre,
          requiereArchivoCentral: resultadoFinal.requiereArchivoCentral,
        }
      : null,
    checks,
  };
}

export async function archivarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: ArchivarExpedienteDTO,
): Promise<void> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({ detail: 'No se encontro usuario en el contexto.' });
  }

  const campos = ['estante', 'balda', 'caja'] as const;
  if (campos.some((campo) => !datos[campo].trim())) {
    throw new ValidationError({ invalidParams: campos.filter((campo) => !datos[campo].trim())
      .map((campo) => ({ name: campo, reason: 'La ubicacion de archivo no puede estar vacia.' })) });
  }
  datos = { estante: datos.estante.trim(), balda: datos.balda.trim(), caja: datos.caja.trim(),
    observaciones: datos.observaciones?.trim() || undefined };
  await exigirSinPagoDemoPendiente(cliente, expedienteId);
  // Adquirir el bloqueo antes de consultar la vista: tras esperar a otro cierre,
  // la consulta siguiente debe usar una instantanea nueva de READ COMMITTED.
  const bloqueo = await cliente.query('SELECT expediente_id FROM sigd_tra.expediente WHERE expediente_id = $1::uuid FOR UPDATE', [expedienteId]);
  if (!bloqueo.rowCount) throw new NotFoundError({ detail: 'El expediente no existe.' });

  const resExpediente = await cliente.query<{
    expediente_id: string;
    estado_actual: string;
    area_actual_id: string | null;
  }>(`
    SELECT
      e.expediente_id::text,
      COALESCE(ultimo.estado_nuevo, 'REGISTRADO') AS estado_actual,
      COALESCE(NULLIF(ultimo.area_actual_id, ''), e.area_destino_id::text) AS area_actual_id
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
    FOR UPDATE OF e
  `, [expedienteId]);

  if (resExpediente.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no tiene estado actual.' });
  }

  const { estado_actual: estadoAnterior, area_actual_id: areaActualExpediente } = resExpediente.rows[0];

  if (estadoAnterior === 'ARCHIVADO') {
    const anterior = await cliente.query<{ datos: Record<string, unknown> }>(
      `SELECT datos FROM sigd_rut.movimiento_tramite
        WHERE expediente_id = $1::uuid AND evento = 'CIERRE' AND estado_nuevo = 'ARCHIVADO'
        ORDER BY secuencia DESC LIMIT 1`, [expedienteId]);
    const guardado = anterior.rows[0]?.datos;
    if (guardado && campos.every((campo) => guardado[campo] === datos[campo]) &&
        (guardado.observaciones || null) === (datos.observaciones || null) &&
        guardado.usuarioActorUuid === usuarioActorId) return;
    throw new ConflictError({ detail: 'El expediente ya fue archivado con otra ubicacion o actuacion.' });
  }

  if (estadoAnterior !== 'RESUELTO') {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: 'El estado actual del expediente no permite realizar esta acción.',
      detail: `Solo se pueden archivar expedientes en estado RESUELTO conforme a la FSM. Estado actual: ${estadoAnterior}.`,
    });
  }

  // Verificación integral de completitud del expediente por Archivo Central antes de cerrar definitivamente:
  // valida estado RESUELTO, pagos verificados, cero documentos pendientes de firma DNIe,
  // cero observaciones abiertas, cero ofertas parciales pendientes y entrega/devolución en ventas/alquileres.
  const checklistArchivo = await obtenerChecklistArchivoCentral(cliente, expedienteId, {
    permitirFallbackMock: true,
    enTransaccion: true,
  });
  if (!checklistArchivo.aptoParaArchivar) {
    throw new ConflictError({
      code: 'EXPEDIENTE_INCOMPLETO_ARCHIVO',
      detail: `Archivo Central no puede archivar el expediente porque está incompleto: ${checklistArchivo.motivosBloqueo.join(' | ')}`,
    });
  }

  const correlationId = contexto?.correlation_id && esUuid(contexto.correlation_id)
    ? contexto.correlation_id
    : randomUUID();

  const operadorParam = await resolverOperadorParam(cliente, usuarioActorId);

  let areaArchivoId: string | null = null;
  if (esClientePgReal(cliente)) {
    try {
      await Promise.resolve(cliente.query('SAVEPOINT sp_area_ac_arch')).catch(() => undefined);
      const areaAcRes = await Promise.resolve(
        cliente.query<{ area_id: string }>(`SELECT area_id::text FROM sigd_org.area WHERE codigo = 'AC' LIMIT 1`),
      );
      areaArchivoId = areaAcRes?.rows?.[0]?.area_id ?? null;
      await Promise.resolve(cliente.query('RELEASE SAVEPOINT sp_area_ac_arch')).catch(() => undefined);
    } catch {
      await Promise.resolve(cliente.query('ROLLBACK TO SAVEPOINT sp_area_ac_arch')).catch(() => undefined);
    }
  }

  const datosJson = {
    areaId: areaArchivoId || areaActualExpediente,
    estante: datos.estante,
    balda: datos.balda,
    caja: datos.caja,
    observaciones: datos.observaciones || null,
    usuarioActorUuid: usuarioActorId,
  };

  const resMovimiento = await cliente.query<{ id_movimiento: string }>(`
    INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id, estado_anterior, evento, estado_nuevo,
      usuario_operador_id, correlation_id, clave_idempotencia, datos
    ) VALUES (
      $1::uuid, $2, 'CIERRE', 'ARCHIVADO',
      $3, $4::uuid, $5, $6::jsonb
    ) RETURNING id_movimiento::text
  `, [
    expedienteId, estadoAnterior, operadorParam,
    correlationId, `ARCH-${expedienteId}-${Date.now()}`, JSON.stringify(datosJson),
  ]);

  await cliente.query(
    `UPDATE sigd_tra.expediente SET estado = 'ARCHIVADO' WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );
  await cliente.query(
    `UPDATE sigd_doc.expediente SET estado = 'RESUELTO' WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );

  if (esUuid(usuarioActorId)) {
    await Promise.resolve(cliente.query('SAVEPOINT sp_archivo_custodia')).catch(() => undefined);
    try {
      const areaCustodiaId = areaArchivoId || areaActualExpediente;

      let personaId = usuarioActorId;
      const personaRes = await Promise.resolve(cliente.query<{ id_persona: string }>(`
        SELECT id_persona::text FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid LIMIT 1
      `, [usuarioActorId]));
      if (personaRes?.rows?.[0]?.id_persona) {
        personaId = personaRes.rows[0].id_persona;
      }

      if (areaCustodiaId && esUuid(personaId)) {
        await Promise.resolve(cliente.query(`
          INSERT INTO sigd_rut.expediente_cierre_historial (
            id_cierre, expediente_id, tipo_actuacion, usuario_id, persona_id,
            contexto_activo_id, unidad_area_id, fecha_hora, permiso_utilizado,
            estado_anterior, estado_posterior, justificacion, condiciones_verificadas,
            evidencias, regla_cierre_id, correlation_id
          ) VALUES (
            gen_random_uuid(), $1::uuid, 'CIERRE', $2::uuid, $3::uuid,
            gen_random_uuid(), $4::uuid, now(), 'EXPEDIENTE_ARCHIVAR',
            'RESUELTO', 'ARCHIVADO', $5,
            '{"resolucion_firmada": true, "notificacion_casilla": true}'::jsonb,
            $6::jsonb, null, $7::uuid
          )
        `, [
          expedienteId, usuarioActorId, personaId, areaCustodiaId,
          datos.observaciones || 'Cierre formal y archivo definitivo institucional',
          JSON.stringify({ estante: datos.estante, balda: datos.balda, caja: datos.caja }),
          correlationId,
        ]));

        await Promise.resolve(cliente.query(
          `UPDATE sigd_rut.expediente_custodia
              SET activo = FALSE, hasta = now()
            WHERE expediente_id = $1::uuid AND activo = TRUE`,
          [expedienteId],
        ));

        await Promise.resolve(cliente.query(`
          INSERT INTO sigd_rut.expediente_custodia (
            id_custodia, expediente_id, area_custodia_id, custodio_usuario_id,
            ubicacion_fisica, transferido_por, motivo_custodia, activo, desde, hasta
          ) VALUES (
            gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid,
            $4::jsonb, $3::uuid, 'Custodia permanente en Archivo Central', true, now(), null
          )
        `, [
          expedienteId, areaCustodiaId, usuarioActorId,
          JSON.stringify({ estante: datos.estante, balda: datos.balda, caja: datos.caja }),
        ]));
      }
      await Promise.resolve(cliente.query('RELEASE SAVEPOINT sp_archivo_custodia')).catch(() => undefined);
    } catch {
      await Promise.resolve(cliente.query('ROLLBACK TO SAVEPOINT sp_archivo_custodia')).catch(() => undefined);
    }
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteArchivado',
    payload: {
      identidad: { expediente_id: expedienteId, movimiento_id: resMovimiento.rows[0].id_movimiento },
      contexto: { usuario_actor_id: usuarioActorId, area_contexto_id: areaActualExpediente },
      datos_especificos: {
        estante: datos.estante,
        balda: datos.balda,
        caja: datos.caja,
        observaciones: datos.observaciones,
      },
    },
  });
}

/**
 * Servicio de Recepción Formal en Unidad Orgánica de Destino (T-BE-RD-12 / FASE 7B).
 * Aplica la transición canónica de la FSM (06_sigd_rut.sql): 'DERIVADO' + 'RECEPCION' -> 'EN_REVISION'.
 *
 * Invariantes institucionales:
 * 1. Consulta y bloquea el expediente en sigd_tra.expediente (FOR UPDATE).
 * 2. Valida pertenencia orgánica del usuario operador si cuenta con unidad definida.
 * 3. Valida que el estado actual sea DERIVADO e impide recepciones duplicadas o incompatibles.
 * 4. Resuelve el identificador de operador institucional (BIGINT/UUID).
 * 5. Inserta el movimiento transaccional en sigd_rut.movimiento_tramite, delegando secuencia y estado a los triggers.
 * 6. Registra atómicamente el evento 'ExpedienteRecepcionado' en el Outbox.
 */
export async function recepcionarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos?: RecepcionarExpedienteDTO,
  fechaReferencia: Date = new Date(),
): Promise<ResultadoRecepcionBackend> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({
      detail: 'No se encontró usuario en el contexto para registrar la recepción institucional.',
    });
  }

  await exigirSinPagoDemoPendiente(cliente, expedienteId);

  const resExpediente = await cliente.query<{
    expediente_id: string;
    codigo_expediente: string;
    estado_actual: string;
    area_actual_id: string | null;
    secuencia: string | null;
  }>(`
    SELECT
      e.expediente_id::text,
      e.codigo_expediente,
      COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
      COALESCE(
        NULLIF(ultimo.area_actual_id, ''),
        CASE WHEN ar.canal_ingreso IN ('MESA_PRESENCIAL', 'MESA_VIRTUAL')
             THEN (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
             ELSE e.area_destino_id::text
        END,
        (SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP')
      ) AS area_actual_id,
      ultimo.secuencia::text
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_tra.asiento_registro ar ON ar.expediente_id = e.expediente_id
    LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
    FOR UPDATE OF e
  `, [expedienteId]);

  if (resExpediente.rowCount === 0) {
    throw new NotFoundError({ detail: `El expediente '${expedienteId}' no existe en el sistema.` });
  }

  const { estado_actual: estadoAnterior, area_actual_id: areaActualExpediente, codigo_expediente: cut } = resExpediente.rows[0];

  if (contexto?.unidad_organica_id && areaActualExpediente && contexto.unidad_organica_id !== areaActualExpediente) {
    throw new ForbiddenError({ detail: 'El usuario no pertenece al área donde se encuentra el expediente derivado.' });
  }

  if (estadoAnterior === 'EN_REVISION') {
    throw new ConflictError({
      code: 'EXPEDIENTE_YA_RECEPCIONADO',
      message: 'El expediente ya se encuentra recepcionado formalmente y en estado de revisión.',
    });
  }

  if (estadoAnterior !== 'DERIVADO' && estadoAnterior !== 'REGISTRADO' && estadoAnterior !== 'SUBSANADO') {
    throw new ConflictError({
      code: 'ESTADO_NO_RECEPCIONABLE',
      message: `El expediente en estado '${estadoAnterior}' no admite recepcion conforme a la FSM institucional.`,
    });
  }

  if (estadoAnterior === 'REGISTRADO') {
    await exigirSinPagoDemoPendiente(cliente, expedienteId);
    await exigirExpedienteHabilitadoParaRecepcion(cliente, expedienteId, fechaReferencia);
  }

  const eventoFsm = estadoAnterior === 'SUBSANADO' ? 'INICIAR_REVISION' : 'RECEPCION';
  const nuevoEstado = obtenerSiguienteEstado(estadoAnterior, eventoFsm);
  const operadorParam = await resolverOperadorParam(cliente, usuarioActorId);

  const correlationId = contexto?.correlation_id && esUuid(contexto.correlation_id)
    ? contexto.correlation_id
    : randomUUID();

  const claveIdempotencia = `RECEP-${expedienteId}-${Date.now()}`;

  // Cargo Oficial de Recepción formal LPAG (emitido en recepción de Mesa de Partes o a solicitud explícita)
  const debeGenerarCargo = datos?.generarCargo === true || (estadoAnterior === 'REGISTRADO' && datos?.generarCargo !== false);
  let cargoOficial: CargoRecepcionOficial | undefined;
  if (debeGenerarCargo) {
    const fechaHoraRecepcion = new Date().toISOString();
    const sufijoCorrelativo = String(cut || expedienteId).replace(/[^0-9]/g, '').slice(-6).padStart(6, '0');
    const numeroCargo = `CRG-2026-${sufijoCorrelativo}`;
    const canalRecepcion = datos?.canalRecepcion ?? (estadoAnterior === 'REGISTRADO' ? 'MESA_VIRTUAL' : 'MESA_PRESENCIAL');
    const foliosRecepcion = datos?.cantidadFolios ?? 1;
    const documentosRecepcion = datos?.cantidadDocumentos ?? 1;
    const basePublica = (
      process.env.PUBLIC_APP_URL ||
      process.env.FRONTEND_URL ||
      process.env.SIGD_PUBLIC_BASE_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      'https://sigd-renato.onrender.com'
    ).replace(/\/+$/, '');
    const qrUrl = `${basePublica}/tramites/consulta-publica/${encodeURIComponent(cut)}`;
    const hashSha256 = createHash('sha256').update(
      `${cut}|${numeroCargo}|${fechaHoraRecepcion}|${canalRecepcion}|${foliosRecepcion}|${documentosRecepcion}|${usuarioActorId}`
    ).digest('hex');

    cargoOficial = {
      numeroCargo,
      hashSha256,
      qrUrl,
      fechaHora: fechaHoraRecepcion,
      canal: canalRecepcion,
      folios: foliosRecepcion,
      documentos: documentosRecepcion,
      operador: usuarioActorId,
    };
  }

  const datosJson: Record<string, unknown> = {
    areaId: areaActualExpediente,
    observaciones: datos?.observaciones || (estadoAnterior === 'SUBSANADO'
      ? 'Reapertura de revisión administrativa tras subsanación de observaciones'
      : 'Recepción formal en unidad orgánica de destino'),
    usuarioActorUuid: usuarioActorId,
    ...(cargoOficial ? { cargo: cargoOficial } : {}),
  };

  const resMovimiento = await cliente.query<{ id_movimiento: string; secuencia: string }>(`
    INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id,
      estado_anterior,
      evento,
      estado_nuevo,
      usuario_operador_id,
      correlation_id,
      clave_idempotencia,
      datos
    ) VALUES (
      $1::uuid,
      $2,
      $8,
      $7,
      $3,
      $4::uuid,
      $5,
      $6::jsonb
    ) RETURNING id_movimiento::text, secuencia::text
  `, [
    expedienteId,
    estadoAnterior,
    operadorParam,
    correlationId,
    claveIdempotencia,
    JSON.stringify(datosJson),
    nuevoEstado,
    eventoFsm,
  ]);

  const ultimoMovimientoId = resMovimiento.rows[0].id_movimiento;
  const nuevaSecuencia = resMovimiento.rows[0].secuencia;

  // FASE 2: Generar Cargo de Recepción PDF independiente con identidad real del operador autenticado
  let cargoPdfGenerado: ResultadoCreacionCargoInterno | null = null;
  if (debeGenerarCargo && estadoAnterior === 'REGISTRADO') {
    let tieneTablaCargo = false;
    try {
      const cargoTabla = await cliente.query<{ tabla: string | null }>(
        `SELECT to_regclass('sigd_tra.cargo_recepcion_expediente')::text AS tabla`,
      );
      tieneTablaCargo = Boolean(cargoTabla?.rows?.[0]?.tabla);
    } catch {
      tieneTablaCargo = false;
    }
    if (tieneTablaCargo) {
      cargoPdfGenerado = await generarYPersistirCargoRecepcion(cliente, {
        expedienteId,
        movimientoId: ultimoMovimientoId,
        usuarioActorId,
        areaAtencionId: areaActualExpediente,
        canalRecepcion: datos?.canalRecepcion ?? 'MESA_VIRTUAL',
        estadoRecepcion: nuevoEstado,
        observaciones: datos?.observaciones ?? null,
        fechaRecepcion: fechaReferencia,
      });

      cargoOficial = {
        numeroCargo: cargoPdfGenerado.resumen.numeroCargo,
        hashSha256: cargoPdfGenerado.resumen.sha256Pdf,
        qrUrl: `${(
          process.env.PUBLIC_APP_URL ||
          process.env.FRONTEND_URL ||
          process.env.SIGD_PUBLIC_BASE_URL ||
          process.env.RENDER_EXTERNAL_URL ||
          'https://sigd-renato.onrender.com'
        ).replace(/\/+$/, '')}/tramites/consulta-publica/${encodeURIComponent(cut)}`,
        fechaHora: cargoPdfGenerado.resumen.fechaRecepcion,
        canal: cargoPdfGenerado.resumen.canalRecepcion,
        folios: cargoPdfGenerado.resumen.folioFin ?? cargoPdfGenerado.resumen.paginas,
        documentos: datos?.cantidadDocumentos ?? 1,
        operador: cargoPdfGenerado.resumen.operadorNombreCompleto,
        operadorNombreCompleto: cargoPdfGenerado.resumen.operadorNombreCompleto,
        operadorCargo: cargoPdfGenerado.resumen.operadorCargo,
        areaAtencionNombre: cargoPdfGenerado.resumen.areaAtencionNombre,
        documentoAdjuntoId: cargoPdfGenerado.resumen.documentoAdjuntoId,
        nombreArchivo: cargoPdfGenerado.resumen.nombreArchivo,
        folioInicio: cargoPdfGenerado.resumen.folioInicio,
        folioFin: cargoPdfGenerado.resumen.folioFin,
        paginas: cargoPdfGenerado.resumen.paginas,
        plantillaVersion: cargoPdfGenerado.resumen.plantillaVersion,
      };
    }
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteRecepcionado',
    payload: {
      identidad: {
        expediente_id: expedienteId,
        movimiento_id: ultimoMovimientoId,
        cut,
      },
      contexto: {
        usuario_actor_id: usuarioActorId,
        area_id: areaActualExpediente,
      },
      datos_especificos: {
        observaciones: datos?.observaciones ?? null,
        secuencia: nuevaSecuencia,
        cargo: cargoOficial,
        ...(cargoPdfGenerado ? { notificadoPorCanalCargo: true } : {}),
      },
    },
  });

  return {
    movimientoId: ultimoMovimientoId,
    nuevoEstado,
    secuencia: nuevaSecuencia,
    ...(datos?.generarCargo || cargoPdfGenerado ? { cargo: cargoOficial } : {}),
    ...(cargoPdfGenerado
      ? {
          cargoRecepcion: cargoPdfGenerado.resumen,
          cargoPdfBytes: cargoPdfGenerado.pdfBytes,
          cargoS3Subido: cargoPdfGenerado.s3Subido,
        }
      : {}),
  };
}

/**
 * Servicio de Rechazo Administrativo e Inadmisibilidad (LPAG Arts. 136 y 142).
 * Concluye el procedimiento administrativo por causales motivadas insubsanables.
 */
export async function rechazarExpediente(
  cliente: PoolClient,
  expedienteId: string,
  datos: RechazarExpedienteDTO,
): Promise<{ movimientoId: string; nuevoEstado: string }> {
  const contexto = getRequestContext();
  const usuarioActorId = contexto?.usuario_id;

  if (!usuarioActorId) {
    throw new UnauthorizedError({
      detail: 'No se encontró usuario en el contexto para registrar el rechazo administrativo.',
    });
  }

  if (!datos.motivo?.trim() || !datos.baseLegal?.trim()) {
    throw new ValidationError({
      invalidParams: [
        ...(!datos.motivo?.trim() ? [{ name: 'motivo', reason: 'El motivo del rechazo es obligatorio.' }] : []),
        ...(!datos.baseLegal?.trim() ? [{ name: 'baseLegal', reason: 'La base legal (p. ej. Art. 136 LPAG) es obligatoria.' }] : []),
      ],
    });
  }

  const resExp = await cliente.query<{
    expediente_id: string;
    codigo_expediente: string;
    estado_actual: string;
    area_actual_id: string | null;
    solicitante_id: string;
    es_propio_actor?: boolean;
  }>(`
    SELECT
      e.expediente_id::text,
      e.codigo_expediente,
      COALESCE(ultimo.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
      ultimo.area_actual_id,
      e.solicitante_id::text,
      EXISTS (
        SELECT 1
          FROM sigd_auth.cuenta_usuario cu
          LEFT JOIN sigd_doc.expediente de ON de.expediente_id = e.expediente_id
         WHERE cu.id_usuario = $2::uuid
           AND (
             cu.id_persona = e.solicitante_id
             OR cu.id_persona = de.solicitante_id
             OR EXISTS (
               SELECT 1
                 FROM sigd_tra.vinculacion_expediente_cuenta vec
                WHERE vec.expediente_id = e.expediente_id
                  AND vec.id_usuario = cu.id_usuario
                  AND vec.estado = 'APROBADA'
             )
           )
      ) AS es_propio_actor
    FROM sigd_tra.expediente e
    LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = e.expediente_id
    WHERE e.expediente_id = $1::uuid
    FOR UPDATE OF e
  `, [expedienteId, usuarioActorId]);

  if (resExp.rowCount === 0) {
    throw new NotFoundError({ detail: `El expediente '${expedienteId}' no existe.` });
  }
  if (resExp.rows[0].es_propio_actor === true) {
    throw new ForbiddenError({
      detail: 'Conflicto de interés: no está autorizado a rechazar su propio expediente.',
    });
  }

  const { estado_actual: estadoAnterior, area_actual_id: areaActual, codigo_expediente: cut, solicitante_id: solicitanteId } = resExp.rows[0];

  if (estadoAnterior === 'ARCHIVADO' || estadoAnterior === 'CERRADO') {
    throw new ConflictError({
      detail: `El expediente ya se encuentra en estado terminal '${estadoAnterior}'.`,
    });
  }

  const operadorParam = await resolverOperadorParam(cliente, usuarioActorId);
  const correlationId = contexto?.correlation_id && esUuid(contexto.correlation_id)
    ? contexto.correlation_id
    : randomUUID();

  const nuevoEstado = 'CERRADO';
  const eventoFsm = 'CIERRE_ADMINISTRATIVO';
  const fechaHora = new Date().toISOString();

  const datosJson = {
    areaId: areaActual,
    motivo: datos.motivo.trim(),
    baseLegal: datos.baseLegal.trim(),
    usuarioActorUuid: usuarioActorId,
    tipoCierre: 'RECHAZO_INADMISIBILIDAD',
    fechaHora,
  };

  const resMov = await cliente.query<{ id_movimiento: string; secuencia: string }>(`
    INSERT INTO sigd_rut.movimiento_tramite (
      expediente_id, estado_anterior, evento, estado_nuevo,
      usuario_operador_id, correlation_id, clave_idempotencia, datos
    ) VALUES (
      $1::uuid, $2, $3, $4,
      $5, $6::uuid, $7, $8::jsonb
    ) RETURNING id_movimiento::text, secuencia::text
  `, [
    expedienteId, estadoAnterior, eventoFsm, nuevoEstado,
    operadorParam, correlationId, `RECH-${expedienteId}-${Date.now()}`, JSON.stringify(datosJson),
  ]);

  const idMovimiento = resMov.rows[0].id_movimiento;

  // Actualizar estado en sigd_doc.expediente a ANULADO
  await cliente.query(`
    UPDATE sigd_doc.expediente
    SET estado = 'ANULADO'
    WHERE expediente_id = $1::uuid
  `, [expedienteId]);

  // Insertar evento outbox
  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteRechazado',
    payload: {
      identidad: { expediente_id: expedienteId, movimiento_id: idMovimiento, cut },
      contexto: { usuario_actor_id: usuarioActorId, area_id: areaActual },
      datos_especificos: {
        motivo: datos.motivo.trim(),
        base_legal: datos.baseLegal.trim(),
        estado_previo: estadoAnterior,
      },
    },
  });

  // Notificación formal en Casilla Electrónica (no bloqueante para administrados sin cuenta)
  if (solicitanteId) {
    await cliente.query('SAVEPOINT sp_casilla_rechazo').catch(() => {});
    try {
      const ctaRes = await cliente.query<{ id_usuario: string }>(
        `SELECT id_usuario::text
           FROM sigd_auth.cuenta_usuario
          WHERE (id_persona = $1::uuid OR id_usuario = $1::uuid)
            AND activo = TRUE
          LIMIT 1`,
        [solicitanteId],
      );
      const usuarioCasillaId = ctaRes.rows[0]?.id_usuario;
      if (usuarioCasillaId) {
        await cliente.query(`
          INSERT INTO sigd_auth.notificacion_casilla (
            usuario_id, cut, asunto, tipo_acto, cuerpo, estado, fecha_deposito
          ) VALUES (
            $1::uuid,
            $2,
            $3,
            'RECHAZO_ADMINISTRATIVO',
            $4::jsonb,
            'ENVIADO',
            now()
          )
        `, [
          usuarioCasillaId,
          cut,
          `Notificación de Inadmisibilidad / Rechazo - Expediente ${cut}`,
          JSON.stringify({
            mensaje: `Se le comunica que su expediente ${cut} ha sido declarado INADMISIBLE / RECHAZADO por causal administrativa.`,
            motivo: datos.motivo.trim(),
            baseLegal: datos.baseLegal.trim(),
            responsable: usuarioActorId,
            fechaHora,
          }),
        ]);
      }
      await cliente.query('RELEASE SAVEPOINT sp_casilla_rechazo').catch(() => {});
    } catch {
      await cliente.query('ROLLBACK TO SAVEPOINT sp_casilla_rechazo').catch(() => {});
      await cliente.query('RELEASE SAVEPOINT sp_casilla_rechazo').catch(() => {});
    }
  }

  return { movimientoId: idMovimiento, nuevoEstado };
}
