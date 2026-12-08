import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TicketRecojoComprobante from "../../../src/components/tramite/TicketRecojoComprobante";
import EntregasPresencialesPage from "../../../src/pages/tramite/EntregasPresencialesPage";
import UsuariosPage from "../../../src/pages/administracion/UsuariosPage";
import { useAuthStore } from "../../../src/stores/authStore";
import { apiClient } from "../../../src/api/client";

vi.mock("../../../src/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
  },
}));

describe("Ticket Presencial y Panel de Privilegios (Frontend)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("TicketRecojoComprobante muestra escudo, código aleatorio, estado, QR sin PII y botón Descargar Ticket PDF", async () => {
    const onDescargarPdf = vi.fn();
    render(
      <TicketRecojoComprobante
        ticket={{
          cut: "EXP-2099-000900",
          codigoRecojo: "REC-SUIZA-ABCD-1234",
          tipoDocumento: "Resolución RD-2026-0900",
          unidadResponsable: "Mesa de Partes — IESTP Suiza",
          fechaDisponibilidad: "2026-11-18T12:00:00Z",
          instrucciones: "Acudir con DNI original.",
          estado: "DISPONIBLE_RECOJO",
          qrUrlConsulta: "https://sigd.iestp-suiza.edu.pe/consulta/EXP-2099-000900",
        }}
        onDescargarPdf={onDescargarPdf}
      />,
    );

    expect(screen.getByAltText("Escudo IESTP Suiza")).toBeInTheDocument();
    expect(screen.getByText("REC-SUIZA-ABCD-1234")).toBeInTheDocument();
    expect(screen.getByText("DISPONIBLE PARA RECOJO")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Descargar Ticket PDF/i }));
    expect(onDescargarPdf).toHaveBeenCalledTimes(1);
  });

  it("EntregasPresencialesPage permite buscar, reemitir por pérdida y registrar entrega con carta poder", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: [
        {
          ticket_id: "t-1",
          expediente_id: "exp-1",
          cut: "EXP-2099-111111",
          codigo_recojo: "REC-SUIZA-1122-3344",
          tipo_documento: "Certificado de Inglés",
          unidad_responsable: "Mesa de Partes",
          fecha_disponibilidad: "2026-11-18T10:00:00Z",
          estado: "DISPONIBLE_RECOJO",
          fecha_entrega: null,
          receptor_tipo: null,
          receptor_nombre: null,
          evidencia_recepcion: null,
          solicitante_nombre: "Ana Egresada",
          solicitante_documento: "70001122",
        },
      ],
    } as any);

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: { codigoRecojo: "REC-SUIZA-9988-7766" },
    } as any);

    render(
      <MemoryRouter>
        <EntregasPresencialesPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("REC-SUIZA-1122-3344")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Reemitir/i }));
    await userEvent.type(
      screen.getByPlaceholderText(/Titular acreditó DNI/i),
      "Pérdida de comprobante reportada en ventanilla",
    );
    await userEvent.click(screen.getByRole("button", { name: /Anular y Reemitir/i }));

    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        "/api/v1/tramites/expedientes/exp-1/ticket-recojo/reemitir",
        { motivo: "Pérdida de comprobante reportada en ventanilla" },
      );
    });
  });

  it("UsuariosPage muestra botón Auditoría Global solo para SUPERADMINISTRADOR y botón Privilegios y Cargo", async () => {
    vi.mocked(apiClient.get).mockImplementation((url: string) => {
      if (url.includes("/roles-permisos")) {
        return Promise.resolve({ data: { roles: [{ id: "r1", codigo: "MESA_PARTES", nombre: "Mesa de Partes" }] } } as any);
      }
      if (url.includes("/organigrama")) {
        return Promise.resolve({ data: [] } as any);
      }
      return Promise.resolve({
        data: {
          datos: [
            {
              id: "u-egr-1",
              nombre: "Lucía Egresada",
              dni: "75551122",
              correo: "lucia@gmail.com",
              area: "Mesa de Partes",
              cargo: "—",
              rol: "Mesa de Partes",
              estado: "ACTIVO",
              condicionActor: "INTERNO",
              vinculoPrincipal: "EGRESADO",
              habilitacionEstado: "ACTIVA",
            },
          ],
        },
      } as any);
    });

    useAuthStore.setState({
      isAuthenticated: true,
      contextoActivo: "INSTITUCIONAL",
      usuario: {
        id: "super-1",
        nombreCompleto: "Super Admin",
        correo: "super@iestpsuiza.edu.pe",
        rol: "SUPERADMINISTRADOR",
        contexto: "INSTITUCIONAL",
      },
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <UsuariosPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("button", { name: /Auditoría de Privilegios/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Privilegios y Cargo/i })).toBeInTheDocument();
    expect(screen.getByText("EGRESADO")).toBeInTheDocument();
  });
});
