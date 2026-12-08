import { z } from 'zod';
import { contieneHtmlInseguro } from './documentoContenido.schema.js';

export const ESTADOS_REMISION_OFICIO = [
  'NO_PREPARADA',
  'PREPARADA_INTERNA',
  'PREPARADA_EXTERNA',
] as const;

export type EstadoRemisionOficio = (typeof ESTADOS_REMISION_OFICIO)[number];

export const TIPOS_DESTINATARIO_OFICIO = ['INTERNO', 'EXTERNO'] as const;
export type TipoDestinatarioOficio = (typeof TIPOS_DESTINATARIO_OFICIO)[number];

export const CANALES_REMISION_PREVISTOS = [
  'CASILLA_INTERNA',
  'MESA_PARTES_EXTERNA',
  'CORREO_INSTITUCIONAL_PENDIENTE',
  'COURIER_FISICO',
] as const;
export type CanalRemisionPrevisto = (typeof CANALES_REMISION_PREVISTOS)[number];

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const oficioAnexoSchema = z.object({
  descripcion: z
    .string()
    .trim()
    .min(2, { message: 'La descripción del anexo debe tener al menos 2 caracteres.' })
    .max(250, { message: 'La descripción del anexo no puede exceder 250 caracteres.' }),
  referencia: z.string().trim().max(120).optional().nullable(),
});

export type OficioAnexoDto = z.infer<typeof oficioAnexoSchema>;

export const oficioReferenciaDocSchema = z.object({
  tipo: z.string().trim().max(60).optional().nullable(),
  numero: z
    .string()
    .trim()
    .min(2, { message: 'El número o código de referencia documental debe tener al menos 2 caracteres.' })
    .max(120, { message: 'La referencia documental no puede exceder 120 caracteres.' }),
  documento_interno_id: z
    .string()
    .regex(uuidRegex, { message: 'El documento_interno_id de referencia debe ser UUID válido.' })
    .optional()
    .nullable(),
  descripcion: z.string().trim().max(220).optional().nullable(),
});

export type OficioReferenciaDocDto = z.infer<typeof oficioReferenciaDocSchema>;

export const datosOficioSchema = z
  .object({
    tipo_destinatario: z.enum(TIPOS_DESTINATARIO_OFICIO).default('EXTERNO'),
    destinatario_entidad: z.string().trim().max(250).optional().nullable(),
    destinatario_direccion: z.string().trim().max(250).optional().nullable(),
    anexos: z.array(oficioAnexoSchema).max(30).optional().default([]),
    referencias_documentales: z.array(oficioReferenciaDocSchema).max(20).optional().default([]),
    fecha_documento: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha del oficio debe tener formato YYYY-MM-DD.' })
      .optional()
      .nullable(),
  })
  .superRefine((val, ctx) => {
    const campos = [
      ['destinatario_entidad', val.destinatario_entidad],
      ['destinatario_direccion', val.destinatario_direccion],
    ] as const;
    for (const [nombre, texto] of campos) {
      if (contieneHtmlInseguro(texto)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [nombre],
          message: `El campo ${nombre} contiene contenido HTML/script no permitido.`,
        });
      }
    }
    for (let i = 0; i < (val.anexos?.length ?? 0); i += 1) {
      const an = val.anexos[i];
      if (contieneHtmlInseguro(an.descripcion) || contieneHtmlInseguro(an.referencia)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['anexos', i],
          message: 'Los anexos no pueden contener HTML o scripts inseguros.',
        });
      }
    }
    for (let i = 0; i < (val.referencias_documentales?.length ?? 0); i += 1) {
      const rf = val.referencias_documentales[i];
      if (
        contieneHtmlInseguro(rf.tipo) ||
        contieneHtmlInseguro(rf.numero) ||
        contieneHtmlInseguro(rf.descripcion)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['referencias_documentales', i],
          message: 'Las referencias documentales no pueden contener HTML o scripts inseguros.',
        });
      }
    }
  });

export type DatosOficioDto = z.infer<typeof datosOficioSchema>;

