import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import FirmaDniePage from "./FirmaDniePage";

const mocks = vi.hoisted(() => ({
  verificarAgenteDnie: vi.fn(),
  listarCertificadosDnie: vi.fn(),
  firmarCmsConDnie: vi.fn(),
  prepararFirmaDnie: vi.fn(),
  completarFirmaDnie: vi.fn(),
  listarRegistrosCvd: vi.fn(),
}));

vi.mock("../../services/dnieAgentService", () => ({
  DNIE_AGENT_URL: "http://127.0.0.1:47890",
  verificarAgenteDnie: mocks.verificarAgenteDnie,
  listarCertificadosDnie: mocks.listarCertificadosDnie,
  firmarCmsConDnie: mocks.firmarCmsConDnie,
  prepararFirmaDnie: mocks.prepararFirmaDnie,
  completarFirmaDnie: mocks.completarFirmaDnie,
}));

vi.mock("../../services/cvdService", async () => {
  const real = await vi.importActual<typeof import("../../services/cvdService")>(
    "../../services/cvdService",
  );
  return {
    ...real,
    listarRegistrosCvd: mocks.listarRegistrosCvd,
  };
});

vi.mock("../../stores/authStore", () => ({
  useAuthStore: () => ({
    usuario: {
      id: "user-1",
      nombreCompleto: "Director General IESTP",
      rol: "DIRECTOR",
    },
  }),
}));

const certDnie = {
  thumbprint: "AABBCCDD11223344",
  subject: "CN=JUAN PEREZ QUISPE, SERIALNUMBER=DNI:74561238, C=PE",
  commonName: "JUAN PEREZ QUISPE",
  dni: "74561238",
  issuer: "CN=ECEREP RENIEC, O=RENIEC, C=PE",
  issuerCn: "ECEREP RENIEC",
  notBeforeIso: "2026-01-01T00:00:00.000Z",
  notAfterIso: "2028-01-01T00:00:00.000Z",
  isExpired: false,
  keyAlgorithm: "RSA",
  providerName: "Microsoft Base Smart Card Crypto Provider",
  isSmartCard: true,
  isReniecDnie: true,
  certificatePem: "-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----",
};

describe("FirmaDniePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listarRegistrosCvd.mockResolvedValue({ total: 0, pagina: 1, porPagina: 15, registros: [] });
  });

  it("muestra instrucciones de inicio cuando el agente local DNIe está desconectado", async () => {
    mocks.verificarAgenteDnie.mockRejectedValue(new Error("ECONNREFUSED"));
    mocks.listarCertificadosDnie.mockRejectedValue(new Error("ECONNREFUSED"));

    render(
      <MemoryRouter>
        <FirmaDniePage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/no se detectó el agente local dnie ejecutándose/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/iniciar-agente-dnie\.bat/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /firmar digitalmente con dnie/i }),
    ).toBeDisabled();
  });

  it("detecta el lector USB y ejecuta el flujo completo preparar -> firmar CMS -> completar", async () => {
    mocks.verificarAgenteDnie.mockResolvedValue({
      agent: "SIGD-DNIe-Agent",
      version: "1.0.0",
      platform: "win32",
      smartCardServiceActive: true,
      serviceMessage: "Se detectaron 1 lector(es) USB.",
      readers: [
        {
          name: "ACS ACR38U Smart Card Reader 0",
          cardPresent: true,
          atrHex: "3B9F",
          stateLabel: "Tarjeta insertada (DNIe listo)",
        },
      ],
      certificatesCount: 1,
      dnieDetected: true,
      timestampIso: "2026-11-29T20:00:00.000Z",
    });
    mocks.listarCertificadosDnie.mockResolvedValue([certDnie]);
    mocks.prepararFirmaDnie.mockResolvedValue({
      sessionId: "11111111-1111-4111-8111-111111111111",
      cvd: "CVD-2026-RD-000012-AB12",
      bytesToSignBase64: "AAAA",
      sha256ByteRange: "a".repeat(64),
      expiraEnSegundos: 300,
    });
    mocks.firmarCmsConDnie.mockResolvedValue({
      signatureHex: "ab".repeat(128),
      signatureBase64: "qw==",
      certificatePem: certDnie.certificatePem,
      signerCommonName: certDnie.commonName,
      signerDni: "74561238",
      issuer: certDnie.issuer,
      thumbprint: certDnie.thumbprint,
      signedAtIso: "2026-11-29T20:01:00.000Z",
    });
    mocks.completarFirmaDnie.mockResolvedValue({
      registro: {
        cvdId: "cvd-1",
        cvd: "CVD-2026-RD-000012-AB12",
        numeroDocumento: "RD N° 018-2026-DG",
        tipoDocumento: "RD",
        asunto: "Resolución firmada con DNIe físico",
        codigoExpediente: "EXP-2026-000007",
        firmanteNombre: "JUAN PEREZ QUISPE",
        firmanteCargo: "Director General",
        entidadCertificadora: "DNIe / ECEREP RENIEC",
        sha256Documento: "b".repeat(64),
        nombreArchivo: "CVD-2026-RD-000012-AB12-firmado-dnie.pdf",
        tamanoBytes: 12000,
        fechaEmision: "2026-11-29T20:01:00.000Z",
        fechaSelloTsa: "2026-11-29T20:01:00.000Z",
        estado: "VIGENTE",
        motivoEstado: null,
        tienePdf: true,
        urlVerificacion: "/validador-cvd?cvd=CVD-2026-RD-000012-AB12",
        urlDescargaPdf: "http://localhost:3000/api/v1/validador/cvd/CVD-2026-RD-000012-AB12/pdf",
        creadoEn: "2026-11-29T20:01:00.000Z",
      },
      firmaDnie: {
        formato: "PAdES-BES (adbe.pkcs7.detached)",
        certificadoCommonName: "JUAN PEREZ QUISPE",
        certificadoEmisor: "ECEREP RENIEC",
        dniCertificado: "74561238",
        numeroSerie: "1234",
        huellaCertificadoSha256: "AA:BB",
        thumbprint: certDnie.thumbprint,
        vigenteHasta: "2028-01-01T00:00:00.000Z",
      },
      urlVerificacion: "/validador-cvd?cvd=CVD-2026-RD-000012-AB12",
      urlDescargaPdf: "http://localhost:3000/api/v1/validador/cvd/CVD-2026-RD-000012-AB12/pdf",
    });

    render(
      <MemoryRouter>
        <FirmaDniePage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/ACS ACR38U Smart Card Reader 0/i)).toBeInTheDocument();
    expect(screen.getByText(/Hardware Smart Card/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/número de documento/i), "RD N° 018-2026-DG");
    await userEvent.type(screen.getByLabelText(/código de expediente/i), "EXP-2026-000007");
    await userEvent.type(screen.getByLabelText(/asunto/i), "Resolución firmada con DNIe físico");
    await userEvent.click(screen.getByRole("button", { name: /firmar digitalmente con dnie/i }));

    await waitFor(() => expect(mocks.prepararFirmaDnie).toHaveBeenCalledOnce());
    expect(mocks.firmarCmsConDnie).toHaveBeenCalledWith(certDnie.thumbprint, "AAAA");
    expect(mocks.completarFirmaDnie).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "11111111-1111-4111-8111-111111111111",
        signerDni: "74561238",
      }),
    );

    expect(
      await screen.findByText(/documento firmado digitalmente pades-bes y registrado con éxito/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /descargar pdf firmado/i })).toBeInTheDocument();
  });
});
