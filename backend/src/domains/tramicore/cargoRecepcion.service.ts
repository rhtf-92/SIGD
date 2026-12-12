import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { descifrarSecreto } from '../../shared/crypto/cifradoOutbox.js';
import { formatearFechaHoraPeru } from '../../shared/utils/fechaPeru.js';
import {
  crearAlmacenAdjuntosMinioPorDefecto,
  type AlmacenAdjuntosS3Adapter,
} from '../docucore/documentoAdjuntos.service.js';
import type { EmailService } from '../identicore/email.service.js';
import {
  CARGO_RECEPCION_PLANTILLA_VERSION,
  generarCargoRecepcionPdfInstitucional,
} from './cargoRecepcionPdf.service.js';
import {
  despacharNotificacionCorreoEvento,
  listarHistorialNotificacionesCorreoExpediente,
  type ResultadoNotificacionCorreoEventoDTO,
} from './notificacionCorreoEvento.service.js';

export interface ResumenCargoRecepcionDTO {
  cargoId: string;
  expedienteId: string;
  movimientoId: string | null;
  documentoAdjuntoId: string;
  numeroCargo: string;
  cut: string;
  numeroExpediente: string;
  nombreArchivo: string;
  procedimientoCodigo: string | null;
  procedimientoNombre: string;
  solicitanteNombre: string;
  solicitanteDocumento: string | null;
  canalRecepcion: string;
  estadoRecepcion: string;
  operadorUsuarioId: string;
  operadorNombreCompleto: string;
  operadorCargo: string;
  areaAtencionId: string | null;
  areaAtencionNombre: string;
  observaciones: string | null;
  plantillaVersion: string;
  esDemo: boolean;
  sha256Pdf: string;
  tamanoBytes: number;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  fechaRecepcion: string;
  reutilizado?: boolean;
}

export interface ResultadoCreacionCargoInterno {
  resumen: ResumenCargoRecepcionDTO;
  pdfBytes: Buffer;
  s3Subido: { bucket: string; s3Key: string } | null;
}

export interface IdentidadOperadorInstitucional {
  usuarioId: string;
  nombreCompleto: string;
  cargoInstitucional: string;
  areaId: string | null;
  areaNombre: string;
}

/**
 * Resuelve automáticamente el nombre completo, cargo institucional y área de atención
 * del operador de Mesa de Partes exclusivamente desde su sesión autenticada en PostgreSQL.
 * Jamás permite sobrescribir estos datos desde el cuerpo de la petición.
 */
export async function resolverIdentidadOperadorAutenticado(
  cliente: PoolClient,
  usuarioActorId: string,
  areaFallbackId?: string | null,
): Promise<IdentidadOperadorInstitucional> {
  const opRes = await cliente.query<{
    id_usuario: string;
    usuario: string;
    nombre_completo: string | null;
    rol_nombre: string | null;
    rol_codigo: string | null;
    area_id: string | null;
    area_nombre: string | null;
  }>(
    `SELECT cu.id_usuario::text,
            cu.usuario,
            COALESCE(
              NULLIF(TRIM(pn.nombre_completo), ''),
              NULLIF(TRIM(CONCAT(pn.nombres, ' ', pn.apellidos)), ''),
              cu.usuario
            ) AS nombre_completo,
            ur_top.rol_nombre,
            ur_top.rol_codigo,
            ur_top.area_id::text,
            ur_top.area_nombre
       FROM sigd_auth.cuenta_usuario cu
       LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
       LEFT JOIN LATERAL (
         SELECT r.nombre AS rol_nombre, r.codigo AS rol_codigo, ur.area_id, a.nombre AS area_nombre
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
           LEFT JOIN sigd_org.area a ON a.area_id = ur.area_id
          WHERE ur.id_usuario = cu.id_usuario
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          ORDER BY (r.codigo = 'MESA_PARTES') DESC, ur.vigente_desde DESC
          LIMIT 1
       ) ur_top ON TRUE
      WHERE cu.id_usuario = $1::uuid
      LIMIT 1`,
    [usuarioActorId],
  );

  const op = opRes.rows[0];
  let areaId = op?.area_id ?? areaFallbackId ?? null;
  let areaNombre = op?.area_nombre ?? null;

  if (!areaNombre && areaId) {
    const aRes = await cliente.query<{ nombre: string }>(
      `SELECT nombre FROM sigd_org.area WHERE area_id = $1::uuid LIMIT 1`,
      [areaId],
    );
    areaNombre = aRes.rows[0]?.nombre ?? null;
  }

  if (!areaNombre) {
    const mpRes = await cliente.query<{ area_id: string; nombre: string }>(
      `SELECT area_id::text, nombre FROM sigd_org.area WHERE codigo = 'MP' AND vigente = TRUE LIMIT 1`,
    );
    areaId = areaId ?? mpRes.rows[0]?.area_id ?? null;
    areaNombre = mpRes.rows[0]?.nombre ?? 'Mesa de Partes';
  }

  const cargoInstitucional =
    op?.rol_nombre?.trim() ||
    (op?.rol_codigo === 'MESA_PARTES' ? 'Operador de Mesa de Partes' : 'Especialista de Mesa de Partes');

  return {
    usuarioId: usuarioActorId,
    nombreCompleto: op?.nombre_completo?.trim() || 'Operador Institucional de Mesa de Partes',
    cargoInstitucional,
    areaId,
    areaNombre,
  };
}

