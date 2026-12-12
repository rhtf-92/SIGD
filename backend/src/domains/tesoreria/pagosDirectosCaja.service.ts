import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  CLASIFICACION_CATALOGO_TUPA_72,
  obtenerClasificacionProcedimiento,
} from '../tramicore/clasificacionCatalogoTupa.js';
import { calcularImporteExacto } from '../tramicore/disponibilidad.service.js';
import type { ActorTesoreria } from './tesoreria.service.js';

export interface RegistrarPagoDirectoInput {
  codigoProcedimiento: string;
  solicitanteDocumento: string;
  solicitanteNombre: string;
  cantidad?: number;
  /** Exclusivo para SUZ26-067: días reales verificados por Biblioteca / Unidad Administrativa (nunca autodeclarado por ciudadano). */
  diasRetrasoVerificados?: number;
  sustentoBiblioteca?: string;
  /** Opcional: vincular a un expediente existente (por UUID o CUT) sin duplicar actuaciones ni cobros. */
  expedienteVinculadoId?: string | null;
  expedienteVinculadoCut?: string | null;
  /** Permite diferenciar explícitamente ensayos de validación de operaciones reales de caja. */
  esPruebaControlada?: boolean;
}

/**
 * Devuelve los conceptos TUPA habilitados como Pago Directo en Caja
 * (no requieren FUT ni creación de expediente innecesario; incluye SUZ26-067).
 */
export function listarCatalogoPagosDirectosCaja() {
  return CLASIFICACION_CATALOGO_TUPA_72.filter(
    (c) => c.modalidadAtencion === 'PAGO_DIRECTO_CAJA',
  ).map((c) => ({
    codigo: c.codigo,
    categoriaVisible: c.categoriaVisible,
    areaResponsable: c.areaResponsableVisible,
    tarifaFija: c.tarifaFija,
    tarifaVisible: c.tarifaVisible,
    unidadCobro: c.unidadCobro,
    requiereVerificacionBiblioteca: c.codigo === 'SUZ26-067',
    admiteVinculoExpediente: true,
    descripcion: c.asuntoSugerido,
  }));
}

/**
 * Emite una orden de Pago Directo en Caja SIN crear expediente ni FUT innecesarios.
 * - Solo operadores autorizados de Tesorería (TESORERO) o Unidad Administrativa (para liquidación de SUZ26-067).
 * - Bloquea terminantemente cuentas CIUDADANO (un ciudadano nunca puede autoliquidar su penalidad SUZ26-067).
 * - Si se vincula a un expediente existente (ej. titulación), valida que no exista cobro duplicado del mismo concepto.
 */
