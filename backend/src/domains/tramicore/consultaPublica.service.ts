import type { Pool, PoolClient } from 'pg';
import { NotFoundError } from '../../shared/domain/errors/index.js';
import type { ConsultaPublicaParams } from './tramites.schemas.js';
import {
  evaluarEntregaDocumentoCiudadano,
  type CategoriaDocumentoEntrega,
  type ResolucionMetaEntrega,
} from '../../core/storage/documentoEntrega.policy.js';

/**
 * T-BE-TC-04 · Consulta pública de expediente por CUT con minimización de datos.
 *
 * Principio rector: el endpoint #16 no debe proyectar datos de contacto del administrado
 * conforme a la Ley N° 29733 (Ley de Protección de Datos Personales).
 * Este servicio devuelve un DTO cerrado con datos enmascarados, estado económico,
 * documentos adjuntos y la línea de tiempo cronológica institucional de movimientos públicos.
 */

export interface DtoDocumentoPublico {
  documentoId?: string;
  nombreArchivo: string;
  contentType: string;
  hashSha256: string;
  categoria?: CategoriaDocumentoEntrega;
  tipoDocumental?: string;
  estadoFirmaRegistrado?: 'FIRMADO_REGISTRADO' | 'PENDIENTE_FIRMA' | 'NO_REQUIERE_FIRMA';
  descargable?: boolean;
}

export interface DtoProveidoPublico {
  numero: string;
  fechaEmision: string;
  resumen: string;
}

export interface DtoOfertaParcialPublica {
  expedienteId: string;
  ofertaId: string;
  cantidadSolicitada: number;
  cantidadOfrecida: number;
  varianteOfrecida: string | null;
  precioUnitarioOfrecido: string;
  importeTotalOfrecido: string;
  unidadCobro: string;
  condiciones: string;
  estado: string;
}

export interface DtoOrdenPagoPublica {
  codigo: string;
  importe: string;
  moneda: string;
  fechaEmision: string;
  indicaciones: string;
  estado: string;
}

export interface DtoMovimientoPublico {
  secuencia: number;
  fechaHora: string;
  etapa: string;
  descripcion: string;
  unidadOrganica: string;
  areaOrigen?: string;
  areaDestino?: string;
  responsable?: string;
  estadoAnterior?: string;
  estado: string;
  categoriaMovimiento?: 'MOVIMIENTO_ECONOMICO' | 'TRANSFERENCIA_CUSTODIA' | 'ACTUACION_DOCUMENTAL';
  trasladaCustodia?: boolean;
  estadoRecepcion?: 'DERIVADO_PENDIENTE_RECEPCION' | 'RECEPCIONADO' | 'NO_APLICA';
  fechaRecepcion?: string | null;
  documentoSustento?: string;
  observaciones?: string;
  detallesPublicos?: {
    codigoVerificacion?: string;
    custodiaFisica?: boolean;
    observado?: boolean;
    subsanado?: boolean;
  };
}

export interface DtoConsultaPublica {
  cut: string;
  anioFiscal: number;
  estadoTramite: string;
  areaActualConfirmada?: string;
  derivadoPendienteRecepcion?: boolean;
  tipoTramite: string | null;
  asunto: string;
  fechaEnvioReal: string;
  fechaRadicacionLegal: string;
  fueraDeHorario: boolean;
  canalRecepcion: string;
  totalFolios: number;
  /** Datos del administrado enmascarados; datos completos sólo bajo autorización institucional o titularidad. */
  administrado: {
    documentoEnmascarado: string | null;
    nombreEnmascarado: string | null;
    documentoCompleto?: string | null;
    nombreCompleto?: string | null;
  };
  documentos: DtoDocumentoPublico[];
  proveidos: DtoProveidoPublico[];
  movimientos?: DtoMovimientoPublico[];
  mensajeLegal: string;
  condicionEconomica?: 'PENDIENTE DE PAGO' | 'PAGO VERIFICADO' | 'GRATUITO' | null;
  ordenPago?: DtoOrdenPagoPublica | null;
  ofertaParcialPendiente?: DtoOfertaParcialPublica | null;
  futResumen?: {
    futId: string;
    nombreArchivo: string;
    sha256Pdf: string;
    paginas: number;
    folioInicio: number | null;
    folioFin: number | null;
    veracidadVersion: string;
    veracidadAceptadaEn: string;
    plantillaVersion?: string | null;
    descargable: boolean;
  } | null;
  cargoRecepcion?: {
    cargoId: string;
    numeroCargo: string;
    nombreArchivo: string;
    fechaRecepcion: string;
    operadorNombreCompleto: string;
    operadorCargo: string;
    areaAtencionNombre: string;
    estadoRecepcion: string;
    sha256Pdf: string;
    paginas: number;
    folioInicio: number | null;
    folioFin: number | null;
    descargable: boolean;
  } | null;
}

interface FilaConsulta {
  cut: string;
  anio_fiscal: number;
  estado_tramite: string;
  area_actual_confirmada?: string | null;
  tipo_tramite: string | null;
  asunto: string;
  fecha_envio_real: Date;
  fecha_radicacion_legal: Date;
  fuera_de_horario: boolean;
  canal_recepcion: string;
  total_folios: number;
  tipo_documento: string | null;
  numero_documento: string | null;
  nombres: string | null;
  apellido_paterno: string | null;
  apellido_materno: string | null;
  orden_id?: string | null;
  orden_codigo?: string | null;
  orden_importe?: string | null;
  orden_moneda?: string | null;
  orden_fecha?: Date | null;
  pago_verificado?: boolean | null;
  estado_pago?: string | null;
  tarifa_importe?: number | null;
}

interface FilaDocumento {
  documento_adjunto_id?: string | null;
  s3_key?: string | null;
  nombre_archivo: string;
  content_type: string;
  hash_sha256: string;
  exige_firma_tipo_doc?: boolean | null;
  tipo_doc_codigo?: string | null;
  tipo_doc_nombre?: string | null;
  firma_estado?: string | null;
  desglosado?: boolean | null;
}

interface FilaMovimientoBD {
  secuencia: number | string;
  fecha_hora: Date | string;
  evento: string;
  estado_anterior: string;
  estado_nuevo: string;
  datos: Record<string, unknown> | null;
  area_nombre?: string | null;
  area_origen_nombre?: string | null;
  area_destino_nombre?: string | null;
}

