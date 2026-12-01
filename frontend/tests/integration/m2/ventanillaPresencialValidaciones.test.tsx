import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import VentanillaPresencialPage from "../../../src/pages/tramite/VentanillaPresencialPage";
import { apiClient } from "@/api/client";

const respuestaOk = {
  data: {
    expedienteId: "00000000-0000-0000-0000-000000000001",
    cut: "EXP-2026-000777",
    anioFiscal: 2026,
    fechaRadicacion: "2026-10-09T22:00:00.000Z",
    fechaEfectoLegal: "2026-10-12T13:00:00.000Z",
    diferidoPorCorte: true,
    mensajeLegal: "Documento recibido después de las 16:30 horas.",
    ticketImpresion: "TICKET",
    cargo: {
      cut: "EXP-2026-000777",
      remitente: "Constructora Ucayali S.A.C.",
      dni: "20393939391",
      numeroDocumento: "20393939391",
      asunto: "Propuesta",
      folios: 12,
      fechaRecepcion: "2026-10-09T22:00:00.000Z",
      fechaEfectoLegal: "2026-10-12T13:00:00.000Z",
      hashSha256: "a".repeat(64),
      qrSeguimientoUrl: "https://sigd.iestp-suiza.edu.pe/consulta/EXP-2026-000777",
      operador: { id: "op-1", nombre: "Rosa Quispe Ramos" },
      sede: "Sede Central - Jr. Tarapacá N° 645, Pucallpa",
    },
  },
};

function renderizar() {
  return render(
    <MemoryRouter>
      <VentanillaPresencialPage />
    </MemoryRouter>,
  );
}

async function llenarBase(user: ReturnType<typeof userEvent.setup>, documento: string, nombre = "Sergio Serruche") {
  await user.type(screen.getByLabelText(/Número de Documento \*/i), documento);
  await user.type(screen.getByLabelText(/Apellidos y Nombres \*|Razón Social \*/i), nombre);
  await user.type(screen.getByLabelText(/Correo Electrónico para Notificación \*/i), "contacto@correo.pe");
  await user.type(screen.getByLabelText(/Teléfono \/ Celular de Contacto \*/i), "961234567");
  await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), "01");
  await user.type(screen.getByLabelText(/Asunto \/ Petitorio Concreto \*/i), "Solicitud general de prueba");
}

async function marcarTodosLosRequisitos(user: ReturnType<typeof userEvent.setup>) {
  const lista = document.getElementById("detalle-tupa-heading")!.closest("section")!;
  for (const casilla of Array.from(lista.querySelectorAll<HTMLInputElement>("ul input[type=checkbox]"))) {
    await user.click(casilla);
  }
}

describe("Ventanilla Presencial — validaciones y envío", () => {
  beforeEach(() => {
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("no envía un DNI ficticio: con documento inválido muestra el error y no llama a la API", async () => {
    const post = vi.spyOn(apiClient, "post").mockResolvedValue(respuestaOk as never);
    const user = userEvent.setup();
    renderizar();

    await llenarBase(user, "1234");
    await marcarTodosLosRequisitos(user);
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    expect(await screen.findByText(/El DNI debe tener exactamente 8 dígitos/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Número de Documento \*/i)).toHaveAttribute("aria-invalid", "true");
    expect(post).not.toHaveBeenCalled();
  });

  it("solo admite dígitos en DNI y RUC", async () => {
    const user = userEvent.setup();
    renderizar();
    await user.type(screen.getByLabelText(/Número de Documento \*/i), "45a87-2315");
    expect(screen.getByLabelText(/Número de Documento \*/i)).toHaveValue("45872315");
  });

  it("persona jurídica envía RUC real, contacto y tipo de documento presentado", async () => {
    const post = vi.spyOn(apiClient, "post").mockResolvedValue(respuestaOk as never);
    const user = userEvent.setup();
    renderizar();

    await user.click(screen.getByLabelText(/Persona Jurídica/i));
    await llenarBase(user, "20393939391", "Constructora Ucayali S.A.C.");
    await user.selectOptions(screen.getByLabelText(/Tipo de Documento Presentado/i), "OFICIO");
    await marcarTodosLosRequisitos(user);
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const payload = post.mock.calls[0][1] as Record<string, unknown>;
    expect(payload).toMatchObject({
      tipoPersona: "JURIDICA",
      tipoDocumentoIdentidad: "RUC",
      numeroDocumento: "20393939391",
      datosRemitente: "Constructora Ucayali S.A.C.",
      correo: "contacto@correo.pe",
      telefono: "961234567",
      tipoDocumentoPresentado: "OFICIO",
      recibirConObservaciones: false,
    });
    expect(JSON.stringify(payload)).not.toContain("74561238");

    // El cargo usa el operador real y la fecha legal del servidor
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/Rosa Quispe Ramos/i)).toBeInTheDocument();
  });

  it("bloquea el envío con requisitos incompletos hasta confirmar la recepción con observaciones", async () => {
    const post = vi.spyOn(apiClient, "post").mockResolvedValue(respuestaOk as never);
    const user = userEvent.setup();
    renderizar();

    await llenarBase(user, "45872315");
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    expect(await screen.findByText(/confirme la recepción con observaciones/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();

    await user.click(screen.getByLabelText(/Recibir con observaciones/i));
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const payload = post.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.recibirConObservaciones).toBe(true);
    expect(payload.requisitosVerificados).toEqual([]);
    expect(payload.requisitosTotales).toBe(4);
    expect(payload.codigoTupa).toBe("01");
  });

  it("muestra el motivo del rechazo del servidor en pantalla, sin alert()", async () => {
    vi.spyOn(apiClient, "post").mockRejectedValue({
      response: { status: 403, data: { detail: "Permisos insuficientes." } },
    });
    const user = userEvent.setup();
    renderizar();

    await llenarBase(user, "45872315");
    await marcarTodosLosRequisitos(user);
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent(/no tiene permiso de Mesa de Partes/i);
    expect(window.alert).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("muestra los parámetros inválidos que devuelve el backend", async () => {
    vi.spyOn(apiClient, "post").mockRejectedValue({
      response: {
        status: 400,
        data: { invalidParams: [{ name: "numeroDocumento", reason: "RUC debe tener 11 dígitos" }] },
      },
    });
    const user = userEvent.setup();
    renderizar();

    await llenarBase(user, "45872315");
    await marcarTodosLosRequisitos(user);
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("RUC debe tener 11 dígitos");
  });

  it("evita el doble envío mientras se registra", async () => {
    let resolver: (valor: unknown) => void = () => {};
    const post = vi
      .spyOn(apiClient, "post")
      .mockImplementation(() => new Promise((r) => { resolver = r; }) as never);
    const user = userEvent.setup();
    renderizar();

    await llenarBase(user, "45872315");
    await marcarTodosLosRequisitos(user);
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    const boton = await screen.findByRole("button", { name: /Registrando/i });
    expect(boton).toBeDisabled();
    await user.click(boton);
    expect(post).toHaveBeenCalledTimes(1);

    resolver(respuestaOk);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});