/**
 * Genera, almacena en MinIO, registra en sigd_doc.documento_adjunto, folia en
 * sigd_tra.expediente_documento_folio y persiste en sigd_tra.cargo_recepcion_expediente
 * el Cargo de Recepción independiente de forma 100% idempotente (1:1 por expediente).
 */
export async function generarYPersistirCargoRecepcion(
  cliente: PoolClient,
  params: {
    expedienteId: string;
    movimientoId: string | null;
    usuarioActorId: string;
    areaAtencionId?: string | null;
    canalRecepcion: string;
    estadoRecepcion: string;
    observaciones?: string | null;
    fechaRecepcion: Date;
    esDemo?: boolean;
  },
  almacenOverride?: AlmacenAdjuntosS3Adapter,
): Promise<ResultadoCreacionCargoInterno> {
  const almacen = almacenOverride ?? crearAlmacenAdjuntosMinioPorDefecto();

  // 1. Idempotencia 1:1 por expediente: nunca duplicar el Cargo de Recepción
  const existente = await cliente.query<{
    cargo_id: string;
    expediente_id: string;
    movimiento_id: string | null;
    documento_adjunto_id: string;
    numero_cargo: string;
    cut: string;
    numero_expediente: string;
    procedimiento_codigo: string | null;
    procedimiento_nombre: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
    canal_recepcion: string;
    estado_recepcion: string;
    operador_usuario_id: string;
    operador_nombre_completo: string;
    operador_cargo: string;
    area_atencion_id: string | null;
    area_atencion_nombre: string;
    observaciones: string | null;
    plantilla_version: string;
    es_demo: boolean;
    s3_bucket: string;
    s3_key: string;
    sha256_pdf: string;
    tamano_bytes: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    fecha_recepcion: Date;
  }>(
    `SELECT cargo_id::text, expediente_id::text, movimiento_id::text, documento_adjunto_id::text,
            numero_cargo, cut, numero_expediente, procedimiento_codigo, procedimiento_nombre,
            solicitante_nombre, solicitante_documento, canal_recepcion, estado_recepcion,
            operador_usuario_id::text, operador_nombre_completo, operador_cargo,
            area_atencion_id::text, area_atencion_nombre, observaciones, plantilla_version,
            es_demo, s3_bucket, s3_key, sha256_pdf, tamano_bytes::text, paginas,
            folio_inicio, folio_fin, fecha_recepcion
       FROM sigd_tra.cargo_recepcion_expediente
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId],
  );

  if (existente.rows.length === 1) {
    const c = existente.rows[0];
    const bytesExistentes = (await almacen.descargar(c.s3_key, c.s3_bucket)) ?? Buffer.alloc(0);
    return {
      resumen: {
        cargoId: c.cargo_id,
        expedienteId: c.expediente_id,
        movimientoId: c.movimiento_id,
        documentoAdjuntoId: c.documento_adjunto_id,
        numeroCargo: c.numero_cargo,
        cut: c.cut,
        numeroExpediente: c.numero_expediente,
        nombreArchivo: `Cargo_Recepcion_${c.cut}.pdf`,
        procedimientoCodigo: c.procedimiento_codigo,
        procedimientoNombre: c.procedimiento_nombre,
        solicitanteNombre: c.solicitante_nombre,
        solicitanteDocumento: c.solicitante_documento,
        canalRecepcion: c.canal_recepcion,
        estadoRecepcion: c.estado_recepcion,
        operadorUsuarioId: c.operador_usuario_id,
        operadorNombreCompleto: c.operador_nombre_completo,
        operadorCargo: c.operador_cargo,
        areaAtencionId: c.area_atencion_id,
        areaAtencionNombre: c.area_atencion_nombre,
        observaciones: c.observaciones,
        plantillaVersion: c.plantilla_version,
        esDemo: c.es_demo,
        sha256Pdf: c.sha256_pdf,
        tamanoBytes: Number(c.tamano_bytes),
        paginas: Number(c.paginas),
        folioInicio: c.folio_inicio !== null ? Number(c.folio_inicio) : null,
        folioFin: c.folio_fin !== null ? Number(c.folio_fin) : null,
        fechaRecepcion: c.fecha_recepcion.toISOString(),
        reutilizado: true,
      },
      pdfBytes: bytesExistentes,
      s3Subido: null,
    };
  }

  // 2. Consultar datos reales del expediente, solicitante (compatible con históricos sin FUT), tipo CARGO_RECEPCION y operador
  const [expRes, tipoRes, operador] = await Promise.all([
    cliente.query<{
      cut: string;
      procedimiento_codigo: string | null;
      procedimiento_nombre: string | null;
      solicitante_nombre: string | null;
      solicitante_doc: string | null;
      solicitante_correo: string | null;
    }>(
      `SELECT e.codigo_expediente AS cut,
              tt.codigo AS procedimiento_codigo,
              COALESCE(tt.denominacion, 'Trámite Institucional') AS procedimiento_nombre,
              COALESCE(
                fe.solicitante_nombre,
                NULLIF(TRIM(pn.nombre_completo), ''),
                NULLIF(TRIM(CONCAT(pn.nombres, ' ', pn.apellidos)), ''),
                pj.razon_social,
                'Solicitante'
              ) AS solicitante_nombre,
              COALESCE(
                CASE WHEN fe.solicitante_tipo_doc IS NOT NULL THEN fe.solicitante_tipo_doc || ' ' || fe.solicitante_numero_doc ELSE NULL END,
                p.id_documento,
                e.dni_solicitante
              ) AS solicitante_doc,
              COALESCE(fe.solicitante_correo, pn.correo, rp.datos_declarados->>'correo', cu_sol.correo) AS solicitante_correo
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_doc.expediente de ON de.expediente_id = e.expediente_id
         LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = de.tipo_tramite_id
         LEFT JOIN sigd_tra.fut_expediente fe ON fe.expediente_id = e.expediente_id
         LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.cuenta_usuario cu_sol ON cu_sol.id_persona = e.solicitante_id AND cu_sol.activo = TRUE
         LEFT JOIN sigd_tra.radicacion_publica rp ON rp.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [params.expedienteId],
    ),
    cliente.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text
         FROM sigd_doc.tipo_documento
        WHERE codigo IN ('CARGO_RECEPCION', 'ACUSE_RECEPCION') AND vigente = TRUE
        ORDER BY (codigo = 'CARGO_RECEPCION') DESC
        LIMIT 1`,
    ),
    resolverIdentidadOperadorAutenticado(cliente, params.usuarioActorId, params.areaAtencionId),
  ]);

  const exp = expRes.rows[0];
  if (!exp) {
    throw new NotFoundError({ detail: 'No se encontró el expediente para emitir el Cargo de Recepción.' });
  }
  const tipoCargoId = tipoRes.rows[0]?.tipo_documental_id;
  if (!tipoCargoId) {
    throw new AppError({
      status: 500,
      code: 'TIPO_DOCUMENTAL_CARGO_NO_CONFIGURADO',
      message: 'No existe el tipo documental CARGO_RECEPCION vigente en sigd_doc.tipo_documento.',
    });
  }

  const anio = params.fechaRecepcion.getFullYear();
  const sufijo = String(exp.cut).replace(/[^0-9]/g, '').slice(-6).padStart(6, '0');
  const numeroCargo = `CRG-${anio}-${sufijo}`;
  const esDemo = params.esDemo === true || process.env.SIGD_DEMO_MARCA_PDF === 'true';

  // 3. Generar PDF A4 independiente del Cargo de Recepción
  const cargoPdf = await generarCargoRecepcionPdfInstitucional({
    numeroCargo,
    cut: exp.cut,
    numeroExpediente: exp.cut,
    solicitanteNombre: exp.solicitante_nombre || 'Solicitante',
    solicitanteDocumento: exp.solicitante_doc,
    procedimientoCodigo: exp.procedimiento_codigo,
    procedimientoNombre: exp.procedimiento_nombre || 'Trámite Institucional',
    fechaHoraRecepcion: params.fechaRecepcion,
    operadorNombreCompleto: operador.nombreCompleto,
    operadorCargo: operador.cargoInstitucional,
    areaAtencionNombre: operador.areaNombre,
    estadoRecepcion: params.estadoRecepcion,
    canalRecepcion: params.canalRecepcion,
    observaciones: params.observaciones ?? null,
    esDemo,
  });

  // 4. Almacenar PDF en MinIO (bucket aislado)
  const nombreArchivo = `Cargo_Recepcion_${exp.cut}.pdf`;
  const s3Key = `expedientes/${anio}/cargo_recepcion_${exp.cut}_${cargoPdf.sha256.slice(0, 12)}.pdf`;
  const subido = await almacen.subir(s3Key, cargoPdf.bytes, 'application/pdf');

  // 5. Registrar en sigd_doc.documento_adjunto + foliación continua AGN
  const adjRes = await cliente.query<{ documento_adjunto_id: string }>(
    `INSERT INTO sigd_doc.documento_adjunto (
       expediente_id, tipo_documental_id, nombre_archivo,
       s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por
     ) VALUES (
       $1::uuid, $2::uuid, $3,
       $4, $5, $6, $7, 'application/pdf', '25504446', $8::uuid
     ) RETURNING documento_adjunto_id::text`,
    [
      params.expedienteId,
      tipoCargoId,
      nombreArchivo,
      subido.bucket,
      subido.s3Key,
      cargoPdf.sha256,
      cargoPdf.tamanoBytes,
      params.usuarioActorId,
    ],
  );
  const documentoAdjuntoId = adjRes.rows[0].documento_adjunto_id;

  const sigFolioRes = await cliente.query<{ folio_inicio: number }>(
    `SELECT COALESCE(MAX(folio_fin), 0) + 1 AS folio_inicio
       FROM sigd_tra.expediente_documento_folio
      WHERE expediente_id = $1::uuid`,
    [params.expedienteId],
  );
  const folioInicio = Number(sigFolioRes.rows[0]?.folio_inicio ?? 1);
  const folioFin = folioInicio + cargoPdf.paginas - 1;

  await cliente.query(
    `INSERT INTO sigd_tra.expediente_documento_folio (
       expediente_id, id_documento, folio_inicio, folio_fin, asignado_por
     ) VALUES ($1::uuid, $2::uuid, $3::integer, $4::integer, $5::uuid)`,
    [params.expedienteId, documentoAdjuntoId, folioInicio, folioFin, params.usuarioActorId],
  );

  // 6. Persistir ficha completa en sigd_tra.cargo_recepcion_expediente
  const cargoRes = await cliente.query<{ cargo_id: string }>(
    `INSERT INTO sigd_tra.cargo_recepcion_expediente (
       expediente_id, movimiento_id, documento_adjunto_id, numero_cargo, cut, numero_expediente,
       procedimiento_codigo, procedimiento_nombre, solicitante_nombre, solicitante_documento, solicitante_correo,
       canal_recepcion, estado_recepcion,
       operador_usuario_id, operador_nombre_completo, operador_cargo, area_atencion_id, area_atencion_nombre,
       observaciones, plantilla_version, es_demo,
       s3_bucket, s3_key, sha256_pdf, tamano_bytes, paginas, folio_inicio, folio_fin, fecha_recepcion
     ) VALUES (
       $1::uuid, $2::uuid, $3::uuid, $4, $5, $6,
       $7, $8, $9, $10, $11,
       $12, $13,
       $14::uuid, $15, $16, $17::uuid, $18,
       $19, $20, $21,
       $22, $23, $24, $25, $26, $27, $28, $29
     ) RETURNING cargo_id::text`,
    [
      params.expedienteId,
      params.movimientoId,
      documentoAdjuntoId,
      numeroCargo,
      exp.cut,
      exp.cut,
      exp.procedimiento_codigo,
      exp.procedimiento_nombre || 'Trámite Institucional',
      exp.solicitante_nombre || 'Solicitante',
      exp.solicitante_doc,
      exp.solicitante_correo,
      params.canalRecepcion,
      params.estadoRecepcion,
      operador.usuarioId,
      operador.nombreCompleto,
      operador.cargoInstitucional,
      operador.areaId,
      operador.areaNombre,
      params.observaciones ?? null,
      CARGO_RECEPCION_PLANTILLA_VERSION,
      esDemo,
      subido.bucket,
      subido.s3Key,
      cargoPdf.sha256,
      cargoPdf.tamanoBytes,
      cargoPdf.paginas,
      folioInicio,
      folioFin,
      params.fechaRecepcion,
    ],
  );
  const cargoId = cargoRes.rows[0].cargo_id;

  // 7. Auditoría WORM en sigd_audit.bitacora_auditoria
  await registrarMutacion(cliente, {
    esquema: 'sigd_tra',
    tabla: 'cargo_recepcion_expediente',
    operacion: 'INSERT',
    datos_despues: {
      cargo_id: cargoId,
      expediente_id: params.expedienteId,
      movimiento_id: params.movimientoId,
      numero_cargo: numeroCargo,
      cut: exp.cut,
      documento_adjunto_id: documentoAdjuntoId,
      operador_usuario_id: operador.usuarioId,
      operador_nombre_completo: operador.nombreCompleto,
      operador_cargo: operador.cargoInstitucional,
      area_atencion_nombre: operador.areaNombre,
      sha256_pdf: cargoPdf.sha256,
      folio_inicio: folioInicio,
      folio_fin: folioFin,
      plantilla_version: CARGO_RECEPCION_PLANTILLA_VERSION,
    },
    usuario_id: params.usuarioActorId,
  });

  // 7b. Si el solicitante es usuario interno autenticado (vinculado por cuenta y no radicación pública),
  //     depositar notificación formal del Cargo de Recepción en su Casilla Electrónica Institucional.
  await cliente.query('SAVEPOINT sp_cargo_casilla_interna');
  try {
    const internoRes = await cliente.query<{ id_usuario: string; correo: string | null }>(
      `SELECT v.id_usuario::text, cu.correo
         FROM sigd_tra.vinculacion_expediente_cuenta v
         JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = v.id_usuario AND cu.activo = TRUE
        WHERE v.expediente_id = $1::uuid
          AND v.estado = 'APROBADA'
          AND NOT EXISTS (
            SELECT 1 FROM sigd_tra.radicacion_publica rp WHERE rp.expediente_id = v.expediente_id
          )
        LIMIT 1`,
      [params.expedienteId],
    );
    const cuentaInterna = internoRes.rows[0];
    if (cuentaInterna) {
      const tablaCasilla = await cliente.query<{ ok: string | null }>(
        `SELECT to_regclass('sigd_auth.notificacion_casilla')::text AS ok`,
      );
      if (tablaCasilla.rows[0]?.ok) {
        const fechaTxt = formatearFechaHoraPeru(params.fechaRecepcion);
        const cuerpoCasilla = JSON.stringify({
          mensaje: `Tu solicitud (${exp.cut}) fue recepcionada formalmente por ${operador.nombreCompleto} (${operador.cargoInstitucional}, ${operador.areaNombre}) el ${fechaTxt}.`,
          numeroCargo,
          documentoAdjuntoId,
          operadorNombreCompleto: operador.nombreCompleto,
          operadorCargo: operador.cargoInstitucional,
          areaAtencionNombre: operador.areaNombre,
          fechaRecepcionPeru: fechaTxt,
        });
        const hashCasilla = crypto.createHash('sha256').update(cuerpoCasilla).digest('hex');
        const cvdCasilla = `CRG-${anio}-${hashCasilla.slice(0, 10).toUpperCase()}`;
        await cliente.query(
          `INSERT INTO sigd_auth.notificacion_casilla (
             usuario_id, correo_destinatario, cut, asunto, tipo_acto, numero_documento,
             cuerpo, referencia, estado, fecha_deposito, hash_sha256, cvd
           )
           SELECT $1::uuid, $2, $3, $4, 'Cargo de Recepción Formal', $5,
                  $6::jsonb, $7, 'NO_LEIDO', now(), $8, $9
           WHERE NOT EXISTS (
             SELECT 1 FROM sigd_auth.notificacion_casilla
              WHERE usuario_id = $1::uuid AND cut = $3 AND tipo_acto = 'Cargo de Recepción Formal'
           )`,
          [
            cuentaInterna.id_usuario,
            cuentaInterna.correo ?? exp.solicitante_correo ?? 'casilla@iestp-suiza.edu.pe',
            exp.cut,
            `Cargo de Recepción Formal emitido — ${exp.cut}`,
            numeroCargo,
            cuerpoCasilla,
            `${operador.areaNombre} · ${operador.nombreCompleto}`,
            hashCasilla,
            cvdCasilla,
          ],
        );
      }
    }
    await cliente.query('RELEASE SAVEPOINT sp_cargo_casilla_interna');
  } catch (errCasilla) {
    await cliente.query('ROLLBACK TO SAVEPOINT sp_cargo_casilla_interna').catch(() => undefined);
    console.warn('[cargoRecepcion] Advertencia al depositar notificación en casilla institucional:', errCasilla);
  }

  return {
    resumen: {
      cargoId,
      expedienteId: params.expedienteId,
      movimientoId: params.movimientoId,
      documentoAdjuntoId,
      numeroCargo,
      cut: exp.cut,
      numeroExpediente: exp.cut,
      nombreArchivo,
      procedimientoCodigo: exp.procedimiento_codigo,
      procedimientoNombre: exp.procedimiento_nombre || 'Trámite Institucional',
      solicitanteNombre: exp.solicitante_nombre || 'Solicitante',
      solicitanteDocumento: exp.solicitante_doc,
      canalRecepcion: params.canalRecepcion,
      estadoRecepcion: params.estadoRecepcion,
      operadorUsuarioId: operador.usuarioId,
      operadorNombreCompleto: operador.nombreCompleto,
      operadorCargo: operador.cargoInstitucional,
      areaAtencionId: operador.areaId,
      areaAtencionNombre: operador.areaNombre,
      observaciones: params.observaciones ?? null,
      plantillaVersion: CARGO_RECEPCION_PLANTILLA_VERSION,
      esDemo,
      sha256Pdf: cargoPdf.sha256,
      tamanoBytes: cargoPdf.tamanoBytes,
      paginas: cargoPdf.paginas,
      folioInicio,
      folioFin,
      fechaRecepcion: params.fechaRecepcion.toISOString(),
      reutilizado: false,
    },
    pdfBytes: cargoPdf.bytes,
    s3Subido: subido,
  };
}

function construirHtmlCorreoCargoRecepcion(p: {
  solicitanteNombre: string;
  cut: string;
  numeroCargo: string;
  procedimientoNombre: string;
  fechaRecepcion: string;
  operadorNombre: string;
  operadorCargo: string;
  areaAtencion: string;
  estadoRecepcion: string;
  enlaceConsulta: string;
}): { subject: string; html: string; text: string } {
  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const subject = `Recepción Formal en Mesa de Partes y Cargo PDF — ${p.cut} | IESTP "Suiza"`;
  const html = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(subject)}</title>
</head>
<body style="margin: 0; padding: 12px; background-color: #f1f5f9; font-family: Arial, Helvetica, sans-serif; color: #1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width: 100%; table-layout: fixed;">
    <tr>
      <td align="center" style="padding: 0;">
        <div style="font-family: Arial, Helvetica, sans-serif; color: #1e293b; max-width: 600px; width: 100%; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; box-sizing: border-box; word-break: break-word; overflow-wrap: anywhere; text-align: left;">
          <div style="background: #0f172a; color: #ffffff; padding: 18px 20px; border-bottom: 3px solid #004d9e;">
            <h2 style="margin: 0; font-size: 17px;">IESTP Público "Suiza" — Mesa de Partes</h2>
            <p style="margin: 6px 0 0; font-size: 13px; color: #cbd5e1;">Notificación de Recepción Formal y Cargo de Recepción (PDF)</p>
          </div>
          <div style="padding: 20px;">
            <p style="margin-top: 0;">Estimado(a) <strong>${esc(p.solicitanteNombre)}</strong>,</p>
            <p>Le informamos que Mesa de Partes ha <strong>recepcionado formalmente</strong> su expediente. Se adjunta el <strong>Cargo de Recepción en formato PDF</strong> exactamente igual al registrado en su expediente institucional.</p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; table-layout: fixed;">
              <tr><td style="width: 38%; padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Código CUT</td><td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: bold; color: #1e3a8a; word-break: break-word;">${esc(p.cut)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">N.° de Cargo</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.numeroCargo)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Procedimiento</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.procedimientoNombre)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Fecha y Hora de Recepción</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.fechaRecepcion)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Atendido por</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.operadorNombre)} — ${esc(p.operadorCargo)} (${esc(p.areaAtencion)})</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Estado del Expediente</td><td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: bold; color: #15803d; word-break: break-word;">${esc(p.estadoRecepcion)}</td></tr>
            </table>
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 16px; margin: 18px 0; text-align: center;">
              <p style="margin: 0 0 12px; font-weight: bold; color: #0f172a; font-size: 14px;">Consulta de Trámite:</p>
              <a href="${esc(p.enlaceConsulta)}" style="display: inline-block; background-color: #004d9e; color: #ffffff; padding: 11px 22px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">Consultar Estado del Trámite</a>
            </div>
            <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">Este mensaje fue emitido automáticamente por el SIGD del IESTP Público "Suiza".</p>
          </div>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = [
    `IESTP Público "Suiza" - Recepción Formal en Mesa de Partes`,
    `Solicitante: ${p.solicitanteNombre}`,
    `CUT: ${p.cut}`,
    `N.° de Cargo: ${p.numeroCargo}`,
    `Procedimiento: ${p.procedimientoNombre}`,
    `Fecha y Hora de Recepción: ${p.fechaRecepcion}`,
    `Atendido por: ${p.operadorNombre} (${p.operadorCargo} - ${p.areaAtencion})`,
    `Estado del Expediente: ${p.estadoRecepcion}`,
    `Consulta de Trámite: ${p.enlaceConsulta}`,
    `Se adjunta el Cargo de Recepción (Cargo_Recepcion_${p.cut}.pdf).`,
  ].join('\n');

  return { subject, html, text };
}

/**
 * Envía el segundo correo institucional (Momento B: Recepción Formal en Mesa de Partes)
 * adjuntando exactamente los bytes del Cargo de Recepción PDF persistido en el expediente.
 */
export async function enviarCorreoCargoRecepcion(
  pool: Pool,
  params: {
    expedienteId: string;
    pdfBytesPrecargados?: Buffer;
    solicitadoPorUsuarioId?: string | null;
    esReintentoAutorizado?: boolean;
    emailServiceOverride?: EmailService;
    almacenOverride?: AlmacenAdjuntosS3Adapter;
  },
): Promise<ResultadoNotificacionCorreoEventoDTO | null> {
  const cargoRes = await pool.query<{
    cargo_id: string;
    expediente_id: string;
    documento_adjunto_id: string;
    numero_cargo: string;
    cut: string;
    procedimiento_nombre: string;
    solicitante_nombre: string;
    solicitante_correo: string | null;
    estado_recepcion: string;
    operador_nombre_completo: string;
    operador_cargo: string;
    area_atencion_nombre: string;
    s3_bucket: string;
    s3_key: string;
    sha256_pdf: string;
    fecha_recepcion: Date;
  }>(
    `SELECT cargo_id::text, expediente_id::text, documento_adjunto_id::text, numero_cargo, cut,
            procedimiento_nombre, solicitante_nombre, solicitante_correo, estado_recepcion,
            operador_nombre_completo, operador_cargo, area_atencion_nombre,
            s3_bucket, s3_key, sha256_pdf, fecha_recepcion
       FROM sigd_tra.cargo_recepcion_expediente
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId],
  );

  const cargo = cargoRes.rows[0];
  if (!cargo) {
    throw new NotFoundError({ detail: 'No existe un Cargo de Recepción registrado para este expediente.' });
  }
  if (!cargo.solicitante_correo?.trim()) {
    return null;
  }

  let pdfBytes = params.pdfBytesPrecargados;
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    const almacen = params.almacenOverride ?? crearAlmacenAdjuntosMinioPorDefecto();
    const descargado = await almacen.descargar(cargo.s3_key, cargo.s3_bucket);
    if (!descargado || descargado.byteLength === 0) {
      throw new AppError({
        status: 503,
        code: 'CARGO_STORAGE_UNAVAILABLE',
        message: 'No se pudo recuperar el PDF del Cargo de Recepción desde el almacenamiento documental.',
      });
    }
    pdfBytes = descargado;
  }

  const frontendUrl = (
    process.env.PUBLIC_APP_URL ||
    process.env.FRONTEND_URL ||
    process.env.SIGD_PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    'https://sigd-renato.onrender.com'
  ).replace(/\/+$/, '');
  let enlaceConsulta = `${frontendUrl}/tramites/consulta-publica/${encodeURIComponent(cargo.cut)}`;
  const tokRes = await pool.query<{ enlace_cifrado: string | null }>(
    `SELECT payload->'cuerpo'->>'enlaceSeguroCifrado' AS enlace_cifrado
       FROM sigd_audit.evento_outbox
      WHERE tipo_evento = 'radicacion_exitosa'
        AND payload->>'expediente_id' = $1
        AND payload->'cuerpo'->>'enlaceSeguroCifrado' IS NOT NULL
      ORDER BY creado_en DESC
      LIMIT 1`,
    [cargo.expediente_id],
  ).catch(() => ({ rows: [] as Array<{ enlace_cifrado: string | null }> }));
  if (tokRes.rows[0]?.enlace_cifrado) {
    try {
      const descifrado = descifrarSecreto(tokRes.rows[0].enlace_cifrado);
      if (/#token=[0-9a-f]{64}$/i.test(descifrado)) {
        enlaceConsulta = descifrado;
      }
    } catch {
      // Mantiene enlace base
    }
  }
  const fechaRecepcionTxt = formatearFechaHoraPeru(cargo.fecha_recepcion);

  const correo = construirHtmlCorreoCargoRecepcion({
    solicitanteNombre: cargo.solicitante_nombre,
    cut: cargo.cut,
    numeroCargo: cargo.numero_cargo,
    procedimientoNombre: cargo.procedimiento_nombre,
    fechaRecepcion: fechaRecepcionTxt,
    operadorNombre: cargo.operador_nombre_completo,
    operadorCargo: cargo.operador_cargo,
    areaAtencion: cargo.area_atencion_nombre,
    estadoRecepcion: cargo.estado_recepcion,
    enlaceConsulta,
  });

  return despacharNotificacionCorreoEvento(pool, {
    expedienteId: cargo.expediente_id,
    tipoEvento: 'RECEPCION_CARGO',
    destinatario: cargo.solicitante_correo.trim(),
    subject: correo.subject,
    html: correo.html,
    text: correo.text,
    attachment: {
      filename: `Cargo_Recepcion_${cargo.cut}.pdf`,
      content: pdfBytes,
      contentType: 'application/pdf',
    },
    documentoAdjuntoId: cargo.documento_adjunto_id,
    documentoSha256: cargo.sha256_pdf,
    solicitadoPorUsuarioId: params.solicitadoPorUsuarioId ?? null,
    esReintentoAutorizado: params.esReintentoAutorizado,
    emailServiceOverride: params.emailServiceOverride,
  });
}

