import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { AppError } from '../../shared/domain/errors/app-error.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { EnrutabilidadService } from './enrutabilidad.service.js';
import { TupaDestinoService } from './tupaDestino.service.js';
import { resolverOperadorBigInt } from './derivaciones.service.js';
import {
  registrarVinculoMovimientoActuacion,
  validarSustentoDocumentalParaActuacion,
  type DocumentoSustentoVerificado,
} from '../docucore/motorDocumental.service.js';
import type {
  DevolverExpedienteDTO,
  RegistrarObservacionInternaDTO,
  ResponderObservacionInternaDTO,
  VerificarObservacionInternaDTO,
} from './dto/observacionInterna.dto.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TIPOS_ACTO_CASILLERO_INTERNO_RUTADOC = [
  'OBSERVACION_INTERNA_EXPEDIENTE',
  'DEVOLUCION_INTERNA_EXPEDIENTE',
  'RESPUESTA_OBSERVACION_INTERNA',
  'VERIFICACION_OBSERVACION_INTERNA',
] as const;

export type EstadoObservacionInterna =
  | 'PENDIENTE_ATENCION'
  | 'RESPONDIDA_PENDIENTE_VERIFICACION'
  | 'VERIFICADA_CONFORME'
  | 'RECHAZADA_INSUFICIENTE';

export interface RespuestaObservacionInternaDto {
  respuestaId: string;
  observacionInternaId: string;
  numeroSecuencia: number;
  tipoActuacion: 'RESPUESTA_INTERNA' | 'VERIFICACION_CONFORME' | 'VERIFICACION_RECHAZADA';
  areaActorId: string;
  areaActorCodigo: string | null;
  areaActorNombre: string | null;
  usuarioActorId: string;
  actorNombre: string | null;
  detalle: string;
  documentoRespuestaId: string | null;
  documentoRespuestaTipo: string | null;
  documentoRespuestaNumero: string | null;
  documentoRespuestaEstado: string | null;
  documentoRespuestaVersion: number | null;
  documentoRespuestaSha256: string | null;
  anexos: Array<{ tipo: string; referencia: string; descripcion?: string }>;
  creadoEn: string;
}

export interface ObservacionInternaDto {
  observacionInternaId: string;
  expedienteId: string;
  numeroObservacion: number;
  estado: EstadoObservacionInterna;
  areaEmisoraId: string;
  areaEmisoraCodigo: string | null;
  areaEmisoraNombre: string | null;
  areaDestinoId: string;
  areaDestinoCodigo: string | null;
  areaDestinoNombre: string | null;
  usuarioEmisorId: string;
  emisorNombre: string | null;
  estadoExpedienteAlObservar: string;
  motivo: string;
  documentosFaltantes: string[];
  anexosReferencias: Array<{ tipo: string; referencia: string; descripcion?: string }>;
  documentoSustentoId: string | null;
  documentoSustentoTipo: string | null;
  documentoSustentoNumero: string | null;
  documentoSustentoEstado: string | null;
  documentoSustentoVersion: number | null;
  documentoSustentoSha256: string | null;
  movimientoOrigenId: string | null;
  esConDevolucion: boolean;
  movimientoDevolucionId: string | null;
  movimientoDevolucionFechaHora: string | null;
  fechaLimite: string | null;
  creadoEn: string;
  actualizadoEn: string;
  respuestas: RespuestaObservacionInternaDto[];
}

export interface RutaDevolucionPermitidaDto {
  areaId: string;
  codigo: string | null;
  nombre: string;
  esRemitenteInmediato: boolean;
  enrutable: boolean;
  permitida: boolean;
  motivo: string;
}

export interface EvaluacionRutasDevolucion {
  areaRemitenteInmediataId: string | null;
  movimientoIngresoId: string | null;
  rutas: RutaDevolucionPermitidaDto[];
}

export interface NotificacionInternaRutaDocDto {
  id: string;
  asunto: string;
  tipoActo: string;
  cut: string | null;
  estado: string;
  fechaDeposito: string;
  fechaLectura: string | null;
  cuerpo: Record<string, unknown>;
}

export async function verificarTablasM75(db: Pool | PoolClient): Promise<boolean> {
  try {
    const res = await db.query<{ obs: string | null; resp: string | null }>(
      `SELECT to_regclass('sigd_rut.observacion_interna_expediente')::text AS obs,
              to_regclass('sigd_rut.observacion_interna_respuesta')::text AS resp`,
    );
    return Boolean(res.rows[0]?.obs && res.rows[0]?.resp);
  } catch {
    return false;
  }
}

