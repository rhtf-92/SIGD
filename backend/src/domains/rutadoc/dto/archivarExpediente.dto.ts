import { z } from 'zod';

const REGEX_UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const ArchivarExpedienteSchema = z.object({
  estante: z.string().min(1, 'El estante es obligatorio'),
  balda: z.string().min(1, 'La balda es obligatoria'),
  caja: z.string().min(1, 'La caja es obligatoria'),
  observaciones: z.string().optional(),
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