export async function obtenerCargoRecepcionPorExpedienteOCut(
  pool: Pool,
  idOrCut: string,
): Promise<{
  cargo: ResumenCargoRecepcionDTO & { s3Bucket: string; s3Key: string; solicitanteCorreo: string | null };
  enviosCorreo: ResultadoNotificacionCorreoEventoDTO[];
} | null> {
  const limpio = idOrCut.trim();
  const res = await pool.query<{
    cargo_id: string;
    expediente_id: string;
    movimiento_id: string | null;
    documento_adjunto_id: string;
    numero_cargo: string;
    cut: string;
    numero_expediente: string;
    procedimiento_codigo: string | null;
    procedimiento_nombre: string;
    solicitante_nombre: string;
    solicitante_documento: string | null;
    solicitante_correo: string | null;
    canal_recepcion: string;
    estado_recepcion: string;
    operador_usuario_id: string;
    operador_nombre_completo: string;
    operador_cargo: string;
    area_atencion_id: string | null;
    area_atencion_nombre: string;
    observaciones: string | null;
    plantilla_version: string;
    es_demo: boolean;
    s3_bucket: string;
    s3_key: string;
    sha256_pdf: string;
    tamano_bytes: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    fecha_recepcion: Date;
  }>(
    `SELECT cargo_id::text, expediente_id::text, movimiento_id::text, documento_adjunto_id::text,
            numero_cargo, cut, numero_expediente, procedimiento_codigo, procedimiento_nombre,
            solicitante_nombre, solicitante_documento, solicitante_correo, canal_recepcion, estado_recepcion,
            operador_usuario_id::text, operador_nombre_completo, operador_cargo,
            area_atencion_id::text, area_atencion_nombre, observaciones, plantilla_version,
            es_demo, s3_bucket, s3_key, sha256_pdf, tamano_bytes::text, paginas,
            folio_inicio, folio_fin, fecha_recepcion
       FROM sigd_tra.cargo_recepcion_expediente
      WHERE expediente_id::text = $1 OR UPPER(cut) = UPPER($1)
      LIMIT 1`,
    [limpio],
  );

  if (res.rows.length !== 1) return null;
  const c = res.rows[0];
  const enviosCorreo = await listarHistorialNotificacionesCorreoExpediente(
    pool,
    c.expediente_id,
    'RECEPCION_CARGO',
  );

  return {
    cargo: {
      cargoId: c.cargo_id,
      expedienteId: c.expediente_id,
      movimientoId: c.movimiento_id,
      documentoAdjuntoId: c.documento_adjunto_id,
      numeroCargo: c.numero_cargo,
      cut: c.cut,
      numeroExpediente: c.numero_expediente,
      nombreArchivo: `Cargo_Recepcion_${c.cut}.pdf`,
      procedimientoCodigo: c.procedimiento_codigo,
      procedimientoNombre: c.procedimiento_nombre,
      solicitanteNombre: c.solicitante_nombre,
      solicitanteDocumento: c.solicitante_documento,
      solicitanteCorreo: c.solicitante_correo,
      canalRecepcion: c.canal_recepcion,
      estadoRecepcion: c.estado_recepcion,
      operadorUsuarioId: c.operador_usuario_id,
      operadorNombreCompleto: c.operador_nombre_completo,
      operadorCargo: c.operador_cargo,
      areaAtencionId: c.area_atencion_id,
      areaAtencionNombre: c.area_atencion_nombre,
      observaciones: c.observaciones,
      plantillaVersion: c.plantilla_version,
      esDemo: c.es_demo,
      s3Bucket: c.s3_bucket,
      s3Key: c.s3_key,
      sha256Pdf: c.sha256_pdf,
      tamanoBytes: Number(c.tamano_bytes),
      paginas: Number(c.paginas),
      folioInicio: c.folio_inicio !== null ? Number(c.folio_inicio) : null,
      folioFin: c.folio_fin !== null ? Number(c.folio_fin) : null,
      fechaRecepcion: c.fecha_recepcion.toISOString(),
    },
    enviosCorreo,
  };
}

