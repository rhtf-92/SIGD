import { z } from 'zod';
import { contieneHtmlInseguro } from './documentoContenido.schema.js';

export const TIPOS_RESOLUCION_INSTITUCIONAL = [
  'DIRECTORAL_ADMINISTRATIVA',
  'DIRECTORAL_ACADEMICA',
  'DIRECTORAL_TITULACION',
  'DIRECTORAL_CONVALIDACION',
  'OTRA',
] as const;

export type TipoResolucionInstitucional = (typeof TIPOS_RESOLUCION_INSTITUCIONAL)[number];

export const ESTADOS_RESOLUCION_INSTITUCIONAL = [
  'BORRADOR',
  'PENDIENTE_REVISION',
  'OBSERVADA',
  'REVISION_CONFORME',
  'ANULADO',
] as const;

export type EstadoResolucionInstitucional = (typeof ESTADOS_RESOLUCION_INSTITUCIONAL)[number];

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const articuloResolucionInstitucionalSchema = z.object({
  numero: z.number().int().positive().max(200),
  titulo: z.string().trim().max(160).optional().nullable(),
  texto: z
    .string()
    .trim()
    .min(10, { message: 'Cada artículo resolutivo debe tener al menos 10 caracteres.' })
    .max(5000, { message: 'Cada artículo resolutivo no puede exceder 5,000 caracteres.' }),
});

export type ArticuloResolucionInstitucionalDto = z.infer<typeof articuloResolucionInstitucionalSchema>;

export const referenciaResolucionInstitucionalSchema = z.object({
  tipo: z.string().trim().max(80).optional().nullable(),
  numero: z.string().trim().min(2).max(160),
  fecha: z.string().trim().max(40).optional().nullable(),
  descripcion: z.string().trim().max(400).optional().nullable(),
});

export type ReferenciaResolucionInstitucionalDto = z.infer<typeof referenciaResolucionInstitucionalSchema>;

const datosResolucionInstitucionalBaseSchema = z.object({
  tipo_resolucion: z.enum(TIPOS_RESOLUCION_INSTITUCIONAL).default('DIRECTORAL_ADMINISTRATIVA'),
  unidad_revision_area_id: z
    .string()
    .regex(uuidRegex, { message: 'La unidad de revisión debe ser un UUID válido.' })
    .optional()
    .nullable(),
  fecha_borrador: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha del borrador debe tener formato YYYY-MM-DD.' })
    .optional(),
  vistos: z
    .string()
    .trim()
    .min(10, { message: 'La sección Visto debe tener al menos 10 caracteres.' })
    .max(8000, { message: 'La sección Visto no puede exceder 8,000 caracteres.' }),
  considerandos: z
    .array(
      z
        .string()
        .trim()
        .min(10, { message: 'Cada considerando debe tener al menos 10 caracteres.' })
        .max(4000, { message: 'Cada considerando no puede exceder 4,000 caracteres.' }),
    )
    .min(1, { message: 'Debe registrar al menos un considerando.' })
    .max(40, { message: 'No se admiten más de 40 considerandos.' }),
  articulos: z
    .array(articuloResolucionInstitucionalSchema)
    .min(1, { message: 'Debe registrar al menos un artículo resolutivo.' })
    .max(40, { message: 'No se admiten más de 40 artículos resolutivos.' }),
  disposiciones_finales: z
    .array(
      z
        .string()
        .trim()
        .min(5, { message: 'Cada disposición final debe tener al menos 5 caracteres.' })
        .max(3000, { message: 'Cada disposición final no puede exceder 3,000 caracteres.' }),
    )
    .max(20)
    .default([]),
  referencias_documentales: z.array(referenciaResolucionInstitucionalSchema).max(20).default([]),
  distribucion: z
    .array(z.string().trim().min(2).max(200))
    .max(30)
    .default([]),
});

export const datosResolucionVistaPreviaSchema = z.object({
  tipo_resolucion: z.enum(TIPOS_RESOLUCION_INSTITUCIONAL).optional(),
  unidad_revision_area_id: z.string().regex(uuidRegex).optional().nullable(),
  fecha_borrador: z.string().max(40).optional(),
  vistos: z.string().max(8000).optional(),
  considerandos: z.array(z.string().max(4000)).max(40).optional(),
  articulos: z
    .array(
      z.object({
        numero: z.number().int().positive().max(200),
        titulo: z.string().max(160).optional().nullable(),
        texto: z.string().max(5000),
      }),
    )
    .max(40)
    .optional(),
  disposiciones_finales: z.array(z.string().max(3000)).max(20).optional(),
  referencias_documentales: z
    .array(
      z.object({
        tipo: z.string().max(80).optional().nullable(),
        numero: z.string().max(160),
        fecha: z.string().max(40).optional().nullable(),
        descripcion: z.string().max(400).optional().nullable(),
      }),
    )
    .max(20)
    .optional(),
  distribucion: z.array(z.string().max(200)).max(30).optional(),
});

