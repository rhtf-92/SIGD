// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import ExpedienteMetadatos from "./ExpedienteMetadatos";
import TimelineItemCard from "./TimelineItemCard";
import type { ExpedienteDetalleRutaDoc } from "../../types/expediente";
import type { ActuacionRutaDoc } from "../../types/trazabilidadExpediente";

describe("Bloque 3 — UI Metadatos y Trazabilidad sin UUID crudos ni confusión de estados", () => {
  it("muestra nombres legibles, fechas efectivas/legales, SLA real y separa estado documentario de económico", () => {
    const expediente: ExpedienteDetalleRutaDoc = {
      idExpediente: "12825328-76f5-49e0-b4e6-2ac2bea6f8bc",
      cut: "EXP-2026-000239",
      asunto: "Certificado de Inglés",
      fechaRadicacion: "2026-11-25T13:00:00.000Z",
      fechaIngreso: "2026-11-24T21:55:07.337Z",
      estadoActual: "OBSERVADO",
      areaActualId: "2b147b0d-7c8f-434f-b75a-598a1ccb855b",
      areaActualNombre: "Secretaría Académica",
      solicitanteId: "b1eb647a-ade7-46f5-bfcc-05c3e9d6676c",
      solicitanteNombre: "Isai Huaman Salas",
      solicitanteDocumento: "78945111",
      resumenDocumentos: { cantidadDocumentos: 1, totalFolios: 1 },
      ordenPagoInfo: {
        ordenId: "op-1",
        numeroOrden: "OP-2026-000040",
        importe: 100,
        estadoOrden: "PAGADO",
        tienePago: true,
        pagoVerificado: true,
        reciboNumero: "32",
        pendienteVerificacion: false,
      },
      ultimoMovimiento: {
        idMovimiento: "mov-7",
        evento: "OBSERVACION",
        estadoNuevo: "OBSERVADO",
        fechaHora: "2026-11-24T23:07:38.639Z",
        usuarioOperadorId: "990000003",
        usuarioOperadorNombre: "Lic. Operador Académico Demo",
      },
      sla: {
        fechaInicio: "2026-11-25",
        fechaCalculo: "2026-11-25",
        fechaLimite: "2027-01-12",
        diasHabilesLimite: 30,
        plazoFuente: "REFERENCIAL_LPAG",
        diasHabilesTranscurridos: 0,
        diasHabilesSuspendidos: 0,
        diasHabilesConsumidos: 0,
        diasHabilesRestantes: 30,
        porcentaje: 0,
        estado: "VERDE",
        suspendidoActualmente: true,
      },
    };

    render(<ExpedienteMetadatos expediente={expediente} />);

    expect(screen.getByText("Isai Huaman Salas (78945111)")).toBeInTheDocument();
    expect(screen.getByText("Secretaría Académica")).toBeInTheDocument();
    expect(screen.getByText("Lic. Operador Académico Demo")).toBeInTheDocument();
    expect(screen.getByText("Estado documentario actual")).toBeInTheDocument();
    expect(screen.getByText("OBSERVADO")).toBeInTheDocument();
    expect(screen.getByText("PAGADO (verificado en Tesorería)")).toBeInTheDocument();
    expect(screen.getByText(/0\/30 días hábiles/)).toBeInTheDocument();
    expect(screen.getByText(/Ingreso fuera de horario laboral/)).toBeInTheDocument();
    expect(screen.queryByText(/UUID/i)).not.toBeInTheDocument();
    expect(screen.queryByText("990000003")).not.toBeInTheDocument();
  });

  it("en TimelineItemCard muestra operador histórico honesto si no existe nombre y omite roles no registrados", () => {
    const actuacion: ActuacionRutaDoc = {
      movimientoId: "mov-1",
      secuencia: "1",
      fechaHora: "2026-11-24T22:38:12.912Z",
      estadoAnterior: "REGISTRADO",
      evento: "RECEPCION",
      estadoNuevo: "RECEPCIONADO",
      usuarioOperadorId: "990000004",
      areaAnteriorId: null,
      areaDestinoId: "a1a3a496-ff7f-45d8-b63c-3e54fcf79de1",
      remitente: "Mesa de Partes",
      destinatario: "Mesa de Partes",
      proveido: "Recepción formal",
      datosAsociados: {},
      duracionMs: null,
      duracionMinutos: null,
      tipoActuacion: "NORMAL",
      unidadOrganica: "Mesa de Partes",
      rol: null,
    };

    render(<TimelineItemCard evento={actuacion} esMasReciente />);

    expect(screen.getByText("Operador histórico #990000004")).toBeInTheDocument();
    expect(screen.queryByText("Operador Administrativo")).not.toBeInTheDocument();
  });
});
