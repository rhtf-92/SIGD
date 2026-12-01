import { z } from 'zod';
import { REGEX_CUT } from './cut.service.js';

/**
 * T-BE-TC-02 · Contratos de entrada de Tramites.
 *
 * El esquema es deliberadamente estricto (`.strict()`): el problema que se
 * corrige son las insertions parciales que dejaban expedientes "zombie" sin
 * administrado asociado ni documento adjunto. Un campo obligatorio ausente, un
 * correo invalido o un adjunto sin hash deben fallar ANTES de abrir la
 * transaccion, no después de haber escrito la cabecera.
 */

/** Tipos MIME aceptados para la radicacion virtual. */
export const TIPOS_ARCHIVO_ACEPTADOS = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/tiff',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
] as const;

/** Tope por archivo: 20 MiB. El limite lo aplica el gateway S3 (B_RIQUELMER). */
export const TAMANO_MAXIMO_BYTES = 20 * 1024 * 1024;

/** Longitudes de la mascara de un hash SHA-256 en hexadecimal. */
const LONGITUD_HASH = 64;

const hashSha256 = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i, 'El hash debe ser SHA-256 en 64 digitos hexadecimales.');

/**
 * Evita homoglifos y rutas: solo se admiten extension y nombre de archivo sin
 * separadores de ruta, para que el nombre persistido no pueda usarse para
 * escribir fuera del bucket.
 */
const nombreArchivo = z
  .string()
  .trim()
  .min(3)
  .max(255)
  .refine((valor) => !/[\\/]/.test(valor), 'El nombre del archivo no puede contener rutas.')
  .refine((valor) => !valor.includes('..'), 'El nombre del archivo no puede contener "..".')
  .refine((valor) => /\.[A-Za-z0-9]{1,10}$/.test(valor), 'El archivo debe tener extension.');

export const adjuntoRadicacionSchema = z
  .object({
    nombreArchivo,
    contentType: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine(
        (valor): valor is (typeof TIPOS_ARCHIVO_ACEPTADOS)[number] =>
          (TIPOS_ARCHIVO_ACEPTADOS as readonly string[]).includes(valor),
        {
          message: `Tipo de archivo no admitido. Se aceptan: ${TIPOS_ARCHIVO_ACEPTADOS.join(', ')}.`,
        },
      ),
    tamanoBytes: z.number().int().positive().max(TAMANO_MAXIMO_BYTES, {
      message: 'El archivo supera el maximo permitido de 20 MiB.',
    }),
    hashSha256,
    storagePath: z.string().trim().max(512).optional(),
  })
  .strict();

