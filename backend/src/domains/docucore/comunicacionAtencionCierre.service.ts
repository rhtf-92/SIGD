import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import {
  calcularEstadoComunicacionAgregado,
  ETIQUETAS_NATURALES_ESTADO_COMUNICACION,
  ETIQUETAS_NATURALES_ESTADO_DESTINATARIO,
  validarCantidadAtendidaItem,
  type EstadoComunicacion,
  type EstadoConformidadItem,
  type EstadoDestinatario,
  type ResultadoAtencion,
  type ResultadoItemAtencion,
} from './comunicacion.types.js';
import type { ActorResueltoEnriquecido } from './comunicacionEnvio.service.js';

type Conexion = Pool | PoolClient;

// ============================================================================
// Esquemas de validación de entrada (Etapa 5F)
// ============================================================================

export const itemAtencionDetalleInputSchema = z
  .object({
    itemId: z.string().uuid('UUID de ítem inválido.'),
    cantidadAtendida: z.number().min(0, 'La cantidad atendida no puede ser negativa.').max(1_000_000),
    esActuacionAdicionalJustificada: z.boolean().default(false),
    justificacionExcedente: z.string().trim().max(1000).optional().nullable(),
    observaciones: z.string().trim().max(1000).optional().nullable(),
    resultadoItem: z
      .enum(['ATENDIDO_TOTAL', 'ATENDIDO_PARCIAL', 'SIN_DISPONIBILIDAD', 'NO_ATENDIBLE', 'PENDIENTE'])
      .optional(),
  })
  .strict();

export const registrarAtencionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    detalle: z.string().trim().min(5, 'El detalle de la atención debe tener al menos 5 caracteres.').max(2000),
    documentoSustentoId: z.string().uuid('UUID de documento de sustento inválido.').optional().nullable(),
    items: z.array(itemAtencionDetalleInputSchema).optional(),
    esImposibilidadAtencion: z.boolean().default(false),
    motivoImposibilidad: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export type RegistrarAtencionInput = z.infer<typeof registrarAtencionSchema>;

export const registrarConformidadSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    tipoConformidad: z.enum(['CONFORME', 'NO_CONFORME']),
    observaciones: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export type RegistrarConformidadInput = z.infer<typeof registrarConformidadSchema>;

export const finalizarComunicacionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
    motivo: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export type FinalizarComunicacionInput = z.infer<typeof finalizarComunicacionSchema>;

export const cerrarConocimientoSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
    versionConcurrencia: z.number().int().positive().optional(),
    observacion: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export type CerrarConocimientoInput = z.infer<typeof cerrarConocimientoSchema>;

// ============================================================================
// DTOs de consulta de ítems con progreso de atención
// ============================================================================

export interface ItemAtencionRegistroDTO {
  itemAtencionId: string;
  actuacionId: string;
  cantidadAtendida: number;
  cantidadPendienteSnapshot: number;
  fechaEntrega: string;
  responsableEntregaId: string;
  responsableEntregaNombre: string;
  resultadoItem: ResultadoItemAtencion;
  esActuacionAdicionalJustificada: boolean;
  justificacionExcedente: string | null;
  conformidadSolicitante: EstadoConformidadItem;
  conformidadPorUsuarioId: string | null;
  conformidadEn: string | null;
  observaciones: string | null;
  creadoEn: string;
}

export interface ItemSolicitudConAtencionDTO {
  itemId: string;
  documentoId: string;
  versionDocumento: number;
  numeroItem: number;
  codigoBien: string | null;
  descripcion: string;
  unidadMedida: string;
  cantidadSolicitada: number;
  justificacion: string;
  observaciones: string | null;
  creadoEn: string;
  cantidadAtendidaAcumulada: number;
  cantidadPendiente: number;
  resultadoItem: ResultadoItemAtencion;
  conformidadSolicitante: EstadoConformidadItem;
  entregas: ItemAtencionRegistroDTO[];
}

/**
 * Consulta los ítems estructurados de una solicitud junto con su trazabilidad
 * de entregas parciales/totales y estados de conformidad en sigd_doc.comunicacion_item_atencion.
 */
