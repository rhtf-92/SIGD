import type { TipoActoAdministrativo } from "./firmaDigital";

export type EstadoDocumentalPublico =
  | "PENDIENTE_DE_FIRMA"
  | "FIRMADO_TECNICAMENTE_DEMO"
  | "DOCUMENTO_FISICO_DIGITALIZADO"
  | "EMITIDO_OFICIAL"
  | "ANULADO"
  | "SUSTITUIDO";

export type EstadoIntegridadPublica =
  | "VERIFICADA_EN_CUSTODIA"
  | "PENDIENTE_DE_FIRMA"
  | "NO_VERIFICABLE"
  | "COMPROMETIDA";

export interface FirmanteValidacion {
  nombre: string;
  titularCertificado?: string;
  cuentaInstitucional?: string | null;
  cargo: string | null;
  fechaFirma: string | null;
  entidadCertificadora: string | null;
  discrepanciaIdentidad?: boolean;
  detalleDiscrepancia?: string | null;
}

export interface IntegridadCustodiaCvd {
  estado: EstadoIntegridadPublica;
  verificadaEnMinio: boolean;
  sha256Referencia: string | null;
  detalle: string;
}

export interface DocumentoValidacionCvd {
  tipoDocumento?: string;
  correlativo?: string | null;
  numeroDocumento: string | null;
  referenciaDocumentoFisico?: string | null;
  tipo: TipoActoAdministrativo | string | null;
  asunto: string | null;
  fechaDocumento?: string | null;
  fechaEmision: string | null;
  dependenciaEmisora?: string;
  versionDocumental?: number;
  firmantes: FirmanteValidacion[];
  hashIntegridadSha256: string;
  urlDescargaAutentica: string;
}

export interface ValidacionCVDResult {
  encontrado?: boolean;
  origen?: "DOCUCORE_INSTITUCIONAL" | "FISICO_DIGITALIZADO" | string;
  esValido: boolean;
  valido?: boolean;
  cvd: string;
  estado?: string;
  estadoDocumental?: EstadoDocumentalPublico;
  etiquetaEstadoDocumental?: string;
  estadoFirmaDigital?: string;
  tipoFirma?: string;
  validacionCriptografica?: boolean;
  integridadBytesProtegidos?: boolean;
  integridadCustodia?: IntegridadCustodiaCvd;
  esDemostracionAcademica?: boolean;
  emisionOficial?: boolean;
  etiquetaCondicionAcademica?: string | null;
  documento: DocumentoValidacionCvd | null;
  selloTiempoTsa: string | null;
  mensajeSeguridad: string;
}

export interface ErrorValidacionCvd {
  titulo: string;
  detalle: string;
  codigoEstado: number;
}
