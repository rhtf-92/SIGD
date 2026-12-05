import axios from "axios";
import { apiClient } from "../api/client";
import { resolverUrlBackend } from "../hooks/useCvdPublicVerification";
import type { RegistroCvdItem, TipoDocumentoCvd } from "./cvdService";

export const DNIE_AGENT_URL =
  (import.meta.env.VITE_DNIE_AGENT_URL as string | undefined)?.replace(/\/+$/, "") ||
  "http://127.0.0.1:47890";

export interface DnieReaderInfo {
  name: string;
  cardPresent: boolean;
  atrHex: string | null;
  stateLabel: string;
  isMute?: boolean;
  isInUse?: boolean;
  cardGeneration?: string | null;
}

export interface DnieAgentStatus {
  agent: string;
  version: string;
  platform: string;
  smartCardServiceActive: boolean;
  certPropServiceActive?: boolean;
  serviceMessage: string;
  readers: DnieReaderInfo[];
  certificatesCount: number;
  certificates?: DnieCertificateInfo[];
  hiddenCachedCount?: number;
  dnieDetected: boolean;
  diagnosticCode?: string;
  diagnosticHint?: string;
  timestampIso: string;
}

export interface DnieCertificateInfo {
  thumbprint: string;
  subject: string;
  commonName: string;
  dni: string | null;
  issuer: string;
  issuerCn: string;
  notBeforeIso: string;
  notAfterIso: string;
  isExpired: boolean;
  keyAlgorithm: string;
  providerName: string;
  isSmartCard: boolean;
  isReniecDnie: boolean;
  certificatePem: string;
}

export interface DnieSignCmsResponse {
  signatureHex: string;
  signatureBase64: string;
  certificatePem: string;
  signerCommonName: string;
  signerDni: string | null;
  issuer: string;
  thumbprint: string;
  signedAtIso: string;
}

export interface PrepararFirmaDniePayload {
  numeroDocumento: string;
  tipoDocumento: TipoDocumentoCvd;
  asunto: string;
  codigoExpediente?: string;
  firmanteNombre?: string;
  firmanteCargo: string;
  firmanteDni?: string | null;
  certificatePem?: string;
  certificadoThumbprint?: string;
  certificadoProveedor?: string;
  motivoFirma?: string;
  pdfBase64?: string;
  nombreArchivo?: string;
}

export interface PrepararFirmaDnieRespuesta {
  sessionId: string;
  cvd: string;
  bytesToSignBase64: string;
  sha256ByteRange: string;
  expiraEnSegundos: number;
}

export interface CompletarFirmaDniePayload {
  sessionId: string;
  signatureHex: string;
  certificatePem: string;
  thumbprint?: string;
  signerDni?: string | null;
}

export interface CompletarFirmaDnieRespuesta {
  registro: RegistroCvdItem;
  firmaDnie: {
    formato: string;
    certificadoCommonName: string;
    certificadoEmisor: string;
    dniCertificado: string | null;
    numeroSerie: string;
    huellaCertificadoSha256: string;
    codigoFirmaDigital?: string;
    hashIdentidadDnieSha256?: string;
    datosDnieEncriptadosAes256?: string;
    thumbprint: string | null;
    vigenteHasta: string;
  };
  urlVerificacion: string;
  urlDescargaPdf: string;
}

export async function verificarAgenteDnie(): Promise<DnieAgentStatus> {
  const { data } = await axios.get<DnieAgentStatus>(`${DNIE_AGENT_URL}/api/dnie/status`, {
    timeout: 10000,
  });
  return data;
}

export async function listarCertificadosDnie(): Promise<DnieCertificateInfo[]> {
  const { data } = await axios.get<{ certificates: DnieCertificateInfo[] }>(
    `${DNIE_AGENT_URL}/api/dnie/certificates`,
    { timeout: 10000 },
  );
  return data.certificates ?? [];
}

/**
 * Consulta estado del lector y certificados en una sola llamada secuencial
 * (evita contención sobre el chip SmartCard y reintenta 1 vez si el driver tarda).
 */
export async function consultarEstadoYCertificadosDnie(): Promise<{
  status: DnieAgentStatus;
  certificates: DnieCertificateInfo[];
}> {
  let status: DnieAgentStatus;
  try {
    status = await verificarAgenteDnie();
  } catch (err) {
    if (axios.isAxiosError(err) && err.code === "ECONNABORTED") {
      await new Promise((r) => setTimeout(r, 400));
      status = await verificarAgenteDnie();
    } else {
      throw err;
    }
  }

  if (Array.isArray(status.certificates)) {
    return { status, certificates: status.certificates };
  }
  const certificates = await listarCertificadosDnie();
  return { status, certificates };
}

export async function firmarCmsConDnie(
  thumbprint: string,
  dataBase64: string,
): Promise<DnieSignCmsResponse> {
  const { data } = await axios.post<DnieSignCmsResponse>(
    `${DNIE_AGENT_URL}/api/dnie/sign-cms`,
    { thumbprint, dataBase64 },
    { timeout: 120000 },
  );
  return data;
}

export async function prepararFirmaDnie(
  payload: PrepararFirmaDniePayload,
): Promise<PrepararFirmaDnieRespuesta> {
  const { data } = await apiClient.post<PrepararFirmaDnieRespuesta>(
    "/api/v1/firma/dnie/preparar",
    payload,
  );
  return data;
}

export async function completarFirmaDnie(
  payload: CompletarFirmaDniePayload,
): Promise<CompletarFirmaDnieRespuesta> {
  const { data } = await apiClient.post<CompletarFirmaDnieRespuesta>(
    "/api/v1/firma/dnie/completar",
    payload,
  );
  return {
    ...data,
    urlDescargaPdf: resolverUrlBackend(data.urlDescargaPdf),
    registro: {
      ...data.registro,
      urlDescargaPdf: data.registro.urlDescargaPdf
        ? resolverUrlBackend(data.registro.urlDescargaPdf)
        : null,
    },
  };
}
