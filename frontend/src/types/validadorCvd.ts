import type { TipoActoAdministrativo } from "./firmaDigital";

export interface FirmanteValidacion {
  nombre: string;
  cargo: string;
  fechaFirma: string;
  entidadCertificadora: string;
}

export interface DocumentoValidacionCvd {
  numeroDocumento: string;
  tipo: TipoActoAdministrativo;
  asunto: string;
  fechaEmision: string;
  firmantes: FirmanteValidacion[];
  hashIntegridadSha256: string;
  urlDescargaAutentica: string;
}

export interface ReciboValidacionTesoreria {
  codigoRecibo: string;
  codigoPago: string;
  concepto: string;
  monto: number;
  estado: string;
  codigoExpediente: string | null;
  fechaPago: string | null;
}

export interface ValidacionCVDResult {
  esValido: boolean;
  tipoValidacion?: string;
  cvd: string;
  documento: DocumentoValidacionCvd | null;
  recibo?: ReciboValidacionTesoreria | null;
  selloTiempoTsa: string | null;
  mensajeSeguridad: string;
  evidencia?: {
    firmante: string | null;
    hashSha256: string;
    fechaSelloTsa: string | null;
    naturalezaFirma?: 'FIRMA_LABORATORIO' | 'FIRMA_DIGITAL_OFICIAL' | 'EVIDENCIA_INCOMPLETA';
    esFirmaLaboratorio?: boolean;
    proveedorFirma?: string | null;
    algoritmoFirma?: string | null;
    integridadArchivo?: 'VERIFICADA' | 'ARTEFACTO_INEXISTENTE_O_VACIO';
  };
}

export interface ErrorValidacionCvd {
  titulo: string;
  detalle: string;
  codigoEstado: number;
}
