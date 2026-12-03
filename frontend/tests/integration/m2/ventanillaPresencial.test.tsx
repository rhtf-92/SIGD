import "@testing-library/jest-dom/vitest";
import type { ReactElement } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { AxiosHeaders, type AxiosResponse } from "axios";

import VentanillaPresencialPage from "../../../src/pages/tramite/VentanillaPresencialPage";
import CargoDigitalModal from "../../../src/components/tramite/CargoDigitalModal";
import type { CargoOficialTramite } from "../../../src/types/cargoOficial";
import { apiClient } from "@/api/client";

const mockRespuestaVentanilla = {
  data: {
    expedienteId: "00000000-0000-0000-0000-000000000001",
    cut: "EXP-2026-000155",
    anioFiscal: 2026,
    fechaRadicacion: "2026-09-23T10:30:00.000Z",
    ticketImpresion: "TICKET",
    tipoTramite: null,
    cargo: {
      codigo: "CARGO-2026-TEST01",
      cut: "EXP-2026-000155",
      remitente: "Sergio Serruche",
      dni: "74561238",
      asunto: "Solicitud de convalidación académica",
      folios: 1,
      fechaRecepcion: "2026-09-23T10:30:00.000Z",
      fechaLimite: "2026-10-01T10:30:00.000Z",
      hashSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      qrSeguimientoUrl: "https://sigd.iestpsuiza.edu.pe/tramite?cut=EXP-2026-000155",
    },
  },
};

const cargoMuestra: CargoOficialTramite = {
  codigoExpediente: "EXP-2026-000155",
  fechaRecepcionIso: "2026-09-23T10:30:00.000Z",
  fechaIngresoFormalIso: "2026-09-23T10:30:00.000Z",
  horaRecepcion: "10:30:00",
  operadorVentanillaNombre: "Operador de Mesa de Partes (Ventanilla 1)",
  sedeInstitucional: "Sede Central - Jr. Tarapacá N° 645, Pucallpa",
  solicitante: {
    tipoPersona: "NATURAL",
    tipoDocumento: "DNI",
    numeroDocumento: "74561238",
    nombreOrazonSocial: "Carlos Mendoza Ríos",
    correoElectronico: "carlos@gmail.com",
    telefono: "961234567",
  },
  asunto: "Solicitud de Certificado de Estudios",
  documentoPrincipalTipo: "SOLICITUD",
  cantidadFolios: 3,
  hashSha256Recepcion: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  horaCorteAplicada: "16:30",
  radicadoDiaSiguiente: false,
  urlSeguimiento: "https://sigd.iestpsuiza.edu.pe/tramite?cut=EXP-2026-000155",
};

