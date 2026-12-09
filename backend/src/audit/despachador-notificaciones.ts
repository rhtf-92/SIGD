import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { S3Client } from '@aws-sdk/client-s3';
import type { BusSse } from '../modules/corelink/sseStream.service.js';
import type { BridgeNotificacion } from '../core/realtime/bridge-notificacion.js';
import type { EventoPendiente } from './outbox-worker.js';
import { SmtpService, smtpEstaConfigurado } from '../core/notifications/smtp.service.js';
import { EntregaExternaService } from '../domains/tramicore/entregaExterna.service.js';
import { DocumentoStorageService } from '../core/storage/documento-storage.service.js';
import { estamparSelloPagoVerificadoEnFutPdf } from '../domains/tramicore/futPdf.helper.js';
import { obtenerUrlBasePublica } from '../shared/urlPublica.js';

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface DestinoNotificacion {
  readonly nombre: string;
  despachar(evento: EventoPendiente): Promise<void>;
}

const EVENTOS_CASILLA = new Set([
  'casilla_notificacion',
  'expediente_observado',
  'expediente_resuelto',
  'resolucion_emitida',
  'ExpedienteRadicado',
  'ExpedienteAtendido',
  'ExpedienteObservado',
  'ExpedienteSubsanado',
  'SolicitudComercialActualizada',
  'RequerimientoInternoActualizado',
]);

export interface DestinoSseOptions {
  publicarFueraDeTransaccion?: (evento: string, datos: unknown) => Promise<void>;
}

/**
 * Destino de tiempo real: publica el evento en el bus SSE local y lo reparte al
 * resto de réplicas mediante `NOTIFY`, de modo que un `EventSource` conectado a
 * cualquier instancia recibe las notificaciones emitidas por cualquier otra.
 */
export class DestinoSse implements DestinoNotificacion {
  readonly nombre = 'sse';
  private readonly bus: BusSse;
  private readonly publicar?: (evento: string, datos: unknown) => Promise<void>;

  constructor(bus: BusSse, bridge?: BridgeNotificacion | null) {
    this.bus = bus;
    this.publicar = bridge?.publicar.bind(bridge) ?? undefined;
  }

  async despachar(evento: EventoPendiente): Promise<void> {
    const datos = {
      ...(evento.payload as Record<string, unknown>),
      idEvento: evento.id_evento,
      correlationId: evento.correlation_id,
      tipoEvento: evento.tipo_evento,
    };
    this.bus.emitirEvento(evento.tipo_evento, datos);
    await this.publicar?.(evento.tipo_evento, datos);
  }
}

export interface DestinoCasillaOptions {
  tabla?: string;
}

/**
 * Destino de Casilla Electrónica.
 *
 * Las tablas de la Casilla Electrónica pertenecen al subdominio IdentiCore
 * (`B_JAIR`) y todavía no forman parte del DDL canónico desplegado por las
 * migraciones `01`..`06`. Este destino comprueba su existencia con `to_regclass`
 * y queda inactivo mientras IdentiCore no publique su DDL, en lugar de escribir
 * en una tabla inventada. Cuando la tabla exista, el mismo código entrega la
 * notificación sin cambios.
 */
export class DestinoCasilla implements DestinoNotificacion {
  readonly nombre = 'casilla';
  private readonly pool: Pool;
  private readonly tabla: string;
  private verificado: boolean | null = null;

  constructor(pool: Pool, opciones: DestinoCasillaOptions = {}) {
    this.pool = pool;
    this.tabla = opciones.tabla ?? 'sigd_auth.notificacion_casilla';
  }

  async disponible(): Promise<boolean> {
    if (this.verificado !== null) return this.verificado;
    const resultado = await this.pool
      .query<{ existe: string | null }>('SELECT to_regclass($1)::text AS existe', [this.tabla])
      .catch(() => null);
    this.verificado = Boolean(resultado?.rows[0]?.existe);
    return this.verificado;
  }

