import { z } from 'zod';

export const ESTADOS_ORDEN_PAGO = [
  'EXONERADO',
  'PENDIENTE_PAGO',
  'EN_VERIFICACION',
  'VALIDADO',
  'RECHAZADO',
  'ANULADO',
] as const;

export type EstadoOrdenPago = (typeof ESTADOS_ORDEN_PAGO)[number];

export const uuidParamSchema = z.string().trim().uuid('El identificador debe ser un UUID válido.');

export const cutParamSchema = z
  .string()
  .trim()
  .min(5, 'El código CUT debe tener al menos 5 caracteres.')
  .max(30, 'El código CUT no puede superar los 30 caracteres.')
  .transform((v) => v.toUpperCase());

export const codigoMedioPagoSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z0-9_]{2,20}$/.test(v), {
    message: 'El código de medio de pago debe tener entre 2 y 20 caracteres alfanuméricos o "_".',
  });

const textoOpcionalNulable = (max: number) =>
  z
    .union([z.string(), z.null()])
    .transform((v) => {
      if (v === null) return null;
      const limpio = v.trim();
      return limpio === '' ? null : limpio;
    })
    .refine((v) => v === null || v.length <= max, {
      message: `No puede superar los ${max} caracteres.`,
    })
    .optional();

export const actualizarMedioPagoSchema = z
  .object({
    nombre: z.string().trim().min(2).max(100).optional(),
    activo: z.boolean().optional(),
    beneficiario: textoOpcionalNulable(180),
    entidadFinanciera: textoOpcionalNulable(120),
    numeroCuentaODestino: textoOpcionalNulable(120),
    instrucciones: textoOpcionalNulable(1000),
    requiereNumeroOperacion: z.boolean().optional(),
    ordenVisual: z.number().int().min(1).max(99).optional(),
  })
  .strict()
  .refine((obj) => Object.values(obj).some((v) => v !== undefined), {
    message: 'Debe enviar al menos un campo para actualizar el medio de pago.',
  });

export const configurarTarifaSchema = z
  .object({
    monto: z.number().min(0, 'El monto no puede ser negativo.').max(99_999_999.99),
    esGratuito: z.boolean().optional(),
    observacion: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
  .superRefine((datos, ctx) => {
    const montoRedondeado = Math.round(datos.monto * 100) / 100;
    if (datos.esGratuito === true && montoRedondeado !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['monto'],
        message: 'Un trámite marcado como gratuito debe tener monto 0.00.',
      });
    }
  });

export const configurarSubdireccionSchema = z
  .object({
    areaId: z.string().uuid('areaId debe ser un UUID válido.').nullable(),
  })
  .strict();

export const validarPagoSchema = z
  .object({
    medioPagoCodigo: codigoMedioPagoSchema,
    numeroComprobante: z
      .string()
      .trim()
      .min(3, 'El número de comprobante debe tener al menos 3 caracteres.')
      .max(80, 'El número de comprobante no puede superar los 80 caracteres.'),
    montoPagado: z.number().min(0, 'El monto pagado no puede ser negativo.').max(99_999_999.99),
    fechaPago: z.string().datetime({ message: 'La fecha de pago debe estar en formato ISO-8601.' }).optional(),
    observacion: z.string().trim().max(300).optional(),
  })
  .strict();

export const registrarComprobantePublicoSchema = z
  .object({
    medioPagoCodigo: codigoMedioPagoSchema,
    numeroComprobante: z
      .string()
      .trim()
      .min(3, 'El número de operación o comprobante debe tener al menos 3 caracteres.')
      .max(80, 'El número de operación o comprobante no puede superar los 80 caracteres.'),
    montoPagado: z.number().min(0, 'El monto pagado no puede ser negativo.').max(99_999_999.99),
    fechaPago: z.string().datetime({ message: 'La fecha de pago debe estar en formato ISO-8601.' }).optional(),
    observacion: z.string().trim().max(300).optional(),
  })
  .strict();

export const rechazarPagoSchema = z
  .object({
    motivo: z
      .string()
      .trim()
      .min(5, 'El motivo de rechazo debe tener al menos 5 caracteres.')
      .max(300, 'El motivo no puede superar los 300 caracteres.'),
  })
  .strict();

export const anularOrdenSchema = z
  .object({
    motivo: z
      .string()
      .trim()
      .min(5, 'El motivo de anulación debe tener al menos 5 caracteres.')
      .max(300, 'El motivo no puede superar los 300 caracteres.'),
  })
  .strict();

export const listarOrdenesQuerySchema = z
  .object({
    estado: z.enum(ESTADOS_ORDEN_PAGO).optional(),
    cut: z.string().trim().max(25).optional(),
    pagina: z.coerce.number().int().min(1).max(10_000).default(1),
    limite: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type ActualizarMedioPagoInput = z.infer<typeof actualizarMedioPagoSchema>;
export type ConfigurarTarifaInput = z.infer<typeof configurarTarifaSchema>;
export type ConfigurarSubdireccionInput = z.infer<typeof configurarSubdireccionSchema>;
export type ValidarPagoInput = z.infer<typeof validarPagoSchema>;
export type RegistrarComprobantePublicoInput = z.infer<typeof registrarComprobantePublicoSchema>;
export type RechazarPagoInput = z.infer<typeof rechazarPagoSchema>;
export type AnularOrdenInput = z.infer<typeof anularOrdenSchema>;
export type ListarOrdenesQueryInput = z.infer<typeof listarOrdenesQuerySchema>;
