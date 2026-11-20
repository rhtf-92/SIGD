import { describe, expect, it } from "vitest";

import {
  DESACTIVADOS_POR_DEFECTO,
  moduloEstaActivo,
  rutaEstaActiva,
} from "../../../src/config/modulosActivos";

describe("Interruptor de módulos desactivables", () => {
  it("desactiva por defecto los cuatro módulos solicitados", () => {
    expect(DESACTIVADOS_POR_DEFECTO).toEqual([
      "flujo-validez",
      "workflow",
      "proyecto-resolucion",
      "reportes-tableros",
    ]);
    expect(moduloEstaActivo("validez-legal")).toBe(false);
    expect(moduloEstaActivo("flujo-validez")).toBe(false);
    expect(moduloEstaActivo("titulacion")).toBe(false);
    expect(moduloEstaActivo("resoluciones")).toBe(false);
    expect(moduloEstaActivo("reportes")).toBe(false);
  });

  it("no desactiva módulos ajenos al interruptor", () => {
    expect(moduloEstaActivo("validador-cvd")).toBe(true);
    expect(moduloEstaActivo("casilla")).toBe(true);
    expect(moduloEstaActivo("administracion")).toBe(true);
  });

  it("bloquea las rutas de entrada, pero no las subrutas de firma y CVD", () => {
    expect(rutaEstaActiva("/flujo-validez-legal")).toBe(false);
    expect(rutaEstaActiva("/flujos/titulacion")).toBe(false);
    expect(rutaEstaActiva("/flujos/proyector-resoluciones")).toBe(false);
    expect(rutaEstaActiva("/reportes/dashboard")).toBe(false);
    expect(rutaEstaActiva("/reportes/dashboard?periodo=mes")).toBe(false);

    expect(rutaEstaActiva("/flujo-validez-legal/firma")).toBe(true);
    expect(rutaEstaActiva("/flujo-validez-legal/visor-cvd?cvd=ABC")).toBe(true);
    expect(rutaEstaActiva("/validador-cvd")).toBe(true);
    expect(rutaEstaActiva("/expedientes")).toBe(true);
  });
});
