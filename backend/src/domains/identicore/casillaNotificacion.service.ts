import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { EVENTO_CASILLA, type BusSse } from '../../modules/corelink/sseStream.service.js';

export type TipoNotificacionCasilla =
  | 'RESOLUCION'
  | 'OFICIO'
  | 'NOTIFICACION_OBSERVACION'
  | 'CITACION'
  | 'CONSTANCIA'
  | 'INFORME'
  | 'OTRO';

export type PrioridadNotificacionCasilla = 'NORMAL' | 'ALTA' | 'URGENTE';

export interface FirmanteCasilla {
  nombre: string;
  cargo: string;
  fechaFirma: string;
  entidadCertificadora?: string;
  selloTiempo?: string;
}

export interface DestinatarioCasilla {
  nombresCompletos: string | null;
  numeroDocumento: string | null;
  tipoDocumento: 'DNI' | 'RUC' | 'CE' | null;
  direccionCasilla: string | null;
}

export interface CuerpoNotificacionCasilla {
  tipo?: TipoNotificacionCasilla;
  prioridad?: PrioridadNotificacionCasilla;
  unidadEmisora?: string | null;
  entidadEmisora?: string;
  resumenLegal?: string;
  textoCompleto?: string | null;
  firmantes?: FirmanteCasilla[];
  plazoImpugnacionDiasHabiles?: number | null;
  nombreArchivoPdf?: string | null;
  tamanoArchivo?: string | null;
  fechaRecepcionReal?: string;
  asunto?: string;
  cut?: string;
}

export interface FilaNotificacionCasilla {
  id: string;
  usuario_id: string | null;
  correo_destinatario: string | null;
  cut: string | null;
  asunto: string;
  tipo_acto: string;
  numero_documento: string | null;
  cuerpo: unknown;
  referencia: string | null;
  estado: 'NO_LEIDO' | 'LEIDO' | 'PENDIENTE' | 'NOTIFICADO';
  fecha_deposito: Date | string;
  fecha_lectura: Date | string | null;
  hash_sha256: string | null;
  cvd: string | null;
  id_acuse: string | null;
  acuse_hash_sha256: string | null;
  acuse_sellado_tiempo: Date | string | null;
  documento_url: string | null;
  creado_en: Date | string;
}

export interface ParametrosNotificacionCasilla {
  expedienteId?: string;
  codigoExpediente?: string | null;
  usuarioId?: string | null;
  correoDestinatario?: string | null;
  asunto: string;
  tipoActo: string;
  tipoCategoria: TipoNotificacionCasilla;
  prioridad?: PrioridadNotificacionCasilla;
  numeroDocumento?: string | null;
  unidadEmisora?: string | null;
  resumenLegal: string;
  textoCompleto?: string | null;
  cvd?: string | null;
  hashSha256?: string | null;
  documentoUrl?: string | null;
  firmantes?: FirmanteCasilla[];
  referencia?: string | null;
  plazoImpugnacionDiasHabiles?: number | null;
  nombreArchivoPdf?: string | null;
  tamanoArchivo?: string | null;
  fechaRecepcionReal?: string;
  usarSavepoint?: boolean;
  emitirSseInmediato?: boolean;
}

export interface ResultadoNotificacionCasilla {
  id: string;
  usuarioId: string;
  cut: string | null;
  asunto: string;
  tipo: TipoNotificacionCasilla;
  tipoActo: string;
  fechaDeposito: string;
}

const TIPOS_VALIDOS = new Set<TipoNotificacionCasilla>([
  'RESOLUCION',
  'OFICIO',
  'NOTIFICACION_OBSERVACION',
  'CITACION',
  'CONSTANCIA',
  'INFORME',
  'OTRO',
]);

let busSseCasilla: BusSse | null = null;

/**
 * Registra el bus SSE global para publicar notificaciones en tiempo real hacia
 * los clientes conectados al canal `casilla`.
 */
export function registrarBusSseCasilla(bus: BusSse | null): void {
  busSseCasilla = bus;
}

/**
 * Emite un evento SSE de casilla si el bus está inicializado.
 */