export const datosResolucionInstitucionalSchema = datosResolucionInstitucionalBaseSchema
  .superRefine((val, ctx) => {
    const textos: Array<[string, string | null | undefined]> = [
      ['datos_resolucion.vistos', val.vistos],
      ...val.considerandos.map((c, idx): [string, string] => [`datos_resolucion.considerandos.${idx}`, c]),
      ...val.articulos.flatMap((a, idx): Array<[string, string | null | undefined]> => [
        [`datos_resolucion.articulos.${idx}.titulo`, a.titulo],
        [`datos_resolucion.articulos.${idx}.texto`, a.texto],
      ]),
      ...val.disposiciones_finales.map((d, idx): [string, string] => [`datos_resolucion.disposiciones_finales.${idx}`, d]),
      ...val.referencias_documentales.flatMap((r, idx): Array<[string, string | null | undefined]> => [
        [`datos_resolucion.referencias_documentales.${idx}.tipo`, r.tipo],
        [`datos_resolucion.referencias_documentales.${idx}.numero`, r.numero],
        [`datos_resolucion.referencias_documentales.${idx}.descripcion`, r.descripcion],
      ]),
      ...val.distribucion.map((d, idx): [string, string] => [`datos_resolucion.distribucion.${idx}`, d]),
    ];

    for (const [ruta, texto] of textos) {
      if (contieneHtmlInseguro(texto)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ruta.split('.'),
          message: `El campo ${ruta} contiene etiquetas HTML o scripts no permitidos.`,
        });
      }
    }

    const numeros = val.articulos.map((a) => a.numero);
    if (new Set(numeros).size !== numeros.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['datos_resolucion', 'articulos'],
        message: 'Los artículos resolutivos no pueden repetir numeración.',
      });
    }
  });

export type DatosResolucionInstitucionalDto = z.infer<typeof datosResolucionInstitucionalSchema>;

export const enviarRevisionResolucionSchema = z.object({
  unidad_revision_area_id: z
    .string()
    .regex(uuidRegex, { message: 'La unidad de revisión debe ser un UUID válido.' })
    .optional()
    .nullable(),
  observacion: z.string().trim().max(1500).optional().nullable(),
  version_esperada: z.number().int().positive().optional(),
  clave_idempotencia: z.string().trim().min(4).max(100).optional().nullable(),
});

export const observarResolucionSchema = z.object({
  observacion: z
    .string()
    .trim()
    .min(5, { message: 'Debe indicar el motivo o detalle de la observación (mínimo 5 caracteres).' })
    .max(2000),
  devolver_a_borrador: z.boolean().optional().default(false),
  version_esperada: z.number().int().positive().optional(),
  clave_idempotencia: z.string().trim().min(4).max(100).optional().nullable(),
});

export const devolverBorradorResolucionSchema = z.object({
  observacion: z
    .string()
    .trim()
    .min(5, { message: 'Debe indicar el motivo de devolución para corrección (mínimo 5 caracteres).' })
    .max(2000),
  version_esperada: z.number().int().positive().optional(),
  clave_idempotencia: z.string().trim().min(4).max(100).optional().nullable(),
});

export const aprobarRevisionResolucionSchema = z.object({
  observacion: z.string().trim().max(1500).optional().nullable(),
  version_esperada: z.number().int().positive().optional(),
  clave_idempotencia: z.string().trim().min(4).max(100).optional().nullable(),
});

export const intentarEmisionOficialResolucionSchema = z.object({
  observacion: z.string().trim().max(1000).optional().nullable(),
});

export interface ResolucionDetalleDto {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  tipo_resolucion: TipoResolucionInstitucional;
  unidad_proyectista_area_id: string;
  unidad_proyectista_codigo?: string | null;
  unidad_proyectista_nombre?: string | null;
  unidad_revision_area_id: string | null;
  unidad_revision_codigo?: string | null;
  unidad_revision_nombre?: string | null;
  estado_resolucion: EstadoResolucionInstitucional;
  vistos: string;
  considerandos: string[];
  articulos: ArticuloResolucionInstitucionalDto[];
  disposiciones_finales: string[];
  referencias_documentales: ReferenciaResolucionInstitucionalDto[];
  distribucion: string[];
  fecha_borrador: string;
  version_documental: number;
  expediente_custodia_area_id: string | null;
  expediente_custodia_area_codigo?: string | null;
  expediente_custodia_estado: string | null;
  vinculado_expediente_en: string | null;
  ultima_observacion: string | null;
  es_solo_laboratorio: boolean;
  autoridad_confirmada_oficial: boolean;
  motivo_bloqueo_emision: string | null;
  motivos_bloqueo: string[];
  dependencias_pendientes: string[];
  revisado_por: string | null;
  revisado_por_nombre?: string | null;
  revisado_en: string | null;
  actualizado_en: string;
}

