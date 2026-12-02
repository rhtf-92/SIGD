import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RolesPermisosPage from "@/pages/administracion/RolesPermisosPage";
import { useAuthStore } from "@/stores/authStore";

const get = vi.fn();
const put = vi.fn();

vi.mock("@/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    put: (...args: unknown[]) => put(...args),
  },
}));

describe("RolesPermisosPage — Edición de Matriz de Permisos por SUPER_ADMIN", () => {
  beforeEach(() => {
    window.localStorage.setItem("sigd_token", "token-superadmin");
    useAuthStore.setState({
      accessToken: "token-superadmin",
      refreshToken: "refresh-superadmin",
      isAuthenticated: true,
      usuario: {
        id: "11111111-1111-4111-8111-111111111111",
        nombreCompleto: "Admin Sistema",
        correo: "admin@iestpsuiza.edu.pe",
        rol: "SUPER_ADMIN",
        permisos: ["ADMIN_USUARIOS", "admin:acceso", "roles:leer"],
      },
    } as never);

    get.mockResolvedValue({
      data: {
        roles: [
          {
            codigo: "ADMINISTRADOR",
            permisos: ["EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR", "EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR", "admin:acceso", "ADMIN_USUARIOS", "auditoria:leer", "REPORTE_LEER"],
            usuarios: 1,
          },
          {
            codigo: "DIRECTOR",
            permisos: ["EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR", "EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR", "REPORTE_LEER", "admin:acceso"],
            usuarios: 1,
          },
          {
            codigo: "SECRETARIO",
            permisos: ["EXPEDIENTE_LEER", "EXPEDIENTE_DERIVAR"],
            usuarios: 2,
          },
        ],
      },
    });
    put.mockImplementation(async (_url: string, body: { permisos: string[] }) => ({
      data: { codigo: "DIRECTOR", rolesActualizados: ["DIRECTOR"], permisos: body.permisos },
    }));
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("mantiene protegido a SUPER_ADMIN y habilita Editar rol para otros roles", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <RolesPermisosPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/v1/admin/roles-permisos", { params: { incluirInactivos: true } }));
    expect(screen.getByText("Rol protegido del sistema")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar rol" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Director General/i }));
    expect(screen.getByRole("button", { name: "Editar rol" })).toBeEnabled();
    expect(screen.getByLabelText("Ver en Auditoría")).toBeDisabled();
  });

  it("habilita casillas editables al pulsar Editar rol, descarta con Cancelar y persiste con Guardar cambios", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <RolesPermisosPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(get).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: /Director General/i }));
    await user.click(screen.getByRole("button", { name: "Editar rol" }));

    const checkAuditoriaVer = screen.getByLabelText("Ver en Auditoría") as HTMLInputElement;
    const checkDerivar = screen.getByLabelText("Derivar en Expedientes") as HTMLInputElement;
    const checkWormAuditoria = screen.getByLabelText("Eliminar en Auditoría") as HTMLInputElement;

    expect(checkAuditoriaVer).toBeEnabled();
    expect(checkAuditoriaVer.checked).toBe(false);
    expect(checkDerivar).toBeEnabled();
    expect(checkDerivar.checked).toBe(true);
    expect(checkWormAuditoria).toBeDisabled();

    // Modificar y cancelar descarta los cambios sin llamar al backend
    await user.click(checkAuditoriaVer);
    expect(checkAuditoriaVer.checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect((screen.getByLabelText("Ver en Auditoría") as HTMLInputElement).checked).toBe(false);
    expect(put).not.toHaveBeenCalled();

    // Editar nuevamente: otorgar Auditoría.ver y revocar Expedientes.derivar
    await user.click(screen.getByRole("button", { name: "Editar rol" }));
    await user.click(screen.getByLabelText("Ver en Auditoría"));
    await user.click(screen.getByLabelText("Derivar en Expedientes"));
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => {
      expect(put).toHaveBeenCalledWith(
        "/api/v1/admin/roles/DIRECTOR/permisos",
        expect.objectContaining({
          sincronizarTodos: true,
          permisos: expect.arrayContaining(["EXPEDIENTE_LEER", "EXPEDIENTE_RESOLVER", "FIRMA_FIRMAR", "auditoria:leer", "REPORTE_LEER"]),
        }),
      );
    });

    const payloadEnviado = put.mock.calls[0][1] as { permisos: string[] };
    expect(payloadEnviado.permisos).not.toContain("EXPEDIENTE_DERIVAR");
    expect(await screen.findByText(/Matriz guardada en PostgreSQL/i)).toBeInTheDocument();
    expect((screen.getByLabelText("Ver en Auditoría") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Derivar en Expedientes") as HTMLInputElement).checked).toBe(false);
    expect(within(document.body).getByRole("button", { name: "Editar rol" })).toBeInTheDocument();
  });
});
