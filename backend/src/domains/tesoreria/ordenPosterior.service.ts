import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { centimos, fallo } from './tesoreria.rules.js';
import {
  obtenerClasificacionProcedimiento,
  obtenerUnidadCobroEstructurada,
  resolverVarianteTarifaria,
} from '../tramicore/clasificacionCatalogoTupa.js';
import { calcularImporteExacto } from '../tramicore/disponibilidad.service.js';

export type TitularOrdenPosterior = { usuario: string; sesionHash?: never } | { usuario?: never; sesionHash: string };
export interface OrdenPosteriorResultado {
  estado: 'PENDIENTE_PAGO' | 'PAGO_VERIFICADO' | 'GRATUITO' | 'PENDIENTE_VALIDACION' | 'REQUIERE_CANTIDAD' | 'ERROR';
  ordenId?: string;
  codigo?: string;
  importe?: string;
  moneda?: string;
  mensaje: string;
}

/**
 * Transacción independiente, exclusivamente después del COMMIT de radicación.
 * - Elimina dependencia de regex sobre descripciones usando configuración estructurada de unidades de cobro.
 * - Nunca emite orden de pago mientras disponibilidad sea PENDIENTE, PARCIAL_PENDIENTE_ACEPTACION, NO_DISPONIBLE,
 *   RECHAZADA_CIUDADANO o RESERVA_VENCIDA.
 * - Jamás usa stock_actual como cantidad de cobro: liquida sobre cantidad_confirmada / aceptada.
 * - Soporta variantes tarifarias autorizadas (SUZ26-010, 021, 025, 027, 028, 069) y protege SUZ26-068.
 */
