import { apiClient } from './client';

export type CategoriaDocumentoFisicoUI =
  | 'REGISTRO_NOTAS'
  | 'EXAMEN_CORREGIDO'
  | 'ACTA_ACADEMICA'
  | 'CERTIFICADO'
  | 'CONSTANCIA'
  | 'MEMORANDO'
  | 'INFORME'
  | 'DOCUMENTO_FIRMADO_SELLADO'
  | 'OTRO';

export interface AdjuntarDocumentoPayload {
  nombreArchivo: string;
  tamanoBytes: number;
  mimeType: 'application/pdf';
  sha256Hash: string;
  storagePath: string;
  tipoDocumentalId?: string;
  tipoDocumentalCodigo?: string;
  folios: number;
  modalidadOrigen?: 'FISICO_DIGITALIZADO' | 'COPIA_DIGITALIZADA' | 'ELECTRONICO_SIGD';
  categoriaFisica?: CategoriaDocumentoFisicoUI;
  procedencia?: string;
  contieneFirmaManuscritaFisica?: boolean;
  esSustentoObligatorio?: boolean;
  documentoSubsanacionDeId?: string | null;
}

export interface DigitalizacionResponse {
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

export async function adjuntarDocumentoDigitalizado(
  expedienteId: string,
  payload: AdjuntarDocumentoPayload,
): Promise<DigitalizacionResponse> {
  const response = await apiClient.post<DigitalizacionResponse>(
    `/api/v1/expedientes/${encodeURIComponent(expedienteId)}/documentos`,
    payload,
  );
  return response.data;
}