export async function verificarObservacionesInternasPendientes(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<{ pendientes: number; total: number }> {
  if (!(await verificarTablasM75(db))) {
    return { pendientes: 0, total: 0 };
  }
  const res = await db.query<{ pendientes: string; total: string }>(
    `SELECT count(*) FILTER (WHERE estado <> 'VERIFICADA_CONFORME')::text AS pendientes,
            count(*)::text AS total
       FROM sigd_rut.observacion_interna_expediente
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );
  return {
    pendientes: Number(res.rows[0]?.pendientes ?? 0),
    total: Number(res.rows[0]?.total ?? 0),
  };
}

export async function evaluarRutasDevolucionPermitidas(
  db: Pool | PoolClient,
  expedienteId: string,
  areaActualId: string | null | undefined,
  enrutabilidadSvc: EnrutabilidadService,
  tupaDestinoSvc: TupaDestinoService,
): Promise<EvaluacionRutasDevolucion> {
  if (!areaActualId || !UUID_RE.test(areaActualId)) {
    return { areaRemitenteInmediataId: null, movimientoIngresoId: null, rutas: [] };
  }

  const resDerivs = await db.query<{
    id_movimiento: string;
    secuencia: string;
    area_origen_id: string | null;
    area_destino_id: string | null;
    es_devolucion: boolean;
  }>(
    `SELECT id_movimiento::text,
            secuencia::text,
            NULLIF(datos->>'areaOrigenId', '') AS area_origen_id,
            NULLIF(datos->>'areaId', '') AS area_destino_id,
            COALESCE((datos->>'es_devolucion_interna')::boolean, false) AS es_devolucion
       FROM sigd_rut.movimiento_tramite
      WHERE expediente_id = $1::uuid
        AND evento = 'DERIVACION'
      ORDER BY secuencia DESC, fecha_hora DESC`,
    [expedienteId],
  );

  // Última derivación ordinaria o devolución que ingresó el expediente al área actual
  const ingresoActual = resDerivs.rows.find(
    (m) => m.area_destino_id === areaActualId && m.area_origen_id && m.area_origen_id !== areaActualId,
  );
  const areaRemitenteInmediataId = ingresoActual?.area_origen_id ?? null;
  const movimientoIngresoId = ingresoActual?.id_movimiento ?? null;

  const destinoTupa = await tupaDestinoSvc.resolverDestinoTupa(expedienteId, db).catch(() => null);
  const resMp = await db.query<{ area_id: string }>(
    `SELECT area_id::text FROM sigd_org.area WHERE codigo = 'MP' LIMIT 1`,
  );
  const areaMpId = resMp.rows[0]?.area_id ?? null;

  const candidatasSet = new Set<string>();
  if (areaRemitenteInmediataId && UUID_RE.test(areaRemitenteInmediataId)) {
    candidatasSet.add(areaRemitenteInmediataId);
  }
  for (const m of resDerivs.rows) {
    if (m.area_origen_id && UUID_RE.test(m.area_origen_id) && m.area_origen_id !== areaActualId) {
      candidatasSet.add(m.area_origen_id);
    }
  }
  if (destinoTupa?.unidadResponsableId && destinoTupa.unidadResponsableId !== areaActualId) {
    candidatasSet.add(destinoTupa.unidadResponsableId);
  }
  if (areaMpId && areaMpId !== areaActualId) {
    candidatasSet.add(areaMpId);
  }

  const candidatas = Array.from(candidatasSet);
  if (candidatas.length === 0) {
    return { areaRemitenteInmediataId, movimientoIngresoId, rutas: [] };
  }

  const mapaEnrutabilidad = await enrutabilidadSvc.evaluarEnrutabilidadAreas(candidatas, db);
  const resAreas = await db.query<{ area_id: string; codigo: string | null; nombre: string }>(
    `SELECT area_id::text, codigo, nombre FROM sigd_org.area WHERE area_id = ANY($1::uuid[])`,
    [candidatas],
  );
  const metaArea = new Map(resAreas.rows.map((a) => [a.area_id, a]));

  const rutas: RutaDevolucionPermitidaDto[] = [];
  for (const areaId of candidatas) {
    const ev = mapaEnrutabilidad.get(areaId);
    const meta = metaArea.get(areaId);
    const esRemitenteInmediato = areaId === areaRemitenteInmediataId;
    const enrutable = Boolean(ev?.existe && ev?.vigente && ev?.enrutable);

    let permitida = false;
    let motivo = '';

    if (!esRemitenteInmediato) {
      if (areaMpId && areaId === areaMpId) {
        motivo =
          areaRemitenteInmediataId === null
            ? 'El expediente no registra derivación previa que habilite devolución hacia Mesa de Partes.'
            : 'No se permite devolver directamente a Mesa de Partes saltando unidades intermedias del circuito.';
      } else {
        motivo =
          areaRemitenteInmediataId === null
            ? 'No existe movimiento previo de derivación hacia la unidad actual para ejecutar una devolución controlada.'
            : 'La devolución controlada solo puede dirigirse a la unidad remitente inmediata para no saltar etapas.';
      }
    } else if (!enrutable) {
      motivo =
        !ev?.existe || !ev?.vigente
          ? 'La unidad remitente inmediata no está vigente.'
          : 'La unidad remitente inmediata no cuenta con personal habilitado para recibir el expediente sin dejarlo sin responsable.';
    } else {
      permitida = true;
      motivo = 'Unidad remitente inmediata enrutable y habilitada para recibir la devolución controlada.';
    }

    rutas.push({
      areaId,
      codigo: meta?.codigo ?? null,
      nombre: meta?.nombre ?? ev?.nombre ?? areaId,
      esRemitenteInmediato,
      enrutable,
      permitida,
      motivo,
    });
  }

  rutas.sort((a, b) => Number(b.permitida) - Number(a.permitida));
  return { areaRemitenteInmediataId, movimientoIngresoId, rutas };
}

export async function depositarNotificacionCasilleroInterno(
  db: Pool | PoolClient,
  params: {
    areaDestinoId: string;
    cut: string;
    expedienteId: string;
    tipoActo: (typeof TIPOS_ACTO_CASILLERO_INTERNO_RUTADOC)[number];
    asunto: string;
    claveBase: string;
    cuerpo: Record<string, unknown>;
  },
): Promise<void> {
  try {
    const reg = await db.query<{ existe: string | null }>(
      `SELECT to_regclass('sigd_auth.notificacion_casilla')::text AS existe`,
    );
    if (!reg.rows[0]?.existe) return;

    const usuariosRes = await db.query<{
      id_usuario: string;
      id_persona: string | null;
      correo: string | null;
    }>(
      `SELECT DISTINCT cu.id_usuario::text, cu.id_persona::text, cu.correo
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
        WHERE cu.activo = true
          AND ur.area_id = $1::uuid
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND rs.codigo IN ('DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES', 'TESORERIA')
          AND NOT EXISTS (
            SELECT 1
              FROM sigd_org.usuario_rol ur_c
              JOIN sigd_org.rol_sistema rs_c ON rs_c.rol_id = ur_c.rol_id
             WHERE ur_c.id_usuario = cu.id_usuario
               AND rs_c.codigo IN ('CIUDADANO', 'ESTUDIANTE')
               AND ur_c.vigente_desde <= now()
               AND (ur_c.vigente_hasta IS NULL OR ur_c.vigente_hasta > now())
          )
        LIMIT 20`,
      [params.areaDestinoId],
    );

    for (const u of usuariosRes.rows) {
      const idemKey = `notif:${params.claveBase}:${u.id_usuario}`;
      await db.query(
        `INSERT INTO sigd_auth.notificacion_casilla (
           usuario_id, persona_id, correo_destinatario, cut, asunto, tipo_acto,
           cuerpo, referencia, estado, fecha_deposito, idempotency_key
         ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::jsonb, $8, 'PUESTA_A_DISPOSICION', now(), $9)
         ON CONFLICT DO NOTHING`,
        [
          u.id_usuario,
          u.id_persona,
          u.correo,
          params.cut,
          params.asunto,
          params.tipoActo,
          JSON.stringify({ ...params.cuerpo, expedienteId: params.expedienteId, cut: params.cut }),
          params.expedienteId,
          idemKey,
        ],
      );
    }
  } catch {
    // Casillero interno es complementario al registro transaccional principal
  }
}

export async function listarObservacionesInternasExpediente(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<ObservacionInternaDto[]> {
  if (!(await verificarTablasM75(db))) return [];

  const resObs = await db.query<any>(
    `SELECT oi.observacion_interna_id::text,
            oi.expediente_id::text,
            oi.numero_observacion,
            oi.estado,
            oi.area_emisora_id::text,
            ae.codigo AS area_emisora_codigo,
            ae.nombre AS area_emisora_nombre,
            oi.area_destino_id::text,
            ad.codigo AS area_destino_codigo,
            ad.nombre AS area_destino_nombre,
            oi.usuario_emisor_id::text,
            COALESCE(pn.nombre_completo, cu.usuario) AS emisor_nombre,
            oi.estado_expediente_al_observar,
            oi.motivo,
            oi.documentos_faltantes,
            oi.anexos_referencias,
            oi.documento_sustento_id::text,
            td.codigo AS documento_sustento_tipo,
            di.numero_documento AS documento_sustento_numero,
            di.estado AS documento_sustento_estado,
            oi.documento_sustento_version,
            oi.documento_sustento_sha256,
            oi.movimiento_origen_id::text,
            oi.es_con_devolucion,
            oi.movimiento_devolucion_id::text,
            oi.movimiento_devolucion_fecha_hora::text,
            oi.fecha_limite::text,
            oi.creado_en::text,
            oi.actualizado_en::text
       FROM sigd_rut.observacion_interna_expediente oi
       JOIN sigd_org.area ae ON ae.area_id = oi.area_emisora_id
       JOIN sigd_org.area ad ON ad.area_id = oi.area_destino_id
       JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = oi.usuario_emisor_id
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
  LEFT JOIN sigd_doc.documento_interno di ON di.documento_interno_id = oi.documento_sustento_id
  LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
      WHERE oi.expediente_id = $1::uuid
      ORDER BY oi.numero_observacion DESC`,
    [expedienteId],
  );

  if (resObs.rows.length === 0) return [];

  const obsIds = resObs.rows.map((r) => r.observacion_interna_id);
  const resResp = await db.query<any>(
    `SELECT r.respuesta_id::text,
            r.observacion_interna_id::text,
            r.numero_secuencia,
            r.tipo_actuacion,
            r.area_actor_id::text,
            aa.codigo AS area_actor_codigo,
            aa.nombre AS area_actor_nombre,
            r.usuario_actor_id::text,
            COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre,
            r.detalle,
            r.documento_respuesta_id::text,
            td.codigo AS documento_respuesta_tipo,
            di.numero_documento AS documento_respuesta_numero,
            di.estado AS documento_respuesta_estado,
            r.documento_respuesta_version,
            r.documento_respuesta_sha256,
            r.anexos,
            r.creado_en::text
       FROM sigd_rut.observacion_interna_respuesta r
       JOIN sigd_org.area aa ON aa.area_id = r.area_actor_id
       JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = r.usuario_actor_id
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
  LEFT JOIN sigd_doc.documento_interno di ON di.documento_interno_id = r.documento_respuesta_id
  LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id
      WHERE r.observacion_interna_id = ANY($1::uuid[])
      ORDER BY r.numero_secuencia ASC`,
    [obsIds],
  );

  const respMap = new Map<string, RespuestaObservacionInternaDto[]>();
  for (const row of resResp.rows) {
    const arr = respMap.get(row.observacion_interna_id) ?? [];
    arr.push({
      respuestaId: row.respuesta_id,
      observacionInternaId: row.observacion_interna_id,
      numeroSecuencia: Number(row.numero_secuencia),
      tipoActuacion: row.tipo_actuacion,
      areaActorId: row.area_actor_id,
      areaActorCodigo: row.area_actor_codigo ?? null,
      areaActorNombre: row.area_actor_nombre ?? null,
      usuarioActorId: row.usuario_actor_id,
      actorNombre: row.actor_nombre ?? null,
      detalle: row.detalle,
      documentoRespuestaId: row.documento_respuesta_id ?? null,
      documentoRespuestaTipo: row.documento_respuesta_tipo ?? null,
      documentoRespuestaNumero: row.documento_respuesta_numero ?? null,
      documentoRespuestaEstado: row.documento_respuesta_estado ?? null,
      documentoRespuestaVersion:
        row.documento_respuesta_version !== null && row.documento_respuesta_version !== undefined
          ? Number(row.documento_respuesta_version)
          : null,
      documentoRespuestaSha256: row.documento_respuesta_sha256 ?? null,
      anexos: Array.isArray(row.anexos) ? row.anexos : [],
      creadoEn: row.creado_en,
    });
    respMap.set(row.observacion_interna_id, arr);
  }

  return resObs.rows.map((r) => ({
    observacionInternaId: r.observacion_interna_id,
    expedienteId: r.expediente_id,
    numeroObservacion: Number(r.numero_observacion),
    estado: r.estado,
    areaEmisoraId: r.area_emisora_id,
    areaEmisoraCodigo: r.area_emisora_codigo ?? null,
    areaEmisoraNombre: r.area_emisora_nombre ?? null,
    areaDestinoId: r.area_destino_id,
    areaDestinoCodigo: r.area_destino_codigo ?? null,
    areaDestinoNombre: r.area_destino_nombre ?? null,
    usuarioEmisorId: r.usuario_emisor_id,
    emisorNombre: r.emisor_nombre ?? null,
    estadoExpedienteAlObservar: r.estado_expediente_al_observar,
    motivo: r.motivo,
    documentosFaltantes: Array.isArray(r.documentos_faltantes) ? r.documentos_faltantes : [],
    anexosReferencias: Array.isArray(r.anexos_referencias) ? r.anexos_referencias : [],
    documentoSustentoId: r.documento_sustento_id ?? null,
    documentoSustentoTipo: r.documento_sustento_tipo ?? null,
    documentoSustentoNumero: r.documento_sustento_numero ?? null,
    documentoSustentoEstado: r.documento_sustento_estado ?? null,
    documentoSustentoVersion:
      r.documento_sustento_version !== null && r.documento_sustento_version !== undefined
        ? Number(r.documento_sustento_version)
        : null,
    documentoSustentoSha256: r.documento_sustento_sha256 ?? null,
    movimientoOrigenId: r.movimiento_origen_id ?? null,
    esConDevolucion: Boolean(r.es_con_devolucion),
    movimientoDevolucionId: r.movimiento_devolucion_id ?? null,
    movimientoDevolucionFechaHora: r.movimiento_devolucion_fecha_hora ?? null,
    fechaLimite: r.fecha_limite ?? null,
    creadoEn: r.creado_en,
    actualizadoEn: r.actualizado_en,
    respuestas: respMap.get(r.observacion_interna_id) ?? [],
  }));
}

export async function registrarObservacionInterna(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    cut: string;
    estadoActual: string;
    areaActualId: string;
    usuarioActorId: string;
    personaActorId: string;
    datos: RegistrarObservacionInternaDTO;
    enrutabilidadSvc: EnrutabilidadService;
    tupaDestinoSvc: TupaDestinoService;
  },
): Promise<{ idempotente: boolean; observacion: ObservacionInternaDto }> {
  if (!(await verificarTablasM75(cliente))) {
    throw new ConflictError({
      code: 'MIGRACION_75_REQUERIDA',
      message: 'Las tablas de observaciones internas (M75) no están habilitadas en esta base.',
    });
  }

  const { expedienteId, areaActualId, usuarioActorId, personaActorId, datos } = params;

  if (datos.clave_idempotencia) {
    const resIdem = await cliente.query<{
      observacion_interna_id: string;
      expediente_id: string;
      usuario_emisor_id: string;
      area_destino_id: string;
      motivo: string;
      documento_sustento_id: string | null;
      documento_sustento_version: number | null;
      documento_sustento_sha256: string | null;
    }>(
      `SELECT observacion_interna_id::text, expediente_id::text, usuario_emisor_id::text,
              area_destino_id::text, motivo, documento_sustento_id::text,
              documento_sustento_version, documento_sustento_sha256
         FROM sigd_rut.observacion_interna_expediente
        WHERE clave_idempotencia = $1
        LIMIT 1`,
      [datos.clave_idempotencia],
    );
    if ((resIdem.rowCount ?? 0) > 0) {
      const f = resIdem.rows[0];
      const mismoActor = f.expediente_id === expedienteId && f.usuario_emisor_id === usuarioActorId;
      const mismoDoc = (f.documento_sustento_id ?? null) === (datos.documento_interno_id ?? null);
      const mismaVer =
        datos.version_documental_esperada == null ||
        f.documento_sustento_version === datos.version_documental_esperada;
      const mismoSha =
        !datos.sha256_documento_esperado ||
        (f.documento_sustento_sha256 ?? '').toLowerCase() === datos.sha256_documento_esperado.toLowerCase();
      if (
        !mismoActor ||
        f.area_destino_id !== datos.area_destino_id ||
        f.motivo !== datos.motivo ||
        !mismoDoc ||
        !mismaVer ||
        !mismoSha
      ) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Conflicto de idempotencia: la clave pertenece a otra observación, expediente o operador.',
        });
      }
      const lista = await listarObservacionesInternasExpediente(cliente, expedienteId);
      const existente = lista.find((o) => o.observacionInternaId === f.observacion_interna_id);
      if (existente) {
        return { idempotente: true, observacion: existente };
      }
    }
  }

  if (!['EN_CALIFICACION', 'EN_REVISION'].includes(params.estadoActual)) {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${params.estadoActual} no admite registrar observaciones internas entre unidades.`,
    });
  }

  if (datos.area_destino_id === areaActualId) {
    throw new DomainError({
      code: 'OBSERVACION_MISMA_UNIDAD_NO_PERMITIDA',
      message: 'La observación interna debe dirigirse a otra unidad institucional participante, distinta al área actual.',
    });
  }

  const evalDest = await params.enrutabilidadSvc.evaluarEnrutabilidadAreas([datos.area_destino_id], cliente);
  const metaDest = evalDest.get(datos.area_destino_id);
  if (!metaDest || !metaDest.existe) {
    throw new NotFoundError({ detail: 'La unidad destinataria observada no existe.' });
  }
  if (!metaDest.vigente || !metaDest.enrutable) {
    throw new ConflictError({
      code: 'UNIDAD_OBSERVADA_NO_ENRUTABLE',
      message: `La unidad ${metaDest.nombre ?? datos.area_destino_id} no se encuentra vigente o sin personal habilitado para atender observaciones.`,
    });
  }

  // Verificar que la unidad observada haya participado en la ruta previa o pertenezca al TUPA del expediente
  const resRuta = await cliente.query<{ participante: boolean; mov_origen_id: string | null }>(
    `SELECT EXISTS (
              SELECT 1
                FROM sigd_rut.movimiento_tramite mt
               WHERE mt.expediente_id = $1::uuid
                 AND mt.evento = 'DERIVACION'
                 AND (mt.datos->>'areaOrigenId' = $2 OR mt.datos->>'areaId' = $2)
            ) AS participante,
            (
              SELECT mt2.id_movimiento::text
                FROM sigd_rut.movimiento_tramite mt2
               WHERE mt2.expediente_id = $1::uuid
                 AND mt2.evento = 'DERIVACION'
                 AND mt2.datos->>'areaId' = $3
               ORDER BY mt2.secuencia DESC, mt2.fecha_hora DESC
               LIMIT 1
            ) AS mov_origen_id`,
    [expedienteId, datos.area_destino_id, areaActualId],
  );
  const tupa = await params.tupaDestinoSvc.resolverDestinoTupa(expedienteId, cliente).catch(() => null);
  const esUnidadEnCircuito =
    Boolean(resRuta.rows[0]?.participante) ||
    tupa?.unidadResponsableId === datos.area_destino_id ||
    tupa?.unidadReceptoraId === datos.area_destino_id;
  if (!esUnidadEnCircuito) {
    throw new ConflictError({
      code: 'UNIDAD_AJENA_AL_CIRCUITO_EXPEDIENTE',
      message: 'Solo puede observarse internamente a unidades que hayan intervenido o formen parte del circuito del expediente.',
    });
  }

  const docSustento = await validarSustentoDocumentalParaActuacion(cliente, {
    expedienteId,
    accionRutaDoc: 'OBSERVAR_INTERNA',
    areaOrigenId: areaActualId,
    areaDestinoId: datos.area_destino_id,
    documentoInternoId: datos.documento_interno_id ?? null,
    versionDocumentalEsperada: datos.version_documental_esperada ?? null,
    sha256DocumentoEsperado: datos.sha256_documento_esperado ?? null,
  });

  const resSeq = await cliente.query<{ next_num: number }>(
    `SELECT COALESCE(MAX(numero_observacion), 0) + 1 AS next_num
       FROM sigd_rut.observacion_interna_expediente
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );
  const nextNum = Number(resSeq.rows[0]?.next_num ?? 1);
  const obsId = randomUUID();

  await cliente.query(
    `INSERT INTO sigd_rut.observacion_interna_expediente (
       observacion_interna_id, expediente_id, numero_observacion, estado,
       area_emisora_id, area_destino_id, usuario_emisor_id, persona_emisor_id,
       estado_expediente_al_observar, motivo, documentos_faltantes, anexos_referencias,
       documento_sustento_id, documento_sustento_version, documento_sustento_sha256,
       movimiento_origen_id, es_con_devolucion, fecha_limite, clave_idempotencia
     ) VALUES (
       $1::uuid, $2::uuid, $3, 'PENDIENTE_ATENCION',
       $4::uuid, $5::uuid, $6::uuid, $7::uuid,
       $8, $9, $10::jsonb, $11::jsonb,
       $12::uuid, $13, $14,
       $15::uuid, false, NULL, $16
     )`,
    [
      obsId,
      expedienteId,
      nextNum,
      areaActualId,
      datos.area_destino_id,
      usuarioActorId,
      personaActorId,
      params.estadoActual,
      datos.motivo,
      JSON.stringify(datos.documentos_faltantes ?? []),
      JSON.stringify(datos.anexos_referencias ?? []),
      docSustento?.documento_interno_id ?? null,
      docSustento?.version_documental ?? null,
      docSustento?.sha256_documento ?? null,
      resRuta.rows[0]?.mov_origen_id ?? null,
      datos.clave_idempotencia ?? null,
    ],
  );

  if (docSustento) {
    await registrarVinculoMovimientoActuacion(cliente, {
      documento: docSustento,
      expedienteId,
      accionRutaDoc: 'OBSERVAR',
      creadoPor: usuarioActorId,
      observacion: `Observación interna #${nextNum}: ${datos.motivo}`,
    });
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ObservacionInternaRegistrada',
    payload: {
      identidad: { expediente_id: expedienteId, observacion_interna_id: obsId },
      contexto: {
        usuario_actor_id: usuarioActorId,
        area_emisora_id: areaActualId,
        area_destino_id: datos.area_destino_id,
      },
      datos_especificos: {
        numero_observacion: nextNum,
        motivo: datos.motivo,
        documentos_faltantes: datos.documentos_faltantes ?? [],
        documento_sustento_id: docSustento?.documento_interno_id ?? null,
      },
    },
  });

  await depositarNotificacionCasilleroInterno(cliente, {
    areaDestinoId: datos.area_destino_id,
    cut: params.cut,
    expedienteId,
    tipoActo: 'OBSERVACION_INTERNA_EXPEDIENTE',
    asunto: `Observación interna #${nextNum} en expediente ${params.cut}`,
    claveBase: `obs_int:${obsId}`,
    cuerpo: {
      observacionInternaId: obsId,
      numeroObservacion: nextNum,
      areaEmisoraId: areaActualId,
      areaDestinoId: datos.area_destino_id,
      motivo: datos.motivo,
      documentosFaltantes: datos.documentos_faltantes ?? [],
    },
  });

  const lista = await listarObservacionesInternasExpediente(cliente, expedienteId);
  const creada = lista.find((o) => o.observacionInternaId === obsId)!;
  return { idempotente: false, observacion: creada };
}

