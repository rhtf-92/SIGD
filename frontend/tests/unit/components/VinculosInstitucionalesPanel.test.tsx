import { describe, expect, it, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import VinculosInstitucionalesPanel from "../../../src/components/administracion/VinculosInstitucionalesPanel";
import ProfilePage from "../../../src/pages/ProfilePage";
import { useAuthStore } from "../../../src/stores/authStore";
import { apiClient } from "../../../src/api/client";

const USER_ID = "11111111-1111-4111-8111-111111111111";

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("R2.1 — Identidad Institucional Frontend (VinculosInstitucionalesPanel y ProfilePage)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      accessToken: null,
      refreshToken: null,
      usuario: null,
      isAuthenticated: false,
      sesionVerificada: false,
    });
  });

  it("muestra estado 'Sin clasificar' por defecto, excluye POSTULANTE de los tipos de vínculo y avisa si Migración 41 no fue aplicada", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        esquemaMigrado: false,
        tipoMembresia: "SIN_CLASIFICAR",
        clasificadoEn: null,
        motivoClasificacion: null,
        vinculos: [],
      },
    } as never);

    renderWithQuery(<VinculosInstitucionalesPanel usuarioId={USER_ID} />);

    expect(await screen.findByText(/Sin clasificar \(sin validación interna\)/i)).toBeInTheDocument();
    expect(await screen.findByText(/Migración 41 pendiente de aplicación en PostgreSQL/i)).toBeInTheDocument();
    expect(screen.getByText(/postulantes operan como ciudadanos externos/i)).toBeInTheDocument();

    const select = screen.getByLabelText(/Tipo de vínculo institucional/i) as HTMLSelectElement;
    const valores = Array.from(select.options).map((o) => o.value);
    expect(valores).not.toContain("POSTULANTE");
    expect(valores).toEqual([
      "ESTUDIANTE",
      "EGRESADO",
      "TITULADO",
      "DOCENTE_NOMBRADO",
      "DOCENTE_CONTRATADO",
      "ADMINISTRATIVO",
      "DIRECTIVO",
      "PRACTICANTE_INTERNO",
    ]);
  });

  it("permite validar vínculo institucional pendiente exigiendo fuente y documento sustento", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({
      data: {
        esquemaMigrado: true,
        tipoMembresia: "SIN_CLASIFICAR",
        clasificadoEn: null,
        motivoClasificacion: null,
        vinculos: [
          {
            vinculoId: "22222222-2222-4222-8222-222222222222",
            idPersona: "55555555-5555-4555-8555-555555555555",
            idUsuario: USER_ID,
            institucionId: "018f9805-51aa-7000-8111-2b00c3f00001",
            tipoVinculo: "ESTUDIANTE",
            estado: "PENDIENTE_VALIDACION",
            programaCodigo: "DSI",
            codigoMatriculaOModular: "M-2026-01",
            fechaInicio: "2026-03-01T00:00:00.000Z",
            fechaFin: null,
            fechaCese: null,
            motivoCese: null,
            validadoPor: null,
            validadoEn: null,
            fuenteValidacion: null,
            documentoSustento: null,
            evidenciaVerificada: false,
            evidenciaReferencia: null,
            evidenciaVerificadaPor: null,
            evidenciaVerificadaEn: null,
            observaciones: null,
          },
        ],
      },
    } as never);
    const spyValidar = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      data: {
        vinculoId: "22222222-2222-4222-8222-222222222222",
        idPersona: "55555555-5555-4555-8555-555555555555",
        idUsuario: USER_ID,
        institucionId: "018f9805-51aa-7000-8111-2b00c3f00001",
        tipoVinculo: "ESTUDIANTE",
        estado: "ACTIVO",
        programaCodigo: "DSI",
        codigoMatriculaOModular: "M-2026-01",
        fechaInicio: "2026-03-01T00:00:00.000Z",
        fechaFin: null,
        fechaCese: null,
        motivoCese: null,
        validadoPor: "99999999-9999-4999-8999-999999999999",
        validadoEn: "2026-11-25T13:00:00.000Z",
        fuenteValidacion: "SECRETARIA_ACADEMICA",
        documentoSustento: "Nómina Oficial 2026-I",
        evidenciaVerificada: false,
        evidenciaReferencia: null,
        evidenciaVerificadaPor: null,
        evidenciaVerificadaEn: null,
        observaciones: null,
      },
    } as never);

    renderWithQuery(<VinculosInstitucionalesPanel usuarioId={USER_ID} />);
    const btnValidar = await screen.findByRole("button", { name: /Validar vínculo/i }, { timeout: 4000 });
    fireEvent.click(btnValidar);

    fireEvent.change(screen.getByLabelText(/Documento sustento de validación/i), {
      target: { value: "Nómina Oficial 2026-I" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar validación/i }));

    await waitFor(() => {
      expect(spyValidar).toHaveBeenCalledWith(
        `/api/v1/admin/usuarios/${USER_ID}/vinculos/22222222-2222-4222-8222-222222222222/validar`,
        { fuenteValidacion: "SECRETARIA_ACADEMICA", documentoSustento: "Nómina Oficial 2026-I" },
      );
    }, { timeout: 4000 });
    expect(await screen.findByText(/membresía actualizada a INTERNO_VALIDADO/i, {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it("permite verificar evidencia documental sin activar prematuramente el vínculo", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({
      data: {
        esquemaMigrado: true,
        idPersona: "55555555-5555-4555-8555-555555555555",
        idUsuario: USER_ID,
        tieneCuenta: true,
        institucionId: "018f9805-51aa-7000-8111-2b00c3f00001",
        tipoMembresia: "SIN_CLASIFICAR",
        clasificadoEn: null,
        motivoClasificacion: null,
        vinculos: [
          {
            vinculoId: "22222222-2222-4222-8222-222222222222",
            idPersona: "55555555-5555-4555-8555-555555555555",
            idUsuario: USER_ID,
            institucionId: "018f9805-51aa-7000-8111-2b00c3f00001",
            tipoVinculo: "ESTUDIANTE",
            estado: "PENDIENTE_VALIDACION",
            programaCodigo: "DSI",
            codigoMatriculaOModular: "M-2026-01",
            fechaInicio: "2026-03-01T00:00:00.000Z",
            fechaFin: null,
            fechaCese: null,
            motivoCese: null,
            validadoPor: null,
            validadoEn: null,
            fuenteValidacion: null,
            documentoSustento: null,
            evidenciaVerificada: false,
            evidenciaReferencia: null,
            evidenciaVerificadaPor: null,
            evidenciaVerificadaEn: null,
            observaciones: null,
          },
        ],
      },
    } as never);
    const spyEvidencia = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      data: {
        vinculoId: "22222222-2222-4222-8222-222222222222",
        idPersona: "55555555-5555-4555-8555-555555555555",
        idUsuario: USER_ID,
        institucionId: "018f9805-51aa-7000-8111-2b00c3f00001",
        tipoVinculo: "ESTUDIANTE",
        estado: "PENDIENTE_VALIDACION",
        programaCodigo: "DSI",
        codigoMatriculaOModular: "M-2026-01",
        fechaInicio: "2026-03-01T00:00:00.000Z",
        fechaFin: null,
        fechaCese: null,
        motivoCese: null,
        validadoPor: null,
        validadoEn: null,
        fuenteValidacion: null,
        documentoSustento: null,
        evidenciaVerificada: true,
        evidenciaReferencia: "Constancia verificada N° 018-2026",
        evidenciaVerificadaPor: "99999999-9999-4999-8999-999999999999",
        evidenciaVerificadaEn: "2026-11-25T12:45:00.000Z",
        observaciones: null,
      },
    } as never);

    renderWithQuery(<VinculosInstitucionalesPanel usuarioId={USER_ID} />);
    const btnEvidencia = await screen.findByRole("button", { name: /Verificar evidencia/i });
    fireEvent.click(btnEvidencia);

    fireEvent.change(screen.getByLabelText(/Referencia de evidencia verificada/i), {
      target: { value: "Constancia verificada N° 018-2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Guardar evidencia/i }));

    await waitFor(() => {
      expect(spyEvidencia).toHaveBeenCalledWith(
        `/api/v1/admin/usuarios/${USER_ID}/vinculos/22222222-2222-4222-8222-222222222222/evidencia`,
        { evidenciaReferencia: "Constancia verificada N° 018-2026" },
      );
    });
    expect(await screen.findByText(/permanece pendiente hasta validación con autoridad institucional/i)).toBeInTheDocument();
  });

  it("ProfilePage muestra membresía externa o sin clasificar sin promover ni inventar vínculo activo", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => [],
    } as unknown as Response);

    useAuthStore.setState({
      accessToken: "jwt-demo",
      isAuthenticated: true,
      sesionVerificada: true,
      usuario: {
        id: USER_ID,
        nombreCompleto: "Postulante Ciudadano Externo",
        correo: "postulante@example.test",
        rol: "CIUDADANO",
        roles: ["CIUDADANO"],
        identidadInstitucional: {
          esquemaMigrado: false,
          tipoMembresia: "EXTERNO_PORTAL",
          portalRecomendado: "PORTAL_EXTERNO",
          casillaElegible: false,
          vinculosActivos: [],
          vinculosPendientesCount: 0,
        },
      },
    });

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("membresia-badge")).toHaveTextContent("Ciudadano externo");
    expect(screen.getByText(/PORTAL_EXTERNO/i)).toBeInTheDocument();
    expect(screen.getByText(/Sin vínculo interno validado activo/i)).toBeInTheDocument();
  });

  it("DEC-003B: muestra modalidad, área receptora, supervisor y fechas obligatorias al seleccionar PRACTICANTE_INTERNO", async () => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url: string) => {
      if (url.includes("/asignaciones/catalogos")) {
        return {
          data: {
            data: {
              areas: [{ id: "a-sec", codigo: "SEC", nombre: "Secretaría Académica" }],
              personas: [{ id: "u-sup", nombreCompleto: "Supervisor Demo", username: "operador.demo", correo: "op@demo.local", dni: "12345678" }],
              cargos: [],
            },
          },
        } as never;
      }
      return {
        data: {
          esquemaMigrado: true,
          modeloActivado: false,
          tipoMembresia: "EXTERNO_PORTAL",
          clasificadoEn: null,
          motivoClasificacion: null,
          vinculos: [],
        },
      } as never;
    });

    renderWithQuery(<VinculosInstitucionalesPanel usuarioId={USER_ID} />);
    const selectTipo = await screen.findByLabelText(/Tipo de vínculo institucional/i);
    fireEvent.change(selectTipo, { target: { value: "PRACTICANTE_INTERNO" } });

    expect(await screen.findByLabelText(/Modalidad de práctica interna/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Área receptora/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Responsable \/ supervisor de práctica/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Fecha inicio/i)).toBeInTheDocument();
  });
});
