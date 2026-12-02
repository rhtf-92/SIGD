import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { insertarEvento } from '../../audit/evento-outbox.repository.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';

export type EstadoPagoTesoreria =
  | 'PENDIENTE_VALIDACION'
  | 'VERIFICADO'
  | 'RECHAZADO'
  | 'ANULADO';

export interface FiltrosPagosTesoreria {
  estado?: EstadoPagoTesoreria;
  busqueda?: string;
  codigo?: string;
  desde?: string;
  hasta?: string;
  limite: number;
  pagina: number;
}

export interface NuevoPagoTesoreria {
  tarifaId: string;
  documentoPagador: string;
  nombrePagador: string;
  referenciaExpediente?: string;
  documentoAdjuntoId?: string;
  cantidadDesglose?: { horas: number; equipos: number };
  adeudosVerificados?: boolean;
  contratoVerificado?: boolean;
  cantidad: number;
  importeUnitario?: string;
  referenciaContrato?: string;
  medioPago: 'BANCO_NACION' | 'TRANSFERENCIA' | 'CAJA' | 'OTRO';
  referenciaPago: string;
  fechaPago: string;
}

export interface CambioEstadoPagoTesoreria {
  estado: Extract<EstadoPagoTesoreria, 'VERIFICADO' | 'RECHAZADO' | 'ANULADO'>;
  motivo?: string;
}

interface TarifaDb {
  tarifa_id: string;
  version_tupa: string;
  codigo_interno: string;
  variante: string;
  seccion: string;
  concepto: string;
  unidad: string;
  monto_unitario: string | null;
  modo_importe: 'FIJO' | 'CONTRACTUAL' | 'REVISION';
  vigente_desde: string;
  vigente_hasta: string | null;
  fuente_documental: string;
  observacion: string | null;
}

interface PagoDb {
  pago_id: string;
  tarifa_id: string;
  version_tupa: string;
  codigo_concepto: string;
  variante_concepto: string;
  concepto_snapshot: string;
  unidad_snapshot: string;
  documento_pagador: string;
  nombre_pagador: string;
  referencia_expediente: string | null;
  cantidad: string;
  importe_unitario: string;
  importe_total: string;
  referencia_contrato: string | null;
  medio_pago: string;
  referencia_pago: string;
  fecha_pago: string;
  estado: EstadoPagoTesoreria;
  nota_revision: string | null;
  registrado_por: string;
  revisado_por: string | null;
  registrado_en: string;
  revisado_en: string | null;
  clave_idempotencia?: string | null;
  hash_solicitud?: string | null;
  pago_reemplazado_id: string | null;
  documento_adjunto_id: string | null;
  cantidad_desglose: { horas: number; equipos: number } | null;
  adeudos_verificados: boolean;
  adeudos_verificados_por: string | null;
  adeudos_verificados_en: string | null;
  contrato_verificado: boolean;
  contrato_verificado_por: string | null;
  contrato_verificado_en: string | null;
}

interface EventoPagoDb {
  estado_anterior: EstadoPagoTesoreria | null;
  estado_nuevo: EstadoPagoTesoreria;
  motivo: string | null;
  actor_id: string;
  ocurrido_en: string;
}

export interface PasoRutaTupa {
  area:
    | 'DIRECCION'
    | 'MESA_PARTES'
    | 'TESORERIA'
    | 'SECRETARIA_ACADEMICA'
    | 'UNIDAD_ADMINISTRATIVA'
    | 'AREA_ACADEMICA'
    | 'PROYECTOS_PRODUCTIVOS'
    | 'ENTREGA';
  orden: number;
}

interface RutaTupaDb {
  tarifa_id: string;
  version_tupa: string;
  codigo_interno: string;
  variante: string;
  seccion: string;
  concepto: string;
  unidad: string;
  monto_unitario: string | null;
  modo_importe: 'FIJO' | 'CONTRACTUAL' | 'REVISION';
  estado: 'PENDIENTE_APROBACION' | 'APROBADA';
  etapas: PasoRutaTupa[];
  observacion: string | null;
  actualizado_en: string;
  aprobado_en: string | null;
}

const SELECT_PAGO = `
  SELECT pago_id, tarifa_id, version_tupa, codigo_concepto,
         variante_concepto, concepto_snapshot, unidad_snapshot,
         documento_pagador, nombre_pagador, referencia_expediente,
         cantidad, importe_unitario, importe_total, referencia_contrato,
         medio_pago, referencia_pago, fecha_pago, estado, nota_revision,
         registrado_por, revisado_por, registrado_en, revisado_en,
         clave_idempotencia, pago_reemplazado_id, documento_adjunto_id,
         cantidad_desglose, adeudos_verificados, adeudos_verificados_por, adeudos_verificados_en,
         contrato_verificado, contrato_verificado_por, contrato_verificado_en
    FROM sigd_tesoreria.pago`;

