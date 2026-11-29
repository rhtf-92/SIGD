import { describe, expect, it } from "vitest";
import {
  aplicarMascaraCvd,
  extraerCvdDeTexto,
  validarCvd,
} from "./cvdValidator";

describe("cvdValidator", () => {
  it("acepta códigos canónicos emitidos por registro_cvd", () => {
    const res = validarCvd("cvd-2026-rd-000001-a1b2");
    expect(res.valido).toBe(true);
    expect(res.normalizado).toBe("CVD-2026-RD-000001-A1B2");
  });

  it("acepta códigos generales CVD de firma digital", () => {
    const res = validarCvd("CVD-2026-9F8E7D6C5B4A3210");
    expect(res.valido).toBe(true);
  });

  it("rechaza códigos vacíos, con caracteres inválidos o año fuera de rango", () => {
    expect(validarCvd("").valido).toBe(false);
    expect(validarCvd("XYZ-2026-000001").valido).toBe(false);
    expect(validarCvd("CVD-1999-RD-000001-ABCD").valido).toBe(false);
  });

  it("aplicaMascaraCvd normaliza sin truncar los guiones del tipo de documento", () => {
    expect(aplicarMascaraCvd(" cvd-2026-cert-000012-ff01 ")).toBe(
      "CVD-2026-CERT-000012-FF01",
    );
  });

  it("extraerCvdDeTexto encuentra el CVD desde texto o URL QR", () => {
    expect(
      extraerCvdDeTexto(
        "https://sigd.example/validador-cvd?cvd=CVD-2026-RD-000007-B3C4",
      ),
    ).toBe("CVD-2026-RD-000007-B3C4");
  });
});
