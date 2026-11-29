import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AuditoriaPage from "../../../../src/pages/administracion/AuditoriaPage";
import SeguridadPage from "../../../../src/pages/administracion/SeguridadPage";
import { apiClient } from "../../../../src/api/client";

describe("AuditoriaPage y SeguridadPage conectados a la API real", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("AuditoriaPage carga registros reales de sigd_audit.bitacora_auditoria y no muestra banner en proceso", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        total: 1,
        registros: [
          {
            id_auditoria: "aud-100",
            correlation_id: "corr-100",
            usuario_id: "user-1",
            nombre_usuario: "Operador Real",
            usuario: "operador.real",
            rol: "Administrador",
            area: "Administración",
            ip_origen: "10.0.0.5",
            esquema: "sigd_tes",
            tabla: "orden_pago",
            operacion: "INSERT",
            datos_antes: null,
            datos_despues: { codigoOrden: "ORD-2026-000001" },
            creado_en: "2026-11-28T20:00:00.000Z",
          },
        ],
      },
    });

    render(
      <MemoryRouter>
        <AuditoriaPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("ORD-2026-000001")).toBeInTheDocument();
    });
    expect(screen.getByText("Operador Real")).toBeInTheDocument();
    expect(screen.queryByText(/Módulo en proceso/i)).not.toBeInTheDocument();
  });

  it("SeguridadPage carga politicas reales, permite guardarlas y desbloquear una cuenta", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: {
        politicas: {
          maxIntentosFallidos: 5,
          minutosBloqueo: 30,
          minutosSesion: 60,
        },
        cuentasBloqueadas: [
          {
            id: "bloq-1",
            usuario: "Usuario Bloqueado",
            correo: "usuario@prueba.local",
            motivo: "Exceso de intentos fallidos (5/5)",
            fecha: "2026-11-28T19:50:00.000Z",
          },
        ],
        intentosRecientes: [
          {
            id: 1,
            fecha: "2026-11-28T19:50:00.000Z",
            usuario: "usuario@prueba.local",
            ip: "10.0.0.8",
            resultado: "Fallido",
          },
        ],
      },
    });
    const putSpy = vi.spyOn(apiClient, "put").mockResolvedValueOnce({
      data: { maxIntentosFallidos: 4, minutosBloqueo: 20, minutosSesion: 45 },
    });
    const postSpy = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      data: { ok: true, bloqueoId: "bloq-1" },
    });

    render(
      <MemoryRouter>
        <SeguridadPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Usuario Bloqueado")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Módulo en proceso/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Guardar políticas" }));
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith("/api/v1/admin/seguridad/politicas", {
        maxIntentosFallidos: 5,
        minutosBloqueo: 30,
        minutosSesion: 60,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Desbloquear" }));
    const textarea = screen.getByPlaceholderText(/Motivo del desbloqueo/i);
    fireEvent.change(textarea, { target: { value: "Identidad verificada en soporte" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar desbloqueo" }));

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        "/api/v1/admin/seguridad/desbloquear/bloq-1",
        { justificacion: "Identidad verificada en soporte" },
      );
    });
  });
});