export class ConsultaPublicaService {
  constructor(private readonly pool: Pool) {}

  async consultarPorCut(
    params: ConsultaPublicaParams,
    opciones?: { esFuncionario?: boolean; esTitular?: boolean; soloResumenPublico?: boolean; permitirDatosCompletos?: boolean }
  ): Promise<DtoConsultaPublica> {
    const cliente = await this.pool.connect();
    try {
      const expediente = await this.leerExpediente(cliente, params.cut);
      if (!expediente) {
        // Se responde 404 también cuando el expediente existe pero está anulado
        // lógicamente, para no confirmar la existencia de un CUT cancelado.
        throw new NotFoundError({
          message: 'No existe un expediente con el CUT consultado.',
          detail:
            'No se encontró ningún expediente vigente con ese CUT. Si el expediente fue ' +
            'anulado se responde igual, para no confirmar la existencia de un CUT cancelado.',
        });
      }

      const soloResumenPublico = opciones?.soloResumenPublico === true;
      if (soloResumenPublico) {
        const movimientos = await this.leerMovimientosPublicos(cliente, params.cut, expediente, true);
        return {
          cut: expediente.cut,
          anioFiscal: expediente.anio_fiscal,
          estadoTramite: expediente.estado_tramite,
          areaActualConfirmada: expediente.area_actual_confirmada ?? 'No registrado',
          derivadoPendienteRecepcion: expediente.estado_tramite === 'DERIVADO',
          tipoTramite: expediente.tipo_tramite,
          asunto: expediente.tipo_tramite ?? 'Trámite Institucional Registrado',
          fechaEnvioReal: expediente.fecha_envio_real.toISOString(),
          fechaRadicacionLegal: expediente.fecha_radicacion_legal.toISOString(),
          fueraDeHorario: expediente.fuera_de_horario,
          canalRecepcion: expediente.canal_recepcion,
          totalFolios: expediente.total_folios,
          administrado: {
            documentoEnmascarado: null,
            nombreEnmascarado: null,
          },
          documentos: [],
          proveidos: [],
          movimientos,
          mensajeLegal:
            'Vista resumida de seguimiento general (sin credencial). Conforme a la Ley N° 29733 y Ley N° 27444, no se exponen datos personales, adjuntos, órdenes de pago, recibos ni proveídos internos sin token de seguimiento o sesión autorizada.',
          condicionEconomica: null,
          ordenPago: null,
        };
      }

      const [documentos, proveidos, movimientos, futResumen, cargoRecepcion] = await Promise.all([
        this.leerDocumentos(cliente, params.cut, Boolean(opciones?.esTitular || opciones?.esFuncionario), Boolean(opciones?.esFuncionario)),
        this.leerProveidosPublicos(cliente, params.cut),
        this.leerMovimientosPublicos(cliente, params.cut, expediente, false),
        this.leerFutResumen(cliente, params.cut, Boolean(opciones?.esTitular || opciones?.esFuncionario)),
        this.leerCargoRecepcionResumen(cliente, params.cut, Boolean(opciones?.esTitular || opciones?.esFuncionario)),
      ]);

      let condicionEconomica: 'PENDIENTE DE PAGO' | 'PAGO VERIFICADO' | 'GRATUITO' | null = null;
      let ordenPago: DtoOrdenPagoPublica | null = null;

      if (expediente.orden_id) {
        if (expediente.pago_verificado) {
          condicionEconomica = 'PAGO VERIFICADO';
        } else {
          condicionEconomica = 'PENDIENTE DE PAGO';
        }
        ordenPago = {
          codigo: expediente.orden_codigo ?? '',
          importe: expediente.orden_importe ?? '0.00',
          moneda: expediente.orden_moneda ?? 'PEN',
          fechaEmision: expediente.orden_fecha
            ? expediente.orden_fecha instanceof Date
              ? expediente.orden_fecha.toISOString()
              : String(expediente.orden_fecha)
            : new Date().toISOString(),
          indicaciones:
            'Pague en efectivo en la caja de Tesorería del Instituto indicando su CUT o código de orden. La orden no acredita pago hasta su recepción en caja.',
          estado: expediente.pago_verificado ? 'VERIFICADO' : (expediente.estado_pago ?? 'PENDIENTE'),
        };
      } else if (expediente.tarifa_importe !== undefined && expediente.tarifa_importe !== null) {
        if (Number(expediente.tarifa_importe) === 0) {
          condicionEconomica = 'GRATUITO';
        } else {
          condicionEconomica = 'PENDIENTE DE PAGO';
        }
      }

      const tieneAccesoDatosCompletos = Boolean(opciones?.esFuncionario || opciones?.esTitular);
      const puedeExponerIdentidadCompleta = Boolean(
        opciones?.esFuncionario || (opciones?.esTitular && opciones?.permitirDatosCompletos)
      );
      let ofertaParcialPendiente: DtoOfertaParcialPublica | null = null;
      if (tieneAccesoDatosCompletos) {
        const ofertaRes = await cliente.query<{
          expediente_id: string;
          oferta_id: string;
          cantidad_solicitada: string;
          cantidad_ofrecida: string;
          variante_ofrecida: string | null;
          precio_unitario_ofrecido: string;
          importe_total_ofrecido: string;
          unidad_cobro: string;
          condiciones: string;
          estado: string;
        }>(
          `SELECT o.expediente_id::text, o.oferta_id::text,
                  o.cantidad_solicitada::text, o.cantidad_ofrecida::text,
                  o.variante_ofrecida, o.precio_unitario_ofrecido::text,
                  o.importe_total_ofrecido::text, o.unidad_cobro,
                  o.condiciones, o.estado
             FROM sigd_tra.oferta_disponibilidad_parcial o
             JOIN sigd_doc.expediente e ON e.expediente_id = o.expediente_id
            WHERE e.codigo_expediente = $1
              AND o.estado = 'PENDIENTE_RESPUESTA'
            ORDER BY o.emitida_en DESC
            LIMIT 1`,
          [expediente.cut],
        ).catch(() => ({ rows: [] }));
        if (ofertaRes.rows[0]) {
          const of = ofertaRes.rows[0];
          ofertaParcialPendiente = {
            expedienteId: of.expediente_id,
            ofertaId: of.oferta_id,
            cantidadSolicitada: Number(of.cantidad_solicitada),
            cantidadOfrecida: Number(of.cantidad_ofrecida),
            varianteOfrecida: of.variante_ofrecida,
            precioUnitarioOfrecido: of.precio_unitario_ofrecido,
            importeTotalOfrecido: of.importe_total_ofrecido,
            unidadCobro: of.unidad_cobro,
            condiciones: of.condiciones,
            estado: of.estado,
          };
        }
      }
      const nombreCompleto = puedeExponerIdentidadCompleta
        ? [expediente.nombres, expediente.apellido_paterno, expediente.apellido_materno].filter(Boolean).join(' ') || null
        : undefined;
      const documentoCompleto = puedeExponerIdentidadCompleta ? expediente.numero_documento : undefined;

      return {
        cut: expediente.cut,
        anioFiscal: expediente.anio_fiscal,
        estadoTramite: expediente.estado_tramite,
        areaActualConfirmada: expediente.area_actual_confirmada ?? 'No registrado',
        derivadoPendienteRecepcion: expediente.estado_tramite === 'DERIVADO',
        tipoTramite: expediente.tipo_tramite,
        asunto: expediente.asunto,
        fechaEnvioReal: expediente.fecha_envio_real.toISOString(),
        fechaRadicacionLegal: expediente.fecha_radicacion_legal.toISOString(),
        fueraDeHorario: expediente.fuera_de_horario,
        canalRecepcion: expediente.canal_recepcion,
        totalFolios: expediente.total_folios,
        administrado: {
          documentoEnmascarado: enmascararDocumento(expediente.numero_documento),
          nombreEnmascarado: enmascararNombre(
            expediente.nombres,
            expediente.apellido_paterno,
            expediente.apellido_materno
          ),
          documentoCompleto,
          nombreCompleto,
        },
        documentos,
        proveidos,
        movimientos,
        mensajeLegal:
          'Información pública conforme a la Ley N° 29733 y Ley N° 27444. Los datos personales han sido ' +
          'enmascarados conforme al principio de minimización.' +
          (condicionEconomica === 'PENDIENTE DE PAGO' && ordenPago?.codigo
            ? ' Estado económico: PENDIENTE DE PAGO en Tesorería. Debe abonar la tasa en la caja institucional indicando su CUT o código de orden.'
            : condicionEconomica === 'PENDIENTE DE PAGO' && !ordenPago?.codigo
            ? ' Estado económico: Pago todavía no habilitado. El área responsable verificará previamente la disponibilidad o tarifa aplicable antes de emitir una orden de pago.'
            : condicionEconomica === 'PAGO VERIFICADO'
            ? ' Estado económico: PAGO VERIFICADO. Su expediente continúa su curso institucional.'
            : ''),
        condicionEconomica,
        ordenPago,
        ...(ofertaParcialPendiente ? { ofertaParcialPendiente } : {}),
        ...(futResumen ? { futResumen } : {}),
        ...(cargoRecepcion ? { cargoRecepcion } : {}),
      };
    } finally {
      cliente.release();
    }
  }