export function notificarBusSseCasilla(notif: ResultadoNotificacionCasilla | null): void {
  if (!notif || !busSseCasilla) return;
  busSseCasilla.emitirEvento(EVENTO_CASILLA, {
    idNotificacion: notif.id,
    usuarioId: notif.usuarioId,
    cut: notif.cut,
    asunto: notif.asunto,
    tipo: notif.tipo,
    tipoActo: notif.tipoActo,
    fechaDeposito: notif.fechaDeposito,
  });
}

/**
 * Parsea de forma segura el campo JSONB/texto `cuerpo` de `notificacion_casilla`.
 */
export function parsearCuerpoNotificacion(cuerpo: unknown): CuerpoNotificacionCasilla {
  if (!cuerpo) return {};
  if (typeof cuerpo === 'string') {
    const trimmed = cuerpo.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as CuerpoNotificacionCasilla;
      }
    } catch {
      return { resumenLegal: trimmed };
    }
    return { resumenLegal: trimmed };
  }
  if (typeof cuerpo === 'object' && !Array.isArray(cuerpo)) {
    return cuerpo as CuerpoNotificacionCasilla;
  }
  return {};
}

/**
 * Infiere la categoría de notificación para filas nuevas o heredadas.
 */
export function inferirTipoNotificacion(
  tipoActo: string,
  cuerpo: CuerpoNotificacionCasilla,
): TipoNotificacionCasilla {
  if (cuerpo.tipo && TIPOS_VALIDOS.has(cuerpo.tipo)) {
    return cuerpo.tipo;
  }
  const normalizado = tipoActo.toLowerCase();
  if (normalizado.includes('constancia') || normalizado.includes('subsanaci') || normalizado.includes('certificado')) {
    return 'CONSTANCIA';
  }
  if (normalizado.includes('observaci')) {
    return 'NOTIFICACION_OBSERVACION';
  }
  if (normalizado.includes('oficio') || normalizado.includes('derivaci') || normalizado.includes('pase')) {
    return 'OFICIO';
  }
  if (normalizado.includes('citaci')) {
    return 'CITACION';
  }
  if (normalizado.includes('informe')) {
    return 'INFORME';
  }
  if (normalizado.includes('resoluci') || normalizado.includes('atenci') || normalizado.includes('cierre')) {
    return 'RESOLUCION';
  }
  return 'OTRO';
}

/**
 * Emite una notificación oficial en `sigd_auth.notificacion_casilla` asociada
 * al usuario solicitante del expediente. Nunca falla ruidosamente si el expediente
 * proviene de un administrado anónimo sin cuenta registrada.
 */
