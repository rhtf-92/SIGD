import { apiClient } from "../api/client";
import { resolverUrlBackend } from "../hooks/useCvdPublicVerification";

export const TIPOS_DOCUMENTO_CVD = [
  "RD",
  "CERT",
  "CONST",
  "OFICIO",
  "MEMO",
  "INF",
  "ACTA",
  "OTRO",
] as const;

export type TipoDocumentoCvd = (typeof TIPOS_DOCUMENTO_CVD)[number];
export type EstadoCvd = "VIGENTE" | "ANULADO" | "REVOCADO";

export interface RegistroCvdItem {
  cvdId: string;
  cvd: string;
  numeroDocumento: string;
  tipoDocumento: TipoDocumentoCvd;
  asunto: string;
  codigoExpediente: string | null;
  firmanteNombre: string;
  firmanteCargo: string;
  entidadCertificadora: string;
  sha256Documento: string;
  nombreArchivo: string | null;
  tamanoBytes: number | null;
  fechaEmision: string;
  fechaSelloTsa: string;
  estado: EstadoCvd;
  motivoEstado: string | null;
  tienePdf: boolean;
  urlVerificacion: string;
  urlDescargaPdf: string | null;
  creadoEn: string;
}

export interface ListadoRegistrosCvd {
  total: number;
  pagina: number;
  porPagina: number;
  registros: RegistroCvdItem[];
}

export interface EmitirCvdPayload {
  numeroDocumento: string;
  tipoDocumento: TipoDocumentoCvd;
  asunto: string;
  codigoExpediente?: string;
  firmanteNombre: string;
  firmanteCargo: string;
  entidadCertificadora?: string;
  pdfBase64?: string;
  nombreArchivo?: string;
}

export interface EmitirCvdRespuesta {
  registro: RegistroCvdItem;
  urlVerificacion: string;
  urlDescargaPdf: string;
}

export async function listarRegistrosCvd(params: {
  busqueda?: string;
  estado?: EstadoCvd | "TODOS";
  tipoDocumento?: TipoDocumentoCvd | "TODOS";
  pagina?: number;
  porPagina?: number;
}): Promise<ListadoRegistrosCvd> {
  const { data } = await apiClient.get<ListadoRegistrosCvd>(
    "/api/v1/cvd/registros",
    { params },
  );
  return {
    ...data,
    registros: (data.registros ?? []).map((item) => ({
      ...item,
      urlDescargaPdf: item.urlDescargaPdf
        ? resolverUrlBackend(item.urlDescargaPdf)
        : null,
    })),
  };
}

export async function emitirDocumentoCvd(
  payload: EmitirCvdPayload,
): Promise<EmitirCvdRespuesta> {
  const { data } = await apiClient.post<EmitirCvdRespuesta>(
    "/api/v1/cvd/emitir",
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

export async function actualizarEstadoCvd(
  cvd: string,
  payload: { estado: EstadoCvd; motivoEstado?: string },
): Promise<RegistroCvdItem> {
  const { data } = await apiClient.patch<{ registro: RegistroCvdItem }>(
    `/api/v1/cvd/registros/${encodeURIComponent(cvd)}/estado`,
    payload,
  );
  return {
    ...data.registro,
    urlDescargaPdf: data.registro.urlDescargaPdf
      ? resolverUrlBackend(data.registro.urlDescargaPdf)
      : null,
  };
}