  private async leerExpediente(cliente: PoolClient, cut: string): Promise<FilaConsulta | undefined> {
    const resultado = await cliente.query<FilaConsulta>(
      `SELECT te.codigo_expediente AS cut,
              EXTRACT(YEAR FROM COALESCE(e.fecha_registro, te.fecha_radicacion))::integer AS anio_fiscal,
              COALESCE(
                estado_actual.estado_nuevo,
                (SELECT m.estado_nuevo FROM sigd_rut.movimiento_tramite m WHERE m.expediente_id = te.expediente_id ORDER BY m.secuencia DESC, m.fecha_hora DESC LIMIT 1),
                te.estado,
                'REGISTRADO'
              ) AS estado_tramite,
              COALESCE(
                area_actual.nombre,
                CASE
                  WHEN COALESCE(estado_actual.estado_nuevo, te.estado, 'REGISTRADO') IN ('REGISTRADO', 'PENDIENTE_PAGO', 'PENDIENTE_DISPONIBILIDAD', 'RECEPCIONADO', 'EN_CALIFICACION', 'OBSERVADO', 'SUBSANADO')
                    THEN CASE WHEN COALESCE(a.canal_ingreso, 'MESA_VIRTUAL') = 'MESA_VIRTUAL' THEN 'Mesa de Partes Virtual' ELSE 'Mesa de Partes' END
                  ELSE NULL
                END,
                area_doc.nombre,
                'Mesa de Partes'
              ) AS area_actual_confirmada,
              COALESCE(tt.denominacion, 'Trámite General') AS tipo_tramite,
              COALESCE(e.asunto, a.asunto, te.numero, 'Solicitud de Trámite General') AS asunto,
              COALESCE(e.fecha_registro, a.fecha_ingreso, te.fecha_radicacion) AS fecha_envio_real,
              te.fecha_radicacion AS fecha_radicacion_legal,
              COALESCE((te.fecha_radicacion::date > e.fecha_registro::date), false) AS fuera_de_horario,
              COALESCE(a.canal_ingreso, 'MESA_VIRTUAL') AS canal_recepcion,
              COALESCE(f.total_folios, 0)::integer AS total_folios,
              CASE WHEN primer_documento.tipo_documental_id IS NULL THEN NULL
                   ELSE COALESCE(td.nombre, td_te.nombre) END AS tipo_documento,
              p.id_documento AS numero_documento,
              COALESCE(pn.nombres, pj.razon_social) AS nombres,
              pn.apellidos AS apellido_paterno,
              NULL::text AS apellido_materno,
              op.orden_id,
              op.orden_codigo,
              op.orden_importe,
              op.orden_moneda,
              op.orden_fecha,
              op.pago_verificado,
              op.estado_pago,
              tf.tarifa_importe
         FROM sigd_tra.expediente te
         LEFT JOIN sigd_doc.expediente e
           ON e.expediente_id = te.expediente_id
         LEFT JOIN sigd_rut.estado_actual_expediente estado_actual
           ON estado_actual.expediente_id = te.expediente_id
         LEFT JOIN sigd_org.area area_actual
           ON area_actual.area_id::text = NULLIF(estado_actual.area_actual_id, '')
         LEFT JOIN sigd_org.area area_doc
           ON area_doc.area_id = e.area_actual_id
         LEFT JOIN sigd_doc.tipo_documento td_te
           ON td_te.tipo_documental_id = te.tipo_documental_id
         LEFT JOIN sigd_doc.expediente_tipo_tramite tt
                ON tt.expediente_id = e.expediente_id
         LEFT JOIN sigd_auth.persona p
                ON p.id_persona = COALESCE(te.solicitante_id, e.solicitante_id)
         LEFT JOIN sigd_auth.persona_natural pn
                ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj
                ON pj.id_persona = p.id_persona
         LEFT JOIN LATERAL (
              SELECT da.tipo_documental_id
                FROM sigd_doc.documento_adjunto da
               WHERE da.expediente_id = e.expediente_id
               ORDER BY da.creado_en, da.documento_adjunto_id
               LIMIT 1
         ) primer_documento ON TRUE
         LEFT JOIN sigd_doc.tipo_documento td
                ON td.tipo_documental_id = primer_documento.tipo_documental_id
         LEFT JOIN LATERAL (
              SELECT MAX(df.folio_fin) AS total_folios
                FROM sigd_tra.expediente_documento_folio df
               WHERE df.expediente_id = te.expediente_id
         ) f ON TRUE
         LEFT JOIN LATERAL (
              SELECT ar.canal_ingreso, ar.asunto, ar.fecha_ingreso
                FROM sigd_tra.asiento_registro ar
               WHERE ar.expediente_id = te.expediente_id
                 AND ar.anulado = FALSE
               ORDER BY ar.fecha_ingreso DESC, ar.numero_registro DESC
               LIMIT 1
         ) a ON TRUE
         LEFT JOIN LATERAL (
              SELECT
                o.id AS orden_id,
                o.codigo AS orden_codigo,
                o.importe::text AS orden_importe,
                o.moneda AS orden_moneda,
                o.creado_en AS orden_fecha,
                EXISTS(
                  SELECT 1 FROM sigd_tes.pago p
                  WHERE p.orden_id = o.id AND p.estado = 'VERIFICADO'
                    AND NOT EXISTS (SELECT 1 FROM sigd_tes.devolucion d WHERE d.pago_id = p.id AND d.estado <> 'RECHAZADA')
                ) AS pago_verificado,
                COALESCE(
                  (SELECT p.estado FROM sigd_tes.pago p WHERE p.orden_id = o.id ORDER BY p.creado_en DESC, p.id DESC LIMIT 1),
                  'PENDIENTE'
                ) AS estado_pago
              FROM sigd_tes.orden_pago o
              LEFT JOIN sigd_tes.aplicacion_pago ap ON ap.orden_id = o.id
              WHERE ap.expediente_id = te.expediente_id OR o.clave_solicitud = te.expediente_id
              ORDER BY o.creado_en DESC, o.id DESC
              LIMIT 1
         ) op ON TRUE
         LEFT JOIN LATERAL (
              SELECT f.importe::numeric(14,2) AS tarifa_importe
              FROM sigd_tes.tarifa f
              WHERE f.tipo_tramite_id = e.tipo_tramite_id
                AND f.estado = 'VALIDADA'
                AND f.vigente_desde <= (now() AT TIME ZONE 'America/Lima')::date
                AND (f.vigente_hasta IS NULL OR f.vigente_hasta >= (now() AT TIME ZONE 'America/Lima')::date)
              LIMIT 1
         ) tf ON TRUE
        WHERE te.codigo_expediente = $1
          AND te.estado <> 'ANULADO'`,
      [cut]
    );
    return resultado.rows[0];
  }