function montoNoValido(): never {
  throw new ValidationError({
    message: 'El importe no es válido.',
    invalidParams: [{ name: 'importeUnitario', reason: 'Use un monto mayor a cero con hasta dos decimales.' }],
  });
}

function fechaActualLima(): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const valor = (tipo: 'year' | 'month' | 'day') => partes.find((parte) => parte.type === tipo)?.value ?? '';
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

function hashSolicitud(entrada: NuevoPagoTesoreria, pagoReemplazadoId?: string): string {
  const normalizada = {
    tarifaId: entrada.tarifaId,
    documentoPagador: entrada.documentoPagador.trim().toUpperCase(),
    nombrePagador: entrada.nombrePagador.trim(),
    referenciaExpediente: entrada.referenciaExpediente?.trim().toUpperCase() ?? null,
    documentoAdjuntoId: entrada.documentoAdjuntoId ?? null,
    cantidad: entrada.cantidad,
    importeUnitario: entrada.importeUnitario ?? null,
    referenciaContrato: entrada.referenciaContrato?.trim() ?? null,
    cantidadDesglose: entrada.cantidadDesglose ?? null,
    adeudosVerificados: entrada.adeudosVerificados === true,
    contratoVerificado: entrada.contratoVerificado === true,
    medioPago: entrada.medioPago,
    referenciaPago: entrada.referenciaPago.trim().toUpperCase(),
    fechaPago: entrada.fechaPago,
    pagoReemplazadoId: pagoReemplazadoId ?? null,
  };
  return createHash('sha256').update(JSON.stringify(normalizada)).digest('hex');
}

export class TesoreriaService {
  constructor(private readonly pool: Pool) {}

  private async notificarEstadoPago(
    cliente: import('pg').PoolClient,
    pago: Pick<PagoDb, 'pago_id' | 'codigo_concepto' | 'referencia_expediente' | 'estado' | 'nota_revision'>,
  ): Promise<void> {
    if (!pago.referencia_expediente) return;
    await insertarEvento(cliente, {
      agregado: `PagoTesoreria:${pago.pago_id}`,
      tipo_evento: 'tesoreria_pago_estado_actualizado',
      payload: {
        cut: pago.referencia_expediente,
        codigo: pago.codigo_concepto,
        estado: pago.estado,
        motivo: pago.estado === 'RECHAZADO' ? pago.nota_revision : null,
      },
    });
  }

  async listarTarifario(soloVigentes: boolean): Promise<TarifaDb[]> {
    const { rows } = await this.pool.query<TarifaDb>(
      `SELECT tarifa_id, version_tupa, codigo_interno, variante, seccion,
              concepto, unidad, monto_unitario, modo_importe, vigente_desde,
              vigente_hasta, fuente_documental, observacion
         FROM sigd_tesoreria.tarifa_tupa
        WHERE ($1::boolean = FALSE OR CURRENT_DATE >= vigente_desde)
          AND ($1::boolean = FALSE OR vigente_hasta IS NULL OR CURRENT_DATE <= vigente_hasta)
        ORDER BY seccion, codigo_interno, variante, vigente_desde DESC`,
      [soloVigentes],
    );
    return rows;
  }

  async obtenerResumen(): Promise<Record<string, string | number>> {
    const { rows } = await this.pool.query(
      `SELECT
          count(*) FILTER (WHERE estado = 'PENDIENTE_VALIDACION')::int AS pendientes,
          count(*) FILTER (WHERE estado = 'VERIFICADO')::int AS verificados,
          count(*) FILTER (WHERE estado = 'RECHAZADO')::int AS rechazados,
          count(*) FILTER (WHERE estado = 'ANULADO')::int AS anulados,
          COALESCE(sum(importe_total) FILTER (
            WHERE estado = 'VERIFICADO' AND fecha_pago = (now() AT TIME ZONE 'America/Lima')::date
          ), 0)::numeric(14,2)::text AS recaudado_hoy,
          COALESCE(sum(importe_total) FILTER (
            WHERE estado = 'VERIFICADO'
              AND date_trunc('month', fecha_pago) = date_trunc('month', now() AT TIME ZONE 'America/Lima')
          ), 0)::numeric(14,2)::text AS recaudado_mes
          ,COALESCE(sum(importe_total) FILTER (
            WHERE estado = 'VERIFICADO'
              AND fecha_pago >= date_trunc('week', now() AT TIME ZONE 'America/Lima')::date
              AND fecha_pago < (date_trunc('week', now() AT TIME ZONE 'America/Lima') + interval '1 week')::date
          ), 0)::numeric(14,2)::text AS recaudado_semana
         FROM sigd_tesoreria.pago`,
    );
    return rows[0] ?? {};
  }

