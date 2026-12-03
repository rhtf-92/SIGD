import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { EVENTO_CASILLA, type BusSse } from '../modules/corelink/sseStream.service.js';
import type { BridgeNotificacion } from '../core/realtime/bridge-notificacion.js';
import { enviarCorreoNotificacionTramite } from '../core/notifications/email.service.js';
import type { DespachadorEvento, EventoPendiente } from './outbox-worker.js';

const EVENTOS_DIRECTOS = new Set([
  EVENTO_CASILLA,
  'expediente_observado',
  'expediente_resuelto',
  'resolucion_emitida',
]);

const EVENTOS_SEGUIMIENTO_RUTADOC = new Set([
  'ExpedienteRadicado',
  'ExpedienteDerivado',
  'ExpedienteSubsanado',
  'ExpedienteArchivado',
]);

const datosRutaDoc = z.object({
  destinatario_usuario_id: z.guid(),
  identidad: z.object({ expediente_id: z.guid(), movimiento_id: z.guid() }),
  datos_especificos: z.object({
    motivo: z.string().optional(),
    resultado_resumen: z.string().optional(),
    areaId: z.string().optional(),
  }),
});

const datosDirectos = z.object({
  correo_destinatario: z.string().trim().min(1).max(160),
  asunto: z.string().min(1).max(255).nullish(),
  cut: z.string().min(1).max(20).nullish(),
  tipo_acto: z.string().min(1).max(100).nullish(),
  numero_documento: z.string().min(1).max(100).nullish(),
  cuerpo: z.unknown().optional(),
  referencia: z.string().min(1).max(100).nullish(),
  documento_url: z.string().min(1).nullish(),
  hash_sha256: z.string().regex(/^[a-f0-9]{64}$/i).nullish(),
  cvd: z.string().min(1).max(64).nullish(),
});

type Destinatario = { id_usuario: string; correo: string };
type Deposito = { id: string; usuario_id: string };
const TIPO_GENERICO = 'Notificación de Acto Administrativo';

interface DatosDeposito {
  destinatario: Destinatario;
  asunto: string;
  cut?: string | null;
  tipoActo?: string | null;
  numeroDocumento?: string | null;
  cuerpo: unknown;
  referencia: string;
  documentoUrl?: string | null;
  hashSha256?: string | null;
  cvd?: string | null;
}