  private async leerDocumentos(
    cliente: PoolClient,
    cut: string,
    incluirDescargaAutorizada = false,
    esFuncionario = false,
  ): Promise<DtoDocumentoPublico[]> {
    const resultado = await cliente.query<FilaDocumento>(
      `SELECT da.documento_adjunto_id::text AS documento_adjunto_id,
              COALESCE(f.s3_key, da.s3_key) AS s3_key,
              da.nombre_archivo,
              da.mime_type AS content_type,
              COALESCE(f.sha256_firmado, da.sha256) AS hash_sha256,
              td.exige_firma AS exige_firma_tipo_doc,
              td.codigo AS tipo_doc_codigo,
              td.nombre AS tipo_doc_nombre,
              f.estado AS firma_estado,
              COALESCE(da.desglosado, FALSE) AS desglosado
         FROM sigd_doc.documento_adjunto da
         JOIN sigd_doc.expediente e ON e.expediente_id = da.expediente_id
         LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
         LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = da.documento_adjunto_id
        WHERE e.codigo_expediente = $1
        ORDER BY da.nombre_archivo, da.documento_adjunto_id`,
      [cut]
    );

    let resoluciones: ResolucionMetaEntrega[] = [];
    let certsEstudios: {
      documento_adjunto_id?: string | null;
      numero_borrador: string;
      numero_certificado: string | null;
      estado: string;
      modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
      estado_revision?: string | null;
      es_firma_digital_criptografica?: boolean | null;
      categoria_fisica?: string | null;
    }[] = [];
    let certsIngles: typeof certsEstudios = [];
    let digitalizadosMetaMap = new Map<string, {
      estado_revision: string;
      es_firma_digital_criptografica: boolean;
      categoria_fisica: string;
      codigo_tramite: string | null;
    }>();
    if (resultado.rows.length > 0) {
      const [resQ, certEstQ, certIngQ, digMetaQ] = await Promise.all([
        cliente
          .query<ResolucionMetaEntrega>(
            `SELECT r.numero_borrador, r.numero_resolucion, r.tipo_resolucion, r.estado, r.hash_pades, r.firmado_en
               FROM sigd_doc.resolucion r
               JOIN sigd_doc.expediente e ON e.expediente_id = r.expediente_id
              WHERE e.codigo_expediente = $1`,
            [cut],
          )
          .catch(() => ({ rows: [] as ResolucionMetaEntrega[] })),
        cliente
          .query<{
            documento_adjunto_id: string | null;
            numero_borrador: string;
            numero_certificado: string | null;
            estado: string;
            modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
            estado_revision?: string | null;
            es_firma_digital_criptografica?: boolean | null;
            categoria_fisica?: string | null;
          }>(
            `SELECT c.documento_adjunto_id::text, c.numero_borrador, c.numero_certificado, c.estado,
                    c.modalidad_documento, dm.estado_revision, dm.es_firma_digital_criptografica, dm.categoria_fisica
               FROM sigd_doc.certificado_estudios_superiores c
               JOIN sigd_doc.expediente e ON e.expediente_id = c.expediente_id
               LEFT JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = c.documento_adjunto_id
              WHERE e.codigo_expediente = $1 AND c.estado <> 'ANULADO'`,
            [cut],
          )
          .catch(async () =>
            cliente
              .query<{
                documento_adjunto_id: string | null;
                numero_borrador: string;
                numero_certificado: string | null;
                estado: string;
              }>(
                `SELECT c.documento_adjunto_id::text, c.numero_borrador, c.numero_certificado, c.estado
                   FROM sigd_doc.certificado_estudios_superiores c
                   JOIN sigd_doc.expediente e ON e.expediente_id = c.expediente_id
                  WHERE e.codigo_expediente = $1`,
                [cut],
              )
              .catch(() => ({ rows: [] })),
          ),
        cliente
          .query<{
            documento_adjunto_id: string | null;
            numero_borrador: string;
            numero_certificado: string | null;
            estado: string;
            modalidad_documento?: 'FISICO_DIGITALIZADO' | 'ELECTRONICO_PADES_HISTORICO' | null;
            estado_revision?: string | null;
            es_firma_digital_criptografica?: boolean | null;
            categoria_fisica?: string | null;
          }>(
            `SELECT c.documento_adjunto_id::text, c.numero_borrador, c.numero_certificado, c.estado,
                    c.modalidad_documento, dm.estado_revision, dm.es_firma_digital_criptografica, dm.categoria_fisica
               FROM sigd_doc.certificado_ingles c
               JOIN sigd_doc.expediente e ON e.expediente_id = c.expediente_id
               LEFT JOIN sigd_doc.documento_digitalizado_meta dm ON dm.documento_adjunto_id = c.documento_adjunto_id
              WHERE e.codigo_expediente = $1 AND c.estado <> 'ANULADO'`,
            [cut],
          )
          .catch(() => ({ rows: [] })),
        cliente
          .query<{
            documento_adjunto_id: string;
            estado_revision: string;
            es_firma_digital_criptografica: boolean;
            categoria_fisica: string;
            codigo_tramite: string | null;
          }>(
            `SELECT dm.documento_adjunto_id::text, dm.estado_revision, dm.es_firma_digital_criptografica,
                    dm.categoria_fisica, tt.codigo AS codigo_tramite
               FROM sigd_doc.documento_digitalizado_meta dm
               JOIN sigd_doc.expediente e ON e.expediente_id = dm.expediente_id
               LEFT JOIN sigd_doc.tipo_tramite_tupa tt ON tt.tipo_tramite_id = e.tipo_tramite_id
              WHERE e.codigo_expediente = $1`,
            [cut],
          )
          .catch(() => ({ rows: [] })),
      ]);
      resoluciones = resQ.rows ?? [];
      certsEstudios = certEstQ.rows ?? [];
      certsIngles = certIngQ.rows ?? [];
      for (const dm of digMetaQ.rows ?? []) {
        digitalizadosMetaMap.set(dm.documento_adjunto_id, dm);
      }
    }

    const todosCertificados = [...certsEstudios, ...certsIngles];

    const salida: DtoDocumentoPublico[] = [];
    for (const fila of resultado.rows) {
      const resolucionAsociada =
        resoluciones.find((r) => {
          const nb = r.numero_borrador ?? '';
          const nr = r.numero_resolucion ?? '';
          const key = (fila.s3_key ?? '').replace(/\.signed\.pdf$/i, '.pdf');
          return (
            (nb && (key === `resoluciones/${nb}.pdf` || fila.nombre_archivo === `${nb}.pdf`)) ||
            (nr && (key === `resoluciones/${nr}.pdf` || fila.nombre_archivo === `${nr}.pdf`))
          );
        }) ?? null;

      const certEstAsociado =
        todosCertificados.find((c) => {
          if (c.documento_adjunto_id && fila.documento_adjunto_id && c.documento_adjunto_id === fila.documento_adjunto_id) {
            return true;
          }
          const nb = c.numero_borrador ?? '';
          const nc = c.numero_certificado ?? '';
          return (
            (nb && (fila.nombre_archivo === `${nb}.pdf` || (fila.s3_key ?? '').includes(nb))) ||
            (nc && (fila.nombre_archivo === `${nc}.pdf` || (fila.s3_key ?? '').includes(nc)))
          );
        }) ?? null;
      const digMetaFila = fila.documento_adjunto_id ? digitalizadosMetaMap.get(fila.documento_adjunto_id) ?? null : null;

      const evalDoc = evaluarEntregaDocumentoCiudadano({
        s3Key: fila.s3_key,
        nombreArchivo: fila.nombre_archivo,
        resolucion: resolucionAsociada,
        certificadoEstado: certEstAsociado?.estado,
        metadatos: {
          documentoAdjuntoId: fila.documento_adjunto_id ?? null,
          exigeFirmaTipoDoc: fila.exige_firma_tipo_doc ?? null,
          tipoDocCodigo: fila.tipo_doc_codigo ?? null,
          tipoDocNombre: fila.tipo_doc_nombre ?? null,
          firmaDigitalEstado: fila.firma_estado ?? null,
          desglosado: fila.desglosado === true,
          modalidadCertificadoEstudios: certEstAsociado?.modalidad_documento ?? null,
          estadoRevisionDigitalizado: certEstAsociado?.estado_revision ?? digMetaFila?.estado_revision ?? null,
          esFirmaDigitalCriptografica: certEstAsociado?.es_firma_digital_criptografica ?? digMetaFila?.es_firma_digital_criptografica ?? null,
          categoriaFisica: certEstAsociado?.categoria_fisica ?? digMetaFila?.categoria_fisica ?? null,
          codigoTramite: digMetaFila?.codigo_tramite ?? null,
        },
      });

      // A3: Nunca exponer borradores internos ni documentos pendientes de firma obligatoria al ciudadano
      if (!esFuncionario && !evalDoc.entregableCiudadano) {
        continue;
      }

      const nombreVisible = certEstAsociado?.numero_certificado
        ? `${certEstAsociado.numero_certificado}.pdf`
        : fila.nombre_archivo;

      const item: DtoDocumentoPublico = {
        nombreArchivo: nombreVisible,
        contentType: fila.content_type,
        hashSha256: fila.hash_sha256,
        categoria: evalDoc.categoria,
        tipoDocumental: evalDoc.tipoDocumental,
        estadoFirmaRegistrado: evalDoc.estadoFirmaRegistrado,
      };
      if (incluirDescargaAutorizada && fila.documento_adjunto_id) {
        item.documentoId = fila.documento_adjunto_id;
        item.descargable = esFuncionario || evalDoc.entregableCiudadano;
      } else {
        item.descargable = false;
      }
      salida.push(item);
    }
    return salida;
  }

