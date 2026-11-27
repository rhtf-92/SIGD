import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";

import VentanillaPresencialPage from "../../../src/pages/tramite/VentanillaPresencialPage";
import CargoDigitalModal from "../../../src/components/tramite/CargoDigitalModal";
import type { CargoOficialTramite } from "../../../src/types/cargoOficial";
import { apiClient } from "@/api/client";

const TUPA_ID = "00000000-0000-0000-0000-000000000001";
const catalogoTupa = [{
  id: TUPA_ID,
  codigo: "TUPA-01",
  denominacion: "Emisión de Certificado de Estudios Oficial",
  unidad_organica: "Secretaría Académica",
  plazo_dias: 7,
  base_legal: "RVM N° 277-2019-MINEDU",
}];

const mockRespuestaVentanilla = {
  data: {
    expedienteId: "00000000-0000-0000-0000-000000000001",
    cut: "EXP-2026-000155",
    anioFiscal: 2026,
    fechaRadicacion: "2026-09-23T10:30:00.000Z",
    fechaRadicacionLegal: "2026-09-23T10:30:00.000Z",
    fueraDeHorario: false,
    ticketImpresion: "TICKET",
    cargo: {
      cut: "EXP-2026-000155",
      remitente: "Sergio Serruche",
      operadorNombre: "Operador de prueba autenticado",
      dni: "74561238",
      asunto: "Solicitud de convalidación académica",
      folios: 1,
      fechaRecepcion: "2026-09-23T10:30:00.000Z",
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

describe("Suite de Pruebas de Ventanilla Presencial y Ticket Cargo CUT (ENT-M02-05)", () => {
  beforeEach(() => {
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: catalogoTupa } as never);
    vi.spyOn(apiClient, "post").mockResolvedValue(mockRespuestaVentanilla as any);
  });

  it("renderiza el formulario con el TUPA vigente del backend y sin opción NO_TUPA", async () => {
    render(
      <MemoryRouter>
        <VentanillaPresencialPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: /Ventanilla Presencial de Atención al Ciudadano/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Persona Natural/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Persona Jurídica/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Número de Documento \*/i)).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /TUPA-01 - Emisión de Certificado/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Trámite no TUPA/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /BIE-18/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Cantidad de Folios Físicos \*/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /✓ Registrar y Emitir Cargo CUT/i })).toBeInTheDocument();
  });

  it("muestra los datos del procedimiento publicado por el backend", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <VentanillaPresencialPage />
      </MemoryRouter>,
    );

    await screen.findByRole("option", { name: /TUPA-01 - Emisión de Certificado/i });
    await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), TUPA_ID);

    expect(screen.getByText(/TUPA-01: Emisión de Certificado de Estudios Oficial/i)).toBeInTheDocument();
    expect(screen.getByText(/Fuente: catálogo TUPA vigente del SIGD/i)).toBeInTheDocument();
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
    expect(screen.getByText("EXP-2026-000155")).toBeInTheDocument();
    expect(screen.getByText(/Carlos Mendoza Ríos/i)).toBeInTheDocument();
    expect(screen.getByText(/3 foja\(s\)/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /QR para seguimiento del trámite/i })).toBeInTheDocument();
    expect(screen.getByText(/🖨️ Imprimir Ticket Térmico/i)).toBeInTheDocument();
  });

  it("completa el flujo de registro en ventanilla y despliega el modal de cargo con CUT generado", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <VentanillaPresencialPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/Número de Documento \*/i), "74561238");
    await user.type(screen.getByLabelText(/Apellidos y Nombres \*/i), "Sergio Serruche");
    await user.type(screen.getByLabelText(/Correo Electrónico para Notificación \*/i), "sergio@correo.pe");
    await user.type(screen.getByLabelText(/Teléfono \/ Celular de Contacto \*/i), "961234567");
    await screen.findByRole("option", { name: /TUPA-01 - Emisión de Certificado/i });
    await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), TUPA_ID);
    await user.type(screen.getByLabelText(/Asunto \/ Petitorio Concreto \*/i), "Solicitud de convalidación académica");

    const botonRegistrar = screen.getByRole("button", { name: /✓ Registrar y Emitir Cargo CUT/i });
    await user.click(botonRegistrar);

    // Debe abrir el modal de cargo con el CUT generado
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(/Sergio Serruche/i)).toBeInTheDocument();
    expect(screen.getByText(/EXP-2026-/i)).toBeInTheDocument();
    expect(apiClient.post).toHaveBeenCalledWith(
      "/api/v1/tramites/ventanilla-presencial",
      expect.objectContaining({
        dniSolicitante: "74561238",
        datosRemitente: "Sergio Serruche",
        correo: "sergio@correo.pe",
        idTipoTramiteTupa: TUPA_ID,
        foliosTotales: 1,
        asunto: "TUPA-01: Emisión de Certificado de Estudios Oficial - Solicitud de convalidación académica",
      }),
    );
  });

  it("rechaza un DNI inválido sin sustituirlo ni llamar al backend", async () => {
    const user = userEvent.setup();
    const alerta = vi.spyOn(window, "alert").mockImplementation(() => {});
    render(<MemoryRouter><VentanillaPresencialPage /></MemoryRouter>);

    await screen.findByRole("option", { name: /TUPA-01 - Emisión de Certificado/i });
    await user.type(screen.getByLabelText(/Número de Documento \*/i), "123");
    await user.type(screen.getByLabelText(/Apellidos y Nombres \*/i), "Sergio Serruche");
    await user.type(screen.getByLabelText(/Correo Electrónico para Notificación \*/i), "sergio@correo.pe");
    await user.type(screen.getByLabelText(/Teléfono \/ Celular de Contacto \*/i), "961234567");
    await user.selectOptions(screen.getByLabelText(/Procedimiento TUPA 2026/i), TUPA_ID);
    await user.type(screen.getByLabelText(/Asunto \/ Petitorio Concreto \*/i), "Solicitud de certificado");
    await user.click(screen.getByRole("button", { name: /Registrar y Emitir Cargo CUT/i }));

    expect(alerta).toHaveBeenCalledWith(expect.stringContaining("8 dígitos"));
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("no presenta códigos locales como radicables si falla el catálogo oficial", async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error("Catálogo no disponible"));
    render(<MemoryRouter><VentanillaPresencialPage /></MemoryRouter>);

    expect(await screen.findByRole("alert")).toHaveTextContent("Error al cargar el catálogo TUPA");
    expect(screen.queryByRole("option", { name: /ACA-|BIE-/ })).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
