import type { Pool, PoolClient } from 'pg';
import { HeadObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { NotFoundError } from '../../shared/domain/errors/index.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { smtpEstaConfigurado } from '../../core/notifications/smtp.service.js';
import {
  construirRecorridoInstitucional,
  type RecorridoInstitucionalDto,
} from '../rutadoc/recorridoInstitucional.service.js';
import { obtenerUrlBasePublica } from '../../shared/urlPublica.js';

function resolverPasoSiguiente(estado: string): string {
  switch (estado) {
    case 'PENDIENTE_PAGO':
      return 'Realizar el pago de la tasa en Tesorería o mediante canal digital para continuar.';
    case 'REGISTRADO':
      return 'Expediente registrado en Mesa de Partes, pendiente de revisión y derivación al área competente.';
    case 'EN_REVISION':
      return 'Expediente en revisión técnica por el área asignada.';
    case 'EN_FIRMA':
      return 'Expediente remitido a Despacho de Dirección General para suscripción y firma digital de la resolución.';
    case 'EN_TRAMITE':
    case 'DERIVADO':
      return 'Expediente en curso de atención formal por el área competente.';
    case 'OBSERVADO':
      return 'Presenta observaciones pendientes de subsanación por el administrado.';
    case 'RESUELTO':
    case 'ATENDIDO':
      return 'El trámite ha sido concluido y cuenta con acto resolutivo registrado.';
    case 'ARCHIVADO':
      return 'Expediente formalmente archivado y finalizado.';
    default:
      return 'En proceso de gestión documentaria institucional.';
  }
}

export interface DtoDocumentoPublico {
  nombreArchivo: string;
  contentType: string;
  hashSha256: string;
}

export interface DtoProveidoPublico {
  numero: string;
  fechaEmision: string;
  resumen: string;
}

export type EstadoNotificacionPublica =
  | 'NO_EMITIDA'
  | 'PUESTA_A_DISPOSICION'
  | 'ENVIADO_SMTP_SIN_CONFIRMAR_LECTURA'
  | 'LEIDA'
  | 'DESCARGADA'
  | 'ACUSE_CONFIRMADO';

export interface DtoTicketRecojoPublico {
  codigoRecojo: string;
  tipoDocumento: string;
  unidadResponsable: string;
  fechaDisponibilidad: string;
  instrucciones: string;
  estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
  fechaEntrega: string | null;
  receptorTipo: string | null;
  qrUrlConsulta: string;
}

export interface DtoResultadoPublico {
  resolucionEmitida: boolean;
  estadoResolucion: string | null;
  numeroResolucion: string | null;
  archivoDisponible: boolean;
  cvd: string | null;
  notificacionEmitida: boolean;
  estadoNotificacion: EstadoNotificacionPublica;
  entregaEfectivaAcreditada: boolean;
  requiereIdentificacionAdicionalParaDescarga: boolean;
  canalEntregaDisponible:
    | 'CASILLA_VINCULADA'
    | 'DIGITAL_EMAIL_VERIFICADO'
    | 'RECOJO_PRESENCIAL_TICKET'
    | 'VINCULACION_O_VENTANILLA';
  canalCorreoVerificable: boolean;
  modalidadEntrega: 'CASILLA_CUENTA' | 'DIGITAL_EMAIL' | 'RECOJO_PRESENCIAL' | 'NO_DEFINIDA';
  correoVerificado: boolean;
  estadoEnvioSmtp: 'NO_APLICA' | 'PENDIENTE' | 'ACEPTADO_SMTP' | 'FALLIDO' | 'NO_CONFIGURADO';
  smtpAceptadoEn: string | null;
  ticketRecojo: DtoTicketRecojoPublico | null;
}

export interface DtoConsultaPublica {
  cut: string;
  anioFiscal: number;
  estadoTramite: string;
  tipoTramite: string | null;
  asunto: string;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  fueraDeHorario: boolean;
  canalRecepcion: string;
  totalFolios: number;
  areaActual?: string;
  pasoSiguiente: string;
  estadoPago: string;
  /** Datos del administrado enmascarados; nunca el valor integro. */
  administrado: {
    documentoEnmascarado: string | null;
    nombreEnmascarado: string | null;
  };
  documentos: DtoDocumentoPublico[];
  proveidos: DtoProveidoPublico[];
  resultadoPublico?: DtoResultadoPublico;
  recorridoPublico?: RecorridoInstitucionalDto | null;
  mensajeLegal: string;
}

interface FilaConsulta {
  expediente_id?: string | null;
  cut: string;
  anio_fiscal: number;
  estado_tramite: string;
  tipo_tramite: string | null;
  asunto: string;
  fecha_envio_real: Date;
  fecha_radicacion_legal: Date;
  fuera_de_horario: boolean;
  canal_recepcion: string;
  total_folios: number;
  numero_documento: string | null;
  nombres: string | null;
  apellido_paterno: string | null;
  apellido_materno: string | null;
  area_actual?: string | null;
  estado_pago?: string | null;
  tupa_monto?: string | number | null;
  tupa_calificacion?: string | null;
  tiene_cuenta_vinculada?: boolean | null;
}

/** Ancho de la ventana visible al redondear. */
const VENTANA_INICIAL = 2;
const VENTANA_FINAL = 3;

export class ConsultaPublicaService {
  constructor(
    private readonly pool: Pool,
    private readonly s3Client?: S3Client,
  ) {}

  async consultarPorCut(params: { cut: string; documento?: string }): Promise<DtoConsultaPublica> {
    const cliente = await this.pool.connect();
    try {
      const expediente = await this.leerExpediente(cliente, params.cut);
      if (!expediente) {
        throw new NotFoundError({
          message: 'Consulta no disponible para los datos proporcionados.',
          detail: 'Consulta no disponible para los datos proporcionados.',
        });
      }

      // Seguridad: Si se envía documento, verificar que coincida con el registrado en el expediente
      if (params.documento) {
        const docIngresado = params.documento.trim().replace(/[-\s]/g, '').toLowerCase();
        const docExpediente = (expediente.numero_documento || '').trim().replace(/[-\s]/g, '').toLowerCase();
        if (docIngresado !== docExpediente) {
          throw new NotFoundError({
            message: 'Consulta no disponible para los datos proporcionados.',
            detail: 'Consulta no disponible para los datos proporcionados.',
          });
        }
      }

      const [documentos, proveidos, resultadoPublico, recorridoPublico] = await Promise.all([
        this.leerDocumentos(cliente, params.cut),
        this.leerProveidosPublicos(cliente, params.cut),
        this.evaluarResultadoPublico(cliente, expediente),
        expediente.expediente_id
          ? construirRecorridoInstitucional(this.pool, expediente.expediente_id, { paraPublico: true })
          : Promise.resolve(null),
      ]);

      const estadoPagoReal = this.resolverEstadoPago(expediente);
      const pasoBase = resolverPasoSiguiente(expediente.estado_tramite);
      const pasoSiguiente =
        ['RESUELTO', 'ATENDIDO'].includes(expediente.estado_tramite) && !resultadoPublico.archivoDisponible
          ? 'Resolución registrada en trámite de publicación documental. El archivo oficial aún no se encuentra disponible para descarga.'
          : pasoBase;

      return {
        cut: expediente.cut,
        anioFiscal: expediente.anio_fiscal,
        estadoTramite: expediente.estado_tramite,
        tipoTramite: expediente.tipo_tramite,
        asunto: expediente.asunto,
        fechaEnvioReal: expediente.fecha_envio_real.toISOString(),
        fechaRadicacionLegal: expediente.fecha_radicacion_legal.toISOString(),
        fueraDeHorario: expediente.fuera_de_horario,
        canalRecepcion: expediente.canal_recepcion,
        totalFolios: expediente.total_folios,
        ...(expediente.area_actual ? { areaActual: expediente.area_actual } : {}),
        pasoSiguiente,
        estadoPago: estadoPagoReal,
        administrado: {
          documentoEnmascarado: enmascararDocumento(expediente.numero_documento),
          nombreEnmascarado: enmascararNombre(
            expediente.nombres,
            expediente.apellido_paterno,
            expediente.apellido_materno,
          ),
        },
        documentos,
        proveidos,
        resultadoPublico,
        ...(recorridoPublico ? { recorridoPublico } : {}),
        mensajeLegal:
          'Información pública conforme a la Ley N° 29733. Los datos personales y la entrega del documento final requieren verificación del titular.',
      };
    } finally {
      cliente.release();
    }
  }

  private resolverEstadoPago(expediente: FilaConsulta): string {
    if (expediente.estado_pago && expediente.estado_pago !== 'NO_APLICA') {
      return expediente.estado_pago;
    }
    const raw = expediente.tupa_monto;
    let montoNum = Number(raw);
    if (!Number.isFinite(montoNum) && typeof raw === 'string') {
      const m = raw.match(/([0-9]+(?:\.[0-9]+)?)/);
      if (m) montoNum = Number(m[1]);
    }
    if (Number.isFinite(montoNum) && montoNum > 0) {
      return 'PENDIENTE_ORDEN';
    }
    if (
      Number.isFinite(montoNum) &&
      montoNum === 0 &&
      String(expediente.tupa_calificacion ?? '').toUpperCase().includes('GRATUITO')
    ) {
      return 'GRATUITO';
    }
    return expediente.estado_pago || 'NO_VERIFICADO';
  }

  private async verificarObjetoMinio(s3Bucket: string | null, s3Key: string | null): Promise<boolean> {
    if (!s3Key || !this.s3Client) return false;
    const keyLimpia = s3Key.replace(/^\/+/, '');
    if (!keyLimpia) return false;
    try {
      const configS3 = obtenerConfiguracionS3();
      await this.s3Client.send(
        new HeadObjectCommand({
          Bucket: s3Bucket || configS3.bucket,
          Key: keyLimpia,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  private async evaluarResultadoPublico(
    cliente: PoolClient,
    expediente: FilaConsulta,
  ): Promise<DtoResultadoPublico> {
    const canalCorreoVerificable = smtpEstaConfigurado();
    const canalBaseFallback: 'CASILLA_VINCULADA' | 'VINCULACION_O_VENTANILLA' =
      expediente.tiene_cuenta_vinculada ? 'CASILLA_VINCULADA' : 'VINCULACION_O_VENTANILLA';

    if (!expediente.expediente_id) {
      return {
        resolucionEmitida: false,
        estadoResolucion: null,
        numeroResolucion: null,
        archivoDisponible: false,
        cvd: null,
        notificacionEmitida: false,
        estadoNotificacion: 'NO_EMITIDA',
        entregaEfectivaAcreditada: false,
        requiereIdentificacionAdicionalParaDescarga: true,
        canalEntregaDisponible: canalBaseFallback,
        canalCorreoVerificable,
        modalidadEntrega: 'NO_DEFINIDA',
        correoVerificado: false,
        estadoEnvioSmtp: 'NO_APLICA',
        smtpAceptadoEn: null,
        ticketRecojo: null,
      };
    }

    const [resQuery, notifQuery, entregaCfgQuery, envioSmtpQuery, ticketQuery] = await Promise.all([
      cliente
        .query<{
          resolucion_id: string;
          numero_resolucion: string | null;
          estado: string;
          firma_estado: string | null;
          cvd: string | null;
          s3_bucket: string | null;
          s3_key: string | null;
        }>(
          `SELECT r.resolucion_id,
                  r.numero_resolucion,
                  r.estado,
                  f.estado AS firma_estado,
                  f.cvd,
                  COALESCE(f.s3_bucket, d.s3_bucket) AS s3_bucket,
                  COALESCE(f.s3_key, d.s3_key) AS s3_key
             FROM sigd_doc.resolucion r
             LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = r.resolucion_id
             LEFT JOIN sigd_doc.documento_adjunto d ON d.documento_adjunto_id = r.resolucion_id
            WHERE r.expediente_tra_id = $1::uuid OR r.expediente_id = $1::uuid
            ORDER BY r.creado_en DESC
            LIMIT 1`,
          [expediente.expediente_id],
        )
        .catch(() => ({ rows: [] as any[] })),
      cliente
        .query<{
          estado: string;
          fecha_lectura: Date | null;
          fecha_descarga: Date | null;
          id_acuse: string | null;
        }>(
          `SELECT estado, fecha_lectura, fecha_descarga, id_acuse
             FROM sigd_auth.notificacion_casilla
            WHERE cut = $1
            ORDER BY fecha_deposito DESC
            LIMIT 1`,
          [expediente.cut],
        )
        .catch(() => ({ rows: [] as any[] })),
      cliente
        .query<{
          modalidad: 'CASILLA_CUENTA' | 'DIGITAL_EMAIL' | 'RECOJO_PRESENCIAL';
          correo_verificado: boolean;
        }>(
          `SELECT modalidad, correo_verificado
             FROM sigd_tra.expediente_entrega_configuracion
            WHERE expediente_id = $1::uuid
            LIMIT 1`,
          [expediente.expediente_id],
        )
        .catch(() => ({ rows: [] as any[] })),
      cliente
        .query<{
          estado_envio: 'PENDIENTE' | 'ACEPTADO_SMTP' | 'FALLIDO' | 'NO_CONFIGURADO';
          enviado_en: Date | null;
        }>(
          `SELECT estado_envio, enviado_en
             FROM sigd_tra.entrega_registro_envio
            WHERE expediente_id = $1::uuid
              AND tipo_correo IN ('RESULTADO_DISPONIBLE', 'TICKET_PRESENCIAL')
            ORDER BY creado_en DESC
            LIMIT 1`,
          [expediente.expediente_id],
        )
        .catch(() => ({ rows: [] as any[] })),
      cliente
        .query<{
          codigo_recojo: string;
          tipo_documento: string;
          unidad_responsable: string;
          fecha_disponibilidad: Date;
          instrucciones: string;
          estado: 'DISPONIBLE_RECOJO' | 'ENTREGADO' | 'ANULADO';
          fecha_entrega: Date | null;
          receptor_tipo: string | null;
        }>(
          `SELECT codigo_recojo, tipo_documento, unidad_responsable, fecha_disponibilidad,
                  instrucciones, estado, fecha_entrega, receptor_tipo
             FROM sigd_tra.ticket_recojo_presencial
            WHERE expediente_id = $1::uuid
              AND estado IN ('DISPONIBLE_RECOJO', 'ENTREGADO')
            ORDER BY creado_en DESC
            LIMIT 1`,
          [expediente.expediente_id],
        )
        .catch(() => ({ rows: [] as any[] })),
    ]);

    const resRow = resQuery.rows[0];
    const esBorrador =
      !resRow || ['BORRADOR', 'BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA'].includes(resRow.estado);
    const firmadaDigitalmente = resRow?.firma_estado === 'FIRMADO_DIGITALMENTE';
    const resolucionEmitida = Boolean(resRow && !esBorrador && firmadaDigitalmente);

    let archivoDisponible = false;
    if (resolucionEmitida && resRow?.s3_key) {
      archivoDisponible = await this.verificarObjetoMinio(resRow.s3_bucket, resRow.s3_key);
    }

    const cfgRow = entregaCfgQuery.rows[0];
    const modalidadEntrega = cfgRow?.modalidad ?? (expediente.tiene_cuenta_vinculada ? 'CASILLA_CUENTA' : 'NO_DEFINIDA');
    const correoVerificado = Boolean(cfgRow?.correo_verificado);

    const envioRow = envioSmtpQuery.rows[0];
    const estadoEnvioSmtp = envioRow?.estado_envio ?? 'NO_APLICA';
    const smtpAceptadoEn = envioRow?.enviado_en ? new Date(envioRow.enviado_en).toISOString() : null;

    const ticketRow = ticketQuery.rows[0];
    const frontendBase = obtenerUrlBasePublica();
    const ticketRecojo: DtoTicketRecojoPublico | null =
      resolucionEmitida && archivoDisponible && ticketRow
        ? {
            codigoRecojo: ticketRow.codigo_recojo,
            tipoDocumento: ticketRow.tipo_documento,
            unidadResponsable: ticketRow.unidad_responsable,
            fechaDisponibilidad: new Date(ticketRow.fecha_disponibilidad).toISOString(),
            instrucciones: ticketRow.instrucciones,
            estado: ticketRow.estado,
            fechaEntrega: ticketRow.fecha_entrega ? new Date(ticketRow.fecha_entrega).toISOString() : null,
            receptorTipo: ticketRow.receptor_tipo ?? null,
            qrUrlConsulta: `${frontendBase}/consulta/${encodeURIComponent(expediente.cut)}`,
          }
        : null;

    let canalEntregaDisponible: DtoResultadoPublico['canalEntregaDisponible'] = canalBaseFallback;
    if (modalidadEntrega === 'DIGITAL_EMAIL' && correoVerificado) {
      canalEntregaDisponible = 'DIGITAL_EMAIL_VERIFICADO';
    } else if (modalidadEntrega === 'RECOJO_PRESENCIAL' && ticketRecojo) {
      canalEntregaDisponible = 'RECOJO_PRESENCIAL_TICKET';
    }

    const notifRow = notifQuery.rows[0];
    let estadoNotificacion: EstadoNotificacionPublica = 'NO_EMITIDA';
    let entregaEfectivaAcreditada = false;

    if (notifRow?.id_acuse || ticketRecojo?.estado === 'ENTREGADO') {
      estadoNotificacion = 'ACUSE_CONFIRMADO';
      entregaEfectivaAcreditada = true;
    } else if (notifRow?.fecha_descarga || notifRow?.estado === 'DESCARGADA') {
      estadoNotificacion = 'DESCARGADA';
      entregaEfectivaAcreditada = true;
    } else if (notifRow?.fecha_lectura || notifRow?.estado === 'LEIDO' || notifRow?.estado === 'VISUALIZADA') {
      estadoNotificacion = 'LEIDA';
      entregaEfectivaAcreditada = true;
    } else if (estadoEnvioSmtp === 'ACEPTADO_SMTP') {
      // Aceptación SMTP != lectura ni entrega física confirmada
      estadoNotificacion = 'ENVIADO_SMTP_SIN_CONFIRMAR_LECTURA';
      entregaEfectivaAcreditada = false;
    } else if (notifRow) {
      estadoNotificacion = 'PUESTA_A_DISPOSICION';
      entregaEfectivaAcreditada = false;
    }

    return {
      resolucionEmitida,
      estadoResolucion: resRow?.estado ?? null,
      numeroResolucion: resolucionEmitida ? resRow?.numero_resolucion ?? null : null,
      archivoDisponible,
      cvd: resolucionEmitida ? resRow?.cvd ?? null : null,
      notificacionEmitida: Boolean(notifRow),
      estadoNotificacion,
      entregaEfectivaAcreditada,
      requiereIdentificacionAdicionalParaDescarga: true,
      canalEntregaDisponible,
      canalCorreoVerificable,
      modalidadEntrega,
      correoVerificado,
      estadoEnvioSmtp,
      smtpAceptadoEn,
      ticketRecojo,
    };
  }

  private async leerExpediente(cliente: PoolClient, cut: string): Promise<FilaConsulta | undefined> {
    const resultado = await cliente.query<FilaConsulta>(
      `SELECT e.expediente_id,
              e.codigo_expediente AS cut,
              EXTRACT(YEAR FROM e.fecha_radicacion)::int AS anio_fiscal,
              COALESCE(rut.estado_nuevo, e.estado) AS estado_tramite,
              tv.denominacion_original AS tipo_tramite,
              tv.monto_original AS tupa_monto,
              tv.calificacion AS tupa_calificacion,
              COALESCE(tr.asunto, tv.denominacion_original, e.codigo_expediente) AS asunto,
              COALESCE(ar.fecha_ingreso, e.fecha_radicacion) AS fecha_envio_real,
              e.fecha_radicacion AS fecha_radicacion_legal,
              (ar.fecha_ingreso IS NOT NULL AND ar.fecha_ingreso < e.fecha_radicacion) AS fuera_de_horario,
              COALESCE(ar.canal_ingreso, 'MESA_VIRTUAL') AS canal_recepcion,
              COALESCE((SELECT MAX(f.folio_fin) FROM sigd_tra.expediente_documento_folio f
                         WHERE f.expediente_id = e.expediente_id), 0)::int AS total_folios,
              p.id_documento AS numero_documento,
              pn.nombres,
              split_part(pn.apellidos, ' ', 1) AS apellido_paterno,
              NULLIF(substring(pn.apellidos FROM position(' ' IN pn.apellidos) + 1), pn.apellidos) AS apellido_materno,
              op.estado AS estado_pago,
              (e.id_usuario_creador IS NOT NULL OR EXISTS (
                SELECT 1 FROM sigd_tra.solicitud_vinculacion_expediente sv
                 WHERE sv.expediente_id = e.expediente_id AND sv.estado = 'APROBADA'
              )) AS tiene_cuenta_vinculada
         FROM sigd_tra.expediente e
         LEFT JOIN sigd_tra.tramite tr ON tr.expediente_id = e.expediente_id
         JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_rut.estado_actual_expediente rut ON rut.expediente_id = e.expediente_id
         LEFT JOIN LATERAL (
           SELECT o.estado
             FROM sigd_tra.orden_pago o
            WHERE o.expediente_id = e.expediente_id
            ORDER BY CASE WHEN o.tipo_orden = 'PRINCIPAL' THEN 0 ELSE 1 END,
                     o.fecha_creacion DESC
            LIMIT 1
         ) op ON TRUE
         LEFT JOIN LATERAL (
           SELECT a.fecha_ingreso, a.canal_ingreso, a.anulado
             FROM sigd_tra.asiento_registro a
            WHERE a.expediente_id = e.expediente_id
            ORDER BY a.fecha_ingreso ASC LIMIT 1
         ) ar ON TRUE
         LEFT JOIN LATERAL (
           SELECT v.denominacion_original, COALESCE(p2.monto::text, v.monto_original) AS monto_original, p2.calificacion
             FROM sigd_doc.expediente_tupa_vinculo x
             JOIN sigd_doc.tupa_registro_version v ON v.registro_version_id = x.registro_version_id
             LEFT JOIN sigd_doc.tupa_procedimiento p2 ON p2.registro_version_id = v.registro_version_id
            WHERE x.expediente_id = e.expediente_id
            ORDER BY x.vinculado_en DESC LIMIT 1
         ) tv ON TRUE
        WHERE e.codigo_expediente = $1
          AND e.estado <> 'ANULADO'
          AND COALESCE(ar.anulado, FALSE) = FALSE`,
      [cut],
    );
    return resultado.rows[0];
  }

  private async leerDocumentos(cliente: PoolClient, cut: string): Promise<DtoDocumentoPublico[]> {
    void cliente;
    void cut;
    return [];
  }

  private async leerProveidosPublicos(cliente: PoolClient, cut: string): Promise<DtoProveidoPublico[]> {
    void cliente;
    void cut;
    return [];
  }
}

export function enmascararDocumento(documento: string | null): string | null {
  if (!documento) return null;
  const limpio = documento.trim();
  const longitud = limpio.length;
  if (longitud <= VENTANA_INICIAL + VENTANA_FINAL) {
    return '*'.repeat(longitud);
  }
  const cabeza = limpio.slice(0, VENTANA_INICIAL);
  const cola = limpio.slice(-VENTANA_FINAL);
  const ocultos = '*'.repeat(longitud - VENTANA_INICIAL - VENTANA_FINAL);
  return `${cabeza}${ocultos}${cola}`;
}

export function enmascararNombre(
  nombres: string | null,
  apellidoPaterno: string | null,
  apellidoMaterno: string | null,
): string | null {
  const componentes = [nombres, apellidoPaterno, apellidoMaterno]
    .filter((valor): valor is string => Boolean(valor && valor.trim()))
    .map((valor) => valor.trim().split(/\s+/)[0]);

  if (componentes.length === 0) return null;

  return componentes
    .map((componente) => {
      const inicial = componente.charAt(0).toUpperCase();
      const ocultos = '*'.repeat(Math.max(componente.length - 1, 1));
      return `${inicial}${ocultos}`;
    })
    .join(' ');
}