  private async leerFutResumen(
    cliente: PoolClient,
    cut: string,
    descargable: boolean,
  ): Promise<DtoConsultaPublica['futResumen']> {
    try {
      const res = await cliente.query<{
        fut_id: string;
        cut: string;
        sha256_pdf: string;
        paginas: number;
        folio_inicio: number | null;
        folio_fin: number | null;
        veracidad_version: string;
        veracidad_aceptada_en: Date;
        plantilla_version: string | null;
      }>(
        `SELECT fut_id::text, cut, sha256_pdf, paginas, folio_inicio, folio_fin,
                veracidad_version, veracidad_aceptada_en, plantilla_version
           FROM sigd_tra.fut_expediente
          WHERE UPPER(cut) = UPPER($1)
          LIMIT 1`,
        [cut],
      );
      const f = res.rows[0];
      if (!f) return null;
      return {
        futId: f.fut_id,
        nombreArchivo: `FUT_${f.cut}.pdf`,
        sha256Pdf: f.sha256_pdf,
        paginas: Number(f.paginas),
        folioInicio: f.folio_inicio !== null ? Number(f.folio_inicio) : null,
        folioFin: f.folio_fin !== null ? Number(f.folio_fin) : null,
        veracidadVersion: f.veracidad_version,
        veracidadAceptadaEn: f.veracidad_aceptada_en.toISOString(),
        plantillaVersion: f.plantilla_version,
        descargable,
      };
    } catch {
      return null;
    }
  }

