import { z } from 'zod';

const REGEX_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const ArchivarExpedienteSchema = z.object({
  estante: z.string().trim().min(1).optional(),
  balda: z.string().trim().min(1).optional(),
  caja: z.string().trim().min(1).optional(),
  observaciones: z.string().optional(),
  archivado_automatico: z.boolean().optional(),
  codigo_archivo: z.string().trim().max(80).optional().nullable(),
  serie_codigo: z.string().trim().max(40).optional().nullable(),
  serie_nombre: z.string().trim().max(180).optional().nullable(),
  resumen_historial: z.string().trim().max(500).optional().nullable(),
  documento_interno_id: z
    .string()
    .trim()
    .regex(REGEX_UUID, { message: 'El ID del documento interno de sustento debe ser un UUID válido.' })
    .optional()
    .nullable(),
  version_documental_esperada: z.number().int().positive().optional().nullable(),
  sha256_documento_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, { message: 'El SHA-256 esperado debe tener 64 caracteres hexadecimales.' })
    .optional()
    .nullable(),
});

export type ArchivarExpedienteDTO = z.infer<typeof ArchivarExpedienteSchema>;
