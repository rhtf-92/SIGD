import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AppError, NotFoundError } from '../../shared/domain/errors/index.js';
import { crearAlmacenAdjuntosMinioPorDefecto, type AlmacenAdjuntosS3Adapter } from '../docucore/documentoAdjuntos.service.js';
import { EmailService } from '../identicore/email.service.js';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { formatearFechaHoraPeru } from '../../shared/utils/fechaPeru.js';
import { CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO } from './catalogoDocumentalTupa2026.js';
import { obtenerClasificacionProcedimiento } from './clasificacionCatalogoTupa.js';
import {
  DECLARACION_VERACIDAD_ES_OFICIAL,
  DECLARACION_VERACIDAD_TEXTO_COMPLETO,
  DECLARACION_VERACIDAD_TEXTO_SHA256,
  DECLARACION_VERACIDAD_VERSION,
} from './declaracionVeracidad.js';
import { formatearDatosParticularesParaFut } from './futCamposProcedimiento.js';
import {
  FUT_PLANTILLA_VERSION,
  generarFutPdfInstitucional,
  type AnexoDeclaradoFut,
} from './futPdf.service.js';
import { despacharNotificacionCorreoEvento } from './notificacionCorreoEvento.service.js';

export interface ResumenFutExpedienteDTO {
  futId: string;
  expedienteId: string;
  cut: string;
  numeroExpediente: string;
  documentoAdjuntoId: string;
  nombreArchivo: string;
  sha256Pdf: string;
  tamanoBytes: number;
  paginas: number;
  folioInicio: number | null;
  folioFin: number | null;
  veracidadVersion: string;
  veracidadAceptadaEn: string;
  plantillaVersion?: string;
  esDemo?: boolean;
  reutilizado?: boolean;
}

export interface ResultadoEnvioCorreoFutDTO {
  envioId: string | null;
  intentoNumero: number;
  destinatario: string;
  destinatarioEfectivo: string | null;
  estado: 'ENVIADO' | 'ACEPTADO_GMAIL' | 'ENVIANDO' | 'FALLIDO' | 'NO_CONFIGURADO';
  enviado: boolean;
  aceptadoPorProveedor?: boolean;
  confirmacionLecturaDisponible?: false;
  notaLectura?: string;
  omitidoPorDuplicado?: boolean;
  omitidoPorConcurrencia?: boolean;
  proveedor: 'GMAIL_API' | 'GMAIL_SMTP' | 'RESEND' | 'NINGUNO';
  messageId: string | null;
  estadoEntregaProveedor: string | null;
  errorDetalle: string | null;
  intentadoEn: string;
  puedeReintentar: boolean;
  mensaje: string;
}

export interface CrearFutAutomaticoParams {
  expedienteId: string;
  cut: string;
  numeroExpediente: string;
  anio: number;
  tipoTramiteId: string;
  canalRadicacion: 'MESA_VIRTUAL_PUBLICA' | 'MESA_VIRTUAL_AUTENTICADA' | 'MESA_PRESENCIAL';
  fechaPresentacionEfectiva: Date;
  fechaRadicacionLegal: Date;
  diferidoPorCorte: boolean;
  solicitanteTipoDoc: string;
  solicitanteNumeroDoc: string;
  solicitanteNombre: string;
  solicitanteNombres?: string | null;
  solicitanteApellidos?: string | null;
  solicitanteCorreo: string;
  solicitanteTelefono?: string | null;
  solicitanteDomicilio?: string | null;
  asunto: string;
  descripcionSolicitud?: string | null;
  programaId?: string | null;
  datosProcedimiento?: Record<string, string | number | boolean | null> | null;
  anexosPresentados: readonly AnexoDeclaradoFut[];
  veracidadVersion?: string | null;
  veracidadIpHash?: string | null;
  usuarioActorId: string | null;
  enlaceConsultaPublica?: string | null;
  estadoPagoTexto?: string | null;
  esDemo?: boolean;
}

export interface ResultadoCreacionFutInterno {
  resumen: ResumenFutExpedienteDTO;
  pdfBytes: Buffer;
  s3Subido: { bucket: string; s3Key: string } | null;
  procedimientoCodigo: string;
  procedimientoNombre: string;
}

/**
 * Genera, almacena, folia y persiste de forma 100% idempotente el FUT PDF institucional
 * dentro de la misma transacción PostgreSQL de la radicación.
 * - Si ya existe un FUT para `expedienteId`, lo retorna sin duplicarlo.
 * - Si falla algún paso posterior, el llamador debe compensar borrando `s3Subido` si existe.
 */