  private async leerCargoRecepcionResumen(
    cliente: PoolClient,
    cut: string,
    descargable: boolean,
  ): Promise<DtoConsultaPublica['cargoRecepcion']> {
    try {
      const res = await cliente.query<{
        cargo_id: string;
        numero_cargo: string;
        cut: string;
        fecha_recepcion: Date;
        operador_nombre_completo: string;
        operador_cargo: string;
        area_atencion_nombre: string;
        estado_recepcion: string;
        sha256_pdf: string;
        paginas: number;
        folio_inicio: number | null;
        folio_fin: number | null;
      }>(
        `SELECT cargo_id::text, numero_cargo, cut, fecha_recepcion,
                operador_nombre_completo, operador_cargo, area_atencion_nombre,
                estado_recepcion, sha256_pdf, paginas, folio_inicio, folio_fin
           FROM sigd_tra.cargo_recepcion_expediente
          WHERE UPPER(cut) = UPPER($1)
          LIMIT 1`,
        [cut],
      );
      const c = res.rows[0];
      if (!c) return null;
      return {
        cargoId: c.cargo_id,
        numeroCargo: c.numero_cargo,
        nombreArchivo: `Cargo_Recepcion_${c.cut}.pdf`,
        fechaRecepcion: c.fecha_recepcion.toISOString(),
        operadorNombreCompleto: c.operador_nombre_completo,
        operadorCargo: c.operador_cargo,
        areaAtencionNombre: c.area_atencion_nombre,
        estadoRecepcion: c.estado_recepcion,
        sha256Pdf: c.sha256_pdf,
        paginas: Number(c.paginas),
        folioInicio: c.folio_inicio !== null ? Number(c.folio_inicio) : null,
        folioFin: c.folio_fin !== null ? Number(c.folio_fin) : null,
        descargable,
      };
    } catch {
      return null;
    }
  }

  private async leerProveidosPublicos(cliente: PoolClient, cut: string): Promise<DtoProveidoPublico[]> {
    try {
      const res = await cliente.query<{ fecha_hora: Date; datos: Record<string, unknown> }>(
        `SELECT m.fecha_hora, m.datos
           FROM sigd_rut.movimiento_tramite m
           JOIN sigd_tra.expediente te ON te.expediente_id = m.expediente_id
          WHERE te.codigo_expediente = $1
            AND m.datos IS NOT NULL
            AND m.datos->>'proveido' IS NOT NULL
            AND TRIM(m.datos->>'proveido') <> ''
          ORDER BY m.secuencia ASC`,
        [cut]
      );
      return res.rows.map((row, idx) => ({
        numero: `PROV-${cut.replace('EXP-', '')}-${String(idx + 1).padStart(2, '0')}`,
        fechaEmision: row.fecha_hora instanceof Date ? row.fecha_hora.toISOString() : String(row.fecha_hora),
        resumen: String(row.datos.proveido),
      }));
    } catch {
      return [];
    }
  }

