import { z } from 'zod';

const REGEX_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const AnexoReferenciaSchema = z.object({
  tipo: z.string().trim().min(1).max(60),
  referencia: z.string().trim().min(1).max(240),
  descripcion: z.string().trim().max(500).optional(),
});

export const RegistrarObservacionInternaSchema = z.object({
  area_destino_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El área destinataria observada debe ser un UUID válido.' }),
  motivo: z
    .string()
    .trim()
    .min(10, { message: 'El motivo de la observación interna debe tener al menos 10 caracteres.' })
    .max(3000),
  documentos_faltantes: z.array(z.string().trim().min(1).max(240)).max(30).default([]),
  anexos_referencias: z.array(AnexoReferenciaSchema).max(30).default([]),
  documento_interno_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El documento de sustento debe ser un UUID válido.' })
    .optional()
    .nullable(),
  version_documental_esperada: z.number().int().positive().optional().nullable(),
  sha256_documento_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, { message: 'El SHA-256 esperado debe tener 64 caracteres hexadecimales.' })
    .optional()
    .nullable(),
  clave_idempotencia: z.string().trim().min(1).max(128).optional(),
});

export const DevolverExpedienteSchema = z.object({
  area_destino_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El área destino de devolución debe ser un UUID válido.' }),
  motivo: z
    .string()
    .trim()
    .min(10, { message: 'El motivo de la devolución controlada debe tener al menos 10 caracteres.' })
    .max(3000),
  observacion_interna_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El identificador de observación interna debe ser un UUID válido.' })
    .optional()
    .nullable(),
  documentos_faltantes: z.array(z.string().trim().min(1).max(240)).max(30).default([]),
  anexos_referencias: z.array(AnexoReferenciaSchema).max(30).default([]),
  documento_interno_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El documento de sustento debe ser un UUID válido.' })
    .optional()
    .nullable(),
  version_documental_esperada: z.number().int().positive().optional().nullable(),
  sha256_documento_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, { message: 'El SHA-256 esperado debe tener 64 caracteres hexadecimales.' })
    .optional()
    .nullable(),
  clave_idempotencia: z.string().trim().min(1).max(128).optional(),
});

export const ResponderObservacionInternaSchema = z.object({
  detalle: z
    .string()
    .trim()
    .min(10, { message: 'La respuesta interna debe detallar la corrección en al menos 10 caracteres.' })
    .max(3000),
  documento_respuesta_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El documento de respuesta debe ser un UUID válido.' })
    .optional()
    .nullable(),
  version_documental_esperada: z.number().int().positive().optional().nullable(),
  sha256_documento_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, { message: 'El SHA-256 esperado debe tener 64 caracteres hexadecimales.' })
    .optional()
    .nullable(),
  anexos: z.array(AnexoReferenciaSchema).max(30).default([]),
  clave_idempotencia: z.string().trim().min(1).max(128).optional(),
});

export const VerificarObservacionInternaSchema = z.object({
  resultado: z.enum(['CONFORME', 'RECHAZAR']),
  detalle: z
    .string()
    .trim()
    .min(5, { message: 'Debe registrar el sustento de la verificación.' })
    .max(2000),
  clave_idempotencia: z.string().trim().min(1).max(128).optional(),
});

export type RegistrarObservacionInternaDTO = z.infer<typeof RegistrarObservacionInternaSchema>;
export type DevolverExpedienteDTO = z.infer<typeof DevolverExpedienteSchema>;
export type ResponderObservacionInternaDTO = z.infer<typeof ResponderObservacionInternaSchema>;
export type VerificarObservacionInternaDTO = z.infer<typeof VerificarObservacionInternaSchema>;