export async function generarYPersistirFutAutomatico(
  cliente: PoolClient,
  params: CrearFutAutomaticoParams,
  almacenOverride?: AlmacenAdjuntosS3Adapter,
): Promise<ResultadoCreacionFutInterno> {
  // 1. Idempotencia: nunca generar un segundo FUT para el mismo expediente
  const existente = await cliente.query<{
    fut_id: string;
    expediente_id: string;
    cut: string;
    numero_expediente: string;
    documento_adjunto_id: string;
    procedimiento_codigo: string;
    procedimiento_nombre: string;
    s3_bucket: string;
    s3_key: string;
    sha256_pdf: string;
    tamano_bytes: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    veracidad_version: string;
    veracidad_aceptada_en: Date;
  }>(
    `SELECT fut_id::text, expediente_id::text, cut, numero_expediente, documento_adjunto_id::text,
            procedimiento_codigo, procedimiento_nombre, s3_bucket, s3_key, sha256_pdf,
            tamano_bytes::text, paginas, folio_inicio, folio_fin, veracidad_version, veracidad_aceptada_en
       FROM sigd_tra.fut_expediente
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId],
  );

  const almacen = almacenOverride ?? crearAlmacenAdjuntosMinioPorDefecto();

  if (existente.rows.length === 1) {
    const f = existente.rows[0];
    const bytesExistentes = (await almacen.descargar(f.s3_key, f.s3_bucket)) ?? Buffer.alloc(0);
    return {
      resumen: {
        futId: f.fut_id,
        expedienteId: f.expediente_id,
        cut: f.cut,
        numeroExpediente: f.numero_expediente,
        documentoAdjuntoId: f.documento_adjunto_id,
        nombreArchivo: `FUT_${f.cut}.pdf`,
        sha256Pdf: f.sha256_pdf,
        tamanoBytes: Number(f.tamano_bytes),
        paginas: Number(f.paginas),
        folioInicio: f.folio_inicio !== null ? Number(f.folio_inicio) : null,
        folioFin: f.folio_fin !== null ? Number(f.folio_fin) : null,
        veracidadVersion: f.veracidad_version,
        veracidadAceptadaEn: f.veracidad_aceptada_en.toISOString(),
        reutilizado: true,
      },
      pdfBytes: bytesExistentes,
      s3Subido: null,
      procedimientoCodigo: f.procedimiento_codigo,
      procedimientoNombre: f.procedimiento_nombre,
    };
  }

  // 2. Consultar datos reales del procedimiento TUPA y programa de estudios (si aplica)
  const [tupaRes, tipoFutRes, progRes] = await Promise.all([
    cliente.query<{
      codigo: string;
      denominacion: string;
      unidad_organica: string | null;
      plazo_dias: number | null;
      silencio_administrativo: string | null;
      tupa_fuente: Record<string, unknown> | null;
    }>(
      `SELECT codigo, denominacion, unidad_organica, plazo_dias, silencio_administrativo, tupa_fuente
         FROM sigd_doc.tipo_tramite_tupa
        WHERE tipo_tramite_id = $1::uuid
        LIMIT 1`,
      [params.tipoTramiteId],
    ),
    cliente.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id::text
         FROM sigd_doc.tipo_documento
        WHERE codigo = 'FUT' AND vigente = TRUE
        LIMIT 1`,
    ),
    params.programaId
      ? cliente.query<{ nombre: string }>(
          `SELECT nombre FROM sigd_org.programa_estudio WHERE programa_id = $1::uuid LIMIT 1`,
          [params.programaId],
        )
      : Promise.resolve({ rows: [] as Array<{ nombre: string }> }),
  ]);

  const tupa = tupaRes.rows[0];
  if (!tupa) {
    throw new AppError({
      status: 422,
      code: 'TUPA_NO_ENCONTRADO_FUT',
      message: 'No se encontró el procedimiento TUPA para generar el FUT automático.',
    });
  }
  const tipoFutId = tipoFutRes.rows[0]?.tipo_documental_id;
  if (!tipoFutId) {
    throw new AppError({
      status: 500,
      code: 'TIPO_DOCUMENTAL_FUT_NO_CONFIGURADO',
      message: 'No existe el tipo documental FUT vigente en el catálogo sigd_doc.tipo_documento.',
    });
  }

  const cfgDoc = CATALOGO_DOCUMENTAL_POR_CODIGO_INTERNO.get(tupa.codigo.toUpperCase());
  const clasifTupa = obtenerClasificacionProcedimiento(tupa.codigo);
  const tupaFuente = tupa.tupa_fuente && typeof tupa.tupa_fuente === 'object' ? tupa.tupa_fuente : {};
  const rubro =
    (typeof tupaFuente.rubro === 'string' && tupaFuente.rubro.trim()) ||
    cfgDoc?.rubro ||
    null;
  const costoFuente =
    (typeof tupaFuente.costoFuente === 'string' && tupaFuente.costoFuente.trim()) ||
    cfgDoc?.costoFuente ||
    null;
  const numeroVisible =
    (typeof tupaFuente.numeroVisible === 'string' && tupaFuente.numeroVisible.trim()) ||
    cfgDoc?.numeroVisible ||
    null;
  const programaNombre = progRes.rows[0]?.nombre ?? null;

  const datosParticulares = formatearDatosParticularesParaFut(
    tupa.codigo,
    params.datosProcedimiento ?? undefined,
    programaNombre,
  );

  const requisitosTupaAplicables = cfgDoc
    ? [...cfgDoc.requisitos, ...cfgDoc.anexos]
        .filter((r) => r.codigo !== 'FUT' && r.codigo !== 'COMPROBANTE_PAGO')
        .map((r) => ({ nombre: r.nombre, obligatorio: r.obligatorio }))
    : [];

  const veracidadVersion = params.veracidadVersion?.trim() || DECLARACION_VERACIDAD_VERSION;
  const veracidadAceptadaEn = params.fechaPresentacionEfectiva;

  const personaRes = await cliente.query<{ tipo: string }>(
    `SELECT p.tipo
       FROM sigd_doc.expediente e
       JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId],
  ).catch(() => ({ rows: [] as Array<{ tipo: string }> }));
  const tipoPersonaReal =
    personaRes.rows[0]?.tipo === 'JURIDICA'
      ? ('JURIDICA' as const)
      : personaRes.rows[0]?.tipo === 'NATURAL'
      ? ('NATURAL' as const)
      : null;

  // 3. Generar PDF A4 institucional real con insignia oficial
  const futPdf = await generarFutPdfInstitucional({
    cut: params.cut,
    numeroExpediente: params.numeroExpediente,
    fechaPresentacionEfectiva: params.fechaPresentacionEfectiva,
    fechaRadicacionLegal: params.fechaRadicacionLegal,
    diferidoPorCorte: params.diferidoPorCorte,
    canalRadicacion: params.canalRadicacion,
    procedimientoCodigo: tupa.codigo,
    procedimientoNumero: numeroVisible,
    procedimientoNombre: tupa.denominacion,
    procedimientoRubro: rubro,
    unidadResponsable: clasifTupa?.areaResponsableVisible ?? cfgDoc?.unidadResponsable ?? tupa.unidad_organica,
    plazoDias: tupa.plazo_dias ?? cfgDoc?.plazoDias ?? null,
    silencioAdministrativo: tupa.silencio_administrativo ?? cfgDoc?.silencioAdministrativo ?? null,
    costoFuente,
    solicitanteTipoDoc: params.solicitanteTipoDoc,
    solicitanteNumeroDoc: params.solicitanteNumeroDoc,
    solicitanteTipoPersona: tipoPersonaReal,
    solicitanteNombre: params.solicitanteNombre,
    solicitanteNombres: params.solicitanteNombres ?? null,
    solicitanteApellidos: params.solicitanteApellidos ?? null,
    solicitanteCorreo: params.solicitanteCorreo,
    solicitanteTelefono: params.solicitanteTelefono ?? null,
    solicitanteDomicilio: params.solicitanteDomicilio ?? null,
    asunto: params.asunto,
    descripcionSolicitud: params.descripcionSolicitud ?? null,
    datosParticulares,
    requisitosTupaAplicables,
    anexosPresentados: params.anexosPresentados,
    veracidadAceptadaEn,
    veracidadVersion,
    veracidadTexto: DECLARACION_VERACIDAD_TEXTO_COMPLETO,
    veracidadTextoSha256: DECLARACION_VERACIDAD_TEXTO_SHA256,
    veracidadEsOficial: DECLARACION_VERACIDAD_ES_OFICIAL,
    enlaceConsultaPublica: params.enlaceConsultaPublica ?? null,
    estadoPagoTexto: params.estadoPagoTexto ?? null,
    folioInicial: 1,
    esDemo: params.esDemo === true || process.env.SIGD_DEMO_MARCA_PDF === 'true',
  });

  // 4. Almacenar binario PDF en Storage (MinIO bucket aislado o local_demo en Render)
  const nombreArchivo = `FUT_${params.cut}.pdf`;
  const s3Key = `expedientes/${params.anio}/fut_${params.cut}_${futPdf.sha256.slice(0, 12)}.pdf`;
  const subido = await almacen.subir(s3Key, futPdf.bytes, 'application/pdf');

  // 5. Registrar en sigd_doc.documento_adjunto + foliación continua en sigd_tra.expediente_documento_folio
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
      tipoFutId,
      nombreArchivo,
      subido.bucket,
      subido.s3Key,
      futPdf.sha256,
      futPdf.tamanoBytes,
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
  const folioFin = folioInicio + futPdf.paginas - 1;

  await cliente.query(
    `INSERT INTO sigd_tra.expediente_documento_folio (
       expediente_id, id_documento, folio_inicio, folio_fin, asignado_por
     ) VALUES ($1::uuid, $2::uuid, $3::integer, $4::integer, $5::uuid)`,
    [params.expedienteId, documentoAdjuntoId, folioInicio, folioFin, params.usuarioActorId],
  );

  // 6. Persistir ficha completa del FUT + evidencia de declaración de veracidad
  const esDemoFinal = params.esDemo === true || process.env.SIGD_DEMO_MARCA_PDF === 'true';
  const futRes = await cliente.query<{ fut_id: string }>(
    `INSERT INTO sigd_tra.fut_expediente (
       expediente_id, cut, numero_expediente, documento_adjunto_id,
       tipo_tramite_id, procedimiento_codigo, procedimiento_nombre, canal_radicacion,
       solicitante_tipo_doc, solicitante_numero_doc, solicitante_nombre, solicitante_correo,
       solicitante_telefono, solicitante_domicilio,
       asunto, descripcion_solicitud, datos_procedimiento, anexos_declarados,
       veracidad_aceptada, veracidad_version, veracidad_texto_sha256, veracidad_aceptada_en, veracidad_ip_hash,
       s3_bucket, s3_key, sha256_pdf, tamano_bytes, paginas, folio_inicio, folio_fin,
       plantilla_version, es_demo
     ) VALUES (
       $1::uuid, $2, $3, $4::uuid,
       $5::uuid, $6, $7, $8,
       $9, $10, $11, $12,
       $13, $14,
       $15, $16, $17::jsonb, $18::jsonb,
       TRUE, $19, $20, $21, $22,
       $23, $24, $25, $26, $27, $28, $29,
       $30, $31
     ) RETURNING fut_id::text`,
    [
      params.expedienteId,
      params.cut,
      params.numeroExpediente,
      documentoAdjuntoId,
      params.tipoTramiteId,
      tupa.codigo,
      tupa.denominacion,
      params.canalRadicacion,
      params.solicitanteTipoDoc,
      params.solicitanteNumeroDoc,
      params.solicitanteNombre,
      params.solicitanteCorreo,
      params.solicitanteTelefono ?? null,
      params.solicitanteDomicilio ?? null,
      params.asunto,
      params.descripcionSolicitud ?? null,
      JSON.stringify(
        Object.fromEntries(datosParticulares.map((d) => [d.etiqueta, d.valor])),
      ),
      JSON.stringify(params.anexosPresentados),
      veracidadVersion,
      DECLARACION_VERACIDAD_TEXTO_SHA256,
      veracidadAceptadaEn,
      params.veracidadIpHash ?? null,
      subido.bucket,
      subido.s3Key,
      futPdf.sha256,
      futPdf.tamanoBytes,
      futPdf.paginas,
      folioInicio,
      folioFin,
      FUT_PLANTILLA_VERSION,
      esDemoFinal,
    ],
  );
  const futId = futRes.rows[0].fut_id;

  // 7. Auditoría WORM en bitacora_auditoria
  await registrarMutacion(cliente, {
    esquema: 'sigd_tra',
    tabla: 'fut_expediente',
    operacion: 'INSERT',
    datos_despues: {
      fut_id: futId,
      expediente_id: params.expedienteId,
      cut: params.cut,
      documento_adjunto_id: documentoAdjuntoId,
      sha256_pdf: futPdf.sha256,
      paginas: futPdf.paginas,
      folio_inicio: folioInicio,
      folio_fin: folioFin,
      veracidad_version: veracidadVersion,
      veracidad_texto_sha256: DECLARACION_VERACIDAD_TEXTO_SHA256,
      veracidad_aceptada_en: veracidadAceptadaEn.toISOString(),
    },
  });

  return {
    resumen: {
      futId,
      expedienteId: params.expedienteId,
      cut: params.cut,
      numeroExpediente: params.numeroExpediente,
      documentoAdjuntoId,
      nombreArchivo,
      sha256Pdf: futPdf.sha256,
      tamanoBytes: futPdf.tamanoBytes,
      paginas: futPdf.paginas,
      folioInicio,
      folioFin,
      veracidadVersion,
      veracidadAceptadaEn: veracidadAceptadaEn.toISOString(),
      reutilizado: false,
    },
    pdfBytes: futPdf.bytes,
    s3Subido: subido,
    procedimientoCodigo: tupa.codigo,
    procedimientoNombre: tupa.denominacion,
  };
}

function construirHtmlCorreoFut(p: {
  solicitanteNombre: string;
  procedimientoCodigo: string;
  procedimientoNombre: string;
  cut: string;
  numeroExpediente: string;
  fechaPresentacion: string;
  enlaceConsulta: string;
  esExternoSinCuenta: boolean;
}): { subject: string; html: string; text: string } {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const subject = `Confirmación de Radicación y FUT PDF — ${p.cut} | IESTP "Suiza"`;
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
            <p style="margin: 6px 0 0; font-size: 13px; color: #cbd5e1;">Confirmación de Recepción de Trámite y Formulario Único de Trámite (FUT)</p>
          </div>
          <div style="padding: 20px;">
            <p style="margin-top: 0;">Estimado(a) <strong>${esc(p.solicitanteNombre)}</strong>,</p>
            <p>Le confirmamos que su solicitud ha sido registrada satisfactoriamente en el Sistema Integral de Gestión Documentaria (SIGD). Adjuntamos a este correo su <strong>Formulario Único de Trámite (FUT) en formato PDF</strong>.</p>
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; table-layout: fixed;">
              <tr><td style="width: 38%; padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Código CUT</td><td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: bold; color: #1e3a8a; word-break: break-word;">${esc(p.cut)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">N.° de Expediente</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.numeroExpediente)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Procedimiento TUPA</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.procedimientoCodigo)} — ${esc(p.procedimientoNombre)}</td></tr>
              <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Fecha de Presentación</td><td style="padding: 8px; border: 1px solid #e2e8f0; word-break: break-word;">${esc(p.fechaPresentacion)}</td></tr>
            </table>
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; padding: 16px; margin: 18px 0; text-align: center;">
              <p style="margin: 0 0 8px; font-weight: bold; color: #0f172a; font-size: 14px;">Consulta del estado de su trámite:</p>
              <p style="margin: 0 0 14px; font-size: 13px; color: #334155;">${
                p.esExternoSinCuenta
                  ? 'No necesita crear una cuenta. Puede consultar el estado de su trámite ingresando su código CUT o mediante el siguiente botón:'
                  : 'Puede dar seguimiento a su expediente desde su panel institucional o mediante el siguiente botón:'
              }</p>
              <a href="${esc(p.enlaceConsulta)}" style="display: inline-block; background-color: #004d9e; color: #ffffff; padding: 11px 22px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">Consultar Estado del Trámite</a>
            </div>
            <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">Este mensaje fue generado automáticamente por el SIGD del IESTP Público "Suiza".</p>
          </div>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = [
    `IESTP Público "Suiza" - Confirmación de Radicación y FUT`,
    `Solicitante: ${p.solicitanteNombre}`,
    `CUT: ${p.cut}`,
    `N.° de Expediente: ${p.numeroExpediente}`,
    `Procedimiento TUPA: ${p.procedimientoCodigo} - ${p.procedimientoNombre}`,
    `Fecha de Presentación: ${p.fechaPresentacion}`,
    `Consulta de estado: ${p.enlaceConsulta}`,
    `Se adjunta el Formulario Único de Trámite (FUT_${p.cut}.pdf).`,
  ].join('\n');

  return { subject, html, text };
}

/**
 * Envía (o reintenta enviar) el correo electrónico con el FUT PDF adjunto al solicitante.
 * REGLAS ESTRICTAS:
 * - Nunca simula envíos reales: si no existe un proveedor real autorizado (Gmail API / SMTP / Resend),
 *   registra estado='NO_CONFIGURADO' y enviado=false.
 * - Si el proveedor real falla, registra estado='FALLIDO' y error_detalle sin afectar la radicación ni el FUT.
 * - Cada intento se registra en sigd_tra.fut_envio_correo con destinatario, timestamp, resultado y message_id.
 */
export async function enviarCorreoFutExpediente(
  pool: Pool,
  params: {
    expedienteId: string;
    pdfBytesPrecargados?: Buffer;
    enlaceConsulta?: string | null;
    solicitadoPorUsuarioId?: string | null;
    emailServiceOverride?: EmailService;
    almacenOverride?: AlmacenAdjuntosS3Adapter;
  },
): Promise<ResultadoEnvioCorreoFutDTO> {
  const futRes = await pool.query<{
    fut_id: string;
    expediente_id: string;
    documento_adjunto_id?: string | null;
    sha256_pdf?: string | null;
    cut: string;
    numero_expediente: string;
    procedimiento_codigo: string;
    procedimiento_nombre: string;
    canal_radicacion: string;
    solicitante_nombre: string;
    solicitante_correo: string;
    s3_bucket: string;
    s3_key: string;
    creado_en: Date;
  }>(
    `SELECT fut_id::text, expediente_id::text, documento_adjunto_id::text, sha256_pdf, cut, numero_expediente,
            procedimiento_codigo, procedimiento_nombre, canal_radicacion,
            solicitante_nombre, solicitante_correo, s3_bucket, s3_key, creado_en
       FROM sigd_tra.fut_expediente
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [params.expedienteId],
  );

  if (futRes.rows.length !== 1) {
    throw new NotFoundError({ detail: 'No existe un FUT registrado para este expediente.' });
  }
  const fut = futRes.rows[0];

  // Obtener siguiente número de intento en sigd_tra.fut_envio_correo
  const intRes = await pool.query<{ next_intento: number }>(
    `SELECT COALESCE(MAX(intento_numero), 0) + 1 AS next_intento
       FROM sigd_tra.fut_envio_correo
      WHERE fut_id = $1::uuid`,
    [fut.fut_id],
  );
  const intentoNumero = Number(intRes.rows[0]?.next_intento ?? 1);
  const idempotencyKey = `FUT-EMAIL-${fut.fut_id}-INT-${intentoNumero}-${crypto.randomBytes(4).toString('hex')}`;

  // Recuperar bytes del PDF almacenado si no vienen precargados
  let pdfBytes = params.pdfBytesPrecargados;
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    const almacen = params.almacenOverride ?? crearAlmacenAdjuntosMinioPorDefecto();
    const descargado = await almacen.descargar(fut.s3_key, fut.s3_bucket);
    if (!descargado || descargado.byteLength === 0) {
      const ahora = new Date();
      const insErr = await pool.query<{ envio_id: string }>(
        `INSERT INTO sigd_tra.fut_envio_correo (
           fut_id, expediente_id, intento_numero, destinatario, estado, proveedor, error_detalle, idempotency_key, solicitado_por_usuario_id
         ) VALUES ($1::uuid, $2::uuid, $3, $4, 'FALLIDO', 'NINGUNO', $5, $6, $7::uuid)
         RETURNING envio_id::text`,
        [
          fut.fut_id,
          fut.expediente_id,
          intentoNumero,
          fut.solicitante_correo,
          'No se pudo recuperar el PDF del FUT desde el almacenamiento documental.',
          idempotencyKey,
          params.solicitadoPorUsuarioId ?? null,
        ],
      );
      return {
        envioId: insErr.rows[0].envio_id,
        intentoNumero,
        destinatario: fut.solicitante_correo,
        destinatarioEfectivo: null,
        estado: 'FALLIDO',
        enviado: false,
        proveedor: 'NINGUNO',
        messageId: null,
        estadoEntregaProveedor: null,
        errorDetalle: 'No se pudo recuperar el PDF del FUT desde el almacenamiento documental.',
        intentadoEn: ahora.toISOString(),
        puedeReintentar: true,
        mensaje: 'No se pudo enviar el correo. Puede descargar el FUT directamente y reintentar el envío.',
      };
    }
    pdfBytes = descargado;
  }

  const emailService = params.emailServiceOverride ?? new EmailService();
  const frontendUrl = (
    process.env.PUBLIC_APP_URL ||
    process.env.FRONTEND_URL ||
    process.env.SIGD_PUBLIC_BASE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    'https://sigd-renato.onrender.com'
  ).replace(/\/+$/, '');
  const enlaceConsulta =
    params.enlaceConsulta?.trim() || `${frontendUrl}/tramites/consulta-publica/${encodeURIComponent(fut.cut)}`;

  const fechaPresentacion = formatearFechaHoraPeru(fut.creado_en);

  const correo = construirHtmlCorreoFut({
    solicitanteNombre: fut.solicitante_nombre,
    procedimientoCodigo: fut.procedimiento_codigo,
    procedimientoNombre: fut.procedimiento_nombre,
    cut: fut.cut,
    numeroExpediente: fut.numero_expediente,
    fechaPresentacion,
    enlaceConsulta,
    esExternoSinCuenta: fut.canal_radicacion === 'MESA_VIRTUAL_PUBLICA',
  });

  // Vía unificada M62 (si existe sigd_tra.notificacion_correo_evento en PostgreSQL real):
  // aplica advisory lock, protección contra concurrencia/duplicados y máquina de estados completa.
  let usaTablaEventosM62 = false;
  if (typeof (pool as { connect?: unknown }).connect === 'function') {
    const chk = await pool
      .query<{ tabla: string | null }>(`SELECT to_regclass('sigd_tra.notificacion_correo_evento')::text AS tabla`)
      .catch(() => ({ rows: [] as Array<{ tabla: string | null }> }));
    usaTablaEventosM62 = Boolean(chk.rows[0]?.tabla);
  }

  if (usaTablaEventosM62) {
    const ev = await despacharNotificacionCorreoEvento(pool, {
      expedienteId: fut.expediente_id,
      tipoEvento: 'RADICACION_FUT',
      destinatario: fut.solicitante_correo,
      subject: correo.subject,
      html: correo.html,
      text: correo.text,
      attachment: {
        filename: `FUT_${fut.cut}.pdf`,
        content: pdfBytes,
        contentType: 'application/pdf',
      },
      documentoAdjuntoId: fut.documento_adjunto_id ?? null,
      documentoSha256: fut.sha256_pdf ?? null,
      solicitadoPorUsuarioId: params.solicitadoPorUsuarioId ?? null,
      esReintentoAutorizado: intentoNumero > 1,
      emailServiceOverride: params.emailServiceOverride,
    });

    const intentoEfectivo =
      ev.omitidoPorDuplicado || ev.omitidoPorConcurrencia
        ? ev.intentoNumero
        : Math.max(intentoNumero, ev.intentoNumero);

    if (!ev.omitidoPorDuplicado && !ev.omitidoPorConcurrencia) {
      const estadoLegacy = ev.estado === 'ACEPTADO_GMAIL' ? 'ENVIADO' : ev.estado === 'FALLIDO' ? 'FALLIDO' : 'NO_CONFIGURADO';
      await pool
        .query(
          `INSERT INTO sigd_tra.fut_envio_correo (
             fut_id, expediente_id, intento_numero, destinatario, destinatario_efectivo,
             estado, proveedor, message_id, estado_entrega_proveedor, error_detalle,
             idempotency_key, solicitado_por_usuario_id
           ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid)
           ON CONFLICT (fut_id, intento_numero) DO NOTHING`,
          [
            fut.fut_id,
            fut.expediente_id,
            intentoEfectivo,
            ev.destinatario,
            ev.destinatarioEfectivo,
            estadoLegacy,
            ev.proveedor,
            ev.messageId,
            ev.estadoEntregaProveedor,
            ev.errorDetalle,
            `${ev.claveEventoUnica}:INT-${intentoEfectivo}`,
            params.solicitadoPorUsuarioId ?? null,
          ],
        )
        .catch(() => undefined);
    }

    return {
      envioId: ev.notificacionId,
      intentoNumero: intentoEfectivo,
      destinatario: ev.destinatario,
      destinatarioEfectivo: ev.destinatarioEfectivo,
      estado: ev.estado === 'ACEPTADO_GMAIL' ? 'ACEPTADO_GMAIL' : ev.estado === 'ENVIANDO' ? 'ENVIANDO' : ev.estado === 'FALLIDO' ? 'FALLIDO' : 'NO_CONFIGURADO',
      enviado: ev.enviado,
      aceptadoPorProveedor: ev.aceptadoPorProveedor,
      confirmacionLecturaDisponible: false,
      notaLectura: ev.notaLectura,
      omitidoPorDuplicado: ev.omitidoPorDuplicado,
      omitidoPorConcurrencia: ev.omitidoPorConcurrencia,
      proveedor: ev.proveedor,
      messageId: ev.messageId,
      estadoEntregaProveedor: ev.estadoEntregaProveedor,
      errorDetalle: ev.errorDetalle,
      intentadoEn: ev.intentadoEn,
      puedeReintentar: ev.puedeReintentar,
      mensaje: ev.mensaje,
    };
  }

  // Comprobar si existe proveedor real (nunca simular como enviado)
  const proveedorRealDisponible =
    emailService.estaConfiguradoGmailApi() ||
    emailService.estaConfiguradoSmtp() ||
    (process.env.RESEND_ENABLED === 'true' && Boolean(process.env.RESEND_API_KEY));

  if (!proveedorRealDisponible && !params.emailServiceOverride) {
    const detalle =
      'No hay un proveedor de correo autorizado configurado en este entorno (SMTP/Gmail API). El correo NO fue enviado ni simulado; su radicación y el FUT PDF están guardados y listos para descarga.';
    const ins = await pool.query<{ envio_id: string; intentado_en: Date }>(
      `INSERT INTO sigd_tra.fut_envio_correo (
         fut_id, expediente_id, intento_numero, destinatario, estado, proveedor, error_detalle, idempotency_key, solicitado_por_usuario_id
       ) VALUES ($1::uuid, $2::uuid, $3, $4, 'NO_CONFIGURADO', 'NINGUNO', $5, $6, $7::uuid)
       RETURNING envio_id::text, intentado_en`,
      [
        fut.fut_id,
        fut.expediente_id,
        intentoNumero,
        fut.solicitante_correo,
        detalle,
        idempotencyKey,
        params.solicitadoPorUsuarioId ?? null,
      ],
    );
    return {
      envioId: ins.rows[0].envio_id,
      intentoNumero,
      destinatario: fut.solicitante_correo,
      destinatarioEfectivo: null,
      estado: 'NO_CONFIGURADO',
      enviado: false,
      proveedor: 'NINGUNO',
      messageId: null,
      estadoEntregaProveedor: null,
      errorDetalle: detalle,
      intentadoEn: ins.rows[0].intentado_en.toISOString(),
      puedeReintentar: true,
      mensaje: detalle,
    };
  }

  try {
    const res = await emailService.enviar(
      {
        to: fut.solicitante_correo,
        subject: correo.subject,
        html: correo.html,
        text: correo.text,
        attachments: [
          {
            filename: `FUT_${fut.cut}.pdf`,
            content: pdfBytes,
            contentType: 'application/pdf',
          },
        ],
      },
      idempotencyKey,
    );

    // Salvaguarda adicional anti-simulación: si EmailService cayó en modo SIMULADO, NO informar como enviado
    if (res.modoEnvio === 'SIMULADO') {
      const detalle =
        'El servicio de correo no tiene transporte real activo (cayó en modo no operativo). El correo NO fue enviado; descargue el FUT PDF directamente o reintente cuando el proveedor esté habilitado.';
      const ins = await pool.query<{ envio_id: string; intentado_en: Date }>(
        `INSERT INTO sigd_tra.fut_envio_correo (
           fut_id, expediente_id, intento_numero, destinatario, estado, proveedor, error_detalle, idempotency_key, solicitado_por_usuario_id
         ) VALUES ($1::uuid, $2::uuid, $3, $4, 'NO_CONFIGURADO', 'NINGUNO', $5, $6, $7::uuid)
         RETURNING envio_id::text, intentado_en`,
        [
          fut.fut_id,
          fut.expediente_id,
          intentoNumero,
          fut.solicitante_correo,
          detalle,
          idempotencyKey,
          params.solicitadoPorUsuarioId ?? null,
        ],
      );
      return {
        envioId: ins.rows[0].envio_id,
        intentoNumero,
        destinatario: fut.solicitante_correo,
        destinatarioEfectivo: null,
        estado: 'NO_CONFIGURADO',
        enviado: false,
        proveedor: 'NINGUNO',
        messageId: null,
        estadoEntregaProveedor: null,
        errorDetalle: detalle,
        intentadoEn: ins.rows[0].intentado_en.toISOString(),
        puedeReintentar: true,
        mensaje: detalle,
      };
    }

    const ins = await pool.query<{ envio_id: string; intentado_en: Date }>(
      `INSERT INTO sigd_tra.fut_envio_correo (
         fut_id, expediente_id, intento_numero, destinatario, destinatario_efectivo,
         estado, proveedor, message_id, estado_entrega_proveedor, idempotency_key, solicitado_por_usuario_id
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, 'ENVIADO', $6, $7, $8, $9, $10::uuid)
       RETURNING envio_id::text, intentado_en`,
      [
        fut.fut_id,
        fut.expediente_id,
        intentoNumero,
        fut.solicitante_correo,
        res.destinatarioFinal,
        res.modoEnvio,
        res.messageId,
        res.response,
        idempotencyKey,
        params.solicitadoPorUsuarioId ?? null,
      ],
    );

    return {
      envioId: ins.rows[0].envio_id,
      intentoNumero,
      destinatario: fut.solicitante_correo,
      destinatarioEfectivo: res.destinatarioFinal,
      estado: 'ENVIADO',
      enviado: true,
      proveedor: res.modoEnvio,
      messageId: res.messageId,
      estadoEntregaProveedor: res.response,
      errorDetalle: null,
      intentadoEn: ins.rows[0].intentado_en.toISOString(),
      puedeReintentar: true,
      mensaje: `Correo con FUT PDF adjunto enviado correctamente a ${res.destinatarioFinal}.`,
    };
  } catch (err: unknown) {
    const detalle = err instanceof Error ? err.message : 'Error desconocido al enviar el correo electrónico.';
    const ins = await pool.query<{ envio_id: string; intentado_en: Date }>(
      `INSERT INTO sigd_tra.fut_envio_correo (
         fut_id, expediente_id, intento_numero, destinatario, estado, proveedor, error_detalle, idempotency_key, solicitado_por_usuario_id
       ) VALUES ($1::uuid, $2::uuid, $3, $4, 'FALLIDO', 'NINGUNO', $5, $6, $7::uuid)
       RETURNING envio_id::text, intentado_en`,
      [
        fut.fut_id,
        fut.expediente_id,
        intentoNumero,
        fut.solicitante_correo,
        detalle,
        idempotencyKey,
        params.solicitadoPorUsuarioId ?? null,
      ],
    );
    return {
      envioId: ins.rows[0].envio_id,
      intentoNumero,
      destinatario: fut.solicitante_correo,
      destinatarioEfectivo: null,
      estado: 'FALLIDO',
      enviado: false,
      proveedor: 'NINGUNO',
      messageId: null,
      estadoEntregaProveedor: null,
      errorDetalle: detalle,
      intentadoEn: ins.rows[0].intentado_en.toISOString(),
      puedeReintentar: true,
      mensaje: 'No se pudo enviar el correo electrónico. Su trámite fue radicado y puede descargar el FUT PDF o reintentar el envío.',
    };
  }
}