  private async leerMovimientosPublicos(
    cliente: PoolClient,
    cut: string,
    expediente: FilaConsulta,
    soloResumenPublico = false
  ): Promise<DtoMovimientoPublico[]> {
    try {
      const resultado = await cliente.query<FilaMovimientoBD>(
        `SELECT m.secuencia,
                m.fecha_hora,
                m.evento,
                m.estado_anterior,
                m.estado_nuevo,
                m.datos,
                a_id.nombre AS area_nombre,
                COALESCE(
                  a_ori.nombre,
                  CASE
                    WHEN m.evento = 'RECEPCION'
                      THEN LAG(a_ori.nombre) OVER (ORDER BY m.secuencia ASC, m.fecha_hora ASC)
                    ELSE NULL
                  END,
                  LAG(a_des.nombre) OVER (ORDER BY m.secuencia ASC, m.fecha_hora ASC)
                ) AS area_origen_nombre,
                a_des.nombre AS area_destino_nombre
           FROM sigd_rut.movimiento_tramite m
           JOIN sigd_tra.expediente te ON te.expediente_id = m.expediente_id
           LEFT JOIN sigd_org.area a_id ON a_id.area_id::text = m.datos->>'areaId'
           LEFT JOIN sigd_org.area a_ori ON a_ori.area_id::text = m.datos->>'areaOrigenId'
           LEFT JOIN sigd_org.area a_des ON a_des.area_id::text = COALESCE(NULLIF(m.datos->>'areaDestinoId', ''), NULLIF(m.datos->>'areaId', ''))
          WHERE te.codigo_expediente = $1
          ORDER BY m.secuencia ASC, m.fecha_hora ASC`,
        [cut]
      );

      if (resultado.rows.length === 0) {
        return [
          {
            secuencia: 1,
            fechaHora:
              expediente.fecha_envio_real instanceof Date
                ? expediente.fecha_envio_real.toISOString()
                : String(expediente.fecha_envio_real),
            etapa: 'RADICACION',
            descripcion: 'Trámite presentado formalmente en Sede Digital — Mesa de Partes Virtual',
            unidadOrganica: 'Mesa de Partes Virtual',
            estado: expediente.estado_tramite,
            detallesPublicos: {},
          },
        ];
      }

      return resultado.rows.map((row, idx) => {
        const datos = row.datos && typeof row.datos === 'object' ? row.datos : {};
        const etapa = mapearEtapaPublica(row.evento, row.estado_nuevo);
        const unidadOrganica = sanitizarUnidadPublica(
          row.area_destino_nombre || row.area_nombre || 'Mesa de Partes'
        );
        const evUpper = (row.evento || '').toUpperCase();
        const stNuevoUpper = (row.estado_nuevo || '').toUpperCase();
        const esEconomico = evUpper.includes('PAGO') || etapa === 'TESORERIA';
        const trasladaCustodia = !esEconomico && (
          evUpper === 'DERIVACION'
          || evUpper === 'RECEPCION'
          || evUpper === 'CIERRE'
          || evUpper === 'RADICACION'
        );
        const categoriaMovimiento: DtoMovimientoPublico['categoriaMovimiento'] = esEconomico
          ? 'MOVIMIENTO_ECONOMICO'
          : trasladaCustodia
          ? 'TRANSFERENCIA_CUSTODIA'
          : 'ACTUACION_DOCUMENTAL';

        let estadoRecepcion: DtoMovimientoPublico['estadoRecepcion'] = 'NO_APLICA';
        let fechaRecepcion: string | null = null;
        if (evUpper === 'RECEPCION' || stNuevoUpper === 'RECEPCIONADO') {
          estadoRecepcion = 'RECEPCIONADO';
          fechaRecepcion = row.fecha_hora instanceof Date ? row.fecha_hora.toISOString() : String(row.fecha_hora);
        } else if (evUpper === 'DERIVACION' || stNuevoUpper === 'DERIVADO') {
          const recSig = resultado.rows.slice(idx + 1).find((p) => {
            const pEv = (p.evento || '').toUpperCase();
            return pEv === 'RECEPCION' || pEv === 'DERIVACION';
          });
          if (recSig && recSig.evento.toUpperCase() === 'RECEPCION') {
            estadoRecepcion = 'RECEPCIONADO';
            fechaRecepcion = recSig.fecha_hora instanceof Date ? recSig.fecha_hora.toISOString() : String(recSig.fecha_hora);
          } else {
            estadoRecepcion = 'DERIVADO_PENDIENTE_RECEPCION';
          }
        }

        const docSustento =
          (typeof datos.numero_documento_sustento === 'string' && datos.numero_documento_sustento.trim())
          || (typeof datos.cvd === 'string' && datos.cvd.trim())
          || (typeof datos.tipo_documento_sustento === 'string' && datos.tipo_documento_sustento.trim())
          || 'No registrado';

        if (soloResumenPublico) {
          return {
            secuencia: Number(row.secuencia),
            fechaHora:
              row.fecha_hora instanceof Date ? row.fecha_hora.toISOString() : String(row.fecha_hora),
            etapa,
            descripcion: generarDescripcionHito(row.evento, row.estado_nuevo, {}),
            unidadOrganica,
            areaOrigen: row.area_origen_nombre ? sanitizarUnidadPublica(row.area_origen_nombre) : 'No registrado',
            areaDestino: row.area_destino_nombre
              ? sanitizarUnidadPublica(row.area_destino_nombre)
              : unidadOrganica,
            estadoAnterior: row.estado_anterior || undefined,
            estado: row.estado_nuevo,
            categoriaMovimiento,
            trasladaCustodia,
            estadoRecepcion,
            fechaRecepcion,
            documentoSustento: 'Reservado en seguimiento público',
            detallesPublicos: {
              observado: row.estado_nuevo === 'OBSERVADO' || row.evento === 'OBSERVACION',
              subsanado: row.evento === 'SUBSANACION',
            },
          };
        }

        const descripcion = generarDescripcionHito(row.evento, row.estado_nuevo, datos);
        const unidadDetallada = sanitizarUnidadPublica(
          row.area_destino_nombre || row.area_nombre || (datos.destinatario as string) || (datos.remitente as string) || (datos.rol as string) || 'Mesa de Partes'
        );

        return {
          secuencia: Number(row.secuencia),
          fechaHora:
            row.fecha_hora instanceof Date ? row.fecha_hora.toISOString() : String(row.fecha_hora),
          etapa,
          descripcion,
          unidadOrganica: unidadDetallada,
          areaOrigen: row.area_origen_nombre || (datos.area_origen as string) || (datos.remitente as string) || (datos.origen as string) || 'No registrado',
          areaDestino: row.area_destino_nombre || row.area_nombre || (datos.area_destino as string) || (datos.destinatario as string) || (datos.unidadDestino as string) || unidadDetallada || 'No registrado',
          responsable: (datos.responsable as string) || (datos.evaluador as string) || (datos.rol as string) || unidadDetallada || 'No registrado',
          estadoAnterior: row.estado_anterior || undefined,
          estado: row.estado_nuevo,
          categoriaMovimiento,
          trasladaCustodia,
          estadoRecepcion,
          fechaRecepcion,
          documentoSustento: docSustento,
          observaciones: (datos.observacion as string) || (datos.observaciones as string) || (datos.motivo as string) || (datos.dictamen as string) || undefined,
          detallesPublicos: {
            codigoVerificacion: typeof datos.cvd === 'string' ? datos.cvd : undefined,
            custodiaFisica: Boolean(datos.custodia),
            observado: row.estado_nuevo === 'OBSERVADO' || row.evento === 'OBSERVACION',
            subsanado: row.evento === 'SUBSANACION',
          },
        };
      });
    } catch {
      return [
        {
          secuencia: 1,
          fechaHora:
            expediente.fecha_envio_real instanceof Date
              ? expediente.fecha_envio_real.toISOString()
              : String(expediente.fecha_envio_real),
          etapa: 'RADICACION',
          descripcion: 'Trámite presentado formalmente en Sede Digital — Mesa de Partes Virtual',
          unidadOrganica: 'Mesa de Partes Virtual',
          areaOrigen: soloResumenPublico ? 'Mesa de Partes' : 'Sede Digital (Ciudadano Administrado)',
          areaDestino: 'Mesa de Partes Virtual',
          estadoAnterior: 'INGRESADO',
          estado: expediente.estado_tramite,
          detallesPublicos: {},
        },
      ];
    }
  }
}