export async function consultarReintentoIdempotenteDevolucion(
  cliente: PoolClient,
  expedienteId: string,
  usuarioActorId: string,
  datos: {
    clave_idempotencia?: string;
    area_destino_id: string;
    motivo: string;
    observacion_interna_id?: string | null;
    documento_interno_id?: string | null;
    version_documental_esperada?: number | null;
    sha256_documento_esperado?: string | null;
  },
): Promise<{
  id_movimiento: string;
  area_origen_id: string | null;
  area_destino_id: string | null;
  observacion_interna_id: string | null;
} | null> {
  if (!datos.clave_idempotencia) return null;
  const operadorId = resolverOperadorBigInt(usuarioActorId);
  const resIdem = await cliente.query<{
    id_movimiento: string;
    expediente_id: string;
    evento: string;
    usuario_operador_id: string;
    datos: any;
  }>(
    `SELECT id_movimiento::text, expediente_id::text, evento, usuario_operador_id::text, datos
       FROM sigd_rut.movimiento_tramite
      WHERE clave_idempotencia = $1
      LIMIT 1`,
    [datos.clave_idempotencia],
  );
  if ((resIdem.rowCount ?? 0) === 0) return null;

  const fila = resIdem.rows[0];
  if (
    fila.evento !== 'DERIVACION' ||
    !fila.datos?.es_devolucion_interna ||
    fila.expediente_id !== expedienteId ||
    fila.usuario_operador_id !== operadorId
  ) {
    throw new ConflictError({
      code: 'IDEMPOTENCY_CONFLICT',
      message: 'Conflicto de idempotencia: la clave pertenece a otro expediente, actuación o operador.',
    });
  }

  if (UUID_RE.test(usuarioActorId)) {
    let resOutbox: { rows?: Array<{ usuario_actor_id: string | null }> } | undefined;
    try {
      resOutbox = await cliente.query<{ usuario_actor_id: string | null }>(
        `SELECT payload->'contexto'->>'usuario_actor_id' AS usuario_actor_id
           FROM sigd_audit.evento_outbox
          WHERE payload->'identidad'->>'movimiento_id' = $1
            AND tipo_evento = 'ExpedienteDevueltoInternamente'
          LIMIT 1`,
        [fila.id_movimiento],
      );
    } catch (err) {
      if (err instanceof ConflictError || err instanceof AppError) throw err;
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
        message: 'No fue posible verificar la autoría previa de la clave de idempotencia de devolución.',
        detail: 'Error de infraestructura al consultar el evento outbox de devolución interna.',
      });
    }
    if (!resOutbox || !Array.isArray(resOutbox.rows)) {
      throw new AppError({
        status: 503,
        code: 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE',
        message: 'No fue posible verificar la autoría previa de la clave de idempotencia de devolución.',
        detail: 'La consulta de verificación de outbox devolvió una respuesta inválida.',
      });
    }
    const actorPrevio = resOutbox.rows[0]?.usuario_actor_id;
    if (actorPrevio && actorPrevio !== usuarioActorId) {
      throw new ConflictError({
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'Conflicto de idempotencia: la clave pertenece a un operador diferente.',
      });
    }
  }

  const d = fila.datos ?? {};
  const mismoDestino = d.areaId === datos.area_destino_id;
  const mismoMotivo = d.motivo === datos.motivo;
  const mismoDoc = (d.documento_interno_id ?? null) === (datos.documento_interno_id ?? null);
  const mismaObs =
    !datos.observacion_interna_id || d.observacion_interna_id === datos.observacion_interna_id;
  const verExistente = typeof d.version_documental_sustento === 'number' ? d.version_documental_sustento : null;
  const verSol = datos.version_documental_esperada ?? null;
  const mismaVer = verSol === null || (verExistente !== null && verExistente === verSol);
  const shaExistente = typeof d.sha256_documento_sustento === 'string' ? d.sha256_documento_sustento.toLowerCase() : null;
  const shaSol = datos.sha256_documento_esperado ? datos.sha256_documento_esperado.toLowerCase() : null;
  const mismoSha = shaSol === null || (shaExistente !== null && shaExistente === shaSol);

  if (!mismoDestino || !mismoMotivo || !mismoDoc || !mismaObs || !mismaVer || !mismoSha) {
    throw new ConflictError({
      code: 'IDEMPOTENCY_CONFLICT',
      message: 'Conflicto de idempotencia: la clave de devolución ya fue usada con datos o documento distinto.',
    });
  }

  return {
    id_movimiento: fila.id_movimiento,
    area_origen_id: typeof d.areaOrigenId === 'string' ? d.areaOrigenId : null,
    area_destino_id: typeof d.areaId === 'string' ? d.areaId : null,
    observacion_interna_id: typeof d.observacion_interna_id === 'string' ? d.observacion_interna_id : null,
  };
}