/**
 * Obtiene el registro persistido del FUT (sin regenerar) junto con el historial real de envíos de correo.
 */
export async function obtenerFutYEnviosPorExpedienteOCut(
  pool: Pool,
  idOrCut: string,
): Promise<{
  fut: ResumenFutExpedienteDTO & {
    procedimientoCodigo: string;
    procedimientoNombre: string;
    solicitanteNombre: string;
    solicitanteCorreo: string;
    s3Bucket: string;
    s3Key: string;
    creadoEn: string;
  };
  enviosCorreo: ResultadoEnvioCorreoFutDTO[];
} | null> {
  const limpio = idOrCut.trim();
  const res = await pool.query<{
    fut_id: string;
    expediente_id: string;
    cut: string;
    numero_expediente: string;
    documento_adjunto_id: string;
    procedimiento_codigo: string;
    procedimiento_nombre: string;
    solicitante_nombre: string;
    solicitante_correo: string;
    s3_bucket: string;
    s3_key: string;
    sha256_pdf: string;
    tamano_bytes: string;
    paginas: number;
    folio_inicio: number | null;
    folio_fin: number | null;
    veracidad_version: string;
    veracidad_aceptada_en: Date;
    creado_en: Date;
  }>(
    `SELECT fut_id::text, expediente_id::text, cut, numero_expediente, documento_adjunto_id::text,
            procedimiento_codigo, procedimiento_nombre, solicitante_nombre, solicitante_correo,
            s3_bucket, s3_key, sha256_pdf, tamano_bytes::text, paginas, folio_inicio, folio_fin,
            veracidad_version, veracidad_aceptada_en, creado_en
       FROM sigd_tra.fut_expediente
      WHERE expediente_id::text = $1 OR UPPER(cut) = UPPER($1)
      LIMIT 1`,
    [limpio],
  );

  if (res.rows.length !== 1) return null;
  const f = res.rows[0];

  const enviosRes = await pool.query<{
    envio_id: string;
    intento_numero: number;
    destinatario: string;
    destinatario_efectivo: string | null;
    estado: 'ENVIADO' | 'FALLIDO' | 'NO_CONFIGURADO';
    proveedor: 'GMAIL_API' | 'GMAIL_SMTP' | 'RESEND' | 'NINGUNO' | null;
    message_id: string | null;
    estado_entrega_proveedor: string | null;
    error_detalle: string | null;
    intentado_en: Date;
  }>(
    `SELECT envio_id::text, intento_numero, destinatario, destinatario_efectivo,
            estado, proveedor, message_id, estado_entrega_proveedor, error_detalle, intentado_en
       FROM sigd_tra.fut_envio_correo
      WHERE fut_id = $1::uuid
      ORDER BY intento_numero DESC`,
    [f.fut_id],
  );

  return {
    fut: {
      futId: f.fut_id,
      expedienteId: f.expediente_id,
      cut: f.cut,
      numeroExpediente: f.numero_expediente,
      documentoAdjuntoId: f.documento_adjunto_id,
      nombreArchivo: `FUT_${f.cut}.pdf`,
      procedimientoCodigo: f.procedimiento_codigo,
      procedimientoNombre: f.procedimiento_nombre,
      solicitanteNombre: f.solicitante_nombre,
      solicitanteCorreo: f.solicitante_correo,
      s3Bucket: f.s3_bucket,
      s3Key: f.s3_key,
      sha256Pdf: f.sha256_pdf,
      tamanoBytes: Number(f.tamano_bytes),
      paginas: Number(f.paginas),
      folioInicio: f.folio_inicio !== null ? Number(f.folio_inicio) : null,
      folioFin: f.folio_fin !== null ? Number(f.folio_fin) : null,
      veracidadVersion: f.veracidad_version,
      veracidadAceptadaEn: f.veracidad_aceptada_en.toISOString(),
      creadoEn: f.creado_en.toISOString(),
    },
    enviosCorreo: enviosRes.rows.map((e) => ({
      envioId: e.envio_id,
      intentoNumero: Number(e.intento_numero),
      destinatario: e.destinatario,
      destinatarioEfectivo: e.destinatario_efectivo,
      estado: e.estado,
      enviado: e.estado === 'ENVIADO',
      proveedor: e.proveedor ?? 'NINGUNO',
      messageId: e.message_id,
      estadoEntregaProveedor: e.estado_entrega_proveedor,
      errorDetalle: e.error_detalle,
      intentadoEn: e.intentado_en.toISOString(),
      puedeReintentar: true,
      mensaje:
        e.estado === 'ENVIADO'
          ? `Correo enviado correctamente a ${e.destinatario_efectivo ?? e.destinatario}.`
          : e.error_detalle || 'No se pudo enviar el correo electrónico.',
    })),
  };
}

