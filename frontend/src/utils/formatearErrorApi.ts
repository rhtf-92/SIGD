import { ApiHttpError } from "../types/api";

export function formatearErrorApi(error: unknown, fallback: string): string {
  if (error instanceof ApiHttpError) {
    const invalidParams = error.problemDetails.invalidParams ?? [];
    if (invalidParams.length > 0) {
      const detalles = invalidParams.map(({ name, reason }) =>
        `${name || "Solicitud"}: ${reason}`,
      );
      return `${error.problemDetails.detail}\n${detalles.join("\n")}`;
    }
    return error.problemDetails.detail || fallback;
  }

  return error instanceof Error && error.message.trim() ? error.message : fallback;
}
