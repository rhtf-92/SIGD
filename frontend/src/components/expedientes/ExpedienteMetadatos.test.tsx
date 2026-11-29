import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ExpedienteSGD } from "../../types/expediente";
import ExpedienteMetadatos from "./ExpedienteMetadatos";

describe("ExpedienteMetadatos", () => {
  it("renderiza correctamente metadatos completos del expediente", () => {
    const expediente = {
      id: "ecfbeec1-ae1c-40ac-b95b-9fc232ebbe08",
      codigoExpediente: "EXP-2026-000001",
      asunto: "Solicitud de certificado",
      solicitante: {
        tipoPersona: "NATURAL",
        tipoDocumento: "DNI",
        numeroDocumento: "61379403",
        nombreOrazonSocial: "Juan Pérez",
      },
      clasificacionCCD: {
        codigoSerie: "CCD-SA-01",
        serieDocumental: "Expedientes de Trámite Documentario",
        seccion: "Mesa de Partes y Ventanilla",
        fondo: "IESTP_SUIZA",
      },
      metadatos: {
        palabrasClave: ["EXP-2026-000001", "ARE_MPV"],
        numeroFolios: 2,
        tipoDocumentoPrincipal: "Certificado de estudios",
        canalIngreso: "MESA_VIRTUAL",
        creadorNombre: "Juan Pérez",
        responsableAsignadoNombre: "Mesa de Partes y Ventanilla",
      },
      areaOrigen: "2720dcef-cc8b-440a-a43e-ff83a93266f1",
      areaActual: "Mesa de Partes y Ventanilla",
      estadoFlujo: "PENDIENTE",
      prioridad: "NORMAL",
      fechaIngreso: "2026-11-29T10:00:00.000Z",
      fechaUltimoMovimiento: "2026-11-29T10:00:00.000Z",
      fechaLimiteAtencion: "2026-12-29T10:00:00.000Z",
      versionesDocumentos: [],
      cantidadFolios: 2,
    } as unknown as ExpedienteSGD;

    render(<ExpedienteMetadatos expediente={expediente} />);

    expect(screen.getByText("DNI 61379403")).toBeInTheDocument();
    expect(screen.getByText("Certificado de estudios")).toBeInTheDocument();
    expect(screen.getByText("Mesa virtual")).toBeInTheDocument();
    expect(screen.queryByText("2720dcef-cc8b-440a-a43e-ff83a93266f1")).not.toBeInTheDocument();
  });

  it("tolera metadatos parciales sin lanzar excepciones cuando faltan campos opcionales", () => {
    const expedienteIncompleto = {
      id: "ecfbeec1-ae1c-40ac-b95b-9fc232ebbe08",
      codigoExpediente: "EXP-2026-000001",
      asunto: "Trámite sin metadatos completos",
      solicitante: {
        tipoPersona: "NATURAL",
        numeroDocumento: "61379403",
        nombreOrazonSocial: "Juan Pérez",
      },
      clasificacionCCD: {
        codigoSerie: "CCD-SA-01",
        serieDocumental: "Expedientes de Trámite Documentario",
        seccion: "Mesa de Partes y Ventanilla",
        fondo: "IESTP_SUIZA",
      },
      metadatos: {},
      areaOrigen: "2720dcef-cc8b-440a-a43e-ff83a93266f1",
      areaActual: "Mesa de Partes y Ventanilla",
      estadoFlujo: "PENDIENTE",
      prioridad: "NORMAL",
      fechaIngreso: "2026-11-29T10:00:00.000Z",
      fechaUltimoMovimiento: "2026-11-29T10:00:00.000Z",
      fechaLimiteAtencion: "2026-12-29T10:00:00.000Z",
      versionesDocumentos: [],
      cantidadFolios: 1,
    } as unknown as ExpedienteSGD;

    render(<ExpedienteMetadatos expediente={expedienteIncompleto} />);

    expect(screen.getByText("DOC 61379403")).toBeInTheDocument();
    expect(screen.getByText("No especificado")).toBeInTheDocument();
    expect(screen.getByText("Mesa de Partes")).toBeInTheDocument();
  });
});
