import { describe, expect, it } from "vitest";
import {
  construirUrlCargoPdf,
  construirUrlConsulta,
  esHostLocalOPrivado,
  resolverBaseUrlPublica,
  resolverUrlConsulta,
} from "../../../src/utils/urlPublica";

describe("urlPublica", () => {
  it("detecta hosts locales y rangos de red privada", () => {
    expect(esHostLocalOPrivado("localhost")).toBe(true);
    expect(esHostLocalOPrivado("127.0.0.1")).toBe(true);
    expect(esHostLocalOPrivado("10.37.7.188")).toBe(true);
    expect(esHostLocalOPrivado("192.168.0.20")).toBe(true);
    expect(esHostLocalOPrivado("172.16.4.9")).toBe(true);
    expect(esHostLocalOPrivado("sigd.iestp-suiza.edu.pe")).toBe(false);
  });

  it("usa el origen actual cuando la app corre en local", () => {
    expect(resolverBaseUrlPublica()).toBe(window.location.origin);
    expect(resolverUrlConsulta("EXP-2026-000123")).toBe(
      `${window.location.origin}/consulta/EXP-2026-000123`,
    );
  });

  it("construye la URL de consulta y elimina barras finales", () => {
    expect(construirUrlConsulta("http://10.37.7.188:5173/", "EXP-2026-000123")).toBe(
      "http://10.37.7.188:5173/consulta/EXP-2026-000123",
    );
  });

  it("genera el enlace del PDF con el origen publico actual como base del QR", () => {
    const url = construirUrlCargoPdf("EXP-2026-000123");
    expect(url).toContain("/api/v1/tramites/cargo/EXP-2026-000123/pdf");
    expect(url).toContain(`baseUrl=${encodeURIComponent(window.location.origin)}`);
  });
});
