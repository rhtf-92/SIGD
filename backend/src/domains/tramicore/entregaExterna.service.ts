import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { generarUrlPresigned } from '../../core/storage/s3-storage.service.js';
import {
  SmtpService,
  smtpEstaConfigurado,
  type AdjuntoCorreo,
} from '../../core/notifications/smtp.service.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { obtenerUrlBasePublica } from '../../shared/urlPublica.js';

export type ModalidadEntrega = 'CASILLA_CUENTA' | 'DIGITAL_EMAIL' | 'RECOJO_PRESENCIAL';

export class EnlaceCaducadoError extends Error {
  readonly statusCode = 410;
  readonly code = 'ENLACE_CADUCADO';
  constructor(message = 'El enlace de descarga ha caducado o fue revocado.') {
    super(message);
    this.name = 'EnlaceCaducadoError';
  }
}

function sha256Hex(valor: string): string {
  return crypto.createHash('sha256').update(valor, 'utf8').digest('hex');
}

function compararSha256Seguro(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function frontendBaseUrl(): string {
  return obtenerUrlBasePublica('http://localhost:5173');
}

function generarCodigoRecojo(): string {
  const bloqueA = crypto.randomBytes(2).toString('hex').toUpperCase();
  const bloqueB = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `REC-SUIZA-${bloqueA}-${bloqueB}`;
}

export interface ResultadoVerificacionCorreoSolicitud {
  verificacionId: string;
  correo: string;
  estadoEnvio: 'ACEPTADO_SMTP' | 'NO_CONFIGURADO' | 'FALLIDO';
  smtpAceptado: boolean;
  expiraEnMinutos: number;
  mensaje: string;
}

export interface TicketRecojoDto {
  ticketId: string;
  expedienteId: string;
  cut: string;
  codigoRecojo: string;
  tipoDocumento: string;
  unidadResponsable: string;
  fechaDisponibilidad: string;
  fechaEmision: string;
  instrucciones: string;
  estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
  fechaEntrega: string | null;
  receptorTipo: string | null;
  evidenciaRecepcion: string | null;
  cartaPoderReferencia?: string | null;
  motivoEstado?: string | null;
  ticketReemplazaId?: string | null;
  qrUrlConsulta: string;
}

export interface EventoAuditoriaTicketDto {
  auditoriaId: string;
  ticketId: string;
  accion: string;
  codigoRecojo: string;
  motivo: string | null;
  actorNombre: string | null;
  registradoEn: string;
  detalles: Record<string, unknown>;
}

export class EntregaExternaService {
  private readonly pool: Pool;
  private readonly smtpService: SmtpService;
  private readonly s3Client?: S3Client;

  constructor(pool: Pool, smtpService?: SmtpService, s3Client?: S3Client) {
    this.pool = pool;
    this.smtpService = smtpService ?? new SmtpService();
    this.s3Client =
      s3Client ??
      (process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test'
        ? (() => {
            const cfg = obtenerConfiguracionS3();
            return new S3Client({
              endpoint: cfg.endpoint,
              region: cfg.region,
              credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
              forcePathStyle: cfg.forcePathStyle,
            });
          })()
        : undefined);
  }

  private async verificarPdfEnMinio(
    s3Bucket: string | null | undefined,
    s3Key: string | null | undefined,
  ): Promise<{ existe: boolean; tamanoBytes: number | null; s3Bucket: string; s3Key: string }> {
    const keyLimpia = (s3Key ?? '').trim().replace(/^\/+/, '');
    const cfg = obtenerConfiguracionS3();
    const bucket = (s3Bucket ?? '').trim() || cfg.bucket;

    if (!keyLimpia || keyLimpia.startsWith('expedientes/')) {
      return { existe: false, tamanoBytes: null, s3Bucket: bucket, s3Key: keyLimpia };
    }

    if (!this.s3Client) {
      return { existe: false, tamanoBytes: null, s3Bucket: bucket, s3Key: keyLimpia };
    }

    try {
      const head = await this.s3Client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: keyLimpia }),
      );
      const size = typeof head.ContentLength === 'number' ? head.ContentLength : null;
      return { existe: size === null || size > 0, tamanoBytes: size, s3Bucket: bucket, s3Key: keyLimpia };
    } catch {
      return { existe: false, tamanoBytes: null, s3Bucket: bucket, s3Key: keyLimpia };
    }
  }

  private async descargarBufferPdfMinio(
    bucket: string,
    key: string,
    sha256Esperado?: string | null,
  ): Promise<Buffer | null> {
    if (!this.s3Client || !key) return null;
    try {
      const obj = await this.s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!obj.Body) return null;
      const bytes = await obj.Body.transformToByteArray();
      const buffer = Buffer.from(bytes);
      if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) return null;
      if (sha256Esperado) {
        const actual = crypto.createHash('sha256').update(buffer).digest('hex');
        if (actual.toLowerCase() !== sha256Esperado.trim().toLowerCase()) {
          return null;
        }
      }
      return buffer;
    } catch {
      return null;
    }
  }

  async solicitarVerificacionCorreo(params: {
    correo: string;
    documentoIdentidad: string;
  }): Promise<ResultadoVerificacionCorreoSolicitud> {
    const correo = params.correo.trim().toLowerCase();
    const documento = params.documentoIdentidad.trim().replace(/[-\s]/g, '');

    if (!correo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      throw new ValidationError({
        invalidParams: [{ name: 'correo', reason: 'Correo electrónico inválido.' }],
      });
    }
    if (!documento || documento.length < 8) {
      throw new ValidationError({
        invalidParams: [{ name: 'documentoIdentidad', reason: 'Documento de identidad inválido.' }],
      });
    }

    const verificacionId = crypto.randomUUID();
    const codigoOtp = String(crypto.randomInt(100000, 1000000));
    const codigoHash = sha256Hex(`${verificacionId}:${codigoOtp}`);

    await this.pool.query(
      `INSERT INTO sigd_tra.verificacion_correo_contacto (
         verificacion_id, correo, documento_identidad, codigo_hash, expira_en
       ) VALUES ($1::uuid, $2, $3, $4, now() + interval '15 minutes')`,
      [verificacionId, correo, documento, codigoHash],
    );

    const idemKey = `verif:${verificacionId}:contacto`;
    await this.pool.query(
      `INSERT INTO sigd_tra.entrega_registro_envio (
         idempotency_key, verificacion_id, tipo_correo, correo_destino, estado_envio, intentos
       ) VALUES ($1, $2::uuid, 'VERIFICACION_CONTACTO', $3, 'PENDIENTE', 1)`,
      [idemKey, verificacionId, correo],
    );

    const resultado = await this.smtpService.enviarCorreo({
      to: correo,
      subject: 'IESTP Suiza — Código de verificación para entrega digital',
      text:
        `Estimado(a) administrado(a),\n\n` +
        `Su código temporal para verificar el correo de recepción de resultados en Mesa de Partes Digital del IESTP «Suiza» es:\n\n` +
        `    ${codigoOtp}\n\n` +
        `Vigencia: 15 minutos.\n` +
        `Si usted no solicitó este código, ignore este mensaje.\n`,
      html:
        `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">` +
        `<h2 style="color:#1e3a8a;margin-bottom:8px;">IESTP «Suiza» — Verificación de correo</h2>` +
        `<p>Use el siguiente código temporal para validar su correo electrónico antes de registrar su trámite:</p>` +
        `<div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:16px;text-align:center;font-size:26px;font-weight:700;letter-spacing:6px;margin:16px 0;">${codigoOtp}</div>` +
        `<p style="font-size:12px;color:#475569;">El código vence en 15 minutos. No comparta este código con terceros.</p>` +
        `</div>`,
    });

    if (resultado.status === 'ACEPTADO_SMTP') {
      await this.pool.query(
        `UPDATE sigd_tra.entrega_registro_envio
            SET estado_envio = 'ACEPTADO_SMTP',
                smtp_message_id = $2,
                enviado_en = now(),
                actualizado_en = now()
          WHERE idempotency_key = $1`,
        [idemKey, resultado.messageId],
      );
      return {
        verificacionId,
        correo,
        estadoEnvio: 'ACEPTADO_SMTP',
        smtpAceptado: true,
        expiraEnMinutos: 15,
        mensaje: 'Código temporal enviado a su correo electrónico. Revise su bandeja de entrada o spam.',
      };
    }

    const estadoError = resultado.status === 'NO_CONFIGURADO' ? 'NO_CONFIGURADO' : 'FALLIDO';
    await this.pool.query(
      `UPDATE sigd_tra.entrega_registro_envio
          SET estado_envio = $2,
              ultimo_error = $3,
              actualizado_en = now()
        WHERE idempotency_key = $1`,
      [idemKey, estadoError, resultado.error],
    );

    return {
      verificacionId,
      correo,
      estadoEnvio: estadoError,
      smtpAceptado: false,
      expiraEnMinutos: 15,
      mensaje:
        resultado.status === 'NO_CONFIGURADO'
          ? 'El servicio de correo SMTP institucional no se encuentra configurado en este entorno. Puede seleccionar Recojo Presencial mediante ticket.'
          : 'No se pudo entregar el correo de verificación a través del servidor SMTP. Verifique la dirección ingresada o utilice Recojo Presencial.',
    };
  }

  async confirmarVerificacionCorreo(params: {
    verificacionId: string;
    correo: string;
    documentoIdentidad: string;
    codigo: string;
  }): Promise<{ verificado: true; verificacionId: string; correo: string; tokenVerificacion: string }> {
    const correo = params.correo.trim().toLowerCase();
    const documento = params.documentoIdentidad.trim().replace(/[-\s]/g, '');
    const codigo = params.codigo.trim();

    const res = await this.pool.query<{
      verificacion_id: string;
      correo: string;
      documento_identidad: string;
      codigo_hash: string;
      intentos: number;
      max_intentos: number;
      expira_en: Date;
      verificado_en: Date | null;
    }>(
      `SELECT verificacion_id, correo, documento_identidad, codigo_hash,
              intentos, max_intentos, expira_en, verificado_en
         FROM sigd_tra.verificacion_correo_contacto
        WHERE verificacion_id = $1::uuid`,
      [params.verificacionId],
    );

    const row = res.rows[0];
    if (!row || row.correo !== correo || row.documento_identidad !== documento) {
      throw new NotFoundError({ detail: 'Solicitud de verificación de correo no encontrada.' });
    }

    if (new Date(row.expira_en).getTime() <= Date.now()) {
      throw new ValidationError({
        invalidParams: [{ name: 'codigo', reason: 'El código de verificación expiró. Solicite uno nuevo.' }],
      });
    }

    if (row.intentos >= row.max_intentos) {
      throw new ConflictError({
        code: 'MAX_INTENTOS_VERIFICACION',
        message: 'Se superó el máximo de intentos permitidos. Solicite un nuevo código.',
      });
    }

    const hashIngresado = sha256Hex(`${row.verificacion_id}:${codigo}`);
    if (!compararSha256Seguro(hashIngresado, row.codigo_hash)) {
      await this.pool.query(
        `UPDATE sigd_tra.verificacion_correo_contacto
            SET intentos = intentos + 1
          WHERE verificacion_id = $1::uuid`,
        [row.verificacion_id],
      );
      throw new ValidationError({
        invalidParams: [{ name: 'codigo', reason: 'Código de verificación incorrecto.' }],
      });
    }

    const tokenVerificacion = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(tokenVerificacion);

    await this.pool.query(
      `UPDATE sigd_tra.verificacion_correo_contacto
          SET verificado_en = COALESCE(verificado_en, now()),
              token_verificacion_hash = $2,
              token_expira_en = now() + interval '60 minutes'
        WHERE verificacion_id = $1::uuid`,
      [row.verificacion_id, tokenHash],
    );

    return {
      verificado: true,
      verificacionId: row.verificacion_id,
      correo: row.correo,
      tokenVerificacion,
    };
  }

  async registrarModalidadRadicacion(
    cliente: PoolClient,
    params: {
      expedienteId: string;
      idUsuarioCreador?: string | null;
      correoDeclarado: string;
      documentoIdentidad: string;
      modalidadSolicitada?: ModalidadEntrega;
      verificacionCorreoId?: string;
      tokenVerificacionCorreo?: string;
    },
  ): Promise<{ modalidad: ModalidadEntrega; correoVerificado: boolean }> {
    const correo = (params.correoDeclarado ?? '').trim().toLowerCase();
    const correoPersistir = correo || null;
    const doc = (params.documentoIdentidad ?? '').trim().replace(/[-\s]/g, '');

    let modalidad: ModalidadEntrega =
      params.modalidadSolicitada ?? (params.idUsuarioCreador ? 'CASILLA_CUENTA' : 'RECOJO_PRESENCIAL');

    if (!params.idUsuarioCreador && modalidad === 'CASILLA_CUENTA') {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'modalidadEntrega',
            reason:
              'Los trámites sin cuenta SIGD deben elegir entrega por correo verificado (DIGITAL_EMAIL) o recojo presencial (RECOJO_PRESENCIAL).',
          },
        ],
      });
    }

    let correoVerificado = false;
    let verificacionIdPersistir: string | null = null;

    if (modalidad === 'DIGITAL_EMAIL') {
      if (!correo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'correo',
              reason: 'Para entrega DIGITAL_EMAIL debe proporcionar un correo electrónico válido.',
            },
          ],
        });
      }
      if (!params.verificacionCorreoId || !params.tokenVerificacionCorreo) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'verificacionCorreoId',
              reason: 'Para entrega DIGITAL_EMAIL debe verificar primero la titularidad de su correo mediante código temporal.',
            },
          ],
        });
      }

      const verifRes = await cliente.query<{
        verificacion_id: string;
        correo: string;
        documento_identidad: string;
        verificado_en: Date | null;
        token_verificacion_hash: string | null;
        token_expira_en: Date | null;
      }>(
        `SELECT verificacion_id, correo, documento_identidad, verificado_en,
                token_verificacion_hash, token_expira_en
           FROM sigd_tra.verificacion_correo_contacto
          WHERE verificacion_id = $1::uuid`,
        [params.verificacionCorreoId],
      );

      const verif = verifRes.rows[0];
      const tokenHashIngresado = sha256Hex(params.tokenVerificacionCorreo.trim());

      if (
        !verif ||
        !verif.verificado_en ||
        !verif.token_verificacion_hash ||
        !verif.token_expira_en ||
        new Date(verif.token_expira_en).getTime() <= Date.now() ||
        verif.correo !== correo ||
        verif.documento_identidad !== doc ||
        !compararSha256Seguro(tokenHashIngresado, verif.token_verificacion_hash)
      ) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'tokenVerificacionCorreo',
              reason: 'La verificación del correo no es válida, ha expirado o no corresponde al documento ingresado.',
            },
          ],
        });
      }

      correoVerificado = true;
      verificacionIdPersistir = verif.verificacion_id;
    }

    await cliente.query(
      `INSERT INTO sigd_tra.expediente_entrega_configuracion (
         expediente_id, modalidad, correo_destino, correo_verificado, verificacion_id, autorizado_por
       ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, 'RADICACION_TITULAR')
       ON CONFLICT (expediente_id) DO NOTHING`,
      [params.expedienteId, modalidad, correoPersistir, correoVerificado, verificacionIdPersistir],
    );

    return { modalidad, correoVerificado };
  }

  /**
   * Cambio explícito y autorizado de modalidad o destinatario de un expediente ya radicado.
   * Nunca permite modificar el destinatario sin nueva verificación y autorización formal.
   */
  async actualizarModalidadConAutorizacion(params: {
    expedienteId: string;
    modalidad: ModalidadEntrega;
    correoDestino?: string;
    verificacionCorreoId?: string;
    tokenVerificacionCorreo?: string;
    autorizadoPor: string;
  }): Promise<{ modalidad: ModalidadEntrega; correoVerificado: boolean }> {
    const expRes = await this.pool.query<{
      numero_documento: string;
      solicitante_id: string;
      id_usuario_creador: string | null;
    }>(
      `SELECT p.id_documento AS numero_documento, e.solicitante_id, e.id_usuario_creador
         FROM sigd_tra.expediente e
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
        WHERE e.expediente_id = $1::uuid`,
      [params.expedienteId],
    );
    const exp = expRes.rows[0];
    if (!exp) {
      throw new NotFoundError({ detail: 'Expediente no encontrado.' });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      let correoVerificado = false;
      let verificacionId: string | null = null;
      let correoNorm = params.correoDestino?.trim().toLowerCase() || null;

      if (params.modalidad === 'CASILLA_CUENTA') {
        const cuentaRes = await cliente.query<{ id_usuario: string; correo: string | null }>(
          `SELECT cu.id_usuario::text AS id_usuario, cu.correo
             FROM sigd_auth.cuenta_usuario cu
            WHERE cu.id_persona = $1::uuid
              AND cu.activo = TRUE
              AND cu.estado_cuenta = 'ACTIVA'
              AND cu.condicion_actor = 'EXTERNO'
              AND (
                cu.id_usuario = $2::uuid
                OR EXISTS (
                  SELECT 1
                    FROM sigd_tra.solicitud_vinculacion_expediente sv
                   WHERE sv.expediente_id = $3::uuid
                     AND sv.id_usuario = cu.id_usuario
                     AND sv.estado = 'APROBADA'
                )
              )
            LIMIT 1`,
          [exp.solicitante_id, exp.id_usuario_creador, params.expedienteId],
        );
        const cuenta = cuentaRes.rows[0];
        if (!cuenta) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'modalidad',
                reason:
                  'Solo puede configurar entrega por Casilla Electrónica cuando el expediente está vinculado formalmente a una cuenta ciudadana activa.',
              },
            ],
          });
        }
        correoNorm = cuenta.correo?.trim().toLowerCase() || correoNorm;
      }

      if (params.modalidad === 'DIGITAL_EMAIL') {
        if (!correoNorm || !params.verificacionCorreoId || !params.tokenVerificacionCorreo) {
          throw new ValidationError({
            invalidParams: [
              {
                name: 'correoDestino',
                reason: 'Cambiar la entrega a correo digital requiere validar el nuevo correo con código temporal.',
              },
            ],
          });
        }
        const verifRes = await cliente.query<{
          verificacion_id: string;
          correo: string;
          documento_identidad: string;
          verificado_en: Date | null;
          token_verificacion_hash: string | null;
          token_expira_en: Date | null;
        }>(
          `SELECT verificacion_id, correo, documento_identidad, verificado_en, token_verificacion_hash, token_expira_en
             FROM sigd_tra.verificacion_correo_contacto
            WHERE verificacion_id = $1::uuid`,
          [params.verificacionCorreoId],
        );
        const verif = verifRes.rows[0];
        if (
          !verif ||
          !verif.verificado_en ||
          !verif.token_verificacion_hash ||
          !verif.token_expira_en ||
          new Date(verif.token_expira_en).getTime() <= Date.now() ||
          verif.correo !== correoNorm ||
          verif.documento_identidad !== exp.numero_documento ||
          !compararSha256Seguro(sha256Hex(params.tokenVerificacionCorreo), verif.token_verificacion_hash)
        ) {
          throw new ForbiddenError({
            detail: 'La verificación del nuevo destinatario no es válida o no pertenece al titular del expediente.',
          });
        }
        correoVerificado = true;
        verificacionId = verif.verificacion_id;
      }

      // Revocar enlaces temporales previos cuando cambia la modalidad o destinatario
      await cliente.query(
        `UPDATE sigd_tra.entrega_enlace_temporal
            SET revocada_en = COALESCE(revocada_en, now())
          WHERE expediente_id = $1::uuid AND revocada_en IS NULL`,
        [params.expedienteId],
      );

      await cliente.query(
        `INSERT INTO sigd_tra.expediente_entrega_configuracion (
           expediente_id, modalidad, correo_destino, correo_verificado, verificacion_id, autorizado_por, autorizado_en, actualizado_en
         ) VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6, now(), now())
         ON CONFLICT (expediente_id) DO UPDATE
           SET modalidad = EXCLUDED.modalidad,
               correo_destino = COALESCE(EXCLUDED.correo_destino, sigd_tra.expediente_entrega_configuracion.correo_destino),
               correo_verificado = EXCLUDED.correo_verificado,
               verificacion_id = EXCLUDED.verificacion_id,
               autorizado_por = EXCLUDED.autorizado_por,
               autorizado_en = now(),
               actualizado_en = now()`,
        [params.expedienteId, params.modalidad, correoNorm, correoVerificado, verificacionId, params.autorizadoPor],
      );

      await cliente.query('COMMIT');
      return { modalidad: params.modalidad, correoVerificado };
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  private mapearTicketDto(t: any, cut: string): TicketRecojoDto {
    const fechaDisp = new Date(t.fecha_disponibilidad).toISOString();
    return {
      ticketId: t.ticket_id,
      expedienteId: t.expediente_id,
      cut,
      codigoRecojo: t.codigo_recojo,
      tipoDocumento: t.tipo_documento,
      unidadResponsable: t.unidad_responsable,
      fechaDisponibilidad: fechaDisp,
      fechaEmision: t.creado_en ? new Date(t.creado_en).toISOString() : fechaDisp,
      instrucciones: t.instrucciones,
      estado: t.estado,
      fechaEntrega: t.fecha_entrega ? new Date(t.fecha_entrega).toISOString() : null,
      receptorTipo: t.receptor_tipo ?? null,
      evidenciaRecepcion: t.evidencia_recepcion ?? null,
      cartaPoderReferencia: t.carta_poder_referencia ?? null,
      motivoEstado: t.motivo_estado ?? null,
      ticketReemplazaId: t.ticket_reemplaza_id ?? null,
      qrUrlConsulta: `${frontendBaseUrl()}/consulta/${encodeURIComponent(cut)}`,
    };
  }

  private async registrarAuditoriaTicket(
    q: { query: Pool['query'] },
    params: {
      ticketId: string;
      expedienteId: string;
      accion: 'EMITIDO' | 'REEMITIDO_POR_PERDIDA' | 'ANULADO' | 'ENTREGADO' | 'INTENTO_DUPLICADO_BLOQUEADO';
      codigoRecojo: string;
      actorUsuarioId?: string | null;
      motivo?: string | null;
      detalles?: Record<string, unknown>;
    },
  ): Promise<void> {
    await q
      .query(
        `INSERT INTO sigd_tra.ticket_recojo_auditoria (
           ticket_id, expediente_id, accion, codigo_recojo, actor_usuario_id, motivo, detalles
         ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7::jsonb)`,
        [
          params.ticketId,
          params.expedienteId,
          params.accion,
          params.codigoRecojo,
          params.actorUsuarioId ?? null,
          params.motivo ?? null,
          JSON.stringify(params.detalles ?? {}),
        ],
      )
      .catch(() => undefined);
  }

  async asegurarTicketPresencial(params: {
    expedienteId: string;
    resolucionId?: string | null;
    tipoDocumento?: string;
    unidadResponsable?: string;
  }): Promise<TicketRecojoDto> {
    const expRes = await this.pool.query<{ codigo_expediente: string }>(
      `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
      [params.expedienteId],
    );
    const cut = expRes.rows[0]?.codigo_expediente ?? params.expedienteId;

    const existente = await this.pool.query<any>(
      `SELECT ticket_id, expediente_id, resolucion_id, codigo_recojo, tipo_documento,
              unidad_responsable, fecha_disponibilidad, instrucciones, estado,
              fecha_entrega, receptor_tipo, evidencia_recepcion, carta_poder_referencia,
              motivo_estado, ticket_reemplaza_id, creado_en
         FROM sigd_tra.ticket_recojo_presencial
        WHERE expediente_id = $1::uuid
          AND estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
        ORDER BY creado_en DESC
        LIMIT 1`,
      [params.expedienteId],
    );

    if (existente.rows[0]) {
      return this.mapearTicketDto(existente.rows[0], cut);
    }

    const codigoRecojo = generarCodigoRecojo();
    const tipoDocumento = params.tipoDocumento || 'Resolución Directoral / Documento Final';
    const unidadResponsable =
      params.unidadResponsable || 'Mesa de Partes / Secretaría Académica — IESTP «Suiza»';
    const instrucciones =
      'Acudir presencialmente con documento de identidad original (DNI/CE) y este código de recojo. ' +
      'Si retira un tercero, presentar carta poder simple firmada por el titular y copia de ambos documentos.';

    const insert = await this.pool.query<any>(
      `INSERT INTO sigd_tra.ticket_recojo_presencial (
         expediente_id, resolucion_id, codigo_recojo, tipo_documento,
         unidad_responsable, fecha_disponibilidad, instrucciones, estado
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, now(), $6, 'DISPONIBLE_RECOJO')
       ON CONFLICT (expediente_id) WHERE estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
       DO UPDATE SET expediente_id = EXCLUDED.expediente_id
       RETURNING ticket_id, expediente_id, codigo_recojo, tipo_documento,
                 unidad_responsable, fecha_disponibilidad, instrucciones, estado,
                 fecha_entrega, receptor_tipo, evidencia_recepcion, carta_poder_referencia,
                 motivo_estado, ticket_reemplaza_id, creado_en`,
      [
        params.expedienteId,
        params.resolucionId ?? null,
        codigoRecojo,
        tipoDocumento,
        unidadResponsable,
        instrucciones,
      ],
    );

    const t = insert.rows[0];
    await this.registrarAuditoriaTicket(this.pool, {
      ticketId: t.ticket_id,
      expedienteId: t.expediente_id,
      accion: 'EMITIDO',
      codigoRecojo: t.codigo_recojo,
      motivo: 'Emisión de ticket para recojo presencial de documento disponible',
      detalles: { tipoDocumento: t.tipo_documento, unidadResponsable: t.unidad_responsable },
    });

    return this.mapearTicketDto(t, cut);
  }

  private async resolverDocumentoFinalParaEntrega(expedienteId: string): Promise<{
    tipoDocumento: 'RESOLUCION' | 'CERTIFICADO';
    resolucionId: string | null;
    documentoId: string | null;
    codigoDocumento: string | null;
    cvd: string | null;
    sha256Firmado: string | null;
    s3Bucket: string | null;
    s3Key: string | null;
  } | null> {
    const docRes = await this.pool.query<{
      resolucion_id: string;
      numero_resolucion: string | null;
      estado: string;
      firma_estado: string | null;
      cvd: string | null;
      sha256_firmado: string | null;
      s3_bucket: string | null;
      s3_key: string | null;
    }>(
      `SELECT r.resolucion_id, r.numero_resolucion, r.estado,
              f.estado AS firma_estado, f.cvd, f.sha256_firmado,
              COALESCE(f.s3_bucket, d.s3_bucket) AS s3_bucket,
              COALESCE(f.s3_key, d.s3_key) AS s3_key
         FROM sigd_doc.resolucion r
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
         LEFT JOIN sigd_doc.documento_adjunto d ON d.documento_adjunto_id = r.resolucion_id
        WHERE r.expediente_tra_id = $1::uuid OR r.expediente_id = $1::uuid
        ORDER BY r.creado_en DESC
        LIMIT 1`,
      [expedienteId],
    );

    const resDoc = docRes.rows[0];
    if (resDoc) {
      if (
        ['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(resDoc.estado) ||
        resDoc.firma_estado !== 'FIRMADO_DIGITALMENTE'
      ) {
        return null;
      }
      return {
        tipoDocumento: 'RESOLUCION',
        resolucionId: resDoc.resolucion_id,
        documentoId: resDoc.resolucion_id,
        codigoDocumento: resDoc.numero_resolucion,
        cvd: resDoc.cvd,
        sha256Firmado: resDoc.sha256_firmado,
        s3Bucket: resDoc.s3_bucket,
        s3Key: resDoc.s3_key,
      };
    }

    const certRes = await this.pool
      .query<{
        codigo_certificado: string | null;
        nombre_tramite: string | null;
        documento_valido: boolean;
        firma_digital_documento_id: string | null;
        firma_digital_cvd: string | null;
        firma_digital_sha256: string | null;
        firma_digital_s3_key: string | null;
        firma_estado: string | null;
        cvd: string | null;
        sha256_firmado: string | null;
        s3_bucket: string | null;
        s3_key: string | null;
      }>(
        `SELECT fc.codigo_certificado,
                fc.nombre_tramite,
                fc.documento_valido,
                fc.firma_digital_documento_id::text,
                fc.firma_digital_cvd,
                fc.firma_digital_sha256,
                fc.firma_digital_s3_key,
                f.estado AS firma_estado,
                COALESCE(f.cvd, fc.firma_digital_cvd) AS cvd,
                COALESCE(f.sha256_firmado, fc.firma_digital_sha256) AS sha256_firmado,
                COALESCE(f.s3_bucket, d.s3_bucket) AS s3_bucket,
                COALESCE(f.s3_key, d.s3_key, fc.firma_digital_s3_key) AS s3_key
           FROM sigd_rut.expediente_flujo_certificado fc
           LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = fc.firma_digital_documento_id
           LEFT JOIN sigd_doc.documento_adjunto d ON d.documento_adjunto_id = fc.firma_digital_documento_id
          WHERE fc.expediente_id = $1::uuid
          LIMIT 1`,
        [expedienteId],
      )
      .catch(() => ({ rows: [] }));

    const cert = certRes.rows[0];
    if (!cert || !cert.documento_valido || cert.firma_estado !== 'FIRMADO_DIGITALMENTE') {
      return null;
    }

    return {
      tipoDocumento: 'CERTIFICADO',
      resolucionId: null,
      documentoId: cert.firma_digital_documento_id,
      codigoDocumento: cert.codigo_certificado ?? cert.nombre_tramite ?? 'Certificado Oficial',
      cvd: cert.cvd,
      sha256Firmado: cert.sha256_firmado,
      s3Bucket: cert.s3_bucket,
      s3Key: cert.s3_key,
    };
  }

  /**
   * Despacho al finalizar un expediente (Fase 3) invocado desde Outbox/DestinoEmail.
   * Valida documento final firmado + presencia física en MinIO antes de enviar o emitir ticket.
   */
  async procesarResultadoFinalParaEntrega(params: {
    idEvento: string;
    expedienteId: string;
    cut: string;
    asunto?: string;
    correoFallback?: string | null;
    adjuntarPdfSiPermitido?: boolean;
  }): Promise<void> {
    // 1. Verificar existencia física y legal de resolución o certificado final firmado
    const doc = await this.resolverDocumentoFinalParaEntrega(params.expedienteId);
    if (!doc) {
      return; // Falta documento resolutivo o certificado final firmado
    }

    const minioVerif = await this.verificarPdfEnMinio(doc.s3Bucket, doc.s3Key);
    const esCertificado = doc.tipoDocumento === 'CERTIFICADO';
    if (!minioVerif.existe) {
      return; // Prohibido enviar aviso/ticket si solo está RESUELTO pero falta el PDF real en MinIO
    }

    // 2. Consultar modalidad elegida y verificada
    const cfgRes = await this.pool.query<{
      modalidad: ModalidadEntrega;
      correo_destino: string | null;
      correo_verificado: boolean;
    }>(
      `SELECT modalidad, correo_destino, correo_verificado
         FROM sigd_tra.expediente_entrega_configuracion
        WHERE expediente_id = $1::uuid`,
      [params.expedienteId],
    );

    const cfg = cfgRes.rows[0];
    if (!cfg) {
      // Expedientes previos sin configuración explícita (p. ej. EXP-2026-000152) no autorizan envío automático por correo
      return;
    }

    // Caso Recojo Presencial: generar ticket con código aleatorio + aviso informativo opcional si hay correo
    if (cfg.modalidad === 'RECOJO_PRESENCIAL') {
      const ticket = await this.asegurarTicketPresencial({
        expedienteId: params.expedienteId,
        resolucionId: doc.resolucionId,
        tipoDocumento: esCertificado
          ? `Certificado ${doc.codigoDocumento ?? params.cut}`
          : doc.codigoDocumento
            ? `Resolución ${doc.codigoDocumento}`
            : 'Documento Resolutivo Final',
        unidadResponsable: esCertificado
          ? 'Secretaría Académica / Mesa de Partes — IESTP «Suiza»'
          : undefined,
      });

      const correoAviso = cfg.correo_destino || params.correoFallback;
      if (!correoAviso || !smtpEstaConfigurado()) return;

      const idemTicket = `outbox:${params.idEvento}:ticket_presencial`;
      const tituloDoc = esCertificado ? 'Certificado' : 'Resultado';
      await this.enviarCorreoIdempotente({
        idempotencyKey: idemTicket,
        expedienteId: params.expedienteId,
        tipoCorreo: 'TICKET_PRESENCIAL',
        correoDestino: correoAviso,
        subject: `IESTP Suiza — ${tituloDoc} listo para recojo presencial (${params.cut})`,
        text:
          `Su trámite ${params.cut} cuenta con ${esCertificado ? 'certificado oficial' : 'documento final'} listo para recojo presencial.\n` +
          `Código de recojo: ${ticket.codigoRecojo}\n` +
          `Unidad responsable: ${ticket.unidadResponsable}\n` +
          `Instrucciones: ${ticket.instrucciones}\n` +
          `Consulta pública: ${ticket.qrUrlConsulta}\n`,
        html:
          `<div style="font-family:Arial,sans-serif;max-width:580px;color:#0f172a;">` +
          `<h2 style="color:#1e3a8a;">${tituloDoc} disponible para recojo presencial</h2>` +
          `<p>El expediente <strong>${params.cut}</strong> cuenta con ${esCertificado ? 'certificado emitido' : 'acto resolutivo'} listo para entrega física en ventanilla.</p>` +
          `<p><strong>Código de recojo:</strong> <span style="font-family:monospace;font-size:16px;">${ticket.codigoRecojo}</span></p>` +
          `<p><strong>Unidad:</strong> ${ticket.unidadResponsable}</p>` +
          `<p style="font-size:13px;color:#334155;">${ticket.instrucciones}</p>` +
          `</div>`,
      });
      return;
    }

    // Caso DIGITAL_EMAIL: exige explícitamente correo_verificado = TRUE
    if (cfg.modalidad === 'DIGITAL_EMAIL' && cfg.correo_verificado && cfg.correo_destino) {
      const idemKey = `outbox:${params.idEvento}:resultado_email`;
      const yaEnviado = await this.pool.query<{ estado_envio: string }>(
        `SELECT estado_envio FROM sigd_tra.entrega_registro_envio WHERE idempotency_key = $1`,
        [idemKey],
      );
      if (yaEnviado.rows[0]?.estado_envio === 'ACEPTADO_SMTP') {
        return; // Idempotencia estricta: no reenviar si ya fue aceptado por SMTP
      }

      // Reutilizar enlace temporal activo o crear uno nuevo (vigencia 72h, sin DNI/JWT/S3 en URL)
      const tokenPlano = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(tokenPlano);

      await this.pool.query(
        `INSERT INTO sigd_tra.entrega_enlace_temporal (
           expediente_id, resolucion_id, token_hash, correo_destino, expira_en
         ) VALUES ($1::uuid, $2::uuid, $3, $4, now() + interval '72 hours')`,
        [params.expedienteId, doc.resolucionId, tokenHash, cfg.correo_destino],
      );

      const urlDescargaSegura = `${frontendBaseUrl()}/entrega-segura/${tokenPlano}`;

      const attachments: AdjuntoCorreo[] = [];
      const adjuntoPermitido =
        esCertificado ||
        params.adjuntarPdfSiPermitido === true ||
        String(process.env.SMTP_ADJUNTAR_PDF_VERIFICADO ?? '').toLowerCase() === 'true';

      if (adjuntoPermitido) {
        const pdfBuf = await this.descargarBufferPdfMinio(
          minioVerif.s3Bucket,
          minioVerif.s3Key,
          doc.sha256Firmado,
        );
        if (pdfBuf) {
          attachments.push({
            filename: `${esCertificado ? 'Certificado' : 'Resolucion'}_${params.cut}.pdf`,
            content: pdfBuf,
            contentType: 'application/pdf',
          });
        }
      }

      const numDocTexto =
        doc.codigoDocumento ?? (esCertificado ? 'Certificado Oficial' : 'Documento Resolutivo');
      const cvdTexto = doc.cvd ? `\nCódigo de Verificación Digital (CVD): ${doc.cvd}` : '';
      const encabezadoAsunto = esCertificado
        ? `IESTP Suiza — Certificado emitido disponible (${params.cut})`
        : `IESTP Suiza — Resultado disponible de trámite ${params.cut}`;

      await this.enviarCorreoIdempotente({
        idempotencyKey: idemKey,
        expedienteId: params.expedienteId,
        tipoCorreo: 'RESULTADO_DISPONIBLE',
        correoDestino: cfg.correo_destino,
        subject: encabezadoAsunto,
        text:
          `Estimado(a) administrado(a),\n\n` +
          `Su trámite ${params.cut} (${params.asunto || 'Procedimiento TUPA'}) cuenta con ${esCertificado ? 'certificado oficial emitido' : 'resultado emitido'} (${numDocTexto}).${cvdTexto}\n\n` +
          (attachments.length > 0
            ? `Se adjunta el PDF oficial y también puede descargarlo mediante este enlace temporal (vigente 72 horas; requerirá validar su documento de identidad):\n`
            : `Para acceder y descargar de manera segura el documento oficial, ingrese al siguiente enlace temporal (vigente 72 horas; requerirá validar su documento de identidad):\n`) +
          `${urlDescargaSegura}\n\n` +
          `Atentamente,\nMesa de Partes Digital — IESTP «Suiza»\n`,
        html:
          `<div style="font-family:Arial,sans-serif;max-width:600px;color:#0f172a;">` +
          `<h2 style="color:#1e3a8a;margin-bottom:8px;">${esCertificado ? 'Certificado oficial disponible' : 'Resultado disponible'} — IESTP «Suiza»</h2>` +
          `<p>Su expediente <strong>${params.cut}</strong> ha concluido con la emisión de <strong>${numDocTexto}</strong>.</p>` +
          (doc.cvd
            ? `<p style="font-size:13px;">CVD de verificación pública: <strong style="font-family:monospace;">${doc.cvd}</strong></p>`
            : '') +
          `<p style="margin:18px 0;">` +
          `<a href="${urlDescargaSegura}" style="background:#1d4ed8;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block;">${esCertificado ? 'Descargar Certificado Seguro' : 'Acceder al Documento Seguro'}</a>` +
          `</p>` +
          `<p style="font-size:12px;color:#475569;">Este enlace temporal caduca en 72 horas y exige validación de su documento de identidad antes de la descarga. No contiene datos personales en la URL.</p>` +
          `</div>`,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
    }
  }

  public async obtenerBufferPdfS3(
    bucket: string | null | undefined,
    key: string,
    sha256Esperado?: string | null,
  ): Promise<Buffer | null> {
    const cfg = obtenerConfiguracionS3();
    const targetBucket = (bucket ?? '').trim() || cfg.bucket;
    return this.descargarBufferPdfMinio(targetBucket, key, sha256Esperado);
  }

  async enviarCorreoAvisoProcesal(params: {
    idempotencyKey: string;
    expedienteId?: string | null;
    solicitudDinamicaId?: string | null;
    tipoCorreo:
      | 'AVISO_OBSERVACION'
      | 'CONFIRMACION_SUBSANACION'
      | 'ALERTA_INTERNA_SUBSANACION'
      | 'ACTUALIZACION_SOLICITUD_COMERCIAL'
      | 'CARGO_RADICACION'
      | 'ALERTA_ORDEN_CARGO';
    correoDestino: string;
    subject: string;
    text: string;
    html: string;
    adjuntoS3?: {
      bucket?: string | null;
      key?: string | null;
      sha256?: string | null;
      filename: string;
    } | null;
    adjuntosS3?: Array<{
      bucket?: string | null;
      key?: string | null;
      sha256?: string | null;
      filename: string;
    }>;
  }): Promise<void> {
    const MAX_BYTES_ADJUNTOS_MIME = 18 * 1024 * 1024;
    const candidatosS3 = [
      ...(params.adjuntosS3 ?? []),
      ...(params.adjuntoS3?.key ? [params.adjuntoS3] : []),
    ].filter((a) => Boolean(a?.key));

    const attachmentsList: AdjuntoCorreo[] = [];
    const clavesUsadas = new Set<string>();
    const nombresUsados = new Set<string>();
    let totalBytesAdjuntos = 0;

    if (candidatosS3.length > 0) {
      const cfg = obtenerConfiguracionS3();
      for (const item of candidatosS3) {
        const key = (item.key ?? '').trim();
        if (!key || clavesUsadas.has(key)) continue;
        clavesUsadas.add(key);

        const bucket = (item.bucket ?? '').trim() || cfg.bucket;
        const pdfBuf = await this.descargarBufferPdfMinio(
          bucket,
          key,
          item.sha256,
        );
        if (!pdfBuf) continue;

        if (totalBytesAdjuntos + pdfBuf.length > MAX_BYTES_ADJUNTOS_MIME) {
          continue;
        }

        let filename = item.filename?.trim() || 'documento.pdf';
        if (nombresUsados.has(filename.toLowerCase())) {
          const extIdx = filename.toLowerCase().endsWith('.pdf') ? filename.length - 4 : filename.length;
          filename = `${filename.slice(0, extIdx)}_${attachmentsList.length + 1}.pdf`;
        }
        nombresUsados.add(filename.toLowerCase());
        totalBytesAdjuntos += pdfBuf.length;
        attachmentsList.push({
          filename,
          content: pdfBuf,
          contentType: 'application/pdf',
        });
      }
    }

    const attachments = attachmentsList.length > 0 ? attachmentsList : undefined;
    await this.enviarCorreoIdempotente({ ...params, attachments });
  }

  private async enviarCorreoIdempotente(params: {
    idempotencyKey: string;
    expedienteId?: string | null;
    solicitudDinamicaId?: string | null;
    tipoCorreo:
      | 'RESULTADO_DISPONIBLE'
      | 'TICKET_PRESENCIAL'
      | 'AVISO_OBSERVACION'
      | 'CONFIRMACION_SUBSANACION'
      | 'ALERTA_INTERNA_SUBSANACION'
      | 'ACTUALIZACION_SOLICITUD_COMERCIAL'
      | 'CARGO_RADICACION'
      | 'ALERTA_ORDEN_CARGO';
    correoDestino: string;
    subject: string;
    text: string;
    html: string;
    attachments?: AdjuntoCorreo[];
  }): Promise<void> {
    if (params.solicitudDinamicaId) {
      await this.pool.query(
        `INSERT INTO sigd_tra.entrega_registro_envio (
           idempotency_key, expediente_id, solicitud_dinamica_id, tipo_correo, correo_destino, estado_envio, intentos
         ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, 'PENDIENTE', 1)
         ON CONFLICT (idempotency_key) DO UPDATE
           SET intentos = sigd_tra.entrega_registro_envio.intentos + 1,
               actualizado_en = now()
         WHERE sigd_tra.entrega_registro_envio.estado_envio <> 'ACEPTADO_SMTP'`,
        [
          params.idempotencyKey,
          params.expedienteId ?? null,
          params.solicitudDinamicaId,
          params.tipoCorreo,
          params.correoDestino,
        ],
      );
    } else {
      await this.pool.query(
        `INSERT INTO sigd_tra.entrega_registro_envio (
           idempotency_key, expediente_id, tipo_correo, correo_destino, estado_envio, intentos
         ) VALUES ($1, $2::uuid, $3, $4, 'PENDIENTE', 1)
         ON CONFLICT (idempotency_key) DO UPDATE
           SET intentos = sigd_tra.entrega_registro_envio.intentos + 1,
               actualizado_en = now()
         WHERE sigd_tra.entrega_registro_envio.estado_envio <> 'ACEPTADO_SMTP'`,
        [params.idempotencyKey, params.expedienteId ?? null, params.tipoCorreo, params.correoDestino],
      );
    }

    const estadoActual = await this.pool.query<{ estado_envio: string }>(
      `SELECT estado_envio FROM sigd_tra.entrega_registro_envio WHERE idempotency_key = $1`,
      [params.idempotencyKey],
    );
    if (estadoActual.rows[0]?.estado_envio === 'ACEPTADO_SMTP') {
      return;
    }

    const resSmtp = await this.smtpService.enviarCorreo({
      to: params.correoDestino,
      subject: params.subject,
      text: params.text,
      html: params.html,
      attachments: params.attachments,
    });

    const notifRes = params.expedienteId
      ? await this.pool
          .query<{ id: string }>(
            `SELECT nc.id
               FROM sigd_auth.notificacion_casilla nc
               JOIN sigd_tra.expediente e ON e.codigo_expediente = nc.cut
              WHERE e.expediente_id = $1::uuid
              ORDER BY nc.fecha_deposito DESC LIMIT 1`,
            [params.expedienteId],
          )
          .catch(() => ({ rows: [] as Array<{ id: string }> }))
      : { rows: [] as Array<{ id: string }> };
    const notifId = notifRes.rows[0]?.id;

    if (resSmtp.status === 'ACEPTADO_SMTP') {
      await this.pool.query(
        `UPDATE sigd_tra.entrega_registro_envio
            SET estado_envio = 'ACEPTADO_SMTP',
                smtp_message_id = $2,
                ultimo_error = NULL,
                enviado_en = now(),
                actualizado_en = now()
          WHERE idempotency_key = $1`,
        [params.idempotencyKey, resSmtp.messageId],
      );

      if (notifId) {
        await this.pool.query(
          `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
             notificacion_id, tipo_evento, canal, estado, detalles
           ) VALUES ($1, 'INTENTO_ENVIO_EMAIL', 'EMAIL', 'EXITOSO', $2::jsonb)`,
          [
            notifId,
            JSON.stringify({
              aceptadoSmtp: true,
              lecturaConfirmada: false,
              messageId: resSmtp.messageId,
            }),
          ],
        ).catch(() => undefined);
      }
      return;
    }

    if (resSmtp.status === 'NO_CONFIGURADO') {
      await this.pool.query(
        `UPDATE sigd_tra.entrega_registro_envio
            SET estado_envio = 'NO_CONFIGURADO',
                ultimo_error = $2,
                actualizado_en = now()
          WHERE idempotency_key = $1`,
        [params.idempotencyKey, resSmtp.error],
      );
      if (notifId) {
        await this.pool.query(
          `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
             notificacion_id, tipo_evento, canal, estado, detalles
           ) VALUES ($1, 'INTENTO_ENVIO_EMAIL', 'EMAIL', 'EMAIL_PROVIDER_NO_CONFIGURADO', $2::jsonb)`,
          [notifId, JSON.stringify({ motivo: 'EMAIL_PROVIDER_NO_CONFIGURADO' })],
        ).catch(() => undefined);
      }
      return; // No romper flujo de casilla cuando no hay SMTP
    }

    // FALLIDO: registrar intento fallido y propagar para reintentos en OutboxWorker
    await this.pool.query(
      `UPDATE sigd_tra.entrega_registro_envio
          SET estado_envio = 'FALLIDO',
              ultimo_error = $2,
              actualizado_en = now()
        WHERE idempotency_key = $1`,
      [params.idempotencyKey, resSmtp.error],
    );
    if (notifId) {
      await this.pool.query(
        `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
           notificacion_id, tipo_evento, canal, estado, detalles
         ) VALUES ($1, 'INTENTO_ENVIO_EMAIL', 'EMAIL', 'ERROR_ENVIO', $2::jsonb)`,
        [notifId, JSON.stringify({ error: resSmtp.error })],
      ).catch(() => undefined);
    }

    throw new Error(`SMTP_DELIVERY_FAILED: ${resSmtp.error}`);
  }

  async consultarEnlaceTemporal(token: string): Promise<{
    cut: string;
    tipoTramite: string | null;
    numeroResolucion: string | null;
    cvd: string | null;
    expiraEn: string;
    requiereVerificacionTitular: true;
  }> {
    const tokenLimpio = token.trim();
    if (!tokenLimpio || tokenLimpio.length < 32) {
      throw new NotFoundError({ detail: 'Enlace de entrega no válido.' });
    }

    const tokenHash = sha256Hex(tokenLimpio);
    const res = await this.pool.query<{
      enlace_id: string;
      expira_en: Date;
      revocada_en: Date | null;
      cut: string;
      tipo_tramite: string | null;
      numero_resolucion: string | null;
      codigo_certificado: string | null;
      cvd: string | null;
    }>(
      `SELECT l.enlace_id, l.expira_en, l.revocada_en,
              e.codigo_expediente AS cut,
              tv.denominacion_original AS tipo_tramite,
              r.numero_resolucion,
              fc.codigo_certificado,
              COALESCE(f.cvd, f_cert.cvd, fc.firma_digital_cvd) AS cvd
         FROM sigd_tra.entrega_enlace_temporal l
         JOIN sigd_tra.expediente e ON e.expediente_id = l.expediente_id
         LEFT JOIN LATERAL (
           SELECT v.denominacion_original
             FROM sigd_doc.expediente_tupa_vinculo x
             JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = x.registro_version_id
            WHERE x.expediente_id = e.expediente_id
            ORDER BY x.vinculado_en DESC LIMIT 1
         ) tv ON TRUE
         LEFT JOIN sigd_doc.resolucion r ON r.resolucion_id = l.resolucion_id
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
         LEFT JOIN sigd_rut.expediente_flujo_certificado fc ON l.resolucion_id IS NULL AND fc.expediente_id = l.expediente_id
         LEFT JOIN sigd_doc.firma_digital_documento f_cert ON f_cert.documento_id = fc.firma_digital_documento_id
        WHERE l.token_hash = $1
        LIMIT 1`,
      [tokenHash],
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError({ detail: 'Enlace de entrega no encontrado.' });
    }
    if (row.revocada_en || new Date(row.expira_en).getTime() <= Date.now()) {
      throw new EnlaceCaducadoError('El enlace temporal de descarga ha caducado o fue revocado.');
    }

    return {
      cut: row.cut,
      tipoTramite: row.tipo_tramite,
      numeroResolucion: row.numero_resolucion ?? row.codigo_certificado,
      cvd: row.cvd,
      expiraEn: new Date(row.expira_en).toISOString(),
      requiereVerificacionTitular: true,
    };
  }

  async descargarPorEnlaceTemporal(params: {
    token: string;
    documentoIdentidad: string;
    correo?: string;
    ip?: string | null;
  }): Promise<{
    downloadUrl: string;
    nombreArchivo: string;
    numeroResolucion: string | null;
    sha256: string | null;
    cvd: string | null;
    tamanoBytes: number | null;
    expiraEnSegundos: number;
  }> {
    const tokenHash = sha256Hex(params.token.trim());
    const docIngresado = params.documentoIdentidad.trim().replace(/[-\s]/g, '').toLowerCase();
    const correoIngresado = params.correo?.trim().toLowerCase();

    const res = await this.pool.query<{
      enlace_id: string;
      expediente_id: string;
      resolucion_id: string | null;
      cut: string;
      correo_destino: string;
      expira_en: Date;
      revocada_en: Date | null;
      documento_titular: string;
      numero_resolucion: string | null;
      resolucion_estado: string | null;
      codigo_certificado: string | null;
      cert_valido: boolean | null;
      firma_estado: string | null;
      cvd: string | null;
      sha256_firmado: string | null;
      s3_bucket: string | null;
      s3_key: string | null;
    }>(
      `SELECT l.enlace_id, l.expediente_id, l.resolucion_id::text, e.codigo_expediente AS cut,
              l.correo_destino, l.expira_en, l.revocada_en,
              p.id_documento AS documento_titular,
              r.numero_resolucion, r.estado AS resolucion_estado,
              fc.codigo_certificado, fc.documento_valido AS cert_valido,
              COALESCE(f.estado, f_cert.estado) AS firma_estado,
              COALESCE(f.cvd, f_cert.cvd, fc.firma_digital_cvd) AS cvd,
              COALESCE(f.sha256_firmado, f_cert.sha256_firmado, fc.firma_digital_sha256) AS sha256_firmado,
              COALESCE(f.s3_bucket, d.s3_bucket, f_cert.s3_bucket, d_cert.s3_bucket) AS s3_bucket,
              COALESCE(f.s3_key, d.s3_key, f_cert.s3_key, d_cert.s3_key, fc.firma_digital_s3_key) AS s3_key
         FROM sigd_tra.entrega_enlace_temporal l
         JOIN sigd_tra.expediente e ON e.expediente_id = l.expediente_id
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
         LEFT JOIN sigd_doc.resolucion r ON r.resolucion_id = l.resolucion_id
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
         LEFT JOIN sigd_doc.documento_adjunto d ON d.documento_adjunto_id = r.resolucion_id
         LEFT JOIN sigd_rut.expediente_flujo_certificado fc ON l.resolucion_id IS NULL AND fc.expediente_id = l.expediente_id
         LEFT JOIN sigd_doc.firma_digital_documento f_cert ON f_cert.documento_id = fc.firma_digital_documento_id
         LEFT JOIN sigd_doc.documento_adjunto d_cert ON d_cert.documento_adjunto_id = fc.firma_digital_documento_id
        WHERE l.token_hash = $1
        LIMIT 1`,
      [tokenHash],
    );

    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError({ detail: 'Enlace de entrega no encontrado.' });
    }
    if (row.revocada_en || new Date(row.expira_en).getTime() <= Date.now()) {
      throw new EnlaceCaducadoError('El enlace temporal de descarga ha caducado o fue revocado.');
    }

    const docTitular = (row.documento_titular || '').trim().replace(/[-\s]/g, '').toLowerCase();
    if (!docIngresado || docIngresado !== docTitular) {
      throw new ForbiddenError({
        detail: 'El documento de identidad ingresado no coincide con el titular del expediente.',
      });
    }
    if (correoIngresado && correoIngresado !== row.correo_destino.toLowerCase()) {
      throw new ForbiddenError({
        detail: 'El correo electrónico ingresado no coincide con el destinatario verificado.',
      });
    }

    const esResolucionValida = Boolean(
      row.resolucion_id &&
        row.resolucion_estado &&
        !['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(row.resolucion_estado) &&
        row.firma_estado === 'FIRMADO_DIGITALMENTE',
    );
    const esCertificadoValido = Boolean(
      !row.resolucion_id && row.cert_valido === true && row.firma_estado === 'FIRMADO_DIGITALMENTE',
    );

    if (!esResolucionValida && !esCertificadoValido) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_ENTREGABLE',
        message: 'El documento final aún no cuenta con firma digital válida.',
      });
    }

    const verif = await this.verificarPdfEnMinio(row.s3_bucket, row.s3_key);
    if (!verif.existe) {
      throw new NotFoundError({
        detail: 'El archivo PDF oficial no se encuentra disponible en MinIO.',
      });
    }

    const cfgS3 = { ...obtenerConfiguracionS3(), bucket: verif.s3Bucket };
    const downloadUrl = generarUrlPresigned(verif.s3Key, cfgS3, { metodo: 'GET', expiraSegundos: 900 });

    await this.pool.query(
      `UPDATE sigd_tra.entrega_enlace_temporal
          SET usado_en = COALESCE(usado_en, now()),
              descargas_registradas = descargas_registradas + 1
        WHERE enlace_id = $1::uuid`,
      [row.enlace_id],
    );

    // Actualizar fecha_descarga en notificación si existe, sin cambiar estado FSM del expediente
    const notifRes = await this.pool.query<{ id: string }>(
      `UPDATE sigd_auth.notificacion_casilla
          SET fecha_descarga = COALESCE(fecha_descarga, now())
        WHERE cut = $1
        RETURNING id`,
      [row.cut],
    ).catch(() => ({ rows: [] as Array<{ id: string }> }));

    if (notifRes.rows[0]?.id) {
      await this.pool.query(
        `INSERT INTO sigd_auth.notificacion_trazabilidad_evento (
           notificacion_id, tipo_evento, canal, estado, detalles, ip_origen
         ) VALUES ($1, 'ENLACE_DE_DESCARGA_GENERADO', 'EMAIL', 'EXITOSO', $2::jsonb, $3)`,
        [notifRes.rows[0].id, JSON.stringify({ enlaceId: row.enlace_id, via: 'ENLACE_TEMPORAL_TITULAR' }), params.ip ?? null],
      ).catch(() => undefined);
    }

    return {
      downloadUrl,
      nombreArchivo: row.resolucion_id ? `Resolucion_${row.cut}.pdf` : `Certificado_${row.cut}.pdf`,
      numeroResolucion: row.numero_resolucion ?? row.codigo_certificado,
      sha256: row.sha256_firmado,
      cvd: row.cvd,
      tamanoBytes: verif.tamanoBytes,
      expiraEnSegundos: 900,
    };
  }

  async registrarEntregaPresencial(params: {
    expedienteId: string;
    codigoRecojo: string;
    funcionarioUsuarioId: string;
    receptorTipo: 'TITULAR' | 'REPRESENTANTE_AUTORIZADO';
    receptorNombre: string;
    receptorDocumento: string;
    cartaPoderReferencia?: string;
    observacion?: string;
  }): Promise<TicketRecojoDto> {
    const doc = await this.resolverDocumentoFinalParaEntrega(params.expedienteId);
    if (!doc) {
      throw new ConflictError({
        code: 'DOCUMENTO_NO_ENTREGABLE',
        message: 'No se puede registrar entrega física: el documento final no está emitido y firmado.',
      });
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const expInfo = await cliente.query<{ codigo_expediente: string; solicitante_doc: string | null }>(
        `SELECT e.codigo_expediente, p.id_documento AS solicitante_doc
           FROM sigd_tra.expediente e
           LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
          WHERE e.expediente_id = $1::uuid
          LIMIT 1`,
        [params.expedienteId],
      );
      const cut = expInfo.rows[0]?.codigo_expediente ?? params.expedienteId;
      const solicitanteDoc = expInfo.rows[0]?.solicitante_doc?.replace(/[-\s]/g, '').toUpperCase() ?? null;
      const receptorDocNorm = params.receptorDocumento.trim().replace(/[-\s]/g, '').toUpperCase();

      if (params.receptorTipo === 'TITULAR' && solicitanteDoc && solicitanteDoc !== receptorDocNorm) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'receptorDocumento',
              reason: 'El documento ingresado no coincide con el del titular del expediente. Si retira un tercero, seleccione Representante Autorizado.',
            },
          ],
        });
      }

      if (
        params.receptorTipo === 'REPRESENTANTE_AUTORIZADO' &&
        (!params.cartaPoderReferencia || params.cartaPoderReferencia.trim().length < 4)
      ) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'cartaPoderReferencia',
              reason: 'Para entrega a representante autorizado debe registrar la referencia o número de carta poder.',
            },
          ],
        });
      }

      // Buscar ticket por código exacto (incluso anulado) o el activo del expediente
      const ticketPorCodigo = await cliente.query<{
        ticket_id: string;
        codigo_recojo: string;
        estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
      }>(
        `SELECT ticket_id, codigo_recojo, estado
           FROM sigd_tra.ticket_recojo_presencial
          WHERE expediente_id = $1::uuid
            AND UPPER(codigo_recojo) = UPPER($2)
          ORDER BY creado_en DESC
          LIMIT 1
          FOR UPDATE`,
        [params.expedienteId, params.codigoRecojo.trim()],
      );

      if (!ticketPorCodigo.rows[0]) {
        const ticketActivo = await cliente.query<{ ticket_id: string; estado: string }>(
          `SELECT ticket_id, estado
             FROM sigd_tra.ticket_recojo_presencial
            WHERE expediente_id = $1::uuid
              AND estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
            ORDER BY creado_en DESC
            LIMIT 1`,
          [params.expedienteId],
        );
        if (!ticketActivo.rows[0]) {
          throw new NotFoundError({ detail: 'No existe ticket de recojo presencial para este expediente.' });
        }
        throw new ValidationError({
          invalidParams: [{ name: 'codigoRecojo', reason: 'El código de recojo no coincide con el ticket vigente.' }],
        });
      }

      const ticket = ticketPorCodigo.rows[0];
      if (ticket.estado === 'ENTREGADO') {
        await this.registrarAuditoriaTicket(cliente, {
          ticketId: ticket.ticket_id,
          expedienteId: params.expedienteId,
          accion: 'INTENTO_DUPLICADO_BLOQUEADO',
          codigoRecojo: ticket.codigo_recojo,
          actorUsuarioId: params.funcionarioUsuarioId,
          motivo: 'Intento bloqueado de reutilizar ticket ya entregado presencialmente',
          detalles: { receptorDocumento: params.receptorDocumento.trim() },
        });
        await cliente.query('COMMIT');
        throw new ConflictError({
          code: 'TICKET_YA_ENTREGADO',
          message: 'Este resultado ya fue entregado presencialmente anteriormente. No se permite recojo duplicado.',
        });
      }
      if (ticket.estado === 'ANULADO') {
        await this.registrarAuditoriaTicket(cliente, {
          ticketId: ticket.ticket_id,
          expedienteId: params.expedienteId,
          accion: 'INTENTO_DUPLICADO_BLOQUEADO',
          codigoRecojo: ticket.codigo_recojo,
          actorUsuarioId: params.funcionarioUsuarioId,
          motivo: 'Intento bloqueado de usar un ticket previamente anulado/reemitido',
          detalles: { receptorDocumento: params.receptorDocumento.trim() },
        });
        await cliente.query('COMMIT');
        throw new ConflictError({
          code: 'TICKET_ANULADO',
          message: 'Este código de ticket fue anulado o reemplazado y ya no es válido para recojo.',
        });
      }

      const evidencia = `ACTA-ENT-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const upd = await cliente.query<any>(
        `UPDATE sigd_tra.ticket_recojo_presencial
            SET estado = 'ENTREGADO',
                funcionario_entrega_id = $2::uuid,
                fecha_entrega = now(),
                receptor_tipo = $3,
                receptor_nombre = $4,
                receptor_documento = $5,
                carta_poder_referencia = $6,
                observacion_entrega = $7,
                evidencia_recepcion = $8
          WHERE ticket_id = $1::uuid
            AND estado = 'DISPONIBLE_RECOJO'
          RETURNING *`,
        [
          ticket.ticket_id,
          params.funcionarioUsuarioId,
          params.receptorTipo,
          params.receptorNombre.trim(),
          params.receptorDocumento.trim(),
          params.cartaPoderReferencia?.trim() ?? null,
          params.observacion?.trim() ?? null,
          evidencia,
        ],
      );

      await this.registrarAuditoriaTicket(cliente, {
        ticketId: ticket.ticket_id,
        expedienteId: params.expedienteId,
        accion: 'ENTREGADO',
        codigoRecojo: ticket.codigo_recojo,
        actorUsuarioId: params.funcionarioUsuarioId,
        motivo: `Entrega física confirmada (${params.receptorTipo})`,
        detalles: {
          receptorTipo: params.receptorTipo,
          receptorNombre: params.receptorNombre.trim(),
          evidencia,
        },
      });

      await cliente.query('COMMIT');
      return this.mapearTicketDto(upd.rows[0], cut);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  /**
   * Reemite un ticket presencial (por extravío o deterioro) anulando de forma atómica
   * el código anterior y conservando íntegramente la auditoría.
   */
  async reemitirTicketPresencial(params: {
    expedienteId: string;
    funcionarioUsuarioId: string;
    motivo: string;
  }): Promise<TicketRecojoDto> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const expRes = await cliente.query<{ codigo_expediente: string }>(
        `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
        [params.expedienteId],
      );
      if (!expRes.rows[0]) {
        throw new NotFoundError({ detail: 'Expediente no encontrado.' });
      }
      const cut = expRes.rows[0].codigo_expediente;

      const resDoc = await cliente.query<{
        resolucion_id: string;
        numero_resolucion: string | null;
        estado: string;
        firma_estado: string | null;
      }>(
        `SELECT r.resolucion_id, r.numero_resolucion, r.estado, f.estado AS firma_estado
           FROM sigd_doc.resolucion r
           LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
          WHERE r.expediente_tra_id = $1::uuid OR r.expediente_id = $1::uuid
          ORDER BY r.creado_en DESC LIMIT 1`,
        [params.expedienteId],
      );
      const doc = resDoc.rows[0];
      if (!doc || ['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(doc.estado) || doc.firma_estado !== 'FIRMADO_DIGITALMENTE') {
        throw new ConflictError({
          code: 'DOCUMENTO_NO_ENTREGABLE',
          message: 'No se puede reemitir ticket porque el documento final aún no está emitido y firmado.',
        });
      }

      const vigenteRes = await cliente.query<any>(
        `SELECT *
           FROM sigd_tra.ticket_recojo_presencial
          WHERE expediente_id = $1::uuid
            AND estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
          ORDER BY creado_en DESC
          LIMIT 1
          FOR UPDATE`,
        [params.expedienteId],
      );
      const vigente = vigenteRes.rows[0];
      if (!vigente) {
        throw new NotFoundError({ detail: 'No existe ticket activo o histórico para reemitir en este expediente.' });
      }
      if (vigente.estado === 'ENTREGADO') {
        throw new ConflictError({
          code: 'TICKET_YA_ENTREGADO',
          message: 'No procede reemisión: el documento ya figura entregado presencialmente.',
        });
      }

      const motivoLimpio = params.motivo.trim();
      await cliente.query(
        `UPDATE sigd_tra.ticket_recojo_presencial
            SET estado = 'ANULADO',
                motivo_estado = $2,
                anulado_en = now(),
                anulado_por_usuario_id = $3::uuid
          WHERE ticket_id = $1::uuid`,
        [vigente.ticket_id, motivoLimpio, params.funcionarioUsuarioId],
      );

      await this.registrarAuditoriaTicket(cliente, {
        ticketId: vigente.ticket_id,
        expedienteId: params.expedienteId,
        accion: 'ANULADO',
        codigoRecojo: vigente.codigo_recojo,
        actorUsuarioId: params.funcionarioUsuarioId,
        motivo: motivoLimpio,
        detalles: { motivo: 'Anulado por reemisión' },
      });

      const nuevoCodigo = generarCodigoRecojo();
      const nuevoInsert = await cliente.query<any>(
        `INSERT INTO sigd_tra.ticket_recojo_presencial (
           expediente_id, resolucion_id, codigo_recojo, tipo_documento,
           unidad_responsable, fecha_disponibilidad, instrucciones, estado,
           motivo_estado, ticket_reemplaza_id
         ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, now(), $6, 'DISPONIBLE_RECOJO', $7, $8::uuid)
         RETURNING *`,
        [
          params.expedienteId,
          vigente.resolucion_id ?? doc.resolucion_id,
          nuevoCodigo,
          vigente.tipo_documento,
          vigente.unidad_responsable,
          vigente.instrucciones,
          `Reemisión por: ${motivoLimpio}`,
          vigente.ticket_id,
        ],
      );

      const nuevo = nuevoInsert.rows[0];
      await this.registrarAuditoriaTicket(cliente, {
        ticketId: nuevo.ticket_id,
        expedienteId: params.expedienteId,
        accion: 'REEMITIDO_POR_PERDIDA',
        codigoRecojo: nuevo.codigo_recojo,
        actorUsuarioId: params.funcionarioUsuarioId,
        motivo: motivoLimpio,
        detalles: { reemplazaTicketId: vigente.ticket_id, codigoAnteriorAnulado: vigente.codigo_recojo },
      });

      await cliente.query('COMMIT');
      return this.mapearTicketDto(nuevo, cut);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  async anularTicketPresencial(params: {
    expedienteId: string;
    funcionarioUsuarioId: string;
    motivo: string;
  }): Promise<TicketRecojoDto> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const expRes = await cliente.query<{ codigo_expediente: string }>(
        `SELECT codigo_expediente FROM sigd_tra.expediente WHERE expediente_id = $1::uuid`,
        [params.expedienteId],
      );
      const cut = expRes.rows[0]?.codigo_expediente ?? params.expedienteId;

      const vigenteRes = await cliente.query<any>(
        `SELECT *
           FROM sigd_tra.ticket_recojo_presencial
          WHERE expediente_id = $1::uuid
            AND estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
          ORDER BY creado_en DESC
          LIMIT 1
          FOR UPDATE`,
        [params.expedienteId],
      );
      const vigente = vigenteRes.rows[0];
      if (!vigente) {
        throw new NotFoundError({ detail: 'No existe ticket activo para anular en este expediente.' });
      }
      if (vigente.estado === 'ENTREGADO') {
        throw new ConflictError({
          code: 'TICKET_YA_ENTREGADO',
          message: 'No se puede anular un ticket cuyo documento ya fue entregado.',
        });
      }

      const upd = await cliente.query<any>(
        `UPDATE sigd_tra.ticket_recojo_presencial
            SET estado = 'ANULADO',
                motivo_estado = $2,
                anulado_en = now(),
                anulado_por_usuario_id = $3::uuid
          WHERE ticket_id = $1::uuid
          RETURNING *`,
        [vigente.ticket_id, params.motivo.trim(), params.funcionarioUsuarioId],
      );

      await this.registrarAuditoriaTicket(cliente, {
        ticketId: vigente.ticket_id,
        expedienteId: params.expedienteId,
        accion: 'ANULADO',
        codigoRecojo: vigente.codigo_recojo,
        actorUsuarioId: params.funcionarioUsuarioId,
        motivo: params.motivo.trim(),
      });

      await cliente.query('COMMIT');
      return this.mapearTicketDto(upd.rows[0], cut);
    } catch (err) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      cliente.release();
    }
  }

  async listarAuditoriaTicket(expedienteId: string): Promise<EventoAuditoriaTicketDto[]> {
    const res = await this.pool.query<{
      auditoria_id: string;
      ticket_id: string;
      accion: string;
      codigo_recojo: string;
      motivo: string | null;
      detalles: Record<string, unknown>;
      registrado_en: Date;
      actor_nombre: string | null;
    }>(
      `SELECT a.auditoria_id, a.ticket_id, a.accion, a.codigo_recojo, a.motivo,
              a.detalles, a.registrado_en,
              COALESCE(pn.nombre_completo, cu.usuario) AS actor_nombre
         FROM sigd_tra.ticket_recojo_auditoria a
         LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = a.actor_usuario_id
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
        WHERE a.expediente_id = $1::uuid
        ORDER BY a.registrado_en DESC`,
      [expedienteId],
    );
    return res.rows.map((r) => ({
      auditoriaId: r.auditoria_id,
      ticketId: r.ticket_id,
      accion: r.accion,
      codigoRecojo: r.codigo_recojo,
      motivo: r.motivo,
      actorNombre: r.actor_nombre,
      registradoEn: new Date(r.registrado_en).toISOString(),
      detalles: r.detalles ?? {},
    }));
  }
}