  async listarPagos(filtros: FiltrosPagosTesoreria): Promise<{
    items: PagoDb[];
    total: number;
    pagina: number;
    limite: number;
  }> {
    const condiciones: string[] = [];
    const valores: unknown[] = [];
    const agregar = (condicion: (parametro: string) => string, valor: unknown): void => {
      valores.push(valor);
      condiciones.push(condicion(`$${valores.length}`));
    };

    if (filtros.estado) agregar((p) => `estado = ${p}`, filtros.estado);
    if (filtros.codigo) agregar((p) => `codigo_concepto = ${p}`, filtros.codigo.toUpperCase());
    if (filtros.desde) agregar((p) => `fecha_pago >= ${p}::date`, filtros.desde);
    if (filtros.hasta) agregar((p) => `fecha_pago <= ${p}::date`, filtros.hasta);
    if (filtros.busqueda) {
      const p = `$${valores.push(`%${filtros.busqueda}%`)}`;
      condiciones.push(`(documento_pagador ILIKE ${p} OR nombre_pagador ILIKE ${p}
        OR referencia_pago ILIKE ${p} OR codigo_concepto ILIKE ${p}
        OR COALESCE(referencia_expediente, '') ILIKE ${p})`);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const { rows: totalRows } = await this.pool.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM sigd_tesoreria.pago ${where}`,
      valores,
    );
    const limite = filtros.limite;
    const pagina = filtros.pagina;
    const offset = (pagina - 1) * limite;
    const { rows } = await this.pool.query<PagoDb>(
      `${SELECT_PAGO} ${where}
        ORDER BY fecha_pago DESC, registrado_en DESC, pago_id DESC
        LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
      [...valores, limite, offset],
    );
    return { items: rows, total: Number(totalRows[0]?.total ?? 0), pagina, limite };
  }

  async listarEventosPago(pagoId: string): Promise<EventoPagoDb[]> {
    const { rows } = await this.pool.query<EventoPagoDb>(
      `SELECT estado_anterior, estado_nuevo, motivo, actor_id, ocurrido_en
         FROM sigd_tesoreria.pago_evento
        WHERE pago_id = $1
        ORDER BY ocurrido_en, evento_id`,
      [pagoId],
    );
    return rows;
  }

  async listarResultadosPorCut(cut: string): Promise<Array<{
    cut: string;
    codigo: string;
    concepto: string;
    estado: EstadoPagoTesoreria;
    actualizadoEn: string;
  }>> {
    const { rows } = await this.pool.query<{
      cut: string;
      codigo: string;
      concepto: string;
      estado: EstadoPagoTesoreria;
      actualizado_en: string;
    }>(
      `SELECT referencia_expediente AS cut, codigo_concepto AS codigo,
              concepto_snapshot AS concepto, estado,
              COALESCE(revisado_en, registrado_en) AS actualizado_en
         FROM sigd_tesoreria.pago
        WHERE referencia_expediente = $1
        ORDER BY registrado_en DESC, pago_id DESC`,
      [cut],
    );
    return rows.map((row) => ({ ...row, actualizadoEn: row.actualizado_en }));
  }

  async listarAdjuntosExpediente(cut: string): Promise<Array<{
    id: string;
    nombreArchivo: string;
    tamanoBytes: number;
    sha256: string;
  }>> {
    const { rows } = await this.pool.query<{
      id: string;
      nombre_archivo: string;
      tamano_bytes: string;
      sha256: string;
    }>(
      `SELECT d.documento_adjunto_id AS id, d.nombre_archivo,
              d.tamano_bytes::text, d.sha256
         FROM sigd_tra.expediente e
         JOIN sigd_doc.documento_adjunto d ON d.expediente_id = e.expediente_id
        WHERE e.codigo_expediente = $1 AND lower(d.mime_type) = 'application/pdf'
        ORDER BY d.creado_en, d.documento_adjunto_id`,
      [cut],
    );
    return rows.map((row) => ({
      id: row.id,
      nombreArchivo: row.nombre_archivo,
      tamanoBytes: Number(row.tamano_bytes),
      sha256: row.sha256,
    }));
  }

  async obtenerComprobantePago(pagoId: string): Promise<{
    nombreArchivo: string;
    bucket: string;
    key: string;
  } | null> {
    const { rows } = await this.pool.query<{
      nombre_archivo: string;
      s3_bucket: string;
      s3_key: string;
    }>(
      `SELECT d.nombre_archivo, d.s3_bucket, d.s3_key
         FROM sigd_tesoreria.pago p
         JOIN sigd_doc.documento_adjunto d
           ON d.documento_adjunto_id = p.documento_adjunto_id
         JOIN sigd_tra.expediente e ON e.expediente_id = d.expediente_id
        WHERE p.pago_id = $1
          AND p.referencia_expediente = e.codigo_expediente`,
      [pagoId],
    );
    const adjunto = rows[0];
    return adjunto
      ? { nombreArchivo: adjunto.nombre_archivo, bucket: adjunto.s3_bucket, key: adjunto.s3_key }
      : null;
  }