export function mapearEtapaPublica(evento: string, estadoNuevo: string): string {
  const ev = (evento || '').toUpperCase();
  const st = (estadoNuevo || '').toUpperCase();
  if (ev === 'CIERRE' || st === 'ARCHIVADO') return 'ARCHIVO_CENTRAL';
  if (ev === 'FIRMA' || st === 'RESUELTO') return 'RESOLUCION_FIRMA';
  if (ev === 'ENVIAR_A_FIRMA' || st === 'EN_FIRMA') return 'DESPACHO_DIRECCION';
  if (ev === 'ATENCION_TECNICA' || st === 'ATENDIDO') return 'DICTAMEN_TECNICO';
  if (ev === 'ASIGNACION' || st === 'EN_REVISION') return 'EVALUACION_ACADEMICA';
  if (ev === 'DERIVACION' || st === 'DERIVADO') return 'DERIVACION_INSTITUCIONAL';
  if (ev === 'RECEPCION') return 'RECEPCION_DOCUMENTAL';
  if (ev === 'INICIAR_CALIFICACION' || st === 'EN_CALIFICACION') return 'CALIFICACION_ADMINISTRATIVA';
  if (ev === 'INICIAR_REVISION') return 'EVALUACION_ACADEMICA';
  if (ev === 'OBSERVACION' || st === 'OBSERVADO') return 'OBSERVACION_NOTIFICADA';
  if (ev === 'SUBSANACION') return 'SUBSANACION_RECIBIDA';
  if (ev === 'PAGO' || st === 'HABILITADO') return 'TESORERIA';
  return 'RADICACION';
}

export function generarDescripcionHito(
  evento: string,
  estadoNuevo: string,
  datos: Record<string, unknown>
): string {
  if (typeof datos.proveido === 'string' && datos.proveido.trim()) {
    return datos.proveido.trim();
  }
  const ev = (evento || '').toUpperCase();
  const st = (estadoNuevo || '').toUpperCase();
  if (ev === 'CIERRE' || st === 'ARCHIVADO') {
    return 'Procedimiento administrativo concluido y custodiado en Archivo Central.';
  }
  if (ev === 'FIRMA' || st === 'RESUELTO') {
    const cvd = typeof datos.cvd === 'string' ? ` (CVD: ${datos.cvd})` : '';
    return `Resolución Directoral suscrita formalmente con firma digital PAdES${cvd}.`;
  }
  if (ev === 'ENVIAR_A_FIRMA' || st === 'EN_FIRMA') {
    return 'Expediente elevado a Dirección General para firma de Resolución Directoral.';
  }
  if (ev === 'ATENCION_TECNICA' || st === 'ATENDIDO') {
    return 'Evaluación y verificación documental concluida con dictamen favorable.';
  }
  if (ev === 'ASIGNACION' || st === 'EN_REVISION') {
    return 'Expediente asignado a coordinación académica para evaluación técnica y revisión de requisitos.';
  }
  if (ev === 'RECEPCION') {
    return 'Recepción formal del expediente físico y digital en unidad de destino.';
  }
  if (ev === 'INICIAR_CALIFICACION' || st === 'EN_CALIFICACION') {
    return 'Calificación administrativa de requisitos iniciada en Mesa de Partes.';
  }
  if (ev === 'INICIAR_REVISION') {
    return 'Revisión técnica documental iniciada por la unidad competente.';
  }
  if (ev === 'DERIVACION' || st === 'DERIVADO') {
    return 'Expediente calificado y derivado a la unidad orgánica competente.';
  }
  if (ev === 'OBSERVACION' || st === 'OBSERVADO') {
    return 'Expediente observado: se requiere subsanación de requisitos documentales.';
  }
  if (ev === 'SUBSANACION') {
    return 'Subsanación documental presentada formalmente por el administrado.';
  }
  if (ev === 'PAGO') {
    return 'Abono de tasa TUPA verificado en Tesorería. Trámite habilitado para Mesa de Partes.';
  }
  return 'Trámite presentado formalmente en Sede Digital — Mesa de Partes Virtual.';
}

export function sanitizarUnidadPublica(unidad: string): string {
  const u = (unidad || '').trim();
  const lower = u.toLowerCase();
  if (lower.includes('direct') || lower.includes('director')) return 'Dirección General';
  if (lower.includes('secretar')) return 'Secretaría Académica';
  if (lower.includes('tesorer') || lower.includes('caja')) return 'Unidad de Tesorería';
  if (lower.includes('archiv')) return 'Archivo Central';
  if (lower.includes('mesa') || lower.includes('partes')) return 'Mesa de Partes';
  if (lower.includes('docente') || lower.includes('evaluad') || lower.includes('area'))
    return 'Coordinación de Área Académica';
  return u.replace(/[0-9]{8}/g, '').trim() || 'Unidad Orgánica Institucional';
}

/** Dígitos iniciales que se conservan al enmascarar un documento. */
const VENTANA_INICIAL = 2;

/** Dígitos finales que se conservan al enmascarar un documento. */
const VENTANA_FINAL = 3;

/**
 * Enmascara un documento de identidad conservando solo los extremos (`45***123`).
 */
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

/** Conserva la primera letra de cada componente y oculta el resto. */
export function enmascararNombre(
  nombres: string | null,
  apellidoPaterno: string | null,
  apellidoMaterno: string | null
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
