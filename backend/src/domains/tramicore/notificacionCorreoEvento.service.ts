import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { EmailService, type EmailAttachment } from '../identicore/email.service.js';

export type TipoEventoNotificacionCorreo = 'RADICACION_FUT' | 'RECEPCION_CARGO';

export type EstadoNotificacionCorreoEvento =
  | 'PENDIENTE'
  | 'ENVIANDO'
  | 'ACEPTADO_GMAIL'
  | 'FALLIDO'
  | 'REINTENTO_AUTORIZADO'
  | 'NO_CONFIGURADO';

export interface ResultadoNotificacionCorreoEventoDTO {
  notificacionId: string | null;
  tipoEvento: TipoEventoNotificacionCorreo;
  claveEventoUnica: string;
  intentoNumero: number;
  destinatario: string;
  destinatarioEfectivo: string | null;
  estado: EstadoNotificacionCorreoEvento;
  enviado: boolean;
  aceptadoPorProveedor: boolean;
  confirmacionLecturaDisponible: false;
  notaLectura: string;
  omitidoPorDuplicado?: boolean;
  omitidoPorConcurrencia?: boolean;
  proveedor: 'GMAIL_API' | 'GMAIL_SMTP' | 'RESEND' | 'NINGUNO';
  messageId: string | null;
  estadoEntregaProveedor: string | null;
  errorDetalle: string | null;
  documentoAdjuntoId: string | null;
  documentoSha256: string | null;
  intentadoEn: string;
  puedeReintentar: boolean;
  mensaje: string;
}

const NOTA_LECTURA_NO_GARANTIZADA =
  'Aceptación por el servidor de Gmail confirma entrega al proveedor de correo; no constituye confirmación de lectura por el destinatario.';

export function construirClaveEventoCorreo(
  tipoEvento: TipoEventoNotificacionCorreo,
  expedienteId: string,
): string {
  return `${tipoEvento}:${expedienteId}`;
}

