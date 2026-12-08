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

/** Mismo tope por archivo que wizard y Storage: 25 MiB. */
export const TAMANO_MAXIMO_BYTES = 25 * 1024 * 1024;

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
      message: 'El archivo supera el maximo permitido de 25 MiB.',
    }),
    hashSha256,
    storagePath: z.string().trim().max(512).optional(),
    idRequisito: z.string().uuid('El idRequisito debe ser un UUID valido.').optional().nullable(),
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
      )
      .optional()
      .nullable(),
    // El padron canonico usa sigd_auth.persona.id_persona UUID (02_sigd_auth.sql:26).
    // El identificador del administrado llega como UUID string, igual que el
    // expediente; no se aceptan enteros ni conversiones desde BIGINT.
    idPersona: z
      .string()
      .trim()
      .uuid('El administrado debe ser un UUID valido del padron (sigd_auth.persona.id_persona).'),
    // Columna NOT NULL de sigd_tra.expediente (05_sigd_tra.sql:96). Se admite opcional
    // para resolver por omisión el tipo documental activo institucional si no se envía.
    tipoDocumentalId: z
      .string()
      .trim()
      .uuid('El tipo documental debe ser un UUID valido de sigd_doc.tipo_documento.')
      .optional(),
    // Identificador de la version TUPA APROBADA publicada en
    // sigd_doc.tupa_registro_version. Obligatorio si el usuario selecciona TUPA;
    // ausente o null para flujo libre.
    registroVersionId: z
      .string()
      .trim()
      .uuid('registroVersionId debe ser un UUID valido de sigd_doc.tupa_registro_version.')
      .optional()
      .nullable(),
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
    idUsuarioCreador: z.string().uuid().optional().nullable(),
    canalIngreso: z.string().optional(),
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

export type AdjuntoRadicacionInput = z.infer<typeof adjuntoRadicacionSchema>;
export type RadicacionVirtualInput = z.infer<typeof radicacionVirtualSchema>;
export type ConsultaPublicaParams = z.infer<typeof consultaPublicaParamsSchema>;

/** Parametro de ruta para lecturas de contexto TUPA por expediente (UUID canonico). */
export const expedienteTupaParamsSchema = z
  .object({
    expedienteId: z
      .string()
      .trim()
      .uuid('El identificador del expediente debe ser un UUID valido.'),
  })
  .strict();

export type ExpedienteTupaParams = z.infer<typeof expedienteTupaParamsSchema>;

export const mesaPartesDigitalSchema = z
  .object({
    tipoPersona: z.enum(['NATURAL', 'JURIDICA']),
    tipoDocumento: z.enum(['DNI', 'CE', 'RUC']),
    numeroDocumento: z.string().trim().min(8).max(20),
    nombres: z.string().trim().optional(),
    apellidoPaterno: z.string().trim().optional(),
    apellidoMaterno: z.string().trim().optional(),
    razonSocial: z.string().trim().optional(),
    representanteLegal: z.string().trim().optional(),
    dniRepresentante: z.string().trim().optional(),
    correo: z.string().trim().toLowerCase().max(150).optional().default(''),
    celular: z.string().trim().optional(),
    direccion: z.string().trim().optional(),
    ubigeoDistrito: z.string().trim().optional(),
    asunto: z.string().trim().min(5, 'El asunto debe tener al menos 5 caracteres.').max(500),
    registroVersionId: z.string().uuid('registroVersionId debe ser un UUID válido de tupa_registro_version.'),
    programaEstudioId: z.string().uuid('programaEstudioId debe ser un UUID válido.').optional().nullable(),
    programaEstudios: z.string().trim().max(100).optional().nullable(),
    modalidadEntrega: z.enum(['CASILLA_CUENTA', 'DIGITAL_EMAIL', 'RECOJO_PRESENCIAL']).optional(),
    verificacionCorreoId: z.string().uuid().optional(),
    tokenVerificacionCorreo: z.string().trim().min(16).max(200).optional(),
    documentos: z
      .array(
        z.object({
          idRequisito: z.string().uuid().optional(),
          nombreArchivo: z.string().trim().min(1, 'El nombre de archivo es obligatorio.'),
          mimeType: z
            .string()
            .default('application/pdf')
            .refine((m) => m.toLowerCase() === 'application/pdf', {
              message: 'Solo se admiten archivos en formato PDF (application/pdf).',
            }),
          hashSha256: z.string().optional(),
          tamanioBytes: z.number().int().optional(),
          base64Content: z.string().optional(),
          totalPaginas: z.number().int().min(1).optional(),
        })
      )
      .default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    const correo = (data.correo ?? '').trim();
    const exigeCorreo = data.modalidadEntrega !== 'RECOJO_PRESENCIAL';
    if (exigeCorreo && !correo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['correo'],
        message: 'El correo electrónico es obligatorio salvo que elija recojo presencial sin correo.',
      });
      return;
    }
    if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['correo'],
        message: 'El correo electrónico no tiene un formato válido.',
      });
    }
  });

