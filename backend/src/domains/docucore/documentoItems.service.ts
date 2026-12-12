import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { itemSolicitudSchema, type ItemSolicitudInput } from './comunicacion.types.js';

type Conexion = Pool | PoolClient;

export const MAX_ITEMS_POR_DOCUMENTO = 100;

export interface ItemSolicitudDTO {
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
}

export const listaItemsSolicitudSchema = z
  .array(itemSolicitudSchema)
  .max(MAX_ITEMS_POR_DOCUMENTO, `Máximo ${MAX_ITEMS_POR_DOCUMENTO} ítems por documento.`);

const ESTADOS_EDITABLES_ITEMS = new Set([
  'ELABORACION',
  'BORRADOR',
  'EN_REVISION',
  'OBSERVADO',
  'CORREGIDO',
  'APROBADO',
]);

export function validarListaItemsSolicitud(itemsRaw: unknown): ItemSolicitudInput[] {
  const parsed = listaItemsSolicitudSchema.safeParse(itemsRaw);
  if (!parsed.success) {
    throw new ValidationError({
      message: 'Los ítems de solicitud contienen datos inválidos.',
      invalidParams: parsed.error.issues.map((i) => ({
        name: i.path.join('.') || 'items',
        reason: i.message,
      })),
    });
  }
  const vistos = new Set<number>();
  for (const it of parsed.data) {
    if (vistos.has(it.numeroItem)) {
      throw new ValidationError({
        message: `Número de ítem duplicado: ${it.numeroItem}.`,
        invalidParams: [{ name: 'numeroItem', reason: `El ítem ${it.numeroItem} está repetido.` }],
      });
    }
    vistos.add(it.numeroItem);
  }
  return [...parsed.data].sort((a, b) => a.numeroItem - b.numeroItem);
}

export async function listarItemsSolicitudDocumento(
  db: Conexion,
  documentoId: string,
  versionDocumento?: number | null,
): Promise<ItemSolicitudDTO[]> {
  const res = await db.query<{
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
        AND ($2::int IS NULL OR version_documento = $2::int)
      ORDER BY numero_item ASC`,
    [documentoId, versionDocumento ?? null],
  );

  return res.rows.map((r) => ({
    itemId: r.item_id,
    documentoId: r.documento_id,
    versionDocumento: Number(r.version_documento),
    numeroItem: Number(r.numero_item),
    codigoBien: r.codigo_bien,
    descripcion: r.descripcion,
    unidadMedida: r.unidad_medida,
    cantidadSolicitada: Number(r.cantidad_solicitada),
    justificacion: r.justificacion,
    observaciones: r.observaciones,
    creadoEn: r.creado_en.toISOString(),
  }));
}

/**
 * Reemplaza el conjunto de ítems editables para la versión vigente de un documento.
 * Bloqueado automáticamente si el documento ya fue preparado para firma, confirmado, firmado o enviado.
 */
export async function reemplazarItemsSolicitudDocumento(
  db: Conexion,
  documentoId: string,
  itemsRaw: unknown,
): Promise<ItemSolicitudDTO[]> {
  const items = validarListaItemsSolicitud(itemsRaw);

  const docRes = await db.query<{
    estado: string;
    version: number;
    tiene_envio: boolean;
  }>(
    `SELECT d.estado,
            d.version,
            EXISTS (
              SELECT 1 FROM sigd_doc.comunicacion_institucional ci
               WHERE ci.documento_id = d.documento_id AND ci.version_documento = d.version
            ) AS tiene_envio
       FROM sigd_doc.documento_institucional d
      WHERE d.documento_id = $1::uuid
      LIMIT 1`,
    [documentoId],
  );
  if (docRes.rows.length !== 1) {
    throw new NotFoundError({ message: 'Documento institucional no encontrado.' });
  }
  const doc = docRes.rows[0];
  if (!ESTADOS_EDITABLES_ITEMS.has(doc.estado) || doc.tiene_envio) {
    throw new ConflictError({
      code: 'ITEMS_DOCUMENTO_INMUTABLES',
      message: 'Los ítems solicitados no pueden modificarse una vez preparado, confirmado, firmado o enviado el documento.',
    });
  }

  try {
    await db.query(
      `DELETE FROM sigd_doc.documento_item_solicitud
        WHERE documento_id = $1::uuid
          AND version_documento = $2`,
      [documentoId, doc.version],
    );

    const insertados: ItemSolicitudDTO[] = [];
    for (const it of items) {
      const ins = await db.query<{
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
        `INSERT INTO sigd_doc.documento_item_solicitud (
           documento_id, version_documento, numero_item, codigo_bien,
           descripcion, unidad_medida, cantidad_solicitada, justificacion, observaciones
         )
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING item_id::text, documento_id::text, version_documento, numero_item,
                   codigo_bien, descripcion, unidad_medida, cantidad_solicitada::text,
                   justificacion, observaciones, creado_en`,
        [
          documentoId,
          doc.version,
          it.numeroItem,
          it.codigoBien?.trim() || null,
          it.descripcion.trim(),
          it.unidadMedida.trim(),
          it.cantidadSolicitada,
          it.justificacion.trim(),
          it.observaciones?.trim() || null,
        ],
      );
      const r = ins.rows[0];
      insertados.push({
        itemId: r.item_id,
        documentoId: r.documento_id,
        versionDocumento: Number(r.version_documento),
        numeroItem: Number(r.numero_item),
        codigoBien: r.codigo_bien,
        descripcion: r.descripcion,
        unidadMedida: r.unidad_medida,
        cantidadSolicitada: Number(r.cantidad_solicitada),
        justificacion: r.justificacion,
        observaciones: r.observaciones,
        creadoEn: r.creado_en.toISOString(),
      });
    }
    return insertados;
  } catch (err) {
    const pgErr = err as { message?: string };
    if (pgErr?.message?.includes('inmutables')) {
      throw new ConflictError({
        code: 'ITEMS_DOCUMENTO_INMUTABLES',
        message: 'Los ítems solicitados son inmutables tras la preparación, firma o envío del documento.',
      });
    }
    throw err;
  }
}