async function prepararRutaDoc(
  cliente: PoolClient, evento: EventoPendiente,
): Promise<DatosDeposito> {
  const payload = datosRutaDoc.safeParse(evento.payload);
  if (!payload.success) throw new Error('El evento RutaDoc no contiene un destinatario y una actuación válidos.');
  const { destinatario_usuario_id, identidad, datos_especificos } = payload.data;
  const { rows } = await cliente.query<Destinatario & { codigo_expediente: string }>(
    `SELECT c.id_usuario, c.correo, e.codigo_expediente
       FROM sigd_tra.expediente e
       JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1 AND c.id_usuario = $2 AND c.activo = TRUE`,
    [identidad.expediente_id, destinatario_usuario_id],
  );
  const destinatario = rows[0];
  if (!destinatario) throw new Error('El destinatario de Casilla no es una cuenta activa del solicitante.');

  if (evento.tipo_evento === 'ExpedienteObservado') {
    return {
      destinatario,
      asunto: 'Expediente observado',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE OBSERVACION',
      cuerpo: datos_especificos.motivo,
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteAtendido') {
    return {
      destinatario,
      asunto: 'Documentación realizada al 100% — Expediente atendido',
      cut: destinatario.codigo_expediente,
      tipoActo: null,
      cuerpo: datos_especificos.resultado_resumen,
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteRadicado') {
    return {
      destinatario,
      asunto: 'Documentación en proceso — Expediente radicado',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE INICIO DE PROCESO',
      cuerpo: 'Su documentación fue recibida y ya se encuentra en proceso de atención.',
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteDerivado') {
    let areaNombre: string | null = null;
    if (datos_especificos.areaId && /^[0-9a-f-]{36}$/i.test(datos_especificos.areaId)) {
      const areaRes = await cliente.query<{ nombre: string }>(
        'SELECT nombre FROM sigd_org.area WHERE area_id = $1::uuid',
        [datos_especificos.areaId],
      );
      areaNombre = areaRes.rows[0]?.nombre ?? null;
    }
    const detalleMotivo = datos_especificos.motivo ? ` Proveído: ${datos_especificos.motivo}` : '';
    return {
      destinatario,
      asunto: areaNombre ? `Tu trámite pasó al área: ${areaNombre}` : 'Tu trámite pasó de área',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE PASE DE AREA',
      cuerpo: areaNombre
        ? `Su documentación pasó al área de ${areaNombre}.${detalleMotivo}`
        : `Su documentación pasó a una nueva área de atención.${detalleMotivo}`,
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteSubsanado') {
    return {
      destinatario,
      asunto: 'Subsanación recibida — Documentación en proceso',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE SUBSANACION',
      cuerpo: datos_especificos.motivo || 'La subsanación fue registrada y su documentación continúa en proceso.',
      referencia: identidad.movimiento_id,
    };
  }

  return {
    destinatario,
    asunto: 'Documentación realizada al 100% — Expediente finalizado',
    cut: destinatario.codigo_expediente,
    tipoActo: 'NOTIFICACION DE FINALIZACION',
    cuerpo: 'Tu documentación ya fue realizada al 100% y el expediente ha sido cerrado formalmente.',
    referencia: identidad.movimiento_id,
  };
}

/** Una referencia de descarga solo se deposita si identifica un documento del solicitante. */
async function verificarDocumento(cliente: PoolClient, referencia: string, usuarioId: string, cut?: string | null) {
  const recurso = /^s3:\/\/([a-zA-Z0-9._-]+)\/(.+)$/.exec(referencia);
  if (!recurso || recurso[2].split('/').some((parte) => !parte || parte === '.' || parte === '..')) {
    throw new Error('La referencia S3 del acto de Casilla no es válida.');
  }

  const { rows } = await cliente.query<{ hash: string; cvd: string | null }>(
    `SELECT CASE WHEN f.s3_bucket = $1 AND f.s3_key = $2 THEN f.sha256_firmado ELSE d.sha256 END AS hash,
            CASE WHEN f.s3_bucket = $1 AND f.s3_key = $2 THEN f.cvd END AS cvd
       FROM sigd_doc.documento_adjunto d
       JOIN sigd_tra.expediente e USING (expediente_id)
       JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
       LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = d.documento_adjunto_id
      WHERE c.id_usuario = $3 AND c.activo = TRUE
        AND ($4::text IS NULL OR e.codigo_expediente = $4)
        AND ((d.s3_bucket = $1 AND d.s3_key = $2) OR (f.s3_bucket = $1 AND f.s3_key = $2))
      LIMIT 2`,
    [recurso[1], recurso[2], usuarioId, cut ?? null],
  );
  if (rows.length !== 1) throw new Error('La referencia S3 no identifica un documento único del destinatario.');
  return rows[0];
}

async function prepararDirecto(cliente: PoolClient, evento: EventoPendiente): Promise<DatosDeposito> {
  const payload = datosDirectos.safeParse(evento.payload);
  if (!payload.success) throw new Error('El evento de Casilla no contiene un destinatario o metadatos válidos.');
  const datos = payload.data;
  const { rows } = await cliente.query<Destinatario>(
    `SELECT id_usuario, correo FROM sigd_auth.cuenta_usuario
      WHERE lower(correo) = lower($1) AND activo = TRUE LIMIT 2`,
    [datos.correo_destinatario],
  );
  if (rows.length !== 1) throw new Error('No se encontró una cuenta activa única para el destinatario de Casilla.');
  const destinatario = rows[0];
  const documento = datos.documento_url
    ? await verificarDocumento(cliente, datos.documento_url, destinatario.id_usuario, datos.cut)
    : null;
  if (documento && ((datos.hash_sha256 && datos.hash_sha256.toLowerCase() !== documento.hash.toLowerCase())
      || (datos.cvd && datos.cvd !== documento.cvd))) {
    throw new Error('El hash o CVD del evento no coincide con el documento de Casilla.');
  }

  return {
    destinatario,
    asunto: datos.asunto ?? evento.tipo_evento,
    cut: datos.cut,
    tipoActo: datos.tipo_acto,
    numeroDocumento: datos.numero_documento,
    cuerpo: datos.cuerpo,
    referencia: datos.referencia ?? evento.correlation_id ?? evento.id_evento,
    documentoUrl: datos.documento_url,
    hashSha256: documento?.hash ?? datos.hash_sha256,
    cvd: documento?.cvd ?? datos.cvd,
  };
}

export class DestinoCasilla {
  async depositar(evento: EventoPendiente, cliente: PoolClient): Promise<Deposito | undefined> {
    const observado = evento.tipo_evento === 'ExpedienteObservado';
    const rutaDocClasico = observado || evento.tipo_evento === 'ExpedienteAtendido';
    const rutaDocSeguimiento = EVENTOS_SEGUIMIENTO_RUTADOC.has(evento.tipo_evento);
    const rutaDoc = rutaDocClasico || rutaDocSeguimiento;
    if (!rutaDoc && !EVENTOS_DIRECTOS.has(evento.tipo_evento)) return;

    if (rutaDocSeguimiento && !evento.payload?.destinatario_usuario_id) {
      return;
    }

    // Una entrega previa sigue siendo válida aunque su cuenta se desactive después.
    const existente = await cliente.query(
      'SELECT 1 FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id = $1',
      [evento.id_evento],
    );
    if (existente.rows.length > 0) return;

    const datos = rutaDoc
      ? await prepararRutaDoc(cliente, evento)
      : await prepararDirecto(cliente, evento);
    const { rows } = await cliente.query<Deposito>(
      `INSERT INTO sigd_auth.notificacion_casilla
         (evento_outbox_id, usuario_id, correo_destinatario, asunto, cut, tipo_acto,
          numero_documento, cuerpo, referencia, estado, documento_url, hash_sha256, cvd)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'NO_LEIDO', $10, $11, $12)
       ON CONFLICT (evento_outbox_id) DO NOTHING
       RETURNING id, usuario_id`,
      [
        evento.id_evento, datos.destinatario.id_usuario, datos.destinatario.correo,
        datos.asunto, datos.cut ?? null, datos.tipoActo ?? TIPO_GENERICO,
        datos.numeroDocumento ?? null, JSON.stringify(datos.cuerpo ?? null), datos.referencia,
        datos.documentoUrl ?? null, datos.hashSha256 ?? null, datos.cvd ?? null,
      ],
    );
    return rows[0];
  }
}

const EVENTOS_CORREO_RUTADOC = new Set([
  'ExpedienteRadicado',
  'ExpedienteDerivado',
  'ExpedienteObservado',
  'ExpedienteSubsanado',
  'ExpedienteAtendido',
  'ExpedienteArchivado',
]);

async function notificarCorreoRutaDoc(pool: Pool, evento: EventoPendiente): Promise<void> {
  if (!EVENTOS_CORREO_RUTADOC.has(evento.tipo_evento)) return;
  const identidad = evento.payload?.identidad as { expediente_id?: string } | undefined;
  const expedienteId = identidad?.expediente_id;
  if (!expedienteId || !/^[0-9a-f-]{36}$/i.test(expedienteId)) return;

  const datosEsp = (evento.payload?.datos_especificos ?? {}) as {
    areaId?: string;
    motivo?: string;
    resultado_resumen?: string;
  };

  const { rows } = await pool.query<{
    codigo_expediente: string;
    correo_notificacion: string | null;
    nombre_solicitante: string | null;
    tipo_tramite: string | null;
    area_destino_nombre: string | null;
    correo_cuenta: string | null;
  }>(
    `SELECT e.codigo_expediente,
            e.correo_notificacion,
            e.nombre_solicitante,
            t.nombre AS tipo_tramite,
            a.nombre AS area_destino_nombre,
            c.correo AS correo_cuenta
       FROM sigd_tra.expediente e
       LEFT JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
       LEFT JOIN sigd_org.area a ON a.area_id = COALESCE($2::uuid, e.area_destino_id)
       LEFT JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id AND c.activo = TRUE
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId, datosEsp.areaId && /^[0-9a-f-]{36}$/i.test(datosEsp.areaId) ? datosEsp.areaId : null],
  );
  const info = rows[0];
  if (!info) return;

  const correoPrincipal = info.correo_notificacion || info.correo_cuenta;
  if (!correoPrincipal) return;

  const areaTexto = info.area_destino_nombre ?? 'Área correspondiente';

  const configPorEvento: Record<string, {
    asunto: string;
    tituloEtapa: string;
    mensajePrincipal: string;
    porcentajeAvance: number;
    detalle?: string | null;
  }> = {
    ExpedienteRadicado: {
      asunto: 'Tu documentación ya está en proceso',
      tituloEtapa: 'Documentación en proceso',
      mensajePrincipal:
        'Su expediente ha sido registrado correctamente y su documentación ya se encuentra en proceso de atención.',
      porcentajeAvance: 25,
      detalle: null,
    },
    ExpedienteDerivado: {
      asunto: `Tu trámite pasó al área: ${areaTexto}`,
      tituloEtapa: 'Pase de área registrado',
      mensajePrincipal: `Su documentación pasó al área de ${areaTexto} para continuar con su trámite.`,
      porcentajeAvance: 55,
      detalle: datosEsp.motivo ?? null,
    },
    ExpedienteObservado: {
      asunto: 'Expediente observado — Requiere subsanación',
      tituloEtapa: 'Trámite observado',
      mensajePrincipal: 'Su expediente presenta una observación que debe ser subsanada para continuar.',
      porcentajeAvance: 45,
      detalle: datosEsp.motivo ?? null,
    },
    ExpedienteSubsanado: {
      asunto: 'Subsanación recibida — Documentación en proceso',
      tituloEtapa: 'Subsanación registrada',
      mensajePrincipal: 'Se recibió su subsanación y su documentación continúa en proceso de revisión.',
      porcentajeAvance: 65,
      detalle: datosEsp.motivo ?? null,
    },
    ExpedienteAtendido: {
      asunto: '¡Tu documentación ya fue realizada al 100%!',
      tituloEtapa: 'Documentación realizada al 100%',
      mensajePrincipal:
        'Le informamos que su documentación ya fue realizada al 100% y su expediente ha sido atendido.',
      porcentajeAvance: 100,
      detalle: datosEsp.resultado_resumen ?? null,
    },
    ExpedienteArchivado: {
      asunto: '¡Tu documentación ya fue realizada al 100%! (Finalizado)',
      tituloEtapa: 'Trámite finalizado al 100%',
      mensajePrincipal:
        'Tu documentación ya fue realizada al 100% y el expediente quedó concluido y archivado formalmente.',
      porcentajeAvance: 100,
      detalle: null,
    },
  };

  const plantilla = configPorEvento[evento.tipo_evento];
  if (!plantilla) return;

  await enviarCorreoNotificacionTramite({
    cut: info.codigo_expediente,
    correoDestinatario: correoPrincipal,
    correosAdicionales: [info.correo_cuenta],
    asunto: plantilla.asunto,
    tituloEtapa: plantilla.tituloEtapa,
    mensajePrincipal: plantilla.mensajePrincipal,
    porcentajeAvance: plantilla.porcentajeAvance,
    nombreSolicitante: info.nombre_solicitante,
    tipoTramite: info.tipo_tramite,
    areaActual: areaTexto,
    detalle: plantilla.detalle,
  });
}

export function crearDespachadorPorDefecto(
  bus: BusSse,
  bridge?: BridgeNotificacion | null,
  pool?: Pool | null,
): DespachadorEvento {
  const casilla = new DestinoCasilla();
  const publicar = async (tipo: string, datos: Record<string, unknown>) => {
    bus.emitirEvento(tipo, datos);
    await bridge?.publicar(tipo, datos);
  };

  return {
    async despachar(evento, cliente) {
      const deposito = await casilla.depositar(evento, cliente);
      const metadata = { idEvento: evento.id_evento, correlationId: evento.correlation_id };
      return async () => {
        const avisos: Array<Promise<unknown>> = [];
        if (deposito) {
          avisos.push(publicar(EVENTO_CASILLA, { ...deposito, ...metadata, tipoEvento: EVENTO_CASILLA }));
        }
        if (evento.tipo_evento !== EVENTO_CASILLA) {
          avisos.push(publicar(evento.tipo_evento, {
            ...evento.payload, ...metadata, tipoEvento: evento.tipo_evento,
          }));
        }
        if (pool) {
          avisos.push(
            notificarCorreoRutaDoc(pool, evento).catch((err) => {
              console.error('[OUTBOX][EMAIL] Error al enviar correo post-commit:', err);
            }),
          );
        }
        const resultados = await Promise.allSettled(avisos);
        for (const resultado of resultados) {
          if (resultado.status === 'rejected') throw resultado.reason;
        }
      };
    },
  };
}