export interface ResolucionHistorialItemDto {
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

export interface CapacidadesResolucionActorDto {
  area_id: string;
  area_codigo: string;
  puede_redactar: boolean;
  puede_revisar: boolean;
  puede_enviar_revision: boolean;
  puede_devolver: boolean;
  puede_preparar_firma_oficial: boolean;
  puede_firmar_oficial: boolean;
  puede_emitir_oficial: boolean;
  es_entorno_laboratorio: boolean;
  motivo_denegacion_redactar: string | null;
  motivo_denegacion_revisar: string | null;
  motivo_bloqueo_emision_oficial: string;
  dependencias_fase2b: string[];
}

export type CategoriaCondicionElegibilidadRes =
  | 'DOCUMENTAL'
  | 'EXPEDIENTE_RUTADOC'
  | 'AUTORIDAD_RBAC'
  | 'INFRAESTRUCTURA_OFICIAL';

export type EstadoCondicionElegibilidadRes = 'CUMPLIDA' | 'PENDIENTE' | 'BLOQUEADA';

export interface CondicionPrevalidacionFirmaResDto {
  codigo:
    | 'EXISTENCIA_DOCUMENTO_RES'
    | 'VINCULACION_EXPEDIENTE'
    | 'CUSTODIA_LEGITIMA_RUTADOC'
    | 'VERSION_DOCUMENTAL_VIGENTE'
    | 'ESTADO_REVISION_COMPATIBLE'
    | 'SIN_OBSERVACIONES_PENDIENTES'
    | 'AUTORIDAD_COMPETENTE_CONFIGURADA'
    | 'FACULTADES_VIGENTES_FIRMANTE'
    | 'CONFIGURACION_INSTITUCIONAL_FIRMA'
    | 'INTEGRIDAD_Y_DISPONIBILIDAD_PDF';
  nombre: string;
  categoria: CategoriaCondicionElegibilidadRes;
  cumplida: boolean;
  estado: EstadoCondicionElegibilidadRes;
  detalle: string;
}

export interface BloqueoPrevalidacionFirmaResDto {
  codigo: string;
  categoria: CategoriaCondicionElegibilidadRes;
  mensaje: string;
}

export interface PrevalidacionFirmaResolucionDto {
  documento_interno_id: string;
  codigo_trazabilidad: string;
  es_solo_consulta: true;
  estado_resumen:
    | 'PREPARACION_DOCUMENTAL_COMPLETA'
    | 'FIRMA_OFICIAL_HABILITADA'
    | 'BLOQUEADA';
  preparacion_documental_completa: boolean;
  firma_oficial_habilitada: boolean;
  apto_para_firma: boolean;
  motivo_general_bloqueo_firma: string;
  identificacion_acto: {
    documento_interno_id: string;
    expediente_id: string | null;
    expediente_cut: string | null;
    unidad_proyectista: {
      area_id: string;
      codigo: string;
      nombre: string;
    };
    unidad_revision: {
      area_id: string;
      codigo: string;
      nombre: string;
    } | null;
    unidad_custodia_expediente: {
      area_id: string;
      codigo: string;
      nombre: string;
    } | null;
    version_borrador: number;
    estado_documento: string;
    estado_resolucion: EstadoResolucionInstitucional;
    estado_expediente: string | null;
    codigo_trazabilidad: string;
    autoridad_firmante_requerida: {
      area_id: string | null;
      area_codigo: string;
      area_nombre: string;
      cargo_requerido: string;
      responsable_actual_nombre: string | null;
      confirmada_oficial: boolean;
      origen: string;
    };
    evidencia_documental: {
      pdf_disponible: boolean;
      es_pdf_provisional: boolean;
      sha256_preliminar: string | null;
      sha256_integro: boolean;
      sha256_firmado: string | null;
      cvd: string | null;
      numero_documento: string | null;
      nivel_confianza_firma: 'NO_FIRMADO' | 'SOLO_LABORATORIO' | 'OFICIAL_RENIEC';
      nota_evidencia: string;
    };
    unicidad_acto: {
      sin_duplicidad_heredada: boolean;
      resoluciones_heredadas_expediente: number;
      otros_borradores_res_expediente: number;
      vinculos_actuacion_registrados: number;
      ultimo_vinculo_version_sha_vigente: boolean | null;
      observacion: string;
    };
    vinculos_actuacion: Array<{
      vinculo_actuacion_id: string;
      accion_rutadoc: string;
      estado_documento_al_vincular: string;
      sha256_documento: string | null;
      movimiento_id: string | null;
      creado_en: string;
    }>;
  };
  condiciones: CondicionPrevalidacionFirmaResDto[];
  condiciones_cumplidas: string[];
  bloqueos: BloqueoPrevalidacionFirmaResDto[];
  compatibilidad_rutadoc: {
    enviar_a_firma_compatible: boolean;
    motivos_rutadoc_bloqueantes: string[];
    requiere_cambios_fase2b2: boolean;
    servicios_sin_modificar: string[];
    requisitos_fase2b2: string[];
  };
}

export type ClasificacionEvidenciaFirmaRes =
  | 'SIN_EVIDENCIA'
  | 'EVIDENCIA_LABORATORIO'
  | 'EVIDENCIA_INCOMPLETA'
  | 'VERIFICACION_NO_DISPONIBLE'
  | 'EVIDENCIA_RECHAZADA'
  | 'EVIDENCIA_CRIPTOGRAFICA_VERIFICADA';

export interface MotivoEvidenciaFirmaResDto {
  codigo: string;
  severidad: 'BLOQUEANTE' | 'ADVERTENCIA' | 'INFO';
  detalle: string;
}

export interface EvidenciaFirmaResolucionDto {
  evaluado_en: string;
  entorno: string;
  documento_interno_id: string;
  codigo_trazabilidad: string;
  expediente_id: string | null;
  clasificacion: ClasificacionEvidenciaFirmaRes;
  firma_criptografica_valida: boolean;
  apta_para_uso_oficial: boolean;
  habilitada_firma_oficial: boolean;
  autoriza_resolver_expediente: boolean;
  etiqueta_estado: string;
  resumen_diagnostico: string;
  motivos_clasificacion: MotivoEvidenciaFirmaResDto[];
  verificaciones: {
    existe_registro_firma: boolean;
    coincide_documento_interno: boolean;
    coincide_cvd: boolean;
    coincide_sha256_documento: boolean;
    version_vigente_sin_edicion_posterior: boolean;
    sin_reuso_firma_otra_fuente: boolean;
    es_evidencia_laboratorio: boolean;
    archivos_pdf_disponibles: boolean;
    pades_cms_integro: boolean | null;
    certificado_x509_vigente: boolean | null;
    cadena_pki_confiable: boolean | null;
    estado_revocacion:
      | 'OCSP_VALIDO'
      | 'CRL_VALIDO'
      | 'REVOCADO'
      | 'REVOCACION_NO_VERIFICABLE'
      | 'NO_EVALUADA';
    fuente_revocacion: string | null;
    competencia_institucional_firmante: boolean;
    politica_firma_res_habilitada: boolean;
  };
  firma_evaluada: {
    firma_documento_interno_id: string;
    cvd: string | null;
    sha256_preparado: string | null;
    sha256_firmado: string | null;
    sha256_byte_range: string | null;
    firmante_nombre: string | null;
    firmante_dni: string | null;
    nivel_confianza: string | null;
    naturaleza_firma: string | null;
    estado_verificacion_bd: string | null;
    estado_revocacion_bd: string | null;
    algoritmo_firma: string | null;
    proveedor_firma: string | null;
    certificado_emisor: string | null;
    certificado_serial: string | null;
    certificado_valido_desde: string | null;
    certificado_valido_hasta: string | null;
    fecha_sello_firma: string | null;
  } | null;
  competencia_firmante: {
    id_usuario_evaluado: string | null;
    dni_esperado: string | null;
    area_resolutiva_id: string | null;
    area_resolutiva_codigo: string | null;
    es_auditor_o_admin_excluido: boolean;
    facultad_despacho_vigente: boolean;
    politica_res_firmar_autorizada: boolean;
    detalle: string;
  };
  contexto_documental: {
    estado_documento: string;
    estado_resolucion: EstadoResolucionInstitucional;
    version_documental: number;
    sha256_preliminar: string | null;
    sha256_firmado_doc: string | null;
    cvd_doc: string | null;
    ultima_edicion_borrador_en: string | null;
    vinculos_actuacion_vigentes: number;
    firmas_historicas_expediente: number;
  };
}