export async function consultarItemsConAtencion(
  db: Conexion,
  documentoId: string,
  versionDocumento: number,
  entregaId?: string | null,
): Promise<ItemSolicitudConAtencionDTO[]> {
  const itemsRes = await db.query<{
    item_id: string;
    documento_id: string;
    version_documento: number;
    numero_item: number;
    codigo_bien: string | null;
    descripcion: string;
    unidad_medida: string;
    cantidad_solicitada: string;
    justificacion: string;
    observaciones: string | null;
    creado_en: Date;
  }>(
    `SELECT item_id::text, documento_id::text, version_documento, numero_item,
            codigo_bien, descripcion, unidad_medida, cantidad_solicitada::text,
            justificacion, observaciones, creado_en
       FROM sigd_doc.documento_item_solicitud
      WHERE documento_id = $1::uuid
        AND version_documento = $2::int
      ORDER BY numero_item ASC`,
    [documentoId, versionDocumento],
  );

  if (itemsRes.rows.length === 0) {
    return [];
  }

  const atencionesRes = await db.query<{
    item_atencion_id: string;
    actuacion_id: string;
    entrega_id: string;
    item_id: string;
    cantidad_atendida: string;
    cantidad_pendiente_snapshot: string;
    fecha_entrega: Date;
    responsable_entrega_id: string;
    responsable_entrega_nombre_snapshot: string;
    resultado_item: ResultadoItemAtencion;
    es_actuacion_adicional_justificada: boolean;
    justificacion_excedente: string | null;
    conformidad_solicitante: EstadoConformidadItem;
    conformidad_por_usuario_id: string | null;
    conformidad_en: Date | null;
    observaciones: string | null;
    creado_en: Date;
  }>(
    `SELECT item_atencion_id::text, actuacion_id::text, entrega_id::text, item_id::text,
            cantidad_atendida::text, cantidad_pendiente_snapshot::text, fecha_entrega,
            responsable_entrega_id::text, responsable_entrega_nombre_snapshot,
            resultado_item, es_actuacion_adicional_justificada, justificacion_excedente,
            conformidad_solicitante, conformidad_por_usuario_id::text, conformidad_en,
            observaciones, creado_en
       FROM sigd_doc.comunicacion_item_atencion
      WHERE item_id = ANY($1::uuid[])
        AND ($2::uuid IS NULL OR entrega_id = $2::uuid)
      ORDER BY creado_en ASC`,
    [itemsRes.rows.map((r) => r.item_id), entregaId ?? null],
  );

  const atencionesPorItem = new Map<string, ItemAtencionRegistroDTO[]>();
  for (const at of atencionesRes.rows) {
    const lista = atencionesPorItem.get(at.item_id) ?? [];
    lista.push({
      itemAtencionId: at.item_atencion_id,
      actuacionId: at.actuacion_id,
      cantidadAtendida: Number(at.cantidad_atendida),
      cantidadPendienteSnapshot: Number(at.cantidad_pendiente_snapshot),
      fechaEntrega: at.fecha_entrega.toISOString(),
      responsableEntregaId: at.responsable_entrega_id,
      responsableEntregaNombre: at.responsable_entrega_nombre_snapshot,
      resultadoItem: at.resultado_item,
      esActuacionAdicionalJustificada: Boolean(at.es_actuacion_adicional_justificada),
      justificacionExcedente: at.justificacion_excedente,
      conformidadSolicitante: at.conformidad_solicitante,
      conformidadPorUsuarioId: at.conformidad_por_usuario_id,
      conformidadEn: at.conformidad_en ? at.conformidad_en.toISOString() : null,
      observaciones: at.observaciones,
      creadoEn: at.creado_en.toISOString(),
    });
    atencionesPorItem.set(at.item_id, lista);
  }

  return itemsRes.rows.map((r) => {
    const entregas = atencionesPorItem.get(r.item_id) ?? [];
    const cantidadSolicitada = Number(r.cantidad_solicitada);
    const cantidadAtendidaAcumulada = Number(
      entregas.reduce((acc, curr) => acc + curr.cantidadAtendida, 0).toFixed(3),
    );
    const cantidadPendiente = Math.max(0, Number((cantidadSolicitada - cantidadAtendidaAcumulada).toFixed(3)));

    let resultadoItem: ResultadoItemAtencion = 'PENDIENTE';
    if (cantidadAtendidaAcumulada >= cantidadSolicitada && cantidadSolicitada > 0) {
      resultadoItem = 'ATENDIDO_TOTAL';
    } else if (cantidadAtendidaAcumulada > 0) {
      resultadoItem = 'ATENDIDO_PARCIAL';
    } else if (entregas.length > 0) {
      resultadoItem = entregas[entregas.length - 1].resultadoItem;
    }

    let conformidadSolicitante: EstadoConformidadItem = 'PENDIENTE';
    if (entregas.length > 0) {
      if (entregas.some((e) => e.conformidadSolicitante === 'NO_CONFORME')) {
        conformidadSolicitante = 'NO_CONFORME';
      } else if (entregas.every((e) => e.conformidadSolicitante === 'CONFORME')) {
        conformidadSolicitante = 'CONFORME';
      }
    }

    return {
      itemId: r.item_id,
      documentoId: r.documento_id,
      versionDocumento: Number(r.version_documento),
      numeroItem: Number(r.numero_item),
      codigoBien: r.codigo_bien,
      descripcion: r.descripcion,
      unidadMedida: r.unidad_medida,
      cantidadSolicitada,
      justificacion: r.justificacion,
      observaciones: r.observaciones,
      creadoEn: r.creado_en.toISOString(),
      cantidadAtendidaAcumulada,
      cantidadPendiente,
      resultadoItem,
      conformidadSolicitante,
      entregas,
    };
  });
}

// ============================================================================
// 1. Atención de solicitudes (parcial, total e imposibilidad justificada)
// ============================================================================

