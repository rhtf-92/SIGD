import { z } from 'zod';

export const ModalidadOrigenDigitalizadoEnum = z.enum([
  'FISICO_DIGITALIZADO',
  'COPIA_DIGITALIZADA',
  'ELECTRONICO_SIGD',
]);

export const CategoriaDocumentoFisicoEnum = z.enum([
  'REGISTRO_NOTAS',
  'EXAMEN_CORREGIDO',
  'ACTA_ACADEMICA',
  'CERTIFICADO',
  'CONSTANCIA',
  'MEMORANDO',
  'INFORME',
  'DOCUMENTO_FIRMADO_SELLADO',
  'OTRO',
]);

export const adjuntarDocumentoSchema = z.object({
  nombreArchivo: z.string().min(1, 'El nombre del archivo es requerido.').max(255),
  tamanoBytes: z.number().int().positive().max(26_214_400, 'El archivo excede el tamaño máximo permitido de 25 MB.'),
  mimeType: z.literal('application/pdf', {
    errorMap: () => ({ message: 'Únicamente se admiten documentos en formato PDF.' }),
  }),
  sha256Hash: z.string().length(64).regex(/^[a-fA-F0-9]{64}$/, 'El hash SHA-256 debe contener 64 caracteres hexadecimales.'),
  storagePath: z.string().regex(/^expedientes\/\d{4}\/[0-9a-f-]+\.pdf$/i, 'La ruta de almacenamiento institucional no es válida.'),
  tipoDocumentalId: z.string().uuid('El identificador del tipo documental debe ser un UUID válido.').optional(),
  tipoDocumentalCodigo: z.string().optional(),
  folios: z.coerce.number().int().positive('La cantidad de folios debe ser mayor a cero.').default(1),
  modalidadOrigen: ModalidadOrigenDigitalizadoEnum.optional().default('FISICO_DIGITALIZADO'),
  categoriaFisica: CategoriaDocumentoFisicoEnum.optional().default('OTRO'),
  procedencia: z.string().trim().min(3, 'Indique la procedencia del documento físico.').max(240).optional(),
  contieneFirmaManuscritaFisica: z.boolean().optional().default(false),
  esSustentoObligatorio: z.boolean().optional().default(false),
  documentoSubsanacionDeId: z.string().uuid().optional().nullable(),
}).strict();

export type AdjuntarDocumentoInput = z.infer<typeof adjuntarDocumentoSchema>;

export interface ResultadoDigitalizacion {
  documentoId: string;
  expedienteId: string;
  nombreArchivo: string;
  folios: {
    folioInicio: number;
    folioFin: number;
    cantidad: number;
  };
  sha256: string;
  s3Bucket: string;
  s3Key: string;
  creadoEn: string;
}
