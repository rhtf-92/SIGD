import { z } from 'zod';
import {
  contenidoEstructuradoSchema,
  contieneHtmlInseguro,
  extraerTextoPlanoDeContenidoEstructurado,
} from './documentoContenido.schema.js';
import {
  datosPlantillaNspSchema,
  PLANTILLA_MEMORANDO_NSP_V1,
  tieneDatosNspCompletosOParciales,
  validarDatosPlantillaNspSeguros,
} from './memorandos.types.js';
import {
  contieneAutoOtorgamientoPrivilegios,
  datosOficioSchema,
} from './oficiosInstitucionales.types.js';
import {
  datosConstanciaSchema,
  datosConstanciaVistaPreviaSchema,
} from './constanciasInstitucionales.types.js';
import {
  datosResolucionInstitucionalSchema,
  datosResolucionVistaPreviaSchema,
} from './resolucionesInstitucionales.types.js';

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidValido = (mensaje: string) => z.string().regex(uuidRegex, { message: mensaje });

export const CODIGOS_TIPO_DOCUMENTAL_CATALOGO = [
  'MEM',
  'INF',
  'PROV',
  'MEM_MULT',
  'INF_TEC',
  'OFI',
  'CART',
  'RES',
  'ACTA',
  'CONST',
] as const;

