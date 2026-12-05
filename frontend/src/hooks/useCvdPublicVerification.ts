import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import axios from "axios";

import { apiClient } from "../api/client";
import { env } from "../config/env";
import { ApiHttpError, type ApiProblemDetails } from "../types/api";
import type {
  DocumentoValidacionCvd,
  ErrorValidacionCvd,
  IntegridadArchivoCvd,
  ValidacionCVDResult,
} from "../types/validadorCvd";
import {
  extraerCvdDeTexto,
  normalizarCvd,
  validarCvd,
} from "../utils/cvdValidator";

export const CVD_VALIDO = "CVD-2026-RD-000412-892F";
export const CVD_ALTERADO = "CVD-2026-RD-000413-ALTE";
const USAR_MOCKS = env.enableMocks;

export class CvdError extends Error implements ErrorValidacionCvd {
  readonly titulo: string;
  readonly detalle: string;
  readonly codigoEstado: number;

  constructor(titulo: string, detalle: string, codigoEstado: number) {
    super(detalle);
    this.name = "CvdError";
    this.titulo = titulo;
    this.detalle = detalle;
    this.codigoEstado = codigoEstado;
  }
}

export function resolverUrlBackend(ruta?: string | null): string {
  const limpio = (ruta ?? "").trim();
  if (!limpio) return "";
  if (/^https?:\/\//i.test(limpio)) return limpio;
  if (limpio.startsWith("/api/")) {
    const origen = env.apiBaseUrl.replace(/\/api\/v1\/?$/, "");
    return `${origen}${limpio}`;
  }
  return limpio;
}

async function calcularSha256Archivo(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new CvdError(
      "Navegador no compatible",
      "No se encontró soporte criptográfico Web Crypto (SHA-256) para cotejar el archivo.",
      500,
    );
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function convertirError(origen: unknown): CvdError {
  if (origen instanceof CvdError) return origen;

  if (origen instanceof ApiHttpError) {
    return new CvdError(
      origen.problemDetails.title || "Error de validación",
      origen.problemDetails.detail || origen.message,
      origen.status || origen.problemDetails.status || 500,
    );
  }

  if (axios.isAxiosError<ApiProblemDetails>(origen)) {
    const problema = origen.response?.data;
    return new CvdError(
      problema?.title ?? "Error de validación",
      problema?.detail ?? origen.message,
      origen.response?.status ?? 500,
    );
  }

  return new CvdError(
    "Error inesperado",
    "Ocurrió un error al consultar el validador público de CVD.",
    500,
  );
}

function mapearRespuestaBackend(
  data: any,
  cvdReferencia: string,
): ValidacionCVDResult {
  const esValido = Boolean(data.esValido ?? data.valido);
  const selloTiempoTsa =
    data.selloTiempoTsa ??
    (data.fecha_sello_tsa
      ? new Date(data.fecha_sello_tsa).toISOString()
      : null);

  let documento: DocumentoValidacionCvd | null = data.documento ?? null;
  if (documento) {
    documento = {
      ...documento,
      urlDescargaAutentica: resolverUrlBackend(
        documento.urlDescargaAutentica ?? data.descarga_copia_certificada,
      ),
    };
  } else if (esValido) {
    documento = {
      numeroDocumento: `RD N.° ${cvdReferencia.slice(-6)}`,
      tipo: "RD",
      asunto: "Documento Oficial con Firma Digital Verificada",
      fechaEmision: selloTiempoTsa ?? new Date().toISOString(),
      firmantes: [
        {
          nombre: data.firmante || "Titular del Certificado Digital",
          cargo: "Autoridad Firmante",
          fechaFirma: selloTiempoTsa ?? new Date().toISOString(),
          entidadCertificadora: "RENIEC / PKI Estado Peruano",
        },
      ],
      hashIntegridadSha256: data.sha256_firmado || "",
      urlDescargaAutentica: resolverUrlBackend(data.descarga_copia_certificada),
    };
  }

  return {
    esValido,
    cvd: data.cvd ?? cvdReferencia,
    estado: data.estado,
    motivoEstado: data.motivoEstado ?? null,
    integridadArchivo: (data.integridadArchivo as IntegridadArchivoCvd | undefined) ?? null,
    hashArchivoSubido: data.hashArchivoSubido ?? null,
    hashRegistrado: data.hashRegistrado ?? null,
    documento,
    selloTiempoTsa,
    mensajeSeguridad:
      data.mensajeSeguridad ??
      (esValido
        ? "Documento íntegro y verificado conforme al marco legal D.S. N° 070-2013-PCM."
        : "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión."),
  };
}

async function consultarMock(codigoCvd: string): Promise<ValidacionCVDResult> {
  await new Promise((resolver) => setTimeout(resolver, 400));
  const normalizado = codigoCvd.trim().toUpperCase();

  if (normalizado === CVD_VALIDO) {
    return {
      esValido: true,
      cvd: CVD_VALIDO,
      estado: "VIGENTE",
      documento: {
        numeroDocumento: "RD N.° 0412-2026-DG",
        tipo: "RD",
        asunto: "Documento de prueba en modo simulado.",
        fechaEmision: "2026-09-05T11:42:15-05:00",
        firmantes: [
          {
            nombre: "Autoridad Firmante",
            cargo: "Dirección General",
            fechaFirma: "2026-09-05T11:42:15-05:00",
            entidadCertificadora: "RENIEC / IOFE INDECOPI",
          },
        ],
        hashIntegridadSha256:
          "c1f2a3b4d5e6f708192a3b4c5d6e7f80a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d",
        urlDescargaAutentica: "",
      },
      selloTiempoTsa: "2026-09-05T11:42:16-05:00",
      mensajeSeguridad:
        "Documento verificado (modo mock).",
    };
  }

  return {
    esValido: false,
    cvd: normalizado,
    documento: null,
    selloTiempoTsa: null,
    mensajeSeguridad:
      "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión.",
  };
}

async function consultarApi(codigoCvd: string): Promise<ValidacionCVDResult> {
  const normalizado = normalizarCvd(codigoCvd);
  const { data } = await apiClient.get<any>(
    `/api/v1/validador/cvd/${encodeURIComponent(normalizado)}`,
  );
  return mapearRespuestaBackend(data, normalizado);
}

async function consultarCvd(codigoCvd: string): Promise<ValidacionCVDResult> {
  const chequeo = validarCvd(codigoCvd);
  if (!chequeo.valido) {
    throw new CvdError(
      "Código CVD inválido",
      chequeo.motivo ?? "El código ingresado no tiene un formato CVD válido.",
      400,
    );
  }
  const normalizado = chequeo.normalizado;
  if (USAR_MOCKS) {
    return await consultarMock(normalizado);
  }
  try {
    return await consultarApi(normalizado);
  } catch (origen) {
    throw convertirError(origen);
  }
}

interface VerificarArchivoPayload {
  archivo: File;
  cvdOpcional?: string;
}

async function consultarArchivoApi({
  archivo,
  cvdOpcional,
}: VerificarArchivoPayload): Promise<ValidacionCVDResult> {
  const buffer = await archivo.arrayBuffer();
  const sha256 = await calcularSha256Archivo(buffer);

  let cvdParaEnviar = cvdOpcional ? normalizarCvd(cvdOpcional) : undefined;
  if (!cvdParaEnviar) {
    const decoder = new TextDecoder("latin1");
    const textoParcial = decoder.decode(new Uint8Array(buffer));
    const extraido = extraerCvdDeTexto(textoParcial);
    if (extraido) cvdParaEnviar = extraido;
  }

  if (USAR_MOCKS) {
    if (cvdParaEnviar === CVD_VALIDO) {
      return await consultarMock(CVD_VALIDO);
    }
    throw new CvdError(
      "Archivo no encontrado",
      "No se encontró un documento registrado que coincida con el PDF cargado (modo mock).",
      404,
    );
  }

  try {
    const { data } = await apiClient.post<any>(
      "/api/v1/validador/cvd/verificar-archivo",
      {
        sha256,
        ...(cvdParaEnviar ? { cvd: cvdParaEnviar } : {}),
      },
    );
    return mapearRespuestaBackend(data, data?.cvd ?? cvdParaEnviar ?? "");
  } catch (origen) {
    throw convertirError(origen);
  }
}

export interface UseCvdPublicVerificationResultado {
  resultado: ValidacionCVDResult | null;
  error: CvdError | null;
  isValidando: boolean;
  verificar: (codigoCvd: string) => void;
  verificarArchivo: (archivo: File, cvdOpcional?: string) => void;
  limpiar: () => void;
}

export function useCvdPublicVerification(): UseCvdPublicVerificationResultado {
  const codigoMutation = useMutation<ValidacionCVDResult, CvdError, string>({
    mutationFn: consultarCvd,
  });

  const archivoMutation = useMutation<
    ValidacionCVDResult,
    CvdError,
    VerificarArchivoPayload
  >({
    mutationFn: consultarArchivoApi,
  });

  const limpiar = useCallback(() => {
    codigoMutation.reset();
    archivoMutation.reset();
  }, [codigoMutation, archivoMutation]);

  const verificar = useCallback(
    (codigoCvd: string) => {
      archivoMutation.reset();
      codigoMutation.reset();
      codigoMutation.mutate(codigoCvd);
    },
    [archivoMutation, codigoMutation],
  );

  const verificarArchivo = useCallback(
    (archivo: File, cvdOpcional?: string) => {
      codigoMutation.reset();
      archivoMutation.reset();
      archivoMutation.mutate({ archivo, cvdOpcional });
    },
    [archivoMutation, codigoMutation],
  );

  const isValidando = codigoMutation.isPending || archivoMutation.isPending;
  const resultado = codigoMutation.data ?? archivoMutation.data ?? null;
  const error = codigoMutation.error ?? archivoMutation.error ?? null;

  return {
    resultado,
    error,
    isValidando,
    verificar,
    verificarArchivo,
    limpiar,
  };
}