function renderConProveedor(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Suite de Pruebas de Ventanilla Presencial y Ticket Cargo CUT (ENT-M02-05)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const response: AxiosResponse = {
      data: mockRespuestaVentanilla.data,
      status: 201,
      statusText: "Created",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    };
    vi.spyOn(apiClient, "post").mockResolvedValue(response);
  });

  it("renderiza el formulario de ventanilla presencial con campos obligatorios y conmutador de persona", () => {
    renderConProveedor(<VentanillaPresencialPage />);

    expect(
      screen.getByRole("heading", { name: /Ventanilla Presencial de Atención al Ciudadano/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Persona Natural/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Persona Jurídica/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Número de Documento \*/i)).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Trámite no TUPA \/ documentación general/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /48 - Otros servicios y alquileres/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Cantidad de Folios Físicos \*/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /✓ Registrar y Emitir Cargo CUT/i })).toBeInTheDocument();
  });

  it("muestra requisitos, tarifas y datos del procedimiento TUPA seleccionado", async () => {
    const user = userEvent.setup();

    renderConProveedor(<VentanillaPresencialPage />);

    await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), "01");

    expect(screen.getByText("Constancia de No Adeudar", { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/S\/. 11\.00 por semestre/i)).toBeInTheDocument();
    expect(screen.getByText(/05 días hábiles/i)).toBeInTheDocument();
  });

  it("muestra una alerta roja clara si faltan campos requeridos", async () => {
    const user = userEvent.setup();
    renderConProveedor(<VentanillaPresencialPage />);

    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ingrese el número de documento del administrado.",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("muestra una alerta roja con el motivo si falla el backend", async () => {
    const user = userEvent.setup();
    renderConProveedor(<VentanillaPresencialPage />);

    await user.type(screen.getByLabelText(/Número de Documento \*/i), "74561238");
    await user.type(screen.getByLabelText(/Apellidos y Nombres \*/i), "Sergio Serruche");
    await user.type(screen.getByLabelText(/Correo Electrónico para Notificación \*/i), "sergio@correo.pe");
    await user.type(screen.getByLabelText(/Teléfono \/ Celular de Contacto \*/i), "961234567");
    await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), "01");
    await user.type(screen.getByLabelText(/Asunto \/ Petitorio Concreto \*/i), "Solicitud de convalidación académica");
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error("Servidor SIGD no disponible."));

    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "¿Estás seguro de que quieres registrar este trámite?",
    );
    await user.click(screen.getByRole("button", { name: "Aceptar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Servidor SIGD no disponible.",
    );
  });

  it("CargoDigitalModal: renderiza el ticket térmico con CUT, QR y datos del solicitante", () => {
    render(
      <CargoDigitalModal
        isOpen={true}
        onClose={() => {}}
        cargo={cargoMuestra}
      />,
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getAllByText("EXP-2026-000155").length).toBeGreaterThan(0);
    expect(screen.getByText(/Carlos Mendoza Ríos/i)).toBeInTheDocument();
    expect(screen.getByText(/3 foja\(s\)/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /QR para seguimiento del trámite/i })).toBeInTheDocument();
    expect(screen.getByText(/🖨️ Imprimir Ticket Térmico/i)).toBeInTheDocument();
  });

  it("completa el flujo de registro en ventanilla y despliega el modal de cargo con CUT generado", async () => {
    const user = userEvent.setup();

    renderConProveedor(<VentanillaPresencialPage />);

    await user.type(screen.getByLabelText(/Número de Documento \*/i), "74561238");
    await user.type(screen.getByLabelText(/Apellidos y Nombres \*/i), "Sergio Serruche");
    await user.type(screen.getByLabelText(/Correo Electrónico para Notificación \*/i), "sergio@correo.pe");
    await user.type(screen.getByLabelText(/Teléfono \/ Celular de Contacto \*/i), "961234567");
    await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), "01");
    await user.type(screen.getByLabelText(/Asunto \/ Petitorio Concreto \*/i), "Solicitud de convalidación académica");

    const botonRegistrar = screen.getByRole("button", { name: /✓ Registrar y Emitir Cargo CUT/i });
    await user.click(botonRegistrar);
    const confirmacion = await screen.findByRole("dialog");
    expect(confirmacion).toHaveTextContent(
      "¿Estás seguro de que quieres registrar este trámite?",
    );
    expect(confirmacion).toHaveClass("fixed", "bottom-6", "left-1/2", "-translate-x-1/2");
    expect(confirmacion).toHaveTextContent("Sergio Serruche");
    expect(confirmacion).toHaveTextContent("Solicitud de convalidación académica");
    expect(apiClient.post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Número de Documento \*/i)).toHaveValue("74561238");

    await user.click(botonRegistrar);
    await user.click(screen.getByRole("button", { name: "Aceptar" }));

    // Debe abrir el modal de cargo con el CUT generado
    const dialogo = await screen.findByRole("dialog");
    expect(dialogo).toBeInTheDocument();
    expect(within(dialogo).getByText(/Sergio Serruche/i)).toBeInTheDocument();
    expect(within(dialogo).getAllByText(/EXP-2026-/i).length).toBeGreaterThan(0);
    expect(within(dialogo).getByRole("status")).toHaveTextContent(
      "Trámite registrado correctamente",
    );
    expect(within(dialogo).getByRole("link", { name: "Consultar CUT" })).toHaveAttribute(
      "href",
      "/consulta/EXP-2026-000155",
    );
  });
});
