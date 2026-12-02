import type { Pool } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';

export type EstadoPagoTesoreria =
  | 'PENDIENTE_VALIDACION'
  | 'VERIFICADO'
  | 'RECHAZADO'
  | 'ANULADO';

export interface FiltrosPagosTesoreria {
  estado?: EstadoPagoTesoreria;
  busqueda?: string;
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
}

const SELECT_PAGO = `
  SELECT pago_id, tarifa_id, version_tupa, codigo_concepto,
         variante_concepto, concepto_snapshot, unidad_snapshot,
         documento_pagador, nombre_pagador, referencia_expediente,
         cantidad, importe_unitario, importe_total, referencia_contrato,
         medio_pago, referencia_pago, fecha_pago, estado, nota_revision,
         registrado_por, revisado_por, registrado_en, revisado_en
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

export class TesoreriaService {
  constructor(private readonly pool: Pool) {}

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
            WHERE estado = 'VERIFICADO' AND fecha_pago = CURRENT_DATE
          ), 0)::numeric(14,2)::text AS recaudado_hoy,
          COALESCE(sum(importe_total) FILTER (
            WHERE estado = 'VERIFICADO'
              AND date_trunc('month', fecha_pago) = date_trunc('month', CURRENT_DATE)
          ), 0)::numeric(14,2)::text AS recaudado_mes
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

  async registrarPago(entrada: NuevoPagoTesoreria, actorId: string): Promise<PagoDb> {
    if (entrada.fechaPago > fechaActualLima()) {
      throw new ValidationError({
        message: 'La fecha del pago no puede ser futura.',
        invalidParams: [{ name: 'fechaPago', reason: 'Registre la fecha que aparece en el comprobante.' }],
      });
    }
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const { rows: tarifas } = await cliente.query<TarifaDb>(
        `SELECT tarifa_id, version_tupa, codigo_interno, variante, seccion,
                concepto, unidad, monto_unitario, modo_importe, vigente_desde,
                vigente_hasta, fuente_documental, observacion
           FROM sigd_tesoreria.tarifa_tupa
          WHERE tarifa_id = $1
            AND $2::date >= vigente_desde
            AND (vigente_hasta IS NULL OR $2::date <= vigente_hasta)
          FOR SHARE`,
        [entrada.tarifaId, entrada.fechaPago],
      );
      const tarifa = tarifas[0];
      if (!tarifa) throw new NotFoundError({ message: 'La tarifa no existe o no estaba vigente en la fecha del pago.' });
      if (tarifa.modo_importe === 'REVISION') {
        throw new ConflictError({
          code: 'TARIFA_PENDIENTE_REVISION',
          message: 'Este concepto está bloqueado hasta que Tesorería valide el importe oficial.',
        });
      }

      let importeUnitario = tarifa.monto_unitario;
      if (tarifa.modo_importe === 'CONTRACTUAL') {
        if (!entrada.importeUnitario || !entrada.referenciaContrato) {
          throw new ValidationError({
            message: 'El concepto requiere un importe pactado y referencia de contrato.',
            invalidParams: [
              { name: 'importeUnitario', reason: 'Indique el monto establecido en el contrato.' },
              { name: 'referenciaContrato', reason: 'La referencia contractual es obligatoria para este concepto.' },
            ],
          });
        }
        if (!/^\d{1,9}(\.\d{1,2})?$/.test(entrada.importeUnitario)) montoNoValido();
        importeUnitario = entrada.importeUnitario;
      }
      if (!importeUnitario) montoNoValido();

      const { rows } = await cliente.query<PagoDb>(
        `INSERT INTO sigd_tesoreria.pago (
           tarifa_id, version_tupa, codigo_concepto, variante_concepto,
           concepto_snapshot, unidad_snapshot, documento_pagador, nombre_pagador,
           referencia_expediente, cantidad, importe_unitario, importe_total,
           referencia_contrato, medio_pago, referencia_pago, fecha_pago,
           registrado_por
         ) VALUES (
           $1, $2, $3, $4, $5, $6, upper($7), $8, $9, $10::numeric,
           $11::numeric, round($11::numeric * $10::numeric, 2), $12,
           $13, upper(btrim($14)), $15::date, $16
         ) RETURNING *`,
        [
          tarifa.tarifa_id,
          tarifa.version_tupa,
          tarifa.codigo_interno,
          tarifa.variante,
          tarifa.concepto,
          tarifa.unidad,
          entrada.documentoPagador,
          entrada.nombrePagador,
          entrada.referenciaExpediente ?? null,
          entrada.cantidad,
          importeUnitario,
          entrada.referenciaContrato ?? null,
          entrada.medioPago,
          entrada.referenciaPago,
          entrada.fechaPago,
          actorId,
        ],
      );
      const pago = rows[0];
      if (!pago) throw new Error('No se pudo recuperar el pago recién registrado.');

      await cliente.query(
        `INSERT INTO sigd_tesoreria.pago_evento
          (pago_id, estado_anterior, estado_nuevo, motivo, actor_id)
         VALUES ($1, NULL, 'PENDIENTE_VALIDACION', 'Comprobante registrado; pendiente de validación bancaria.', $2)`,
        [pago.pago_id, actorId],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_tesoreria',
        tabla: 'pago',
        operacion: 'INSERT',
        datos_despues: {
          pago_id: pago.pago_id,
          codigo_concepto: pago.codigo_concepto,
          version_tupa: pago.version_tupa,
          importe_total: pago.importe_total,
          medio_pago: pago.medio_pago,
          referencia_pago: pago.referencia_pago,
          estado: pago.estado,
        },
      });
      await cliente.query('COMMIT');
      return pago;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        throw new ConflictError({
          code: 'REFERENCIA_PAGO_DUPLICADA',
          message: 'Ya existe un pago registrado con ese medio y número de operación.',
        });
      }
      throw error;
    } finally {
      cliente.release();
    }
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
