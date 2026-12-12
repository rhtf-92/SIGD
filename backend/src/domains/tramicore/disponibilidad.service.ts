import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { exigirNoAutoActuacionSobreExpedientePropio } from '../identicore/identidadInstitucional.service.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  obtenerClasificacionProcedimiento,
  obtenerUnidadCobroEstructurada,
  resolverVarianteTarifaria,
  type UnidadCobroTipoTupa,
} from './clasificacionCatalogoTupa.js';

export interface DatosParticularesDisponibilidad {
  productoNombre: string;
  varianteTarifaria: string | null;
  cantidadSolicitada: number;
  pesoEstimadoKg: number | null;
  recursoIndividualCodigo: string | null;
  fechaSolicitada: string | null;
  horaInicio: string | null;
  horaFin: string | null;
  duracionHoras: number | null;
  unidadCobro: UnidadCobroTipoTupa;
}

export interface ActorDisponibilidad {
  idUsuario: string;
  roles: readonly string[];
}

/**
 * Emite de manera idempotente la orden de pago en Tesorería tras confirmar disponibilidad o
 * aceptar una oferta parcial, vinculándola a la reserva activa cuando corresponda.
 */
async function habilitarOrdenPosteriorTrasDisponibilidad(
  pool: Pool,
  expedienteId: string,
): Promise<{ ordenId?: string; codigo?: string; importe?: string; estado?: string } | null> {
  try {
    const titRes = await pool.query<{ sesion_hash: string | null; id_usuario: string | null }>(
      `SELECT rp.sesion_hash,
              (SELECT cu.id_usuario::text
                 FROM sigd_auth.cuenta_usuario cu
                WHERE cu.id_persona = e.solicitante_id AND cu.activo = TRUE
                ORDER BY cu.creado_en ASC
                LIMIT 1) AS id_usuario
         FROM sigd_doc.expediente e
         LEFT JOIN sigd_tra.radicacion_publica rp
           ON rp.expediente_id = e.expediente_id AND rp.respuesta IS NOT NULL
        WHERE e.expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    );
    const tit = titRes.rows[0];
    if (!tit) return null;

    const { intentarOrdenPosterior } = await import('../tesoreria/ordenPosterior.service.js');
    const resultado = tit.sesion_hash
      ? await intentarOrdenPosterior(pool, expedienteId, { sesionHash: tit.sesion_hash })
      : tit.id_usuario
        ? await intentarOrdenPosterior(pool, expedienteId, { usuario: tit.id_usuario })
        : null;

    if (resultado?.ordenId) {
      await pool
        .query(
          `UPDATE sigd_tra.reserva_disponibilidad
              SET orden_pago_id = COALESCE(orden_pago_id, $2::uuid),
                  actualizado_en = now()
            WHERE expediente_id = $1::uuid AND estado = 'RESERVADA_PENDIENTE_PAGO'`,
          [expedienteId, resultado.ordenId],
        )
        .catch(() => undefined);
    }
    return resultado;
  } catch {
    return null;
  }
}

export interface TitularConsultaDisponibilidad {
  idUsuario?: string | null;
  roles?: readonly string[];
  sesionHash?: string | null;
  tokenSeguimientoValido?: boolean;
}

const ESTADOS_EXPEDIENTE_BLOQUEADOS_DISP = new Set([
  'ARCHIVADO',
  'CERRADO',
  'ANULADO',
  'RECHAZADO',
  'DENEGADO',
  'IMPROCEDENTE',
  'CANCELADO',
  'DESISTIDO',
  'ABANDONO',
]);

function obtenerTtlReservaHoras(): number {
  const raw = Number(process.env.SIGD_RESERVA_TTL_HORAS ?? 48);
  return Number.isFinite(raw) && raw >= 1 && raw <= 720 ? Math.floor(raw) : 48;
}

function parsearNumeroPositivo(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const texto = String(raw).trim().replace(',', '.');
  const m = texto.match(/^\d+(?:\.\d+)?/);
  if (!m) return null;
  const val = Number(m[0]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function parsearHora(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
}

function calcularDiferenciaHoras(horaInicio: string, horaFin: string): number {
  const [h1, m1] = horaInicio.split(':').map(Number);
  const [h2, m2] = horaFin.split(':').map(Number);
  const min1 = h1 * 60 + m1;
  const min2 = h2 * 60 + m2;
  return Number(((min2 - min1) / 60).toFixed(2));
}

function parsearRangoHorario(horario: unknown): { horaInicio: string | null; horaFin: string | null } {
  if (typeof horario !== 'string' || !horario.trim()) return { horaInicio: null, horaFin: null };
  const m = horario.match(/(\d{1,2}:\d{2})\s*(?:a|-|–|hasta)\s*(\d{1,2}:\d{2})/i);
  if (!m) return { horaInicio: null, horaFin: null };
  return { horaInicio: parsearHora(m[1]), horaFin: parsearHora(m[2]) };
}

/**
 * Extrae y valida en backend los datos particulares de ventas y alquileres al momento de radicar.
 */
export function extraerYValidarDatosParticularesDisponibilidad(params: {
  procCodigo: string;
  procDenom: string;
  recursoDefault: string;
  datosProcedimiento?: Record<string, string | number | boolean | null | undefined> | null;
}): DatosParticularesDisponibilidad {
  const dp = params.datosProcedimiento ?? {};
  const unidadStruct = obtenerUnidadCobroEstructurada(params.procCodigo);
  const clasif = obtenerClasificacionProcedimiento(params.procCodigo);

  // Cantidad / peso / campañas / equipos
  let cantidad =
    parsearNumeroPositivo(dp.cantidadSolicitada) ??
    parsearNumeroPositivo(dp.cantidadCampanas) ??
    parsearNumeroPositivo(dp.cantidadEquipos) ??
    parsearNumeroPositivo(dp.duracionUso) ??
    1;

  if (dp.cantidadSolicitada !== undefined && dp.cantidadSolicitada !== null && String(dp.cantidadSolicitada).trim() !== '') {
    const parsed = parsearNumeroPositivo(dp.cantidadSolicitada);
    if (!parsed || parsed > 10000) {
      throw new ValidationError({
        invalidParams: [{ name: 'datosProcedimiento.cantidadSolicitada', reason: 'La cantidad solicitada debe ser un número positivo válido (máximo 10,000).' }],
      });
    }
    cantidad = parsed;
  }

  let pesoEstimadoKg: number | null = null;
  if (dp.pesoEstimadoKg !== undefined && dp.pesoEstimadoKg !== null && String(dp.pesoEstimadoKg).trim() !== '') {
    const parsedPeso = parsearNumeroPositivo(dp.pesoEstimadoKg);
    if (!parsedPeso || parsedPeso > 50000) {
      throw new ValidationError({
        invalidParams: [{ name: 'datosProcedimiento.pesoEstimadoKg', reason: 'El peso estimado (kg) debe ser un valor numérico positivo.' }],
      });
    }
    pesoEstimadoKg = Number(parsedPeso.toFixed(3));
  } else if (unidadStruct.tipo === 'KILOGRAMO' && dp.cantidadSolicitada) {
    pesoEstimadoKg = Number(cantidad.toFixed(3));
  }

  // Fecha solicitada (recojo o alquiler)
  const rawFecha = dp.fechaSolicitada ?? dp.fechaEntregaEstimada ?? null;
  let fechaSolicitada: string | null = null;
  if (typeof rawFecha === 'string' && rawFecha.trim()) {
    const limpio = rawFecha.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(limpio)) {
      throw new ValidationError({
        invalidParams: [{ name: 'datosProcedimiento.fechaSolicitada', reason: 'La fecha debe tener formato válido YYYY-MM-DD.' }],
      });
    }
    fechaSolicitada = limpio;
  }

  // Horario y duración
  const rangoParsed = parsearRangoHorario(dp.horarioSolicitado);
  const horaInicio = parsearHora(dp.horaInicio) ?? rangoParsed.horaInicio;
  const horaFin = parsearHora(dp.horaFin) ?? rangoParsed.horaFin;
  let duracionHoras: number | null = null;
  if (horaInicio && horaFin) {
    const diff = calcularDiferenciaHoras(horaInicio, horaFin);
    if (diff <= 0) {
      throw new ValidationError({
        invalidParams: [{ name: 'datosProcedimiento.horarioSolicitado', reason: 'La hora de fin debe ser posterior a la hora de inicio.' }],
      });
    }
    duracionHoras = diff;
    if (unidadStruct.tipo === 'HORA' && !parsearNumeroPositivo(dp.duracionUso)) {
      const equiposLab = params.procCodigo === 'SUZ26-017'
        ? Math.max(1, Math.round(parsearNumeroPositivo(dp.cantidadEquipos) ?? 1))
        : 1;
      cantidad = Math.ceil(diff) * equiposLab;
    }
  } else if (unidadStruct.tipo === 'HORA') {
    const dUso = parsearNumeroPositivo(dp.duracionUso);
    if (dUso) {
      duracionHoras = dUso;
      const equiposLab = params.procCodigo === 'SUZ26-017'
        ? Math.max(1, Math.round(parsearNumeroPositivo(dp.cantidadEquipos) ?? 1))
        : 1;
      cantidad = dUso * equiposLab;
    }
  }

  // Variante tarifaria
  const varianteRaw = typeof dp.varianteTarifa === 'string' && dp.varianteTarifa.trim()
    ? dp.varianteTarifa.trim()
    : null;
  const varianteMatch = varianteRaw ? resolverVarianteTarifaria(params.procCodigo, varianteRaw) : undefined;
  const varianteTarifaria = varianteMatch ? varianteMatch.codigo : varianteRaw;

  const recursoIndividualCodigo =
    typeof dp.recursoIndividual === 'string' && dp.recursoIndividual.trim()
      ? dp.recursoIndividual.trim().toUpperCase().slice(0, 80)
      : null;

  const productoNombre = (params.recursoDefault || params.procDenom).slice(0, 180);
  if (clasif?.familiaFuncional === 'VENTA' && unidadStruct.tipo === 'KILOGRAMO' && pesoEstimadoKg) {
    cantidad = pesoEstimadoKg;
  }

  return {
    productoNombre,
    varianteTarifaria,
    cantidadSolicitada: Number(cantidad.toFixed(2)),
    pesoEstimadoKg,
    recursoIndividualCodigo,
    fechaSolicitada,
    horaInicio,
    horaFin,
    duracionHoras,
    unidadCobro: unidadStruct.tipo,
  };
}

/**
 * Calcula un importe exacto en soles con redondeo financiero a 2 decimales usando BigInt en céntimos.
 */
export function calcularImporteExacto(precioUnitario: number, cantidad: number): string {
  if (!Number.isFinite(precioUnitario) || precioUnitario < 0 || !Number.isFinite(cantidad) || cantidad <= 0) {
    throw new ValidationError({
      invalidParams: [{ name: 'cantidad', reason: 'Precio unitario y cantidad deben ser valores válidos positivos.' }],
    });
  }
  const precioCentimos = BigInt(Math.round(precioUnitario * 100));
  const cantidadMilesimas = BigInt(Math.round(cantidad * 1000));
  const totalCentimos = (precioCentimos * cantidadMilesimas + 500n) / 1000n;
  const soles = totalCentimos / 100n;
  const centimos = totalCentimos % 100n;
  return `${soles}.${String(centimos).padStart(2, '0')}`;
}

/**
 * Valida que el importe unitario elegido corresponda a una tarifa autorizada del procedimiento TUPA.
 */
export function resolverPrecioUnitarioAutorizadoTupa(params: {
  procCodigo: string;
  tarifaBaseBd?: number | null;
  varianteCodigo?: string | null;
  precioSolicitado?: number | null;
}): { precioUnitario: number; varianteCodigo: string | null; etiquetaTarifa: string } {
  const clasif = obtenerClasificacionProcedimiento(params.procCodigo);
  const variantes = clasif?.variantesTarifarias;

  if (variantes && variantes.length > 0) {
    if (params.varianteCodigo) {
      const match = resolverVarianteTarifaria(params.procCodigo, params.varianteCodigo);
      if (!match) {
        throw new ValidationError({
          invalidParams: [{
            name: 'varianteCodigo',
            reason: `La variante '${params.varianteCodigo}' no está autorizada para ${params.procCodigo}. Opciones válidas: ${variantes.map((v) => v.codigo).join(', ')}.`,
          }],
        });
      }
      const precioMatch = Number(match.importeUnitario);
      if (params.precioSolicitado !== undefined && params.precioSolicitado !== null && Math.abs(params.precioSolicitado - precioMatch) > 0.001) {
        throw new ValidationError({
          invalidParams: [{
            name: 'precioUnitario',
            reason: `No se permiten importes arbitrarios. La variante ${match.codigo} tiene tarifa autorizada S/ ${match.importeUnitario}.`,
          }],
        });
      }
      return { precioUnitario: precioMatch, varianteCodigo: match.codigo, etiquetaTarifa: match.etiqueta };
    }
    // Si tiene variantes y no especificó variante, intentar coincidencia exacta de importe con alguna variante autorizada
    if (params.precioSolicitado !== undefined && params.precioSolicitado !== null) {
      const matchPrecio = variantes.find((v) => Math.abs(Number(v.importeUnitario) - params.precioSolicitado!) < 0.001);
      if (!matchPrecio) {
        throw new ValidationError({
          invalidParams: [{
            name: 'precioUnitario',
            reason: `Importe no autorizado para ${params.procCodigo}. Tarifas TUPA permitidas: ${variantes.map((v) => `S/ ${v.importeUnitario} (${v.codigo})`).join(', ')}.`,
          }],
        });
      }
      return { precioUnitario: Number(matchPrecio.importeUnitario), varianteCodigo: matchPrecio.codigo, etiquetaTarifa: matchPrecio.etiqueta };
    }
    throw new ValidationError({
      invalidParams: [{
        name: 'varianteCodigo',
        reason: `Debe seleccionar una variante tarifaria autorizada para ${params.procCodigo}: ${variantes.map((v) => v.codigo).join(', ')}.`,
      }],
    });
  }

  const precioFijo = params.tarifaBaseBd ?? (clasif?.tarifaFija ? Number(clasif.tarifaFija) : null);
  if (precioFijo === null || !Number.isFinite(precioFijo)) {
    throw new ConflictError({
      code: 'TARIFA_SIN_DEFINIR',
      detail: `El procedimiento ${params.procCodigo} no cuenta con tarifa fija autorizada para liquidación automática.`,
    });
  }
  if (params.precioSolicitado !== undefined && params.precioSolicitado !== null && Math.abs(params.precioSolicitado - precioFijo) > 0.001) {
    throw new ValidationError({
      invalidParams: [{
        name: 'precioUnitario',
        reason: `No se permiten importes arbitrarios fuera de la tarifa TUPA autorizada (S/ ${precioFijo.toFixed(2)}).`,
      }],
    });
  }
  return { precioUnitario: precioFijo, varianteCodigo: null, etiquetaTarifa: `Tarifa TUPA S/ ${precioFijo.toFixed(2)}` };
}

async function exigirOperadorCompetenteArea(
  client: PoolClient,
  usuarioId: string,
  roles: readonly string[],
  areaResponsableId: string,
  areaResponsableCodigo: string,
): Promise<void> {
  if (!usuarioId) {
    throw new UnauthorizedError({ detail: 'Debe iniciar sesión con una cuenta institucional autorizada.' });
  }
  if (roles.includes('CIUDADANO')) {
    throw new ForbiddenError({ detail: 'Las cuentas ciudadanas no pueden confirmar disponibilidad ni operar inventario.' });
  }
  const res = await client.query<{ autorizado: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id AND rs.vigente = TRUE
         JOIN sigd_org.rol_permiso rp ON rp.rol_id = rs.rol_id
         JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
        WHERE ur.id_usuario = $1::uuid
          AND ur.area_id = $2::uuid
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND rs.codigo <> 'CIUDADANO'
          AND ps.codigo IN ('EXPEDIENTE_EVALUAR', 'EXPEDIENTE_RESOLVER', 'EXPEDIENTE_GESTIONAR', 'RESOLUCION_EMITIR')
     ) AS autorizado`,
    [usuarioId, areaResponsableId],
  );

  if (!res.rows[0]?.autorizado) {
    throw new ForbiddenError({
      detail: `No cuenta con asignación vigente y permisos operativos sobre el área responsable (${areaResponsableCodigo}) para esta actuación.`,
    });
  }
}

/**
 * Libera reservas vencidas NO PAGADAS, restaurando stock reservado de forma transaccional.
 * JAMÁS libera reservas pagadas (pago_verificado = TRUE o estado PAGADA_CONFIRMADA/ENTREGADA).
 */
export async function liberarReservasVencidas(client: PoolClient, actorIdFallback?: string | null): Promise<number> {
  const vencidas = await client.query<{
    reserva_id: string;
    expediente_id: string;
    disponibilidad_id: string;
    tipo_reserva: string;
    producto_id: string | null;
    cantidad_reservada: string;
    creado_por: string | null;
  }>(
    `SELECT r.reserva_id::text, r.expediente_id::text, r.disponibilidad_id::text,
            r.tipo_reserva, r.producto_id::text, r.cantidad_reservada::text, r.creado_por::text
       FROM sigd_tra.reserva_disponibilidad r
      WHERE r.estado = 'RESERVADA_PENDIENTE_PAGO'
        AND r.pago_verificado = FALSE
        AND r.expira_en IS NOT NULL
        AND r.expira_en < now()
        AND NOT EXISTS (
          SELECT 1
            FROM sigd_tes.aplicacion_pago ap
            JOIN sigd_tes.pago p ON p.orden_id = ap.orden_id
           WHERE ap.expediente_id = r.expediente_id
             AND p.estado = 'VERIFICADO'
        )
        FOR UPDATE SKIP LOCKED`,
  );

  let liberadas = 0;
  for (const r of vencidas.rows) {
    const qty = Number(r.cantidad_reservada);
    if (r.tipo_reserva === 'PRODUCTO' && r.producto_id && qty > 0) {
      const prodRes = await client.query<{ cantidad_existente: string; cantidad_reservada: string }>(
        `SELECT cantidad_existente::text, cantidad_reservada::text
           FROM sigd_tra.inventario_producto
          WHERE producto_id = $1::uuid
            FOR UPDATE`,
        [r.producto_id],
      );
      if (prodRes.rows[0]) {
        const ex = Number(prodRes.rows[0].cantidad_existente);
        const resAntes = Number(prodRes.rows[0].cantidad_reservada);
        const resDespues = Math.max(0, Number((resAntes - qty).toFixed(3)));
        await client.query(
          `UPDATE sigd_tra.inventario_producto
              SET cantidad_reservada = $2, actualizado_en = now()
            WHERE producto_id = $1::uuid`,
          [r.producto_id, resDespues],
        );
        const regPor = r.creado_por ?? actorIdFallback;
        if (regPor) {
          await client.query(
            `INSERT INTO sigd_tra.inventario_movimiento (
               producto_id, expediente_id, tipo_movimiento, cantidad,
               saldo_existente_antes, saldo_existente_despues,
               saldo_reservado_antes, saldo_reservado_despues,
               justificacion, registrado_por
             ) VALUES ($1::uuid, $2::uuid, 'LIBERACION_RESERVA', $3, $4, $4, $5, $6, $7, $8::uuid)`,
            [
              r.producto_id,
              r.expediente_id,
              qty,
              ex,
              resAntes,
              resDespues,
              'Liberación automática por vencimiento de vigencia de reserva pendiente de pago.',
              regPor,
            ],
          );
        }
      }
    }

    await client.query(
      `UPDATE sigd_tra.reserva_disponibilidad
          SET estado = 'LIBERADA_VENCIMIENTO', actualizado_en = now()
        WHERE reserva_id = $1::uuid`,
      [r.reserva_id],
    );
    await client.query(
      `UPDATE sigd_tra.disponibilidad_tramite
          SET estado_disponibilidad = 'RESERVA_VENCIDA', actualizado_en = now()
        WHERE id = $1::uuid AND estado_disponibilidad IN ('DISPONIBLE', 'PARCIAL')`,
      [r.disponibilidad_id],
    );
    liberadas += 1;
  }
  return liberadas;
}

/**
 * Consulta autorizada de disponibilidad, reservas, oferta parcial, contrato y entregas del expediente.
 * Exige autenticación institucional, titularidad ciudadana o token/sesión pública válida.
 */
export async function obtenerDisponibilidadAutorizada(
  pool: Pool,
  expedienteId: string,
  titular: TitularConsultaDisponibilidad,
) {
  if (!titular.idUsuario && !titular.sesionHash && !titular.tokenSeguimientoValido) {
    throw new UnauthorizedError({
      detail: 'Debe autenticarse o presentar el token de seguimiento del expediente para consultar su disponibilidad.',
    });
  }

  const expRes = await pool.query<{
    expediente_id: string;
    solicitante_id: string;
    codigo_expediente: string;
    tipo_tramite_codigo: string;
    sesion_hash: string | null;
  }>(
    `SELECT e.expediente_id::text, e.solicitante_id::text, e.codigo_expediente,
            t.codigo AS tipo_tramite_codigo, r.sesion_hash
       FROM sigd_doc.expediente e
       JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
       LEFT JOIN sigd_tra.radicacion_publica r ON r.expediente_id = e.expediente_id
      WHERE e.expediente_id = $1::uuid
      LIMIT 1`,
    [expedienteId],
  );
  const exp = expRes.rows[0];
  if (!exp) {
    throw new NotFoundError({ detail: 'Expediente no encontrado.' });
  }

  // Determinar titularidad (aplica tanto a ciudadanos externos como a usuarios internos en contexto personal)
  let esTitularSolicitud = Boolean(!titular.idUsuario && (titular.tokenSeguimientoValido || (titular.sesionHash && exp.sesion_hash === titular.sesionHash)));
  if (titular.idUsuario) {
    const dueno = await pool.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM sigd_auth.cuenta_usuario
          WHERE id_usuario = $1::uuid AND id_persona = $2::uuid AND activo = TRUE
       ) AS ok`,
      [titular.idUsuario, exp.solicitante_id],
    );
    esTitularSolicitud = Boolean(dueno.rows[0]?.ok);
    if (titular.roles?.includes('CIUDADANO') && !esTitularSolicitud) {
      throw new ForbiddenError({ detail: 'No cuenta con autorización para consultar la disponibilidad de este expediente.' });
    }
  } else if (!titular.tokenSeguimientoValido) {
    if (!titular.sesionHash || exp.sesion_hash !== titular.sesionHash) {
      throw new ForbiddenError({ detail: 'La sesión pública no corresponde al titular de este expediente.' });
    }
  }

  const dispRes = await pool.query(
    `SELECT d.*, a.codigo AS area_codigo, a.nombre AS area_nombre
       FROM sigd_tra.disponibilidad_tramite d
       JOIN sigd_org.area a ON a.area_id = d.area_responsable_id
      WHERE d.expediente_id = $1::uuid`,
    [expedienteId],
  );
  if (dispRes.rows.length === 0) {
    return { aplicaDisponibilidad: false };
  }

  const [reservasRes, ofertasRes, contratoRes, entregasRes, pagoRes] = await Promise.all([
    pool.query(
      `SELECT r.*, ra.codigo AS recurso_codigo, ra.nombre AS recurso_nombre,
              ip.nombre AS producto_inventario_nombre, ip.variante_etiqueta
         FROM sigd_tra.reserva_disponibilidad r
         LEFT JOIN sigd_tra.recurso_alquilable ra ON ra.recurso_id = r.recurso_id
         LEFT JOIN sigd_tra.inventario_producto ip ON ip.producto_id = r.producto_id
        WHERE r.expediente_id = $1::uuid
        ORDER BY r.creado_en DESC`,
      [expedienteId],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT * FROM sigd_tra.oferta_disponibilidad_parcial
        WHERE expediente_id = $1::uuid
        ORDER BY emitida_en DESC`,
      [expedienteId],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT * FROM sigd_tra.contrato_alquiler
        WHERE expediente_id = $1::uuid
        LIMIT 1`,
      [expedienteId],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT * FROM sigd_tra.registro_entrega_devolucion
        WHERE expediente_id = $1::uuid
        ORDER BY creado_en DESC`,
      [expedienteId],
    ).catch(() => ({ rows: [] })),
    pool.query<{ estado: string | null; orden_id: string; orden_codigo: string | null }>(
      `SELECT COALESCE(p.estado, CASE WHEN ap.orden_id IS NOT NULL THEN 'PENDIENTE_PAGO' END) AS estado,
              ap.orden_id::text,
              op.codigo AS orden_codigo
         FROM sigd_tes.aplicacion_pago ap
         JOIN sigd_tes.orden_pago op ON op.id = ap.orden_id
         LEFT JOIN sigd_tes.pago p ON p.orden_id = ap.orden_id
        WHERE ap.expediente_id = $1::uuid
        ORDER BY ap.creado_en DESC LIMIT 1`,
      [expedienteId],
    ).catch(() => ({ rows: [] as Array<{ estado: string | null; orden_id: string; orden_codigo: string | null }> })),
  ]);

  const clasif = obtenerClasificacionProcedimiento(exp.tipo_tramite_codigo);
  const requiereVerificacionHorariosSec = ['SUZ26-013', 'SUZ26-016', 'SUZ26-017'].includes(exp.tipo_tramite_codigo);

  return {
    aplicaDisponibilidad: true,
    ...dispRes.rows[0],
    codigoExpediente: exp.codigo_expediente,
    tipoTramiteCodigo: exp.tipo_tramite_codigo,
    esTitularSolicitud,
    requiereContrato: Boolean(clasif?.requiereContrato),
    requiereVerificacionHorariosSec,
    variantesTarifarias: clasif?.variantesTarifarias ?? [],
    unidadCobroEstructurada: obtenerUnidadCobroEstructurada(exp.tipo_tramite_codigo),
    pagoEstado: pagoRes.rows[0]?.estado ?? null,
    ordenPagoCodigo: pagoRes.rows[0]?.orden_codigo ?? null,
    reservaActiva: reservasRes.rows[0] ?? null,
    reservas: reservasRes.rows,
    ofertaParcialActual: ofertasRes.rows[0] ?? null,
    ofertasParciales: ofertasRes.rows,
    contratoAlquiler: contratoRes.rows[0] ?? null,
    entregasYDevoluciones: entregasRes.rows,
  };
}