export const enviarRevisionOficioSchema = z
  .object({
    observacion: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const devolverBorradorOficioSchema = z
  .object({
    observacion: z
      .string()
      .trim()
      .min(5, { message: 'Debe indicar el motivo o indicación de corrección (mínimo 5 caracteres).' })
      .max(600),
  })
  .strict();

export const prepararFirmaLabOficioSchema = z
  .object({
    confirmar_numeracion: z.literal(true, {
      message: 'Debe confirmar la generación del correlativo provisional de laboratorio.',
    }),
    sha256_esperado: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{64}$/)
      .optional()
      .nullable(),
    clave_idempotencia: z.string().trim().min(8).max(100).optional(),
  })
  .strict();

export const emitirLaboratorioOficioSchema = z
  .object({
    confirmar_emision_laboratorio: z.literal(true, {
      message: 'Debe confirmar explícitamente que se trata de una emisión sintética exclusiva de sigd_lab.',
    }),
    sha256_esperado: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{64}$/)
      .optional()
      .nullable(),
    clave_idempotencia: z.string().trim().min(8).max(100).optional(),
    observacion: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const prepararRemisionOficioSchema = z
  .object({
    estado_remision: z.enum(['PREPARADA_INTERNA', 'PREPARADA_EXTERNA']),
    canal_remision_previsto: z.enum(CANALES_REMISION_PREVISTOS),
    observacion_remision: z.string().trim().max(500).optional().nullable(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (contieneHtmlInseguro(val.observacion_remision)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['observacion_remision'],
        message: 'La observación de remisión contiene contenido inseguro.',
      });
    }
  });

export interface OficioDetalleDto {
  codigo_trazabilidad: string;
  tipo_destinatario: TipoDestinatarioOficio;
  destinatario_entidad: string | null;
  destinatario_cargo: string | null;
  destinatario_nombre: string | null;
  destinatario_direccion: string | null;
  anexos: OficioAnexoDto[];
  referencias_documentales: OficioReferenciaDocDto[];
  fecha_documento: string;
  version_documental: number;
  es_solo_laboratorio: boolean;
  emision_sintetica_lab: boolean;
  autoridad_confirmada_oficial: boolean;
  estado_remision: EstadoRemisionOficio;
  canal_remision_previsto: string | null;
  observacion_remision: string | null;
  remision_preparada_por: string | null;
  remision_preparada_en: string | null;
  revisado_por: string | null;
  revisado_en: string | null;
  observacion_revision: string | null;
}

export interface OficioHistorialItemDto {
  historial_id: string;
  version_documental: number;
  tipo_evento: string;
  estado_anterior: string | null;
  estado_posterior: string;
  actor_usuario_id: string | null;
  actor_nombre: string | null;
  area_actor_id: string | null;
  area_actor_codigo: string | null;
  sha256_pdf: string | null;
  snapshot_datos: Record<string, unknown>;
  detalle: string | null;
  creado_en: string;
}

export interface CapacidadesOficioActorDto {
  area_id: string;
  area_codigo: string;
  puede_redactar: boolean;
  puede_enviar_revision: boolean;
  puede_preparar_firma_lab: boolean;
  puede_emitir_sintetico_lab: boolean;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  autoridad_oficial_confirmada: false;
  motivo_bloqueo_oficial: string;
  motivo_bloqueo_emision_lab: string | null;
}

export const CLAVES_AUTOPRIVILEGIO_PROHIBIDAS = new Set([
  'autoridad_confirmada_oficial',
  'aprobado_oficial',
  'roles_permitidos',
  'facultaFirma',
  'facultaPrepararFirma',
  'puede_firmar_oficial',
  'puede_emitir_oficial',
  'firma_habilitada_oficial',
]);

export function contieneAutoOtorgamientoPrivilegios(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  for (const key of Object.keys(payload as Record<string, unknown>)) {
    if (CLAVES_AUTOPRIVILEGIO_PROHIBIDAS.has(key)) {
      return true;
    }
  }
  return false;
}