export const crearDocumentoInstitucionalSchema = z
  .object({
    tipo_documental_codigo: z
      .string()
      .trim()
      .min(2)
      .max(30)
      .transform((s) => s.toUpperCase())
      .default('MEM'),
    area_emisora_id: uuidValido('El área emisora debe ser un UUID válido.'),
    area_destinataria_id: uuidValido('El área destinataria debe ser un UUID válido.').optional().nullable(),
    asunto: z
      .string()
      .trim()
      .min(5, { message: 'El asunto debe tener al menos 5 caracteres.' })
      .max(500, { message: 'El asunto no puede exceder 500 caracteres.' }),
    referencia: z
      .string()
      .trim()
      .max(255, { message: 'La referencia no puede exceder 255 caracteres.' })
      .optional()
      .nullable(),
    cuerpo: z
      .string()
      .trim()
      .max(20000, { message: 'El cuerpo no puede exceder 20,000 caracteres.' })
      .optional(),
    contenido_estructurado: contenidoEstructuradoSchema.optional().nullable(),
    contenido_html: z.unknown().optional(),
    remitente_cargo: z.string().trim().max(150).optional().nullable(),
    remitente_nombre: z.string().trim().max(150).optional().nullable(),
    destinatario_cargo: z.string().trim().max(150).optional().nullable(),
    destinatario_nombre: z.string().trim().max(150).optional().nullable(),
    expediente_id: uuidValido('El expediente debe ser un UUID válido.').optional().nullable(),
    documento_origen_id: uuidValido('El documento origen debe ser un UUID válido.').optional().nullable(),
    plantilla_codigo: z
      .string()
      .trim()
      .min(3)
      .max(50)
      .transform((s) => s.toUpperCase())
      .optional(),
    datos_nsp: datosPlantillaNspSchema.optional().nullable(),
    datos_oficio: datosOficioSchema.optional().nullable(),
    datos_constancia: datosConstanciaSchema.optional().nullable(),
    datos_resolucion: datosResolucionInstitucionalSchema.optional().nullable(),
    datos_informe: z
      .custom<Partial<import('./informesTecnicos.types.js').DatosInformeTecnicoDto>>()
      .optional()
      .nullable(),
    accion_rutadoc_sugerida: z
      .enum(['DERIVAR', 'ENVIAR_A_FIRMA', 'ATENDER', 'OBSERVAR', 'RESOLVER', 'ARCHIVAR'])
      .optional()
      .nullable(),
  })
  .superRefine((val, ctx) => {
    validarDatosPlantillaNspSeguros(val.datos_nsp, ctx);
    if (contieneAutoOtorgamientoPrivilegios(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tipo_documental_codigo'],
        message: 'No se permite enviar campos de autootorgamiento de autoridad o firma.',
      });
    }
    if (!['OFI', 'CONST', 'RES'].includes(val.tipo_documental_codigo) && !val.area_destinataria_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['area_destinataria_id'],
        message: 'Debe seleccionar el área destinataria.',
      });
    }
    if (val.tipo_documental_codigo === 'CONST' && !val.datos_constancia) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['datos_constancia'],
        message: 'Debe completar los datos estructurados requeridos de la Constancia Institucional.',
      });
    }
    if (val.tipo_documental_codigo === 'RES' && !val.datos_resolucion) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['datos_resolucion'],
        message: 'Debe completar los datos estructurados requeridos de la Resolución Institucional (vistos, considerandos y artículos).',
      });
    }
    if (
      val.plantilla_codigo &&
      val.plantilla_codigo !== PLANTILLA_MEMORANDO_NSP_V1 &&
      tieneDatosNspCompletosOParciales(val.datos_nsp)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['datos_nsp'],
        message: 'Los datos específicos NSP solo están permitidos en la plantilla MEMORANDO_NSP_A4_V1.',
      });
    }
    if (val.contenido_html !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contenido_html'],
        message: 'No se permite enviar HTML libre (contenido_html); utilice el formato estructurado JSON autorizado.',
      });
    }
    const campos: Array<[string, string | null | undefined]> = [
      ['asunto', val.asunto],
      ['referencia', val.referencia],
      ['cuerpo', val.cuerpo],
      ['remitente_cargo', val.remitente_cargo],
      ['remitente_nombre', val.remitente_nombre],
      ['destinatario_cargo', val.destinatario_cargo],
      ['destinatario_nombre', val.destinatario_nombre],
    ];
    for (const [nombre, valor] of campos) {
      if (contieneHtmlInseguro(valor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [nombre],
          message: `El campo ${nombre} contiene etiquetas o scripts HTML inseguros no permitidos.`,
        });
      }
    }
    const textoEfectivo =
      val.cuerpo && val.cuerpo.trim().length > 0
        ? val.cuerpo.trim()
        : val.tipo_documental_codigo === 'RES' && val.datos_resolucion?.vistos
          ? val.datos_resolucion.vistos.trim()
          : val.tipo_documental_codigo === 'INF' &&
              val.datos_informe &&
              typeof val.datos_informe === 'object' &&
              typeof (val.datos_informe as { antecedentes?: unknown }).antecedentes === 'string'
            ? (val.datos_informe as { antecedentes: string }).antecedentes.trim()
            : extraerTextoPlanoDeContenidoEstructurado(val.contenido_estructurado).trim();
    if (textoEfectivo.length < 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cuerpo'],
        message: 'El cuerpo del documento debe tener al menos 10 caracteres.',
      });
    }
  });

export type CrearDocumentoInstitucionalDto = z.infer<typeof crearDocumentoInstitucionalSchema>;