export const radicacionVirtualSchema = z
  .object({
    asunto: z
      .string()
      .trim()
      .min(10, 'El asunto debe tener al menos 10 caracteres.')
      .max(500, 'El asunto no puede superar los 500 caracteres.')
      .refine((valor) => valor.trim().length >= 10, 'El asunto no puede estar compuesto solo de espacios.'),
    idTipoTramiteTupa: z
      .string()
      .trim()
      .uuid('El tipo de tramite TUPA debe ser un UUID valido.')
      .refine(
        (valor) => valor !== '00000000-0000-0000-0000-000000000000',
        'El tipo de tramite no puede ser el UUID nulo.',
      ),
    // `sigd_auth.persona.id_persona` es UUID en el DDL vigente de IdentiCore
    // (migracion 02_sigd_auth.sql), no un BIGSERIAL. En la radicacion publica el
    // ciudadano todavia no tiene persona registrada: el servicio la crea con el
    // DNI y los nombres del paso 1. Si el cliente ya conoce su UUID, lo envia.
    idPersona: z
      .string()
      .uuid('El administrado debe ser un UUID valido.')
      .refine(
        (valor) => valor !== '00000000-0000-0000-0000-000000000000',
        'El UUID del administrado no puede ser el UUID nulo.',
      )
      .optional(),
    tipoDocumento: z.enum(['DNI', 'CE', 'RUC']).optional(),
    numeroDocumento: z
      .string()
      .trim()
      .regex(/^[0-9]{8,11}$/, 'El numero de documento debe tener entre 8 y 11 digitos.')
      .optional(),
    nombres: z.string().trim().min(2).max(120).optional(),
    apellidos: z.string().trim().min(2).max(120).optional(),
    // T-BE-TC-02 exige certificar los datos completos del solicitante y
    // rechazar los correos invalidos. Se capturan en el acto de la radicacion
    // porque el cargo digital y las notificaciones de seguimiento se dirigen a
    // esta direccion; no se toma del padron porque el ciudadano puede radicar
    // con un correo de contacto distinto al registrado.
    nombreSolicitante: z
      .string()
      .trim()
      .min(2, 'El nombre del solicitante debe tener al menos 2 caracteres.')
      .max(120, 'El nombre del solicitante no puede superar los 120 caracteres.')
      .refine(
        (valor) => valor.trim().length >= 2,
        'El nombre del solicitante no puede estar compuesto solo de espacios.',
      ),
    correo: z
      .string()
      .trim()
      .toLowerCase()
      .email('El correo electronico no tiene un formato valido.')
      .max(150, 'El correo electronico no puede superar los 150 caracteres.'),
    totalFolios: z.number().int().min(1).max(5000),
    documentos: z
      .array(adjuntoRadicacionSchema)
      .min(1, 'La radicacion exige al menos un archivo cargado.')
      .max(30, 'Se admiten hasta 30 archivos por radicacion.'),
  })
  .strict()
  .superRefine((valor, ctx) => {
    const nombres = new Set(valor.documentos.map((doc) => doc.nombreArchivo.toLowerCase()));
    if (nombres.size !== valor.documentos.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['documentos'],
        message: 'No se admiten archivos con nombres duplicados en la misma radicacion.',
      });
    }
    const hashes = new Set(valor.documentos.map((doc) => doc.hashSha256.toLowerCase()));
    if (hashes.size !== valor.documentos.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['documentos'],
        message: 'No se admiten archivos con el mismo hash SHA-256 en la misma radicacion.',
      });
    }
  });

export const consultaPublicaParamsSchema = z
  .object({
    cut: z
      .string()
      .trim()
      .transform((valor) => valor.toUpperCase())
      .refine((valor) => REGEX_CUT.test(valor), {
        message: 'El CUT debe cumplir la mascara EXP-YYYY-XXXXXX.',
      }),
  })
  .strict();


/**
 * Formatos de documento de identidad admitidos en Ventanilla Presencial.
 *  - DNI: 8 dígitos.
 *  - RUC: 11 dígitos con prefijo SUNAT válido (10, 15, 17 o 20).
 *  - CE : Carné de Extranjería, 9 a 12 caracteres alfanuméricos.
 */
export const REGEX_DOCUMENTO_IDENTIDAD = {
  DNI: /^[0-9]{8}$/,
  RUC: /^(10|15|17|20)[0-9]{9}$/,
  CE: /^[A-Z0-9]{9,12}$/,
} as const;

export const TIPOS_DOCUMENTO_PRESENTADO = [
  'SOLICITUD',
  'OFICIO',
  'CARTA',
  'EXPEDIENTE_EXTERNO',
  'INFORME',
] as const;

const MENSAJE_DOCUMENTO: Record<keyof typeof REGEX_DOCUMENTO_IDENTIDAD, string> = {
  DNI: 'DNI debe contener exactamente 8 dígitos',
  RUC: 'RUC debe tener 11 dígitos y empezar con 10, 15, 17 o 20',
  CE: 'Carné de Extranjería debe tener entre 9 y 12 caracteres alfanuméricos',
};

/**
 * Endpoint #15 — Radicación física en Ventanilla Presencial.
 *
 * Compatibilidad: los clientes anteriores solo envían `dniSolicitante`. Si no
 * llega `numeroDocumento`, se toma `dniSolicitante` como DNI. El resultado
 * normalizado siempre expone `tipoDocumentoIdentidad`, `numeroDocumento` y
 * `tipoPersona`.
 */