export async function descargarBytesCargoRecepcionPersistido(
  pool: Pool,
  idOrCut: string,
  almacenOverride?: AlmacenAdjuntosS3Adapter,
): Promise<{
  bytes: Buffer;
  nombreArchivo: string;
  sha256Pdf: string;
  cut: string;
  expedienteId: string;
  numeroCargo: string;
}> {
  const reg = await obtenerCargoRecepcionPorExpedienteOCut(pool, idOrCut);
  if (!reg) {
    throw new NotFoundError({ detail: 'No se encontró un Cargo de Recepción registrado para este expediente.' });
  }
  const almacen = almacenOverride ?? crearAlmacenAdjuntosMinioPorDefecto();
  const bytes = await almacen.descargar(reg.cargo.s3Key, reg.cargo.s3Bucket);
  if (!bytes || bytes.byteLength === 0) {
    throw new AppError({
      status: 503,
      code: 'CARGO_STORAGE_UNAVAILABLE',
      message: 'El archivo PDF del Cargo de Recepción no está disponible temporalmente en el almacenamiento documental.',
    });
  }
  return {
    bytes,
    nombreArchivo: reg.cargo.nombreArchivo,
    sha256Pdf: reg.cargo.sha256Pdf,
    cut: reg.cargo.cut,
    expedienteId: reg.cargo.expedienteId,
    numeroCargo: reg.cargo.numeroCargo,
  };
}
