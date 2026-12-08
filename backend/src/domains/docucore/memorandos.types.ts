import { z } from 'zod';
import {
  contenidoEstructuradoSchema,
  contieneHtmlInseguro,
  extraerTextoPlanoDeContenidoEstructurado,
  type ContenidoEstructuradoDoc,
} from './documentoContenido.schema.js';

import type {
  DatosOficioDto,
  OficioDetalleDto,
  OficioHistorialItemDto,
} from './oficiosInstitucionales.types.js';
import type {
  ConstanciaDetalleDto,
  ConstanciaHistorialItemDto,
  DatosConstanciaDto,
} from './constanciasInstitucionales.types.js';
import type {
  DatosResolucionInstitucionalDto,
  ResolucionDetalleDto,
  ResolucionHistorialItemDto,
} from './resolucionesInstitucionales.types.js';
import type {
  DatosInformeTecnicoDto,
  InformeTecnicoDetalleDto,
  InformeTecnicoHistorialItemDto,
} from './informesTecnicos.types.js';

export const ESTADOS_DOCUMENTO_INTERNO = [
  'BORRADOR',
  'PENDIENTE_REVISION',
  'PENDIENTE_FIRMA',
  'EMITIDO',
  'FIRMADO',
  'ANULADO',
] as const;

export type EstadoDocumentoInterno = (typeof ESTADOS_DOCUMENTO_INTERNO)[number];

export const UUID_MEM_TIPO_DOCUMENTO = 'a373f0c7-8d3e-4328-aec1-78409b539158';

export const PLANTILLA_MEMORANDO_DEFAULT = 'MEMORANDO_A4_V1';
export const PLANTILLA_MEMORANDO_V2 = 'MEMORANDO_A4_V2';
export const PLANTILLA_MEMORANDO_NSP_V1 = 'MEMORANDO_NSP_A4_V1';

export const datosPlantillaNspSchema = z.object({
  procedimiento_tupa: z.string().trim().max(300).optional().nullable(),
  fecha_citacion: z.string().trim().max(120).optional().nullable(),
  hora_citacion: z.string().trim().max(60).optional().nullable(),
  modalidad_citacion: z.string().trim().max(120).optional().nullable(),
  observacion_comision: z.string().trim().max(1200).optional().nullable(),
});

export type DatosPlantillaNspDto = z.infer<typeof datosPlantillaNspSchema>;

export function validarDatosPlantillaNspSeguros(
  datos: DatosPlantillaNspDto | null | undefined,
  ctx: z.RefinementCtx,
): void {
  if (!datos) return;
  const pares: Array<[string, string | null | undefined]> = [
    ['datos_nsp.procedimiento_tupa', datos.procedimiento_tupa],
    ['datos_nsp.fecha_citacion', datos.fecha_citacion],
    ['datos_nsp.hora_citacion', datos.hora_citacion],
    ['datos_nsp.modalidad_citacion', datos.modalidad_citacion],
    ['datos_nsp.observacion_comision', datos.observacion_comision],
  ];
  for (const [campo, valor] of pares) {
    if (contieneHtmlInseguro(valor)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: campo.split('.'),
        message: `El campo ${campo} contiene etiquetas o scripts HTML inseguros no permitidos.`,
      });
    }
  }
}

export function tieneDatosNspCompletosOParciales(datos: DatosPlantillaNspDto | null | undefined): boolean {
  if (!datos) return false;
  return Boolean(
    datos.procedimiento_tupa?.trim() ||
      datos.fecha_citacion?.trim() ||
      datos.hora_citacion?.trim() ||
      datos.modalidad_citacion?.trim() ||
      datos.observacion_comision?.trim(),
  );
}

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidValido = (mensaje: string) =>
  z.string().regex(uuidRegex, { message: mensaje });

