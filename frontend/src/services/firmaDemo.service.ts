import { apiClient } from "../api/client";
import { env } from "../config/env";
import type {
  DocumentoOficial,
  RefirmaRespuestaDTO,
  TipoActoAdministrativo,
} from "../types/firmaDigital";
import { ApiHttpError } from "../types/api";

interface RespuestaFirmaDemo extends RefirmaRespuestaDTO {
  sha256_firmado: string;
  estado: "DEMO_SIN_VALIDEZ_LEGAL";
}

function codigoTipoActo(tipo: TipoActoAdministrativo): string {
  const codigos: Record<TipoActoAdministrativo, string> = {
    RD: "RD",
    ACTA: "ACTA",
    CERTIFICADO: "CERT",
    OFICIO: "OFI",
    CONSTANCIA: "CONST",
  };
  return codigos[tipo];
}

function mensajeErrorRegistro(error: unknown): string {
  if (error instanceof ApiHttpError) return error.problemDetails.detail;
  if (error instanceof Error) return error.message;
  return "No se pudo persistir el registro de demostración en el servidor.";
}

export async function registrarFirmaDemo(
  documento: DocumentoOficial,
): Promise<RefirmaRespuestaDTO> {
  if (!env.enableCvdDemo) {
    throw new Error("La firma simulada solo está habilitada en modo desarrollo.");
  }

  try {
    const { data } = await apiClient.post<RespuestaFirmaDemo>(
      "/api/v1/firma/mock-completion",
      {
        documentoId: String(documento.idDocumento),
        anio: documento.anio,
        tipoActo: codigoTipoActo(documento.tipoActo),
        numeroDocumento: documento.numeroCorrelativo,
        asunto: documento.asunto,
        hashSha256: documento.hashSha256,
      },
    );
    return data;
  } catch (error) {
    throw new Error(mensajeErrorRegistro(error), { cause: error });
  }
}