export async function emitirNotificacionCasillaPorExpediente(
  db: Pool | PoolClient,
  params: ParametrosNotificacionCasilla,
): Promise<ResultadoNotificacionCasilla | null> {
  const usarSavepoint = Boolean(params.usarSavepoint);
  if (usarSavepoint) {
    await db.query('SAVEPOINT sp_casilla_notif');
  }

  try {
    let usuarioId = params.usuarioId ?? null;
    let cut = params.codigoExpediente ?? null;
    let correoDestinatario = params.correoDestinatario ?? null;

    if (!usuarioId || !cut || !correoDestinatario) {
      if (params.expedienteId) {
        const resExp = await db.query<{
          id_usuario: string | null;
          codigo_expediente: string;
          correo: string | null;
        }>(
          `SELECT cu.id_usuario,
                  e.codigo_expediente,
                  COALESCE(pn.correo, cu.usuario) AS correo
             FROM sigd_tra.expediente e
             LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
            WHERE e.expediente_id = $1::uuid
            LIMIT 1`,
          [params.expedienteId],
        );
        const fila = resExp.rows[0];
        if (fila) {
          usuarioId = usuarioId ?? fila.id_usuario;
          cut = cut ?? fila.codigo_expediente;
          correoDestinatario = correoDestinatario ?? fila.correo;
        }
      } else if (cut) {
        const resCut = await db.query<{
          id_usuario: string | null;
          codigo_expediente: string;
          correo: string | null;
        }>(
          `SELECT cu.id_usuario,
                  e.codigo_expediente,
                  COALESCE(pn.correo, cu.usuario) AS correo
             FROM sigd_tra.expediente e
             LEFT JOIN sigd_auth.cuenta_usuario cu ON cu.id_persona = e.solicitante_id
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = e.solicitante_id
            WHERE e.codigo_expediente = $1
            LIMIT 1`,
          [cut],
        );
        const fila = resCut.rows[0];
        if (fila) {
          usuarioId = usuarioId ?? fila.id_usuario;
          cut = fila.codigo_expediente;
          correoDestinatario = correoDestinatario ?? fila.correo;
        }
      } else if (usuarioId && !correoDestinatario) {
        const resUser = await db.query<{ correo: string | null }>(
          `SELECT COALESCE(pn.correo, cu.usuario) AS correo
             FROM sigd_auth.cuenta_usuario cu
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
            WHERE cu.id_usuario = $1::uuid
            LIMIT 1`,
          [usuarioId],
        );
        correoDestinatario = resUser.rows[0]?.correo ?? null;
      }
    }

    if (!usuarioId) {
      if (usarSavepoint) {
        await db.query('RELEASE SAVEPOINT sp_casilla_notif');
      }
      return null;
    }

    const fechaIso = params.fechaRecepcionReal ?? new Date().toISOString();
    const hashSha256 =
      params.hashSha256 ??
      crypto
        .createHash('sha256')
        .update(`${usuarioId}|${cut ?? ''}|${params.tipoActo}|${params.asunto}|${params.resumenLegal}|${fechaIso}`)
        .digest('hex');

    const nombreArchivoPdf =
      params.nombreArchivoPdf ??
      `${params.tipoCategoria.toLowerCase()}-${(cut ?? usuarioId.slice(0, 8)).toLowerCase()}.pdf`;

    const cuerpo: CuerpoNotificacionCasilla = {
      tipo: params.tipoCategoria,
      prioridad: params.prioridad ?? (params.tipoCategoria === 'NOTIFICACION_OBSERVACION' ? 'ALTA' : 'NORMAL'),
      unidadEmisora: params.unidadEmisora ?? 'Mesa de Partes Digital — IESTP Suiza',
      entidadEmisora: 'IESTP Suiza',
      resumenLegal: params.resumenLegal,
      textoCompleto: params.textoCompleto ?? null,
      firmantes: params.firmantes ?? [],
      plazoImpugnacionDiasHabiles: params.plazoImpugnacionDiasHabiles ?? null,
      nombreArchivoPdf,
      tamanoArchivo: params.tamanoArchivo ?? 'PDF Oficial (A4)',
      ...(params.fechaRecepcionReal ? { fechaRecepcionReal: params.fechaRecepcionReal } : {}),
    };

    const insertRes = await db.query<{ id: string; fecha_deposito: Date | string }>(
      `INSERT INTO sigd_auth.notificacion_casilla (
         usuario_id,
         correo_destinatario,
         cut,
         asunto,
         tipo_acto,
         numero_documento,
         cuerpo,
         referencia,
         estado,
         hash_sha256,
         cvd,
         documento_url
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8, 'NO_LEIDO', $9, $10, $11)
       RETURNING id, fecha_deposito`,
      [
        usuarioId,
        correoDestinatario,
        cut,
        params.asunto.slice(0, 255),
        params.tipoActo.slice(0, 100),
        params.numeroDocumento ? params.numeroDocumento.slice(0, 100) : null,
        JSON.stringify(cuerpo),
        params.referencia ? params.referencia.slice(0, 100) : null,
        hashSha256,
        params.cvd ? params.cvd.slice(0, 64) : null,
        params.documentoUrl ? params.documentoUrl.slice(0, 255) : null,
      ],
    );

    if (usarSavepoint) {
      await db.query('RELEASE SAVEPOINT sp_casilla_notif');
    }

    const row = insertRes.rows[0];
    if (!row) return null;

    const resultado: ResultadoNotificacionCasilla = {
      id: row.id,
      usuarioId,
      cut,
      asunto: params.asunto,
      tipo: params.tipoCategoria,
      tipoActo: params.tipoActo,
      fechaDeposito:
        typeof row.fecha_deposito === 'string'
          ? row.fecha_deposito
          : row.fecha_deposito.toISOString(),
    };

    if (params.emitirSseInmediato !== false) {
      notificarBusSseCasilla(resultado);
    }

    return resultado;
  } catch (error) {
    if (usarSavepoint) {
      await db.query('ROLLBACK TO SAVEPOINT sp_casilla_notif').catch(() => undefined);
    }
    console.error('[casilla-notificacion]', error instanceof Error ? error.message : error);
    return null;
  }
}