export const vistaPreviaEnVivoSchema = z
  .object({
    documento_interno_id: uuidValido('El documento interno debe ser un UUID válido.').optional().nullable(),
    tipo_documental_codigo: z
      .string()
      .trim()
      .min(2)
      .max(30)
      .transform((s) => s.toUpperCase())
      .default('MEM'),
    area_emisora_id: uuidValido('El área emisora debe ser un UUID válido.'),
    area_destinataria_id: uuidValido('El área destinataria debe ser un UUID válido.').optional().nullable(),
    expediente_id: uuidValido('El expediente debe ser un UUID válido.').optional().nullable(),
    documento_origen_id: uuidValido('El documento origen debe ser un UUID válido.').optional().nullable(),
    asunto: z.string().trim().max(500).optional().default(''),
    referencia: z.string().trim().max(255).optional().nullable(),
    cuerpo: z.string().max(20000).optional().default(''),
    contenido_estructurado: contenidoEstructuradoSchema.optional().nullable(),
    contenido_html: z.unknown().optional(),
    remitente_cargo: z.string().trim().max(150).optional().nullable(),
    remitente_nombre: z.string().trim().max(150).optional().nullable(),
    destinatario_cargo: z.string().trim().max(150).optional().nullable(),
    destinatario_nombre: z.string().trim().max(150).optional().nullable(),
    plantilla_codigo: z
      .string()
      .trim()
      .min(3)
      .max(50)
      .transform((s) => s.toUpperCase())
      .optional(),
    datos_nsp: datosPlantillaNspSchema.optional().nullable(),
    datos_oficio: datosOficioSchema.optional().nullable(),
    datos_constancia: datosConstanciaVistaPreviaSchema.optional().nullable(),
    datos_resolucion: datosResolucionVistaPreviaSchema.optional().nullable(),
    datos_informe: z
      .custom<Partial<import('./informesTecnicos.types.js').DatosInformeTecnicoDto>>()
      .optional()
      .nullable(),
  })
  .superRefine((val, ctx) => {
    validarDatosPlantillaNspSeguros(val.datos_nsp, ctx);
    if (
      val.plantilla_codigo &&
      val.plantilla_codigo !== PLANTILLA_MEMORANDO_NSP_V1 &&
      tieneDatosNspCompletosOParciales(val.datos_nsp)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['datos_nsp'],
        message: 'Los datos específicos NSP solo están permitidos en la plantilla MEMORANDO_NSP_A4_V1.',
      });
    }
    if (val.contenido_html !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contenido_html'],
        message: 'No se permite enviar HTML libre (contenido_html) en la vista previa.',
      });
    }
    const campos: Array<[string, string | null | undefined]> = [
      ['asunto', val.asunto],
      ['referencia', val.referencia],
      ['cuerpo', val.cuerpo],
      ['remitente_cargo', val.remitente_cargo],
      ['remitente_nombre', val.remitente_nombre],
      ['destinatario_cargo', val.destinatario_cargo],
      ['destinatario_nombre', val.destinatario_nombre],
    ];
    for (const [nombre, valor] of campos) {
      if (contieneHtmlInseguro(valor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [nombre],
          message: `El campo ${nombre} contiene etiquetas o scripts HTML inseguros no permitidos.`,
        });
      }
    }
  });

export type VistaPreviaEnVivoDto = z.infer<typeof vistaPreviaEnVivoSchema>;

export const vincularExpedienteDocumentoSchema = z.object({
  expediente_id: uuidValido('El expediente debe ser un UUID válido.'),
  accion_rutadoc: z
    .enum(['VINCULACION_BORRADOR', 'DERIVAR', 'ENVIAR_A_FIRMA', 'ATENDER', 'OBSERVAR'])
    .optional()
    .default('VINCULACION_BORRADOR'),
  observacion: z.string().trim().max(400).optional().nullable(),
});

export type VincularExpedienteDocumentoDto = z.infer<typeof vincularExpedienteDocumentoSchema>;

export const consolidarSinFirmaSchema = z.object({
  sha256_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, {
      message: 'El hash SHA-256 esperado debe contener 64 caracteres hexadecimales.',
    })
    .optional()
    .nullable(),
  clave_idempotencia: z.string().trim().min(8).max(100).optional(),
});

export type ConsolidarSinFirmaDto = z.infer<typeof consolidarSinFirmaSchema>;

export interface PlantillaDocumentalDisponibleDto {
  codigo: string;
  version: number;
  etiqueta_ui: string;
  subtitulo_encabezado: string;
  especialidad: 'GENERAL' | 'NSP';
  es_predeterminada: boolean;
  aprobado_oficial: boolean;
  laboratorio_solo: boolean;
}