export type MesaPartesDigitalInput = z.infer<typeof mesaPartesDigitalSchema>;

export const consultaPublicaQuerySchema = z
  .object({
    documento: z.string().trim().min(4).max(20).optional(),
    numeroDocumento: z.string().trim().min(4).max(20).optional(),
  })
  .strip();

export type ConsultaPublicaQuery = z.infer<typeof consultaPublicaQuerySchema>;

export const solicitudVinculacionSchema = z
  .object({
    cut: z
      .string()
      .trim()
      .transform((val) => val.toUpperCase())
      .refine((val) => REGEX_CUT.test(val), {
        message: 'El CUT debe cumplir la máscara EXP-YYYY-XXXXXX.',
      }),
    motivo: z.string().trim().max(500).optional(),
  })
  .strict();

export type SolicitudVinculacionInput = z.infer<typeof solicitudVinculacionSchema>;

export const resolverVinculacionSchema = z
  .object({
    decision: z.enum(['APROBADA', 'RECHAZADA']),
    motivoRechazo: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (data.decision === 'RECHAZADA' && (!data.motivoRechazo || data.motivoRechazo.trim().length === 0)) {
        return false;
      }
      return true;
    },
    {
      message: 'Debe especificar el motivo del rechazo.',
      path: ['motivoRechazo'],
    }
  );

export type ResolverVinculacionInput = z.infer<typeof resolverVinculacionSchema>;

export const solicitarVerificacionCorreoSchema = z
  .object({
    correo: z.string().trim().toLowerCase().email('El correo electrónico no tiene un formato válido.').max(150),
    documentoIdentidad: z.string().trim().min(8, 'El documento de identidad es obligatorio.').max(20),
  })
  .strict();

export const confirmarVerificacionCorreoSchema = z
  .object({
    verificacionId: z.string().uuid('El identificador de verificación no es válido.'),
    correo: z.string().trim().toLowerCase().email('El correo electrónico no tiene un formato válido.').max(150),
    documentoIdentidad: z.string().trim().min(8).max(20),
    codigo: z.string().trim().regex(/^\d{6}$/, 'El código temporal debe tener exactamente 6 dígitos.'),
  })
  .strict();

export const descargaEnlaceTemporalSchema = z
  .object({
    documentoIdentidad: z.string().trim().min(8, 'Debe ingresar su documento de identidad para validar titularidad.').max(20),
    correo: z.string().trim().toLowerCase().email().max(150).optional(),
  })
  .strict();

export const actualizarModalidadEntregaSchema = z
  .object({
    modalidad: z.enum(['CASILLA_CUENTA', 'DIGITAL_EMAIL', 'RECOJO_PRESENCIAL']),
    correoDestino: z.string().trim().toLowerCase().email().max(150).optional(),
    verificacionCorreoId: z.string().uuid().optional(),
    tokenVerificacionCorreo: z.string().trim().min(16).max(200).optional(),
  })
  .strict();

export const entregaPresencialSchema = z
  .object({
    codigoRecojo: z.string().trim().min(6).max(32),
    receptorTipo: z.enum(['TITULAR', 'REPRESENTANTE_AUTORIZADO']),
    receptorNombre: z.string().trim().min(3, 'Debe registrar el nombre completo de quien recibe el documento.').max(200),
    receptorDocumento: z.string().trim().min(8, 'Debe registrar el documento de identidad del receptor.').max(20),
    cartaPoderReferencia: z.string().trim().max(120).optional(),
    observacion: z.string().trim().max(500).optional(),
  })
  .strict();

export const reemitirTicketSchema = z
  .object({
    motivo: z.string().trim().min(8, 'Debe indicar el motivo de anulación o pérdida (mínimo 8 caracteres).').max(400),
  })
  .strict();

export const anularTicketSchema = z
  .object({
    motivo: z.string().trim().min(8, 'Debe indicar el motivo de anulación del ticket (mínimo 8 caracteres).').max(400),
  })
  .strict();
