import { z } from 'zod';
import { esIdExpediente } from './rutadoc.cursor.js';
import { ESTADOS_RUTADOC } from './rutadoc.fsm.js';
import { ESTADOS_POR_PESTANA } from './rutadoc.types.js';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (valor) => !Number.isNaN(Date.parse(`${valor}T00:00:00.000Z`)) &&
    new Date(`${valor}T00:00:00.000Z`).toISOString().slice(0, 10) === valor,
  'Fecha calendario inválida.',
);

export const filtrosSchema = z.object({
  pestana: z.union([
    z.enum(Object.keys(ESTADOS_POR_PESTANA) as [keyof typeof ESTADOS_POR_PESTANA, ...Array<keyof typeof ESTADOS_POR_PESTANA>]),
    z.literal('TODOS'),
  ]),
  cursor: z.string().min(1).max(1024).optional(),
  limite: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(100)).default('20'),
  terminoBusqueda: z.string().trim().min(1).max(100).optional(),
  areaId: z.union([
    z.string().uuid(),
    z.enum(['SIN_AREA', 'SIN_CLASIFICAR', 'SIN_UNIDAD', 'TODAS', 'ALL']),
  ]).optional(),
  fechaDesde: fecha.optional(),
  fechaHasta: fecha.optional(),
  anio: z.coerce.number().int().min(2000).max(2100).optional(),
  codigoSerie: z.string().regex(/^[A-Z0-9._-]{1,60}$/).optional(),
  estadosActuales: z.string().transform((valor) => valor.split(',')).pipe(
    z.array(z.enum(ESTADOS_RUTADOC)).min(1).max(ESTADOS_RUTADOC.length),
  ).optional(),
}).strict().superRefine((valor, ctx) => {
  if (valor.anio !== undefined && (valor.fechaDesde || valor.fechaHasta)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['anio'],
      message: 'Use anio o fechaDesde/fechaHasta, no ambos.',
    });
  }
  if (valor.fechaDesde && valor.fechaHasta && valor.fechaDesde > valor.fechaHasta) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fechaHasta'], message: 'Debe ser igual o posterior a fechaDesde.' });
  }
}).transform(({ anio, ...resto }) => (
  anio !== undefined
    ? { ...resto, fechaDesde: `${anio}-01-01`, fechaHasta: `${anio}-12-31` }
    : resto
));

export const idSchema = z.string().refine(esIdExpediente, 'ID de expediente inválido.');