export interface DecisionDisponibilidadInput {
  estado: 'DISPONIBLE' | 'NO_DISPONIBLE' | 'PARCIAL';
  cantidadConfirmada?: number;
  pesoConfirmadoKg?: number;
  varianteCodigo?: string;
  precioUnitario?: number;
  stockActual?: number;
  motivoRechazo?: string;
  condicionesOferta?: string;
  recursoId?: string;
  recursoCodigo?: string;
  fechaReservada?: string;
  horaInicio?: string;
  horaFin?: string;
  duracionCantidad?: number;
  cantidadEquipos?: number;
  usarInventario?: boolean;
}

/**
 * Decisión institucional de disponibilidad con seguridad RBAC por área, anti-autoactuación,
 * reservas transaccionales, detección de conflictos por recurso individual y auditoría.
 */
export async function registrarDecisionDisponibilidad(
  pool: Pool,
  expedienteId: string,
  actor: ActorDisponibilidad,
  input: DecisionDisponibilidadInput,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await liberarReservasVencidas(client, actor.idUsuario);

    const dispRes = await client.query<{
      id: string;
      expediente_id: string;
      tipo_tramite_id: string;
      area_responsable_id: string;
      area_codigo: string;
      tipo_operacion: 'VENTA_BIEN' | 'ALQUILER_ESPACIO';
      recurso_solicitado: string;
      fecha_solicitada: string | null;
      hora_inicio: string | null;
      hora_fin: string | null;
      cantidad_solicitada: string | null;
      variante_tarifaria: string | null;
      peso_estimado_kg: string | null;
      recurso_individual_codigo: string | null;
      codigo_expediente: string;
      proc_codigo: string;
      estado_expediente: string;
    }>(
      `SELECT d.id::text, d.expediente_id::text, d.tipo_tramite_id::text,
              d.area_responsable_id::text, a.codigo AS area_codigo,
              d.tipo_operacion, d.recurso_solicitado,
              to_char(d.fecha_solicitada, 'YYYY-MM-DD') AS fecha_solicitada,
              d.hora_inicio::text, d.hora_fin::text,
              d.cantidad_solicitada::text, d.variante_tarifaria, d.peso_estimado_kg::text,
              d.recurso_individual_codigo,
              e.codigo_expediente, t.codigo AS proc_codigo,
              COALESCE(ultimo.estado_nuevo, te.estado, 'REGISTRADO') AS estado_expediente
         FROM sigd_tra.disponibilidad_tramite d
         JOIN sigd_org.area a ON a.area_id = d.area_responsable_id
         JOIN sigd_doc.expediente e ON e.expediente_id = d.expediente_id
         JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = d.tipo_tramite_id
         LEFT JOIN sigd_tra.expediente te ON te.expediente_id = d.expediente_id
         LEFT JOIN sigd_rut.estado_actual_expediente ultimo ON ultimo.expediente_id = d.expediente_id
        WHERE d.expediente_id = $1::uuid
          FOR UPDATE OF d`,
      [expedienteId],
    );

    const disp = dispRes.rows[0];
    if (!disp) {
      throw new NotFoundError({ detail: 'No se encontró registro de disponibilidad para este expediente.' });
    }

    // 1. Seguridad estricta: área competente + permisos RBAC + anti-autoactuación + estado compatible
    await exigirOperadorCompetenteArea(client, actor.idUsuario, actor.roles, disp.area_responsable_id, disp.area_codigo);
    await exigirNoAutoActuacionSobreExpedientePropio(client, actor.idUsuario, expedienteId, 'confirmar disponibilidad de');

    if (ESTADOS_EXPEDIENTE_BLOQUEADOS_DISP.has(disp.estado_expediente)) {
      throw new ConflictError({
        code: 'ESTADO_EXPEDIENTE_INCOMPATIBLE',
        detail: `No se puede registrar disponibilidad sobre un expediente en estado ${disp.estado_expediente}.`,
      });
    }

    // Verificar que no exista un pago ya verificado que impida reescribir condiciones
    const pagoVerif = await client.query<{ id: string }>(
      `SELECT p.id::text
         FROM sigd_tes.aplicacion_pago ap
         JOIN sigd_tes.pago p ON p.orden_id = ap.orden_id
        WHERE ap.expediente_id = $1::uuid AND p.estado = 'VERIFICADO'
        LIMIT 1`,
      [expedienteId],
    );
    if (pagoVerif.rows.length > 0) {
      throw new ConflictError({
        code: 'PAGO_YA_VERIFICADO',
        detail: 'El expediente ya cuenta con pago verificado en Tesorería; no se pueden alterar las condiciones de disponibilidad ni liberar la reserva pagada.',
      });
    }

    const tarifaBdRes = await client.query<{ importe: string }>(
      `SELECT importe::text FROM sigd_tes.tarifa
        WHERE tipo_tramite_id = $1::uuid AND estado = 'VALIDADA'
        ORDER BY validada_en DESC NULLS LAST LIMIT 1`,
      [disp.tipo_tramite_id],
    );
    const tarifaBaseBd = tarifaBdRes.rows[0] ? Number(tarifaBdRes.rows[0].importe) : null;
    const unidadStruct = obtenerUnidadCobroEstructurada(disp.proc_codigo);

    // 2. Caso NO_DISPONIBLE
    if (input.estado === 'NO_DISPONIBLE') {
      const motivo = (input.motivoRechazo ?? '').trim() || 'Sin disponibilidad o stock en el área responsable.';
      const upd = await client.query(
        `UPDATE sigd_tra.disponibilidad_tramite
            SET estado_disponibilidad = 'NO_DISPONIBLE',
                motivo_rechazo = $1,
                motivo_decision = $1,
                stock_actual = COALESCE($2, stock_actual),
                confirmado_por = $3::uuid,
                confirmado_en = now(),
                actualizado_en = now()
          WHERE id = $4::uuid
          RETURNING *`,
        [motivo, input.stockActual ?? null, actor.idUsuario, disp.id],
      );

      await registrarMutacion(client, {
        esquema: 'sigd_tra',
        tabla: 'disponibilidad_tramite',
        operacion: 'UPDATE',
        usuario_id: actor.idUsuario,
        datos_despues: {
          accion: 'DISPONIBILIDAD_RECHAZADA',
          expediente_id: expedienteId,
          cut: disp.codigo_expediente,
          area: disp.area_codigo,
          motivo,
        },
      });

      await client.query('COMMIT');
      return {
        ok: true,
        disponibilidad: upd.rows[0],
        mensaje: 'Disponibilidad rechazada. El trámite no queda habilitado para pago.',
      };
    }

    // 3. Determinar tarifa autorizada (sin importes arbitrarios) y cantidad efectiva a cobrar
    const varianteEfectiva = input.varianteCodigo ?? disp.variante_tarifaria ?? null;
    const precioInfo = resolverPrecioUnitarioAutorizadoTupa({
      procCodigo: disp.proc_codigo,
      tarifaBaseBd,
      varianteCodigo: varianteEfectiva,
      precioSolicitado: input.precioUnitario ?? null,
    });

    const cantidadSolicitadaOrig = Number(disp.cantidad_solicitada ?? 1) || 1;
    let cantidadEfectiva = input.cantidadConfirmada ?? cantidadSolicitadaOrig;

    if (unidadStruct.tipo === 'KILOGRAMO') {
      const pesoReal = input.pesoConfirmadoKg ?? input.cantidadConfirmada;
      if (!pesoReal || pesoReal <= 0) {
        throw new ValidationError({
          invalidParams: [{
            name: 'pesoConfirmadoKg',
            reason: 'Para ventas por kilogramo debe registrar el peso real confirmado (kg) antes de habilitar el pago.',
          }],
        });
      }
      cantidadEfectiva = Number(pesoReal.toFixed(3));
    }

    // 4. Caso VENTA_BIEN
    if (disp.tipo_operacion === 'VENTA_BIEN') {
      const varianteInv = precioInfo.varianteCodigo ?? 'UNICA';
      const prodRes = await client.query<{
        producto_id: string;
        cantidad_existente: string;
        cantidad_reservada: string;
        unidad_medida: string;
      }>(
        `SELECT producto_id::text, cantidad_existente::text, cantidad_reservada::text, unidad_medida
           FROM sigd_tra.inventario_producto
          WHERE tipo_tramite_codigo = $1 AND variante_codigo = $2 AND activo = TRUE
            FOR UPDATE`,
        [disp.proc_codigo, varianteInv],
      );
      const prod = prodRes.rows[0] ?? null;
      const disponibleReal = prod
        ? Number((Number(prod.cantidad_existente) - Number(prod.cantidad_reservada)).toFixed(3))
        : null;

      // 4a. Propuesta de disponibilidad PARCIAL -> NO habilita pago hasta aceptación ciudadana
      if (input.estado === 'PARCIAL') {
        const cantidadOfrecida = input.cantidadConfirmada ?? input.pesoConfirmadoKg ?? 0;
        if (!cantidadOfrecida || cantidadOfrecida <= 0) {
          throw new ValidationError({
            invalidParams: [{
              name: 'cantidadConfirmada',
              reason: 'Debe indicar la cantidad exacta ofrecida en la propuesta de disponibilidad parcial.',
            }],
          });
        }
        if (disponibleReal !== null && input.usarInventario !== false && disponibleReal < cantidadOfrecida) {
          throw new ConflictError({
            code: 'STOCK_INSUFICIENTE',
            detail: `Stock disponible insuficiente en inventario (${disponibleReal}) para ofrecer ${cantidadOfrecida}.`,
          });
        }

        const importeOfrecido = calcularImporteExacto(precioInfo.precioUnitario, cantidadOfrecida);
        const condiciones =
          (input.condicionesOferta ?? input.motivoRechazo ?? '').trim() ||
          `Disponibilidad parcial confirmada por ${disp.area_codigo}: ${cantidadOfrecida} (${unidadStruct.etiqueta}) a S/ ${precioInfo.precioUnitario.toFixed(2)}. Sujeto a aceptación expresa del solicitante.`;

        const ofertaRes = await client.query(
          `INSERT INTO sigd_tra.oferta_disponibilidad_parcial (
             expediente_id, disponibilidad_id, cantidad_solicitada, cantidad_ofrecida,
             variante_ofrecida, precio_unitario_ofrecido, importe_total_ofrecido,
             unidad_cobro, condiciones, estado, emitida_por
           ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, 'PENDIENTE_RESPUESTA', $10::uuid)
           RETURNING *`,
          [
            expedienteId,
            disp.id,
            cantidadSolicitadaOrig,
            cantidadOfrecida,
            precioInfo.varianteCodigo,
            precioInfo.precioUnitario,
            importeOfrecido,
            unidadStruct.tipo,
            condiciones,
            actor.idUsuario,
          ],
        );

        const upd = await client.query(
          `UPDATE sigd_tra.disponibilidad_tramite
              SET estado_disponibilidad = 'PARCIAL_PENDIENTE_ACEPTACION',
                  stock_actual = COALESCE($1, stock_actual),
                  variante_tarifaria = COALESCE($2, variante_tarifaria),
                  cantidad_confirmada = $3,
                  precio_unitario_confirmado = $4,
                  importe_liquidado = $5,
                  motivo_decision = $6,
                  confirmado_por = $7::uuid,
                  confirmado_en = now(),
                  actualizado_en = now()
            WHERE id = $8::uuid
            RETURNING *`,
          [
            disponibleReal ?? input.stockActual ?? null,
            precioInfo.varianteCodigo,
            cantidadOfrecida,
            precioInfo.precioUnitario,
            importeOfrecido,
            condiciones,
            actor.idUsuario,
            disp.id,
          ],
        );

        await registrarMutacion(client, {
          esquema: 'sigd_tra',
          tabla: 'oferta_disponibilidad_parcial',
          operacion: 'INSERT',
          usuario_id: actor.idUsuario,
          datos_despues: {
            oferta_id: ofertaRes.rows[0].oferta_id,
            expediente_id: expedienteId,
            cut: disp.codigo_expediente,
            cantidad_solicitada: cantidadSolicitadaOrig,
            cantidad_ofrecida: cantidadOfrecida,
            importe_total_ofrecido: importeOfrecido,
          },
        });

        await client.query('COMMIT');
        return {
          ok: true,
          disponibilidad: upd.rows[0],
          ofertaParcial: ofertaRes.rows[0],
          mensaje:
            'Propuesta de disponibilidad parcial registrada. La orden de pago permanecerá bloqueada hasta que el ciudadano acepte expresamente la oferta.',
        };
      }

      // 4b. Confirmación TOTAL -> Reserva transaccional sobre inventario
      if (prod && input.usarInventario !== false) {
        if (disponibleReal !== null && disponibleReal < cantidadEfectiva) {
          throw new ConflictError({
            code: 'STOCK_INSUFICIENTE',
            detail: `Stock disponible insuficiente en inventario (${disponibleReal} ${prod.unidad_medida}) para reservar ${cantidadEfectiva}. Registre un ingreso real o emita una oferta PARCIAL.`,
          });
        }
        const ex = Number(prod.cantidad_existente);
        const resAntes = Number(prod.cantidad_reservada);
        const resDespues = Number((resAntes + cantidadEfectiva).toFixed(3));
        await client.query(
          `UPDATE sigd_tra.inventario_producto
              SET cantidad_reservada = $2, actualizado_en = now()
            WHERE producto_id = $1::uuid`,
          [prod.producto_id, resDespues],
        );
        await client.query(
          `INSERT INTO sigd_tra.inventario_movimiento (
             producto_id, expediente_id, tipo_movimiento, cantidad,
             saldo_existente_antes, saldo_existente_despues,
             saldo_reservado_antes, saldo_reservado_despues,
             justificacion, registrado_por
           ) VALUES ($1::uuid, $2::uuid, 'RESERVA', $3, $4, $4, $5, $6, $7, $8::uuid)`,
          [
            prod.producto_id,
            expedienteId,
            cantidadEfectiva,
            ex,
            resAntes,
            resDespues,
            `Reserva transaccional confirmada para expediente ${disp.codigo_expediente}.`,
            actor.idUsuario,
          ],
        );
      }

      const importeLiquidado = calcularImporteExacto(precioInfo.precioUnitario, cantidadEfectiva);
      const ttlHoras = obtenerTtlReservaHoras();

      const reservaRes = await client.query(
        `INSERT INTO sigd_tra.reserva_disponibilidad (
           expediente_id, disponibilidad_id, tipo_reserva, producto_id,
           cantidad_reservada, estado, expira_en, creado_por
         ) VALUES (
           $1::uuid, $2::uuid, 'PRODUCTO', $3::uuid,
           $4, 'RESERVADA_PENDIENTE_PAGO', now() + ($5 || ' hours')::interval, $6::uuid
         ) RETURNING *`,
        [expedienteId, disp.id, prod?.producto_id ?? null, cantidadEfectiva, String(ttlHoras), actor.idUsuario],
      );

      const upd = await client.query(
        `UPDATE sigd_tra.disponibilidad_tramite
            SET estado_disponibilidad = 'DISPONIBLE',
                stock_actual = COALESCE($1, stock_actual),
                variante_tarifaria = COALESCE($2, variante_tarifaria),
                peso_confirmado_kg = COALESCE($3, peso_confirmado_kg),
                cantidad_confirmada = $4,
                precio_unitario_confirmado = $5,
                importe_liquidado = $6,
                unidad_cobro = $7,
                motivo_rechazo = NULL,
                motivo_decision = $8,
                confirmado_por = $9::uuid,
                confirmado_en = now(),
                actualizado_en = now()
          WHERE id = $10::uuid
          RETURNING *`,
        [
          prod ? Number((Number(prod.cantidad_existente) - Number(prod.cantidad_reservada) - cantidadEfectiva).toFixed(3)) : (input.stockActual ?? null),
          precioInfo.varianteCodigo,
          unidadStruct.tipo === 'KILOGRAMO' ? cantidadEfectiva : null,
          cantidadEfectiva,
          precioInfo.precioUnitario,
          importeLiquidado,
          unidadStruct.tipo,
          input.condicionesOferta ?? `Disponibilidad confirmada y reservada por ${ttlHoras} h.`,
          actor.idUsuario,
          disp.id,
        ],
      );

      await registrarMutacion(client, {
        esquema: 'sigd_tra',
        tabla: 'disponibilidad_tramite',
        operacion: 'UPDATE',
        usuario_id: actor.idUsuario,
        datos_despues: {
          accion: 'DISPONIBILIDAD_VENTA_CONFIRMADA_Y_RESERVADA',
          expediente_id: expedienteId,
          cut: disp.codigo_expediente,
          reserva_id: reservaRes.rows[0].reserva_id,
          cantidad_confirmada: cantidadEfectiva,
          precio_unitario: precioInfo.precioUnitario,
          importe_liquidado: importeLiquidado,
        },
      });

      await client.query('COMMIT');
      const ordenPago = await habilitarOrdenPosteriorTrasDisponibilidad(pool, expedienteId);
      return {
        ok: true,
        disponibilidad: upd.rows[0],
        reserva: reservaRes.rows[0],
        ordenPago,
        liquidacion: {
          cantidad: cantidadEfectiva,
          unidadCobro: unidadStruct.tipo,
          precioUnitario: precioInfo.precioUnitario.toFixed(2),
          importeTotal: importeLiquidado,
        },
        mensaje: `Disponibilidad confirmada y reserva transaccional creada (vigencia ${ttlHoras} h). Importe liquidado: S/ ${importeLiquidado}. Orden de pago habilitada.`,
      };
    }

    // 5. Caso ALQUILER_ESPACIO — verificación por recurso individual real (sin falsos cruces entre recursos distintos)
    const fechaRes = input.fechaReservada ?? disp.fecha_solicitada;
    const hIni = parsearHora(input.horaInicio) ?? disp.hora_inicio;
    const hFin = parsearHora(input.horaFin) ?? disp.hora_fin;
    if (hIni && hFin && calcularDiferenciaHoras(hIni, hFin) <= 0) {
      throw new ValidationError({
        invalidParams: [{ name: 'horaFin', reason: 'La hora de fin debe ser posterior a la hora de inicio.' }],
      });
    }

    // Seleccionar y bloquear el recurso alquilable individual
    let recursoRow: {
      recurso_id: string;
      codigo: string;
      nombre: string;
      capacidad_concurrente: number;
      requiere_contrato: boolean;
      unidad_cobro_tipo: string;
      tarifa_unitaria: string;
    } | null = null;

    if (input.recursoId) {
      const r = await client.query(
        `SELECT recurso_id::text, codigo, nombre, capacidad_concurrente, requiere_contrato, unidad_cobro_tipo, tarifa_unitaria::text
           FROM sigd_tra.recurso_alquilable
          WHERE recurso_id = $1::uuid AND tipo_tramite_codigo = $2 AND activo = TRUE
            FOR UPDATE`,
        [input.recursoId, disp.proc_codigo],
      );
      recursoRow = r.rows[0] ?? null;
    } else if (input.recursoCodigo || disp.recurso_individual_codigo) {
      const cod = (input.recursoCodigo ?? disp.recurso_individual_codigo)!.trim().toUpperCase();
      const r = await client.query(
        `SELECT recurso_id::text, codigo, nombre, capacidad_concurrente, requiere_contrato, unidad_cobro_tipo, tarifa_unitaria::text
           FROM sigd_tra.recurso_alquilable
          WHERE codigo = $1 AND tipo_tramite_codigo = $2 AND activo = TRUE
            FOR UPDATE`,
        [cod, disp.proc_codigo],
      );
      recursoRow = r.rows[0] ?? null;
    } else {
      const r = await client.query(
        `SELECT recurso_id::text, codigo, nombre, capacidad_concurrente, requiere_contrato, unidad_cobro_tipo, tarifa_unitaria::text
           FROM sigd_tra.recurso_alquilable
          WHERE tipo_tramite_codigo = $1 AND activo = TRUE
          ORDER BY codigo ASC
          LIMIT 1
            FOR UPDATE`,
        [disp.proc_codigo],
      );
      recursoRow = r.rows[0] ?? null;
    }

    if (!recursoRow) {
      throw new NotFoundError({
        detail: `No se encontró un recurso alquilable activo para el procedimiento ${disp.proc_codigo}.`,
      });
    }

    // Verificar conflictos EXCLUSIVAMENTE sobre ese mismo recurso_id (auditorio NO bloquea cancha; Aula 101 NO bloquea Aula 102)
    if (fechaRes) {
      const conflicto = await client.query<{
        expediente_id: string;
        codigo_expediente: string;
        hora_inicio: string | null;
        hora_fin: string | null;
      }>(
        `SELECT r.expediente_id::text, e.codigo_expediente, r.hora_inicio::text, r.hora_fin::text
           FROM sigd_tra.reserva_disponibilidad r
           JOIN sigd_doc.expediente e ON e.expediente_id = r.expediente_id
          WHERE r.tipo_reserva = 'RECURSO_ALQUILER'
            AND r.recurso_id = $1::uuid
            AND r.expediente_id <> $2::uuid
            AND r.estado IN ('RESERVADA_PENDIENTE_PAGO', 'PAGADA_CONFIRMADA', 'ENTREGADA')
            AND r.fecha_inicio = $3::date
            AND (
              $4::time IS NULL OR $5::time IS NULL OR r.hora_inicio IS NULL OR r.hora_fin IS NULL
              OR ($4::time < r.hora_fin AND $5::time > r.hora_inicio)
            )`,
        [recursoRow.recurso_id, expedienteId, fechaRes, hIni ?? null, hFin ?? null],
      );
      if (conflicto.rows.length >= recursoRow.capacidad_concurrente) {
        throw new ConflictError({
          code: 'CONFLICTO_RESERVA',
          detail: `Conflicto de horario en ${recursoRow.nombre} (${recursoRow.codigo}): ya existe una reserva activa el ${fechaRes} para el expediente ${conflicto.rows[0].codigo_expediente}.`,
        });
      }
    }

    // Duración y cálculo estructurado coherente con unidad de cobro
    let duracionHorasCalc: number | null = null;
    let cantidadCobro = input.duracionCantidad ?? input.cantidadConfirmada ?? cantidadSolicitadaOrig;
    if (hIni && hFin) {
      duracionHorasCalc = calcularDiferenciaHoras(hIni, hFin);
      if (unidadStruct.tipo === 'HORA' && !input.duracionCantidad && !input.cantidadConfirmada) {
        cantidadCobro = Math.ceil(duracionHorasCalc);
      }
    }
    // Literal TUPA 2026 para SUZ26-017 (Laboratorio de Cómputo): S/ 20.00 por hora y por cada equipo
    if (disp.proc_codigo === 'SUZ26-017' && input.cantidadEquipos && input.cantidadEquipos > 0) {
      const horasBase = input.duracionCantidad ?? (duracionHorasCalc ? Math.ceil(duracionHorasCalc) : cantidadCobro);
      cantidadCobro = Number((horasBase * Math.round(input.cantidadEquipos)).toFixed(2));
    }
    const importeAlquiler = calcularImporteExacto(precioInfo.precioUnitario, cantidadCobro);
    const ttlHoras = obtenerTtlReservaHoras();

    const reservaRes = await client.query(
      `INSERT INTO sigd_tra.reserva_disponibilidad (
         expediente_id, disponibilidad_id, tipo_reserva, recurso_id,
         cantidad_reservada, fecha_inicio, fecha_fin, hora_inicio, hora_fin,
         estado, expira_en, creado_por
       ) VALUES (
         $1::uuid, $2::uuid, 'RECURSO_ALQUILER', $3::uuid,
         $4, $5::date, $5::date, $6::time, $7::time,
         'RESERVADA_PENDIENTE_PAGO', now() + ($8 || ' hours')::interval, $9::uuid
       ) RETURNING *`,
      [
        expedienteId,
        disp.id,
        recursoRow.recurso_id,
        cantidadCobro,
        fechaRes ?? null,
        hIni ?? null,
        hFin ?? null,
        String(ttlHoras),
        actor.idUsuario,
      ],
    );

    const upd = await client.query(
      `UPDATE sigd_tra.disponibilidad_tramite
          SET estado_disponibilidad = 'DISPONIBLE',
              recurso_individual_codigo = $1,
              fecha_solicitada = COALESCE($2::date, fecha_solicitada),
              hora_inicio = COALESCE($3::time, hora_inicio),
              hora_fin = COALESCE($4::time, hora_fin),
              duracion_horas = COALESCE($5, duracion_horas),
              cantidad_confirmada = $6,
              precio_unitario_confirmado = $7,
              importe_liquidado = $8,
              unidad_cobro = $9,
              motivo_rechazo = NULL,
              motivo_decision = $10,
              confirmado_por = $11::uuid,
              confirmado_en = now(),
              actualizado_en = now()
        WHERE id = $12::uuid
        RETURNING *`,
      [
        recursoRow.codigo,
        fechaRes ?? null,
        hIni ?? null,
        hFin ?? null,
        duracionHorasCalc,
        cantidadCobro,
        precioInfo.precioUnitario,
        importeAlquiler,
        unidadStruct.tipo,
        input.condicionesOferta ?? `Recurso ${recursoRow.nombre} reservado por ${ttlHoras} h.`,
        actor.idUsuario,
        disp.id,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'disponibilidad_tramite',
      operacion: 'UPDATE',
      usuario_id: actor.idUsuario,
      datos_despues: {
        accion: 'DISPONIBILIDAD_ALQUILER_CONFIRMADA_Y_RESERVADA',
        expediente_id: expedienteId,
        cut: disp.codigo_expediente,
        recurso_codigo: recursoRow.codigo,
        reserva_id: reservaRes.rows[0].reserva_id,
        fecha: fechaRes,
        hora_inicio: hIni,
        hora_fin: hFin,
        cantidad_cobro: cantidadCobro,
        importe_liquidado: importeAlquiler,
      },
    });

    await client.query('COMMIT');
    const ordenPago = await habilitarOrdenPosteriorTrasDisponibilidad(pool, expedienteId);
    return {
      ok: true,
      disponibilidad: upd.rows[0],
      recurso: recursoRow,
      reserva: reservaRes.rows[0],
      ordenPago,
      liquidacion: {
        cantidad: cantidadCobro,
        unidadCobro: unidadStruct.tipo,
        precioUnitario: precioInfo.precioUnitario.toFixed(2),
        importeTotal: importeAlquiler,
      },
      mensaje: `Disponibilidad confirmada para ${recursoRow.nombre} (${recursoRow.codigo}). Reserva vigente por ${ttlHoras} h. Importe liquidado: S/ ${importeAlquiler}.`,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Aceptación o rechazo ciudadano de una oferta de disponibilidad parcial (vía Consulta Pública o Mis Expedientes).
 * Nunca modifica el FUT original; registra actuación posterior trazable y solo habilita pago si se ACEPTA.
 */
export async function responderOfertaParcialCiudadano(
  pool: Pool,
  expedienteId: string,
  titular: { idUsuario?: string | null; sesionHash?: string | null; tokenSeguimientoValido?: boolean; canal: 'CONSULTA_PUBLICA_TOKEN' | 'MIS_EXPEDIENTES' },
  input: { decision: 'ACEPTAR' | 'RECHAZAR'; observacion?: string },
) {
  if (!titular.idUsuario && !titular.sesionHash && !titular.tokenSeguimientoValido) {
    throw new UnauthorizedError({ detail: 'Se requiere sesión autenticada del titular o token seguro del expediente.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await liberarReservasVencidas(client, titular.idUsuario ?? null);

    // Verificar titularidad estricta
    const expRes = await client.query<{
      expediente_id: string;
      solicitante_id: string;
      codigo_expediente: string;
      proc_codigo: string;
      sesion_hash: string | null;
    }>(
      `SELECT e.expediente_id::text, e.solicitante_id::text, e.codigo_expediente,
              t.codigo AS proc_codigo, r.sesion_hash
         FROM sigd_doc.expediente e
         JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
         LEFT JOIN sigd_tra.radicacion_publica r ON r.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1::uuid
          FOR UPDATE OF e`,
      [expedienteId],
    );
    const exp = expRes.rows[0];
    if (!exp) throw new NotFoundError({ detail: 'Expediente no encontrado.' });

    if (titular.idUsuario) {
      const dueno = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM sigd_auth.cuenta_usuario
            WHERE id_usuario = $1::uuid AND id_persona = $2::uuid AND activo = TRUE
         ) AS ok`,
        [titular.idUsuario, exp.solicitante_id],
      );
      if (!dueno.rows[0]?.ok) {
        throw new ForbiddenError({ detail: 'Solo el titular de la solicitud puede aceptar o rechazar la oferta parcial.' });
      }
    } else if (!titular.tokenSeguimientoValido) {
      if (!titular.sesionHash || exp.sesion_hash !== titular.sesionHash) {
        throw new ForbiddenError({ detail: 'El token de sesión no corresponde al titular de este expediente.' });
      }
    }

    const ofertaRes = await client.query<{
      oferta_id: string;
      disponibilidad_id: string;
      cantidad_ofrecida: string;
      variante_ofrecida: string | null;
      precio_unitario_ofrecido: string;
      importe_total_ofrecido: string;
      unidad_cobro: string;
      emitida_por: string;
    }>(
      `SELECT oferta_id::text, disponibilidad_id::text, cantidad_ofrecida::text,
              variante_ofrecida, precio_unitario_ofrecido::text, importe_total_ofrecido::text,
              unidad_cobro, emitida_por::text
         FROM sigd_tra.oferta_disponibilidad_parcial
        WHERE expediente_id = $1::uuid AND estado = 'PENDIENTE_RESPUESTA'
        ORDER BY emitida_en DESC
        LIMIT 1
          FOR UPDATE`,
      [expedienteId],
    );
    const oferta = ofertaRes.rows[0];
    if (!oferta) {
      throw new ConflictError({
        code: 'SIN_OFERTA_PARCIAL_PENDIENTE',
        detail: 'No existe una oferta de disponibilidad parcial pendiente de respuesta para este expediente.',
      });
    }

    if (input.decision === 'RECHAZAR') {
      await client.query(
        `UPDATE sigd_tra.oferta_disponibilidad_parcial
            SET estado = 'RECHAZADA',
                respondida_en = now(),
                respondida_por_usuario = $2::uuid,
                canal_respuesta = $3,
                observacion_ciudadano = $4
          WHERE oferta_id = $1::uuid`,
        [oferta.oferta_id, titular.idUsuario ?? null, titular.canal, input.observacion?.trim() ?? null],
      );
      await client.query(
        `UPDATE sigd_tra.disponibilidad_tramite
            SET estado_disponibilidad = 'RECHAZADA_CIUDADANO',
                motivo_decision = $2,
                actualizado_en = now()
          WHERE id = $1::uuid`,
        [oferta.disponibilidad_id, input.observacion?.trim() || 'Oferta de disponibilidad parcial rechazada por el ciudadano.'],
      );
      await registrarMutacion(client, {
        esquema: 'sigd_tra',
        tabla: 'oferta_disponibilidad_parcial',
        operacion: 'UPDATE',
        usuario_id: titular.idUsuario ?? null,
        datos_despues: {
          oferta_id: oferta.oferta_id,
          expediente_id: expedienteId,
          decision: 'RECHAZADA',
          canal: titular.canal,
        },
      });
      await client.query('COMMIT');
      return {
        ok: true,
        estado: 'RECHAZADA',
        mensaje: 'Ha rechazado la oferta parcial. No se emitirá ninguna orden de pago.',
      };
    }

    // ACEPTAR -> Reserva transaccional real sobre el inventario antes de habilitar pago
    const qty = Number(oferta.cantidad_ofrecida);
    const varianteInv = oferta.variante_ofrecida ?? 'UNICA';
    const prodRes = await client.query<{
      producto_id: string;
      cantidad_existente: string;
      cantidad_reservada: string;
    }>(
      `SELECT producto_id::text, cantidad_existente::text, cantidad_reservada::text
         FROM sigd_tra.inventario_producto
        WHERE tipo_tramite_codigo = $1 AND variante_codigo = $2 AND activo = TRUE
          FOR UPDATE`,
      [exp.proc_codigo, varianteInv],
    );
    const prod = prodRes.rows[0] ?? null;
    if (prod) {
      const ex = Number(prod.cantidad_existente);
      const resAntes = Number(prod.cantidad_reservada);
      const dispActual = Number((ex - resAntes).toFixed(3));
      if (dispActual < qty) {
        throw new ConflictError({
          code: 'STOCK_NO_DISPONIBLE_AL_ACEPTAR',
          detail: `Al momento de aceptar la oferta ya no hay stock suficiente disponible (${dispActual} disponibles vs ${qty} ofrecidos).`,
        });
      }
      const resDespues = Number((resAntes + qty).toFixed(3));
      await client.query(
        `UPDATE sigd_tra.inventario_producto
            SET cantidad_reservada = $2, actualizado_en = now()
          WHERE producto_id = $1::uuid`,
        [prod.producto_id, resDespues],
      );
      await client.query(
        `INSERT INTO sigd_tra.inventario_movimiento (
           producto_id, expediente_id, tipo_movimiento, cantidad,
           saldo_existente_antes, saldo_existente_despues,
           saldo_reservado_antes, saldo_reservado_despues,
           justificacion, registrado_por
         ) VALUES ($1::uuid, $2::uuid, 'RESERVA', $3, $4, $4, $5, $6, $7, $8::uuid)`,
        [
          prod.producto_id,
          expedienteId,
          qty,
          ex,
          resAntes,
          resDespues,
          `Reserva por aceptación ciudadana de oferta parcial (${exp.codigo_expediente}).`,
          titular.idUsuario ?? oferta.emitida_por,
        ],
      );
    }

    const ttlHoras = obtenerTtlReservaHoras();
    const reservaRes = await client.query(
      `INSERT INTO sigd_tra.reserva_disponibilidad (
         expediente_id, disponibilidad_id, tipo_reserva, producto_id,
         cantidad_reservada, estado, expira_en, creado_por
       ) VALUES (
         $1::uuid, $2::uuid, 'PRODUCTO', $3::uuid,
         $4, 'RESERVADA_PENDIENTE_PAGO', now() + ($5 || ' hours')::interval, $6::uuid
       ) RETURNING *`,
      [expedienteId, oferta.disponibilidad_id, prod?.producto_id ?? null, qty, String(ttlHoras), titular.idUsuario ?? oferta.emitida_por],
    );

    await client.query(
      `UPDATE sigd_tra.oferta_disponibilidad_parcial
          SET estado = 'ACEPTADA',
              respondida_en = now(),
              respondida_por_usuario = $2::uuid,
              canal_respuesta = $3,
              observacion_ciudadano = $4
        WHERE oferta_id = $1::uuid`,
      [oferta.oferta_id, titular.idUsuario ?? null, titular.canal, input.observacion?.trim() ?? null],
    );

    await client.query(
      `UPDATE sigd_tra.disponibilidad_tramite
          SET estado_disponibilidad = 'PARCIAL',
              cantidad_confirmada = $2,
              precio_unitario_confirmado = $3,
              importe_liquidado = $4,
              actualizado_en = now()
        WHERE id = $1::uuid`,
      [oferta.disponibilidad_id, qty, Number(oferta.precio_unitario_ofrecido), oferta.importe_total_ofrecido],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'oferta_disponibilidad_parcial',
      operacion: 'UPDATE',
      usuario_id: titular.idUsuario ?? null,
      datos_despues: {
        oferta_id: oferta.oferta_id,
        expediente_id: expedienteId,
        decision: 'ACEPTADA',
        reserva_id: reservaRes.rows[0].reserva_id,
        cantidad_reservada: qty,
        importe_total: oferta.importe_total_ofrecido,
        canal: titular.canal,
      },
    });

    await client.query('COMMIT');
    const ordenPago = await habilitarOrdenPosteriorTrasDisponibilidad(pool, expedienteId);
    return {
      ok: true,
      estado: 'ACEPTADA',
      reserva: reservaRes.rows[0],
      ordenPago,
      importeLiquidado: oferta.importe_total_ofrecido,
      mensaje: `Oferta parcial aceptada. Se reservó ${qty} (${oferta.unidad_cobro}) por ${ttlHoras} h. Importe habilitado para pago: S/ ${oferta.importe_total_ofrecido}.`,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Lista el inventario por área competente (Forestal, Agropecuaria, etc.) con saldo disponible real.
 */
export async function listarInventarioOperativo(
  pool: Pool,
  actor: ActorDisponibilidad,
  areaCodigoFiltro?: string,
) {
  if (actor.roles.includes('CIUDADANO')) {
    throw new ForbiddenError({ detail: 'Las cuentas ciudadanas no tienen acceso a la gestión de inventario interno.' });
  }
  const areasUsuarioRes = await pool.query<{ codigo: string }>(
    `SELECT DISTINCT a.codigo
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.area a ON a.area_id = ur.area_id
      WHERE ur.id_usuario = $1::uuid
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
    [actor.idUsuario],
  );
  const esGlobal = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR', 'TESORERO'].includes(r));
  const areasPermitidas = areasUsuarioRes.rows.map((r) => r.codigo);

  const productosRes = await pool.query(
    `SELECT producto_id::text, tipo_tramite_codigo, area_codigo, nombre,
            variante_codigo, variante_etiqueta, unidad_medida,
            cantidad_existente::float8 AS cantidad_existente,
            cantidad_reservada::float8 AS cantidad_reservada,
            (cantidad_existente - cantidad_reservada)::float8 AS cantidad_disponible,
            precio_unitario_tupa::text, activo, actualizado_en
       FROM sigd_tra.inventario_producto
      WHERE activo = TRUE
        AND ($1::text IS NULL OR area_codigo = $1)
        AND ($2::boolean = TRUE OR area_codigo = ANY($3::text[]))
      ORDER BY area_codigo, tipo_tramite_codigo, variante_codigo`,
    [areaCodigoFiltro ?? null, esGlobal, areasPermitidas],
  );

  return {
    productos: productosRes.rows,
    areasPermitidas,
  };
}

/**
 * Registra un ingreso, salida o ajuste justificado en el inventario con bloqueo transaccional y kardex.
 */
export async function registrarMovimientoInventario(
  pool: Pool,
  actor: ActorDisponibilidad,
  input: {
    productoId: string;
    tipoMovimiento: 'INGRESO' | 'SALIDA' | 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO';
    cantidad: number;
    justificacion: string;
  },
) {
  if (!Number.isFinite(input.cantidad) || input.cantidad <= 0) {
    throw new ValidationError({
      invalidParams: [{ name: 'cantidad', reason: 'La cantidad del movimiento debe ser mayor que cero.' }],
    });
  }
  if (!input.justificacion || input.justificacion.trim().length < 5) {
    throw new ValidationError({
      invalidParams: [{ name: 'justificacion', reason: 'Debe registrar una justificación de al menos 5 caracteres.' }],
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prodRes = await client.query<{
      producto_id: string;
      area_codigo: string;
      nombre: string;
      cantidad_existente: string;
      cantidad_reservada: string;
    }>(
      `SELECT producto_id::text, area_codigo, nombre, cantidad_existente::text, cantidad_reservada::text
         FROM sigd_tra.inventario_producto
        WHERE producto_id = $1::uuid AND activo = TRUE
          FOR UPDATE`,
      [input.productoId],
    );
    const prod = prodRes.rows[0];
    if (!prod) {
      throw new NotFoundError({ detail: 'Producto de inventario no encontrado.' });
    }

    const areaRes = await client.query<{ area_id: string }>(
      `SELECT area_id::text FROM sigd_org.area WHERE codigo = $1 AND vigente = TRUE LIMIT 1`,
      [prod.area_codigo],
    );
    if (!areaRes.rows[0]) {
      throw new NotFoundError({ detail: `Área responsable ${prod.area_codigo} no configurada.` });
    }
    await exigirOperadorCompetenteArea(client, actor.idUsuario, actor.roles, areaRes.rows[0].area_id, prod.area_codigo);

    const exAntes = Number(prod.cantidad_existente);
    const resAntes = Number(prod.cantidad_reservada);
    const esIncremento = input.tipoMovimiento === 'INGRESO' || input.tipoMovimiento === 'AJUSTE_POSITIVO';
    const exDespues = esIncremento
      ? Number((exAntes + input.cantidad).toFixed(3))
      : Number((exAntes - input.cantidad).toFixed(3));

    if (exDespues < resAntes) {
      throw new ConflictError({
        code: 'STOCK_COMPROMETIDO_EN_RESERVA',
        detail: `No se puede reducir la existencia a ${exDespues} porque existen ${resAntes} unidades reservadas vigentes.`,
      });
    }

    await client.query(
      `UPDATE sigd_tra.inventario_producto
          SET cantidad_existente = $2, actualizado_en = now()
        WHERE producto_id = $1::uuid`,
      [prod.producto_id, exDespues],
    );

    const movRes = await client.query(
      `INSERT INTO sigd_tra.inventario_movimiento (
         producto_id, tipo_movimiento, cantidad,
         saldo_existente_antes, saldo_existente_despues,
         saldo_reservado_antes, saldo_reservado_despues,
         justificacion, registrado_por
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $6, $7, $8::uuid)
       RETURNING *`,
      [
        prod.producto_id,
        input.tipoMovimiento,
        input.cantidad,
        exAntes,
        exDespues,
        resAntes,
        input.justificacion.trim(),
        actor.idUsuario,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'inventario_movimiento',
      operacion: 'INSERT',
      usuario_id: actor.idUsuario,
      datos_despues: {
        movimiento_id: movRes.rows[0].movimiento_id,
        producto_id: prod.producto_id,
        area_codigo: prod.area_codigo,
        tipo_movimiento: input.tipoMovimiento,
        cantidad: input.cantidad,
        saldo_existente_despues: exDespues,
        saldo_disponible_despues: Number((exDespues - resAntes).toFixed(3)),
      },
    });

    await client.query('COMMIT');
    return {
      ok: true,
      movimiento: movRes.rows[0],
      saldoActual: {
        cantidadExistente: exDespues,
        cantidadReservada: resAntes,
        cantidadDisponible: Number((exDespues - resAntes).toFixed(3)),
      },
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Lista recursos alquilables y calendario de reservas activas por tipo o fecha.
 */
export async function listarRecursosAlquilablesYCalendario(
  pool: Pool,
  filtros?: { tipoTramiteCodigo?: string; fechaDesde?: string; fechaHasta?: string },
) {
  const recursosRes = await pool.query(
    `SELECT recurso_id::text, codigo, nombre, tipo_tramite_codigo, area_codigo,
            capacidad_concurrente, requiere_contrato, requiere_verificacion_horarios_sec,
            unidad_cobro_tipo, tarifa_unitaria::text, activo,
            COALESCE(origen_registro, 'CATALOGO_BASE_PRUEBA') AS origen_registro,
            observaciones
       FROM sigd_tra.recurso_alquilable
      WHERE activo = TRUE
        AND ($1::text IS NULL OR tipo_tramite_codigo = $1)
      ORDER BY tipo_tramite_codigo, codigo`,
    [filtros?.tipoTramiteCodigo ?? null],
  );

  const reservasRes = await pool.query(
    `SELECT r.reserva_id::text, r.recurso_id::text, ra.codigo AS recurso_codigo, ra.nombre AS recurso_nombre,
            r.expediente_id::text, e.codigo_expediente,
            to_char(r.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
            r.hora_inicio::text, r.hora_fin::text, r.estado, r.expira_en
       FROM sigd_tra.reserva_disponibilidad r
       JOIN sigd_tra.recurso_alquilable ra ON ra.recurso_id = r.recurso_id
       JOIN sigd_doc.expediente e ON e.expediente_id = r.expediente_id
      WHERE r.tipo_reserva = 'RECURSO_ALQUILER'
        AND r.estado IN ('RESERVADA_PENDIENTE_PAGO', 'PAGADA_CONFIRMADA', 'ENTREGADA')
        AND ($1::text IS NULL OR ra.tipo_tramite_codigo = $1)
        AND ($2::date IS NULL OR r.fecha_inicio >= $2::date)
        AND ($3::date IS NULL OR r.fecha_inicio <= $3::date)
      ORDER BY r.fecha_inicio ASC, r.hora_inicio ASC NULLS LAST`,
    [filtros?.tipoTramiteCodigo ?? null, filtros?.fechaDesde ?? null, filtros?.fechaHasta ?? null],
  );

  return {
    recursos: recursosRes.rows,
    reservasActivas: reservasRes.rows,
  };
}

/**
 * Registra un contrato de alquiler formal (BORRADOR / PENDIENTE_FIRMA — jamás firmado ficticiamente)
 * prioritariamente para SUZ26-011 (Galpón agrícola) y SUZ26-015 (Ambientes de alimentación).
 */
export async function registrarContratoAlquiler(
  pool: Pool,
  expedienteId: string,
  actor: ActorDisponibilidad,
  input: {
    fechaInicio: string;
    fechaFin?: string | null;
    condicionesEspeciales?: string;
    autorizacionHorariosSecVerificada?: boolean;
    autorizacionDgEmitida?: boolean;
  },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const expRes = await client.query<{
      codigo_expediente: string;
      proc_codigo: string;
      area_responsable_id: string;
      area_codigo: string;
      importe_liquidado: string | null;
      recurso_id: string | null;
      arrendatario_nombre: string;
      arrendatario_documento: string;
    }>(
      `SELECT e.codigo_expediente, t.codigo AS proc_codigo,
              d.area_responsable_id::text, a.codigo AS area_codigo,
              d.importe_liquidado::text,
              (SELECT r.recurso_id::text FROM sigd_tra.reserva_disponibilidad r
                WHERE r.expediente_id = e.expediente_id ORDER BY r.creado_en DESC LIMIT 1) AS recurso_id,
              COALESCE(pn.nombre_completo, pj.razon_social, 'Titular') AS arrendatario_nombre,
              COALESCE(p.id_documento, 'SIN_DOC') AS arrendatario_documento
         FROM sigd_doc.expediente e
         JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = e.tipo_tramite_id
         JOIN sigd_tra.disponibilidad_tramite d ON d.expediente_id = e.expediente_id
         JOIN sigd_org.area a ON a.area_id = d.area_responsable_id
         LEFT JOIN sigd_auth.persona p ON p.id_persona = e.solicitante_id
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = p.id_persona
        WHERE e.expediente_id = $1::uuid
          FOR UPDATE OF d`,
      [expedienteId],
    );
    const exp = expRes.rows[0];
    if (!exp) throw new NotFoundError({ detail: 'Expediente o disponibilidad de alquiler no encontrados.' });

    const clasif = obtenerClasificacionProcedimiento(exp.proc_codigo);
    if (!clasif?.requiereContrato) {
      throw new ConflictError({
        code: 'CONTRATO_NO_APLICA',
        detail: `El procedimiento ${exp.proc_codigo} no exige contrato de alquiler formal (solo aplica a procedimientos contractuales como SUZ26-011 y SUZ26-015).`,
      });
    }

    await exigirOperadorCompetenteArea(client, actor.idUsuario, actor.roles, exp.area_responsable_id, exp.area_codigo);

    const numeroContrato = `CTR-ALQ-${new Date().getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const montoPactado = Number(exp.importe_liquidado ?? clasif.tarifaFija ?? 0);

    const res = await client.query(
      `INSERT INTO sigd_tra.contrato_alquiler (
         expediente_id, numero_contrato, tipo_tramite_codigo, recurso_id,
         arrendatario_nombre, arrendatario_documento, fecha_inicio, fecha_fin,
         monto_pactado, condiciones_especiales, estado,
         autorizacion_horarios_sec_verificada, autorizacion_dg_emitida, creado_por
       ) VALUES (
         $1::uuid, $2, $3, $4::uuid,
         $5, $6, $7::date, $8::date,
         $9, $10, 'BORRADOR',
         $11, $12, $13::uuid
       )
       ON CONFLICT (expediente_id) DO UPDATE SET
         fecha_inicio = EXCLUDED.fecha_inicio,
         fecha_fin = EXCLUDED.fecha_fin,
         condiciones_especiales = COALESCE(EXCLUDED.condiciones_especiales, sigd_tra.contrato_alquiler.condiciones_especiales),
         autorizacion_horarios_sec_verificada = sigd_tra.contrato_alquiler.autorizacion_horarios_sec_verificada OR EXCLUDED.autorizacion_horarios_sec_verificada,
         autorizacion_dg_emitida = sigd_tra.contrato_alquiler.autorizacion_dg_emitida OR EXCLUDED.autorizacion_dg_emitida,
         actualizado_en = now()
       RETURNING *`,
      [
        expedienteId,
        numeroContrato,
        exp.proc_codigo,
        exp.recurso_id,
        exp.arrendatario_nombre,
        exp.arrendatario_documento,
        input.fechaInicio,
        input.fechaFin ?? null,
        montoPactado,
        input.condicionesEspeciales?.trim() ?? null,
        Boolean(input.autorizacionHorariosSecVerificada),
        Boolean(input.autorizacionDgEmitida),
        actor.idUsuario,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'contrato_alquiler',
      operacion: 'INSERT',
      usuario_id: actor.idUsuario,
      datos_despues: {
        contrato_id: res.rows[0].contrato_id,
        numero_contrato: res.rows[0].numero_contrato,
        expediente_id: expedienteId,
        estado: res.rows[0].estado,
      },
    });

    await client.query('COMMIT');
    return { ok: true, contrato: res.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Registra autorización de entrega, entrega efectiva, devolución de recurso o conformidad de cierre.
 * Bloquea cualquier entrega/uso sin pago verificado en Tesorería o sin contrato/autorización cuando aplica.
 */
export async function registrarEventoEntregaODevolucion(
  pool: Pool,
  expedienteId: string,
  actor: ActorDisponibilidad,
  input: {
    tipoEvento: 'AUTORIZACION_ENTREGA' | 'ENTREGA_REALIZADA' | 'DEVOLUCION_RECURSO' | 'CONFORMIDAD_CIERRE';
    cantidadEntregada?: number;
    estadoRecursoDevolucion?: string;
    observaciones?: string;
  },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const dispRes = await client.query<{
      id: string;
      area_responsable_id: string;
      area_codigo: string;
      tipo_operacion: 'VENTA_BIEN' | 'ALQUILER_ESPACIO';
      proc_codigo: string;
      codigo_expediente: string;
    }>(
      `SELECT d.id::text, d.area_responsable_id::text, a.codigo AS area_codigo,
              d.tipo_operacion, t.codigo AS proc_codigo, e.codigo_expediente
         FROM sigd_tra.disponibilidad_tramite d
         JOIN sigd_org.area a ON a.area_id = d.area_responsable_id
         JOIN sigd_doc.expediente e ON e.expediente_id = d.expediente_id
         JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = d.tipo_tramite_id
        WHERE d.expediente_id = $1::uuid
          FOR UPDATE OF d`,
      [expedienteId],
    );
    const disp = dispRes.rows[0];
    if (!disp) throw new NotFoundError({ detail: 'No existe registro de disponibilidad para este expediente.' });

    await exigirOperadorCompetenteArea(client, actor.idUsuario, actor.roles, disp.area_responsable_id, disp.area_codigo);

    // Exigir pago verificado en Tesorería antes de autorizar entrega o entregar/usar recurso
    const pagoRes = await client.query<{ id: string }>(
      `SELECT p.id::text
         FROM sigd_tes.aplicacion_pago ap
         JOIN sigd_tes.pago p ON p.orden_id = ap.orden_id
        WHERE ap.expediente_id = $1::uuid AND p.estado = 'VERIFICADO'
        LIMIT 1`,
      [expedienteId],
    );
    if (pagoRes.rows.length === 0) {
      throw new ConflictError({
        code: 'PAGO_VERIFICADO_REQUERIDO',
        detail: 'No se puede autorizar entrega ni uso del recurso mientras el pago no esté VERIFICADO en Tesorería.',
      });
    }

    // Si es alquiler contractual (SUZ26-011 / SUZ26-015), no permitir uso sin contrato registrado
    const clasif = obtenerClasificacionProcedimiento(disp.proc_codigo);
    if (clasif?.requiereContrato && input.tipoEvento === 'ENTREGA_REALIZADA') {
      const ctrRes = await client.query<{ estado: string }>(
        `SELECT estado FROM sigd_tra.contrato_alquiler WHERE expediente_id = $1::uuid LIMIT 1`,
        [expedienteId],
      );
      if (!ctrRes.rows[0]) {
        throw new ConflictError({
          code: 'CONTRATO_AUTORIZACION_REQUERIDA',
          detail: `El procedimiento ${disp.proc_codigo} requiere contrato de alquiler registrado antes de habilitar la utilización del recurso.`,
        });
      }
    }

    // Actualizar reserva y descontar stock definitivo en ENTREGA_REALIZADA de ventas
    const resActiva = await client.query<{
      reserva_id: string;
      tipo_reserva: string;
      producto_id: string | null;
      cantidad_reservada: string;
      estado: string;
    }>(
      `SELECT reserva_id::text, tipo_reserva, producto_id::text, cantidad_reservada::text, estado
         FROM sigd_tra.reserva_disponibilidad
        WHERE expediente_id = $1::uuid
          AND estado IN ('RESERVADA_PENDIENTE_PAGO', 'PAGADA_CONFIRMADA', 'ENTREGADA')
        ORDER BY creado_en DESC LIMIT 1
          FOR UPDATE`,
      [expedienteId],
    );
    const reserva = resActiva.rows[0] ?? null;

    if (reserva && input.tipoEvento === 'ENTREGA_REALIZADA') {
      if (reserva.tipo_reserva === 'PRODUCTO' && reserva.producto_id && reserva.estado !== 'ENTREGADA') {
        const qty = Number(reserva.cantidad_reservada);
        const prodRes = await client.query<{ cantidad_existente: string; cantidad_reservada: string }>(
          `SELECT cantidad_existente::text, cantidad_reservada::text
             FROM sigd_tra.inventario_producto WHERE producto_id = $1::uuid FOR UPDATE`,
          [reserva.producto_id],
        );
        if (prodRes.rows[0]) {
          const exAntes = Number(prodRes.rows[0].cantidad_existente);
          const resAntes = Number(prodRes.rows[0].cantidad_reservada);
          const exDespues = Math.max(0, Number((exAntes - qty).toFixed(3)));
          const resDespues = Math.max(0, Number((resAntes - qty).toFixed(3)));
          await client.query(
            `UPDATE sigd_tra.inventario_producto
                SET cantidad_existente = $2, cantidad_reservada = $3, actualizado_en = now()
              WHERE producto_id = $1::uuid`,
            [reserva.producto_id, exDespues, resDespues],
          );
          await client.query(
            `INSERT INTO sigd_tra.inventario_movimiento (
               producto_id, expediente_id, tipo_movimiento, cantidad,
               saldo_existente_antes, saldo_existente_despues,
               saldo_reservado_antes, saldo_reservado_despues,
               justificacion, registrado_por
             ) VALUES ($1::uuid, $2::uuid, 'ENTREGA_CONFIRMADA', $3, $4, $5, $6, $7, $8, $9::uuid)`,
            [
              reserva.producto_id,
              expedienteId,
              qty,
              exAntes,
              exDespues,
              resAntes,
              resDespues,
              `Entrega confirmada de bienes para expediente ${disp.codigo_expediente}.`,
              actor.idUsuario,
            ],
          );
        }
      }
      await client.query(
        `UPDATE sigd_tra.reserva_disponibilidad
            SET estado = 'ENTREGADA', pago_verificado = TRUE, actualizado_en = now()
          WHERE reserva_id = $1::uuid`,
        [reserva.reserva_id],
      );
    } else if (reserva && input.tipoEvento === 'DEVOLUCION_RECURSO') {
      await client.query(
        `UPDATE sigd_tra.reserva_disponibilidad
            SET estado = 'DEVUELTA', pago_verificado = TRUE, actualizado_en = now()
          WHERE reserva_id = $1::uuid`,
        [reserva.reserva_id],
      );
    }

    const evRes = await client.query(
      `INSERT INTO sigd_tra.registro_entrega_devolucion (
         expediente_id, tipo_evento, cantidad_entregada, estado_recurso_devolucion,
         observaciones, registrado_por
       ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid)
       RETURNING *`,
      [
        expedienteId,
        input.tipoEvento,
        input.cantidadEntregada ?? (reserva ? Number(reserva.cantidad_reservada) : null),
        input.estadoRecursoDevolucion?.trim() ?? null,
        input.observaciones?.trim() ?? null,
        actor.idUsuario,
      ],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'registro_entrega_devolucion',
      operacion: 'INSERT',
      usuario_id: actor.idUsuario,
      datos_despues: {
        entrega_id: evRes.rows[0].entrega_id,
        expediente_id: expedienteId,
        tipo_evento: input.tipoEvento,
      },
    });

    await client.query('COMMIT');
    return { ok: true, evento: evRes.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Marca como PAGADA_CONFIRMADA la reserva activa de un expediente al verificarse su pago en Tesorería.
 * Evita que el proceso de liberación por TTL toque jamás una reserva pagada.
 */
export async function confirmarReservaPagadaPorExpediente(client: PoolClient, expedienteId: string, ordenId?: string | null): Promise<void> {
  await client.query(
    `UPDATE sigd_tra.reserva_disponibilidad
        SET estado = 'PAGADA_CONFIRMADA',
            pago_verificado = TRUE,
            orden_pago_id = COALESCE($2::uuid, orden_pago_id),
            expira_en = NULL,
            actualizado_en = now()
      WHERE expediente_id = $1::uuid
        AND estado = 'RESERVADA_PENDIENTE_PAGO'`,
    [expedienteId, ordenId ?? null],
  ).catch(() => undefined);
}

/**
 * Verificación formal de horarios académicos por Secretaría Académica (SEC) para alquileres
 * de Aulas (SUZ26-013), Auditorio (SUZ26-016) y Laboratorios (SUZ26-017).
 */
export async function registrarVerificacionHorariosAcademicosSec(
  pool: Pool,
  expedienteId: string,
  actor: ActorDisponibilidad,
  input: { sinCruceAcademico: boolean; observacion: string },
) {
  if (!input.observacion || input.observacion.trim().length < 5) {
    throw new ValidationError({
      invalidParams: [{ name: 'observacion', reason: 'Debe registrar la verificación u observación de horarios académicos (mínimo 5 caracteres).' }],
    });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const secAreaRes = await client.query<{ area_id: string }>(
      `SELECT area_id::text FROM sigd_org.area WHERE codigo = 'SEC' AND vigente = TRUE LIMIT 1`,
    );
    const secAreaId = secAreaRes.rows[0]?.area_id;
    if (!secAreaId) throw new NotFoundError({ detail: 'Área Secretaría Académica (SEC) no encontrada.' });

    await exigirOperadorCompetenteArea(client, actor.idUsuario, actor.roles, secAreaId, 'SEC');
    await exigirNoAutoActuacionSobreExpedientePropio(client, actor.idUsuario, expedienteId, 'verificar horarios académicos en');

    const dispRes = await client.query<{ id: string; proc_codigo: string }>(
      `SELECT d.id::text, t.codigo AS proc_codigo
         FROM sigd_tra.disponibilidad_tramite d
         JOIN sigd_doc.tipo_tramite_tupa t ON t.tipo_tramite_id = d.tipo_tramite_id
        WHERE d.expediente_id = $1::uuid
          FOR UPDATE OF d`,
      [expedienteId],
    );
    const disp = dispRes.rows[0];
    if (!disp) throw new NotFoundError({ detail: 'Registro de disponibilidad no encontrado para el expediente.' });
    if (!['SUZ26-013', 'SUZ26-016', 'SUZ26-017'].includes(disp.proc_codigo)) {
      throw new ConflictError({
        code: 'NO_REQUIERE_VERIFICACION_SEC',
        detail: `El procedimiento ${disp.proc_codigo} no requiere verificación de horarios académicos por Secretaría Académica.`,
      });
    }

    const upd = await client.query(
      `UPDATE sigd_tra.disponibilidad_tramite
          SET horarios_sec_verificados = $2,
              horarios_sec_verificado_por = $3::uuid,
              horarios_sec_verificado_en = now(),
              horarios_sec_observacion = $4,
              actualizado_en = now()
        WHERE id = $1::uuid
        RETURNING *`,
      [disp.id, Boolean(input.sinCruceAcademico), actor.idUsuario, input.observacion.trim()],
    );

    await client.query(
      `UPDATE sigd_tra.contrato_alquiler
          SET autorizacion_horarios_sec_verificada = $2,
              actualizado_en = now()
        WHERE expediente_id = $1::uuid`,
      [expedienteId, Boolean(input.sinCruceAcademico)],
    ).catch(() => undefined);

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'disponibilidad_tramite',
      operacion: 'UPDATE',
      usuario_id: actor.idUsuario,
      datos_despues: {
        accion: 'VERIFICACION_HORARIOS_ACADEMICOS_SEC',
        expediente_id: expedienteId,
        proc_codigo: disp.proc_codigo,
        sin_cruce_academico: Boolean(input.sinCruceAcademico),
        observacion: input.observacion.trim(),
      },
    });
    await client.query('COMMIT');
    return {
      ok: true,
      disponibilidad: upd.rows[0],
      mensaje: input.sinCruceAcademico
        ? 'Horarios académicos verificados por Secretaría Académica (sin cruce con clases).'
        : 'Secretaría Académica observó cruce con horarios académicos.',
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Consulta trazable del Kardex de inventario operativo filtrado por permisos del área.
 */
export async function listarKardexInventario(
  pool: Pool,
  actor: ActorDisponibilidad,
  productoId?: string,
  limite = 40,
) {
  if (actor.roles.includes('CIUDADANO')) {
    throw new ForbiddenError({ detail: 'Las cuentas ciudadanas no tienen acceso al kardex interno.' });
  }
  const areasUsuarioRes = await pool.query<{ codigo: string }>(
    `SELECT DISTINCT a.codigo
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.area a ON a.area_id = ur.area_id
      WHERE ur.id_usuario = $1::uuid
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
    [actor.idUsuario],
  );
  const esGlobal = actor.roles.some((r) => ['ADMINISTRADOR', 'DIRECTOR', 'TESORERO'].includes(r));
  const areasPermitidas = areasUsuarioRes.rows.map((r) => r.codigo);

  const res = await pool.query(
    `SELECT m.movimiento_id::text, m.producto_id::text, p.nombre AS producto_nombre,
            p.variante_codigo, p.area_codigo, m.tipo_movimiento,
            m.cantidad::float8 AS cantidad,
            m.saldo_existente_antes::float8 AS saldo_existente_antes,
            m.saldo_existente_despues::float8 AS saldo_existente_despues,
            m.saldo_reservado_antes::float8 AS saldo_reservado_antes,
            m.saldo_reservado_despues::float8 AS saldo_reservado_despues,
            m.justificacion, e.codigo_expediente, m.creado_en
       FROM sigd_tra.inventario_movimiento m
       JOIN sigd_tra.inventario_producto p ON p.producto_id = m.producto_id
       LEFT JOIN sigd_doc.expediente e ON e.expediente_id = m.expediente_id
      WHERE ($1::uuid IS NULL OR m.producto_id = $1::uuid)
        AND ($2::boolean = TRUE OR p.area_codigo = ANY($3::text[]))
      ORDER BY m.creado_en DESC
      LIMIT $4`,
    [productoId ?? null, esGlobal, areasPermitidas, Math.min(100, Math.max(1, limite))],
  );
  return { movimientos: res.rows };
}

/**
 * Permite a ADM / TI / COORD_PAGR / ADMINISTRADOR actualizar la condición operativa de un recurso alquilable
 * (p. ej. diferenciar recurso confirmado institucionalmente vs catálogo base de prueba).
 */
export async function actualizarRecursoAlquilable(
  pool: Pool,
  actor: ActorDisponibilidad,
  recursoId: string,
  input: {
    nombre?: string;
    origenRegistro?: 'INSTITUCIONAL_CONFIRMADO' | 'CATALOGO_BASE_PRUEBA';
    observaciones?: string | null;
    activo?: boolean;
  },
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query<{ recurso_id: string; area_codigo: string }>(
      `SELECT recurso_id::text, area_codigo FROM sigd_tra.recurso_alquilable WHERE recurso_id = $1::uuid FOR UPDATE`,
      [recursoId],
    );
    if (!cur.rows[0]) throw new NotFoundError({ detail: 'Recurso alquilable no encontrado.' });
    const areaRes = await client.query<{ area_id: string }>(
      `SELECT area_id::text FROM sigd_org.area WHERE codigo = $1 AND vigente = TRUE LIMIT 1`,
      [cur.rows[0].area_codigo],
    );
    if (!actor.roles.includes('ADMINISTRADOR') && areaRes.rows[0]) {
      await exigirOperadorCompetenteArea(client, actor.idUsuario, actor.roles, areaRes.rows[0].area_id, cur.rows[0].area_codigo);
    } else if (actor.roles.includes('CIUDADANO')) {
      throw new ForbiddenError({ detail: 'Las cuentas ciudadanas no pueden administrar recursos alquilables.' });
    }

    const upd = await client.query(
      `UPDATE sigd_tra.recurso_alquilable
          SET nombre = COALESCE($2, nombre),
              origen_registro = COALESCE($3, origen_registro),
              observaciones = COALESCE($4, observaciones),
              activo = COALESCE($5, activo)
        WHERE recurso_id = $1::uuid
        RETURNING *`,
      [recursoId, input.nombre?.trim() ?? null, input.origenRegistro ?? null, input.observaciones ?? null, input.activo ?? null],
    );

    await registrarMutacion(client, {
      esquema: 'sigd_tra',
      tabla: 'recurso_alquilable',
      operacion: 'UPDATE',
      usuario_id: actor.idUsuario,
      datos_despues: upd.rows[0],
    });
    await client.query('COMMIT');
    return { ok: true, recurso: upd.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
