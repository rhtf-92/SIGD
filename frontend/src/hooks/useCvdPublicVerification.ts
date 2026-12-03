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

function crearResultadoDemo(codigoCvd: string): ValidacionCVDResult {
  return {
    esValido: false,
    esDemo: true,
    cvd: codigoCvd,
    documento: {
      numeroDocumento: "RD N.° 0412-2026-DG-IESTP-SUIZA",
      tipo: "RD",
      asunto: "Registro de demostración institucional para validar el flujo CVD.",
      fechaEmision: "2026-01-01T12:00:00-05:00",
      firmantes: [
        {
          nombre: "Firma simulada (solo desarrollo)",
          cargo: "Registro de demostración",
          fechaFirma: "2026-01-01T12:00:00-05:00",
          entidadCertificadora: "Modo demostración (sin certificado digital)",
        },
      ],
      hashIntegridadSha256:
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      urlDescargaAutentica: "",
    },
    selloTiempoTsa: "2026-01-01T12:00:00-05:00",
    mensajeSeguridad:
      "IESTP Suiza: registro de demostración institucional. No tiene validez legal ni acredita una firma digital.",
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

  if (env.enableCvdDemo && normalizado === CVD_VALIDO) {
    return crearResultadoDemo(normalizado);
  }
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
  const { data } = await apiClient.get<RespuestaValidadorApi>(
    `/api/v1/validador-cvd/verificar/${encodeURIComponent(normalizado)}`,
  );
  const esValido = Boolean(data.esValido ?? data.valido);
  const esDemo = data.esDemo === true;
  const selloTiempoTsa =
    data.selloTiempoTsa ??
    (data.fecha_sello_tsa ? new Date(data.fecha_sello_tsa).toISOString() : null);

  const cvdFinal = data.cvd ?? normalizado;
  const urlPublicaDocumento = `/api/v1/public/validar/${encodeURIComponent(cvdFinal)}/documento`;

  let documento = data.documento ?? null;
  if (documento && (!documento.urlDescargaAutentica || documento.urlDescargaAutentica.startsWith("/api/v1/storage/download/"))) {
    documento = {
      ...documento,
      urlDescargaAutentica: urlPublicaDocumento,
    };
  }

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
      urlDescargaAutentica: esDemo ? "" : urlPublicaDocumento,
    };
  }

  return {
    esValido,
    esDemo,
    cvd: cvdFinal,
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
  // Códigos con formato válido pero inexistentes resuelven dictamen "alterado"
  // en modo mock para la alerta roja formal (no un 404 crudo).
  if (USAR_MOCKS && env.enableCvdDemo && normalizado === CVD_VALIDO) {
    return crearResultadoDemo(normalizado);
  }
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