export async function registrarOrdenPagoDirectoCaja(
  pool: Pool,
  actor: ActorTesoreria,
  input: RegistrarPagoDirectoInput,
) {
  const cod = input.codigoProcedimiento.trim().toUpperCase();
  let esOperadorCaja =
    !actor.ciudadano &&
    (actor.permisos.includes('TESORERIA_PAGO_REGISTRAR') ||
      actor.permisos.includes('TESORERIA_PAGO_VERIFICAR') ||
      actor.permisos.includes('TESORERIA_LEER'));

  if (!esOperadorCaja && !actor.ciudadano && cod === 'SUZ26-067') {
    const admRes = await pool.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.area a ON a.area_id = ur.area_id AND a.vigente = TRUE
           JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
          WHERE ur.id_usuario = $1::uuid
            AND a.codigo = 'ADM'
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
            AND rs.codigo <> 'CIUDADANO'
       ) AS ok`,
      [actor.usuario],
    );
    esOperadorCaja = Boolean(admRes.rows[0]?.ok);
  }

  if (!esOperadorCaja) {
    throw new ForbiddenError({
      detail:
        'Solo personal autorizado de Tesorería o Unidad Administrativa / Biblioteca puede liquidar un Pago Directo en Caja.',
    });
  }

  const clasif = obtenerClasificacionProcedimiento(cod);
  if (!clasif || clasif.modalidadAtencion !== 'PAGO_DIRECTO_CAJA' || !clasif.tarifaFija) {
    throw new ValidationError({
      invalidParams: [{
        name: 'codigoProcedimiento',
        reason: `El procedimiento ${cod} no corresponde a la modalidad de Pago Directo en Caja.`,
      }],
    });
  }

  let unidades = input.cantidad ?? 1;
  if (cod === 'SUZ26-067') {
    if (!input.diasRetrasoVerificados || !Number.isInteger(input.diasRetrasoVerificados) || input.diasRetrasoVerificados < 1 || input.diasRetrasoVerificados > 365) {
      throw new ValidationError({
        invalidParams: [{
          name: 'diasRetrasoVerificados',
          reason:
            'Para Demora en Devolución de Libro (SUZ26-067), Biblioteca o Unidad Administrativa debe indicar los días reales de retraso verificados (1 a 365).',
        }],
      });
    }
    if (!input.sustentoBiblioteca || input.sustentoBiblioteca.trim().length < 5) {
      throw new ValidationError({
        invalidParams: [{
          name: 'sustentoBiblioteca',
          reason: 'Debe registrar la referencia o sustento de Biblioteca / Unidad Administrativa que acredita los días de retraso.',
        }],
      });
    }
    unidades = input.diasRetrasoVerificados;
  } else if (!Number.isFinite(unidades) || unidades < 1 || unidades > 100) {
    throw new ValidationError({
      invalidParams: [{ name: 'cantidad', reason: 'La cantidad debe estar entre 1 y 100.' }],
    });
  }

  const docLimpio = input.solicitanteDocumento.trim();
  const nombreLimpio = input.solicitanteNombre.trim();
  if (docLimpio.length < 8 || nombreLimpio.length < 3) {
    throw new ValidationError({
      invalidParams: [{ name: 'solicitanteDocumento', reason: 'Indique documento de identidad y nombre completo válidos.' }],
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tupaRes = await client.query<{ tipo_tramite_id: string; denominacion: string }>(
      `SELECT tipo_tramite_id::text, denominacion
         FROM sigd_doc.tipo_tramite_tupa
        WHERE codigo = $1 AND vigente = TRUE
        LIMIT 1`,
      [cod],
    );
    const tupa = tupaRes.rows[0];
    if (!tupa) {
      throw new NotFoundError({ detail: `El procedimiento ${cod} no está vigente en el catálogo TUPA.` });
    }

    const tarifaRes = await client.query<{ id: string; importe: string; concepto: string }>(
      `SELECT id::text, importe::text, concepto
         FROM sigd_tes.tarifa
        WHERE tipo_tramite_id = $1::uuid AND estado = 'VALIDADA'
        ORDER BY validada_en DESC NULLS LAST
        LIMIT 1`,
      [tupa.tipo_tramite_id],
    );
    const tarifa = tarifaRes.rows[0];
    if (!tarifa) {
      throw new ConflictError({
        code: 'TARIFA_NO_VALIDADA',
        detail: `El concepto ${cod} no cuenta con tarifa VALIDADA en Tesorería.`,
      });
    }

    // Si se vincula a un expediente existente (ej. titulación por UUID o CUT), verificar que existe y evitar cobro duplicado
    let expedienteVinculadoIdResuelto: string | null = input.expedienteVinculadoId ?? null;
    let expedienteVinculadoCut: string | null = null;
    if (!expedienteVinculadoIdResuelto && input.expedienteVinculadoCut?.trim()) {
      const cutRes = await client.query<{ expediente_id: string; codigo_expediente: string }>(
        `SELECT expediente_id::text, codigo_expediente
           FROM sigd_doc.expediente
          WHERE UPPER(codigo_expediente) = UPPER($1)
            FOR UPDATE`,
        [input.expedienteVinculadoCut.trim()],
      );
      if (!cutRes.rows[0]) {
        throw new NotFoundError({ detail: `El expediente ${input.expedienteVinculadoCut.trim()} no existe.` });
      }
      expedienteVinculadoIdResuelto = cutRes.rows[0].expediente_id;
      expedienteVinculadoCut = cutRes.rows[0].codigo_expediente;
    }

    if (expedienteVinculadoIdResuelto) {
      if (!expedienteVinculadoCut) {
        const expRes = await client.query<{ expediente_id: string; codigo_expediente: string }>(
          `SELECT expediente_id::text, codigo_expediente
             FROM sigd_doc.expediente
            WHERE expediente_id = $1::uuid
              FOR UPDATE`,
          [expedienteVinculadoIdResuelto],
        );
        if (!expRes.rows[0]) {
          throw new NotFoundError({ detail: 'El expediente a vincular no existe.' });
        }
        expedienteVinculadoCut = expRes.rows[0].codigo_expediente;
      }

      const dupRes = await client.query<{ pago_directo_id: string }>(
        `SELECT pd.pago_directo_id::text
           FROM sigd_tes.pago_directo_registro pd
           LEFT JOIN sigd_tes.pago p ON p.orden_id = pd.orden_id
          WHERE pd.expediente_vinculado_id = $1::uuid
            AND pd.tipo_tramite_codigo = $2
            AND COALESCE(p.estado, 'PENDIENTE') NOT IN ('ANULADO', 'RECHAZADO')
          LIMIT 1`,
        [expedienteVinculadoIdResuelto, cod],
      );
      if (dupRes.rows.length > 0) {
        throw new ConflictError({
          code: 'COBRO_DIRECTO_DUPLICADO',
          detail: `El concepto ${cod} ya se encuentra liquidado o pagado para el expediente ${expedienteVinculadoCut}.`,
        });
      }
    }

    // Asegurar persona (sin crear expediente ni FUT innecesarios)
    const tipoPers = docLimpio.length === 11 && docLimpio.startsWith('20') ? 'JURIDICA' : 'NATURAL';
    const persRes = await client.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento)
       VALUES ($1, $2)
       ON CONFLICT (tipo, id_documento) DO UPDATE SET id_documento = EXCLUDED.id_documento
       RETURNING id_persona::text`,
      [tipoPers, docLimpio],
    );
    const idPersona = persRes.rows[0].id_persona;
    if (tipoPers === 'NATURAL') {
      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo)
         VALUES ($1::uuid, $2, '', $2)
         ON CONFLICT (id_persona) DO NOTHING`,
        [idPersona, nombreLimpio],
      );
    }

    const precioUnitario = Number(tarifa.importe);
    const importeTotal = calcularImporteExacto(precioUnitario, unidades);
    const ordenId = randomUUID();
    const codigoOrden = `PAG-DIR-${ordenId.slice(0, 8).toUpperCase()}`;
    const conceptoFinal =
      cod === 'SUZ26-067'
        ? `Pago directo Caja — ${tupa.denominacion} (${unidades} día(s) verificados por Biblioteca/ADM)`
        : `Pago directo Caja — ${tupa.denominacion}${unidades > 1 ? ` x ${unidades}` : ''}${expedienteVinculadoCut ? ` [Exp. ${expedienteVinculadoCut}]` : ''}`;

    // Cumplir estrictamente el constraint `orden_titular_o_capacidad` de M13:
    // cuando ciudadano_id IS NOT NULL, sesion_publica_hash y solicitante_declarado deben ser NULL
    // (todo el detalle del pago directo se guarda en sigd_tes.pago_directo_registro).
    await client.query(
      `INSERT INTO sigd_tes.orden_pago (
         id, codigo, ciudadano_id, persona_id, tarifa_id, tipo_tramite_id,
         importe, concepto, clave_solicitud
       ) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::numeric, $8, $9::uuid)`,
      [
        ordenId,
        codigoOrden,
        actor.usuario,
        idPersona,
        tarifa.id,
        tupa.tipo_tramite_id,
        importeTotal,
        conceptoFinal.slice(0, 300),
        randomUUID(),
      ],
    );

    const pdRes = await client.query(
      `INSERT INTO sigd_tes.pago_directo_registro (
         orden_id, tipo_tramite_codigo, expediente_vinculado_id,
         solicitante_documento, solicitante_nombre, cantidad,
         importe_unitario, importe_total, dias_retraso_verificados,
         verificado_biblioteca_por, sustento, registrado_por, es_prueba_controlada
       ) VALUES (
         $1::uuid, $2, $3::uuid,
         $4, $5, $6,
         $7::numeric, $8::numeric, $9,
         $10::uuid, $11, $12::uuid, $13
       ) RETURNING *`,
      [
        ordenId,
        cod,
        expedienteVinculadoIdResuelto,
        docLimpio,
        nombreLimpio,
        unidades,
        precioUnitario.toFixed(2),
        importeTotal,
        cod === 'SUZ26-067' ? unidades : null,
        cod === 'SUZ26-067' ? actor.usuario : null,
        input.sustentoBiblioteca?.trim() ?? null,
        actor.usuario,
        Boolean(input.esPruebaControlada),
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tes',
      tabla: 'pago_directo_registro',
      operacion: 'INSERT',
      usuario_id: actor.usuario,
      datos_despues: {
        pago_directo_id: pdRes.rows[0].pago_directo_id,
        orden_id: ordenId,
        codigo_orden: codigoOrden,
        codigo_procedimiento: cod,
        cantidad: unidades,
        importe_total: importeTotal,
        expediente_vinculado_id: expedienteVinculadoIdResuelto,
        es_prueba_controlada: Boolean(input.esPruebaControlada),
        creo_expediente: false,
      },
    });

    await client.query('COMMIT');
    return {
      ok: true,
      modalidad: 'PAGO_DIRECTO_CAJA',
      creoExpedienteInnecesario: false,
      orden: {
        ordenId,
        codigo: codigoOrden,
        importe: importeTotal,
        moneda: 'PEN',
        concepto: conceptoFinal,
        expedienteVinculadoCut,
      },
      registro: pdRes.rows[0],
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function registrarEntregaPagoDirecto(
  pool: Pool,
  actor: ActorTesoreria,
  pagoDirectoId: string,
  observacion?: string,
) {
  if (actor.ciudadano) {
    throw new ForbiddenError({ detail: 'Las cuentas ciudadanas no pueden registrar entregas de caja.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{
      pago_directo_id: string;
      orden_id: string;
      tipo_tramite_codigo: string;
      entregado_en: string | null;
      estado_pago: string | null;
    }>(
      `SELECT pd.pago_directo_id::text, pd.orden_id::text, pd.tipo_tramite_codigo, pd.entregado_en::text,
              p.estado AS estado_pago
         FROM sigd_tes.pago_directo_registro pd
         LEFT JOIN sigd_tes.pago p ON p.orden_id = pd.orden_id AND p.estado = 'VERIFICADO'
        WHERE pd.pago_directo_id = $1::uuid
          FOR UPDATE OF pd`,
      [pagoDirectoId],
    );
    const row = cur.rows[0];
    if (!row) {
      throw new NotFoundError({ detail: 'Registro de pago directo no encontrado.' });
    }
    if (row.estado_pago !== 'VERIFICADO') {
      throw new ConflictError({
        code: 'PAGO_NO_VERIFICADO',
        detail: 'No se puede registrar la entrega del bien o servicio mientras el pago en Caja no esté VERIFICADO.',
      });
    }
    if (row.entregado_en) {
      throw new ConflictError({
        code: 'ENTREGA_YA_REGISTRADA',
        detail: 'La entrega de este pago directo ya fue registrada previamente.',
      });
    }

    const upd = await client.query(
      `UPDATE sigd_tes.pago_directo_registro
          SET entregado_en = now(),
              entregado_por = $2::uuid,
              observacion_entrega = $3
        WHERE pago_directo_id = $1::uuid
        RETURNING *`,
      [pagoDirectoId, actor.usuario, observacion?.trim() || 'Entrega verificada contra comprobante de caja.'],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tes',
      tabla: 'pago_directo_registro',
      operacion: 'UPDATE',
      usuario_id: actor.usuario,
      datos_despues: {
        pago_directo_id: pagoDirectoId,
        tipo_tramite_codigo: row.tipo_tramite_codigo,
        entregado_en: upd.rows[0].entregado_en,
        observacion_entrega: upd.rows[0].observacion_entrega,
      },
    });
    await client.query('COMMIT');
    return { ok: true, registro: upd.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listarPagosDirectosRecientes(pool: Pool, limite = 50, buscar?: string) {
  const filtro = buscar?.trim() ? `%${buscar.trim()}%` : null;
  const res = await pool.query(
    `SELECT pd.*, o.codigo AS orden_codigo, o.concepto, o.creado_en AS orden_creada_en,
            e.codigo_expediente AS expediente_vinculado_cut,
            COALESCE(p.estado, 'PENDIENTE_CAJA') AS estado_pago,
            p.id::text AS pago_id, p.numero_recibo, p.referencia, p.documento_id::text AS documento_id
       FROM sigd_tes.pago_directo_registro pd
       JOIN sigd_tes.orden_pago o ON o.id = pd.orden_id
       LEFT JOIN sigd_doc.expediente e ON e.expediente_id = pd.expediente_vinculado_id
       LEFT JOIN LATERAL (
         SELECT id, estado, numero_recibo, referencia, documento_id
           FROM sigd_tes.pago
          WHERE orden_id = pd.orden_id
          ORDER BY (estado = 'VERIFICADO') DESC, creado_en DESC
          LIMIT 1
       ) p ON TRUE
      WHERE ($2::text IS NULL OR
             pd.solicitante_documento ILIKE $2 OR
             pd.solicitante_nombre ILIKE $2 OR
             pd.tipo_tramite_codigo ILIKE $2 OR
             o.codigo ILIKE $2 OR
             COALESCE(e.codigo_expediente, '') ILIKE $2)
      ORDER BY pd.creado_en DESC
      LIMIT $1`,
    [Math.min(200, Math.max(1, limite)), filtro],
  );
  return res.rows;
}