  async despachar(evento: EventoPendiente): Promise<void> {
    if (!EVENTOS_CASILLA.has(evento.tipo_evento)) return;
    if (!(await this.disponible())) return;

    const payload = (evento.payload ?? {}) as Record<string, unknown>;
    const datosEsp = (payload.datos_especificos ?? {}) as Record<string, unknown>;
    const identidad = (payload.identidad ?? {}) as Record<string, unknown>;

    const cut = (typeof payload.cut === 'string' ? payload.cut : null)
      ?? (typeof datosEsp.cut === 'string' ? datosEsp.cut : null)
      ?? (typeof datosEsp.codigo_expediente === 'string' ? datosEsp.codigo_expediente : null)
      ?? (typeof identidad.codigo_expediente === 'string' ? identidad.codigo_expediente : null);

    const expedienteId = (typeof payload.expediente_id === 'string' ? payload.expediente_id : null)
      ?? (typeof identidad.expediente_id === 'string' ? identidad.expediente_id : null);

    let personaId = (typeof payload.persona_id === 'string' ? payload.persona_id : null)
      ?? (typeof payload.solicitante_id === 'string' ? payload.solicitante_id : null)
      ?? (typeof datosEsp.persona_id === 'string' ? datosEsp.persona_id : null)
      ?? (typeof identidad.persona_id === 'string' ? identidad.persona_id : null);

    let usuarioId = (typeof payload.usuario_id === 'string' ? payload.usuario_id : null)
      ?? (typeof identidad.usuario_id === 'string' ? identidad.usuario_id : null);

    let correo = typeof payload.correo_destinatario === 'string' ? payload.correo_destinatario : null;

    // Validación fail-closed de evento notificable (Sección 13 y 14 / TC-5K-14)
    // Para un evento que ES notificable pero carece de destinatario resoluble: lanzar error para dead-letter/retry
    if (!correo && !usuarioId && !personaId && !cut && !expedienteId) {
      throw new Error(
        `[DestinoCasilla] Evento notificable '${evento.tipo_evento}' (${evento.id_evento}) carece de destinatario resoluble (cut, persona_id, usuario_id o correo).`,
      );
    }

    // Resolución de usuario_id para Casilla Electrónica:
    // Para expedientes sin cuenta verificada, NO vincular automáticamente una casilla por coincidencia de DNI.
    // Solo asignar usuario_id si:
    // a) El expediente fue creado formalmente por esa cuenta autenticada (id_usuario_creador), O
    // b) Existe una solicitud de vinculación formal APROBADA en sigd_tra.solicitud_vinculacion_expediente.
    if (!usuarioId && (expedienteId || cut)) {
      try {
        const resExp = await this.pool.query<{
          expediente_id: string;
          id_usuario_creador: string | null;
          solicitante_id: string;
        }>(
          `SELECT expediente_id, id_usuario_creador, solicitante_id
             FROM sigd_tra.expediente
            WHERE ($1::text IS NOT NULL AND codigo_expediente = $1)
               OR ($2::uuid IS NOT NULL AND expediente_id = $2::uuid)
            LIMIT 1`,
          [cut, expedienteId],
        );

        if (resExp.rows.length > 0) {
          const exp = resExp.rows[0];
          if (!personaId) {
            personaId = exp.solicitante_id;
          }

          if (exp.id_usuario_creador) {
            const resCuenta = await this.pool.query<{ id_usuario: string }>(
              `SELECT id_usuario FROM sigd_auth.cuenta_usuario
                WHERE id_usuario = $1::uuid
                  AND ($2::uuid IS NULL OR id_persona = $2::uuid)
                  AND activo = true
                LIMIT 1`,
              [exp.id_usuario_creador, personaId],
            );
            if (resCuenta.rows.length > 0) {
              usuarioId = resCuenta.rows[0].id_usuario;
            }
          } else {
            // Expediente sin cuenta creadora verificada (ventanilla presencial o registro no autenticado)
            // Verificar si cuenta con vinculación formal aprobada
            const resVinc = await this.pool.query<{ id_usuario: string }>(
              `SELECT sv.id_usuario
                 FROM sigd_tra.solicitud_vinculacion_expediente sv
                WHERE sv.expediente_id = $1::uuid
                  AND sv.estado = 'APROBADA'
                ORDER BY sv.resuelto_en DESC NULLS LAST
                LIMIT 1`,
              [exp.expediente_id],
            );
            if (resVinc.rows.length > 0) {
              usuarioId = resVinc.rows[0].id_usuario;
            }
          }
        }
      } catch {
        // En caso de fallo en consulta auxiliar, no forzar usuarioId
      }
    } else if (personaId && !usuarioId && !cut && !expedienteId) {
      // Para eventos no asociados a expedientes donde solo se indica la persona
      try {
        const resCuenta = await this.pool.query<{ id_usuario: string }>(
          `SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE id_persona = $1::uuid AND activo = true ORDER BY creado_en DESC LIMIT 1`,
          [personaId],
        );
        if (resCuenta.rows.length > 0 && resCuenta.rows[0].id_usuario) {
          usuarioId = resCuenta.rows[0].id_usuario;
        }
      } catch {
        // En caso de error de consulta auxiliar, continuar con usuarioId = null
      }
    }

    if (!correo && personaId) {
      try {
        const resCorreo = await this.pool.query<{ correo: string | null }>(
          `SELECT COALESCE(cu.correo, pn.correo) AS correo
             FROM sigd_auth.persona p
             LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = p.id_persona AND cu.activo = true
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
            WHERE p.id_persona = $1::uuid
            LIMIT 1`,
          [personaId],
        );
        if (resCorreo.rows[0]?.correo) {
          correo = resCorreo.rows[0].correo;
        }
      } catch {}
    }

    // Clave de idempotencia canónica e inequívoca basada directamente en el evento inmutable (Sección 6 / 5K.2)
    const idempotencyKey = `notif:${evento.id_evento}:casilla`;

    // 1. Idempotencia: Verificar si ya existe una entrada con esta clave
    const existente = await this.pool.query<{ id: string }>(
      `SELECT id FROM ${this.tabla} WHERE idempotency_key = $1`,
      [idempotencyKey],
    ).catch(() => ({ rows: [] }));
    if (existente.rows.length > 0) {
      return; // Ya despachado, no duplicar entrada en casillero
    }

    // Sanitización estricta de privacidad (Ley 29733 / Sección 7 y 41 / TC-5K-10)
    const cuerpoParaCasilla = { ...payload };
    delete cuerpoParaCasilla.observacion_interna;
    delete cuerpoParaCasilla.nota_interna;
    delete cuerpoParaCasilla.deliberacion;
    delete cuerpoParaCasilla.comentarios_privados;
    if (cuerpoParaCasilla.datos_especificos && typeof cuerpoParaCasilla.datos_especificos === 'object') {
      const de = { ...(cuerpoParaCasilla.datos_especificos as Record<string, unknown>) };
      delete de.observacion_interna;
      delete de.nota_interna;
      cuerpoParaCasilla.datos_especificos = de;
    }

    let tipoActo = typeof payload.tipo_acto === 'string' ? payload.tipo_acto : 'RESOLUCION';
    if (evento.tipo_evento === 'ExpedienteRadicado') {
      tipoActo = 'CARGO_RECEPCION';
    } else if (evento.tipo_evento === 'ExpedienteObservado' || evento.tipo_evento === 'expediente_observado') {
      tipoActo = 'NOTIFICACION_OBSERVACION';
    } else if (evento.tipo_evento === 'ExpedienteSubsanado') {
      tipoActo = 'CONSTANCIA';
    } else if (evento.tipo_evento === 'SolicitudComercialActualizada') {
      tipoActo = typeof payload.tipo_acto === 'string' ? payload.tipo_acto : 'AVISO_COMERCIAL';
    } else if (evento.tipo_evento === 'RequerimientoInternoActualizado') {
      tipoActo = typeof payload.tipo_acto === 'string' ? payload.tipo_acto : 'REQUERIMIENTO_INTERNO_ACTUALIZADO';
    }

    const numeroDocumento =
      typeof payload.numero_documento === 'string'
        ? payload.numero_documento
        : typeof payload.codigo_cargo === 'string'
          ? payload.codigo_cargo
          : null;
    const asunto = typeof payload.asunto === 'string'
      ? (evento.tipo_evento === 'ExpedienteRadicado'
          ? `Cargo de Recepción y Orden de Cargo — ${cut ?? ''}`.trim()
          : payload.asunto)
      : (tipoActo === 'RESOLUCION' ? `Resolución de Trámite: ${cut ?? ''}`.trim() : `Notificación de trámite ${cut ?? ''}`.trim());

    const documentoUrl = typeof payload.documento_url === 'string' ? payload.documento_url : null;
    const cvd = typeof payload.cvd === 'string' ? payload.cvd : null;
    const hashSha256 = typeof payload.sha256 === 'string' ? payload.sha256 : null;

    const insertRes = await this.pool.query<{ id: string }>(
      `INSERT INTO ${this.tabla} (
         usuario_id, persona_id, correo_destinatario, cut, asunto, tipo_acto, numero_documento,
         cuerpo, referencia, estado, fecha_deposito, idempotency_key, documento_url, cvd, hash_sha256
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'PUESTA_A_DISPOSICION', now(), $10, $11, $12, $13)
       RETURNING id`,
      [
        usuarioId,
        personaId,
        correo,
        cut,
        asunto,
        tipoActo,
        numeroDocumento,
        JSON.stringify(cuerpoParaCasilla),
        evento.correlation_id ?? evento.id_evento,
        idempotencyKey,
        documentoUrl,
        cvd,
        hashSha256,
      ],
    ).catch(async (err: any) => {
      if (err?.code === '23505' || String(err?.message).includes('idempotency')) {
        return { rows: [] };
      }
      // Fallback si columnas cvd o hash_sha256 no existieran
      return this.pool.query<{ id: string }>(
        `INSERT INTO ${this.tabla} (
           usuario_id, persona_id, correo_destinatario, cut, asunto, tipo_acto,
           cuerpo, referencia, estado, fecha_deposito, idempotency_key, documento_url
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'PUESTA_A_DISPOSICION', now(), $9, $10)
         RETURNING id`,
        [
          usuarioId,
          personaId,
          correo,
          cut,
          asunto,
          tipoActo,
          JSON.stringify(cuerpoParaCasilla),
          evento.correlation_id ?? evento.id_evento,
          idempotencyKey,
          documentoUrl,
        ],
      ).catch((fallbackErr: any) => {
        if (fallbackErr?.code === '23505' || String(fallbackErr?.message).includes('idempotency')) {
          return { rows: [] };
        }
        throw fallbackErr;
      });
    });

    const notifId = insertRes.rows[0]?.id;
    if (notifId) {
      await this.pool.query(
        `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
           notificacion_id, tipo_evento, canal, estado, detalles, registrado_en
         ) VALUES ($1, 'PUESTA_A_DISPOSICION', 'CASILLA', 'REGISTRADO', $2::jsonb, now())`,
        [notifId, JSON.stringify({ eventoId: evento.id_evento, correlationId: evento.correlation_id })],
      );
    }
  }
}


