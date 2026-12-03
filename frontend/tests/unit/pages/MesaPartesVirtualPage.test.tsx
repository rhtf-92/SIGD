import { webcrypto } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

import { apiClient } from "@/api/client";
import MesaPartesVirtualPage from "../../../src/pages/tramite/MesaPartesVirtualPage";

const get = vi.mocked(apiClient.get);
const post = vi.mocked(apiClient.post);
const put = vi.mocked(apiClient.put);

function pdfFile() {
  return new File(
    [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x30])],
    "solicitud.pdf",
    { type: "application/pdf" },
  );
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/tramite/mesa-partes-virtual"]}>
        <MesaPartesVirtualPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("MesaPartesVirtualPage — radicación real", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(globalThis, "crypto", {
      value: webcrypto,
      configurable: true,
    });
    put.mockResolvedValue({ data: { confirmado: true } } as never);

    get.mockImplementation(async (url: string) => {
      if (url === "/api/v1/auth/me") {
        return {
          data: {
            idPersona: "00000000-0000-0000-0000-000000000011",
            correo: "admin.demo@iestpsuiza.edu.pe",
            nombreCompleto: "Director Demo",
          },
        } as never;
      }
      if (url === "/api/v1/tramites/tipos") {
        return {
          data: [
            {
              id: "00000000-0000-0000-0000-000000000001",
              codigo: "TUPA-01",
              denominacion: "Constancia de estudios",
            },
          ],
        } as never;
      }
      throw new Error(`URL no esperada: ${url}`);
    });

    post.mockImplementation(async (url: string) => {
      if (url === "/api/v1/storage/presigned-url") {
        return {
          data: {
            uploadUrl: "https://storage.local/presigned",
            s3Key: "expedientes/2026/solicitud.pdf",
          },
        } as never;
      }
      if (url === "/api/v1/tramites/radicacion-virtual") {
        return {
          data: {
            cut: "EXP-2026-000001",
            fechaEnvioReal: "2026-11-24T18:00:00.000Z",
            fechaRadicacionLegal: "2026-11-24T13:00:00.000Z",
            fechaLimite: "2026-12-05T13:00:00.000Z",
            diferidoPorCorte: true,
            totalFolios: 1,
            tipoTramite: {
              codigo: "TUPA-01",
              denominacion: "Constancia de estudios",
              unidadOrganica: "Secretaría Académica",
              plazoDias: 7,
            },
            cargoDigital: {
              codigo: "CARGO-TEST0001",
              hashSha256: "a".repeat(64),
              qrContenido: "SIGD://cargo/CARGO-TEST0001",
            },
            mensajeLegal: "Recibido dentro del horario de atención.",
          },
        } as never;
      }
      throw new Error(`URL no esperada: ${url}`);
    });
  });

  it("carga la identidad y el catálogo sin autocompletar los datos editables", async () => {
    renderPage();

    await waitFor(() => {
      expect(get).toHaveBeenCalledWith("/api/v1/auth/me");
      expect(get).toHaveBeenCalledWith("/api/v1/tramites/tipos");
      expect(screen.getByRole("option", { name: /TUPA-01/ })).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Solicitante *")).toHaveValue("");
    const correo = screen.getByLabelText("Correo para notificaciones *");
    expect(correo).toHaveValue("");
    expect(correo).toHaveAttribute("placeholder", "correo@ejemplo.com");
    expect(correo).not.toHaveAttribute("readonly");
  });

  it("muestra la hora oficial y la regla de corte en una nota de solo lectura", async () => {
    renderPage();

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /TUPA-01/ })).toBeInTheDocument()
    );

    const nota = screen.getByRole("note", {
      name: "Hora oficial de registro y regla de corte",
    });
    expect(nota).toHaveTextContent("Hora oficial de registro:");
    expect(nota).toHaveTextContent("America/Lima");
    expect(nota).toHaveTextContent("después de las 16:30");
    expect(nota).toHaveTextContent("08:00 del siguiente día hábil");
  });

  it("muestra una alerta roja y detalla el campo faltante sin llamar al backend", async () => {
    renderPage();
    const user = userEvent.setup();

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /TUPA-01/ })).toBeInTheDocument()
    );
    await user.click(
      screen.getByRole("button", { name: /Iniciar Carga Segura y Registrar Trámite/i }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ingrese el nombre del solicitante",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("explica cuando falta adjuntar el PDF antes de registrar", async () => {
    renderPage();
    const user = userEvent.setup();

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /TUPA-01/ })).toBeInTheDocument()
    );
    await user.type(
      screen.getByPlaceholderText("Nombres y Apellidos del administrado"),
      "Ana Pérez",
    );
    await user.type(
      screen.getByPlaceholderText("correo@ejemplo.com"),
      "ana@example.com",
    );
    await user.type(
      screen.getByPlaceholderText("Descripción detallada del trámite"),
      "Solicitud de constancia",
    );
    await user.click(
      screen.getByRole("button", { name: /Iniciar Carga Segura y Registrar Trámite/i }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Adjunte el documento principal en formato PDF",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("muestra una alerta roja con el motivo si falla el servicio de registro", async () => {
    renderPage();
    const user = userEvent.setup();

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /TUPA-01/ })).toBeInTheDocument()
    );
    await user.type(
      screen.getByPlaceholderText("Nombres y Apellidos del administrado"),
      "Ana Pérez",
    );
    await user.type(
      screen.getByPlaceholderText("correo@ejemplo.com"),
      "ana@example.com",
    );
    await user.type(
      screen.getByPlaceholderText("Descripción detallada del trámite"),
      "Solicitud de constancia",
    );
    post.mockRejectedValueOnce(new Error("El servicio de almacenamiento no responde."));

    const inputArchivo = document.querySelector('input[type="file"]');
    expect(inputArchivo).not.toBeNull();
    fireEvent.change(inputArchivo as HTMLInputElement, {
      target: { files: [pdfFile()] },
    });
    await waitFor(() =>
      expect(screen.getByText(/^Archivo listo: solicitud.pdf$/)).toBeInTheDocument()
    );
    await user.click(
      screen.getByRole("button", { name: /Iniciar Carga Segura y Registrar Trámite/i }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Confirmar registro de trámite",
    );
    await user.click(screen.getByRole("button", { name: "Registrar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "El servicio de almacenamiento no responde.",
    );
    expect(put).not.toHaveBeenCalled();
  });

  it("confirma el resumen y luego transmite el PDF y radica con CUT del servidor", async () => {
    renderPage();
    const user = userEvent.setup();

    await waitFor(() =>
      expect(screen.getByRole("option", { name: /TUPA-01/ })).toBeInTheDocument()
    );

    await user.type(
      screen.getByPlaceholderText("Nombres y Apellidos del administrado"),
      "Ana Pérez",
    );
    await user.type(
      screen.getByPlaceholderText("correo@ejemplo.com"),
      "ana@example.com",
    );
    await user.type(
      screen.getByPlaceholderText("Descripción detallada del trámite"),
      "Solicitud de constancia",
    );

    const inputArchivo = document.querySelector('input[type="file"]');
    expect(inputArchivo).not.toBeNull();
    fireEvent.change(inputArchivo as HTMLInputElement, {
      target: { files: [pdfFile()] },
    });

    await waitFor(() =>
      expect(screen.getByText(/^Archivo listo: solicitud.pdf$/)).toBeInTheDocument()
    );
    await user.click(
      screen.getByRole("button", { name: /Iniciar Carga Segura y Registrar Trámite/i }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Confirmar registro de trámite");
    expect(dialog).toHaveClass(
      "fixed",
      "bottom-6",
      "left-1/2",
      "-translate-x-1/2",
      "z-50",
      "w-[92vw]",
      "max-w-md",
    );
    expect(dialog).toHaveTextContent("TUPA-01 — Constancia de estudios");
    expect(dialog).toHaveTextContent("solicitud.pdf");
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Nombres y Apellidos del administrado")).toHaveValue(
      "Ana Pérez",
    );

    await user.click(
      screen.getByRole("button", { name: /Iniciar Carga Segura y Registrar Trámite/i }),
    );
    await user.click(screen.getByRole("button", { name: "Registrar" }));

    await waitFor(() => {
      expect(put).toHaveBeenCalledWith(
        "/api/v1/storage/upload-binario",
        expect.objectContaining({ name: "solicitud.pdf" }),
        expect.objectContaining({
          params: { s3Key: "expedientes/2026/solicitud.pdf" },
          headers: expect.objectContaining({
            "Content-Type": "application/pdf",
            "X-SHA256": expect.stringMatching(/^[0-9a-f]{64}$/),
          }),
        }),
      );
      expect(post).toHaveBeenCalledWith(
        "/api/v1/tramites/radicacion-virtual",
        expect.objectContaining({
          idPersona: "00000000-0000-0000-0000-000000000011",
          idTipoTramiteTupa: "00000000-0000-0000-0000-000000000001",
          nombreSolicitante: "Ana Pérez",
          correo: "ana@example.com",
          documentos: [
            expect.objectContaining({
              storagePath: "expedientes/2026/solicitud.pdf",
              contentType: "application/pdf",
            }),
          ],
        }),
      );
      expect(screen.getAllByText(/EXP-2026-000001/).length).toBeGreaterThan(0);
      expect(screen.getAllByText("Trámite registrado correctamente").length).toBeGreaterThan(0);
      expect(screen.getByRole("link", { name: "Consultar CUT" })).toHaveAttribute(
        "href",
        "/consulta/EXP-2026-000001",
      );
    });
  });

  it("muestra error si no se puede cargar la identidad", async () => {
    get.mockImplementation(async () => {
      throw new Error("401");
    });
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByText(/Inicie sesión para radicar un trámite/i),
      ).toBeInTheDocument()
    );
  });
});