export interface ConfiguracionTipoDocumentoDto {
  tipo_documental_id: string;
  codigo: string;
  nombre: string;
  estado_implementacion: 'OPERATIVO' | 'EN_DISENO' | 'SOLO_EXPEDIENTE';
  es_operativo: boolean;
  vigente: boolean;
  plantilla_codigo: string;
  plantillas_disponibles?: PlantillaDocumentalDisponibleDto[];
  campos_requeridos: string[];
  firma_requerida: boolean;
  requiere_numeracion: boolean;
  flujo_aprobacion: string;
  admite_autonomo: boolean;
  requiere_expediente: boolean;
  admite_expediente: boolean;
  entrega_tipo: 'INTERNA' | 'EXTERNA' | 'MIXTA';
  estados_permitidos: string[];
  formato_numeracion: string | null;
  prefijo_titulo_pdf: string;
  subtitulo_pdf: string;
  aprobado_oficial: boolean;
  observaciones: string | null;
}

export interface PoliticaDocumentalResueltaDto {
  autorizado: boolean;
  codigo_denegacion: string | null;
  motivo_denegacion: string | null;
  fuente_politica: string;
  herencia_ltree: boolean;
  area_politica_id: string | null;
  area_politica_codigo: string | null;
  aprobado_oficial: boolean;
}

export interface ReglaActuacionRutaDocDto {
  accion_rutadoc: string;
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  tipo_documental_nombre: string;
  es_operativo: boolean;
  firma_requerida: boolean;
  requiere_numeracion: boolean;
  modo_sustento: 'OBLIGATORIO' | 'OPCIONAL' | 'NO_REQUIERE';
  exige_estado_minimo: string;
  aprobado_oficial: boolean;
}

export interface VinculoActuacionDocumentalDto {
  vinculo_actuacion_id: string;
  documento_interno_id: string;
  expediente_id: string;
  accion_rutadoc: string;
  movimiento_id: string | null;
  movimiento_fecha_hora: string | null;
  estado_documento_al_vincular: string;
  sha256_documento: string | null;
  observacion: string | null;
  creado_en: string;
}

export interface DocumentoExpedienteResumenDto {
  documento_interno_id: string;
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  tipo_documental_nombre: string;
  firma_requerida: boolean;
  requiere_numeracion: boolean;
  area_emisora_id: string;
  area_emisora_codigo: string;
  area_emisora_nombre: string;
  area_destinataria_id: string;
  area_destinataria_codigo: string;
  area_destinataria_nombre: string;
  asunto: string;
  estado: string;
  numero_documento: string | null;
  cvd: string | null;
  sha256_preliminar: string | null;
  sha256_firmado: string | null;
  creado_en: string;
  emitido_en: string | null;
  creado_por_nombre?: string | null;
  version_documental?: number | null;
  estado_revision?: string | null;
  vinculos_actuacion: VinculoActuacionDocumentalDto[];
}

export interface ContextoDocumentalExpedienteDto {
  expediente: {
    expediente_id: string;
    codigo_expediente: string;
    asunto: string;
    estado_actual: string;
    area_actual_id: string | null;
    area_actual_codigo: string | null;
    area_actual_nombre: string | null;
    tupa_codigo: string | null;
    tupa_denominacion: string | null;
    unidad_responsable_id: string | null;
    unidad_resolutiva_id: string | null;
    vinculado_tupa: boolean;
  };
  diagnostico_actor: {
    id_usuario: string;
    roles: string[];
    custodia_activa: boolean;
    encargatura_activa: boolean;
    motivos_bloqueo_actuacion: Array<{
      actuacion: string;
      visible: boolean;
      habilitado: boolean;
      codigo: string | null;
      motivo: string;
    }>;
  };
  reglas_actuacion: Record<string, ReglaActuacionRutaDocDto[]>;
  tipos_permitidos_area: ConfiguracionTipoDocumentoDto[];
  documentos_vinculados: DocumentoExpedienteResumenDto[];
  sustento_atencion?: import('./informesTecnicos.types.js').SustentoAtencionExpedienteDto | null;
  migracion_m61_instalada: boolean;
}
