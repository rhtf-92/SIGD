import { z } from 'zod';

export type EstadoRevisionInformeTecnico =
  | 'BORRADOR'
  | 'PENDIENTE_REVISION'
  | 'OBSERVADA'
  | 'REVISION_CONFORME'
  | 'ANULADO';

export const LIMITACION_ACADEMICA_OFICIAL_DEFECTO =
  'No existe integración oficial con el sistema académico (notas, matrículas, créditos y actas de estudios concluidos pendientes de verificación institucional). Este informe técnico no certifica ni fabrica registros académicos.';

export const MOTIVO_BLOQUEO_OFICIAL_INF =
  'Sustento técnico provisional de laboratorio (SIN VALIDEZ OFICIAL): pendiente integración académica oficial y firma digital con DNIe (bloqueada en Bloque 6A-1).';

const REGEX_PATRON_INYECCION =
  /<script\b|<iframe\b|<object\b|<embed\b|javascript:|on\w+\s*=|<!\[CDATA\[/i;

function validarTextoSeguroInforme(texto: string, ctx: z.RefinementCtx, campo: string) {
  if (REGEX_PATRON_INYECCION.test(texto)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [campo],
      message: `El campo '${campo}' contiene secuencias HTML/script no permitidas.`,
    });
  }
}

export const referenciaAnexoInformeSchema = z.object({
  tipo: z.string().trim().min(2).max(40).default('ANEXO'),
  referencia: z.string().trim().min(2, { message: 'La referencia del anexo es obligatoria.' }).max(200),
  descripcion: z.string().trim().max(400).optional().nullable(),
});

export type ReferenciaAnexoInformeDto = z.infer<typeof referenciaAnexoInformeSchema>;

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const datosInformeTecnicoSchema = z
  .object({
    unidad_revision_area_id: z
      .string()
      .regex(uuidRegex, { message: 'La unidad de revisión debe ser un UUID válido.' })
      .optional()
      .nullable(),
    procedimiento_codigo_ref: z.string().trim().max(50).optional().nullable(),
    antecedentes: z
      .string()
      .trim()
      .min(10, { message: 'Los antecedentes deben tener al menos 10 caracteres.' })
      .max(6000),
    documentos_evaluados: z
      .array(z.string().trim().min(2).max(400))
      .min(1, { message: 'Debe detallar al menos un documento o elemento evaluado.' })
      .max(30),
    analisis_tecnico: z
      .string()
      .trim()
      .min(15, { message: 'El análisis técnico debe tener al menos 15 caracteres.' })
      .max(10000),
    observaciones_tecnicas: z.string().trim().max(4000).optional().nullable(),
    conclusiones: z
      .string()
      .trim()
      .min(10, { message: 'Las conclusiones deben tener al menos 10 caracteres.' })
      .max(6000),
    recomendaciones: z
      .array(z.string().trim().min(3).max(600))
      .min(1, { message: 'Debe indicar al menos una recomendación técnica.' })
      .max(20),
    referencias_anexos: z.array(referenciaAnexoInformeSchema).max(20).default([]),
    limitacion_datos_academicos: z.string().trim().max(2000).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    validarTextoSeguroInforme(val.antecedentes, ctx, 'antecedentes');
    validarTextoSeguroInforme(val.analisis_tecnico, ctx, 'analisis_tecnico');
    validarTextoSeguroInforme(val.conclusiones, ctx, 'conclusiones');
    if (val.observaciones_tecnicas) {
      validarTextoSeguroInforme(val.observaciones_tecnicas, ctx, 'observaciones_tecnicas');
    }
    if (val.limitacion_datos_academicos) {
      validarTextoSeguroInforme(val.limitacion_datos_academicos, ctx, 'limitacion_datos_academicos');
    }
    val.documentos_evaluados.forEach((d, idx) =>
      validarTextoSeguroInforme(d, ctx, `documentos_evaluados.${idx}`),
    );
    val.recomendaciones.forEach((r, idx) =>
      validarTextoSeguroInforme(r, ctx, `recomendaciones.${idx}`),
    );
  });

export type DatosInformeTecnicoDto = z.infer<typeof datosInformeTecnicoSchema>;

export interface InformeTecnicoDetalleDto {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  expediente_id: string | null;
  procedimiento_codigo_ref: string | null;
  unidad_revision_area_id: string | null;
  unidad_revision_codigo: string | null;
  unidad_revision_nombre: string | null;
  antecedentes: string;
  documentos_evaluados: string[];
  analisis_tecnico: string;
  observaciones_tecnicas: string | null;
  conclusiones: string;
  recomendaciones: string[];
  referencias_anexos: ReferenciaAnexoInformeDto[];
  limitacion_datos_academicos: string;
  estado_revision: EstadoRevisionInformeTecnico;
  version_documental: number;
  ultima_observacion: string | null;
  es_solo_laboratorio: boolean;
  motivo_bloqueo_oficial: string | null;
  revisado_por: string | null;
  revisado_por_nombre: string | null;
  revisado_en: string | null;
  actualizado_en: string;
}

export interface InformeTecnicoHistorialItemDto {
  historial_id: string;
  documento_interno_id: string;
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

export interface CapacidadesInformeActorDto {
  area_id: string;
  area_codigo: string;
  puede_redactar: boolean;
  puede_revisar: boolean;
  puede_firmar_oficial: false;
  puede_emitir_oficial: false;
  es_entorno_laboratorio: boolean;
  motivo_bloqueo_oficial: string;
}

export interface SustentoAtencionExpedienteDto {
  expediente_id: string;
  procedimiento_codigo_ref: string | null;
  requiere_atencion_tecnica: boolean;
  actuacion_atencion_registrada: boolean;
  tiene_asignacion_activa: boolean;
  custodia_legitima_area_actual: boolean;
  informe_sustento_valido: boolean;
  informe_principal: {
    documento_interno_id: string;
    asunto: string;
    estado_documento: string;
    estado_revision: EstadoRevisionInformeTecnico;
    version_documental: number;
    sha256_actual: string | null;
    creado_por: string;
    autor_nombre: string;
    revisado_por: string | null;
    revisado_por_nombre: string | null;
    fecha_creacion: string;
    vinculado_con_sha_vigente: boolean;
    vinculado_en_atencion: boolean;
    limitacion_datos_academicos: string | null;
  } | null;
  puede_registrar_atencion_provisional_lab: boolean;
  atencion_tecnica_completa_oficial: false;
  bloqueos: Array<{ codigo: string; detalle: string }>;
  dependencias_pendientes: string[];
}