function validarCamposTextoSeguros(
  val: {
    asunto?: string;
    referencia?: string | null;
    cuerpo?: string;
    remitente_cargo?: string | null;
    remitente_nombre?: string | null;
    destinatario_cargo?: string | null;
    destinatario_nombre?: string | null;
    contenido_html?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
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
}

export const crearMemorandoBorradorSchema = z
  .object({
    area_emisora_id: uuidValido('El área emisora debe ser un UUID válido.'),
    area_destinataria_id: uuidValido('El área destinataria debe ser un UUID válido.'),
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
    plantilla_codigo: z
      .string()
      .trim()
      .min(3)
      .max(50)
      .transform((s) => s.toUpperCase())
      .optional(),
    datos_nsp: datosPlantillaNspSchema.optional().nullable(),
  })
  .superRefine((val, ctx) => {
    validarCamposTextoSeguros(val, ctx);
    validarDatosPlantillaNspSeguros(val.datos_nsp, ctx);
    const plantillaNorm = val.plantilla_codigo?.toUpperCase() ?? PLANTILLA_MEMORANDO_DEFAULT;
    if (plantillaNorm !== PLANTILLA_MEMORANDO_NSP_V1 && tieneDatosNspCompletosOParciales(val.datos_nsp)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['datos_nsp'],
        message: 'Los datos específicos NSP solo están permitidos en la plantilla MEMORANDO_NSP_A4_V1.',
      });
    }
    const textoEfectivo =
      (val.cuerpo && val.cuerpo.trim().length > 0
        ? val.cuerpo.trim()
        : extraerTextoPlanoDeContenidoEstructurado(val.contenido_estructurado).trim());
    if (textoEfectivo.length < 10) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cuerpo'],
        message: 'El cuerpo del memorando debe tener al menos 10 caracteres.',
      });
    }
  });

export type CrearMemorandoBorradorDto = z.infer<typeof crearMemorandoBorradorSchema>;

export const actualizarMemorandoBorradorSchema = z
  .object({
    area_destinataria_id: uuidValido('El área destinataria debe ser un UUID válido.').optional().nullable(),
    asunto: z.string().trim().min(5).max(500).optional(),
    referencia: z.string().trim().max(255).optional().nullable(),
    cuerpo: z.string().trim().max(20000).optional(),
    contenido_estructurado: contenidoEstructuradoSchema.optional().nullable(),
    contenido_html: z.unknown().optional(),
    remitente_cargo: z.string().trim().max(150).optional().nullable(),
    remitente_nombre: z.string().trim().max(150).optional().nullable(),
    destinatario_cargo: z.string().trim().max(150).optional().nullable(),
    destinatario_nombre: z.string().trim().max(150).optional().nullable(),
    expediente_id: uuidValido('El expediente debe ser un UUID válido.').optional().nullable(),
    plantilla_codigo: z
      .string()
      .trim()
      .min(3)
      .max(50)
      .transform((s) => s.toUpperCase())
      .optional(),
    datos_nsp: datosPlantillaNspSchema.optional().nullable(),
    datos_oficio: z.unknown().optional().nullable(),
    datos_constancia: z.unknown().optional().nullable(),
    datos_resolucion: z.unknown().optional().nullable(),
    datos_informe: z.unknown().optional().nullable(),
    version_esperada: z.number().int().positive().optional().nullable(),
    sha256_esperado: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{64}$/, {
        message: 'El hash SHA-256 esperado debe contener 64 caracteres hexadecimales.',
      })
      .optional()
      .nullable(),
    actualizado_en_esperado: z.string().trim().min(10).max(64).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    validarCamposTextoSeguros(val, ctx);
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
    if (val.cuerpo !== undefined && val.cuerpo.trim().length < 10 && !val.contenido_estructurado) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cuerpo'],
        message: 'El cuerpo del documento debe tener al menos 10 caracteres.',
      });
    }
    if (val.contenido_estructurado) {
      const txt = extraerTextoPlanoDeContenidoEstructurado(val.contenido_estructurado).trim();
      if (txt.length < 10 && (!val.cuerpo || val.cuerpo.trim().length < 10)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['contenido_estructurado'],
          message: 'El contenido estructurado debe tener al menos 10 caracteres útiles.',
        });
      }
    }
  });

export type ActualizarMemorandoBorradorDto = z.infer<typeof actualizarMemorandoBorradorSchema>;

export const prepararParaFirmaSchema = z.object({
  confirmar_numeracion: z
    .boolean({ message: 'Debe confirmar explícitamente la generación del correlativo oficial.' })
    .refine((v) => v === true, {
      message: 'Debe confirmar explícitamente que desea numerar y congelar el documento para firma.',
    }),
  sha256_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, {
      message: 'El hash SHA-256 esperado debe contener 64 caracteres hexadecimales.',
    })
    .optional()
    .nullable(),
  clave_idempotencia: z
    .string()
    .trim()
    .min(8, { message: 'La clave de idempotencia debe tener al menos 8 caracteres.' })
    .max(100, { message: 'La clave de idempotencia no puede exceder 100 caracteres.' })
    .optional(),
});

