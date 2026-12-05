import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../stores/authStore";
import TupaVigentePage from "./TupaVigentePage";

const TRAMITE_BASE = {
  tramite_version_id: "11111111-1111-4111-8111-111111111111",
  codigo: "01",
  denominacion: "Certificado de estudios",
  rubro: "Académico",
  descripcion: "Emisión oficial",
  derecho_monto: 11,
  derecho_porcentaje_uit: 0.2,
  derecho_texto: "S/ 11.00",
  cuenta_pago: "Banco",
  plazo_texto: "5 días hábiles",
  plazo_dias_habiles: 5,
  calificacion: "EVALUACION_PREVIA",
  silencio_administrativo: "POSITIVO",
  unidad_recibe: "Mesa de Partes",
  autoridad_resuelve: "Dirección General",
  recursos: "Reconsideración",
  base_legal: "Ley N° 30512",
  observaciones: null,
  requisitos: [{ requisito_id: "r1", orden: 1, texto: "Solicitud" }],
};

vi.mock("../services/tupaApi", () => ({
  tupaApi: {
    vigente: vi.fn().mockResolvedValue({ version_id: "v1", codigo: "TUPA-1", nombre: "Versión actual" }),
    listarVigente: vi.fn().mockResolvedValue({ tramites: [], total: 0, pagina: 1, porPagina: 20, rubros: [] }),
    detalle: vi.fn(),
    actualizarTramiteVigente: vi.fn(),
  },
  mensajeError: vi.fn((e: unknown) => (e instanceof Error ? e.message : "Error")),
}));

import { tupaApi } from "../services/tupaApi";

describe("TupaVigentePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
    });
    vi.mocked(tupaApi.vigente).mockResolvedValue({
      version_id: "v1",
      codigo: "TUPA-1",
      nombre: "Versión actual",
      fecha_vigencia: null,
      uit_vigente: 5500,
      estado: "VIGENTE",
      version_anterior_id: null,
      creado_en: "2026-01-01T00:00:00Z",
    });
    vi.mocked(tupaApi.listarVigente).mockResolvedValue({
      tramites: [],
      total: 0,
      pagina: 1,
      porPagina: 20,
      rubros: [],
    });
  });

  it("precarga la consulta q de la URL en la búsqueda del servicio", async () => {
    render(<MemoryRouter initialEntries={["/tupa?q=certificado"]}><TupaVigentePage /></MemoryRouter>);
    await waitFor(() => expect(tupaApi.listarVigente).toHaveBeenCalledWith({
      q: "certificado",
      rubro: "",
      pagina: 1,
    }));
  });

  it("no muestra el botón Editar cuando el usuario no ha iniciado sesión", async () => {
    vi.mocked(tupaApi.listarVigente).mockResolvedValue({
      tramites: [TRAMITE_BASE],
      total: 1,
      pagina: 1,
      porPagina: 20,
      rubros: ["Académico"],
    });

    render(<MemoryRouter initialEntries={["/tupa"]}><TupaVigentePage /></MemoryRouter>);
    expect(await screen.findByText("Certificado de estudios")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
  });

  it("permite a un DIRECTOR editar la información de un trámite vigente y guardar los cambios", async () => {
    useAuthStore.setState({
      accessToken: "jwt-director",
      refreshToken: null,
      isAuthenticated: true,
      usuario: {
        id: "u-dir",
        nombreCompleto: "Renato Tarazona Flores",
        correo: "rtarazona.flores@gmail.com",
        rol: "DIRECTOR",
      },
    });
    vi.mocked(tupaApi.listarVigente).mockResolvedValue({
      tramites: [TRAMITE_BASE],
      total: 1,
      pagina: 1,
      porPagina: 20,
      rubros: ["Académico"],
    });
    vi.mocked(tupaApi.detalle).mockResolvedValue(TRAMITE_BASE);
    vi.mocked(tupaApi.actualizarTramiteVigente).mockResolvedValue({
      ...TRAMITE_BASE,
      denominacion: "Certificado de estudios actualizado",
    });

    render(<MemoryRouter initialEntries={["/tupa"]}><TupaVigentePage /></MemoryRouter>);
    const btnEditar = await screen.findByRole("button", { name: "Editar" });
    fireEvent.click(btnEditar);

    const inputDenom = await screen.findByLabelText("Denominación *");
    fireEvent.change(inputDenom, { target: { value: "Certificado de estudios actualizado" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => {
      expect(tupaApi.actualizarTramiteVigente).toHaveBeenCalledWith(
        "jwt-director",
        TRAMITE_BASE.tramite_version_id,
        expect.objectContaining({
          denominacion: "Certificado de estudios actualizado",
        }),
      );
    });

    expect(
      await screen.findByText(/Se actualizó la información del trámite 01/i),
    ).toBeInTheDocument();
  });
});