async function sincronizarMaestroCorreo(
  db: Pick<Pool, 'query'>,
  p: {
    claveEventoUnica: string;
    expedienteId: string;
    tipoEvento: TipoEventoNotificacionCorreo;
    estado: EstadoNotificacionCorreoEvento;
    notificacionId: string;
    intentoNumero: number;
  },
  enTransaccion = false,
): Promise<void> {
  if (enTransaccion) {
    await db.query('SAVEPOINT sp_sync_maestro_correo').catch(() => undefined);
  }
  try {
    const existe = await db.query<{ t: string | null }>(
      `SELECT to_regclass('sigd_tra.notificacion_correo_evento_maestro')::text AS t`,
    );
    if (!existe.rows[0]?.t) {
      if (enTransaccion) {
        await db.query('RELEASE SAVEPOINT sp_sync_maestro_correo').catch(() => undefined);
      }
      return;
    }
    await db.query(
      `INSERT INTO sigd_tra.notificacion_correo_evento_maestro (
         clave_evento_unica, expediente_id, tipo_evento, estado_actual,
         total_intentos, ultimo_intento_id, primer_intento_en, ultimo_intento_en,
         aceptado_en, confirmacion_lectura_disponible, actualizado_en
       ) VALUES (
         $1, $2::uuid, $3, $4::text,
         $5, $6::uuid, now(), now(),
         CASE WHEN $4::text = 'ACEPTADO_GMAIL' THEN now() ELSE NULL END,
         FALSE, now()
       )
       ON CONFLICT (clave_evento_unica) DO UPDATE
         SET estado_actual = EXCLUDED.estado_actual,
             total_intentos = GREATEST(sigd_tra.notificacion_correo_evento_maestro.total_intentos, EXCLUDED.total_intentos),
             ultimo_intento_id = EXCLUDED.ultimo_intento_id,
             ultimo_intento_en = now(),
             aceptado_en = COALESCE(sigd_tra.notificacion_correo_evento_maestro.aceptado_en, EXCLUDED.aceptado_en),
             actualizado_en = now()`,
      [p.claveEventoUnica, p.expedienteId, p.tipoEvento, p.estado, p.intentoNumero, p.notificacionId],
    );
    if (enTransaccion) {
      await db.query('RELEASE SAVEPOINT sp_sync_maestro_correo').catch(() => undefined);
    }
  } catch (err) {
    if (enTransaccion) {
      await db.query('ROLLBACK TO SAVEPOINT sp_sync_maestro_correo').catch(() => undefined);
      await db.query('RELEASE SAVEPOINT sp_sync_maestro_correo').catch(() => undefined);
    }
    console.warn(
      '[CORREO] Advertencia al sincronizar notificacion_correo_evento_maestro:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

/**
 * Despachador idempotente y protegido contra concurrencia para los dos momentos
 * independientes de correo de FASE 2:
 *   - RADICACION_FUT (primer correo con FUT PDF adjunto)
 *   - RECEPCION_CARGO (segundo correo con Cargo de Recepción PDF adjunto)
 *
 * Garantías:
 * 1. Bloqueo transaccional advisory lock + índice UNIQUE parcial en PostgreSQL
 *    (WHERE estado IN ('ENVIANDO', 'ACEPTADO_GMAIL')) impide que doble pulsación
 *    o peticiones concurrentes disparen dos correos para el mismo evento.
 * 2. Nunca simula envíos reales: si no hay transporte real o EmailService cae en
 *    SIMULADO, registra NO_CONFIGURADO (enviado = false).
 * 3. Diferencia explícitamente ACEPTADO_GMAIL vs confirmación de lectura.
 * 4. Los reintentos autorizados conservan trazabilidad completa del evento original.
 */
export async function despacharNotificacionCorreoEvento(
  pool: Pool,
  params: {
    expedienteId: string;
    tipoEvento: TipoEventoNotificacionCorreo;
    destinatario: string;
    subject: string;
    html: string;
    text: string;
    attachment: EmailAttachment;
    documentoAdjuntoId: string | null;
    documentoSha256: string | null;
    solicitadoPorUsuarioId?: string | null;
    esReintentoAutorizado?: boolean;
    emailServiceOverride?: EmailService;
  },
): Promise<ResultadoNotificacionCorreoEventoDTO> {
  const claveEvento = construirClaveEventoCorreo(params.tipoEvento, params.expedienteId);
  const client = await pool.connect();

  let notificacionId = '';
  let intentoNumero = 1;
  let idempotencyKey = '';
  let registroPrevioRetornable: ResultadoNotificacionCorreoEventoDTO | null = null;

  try {
    await client.query('BEGIN');
    // Serializar solicitudes concurrentes para la misma clave de evento
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`correo:${claveEvento}`]);

    const prevRes = await client.query<{
      notificacion_id: string;
      intento_numero: number;
      estado: EstadoNotificacionCorreoEvento;
      destinatario: string;
      destinatario_efectivo: string | null;
      proveedor: 'GMAIL_API' | 'GMAIL_SMTP' | 'RESEND' | 'NINGUNO' | null;
      message_id: string | null;
      estado_entrega_proveedor: string | null;
      error_detalle: string | null;
      documento_adjunto_id: string | null;
      documento_sha256: string | null;
      actualizado_en: Date;
    }>(
      `SELECT notificacion_id::text, intento_numero, estado, destinatario, destinatario_efectivo,
              proveedor, message_id, estado_entrega_proveedor, error_detalle,
              documento_adjunto_id::text, documento_sha256, actualizado_en
         FROM sigd_tra.notificacion_correo_evento
        WHERE clave_evento_unica = $1
        ORDER BY intento_numero DESC
        LIMIT 1`,
      [claveEvento],
    );

    const prev = prevRes.rows[0];
    if (prev) {
      if (prev.estado === 'ACEPTADO_GMAIL') {
        registroPrevioRetornable = {
          notificacionId: prev.notificacion_id,
          tipoEvento: params.tipoEvento,
          claveEventoUnica: claveEvento,
          intentoNumero: Number(prev.intento_numero),
          destinatario: prev.destinatario,
          destinatarioEfectivo: prev.destinatario_efectivo,
          estado: 'ACEPTADO_GMAIL',
          enviado: true,
          aceptadoPorProveedor: true,
          confirmacionLecturaDisponible: false,
          notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
          omitidoPorDuplicado: true,
          proveedor: prev.proveedor ?? 'GMAIL_API',
          messageId: prev.message_id,
          estadoEntregaProveedor: prev.estado_entrega_proveedor,
          errorDetalle: null,
          documentoAdjuntoId: prev.documento_adjunto_id,
          documentoSha256: prev.documento_sha256,
          intentadoEn: prev.actualizado_en.toISOString(),
          puedeReintentar: false,
          mensaje: `El correo para este evento ya fue aceptado por ${prev.proveedor ?? 'Gmail'} (ID: ${prev.message_id ?? 'registrado'}). No se realizó un envío duplicado.`,
        };
      } else if (prev.estado === 'ENVIANDO') {
        registroPrevioRetornable = {
          notificacionId: prev.notificacion_id,
          tipoEvento: params.tipoEvento,
          claveEventoUnica: claveEvento,
          intentoNumero: Number(prev.intento_numero),
          destinatario: prev.destinatario,
          destinatarioEfectivo: prev.destinatario_efectivo,
          estado: 'ENVIANDO',
          enviado: false,
          aceptadoPorProveedor: false,
          confirmacionLecturaDisponible: false,
          notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
          omitidoPorConcurrencia: true,
          proveedor: prev.proveedor ?? 'NINGUNO',
          messageId: null,
          estadoEntregaProveedor: null,
          errorDetalle: null,
          documentoAdjuntoId: prev.documento_adjunto_id,
          documentoSha256: prev.documento_sha256,
          intentadoEn: prev.actualizado_en.toISOString(),
          puedeReintentar: false,
          mensaje: 'Ya existe un envío en curso para este evento. Se bloqueó el disparo duplicado concurrente.',
        };
      }
      intentoNumero = Number(prev.intento_numero) + 1;
    }

    if (registroPrevioRetornable) {
      await client.query('COMMIT');
      return registroPrevioRetornable;
    }

    idempotencyKey = `${claveEvento}:INT-${intentoNumero}:${crypto.randomBytes(4).toString('hex')}`;
    const estadoInicial: EstadoNotificacionCorreoEvento =
      params.esReintentoAutorizado && intentoNumero > 1 ? 'REINTENTO_AUTORIZADO' : 'PENDIENTE';

    const ins = await client.query<{ notificacion_id: string }>(
      `INSERT INTO sigd_tra.notificacion_correo_evento (
         expediente_id, tipo_evento, clave_evento_unica, intento_numero,
         estado, confirmacion_lectura_disponible, documento_adjunto_id, documento_sha256,
         destinatario, asunto, proveedor, idempotency_key,
         solicitado_por_usuario_id, autorizado_reintento_por_usuario_id
       ) VALUES (
         $1::uuid, $2, $3, $4,
         $5, FALSE, $6::uuid, $7,
         $8, $9, 'NINGUNO', $10,
         $11::uuid, $12::uuid
       ) RETURNING notificacion_id::text`,
      [
        params.expedienteId,
        params.tipoEvento,
        claveEvento,
        intentoNumero,
        estadoInicial,
        params.documentoAdjuntoId,
        params.documentoSha256,
        params.destinatario,
        params.subject.slice(0, 300),
        idempotencyKey,
        params.solicitadoPorUsuarioId ?? null,
        params.esReintentoAutorizado ? (params.solicitadoPorUsuarioId ?? null) : null,
      ],
    );
    notificacionId = ins.rows[0].notificacion_id;

    // Transición atómica a ENVIANDO (protegida por índice UNIQUE parcial uq_notif_correo_evento_activo)
    await client.query(
      `UPDATE sigd_tra.notificacion_correo_evento
          SET estado = 'ENVIANDO', actualizado_en = now()
        WHERE notificacion_id = $1::uuid`,
      [notificacionId],
    );
    await sincronizarMaestroCorreo(
      client,
      {
        claveEventoUnica: claveEvento,
        expedienteId: params.expedienteId,
        tipoEvento: params.tipoEvento,
        estado: 'ENVIANDO',
        notificacionId,
        intentoNumero,
      },
      true,
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // Envío real fuera de la transacción de BD para no retener conexiones durante I/O de red
  const emailService = params.emailServiceOverride ?? new EmailService();
  const proveedorRealDisponible =
    emailService.estaConfiguradoGmailApi() ||
    emailService.estaConfiguradoSmtp() ||
    (process.env.RESEND_ENABLED === 'true' && Boolean(process.env.RESEND_API_KEY));

  if (!proveedorRealDisponible && !params.emailServiceOverride) {
    const detalle =
      'No hay credenciales Gmail API configuradas en el entorno local actual (GMAIL_USER, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN). El correo NO fue enviado ni simulado; el PDF está guardado y disponible para descarga.';
    const upd = await pool.query<{ actualizado_en: Date }>(
      `UPDATE sigd_tra.notificacion_correo_evento
          SET estado = 'NO_CONFIGURADO', proveedor = 'NINGUNO', error_detalle = $2, actualizado_en = now()
        WHERE notificacion_id = $1::uuid
        RETURNING actualizado_en`,
      [notificacionId, detalle],
    );
    await sincronizarMaestroCorreo(pool, {
      claveEventoUnica: claveEvento,
      expedienteId: params.expedienteId,
      tipoEvento: params.tipoEvento,
      estado: 'NO_CONFIGURADO',
      notificacionId,
      intentoNumero,
    });
    return {
      notificacionId,
      tipoEvento: params.tipoEvento,
      claveEventoUnica: claveEvento,
      intentoNumero,
      destinatario: params.destinatario,
      destinatarioEfectivo: null,
      estado: 'NO_CONFIGURADO',
      enviado: false,
      aceptadoPorProveedor: false,
      confirmacionLecturaDisponible: false,
      notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
      proveedor: 'NINGUNO',
      messageId: null,
      estadoEntregaProveedor: null,
      errorDetalle: detalle,
      documentoAdjuntoId: params.documentoAdjuntoId,
      documentoSha256: params.documentoSha256,
      intentadoEn: (upd.rows[0]?.actualizado_en ?? new Date()).toISOString(),
      puedeReintentar: true,
      mensaje: detalle,
    };
  }

  try {
    const res = await emailService.enviar(
      {
        to: params.destinatario,
        subject: params.subject,
        html: params.html,
        text: params.text,
        attachments: [params.attachment],
        headers: {
          'X-SIGD-Event-Key': claveEvento,
          'X-SIGD-Event-Type': params.tipoEvento,
        },
      },
      idempotencyKey,
    );

    if (res.modoEnvio === 'SIMULADO') {
      const detalle =
        'El servicio de correo cayó en modo no operativo (SIMULADO). El correo NO fue enviado; descargue el PDF directamente o reintente con Gmail API activo.';
      const upd = await pool.query<{ actualizado_en: Date }>(
        `UPDATE sigd_tra.notificacion_correo_evento
            SET estado = 'NO_CONFIGURADO', proveedor = 'NINGUNO', error_detalle = $2, actualizado_en = now()
          WHERE notificacion_id = $1::uuid
          RETURNING actualizado_en`,
        [notificacionId, detalle],
      );
      return {
        notificacionId,
        tipoEvento: params.tipoEvento,
        claveEventoUnica: claveEvento,
        intentoNumero,
        destinatario: params.destinatario,
        destinatarioEfectivo: null,
        estado: 'NO_CONFIGURADO',
        enviado: false,
        aceptadoPorProveedor: false,
        confirmacionLecturaDisponible: false,
        notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
        proveedor: 'NINGUNO',
        messageId: null,
        estadoEntregaProveedor: null,
        errorDetalle: detalle,
        documentoAdjuntoId: params.documentoAdjuntoId,
        documentoSha256: params.documentoSha256,
        intentadoEn: (upd.rows[0]?.actualizado_en ?? new Date()).toISOString(),
        puedeReintentar: true,
        mensaje: detalle,
      };
    }

    const upd = await pool.query<{ actualizado_en: Date }>(
      `UPDATE sigd_tra.notificacion_correo_evento
          SET estado = 'ACEPTADO_GMAIL',
              proveedor = $2,
              destinatario_efectivo = $3,
              message_id = $4,
              estado_entrega_proveedor = $5,
              error_detalle = NULL,
              actualizado_en = now()
        WHERE notificacion_id = $1::uuid
        RETURNING actualizado_en`,
      [notificacionId, res.modoEnvio, res.destinatarioFinal, res.messageId, res.response],
    );
    await sincronizarMaestroCorreo(pool, {
      claveEventoUnica: claveEvento,
      expedienteId: params.expedienteId,
      tipoEvento: params.tipoEvento,
      estado: 'ACEPTADO_GMAIL',
      notificacionId,
      intentoNumero,
    });

    return {
      notificacionId,
      tipoEvento: params.tipoEvento,
      claveEventoUnica: claveEvento,
      intentoNumero,
      destinatario: params.destinatario,
      destinatarioEfectivo: res.destinatarioFinal,
      estado: 'ACEPTADO_GMAIL',
      enviado: true,
      aceptadoPorProveedor: true,
      confirmacionLecturaDisponible: false,
      notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
      proveedor: res.modoEnvio,
      messageId: res.messageId,
      estadoEntregaProveedor: res.response,
      errorDetalle: null,
      documentoAdjuntoId: params.documentoAdjuntoId,
      documentoSha256: params.documentoSha256,
      intentadoEn: (upd.rows[0]?.actualizado_en ?? new Date()).toISOString(),
      puedeReintentar: false,
      mensaje: `Correo aceptado por ${res.modoEnvio} hacia ${res.destinatarioFinal} (no implica confirmación de lectura).`,
    };
  } catch (err: unknown) {
    const detalle = err instanceof Error ? err.message : 'Error desconocido al despachar correo electrónico.';
    const upd = await pool.query<{ actualizado_en: Date }>(
      `UPDATE sigd_tra.notificacion_correo_evento
          SET estado = 'FALLIDO', proveedor = 'NINGUNO', error_detalle = $2, actualizado_en = now()
        WHERE notificacion_id = $1::uuid
        RETURNING actualizado_en`,
      [notificacionId, detalle],
    );
    await sincronizarMaestroCorreo(pool, {
      claveEventoUnica: claveEvento,
      expedienteId: params.expedienteId,
      tipoEvento: params.tipoEvento,
      estado: 'FALLIDO',
      notificacionId,
      intentoNumero,
    });
    return {
      notificacionId,
      tipoEvento: params.tipoEvento,
      claveEventoUnica: claveEvento,
      intentoNumero,
      destinatario: params.destinatario,
      destinatarioEfectivo: null,
      estado: 'FALLIDO',
      enviado: false,
      aceptadoPorProveedor: false,
      confirmacionLecturaDisponible: false,
      notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
      proveedor: 'NINGUNO',
      messageId: null,
      estadoEntregaProveedor: null,
      errorDetalle: detalle,
      documentoAdjuntoId: params.documentoAdjuntoId,
      documentoSha256: params.documentoSha256,
      intentadoEn: (upd.rows[0]?.actualizado_en ?? new Date()).toISOString(),
      puedeReintentar: true,
      mensaje:
        'No se pudo entregar el correo al servidor de correo. El expediente y el PDF permanecen registrados y puede autorizar un reintento sin duplicar documentos.',
    };
  }
}

export async function listarHistorialNotificacionesCorreoExpediente(
  pool: Pool,
  expedienteId: string,
  tipoEvento?: TipoEventoNotificacionCorreo,
): Promise<ResultadoNotificacionCorreoEventoDTO[]> {
  const res = await pool.query<{
    notificacion_id: string;
    tipo_evento: TipoEventoNotificacionCorreo;
    clave_evento_unica: string;
    intento_numero: number;
    estado: EstadoNotificacionCorreoEvento;
    destinatario: string;
    destinatario_efectivo: string | null;
    proveedor: 'GMAIL_API' | 'GMAIL_SMTP' | 'RESEND' | 'NINGUNO' | null;
    message_id: string | null;
    estado_entrega_proveedor: string | null;
    error_detalle: string | null;
    documento_adjunto_id: string | null;
    documento_sha256: string | null;
    actualizado_en: Date;
  }>(
    `SELECT notificacion_id::text, tipo_evento, clave_evento_unica, intento_numero, estado,
            destinatario, destinatario_efectivo, proveedor, message_id, estado_entrega_proveedor,
            error_detalle, documento_adjunto_id::text, documento_sha256, actualizado_en
       FROM sigd_tra.notificacion_correo_evento
      WHERE expediente_id = $1::uuid
        AND ($2::text IS NULL OR tipo_evento = $2::text)
      ORDER BY intento_numero DESC, actualizado_en DESC`,
    [expedienteId, tipoEvento ?? null],
  );

  return res.rows.map((e) => ({
    notificacionId: e.notificacion_id,
    tipoEvento: e.tipo_evento,
    claveEventoUnica: e.clave_evento_unica,
    intentoNumero: Number(e.intento_numero),
    destinatario: e.destinatario,
    destinatarioEfectivo: e.destinatario_efectivo,
    estado: e.estado,
    enviado: e.estado === 'ACEPTADO_GMAIL',
    aceptadoPorProveedor: e.estado === 'ACEPTADO_GMAIL',
    confirmacionLecturaDisponible: false,
    notaLectura: NOTA_LECTURA_NO_GARANTIZADA,
    proveedor: e.proveedor ?? 'NINGUNO',
    messageId: e.message_id,
    estadoEntregaProveedor: e.estado_entrega_proveedor,
    errorDetalle: e.error_detalle,
    documentoAdjuntoId: e.documento_adjunto_id,
    documentoSha256: e.documento_sha256,
    intentadoEn: e.actualizado_en.toISOString(),
    puedeReintentar: e.estado === 'FALLIDO' || e.estado === 'NO_CONFIGURADO',
    mensaje:
      e.estado === 'ACEPTADO_GMAIL'
        ? `Correo aceptado por ${e.proveedor ?? 'Gmail'} hacia ${e.destinatario_efectivo ?? e.destinatario} (no implica confirmación de lectura).`
        : e.error_detalle || `Estado registrado: ${e.estado}`,
  }));
}