export type PrepararParaFirmaDto = z.infer<typeof prepararParaFirmaSchema>;

export const registrarFirmaDnieMemorandoSchema = z.object({
  preparacion_id: uuidValido('El preparacion_id debe ser un UUID válido.'),
  pdf_firmado_b64: z
    .string()
    .trim()
    .min(100, { message: 'El contenido Base64 del PDF firmado es obligatorio y no puede estar vacío.' }),
  proveedor: z
    .enum(['DNIE_BIT4ID', 'REFIRMA_LOCAL', 'WINDOWS_SMARTCARD_KSP', 'LAB_CRYPTO_TEST'])
    .optional()
    .default('DNIE_BIT4ID'),
  clave_idempotencia: z
    .string()
    .trim()
    .min(8, { message: 'La clave de idempotencia debe tener al menos 8 caracteres.' })
    .max(100, { message: 'La clave de idempotencia no puede exceder 100 caracteres.' })
    .optional(),
});

export type RegistrarFirmaDnieMemorandoDto = z.infer<typeof registrarFirmaDnieMemorandoSchema>;

export const firmarLocalPadesMemorandoSchema = z.object({
  thumbprint: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{40,64}$/, {
      message: 'El thumbprint del certificado debe ser hexadecimal válido.',
    })
    .optional(),
  clave_idempotencia: z
    .string()
    .trim()
    .min(8, { message: 'La clave de idempotencia debe tener al menos 8 caracteres.' })
    .max(100, { message: 'La clave de idempotencia no puede exceder 100 caracteres.' })
    .optional(),
});

export type FirmarLocalPadesMemorandoDto = z.infer<typeof firmarLocalPadesMemorandoSchema>;

export const registrarContingenciaFirmaEscaneadaSchema = z.object({
  pdf_escaneado_b64: z
    .string()
    .trim()
    .min(100, { message: 'El contenido Base64 del PDF escaneado es obligatorio y no puede estar vacío.' }),
  motivo_contingencia: z
    .string()
    .trim()
    .min(8, { message: 'Debe detallar el motivo de contingencia sin lector digital (mín. 8 caracteres).' })
    .max(500),
  clave_idempotencia: z
    .string()
    .trim()
    .min(8, { message: 'La clave de idempotencia debe tener al menos 8 caracteres.' })
    .max(100, { message: 'La clave de idempotencia no puede exceder 100 caracteres.' })
    .optional(),
});

export type RegistrarContingenciaFirmaEscaneadaDto = z.infer<typeof registrarContingenciaFirmaEscaneadaSchema>;

export interface EvidenciaContingenciaEscaneadaDto {
  documento_interno_id: string;
  cvd: string;
  cvd_estado_publico: 'INACTIVO_NO_EMITIDO' | 'ACTIVO_EMITIDO';
  metodo_firma: 'FIRMA_FISICA_ESCANEADA';
  algoritmo_firma: 'ESCANEO_FISICO_PDF';
  motivo_contingencia: string;
  sha256_firmado: string;
  s3_bucket: string;
  s3_key: string;
  tamano_bytes: number;
}

export const cancelarFirmaMemorandoSchema = z.object({
  preparacion_id: uuidValido('El preparacion_id debe ser un UUID válido.').optional(),
  codigo_evento: z.enum([
    'DNIE_NO_INSERTADO',
    'LECTOR_NO_DETECTADO',
    'PIN_INCORRECTO',
    'FIRMA_CANCELADA_USUARIO',
    'COMPONENTE_NO_DISPONIBLE',
    'ERROR_FIRMADOR_LOCAL',
  ]),
  detalle: z.string().trim().max(500).optional(),
});

export type CancelarFirmaMemorandoDto = z.infer<typeof cancelarFirmaMemorandoSchema>;

export interface EstadoMecanismoFirmaMemorando {
  mecanismo_operativo: 'DISPONIBLE_LABORATORIO' | 'PENDIENTE_HARDWARE_LOCAL';
  lector_esperado: string;
  lector_fisico_en_servidor: false;
  pasarela_refirma_configurada: boolean;
  pasarela_refirma_estado: 'ESPECIFICACION_PROPUESTA_SIN_COMPONENTE_LOCAL';
  verificador_pades_activo: true;
  tabla_evidencia_m59_instalada: boolean;
  perfil_certificado_oficial_reniec: boolean;
  emision_oficial_habilitada: boolean;
  observaciones: string[];
}

