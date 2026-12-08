import { z } from 'zod';
import { contieneHtmlInseguro } from './documentoContenido.schema.js';
import { contieneAutoOtorgamientoPrivilegios } from './oficiosInstitucionales.types.js';

export const SUBTIPOS_CONSTANCIA = [
  'NO_ADEUDAR',
  'ESTUDIOS',
  'EGRESADO',
  'OTRA',
] as const;
export type SubtipoConstancia = (typeof SUBTIPOS_CONSTANCIA)[number];

export const ESTADOS_CONSTANCIA = [
  'BORRADOR',
  'PENDIENTE_VERIFICACION',
  'VERIFICACION_INCOMPLETA',
  'VERIFICACION_COMPLETA',
  'PENDIENTE_AUTORIZACION',
  'ANULADO',
] as const;
export type EstadoConstancia = (typeof ESTADOS_CONSTANCIA)[number];

export const CODIGOS_DEPENDENCIA_CONSTANCIA = [
  'TESORERIA_FINANCIERA',
  'BIBLIOTECA',
  'LABORATORIOS_TALLERES',
  'VALIDACION_FINAL_DIRECCION',
  'VALIDACION_UNIDAD_RESPONSABLE',
] as const;
export type CodigoDependenciaConstancia = (typeof CODIGOS_DEPENDENCIA_CONSTANCIA)[number];

export const ESTADOS_VERIFICACION_AREA = [
  'PENDIENTE',
  'NO_INTEGRADA',
  'CONFORME',
  'CON_OBSERVACION',
  'NO_CONFORME',
] as const;
export type EstadoVerificacionArea = (typeof ESTADOS_VERIFICACION_AREA)[number];

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const constanciaEvidenciaSchema = z.object({
  tipo: z.string().trim().min(2).max(60),
  referencia: z.string().trim().min(2).max(200),
  descripcion: z.string().trim().max(300).optional().nullable(),
  documento_adjunto_id: z
    .string()
    .regex(uuidRegex, { message: 'El documento_adjunto_id debe ser un UUID válido.' })
    .optional()
    .nullable(),
});

export type ConstanciaEvidenciaDto = z.infer<typeof constanciaEvidenciaSchema>;

const datosConstanciaBaseObject = z.object({
  subtipo_constancia: z.enum(SUBTIPOS_CONSTANCIA).default('NO_ADEUDAR'),
  solicitante_persona_id: z
    .string()
    .regex(uuidRegex, { message: 'El solicitante_persona_id debe ser UUID válido.' })
    .optional()
    .nullable(),
  solicitante_nombre: z
    .string()
    .trim()
    .min(2, { message: 'El nombre del solicitante es obligatorio (mínimo 2 caracteres).' })
    .max(220),
  solicitante_tipo_doc: z.string().trim().min(2).max(30).default('DNI'),
  solicitante_num_doc: z
    .string()
    .trim()
    .min(4, { message: 'El documento de identidad debe tener al menos 4 caracteres.' })
    .max(30)
    .regex(/^[A-Za-z0-9-]+$/, {
      message: 'El documento de identidad solo admite letras, números y guiones.',
    }),
  programa_estudio_id: z
    .string()
    .regex(uuidRegex, { message: 'El programa_estudio_id debe ser UUID válido.' })
    .optional()
    .nullable(),
  programa_estudio_nombre: z.string().trim().max(200).optional().nullable(),
  motivo: z
    .string()
    .trim()
    .min(4, { message: 'Debe precisar el motivo de la constancia (mínimo 4 caracteres).' })
    .max(1000),
  fecha_documento: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, {
      message: 'La fecha de la constancia debe tener formato YYYY-MM-DD.',
    })
    .optional()
    .nullable(),
  autoridad_validadora_area_id: z
    .string()
    .regex(uuidRegex, { message: 'La autoridad_validadora_area_id debe ser UUID válido.' })
    .optional()
    .nullable(),
  autoridad_validadora_cargo: z
    .string()
    .trim()
    .max(180)
    .optional()
    .nullable(),
  codigo_procedimiento_tupa: z.string().trim().max(40).optional().nullable(),
  evidencias_adjuntas: z.array(constanciaEvidenciaSchema).max(20).optional().default([]),
});

