import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../../api/client";
import type { DocumentosData, WizardAction } from "../../../types/tramiteWizardState";
import StepDocumentos from "./StepDocumentos";

const TRAMITES_MOCK = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    codigo: "01",
    denominacion: "Certificado de estudios",
    derecho_monto: 11,
    es_gratuito: false,
    total_requisitos: 4,
    requiere_documentos: true,
    requiere_adjuntos: true,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    codigo: "10",
    denominacion: "Constancia de no adeudar",
    derecho_monto: 2,
    es_gratuito: false,
    total_requisitos: 1,
    requiere_documentos: false,
    requiere_adjuntos: false,
  },
];

function Wrapper() {
  const [docs, setDocs] = useState<DocumentosData>({
    tipoTramiteId: "",
    asunto: "",
    numeroFolios: 1,
    archivos: [],
    noRequiereDocumentos: false,
  });

  const dispatch = (action: WizardAction) => {
    if (action.type === "UPDATE_DOCUMENTOS") {
      setDocs((prev) => ({ ...prev, ...action.payload }));
    }
  };

  return (
    <StepDocumentos
      data={docs}
      dispatch={dispatch}
      onNext={vi.fn()}
      onBack={vi.fn()}
    />
  );
}

describe("StepDocumentos — Exención de PDFs/folios según TUPA", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: TRAMITES_MOCK } as never);
  });

  it("deshabilita la casilla de exención cuando el trámite exige PDFs y folios", async () => {
    render(<Wrapper />);

    await screen.findByRole("option", { name: /01 — Certificado de estudios/i });

    const select = screen.getByLabelText(/Procedimiento Institucional o Trámite TUPA/i);
    const checkbox = screen.getByLabelText(/Trámite exento de requisitos documentales/i);

    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();

    fireEvent.change(select, { target: { value: TRAMITES_MOCK[0]!.id } });

    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    expect(
      screen.getByText(/Este procedimiento exige documentación sustentatoria en PDF y folios/i),
    ).toBeInTheDocument();
  });

  it("habilita y marca automáticamente la casilla cuando el trámite es exento, y la desmarca al cambiar a uno con adjuntos", async () => {
    render(<Wrapper />);

    await screen.findByRole("option", { name: /10 — Constancia de no adeudar/i });

    const select = screen.getByLabelText(/Procedimiento Institucional o Trámite TUPA/i);
    const checkbox = screen.getByLabelText(/Trámite exento de requisitos documentales/i);
    const inputFolios = screen.getByLabelText(/Cantidad Estimada de Folios/i) as HTMLInputElement;

    fireEvent.change(select, { target: { value: TRAMITES_MOCK[1]!.id } });

    await waitFor(() => {
      expect(checkbox).not.toBeDisabled();
      expect(checkbox).toBeChecked();
    });
    expect(inputFolios.value).toBe("0");

    // Al cambiar a un trámite que sí exige PDFs, debe desmarcarse y bloquearse de nuevo
    fireEvent.change(select, { target: { value: TRAMITES_MOCK[0]!.id } });

    await waitFor(() => {
      expect(checkbox).toBeDisabled();
      expect(checkbox).not.toBeChecked();
    });
    expect(inputFolios.value).toBe("1");
  });
});