/**
 * Descarga los bytes del FUT PDF ya persistido en almacenamiento (jamás regenera un nuevo FUT al consultar).
 */
export async function descargarBytesFutPersistido(
  pool: Pool,
  idOrCut: string,
  almacenOverride?: AlmacenAdjuntosS3Adapter,
): Promise<{
  bytes: Buffer;
  nombreArchivo: string;
  sha256Pdf: string;
  cut: string;
  expedienteId: string;
}> {
  const reg = await obtenerFutYEnviosPorExpedienteOCut(pool, idOrCut);
  if (!reg) {
    throw new NotFoundError({ detail: 'No se encontró el FUT automático generado para este expediente.' });
  }
  const almacen = almacenOverride ?? crearAlmacenAdjuntosMinioPorDefecto();
  const bytes = await almacen.descargar(reg.fut.s3Key, reg.fut.s3Bucket);
  if (!bytes || bytes.byteLength === 0) {
    throw new AppError({
      status: 503,
      code: 'FUT_STORAGE_UNAVAILABLE',
      message: 'El archivo PDF del FUT no está disponible temporalmente en el almacenamiento documental.',
    });
  }
  return {
    bytes,
    nombreArchivo: reg.fut.nombreArchivo,
    sha256Pdf: reg.fut.sha256Pdf,
    cut: reg.fut.cut,
    expedienteId: reg.fut.expedienteId,
  };
}