export async function generarOrdenPosterior(
  pool: Pool,
  expediente: string,
  titular: TitularOrdenPosterior,
  cantidad?: number,
  procedimientoEsperado?: string,
  varianteCodigo?: string,
): Promise<OrdenPosteriorResultado> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT expediente_id FROM sigd_doc.expediente WHERE expediente_id=$1::uuid FOR UPDATE', [expediente]);
    const e = (
      await c.query<{
        expediente_id: string;
        codigo_expediente: string;
        tipo_tramite_id: string;
        solicitante_id: string;
        codigo_tramite: string;
        denominacion: string;
        tupa_fuente: { nombre?: string; costoFuente?: string } | null;
        datos_declarados: Record<string, unknown> | null;
      }>(
        `SELECT e.expediente_id, e.codigo_expediente, e.tipo_tramite_id, e.solicitante_id,
                t.codigo AS codigo_tramite, t.denominacion, t.tupa_fuente, r.datos_declarados
           FROM sigd_doc.expediente e
           JOIN sigd_doc.tipo_tramite_tupa t USING(tipo_tramite_id)
           LEFT JOIN sigd_tra.radicacion_publica r ON r.expediente_id = e.expediente_id
          WHERE e.expediente_id = $1 AND
            (($2::uuid IS NOT NULL AND EXISTS(
               SELECT 1 FROM sigd_auth.cuenta_usuario cu
                WHERE cu.id_usuario = $2 AND cu.activo AND cu.id_persona = e.solicitante_id
             ))
             OR ($3::text IS NOT NULL AND r.sesion_hash = $3 AND r.respuesta IS NOT NULL))`,
        [expediente, titular.usuario ?? null, titular.sesionHash ?? null],
      )
    ).rows[0];
    if (!e) fallo('NO_ENCONTRADO', 'No se encontró un expediente propio para generar la orden.', 404);
    if (procedimientoEsperado && e.tipo_tramite_id !== procedimientoEsperado) {
      fallo('PROCEDIMIENTO_INCOMPATIBLE', 'El procedimiento no corresponde al expediente.', 409);
    }

    const procCodigo = (e.codigo_tramite ?? '').trim().toUpperCase();
    const clasif = obtenerClasificacionProcedimiento(procCodigo);
    const unidadStruct = obtenerUnidadCobroEstructurada(procCodigo);

    // 1. Verificar disponibilidad previa y ofertas parciales
    const disp = (
      await c.query<{
        tipo_operacion: string;
        recurso_solicitado: string;
        estado_disponibilidad: string;
        motivo_rechazo: string | null;
        cantidad_confirmada: string | null;
        precio_unitario_confirmado: string | null;
        importe_liquidado: string | null;
        variante_tarifaria: string | null;
        unidad_cobro: string | null;
      }>(`SELECT * FROM sigd_tra.disponibilidad_tramite WHERE expediente_id = $1::uuid`, [expediente])
    ).rows[0];

    if (disp) {
      if (disp.estado_disponibilidad === 'PENDIENTE') {
        await c.query('COMMIT');
        return {
          estado: 'PENDIENTE_VALIDACION',
          mensaje: `El trámite de ${disp.tipo_operacion === 'VENTA_BIEN' ? 'venta' : 'alquiler'} (${disp.recurso_solicitado}) requiere verificación previa de disponibilidad por el área responsable antes de habilitar el pago.`,
        };
      }
      if (disp.estado_disponibilidad === 'PARCIAL_PENDIENTE_ACEPTACION') {
        await c.query('COMMIT');
        return {
          estado: 'PENDIENTE_VALIDACION',
          mensaje:
            'Existe una oferta de disponibilidad parcial pendiente de respuesta ciudadana. Debe aceptar expresamente la oferta antes de generar la orden de pago.',
        };
      }
      if (disp.estado_disponibilidad === 'NO_DISPONIBLE' || disp.estado_disponibilidad === 'RECHAZADA_CIUDADANO') {
        await c.query('COMMIT');
        return {
          estado: 'ERROR',
          mensaje: `No es posible generar orden de pago (${disp.estado_disponibilidad}): ${disp.motivo_rechazo || 'sin disponibilidad o rechazada por el solicitante'}.`,
        };
      }
      if (disp.estado_disponibilidad === 'RESERVA_VENCIDA') {
        await c.query('COMMIT');
        return {
          estado: 'ERROR',
          mensaje: 'La reserva expiró por vencimiento de vigencia sin pago. El área responsable debe reconfirmar disponibilidad.',
        };
      }
    }

    // 2. Evitar duplicidad: si ya existe orden vinculada, devolverla idempotentemente
    const previa = (
      await c.query<{ id: string; codigo: string; importe: string; moneda: string; pago_verificado: boolean }>(
        `SELECT o.id, o.codigo, o.importe::text, o.moneda,
                EXISTS(SELECT 1 FROM sigd_tes.pago p WHERE p.orden_id = o.id AND p.estado = 'VERIFICADO') pago_verificado
           FROM sigd_tes.aplicacion_pago a
           JOIN sigd_tes.orden_pago o ON o.id = a.orden_id
          WHERE a.expediente_id = $1::uuid
          ORDER BY o.creado_en DESC, o.id DESC LIMIT 1`,
        [expediente],
      )
    ).rows[0];
    if (previa) {
      await c.query('COMMIT');
      return {
        estado: previa.pago_verificado ? 'PAGO_VERIFICADO' : 'PENDIENTE_PAGO',
        ordenId: previa.id,
        codigo: previa.codigo,
        importe: previa.importe,
        moneda: previa.moneda,
        mensaje: 'Orden vinculada al expediente.',
      };
    }

    // 3. Regla especial SUZ26-068 (Acceso a Información Pública):
    // Entrega digital gratuita; reproducción física no aplica automáticamente S/ 10.00 ni S/ 10.50 por contradicción normativa
    if (procCodigo === 'SUZ26-068') {
      const dp = (e.datos_declarados?.datosProcedimiento ?? {}) as Record<string, unknown>;
      const formaEntrega = String(dp.formaEntrega ?? '').toLowerCase();
      if (!formaEntrega || formaEntrega.includes('digital') || formaEntrega.includes('correo')) {
        await c.query('COMMIT');
        return {
          estado: 'GRATUITO',
          mensaje: 'Acceso a la información pública en modalidad digital: no genera cobro por reproducción.',
        };
      }
      await c.query('COMMIT');
      return {
        estado: 'PENDIENTE_VALIDACION',
        mensaje:
          'Solicitud de reproducción física registrada. El costo real de reproducción se valida conforme a la normativa vigente sin aplicar cobros automáticos no sustentados.',
      };
    }

    // 4. Resolver tarifa y variante autorizada (BD + catálogo estructurado)
    const tarifas = (
      await c.query<{ id: string; importe: string; concepto: string; fuente: string }>(
        `SELECT f.id, f.importe::text, f.concepto, f.fuente
           FROM sigd_tes.tarifa f
          WHERE f.tipo_tramite_id = $1::uuid AND f.estado = 'VALIDADA'
            AND f.vigente_desde <= (now() AT TIME ZONE 'America/Lima')::date
            AND (f.vigente_hasta IS NULL OR f.vigente_hasta >= (now() AT TIME ZONE 'America/Lima')::date)`,
        [e.tipo_tramite_id],
      )
    ).rows;

    const dp = (e.datos_declarados?.datosProcedimiento ?? {}) as Record<string, unknown>;
    const varianteSolicitada =
      varianteCodigo ??
      disp?.variante_tarifaria ??
      (typeof dp.varianteTarifa === 'string' ? dp.varianteTarifa : null) ??
      (typeof dp.modalidadCepretec === 'string' ? dp.modalidadCepretec : null) ??
      (typeof dp.tipoDocumentoBuscado === 'string' ? dp.tipoDocumentoBuscado : null);
    const varianteMatch = varianteSolicitada ? resolverVarianteTarifaria(procCodigo, varianteSolicitada) : undefined;

    // Caso de disponibilidad ya liquidada en backend (incluye ventas con variantes, peso real confirmado, parcial aceptada y alquileres)
    if (disp && disp.importe_liquidado && disp.precio_unitario_confirmado && disp.cantidad_confirmada) {
      const fRef = tarifas[0];
      if (!fRef) {
        await c.query('COMMIT');
        return {
          estado: 'PENDIENTE_VALIDACION',
          mensaje: `Liquidación confirmada (S/ ${disp.importe_liquidado}). Tesorería debe validar la tarifa base del procedimiento antes de emitir la orden.`,
        };
      }
      const id = randomUUID();
      const qtyConfirmada = Number(disp.cantidad_confirmada);
      const precioConfirmado = Number(disp.precio_unitario_confirmado);
      const importe = calcularImporteExacto(precioConfirmado, qtyConfirmada);
      const etiquetaVar = disp.variante_tarifaria ? ` [${disp.variante_tarifaria}]` : '';
      const concepto =
        disp.estado_disponibilidad === 'PARCIAL'
          ? `${fRef.concepto}${etiquetaVar} (Disponibilidad parcial aceptada: ${qtyConfirmada} ${disp.unidad_cobro ?? unidadStruct.tipo})`
          : `${fRef.concepto}${etiquetaVar} (${qtyConfirmada} ${disp.unidad_cobro ?? unidadStruct.tipo})`;
      const declarados = titular.sesionHash ? e.datos_declarados : null;

      await c.query(
        `INSERT INTO sigd_tes.orden_pago(id,codigo,ciudadano_id,persona_id,tarifa_id,tipo_tramite_id,importe,concepto,clave_solicitud,sesion_publica_hash,solicitante_declarado)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
        [
          id,
          'PAG-' + id.toUpperCase(),
          titular.usuario ?? null,
          e.solicitante_id,
          fRef.id,
          e.tipo_tramite_id,
          importe,
          concepto.slice(0, 300),
          expediente,
          titular.sesionHash ?? null,
          declarados ? JSON.stringify(declarados) : null,
        ],
      );
      await c.query('INSERT INTO sigd_tes.aplicacion_pago(orden_id,expediente_id) VALUES($1,$2)', [id, expediente]);
      await c.query('UPDATE sigd_tra.expediente_habilitacion SET orden_id = $1 WHERE expediente_id = $2 AND orden_id IS NULL', [
        id,
        expediente,
      ]);
      await registrarMutacion(c, {
        esquema: 'sigd_tes',
        tabla: 'orden_pago',
        operacion: 'INSERT',
        datos_despues: {
          id,
          accion: 'ORDEN_POSTERIOR_LIQUIDACION_DISPONIBILIDAD',
          expediente_id: expediente,
          cut: e.codigo_expediente,
          tarifa_id: fRef.id,
          importe_unitario: precioConfirmado.toFixed(2),
          cantidad: qtyConfirmada,
          variante: disp.variante_tarifaria,
          importe,
          fuente: fRef.fuente,
        },
      });
      await c.query('COMMIT');
      return {
        estado: 'PENDIENTE_PAGO',
        ordenId: id,
        codigo: 'PAG-' + id.toUpperCase(),
        importe,
        moneda: 'PEN',
        mensaje: 'Pague en Tesorería indicando el CUT. La orden no acredita pago.',
      };
    }

    if (tarifas.length !== 1) {
      await c.query('COMMIT');
      return {
        estado: 'PENDIENTE_VALIDACION',
        mensaje: varianteMatch
          ? `Modalidad seleccionada: ${varianteMatch.etiqueta}. Tesorería debe habilitar la tarifa validada correspondiente para emitir la orden.`
          : 'Expediente recibido. Tesorería debe confirmar la tarifa y su modalidad antes de emitir una orden.',
      };
    }

    const f = tarifas[0];
    const unitarioStr = varianteMatch ? varianteMatch.importeUnitario : f.importe;
    const unitario = centimos(unitarioStr);
    if (unitario === 0n) {
      await c.query('COMMIT');
      return { estado: 'GRATUITO', mensaje: 'Procedimiento gratuito; no genera orden de pago.' };
    }

    const admiteMulti = varianteMatch
      ? Boolean(varianteMatch.admiteCantidad)
      : unidadStruct.admiteCantidadMultiple;

    const cantidadEfectiva = cantidad ?? (disp?.cantidad_confirmada ? Number(disp.cantidad_confirmada) : undefined);

    if (admiteMulti && cantidadEfectiva === undefined) {
      await c.query('COMMIT');
      return {
        estado: 'REQUIERE_CANTIDAD',
        importe: unitarioStr,
        moneda: 'PEN',
        mensaje: `El expediente está recibido. Indique la cantidad (${unidadStruct.etiqueta}) para calcular el importe y generar la orden.`,
      };
    }

    const unidades = cantidadEfectiva ?? 1;
    if (!Number.isFinite(unidades) || unidades <= 0 || unidades > 10000 || (!admiteMulti && unidades !== 1)) {
      fallo('CANTIDAD_INVALIDA', 'La cantidad no corresponde a la unidad de cobro documentada.');
    }

    const importe = calcularImporteExacto(Number(unitarioStr), unidades);
    const id = randomUUID();
    const concepto = varianteMatch
      ? `${varianteMatch.etiqueta}${unidades > 1 ? ` x ${unidades}` : ''}`
      : unidades > 1
      ? `${f.concepto} (${unidades} ${unidadStruct.etiqueta})`
      : f.concepto;
    const declarados = titular.sesionHash ? e.datos_declarados : null;

    await c.query(
      `INSERT INTO sigd_tes.orden_pago(id,codigo,ciudadano_id,persona_id,tarifa_id,tipo_tramite_id,importe,concepto,clave_solicitud,sesion_publica_hash,solicitante_declarado)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      [
        id,
        'PAG-' + id.toUpperCase(),
        titular.usuario ?? null,
        e.solicitante_id,
        f.id,
        e.tipo_tramite_id,
        importe,
        concepto.slice(0, 300),
        expediente,
        titular.sesionHash ?? null,
        declarados ? JSON.stringify(declarados) : null,
      ],
    );
    await c.query('INSERT INTO sigd_tes.aplicacion_pago(orden_id,expediente_id) VALUES($1,$2)', [id, expediente]);
    await c.query('UPDATE sigd_tra.expediente_habilitacion SET orden_id = $1 WHERE expediente_id = $2 AND orden_id IS NULL', [
      id,
      expediente,
    ]);
    await registrarMutacion(c, {
      esquema: 'sigd_tes',
      tabla: 'orden_pago',
      operacion: 'INSERT',
      datos_despues: {
        id,
        accion: 'ORDEN_POSTERIOR_RADICACION',
        expediente_id: expediente,
        cut: e.codigo_expediente,
        tarifa_id: f.id,
        importe_unitario: unitarioStr,
        unidad_cobro: unidadStruct.tipo,
        variante: varianteMatch?.codigo ?? null,
        cantidad: unidades,
        importe,
        fuente: f.fuente,
      },
    });
    await c.query('COMMIT');
    return {
      estado: 'PENDIENTE_PAGO',
      ordenId: id,
      codigo: 'PAG-' + id.toUpperCase(),
      importe,
      moneda: 'PEN',
      mensaje: 'Pague en efectivo en Tesorería indicando el CUT. La orden no acredita pago.',
    };
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  } finally {
    c.release();
  }
}

export async function intentarOrdenPosterior(
  pool: Pool,
  expediente: string,
  titular: TitularOrdenPosterior,
): Promise<OrdenPosteriorResultado> {
  try {
    return await generarOrdenPosterior(pool, expediente, titular);
  } catch {
    return {
      estado: 'ERROR',
      mensaje: 'El expediente y CUT están registrados. Reintente la generación de la orden desde su constancia; no vuelva a radicar.',
    };
  }
}