  async obtenerReporteConceptos(desde?: string, hasta?: string): Promise<Array<{
    codigo: string;
    concepto: string;
    estado: EstadoPagoTesoreria;
    operaciones: number;
    cantidad: string;
    importePendiente: string;
    importeVerificado: string;
  }>> {
    const { rows } = await this.pool.query<{
      codigo: string;
      concepto: string;
      estado: EstadoPagoTesoreria;
      operaciones: number;
      cantidad: string;
      importe_pendiente: string;
      importe_verificado: string;
    }>(
      `SELECT codigo_concepto AS codigo, concepto_snapshot AS concepto, estado,
              count(*)::int AS operaciones,
              COALESCE(sum(cantidad), 0)::numeric(14,3)::text AS cantidad,
              COALESCE(sum(importe_total) FILTER (WHERE estado = 'PENDIENTE_VALIDACION'), 0)::numeric(14,2)::text AS importe_pendiente,
              COALESCE(sum(importe_total) FILTER (WHERE estado = 'VERIFICADO'), 0)::numeric(14,2)::text AS importe_verificado
         FROM sigd_tesoreria.pago
        WHERE ($1::date IS NULL OR fecha_pago >= $1::date)
          AND ($2::date IS NULL OR fecha_pago <= $2::date)
        GROUP BY codigo_concepto, concepto_snapshot, estado
        ORDER BY codigo_concepto, estado`,
      [desde ?? null, hasta ?? null],
    );
    return rows.map((row) => ({
      codigo: row.codigo,
      concepto: row.concepto,
      estado: row.estado,
      operaciones: Number(row.operaciones),
      cantidad: row.cantidad,
      importePendiente: row.importe_pendiente,
      importeVerificado: row.importe_verificado,
    }));
  }

  async listarRutasTupa(): Promise<RutaTupaDb[]> {
    const { rows } = await this.pool.query<RutaTupaDb>(
      `SELECT t.tarifa_id, t.version_tupa, t.codigo_interno, t.variante,
              t.seccion, t.concepto, t.unidad, t.monto_unitario,
              t.modo_importe, r.estado, r.etapas, r.observacion,
              r.actualizado_en, r.aprobado_en
         FROM sigd_tesoreria.ruta_atencion_tupa r
         JOIN sigd_tesoreria.tarifa_tupa t USING (tarifa_id)
        ORDER BY t.seccion, t.codigo_interno, t.variante`,
    );
    return rows;
  }