function validarSeguridadDatosConstancia(
  val: Partial<z.infer<typeof datosConstanciaBaseObject>>,
  ctx: z.RefinementCtx,
): void {
  const camposTexto = [
    ['solicitante_nombre', val.solicitante_nombre],
    ['solicitante_tipo_doc', val.solicitante_tipo_doc],
    ['programa_estudio_nombre', val.programa_estudio_nombre],
    ['motivo', val.motivo],
    ['autoridad_validadora_cargo', val.autoridad_validadora_cargo],
    ['codigo_procedimiento_tupa', val.codigo_procedimiento_tupa],
  ] as const;

  for (const [nombre, texto] of camposTexto) {
    if (contieneHtmlInseguro(texto)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [nombre],
        message: `El campo ${nombre} contiene HTML o scripts no permitidos.`,
      });
    }
  }

  for (let i = 0; i < (val.evidencias_adjuntas?.length ?? 0); i += 1) {
    const ev = val.evidencias_adjuntas![i];
    if (
      contieneHtmlInseguro(ev.tipo) ||
      contieneHtmlInseguro(ev.referencia) ||
      contieneHtmlInseguro(ev.descripcion)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['evidencias_adjuntas', i],
        message: 'Las evidencias adjuntas no pueden contener HTML o scripts inseguros.',
      });
    }
  }
}

export const datosConstanciaSchema = datosConstanciaBaseObject.superRefine((val, ctx) => {
  validarSeguridadDatosConstancia(val, ctx);
});

export const datosConstanciaVistaPreviaSchema = z
  .object({
    subtipo_constancia: z.enum(SUBTIPOS_CONSTANCIA).optional(),
    solicitante_persona_id: z.string().trim().max(60).optional().nullable(),
    solicitante_nombre: z.string().trim().max(220).optional(),
    solicitante_tipo_doc: z.string().trim().max(30).optional(),
    solicitante_num_doc: z.string().trim().max(30).optional(),
    programa_estudio_id: z.string().trim().max(60).optional().nullable(),
    programa_estudio_nombre: z.string().trim().max(200).optional().nullable(),
    motivo: z.string().trim().max(1000).optional(),
    fecha_documento: z.string().trim().max(20).optional().nullable(),
    autoridad_validadora_area_id: z.string().trim().max(60).optional().nullable(),
    autoridad_validadora_cargo: z.string().trim().max(180).optional().nullable(),
    codigo_procedimiento_tupa: z.string().trim().max(40).optional().nullable(),
    evidencias_adjuntas: z.array(constanciaEvidenciaSchema).max(20).optional(),
  })
  .superRefine((val, ctx) => {
    validarSeguridadDatosConstancia(val, ctx);
  });

export type DatosConstanciaDto = z.infer<typeof datosConstanciaSchema>;

export const solicitarVerificacionConstanciaSchema = z
  .object({
    observacion: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const devolverBorradorConstanciaSchema = z
  .object({
    observacion: z
      .string()
      .trim()
      .min(5, { message: 'Debe indicar el motivo de devolución a borrador (mínimo 5 caracteres).' })
      .max(600),
  })
  .strict();

export const registrarVerificacionAreaSchema = z
  .object({
    estado_verificacion: z.enum(['CONFORME', 'CON_OBSERVACION', 'NO_CONFORME']),
    resultado_detalle: z
      .string()
      .trim()
      .min(5, { message: 'Debe detallar el resultado de la verificación (mínimo 5 caracteres).' })
      .max(1200),
    evidencia_tipo: z
      .string()
      .trim()
      .min(2, { message: 'Debe indicar el tipo de evidencia utilizada.' })
      .max(60),
    evidencia_referencia: z
      .string()
      .trim()
      .min(2, { message: 'Debe indicar la referencia o sustento documental de la verificación.' })
      .max(250),
    documento_adjunto_id: z
      .string()
      .regex(uuidRegex, { message: 'El documento_adjunto_id debe ser un UUID válido.' })
      .optional()
      .nullable(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      contieneHtmlInseguro(val.resultado_detalle) ||
      contieneHtmlInseguro(val.evidencia_tipo) ||
      contieneHtmlInseguro(val.evidencia_referencia)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['resultado_detalle'],
        message: 'La verificación contiene HTML o scripts no permitidos.',
      });
    }
  });

