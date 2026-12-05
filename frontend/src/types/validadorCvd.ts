export interface FirmanteValidacion {
  nombre: string;
  cargo: string;
  fechaFirma: string;
  entidadCertificadora: string;
}

export interface DocumentoValidacionCvd {
  numeroDocumento: string;
  tipo: string;
  asunto: string;
  codigoExpediente?: string | null;
  fechaEmision: string;
  firmantes: FirmanteValidacion[];
  hashIntegridadSha256: string;
  urlDescargaAutentica: string;
}

export type IntegridadArchivoCvd = "COINCIDE" | "ALTERADO" | "REVOCADO";

export interface ValidacionCVDResult {
  esValido: boolean;
  cvd: string;
  estado?: string;
  motivoEstado?: string | null;
  integridadArchivo?: IntegridadArchivoCvd | null;
  hashArchivoSubido?: string | null;
  hashRegistrado?: string | null;
  documento: DocumentoValidacionCvd | null;
  selloTiempoTsa: string | null;
  mensajeSeguridad: string;
}

export interface ErrorValidacionCvd {
  titulo: string;
  detalle: string;
  codigoEstado: number;
}
