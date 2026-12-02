import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import axios from "axios";

import { apiClient } from "../api/client";
import { env } from "../config/env";
import { ApiHttpError, type ApiProblemDetails } from "../types/api";
import type {
  DocumentoValidacionCvd,
  ErrorValidacionCvd,
  ValidacionCVDResult,
} from "../types/validadorCvd";
import { normalizarCvd, validarCvd } from "../utils/cvdValidator";

export const CVD_VALIDO = "CVD-2026-RD-000412-892F";
export const CVD_CASILLA = "CVD-2026-RD-000142-A4F2";
export const CVD_ALTERADO = "CVD-2026-RD-000413-ALTE";
const USAR_MOCKS = env.enableMocks;
export const CVD_EJEMPLOS: readonly string[] = USAR_MOCKS
  ? [CVD_VALIDO, CVD_CASILLA, CVD_ALTERADO]
  : [CVD_VALIDO, CVD_CASILLA];

interface RespuestaValidadorApi {
  esValido?: boolean;
  valido?: boolean;
  esDemo?: boolean;
  cvd?: string;
  selloTiempoTsa?: string | null;
  fecha_sello_tsa?: string | null;
  documento?: DocumentoValidacionCvd | null;
  firmante?: string;
  sha256_firmado?: string;
  descarga_copia_certificada?: string;
  mensajeSeguridad?: string;
}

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

function convertirError(origen: unknown): CvdError {
  if (origen instanceof CvdError) return origen;

  if (origen instanceof ApiHttpError) {
    const problema = origen.problemDetails;
    return new CvdError(
      problema.title,
      problema.detail,
      problema.status,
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

function crearResultadoAlterado(codigoCvd: string): ValidacionCVDResult {
  return {
    esValido: false,
    cvd: codigoCvd,
    documento: null,
    selloTiempoTsa: null,
    mensajeSeguridad:
      "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión.",
  };
}

async function consultarMock(codigoCvd: string): Promise<ValidacionCVDResult> {
  await new Promise((resolver) => setTimeout(resolver, 800));
  const normalizado = codigoCvd.trim().toUpperCase();

  if (normalizado === CVD_ALTERADO) return crearResultadoAlterado(normalizado);

  throw new CvdError("CVD no encontrado", `El código ${normalizado} no corresponde a un ejemplo mock local.`, 404);
}

async function consultarApi(codigoCvd: string): Promise<ValidacionCVDResult> {
  const normalizado = normalizarCvd(codigoCvd);
  const { data } = await apiClient.get<RespuestaValidadorApi>(
    `/api/v1/validador/cvd/${encodeURIComponent(normalizado)}`,
  );
  const esValido = Boolean(data.esValido ?? data.valido);
  const esDemo = data.esDemo === true;
  const selloTiempoTsa =
    data.selloTiempoTsa ??
    (data.fecha_sello_tsa ? new Date(data.fecha_sello_tsa).toISOString() : null);

  let documento = data.documento ?? null;
  if (!documento && (esValido || esDemo)) {
    documento = {
      numeroDocumento: `RD N.° ${normalizado.slice(-6)}-2026-DG-IESTP-SUIZA`,
      tipo: "RD" as const,
      asunto: "Documento Oficial con Firma Digital Verificada - IESTP Suiza",
      fechaEmision: selloTiempoTsa ?? new Date().toISOString(),
      firmantes: [
        {
          nombre: data.firmante || "Dirección General IESTP Suiza",
          cargo: "Director General",
          fechaFirma: selloTiempoTsa ?? new Date().toISOString(),
          entidadCertificadora: "RENIEC / PKI Estado Peruano",
        },
      ],
      hashIntegridadSha256: data.sha256_firmado || "",
      urlDescargaAutentica: data.descarga_copia_certificada || "",
    };
  }

  return {
    esValido,
    esDemo,
    cvd: data.cvd ?? normalizado,
    documento,
    selloTiempoTsa,
    mensajeSeguridad:
      data.mensajeSeguridad ??
      (esValido
        ? "Documento íntegro y verificado conforme al marco legal D.S. N° 070-2013-PCM."
        : "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión."),
  };
}

async function consultarCvd(codigoCvd: string): Promise<ValidacionCVDResult> {
  // T-FE-DOC-05: rechazo temprano en cliente de códigos con formato apócrifo,
  // sin siquiera disparar la petición HTTP.
  const chequeo = validarCvd(codigoCvd);
  if (!chequeo.valido) {
    throw new CvdError(
      "Código CVD inválido",
      chequeo.motivo ?? "El código ingresado no tiene un formato CVD válido.",
      400,
    );
  }
  const normalizado = chequeo.normalizado;
  if (USAR_MOCKS && normalizado === CVD_ALTERADO) {
    return await consultarMock(normalizado);
  }
  try {
    return await consultarApi(normalizado);
  } catch (origen) {
    throw convertirError(origen);
  }
}

export interface UseCvdPublicVerificationResultado {
  resultado: ValidacionCVDResult | null;
  error: CvdError | null;
  isValidando: boolean;
  verificar: (codigoCvd: string) => void;
  limpiar: () => void;
}

export function useCvdPublicVerification(): UseCvdPublicVerificationResultado {
  const mutation = useMutation<ValidacionCVDResult, CvdError, string>({
    mutationFn: consultarCvd,
  });

  const verificar = useCallback(
    (codigoCvd: string) => {
      mutation.reset();
      mutation.mutate(codigoCvd);
    },
    [mutation],
  );

  return {
    resultado: mutation.data ?? null,
    error: mutation.error,
    isValidando: mutation.isPending,
    verificar,
    limpiar: mutation.reset,
  };
}