export type RegistrarVerificacionAreaDto = z.infer<typeof registrarVerificacionAreaSchema>;

export const solicitarAutorizacionConstanciaSchema = z
  .object({
    observacion: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const intentarEmisionOficialConstanciaSchema = z
  .object({
    observacion: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export interface ConsultaTesoreriaConstanciaDto {
  fuente_consultada: 'sigd_tra.orden_pago';
  consultado_en: string;
  expediente_id: string | null;
  expediente_cut: string | null;
  pago_tupa_confirmado: boolean;
  total_ordenes_relacionadas: number;
  ordenes_pagadas: number;
  ordenes_pendientes: number;
  ultimo_recibo: string | null;
  ultimo_monto_soles: number | null;
  acreditacion_suficiente_no_adeudar: false;
  advertencia_honesta: string;
}

export interface ConstanciaVerificacionAreaDto {
  verificacion_id: string;
  documento_interno_id: string;
  codigo_dependencia: string;
  nombre_dependencia: string;
  area_competente_id: string | null;
  area_competente_codigo: string | null;
  area_competente_nombre: string | null;
  fuente_integrada: boolean;
  estado_verificacion: EstadoVerificacionArea;
  resultado_detalle: string | null;
  evidencia_tipo: string | null;
  evidencia_referencia: string | null;
  documento_adjunto_id: string | null;
  responsable_usuario_id: string | null;
  responsable_nombre: string | null;
  verificado_en: string | null;
  orden: number;
  actor_puede_verificar: boolean;
  motivo_restriccion_verificacion: string | null;
}

export interface ConstanciaHistorialItemDto {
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
  detalle: string | null;
  creado_en: string;
}

export interface ConstanciaDetalleDto {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  subtipo_constancia: SubtipoConstancia;
  estado_constancia: EstadoConstancia;
  solicitante_persona_id: string | null;
  solicitante_nombre: string;
  solicitante_tipo_doc: string;
  solicitante_num_doc: string;
  programa_estudio_id: string | null;
  programa_estudio_nombre: string | null;
  motivo: string;
  fecha_documento: string;
  autoridad_validadora_area_id: string | null;
  autoridad_validadora_area_codigo: string | null;
  autoridad_validadora_area_nombre: string | null;
  autoridad_validadora_cargo: string;
  codigo_procedimiento_tupa: string | null;
  evidencias_adjuntas: ConstanciaEvidenciaDto[];
  consulta_tesoreria_resumen: ConsultaTesoreriaConstanciaDto | null;
  version_documental: number;
  es_solo_laboratorio: boolean;
  autoridad_confirmada_oficial: boolean;
  motivo_bloqueo_emision: string | null;
  motivos_bloqueo: string[];
  dependencias_pendientes: string[];
  fuentes_faltantes: string[];
  verificaciones: ConstanciaVerificacionAreaDto[];
  actualizado_en: string;
}

export interface CapacidadesConstanciaActorDto {
  area_id: string | null;
  area_codigo: string | null;
  puede_redactar: boolean;
  puede_solicitar_verificacion: boolean;
  puede_autorizar_oficial: false;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  motivo_bloqueo_emision_oficial: string;
}

export { contieneAutoOtorgamientoPrivilegios };
