import crypto, { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  renderizarProveidoDerivacionA4,
  type DatosProveidoDerivacionPdf,
  type DocumentoVinculadoProveidoPdf,
} from '../docucore/proveidoDerivacionPdf.helper.js';
import { renderizarAcuseRecepcionInternaA4 } from '../docucore/acuseRecepcionPdf.helper.js';
import { MemorandoStorageService } from '../docucore/memorandoStorage.service.js';
import type { MemorandoContenidoCongelado } from '../docucore/memorandos.types.js';
import {
  ConflictError,
  DomainError,
  NotFoundError,
} from '../../shared/domain/errors/index.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { TupaDestinoService } from './tupaDestino.service.js';
import { EnrutabilidadService } from './enrutabilidad.service.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import { clasificarDocumentoExpediente } from '../docucore/clasificacionDocumental.util.js';
import {
  evaluarJerarquiaDocumentalEntreAreas,
  type RecomendacionJerarquicaDto,
} from '../docucore/jerarquiaDocumental.util.js';

export const UUID_PROV_TIPO_DOCUMENTAL = 'a373f0c7-8d3e-4328-aec1-78409b53915a';

export interface IdentidadInstitucionalSnapshot {
  usuarioId: string;
  usuario: string;
  nombreCompleto: string;
  rolCodigo: string;
  rolNombre: string;
  cargoCodigo: string | null;
  cargoNombre: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  siglaEmisor: string | null;
}

export interface DestinatarioAreaSnapshot {
  areaId: string;
  areaCodigo: string;
  areaNombre: string;
  destinatarioNombre: string | null;
  destinatarioCargo: string | null;
}

export interface DocumentoVinculadoExpedienteDto extends DocumentoVinculadoProveidoPdf {
  documentoAdjuntoId: string;
  creadoEn: string | null;
}

export interface ProveidoEmitidoResumenDto {
  documento_interno_id: string;
  tipo_documental_codigo: 'PROV';
  plantilla_codigo: 'PROVEIDO_A4_V1';
  numero_documento: string;
  numero_correlativo: number;
  anio_fiscal: number;
  sigla_emisor: string;
  codigo_verificacion: string;
  sha256: string;
  asunto: string;
  instruccion: string;
  fecha_emision: string;
  estado_documento: 'EMITIDO';
  estado_recepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION' | 'RECEPCIONADO';
  remitente: IdentidadInstitucionalSnapshot;
  area_origen: { id: string; codigo: string; nombre: string };
  area_destino: {
    id: string;
    codigo: string;
    nombre: string;
    destinatario_nombre: string | null;
    destinatario_cargo: string | null;
  };
  entrega_id: string | null;
}

export interface AcuseRecepcionDto {
  codigo_acuse: string;
  expediente_id: string;
  expediente_cut: string;
  movimiento_recepcion_id: string;
  movimiento_derivacion_id: string | null;
  fecha_hora_recepcion: string;
  estado_anterior: string;
  estado_nuevo: string;
  area_origen_id: string | null;
  area_origen_codigo: string | null;
  area_origen_nombre: string | null;
  remitente_nombre: string | null;
  remitente_rol: string | null;
  remitente_cargo: string | null;
  fecha_hora_derivacion: string | null;
  area_receptora_id: string;
  area_receptora_codigo: string;
  area_receptora_nombre: string;
  receptor_usuario_id: string;
  receptor_nombre: string;
  receptor_rol: string;
  receptor_cargo: string;
  proveido_documento_id: string | null;
  proveido_numero: string | null;
  proveido_asunto: string | null;
  proveido_sha256: string | null;
  observacion_recepcion: string | null;
}

export interface DerivacionEntranteResumenDto {
  movimiento_derivacion_id: string;
  fecha_hora_envio: string;
  motivo: string;
  estado_recepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION' | 'RECEPCIONADO';
  remitente_nombre: string | null;
  remitente_rol: string | null;
  remitente_cargo: string | null;
  area_origen_id: string | null;
  area_origen_codigo: string | null;
  area_origen_nombre: string | null;
  area_destino_id: string | null;
  area_destino_codigo: string | null;
  area_destino_nombre: string | null;
  proveido: {
    documento_interno_id: string;
    numero_documento: string | null;
    asunto: string;
    codigo_verificacion: string | null;
    sha256: string | null;
    estado_documento: string;
    estado_entrega: string | null;
  } | null;
  documentos_vinculados: DocumentoVinculadoExpedienteDto[];
  acuse_recepcion: AcuseRecepcionDto | null;
}

