import { describe, expect, it } from "vitest";

import {
  calcularSlaPorFechaLimite,
  diasHabilesRestantes,
} from "./slaPorFechaLimite";

const referencia = new Date("2026-11-19T12:00:00.000Z"); // jueves

describe("SLA basado en fechaLimiteAtencion", () => {
  it("usa la fecha límite persistida en vez de ingreso + 30 días", () => {
    const resultado = calcularSlaPorFechaLimite(
      "2026-11-24T12:00:00.000Z",
      referencia,
    );
    expect(resultado.diasHabilesRestantes).toBe(3);
    expect(resultado.estado).toBe("CRITICO");
    expect(resultado.fechaVencimientoCalculada).toBe("2026-11-24");
  });

  it("marca como vencido una fecha límite pasada", () => {
    const resultado = calcularSlaPorFechaLimite(
      "2026-11-16T12:00:00.000Z",
      referencia,
    );
    expect(resultado.diasHabilesRestantes).toBeLessThan(0);
    expect(resultado.estaVencido).toBe(true);
    expect(resultado.estado).toBe("VENCIDO");
  });

  it("no produce NaN con fechas inválidas", () => {
    const resultado = calcularSlaPorFechaLimite("no-es-fecha", referencia);
    expect(Number.isNaN(resultado.diasHabilesRestantes)).toBe(false);
    expect(Number.isNaN(resultado.porcentajeConsumido)).toBe(false);
    expect(diasHabilesRestantes(null, referencia)).toBe(30);
  });
});
