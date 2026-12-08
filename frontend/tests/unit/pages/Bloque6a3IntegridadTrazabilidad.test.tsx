import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import RutaDocTimeline from "../../../src/pages/expedientes/rutadoc/RutaDocTimeline";

const SHA = "ea2f489a4876c89310984854aa9ce7d1dff6e012431e58e69504223f935404dc";

function actuacionBase(overrides: Record<string, unknown> = {}) {
  return {
    movimientoId: "ac0f27e6-a5ae-4d88-9949-9dfeeef7272e",
    codigoExpediente: "EXP-2026-000015",
    secuencia: "6",
    fechaHora: "2026-11-28T05:25:31.354Z",
    estadoAnterior: "EN_REVISION" as const,
    evento: "DERIVACION",
    estadoNuevo: "DERIVADO" as const,
    usuarioOperadorId: "1079537512412357717",
    usuarioResponsableNombre: "Secretario Académico Lab",
    areaAnteriorId: "a0000000-0000-0000-0000-000000000012",
    areaAnteriorNombre: "Secretaría Académica",
    areaAnteriorCodigo: "SEC_ACAD",
    areaDestinoId: "a0000000-0000-0000-0000-000000000001",
    areaDestinoNombre: "Subdirección Académica",
    areaDestinoCodigo: "SDA",
    custodiaActual: "Subdirección Académica",
    estadoRecepcion: "EN_TRANSITO_PENDIENTE_RECEPCION" as const,
    motivo: "Coordinación académica",
    documentoRelacionado: "[INF] Informe Técnico EXP-2026-000015",
    documentoInternoId: "34d574ef-a7ff-4adf-be78-06c947c18e48",
    documentoInternoTipo: "INF",
    documentoInternoNumero: null,
    documentoInternoAsunto: "Informe Técnico EXP-2026-000015",
    documentoInternoEstado: "BORRADOR",
    documentoInternoEstadoHistorico: "BORRADOR",
    documentoInternoEstadoActual: "BORRADOR",
    documentoInternoVersion: 2,
    documentoInternoVersionActual: 2,
    documentoInternoSha256: SHA,
    documentoInternoAreaCodigo: "SEC_ACAD",
    documentoInternoEstadoRevisionHistorico: "REVISION_CONFORME",
    documentoInternoEstadoRevisionActual: "REVISION_CONFORME",
    remitente: null,
    destinatario: null,
    proveido: null,
    datosAsociados: {},
    tipoActuacion: "NORMAL" as const,
    duracionMs: null,
    duracionMinutos: null,
    ...overrides,
  };
}

describe("Bloque 6A-3 — RutaDocTimeline distingue estado histórico vs actual", () => {
  it("muestra INF v2 en laboratorio distinguiendo BORRADOR al vincular (no verde) y Revisión REVISION_CONFORME", () => {
    render(
      <MemoryRouter>
        <RutaDocTimeline
          datos={{
            expedienteId: "7d437c6b-7052-438e-9ea3-636421b1dd58",
            eventos: [],
            actuaciones: [actuacionBase()],
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("v2")).toBeInTheDocument();
    expect(screen.getByText("Estado:")).toBeInTheDocument();
    const badgeBorrador = screen.getByText("Borrador");
    expect(badgeBorrador.className).toContain("bg-amber-100");
    expect(screen.getByText("Revisión:")).toBeInTheDocument();
    expect(screen.getByText("Revisión conforme")).toBeInTheDocument();
    expect(screen.queryByText("Estado actual:")).not.toBeInTheDocument();
  });

  it("muestra divergencia cuando el documento cambió posteriormente a v3 / EMITIDO conservando intacto el snapshot histórico", () => {
    render(
      <MemoryRouter>
        <RutaDocTimeline
          datos={{
            expedienteId: "7d437c6b-7052-438e-9ea3-636421b1dd58",
            eventos: [],
            actuaciones: [
              actuacionBase({
                documentoInternoEstadoActual: "ANULADO",
                documentoInternoVersionActual: 3,
                documentoInternoEstadoRevisionActual: "OBSERVADO_CRITICO",
              }),
            ],
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("v2")).toBeInTheDocument();
    expect(screen.getByText("Versión actual: v3")).toBeInTheDocument();
    expect(screen.getByText("Borrador")).toBeInTheDocument();
    expect(screen.getByText("Estado actual:")).toBeInTheDocument();
    expect(screen.getByText(/Anulado/i)).toBeInTheDocument();
  });

  it("muestra explícitamente NO DETERMINADO cuando no existe registro histórico al vincular", () => {
    render(
      <MemoryRouter>
        <RutaDocTimeline
          datos={{
            expedienteId: "7d437c6b-7052-438e-9ea3-636421b1dd58",
            eventos: [],
            actuaciones: [
              actuacionBase({
                documentoInternoEstado: "NO DETERMINADO",
                documentoInternoEstadoHistorico: "NO DETERMINADO",
                documentoInternoEstadoActual: "EMITIDO",
                documentoInternoEstadoRevisionHistorico: "NO DETERMINADO",
                documentoInternoEstadoRevisionActual: "REVISION_CONFORME",
                documentoInternoVersion: null,
              }),
            ],
          }}
        />
      </MemoryRouter>,
    );

    const pillsNoDet = screen.getAllByText("No determinado");
    expect(pillsNoDet.length).toBeGreaterThanOrEqual(1);
    expect(pillsNoDet[0].className).toContain("bg-slate-200");
    expect(screen.getByText("Estado actual:")).toBeInTheDocument();
  });
});