const EVENTOS_RESULTADO_FINAL = new Set([
  'expediente_resuelto',
  'resolucion_emitida',
  'ExpedienteAtendido',
]);

export class DestinoEmail implements DestinoNotificacion {
  readonly nombre = 'email';
  private readonly pool: Pool;
  private readonly entregaService: EntregaExternaService;
  private readonly storageService: DocumentoStorageService;

  constructor(pool: Pool, smtpService?: SmtpService, s3Client?: S3Client) {
    this.pool = pool;
    this.entregaService = new EntregaExternaService(pool, smtpService, s3Client);
    this.storageService = new DocumentoStorageService(undefined, s3Client);
  }

  async despachar(evento: EventoPendiente): Promise<void> {
    const payload = (evento.payload ?? {}) as Record<string, unknown>;
    if (evento.tipo_evento === 'RequerimientoInternoActualizado') {
      return;
    }
    const identidad = (payload.identidad ?? {}) as Record<string, unknown>;
    const datosEsp = (payload.datos_especificos ?? {}) as Record<string, unknown>;
    let correo = typeof payload.correo_destinatario === 'string' ? payload.correo_destinatario : null;
    const expedienteId =
      typeof payload.expediente_id === 'string'
        ? payload.expediente_id
        : typeof payload.expedienteId === 'string'
          ? payload.expedienteId
          : typeof identidad.expediente_id === 'string'
            ? identidad.expediente_id
            : null;
    const cut =
      (typeof payload.cut === 'string' ? payload.cut : null) ??
      (typeof identidad.codigo_expediente === 'string' ? identidad.codigo_expediente : null) ??
      (typeof datosEsp.cut === 'string' ? datosEsp.cut : null);

    // 1. Cuando es resultado final y existe expedienteId, ejecutar flujo completo de entrega externa verificada / ticket presencial
    if (EVENTOS_RESULTADO_FINAL.has(evento.tipo_evento) && expedienteId && cut) {
      await this.entregaService.procesarResultadoFinalParaEntrega({
        idEvento: evento.id_evento,
        expedienteId,
        cut,
        asunto: typeof payload.asunto === 'string' ? payload.asunto : undefined,
        correoFallback: correo,
      });
      return;
    }

    // 1.5 Resolver correo, área observadora y correo del observador desde BD si falta en payload
    let areaNombreResuelta: string | null =
      typeof payload.area_observacion_nombre === 'string' ? payload.area_observacion_nombre : null;
    let correoObservadorResuelto: string | null =
      typeof payload.correo_observador === 'string' ? payload.correo_observador : null;

    const esObservacion =
      evento.tipo_evento === 'ExpedienteObservado' || evento.tipo_evento === 'expediente_observado';
    const esSubsanacion = evento.tipo_evento === 'ExpedienteSubsanado';
    const esRadicacion = evento.tipo_evento === 'ExpedienteRadicado';
    const esPagoConfirmado = evento.tipo_evento === 'PAGO_CONFIRMADO';

    if (
      expedienteId &&
      (!correo || ((esObservacion || esSubsanacion) && (!areaNombreResuelta || !correoObservadorResuelto)))
    ) {
      const resContacto = await this.pool
        .query<{ correo: string | null; area_nombre: string | null; correo_observador: string | null }>(
          `SELECT COALESCE(cfg.correo_destino, cu.correo, pn.correo) AS correo,
                  a.nombre AS area_nombre,
                  cu_obs.correo AS correo_observador
             FROM sigd_tra.expediente e
        LEFT JOIN sigd_tra.expediente_entrega_configuracion cfg ON cfg.expediente_id = e.expediente_id
        LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = e.id_usuario_creador AND cu.activo = true
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        LEFT JOIN sigd_rut.expediente_observacion eo ON eo.expediente_id = e.expediente_id
        LEFT JOIN sigd_org.area a ON a.area_id = eo.area_observacion_id
        LEFT JOIN sigd_auth.cuenta_usuario cu_obs ON cu_obs.id_usuario = eo.observado_por_usuario_id AND cu_obs.activo = true
            WHERE e.expediente_id = $1::uuid
            ORDER BY eo.numero_observacion DESC NULLS LAST
            LIMIT 1`,
          [expedienteId],
        )
        .catch(() => ({ rows: [] as Array<{ correo: string | null; area_nombre: string | null; correo_observador: string | null }> }));
      if (!correo) correo = resContacto.rows[0]?.correo ?? null;
      if (!areaNombreResuelta) areaNombreResuelta = resContacto.rows[0]?.area_nombre ?? null;
      if (!correoObservadorResuelto) correoObservadorResuelto = resContacto.rows[0]?.correo_observador ?? null;
    }

    const frontendUrl = obtenerUrlBasePublica('http://localhost:5174');

    if (!correo && !esSubsanacion && !esRadicacion && !esPagoConfirmado) return;

    // 2. Otros avisos con correo: comprobar infraestructura SMTP real sin simular éxitos
    if (!smtpEstaConfigurado()) {
      if (!correo) return;
      console.warn(
        `[OUTBOX_EMAIL] Proveedor de correo no configurado (EMAIL_PROVIDER_NO_CONFIGURADO). Destinatario: ${correo}`,
      );

      const notifRes = await this.pool
        .query<{ id: string }>(
          `SELECT id FROM sigd_auth.notificacion_casilla
            WHERE (cut = $1 OR correo_destinatario = $2)
            ORDER BY fecha_deposito DESC LIMIT 1`,
          [cut ?? '', correo],
        )
        .catch(() => ({ rows: [] }));

      if (notifRes.rows[0]?.id) {
        await this.pool
          .query(
            `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
               notificacion_id, tipo_evento, canal, estado, detalles
             ) VALUES ($1, 'INTENTO_ENVIO_EMAIL', 'EMAIL', 'EMAIL_PROVIDER_NO_CONFIGURADO', $2::jsonb)`,
            [
              notifRes.rows[0].id,
              JSON.stringify({ destinatario: correo, motivo: 'EMAIL_PROVIDER_NO_CONFIGURADO' }),
            ],
          )
          .catch(() => undefined);
      }
      return;
    }

    // 3. Envío real SMTP (Mailpit en sigd_lab) para observación y subsanación ciudadana
    if (esObservacion && expedienteId && correo) {
      const motivo =
        (typeof payload.motivo === 'string' ? payload.motivo : null) ??
        (typeof datosEsp.motivo === 'string' ? datosEsp.motivo : null) ??
        'Se registraron observaciones que requieren atención.';
      const areaNombre = areaNombreResuelta ?? 'Unidad Evaluadora';
      const cutLabel = cut ?? expedienteId;
      const urlConsulta = `${frontendUrl}/consulta/${encodeURIComponent(cutLabel)}`;

      await this.entregaService.enviarCorreoAvisoProcesal({
        idempotencyKey: `outbox:${evento.id_evento}:aviso_observacion`,
        expedienteId,
        tipoCorreo: 'AVISO_OBSERVACION',
        correoDestino: correo,
        subject: `IESTP Suiza — Observación registrada en trámite ${cutLabel}`,
        text:
          `Estimado(a) administrado(a),\n\n` +
          `Su expediente ${cutLabel} ha recibido una observación por parte de ${areaNombre}.\n` +
          `Motivo: ${motivo}\n\n` +
          `Puede revisar y subsanar su trámite en: ${urlConsulta}\n`,
        html:
          `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
          `<h2 style="color:#b45309;margin-bottom:8px;">Observación registrada — Trámite ${cutLabel}</h2>` +
          `<p>La unidad <strong>${areaNombre}</strong> registró una observación sobre su expediente <strong>${cutLabel}</strong>:</p>` +
          `<blockquote style="border-left:4px solid #f59e0b;padding:8px 12px;background:#fffbeb;margin:12px 0;">${motivo}</blockquote>` +
          `<p><a href="${urlConsulta}" style="background:#1d4ed8;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;">Consultar y Subsanar Trámite</a></p>` +
          `</div>`,
      }).catch(() => undefined);
      return;
    }

    if (esSubsanacion && expedienteId) {
      const cutLabel = cut ?? expedienteId;
      const numConstancia =
        (typeof payload.numero_constancia === 'string' ? payload.numero_constancia : null) ??
        (typeof datosEsp.numeroConstancia === 'string' ? datosEsp.numeroConstancia : null) ??
        'CONST-SUB';
      const motivoSub =
        (typeof payload.motivo === 'string' ? payload.motivo : null) ??
        (typeof datosEsp.motivo === 'string' ? datosEsp.motivo : null) ??
        'Subsanación ingresada por el administrado.';
      const areaNombre = areaNombreResuelta ?? 'Unidad Competente';

      if (correo) {
        const urlConsulta = `${frontendUrl}/consulta/${encodeURIComponent(cutLabel)}`;
        await this.entregaService.enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:confirmacion_subsanacion`,
          expedienteId,
          tipoCorreo: 'CONFIRMACION_SUBSANACION',
          correoDestino: correo,
          subject: `IESTP Suiza — Constancia de Subsanación ${numConstancia} (${cutLabel})`,
          text:
            `Estimado(a) administrado(a),\n\n` +
            `Su subsanación para el expediente ${cutLabel} fue registrada correctamente.\n` +
            `Constancia: ${numConstancia}\n` +
            `Unidad receptora: ${areaNombre}\n` +
            `Respuesta registrada: ${motivoSub}\n` +
            `Estado actual: SUBSANADO (Pendiente de revisión institucional)\n` +
            `Seguimiento: ${urlConsulta}\n`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
            `<h2 style="color:#0f766e;margin-bottom:8px;">Subsanación registrada — ${cutLabel}</h2>` +
            `<p><strong>Constancia:</strong> <span style="font-family:monospace;">${numConstancia}</span></p>` +
            `<p><strong>Unidad receptora:</strong> ${areaNombre}</p>` +
            `<p><strong>Respuesta enviada:</strong> ${motivoSub}</p>` +
            `<p>El expediente pasó al estado <strong>SUBSANADO</strong> y quedó pendiente de revisión institucional.</p>` +
            `<p><a href="${urlConsulta}" style="background:#0f766e;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;">Ver seguimiento del trámite</a></p>` +
            `</div>`,
        }).catch(() => undefined);
      }

      const correoObservador = correoObservadorResuelto;
      if (correoObservador) {
        await this.entregaService.enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:alerta_interna_subsanacion`,
          expedienteId,
          tipoCorreo: 'ALERTA_INTERNA_SUBSANACION',
          correoDestino: correoObservador,
          subject: `[SIGD Interno] Subsanación ingresada para expediente ${cutLabel}`,
          text:
            `El administrado presentó subsanación (${numConstancia}) en el expediente ${cutLabel} (${areaNombre}).\n` +
            `Descargo: ${motivoSub}\n` +
            `Acceda al detalle del expediente para iniciar revisión formal (SUBSANADO -> EN_REVISION).`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
            `<h2 style="color:#0f766e;">Subsanación lista para revisión — ${cutLabel}</h2>` +
            `<p>El administrado registró la constancia <strong>${numConstancia}</strong> ante <strong>${areaNombre}</strong>.</p>` +
            `<p><strong>Descargo:</strong> ${motivoSub}</p>` +
            `<p>Ingrese a la bandeja de su unidad para iniciar revisión formal.</p>` +
            `</div>`,
        }).catch(() => undefined);
      }
      return;
    }

    if (evento.tipo_evento === 'SolicitudComercialActualizada') {
      const solicitudId = typeof payload.solicitud_dinamica_id === 'string' ? payload.solicitud_dinamica_id : null;
      const codigoSolicitud = typeof payload.cut === 'string' ? payload.cut : typeof payload.codigo_solicitud === 'string' ? payload.codigo_solicitud : 'SOL';
      const estadoNuevo = typeof payload.estado_nuevo === 'string' ? payload.estado_nuevo : 'ACTUALIZADA';
      const producto = typeof payload.producto === 'string' ? payload.producto : 'Solicitud comercial TUPA';
      const detalleMsg = typeof payload.mensaje === 'string' ? payload.mensaje : `Estado actualizado a ${estadoNuevo}.`;
      const correoArea = typeof payload.correo_area === 'string' ? payload.correo_area : null;
      const urlConsulta = `${frontendUrl}/consulta-comercial/${encodeURIComponent(codigoSolicitud)}`;

      if (correo && payload.notificar_ciudadano !== false) {
        await this.entregaService.enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:comercial_ciudadano`,
          solicitudDinamicaId: solicitudId,
          tipoCorreo: 'ACTUALIZACION_SOLICITUD_COMERCIAL',
          correoDestino: correo,
          subject: `IESTP Suiza — ${codigoSolicitud}: ${estadoNuevo} (${producto})`,
          text:
            `Estimado(a) solicitante,\n\n` +
            `Su solicitud comercial ${codigoSolicitud} (${producto}) presenta una actualización:\n` +
            `Estado: ${estadoNuevo}\n` +
            `Detalle: ${detalleMsg}\n\n` +
            `Seguimiento y confirmación en línea: ${urlConsulta}\n`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
            `<h2 style="color:#0f766e;margin-bottom:8px;">Solicitud Comercial ${codigoSolicitud}</h2>` +
            `<p><strong>Producto:</strong> ${producto}</p>` +
            `<p><strong>Estado actual:</strong> ${estadoNuevo}</p>` +
            `<p style="background:#f8fafc;border-left:4px solid #0284c7;padding:8px 12px;">${detalleMsg}</p>` +
            `<p><a href="${urlConsulta}" style="background:#0369a1;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;">Consultar Solicitud ${codigoSolicitud}</a></p>` +
            `</div>`,
        }).catch(() => undefined);
      }

      if (correoArea) {
        await this.entregaService.enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:comercial_area`,
          solicitudDinamicaId: solicitudId,
          tipoCorreo: 'ACTUALIZACION_SOLICITUD_COMERCIAL',
          correoDestino: correoArea,
          subject: `[SIGD Productivo] ${codigoSolicitud} — ${estadoNuevo} (${producto})`,
          text:
            `Atención de unidad productiva — ${codigoSolicitud} (${producto}).\n` +
            `Estado: ${estadoNuevo}\n` +
            `Detalle: ${detalleMsg}\n`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
            `<h2 style="color:#0369a1;">[SIGD Productivo] ${codigoSolicitud}</h2>` +
            `<p><strong>Producto:</strong> ${producto}</p>` +
            `<p><strong>Estado:</strong> ${estadoNuevo}</p>` +
            `<p>${detalleMsg}</p>` +
            `</div>`,
        }).catch(() => undefined);
      }
      return;
    }

    if (esRadicacion && expedienteId && cut) {
      const codigoCargo =
        (typeof payload.codigo_cargo === 'string' ? payload.codigo_cargo : null) ??
        (typeof payload.numero_documento === 'string' ? payload.numero_documento : null) ??
        `CARGO-${cut}`;
      const asuntoExp = typeof payload.asunto === 'string' ? payload.asunto : 'Solicitud TUPA';
      const procNombre =
        typeof payload.procedimiento_tupa === 'string'
          ? payload.procedimiento_tupa
          : 'Procedimiento Administrativo TUPA';
      const areaNombre =
        typeof payload.area_responsable_nombre === 'string' && payload.area_responsable_nombre.trim()
          ? payload.area_responsable_nombre.trim()
          : typeof payload.area_destino_nombre === 'string'
            ? payload.area_destino_nombre
            : 'Mesa de Partes y Trámite Documentario';
      const areaRecepcionNombre =
        typeof payload.area_destino_nombre === 'string'
          ? payload.area_destino_nombre
          : 'Mesa de Partes';
      const responsableReceptor =
        typeof payload.responsable_receptor === 'string' && payload.responsable_receptor.trim()
          ? payload.responsable_receptor.trim()
          : null;
      const solicitanteNombre =
        typeof payload.solicitante_nombre === 'string' ? payload.solicitante_nombre : 'Administrado(a)';
      const urlConsulta =
        (typeof payload.tracking_url === 'string' ? payload.tracking_url : null) ??
        `${frontendUrl}/consulta/${encodeURIComponent(cut)}`;

      const cargoS3Bucket = typeof payload.cargo_s3_bucket === 'string' ? payload.cargo_s3_bucket : null;
      const cargoS3Key = typeof payload.cargo_s3_key === 'string' ? payload.cargo_s3_key : null;
      const cargoSha256 = typeof payload.cargo_sha256 === 'string' ? payload.cargo_sha256 : null;

      const futS3Bucket = typeof payload.fut_s3_bucket === 'string' ? payload.fut_s3_bucket : null;
      const futS3Key = typeof payload.fut_s3_key === 'string' ? payload.fut_s3_key : null;
      const futSha256 = typeof payload.fut_sha256 === 'string' ? payload.fut_sha256 : null;
      const futNombre =
        typeof payload.fut_nombre === 'string' && payload.fut_nombre.trim()
          ? payload.fut_nombre.trim()
          : `FUT_${cut}.pdf`;

      const adjuntosSubidosS3 = Array.isArray(payload.adjuntos_s3)
        ? (payload.adjuntos_s3 as Array<Record<string, unknown>>)
            .filter((item) => typeof item?.key === 'string' && Boolean((item.key as string).trim()))
            .map((item, idx) => ({
              bucket: typeof item.bucket === 'string' ? item.bucket : null,
              key: String(item.key),
              sha256: typeof item.sha256 === 'string' ? item.sha256 : null,
              filename:
                typeof item.filename === 'string' && item.filename.trim()
                  ? item.filename.trim()
                  : `Anexo_${idx + 1}_${cut}.pdf`,
            }))
        : [];

      const adjuntosS3Lista = [
        ...(futS3Key
          ? [{ bucket: futS3Bucket, key: futS3Key, sha256: futSha256, filename: futNombre }]
          : []),
        ...(cargoS3Key && cargoS3Key !== futS3Key
          ? [
              {
                bucket: cargoS3Bucket,
                key: cargoS3Key,
                sha256: cargoSha256,
                filename: `Cargo_Mesa_Digital_${cut}.pdf`,
              },
            ]
          : []),
        ...adjuntosSubidosS3,
      ];

      const etiquetaResponsable = responsableReceptor
        ? `${responsableReceptor} (${areaNombre})`
        : areaNombre;
      const nombresDocsCorreo = adjuntosS3Lista.map((a) => a.filename);
      const listaDocsTexto =
        nombresDocsCorreo.length > 0
          ? `Documentos adjuntos en este correo:\n${nombresDocsCorreo.map((n) => ` - ${n}`).join('\n')}\n`
          : '';
      const listaDocsHtml =
        nombresDocsCorreo.length > 0
          ? `<p style="margin-bottom:4px;"><strong>Documentos adjuntos en este correo:</strong></p>` +
            `<ul style="margin-top:0;padding-left:18px;">${nombresDocsCorreo.map((n) => `<li>${escaparHtml(n)}</li>`).join('')}</ul>`
          : '';

      if (correo) {
        await this.entregaService.enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:cargo_ciudadano`,
          expedienteId,
          tipoCorreo: 'CARGO_RADICACION',
          correoDestino: correo,
          subject: `IESTP Suiza — FUT con Sello Digital de Cargo (${cut})`,
          text:
            `Estimado(a) ${solicitanteNombre},\n\n` +
            `Su trámite ha sido registrado formalmente mediante Mesa de Partes Digital.\n` +
            `CUT: ${cut}\n` +
            `N.º de Orden de Cargo: ${codigoCargo}\n` +
            `Procedimiento: ${procNombre}\n` +
            `Asunto / Petitorio: ${asuntoExp}\n` +
            `Unidad receptora: ${areaRecepcionNombre}\n` +
            `Área responsable de atención: ${areaNombre}\n` +
            `Responsable asignado: ${etiquetaResponsable}\n` +
            `${listaDocsTexto}` +
            `Seguimiento en línea: ${urlConsulta}\n`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:620px;color:#0f172a;line-height:1.5;">` +
            `<h2 style="color:#1e3a8a;margin-bottom:8px;">FUT con Sello Digital de Cargo — ${escaparHtml(cut)}</h2>` +
            `<p>Estimado(a) <strong>${escaparHtml(solicitanteNombre)}</strong>, su expediente ingresó correctamente por Mesa de Partes Digital del IESTP &quot;Suiza&quot;. Adjuntamos su FUT sellado digitalmente y los anexos presentados.</p>` +
            `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:13px;">` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;width:38%;"><strong>Expediente (CUT)</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;font-family:monospace;"><strong>${escaparHtml(cut)}</strong></td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Orden de Cargo</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;font-family:monospace;">${escaparHtml(codigoCargo)}</td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Procedimiento</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;">${escaparHtml(procNombre)}</td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Asunto / FUT</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;">${escaparHtml(asuntoExp)}</td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Área que llevará su trámite</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;">${escaparHtml(areaNombre)}</td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Responsable asignado</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;"><strong>${escaparHtml(etiquetaResponsable)}</strong></td></tr>` +
            `</table>` +
            `${listaDocsHtml}` +
            `<p style="margin:16px 0;"><a href="${urlConsulta}" style="background:#0369a1;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;">Seguimiento del Expediente</a></p>` +
            `</div>`,
          adjuntosS3: adjuntosS3Lista,
        }).catch(() => undefined);
      }

      const rawCorreosArea = Array.isArray(payload.correos_area_receptora)
        ? (payload.correos_area_receptora as unknown[]).filter(
            (c): c is string => typeof c === 'string' && c.includes('@'),
          )
        : [];
      const areaDestinoId = typeof payload.area_destino_id === 'string' ? payload.area_destino_id : null;
      if (rawCorreosArea.length === 0 && areaDestinoId) {
        const opRes = await this.pool
          .query<{ correo: string }>(
            `SELECT DISTINCT cu.correo
               FROM sigd_org.usuario_rol ur
               JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario AND cu.activo = true
              WHERE ur.area_id = $1::uuid
                AND ur.vigente_hasta IS NULL
                AND cu.correo IS NOT NULL
              LIMIT 5`,
            [areaDestinoId],
          )
          .catch(() => ({ rows: [] as Array<{ correo: string }> }));
        for (const r of opRes.rows) {
          if (r.correo) rawCorreosArea.push(r.correo);
        }
      }
      const correosUnicosArea = Array.from(new Set(rawCorreosArea.map((c) => c.trim().toLowerCase())));
      for (const correoOp of correosUnicosArea) {
        await this.entregaService.enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:orden_cargo_area:${correoOp}`,
          expedienteId,
          tipoCorreo: 'ALERTA_ORDEN_CARGO',
          correoDestino: correoOp,
          subject: `[SIGD Orden de Cargo] Nuevo ingreso ${cut} (${codigoCargo}) -> ${areaNombre}`,
          text:
            `Se ha registrado un nuevo ingreso documentario asignado para recepción/atención en ${areaNombre}.\n` +
            `CUT: ${cut}\n` +
            `Orden de Cargo: ${codigoCargo}\n` +
            `Solicitante: ${solicitanteNombre}\n` +
            `Procedimiento: ${procNombre}\n` +
            `Asunto / FUT: ${asuntoExp}\n`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
            `<h2 style="color:#0f766e;">Orden de Cargo de Ingreso — ${codigoCargo}</h2>` +
            `<p><strong>CUT:</strong> <span style="font-family:monospace;">${cut}</span></p>` +
            `<p><strong>Unidad receptora:</strong> ${areaNombre}</p>` +
            `<p><strong>Solicitante:</strong> ${solicitanteNombre}</p>` +
            `<p><strong>Procedimiento:</strong> ${procNombre}</p>` +
            `<p><strong>Sumilla / FUT:</strong> ${asuntoExp}</p>` +
            `</div>`,
        }).catch(() => undefined);
      }
      return;
    }

    if (esPagoConfirmado && expedienteId && correo) {
      const ordenPagoId =
        typeof payload.ordenPagoId === 'string'
          ? payload.ordenPagoId
          : typeof payload.orden_pago_id === 'string'
            ? payload.orden_pago_id
            : null;
      const codigoPagoPayload =
        typeof payload.codigoPago === 'string'
          ? payload.codigoPago
          : typeof payload.codigo_pago === 'string'
            ? payload.codigo_pago
            : null;
      const codigoRecibo =
        typeof payload.codigoRecibo === 'string' && payload.codigoRecibo.trim()
          ? payload.codigoRecibo.trim()
          : typeof payload.codigo_recibo === 'string' && payload.codigo_recibo.trim()
            ? payload.codigo_recibo.trim()
            : codigoPagoPayload || 'BOLETA-SIGD';
      const montoParsed = Number(payload.monto ?? 0);
      const montoNum = Number.isFinite(montoParsed) ? montoParsed : 0;
      const metodoPago =
        typeof payload.metodoPago === 'string' && payload.metodoPago.trim()
          ? payload.metodoPago.trim()
          : typeof payload.metodo_pago === 'string' && payload.metodo_pago.trim()
            ? payload.metodo_pago.trim()
            : 'VENTANILLA';
      const fechaPagoRaw =
        typeof payload.fechaPago === 'string'
          ? payload.fechaPago
          : typeof payload.fecha_pago === 'string'
            ? payload.fecha_pago
            : null;

      const expInfoRes = await this.pool
        .query<{
          cut: string | null;
          solicitante_nombre: string | null;
          procedimiento_tupa: string | null;
          codigo_orden_pago: string | null;
        }>(
          `SELECT e.codigo_expediente AS cut,
                  COALESCE(pn.nombre_completo, CONCAT_WS(' ', pn.nombres, pn.apellidos), 'Administrado(a)') AS solicitante_nombre,
                  op.concepto AS procedimiento_tupa,
                  op.codigo_pago AS codigo_orden_pago
             FROM sigd_tra.expediente e
        LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
        LEFT JOIN sigd_tes.orden_pago op ON op.orden_pago_id = $2::uuid
            WHERE e.expediente_id = $1::uuid
            LIMIT 1`,
          [expedienteId, ordenPagoId],
        )
        .catch(() => ({
          rows: [] as Array<{
            cut: string | null;
            solicitante_nombre: string | null;
            procedimiento_tupa: string | null;
            codigo_orden_pago: string | null;
          }>,
        }));

      const expInfo = expInfoRes.rows[0];
      const cutResuelto = cut ?? expInfo?.cut ?? expedienteId;
      const solicitanteNombre = expInfo?.solicitante_nombre?.trim() || 'Administrado(a)';
      const procNombre = expInfo?.procedimiento_tupa?.trim() || 'Trámite Administrativo TUPA';
      const codigoPagoFinal = codigoPagoPayload ?? expInfo?.codigo_orden_pago ?? null;
      const urlConsulta = `${frontendUrl}/consulta/${encodeURIComponent(cutResuelto)}`;

      const adjuntosPagoS3: Array<{
        bucket?: string | null;
        key: string;
        sha256?: string | null;
        filename: string;
      }> = [];

      const futRes = await this.pool
        .query<{
          documento_adjunto_id: string;
          nombre_archivo: string;
          s3_bucket: string | null;
          s3_key: string;
          sha256: string | null;
          tipo_documental_id: string | null;
          subido_por: string | null;
        }>(
          `SELECT documento_adjunto_id, nombre_archivo, s3_bucket, s3_key, sha256, tipo_documental_id, subido_por
             FROM sigd_doc.documento_adjunto
            WHERE expediente_tra_id = $1::uuid
              AND (nombre_archivo ILIKE 'FUT_CARGO_%' OR nombre_archivo ILIKE 'FUT_%')
            ORDER BY creado_en DESC
            LIMIT 1`,
          [expedienteId],
        )
        .catch(() => ({ rows: [] }));

      const futRow = futRes.rows[0];
      if (futRow?.s3_key) {
        try {
          const originalBuf = await this.entregaService.obtenerBufferPdfS3(
            futRow.s3_bucket,
            futRow.s3_key,
            futRow.sha256,
          );
          if (originalBuf) {
            const futPagadoBuf = await estamparSelloPagoVerificadoEnFutPdf(originalBuf, {
              codigoRecibo,
              codigoPago: codigoPagoFinal,
              monto: montoNum,
              metodoPago,
              fechaPago: fechaPagoRaw,
            });
            const s3KeyPagado = `expedientes/${expedienteId}/cargos/fut-cargo-pagado-${crypto.randomUUID()}.pdf`;
            const targetBucket = (futRow.s3_bucket ?? '').trim() || this.storageService.canonicalBucket;
            const verificadoPagado = await this.storageService.subirDocumentoPdf({
              s3Key: s3KeyPagado,
              buffer: futPagadoBuf,
              bucket: targetBucket,
            });
            const nombrePagado = `FUT_CARGO_PAGADO_${cutResuelto}.pdf`;

            await this.pool
              .query(
                `INSERT INTO sigd_doc.documento_adjunto (
                   documento_adjunto_id, expediente_tra_id, tipo_documental_id, nombre_archivo,
                   s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por, creado_en
                 ) VALUES (
                   gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'application/pdf', $8, $9::uuid, now()
                 );`,
                [
                  expedienteId,
                  futRow.tipo_documental_id,
                  nombrePagado,
                  verificadoPagado.s3Bucket,
                  verificadoPagado.s3Key,
                  verificadoPagado.sha256,
                  verificadoPagado.tamanoBytes,
                  verificadoPagado.magicBytes,
                  futRow.subido_por,
                ],
              )
              .catch(() => undefined);

            adjuntosPagoS3.push({
              bucket: verificadoPagado.s3Bucket,
              key: verificadoPagado.s3Key,
              sha256: verificadoPagado.sha256,
              filename: nombrePagado,
            });
          }
        } catch (errStamp) {
          console.warn(`[OUTBOX_EMAIL] No se pudo estampar sello de pago en FUT ${cutResuelto}:`, errStamp);
        }
      }

      await this.entregaService
        .enviarCorreoAvisoProcesal({
          idempotencyKey: `outbox:${evento.id_evento}:fut_pago_verificado`,
          expedienteId,
          tipoCorreo: 'CARGO_RADICACION',
          correoDestino: correo,
          subject: `IESTP Suiza — Pago Verificado (${codigoRecibo}) y FUT Sellado (${cutResuelto})`,
          text:
            `Estimado(a) ${solicitanteNombre},\n\n` +
            `Tesorería del IESTP "Suiza" ha confirmado el pago de su trámite.\n` +
            `CUT: ${cutResuelto}\n` +
            `Boleta N.°: ${codigoRecibo}\n` +
            `Procedimiento: ${procNombre}\n` +
            `Monto: S/ ${montoNum.toFixed(2)}\n` +
            `Método de pago: ${metodoPago}\n` +
            (adjuntosPagoS3.length > 0
              ? `Se adjunta su Formulario Único de Trámite (FUT) actualizado con el Sello Digital de Pago Verificado (${adjuntosPagoS3[0].filename}).\n`
              : '') +
            `Seguimiento en línea: ${urlConsulta}\n`,
          html:
            `<div style="font-family:Arial,sans-serif;max-width:620px;color:#0f172a;line-height:1.5;">` +
            `<h2 style="color:#047857;margin-bottom:8px;">Pago Verificado y FUT Sellado — ${escaparHtml(cutResuelto)}</h2>` +
            `<p>Estimado(a) <strong>${escaparHtml(solicitanteNombre)}</strong>, Tesorería del IESTP &quot;Suiza&quot; ha verificado el pago correspondiente a su expediente.</p>` +
            `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:13px;">` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;width:38%;"><strong>Expediente (CUT)</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;font-family:monospace;"><strong>${escaparHtml(cutResuelto)}</strong></td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Boleta N.°</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;font-family:monospace;"><strong>${escaparHtml(codigoRecibo)}</strong></td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Procedimiento</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;">${escaparHtml(procNombre)}</td></tr>` +
            `<tr><td style="padding:6px 8px;border:1px solid #e2e8f0;background:#f8fafc;"><strong>Monto confirmado</strong></td><td style="padding:6px 8px;border:1px solid #e2e8f0;">S/ ${montoNum.toFixed(2)} (${escaparHtml(metodoPago)})</td></tr>` +
            `</table>` +
            (adjuntosPagoS3.length > 0
              ? `<p style="font-size:13px;">Se adjunta el documento actualizado: <strong>${escaparHtml(adjuntosPagoS3[0].filename)}</strong> con el sello digital de Tesorería.</p>`
              : '') +
            `<p style="margin:16px 0;"><a href="${urlConsulta}" style="background:#047857;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;">Seguimiento del Expediente</a></p>` +
            `</div>`,
          adjuntosS3: adjuntosPagoS3.length > 0 ? adjuntosPagoS3 : undefined,
        })
        .catch(() => undefined);
    }
  }
}

