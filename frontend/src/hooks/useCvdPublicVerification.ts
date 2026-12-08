import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import axios from "axios";

import { apiClient } from "../api/client";
import { env } from "../config/env";
import { ApiHttpError, type ApiProblemDetails } from "../types/api";
import type { ErrorValidacionCvd, ValidacionCVDResult } from "../types/validadorCvd";
import { normalizarCvd, validarCvd } from "../utils/cvdValidator";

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

function convertirError(origen: unknown): CvdError {
  if (origen instanceof CvdError) return origen;

  if (origen instanceof ApiHttpError) {
    const titulo =
      origen.status === 404
        ? "CVD no encontrado"
        : origen.problemDetails.title || "Error de validación";
    return new CvdError(
      titulo,
      origen.problemDetails.detail || origen.message,
      origen.status,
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

function crearResultadoValido(): ValidacionCVDResult {
  return {
    esValido: true,
    cvd: CVD_VALIDO,
    documento: {
      numeroDocumento: "RD N.° 0412-2026-DG-IESTP-SUIZA",
      tipo: "RD",
      asunto:
        "Confiere Título Profesional Técnico en Desarrollo de Sistemas de Información al administrado Carlos Mendoza Ríos.",
      fechaEmision: "2026-09-05T11:42:15-05:00",
      firmantes: [
        {
          nombre: "Lic. Julio César Mori Paredes",
          cargo: "Director General",
          fechaFirma: "2026-09-05T11:42:15-05:00",
          entidadCertificadora: "RENIEC / IOFE INDECOPI",
        },
        {
          nombre: "Dra. Rosa Luz Cárdenas Vela",
          cargo: "Secretaria Académica",
          fechaFirma: "2026-09-05T11:42:13-05:00",
          entidadCertificadora: "RENIEC / IOFE INDECOPI",
        },
      ],
      hashIntegridadSha256:
        "c1f2a3b4d5e6f708192a3b4c5d6e7f80a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d",
      // Ruta interna al visor de representación impresa (ENT-M04-04): el PDF
      // externo no existe en este entorno, así el enlace siempre abre.
      urlDescargaAutentica: `/flujo-validez-legal/visor-cvd?cvd=${CVD_VALIDO}`,
    },
    selloTiempoTsa: "2026-09-05T11:42:16-05:00",
    mensajeSeguridad:
      "Documento oficial emitido por el IESTP Suiza. La integridad criptográfica y las firmas digitales son plenamente válidas.",
  };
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

  if (normalizado === CVD_VALIDO) return crearResultadoValido();
  if (normalizado === CVD_ALTERADO) return crearResultadoAlterado(normalizado);

  throw new CvdError(
    "CVD no encontrado",
    `El código ${normalizado} no corresponde a ningún documento oficial emitido por el IESTP Suiza.`,
    404,
  );
}

async function consultarApi(codigoCvd: string): Promise<ValidacionCVDResult> {
  const normalizado = normalizarCvd(codigoCvd);
  const { data } = await apiClient.get<{
    esValido?: boolean;
    valido?: boolean;
    tipoValidacion?: string;
    cvd?: string;
    documento?: ValidacionCVDResult['documento'];
    recibo?: ValidacionCVDResult['recibo'];
    selloTiempoTsa?: string | null;
    fecha_sello_tsa?: string | null;
    sha256_firmado?: string;
    firmante?: string | null;
    naturalezaFirma?: 'FIRMA_LABORATORIO' | 'FIRMA_DIGITAL_OFICIAL' | 'EVIDENCIA_INCOMPLETA';
    esFirmaLaboratorio?: boolean;
    proveedorFirma?: string | null;
    algoritmoFirma?: string | null;
    integridadArchivo?: 'VERIFICADA' | 'ARTEFACTO_INEXISTENTE_O_VACIO';
    mensajeSeguridad?: string;
  }>(
    `/api/v1/validador/cvd/${encodeURIComponent(normalizado)}`,
  );
  const esValido = Boolean(data.esValido ?? data.valido);
  const selloTiempoTsa =
    data.selloTiempoTsa ??
    (data.fecha_sello_tsa ? new Date(data.fecha_sello_tsa).toISOString() : null);

  return {
    esValido,
    tipoValidacion: data.tipoValidacion,
    cvd: data.cvd ?? normalizado,
    documento: data.documento ?? null,
    recibo: data.recibo ?? null,
    selloTiempoTsa,
    evidencia: data.sha256_firmado
      ? {
          firmante: data.firmante ?? null,
          hashSha256: data.sha256_firmado,
          fechaSelloTsa: selloTiempoTsa,
          naturalezaFirma: data.naturalezaFirma,
          esFirmaLaboratorio: data.esFirmaLaboratorio,
          proveedorFirma: data.proveedorFirma ?? null,
          algoritmoFirma: data.algoritmoFirma ?? null,
          integridadArchivo: data.integridadArchivo,
        }
      : undefined,
    mensajeSeguridad:
      data.mensajeSeguridad ??
      (esValido
        ? "Existe un registro de firma digital vigente para este CVD en SIGD."
        : "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión."),
  };
}

const RECIBO_PATTERN = /^(R-IESTP|REC|PAG)-[A-Z0-9-]{4,36}$/;

async function consultarCvd(codigoCvd: string): Promise<ValidacionCVDResult> {
  const crudo = normalizarCvd(codigoCvd);
  if (RECIBO_PATTERN.test(crudo)) {
    try {
      return await consultarApi(crudo);
    } catch (origen) {
      throw convertirError(origen);
    }
  }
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
  // Códigos con formato válido pero inexistentes resuelven dictamen "alterado"
  // en modo mock para la alerta roja formal (no un 404 crudo).
  if (USAR_MOCKS) {
    if (normalizado !== CVD_VALIDO && normalizado !== CVD_ALTERADO) {
      await new Promise((r) => setTimeout(r, 800));
      return {
        esValido: false,
        cvd: normalizado,
        documento: null,
        selloTiempoTsa: null,
        mensajeSeguridad:
          "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión.",
      };
    }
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
