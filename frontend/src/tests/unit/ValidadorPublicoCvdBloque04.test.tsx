import { createHash } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ValidadorPublicoCvdPage from "../../pages/validador/ValidadorPublicoCvdPage";
import { apiClient } from "../../api/client";

vi.mock("../../api/client", () => ({
  apiClient: {
    get: vi.fn(),
  },
}));

function renderValidador(initialEntry = "/validador-cvd") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/validador-cvd" element={<ValidadorPublicoCvdPage />} />
          <Route path="/validador-cvd/:cvd" element={<ValidadorPublicoCvdPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("IMP-04 Cierre Académico — Validador público natural, cámara, detalles técnicos y comprobación PDF", () => {
  const originalBarcodeDetector = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector = originalBarcodeDetector;
  });

  it("no solicita permisos ni activa cámara en navegador sin BarcodeDetector QR y muestra alternativa clara", async () => {
    delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
    const getUserMediaMock = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    renderValidador();
    fireEvent.click(screen.getByRole("button", { name: /escanear qr/i }));

    await waitFor(() => {
      expect(screen.getByText(/cámara de su celular o ingresar manualmente/i)).toBeTruthy();
    });
    expect(getUserMediaMock).not.toHaveBeenCalled();
  });

  it("en navegador compatible con BarcodeDetector QR activa cámara y libera pistas al detener", async () => {
    const stopMock = vi.fn();
    const getUserMediaMock = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: stopMock }],
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    class FakeBarcodeDetector {
      static async getSupportedFormats() {
        return ["qr_code"];
      }
      async detect() {
        return [];
      }
    }
    (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector = FakeBarcodeDetector;

    renderValidador();
    fireEvent.click(screen.getByRole("button", { name: /escanear qr/i }));

    await waitFor(() => {
      expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /detener cámara/i }));
    expect(stopMock).toHaveBeenCalledTimes(1);
  });

  it("usa lenguaje natural sin jerga técnica visible, oculta Detalles técnicos por defecto y comprueba PDF original/alterado", async () => {
    const pdfOriginalBytes = new TextEncoder().encode("%PDF-1.7\nORIGINAL MEM-0005 CONTENIDO INTEGRO\n%%EOF\n");
    const pdfAlteradoBytes = new TextEncoder().encode("%PDF-1.7\nALTERADO MEM-0005 MODIFICADO\n%%EOF\n");
    const shaOriginal = createHash("sha256").update(pdfOriginalBytes).digest("hex");

    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        encontrado: true,
        origen: "DOCUCORE_INSTITUCIONAL",
        valido: true,
        esValido: true,
        cvd: "CVD-2099-5842BE2A884F6435",
        estado: "FIRMADO_TECNICAMENTE_DEMO",
        estadoDocumental: "FIRMADO_TECNICAMENTE_DEMO",
        etiquetaEstadoDocumental: "Firmado técnicamente (Demostración académica — sin emisión oficial)",
        estadoFirmaDigital: "Firma digital PAdES verificada por DNI — emisión oficial bloqueada",
        integridadCustodia: {
          estado: "VERIFICADA_EN_CUSTODIA",
          verificadaEnMinio: true,
          sha256Referencia: shaOriginal,
          detalle: "Archivo PDF custodiado en MinIO/S3 con coincidencia exacta SHA-256 frente al registro WORM.",
        },
        esDemostracionAcademica: true,
        emisionOficial: false,
        etiquetaCondicionAcademica: "DEMOSTRACIÓN ACADÉMICA — Sin emisión oficial.",
        selloTiempoTsa: null,
        mensajeSeguridad: "Registro verificado en demostración académica.",
        documento: {
          tipoDocumento: "Memorándum",
          tipo: "Memorándum",
          correlativo: "MEM-2099-COORD_DSI-0005",
          numeroDocumento: "MEM-2099-COORD_DSI-0005",
          fechaDocumento: "2026-11-29",
          fechaEmision: "2026-11-29T15:20:00.000Z",
          dependenciaEmisora: "Coordinación de Desarrollo de Sistemas de Información (COORD_DSI)",
          asunto: null,
          versionDocumental: 1,
          hashIntegridadSha256: shaOriginal,
          urlDescargaAutentica: "",
          firmantes: [
            {
              nombre: "GERIC ALDAIR SALAS ORMEÑO",
              titularCertificado: "GERIC ALDAIR SALAS ORMEÑO",
              cuentaInstitucional: "Aldair Quiste",
              cargo: "Coordinador Académico",
              fechaFirma: "2026-11-29T15:20:00.000Z",
              entidadCertificadora: "Certificado Digital DNIe (PKI)",
              discrepanciaIdentidad: true,
              detalleDiscrepancia: "Discrepancia entre cuenta y titular.",
            },
          ],
        },
      },
    });

    const { container } = renderValidador("/validador-cvd/CVD-2099-5842BE2A884F6435");

    await waitFor(() => {
      expect(screen.getByText("GERIC ALDAIR SALAS ORMEÑO")).toBeTruthy();
    });

    // Lenguaje natural en vista principal
    expect(screen.getByRole("heading", { name: /^Verificación de documentos$/i })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^Verificar documento$/i })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^Comprobar archivo PDF$/i })).toBeTruthy();
    expect(screen.getByText("Documento íntegro")).toBeTruthy();
    expect(screen.getByText(/Almacenamiento seguro/i)).toBeTruthy();
    expect(screen.getByText(/Información de la firma digital/i)).toBeTruthy();
    expect(screen.getByText(/Su archivo permanece en su dispositivo y no se envía al servidor/i)).toBeTruthy();
    expect(screen.getAllByText(/Documento de demostración académica\. Sin emisión oficial/i).length).toBeGreaterThan(0);

    // Detalles técnicos cerrado por defecto y términos técnicos ausentes fuera de <details>
    const detailsEl = container.querySelector("details") as HTMLDetailsElement;
    expect(detailsEl).toBeTruthy();
    expect(detailsEl.open).toBe(false);

    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("details").forEach((d) => d.remove());
    const visibleMainText = clone.textContent ?? "";
    for (const tecnico of ["SHA-256", "PAdES", "WORM", "PKI", "OCSP", "CRL", "TSA", "MinIO/S3"]) {
      expect(visibleMainText).not.toContain(tecnico);
    }

    // Comprobación local de PDF original -> coincidencia exacta con mensaje natural
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const archivoOk = new File([pdfOriginalBytes], "MEM-0005.pdf", { type: "application/pdf" });
    Object.defineProperty(archivoOk, "arrayBuffer", {
      value: async () =>
        pdfOriginalBytes.buffer.slice(pdfOriginalBytes.byteOffset, pdfOriginalBytes.byteOffset + pdfOriginalBytes.byteLength),
    });
    fireEvent.change(input, { target: { files: [archivoOk] } });

    await waitFor(() => {
      expect(screen.getByText(/El documento coincide con el original registrado en SIGD/i)).toBeTruthy();
    });

    // Comprobación local de PDF alterado -> rechazo con mensaje natural
    const archivoBad = new File([pdfAlteradoBytes], "MEM-0005-borrador.pdf", { type: "application/pdf" });
    Object.defineProperty(archivoBad, "arrayBuffer", {
      value: async () =>
        pdfAlteradoBytes.buffer.slice(pdfAlteradoBytes.byteOffset, pdfAlteradoBytes.byteOffset + pdfAlteradoBytes.byteLength),
    });
    fireEvent.change(input, { target: { files: [archivoBad] } });

    await waitFor(() => {
      expect(
        screen.getByText(/El documento no coincide con el original\. Puede corresponder a otra versión o haber sido modificado/i),
      ).toBeTruthy();
    });
  });

  it("verifica CVD de documento físico digitalizado (SUZ26-035) confirmando integridad en custodia sin afirmar firmas PAdES ni habilitar descarga", async () => {
    const shaCustodia = createHash("sha256").update("CERT-FISICO-ESCANEO-SUZ26-035").digest("hex");

    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        encontrado: true,
        origen: "FISICO_DIGITALIZADO",
        valido: true,
        esValido: true,
        cvd: "CVD-EST-FIS00012345",
        estado: "NOTIFICADO",
        estadoDocumental: "DOCUMENTO_FISICO_DIGITALIZADO",
        etiquetaEstadoDocumental: "Documento físico digitalizado en custodia (conforme en SEC — sin firma digital PAdES)",
        estadoFirmaDigital: "SIN_FIRMA_DIGITAL_PADES (FIRMA_MANUSCRITA_EN_ORIGINAL_FISICO)",
        tipoFirma: "SIN_FIRMA_DIGITAL_FISICO_DIGITALIZADO",
        validacionCriptografica: false,
        integridadBytesProtegidos: false,
        integridadCustodia: {
          estado: "VERIFICADA_EN_CUSTODIA",
          verificadaEnMinio: true,
          sha256Referencia: shaCustodia,
          detalle: "Archivo PDF digitalizado en custodia con SHA-256 intacto.",
        },
        esDemostracionAcademica: true,
        emisionOficial: false,
        etiquetaCondicionAcademica: "DEMOSTRACIÓN ACADÉMICA — Documento físico digitalizado bajo custodia SIGD.",
        selloTiempoTsa: null,
        mensajeSeguridad: "Documento físico digitalizado custodiado por SIGD con integridad verificada.",
        documento: {
          tipoDocumento: "Certificado de Estudios Superiores (Documento Físico Digitalizado)",
          tipo: "Certificado de Estudios Superiores (Documento Físico Digitalizado)",
          correlativo: "EST-2026-0099",
          numeroDocumento: "CERT-FIS-2026-0099",
          referenciaDocumentoFisico: "CERT-FIS-2026-0099",
          fechaDocumento: "2026-12-08",
          fechaEmision: "2026-12-08",
          dependenciaEmisora: "Secretaría Académica (SEC)",
          asunto: null,
          versionDocumental: 1,
          hashIntegridadSha256: shaCustodia,
          urlDescargaAutentica: "",
          firmantes: [],
        },
      },
    });

    const { container } = renderValidador("/validador-cvd/CVD-EST-FIS00012345");

    await waitFor(() => {
      expect(screen.getByText(/Documento físico digitalizado en custodia SIGD/i)).toBeTruthy();
    });

    expect(screen.getByText(/EST-2026-0099/i)).toBeTruthy();
    expect(screen.getByText(/CERT-FIS-2026-0099/i)).toBeTruthy();
    expect(screen.getAllByText(/sin firma digital electrónica/i).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Abrir copia certificada/i })).toBeNull();

    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("details").forEach((d) => d.remove());
    expect(clone.textContent ?? "").not.toContain("PAdES");
  });
});