export async function devolverExpedienteControlado(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    cut: string;
    estadoActual: string;
    areaActualId: string;
    usuarioActorId: string;
    personaActorId: string;
    datos: DevolverExpedienteDTO;
    enrutabilidadSvc: EnrutabilidadService;
    tupaDestinoSvc: TupaDestinoService;
  },
): Promise<{
  idempotente: boolean;
  movimientoId: string;
  areaOrigenId: string;
  areaDestinoId: string;
  observacionInterna: ObservacionInternaDto | null;
  documentoSustento: DocumentoSustentoVerificado | null;
}> {
  const { expedienteId, areaActualId, usuarioActorId, personaActorId, datos } = params;
  const m75Ok = await verificarTablasM75(cliente);
  if (!m75Ok) {
    throw new ConflictError({
      code: 'MIGRACION_75_REQUERIDA',
      message: 'Las tablas de observaciones y devoluciones internas (M75) no están habilitadas.',
    });
  }

  if (!['EN_CALIFICACION', 'EN_REVISION'].includes(params.estadoActual)) {
    throw new DomainError({
      code: 'ESTADO_INVALIDO',
      message: `El expediente en estado ${params.estadoActual} no puede devolverse internamente (debe estar recepcionado EN_REVISION o EN_CALIFICACION).`,
    });
  }

  if (datos.area_destino_id === areaActualId) {
    throw new DomainError({
      code: 'DEVOLUCION_MISMA_UNIDAD_NO_PERMITIDA',
      message: 'No es válido devolver un expediente a la misma unidad en custodia actual.',
    });
  }

  const evalRutas = await evaluarRutasDevolucionPermitidas(
    cliente,
    expedienteId,
    areaActualId,
    params.enrutabilidadSvc,
    params.tupaDestinoSvc,
  );
  if (!evalRutas.areaRemitenteInmediataId) {
    throw new ConflictError({
      code: 'DEVOLUCION_SIN_ORIGEN_PREVIO',
      message: 'El expediente no registra derivación previa hacia esta unidad; no procede devolución interna.',
    });
  }
  const rutaElegida = evalRutas.rutas.find((r) => r.areaId === datos.area_destino_id);
  if (!rutaElegida || !rutaElegida.permitida) {
    throw new ConflictError({
      code: 'DEVOLUCION_DESTINO_NO_PERMITIDO',
      message:
        rutaElegida?.motivo ??
        'Destino de devolución no permitido: debe retornar únicamente a la unidad remitente inmediata enrutable sin saltar etapas.',
    });
  }

  const docSustento = await validarSustentoDocumentalParaActuacion(cliente, {
    expedienteId,
    accionRutaDoc: 'DEVOLVER_INTERNA',
    areaOrigenId: areaActualId,
    areaDestinoId: datos.area_destino_id,
    documentoInternoId: datos.documento_interno_id ?? null,
    versionDocumentalEsperada: datos.version_documental_esperada ?? null,
    sha256DocumentoEsperado: datos.sha256_documento_esperado ?? null,
  });

  // Validar o crear observación interna vinculada a esta devolución
  let obsIdVinculada: string | null = datos.observacion_interna_id ?? null;
  if (obsIdVinculada) {
    const resObs = await cliente.query<{
      observacion_interna_id: string;
      expediente_id: string;
      area_emisora_id: string;
      area_destino_id: string;
    }>(
      `SELECT observacion_interna_id::text, expediente_id::text, area_emisora_id::text, area_destino_id::text
         FROM sigd_rut.observacion_interna_expediente
        WHERE observacion_interna_id = $1::uuid
        FOR UPDATE`,
      [obsIdVinculada],
    );
    if ((resObs.rowCount ?? 0) === 0 || resObs.rows[0].expediente_id !== expedienteId) {
      throw new NotFoundError({ detail: 'La observación interna referenciada no pertenece al expediente.' });
    }
    if (
      resObs.rows[0].area_emisora_id !== areaActualId ||
      resObs.rows[0].area_destino_id !== datos.area_destino_id
    ) {
      throw new ConflictError({
        code: 'OBSERVACION_DESTINO_INCOMPATIBLE',
        message: 'La observación referenciada no corresponde a la unidad emisora actual ni al destino de devolución.',
      });
    }
  }

  const claveMov = datos.clave_idempotencia ?? randomUUID();
  const operadorId = resolverOperadorBigInt(usuarioActorId);
  if (!obsIdVinculada) {
    obsIdVinculada = randomUUID();
  }

  const datosMovimiento = {
    areaId: datos.area_destino_id,
    areaOrigenId: areaActualId,
    proveido: datos.motivo,
    motivo: datos.motivo,
    es_copia: false,
    es_correccion: false,
    es_devolucion_interna: true,
    subtipo_movimiento: 'DEVOLUCION_INTERNA',
    movimiento_origen_id: evalRutas.movimientoIngresoId,
    observacion_interna_id: obsIdVinculada,
    ...(docSustento
      ? {
          documento_interno_id: docSustento.documento_interno_id,
          tipo_documental_codigo: docSustento.tipo_documental_codigo,
          numero_documento_sustento: docSustento.numero_documento,
          version_documental_sustento: docSustento.version_documental ?? 1,
          sha256_documento_sustento: docSustento.sha256_documento ?? null,
        }
      : {}),
  };

  const resMov = await cliente.query<{ movimiento_id: string; fecha_hora: string }>(
    `INSERT INTO sigd_rut.movimiento_tramite (
       expediente_id, estado_anterior, evento, estado_nuevo,
       usuario_operador_id, clave_idempotencia, datos
     ) VALUES ($1::uuid, $2, 'DERIVACION', 'DERIVADO', $3::bigint, $4, $5::jsonb)
     RETURNING id_movimiento::text AS movimiento_id, fecha_hora::text AS fecha_hora`,
    [expedienteId, params.estadoActual, operadorId, claveMov, JSON.stringify(datosMovimiento)],
  );
  const movimientoId = resMov.rows[0].movimiento_id;
  const fechaHora = resMov.rows[0].fecha_hora;

  if (datos.observacion_interna_id) {
    await cliente.query(
      `UPDATE sigd_rut.observacion_interna_expediente
          SET es_con_devolucion = true,
              movimiento_devolucion_id = $2::uuid,
              movimiento_devolucion_fecha_hora = $3::timestamptz,
              actualizado_en = now()
        WHERE observacion_interna_id = $1::uuid`,
      [obsIdVinculada, movimientoId, fechaHora],
    );
  } else {
    const resSeq = await cliente.query<{ next_num: number }>(
      `SELECT COALESCE(MAX(numero_observacion), 0) + 1 AS next_num
         FROM sigd_rut.observacion_interna_expediente
        WHERE expediente_id = $1::uuid`,
      [expedienteId],
    );
    const nextNum = Number(resSeq.rows[0]?.next_num ?? 1);
    await cliente.query(
      `INSERT INTO sigd_rut.observacion_interna_expediente (
         observacion_interna_id, expediente_id, numero_observacion, estado,
         area_emisora_id, area_destino_id, usuario_emisor_id, persona_emisor_id,
         estado_expediente_al_observar, motivo, documentos_faltantes, anexos_referencias,
         documento_sustento_id, documento_sustento_version, documento_sustento_sha256,
         movimiento_origen_id, es_con_devolucion, movimiento_devolucion_id,
         movimiento_devolucion_fecha_hora, fecha_limite
       ) VALUES (
         $1::uuid, $2::uuid, $3, 'PENDIENTE_ATENCION',
         $4::uuid, $5::uuid, $6::uuid, $7::uuid,
         $8, $9, $10::jsonb, $11::jsonb,
         $12::uuid, $13, $14,
         $15::uuid, true, $16::uuid, $17::timestamptz, NULL
       )`,
      [
        obsIdVinculada,
        expedienteId,
        nextNum,
        areaActualId,
        datos.area_destino_id,
        usuarioActorId,
        personaActorId,
        params.estadoActual,
        datos.motivo,
        JSON.stringify(datos.documentos_faltantes ?? []),
        JSON.stringify(datos.anexos_referencias ?? []),
        docSustento?.documento_interno_id ?? null,
        docSustento?.version_documental ?? null,
        docSustento?.sha256_documento ?? null,
        evalRutas.movimientoIngresoId,
        movimientoId,
        fechaHora,
      ],
    );
  }

  if (docSustento) {
    await registrarVinculoMovimientoActuacion(cliente, {
      documento: docSustento,
      expedienteId,
      accionRutaDoc: 'DERIVAR',
      movimientoId,
      movimientoFechaHora: fechaHora,
      creadoPor: usuarioActorId,
      claveIdempotencia: datos.clave_idempotencia ?? null,
      observacion: `Devolución interna controlada: ${datos.motivo}`,
    });
  }

  const updateExp = await cliente.query(
    `UPDATE sigd_tra.expediente
        SET estado = 'DERIVADO',
            area_destino_id = $2::uuid
      WHERE expediente_id = $1::uuid
        AND estado IN ('EN_CALIFICACION', 'EN_REVISION')`,
    [expedienteId, datos.area_destino_id],
  );
  if ((updateExp.rowCount ?? 0) !== 1) {
    throw new ConflictError({
      code: 'CONCURRENCY_CONFLICT_EXPEDIENTE_MUTATION',
      message: 'No se pudo actualizar la custodia del expediente al registrar la devolución.',
    });
  }

  await cliente.query(
    `UPDATE sigd_rut.estado_actual_expediente
        SET persona_asignada_id = NULL,
            usuario_asignado_id = NULL
      WHERE expediente_id = $1::uuid`,
    [expedienteId],
  );

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ExpedienteDevueltoInternamente',
    payload: {
      identidad: { expediente_id: expedienteId, movimiento_id: movimientoId },
      contexto: {
        usuario_actor_id: usuarioActorId,
        area_origen_id: areaActualId,
        area_destino_id: datos.area_destino_id,
      },
      datos_especificos: {
        motivo: datos.motivo,
        observacion_interna_id: obsIdVinculada,
        movimiento_origen_id: evalRutas.movimientoIngresoId,
        documento_interno_id: docSustento?.documento_interno_id ?? null,
      },
    },
  });

  await depositarNotificacionCasilleroInterno(cliente, {
    areaDestinoId: datos.area_destino_id,
    cut: params.cut,
    expedienteId,
    tipoActo: 'DEVOLUCION_INTERNA_EXPEDIENTE',
    asunto: `Expediente ${params.cut} devuelto internamente para atención`,
    claveBase: `dev_int:${movimientoId}`,
    cuerpo: {
      movimientoId,
      observacionInternaId: obsIdVinculada,
      areaOrigenId: areaActualId,
      areaDestinoId: datos.area_destino_id,
      motivo: datos.motivo,
    },
  });

  const listaObs = await listarObservacionesInternasExpediente(cliente, expedienteId);
  const obsActual = listaObs.find((o) => o.observacionInternaId === obsIdVinculada) ?? null;

  return {
    idempotente: false,
    movimientoId,
    areaOrigenId: areaActualId,
    areaDestinoId: datos.area_destino_id,
    observacionInterna: obsActual,
    documentoSustento: docSustento,
  };
}