export interface ContextoPreparacionFirmaMemorando {
  preparacion_id: string;
  documento_interno_id: string;
  numero_documento: string;
  cvd_reservado: string;
  cvd_estado_publico: 'INACTIVO_PENDIENTE_FIRMA_Y_EMISION';
  sha256_preparado_base: string;
  sha256_firmable_cvd: string;
  algoritmo_recomendado: 'SHA256withRSA';
  firmante_autorizado: {
    usuario_id: string;
    persona_id: string;
    dni: string;
    nombre_completo: string;
  };
  url_paquete_pdf: string;
  expira_en: string;
}

export interface EvidenciaFirmaDocumentoInternoDto {
  firma_documento_interno_id: string;
  documento_interno_id: string;
  cvd: string;
  cvd_estado_publico: 'INACTIVO_NO_EMITIDO' | 'ACTIVO_EMITIDO';
  firmante_nombre: string;
  firmante_dni: string;
  certificado_emisor: string;
  certificado_serial: string;
  certificado_thumbprint: string;
  certificado_valido_desde: string;
  certificado_valido_hasta: string;
  algoritmo_firma: string;
  proveedor_firma: string;
  nivel_confianza: 'OFICIAL_RENIEC' | 'LABORATORIO_NO_OFICIAL';
  naturaleza_firma: 'PADES_PDF' | 'DETACHED_CMS';
  estado_verificacion: string;
  estado_revocacion: string;
  sha256_preparado: string;
  sha256_firmado: string;
  sha256_byte_range: string | null;
  s3_bucket: string;
  s3_key: string;
  fecha_sello_firma: string;
}

export interface MemorandoContenidoBorrador {
  documento_interno_id: string;
  plantilla_codigo?: string;
  plantilla_version?: number;
  datos_nsp?: DatosPlantillaNspDto | null;
  datos_oficio?: DatosOficioDto | null;
  datos_constancia?: DatosConstanciaDto | null;
  datos_resolucion?: DatosResolucionInstitucionalDto | null;
  datos_informe?: DatosInformeTecnicoDto | null;
  cuerpo: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  actualizado_en: string;
}

export interface MemorandoContenidoCongelado extends MemorandoContenidoBorrador {
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  area_emisora_id: string;
  area_emisora_codigo: string;
  area_emisora_nombre: string;
  sigla_emisor: string;
  area_destinataria_id: string | null;
  area_destinataria_codigo: string | null;
  area_destinataria_nombre: string | null;
  expediente_id: string | null;
  expediente_cut: string | null;
  asunto: string;
  referencia: string | null;
  anio_fiscal: number;
  numero_correlativo: number;
  numero_documento: string;
  preparado_por: string;
  preparado_por_nombre: string | null;
  preparado_en: string;
  sha256_contenido: string;
  sha256_pdf_preparado: string;
  huella_peticion_idempotencia: string;
}

export interface CapacidadesMemorandoActor {
  area_id: string | null;
  area_codigo: string | null;
  area_nombre: string | null;
  tipo_documental_codigo: 'MEM';
  puede_redactar: boolean;
  puede_revisar: boolean;
  puede_preparar_firma: boolean;
  puede_emitir_oficial: boolean;
  motivo_no_preparar_firma: string | null;
  sigla_documental: string | null;
  sigla_aprobada_oficial: boolean;
  motivo_bloqueo_sigla: string | null;
  bloqueado_por_gobernanza: boolean;
  firma_dnie_habilitada: boolean;
  emision_oficial_habilitada: boolean;
}

export type EstadoEntregaMemorando = 'PUESTO_A_DISPOSICION' | 'RECIBIDO' | 'ACUSADO';

export const emitirMemorandoSchema = z.object({
  confirmar_emision: z.literal(true, {
    message: 'Debe confirmar explícitamente la emisión oficial y puesta a disposición del documento.',
  }),
  sha256_firmado_esperado: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, { message: 'El hash sha256_firmado_esperado debe tener 64 caracteres hexadecimales.' })
    .optional()
    .nullable(),
  clave_idempotencia: z
    .string()
    .trim()
    .min(8, { message: 'La clave de idempotencia debe tener al menos 8 caracteres.' })
    .max(100, { message: 'La clave de idempotencia no puede exceder 100 caracteres.' })
    .optional(),
});

export type EmitirMemorandoDto = z.infer<typeof emitirMemorandoSchema>;

