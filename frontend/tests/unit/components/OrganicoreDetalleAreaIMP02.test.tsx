import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../src/api/client";
import OrganigramaTreeView from "../../../src/components/administracion/OrganigramaTreeView";
import DetalleAreaModal from "../../../src/components/administracion/DetalleAreaModal";
import type { AreaOrganica, DetalleAreaOrganica } from "../../../src/types/tablasMaestras";

const areaTes: AreaOrganica = {
  id: "11111111-1111-4111-8111-111111111111",
  codigo: "TES",
  nombre: "Tesorería",
  ruta: "a.DG.a.UA.a.TES",
  detalle: "Unidad de Tesorería",
  estado: "Activo",
  esReal: true,
  personalAsignadoCount: 1,
  responsables: [],
};

const detalleTes: DetalleAreaOrganica = {
  id: areaTes.id,
  codigo: "TES",
  nombre: "Tesorería",
  path: "a.DG.a.UA.a.TES",
  nivel: 3,
  vigente: true,
  tipoUnidad: "UNIDAD_OPERATIVA",
  pendienteConfirmacionInstitucional: false,
  creadoEn: "2026-10-26T12:00:00.000Z",
  unidadSuperior: { id: "22222222-2222-4222-8222-222222222222", codigo: "UADM", nombre: "Unidad Administrativa", vigente: true },
  unidadesDependientes: [],
  programaRelacionado: null,
  responsablesVigentes: [],
  sinResponsableDesignado: true,
  etiquetaResponsable: "Área sin responsable designado",
  composicionFlexible: "UNIPERSONAL",
  personalAsignado: [
    {
      idAsignacion: "33333333-3333-4333-8333-333333333333",
      idUsuario: "44444444-4444-4444-8444-444444444444",
      nombreCompleto: "Tesorero Demo",
      cargoCodigo: "TESORERO",
      cargoNombre: "Tesorero",
      vigenteDesde: "2026-01-01T00:00:00.000Z",
      vigenteHasta: null,
      documentoSustento: "MEMO-01-2026",
      esResponsable: false,
    },
  ],
  cargosPresentes: [{ cargoCodigo: "TESORERO", cargoNombre: "Tesorero", cantidad: 1 }],
  historialAsignaciones: [
    {
      idAsignacion: "33333333-3333-4333-8333-333333333333",
      nombreCompleto: "Tesorero Demo",
      cargoNombre: "Tesorero",
      vigenteDesde: "2026-01-01T00:00:00.000Z",
      vigenteHasta: null,
      finalizadoEn: null,
      motivoFinalizacion: null,
      esVigente: true,
    },
  ],
  historialResponsables: [],
};

describe("IMP-02 — OrganigramaTreeView y DetalleAreaModal (composición flexible y vacantes)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("muestra 'Área sin responsable designado' en el árbol y dispara onVerDetalle", async () => {
    const onVerDetalle = vi.fn();
    const user = userEvent.setup();
    render(<OrganigramaTreeView areas={[areaTes]} onVerDetalle={onVerDetalle} />);

    expect(screen.getByText("Área sin responsable designado")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Ver detalle/i }));
    expect(onVerDetalle).toHaveBeenCalledWith(expect.objectContaining({ id: areaTes.id, codigo: "TES" }));
  });

  it("DetalleAreaModal consulta PostgreSQL y muestra composición unipersonal, unidad superior, vacante y personal asignado", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({ data: { data: detalleTes } } as never);
    render(<DetalleAreaModal area={areaTes} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Área unipersonal operativa")).toBeInTheDocument();
    });
    expect(screen.getByText("Área sin responsable designado")).toBeInTheDocument();
    expect(screen.getByText(/UADM — Unidad Administrativa/)).toBeInTheDocument();
    expect(screen.getAllByText("Tesorero Demo").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Asignación vigente/i)).toBeInTheDocument();
  });
});