export interface ResumenDespacho {
  destinos: string[];
  omitidos: string[];
}

export interface OpcionesDespachador {
  destinos: DestinoNotificacion[];
  onFallo?: (destino: string, error: unknown) => void;
}

/**
 * Despachador compuesto: entrega a todos los destinos y propaga el primer fallo
 * para que el OutboxWorker reintente con backoff exponencial y, agotados los
 * intentos, marque el evento como `FALLIDO` (dead-letter). Ningún destino puede
 * perder un evento en silencio.
 */
export class DespachadorNotificaciones {
  private readonly destinos: DestinoNotificacion[];

  constructor(opciones: OpcionesDespachador | DestinoNotificacion[]) {
    this.destinos = Array.isArray(opciones) ? opciones : opciones.destinos;
  }

  nombres(): string[] {
    return this.destinos.map((d) => d.nombre);
  }

  async despachar(evento: EventoPendiente): Promise<ResumenDespacho> {
    const errores: unknown[] = [];

    for (const destino of this.destinos) {
      try {
        await destino.despachar(evento);
      } catch (error) {
        errores.push(error);
        console.error(`[OUTBOX] Destino ${destino.nombre} falló para ${evento.id_evento}:`, error);
      }
    }

    if (errores.length > 0) {
      throw errores[0];
    }

    return { destinos: this.nombres(), omitidos: [] };
  }
}

export function crearDespachadorPorDefecto(
  bus: BusSse,
  pool: Pool,
  bridge?: BridgeNotificacion | null,
): DespachadorNotificaciones {
  return new DespachadorNotificaciones([
    new DestinoSse(bus, bridge),
    new DestinoCasilla(pool),
    new DestinoEmail(pool),
  ]);
}