export const registrarRecepcionAcuseSchema = z.object({
  observacion: z.string().trim().max(500).optional().nullable(),
});

export type RegistrarRecepcionAcuseDto = z.infer<typeof registrarRecepcionAcuseSchema>;

export interface EventoEntregaMemorandoDto {
  evento_entrega_id: string;
  entrega_id: string;
  documento_interno_id: string;
  tipo_evento:
    | 'EMISION_Y_ENVIO'
    | 'PUESTA_A_DISPOSICION'
    | 'LECTURA_DESTINATARIO'
    | 'RECEPCION_CONFIRMADA'
    | 'ACUSE_RECIBO'
    | 'REINTENTO_NOTIFICACION';
  actor_usuario_id: string;
  actor_nombre?: string | null;
  area_actor_id?: string | null;
  area_actor_nombre?: string | null;
  detalle: Record<string, unknown>;
  correlation_id: string;
  registrado_en: string;
}

export interface EntregaMemorandoDto {
  entrega_id: string;
  documento_interno_id: string;
  area_emisora_id: string;
  area_emisora_codigo: string;
  area_emisora_nombre: string;
  area_destinataria_id: string;
  area_destinataria_codigo: string;
  area_destinataria_nombre: string;
  estado_entrega: EstadoEntregaMemorando;
  enviado_por: string;
  enviado_por_nombre?: string | null;
  enviado_en: string;
  puesto_a_disposicion_en: string;
  recibido_por?: string | null;
  recibido_por_nombre?: string | null;
  recibido_en?: string | null;
  acuse_por?: string | null;
  acuse_por_nombre?: string | null;
  acuse_en?: string | null;
  observacion_recepcion?: string | null;
  outbox_evento_id?: string | null;
  eventos?: EventoEntregaMemorandoDto[];
}

export interface MemorandoInstitucionalDto {
  documento_interno_id: string;
  tipo_documental_id: string;
  tipo_documental_codigo: string;
  tipo_documental_nombre: string;
  plantilla_codigo?: string;
  plantilla_version?: number;
  datos_nsp?: DatosPlantillaNspDto | null;
  area_emisora_id: string;
  area_emisora_nombre: string;
  area_emisora_codigo: string;
  sigla_emisor?: string | null;
  sigla_area_propuesta?: string | null;
  sigla_aprobada_oficial?: boolean;
  sigla_observaciones?: string | null;
  area_destinataria_id: string | null;
  area_destinataria_nombre: string | null;
  area_destinataria_codigo: string | null;
  datos_oficio?: DatosOficioDto | null;
  oficio_detalle?: OficioDetalleDto | null;
  oficio_historial?: OficioHistorialItemDto[];
  datos_constancia?: DatosConstanciaDto | null;
  constancia_detalle?: ConstanciaDetalleDto | null;
  constancia_historial?: ConstanciaHistorialItemDto[];
  datos_resolucion?: DatosResolucionInstitucionalDto | null;
  resolucion_detalle?: ResolucionDetalleDto | null;
  resolucion_historial?: ResolucionHistorialItemDto[];
  datos_informe?: DatosInformeTecnicoDto | null;
  informe_detalle?: InformeTecnicoDetalleDto | null;
  informe_historial?: InformeTecnicoHistorialItemDto[];
  expediente_id?: string | null;
  expediente_cut?: string | null;
  asunto: string;
  referencia?: string | null;
  cuerpo?: string;
  contenido_estructurado?: ContenidoEstructuradoDoc | null;
  remitente_cargo?: string | null;
  remitente_nombre?: string | null;
  destinatario_cargo?: string | null;
  destinatario_nombre?: string | null;
  creado_por: string;
  creado_por_nombre?: string | null;
  emitido_por?: string | null;
  emitido_por_nombre?: string | null;
  estado: EstadoDocumentoInterno;
  creado_en: string;
  actualizado_en: string;
  emitido_en?: string | null;
  firmado_en?: string | null;
  anio_fiscal?: number | null;
  numero_correlativo?: number | null;
  numero_documento?: string | null;
  clave_idempotencia?: string | null;
  sha256_preliminar?: string | null;
  sha256_contenido?: string | null;
  sha256_firmado?: string | null;
  cvd?: string | null;
  estado_entrega?: EstadoEntregaMemorando | null;
  enviado_en?: string | null;
  recibido_en?: string | null;
  acuse_en?: string | null;
  idempotente?: boolean;
}
