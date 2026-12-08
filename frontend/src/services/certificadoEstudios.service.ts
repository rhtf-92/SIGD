import { apiClient } from '../api/client';

export interface UnidadDidacticaCertificadoDto {
  semestre: string;
  unidadDidactica: string;
  creditos?: number | null;
  calificacion?: string | number | null;
}

export interface CertificadoEstudiosDetalleDto {
  certificadoId: string;
  expedienteId: string;
  cut: string;
  documentoInternoId: string;
  tipoDocumentalCodigo: string;
  plantillaCodigo: string;
  plantillaVersion: number;
  numeroDocumento: string | null;
  numeroCorrelativo: number | null;
  estadoDocumental: string;
  estadoDocumentoInterno: string;
  fuenteDatosAcademicos: 'NO_INTEGRADO' | 'DEMO_SINTETICA_LAB' | 'SISTEMA_ACADEMICO_VERIFICADO';
  esDemoSintetica: boolean;
  esSoloLaboratorio: boolean;
  formatoAprobadoOficial: boolean;
  firmaHabilitadaOficial: boolean;
  codigoVerificacion: string;
  versionDocumental: number;
  sha256Pdf: string | null;
  datosEstudiante: Record<string, unknown>;
  datosAcademicos: Record<string, unknown>;
  datosFaltantes: string[];
  observacionRevision: string | null;
  creadoEn: string;
  actualizadoEn: string;
  historial: Array<{
    historialId: string;
    versionDocumental: number;
    tipoEvento: string;
    estadoAnterior: string | null;
    estadoPosterior: string;
    actorNombre: string | null;
    sha256Pdf: string | null;
    metadatos: Record<string, unknown>;
    creadoEn: string;
  }>;
}

export interface ContextoCertificadoExpedienteDto {
  expedienteId: string;
  cut: string;
  tupaCodigoRef: string | null;
  tupaDenominacion: string | null;
  aplicaCertificadoEstudios: boolean;
  pagoValidado: boolean;
  estadoRutaDoc: string | null;
  areaCustodiaCodigo: string | null;
  secAcadRecibio: boolean;
  esSoloLaboratorio: boolean;
  requiereResolucionDirectoral: false;
  datosDisponibles: {
    estudianteNombre: string;
    estudianteDni: string | null;
    programaEstudioId: string | null;
    programaEstudioCodigo: string | null;
    programaEstudioNombre: string | null;
    nivelFormacion: string | null;
    duracionSemestres: number | null;
    unidadEmisoraCodigo: string;
    unidadEmisoraNombre: string;
  };
  datosFaltantes: string[];
  dependenciasPendientes: string[];
  capacidades: {
    puedeConsultar: boolean;
    puedePrepararBorrador: boolean;
    motivoBloqueoPreparacion: string | null;
    puedePrepararFirmaOficial: boolean;
    puedeEmitirOficial: boolean;
    motivoBloqueoOficial: string;
  };
  certificado: CertificadoEstudiosDetalleDto | null;
}

const BASE = '/api/v1/documentos/certificados-estudios';

export const certificadoEstudiosService = {
  async obtenerContextoExpediente(expedienteId: string): Promise<ContextoCertificadoExpedienteDto> {
    const resp = await apiClient.get<ContextoCertificadoExpedienteDto>(`${BASE}/expediente/${expedienteId}`);
    return resp.data;
  },

  async prepararBorrador(
    expedienteId: string,
    payload: {
      fuenteDatosAcademicos?: 'NO_INTEGRADO' | 'DEMO_SINTETICA_LAB';
      periodoAcademico?: string | null;
      semestresCursados?: string | null;
      codigoEstudiante?: string | null;
      unidadesDidacticas?: UnidadDidacticaCertificadoDto[];
      observaciones?: string | null;
    },
  ): Promise<ContextoCertificadoExpedienteDto> {
    const resp = await apiClient.post<ContextoCertificadoExpedienteDto>(
      `${BASE}/expediente/${expedienteId}/preparar`,
      payload,
    );
    return resp.data;
  },

  async descargarPdfBlob(certificadoId: string): Promise<Blob> {
    const resp = await apiClient.get(`${BASE}/${certificadoId}/pdf`, { responseType: 'blob' });
    return resp.data as Blob;
  },
};