export interface ContextoDerivacionInteligenteDto {
  expediente: {
    expediente_id: string;
    cut: string;
    asunto: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    area_actual_nombre: string | null;
  };
  procedimiento_tupa: {
    vinculado: boolean;
    codigo: string | null;
    nombre: string | null;
    unidad_responsable_id: string | null;
    unidad_responsable_codigo: string | null;
    unidad_responsable_nombre: string | null;
    unidad_resolutiva_id: string | null;
    unidad_resolutiva_codigo: string | null;
    unidad_resolutiva_nombre: string | null;
  };
  remitente: IdentidadInstitucionalSnapshot;
  destino_sugerido: DestinatarioAreaSnapshot | null;
  documentos_vinculados: DocumentoVinculadoExpedienteDto[];
  borrador_proveido: {
    tipo_documental_codigo: 'PROV';
    plantilla_codigo: 'PROVEIDO_A4_V1';
    numero_documento: null;
    estado_correlativo: 'SIN_ASIGNAR_EN_BORRADOR';
    asunto_sugerido: string;
    instruccion_sugerida: string;
    estado_recepcion: 'BORRADOR_VISTA_PREVIA';
  };
  derivacion_entrante: DerivacionEntranteResumenDto | null;
  jerarquia_documental?: RecomendacionJerarquicaDto;
  solo_lectura_auditoria: boolean;
  puede_emitir_y_derivar: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatearNumeroProveido(correlativo: number, anioFiscal: number, siglaEmisor: string): string {
  return `PROVEÍDO N.º ${String(correlativo).padStart(6, '0')}-${anioFiscal}-IESTP-SUIZA/${siglaEmisor}`;
}

export function generarCodigoVerificacionProveido(anioFiscal: number, documentoInternoId: string): string {
  return `TRZ-PROV-${anioFiscal}-${documentoInternoId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function generarCodigoAcuseInterno(anioFiscal: number, movimientoRecepcionId: string): string {
  return `ACUSE-INT-${anioFiscal}-${movimientoRecepcionId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/**
 * Resuelve la identidad institucional real del actor autenticado (nombre, rol, cargo y área)
 * priorizando asignaciones vigentes en `areaPreferidaId` y utilizando fallbacks deterministas.
 */
export async function resolverIdentidadInstitucionalActor(
  db: Pool | PoolClient,
  usuarioId: string,
  rolesJwt: readonly string[],
  areaPreferidaId?: string | null,
): Promise<IdentidadInstitucionalSnapshot> {
  const rolPreferido =
    rolesJwt.find((r) => !['CIUDADANO', 'ESTUDIANTE'].includes(r.toUpperCase())) ??
    rolesJwt[0] ??
    'PERSONAL_INSTITUCIONAL';

  if (!UUID_RE.test(usuarioId)) {
    return {
      usuarioId,
      usuario: usuarioId,
      nombreCompleto: usuarioId,
      rolCodigo: rolPreferido,
      rolNombre: rolPreferido,
      cargoCodigo: null,
      cargoNombre: 'Personal Institucional',
      areaId: areaPreferidaId ?? null,
      areaCodigo: null,
      areaNombre: null,
      siglaEmisor: null,
    };
  }

  const prefArea = areaPreferidaId && UUID_RE.test(areaPreferidaId) ? areaPreferidaId : null;

  const res = await db.query<{
    usuario: string;
    nombre_completo: string | null;
    rol_codigo: string | null;
    rol_nombre: string | null;
    cargo_codigo: string | null;
    cargo_nombre: string | null;
    area_id: string | null;
    area_codigo: string | null;
    area_nombre: string | null;
    sigla_documental: string | null;
  }>(
    `SELECT cu.usuario,
            COALESCE(
              NULLIF(TRIM(pn.nombre_completo), ''),
              NULLIF(TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), ''),
              cu.usuario
            ) AS nombre_completo,
            COALESCE(rol_info.rol_codigo, $3::text) AS rol_codigo,
            COALESCE(rol_info.rol_nombre, $3::text) AS rol_nombre,
            asig.cargo_codigo,
            asig.cargo_nombre,
            asig.area_id::text AS area_id,
            asig.area_codigo,
            asig.area_nombre,
            sda.sigla_documental
       FROM sigd_auth.cuenta_usuario cu
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
  LEFT JOIN LATERAL (
    SELECT c.codigo AS cargo_codigo,
           c.nombre AS cargo_nombre,
           a.area_id,
           a.codigo AS area_codigo,
           a.nombre AS area_nombre
      FROM (
        SELECT ap.cargo_id, ap.area_id, ap.vigente_desde, 1 AS prioridad_fuente
          FROM sigd_org.asignacion_personal ap
         WHERE ap.id_usuario = $1::uuid
           AND ap.estado = 'ACTIVO'
           AND ap.vigente_desde <= clock_timestamp()
           AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
        UNION ALL
        SELECT rt.cargo_id, rt.area_id, rt.vigente_desde, 2 AS prioridad_fuente
          FROM sigd_org.responsabilidad_temporal rt
         WHERE rt.id_usuario = $1::uuid
           AND rt.estado = 'ACTIVO'
           AND rt.vigente_desde <= clock_timestamp()
           AND (rt.vigente_hasta IS NULL OR rt.vigente_hasta > clock_timestamp())
      ) src
      JOIN sigd_org.area a ON a.area_id = src.area_id
 LEFT JOIN sigd_org.cargo c ON c.cargo_id = src.cargo_id
     ORDER BY ($2::uuid IS NOT NULL AND src.area_id = $2::uuid) DESC,
              src.prioridad_fuente ASC,
              src.vigente_desde DESC
     LIMIT 1
  ) asig ON TRUE
  LEFT JOIN LATERAL (
    SELECT rs.codigo AS rol_codigo, rs.nombre AS rol_nombre
      FROM sigd_org.usuario_rol ur
      JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
     WHERE ur.id_usuario = $1::uuid
       AND ur.vigente_desde <= clock_timestamp()
       AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
     ORDER BY ($2::uuid IS NOT NULL AND ur.area_id = $2::uuid) DESC,
              (rs.codigo = ANY($4::text[])) DESC,
              ur.vigente_desde DESC
     LIMIT 1
  ) rol_info ON TRUE
  LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = COALESCE(asig.area_id, $2::uuid)
      WHERE cu.id_usuario = $1::uuid
      LIMIT 1`,
    [usuarioId, prefArea, rolPreferido, [...rolesJwt]],
  );

  const row = res.rows[0];
  let areaCodigo = row?.area_codigo ?? null;
  let areaNombre = row?.area_nombre ?? null;
  let areaId = row?.area_id ?? prefArea;
  let siglaEmisor = row?.sigla_documental ?? row?.area_codigo ?? null;

  if (prefArea && (!row?.area_id || row.area_id !== prefArea)) {
    const resAreaPref = await db.query<{
      area_id: string;
      codigo: string;
      nombre: string;
      sigla_documental: string | null;
    }>(
      `SELECT a.area_id::text, a.codigo, a.nombre, sda.sigla_documental
         FROM sigd_org.area a
    LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = a.area_id
        WHERE a.area_id = $1::uuid
        LIMIT 1`,
      [prefArea],
    );
    if (resAreaPref.rows[0]) {
      areaId = resAreaPref.rows[0].area_id;
      areaCodigo = resAreaPref.rows[0].codigo;
      areaNombre = resAreaPref.rows[0].nombre;
      siglaEmisor = resAreaPref.rows[0].sigla_documental ?? resAreaPref.rows[0].codigo;
    }
  }

  return {
    usuarioId,
    usuario: row?.usuario ?? usuarioId,
    nombreCompleto: row?.nombre_completo ?? row?.usuario ?? usuarioId,
    rolCodigo: row?.rol_codigo ?? rolPreferido,
    rolNombre: row?.rol_nombre ?? row?.rol_codigo ?? rolPreferido,
    cargoCodigo: row?.cargo_codigo ?? null,
    cargoNombre: row?.cargo_nombre ?? row?.rol_nombre ?? 'Personal Institucional',
    areaId,
    areaCodigo,
    areaNombre,
    siglaEmisor,
  };
}

/**
 * Resuelve información del área destinataria y su destinatario/jefatura activa si es determinable.
 */
export async function resolverDestinatarioArea(
  db: Pool | PoolClient,
  areaDestinoId: string,
): Promise<DestinatarioAreaSnapshot> {
  const res = await db.query<{
    area_id: string;
    area_codigo: string;
    area_nombre: string;
    destinatario_nombre: string | null;
    destinatario_cargo: string | null;
  }>(
    `SELECT a.area_id::text AS area_id,
            a.codigo AS area_codigo,
            a.nombre AS area_nombre,
            tit.nombre_completo AS destinatario_nombre,
            tit.cargo_nombre AS destinatario_cargo
       FROM sigd_org.area a
  LEFT JOIN LATERAL (
    SELECT COALESCE(
             NULLIF(TRIM(pn.nombre_completo), ''),
             NULLIF(TRIM(COALESCE(pn.nombres, '') || ' ' || COALESCE(pn.apellidos, '')), ''),
             cu.usuario
           ) AS nombre_completo,
           c.nombre AS cargo_nombre
      FROM sigd_org.asignacion_personal ap
      JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario AND cu.activo = true
 LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
 LEFT JOIN sigd_org.cargo c ON c.cargo_id = ap.cargo_id
     WHERE ap.area_id = a.area_id
       AND ap.estado = 'ACTIVO'
       AND ap.vigente_desde <= clock_timestamp()
       AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > clock_timestamp())
     ORDER BY CASE
                WHEN UPPER(COALESCE(c.nombre, '')) ~ '(SECRETARI|DIRECTOR|JEFE|COORDINADOR|TESORER)' THEN 0
                ELSE 1
              END ASC,
              ap.vigente_desde ASC
     LIMIT 1
  ) tit ON TRUE
      WHERE a.area_id = $1::uuid
      LIMIT 1`,
    [areaDestinoId],
  );

  if (res.rowCount === 0) {
    throw new NotFoundError({
      detail: `DESTINO_INVALIDO: El área destinataria ${areaDestinoId} no existe.`,
    });
  }

  const row = res.rows[0];
  return {
    areaId: row.area_id,
    areaCodigo: row.area_codigo,
    areaNombre: row.area_nombre,
    destinatarioNombre: row.destinatario_nombre ?? null,
    destinatarioCargo: row.destinatario_cargo ?? null,
  };
}

/**
 * Obtiene la relación cronológica de documentos adjuntos vinculados al expediente.
 */
export async function obtenerDocumentosVinculadosExpediente(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<DocumentoVinculadoExpedienteDto[]> {
  try {
    const res = await db.query<{
      documento_adjunto_id: string;
      nombre_archivo: string;
      s3_key: string | null;
      id_requisito: string | null;
      tipo_codigo: string | null;
      tipo_documental: string | null;
      sha256: string | null;
      creado_en: Date | string | null;
      folio_inicio: number | null;
      folio_fin: number | null;
    }>(
      `SELECT da.documento_adjunto_id::text,
              da.nombre_archivo,
              da.s3_key,
              da.id_requisito::text AS id_requisito,
              td.codigo AS tipo_codigo,
              COALESCE(td.nombre, 'Documento Adjunto') AS tipo_documental,
              da.sha256,
              da.creado_en,
              f.folio_inicio,
              f.folio_fin
         FROM sigd_doc.documento_adjunto da
    LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
    LEFT JOIN sigd_tra.expediente_documento_folio f
           ON f.id_documento = da.documento_adjunto_id
          AND f.expediente_id = $1::uuid
        WHERE da.expediente_tra_id = $1::uuid OR da.expediente_id = $1::uuid
        ORDER BY da.creado_en ASC`,
      [expedienteId],
    );

    return res.rows.map((d) => {
      const clasificado = clasificarDocumentoExpediente({
        fuenteTabla: 'documento_adjunto',
        tipoCodigoCatalogo: d.tipo_codigo,
        tipoNombreCatalogo: d.tipo_documental,
        nombreArchivo: d.nombre_archivo,
        s3Key: d.s3_key,
        idRequisito: d.id_requisito,
      });
      return {
        documentoAdjuntoId: d.documento_adjunto_id,
        nombreArchivo: d.nombre_archivo,
        tipoDocumental: clasificado.etiquetaTipo,
        folios:
          d.folio_inicio !== null && d.folio_fin !== null
            ? `F. ${String(d.folio_inicio).padStart(4, '0')} - F. ${String(d.folio_fin).padStart(4, '0')}`
            : null,
        sha256: d.sha256 ? d.sha256.trim() : null,
        creadoEn: d.creado_en instanceof Date ? d.creado_en.toISOString() : d.creado_en ? String(d.creado_en) : null,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Construye el resumen de la última derivación (y su proveído/acuse) para recepción e historial.
 */
export async function obtenerDerivacionEntranteResumen(
  db: Pool | PoolClient,
  expedienteId: string,
): Promise<DerivacionEntranteResumenDto | null> {
  const resMov = await db.query<{
    id_movimiento: string;
    secuencia: string;
    fecha_hora: Date | string;
    estado_nuevo: string;
    datos: Record<string, unknown> | null;
    area_origen_nombre: string | null;
    area_origen_codigo: string | null;
    area_destino_nombre: string | null;
    area_destino_codigo: string | null;
    operador_nombre: string | null;
    doc_id: string | null;
    doc_num: string | null;
    doc_asunto: string | null;
    doc_sha256: string | null;
    doc_estado: string | null;
    doc_anio: number | null;
    estado_entrega: string | null;
  }>(
    `SELECT mt.id_movimiento::text,
            mt.secuencia::text,
            mt.fecha_hora,
            mt.estado_nuevo,
            mt.datos,
            ao.nombre AS area_origen_nombre,
            ao.codigo AS area_origen_codigo,
            ad.nombre AS area_destino_nombre,
            ad.codigo AS area_destino_codigo,
            COALESCE(NULLIF(TRIM(pn.nombre_completo), ''), cu.usuario) AS operador_nombre,
            di.documento_interno_id::text AS doc_id,
            di.numero_documento AS doc_num,
            di.asunto AS doc_asunto,
            di.sha256_preliminar AS doc_sha256,
            di.estado AS doc_estado,
            di.anio_fiscal AS doc_anio,
            ent.estado_entrega
       FROM sigd_rut.movimiento_tramite mt
  LEFT JOIN sigd_org.area ao ON ao.area_id::text = COALESCE(mt.datos->>'areaOrigenId', mt.datos->>'area_origen_id')
  LEFT JOIN sigd_org.area ad ON ad.area_id::text = COALESCE(mt.datos->>'areaId', mt.datos->>'area_destino_id')
  LEFT JOIN sigd_auth.cuenta_usuario cu
         ON (('x' || substr(replace(cu.id_usuario::text, '-', ''), 1, 15))::bit(60)::bigint & 9223372036854775807) = mt.usuario_operador_id
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
  LEFT JOIN sigd_doc.documento_interno_actuacion_vinculo diav
         ON diav.movimiento_id = mt.id_movimiento AND diav.accion_rutadoc = 'DERIVAR'
  LEFT JOIN sigd_doc.documento_interno di
         ON di.documento_interno_id = COALESCE(
              diav.documento_interno_id,
              CASE
                WHEN COALESCE(mt.datos->>'documento_interno_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  THEN (mt.datos->>'documento_interno_id')::uuid
                ELSE NULL
              END
            )
  LEFT JOIN sigd_doc.entrega_documento_interno ent ON ent.documento_interno_id = di.documento_interno_id
      WHERE mt.expediente_id = $1::uuid
        AND mt.evento = 'DERIVACION'
      ORDER BY mt.secuencia DESC, mt.fecha_hora DESC
      LIMIT 1`,
    [expedienteId],
  );

  if (resMov.rowCount === 0) return null;
  const row = resMov.rows[0];
  const datos = row.datos ?? {};

  const resRec = await db.query<{
    id_movimiento: string;
    fecha_hora: Date | string;
    estado_anterior: string;
    estado_nuevo: string;
    datos: Record<string, unknown> | null;
    area_codigo: string | null;
    area_nombre: string | null;
  }>(
    `SELECT mt.id_movimiento::text,
            mt.secuencia::text,
            mt.fecha_hora,
            mt.estado_anterior,
            mt.estado_nuevo,
            mt.datos,
            a.codigo AS area_codigo,
            a.nombre AS area_nombre
       FROM sigd_rut.movimiento_tramite mt
  LEFT JOIN sigd_org.area a ON a.area_id::text = mt.datos->>'areaId'
      WHERE mt.expediente_id = $1::uuid
        AND mt.evento = 'RECEPCION'
        AND mt.estado_nuevo = 'EN_REVISION'
        AND (mt.datos->>'movimiento_derivacion_id' = $2::text OR mt.secuencia > $3::bigint)
      ORDER BY (mt.datos->>'movimiento_derivacion_id' = $2::text) DESC, (mt.estado_anterior = 'DERIVADO') DESC, mt.secuencia ASC
      LIMIT 1`,
    [expedienteId, row.id_movimiento, row.secuencia],
  );

  const docs = await obtenerDocumentosVinculadosExpediente(db, expedienteId);
  const fechaEnvioIso = row.fecha_hora instanceof Date ? row.fecha_hora.toISOString() : String(row.fecha_hora);
  const recRow = resRec.rows[0];
  const recDatos = recRow?.datos ?? {};
  const recFechaIso = recRow
    ? recRow.fecha_hora instanceof Date
      ? recRow.fecha_hora.toISOString()
      : String(recRow.fecha_hora)
    : null;

  const acuseRecepcion: AcuseRecepcionDto | null = recRow
    ? {
        codigo_acuse:
          (typeof recDatos.acuse_codigo === 'string' && recDatos.acuse_codigo) ||
          generarCodigoAcuseInterno(new Date(recFechaIso!).getUTCFullYear() || 2026, recRow.id_movimiento),
        expediente_id: expedienteId,
        expediente_cut: (typeof recDatos.expediente_cut === 'string' && recDatos.expediente_cut) || '',
        movimiento_recepcion_id: recRow.id_movimiento,
        movimiento_derivacion_id:
          (typeof recDatos.movimiento_derivacion_id === 'string' && recDatos.movimiento_derivacion_id) ||
          row.id_movimiento,
        fecha_hora_recepcion: recFechaIso!,
        estado_anterior: recRow.estado_anterior,
        estado_nuevo: recRow.estado_nuevo,
        area_origen_id:
          (typeof datos.areaOrigenId === 'string' && datos.areaOrigenId) || null,
        area_origen_codigo:
          (typeof datos.area_origen_codigo === 'string' && datos.area_origen_codigo) || row.area_origen_codigo,
        area_origen_nombre:
          (typeof datos.area_origen_nombre === 'string' && datos.area_origen_nombre) || row.area_origen_nombre,
        remitente_nombre:
          (typeof datos.remitente_nombre === 'string' && datos.remitente_nombre) || row.operador_nombre,
        remitente_rol: typeof datos.remitente_rol === 'string' ? datos.remitente_rol : null,
        remitente_cargo: typeof datos.remitente_cargo === 'string' ? datos.remitente_cargo : null,
        fecha_hora_derivacion: fechaEnvioIso,
        area_receptora_id:
          (typeof recDatos.area_recepcion_id === 'string' && recDatos.area_recepcion_id) ||
          (typeof recDatos.areaId === 'string' && recDatos.areaId) ||
          '',
        area_receptora_codigo:
          (typeof recDatos.area_recepcion_codigo === 'string' && recDatos.area_recepcion_codigo) ||
          recRow.area_codigo ||
          row.area_destino_codigo ||
          '',
        area_receptora_nombre:
          (typeof recDatos.area_recepcion_nombre === 'string' && recDatos.area_recepcion_nombre) ||
          recRow.area_nombre ||
          row.area_destino_nombre ||
          '',
        receptor_usuario_id: typeof recDatos.receptor_usuario_id === 'string' ? recDatos.receptor_usuario_id : '',
        receptor_nombre:
          (typeof recDatos.receptor_nombre === 'string' && recDatos.receptor_nombre) ||
          (typeof recDatos.usuarioNombre === 'string' && recDatos.usuarioNombre) ||
          'Personal de destino',
        receptor_rol:
          (typeof recDatos.receptor_rol === 'string' && recDatos.receptor_rol) || 'PERSONAL',
        receptor_cargo:
          (typeof recDatos.receptor_cargo === 'string' && recDatos.receptor_cargo) || 'Personal de recepción',
        proveido_documento_id: row.doc_id,
        proveido_numero: row.doc_num,
        proveido_asunto: row.doc_asunto,
        proveido_sha256: row.doc_sha256,
        observacion_recepcion:
          typeof recDatos.observacion_recepcion === 'string' ? recDatos.observacion_recepcion : null,
      }
    : null;

  return {
    movimiento_derivacion_id: row.id_movimiento,
    fecha_hora_envio: fechaEnvioIso,
    motivo:
      (typeof datos.proveido === 'string' && datos.proveido.trim()) ||
      (typeof datos.motivo === 'string' && datos.motivo.trim()) ||
      '',
    estado_recepcion: recRow ? 'RECEPCIONADO' : 'EN_TRANSITO_PENDIENTE_RECEPCION',
    remitente_nombre:
      (typeof datos.remitente_nombre === 'string' && datos.remitente_nombre) || row.operador_nombre,
    remitente_rol: typeof datos.remitente_rol === 'string' ? datos.remitente_rol : null,
    remitente_cargo: typeof datos.remitente_cargo === 'string' ? datos.remitente_cargo : null,
    area_origen_id: typeof datos.areaOrigenId === 'string' ? datos.areaOrigenId : null,
    area_origen_codigo:
      (typeof datos.area_origen_codigo === 'string' && datos.area_origen_codigo) || row.area_origen_codigo,
    area_origen_nombre:
      (typeof datos.area_origen_nombre === 'string' && datos.area_origen_nombre) || row.area_origen_nombre,
    area_destino_id: typeof datos.areaId === 'string' ? datos.areaId : null,
    area_destino_codigo:
      (typeof datos.area_destino_codigo === 'string' && datos.area_destino_codigo) || row.area_destino_codigo,
    area_destino_nombre:
      (typeof datos.area_destino_nombre === 'string' && datos.area_destino_nombre) || row.area_destino_nombre,
    proveido: row.doc_id
      ? {
          documento_interno_id: row.doc_id,
          numero_documento: row.doc_num,
          asunto: row.doc_asunto ?? 'Proveído de Derivación',
          codigo_verificacion:
            (typeof datos.codigo_verificacion_proveido === 'string' && datos.codigo_verificacion_proveido) ||
            (row.doc_anio ? generarCodigoVerificacionProveido(row.doc_anio, row.doc_id) : null),
          sha256: row.doc_sha256,
          estado_documento: row.doc_estado ?? 'EMITIDO',
          estado_entrega: row.estado_entrega ?? null,
        }
      : null,
    documentos_vinculados: docs,
    acuse_recepcion: acuseRecepcion,
  };
}

/**
 * Obtiene el contexto completo y autocompletado para el modal de Derivación Inteligente
 * y para la ficha de recepción en destino. Estricto solo-lectura, no consume correlativos.
 */
export async function obtenerContextoDerivacionInteligente(
  pool: Pool,
  actor: ActorRutaDoc,
  expedienteId: string,
): Promise<ContextoDerivacionInteligenteDto> {
  const resExp = await pool.query<{
    expediente_id: string;
    codigo_expediente: string;
    asunto: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    area_actual_nombre: string | null;
    tupa_nombre: string | null;
  }>(
    `SELECT e.expediente_id::text,
            e.codigo_expediente,
            COALESCE(ar.asunto, 'Trámite ' || e.codigo_expediente) AS asunto,
            COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') AS estado_actual,
            COALESCE(u.area_actual_id, e.area_destino_id::text) AS area_actual_id,
            a.codigo AS area_actual_codigo,
            a.nombre AS area_actual_nombre,
            COALESCE(tp.denominacion, rv.denominacion_original) AS tupa_nombre
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_tra.asiento_registro ar
         ON ar.expediente_id = e.expediente_id AND COALESCE(ar.anulado, false) = false
  LEFT JOIN sigd_rut.estado_actual_expediente u ON u.expediente_id = e.expediente_id
  LEFT JOIN sigd_org.area a ON a.area_id::text = COALESCE(u.area_actual_id, e.area_destino_id::text)
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v
         ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
  LEFT JOIN sigd_doc.tupa_registro_version rv ON rv.registro_version_id = v.registro_version_id
  LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = rv.registro_version_id
      WHERE e.expediente_id = $1::uuid
      ORDER BY ar.fecha_ingreso DESC NULLS LAST, v.vinculado_en DESC NULLS LAST, tp.activo DESC NULLS LAST
      LIMIT 1`,
    [expedienteId],
  );

  if (resExp.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe.' });
  }
  const exp = resExp.rows[0];

  const tupaSvc = new TupaDestinoService(pool, new EnrutabilidadService(pool));
  const [destinoTupa, remitente, docsVinculados, derivacionEntrante] = await Promise.all([
    tupaSvc.resolverDestinoTupa(expedienteId),
    resolverIdentidadInstitucionalActor(pool, actor.id, actor.roles, exp.area_actual_id ?? actor.unidadOrganicaId),
    obtenerDocumentosVinculadosExpediente(pool, expedienteId),
    obtenerDerivacionEntranteResumen(pool, expedienteId),
  ]);

  let destinoSugerido: DestinatarioAreaSnapshot | null = null;
  if (destinoTupa.unidadResponsableId) {
    try {
      destinoSugerido = await resolverDestinatarioArea(pool, destinoTupa.unidadResponsableId);
    } catch {
      destinoSugerido = null;
    }
  }

  const esSoloAuditor =
    actor.roles.some((r) => ['AUDITOR_INSTITUCIONAL', 'AUDITOR'].includes(r.toUpperCase())) &&
    !actor.roles.some((r) => ['DIRECTOR', 'SECRETARIO', 'ESPECIALISTA', 'MESA_PARTES'].includes(r.toUpperCase()));

  const nombreProc = exp.tupa_nombre ?? exp.asunto;
  const asuntoSugerido = `Remite expediente ${exp.codigo_expediente} — ${nombreProc}`.slice(0, 240);
  const destinoNombre = destinoSugerido?.areaNombre ?? destinoTupa.unidadResponsableNombre ?? 'la unidad competente';
  const instruccionSugerida = `Se remite el expediente ${exp.codigo_expediente} (${nombreProc}) a ${destinoNombre} para su verificación, evaluación y atención conforme a sus competencias institucionales.`;

  const areaOrigenJerarq = exp.area_actual_codigo ?? remitente.areaCodigo ?? 'MP';
  const areaDestinoJerarq =
    destinoSugerido?.areaCodigo ?? destinoTupa.unidadResponsableCodigo ?? areaOrigenJerarq;
  const jerarquiaDocumental = evaluarJerarquiaDocumentalEntreAreas({
    areaOrigenCodigo: areaOrigenJerarq,
    areaDestinoCodigo: areaDestinoJerarq,
    contexto: 'DERIVACION_EXPEDIENTE',
  });

  return {
    expediente: {
      expediente_id: exp.expediente_id,
      cut: exp.codigo_expediente,
      asunto: exp.asunto,
      estado_actual: exp.estado_actual,
      area_actual_id: exp.area_actual_id,
      area_actual_codigo: exp.area_actual_codigo,
      area_actual_nombre: exp.area_actual_nombre,
    },
    procedimiento_tupa: {
      vinculado: destinoTupa.vinculadoTupa,
      codigo: destinoTupa.codigoProcedimiento,
      nombre: exp.tupa_nombre ?? null,
      unidad_responsable_id: destinoTupa.unidadResponsableId,
      unidad_responsable_codigo: destinoTupa.unidadResponsableCodigo,
      unidad_responsable_nombre: destinoTupa.unidadResponsableNombre,
      unidad_resolutiva_id: destinoTupa.unidadResolutivaId,
      unidad_resolutiva_codigo: destinoTupa.unidadResolutivaCodigo,
      unidad_resolutiva_nombre: destinoTupa.unidadResolutivaNombre,
    },
    remitente,
    destino_sugerido: destinoSugerido,
    documentos_vinculados: docsVinculados,
    borrador_proveido: {
      tipo_documental_codigo: 'PROV',
      plantilla_codigo: 'PROVEIDO_A4_V1',
      numero_documento: null,
      estado_correlativo: 'SIN_ASIGNAR_EN_BORRADOR',
      asunto_sugerido: asuntoSugerido,
      instruccion_sugerida: instruccionSugerida,
      estado_recepcion: 'BORRADOR_VISTA_PREVIA',
    },
    derivacion_entrante: derivacionEntrante,
    jerarquia_documental: jerarquiaDocumental,
    solo_lectura_auditoria: esSoloAuditor,
    puede_emitir_y_derivar: !esSoloAuditor,
  };
}

/**
 * Genera el PDF A4 de vista previa del Proveído de Derivación SIN consumir correlativo
 * ni escribir registros en PostgreSQL o almacenamiento durable.
 */
export async function generarVistaPreviaProveidoPdf(
  pool: Pool,
  actor: ActorRutaDoc,
  expedienteId: string,
  input: {
    areaDestinoId: string;
    asunto?: string;
    instruccion: string;
    destinatarioNombre?: string | null;
    destinatarioCargo?: string | null;
  },
): Promise<{ pdfBuffer: Buffer; borrador: DatosProveidoDerivacionPdf }> {
  const contexto = await obtenerContextoDerivacionInteligente(pool, actor, expedienteId);
  const destino = await resolverDestinatarioArea(pool, input.areaDestinoId);

  const areaOrigenCodigo =
    contexto.expediente.area_actual_codigo ?? contexto.remitente.areaCodigo ?? 'MP';
  const areaOrigenNombre =
    contexto.expediente.area_actual_nombre ?? contexto.remitente.areaNombre ?? 'Mesa de Partes';

  const borrador: DatosProveidoDerivacionPdf = {
    modo: 'VISTA_PREVIA',
    numeroDocumento: null,
    codigoVerificacion: 'PENDIENTE DE EMISIÓN',
    expedienteCut: contexto.expediente.cut,
    procedimientoTupaCodigo: contexto.procedimiento_tupa.codigo,
    procedimientoTupaNombre: contexto.procedimiento_tupa.nombre,
    areaRemitenteCodigo: areaOrigenCodigo,
    areaRemitenteNombre: areaOrigenNombre,
    remitenteNombre: contexto.remitente.nombreCompleto,
    remitenteRol: contexto.remitente.rolNombre,
    remitenteCargo: contexto.remitente.cargoNombre,
    areaDestinatariaCodigo: destino.areaCodigo,
    areaDestinatariaNombre: destino.areaNombre,
    destinatarioNombre: input.destinatarioNombre?.trim() || destino.destinatarioNombre,
    destinatarioCargo: input.destinatarioCargo?.trim() || destino.destinatarioCargo,
    fechaEmisionIso: null,
    asunto: input.asunto?.trim() || contexto.borrador_proveido.asunto_sugerido,
    instruccion: input.instruccion.trim(),
    documentosVinculados: contexto.documentos_vinculados.map((d) => ({
      nombreArchivo: d.nombreArchivo,
      tipoDocumental: d.tipoDocumental,
      folios: d.folios,
      sha256: d.sha256,
    })),
    estadoRecepcion: 'BORRADOR_VISTA_PREVIA',
    recepcionResumen: null,
  };

  const pdfBuffer = await renderizarProveidoDerivacionA4(borrador);
  return { pdfBuffer, borrador };
}

/**
 * Emite atómicamente el Proveído de Derivación dentro de la transacción de RutaDoc:
 * asigna correlativo único, genera el PDF A4 final, inserta documento_interno (EMITIDO),
 * crea entrega_documento_interno (PUESTO_A_DISPOSICION) + eventos WORM + auditoría,
 * y prepara el paquete inmutable de storage con limpieza compensatoria ante rollback.
 */
export async function emitirProveidoDerivacionEnTransaccion(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    actorId: string;
    remitente: IdentidadInstitucionalSnapshot;
    areaOrigenId: string;
    areaDestino: DestinatarioAreaSnapshot;
    asunto?: string;
    instruccion: string;
    destinatarioNombre?: string | null;
    destinatarioCargo?: string | null;
    claveIdempotenciaBase?: string | null;
    correlationId: string;
    storage?: MemorandoStorageService;
  },
): Promise<{
  proveido: ProveidoEmitidoResumenDto;
  pdfBuffer: Buffer;
  datosPdf: DatosProveidoDerivacionPdf;
  persistirStorageSeguro: () => Promise<void>;
  compensarStorage: () => Promise<void>;
}> {
  const storage = params.storage ?? new MemorandoStorageService();

  const resMeta = await cliente.query<{
    codigo_expediente: string;
    asunto: string;
    area_origen_codigo: string;
    area_origen_nombre: string;
    sigla_documental: string | null;
    tupa_codigo: string | null;
    tupa_nombre: string | null;
  }>(
    `SELECT e.codigo_expediente,
            COALESCE(ar.asunto, 'Trámite ' || e.codigo_expediente) AS asunto,
            ao.codigo AS area_origen_codigo,
            ao.nombre AS area_origen_nombre,
            sda.sigla_documental,
            COALESCE(tp.codigo_ref, rv.referencia_fila, v.codigo_ref) AS tupa_codigo,
            COALESCE(tp.denominacion, rv.denominacion_original) AS tupa_nombre
       FROM sigd_tra.expediente e
  LEFT JOIN sigd_tra.asiento_registro ar
         ON ar.expediente_id = e.expediente_id AND COALESCE(ar.anulado, false) = false
       JOIN sigd_org.area ao ON ao.area_id = $2::uuid
  LEFT JOIN sigd_doc.sigla_documental_area sda ON sda.area_id = ao.area_id
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v
         ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
  LEFT JOIN sigd_doc.tupa_registro_version rv ON rv.registro_version_id = v.registro_version_id
  LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = rv.registro_version_id
      WHERE e.expediente_id = $1::uuid
      ORDER BY ar.fecha_ingreso DESC NULLS LAST, v.vinculado_en DESC NULLS LAST, tp.activo DESC NULLS LAST
      LIMIT 1`,
    [params.expedienteId, params.areaOrigenId],
  );

  if (resMeta.rowCount === 0) {
    throw new NotFoundError({ detail: 'El expediente no existe o no cuenta con unidad de origen válida.' });
  }
  const meta = resMeta.rows[0];

  const resTipo = await cliente.query<{ tipo_documental_id: string }>(
    `SELECT tipo_documental_id::text
       FROM sigd_doc.tipo_documento
      WHERE UPPER(codigo) = 'PROV' AND vigente = true
      LIMIT 1`,
  );
  const tipoProvId = resTipo.rows[0]?.tipo_documental_id ?? UUID_PROV_TIPO_DOCUMENTAL;

  const fechaEmision = new Date();
  const fechaEmisionIso = fechaEmision.toISOString();
  const anioFiscal = fechaEmision.getUTCFullYear();
  const siglaEmisor = (meta.sigla_documental || meta.area_origen_codigo || 'MP').trim().toUpperCase();

  const resCorr = await cliente.query<{ correlativo: number }>(
    `SELECT sigd_doc.fn_asignar_siguiente_correlativo_documental($1::uuid, $2::smallint, $3::uuid) AS correlativo`,
    [tipoProvId, anioFiscal, params.areaOrigenId],
  );
  const correlativo = Number(resCorr.rows[0]?.correlativo ?? 0);
  if (!Number.isInteger(correlativo) || correlativo <= 0) {
    throw new DomainError({
      code: 'CORRELATIVO_PROVEIDO_INVALIDO',
      message: 'No se pudo asignar un correlativo institucional válido para el Proveído de Derivación.',
    });
  }

  const numeroDocumento = formatearNumeroProveido(correlativo, anioFiscal, siglaEmisor);
  const documentoInternoId = randomUUID();
  const codigoVerificacion = generarCodigoVerificacionProveido(anioFiscal, documentoInternoId);

  const asuntoFinal =
    params.asunto?.trim() ||
    `Remite expediente ${meta.codigo_expediente} — ${meta.tupa_nombre ?? meta.asunto}`.slice(0, 240);
  const destinatarioNombreFinal =
    params.destinatarioNombre?.trim() || params.areaDestino.destinatarioNombre;
  const destinatarioCargoFinal =
    params.destinatarioCargo?.trim() || params.areaDestino.destinatarioCargo;

  const docsVinculados = await obtenerDocumentosVinculadosExpediente(cliente, params.expedienteId);

  const datosPdf: DatosProveidoDerivacionPdf = {
    modo: 'EMITIDO',
    numeroDocumento,
    codigoVerificacion,
    expedienteCut: meta.codigo_expediente,
    procedimientoTupaCodigo: meta.tupa_codigo,
    procedimientoTupaNombre: meta.tupa_nombre,
    areaRemitenteCodigo: meta.area_origen_codigo,
    areaRemitenteNombre: meta.area_origen_nombre,
    remitenteNombre: params.remitente.nombreCompleto,
    remitenteRol: params.remitente.rolNombre,
    remitenteCargo: params.remitente.cargoNombre,
    areaDestinatariaCodigo: params.areaDestino.areaCodigo,
    areaDestinatariaNombre: params.areaDestino.areaNombre,
    destinatarioNombre: destinatarioNombreFinal,
    destinatarioCargo: destinatarioCargoFinal,
    fechaEmisionIso,
    asunto: asuntoFinal,
    instruccion: params.instruccion.trim(),
    documentosVinculados: docsVinculados.map((d) => ({
      nombreArchivo: d.nombreArchivo,
      tipoDocumental: d.tipoDocumental,
      folios: d.folios,
      sha256: d.sha256,
    })),
    estadoRecepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
    recepcionResumen: null,
  };

  const pdfBuffer = await renderizarProveidoDerivacionA4(datosPdf);
  const sha256Pdf = storage.calcularSha256Buffer(pdfBuffer);

  const claveDoc = params.claveIdempotenciaBase ? `prov:${params.claveIdempotenciaBase}` : `prov:${documentoInternoId}`;
  const claveEntrega = params.claveIdempotenciaBase ? `ent:${params.claveIdempotenciaBase}` : `ent:${documentoInternoId}`;

  await cliente.query(
    `INSERT INTO sigd_doc.documento_interno (
       documento_interno_id,
       tipo_documental_id,
       area_emisora_id,
       area_destinataria_id,
       expediente_id,
       asunto,
       referencia,
       creado_por,
       emitido_por,
       estado,
       creado_en,
       actualizado_en,
       emitido_en,
       anio_fiscal,
       numero_correlativo,
       sigla_emisor,
       numero_documento,
       clave_idempotencia,
       sha256_preliminar,
       plantilla_codigo,
       plantilla_version
     ) VALUES (
       $1::uuid,
       $2::uuid,
       $3::uuid,
       $4::uuid,
       $5::uuid,
       $6,
       $7,
       $8::uuid,
       $8::uuid,
       'EMITIDO',
       clock_timestamp(),
       clock_timestamp(),
       clock_timestamp(),
       $9::smallint,
       $10::integer,
       $11,
       $12,
       $13,
       $14,
       'PROVEIDO_A4_V1',
       1
     )`,
    [
      documentoInternoId,
      tipoProvId,
      params.areaOrigenId,
      params.areaDestino.areaId,
      params.expedienteId,
      asuntoFinal,
      meta.codigo_expediente,
      params.actorId,
      anioFiscal,
      correlativo,
      siglaEmisor,
      numeroDocumento,
      claveDoc,
      sha256Pdf,
    ],
  );

  let entregaId: string | null = null;
  await cliente.query('SAVEPOINT sp_entrega_prov');
  try {
    const resEntrega = await cliente.query<{ entrega_id: string }>(
      `INSERT INTO sigd_doc.entrega_documento_interno (
         documento_interno_id,
         area_emisora_id,
         area_destinataria_id,
         estado_entrega,
         enviado_por,
         enviado_en,
         puesto_a_disposicion_en,
         clave_idempotencia,
         correlation_id
       ) VALUES (
         $1::uuid,
         $2::uuid,
         $3::uuid,
         'PUESTO_A_DISPOSICION',
         $4::uuid,
         clock_timestamp(),
         clock_timestamp(),
         $5,
         $6::uuid
       ) RETURNING entrega_id::text AS entrega_id`,
      [
        documentoInternoId,
        params.areaOrigenId,
        params.areaDestino.areaId,
        params.actorId,
        claveEntrega,
        params.correlationId,
      ],
    );
    entregaId = resEntrega.rows[0]?.entrega_id ?? null;

    if (entregaId) {
      const detalleEvento = {
        numero_documento: numeroDocumento,
        codigo_verificacion: codigoVerificacion,
        expediente_id: params.expedienteId,
        expediente_cut: meta.codigo_expediente,
        remitente_usuario_id: params.remitente.usuarioId,
        remitente_nombre: params.remitente.nombreCompleto,
        remitente_rol: params.remitente.rolNombre,
        remitente_cargo: params.remitente.cargoNombre,
        area_origen_codigo: meta.area_origen_codigo,
        area_destino_codigo: params.areaDestino.areaCodigo,
        sha256_pdf: sha256Pdf,
      };
      for (const tipoEvento of ['EMISION_Y_ENVIO', 'PUESTA_A_DISPOSICION'] as const) {
        await cliente.query(
          `INSERT INTO sigd_doc.entrega_documento_interno_evento (
             entrega_id,
             documento_interno_id,
             tipo_evento,
             actor_usuario_id,
             area_actor_id,
             detalle,
             correlation_id
           ) VALUES (
             $1::uuid,
             $2::uuid,
             $3,
             $4::uuid,
             $5::uuid,
             $6::jsonb,
             $7::uuid
           )`,
          [
            entregaId,
            documentoInternoId,
            tipoEvento,
            params.actorId,
            params.areaOrigenId,
            JSON.stringify(detalleEvento),
            params.correlationId,
          ],
        );
      }
    }
    await cliente.query('RELEASE SAVEPOINT sp_entrega_prov');
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    await cliente.query('ROLLBACK TO SAVEPOINT sp_entrega_prov').catch(() => undefined);
    await cliente.query('RELEASE SAVEPOINT sp_entrega_prov').catch(() => undefined);
    if (pgErr?.code !== '42P01') {
      throw err;
    }
  }

  await cliente.query('SAVEPOINT sp_audit_prov');
  try {
    await cliente.query(
      `INSERT INTO sigd_audit.bitacora_auditoria (
         id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion,
         datos_antes, datos_despues, fecha_hora
       ) VALUES (
         gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_doc', 'documento_interno', 'INSERT',
         NULL, $3::jsonb, now()
       )`,
      [
        params.correlationId,
        params.actorId,
        JSON.stringify({
          documento_interno_id: documentoInternoId,
          tipo_documental: 'PROV',
          numero_documento: numeroDocumento,
          codigo_verificacion: codigoVerificacion,
          expediente_id: params.expedienteId,
          area_emisora_id: params.areaOrigenId,
          area_destinataria_id: params.areaDestino.areaId,
          remitente_nombre: params.remitente.nombreCompleto,
          remitente_cargo: params.remitente.cargoNombre,
          remitente_rol: params.remitente.rolNombre,
          sha256_pdf: sha256Pdf,
        }),
      ],
    );
    await cliente.query('RELEASE SAVEPOINT sp_audit_prov');
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    await cliente.query('ROLLBACK TO SAVEPOINT sp_audit_prov').catch(() => undefined);
    await cliente.query('RELEASE SAVEPOINT sp_audit_prov').catch(() => undefined);
    if (pgErr?.code !== '42P01') {
      throw err;
    }
  }

  const contenidoBase = {
    documento_interno_id: documentoInternoId,
    plantilla_codigo: 'PROVEIDO_A4_V1',
    plantilla_version: 1,
    cuerpo: params.instruccion.trim(),
    remitente_cargo: params.remitente.cargoNombre,
    remitente_nombre: params.remitente.nombreCompleto,
    destinatario_cargo: destinatarioCargoFinal ?? null,
    destinatario_nombre: destinatarioNombreFinal ?? null,
    actualizado_en: fechaEmisionIso,
  };
  const sha256Contenido = storage.calcularSha256(contenidoBase);

  const contenidoCongelado: MemorandoContenidoCongelado = {
    ...contenidoBase,
    tipo_documental_id: tipoProvId,
    tipo_documental_codigo: 'PROV',
    area_emisora_id: params.areaOrigenId,
    area_emisora_codigo: meta.area_origen_codigo,
    area_emisora_nombre: meta.area_origen_nombre,
    sigla_emisor: siglaEmisor,
    area_destinataria_id: params.areaDestino.areaId,
    area_destinataria_codigo: params.areaDestino.areaCodigo,
    area_destinataria_nombre: params.areaDestino.areaNombre,
    expediente_id: params.expedienteId,
    expediente_cut: meta.codigo_expediente,
    asunto: asuntoFinal,
    referencia: meta.codigo_expediente,
    anio_fiscal: anioFiscal,
    numero_correlativo: correlativo,
    numero_documento: numeroDocumento,
    preparado_por: params.actorId,
    preparado_por_nombre: params.remitente.nombreCompleto,
    preparado_en: fechaEmisionIso,
    sha256_contenido: sha256Contenido,
    sha256_pdf_preparado: sha256Pdf,
    huella_peticion_idempotencia: crypto
      .createHash('sha256')
      .update(`${params.expedienteId}|${claveDoc}|${sha256Pdf}`)
      .digest('hex'),
  };

  let storageEscrito = false;
  const persistirStorageSeguro = async () => {
    await storage.guardarPreparadoCongelado({
      documento_interno_id: documentoInternoId,
      contenidoCongelado,
      pdfBytes: pdfBuffer,
    });
    storageEscrito = true;
  };
  const compensarStorage = async () => {
    if (!storageEscrito) return;
    await storage.eliminarPreparadoCompensatorio(documentoInternoId);
    storageEscrito = false;
  };

  return {
    proveido: {
      documento_interno_id: documentoInternoId,
      tipo_documental_codigo: 'PROV',
      plantilla_codigo: 'PROVEIDO_A4_V1',
      numero_documento: numeroDocumento,
      numero_correlativo: correlativo,
      anio_fiscal: anioFiscal,
      sigla_emisor: siglaEmisor,
      codigo_verificacion: codigoVerificacion,
      sha256: sha256Pdf,
      asunto: asuntoFinal,
      instruccion: params.instruccion.trim(),
      fecha_emision: fechaEmisionIso,
      estado_documento: 'EMITIDO',
      estado_recepcion: 'EN_TRANSITO_PENDIENTE_RECEPCION',
      remitente: params.remitente,
      area_origen: {
        id: params.areaOrigenId,
        codigo: meta.area_origen_codigo,
        nombre: meta.area_origen_nombre,
      },
      area_destino: {
        id: params.areaDestino.areaId,
        codigo: params.areaDestino.areaCodigo,
        nombre: params.areaDestino.areaNombre,
        destinatario_nombre: destinatarioNombreFinal ?? null,
        destinatario_cargo: destinatarioCargoFinal ?? null,
      },
      entrega_id: entregaId,
    },
    pdfBuffer,
    datosPdf,
    persistirStorageSeguro,
    compensarStorage,
  };
}

/**
 * Registra el acuse electrónico de recepción interna y actualiza la entrega del proveído
 * dentro de la transacción de recepción de RutaDoc.
 */
export async function registrarAcuseRecepcionEnTransaccion(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    expedienteCut: string;
    movimientoRecepcionId: string;
    fechaHoraRecepcionIso: string;
    receptor: IdentidadInstitucionalSnapshot;
    areaReceptoraId: string;
    areaReceptoraCodigo: string;
    areaReceptoraNombre: string;
    estadoAnterior: string;
    estadoNuevo: string;
    movimientoDerivacionId: string | null;
    fechaHoraDerivacionIso: string | null;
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
    observacionRecepcion: string | null;
    correlationId: string;
  },
): Promise<AcuseRecepcionDto> {
  const anio = new Date(params.fechaHoraRecepcionIso).getUTCFullYear() || 2026;
  const codigoAcuse = generarCodigoAcuseInterno(anio, params.movimientoRecepcionId);

  if (params.proveidoDocumentoId) {
    await cliente.query('SAVEPOINT sp_acuse_entrega');
    try {
      const resEnt = await cliente.query<{ entrega_id: string; estado_entrega: string }>(
        `SELECT entrega_id::text, estado_entrega
           FROM sigd_doc.entrega_documento_interno
          WHERE documento_interno_id = $1::uuid
          FOR UPDATE`,
        [params.proveidoDocumentoId],
      );
      const ent = resEnt.rows[0];
      if (ent && ent.estado_entrega !== 'ACUSADO') {
        await cliente.query(
          `UPDATE sigd_doc.entrega_documento_interno
              SET estado_entrega = 'ACUSADO',
                  recibido_por = COALESCE(recibido_por, $2::uuid),
                  recibido_en = COALESCE(recibido_en, $3::timestamptz),
                  acuse_por = $2::uuid,
                  acuse_en = $3::timestamptz,
                  observacion_recepcion = COALESCE($4, observacion_recepcion),
                  actualizado_en = clock_timestamp()
            WHERE entrega_id = $1::uuid`,
          [ent.entrega_id, params.receptor.usuarioId, params.fechaHoraRecepcionIso, params.observacionRecepcion],
        );

        const detalleAcuse = {
          codigo_acuse: codigoAcuse,
          expediente_id: params.expedienteId,
          expediente_cut: params.expedienteCut,
          movimiento_recepcion_id: params.movimientoRecepcionId,
          movimiento_derivacion_id: params.movimientoDerivacionId,
          receptor_usuario_id: params.receptor.usuarioId,
          receptor_nombre: params.receptor.nombreCompleto,
          receptor_rol: params.receptor.rolNombre,
          receptor_cargo: params.receptor.cargoNombre,
          area_receptora_id: params.areaReceptoraId,
          area_receptora_codigo: params.areaReceptoraCodigo,
          area_receptora_nombre: params.areaReceptoraNombre,
          estado_anterior: params.estadoAnterior,
          estado_nuevo: params.estadoNuevo,
          observacion: params.observacionRecepcion,
        };

        for (const tipoEvento of ['RECEPCION_CONFIRMADA', 'ACUSE_RECIBO'] as const) {
          await cliente.query(
            `INSERT INTO sigd_doc.entrega_documento_interno_evento (
               entrega_id,
               documento_interno_id,
               tipo_evento,
               actor_usuario_id,
               area_actor_id,
               detalle,
               correlation_id
             ) VALUES (
               $1::uuid,
               $2::uuid,
               $3,
               $4::uuid,
               $5::uuid,
               $6::jsonb,
               $7::uuid
             )`,
            [
              ent.entrega_id,
              params.proveidoDocumentoId,
              tipoEvento,
              params.receptor.usuarioId,
              params.areaReceptoraId,
              JSON.stringify(detalleAcuse),
              params.correlationId,
            ],
          );
        }
      }
      await cliente.query('RELEASE SAVEPOINT sp_acuse_entrega');
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      await cliente.query('ROLLBACK TO SAVEPOINT sp_acuse_entrega').catch(() => undefined);
      await cliente.query('RELEASE SAVEPOINT sp_acuse_entrega').catch(() => undefined);
      if (pgErr?.code !== '42P01') {
        throw err;
      }
    }
  }

  const acuseDto: AcuseRecepcionDto = {
    codigo_acuse: codigoAcuse,
    expediente_id: params.expedienteId,
    expediente_cut: params.expedienteCut,
    movimiento_recepcion_id: params.movimientoRecepcionId,
    movimiento_derivacion_id: params.movimientoDerivacionId,
    fecha_hora_recepcion: params.fechaHoraRecepcionIso,
    estado_anterior: params.estadoAnterior,
    estado_nuevo: params.estadoNuevo,
    area_origen_id: params.areaOrigenId,
    area_origen_codigo: params.areaOrigenCodigo,
    area_origen_nombre: params.areaOrigenNombre,
    remitente_nombre: params.remitenteNombre,
    remitente_rol: params.remitenteRol,
    remitente_cargo: params.remitenteCargo,
    fecha_hora_derivacion: params.fechaHoraDerivacionIso,
    area_receptora_id: params.areaReceptoraId,
    area_receptora_codigo: params.areaReceptoraCodigo,
    area_receptora_nombre: params.areaReceptoraNombre,
    receptor_usuario_id: params.receptor.usuarioId,
    receptor_nombre: params.receptor.nombreCompleto,
    receptor_rol: params.receptor.rolNombre,
    receptor_cargo: params.receptor.cargoNombre,
    proveido_documento_id: params.proveidoDocumentoId,
    proveido_numero: params.proveidoNumero,
    proveido_asunto: params.proveidoAsunto,
    proveido_sha256: params.proveidoSha256,
    observacion_recepcion: params.observacionRecepcion,
  };

  await cliente.query('SAVEPOINT sp_audit_acuse');
  try {
    await cliente.query(
      `INSERT INTO sigd_audit.bitacora_auditoria (
         id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion,
         datos_antes, datos_despues, fecha_hora
       ) VALUES (
         gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_rut', 'recepcion_interna_acuse', 'INSERT',
         NULL, $3::jsonb, now()
       )`,
      [params.correlationId, params.receptor.usuarioId, JSON.stringify(acuseDto)],
    );
    await cliente.query('RELEASE SAVEPOINT sp_audit_acuse');
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    await cliente.query('ROLLBACK TO SAVEPOINT sp_audit_acuse').catch(() => undefined);
    await cliente.query('RELEASE SAVEPOINT sp_audit_acuse').catch(() => undefined);
    if (pgErr?.code !== '42P01') {
      throw err;
    }
  }

  await cliente.query('SAVEPOINT sp_outbox_acuse');
  try {
    await insertarEvento(cliente, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteRecepcionadoConAcuse',
      payload: {
        identidad: {
          expediente_id: params.expedienteId,
          movimiento_id: params.movimientoRecepcionId,
          codigo_acuse: codigoAcuse,
        },
        contexto: {
          usuario_actor_id: params.receptor.usuarioId,
          area_origen_id: params.areaOrigenId,
          area_destino_id: params.areaReceptoraId,
        },
        datos_especificos: acuseDto as unknown as Record<string, unknown>,
      },
    });
    await cliente.query('RELEASE SAVEPOINT sp_outbox_acuse');
  } catch {
    await cliente.query('ROLLBACK TO SAVEPOINT sp_outbox_acuse').catch(() => undefined);
    await cliente.query('RELEASE SAVEPOINT sp_outbox_acuse').catch(() => undefined);
  }

  return acuseDto;
}

/**
 * Construye el PDF A4 del Acuse Electrónico de Recepción Interna para un movimiento
 * de recepción o derivación ya recepcionada.
 */
export async function construirPdfAcuseRecepcionInterna(
  pool: Pool,
  expedienteId: string,
  movimientoId: string,
): Promise<{ pdfBuffer: Buffer; acuse: AcuseRecepcionDto }> {
  const res = await pool.query<{
    expediente_cut: string;
    tupa_nombre: string | null;
    rec_mov_id: string;
    rec_fecha: Date | string;
    rec_estado_ant: string;
    rec_estado_nvo: string;
    rec_datos: Record<string, unknown> | null;
    rec_area_id: string | null;
    rec_area_codigo: string | null;
    rec_area_nombre: string | null;
    rec_usuario_nombre: string | null;
    deriv_mov_id: string | null;
    deriv_fecha: Date | string | null;
    deriv_datos: Record<string, unknown> | null;
    deriv_usuario_nombre: string | null;
    ao_codigo: string | null;
    ao_nombre: string | null;
    doc_id: string | null;
    doc_num: string | null;
    doc_asunto: string | null;
    doc_sha256: string | null;
  }>(
    `WITH rec AS (
       SELECT mt.*
         FROM sigd_rut.movimiento_tramite mt
        WHERE mt.expediente_id = $1::uuid
          AND mt.evento = 'RECEPCION'
          AND mt.estado_nuevo = 'EN_REVISION'
          AND (
            mt.id_movimiento = $2::uuid
            OR mt.datos->>'movimiento_derivacion_id' = $2::text
          )
        ORDER BY mt.secuencia DESC, mt.fecha_hora DESC
        LIMIT 1
     )
     SELECT e.codigo_expediente AS expediente_cut,
            COALESCE(tp.denominacion, rv.denominacion_original) AS tupa_nombre,
            rec.id_movimiento::text AS rec_mov_id,
            rec.fecha_hora AS rec_fecha,
            rec.estado_anterior AS rec_estado_ant,
            rec.estado_nuevo AS rec_estado_nvo,
            rec.datos AS rec_datos,
            a_rec.area_id::text AS rec_area_id,
            a_rec.codigo AS rec_area_codigo,
            a_rec.nombre AS rec_area_nombre,
            NULLIF(TRIM(COALESCE(pn_rec.nombre_completo, CONCAT_WS(' ', pn_rec.nombres, pn_rec.apellidos), cu_rec.usuario)), '') AS rec_usuario_nombre,
            deriv.id_movimiento::text AS deriv_mov_id,
            deriv.fecha_hora AS deriv_fecha,
            deriv.datos AS deriv_datos,
            NULLIF(TRIM(COALESCE(pn_der.nombre_completo, CONCAT_WS(' ', pn_der.nombres, pn_der.apellidos), cu_der.usuario)), '') AS deriv_usuario_nombre,
            ao.codigo AS ao_codigo,
            ao.nombre AS ao_nombre,
            di.documento_interno_id::text AS doc_id,
            di.numero_documento AS doc_num,
            di.asunto AS doc_asunto,
            di.sha256_preliminar AS doc_sha256
       FROM sigd_tra.expediente e
       JOIN rec ON TRUE
  LEFT JOIN sigd_org.area a_rec ON a_rec.area_id::text = COALESCE(rec.datos->>'area_recepcion_id', rec.datos->>'areaId')
  LEFT JOIN sigd_auth.cuenta_usuario cu_rec ON cu_rec.id_usuario = rec.usuario_operador_id
  LEFT JOIN sigd_auth.persona_natural pn_rec ON pn_rec.id_persona = cu_rec.id_persona
  LEFT JOIN LATERAL (
    SELECT m2.*
      FROM sigd_rut.movimiento_tramite m2
     WHERE m2.expediente_id = e.expediente_id
       AND m2.evento = 'DERIVACION'
       AND (
         m2.id_movimiento::text = COALESCE(rec.datos->>'movimiento_derivacion_id', '')
         OR m2.fecha_hora <= rec.fecha_hora
       )
     ORDER BY (m2.id_movimiento::text = COALESCE(rec.datos->>'movimiento_derivacion_id', '')) DESC,
              m2.secuencia DESC
     LIMIT 1
  ) deriv ON TRUE
  LEFT JOIN sigd_auth.cuenta_usuario cu_der ON cu_der.id_usuario = deriv.usuario_operador_id
  LEFT JOIN sigd_auth.persona_natural pn_der ON pn_der.id_persona = cu_der.id_persona
  LEFT JOIN sigd_org.area ao ON ao.area_id::text = COALESCE(deriv.datos->>'areaOrigenId', rec.datos->>'area_origen_id')
  LEFT JOIN sigd_doc.documento_interno di
         ON di.documento_interno_id::text = COALESCE(rec.datos->>'proveido_documento_id', deriv.datos->>'documento_interno_id', '')
  LEFT JOIN sigd_doc.expediente_tupa_vinculo v
         ON v.expediente_id = e.expediente_id AND v.reemplaza_vinculo_id IS NULL
  LEFT JOIN sigd_doc.tupa_registro_version rv ON rv.registro_version_id = v.registro_version_id
  LEFT JOIN sigd_doc.tupa_procedimiento tp ON tp.registro_version_id = rv.registro_version_id
      WHERE e.expediente_id = $1::uuid
      ORDER BY v.vinculado_en DESC NULLS LAST, tp.activo DESC NULLS LAST
      LIMIT 1`,
    [expedienteId, movimientoId],
  );

  if (res.rowCount === 0) {
    throw new NotFoundError({
      detail: 'No existe un acuse de recepción registrado para la actuación indicada.',
    });
  }

  const r = res.rows[0];
  const rd = r.rec_datos ?? {};
  const dd = r.deriv_datos ?? {};
  const recFechaIso = r.rec_fecha instanceof Date ? r.rec_fecha.toISOString() : String(r.rec_fecha);
  const derivFechaIso = r.deriv_fecha
    ? r.deriv_fecha instanceof Date
      ? r.deriv_fecha.toISOString()
      : String(r.deriv_fecha)
    : null;
  const anio = new Date(recFechaIso).getUTCFullYear() || 2026;
  const codigoAcuse =
    (typeof rd.acuse_codigo === 'string' && rd.acuse_codigo) ||
    generarCodigoAcuseInterno(anio, r.rec_mov_id);

  const acuse: AcuseRecepcionDto = {
    codigo_acuse: codigoAcuse,
    expediente_id: expedienteId,
    expediente_cut: r.expediente_cut,
    movimiento_recepcion_id: r.rec_mov_id,
    movimiento_derivacion_id: r.deriv_mov_id,
    fecha_hora_recepcion: recFechaIso,
    estado_anterior: r.rec_estado_ant,
    estado_nuevo: r.rec_estado_nvo,
    area_origen_id:
      (typeof dd.areaOrigenId === 'string' && dd.areaOrigenId) ||
      (typeof rd.area_origen_id === 'string' ? rd.area_origen_id : null),
    area_origen_codigo:
      (typeof rd.area_origen_codigo === 'string' && rd.area_origen_codigo) ||
      (typeof dd.area_origen_codigo === 'string' && dd.area_origen_codigo) ||
      r.ao_codigo,
    area_origen_nombre:
      (typeof rd.area_origen_nombre === 'string' && rd.area_origen_nombre) ||
      (typeof dd.area_origen_nombre === 'string' && dd.area_origen_nombre) ||
      r.ao_nombre,
    remitente_nombre:
      (typeof rd.remitente_nombre === 'string' && rd.remitente_nombre) ||
      (typeof dd.remitente_nombre === 'string' && dd.remitente_nombre) ||
      r.deriv_usuario_nombre ||
      null,
    remitente_rol:
      (typeof rd.remitente_rol === 'string' && rd.remitente_rol) ||
      (typeof dd.remitente_rol === 'string' ? dd.remitente_rol : null),
    remitente_cargo:
      (typeof rd.remitente_cargo === 'string' && rd.remitente_cargo) ||
      (typeof dd.remitente_cargo === 'string' ? dd.remitente_cargo : null),
    fecha_hora_derivacion: derivFechaIso,
    area_receptora_id:
      (typeof rd.area_recepcion_id === 'string' && rd.area_recepcion_id) || r.rec_area_id || '',
    area_receptora_codigo:
      (typeof rd.area_recepcion_codigo === 'string' && rd.area_recepcion_codigo) || r.rec_area_codigo || 'DESTINO',
    area_receptora_nombre:
      (typeof rd.area_recepcion_nombre === 'string' && rd.area_recepcion_nombre) ||
      r.rec_area_nombre ||
      'Unidad Orgánica Receptora',
    receptor_usuario_id: typeof rd.receptor_usuario_id === 'string' ? rd.receptor_usuario_id : '',
    receptor_nombre:
      (typeof rd.receptor_nombre === 'string' && rd.receptor_nombre) ||
      (typeof rd.usuarioNombre === 'string' && rd.usuarioNombre) ||
      r.rec_usuario_nombre ||
      'Responsable de unidad receptora',
    receptor_rol: typeof rd.receptor_rol === 'string' ? rd.receptor_rol : 'PERSONAL',
    receptor_cargo: typeof rd.receptor_cargo === 'string' ? rd.receptor_cargo : 'Responsable de recepción',
    proveido_documento_id: r.doc_id,
    proveido_numero:
      (typeof rd.proveido_numero === 'string' && rd.proveido_numero) || r.doc_num,
    proveido_asunto: r.doc_asunto,
    proveido_sha256:
      (typeof rd.proveido_sha256 === 'string' && rd.proveido_sha256) || r.doc_sha256,
    observacion_recepcion:
      typeof rd.observacion_recepcion === 'string' ? rd.observacion_recepcion : null,
  };

  const docs = await obtenerDocumentosVinculadosExpediente(pool, expedienteId);
  const pdfBuffer = await renderizarAcuseRecepcionInternaA4({
    codigoAcuse: acuse.codigo_acuse,
    expedienteCut: acuse.expediente_cut,
    procedimientoTupaNombre: r.tupa_nombre,
    movimientoRecepcionId: acuse.movimiento_recepcion_id,
    movimientoDerivacionId: acuse.movimiento_derivacion_id,
    fechaHoraRecepcionIso: acuse.fecha_hora_recepcion,
    estadoAnterior: acuse.estado_anterior,
    estadoNuevo: acuse.estado_nuevo,
    areaOrigenCodigo: acuse.area_origen_codigo,
    areaOrigenNombre: acuse.area_origen_nombre,
    remitenteNombre: acuse.remitente_nombre,
    remitenteRol: acuse.remitente_rol,
    remitenteCargo: acuse.remitente_cargo,
    fechaHoraDerivacionIso: acuse.fecha_hora_derivacion,
    areaReceptoraCodigo: acuse.area_receptora_codigo,
    areaReceptoraNombre: acuse.area_receptora_nombre,
    receptorUsuarioId: acuse.receptor_usuario_id,
    receptorNombre: acuse.receptor_nombre,
    receptorRol: acuse.receptor_rol,
    receptorCargo: acuse.receptor_cargo,
    proveidoNumero: acuse.proveido_numero,
    proveidoAsunto: acuse.proveido_asunto,
    proveidoSha256: acuse.proveido_sha256,
    observacionRecepcion: acuse.observacion_recepcion,
    documentosRecibidos: docs.map((d) => ({
      nombreArchivo: d.nombreArchivo,
      tipoDocumental: d.tipoDocumental,
      folios: d.folios,
    })),
  });

  return { pdfBuffer, acuse };
}

/**
 * Registra trazabilidad de lectura obligatoria cuando un usuario con rol de Auditoría Institucional
 * consulta un proveído, acuse de recepción o trazabilidad de derivación.
 */
export async function registrarAuditoriaLecturaSiAuditor(
  pool: Pool,
  actor: ActorRutaDoc,
  expedienteId: string,
  recurso: string,
  detalle: Record<string, unknown> = {},
): Promise<void> {
  const esAuditor = actor.roles.some((r) =>
    ['AUDITOR_INSTITUCIONAL', 'AUDITOR'].includes(r.toUpperCase()),
  );
  if (!esAuditor) return;

  const correlationId = randomUUID();
  const payloadAudit = {
    tipo_evento: 'CONSULTA_AUDITORIA_DERIVACION',
    recurso,
    expediente_id: expedienteId,
    actor_id: actor.id,
    actor_roles: [...actor.roles],
    fecha_consulta: new Date().toISOString(),
    ...detalle,
  };

  try {
    await pool.query(
      `INSERT INTO sigd_audit.bitacora_auditoria (
         id_auditoria, correlation_id, usuario_id, esquema, tabla, operacion,
         datos_antes, datos_despues, fecha_hora
       ) VALUES (
         gen_random_uuid(), $1::uuid, $2::uuid, 'sigd_rut', $3, 'INSERT',
         NULL, $4::jsonb, now()
       )`,
      [correlationId, UUID_RE.test(actor.id) ? actor.id : null, recurso, JSON.stringify(payloadAudit)],
    );
  } catch {
    // No bloquear consulta de auditoría en entornos unitarios mockeados sin tabla bitacora_auditoria
  }
}