export async function responderObservacionInterna(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    cut: string;
    estadoActual: string;
    areaActualId: string;
    observacionId: string;
    usuarioActorId: string;
    personaActorId: string;
    actorUnidadOrganicaId: string | null | undefined;
    tienePertenenciaDestino: boolean;
    datos: ResponderObservacionInternaDTO;
  },
): Promise<{ idempotente: boolean; observacion: ObservacionInternaDto }> {
  if (!(await verificarTablasM75(cliente))) {
    throw new ConflictError({
      code: 'MIGRACION_75_REQUERIDA',
      message: 'Las tablas de observaciones internas (M75) no están habilitadas.',
    });
  }

  const { expedienteId, observacionId, usuarioActorId, personaActorId, datos } = params;
  const resObs = await cliente.query<{
    observacion_interna_id: string;
    expediente_id: string;
    numero_observacion: number;
    estado: EstadoObservacionInterna;
    area_emisora_id: string;
    area_destino_id: string;
    es_con_devolucion: boolean;
  }>(
    `SELECT observacion_interna_id::text, expediente_id::text, numero_observacion,
            estado, area_emisora_id::text, area_destino_id::text, es_con_devolucion
       FROM sigd_rut.observacion_interna_expediente
      WHERE observacion_interna_id = $1::uuid
      FOR UPDATE`,
    [observacionId],
  );
  if ((resObs.rowCount ?? 0) === 0 || resObs.rows[0].expediente_id !== expedienteId) {
    throw new NotFoundError({ detail: 'Observación interna no encontrada para este expediente.' });
  }
  const obs = resObs.rows[0];

  if (datos.clave_idempotencia) {
    const resIdem = await cliente.query<{
      respuesta_id: string;
      observacion_interna_id: string;
      usuario_actor_id: string;
      detalle: string;
      documento_respuesta_id: string | null;
      documento_respuesta_version: number | null;
      documento_respuesta_sha256: string | null;
    }>(
      `SELECT respuesta_id::text, observacion_interna_id::text, usuario_actor_id::text,
              detalle, documento_respuesta_id::text, documento_respuesta_version, documento_respuesta_sha256
         FROM sigd_rut.observacion_interna_respuesta
        WHERE clave_idempotencia = $1
        LIMIT 1`,
      [datos.clave_idempotencia],
    );
    if ((resIdem.rowCount ?? 0) > 0) {
      const f = resIdem.rows[0];
      const coincide =
        f.observacion_interna_id === observacionId &&
        f.usuario_actor_id === usuarioActorId &&
        f.detalle === datos.detalle &&
        (f.documento_respuesta_id ?? null) === (datos.documento_respuesta_id ?? null) &&
        (datos.version_documental_esperada == null ||
          f.documento_respuesta_version === datos.version_documental_esperada) &&
        (!datos.sha256_documento_esperado ||
          (f.documento_respuesta_sha256 ?? '').toLowerCase() ===
            datos.sha256_documento_esperado.toLowerCase());
      if (!coincide) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Conflicto de idempotencia: la clave pertenece a otra respuesta interna o operador.',
        });
      }
      const lista = await listarObservacionesInternasExpediente(cliente, expedienteId);
      const actual = lista.find((o) => o.observacionInternaId === observacionId)!;
      return { idempotente: true, observacion: actual };
    }
  }

  if (!params.tienePertenenciaDestino) {
    throw new ForbiddenError({
      code: 'BOLA_OBSERVACION_UNIDAD_AJENA',
      detail: 'Solo un funcionario perteneciente a la unidad observada puede registrar la respuesta interna.',
    });
  }

  if (
    obs.es_con_devolucion &&
    (params.areaActualId !== obs.area_destino_id || !['EN_CALIFICACION', 'EN_REVISION'].includes(params.estadoActual))
  ) {
    throw new ConflictError({
      code: 'EXPEDIENTE_NO_RECEPCIONADO_EN_UNIDAD_DEVUELTA',
      message:
        'El expediente fue devuelto a su unidad; debe recepcionarlo formalmente antes de registrar la respuesta interna.',
    });
  }

  if (!['PENDIENTE_ATENCION', 'RECHAZADA_INSUFICIENTE'].includes(obs.estado)) {
    throw new DomainError({
      code: 'ESTADO_OBSERVACION_INTERNA_INVALIDO',
      message: `La observación interna #${obs.numero_observacion} en estado ${obs.estado} no admite nuevas respuestas en este momento.`,
    });
  }

  const docResp = await validarSustentoDocumentalParaActuacion(cliente, {
    expedienteId,
    accionRutaDoc: 'RESPONDER_OBSERVACION_INTERNA',
    areaOrigenId: obs.area_destino_id,
    areaDestinoId: obs.area_emisora_id,
    documentoInternoId: datos.documento_respuesta_id ?? null,
    versionDocumentalEsperada: datos.version_documental_esperada ?? null,
    sha256DocumentoEsperado: datos.sha256_documento_esperado ?? null,
  });

  const resSeq = await cliente.query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(numero_secuencia), 0) + 1 AS next_seq
       FROM sigd_rut.observacion_interna_respuesta
      WHERE observacion_interna_id = $1::uuid`,
    [observacionId],
  );
  const nextSeq = Number(resSeq.rows[0]?.next_seq ?? 1);
  const respId = randomUUID();

  await cliente.query(
    `INSERT INTO sigd_rut.observacion_interna_respuesta (
       respuesta_id, observacion_interna_id, expediente_id, numero_secuencia,
       tipo_actuacion, area_actor_id, usuario_actor_id, persona_actor_id,
       detalle, documento_respuesta_id, documento_respuesta_version, documento_respuesta_sha256,
       anexos, clave_idempotencia
     ) VALUES (
       $1::uuid, $2::uuid, $3::uuid, $4,
       'RESPUESTA_INTERNA', $5::uuid, $6::uuid, $7::uuid,
       $8, $9::uuid, $10, $11,
       $12::jsonb, $13
     )`,
    [
      respId,
      observacionId,
      expedienteId,
      nextSeq,
      obs.area_destino_id,
      usuarioActorId,
      personaActorId,
      datos.detalle,
      docResp?.documento_interno_id ?? null,
      docResp?.version_documental ?? null,
      docResp?.sha256_documento ?? null,
      JSON.stringify(datos.anexos ?? []),
      datos.clave_idempotencia ?? null,
    ],
  );

  // Responder NUNCA aprueba automáticamente ni marca ATENCION/RESUELTO el expediente
  await cliente.query(
    `UPDATE sigd_rut.observacion_interna_expediente
        SET estado = 'RESPONDIDA_PENDIENTE_VERIFICACION',
            actualizado_en = now()
      WHERE observacion_interna_id = $1::uuid`,
    [observacionId],
  );

  if (docResp) {
    await registrarVinculoMovimientoActuacion(cliente, {
      documento: docResp,
      expedienteId,
      accionRutaDoc: 'OBSERVAR',
      creadoPor: usuarioActorId,
      observacion: `Respuesta a observación interna #${obs.numero_observacion}: ${datos.detalle}`,
    });
  }

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'RespuestaObservacionInternaRegistrada',
    payload: {
      identidad: { expediente_id: expedienteId, observacion_interna_id: observacionId, respuesta_id: respId },
      contexto: {
        usuario_actor_id: usuarioActorId,
        area_actor_id: obs.area_destino_id,
        area_emisora_id: obs.area_emisora_id,
      },
      datos_especificos: {
        numero_observacion: obs.numero_observacion,
        numero_secuencia: nextSeq,
        documento_respuesta_id: docResp?.documento_interno_id ?? null,
        version_documental: docResp?.version_documental ?? null,
        aprobacion_automatica: false,
      },
    },
  });

  await depositarNotificacionCasilleroInterno(cliente, {
    areaDestinoId: obs.area_emisora_id,
    cut: params.cut,
    expedienteId,
    tipoActo: 'RESPUESTA_OBSERVACION_INTERNA',
    asunto: `Respuesta registrada a observación interna #${obs.numero_observacion} (${params.cut})`,
    claveBase: `resp_obs_int:${respId}`,
    cuerpo: {
      observacionInternaId: observacionId,
      respuestaId: respId,
      numeroObservacion: obs.numero_observacion,
      areaRespondedoraId: obs.area_destino_id,
      requiereVerificacion: true,
    },
  });

  const lista = await listarObservacionesInternasExpediente(cliente, expedienteId);
  const actualizada = lista.find((o) => o.observacionInternaId === observacionId)!;
  return { idempotente: false, observacion: actualizada };
}