export async function registrarAtencionEntrega(
  pool: Pool,
  entregaId: string,
  inputRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  comunicacionId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  resultadoAtencion: ResultadoAtencion;
  actuacionId: string;
  itemsAtendidos: {
    itemId: string;
    cantidadAtendida: number;
    cantidadPendiente: number;
    resultadoItem: ResultadoItemAtencion;
  }[];
  atendidoEn: string;
  reutilizadoPorIdempotencia?: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }

  const parsed = registrarAtencionSchema.safeParse(inputRaw);
  if (!parsed.success) {
    throw new ValidationError({
      message: 'Los parámetros de atención son inválidos.',
      invalidParams: parsed.error.issues.map((i) => ({
        name: i.path.join('.') || 'body',
        reason: i.message,
      })),
    });
  }
  const input = parsed.data;
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? actor.cargoCodigo ?? 'Personal Autorizado';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Idempotencia: si ya existe una actuación con la misma clave en esta entrega
    if (input.idempotencyKey) {
      const actIdempRes = await client.query<{
        actuacion_id: string;
        entrega_id: string;
        comunicacion_id: string;
        estado_nuevo: EstadoDestinatario;
        creado_en: Date;
      }>(
        `SELECT actuacion_id::text, entrega_id::text, comunicacion_id::text, estado_nuevo, creado_en
           FROM sigd_doc.comunicacion_actuacion
          WHERE entrega_id = $1::uuid
            AND metadatos->>'idempotencyKey' = $2
          LIMIT 1`,
        [entregaId, input.idempotencyKey],
      );
      if (actIdempRes.rows.length === 1) {
        const row = actIdempRes.rows[0];
        const destRes = await client.query<{ resultado_atencion: ResultadoAtencion }>(
          `SELECT resultado_atencion FROM sigd_doc.comunicacion_destinatario WHERE entrega_id = $1::uuid`,
          [entregaId],
        );
        await client.query('COMMIT');
        return {
          entregaId,
          comunicacionId: row.comunicacion_id,
          estadoDestinatario: row.estado_nuevo,
          estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[row.estado_nuevo] ?? row.estado_nuevo,
          resultadoAtencion: destRes.rows[0]?.resultado_atencion ?? 'PARCIAL',
          actuacionId: row.actuacion_id,
          itemsAtendidos: [],
          atendidoEn: row.creado_en.toISOString(),
          reutilizadoPorIdempotencia: true,
        };
      }
    }

    // Bloqueo de fila sobre la entrega individual
    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      area_destino_id: string;
      area_destino_codigo: string;
      usuario_destino_id: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: string;
      finalidad: string;
      requiere_respuesta_documental: boolean;
      requiere_conformidad_remitente: boolean;
      estado_destinatario: EstadoDestinatario;
      resultado_atencion: ResultadoAtencion;
      version_concurrencia: number;
      documento_id: string;
      version_documento: number;
      area_emisora_id: string;
      tipo_respaldo_emision: string;
      estado_comunicacion: EstadoComunicacion;
      tipo_codigo: string;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, cd.area_destino_id::text, cd.area_destino_codigo,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario, cd.finalidad,
              cd.requiere_respuesta_documental, cd.requiere_conformidad_remitente,
              cd.estado_destinatario, cd.resultado_atencion, cd.version_concurrencia,
              ci.documento_id::text, ci.version_documento, ci.area_emisora_id::text,
              ci.tipo_respaldo_emision, ci.estado_comunicacion, d.tipo_codigo
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE cd.entrega_id = $1::uuid
          FOR UPDATE OF cd`,
      [entregaId],
    );

    if (lockRes.rows.length === 0) {
      throw new NotFoundError({ message: 'Entrega de comunicación institucional no encontrada.' });
    }
    const entrega = lockRes.rows[0];

    // Control de concurrencia optimista
    if (input.versionConcurrencia && input.versionConcurrencia !== entrega.version_concurrencia) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA',
        message: 'La entrega fue modificada concurrentemente. Por favor actualice la bandeja antes de continuar.',
      });
    }

    // Aislamiento de dependencias: solo el personal del área destino (o destinatario nominado) puede atender
    const esDestinoAutorizado =
      (actor.areaActivaId !== null && actor.areaActivaId === entrega.area_destino_id) ||
      (entrega.es_envio_nominado && entrega.usuario_destino_id === actor.usuarioId);

    if (!esDestinoAutorizado) {
      throw new ForbiddenError({
        message: 'No tiene facultades para registrar la atención de una comunicación dirigida a otra dependencia.',
      });
    }

    // Aislamiento por rol: las copias no atienden solicitudes materiales
    if (entrega.rol_destinatario === 'COPIA') {
      throw new ForbiddenError({
        message: 'Los destinatarios en copia no pueden realizar actuaciones materiales de atención ni entregas.',
      });
    }

    // Validación de estado de entrega para recibir atención
    const estadosAdmitidos = new Set<EstadoDestinatario>(['RECEPCION_CONFIRMADA', 'EN_ATENCION', 'ATENCION_PARCIAL']);
    if (entrega.estado_destinatario === 'ENTREGADO' || entrega.estado_destinatario === 'LEIDO') {
      throw new ConflictError({
        code: 'RECEPCION_NO_CONFIRMADA',
        message: 'Debe confirmar la recepción formal de la comunicación antes de registrar su atención.',
      });
    }
    if (!estadosAdmitidos.has(entrega.estado_destinatario)) {
      throw new ConflictError({
        code: 'ESTADO_DESTINATARIO_NO_GESTIONABLE',
        message: `La entrega se encuentra en estado "${ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[entrega.estado_destinatario] ?? entrega.estado_destinatario}" y no admite nuevas atenciones.`,
      });
    }

    // Consulta de ítems estructurados originales con bloqueo de fila
    const itemsDocRes = await client.query<{
      item_id: string;
      numero_item: number;
      descripcion: string;
      unidad_medida: string;
      cantidad_solicitada: string;
    }>(
      `SELECT item_id::text, numero_item, descripcion, unidad_medida, cantidad_solicitada::text
         FROM sigd_doc.documento_item_solicitud
        WHERE documento_id = $1::uuid
          AND version_documento = $2::int
        ORDER BY numero_item ASC
          FOR UPDATE`,
      [entrega.documento_id, entrega.version_documento],
    );

    const tieneItems = itemsDocRes.rows.length > 0;
    const itemsAtendidos: {
      itemId: string;
      cantidadAtendida: number;
      cantidadPendiente: number;
      resultadoItem: ResultadoItemAtencion;
      esExcedenteJustificado: boolean;
      justificacionExcedente: string | null;
      observaciones: string | null;
    }[] = [];

    let algunPendienteMayorACero = false;
    let algunaEntregaEfectiva = false;

    if (tieneItems) {
      if ((!input.items || input.items.length === 0) && !input.esImposibilidadAtencion) {
        throw new ValidationError({
          message: 'Debe indicar las cantidades a atender para los ítems solicitados.',
          invalidParams: [{ name: 'items', reason: 'Especifique las cantidades atendidas por ítem.' }],
        });
      }

      const inputItemsMap = new Map(input.items?.map((it) => [it.itemId, it]) ?? []);

      for (const itemDoc of itemsDocRes.rows) {
        const itemInput = inputItemsMap.get(itemDoc.item_id);
        const cantidadSolicitada = Number(itemDoc.cantidad_solicitada);

        // Consultar acumulado previo
        const acumRes = await client.query<{ acumulado: string }>(
          `SELECT COALESCE(SUM(cantidad_atendida), 0)::text AS acumulado
             FROM sigd_doc.comunicacion_item_atencion
            WHERE entrega_id = $1::uuid
              AND item_id = $2::uuid`,
          [entregaId, itemDoc.item_id],
        );
        const acumuladoPrevio = Number(acumRes.rows[0]?.acumulado ?? 0);

        if (!itemInput && !input.esImposibilidadAtencion) {
          // Si no se incluyó en la entrega actual, el saldo pendiente es lo que faltaba
          const saldo = Math.max(0, Number((cantidadSolicitada - acumuladoPrevio).toFixed(3)));
          if (saldo > 0) algunPendienteMayorACero = true;
          continue;
        }

        const cantNueva = itemInput?.cantidadAtendida ?? 0;
        if (cantNueva < 0) {
          throw new ValidationError({
            message: `La cantidad a entregar no puede ser negativa para el ítem N.° ${itemDoc.numero_item}.`,
            invalidParams: [{ name: `items.${itemDoc.item_id}.cantidadAtendida`, reason: 'Valor negativo inválido.' }],
          });
        }

        if (cantNueva > 0) algunaEntregaEfectiva = true;

        const evaluacion = validarCantidadAtendidaItem({
          cantidadSolicitada,
          cantidadAcumuladaPrevia: acumuladoPrevio,
          cantidadNuevaAtendida: cantNueva,
          esActuacionAdicionalJustificada: Boolean(itemInput?.esActuacionAdicionalJustificada),
          justificacionExcedente: itemInput?.justificacionExcedente,
        });

        let resultadoItem: ResultadoItemAtencion;
        if (input.esImposibilidadAtencion && cantNueva === 0) {
          resultadoItem = itemInput?.resultadoItem ?? 'SIN_DISPONIBILIDAD';
        } else if (evaluacion.cantidadPendiente === 0 && evaluacion.cantidadTotalAtendida > 0) {
          resultadoItem = 'ATENDIDO_TOTAL';
        } else if (cantNueva > 0) {
          resultadoItem = 'ATENDIDO_PARCIAL';
        } else {
          resultadoItem = 'PENDIENTE';
        }

        if (evaluacion.cantidadPendiente > 0 && !input.esImposibilidadAtencion) {
          algunPendienteMayorACero = true;
        }

        itemsAtendidos.push({
          itemId: itemDoc.item_id,
          cantidadAtendida: cantNueva,
          cantidadPendiente: evaluacion.cantidadPendiente,
          resultadoItem,
          esExcedenteJustificado: evaluacion.excedeSolicitado,
          justificacionExcedente: itemInput?.justificacionExcedente ?? null,
          observaciones: itemInput?.observaciones ?? null,
        });
      }
    } else {
      // Documento sin ítems estructurados
      if (!input.esImposibilidadAtencion) {
        algunaEntregaEfectiva = true;
      }
    }

    // Determinación del nuevo estado de entrega y tipo de actuación
    let estadoDestino: EstadoDestinatario;
    let resultadoAtencion: ResultadoAtencion;
    let tipoActuacion: string;

    if (input.esImposibilidadAtencion) {
      const motivo = (input.motivoImposibilidad ?? input.detalle).trim();
      if (motivo.length < 10) {
        throw new ValidationError({
          message: 'La imposibilidad de atención debe contar con una justificación de al menos 10 caracteres.',
          invalidParams: [{ name: 'motivoImposibilidad', reason: 'Justifique debidamente la imposibilidad.' }],
        });
      }
      estadoDestino = 'CERRADO_DESFAVORABLE';
      resultadoAtencion = 'DESFAVORABLE';
      tipoActuacion = 'RESPUESTA_DESFAVORABLE_REGISTRADA';
    } else if (tieneItems && algunPendienteMayorACero) {
      estadoDestino = 'ATENCION_PARCIAL';
      resultadoAtencion = 'PARCIAL';
      tipoActuacion = 'ATENCION_PARCIAL_REGISTRADA';
    } else {
      // Atención total (todos los ítems cubiertos o entrega general completada)
      if (entrega.requiere_conformidad_remitente) {
        // Pasa a RESPONDIDO ("Respondido — pendiente de conformidad" del solicitante)
        estadoDestino = 'RESPONDIDO';
        resultadoAtencion = 'FAVORABLE';
        tipoActuacion = 'CUMPLIMIENTO_REGISTRADO';
      } else {
        estadoDestino = 'ATENDIDO_CONFORME';
        resultadoAtencion = 'FAVORABLE';
        tipoActuacion = 'CUMPLIMIENTO_REGISTRADO';
      }
    }

    // 1. Inserción de la actuación WORM
    const actRes = await client.query<{ actuacion_id: string; creado_en: Date }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         documento_sustento_id, actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4, $5,
         $6::uuid, $7::uuid, $8, $9,
         $10::uuid, $11, $12::jsonb
       ) RETURNING actuacion_id::text, creado_en`,
      [
        entrega.comunicacion_id,
        entregaId,
        tipoActuacion,
        entrega.estado_destinatario,
        estadoDestino,
        input.documentoSustentoId ?? null,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        actor.areaActivaId,
        input.detalle,
        JSON.stringify({
          idempotencyKey: input.idempotencyKey ?? null,
          esImposibilidadAtencion: input.esImposibilidadAtencion,
          itemsAtendidosCount: itemsAtendidos.length,
          algunaEntregaEfectiva,
        }),
      ],
    );
    const actuacionId = actRes.rows[0].actuacion_id;
    const actuacionFecha = actRes.rows[0].creado_en;

    // 2. Inserción de filas en sigd_doc.comunicacion_item_atencion
    for (const it of itemsAtendidos) {
      if (it.cantidadAtendida > 0 || input.esImposibilidadAtencion) {
        await client.query(
          `INSERT INTO sigd_doc.comunicacion_item_atencion (
             actuacion_id, entrega_id, item_id, cantidad_atendida, cantidad_pendiente_snapshot,
             fecha_entrega, responsable_entrega_id, responsable_entrega_nombre_snapshot,
             documento_entrega_id, resultado_item, es_actuacion_adicional_justificada,
             justificacion_excedente, conformidad_solicitante, observaciones
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4, $5,
             now(), $6::uuid, $7,
             $8::uuid, $9, $10,
             $11, 'PENDIENTE', $12
           )`,
          [
            actuacionId,
            entregaId,
            it.itemId,
            it.cantidadAtendida,
            it.cantidadPendiente,
            actor.usuarioId,
            nombreCompleto,
            input.documentoSustentoId ?? null,
            it.resultadoItem,
            it.esExcedenteJustificado,
            it.justificacionExcedente,
            it.observaciones,
          ],
        );
      }
    }

    // 3. Actualización de sigd_doc.comunicacion_destinatario
    await client.query(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = $1::varchar,
              resultado_atencion = $2,
              atendido_por_usuario_id = $3::uuid,
              atendido_en = now(),
              motivo_devolucion_o_cierre = CASE
                WHEN $4::text IS NOT NULL THEN $4::text
                ELSE motivo_devolucion_o_cierre
              END,
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = now()
        WHERE entrega_id = $5::uuid`,
      [
        estadoDestino,
        resultadoAtencion,
        actor.usuarioId,
        input.esImposibilidadAtencion ? (input.motivoImposibilidad ?? input.detalle) : null,
        entregaId,
      ],
    );

    // 4. Recálculo del estado agregado de la comunicación
    const todasEntregasRes = await client.query<{
      rol_destinatario: 'PRINCIPAL' | 'COPIA';
      estado_destinatario: EstadoDestinatario;
      resultado_atencion: ResultadoAtencion;
    }>(
      `SELECT rol_destinatario, estado_destinatario, resultado_atencion
         FROM sigd_doc.comunicacion_destinatario
        WHERE comunicacion_id = $1::uuid`,
      [entrega.comunicacion_id],
    );

    const { estadoComunicacion: nuevoEstadoAgregado } = calcularEstadoComunicacionAgregado(
      todasEntregasRes.rows.map((r) => ({
        rolDestinatario: r.rol_destinatario,
        estadoDestinatario: r.estado_destinatario,
        resultadoAtencion: r.resultado_atencion,
      })),
      entrega.estado_comunicacion,
    );

    if (nuevoEstadoAgregado !== entrega.estado_comunicacion) {
      await client.query(
        `UPDATE sigd_doc.comunicacion_institucional
            SET estado_comunicacion = $1,
                actualizado_en = now()
          WHERE comunicacion_id = $2::uuid`,
        [nuevoEstadoAgregado, entrega.comunicacion_id],
      );
    }

    await client.query('COMMIT');

    return {
      entregaId,
      comunicacionId: entrega.comunicacion_id,
      estadoDestinatario: estadoDestino,
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[estadoDestino] ?? estadoDestino,
      resultadoAtencion,
      actuacionId,
      itemsAtendidos: itemsAtendidos.map((it) => ({
        itemId: it.itemId,
        cantidadAtendida: it.cantidadAtendida,
        cantidadPendiente: it.cantidadPendiente,
        resultadoItem: it.resultadoItem,
      })),
      atendidoEn: actuacionFecha.toISOString(),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ============================================================================
// 2. Conformidad del solicitante (DSI confirma recepción; Abastecimiento bloqueado)
// ============================================================================

export async function registrarConformidadSolicitante(
  pool: Pool,
  entregaId: string,
  inputRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  comunicacionId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  resultadoAtencion: ResultadoAtencion;
  actuacionId: string;
  conformidad: 'CONFORME' | 'NO_CONFORME';
  conformidadEn: string;
  reutilizadoPorIdempotencia?: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }

  const parsed = registrarConformidadSchema.safeParse(inputRaw);
  if (!parsed.success) {
    throw new ValidationError({
      message: 'Los parámetros de conformidad son inválidos.',
      invalidParams: parsed.error.issues.map((i) => ({
        name: i.path.join('.') || 'body',
        reason: i.message,
      })),
    });
  }
  const input = parsed.data;
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? actor.cargoCodigo ?? 'Personal Autorizado';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Idempotencia
    if (input.idempotencyKey) {
      const idempRes = await client.query<{
        actuacion_id: string;
        entrega_id: string;
        comunicacion_id: string;
        tipo_actuacion: string;
        estado_nuevo: EstadoDestinatario;
        creado_en: Date;
      }>(
        `SELECT actuacion_id::text, entrega_id::text, comunicacion_id::text, tipo_actuacion, estado_nuevo, creado_en
           FROM sigd_doc.comunicacion_actuacion
          WHERE entrega_id = $1::uuid
            AND metadatos->>'idempotencyKey' = $2
          LIMIT 1`,
        [entregaId, input.idempotencyKey],
      );
      if (idempRes.rows.length === 1) {
        const row = idempRes.rows[0];
        const destRes = await client.query<{ resultado_atencion: ResultadoAtencion }>(
          `SELECT resultado_atencion FROM sigd_doc.comunicacion_destinatario WHERE entrega_id = $1::uuid`,
          [entregaId],
        );
        await client.query('COMMIT');
        return {
          entregaId,
          comunicacionId: row.comunicacion_id,
          estadoDestinatario: row.estado_nuevo,
          estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[row.estado_nuevo] ?? row.estado_nuevo,
          resultadoAtencion: destRes.rows[0]?.resultado_atencion ?? 'FAVORABLE',
          actuacionId: row.actuacion_id,
          conformidad: row.tipo_actuacion === 'CONFORMIDAD_CONFIRMADA' ? 'CONFORME' : 'NO_CONFORME',
          conformidadEn: row.creado_en.toISOString(),
          reutilizadoPorIdempotencia: true,
        };
      }
    }

    // Bloqueo de fila sobre la entrega individual
    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      estado_destinatario: EstadoDestinatario;
      resultado_atencion: ResultadoAtencion;
      version_concurrencia: number;
      area_destino_id: string;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      creado_por: string;
      estado_comunicacion: EstadoComunicacion;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, cd.estado_destinatario,
              cd.resultado_atencion, cd.version_concurrencia, cd.area_destino_id::text,
              ci.area_emisora_id::text, ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.estado_comunicacion
         FROM sigd_doc.comunicacion_destinatario cd
         JOIN sigd_doc.comunicacion_institucional ci ON ci.comunicacion_id = cd.comunicacion_id
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE cd.entrega_id = $1::uuid
          FOR UPDATE OF cd`,
      [entregaId],
    );

    if (lockRes.rows.length === 0) {
      throw new NotFoundError({ message: 'Entrega de comunicación institucional no encontrada.' });
    }
    const entrega = lockRes.rows[0];

    // Concurrencia
    if (input.versionConcurrencia && input.versionConcurrencia !== entrega.version_concurrencia) {
      throw new ConflictError({
        code: 'CONFLICTO_CONCURRENCIA',
        message: 'La entrega fue modificada concurrentemente. Actualice la vista antes de registrar conformidad.',
      });
    }

    // REGLA CRUCIAL: Solo la dependencia remitente/solicitante puede dar conformidad
    // Abastecimiento no puede confirmar en nombre de DSI
    const esRemitenteAutorizado =
      (actor.areaActivaId !== null && actor.areaActivaId === entrega.area_emisora_id) ||
      actor.usuarioId === entrega.enviado_por_usuario_id ||
      actor.usuarioId === entrega.creado_por;

    if (!esRemitenteAutorizado) {
      throw new ForbiddenError({
        message: 'Solo la dependencia solicitante o emisora original puede otorgar conformidad a la atención recibida.',
      });
    }

    // La entrega debe haber sido atendida o respondida para que el solicitante pueda dar conformidad
    const estadosConformables = new Set<EstadoDestinatario>(['RESPONDIDO', 'ATENCION_PARCIAL']);
    if (!estadosConformables.has(entrega.estado_destinatario)) {
      if (entrega.estado_destinatario === 'ATENDIDO_CONFORME') {
        throw new ConflictError({
          code: 'CONFORMIDAD_YA_REGISTRADA',
          message: 'La conformidad ya fue registrada previamente para esta entrega.',
        });
      }
      throw new ConflictError({
        code: 'ATENCION_NO_REGISTRADA',
        message: `No se puede otorgar conformidad en estado "${ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[entrega.estado_destinatario] ?? entrega.estado_destinatario}". Se requiere atención o respuesta previa.`,
      });
    }

    let nuevoEstadoDest: EstadoDestinatario;
    let nuevoResultado: ResultadoAtencion;
    let tipoActuacion: string;
    let detalleActuacion: string;

    if (input.tipoConformidad === 'CONFORME') {
      nuevoEstadoDest = 'ATENDIDO_CONFORME';
      nuevoResultado = 'FAVORABLE';
      tipoActuacion = 'CONFORMIDAD_CONFIRMADA';
      detalleActuacion = input.observaciones?.trim() || 'Conformidad de atención y recepción otorgada satisfactoriamente.';
    } else {
      // NO_CONFORME: requiere observaciones obligatorias y devuelve la entrega a EN_ATENCION
      const obs = (input.observaciones ?? '').trim();
      if (obs.length < 10) {
        throw new ValidationError({
          message: 'Al registrar no conformidad debe detallar las observaciones o discrepancias (mínimo 10 caracteres).',
          invalidParams: [{ name: 'observaciones', reason: 'Ingrese la justificación de no conformidad.' }],
        });
      }
      nuevoEstadoDest = 'EN_ATENCION';
      nuevoResultado = 'PARCIAL';
      tipoActuacion = 'NO_CONFORMIDAD_REGISTRADA';
      detalleActuacion = obs;
    }

    // 1. Actuación WORM
    const actRes = await client.query<{ actuacion_id: string; creado_en: Date }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4, $5,
         $6::uuid, $7, $8,
         $9::uuid, $10, $11::jsonb
       ) RETURNING actuacion_id::text, creado_en`,
      [
        entrega.comunicacion_id,
        entregaId,
        tipoActuacion,
        entrega.estado_destinatario,
        nuevoEstadoDest,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        actor.areaActivaId,
        detalleActuacion,
        JSON.stringify({
          idempotencyKey: input.idempotencyKey ?? null,
          tipoConformidad: input.tipoConformidad,
          observaciones: input.observaciones ?? null,
        }),
      ],
    );
    const actuacionId = actRes.rows[0].actuacion_id;
    const actuacionFecha = actRes.rows[0].creado_en;

    // 2. Actualizar conformidad en sigd_doc.comunicacion_item_atencion
    await client.query(
      `UPDATE sigd_doc.comunicacion_item_atencion
          SET conformidad_solicitante = $1,
              conformidad_por_usuario_id = $2::uuid,
              conformidad_en = now(),
              observaciones = CASE
                WHEN $3::text IS NOT NULL THEN COALESCE(observaciones || ' | Conformidad: ' || $3::text, $3::text)
                ELSE observaciones
              END
        WHERE entrega_id = $4::uuid
          AND conformidad_solicitante = 'PENDIENTE'`,
      [input.tipoConformidad, actor.usuarioId, input.observaciones ?? null, entregaId],
    );

    // 3. Actualizar sigd_doc.comunicacion_destinatario
    await client.query(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = $1::varchar,
              resultado_atencion = $2,
              conformidad_por_usuario_id = $3::uuid,
              conformidad_en = now(),
              motivo_devolucion_o_cierre = CASE
                WHEN $4 = 'NO_CONFORME' THEN $5::text
                ELSE motivo_devolucion_o_cierre
              END,
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = now()
        WHERE entrega_id = $6::uuid`,
      [
        nuevoEstadoDest,
        nuevoResultado,
        actor.usuarioId,
        input.tipoConformidad,
        input.observaciones ?? null,
        entregaId,
      ],
    );

    // 4. Recalcular estado agregado de la comunicación
    const todasEntregasRes = await client.query<{
      rol_destinatario: 'PRINCIPAL' | 'COPIA';
      estado_destinatario: EstadoDestinatario;
      resultado_atencion: ResultadoAtencion;
    }>(
      `SELECT rol_destinatario, estado_destinatario, resultado_atencion
         FROM sigd_doc.comunicacion_destinatario
        WHERE comunicacion_id = $1::uuid`,
      [entrega.comunicacion_id],
    );

    const { estadoComunicacion: nuevoEstadoAgregado } = calcularEstadoComunicacionAgregado(
      todasEntregasRes.rows.map((r) => ({
        rolDestinatario: r.rol_destinatario,
        estadoDestinatario: r.estado_destinatario,
        resultadoAtencion: r.resultado_atencion,
      })),
      entrega.estado_comunicacion,
    );

    if (nuevoEstadoAgregado !== entrega.estado_comunicacion) {
      await client.query(
        `UPDATE sigd_doc.comunicacion_institucional
            SET estado_comunicacion = $1,
                actualizado_en = now()
          WHERE comunicacion_id = $2::uuid`,
        [nuevoEstadoAgregado, entrega.comunicacion_id],
      );
    }

    await client.query('COMMIT');

    return {
      entregaId,
      comunicacionId: entrega.comunicacion_id,
      estadoDestinatario: nuevoEstadoDest,
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[nuevoEstadoDest] ?? nuevoEstadoDest,
      resultadoAtencion: nuevoResultado,
      actuacionId,
      conformidad: input.tipoConformidad,
      conformidadEn: actuacionFecha.toISOString(),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ============================================================================
// 3. Cierre formal de comunicación institucional
// ============================================================================

export async function cerrarComunicacionInstitucional(
  pool: Pool,
  comunicacionId: string,
  inputRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  comunicacionId: string;
  estadoComunicacion: EstadoComunicacion;
  estadoComunicacionEtiqueta: string;
  actuacionId: string;
  finalizadaEn: string;
  reutilizadoPorIdempotencia?: boolean;
}> {
  if (!z.string().uuid().safeParse(comunicacionId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'comunicacionId', reason: 'UUID de comunicación inválido.' }] });
  }

  const parsed = finalizarComunicacionSchema.safeParse(inputRaw);
  if (!parsed.success) {
    throw new ValidationError({
      message: 'Los parámetros de finalización son inválidos.',
      invalidParams: parsed.error.issues.map((i) => ({
        name: i.path.join('.') || 'body',
        reason: i.message,
      })),
    });
  }
  const input = parsed.data;
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? actor.cargoCodigo ?? 'Personal Autorizado';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Idempotencia
    if (input.idempotencyKey) {
      const idempRes = await client.query<{
        actuacion_id: string;
        comunicacion_id: string;
        creado_en: Date;
      }>(
        `SELECT actuacion_id::text, comunicacion_id::text, creado_en
           FROM sigd_doc.comunicacion_actuacion
          WHERE comunicacion_id = $1::uuid
            AND tipo_actuacion = 'COMUNICACION_FINALIZADA'
            AND metadatos->>'idempotencyKey' = $2
          LIMIT 1`,
        [comunicacionId, input.idempotencyKey],
      );
      if (idempRes.rows.length === 1) {
        await client.query('COMMIT');
        return {
          comunicacionId,
          estadoComunicacion: 'FINALIZADA',
          estadoComunicacionEtiqueta: ETIQUETAS_NATURALES_ESTADO_COMUNICACION.FINALIZADA,
          actuacionId: idempRes.rows[0].actuacion_id,
          finalizadaEn: idempRes.rows[0].creado_en.toISOString(),
          reutilizadoPorIdempotencia: true,
        };
      }
    }

    // Bloqueo de fila sobre la comunicación
    const comRes = await client.query<{
      comunicacion_id: string;
      estado_comunicacion: EstadoComunicacion;
      area_emisora_id: string;
      enviado_por_usuario_id: string;
      creado_por: string;
      documento_id: string;
      version_documento: number;
    }>(
      `SELECT ci.comunicacion_id::text, ci.estado_comunicacion, ci.area_emisora_id::text,
              ci.enviado_por_usuario_id::text, d.creado_por::text,
              ci.documento_id::text, ci.version_documento
         FROM sigd_doc.comunicacion_institucional ci
         JOIN sigd_doc.documento_institucional d ON d.documento_id = ci.documento_id
        WHERE ci.comunicacion_id = $1::uuid
          FOR UPDATE OF ci`,
      [comunicacionId],
    );

    if (comRes.rows.length === 0) {
      throw new NotFoundError({ message: 'Comunicación institucional no encontrada.' });
    }
    const com = comRes.rows[0];

    if (com.estado_comunicacion === 'FINALIZADA' || com.estado_comunicacion === 'ARCHIVADA') {
      throw new ConflictError({
        code: 'COMUNICACION_YA_FINALIZADA',
        message: `La comunicación institucional ya se encuentra ${ETIQUETAS_NATURALES_ESTADO_COMUNICACION[com.estado_comunicacion].toLowerCase()}.`,
      });
    }

    // Aislamiento: solo el área emisora / remitente o personal autorizado puede cerrar formalmente
    const esRemitenteAutorizado =
      (actor.areaActivaId !== null && actor.areaActivaId === com.area_emisora_id) ||
      actor.usuarioId === com.enviado_por_usuario_id ||
      actor.usuarioId === com.creado_por;

    if (!esRemitenteAutorizado) {
      throw new ForbiddenError({
        message: 'Solo la dependencia emisora o el remitente autorizado pueden finalizar formalmente la comunicación.',
      });
    }

    // REGLA CRUCIAL: Rechazo de cierre prematuro
    // Verificar que todas las entregas PRINCIPALES hayan concluido
    const entregasRes = await client.query<{
      entrega_id: string;
      rol_destinatario: 'PRINCIPAL' | 'COPIA';
      estado_destinatario: EstadoDestinatario;
      area_destino_codigo: string;
      requiere_conformidad_remitente: boolean;
    }>(
      `SELECT entrega_id::text, rol_destinatario, estado_destinatario,
              area_destino_codigo, requiere_conformidad_remitente
         FROM sigd_doc.comunicacion_destinatario
        WHERE comunicacion_id = $1::uuid`,
      [comunicacionId],
    );

    const estadosConcluidos = new Set<EstadoDestinatario>([
      'ATENDIDO_CONFORME',
      'CERRADO_CONOCIMIENTO',
      'CERRADO_DESFAVORABLE',
      'DEVUELTO',
      'ARCHIVADO',
    ]);

    const principalesPendientes = entregasRes.rows.filter(
      (e) => e.rol_destinatario === 'PRINCIPAL' && !estadosConcluidos.has(e.estado_destinatario),
    );

    if (principalesPendientes.length > 0) {
      const detallesPendientes = principalesPendientes
        .map((p) => `${p.area_destino_codigo} (${ETIQUETAS_NATURALES_ESTADO_DESTINATARIO[p.estado_destinatario] ?? p.estado_destinatario})`)
        .join(', ');
      throw new ConflictError({
        code: 'CIERRE_PREMATURO_BLOQUEADO',
        message: 'No es posible finalizar la comunicación institucional mientras existan entregas principales en trámite o pendientes de conformidad.',
        detail: `Entregas principales pendientes: ${detallesPendientes}.`,
      });
    }

    // Verificar si existen ítems con saldo pendiente sin justificación
    const itemsPendientesRes = await client.query<{
      item_id: string;
      numero_item: number;
      cantidad_solicitada: string;
      total_atendido: string;
    }>(
      `SELECT it.item_id::text, it.numero_item, it.cantidad_solicitada::text,
              COALESCE(SUM(iat.cantidad_atendida), 0)::text AS total_atendido
         FROM sigd_doc.documento_item_solicitud it
    LEFT JOIN sigd_doc.comunicacion_item_atencion iat ON iat.item_id = it.item_id
        WHERE it.documento_id = $1::uuid
          AND it.version_documento = $2::int
        GROUP BY it.item_id, it.numero_item, it.cantidad_solicitada
       HAVING COALESCE(SUM(iat.cantidad_atendida), 0) < it.cantidad_solicitada`,
      [com.documento_id, com.version_documento],
    );

    // Si hay ítems sin atender, solo se permite cierre si hubo un cierre desfavorable justificado
    if (itemsPendientesRes.rows.length > 0) {
      const tieneCierreDesfavorable = entregasRes.rows.some((e) => e.estado_destinatario === 'CERRADO_DESFAVORABLE');
      if (!tieneCierreDesfavorable) {
        throw new ConflictError({
          code: 'CIERRE_PREMATURO_BLOQUEADO',
          message: 'No es posible finalizar la comunicación mientras existan bienes o materiales solicitados con saldo pendiente de atención o justificación formal.',
          detail: `Ítems con saldo pendiente: N.° ${itemsPendientesRes.rows.map((i) => i.numero_item).join(', ')}.`,
        });
      }
    }

    // Registrar actuación WORM
    const detalleCierre = input.motivo?.trim() || 'Cierre formal de comunicación institucional con actuaciones obligatorias completadas.';
    const actRes = await client.query<{ actuacion_id: string; creado_en: Date }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, tipo_actuacion, estado_anterior, estado_nuevo,
         actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, 'COMUNICACION_FINALIZADA', $2, 'FINALIZADA',
         $3::uuid, $4, $5,
         $6::uuid, $7, $8::jsonb
       ) RETURNING actuacion_id::text, creado_en`,
      [
        comunicacionId,
        com.estado_comunicacion,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        actor.areaActivaId,
        detalleCierre,
        JSON.stringify({
          idempotencyKey: input.idempotencyKey ?? null,
          motivo: input.motivo ?? null,
        }),
      ],
    );
    const actuacionId = actRes.rows[0].actuacion_id;
    const finalizadaEn = actRes.rows[0].creado_en;

    // Actualizar sigd_doc.comunicacion_institucional
    // Importante: No tocar ningún expediente ni tabla de TramiCore / RutaDoc
    await client.query(
      `UPDATE sigd_doc.comunicacion_institucional
          SET estado_comunicacion = 'FINALIZADA',
              finalizada_por_usuario_id = $1::uuid,
              finalizada_en = now(),
              actualizado_en = now()
        WHERE comunicacion_id = $2::uuid`,
      [actor.usuarioId, comunicacionId],
    );

    await client.query('COMMIT');

    return {
      comunicacionId,
      estadoComunicacion: 'FINALIZADA',
      estadoComunicacionEtiqueta: ETIQUETAS_NATURALES_ESTADO_COMUNICACION.FINALIZADA,
      actuacionId,
      finalizadaEn: finalizadaEn.toISOString(),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ============================================================================
// 4. Cierre de entrega para conocimiento (copias / informativas)
// ============================================================================

export async function cerrarConocimientoEntrega(
  pool: Pool,
  entregaId: string,
  inputRaw: unknown,
  actorResuelto: ActorResueltoEnriquecido,
): Promise<{
  entregaId: string;
  comunicacionId: string;
  estadoDestinatario: EstadoDestinatario;
  estadoDestinatarioEtiqueta: string;
  actuacionId: string;
  reutilizadoPorIdempotencia?: boolean;
}> {
  if (!z.string().uuid().safeParse(entregaId).success) {
    throw new ValidationError({ invalidParams: [{ name: 'entregaId', reason: 'UUID de entrega inválido.' }] });
  }

  const parsed = cerrarConocimientoSchema.safeParse(inputRaw);
  if (!parsed.success) {
    throw new ValidationError({
      message: 'Los parámetros de cierre de conocimiento son inválidos.',
      invalidParams: parsed.error.issues.map((i) => ({
        name: i.path.join('.') || 'body',
        reason: i.message,
      })),
    });
  }
  const input = parsed.data;
  const { actor, nombreCompleto } = actorResuelto;
  const cargoSnapshot = actor.cargoNombre ?? actor.cargoCodigo ?? 'Personal Autorizado';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const lockRes = await client.query<{
      entrega_id: string;
      comunicacion_id: string;
      area_destino_id: string;
      usuario_destino_id: string | null;
      es_envio_nominado: boolean;
      rol_destinatario: string;
      finalidad: string;
      estado_destinatario: EstadoDestinatario;
      version_concurrencia: number;
    }>(
      `SELECT cd.entrega_id::text, cd.comunicacion_id::text, cd.area_destino_id::text,
              cd.usuario_destino_id::text, cd.es_envio_nominado, cd.rol_destinatario,
              cd.finalidad, cd.estado_destinatario, cd.version_concurrencia
         FROM sigd_doc.comunicacion_destinatario cd
        WHERE cd.entrega_id = $1::uuid
          FOR UPDATE`,
      [entregaId],
    );

    if (lockRes.rows.length === 0) {
      throw new NotFoundError({ message: 'Entrega de comunicación institucional no encontrada.' });
    }
    const entrega = lockRes.rows[0];

    const esDestinoAutorizado =
      (actor.areaActivaId !== null && actor.areaActivaId === entrega.area_destino_id) ||
      (entrega.es_envio_nominado && entrega.usuario_destino_id === actor.usuarioId);

    if (!esDestinoAutorizado) {
      throw new ForbiddenError({
        message: 'No tiene facultades para gestionar esta entrega institucional.',
      });
    }

    if (entrega.rol_destinatario !== 'COPIA' && entrega.finalidad !== 'PARA_CONOCIMIENTO') {
      throw new ConflictError({
        code: 'CIERRE_CONOCIMIENTO_NO_APLICABLE',
        message: 'Solo las entregas en copia o con finalidad para conocimiento pueden cerrarse por esta vía.',
      });
    }

    if (entrega.estado_destinatario === 'CERRADO_CONOCIMIENTO') {
      await client.query('COMMIT');
      return {
        entregaId,
        comunicacionId: entrega.comunicacion_id,
        estadoDestinatario: 'CERRADO_CONOCIMIENTO',
        estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.CERRADO_CONOCIMIENTO,
        actuacionId: '',
        reutilizadoPorIdempotencia: true,
      };
    }

    const actRes = await client.query<{ actuacion_id: string }>(
      `INSERT INTO sigd_doc.comunicacion_actuacion (
         comunicacion_id, entrega_id, tipo_actuacion, estado_anterior, estado_nuevo,
         actor_usuario_id, actor_nombre_snapshot, actor_cargo_snapshot,
         actor_area_id, detalle, metadatos
       ) VALUES (
         $1::uuid, $2::uuid, 'CIERRE_CONOCIMIENTO', $3, 'CERRADO_CONOCIMIENTO',
         $4::uuid, $5, $6,
         $7::uuid, $8, $9::jsonb
       ) RETURNING actuacion_id::text`,
      [
        entrega.comunicacion_id,
        entregaId,
        entrega.estado_destinatario,
        actor.usuarioId,
        nombreCompleto,
        cargoSnapshot,
        actor.areaActivaId,
        input.observacion?.trim() || 'Toma de conocimiento institucional confirmada.',
        JSON.stringify({ idempotencyKey: input.idempotencyKey ?? null }),
      ],
    );

    await client.query(
      `UPDATE sigd_doc.comunicacion_destinatario
          SET estado_destinatario = 'CERRADO_CONOCIMIENTO',
              cerrado_en = now(),
              recibido_en = COALESCE(recibido_en, now()),
              recibido_por_usuario_id = COALESCE(recibido_por_usuario_id, $2::uuid),
              recibido_por_nombre_snapshot = COALESCE(recibido_por_nombre_snapshot, $3),
              recibido_por_cargo_snapshot = COALESCE(recibido_por_cargo_snapshot, $4),
              version_concurrencia = version_concurrencia + 1,
              actualizado_en = now()
        WHERE entrega_id = $1::uuid`,
      [entregaId, actor.usuarioId, nombreCompleto, cargoSnapshot],
    );

    await client.query('COMMIT');

    return {
      entregaId,
      comunicacionId: entrega.comunicacion_id,
      estadoDestinatario: 'CERRADO_CONOCIMIENTO',
      estadoDestinatarioEtiqueta: ETIQUETAS_NATURALES_ESTADO_DESTINATARIO.CERRADO_CONOCIMIENTO,
      actuacionId: actRes.rows[0].actuacion_id,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
