import { describe, expect, it } from "vitest";
import { ApiHttpError } from "../../../src/types/api";
import { formatearErrorApi } from "../../../src/utils/formatearErrorApi";

describe("formatearErrorApi", () => {
  it("incluye el campo y el motivo devueltos por la validación del backend", () => {
    const error = new ApiHttpError({
      type: "https://sigd.iestpsuiza.edu.pe/errors/validation_error",
      title: "Validation Error",
      status: 400,
      detail: "Los datos enviados no son válidos.",
      instance: "/api/v1/tramites/ventanilla-presencial",
      code: "VALIDATION_ERROR",
      category: "Validation",
      correlationId: "test-correlation",
      invalidParams: [
        { name: "dniSolicitante", reason: "Ingrese un DNI de exactamente 8 dígitos." },
      ],
      retryable: false,
    });

    expect(formatearErrorApi(error, "Error inesperado")).toBe(
      "Los datos enviados no son válidos.\ndniSolicitante: Ingrese un DNI de exactamente 8 dígitos.",
    );
  });

  it("usa el detalle general cuando no hay campos inválidos", () => {
    const error = new ApiHttpError({
      type: "https://sigd.iestpsuiza.edu.pe/errors/business",
      title: "Business Error",
      status: 409,
      detail: "El registro ya existe.",
      instance: "/api/v1/tramites",
      code: "CONFLICT",
      category: "Conflict",
      correlationId: "test-correlation",
      retryable: false,
    });

    expect(formatearErrorApi(error, "Error inesperado")).toBe("El registro ya existe.");
  });
});