export async function verificarObservacionInterna(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    cut: string;
    observacionId: string;
    usuarioActorId: string;
    personaActorId: string;
    tienePertenenciaEmisora: boolean;
    datos: VerificarObservacionInternaDTO;
  },
): Promise<{ idempotente: boolean; observacion: ObservacionInternaDto }> {
  if (!(await verificarTablasM75(cliente))) {
    throw new ConflictError({
      code: 'MIGRACION_75_REQUERIDA',
      message: 'Las tablas de observaciones internas (M75) no están habilitadas.',
    });
  }

  const { expedienteId, observacionId, usuarioActorId, personaActorId, datos } = params;
  const resObs = await cliente.query<{
    observacion_interna_id: string;
    expediente_id: string;
    numero_observacion: number;
    estado: EstadoObservacionInterna;
    area_emisora_id: string;
    area_destino_id: string;
  }>(
    `SELECT observacion_interna_id::text, expediente_id::text, numero_observacion,
            estado, area_emisora_id::text, area_destino_id::text
       FROM sigd_rut.observacion_interna_expediente
      WHERE observacion_interna_id = $1::uuid
      FOR UPDATE`,
    [observacionId],
  );
  if ((resObs.rowCount ?? 0) === 0 || resObs.rows[0].expediente_id !== expedienteId) {
    throw new NotFoundError({ detail: 'Observación interna no encontrada para este expediente.' });
  }
  const obs = resObs.rows[0];

  if (datos.clave_idempotencia) {
    const resIdem = await cliente.query<{
      respuesta_id: string;
      observacion_interna_id: string;
      usuario_actor_id: string;
      tipo_actuacion: string;
      detalle: string;
    }>(
      `SELECT respuesta_id::text, observacion_interna_id::text, usuario_actor_id::text, tipo_actuacion, detalle
         FROM sigd_rut.observacion_interna_respuesta
        WHERE clave_idempotencia = $1
        LIMIT 1`,
      [datos.clave_idempotencia],
    );
    if ((resIdem.rowCount ?? 0) > 0) {
      const f = resIdem.rows[0];
      const tipoEsperado =
        datos.resultado === 'CONFORME' ? 'VERIFICACION_CONFORME' : 'VERIFICACION_RECHAZADA';
      if (
        f.observacion_interna_id !== observacionId ||
        f.usuario_actor_id !== usuarioActorId ||
        f.tipo_actuacion !== tipoEsperado ||
        f.detalle !== datos.detalle
      ) {
        throw new ConflictError({
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Conflicto de idempotencia en verificación de observación interna.',
        });
      }
      const lista = await listarObservacionesInternasExpediente(cliente, expedienteId);
      const actual = lista.find((o) => o.observacionInternaId === observacionId)!;
      return { idempotente: true, observacion: actual };
    }
  }

  if (!params.tienePertenenciaEmisora) {
    throw new ForbiddenError({
      code: 'BOLA_OBSERVACION_SOLO_UNIDAD_OBSERVADORA',
      detail: 'Solo la unidad que registró la observación interna puede verificar la corrección.',
    });
  }

  if (obs.estado !== 'RESPONDIDA_PENDIENTE_VERIFICACION') {
    throw new DomainError({
      code: 'ESTADO_OBSERVACION_INTERNA_INVALIDO',
      message: `La observación interna #${obs.numero_observacion} debe encontrarse RESPONDIDA_PENDIENTE_VERIFICACION para ser comprobada (actual: ${obs.estado}).`,
    });
  }

  const resUltResp = await cliente.query<{ usuario_actor_id: string }>(
    `SELECT usuario_actor_id::text
       FROM sigd_rut.observacion_interna_respuesta
      WHERE observacion_interna_id = $1::uuid
        AND tipo_actuacion = 'RESPUESTA_INTERNA'
      ORDER BY numero_secuencia DESC
      LIMIT 1`,
    [observacionId],
  );
  if (resUltResp.rows[0]?.usuario_actor_id === usuarioActorId) {
    throw new ForbiddenError({
      code: 'SOD_VERIFICACION_OBSERVACION_INTERNA',
      detail: 'Segregación de funciones: quien registró la respuesta interna no puede aprobar su propia corrección.',
    });
  }

  const resSeq = await cliente.query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(numero_secuencia), 0) + 1 AS next_seq
       FROM sigd_rut.observacion_interna_respuesta
      WHERE observacion_interna_id = $1::uuid`,
    [observacionId],
  );
  const nextSeq = Number(resSeq.rows[0]?.next_seq ?? 1);
  const verId = randomUUID();
  const tipoAct = datos.resultado === 'CONFORME' ? 'VERIFICACION_CONFORME' : 'VERIFICACION_RECHAZADA';
  const nuevoEstado: EstadoObservacionInterna =
    datos.resultado === 'CONFORME' ? 'VERIFICADA_CONFORME' : 'RECHAZADA_INSUFICIENTE';

  await cliente.query(
    `INSERT INTO sigd_rut.observacion_interna_respuesta (
       respuesta_id, observacion_interna_id, expediente_id, numero_secuencia,
       tipo_actuacion, area_actor_id, usuario_actor_id, persona_actor_id,
       detalle, clave_idempotencia
     ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, $7::uuid, $8::uuid, $9, $10)`,
    [
      verId,
      observacionId,
      expedienteId,
      nextSeq,
      tipoAct,
      obs.area_emisora_id,
      usuarioActorId,
      personaActorId,
      datos.detalle,
      datos.clave_idempotencia ?? null,
    ],
  );

  await cliente.query(
    `UPDATE sigd_rut.observacion_interna_expediente
        SET estado = $2,
            actualizado_en = now()
      WHERE observacion_interna_id = $1::uuid`,
    [observacionId, nuevoEstado],
  );

  await insertarEvento(cliente, {
    agregado: 'Expediente',
    tipo_evento: 'ObservacionInternaVerificada',
    payload: {
      identidad: { expediente_id: expedienteId, observacion_interna_id: observacionId, respuesta_id: verId },
      contexto: {
        usuario_actor_id: usuarioActorId,
        area_emisora_id: obs.area_emisora_id,
        area_destino_id: obs.area_destino_id,
      },
      datos_especificos: {
        resultado: datos.resultado,
        estado_resultante: nuevoEstado,
      },
    },
  });

  if (datos.resultado === 'RECHAZAR') {
    await depositarNotificacionCasilleroInterno(cliente, {
      areaDestinoId: obs.area_destino_id,
      cut: params.cut,
      expedienteId,
      tipoActo: 'VERIFICACION_OBSERVACION_INTERNA',
      asunto: `Corrección interna rechazada en observación #${obs.numero_observacion} (${params.cut})`,
      claveBase: `verif_obs_int:${verId}`,
      cuerpo: {
        observacionInternaId: observacionId,
        numeroObservacion: obs.numero_observacion,
        resultado: datos.resultado,
        detalle: datos.detalle,
      },
    });
  }

  const lista = await listarObservacionesInternasExpediente(cliente, expedienteId);
  const actualizada = lista.find((o) => o.observacionInternaId === observacionId)!;
  return { idempotente: false, observacion: actualizada };
}
