// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import RutaDocSla from "./RutaDocSla";
import RutaDocTimeline from "./RutaDocTimeline";
import type { Sla, Trazabilidad } from "./rutadoc.dto";

describe("Fase 1.2 — Coherencia UI en SLA y Trazabilidad", () => {
  it("RutaDocSla muestra fecha límite referencial, nota de calendario provisional y feriados excluidos", () => {
    const datos: Sla = {
      fechaInicio: "2026-12-04",
      fechaCalculo: "2026-12-04",
      fechaLimite: "2026-12-30",
      diasHabilesLimite: 15,
      diasHabilesTranscurridos: 0,
      diasHabilesRestantes: 15,
      porcentaje: 0,
      estado: "VERDE",
      estadoCalendario: "PROVISIONAL_BASE_LEGAL_PERU",
      notaCalendario:
        "Calendario referencial con feriados nacionales del Perú; pendiente de aprobación institucional.",
      feriadosExcluidos: ["2026-12-08", "2026-12-09", "2026-12-25"],
    };

    render(<RutaDocSla datos={datos} />);
    expect(screen.getByRole("note").textContent).toContain("feriados nacionales del Perú");
    expect(screen.getByText("Fecha límite referencial")).toBeTruthy();
    expect(screen.getByText("2026-12-08, 2026-12-09, 2026-12-25")).toBeTruthy();
  });

  it("RutaDocTimeline evita duplicar cargo/rol y distingue recepción automática inicial vs acuse formal", () => {
    const traz: Trazabilidad = {
      expedienteId: "fb4f6f72-b80f-4fc1-b970-ce3a51024975",
      eventos: [
        {
          id: "MOVIMIENTO:78c7b668-b97d-4a3f-b1ff-f9c87d4498b9",
          tipo: "MOVIMIENTO",
          fechaHora: "2026-12-03T22:21:34.168Z",
          titulo: "Solicitud recibida",
          detalle: "Recepción automática inicial",
        },
        {
          id: "MOVIMIENTO:4cc7b2b3-fd0d-41ce-9d47-70785fee11e1",
          tipo: "MOVIMIENTO",
          fechaHora: "2026-12-03T22:22:57.280Z",
          titulo: "Recepción formal en Secretaría Académica",
          detalle: "Acuse: ACUSE-INT-2026-4CC7B2B3",
        },
      ],
      actuaciones: [
        {
          movimientoId: "78c7b668-b97d-4a3f-b1ff-f9c87d4498b9",
          secuencia: "2",
          fechaHora: "2026-12-03T22:21:34.168Z",
          estadoAnterior: "REGISTRADO",
          evento: "RECEPCION",
          estadoNuevo: "RECEPCIONADO",
          usuarioOperadorId: "1",
          areaAnteriorId: null,
          areaDestinoId: null,
          remitente: null,
          destinatario: null,
          proveido: null,
          datosAsociados: {},
          duracionMs: null,
          duracionMinutos: null,
          tipoActuacion: "NORMAL",
        },
        {
          movimientoId: "4cc7b2b3-fd0d-41ce-9d47-70785fee11e1",
          secuencia: "5",
          fechaHora: "2026-12-03T22:22:57.280Z",
          estadoAnterior: "DERIVADO",
          evento: "RECEPCION",
          estadoNuevo: "EN_REVISION",
          usuarioOperadorId: "2",
          usuarioResponsableNombre: "Secretario Académico [LABORATORIO]",
          actorCargo: "[LABORATORIO] Secretario Académico",
          actorRol: "Secretario Académico",
          acuseRecepcionCodigo: "ACUSE-INT-2026-4CC7B2B3",
          areaAnteriorId: null,
          areaDestinoId: null,
          remitente: null,
          destinatario: null,
          proveido: null,
          datosAsociados: {},
          duracionMs: null,
          duracionMinutos: null,
          tipoActuacion: "NORMAL",
        },
      ],
    };

    const { container } = render(
      <MemoryRouter>
        <RutaDocTimeline datos={traz} />
      </MemoryRouter>,
    );

    expect(screen.getAllByText("Recepción automática inicial").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Acuse electrónico: ACUSE-INT-2026-4CC7B2B3/)).toBeTruthy();
    expect(container.textContent).not.toContain(
      "[LABORATORIO] Secretario Académico · Secretario Académico",
    );
  });
});
