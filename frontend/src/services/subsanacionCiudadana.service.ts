import { apiClient } from "../api/client";

export interface DocumentoSubsanacionDto {
  documentoAdjuntoId: string;
  idRequisito?: string | null;
  nombreArchivo: string;
  sha256: string;
  tamanoBytes: number;
  folios?: number;
}

export interface RequisitoObservadoDetalleDto {
  idRequisito: string;
  nombre: string;
  descripcion: string | null;
  tipoRequisito: string;
  obligatorio: boolean;
  requiereArchivo: boolean;
  estadoActualRequisito: string;
  evidenciaPreviaId: string | null;
  documentoPrevioNombre: string | null;
}

export interface ObservacionExpedienteDto {
  idObservacion: string;
  expedienteId: string;
  numeroObservacion: number;
  estadoObservacion: "OBSERVADO" | "SUBSANADO" | "REVISADO" | "ANULADO";
  estadoAnteriorExpediente: string;
  motivo: string;
  areaObservacionId: string;
  areaObservacionNombre?: string | null;
  areaObservacionCodigo?: string | null;
  requisitosAfectados: string[];
  requisitosAfectadosDetalle?: RequisitoObservadoDetalleDto[];
  subsanadoEn?: string | null;
  motivoSubsanacion?: string | null;
  numeroConstancia?: string | null;
  canalSubsanacion?: string | null;
  documentosSubsanacion?: DocumentoSubsanacionDto[];
  fechaLimiteSubsanacion?: string | null;
  creadoEn: string;
}

export interface DtoObservacionActualCiudadana {
  expedienteId: string;
  cut: string;
  asunto: string;
  estadoExpediente: string;
  puedeSubsanar: boolean;
  motivoBloqueo: string | null;
  requiereDocumentoAdjunto: boolean;
  permiteSoloTexto: boolean;
  observacionActual: (ObservacionExpedienteDto & {
    requisitosAfectadosDetalle: RequisitoObservadoDetalleDto[];
  }) | null;
  historialObservaciones: ObservacionExpedienteDto[];
}

export interface ResultadoSubsanacionCiudadanaDto {
  ok: true;
  estado: "SUBSANADO";
  estadoRutaDoc: "SUBSANADO";
  expedienteId: string;
  cut: string;
  movimientoId: string;
  areaCustodiaId: string | null;
  numeroConstancia: string;
  fechaSubsanacion: string;
  canalSubsanacion: string;
  motivoSubsanacion: string;
  documentosAdjuntos: DocumentoSubsanacionDto[];
  constancia: {
    numeroConstancia: string;
    cut: string;
    fechaHora: string;
    estadoResultante: "SUBSANADO";
    canal: string;
    cantidadAdjuntos: number;
    hashIntegridad: string;
  };
}

export interface SolicitudAccesoOtpResponse {
  verificacionId: string;
  correo: string;
  estadoEnvio: string;
  smtpAceptado: boolean;
  expiraEnMinutos: number;
  mensaje: string;
}

export interface ConfirmacionAccesoOtpResponse {
  verificado: true;
  expedienteId: string;
  cut: string;
  estadoActual: string;
  correo: string;
  tokenSubsanacion: string;
  expiraEnMinutos: number;
}

export interface ArchivoSubsanacionPayload {
  nombreArchivo: string;
  contenidoBase64: string;
  idRequisito?: string | null;
}

const MAX_BYTES_PDF = 10 * 1024 * 1024;

export async function archivoPdfABase64(file: File): Promise<string> {
  const esPdf =
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf");
  if (!esPdf) {
    throw new Error(`El archivo "${file.name}" debe ser un documento PDF (.pdf).`);
  }
  if (file.size <= 0 || file.size > MAX_BYTES_PDF) {
    throw new Error(`El archivo "${file.name}" supera el límite de 10 MB o está vacío.`);
  }

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result) {
        reject(new Error(`No se pudo leer el archivo "${file.name}".`));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error(`Error leyendo el archivo "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function buildSubsanacionHeaders(tokenSubsanacion?: string | null): Record<string, string> | undefined {
  if (!tokenSubsanacion) return undefined;
  return { "x-subsanacion-token": tokenSubsanacion };
}

export const subsanacionCiudadanaService = {
  async solicitarAccesoPublico(
    cut: string,
    payload: { numeroDocumento: string; correo: string },
  ): Promise<SolicitudAccesoOtpResponse> {
    const { data } = await apiClient.post<SolicitudAccesoOtpResponse>(
      `/api/v1/tramites/consulta-publica/${encodeURIComponent(cut)}/subsanacion/solicitar-acceso`,
      payload,
    );
    return data;
  },

  async confirmarAccesoPublico(
    cut: string,
    payload: { numeroDocumento: string; correo: string; verificacionId: string; codigo: string },
  ): Promise<ConfirmacionAccesoOtpResponse> {
    const { data } = await apiClient.post<ConfirmacionAccesoOtpResponse>(
      `/api/v1/tramites/consulta-publica/${encodeURIComponent(cut)}/subsanacion/confirmar-acceso`,
      payload,
    );
    return data;
  },

  async obtenerObservacionActual(
    expedienteId: string,
    tokenSubsanacion?: string | null,
  ): Promise<DtoObservacionActualCiudadana> {
    const { data } = await apiClient.get<DtoObservacionActualCiudadana>(
      `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/observacion-actual`,
      { headers: buildSubsanacionHeaders(tokenSubsanacion) },
    );
    return data;
  },

  async enviarSubsanacion(
    expedienteId: string,
    payload: {
      textoRespuesta: string;
      documentosAdjuntos?: ArchivoSubsanacionPayload[];
      subsanacionesRequisitos?: Array<{
        idRequisito: string;
        evidenciaPreviaId?: string | null;
        observacion?: string | null;
      }>;
    },
    tokenSubsanacion?: string | null,
  ): Promise<ResultadoSubsanacionCiudadanaDto> {
    const { data } = await apiClient.post<ResultadoSubsanacionCiudadanaDto>(
      `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/subsanaciones`,
      payload,
      { headers: buildSubsanacionHeaders(tokenSubsanacion) },
    );
    return data;
  },

  async descargarConstanciaPdf(
    expedienteId: string,
    numeroConstancia: string,
    tokenSubsanacion?: string | null,
  ): Promise<void> {
    const response = await apiClient.get<Blob>(
      `/api/v1/tramites/expedientes/${encodeURIComponent(expedienteId)}/subsanaciones/${encodeURIComponent(numeroConstancia)}/constancia`,
      {
        headers: buildSubsanacionHeaders(tokenSubsanacion),
        responseType: "blob",
      },
    );
    const blob = new Blob([response.data], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Constancia_${numeroConstancia}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  },
};
