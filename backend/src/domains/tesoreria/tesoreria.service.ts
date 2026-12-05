import type { Pool, PoolClient } from 'pg';
import { AppError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { registrarAuditoriaTesoreria } from './tesoreria.audit.js';
import type {
  ActualizarMedioPagoInput,
  ConfigurarTarifaInput,
  EstadoOrdenPago,
  ListarOrdenesQueryInput,
  RegistrarComprobantePublicoInput,
  ValidarPagoInput,
} from './tesoreria.schemas.js';

export interface MedioPagoDto {
  medioPagoId: string;
  codigo: string;
  nombre: string;
  activo: boolean;
  beneficiario: string | null;
  entidadFinanciera: string | null;
  numeroCuentaODestino: string | null;
  instrucciones: string | null;
  requiereNumeroOperacion: boolean;
  ordenVisual: number;
  actualizadoEn: string;
}

export interface TarifaTramiteDto {
  tramiteVersionId: string;
  codigo: string;
  denominacion: string;
  rubro: string;
  montoTupa: number | null;
  derechoTexto: string | null;
  montoConfigurado: number | null;
  montoEfectivo: number;
  esGratuito: boolean;
  observacion: string | null;
}

export interface AreaOrganicaDto {
  areaId: string;
  codigo: string;
  nombre: string;
  nivel: number;
}

export interface ConfiguracionFlujoDto {
  clave: string;
  areaId: string | null;
  areaCodigo: string | null;
  areaNombre: string | null;
  descripcion: string;
  areasDisponibles: AreaOrganicaDto[];
}

export interface LiquidacionTramiteDto {
  tramiteVersionId: string;
  codigo: string;
  denominacion: string;
  monto: number;
  moneda: 'PEN';
  requierePago: boolean;
  esGratuito: boolean;
  mediosPagoActivos: MedioPagoDto[];
}

export interface OrdenPagoResumen {
  ordenPagoId: string;
  codigoOrden: string;
  expedienteId: string;
  cut: string | null;
  tramiteVersionId: string | null;
  tramiteCodigo: string | null;
  tramiteDenominacion: string | null;
  asunto: string | null;
  montoRequerido: number;
  moneda: 'PEN';
  estado: EstadoOrdenPago;
  medioPagoCodigo: string | null;
  medioPagoNombre: string | null;
  numeroComprobante: string | null;
  montoPagado: number | null;
  fechaPago: string | null;
  validadoEn: string | null;
  motivoObservacion: string | null;
  creadoEn: string;
  mediosPagoActivos?: MedioPagoDto[];
}

export interface PagoPublicoDto {
  codigoOrden: string;
  estado: EstadoOrdenPago;
  monto: number;
  moneda: 'PEN';
  requierePago: boolean;
  medioPagoCodigo?: string | null;
  medioPagoNombre: string | null;
  numeroComprobante?: string | null;
  montoPagado?: number | null;
  validadoEn: string | null;
  motivoObservacion: string | null;
  mediosPagoActivos: MedioPagoDto[];
}

interface FilaMedioPago {
  medio_pago_id: string;
  codigo: string;
  nombre: string;
  activo: boolean;
  beneficiario: string | null;
  entidad_financiera: string | null;
  numero_cuenta_o_destino: string | null;
  instrucciones: string | null;
  requiere_numero_operacion: boolean;
  orden_visual: number;
  actualizado_en: Date | string;
}

interface FilaTarifa {
  tramite_version_id: string;
  codigo: string;
  denominacion: string;
  rubro: string;
  monto_tupa: string | number | null;
  derecho_texto: string | null;
  monto_configurado: string | number | null;
  monto_efectivo: string | number;
  es_gratuito: boolean | null;
  observacion: string | null;
}

interface FilaOrden {
  orden_pago_id: string;
  codigo_orden: string;
  expediente_id: string;
  cut: string | null;
  tramite_version_id: string | null;
  tramite_codigo: string | null;
  tramite_denominacion: string | null;
  asunto: string | null;
  monto_requerido: string | number;
  moneda: 'PEN';
  estado: EstadoOrdenPago;
  medio_pago_id: string | null;
  medio_pago_codigo: string | null;
  medio_pago_nombre: string | null;
  numero_comprobante: string | null;
  monto_pagado: string | number | null;
  fecha_pago: Date | string | null;
  validado_en: Date | string | null;
  motivo_observacion: string | null;
  creado_en: Date | string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function aIso(valor: Date | string | null): string | null {
  if (!valor) return null;
  return valor instanceof Date ? valor.toISOString() : new Date(valor).toISOString();
}

function redondearMoneda(valor: string | number): number {
  const num = Number(valor);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function mapearMedioPago(f: FilaMedioPago): MedioPagoDto {
  return {
    medioPagoId: f.medio_pago_id,
    codigo: f.codigo,
    nombre: f.nombre,
    activo: f.activo,
    beneficiario: f.beneficiario,
    entidadFinanciera: f.entidad_financiera,
    numeroCuentaODestino: f.numero_cuenta_o_destino,
    instrucciones: f.instrucciones,
    requiereNumeroOperacion: f.requiere_numero_operacion,
    ordenVisual: Number(f.orden_visual),
    actualizadoEn: aIso(f.actualizado_en) ?? new Date().toISOString(),
  };
}

function mapearOrden(f: FilaOrden): OrdenPagoResumen {
  return {
    ordenPagoId: f.orden_pago_id,
    codigoOrden: f.codigo_orden,
    expedienteId: f.expediente_id,
    cut: f.cut,
    tramiteVersionId: f.tramite_version_id,
    tramiteCodigo: f.tramite_codigo,
    tramiteDenominacion: f.tramite_denominacion,
    asunto: f.asunto,
    montoRequerido: redondearMoneda(f.monto_requerido),
    moneda: f.moneda ?? 'PEN',
    estado: f.estado,
    medioPagoCodigo: f.medio_pago_codigo,
    medioPagoNombre: f.medio_pago_nombre,
    numeroComprobante: f.numero_comprobante,
    montoPagado: f.monto_pagado === null || f.monto_pagado === undefined ? null : redondearMoneda(f.monto_pagado),
    fechaPago: aIso(f.fecha_pago),
    validadoEn: aIso(f.validado_en),
    motivoObservacion: f.motivo_observacion,
    creadoEn: aIso(f.creado_en) ?? new Date().toISOString(),
  };
}

function obtenerCorrelationUuid(): string | null {
  const cid = getRequestContext()?.correlation_id;
  return cid && UUID_RE.test(cid) ? cid : null;
}

async function leerMediosActivosConCliente(cliente: Pool | PoolClient): Promise<MedioPagoDto[]> {
  const { rows } = await cliente.query<FilaMedioPago>(
    `SELECT medio_pago_id, codigo, nombre, activo, beneficiario, entidad_financiera,
            numero_cuenta_o_destino, instrucciones, requiere_numero_operacion,
            orden_visual, actualizado_en
       FROM sigd_tes.medio_pago
      WHERE activo = TRUE
      ORDER BY orden_visual ASC, codigo ASC`,
  );
  return rows.map(mapearMedioPago);
}

/**
 * Compuerta obligatoria antes de avanzar o derivar un expediente en RutaDoc/Atención.
 * Si el expediente tiene orden en Tesorería, exige estado VALIDADO o EXONERADO.
 */
export async function exigirPagoValidadoParaAvanzar(
  cliente: PoolClient,
  expedienteId: string,
): Promise<void> {
  const res = await cliente.query<{
    codigo_orden: string;
    estado: EstadoOrdenPago;
    monto_requerido: string | number;
  }>(
    `SELECT codigo_orden, estado, monto_requerido
       FROM sigd_tes.orden_pago
      WHERE expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );

  const orden = res.rows[0];
  if (!orden) {
    // Expedientes previos a la existencia de la orden de pago no quedan bloqueados.
    return;
  }

  if (orden.estado === 'VALIDADO' || orden.estado === 'EXONERADO') {
    return;
  }

  const monto = redondearMoneda(orden.monto_requerido).toFixed(2);
  throw new AppError({
    status: 409,
    code: 'PAGO_NO_VALIDADO',
    message: 'El trámite no puede avanzar sin pago validado en Tesorería.',
    detail: `La orden ${orden.codigo_orden} por S/ ${monto} se encuentra en estado ${orden.estado}. Valide el pago en Tesorería antes de continuar.`,
  });
}

export class TesoreriaService {
  constructor(private readonly pool: Pool) {}

  async listarMediosPago(soloActivos: boolean): Promise<MedioPagoDto[]> {
    if (soloActivos) {
      return leerMediosActivosConCliente(this.pool);
    }
    const { rows } = await this.pool.query<FilaMedioPago>(
      `SELECT medio_pago_id, codigo, nombre, activo, beneficiario, entidad_financiera,
              numero_cuenta_o_destino, instrucciones, requiere_numero_operacion,
              orden_visual, actualizado_en
         FROM sigd_tes.medio_pago
        ORDER BY orden_visual ASC, codigo ASC`,
    );
    return rows.map(mapearMedioPago);
  }

  async actualizarMedioPago(
    codigo: string,
    datos: ActualizarMedioPagoInput,
    actorId: string,
  ): Promise<MedioPagoDto> {
    const codigoNormalizado = codigo.trim().toUpperCase();
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const previoRes = await cliente.query<FilaMedioPago>(
        `SELECT medio_pago_id, codigo, nombre, activo, beneficiario, entidad_financiera,
                numero_cuenta_o_destino, instrucciones, requiere_numero_operacion,
                orden_visual, actualizado_en
           FROM sigd_tes.medio_pago
          WHERE codigo = $1
            FOR UPDATE`,
        [codigoNormalizado],
      );
      const previo = previoRes.rows[0];
      if (!previo) {
        throw new NotFoundError({ detail: `El medio de pago ${codigoNormalizado} no existe.` });
      }

      const actualizadoRes = await cliente.query<FilaMedioPago>(
        `UPDATE sigd_tes.medio_pago
            SET nombre = COALESCE($2, nombre),
                activo = COALESCE($3, activo),
                beneficiario = CASE WHEN $4::boolean THEN $5 ELSE beneficiario END,
                entidad_financiera = CASE WHEN $6::boolean THEN $7 ELSE entidad_financiera END,
                numero_cuenta_o_destino = CASE WHEN $8::boolean THEN $9 ELSE numero_cuenta_o_destino END,
                instrucciones = CASE WHEN $10::boolean THEN $11 ELSE instrucciones END,
                requiere_numero_operacion = COALESCE($12, requiere_numero_operacion),
                orden_visual = COALESCE($13, orden_visual),
                actualizado_por = $14::uuid,
                actualizado_en = now()
          WHERE codigo = $1
          RETURNING medio_pago_id, codigo, nombre, activo, beneficiario, entidad_financiera,
                    numero_cuenta_o_destino, instrucciones, requiere_numero_operacion,
                    orden_visual, actualizado_en`,
        [
          codigoNormalizado,
          datos.nombre ?? null,
          datos.activo ?? null,
          Object.hasOwn(datos, 'beneficiario'),
          datos.beneficiario ?? null,
          Object.hasOwn(datos, 'entidadFinanciera'),
          datos.entidadFinanciera ?? null,
          Object.hasOwn(datos, 'numeroCuentaODestino'),
          datos.numeroCuentaODestino ?? null,
          Object.hasOwn(datos, 'instrucciones'),
          datos.instrucciones ?? null,
          datos.requiereNumeroOperacion ?? null,
          datos.ordenVisual ?? null,
          actorId,
        ],
      );
      const actualizado = actualizadoRes.rows[0]!;

      await registrarAuditoriaTesoreria(cliente, {
        tabla: 'medio_pago',
        operacion: 'UPDATE',
        usuarioId: actorId,
        datosAntes: {
          codigo: previo.codigo,
          nombre: previo.nombre,
          activo: previo.activo,
          beneficiario: previo.beneficiario,
          entidadFinanciera: previo.entidad_financiera,
          numeroCuentaODestino: previo.numero_cuenta_o_destino,
          requiereNumeroOperacion: previo.requiere_numero_operacion,
          ordenVisual: previo.orden_visual,
        },
        datosDespues: {
          codigo: actualizado.codigo,
          nombre: actualizado.nombre,
          activo: actualizado.activo,
          beneficiario: actualizado.beneficiario,
          entidadFinanciera: actualizado.entidad_financiera,
          numeroCuentaODestino: actualizado.numero_cuenta_o_destino,
          requiereNumeroOperacion: actualizado.requiere_numero_operacion,
          ordenVisual: actualizado.orden_visual,
        },
      });

      await cliente.query('COMMIT');
      return mapearMedioPago(actualizado);
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async listarTarifasTupaVigente(): Promise<TarifaTramiteDto[]> {
    const { rows } = await this.pool.query<FilaTarifa>(
      `SELECT tv.tramite_version_id,
              tv.codigo,
              tv.denominacion,
              tv.rubro,
              tv.derecho_monto AS monto_tupa,
              tv.derecho_texto,
              tt.monto AS monto_configurado,
              COALESCE(tt.monto, tv.derecho_monto, 0) AS monto_efectivo,
              COALESCE(tt.es_gratuito, COALESCE(tv.derecho_monto, 0) = 0) AS es_gratuito,
              tt.observacion
         FROM sigd_tupa.tramite_version tv
         JOIN sigd_tupa.version v ON v.version_id = tv.version_id
         LEFT JOIN sigd_tes.tarifa_tramite tt
           ON tt.tramite_version_id = tv.tramite_version_id
          AND tt.vigente = TRUE
        WHERE v.estado = 'VIGENTE'
        ORDER BY tv.codigo ASC`,
    );
    return rows.map((f) => ({
      tramiteVersionId: f.tramite_version_id,
      codigo: f.codigo,
      denominacion: f.denominacion,
      rubro: f.rubro,
      montoTupa: f.monto_tupa === null ? null : redondearMoneda(f.monto_tupa),
      derechoTexto: f.derecho_texto,
      montoConfigurado: f.monto_configurado === null ? null : redondearMoneda(f.monto_configurado),
      montoEfectivo: redondearMoneda(f.monto_efectivo),
      esGratuito: Boolean(f.es_gratuito),
      observacion: f.observacion,
    }));
  }

  async configurarTarifaTramite(
    tramiteVersionId: string,
    datos: ConfigurarTarifaInput,
    actorId: string,
  ): Promise<TarifaTramiteDto> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const tvRes = await cliente.query<{
        tramite_version_id: string;
        codigo: string;
        denominacion: string;
        rubro: string;
        derecho_monto: string | number | null;
        derecho_texto: string | null;
      }>(
        `SELECT tv.tramite_version_id, tv.codigo, tv.denominacion, tv.rubro,
                tv.derecho_monto, tv.derecho_texto
           FROM sigd_tupa.tramite_version tv
          WHERE tv.tramite_version_id = $1::uuid
          LIMIT 1`,
        [tramiteVersionId],
      );
      const tramite = tvRes.rows[0];
      if (!tramite) {
        throw new NotFoundError({ detail: 'El trámite TUPA indicado no existe.' });
      }

      const previaRes = await cliente.query<{
        tarifa_id: string;
        monto: string | number;
        es_gratuito: boolean;
        observacion: string | null;
      }>(
        `SELECT tarifa_id, monto, es_gratuito, observacion
           FROM sigd_tes.tarifa_tramite
          WHERE tramite_version_id = $1::uuid
            FOR UPDATE`,
        [tramiteVersionId],
      );
      const previa = previaRes.rows[0] ?? null;

      const montoNormalizado = redondearMoneda(datos.monto);
      const esGratuito = datos.esGratuito ?? montoNormalizado === 0;

      const upsertRes = await cliente.query<{
        tarifa_id: string;
        monto: string | number;
        es_gratuito: boolean;
        observacion: string | null;
      }>(
        `INSERT INTO sigd_tes.tarifa_tramite
           (tramite_version_id, monto, moneda, es_gratuito, observacion, vigente, actualizado_por)
         VALUES ($1::uuid, $2, 'PEN', $3, $4, TRUE, $5::uuid)
         ON CONFLICT (tramite_version_id) DO UPDATE
            SET monto = EXCLUDED.monto,
                es_gratuito = EXCLUDED.es_gratuito,
                observacion = EXCLUDED.observacion,
                vigente = TRUE,
                actualizado_por = EXCLUDED.actualizado_por,
                actualizado_en = now()
         RETURNING tarifa_id, monto, es_gratuito, observacion`,
        [tramiteVersionId, montoNormalizado, esGratuito, datos.observacion ?? null, actorId],
      );
      const guardada = upsertRes.rows[0]!;

      await registrarAuditoriaTesoreria(cliente, {
        tabla: 'tarifa_tramite',
        operacion: previa ? 'UPDATE' : 'INSERT',
        usuarioId: actorId,
        datosAntes: previa
          ? {
              tarifaId: previa.tarifa_id,
              tramiteVersionId,
              codigoTramite: tramite.codigo,
              monto: redondearMoneda(previa.monto),
              esGratuito: previa.es_gratuito,
            }
          : null,
        datosDespues: {
          tarifaId: guardada.tarifa_id,
          tramiteVersionId,
          codigoTramite: tramite.codigo,
          monto: redondearMoneda(guardada.monto),
          esGratuito: guardada.es_gratuito,
        },
      });

      await cliente.query('COMMIT');
      return {
        tramiteVersionId: tramite.tramite_version_id,
        codigo: tramite.codigo,
        denominacion: tramite.denominacion,
        rubro: tramite.rubro,
        montoTupa: tramite.derecho_monto === null ? null : redondearMoneda(tramite.derecho_monto),
        derechoTexto: tramite.derecho_texto,
        montoConfigurado: redondearMoneda(guardada.monto),
        montoEfectivo: redondearMoneda(guardada.monto),
        esGratuito: guardada.es_gratuito,
        observacion: guardada.observacion,
      };
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async obtenerConfiguracionFlujo(): Promise<ConfiguracionFlujoDto> {
    const [flujoRes, areasRes] = await Promise.all([
      this.pool.query<{
        clave: string;
        area_id: string | null;
        area_codigo: string | null;
        area_nombre: string | null;
        descripcion: string;
      }>(
        `SELECT cf.clave,
                cf.area_id,
                a.codigo AS area_codigo,
                a.nombre AS area_nombre,
                cf.descripcion
           FROM sigd_tes.configuracion_flujo cf
           LEFT JOIN sigd_org.area a ON a.area_id = cf.area_id
          WHERE cf.clave = 'AREA_SUBDIRECCION'
          LIMIT 1`,
      ),
      this.pool.query<{ area_id: string; codigo: string; nombre: string; nivel: number }>(
        `SELECT area_id, codigo, nombre, nivel
           FROM sigd_org.area
          WHERE vigente = TRUE
          ORDER BY path ASC, nombre ASC`,
      ),
    ]);

    const fila = flujoRes.rows[0];
    return {
      clave: fila?.clave ?? 'AREA_SUBDIRECCION',
      areaId: fila?.area_id ?? null,
      areaCodigo: fila?.area_codigo ?? null,
      areaNombre: fila?.area_nombre ?? null,
      descripcion:
        fila?.descripcion ??
        'Unidad orgánica de paso obligatorio/sugerido (Subdirección) entre Mesa de Partes y el área resolutiva.',
      areasDisponibles: areasRes.rows.map((a) => ({
        areaId: a.area_id,
        codigo: a.codigo,
        nombre: a.nombre,
        nivel: Number(a.nivel),
      })),
    };
  }

  async configurarAreaSubdireccion(
    areaId: string | null,
    actorId: string,
  ): Promise<ConfiguracionFlujoDto> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      if (areaId !== null) {
        const areaRes = await cliente.query<{ area_id: string }>(
          `SELECT area_id FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = TRUE LIMIT 1`,
          [areaId],
        );
        if (!areaRes.rows[0]) {
          throw new ValidationError({
            invalidParams: [{ name: 'areaId', reason: 'El área orgánica seleccionada no existe o no está vigente.' }],
          });
        }
      }

      const previaRes = await cliente.query<{ area_id: string | null }>(
        `SELECT area_id FROM sigd_tes.configuracion_flujo WHERE clave = 'AREA_SUBDIRECCION' FOR UPDATE`,
      );
      const previa = previaRes.rows[0] ?? null;

      await cliente.query(
        `INSERT INTO sigd_tes.configuracion_flujo (clave, area_id, descripcion, actualizado_por)
         VALUES (
           'AREA_SUBDIRECCION',
           $1::uuid,
           'Unidad orgánica de paso obligatorio/sugerido (Subdirección) entre Mesa de Partes y el área resolutiva.',
           $2::uuid
         )
         ON CONFLICT (clave) DO UPDATE
            SET area_id = EXCLUDED.area_id,
                actualizado_por = EXCLUDED.actualizado_por,
                actualizado_en = now()`,
        [areaId, actorId],
      );

      await registrarAuditoriaTesoreria(cliente, {
        tabla: 'configuracion_flujo',
        operacion: previa ? 'UPDATE' : 'INSERT',
        usuarioId: actorId,
        datosAntes: previa ? { clave: 'AREA_SUBDIRECCION', areaId: previa.area_id } : null,
        datosDespues: { clave: 'AREA_SUBDIRECCION', areaId },
      });

      await cliente.query('COMMIT');
      return this.obtenerConfiguracionFlujo();
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async obtenerLiquidacionTramite(tramiteVersionId: string): Promise<LiquidacionTramiteDto> {
    const res = await this.pool.query<{
      tramite_version_id: string;
      codigo: string;
      denominacion: string;
      monto_efectivo: string | number;
      es_gratuito: boolean | null;
    }>(
      `SELECT tv.tramite_version_id,
              tv.codigo,
              tv.denominacion,
              COALESCE(tt.monto, tv.derecho_monto, 0) AS monto_efectivo,
              tt.es_gratuito
         FROM sigd_tupa.tramite_version tv
         JOIN sigd_tupa.version v ON v.version_id = tv.version_id
         LEFT JOIN sigd_tes.tarifa_tramite tt
           ON tt.tramite_version_id = tv.tramite_version_id
          AND tt.vigente = TRUE
        WHERE tv.tramite_version_id = $1::uuid
          AND v.estado = 'VIGENTE'
        LIMIT 1`,
      [tramiteVersionId],
    );
    const fila = res.rows[0];
    if (!fila) {
      throw new NotFoundError({ detail: 'El procedimiento TUPA solicitado no pertenece a la versión vigente.' });
    }

    const monto = redondearMoneda(fila.monto_efectivo);
    const requierePago = monto > 0;
    const mediosPagoActivos = await leerMediosActivosConCliente(this.pool);

    return {
      tramiteVersionId: fila.tramite_version_id,
      codigo: fila.codigo,
      denominacion: fila.denominacion,
      monto,
      moneda: 'PEN',
      requierePago,
      esGratuito: Boolean(fila.es_gratuito ?? !requierePago),
      mediosPagoActivos,
    };
  }

  /**
   * Crea la orden de pago inicial dentro de la misma transacción de radicación.
   * Si el trámite es gratuito (0.00) o sin tarifa, nace EXONERADO; si tiene costo > 0, nace PENDIENTE_PAGO.
   */
  async crearOrdenPagoParaExpediente(
    cliente: PoolClient,
    params: { expedienteId: string; tramiteVersionId: string | null; actorId: string | null },
  ): Promise<OrdenPagoResumen> {
    let montoRequerido = 0;
    let tramiteCodigo: string | null = null;
    let tramiteDenominacion: string | null = null;

    if (params.tramiteVersionId) {
      const tarifaRes = await cliente.query<{
        codigo: string;
        denominacion: string;
        monto_efectivo: string | number;
      }>(
        `SELECT tv.codigo,
                tv.denominacion,
                COALESCE(tt.monto, tv.derecho_monto, 0) AS monto_efectivo
           FROM sigd_tupa.tramite_version tv
           LEFT JOIN sigd_tes.tarifa_tramite tt
             ON tt.tramite_version_id = tv.tramite_version_id
            AND tt.vigente = TRUE
          WHERE tv.tramite_version_id = $1::uuid
          LIMIT 1`,
        [params.tramiteVersionId],
      );
      if (tarifaRes.rows[0]) {
        montoRequerido = redondearMoneda(tarifaRes.rows[0].monto_efectivo);
        tramiteCodigo = tarifaRes.rows[0].codigo;
        tramiteDenominacion = tarifaRes.rows[0].denominacion;
      }
    }

    const anio = new Date().getFullYear();
    const seqRes = await cliente.query<{ seq: string }>(
      `SELECT nextval('sigd_tes.seq_orden_pago')::text AS seq`,
    );
    const correlativo = String(seqRes.rows[0]?.seq ?? '1').padStart(6, '0');
    const codigoOrden = `ORD-${anio}-${correlativo}`;
    const estadoInicial: EstadoOrdenPago = montoRequerido > 0 ? 'PENDIENTE_PAGO' : 'EXONERADO';

    const ordenRes = await cliente.query<{
      orden_pago_id: string;
      codigo_orden: string;
      creado_en: Date;
    }>(
      `INSERT INTO sigd_tes.orden_pago
         (codigo_orden, expediente_id, tramite_version_id, monto_requerido, moneda, estado)
       VALUES ($1, $2::uuid, $3::uuid, $4, 'PEN', $5)
       RETURNING orden_pago_id, codigo_orden, creado_en`,
      [codigoOrden, params.expedienteId, params.tramiteVersionId, montoRequerido, estadoInicial],
    );
    const ordenCreada = ordenRes.rows[0]!;

    const accionEvento = estadoInicial === 'EXONERADO' ? 'EXONERADA' : 'ORDEN_GENERADA';
    await cliente.query(
      `INSERT INTO sigd_tes.evento_pago
         (orden_pago_id, expediente_id, accion, estado_anterior, estado_nuevo,
          monto, usuario_operador_id, correlation_id, detalle)
       VALUES ($1::uuid, $2::uuid, $3, NULL, $4, $5, $6::uuid, $7::uuid, $8::jsonb)`,
      [
        ordenCreada.orden_pago_id,
        params.expedienteId,
        accionEvento,
        estadoInicial,
        montoRequerido,
        params.actorId && UUID_RE.test(params.actorId) ? params.actorId : null,
        obtenerCorrelationUuid(),
        JSON.stringify({ codigoOrden, tramiteVersionId: params.tramiteVersionId }),
      ],
    );

    await registrarAuditoriaTesoreria(cliente, {
      tabla: 'orden_pago',
      operacion: 'INSERT',
      usuarioId: params.actorId,
      datosAntes: null,
      datosDespues: {
        ordenPagoId: ordenCreada.orden_pago_id,
        codigoOrden,
        expedienteId: params.expedienteId,
        tramiteVersionId: params.tramiteVersionId,
        montoRequerido,
        estado: estadoInicial,
      },
    });

    const mediosPagoActivos =
      estadoInicial === 'PENDIENTE_PAGO' ? await leerMediosActivosConCliente(cliente) : undefined;

    return {
      ordenPagoId: ordenCreada.orden_pago_id,
      codigoOrden: ordenCreada.codigo_orden,
      expedienteId: params.expedienteId,
      cut: null,
      tramiteVersionId: params.tramiteVersionId,
      tramiteCodigo,
      tramiteDenominacion,
      asunto: null,
      montoRequerido,
      moneda: 'PEN',
      estado: estadoInicial,
      medioPagoCodigo: null,
      medioPagoNombre: null,
      numeroComprobante: null,
      montoPagado: null,
      fechaPago: null,
      validadoEn: null,
      motivoObservacion: null,
      creadoEn: ordenCreada.creado_en.toISOString(),
      mediosPagoActivos,
    };
  }

  async listarOrdenes(
    filtros: ListarOrdenesQueryInput,
  ): Promise<{ items: OrdenPagoResumen[]; total: number; pagina: number; limite: number }> {
    const condiciones: string[] = [];
    const valores: unknown[] = [];

    if (filtros.estado) {
      valores.push(filtros.estado);
      condiciones.push(`op.estado = $${valores.length}`);
    }
    if (filtros.cut && filtros.cut.trim()) {
      valores.push(`%${filtros.cut.trim().toUpperCase()}%`);
      condiciones.push(`(e.codigo_expediente ILIKE $${valores.length} OR op.codigo_orden ILIKE $${valores.length})`);
    }
    const whereSql = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

    const conteoRes = await this.pool.query<{ total: number }>(
      `SELECT count(*)::int AS total
         FROM sigd_tes.orden_pago op
         JOIN sigd_tra.expediente e ON e.expediente_id = op.expediente_id
        ${whereSql}`,
      valores,
    );
    const total = conteoRes.rows[0]?.total ?? 0;

    const offset = (filtros.pagina - 1) * filtros.limite;
    const listaRes = await this.pool.query<FilaOrden>(
      `SELECT op.orden_pago_id,
              op.codigo_orden,
              op.expediente_id,
              e.codigo_expediente AS cut,
              op.tramite_version_id,
              tv.codigo AS tramite_codigo,
              tv.denominacion AS tramite_denominacion,
              ar.asunto,
              op.monto_requerido,
              op.moneda,
              op.estado,
              op.medio_pago_id,
              mp.codigo AS medio_pago_codigo,
              mp.nombre AS medio_pago_nombre,
              op.numero_comprobante,
              op.monto_pagado,
              op.fecha_pago,
              op.validado_en,
              op.motivo_observacion,
              op.creado_en
         FROM sigd_tes.orden_pago op
         JOIN sigd_tra.expediente e ON e.expediente_id = op.expediente_id
         LEFT JOIN sigd_tupa.tramite_version tv ON tv.tramite_version_id = op.tramite_version_id
         LEFT JOIN sigd_tra.asiento_registro ar ON ar.expediente_id = e.expediente_id AND ar.anulado = FALSE
         LEFT JOIN sigd_tes.medio_pago mp ON mp.medio_pago_id = op.medio_pago_id
        ${whereSql}
        ORDER BY op.creado_en DESC
        LIMIT $${valores.length + 1} OFFSET $${valores.length + 2}`,
      [...valores, filtros.limite, offset],
    );

    return {
      items: listaRes.rows.map(mapearOrden),
      total,
      pagina: filtros.pagina,
      limite: filtros.limite,
    };
  }

  async obtenerOrdenPorExpediente(expedienteId: string): Promise<OrdenPagoResumen | null> {
    const res = await this.pool.query<FilaOrden>(
      `SELECT op.orden_pago_id,
              op.codigo_orden,
              op.expediente_id,
              e.codigo_expediente AS cut,
              op.tramite_version_id,
              tv.codigo AS tramite_codigo,
              tv.denominacion AS tramite_denominacion,
              ar.asunto,
              op.monto_requerido,
              op.moneda,
              op.estado,
              op.medio_pago_id,
              mp.codigo AS medio_pago_codigo,
              mp.nombre AS medio_pago_nombre,
              op.numero_comprobante,
              op.monto_pagado,
              op.fecha_pago,
              op.validado_en,
              op.motivo_observacion,
              op.creado_en
         FROM sigd_tes.orden_pago op
         JOIN sigd_tra.expediente e ON e.expediente_id = op.expediente_id
         LEFT JOIN sigd_tupa.tramite_version tv ON tv.tramite_version_id = op.tramite_version_id
         LEFT JOIN sigd_tra.asiento_registro ar ON ar.expediente_id = e.expediente_id AND ar.anulado = FALSE
         LEFT JOIN sigd_tes.medio_pago mp ON mp.medio_pago_id = op.medio_pago_id
        WHERE op.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );
    const fila = res.rows[0];
    if (!fila) return null;
    const resumen = mapearOrden(fila);
    if (resumen.estado === 'PENDIENTE_PAGO' || resumen.estado === 'RECHAZADO') {
      resumen.mediosPagoActivos = await leerMediosActivosConCliente(this.pool);
    }
    return resumen;
  }

  async obtenerPagoPublicoPorCut(cliente: Pool | PoolClient, cut: string): Promise<PagoPublicoDto | null> {
    const res = await cliente.query<{
      codigo_orden: string;
      estado: EstadoOrdenPago;
      monto_requerido: string | number;
      moneda: 'PEN';
      medio_pago_codigo: string | null;
      medio_pago_nombre: string | null;
      numero_comprobante: string | null;
      monto_pagado: string | number | null;
      validado_en: Date | string | null;
      motivo_observacion: string | null;
    }>(
      `SELECT op.codigo_orden,
              op.estado,
              op.monto_requerido,
              op.moneda,
              mp.codigo AS medio_pago_codigo,
              mp.nombre AS medio_pago_nombre,
              op.numero_comprobante,
              op.monto_pagado,
              op.validado_en,
              op.motivo_observacion
         FROM sigd_tes.orden_pago op
         JOIN sigd_tra.expediente e ON e.expediente_id = op.expediente_id
         LEFT JOIN sigd_tes.medio_pago mp ON mp.medio_pago_id = op.medio_pago_id
        WHERE e.codigo_expediente = $1
        LIMIT 1`,
      [cut],
    );
    const fila = res.rows[0];
    if (!fila) return null;

    const monto = redondearMoneda(fila.monto_requerido);
    const mostrarMedios = fila.estado === 'PENDIENTE_PAGO' || fila.estado === 'RECHAZADO';
    const mediosPagoActivos = mostrarMedios ? await leerMediosActivosConCliente(cliente) : [];

    return {
      codigoOrden: fila.codigo_orden,
      estado: fila.estado,
      monto,
      moneda: fila.moneda ?? 'PEN',
      requierePago: monto > 0,
      medioPagoCodigo: fila.medio_pago_codigo,
      medioPagoNombre: fila.medio_pago_nombre,
      numeroComprobante: fila.numero_comprobante,
      montoPagado:
        fila.monto_pagado === null || fila.monto_pagado === undefined
          ? null
          : redondearMoneda(fila.monto_pagado),
      validadoEn: aIso(fila.validado_en),
      motivoObservacion: fila.motivo_observacion,
      mediosPagoActivos,
    };
  }

  async registrarComprobantePublicoPorCut(
    cut: string,
    datos: RegistrarComprobantePublicoInput,
  ): Promise<PagoPublicoDto> {
    const cutNormalizado = cut.trim().toUpperCase();
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const ordenRes = await cliente.query<{
        orden_pago_id: string;
        codigo_orden: string;
        expediente_id: string;
        monto_requerido: string | number;
        estado: EstadoOrdenPago;
      }>(
        `SELECT op.orden_pago_id, op.codigo_orden, op.expediente_id, op.monto_requerido, op.estado
           FROM sigd_tes.orden_pago op
           JOIN sigd_tra.expediente e ON e.expediente_id = op.expediente_id
          WHERE e.codigo_expediente = $1
            FOR UPDATE OF op`,
        [cutNormalizado],
      );
      const orden = ordenRes.rows[0];
      if (!orden) {
        throw new NotFoundError({
          detail: `No se encontró una orden de pago asociada al código CUT ${cutNormalizado}.`,
        });
      }

      if (orden.estado !== 'PENDIENTE_PAGO' && orden.estado !== 'RECHAZADO') {
        throw new AppError({
          status: 409,
          code: 'ORDEN_NO_REGISTRABLE',
          message: `La orden ${orden.codigo_orden} está en estado ${orden.estado} y no admite nuevo comprobante.`,
        });
      }

      const medioRes = await cliente.query<FilaMedioPago>(
        `SELECT medio_pago_id, codigo, nombre, activo, beneficiario, entidad_financiera,
                numero_cuenta_o_destino, instrucciones, requiere_numero_operacion,
                orden_visual, actualizado_en
           FROM sigd_tes.medio_pago
          WHERE codigo = $1
          LIMIT 1`,
        [datos.medioPagoCodigo],
      );
      const medio = medioRes.rows[0];
      if (!medio) {
        throw new ValidationError({
          invalidParams: [{ name: 'medioPagoCodigo', reason: 'El medio de pago indicado no existe.' }],
        });
      }
      if (!medio.activo) {
        throw new AppError({
          status: 409,
          code: 'MEDIO_PAGO_INACTIVO',
          message: `El medio de pago ${medio.nombre} (${medio.codigo}) no está habilitado actualmente.`,
        });
      }

      const montoRequerido = redondearMoneda(orden.monto_requerido);
      const montoPagado = redondearMoneda(datos.montoPagado);
      if (montoPagado < montoRequerido) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'montoPagado',
              reason: `El monto pagado (S/ ${montoPagado.toFixed(2)}) es menor al monto requerido (S/ ${montoRequerido.toFixed(2)}).`,
            },
          ],
        });
      }

      const comprobante = datos.numeroComprobante.trim();
      const fechaPago = datos.fechaPago ? new Date(datos.fechaPago) : new Date();
      const observacionLimpia = datos.observacion?.trim() || null;

      await cliente.query(
        `UPDATE sigd_tes.orden_pago
            SET estado = 'EN_VERIFICACION',
                medio_pago_id = $2::uuid,
                numero_comprobante = $3,
                monto_pagado = $4,
                fecha_pago = $5,
                motivo_observacion = $6
          WHERE orden_pago_id = $1::uuid`,
        [orden.orden_pago_id, medio.medio_pago_id, comprobante, montoPagado, fechaPago, observacionLimpia],
      );

      await cliente.query(
        `INSERT INTO sigd_tes.evento_pago
           (orden_pago_id, expediente_id, accion, estado_anterior, estado_nuevo,
            medio_pago_codigo, monto, numero_comprobante, usuario_operador_id, correlation_id, detalle)
         VALUES ($1::uuid, $2::uuid, 'COMPROBANTE_REGISTRADO', $3, 'EN_VERIFICACION', $4, $5, $6, NULL, $7::uuid, $8::jsonb)`,
        [
          orden.orden_pago_id,
          orden.expediente_id,
          orden.estado,
          medio.codigo,
          montoPagado,
          comprobante,
          obtenerCorrelationUuid(),
          JSON.stringify({
            codigoOrden: orden.codigo_orden,
            origen: 'PORTAL_CIUDADANO',
            observacion: datos.observacion ?? null,
          }),
        ],
      );

      await registrarAuditoriaTesoreria(cliente, {
        tabla: 'orden_pago',
        operacion: 'UPDATE',
        usuarioId: null,
        datosAntes: {
          ordenPagoId: orden.orden_pago_id,
          codigoOrden: orden.codigo_orden,
          estado: orden.estado,
        },
        datosDespues: {
          ordenPagoId: orden.orden_pago_id,
          codigoOrden: orden.codigo_orden,
          expedienteId: orden.expediente_id,
          estado: 'EN_VERIFICACION',
          medioPagoCodigo: medio.codigo,
          numeroComprobante: comprobante,
          montoPagado,
        },
      });

      const pagoActualizado = await this.obtenerPagoPublicoPorCut(cliente, cutNormalizado);
      await cliente.query('COMMIT');
      if (!pagoActualizado) {
        throw new Error('No se pudo recuperar el estado actualizado del pago.');
      }
      return pagoActualizado;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async validarPago(
    ordenPagoId: string,
    datos: ValidarPagoInput,
    actorId: string,
  ): Promise<OrdenPagoResumen> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');

      const ordenRes = await cliente.query<{
        orden_pago_id: string;
        codigo_orden: string;
        expediente_id: string;
        monto_requerido: string | number;
        estado: EstadoOrdenPago;
      }>(
        `SELECT orden_pago_id, codigo_orden, expediente_id, monto_requerido, estado
           FROM sigd_tes.orden_pago
          WHERE orden_pago_id = $1::uuid
            FOR UPDATE`,
        [ordenPagoId],
      );
      const orden = ordenRes.rows[0];
      if (!orden) {
        throw new NotFoundError({ detail: 'La orden de pago no existe.' });
      }
      if (orden.estado === 'VALIDADO' || orden.estado === 'EXONERADO' || orden.estado === 'ANULADO') {
        throw new AppError({
          status: 409,
          code: 'ORDEN_NO_VALIDABLE',
          message: `La orden ${orden.codigo_orden} ya está en estado ${orden.estado} y no admite validación.`,
        });
      }

      const medioRes = await cliente.query<FilaMedioPago>(
        `SELECT medio_pago_id, codigo, nombre, activo, beneficiario, entidad_financiera,
                numero_cuenta_o_destino, instrucciones, requiere_numero_operacion,
                orden_visual, actualizado_en
           FROM sigd_tes.medio_pago
          WHERE codigo = $1
          LIMIT 1`,
        [datos.medioPagoCodigo],
      );
      const medio = medioRes.rows[0];
      if (!medio) {
        throw new ValidationError({
          invalidParams: [{ name: 'medioPagoCodigo', reason: 'El medio de pago indicado no existe.' }],
        });
      }
      if (!medio.activo) {
        throw new AppError({
          status: 409,
          code: 'MEDIO_PAGO_INACTIVO',
          message: `El medio de pago ${medio.nombre} (${medio.codigo}) está desactivado y no puede usarse para validar pagos.`,
        });
      }

      const montoRequerido = redondearMoneda(orden.monto_requerido);
      const montoPagado = redondearMoneda(datos.montoPagado);
      if (montoPagado < montoRequerido) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'montoPagado',
              reason: `El monto pagado (S/ ${montoPagado.toFixed(2)}) es menor al monto requerido (S/ ${montoRequerido.toFixed(2)}).`,
            },
          ],
        });
      }

      const fechaPago = datos.fechaPago ? new Date(datos.fechaPago) : new Date();
      try {
        await cliente.query(
          `UPDATE sigd_tes.orden_pago
              SET estado = 'VALIDADO',
                  medio_pago_id = $2::uuid,
                  numero_comprobante = $3,
                  monto_pagado = $4,
                  fecha_pago = $5,
                  validado_por = $6::uuid,
                  validado_en = now(),
                  motivo_observacion = $7
            WHERE orden_pago_id = $1::uuid`,
          [
            ordenPagoId,
            medio.medio_pago_id,
            datos.numeroComprobante.trim(),
            montoPagado,
            fechaPago,
            actorId,
            datos.observacion ?? null,
          ],
        );
      } catch (error) {
        const pgErr = error as { code?: string } | null;
        if (pgErr?.code === '23505') {
          throw new AppError({
            status: 409,
            code: 'COMPROBANTE_DUPLICADO',
            message: 'Ya existe otro pago validado con el mismo número de comprobante para ese medio de pago.',
          });
        }
        throw error;
      }

      await cliente.query(
        `INSERT INTO sigd_tes.evento_pago
           (orden_pago_id, expediente_id, accion, estado_anterior, estado_nuevo,
            medio_pago_codigo, monto, numero_comprobante, usuario_operador_id, correlation_id, detalle)
         VALUES ($1::uuid, $2::uuid, 'PAGO_VALIDADO', $3, 'VALIDADO', $4, $5, $6, $7::uuid, $8::uuid, $9::jsonb)`,
        [
          ordenPagoId,
          orden.expediente_id,
          orden.estado,
          medio.codigo,
          montoPagado,
          datos.numeroComprobante.trim(),
          actorId,
          obtenerCorrelationUuid(),
          JSON.stringify({ codigoOrden: orden.codigo_orden, observacion: datos.observacion ?? null }),
        ],
      );

      await registrarAuditoriaTesoreria(cliente, {
        tabla: 'orden_pago',
        operacion: 'UPDATE',
        usuarioId: actorId,
        datosAntes: {
          ordenPagoId,
          codigoOrden: orden.codigo_orden,
          estado: orden.estado,
        },
        datosDespues: {
          ordenPagoId,
          codigoOrden: orden.codigo_orden,
          expedienteId: orden.expediente_id,
          estado: 'VALIDADO',
          medioPagoCodigo: medio.codigo,
          numeroComprobante: datos.numeroComprobante.trim(),
          montoPagado,
        },
      });

      await cliente.query('COMMIT');
      const actualizada = await this.obtenerOrdenPorExpediente(orden.expediente_id);
      if (!actualizada) {
        throw new Error('La orden validada no se pudo recuperar.');
      }
      return actualizada;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  async rechazarPago(
    ordenPagoId: string,
    motivo: string,
    actorId: string,
  ): Promise<OrdenPagoResumen> {
    return this.cambiarEstadoOrdenNoValidada(ordenPagoId, 'RECHAZADO', 'PAGO_RECHAZADO', motivo, actorId);
  }

  async anularOrden(
    ordenPagoId: string,
    motivo: string,
    actorId: string,
  ): Promise<OrdenPagoResumen> {
    return this.cambiarEstadoOrdenNoValidada(ordenPagoId, 'ANULADO', 'ORDEN_ANULADA', motivo, actorId);
  }

  private async cambiarEstadoOrdenNoValidada(
    ordenPagoId: string,
    nuevoEstado: 'RECHAZADO' | 'ANULADO',
    accionEvento: 'PAGO_RECHAZADO' | 'ORDEN_ANULADA',
    motivo: string,
    actorId: string,
  ): Promise<OrdenPagoResumen> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const ordenRes = await cliente.query<{
        orden_pago_id: string;
        codigo_orden: string;
        expediente_id: string;
        monto_requerido: string | number;
        estado: EstadoOrdenPago;
      }>(
        `SELECT orden_pago_id, codigo_orden, expediente_id, monto_requerido, estado
           FROM sigd_tes.orden_pago
          WHERE orden_pago_id = $1::uuid
            FOR UPDATE`,
        [ordenPagoId],
      );
      const orden = ordenRes.rows[0];
      if (!orden) {
        throw new NotFoundError({ detail: 'La orden de pago no existe.' });
      }
      if (orden.estado === 'ANULADO') {
        throw new AppError({
          status: 409,
          code: 'ORDEN_INMUTABLE',
          message: 'La orden ya fue anulada.',
        });
      }
      if (nuevoEstado === 'RECHAZADO' && (orden.estado === 'VALIDADO' || orden.estado === 'EXONERADO')) {
        throw new AppError({
          status: 409,
          code: 'ORDEN_NO_RECHAZABLE',
          message: `Una orden en estado ${orden.estado} no puede rechazarse; debe anularse si corresponde.`,
        });
      }

      await cliente.query(
        `UPDATE sigd_tes.orden_pago
            SET estado = $2,
                motivo_observacion = $3
          WHERE orden_pago_id = $1::uuid`,
        [ordenPagoId, nuevoEstado, motivo],
      );

      await cliente.query(
        `INSERT INTO sigd_tes.evento_pago
           (orden_pago_id, expediente_id, accion, estado_anterior, estado_nuevo,
            monto, usuario_operador_id, correlation_id, detalle)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid, $8::uuid, $9::jsonb)`,
        [
          ordenPagoId,
          orden.expediente_id,
          accionEvento,
          orden.estado,
          nuevoEstado,
          redondearMoneda(orden.monto_requerido),
          actorId,
          obtenerCorrelationUuid(),
          JSON.stringify({ codigoOrden: orden.codigo_orden, motivo }),
        ],
      );

      await registrarAuditoriaTesoreria(cliente, {
        tabla: 'orden_pago',
        operacion: 'UPDATE',
        usuarioId: actorId,
        datosAntes: { ordenPagoId, codigoOrden: orden.codigo_orden, estado: orden.estado },
        datosDespues: {
          ordenPagoId,
          codigoOrden: orden.codigo_orden,
          expedienteId: orden.expediente_id,
          estado: nuevoEstado,
          motivoObservacion: motivo,
        },
      });

      await cliente.query('COMMIT');
      const actualizada = await this.obtenerOrdenPorExpediente(orden.expediente_id);
      if (!actualizada) {
        throw new Error('La orden actualizada no se pudo recuperar.');
      }
      return actualizada;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }
}