  async guardarBorradorRuta(
    tarifaId: string,
    etapas: PasoRutaTupa[],
    observacion: string | undefined,
    actorId: string,
  ): Promise<void> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows: existentes } = await cliente.query(
        `SELECT tarifa_id FROM sigd_tesoreria.ruta_atencion_tupa
          WHERE tarifa_id = $1 FOR UPDATE`,
        [tarifaId],
      );
      if (!existentes[0]) throw new NotFoundError({ message: 'El concepto TUPA no existe.' });
      await cliente.query(
        `UPDATE sigd_tesoreria.ruta_atencion_tupa
            SET estado = 'PENDIENTE_APROBACION', etapas = $2::jsonb,
                observacion = $3, actualizado_por = $4, actualizado_en = now(),
                aprobado_por = NULL, aprobado_en = NULL
          WHERE tarifa_id = $1`,
        [tarifaId, JSON.stringify(etapas), observacion?.trim() || null, actorId],
      );
      await cliente.query(
        `INSERT INTO sigd_tesoreria.ruta_atencion_evento
          (tarifa_id, accion, estado, etapas, observacion, actor_id)
         VALUES ($1, 'BORRADOR', 'PENDIENTE_APROBACION', $2::jsonb, $3, $4)`,
        [tarifaId, JSON.stringify(etapas), observacion?.trim() || null, actorId],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_tesoreria',
        tabla: 'ruta_atencion_tupa',
        operacion: 'UPDATE',
        datos_despues: { tarifa_id: tarifaId, estado: 'PENDIENTE_APROBACION', etapas },
      });
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async aprobarRutaTupa(tarifaId: string, actorId: string): Promise<void> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows } = await cliente.query<{ etapas: PasoRutaTupa[]; estado: string }>(
        `SELECT etapas, estado FROM sigd_tesoreria.ruta_atencion_tupa
          WHERE tarifa_id = $1 FOR UPDATE`,
        [tarifaId],
      );
      const ruta = rows[0];
      if (!ruta) throw new NotFoundError({ message: 'La ruta del concepto TUPA no existe.' });
      if (ruta.estado !== 'PENDIENTE_APROBACION' || !ruta.etapas.length) {
        throw new ConflictError({
          code: 'RUTA_TUPA_NO_APROBABLE',
          message: 'La ruta debe tener pasos configurados y estar pendiente de aprobación.',
        });
      }
      const { rows: editores } = await cliente.query<{ actualizado_por: string | null }>(
        `SELECT actualizado_por FROM sigd_tesoreria.ruta_atencion_tupa
          WHERE tarifa_id = $1`,
        [tarifaId],
      );
      if (editores[0]?.actualizado_por === actorId) {
        throw new ConflictError({
          code: 'RUTA_TUPA_SEPARACION_FUNCIONES',
          message: 'La aprobación debe realizarla una persona distinta de quien preparó el borrador.',
        });
      }
      await cliente.query(
        `UPDATE sigd_tesoreria.ruta_atencion_tupa
            SET estado = 'APROBADA', aprobado_por = $2, aprobado_en = now()
          WHERE tarifa_id = $1`,
        [tarifaId, actorId],
      );
      await cliente.query(
        `INSERT INTO sigd_tesoreria.ruta_atencion_evento
          (tarifa_id, accion, estado, etapas, observacion, actor_id)
         SELECT tarifa_id, 'APROBACION', estado, etapas, observacion, $2
           FROM sigd_tesoreria.ruta_atencion_tupa
          WHERE tarifa_id = $1`,
        [tarifaId, actorId],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_tesoreria',
        tabla: 'ruta_atencion_tupa',
        operacion: 'UPDATE',
        datos_despues: { tarifa_id: tarifaId, estado: 'APROBADA', aprobado_por: actorId },
      });
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async registrarPago(
    entrada: NuevoPagoTesoreria,
    actorId: string,
    claveIdempotencia?: string,
    pagoReemplazadoId?: string,
  ): Promise<PagoDb> {
    const solicitudHash = hashSolicitud(entrada, pagoReemplazadoId);
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      if (claveIdempotencia) {
        const { rows: repetidos } = await cliente.query<PagoDb>(
          `${SELECT_PAGO} WHERE registrado_por = $1 AND clave_idempotencia = $2`,
          [actorId, claveIdempotencia],
        );
        if (repetidos[0]) {
          const { rows: hashRows } = await cliente.query<{ hash_solicitud: string }>(
            `SELECT hash_solicitud FROM sigd_tesoreria.pago WHERE pago_id = $1`,
            [repetidos[0].pago_id],
          );
          if (hashRows[0]?.hash_solicitud !== solicitudHash) {
            throw new ConflictError({
              code: 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
              message: 'La clave de idempotencia ya se usó con otros datos.',
            });
          }
          await cliente.query('COMMIT');
          return repetidos[0];
        }
      }

      let datos = entrada;
      let pagoReemplazado: PagoDb | null = null;
      if (pagoReemplazadoId) {
        const { rows: pagosPrevios } = await cliente.query<PagoDb>(
          `${SELECT_PAGO} WHERE pago_id = $1 FOR UPDATE`,
          [pagoReemplazadoId],
        );
        pagoReemplazado = pagosPrevios[0] ?? null;
        if (!pagoReemplazado) throw new NotFoundError({ message: 'El pago rechazado no existe.' });
        if (pagoReemplazado.estado !== 'RECHAZADO') {
          throw new ConflictError({
            code: 'PAGO_NO_SUBSANABLE',
            message: 'Solo se puede subsanar un pago rechazado.',
          });
        }
        datos = {
          tarifaId: pagoReemplazado.tarifa_id,
          documentoPagador: pagoReemplazado.documento_pagador,
          nombrePagador: pagoReemplazado.nombre_pagador,
          ...(pagoReemplazado.referencia_expediente
            ? { referenciaExpediente: pagoReemplazado.referencia_expediente }
            : {}),
          ...(entrada.documentoAdjuntoId ?? pagoReemplazado.documento_adjunto_id
            ? { documentoAdjuntoId: entrada.documentoAdjuntoId ?? pagoReemplazado.documento_adjunto_id! }
            : {}),
          ...(pagoReemplazado.cantidad_desglose
            ? { cantidadDesglose: pagoReemplazado.cantidad_desglose }
            : {}),
          adeudosVerificados: pagoReemplazado.adeudos_verificados,
          contratoVerificado: pagoReemplazado.contrato_verificado,
          cantidad: Number(pagoReemplazado.cantidad),
          importeUnitario: pagoReemplazado.importe_unitario,
          ...(pagoReemplazado.referencia_contrato
            ? { referenciaContrato: pagoReemplazado.referencia_contrato }
            : {}),
          medioPago: entrada.medioPago,
          referenciaPago: entrada.referenciaPago,
          fechaPago: pagoReemplazado.fecha_pago,
        };
      }

      if (datos.referenciaExpediente) {
        if (!/^EXP-\d{4}-\d{6}$/.test(datos.referenciaExpediente)) {
          throw new ValidationError({
            message: 'La referencia debe ser un CUT válido del SIGD.',
            invalidParams: [{ name: 'referenciaExpediente', reason: 'Use el formato EXP-AAAA-NNNNNN.' }],
          });
        }
        const { rows: expedientes } = await cliente.query(
          `SELECT expediente_id FROM sigd_tra.expediente
            WHERE codigo_expediente = $1`,
          [datos.referenciaExpediente],
        );
        if (!expedientes[0]) throw new NotFoundError({ message: 'El CUT indicado no existe en SIGD.' });
      }

      if (datos.documentoAdjuntoId) {
        if (!datos.referenciaExpediente) {
          throw new ValidationError({
            message: 'El comprobante adjunto debe pertenecer a un expediente.',
            invalidParams: [{ name: 'documentoAdjuntoId', reason: 'Indique un CUT válido para asociar el PDF.' }],
          });
        }
        const { rows: adjuntos } = await cliente.query(
          `SELECT d.documento_adjunto_id
             FROM sigd_doc.documento_adjunto d
             JOIN sigd_tra.expediente e ON e.expediente_id = d.expediente_id
            WHERE d.documento_adjunto_id = $1
              AND e.codigo_expediente = $2
              AND lower(d.mime_type) = 'application/pdf'`,
          [datos.documentoAdjuntoId, datos.referenciaExpediente],
        );
        if (!adjuntos[0]) {
          throw new ValidationError({
            message: 'El comprobante adjunto no pertenece al CUT o no es un PDF registrado.',
            invalidParams: [{ name: 'documentoAdjuntoId', reason: 'Seleccione un PDF adjunto al mismo expediente.' }],
          });
        }
      }

      if (datos.fechaPago > fechaActualLima()) {
        throw new ValidationError({
          message: 'La fecha del pago no puede ser futura.',
          invalidParams: [{ name: 'fechaPago', reason: 'Registre la fecha que aparece en el comprobante.' }],
        });
      }

      const { rows: tarifas } = await cliente.query<TarifaDb>(
        `SELECT tarifa_id, version_tupa, codigo_interno, variante, seccion,
                concepto, unidad, monto_unitario, modo_importe, vigente_desde,
                vigente_hasta, fuente_documental, observacion
           FROM sigd_tesoreria.tarifa_tupa
          WHERE tarifa_id = $1
            AND $2::date >= vigente_desde
            AND (vigente_hasta IS NULL OR $2::date <= vigente_hasta)`,
        [datos.tarifaId, datos.fechaPago],
      );
      const tarifa = tarifas[0];
      if (!tarifa) throw new NotFoundError({ message: 'La tarifa no existe o no estaba vigente en la fecha del pago.' });
      if (tarifa.modo_importe === 'REVISION') {
        throw new ConflictError({
          code: 'TARIFA_PENDIENTE_REVISION',
          message: 'Este concepto está bloqueado hasta que Tesorería valide el importe oficial.',
        });
      }

      if (tarifa.codigo_interno === 'ACA-17' && datos.adeudosVerificados !== true) {
        throw new ValidationError({
          message: 'Confirme la consulta de adeudos previos para registrar la matrícula.',
          invalidParams: [{ name: 'adeudosVerificados', reason: 'Los adeudos se verifican y liquidan por separado del derecho TUPA.' }],
        });
      }
      if (tarifa.codigo_interno !== 'ACA-17' && datos.adeudosVerificados === true) {
        throw new ValidationError({
          message: 'La verificación de adeudos solo aplica al concepto ACA-17.',
          invalidParams: [{ name: 'adeudosVerificados', reason: 'Retire este dato de otros conceptos.' }],
        });
      }
      if (tarifa.codigo_interno === 'BIE-05' && datos.contratoVerificado !== true) {
        throw new ValidationError({
          message: 'BIE-05 requiere confirmar el contrato y el importe autorizado.',
          invalidParams: [{ name: 'contratoVerificado', reason: 'Confirme que contrastó el contrato y el monto autorizado antes de registrar el pago.' }],
        });
      }
      if (tarifa.codigo_interno !== 'BIE-05' && datos.contratoVerificado === true) {
        throw new ValidationError({
          message: 'La verificación contractual solo aplica a BIE-05.',
          invalidParams: [{ name: 'contratoVerificado', reason: 'Retire este dato de otros conceptos.' }],
        });
      }
      if (tarifa.unidad.toLocaleLowerCase('es-PE') === 'hora-equipo') {
        const desglose = datos.cantidadDesglose;
        const cantidadCalculada = desglose ? Number((desglose.horas * desglose.equipos).toFixed(3)) : 0;
        if (!desglose || desglose.horas <= 0 || desglose.equipos <= 0 || cantidadCalculada !== datos.cantidad) {
          throw new ValidationError({
            message: 'Indique horas y equipos para calcular la cantidad de cobro.',
            invalidParams: [{ name: 'cantidadDesglose', reason: 'La cantidad debe ser igual a horas multiplicadas por equipos.' }],
          });
        }
      } else if (datos.cantidadDesglose) {
        throw new ValidationError({
          message: 'El desglose de horas por equipo solo aplica a BIE-07.',
          invalidParams: [{ name: 'cantidadDesglose', reason: 'Retire el desglose para esta unidad de cobro.' }],
        });
      }

      let importeUnitario = tarifa.monto_unitario;
      if (tarifa.modo_importe === 'CONTRACTUAL') {
        if (!datos.importeUnitario || !datos.referenciaContrato) {
          throw new ValidationError({
            message: 'El concepto requiere un importe pactado y referencia de contrato.',
            invalidParams: [
              { name: 'importeUnitario', reason: 'Indique el monto establecido en el contrato.' },
              { name: 'referenciaContrato', reason: 'La referencia contractual es obligatoria para este concepto.' },
            ],
          });
        }
        if (!/^\d{1,9}(\.\d{1,2})?$/.test(datos.importeUnitario)) montoNoValido();
        importeUnitario = datos.importeUnitario;
      }
      if (!importeUnitario) montoNoValido();

      const { rows } = await cliente.query<PagoDb>(
        `INSERT INTO sigd_tesoreria.pago (
           tarifa_id, version_tupa, codigo_concepto, variante_concepto,
           concepto_snapshot, unidad_snapshot, documento_pagador, nombre_pagador,
           referencia_expediente, cantidad, importe_unitario, importe_total,
           referencia_contrato, medio_pago, referencia_pago, fecha_pago,
           registrado_por, clave_idempotencia, hash_solicitud,
           pago_reemplazado_id, documento_adjunto_id, cantidad_desglose,
           adeudos_verificados, adeudos_verificados_por, adeudos_verificados_en,
           contrato_verificado, contrato_verificado_por, contrato_verificado_en
         ) VALUES (
           $1, $2, $3, $4, $5, $6, upper($7), $8, $9, $10::numeric,
           $11::numeric, round($11::numeric * $10::numeric, 2), $12,
           $13, upper(btrim($14)), $15::date, $16, $17, $18, $19, $20,
           $21::jsonb, $22, CASE WHEN $22 THEN $16::uuid ELSE NULL END,
           CASE WHEN $22 THEN now() ELSE NULL END,
           $23, CASE WHEN $23 THEN $16::uuid ELSE NULL END,
           CASE WHEN $23 THEN now() ELSE NULL END
         ) RETURNING *`,
        [
          tarifa.tarifa_id,
          tarifa.version_tupa,
          tarifa.codigo_interno,
          tarifa.variante,
          tarifa.concepto,
          tarifa.unidad,
          datos.documentoPagador,
          datos.nombrePagador,
          datos.referenciaExpediente ?? null,
          datos.cantidad,
          importeUnitario,
          datos.referenciaContrato ?? null,
          datos.medioPago,
          datos.referenciaPago,
          datos.fechaPago,
          actorId,
          claveIdempotencia ?? null,
          claveIdempotencia ? solicitudHash : null,
          pagoReemplazadoId ?? null,
          datos.documentoAdjuntoId ?? null,
          datos.cantidadDesglose ? JSON.stringify(datos.cantidadDesglose) : null,
          datos.adeudosVerificados === true,
          datos.contratoVerificado === true,
        ],
      );
      const pago = rows[0];
      if (!pago) throw new Error('No se pudo recuperar el pago recién registrado.');

      await cliente.query(
        `INSERT INTO sigd_tesoreria.pago_evento
          (pago_id, estado_anterior, estado_nuevo, motivo, actor_id)
         VALUES ($1, NULL, 'PENDIENTE_VALIDACION', $2, $3)`,
        [pago.pago_id, pagoReemplazadoId ? 'Comprobante subsanado; pendiente de validación bancaria.' : 'Comprobante registrado; pendiente de validación bancaria.', actorId],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_tesoreria',
        tabla: 'pago',
        operacion: 'INSERT',
        datos_despues: {
          pago_id: pago.pago_id,
          pago_reemplazado_id: pagoReemplazadoId ?? null,
          codigo_concepto: pago.codigo_concepto,
          version_tupa: pago.version_tupa,
          importe_total: pago.importe_total,
          medio_pago: pago.medio_pago,
          referencia_pago: pago.referencia_pago,
          referencia_expediente: pago.referencia_expediente,
          estado: pago.estado,
        },
      });
      await this.notificarEstadoPago(cliente, pago);
      await cliente.query('COMMIT');
      return pago;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        const restriccion = 'constraint' in error ? String(error.constraint) : '';
        if (restriccion === 'uq_tesoreria_pago_idempotencia' && claveIdempotencia) {
          const { rows: existentes } = await this.pool.query<PagoDb>(
            `${SELECT_PAGO} WHERE registrado_por = $1 AND clave_idempotencia = $2`,
            [actorId, claveIdempotencia],
          );
          const existente = existentes[0];
          const { rows: hashes } = existente
            ? await this.pool.query<{ hash_solicitud: string }>(
                `SELECT hash_solicitud FROM sigd_tesoreria.pago WHERE pago_id = $1`,
                [existente.pago_id],
              )
            : { rows: [] };
          if (existente && hashes[0]?.hash_solicitud === solicitudHash) return existente;
          throw new ConflictError({
            code: 'CLAVE_IDEMPOTENCIA_REUTILIZADA',
            message: 'La clave de idempotencia ya se usó con otros datos.',
          });
        }
        if (restriccion === 'uq_tesoreria_pago_reemplazado') {
          throw new ConflictError({
            code: 'PAGO_YA_SUBSANADO',
            message: 'Este pago rechazado ya tiene una subsanación registrada.',
          });
        }
        if (restriccion === 'uq_tesoreria_medio_referencia') {
          throw new ConflictError({
            code: 'REFERENCIA_PAGO_DUPLICADA',
            message: 'Ya existe un pago registrado con ese medio y número de operación.',
          });
        }
      }
      throw error;
    } finally {
      cliente.release();
    }
  }

  async subsanarPago(
    pagoId: string,
    correccion: Pick<NuevoPagoTesoreria, 'medioPago' | 'referenciaPago' | 'documentoAdjuntoId'>,
    actorId: string,
    claveIdempotencia?: string,
  ): Promise<PagoDb> {
    const { rows } = await this.pool.query<PagoDb>(`${SELECT_PAGO} WHERE pago_id = $1`, [pagoId]);
    const previo = rows[0];
    if (!previo) throw new NotFoundError({ message: 'El pago rechazado no existe.' });
    if (previo.estado !== 'RECHAZADO') {
      throw new ConflictError({ code: 'PAGO_NO_SUBSANABLE', message: 'Solo se puede subsanar un pago rechazado.' });
    }
    return this.registrarPago({
      tarifaId: previo.tarifa_id,
      documentoPagador: previo.documento_pagador,
      nombrePagador: previo.nombre_pagador,
      ...(previo.referencia_expediente ? { referenciaExpediente: previo.referencia_expediente } : {}),
      ...(correccion.documentoAdjuntoId ? { documentoAdjuntoId: correccion.documentoAdjuntoId } : {}),
      ...(previo.cantidad_desglose ? { cantidadDesglose: previo.cantidad_desglose } : {}),
      adeudosVerificados: previo.adeudos_verificados,
      contratoVerificado: previo.contrato_verificado,
      cantidad: Number(previo.cantidad),
      importeUnitario: previo.importe_unitario,
      ...(previo.referencia_contrato ? { referenciaContrato: previo.referencia_contrato } : {}),
      medioPago: correccion.medioPago,
      referenciaPago: correccion.referenciaPago,
      fechaPago: previo.fecha_pago,
    }, actorId, claveIdempotencia, pagoId);
  }

  async cambiarEstadoPago(
    pagoId: string,
    cambio: CambioEstadoPagoTesoreria,
    actorId: string,
  ): Promise<PagoDb> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows: previos } = await cliente.query<PagoDb>(
        `${SELECT_PAGO} WHERE pago_id = $1 FOR UPDATE`,
        [pagoId],
      );
      const previo = previos[0];
      if (!previo) throw new NotFoundError({ message: 'El registro de pago no existe.' });

      const permitida =
        (previo.estado === 'PENDIENTE_VALIDACION' && ['VERIFICADO', 'RECHAZADO'].includes(cambio.estado)) ||
        (previo.estado === 'VERIFICADO' && cambio.estado === 'ANULADO');
      if (!permitida) {
        throw new ConflictError({
          code: 'TRANSICION_PAGO_NO_PERMITIDA',
          message: `No se puede cambiar el estado de ${previo.estado} a ${cambio.estado}.`,
        });
      }
      if (cambio.estado === 'VERIFICADO' && previo.registrado_por === actorId) {
        throw new ConflictError({
          code: 'PAGO_AUTO_VERIFICACION_NO_PERMITIDA',
          message: 'Quien registró el comprobante no puede verificar su propio pago.',
        });
      }
      if (cambio.estado !== 'VERIFICADO' && !cambio.motivo?.trim()) {
        throw new ValidationError({
          message: 'Indique el motivo del rechazo o anulación.',
          invalidParams: [{ name: 'motivo', reason: 'Es obligatorio para rechazar o anular un pago.' }],
        });
      }

      const { rows } = await cliente.query<PagoDb>(
        `UPDATE sigd_tesoreria.pago
            SET estado = $2, nota_revision = $3,
                revisado_por = $4, revisado_en = now()
          WHERE pago_id = $1
          RETURNING *`,
        [pagoId, cambio.estado, cambio.motivo?.trim() || null, actorId],
      );
      const pago = rows[0];
      if (!pago) throw new Error('No se pudo recuperar el estado actualizado del pago.');

      await cliente.query(
        `INSERT INTO sigd_tesoreria.pago_evento
          (pago_id, estado_anterior, estado_nuevo, motivo, actor_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [pagoId, previo.estado, pago.estado, cambio.motivo?.trim() || null, actorId],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_tesoreria',
        tabla: 'pago',
        operacion: 'UPDATE',
        datos_antes: { pago_id: pagoId, estado: previo.estado },
        datos_despues: {
          pago_id: pagoId,
          estado: pago.estado,
          importe_total: pago.importe_total,
          motivo: cambio.motivo?.trim() || null,
        },
      });
      await this.notificarEstadoPago(cliente, pago);
      await cliente.query('COMMIT');
      return pago;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }
}