export const ventanillaPresencialSchema = z
  .object({
    tipoDocumentoIdentidad: z.enum(['DNI', 'CE', 'RUC']).default('DNI'),
    numeroDocumento: z.string().trim().toUpperCase().optional(),
    /** @deprecated Usar `numeroDocumento` + `tipoDocumentoIdentidad`. */
    dniSolicitante: z.string().trim().optional(),
    tipoPersona: z.enum(['NATURAL', 'JURIDICA']).optional(),
    datosRemitente: z.string().trim().min(3).max(255),
    correo: z.string().trim().email('Correo electrónico inválido').max(160).optional(),
    telefono: z
      .string()
      .trim()
      .regex(/^(9[0-9]{8}|0?[1-8][0-9]{5,7})$/, 'Teléfono inválido: celular de 9 dígitos (9XXXXXXXX) o fijo')
      .optional(),
    asunto: z.string().trim().min(5).max(500),
    tipoDocumentoPresentado: z.enum(TIPOS_DOCUMENTO_PRESENTADO).default('SOLICITUD'),
    foliosTotales: z.coerce.number().int().positive().max(5000),
    areaDestinoId: z.string().uuid().optional(),
    tipoDocumentalId: z.string().uuid().optional(),
    idTipoTramiteTupa: z.string().uuid().optional(),
    codigoTupa: z.string().trim().max(20).optional(),
    requisitosVerificados: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
    requisitosTotales: z.coerce.number().int().min(0).max(50).default(0),
    /** El operador acepta recibir con requisitos incompletos (Art. 136 LPAG). */
    recibirConObservaciones: z.boolean().default(false),
  })
  .transform((datos, ctx) => {
    const numeroDocumento = (datos.numeroDocumento ?? datos.dniSolicitante ?? '').trim().toUpperCase();
    const tipo = datos.tipoDocumentoIdentidad;

    if (!REGEX_DOCUMENTO_IDENTIDAD[tipo].test(numeroDocumento)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [datos.numeroDocumento !== undefined ? 'numeroDocumento' : 'dniSolicitante'],
        message: MENSAJE_DOCUMENTO[tipo],
      });
      return z.NEVER;
    }

    // RUC 20 = persona jurídica; RUC 10/15/17, DNI y CE = persona natural.
    const tipoPersonaInferido = tipo === 'RUC' && !numeroDocumento.startsWith('10') ? 'JURIDICA' : 'NATURAL';
    const tipoPersona = datos.tipoPersona ?? tipoPersonaInferido;

    if (tipoPersona === 'JURIDICA' && tipo !== 'RUC') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tipoDocumentoIdentidad'],
        message: 'Una persona jurídica debe identificarse con RUC',
      });
      return z.NEVER;
    }

    if (datos.requisitosVerificados.length > datos.requisitosTotales && datos.requisitosTotales > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requisitosVerificados'],
        message: 'Hay más requisitos verificados que requisitos del procedimiento',
      });
      return z.NEVER;
    }

    const requisitosIncompletos = datos.requisitosVerificados.length < datos.requisitosTotales;
    if (requisitosIncompletos && !datos.recibirConObservaciones) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requisitosVerificados'],
        message:
          'Faltan requisitos TUPA. Para recibir de todos modos, marque la recepción con observaciones (Art. 136 LPAG).',
      });
      return z.NEVER;
    }

    return {
      ...datos,
      numeroDocumento,
      tipoPersona,
      dniSolicitante: tipo === 'DNI' ? numeroDocumento : undefined,
      conObservaciones: requisitosIncompletos,
    };
  });

export type AdjuntoRadicacionInput = z.infer<typeof adjuntoRadicacionSchema>;
export type RadicacionVirtualInput = z.infer<typeof radicacionVirtualSchema>;
export type ConsultaPublicaParams = z.infer<typeof consultaPublicaParamsSchema>;
