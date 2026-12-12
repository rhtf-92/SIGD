import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import NotificacionDetailModal from "./NotificacionDetailModal";
import { VisorPdfExpediente } from "../../pages/expedientes/ExpedienteDetallePage";
import { casillaService } from "../../services/casillaService";
import { apiClient } from "../../api/client";
import { ApiHttpError } from "../../types/api";
import type { Notificacion } from "../../types/casilla";

const mockNotificacion: Notificacion = {
  id: "11111111-1111-4111-8111-111111111111",
  numeroNotificacion: "NOT-2026-0001",
  numeroExpediente: "EXP-2026-000239",
  asunto: "Notificación de prueba",
  tipo: "RESOLUCION",
  estado: "LEIDO",
  prioridad: "NORMAL",
  unidadEmisora: "Dirección General",
  fechaDepositoIso: "2026-11-24T12:00:00Z",
  requiereAcuse: false,
  documentoUrl: "/api/v1/storage/download/sigd-expedientes/test.pdf",
  actoAdministrativo: {
    tipoActo: "Resolución Directoral",
    numeroDocumento: "RD-2026-0001",
    anio: 2026,
    asunto: "Acto administrativo de prueba",
    resumenLegal: null,
    nombreArchivoPdf: "RD-2026-0001.pdf",
    tamanoArchivo: "10 KB",
    hashIntegridadSha256: "a".repeat(64),
    cvd: "CVD-1234",
    firmantes: [],
  },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Bloque 5 · Diferenciación explícita entre indisponibilidad en MinIO y falta de permisos", () => {
  it("casillaService distingue 404 (objeto inexistente), 503 (storage caído) y 403 (enlace expirado/rechazado)", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({
      data: { downloadUrl: "http://localhost:9000/sigd-expedientes/doc.pdf" },
    } as never);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("NoSuchKey", { status: 404 })));
    await expect(casillaService.descargarDocumento(mockNotificacion)).rejects.toThrow(
      "El archivo digital del acto no se encuentra disponible en el almacenamiento institucional.",
    );

    vi.stubGlobal("fetch", vi.fn(async () => new Response("Unavailable", { status: 503 })));
    await expect(casillaService.descargarDocumento(mockNotificacion)).rejects.toThrow(
      "El servicio de almacenamiento institucional no se encuentra disponible temporalmente.",
    );

    vi.stubGlobal("fetch", vi.fn(async () => new Response("Expired", { status: 403 })));
    await expect(casillaService.descargarDocumento(mockNotificacion)).rejects.toThrow(
      "El enlace temporal de descarga ha expirado o fue rechazado por el almacenamiento. Reintente nuevamente.",
    );
  });

  it("NotificacionDetailModal muestra el mensaje de indisponibilidad de almacenamiento en 404 y el de autorización en ApiHttpError 403", async () => {
    vi.spyOn(casillaService, "descargarDocumento")
      .mockRejectedValueOnce(new Error("El archivo digital del acto no se encuentra disponible en el almacenamiento institucional."))
      .mockRejectedValueOnce(
        new ApiHttpError({
          type: "https://sigd.iestpsuiza.edu.pe/errors/security",
          title: "Forbidden",
          status: 403,
          detail: "No autorizado para acceder al acto.",
          instance: "/api/v1/casilla/notificaciones/1/documento",
          code: "FORBIDDEN",
          category: "Security",
          correlationId: "corr-1",
          retryable: false,
        }),
      );

    render(
      <NotificacionDetailModal
        isOpen={true}
        notificacion={mockNotificacion}
        isGenerandoAcuse={false}
        isLoadingDetail={false}
        detailError={false}
        acuseError={false}
        onClose={() => {}}
        onGenerarAcuse={() => {}}
        onRetryDetail={() => {}}
      />,
    );

    const boton = screen.getByRole("button", { name: /Descargar Acto Administrativo/i });

    fireEvent.click(boton);
    await waitFor(() => {
      const alerta = screen.getByRole("alert");
      expect(alerta.textContent).toContain("no se encuentra disponible en el almacenamiento institucional");
      expect(alerta.textContent).not.toContain("Comprueba tu acceso");
    });

    fireEvent.click(boton);
    await waitFor(() => {
      const alerta = screen.getByRole("alert");
      expect(alerta.textContent).toContain("No autorizado para acceder al acto.");
    });
  });

  it("VisorPdfExpediente muestra alerta explícita al descargar cuando MinIO devuelve 404 (no silencio ni error de autorización)", async () => {
    vi.spyOn(apiClient, "get").mockResolvedValue({
      data: { downloadUrl: "http://localhost:9000/sigd-expedientes/missing.pdf" },
    } as never);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("NoSuchKey", { status: 404 })));

    render(
      <VisorPdfExpediente
        documentos={[
          {
            idDocumento: "doc-1",
            nombre: "SOLICITUD.pdf",
            mimeType: "application/pdf",
            folioInicio: 1,
            folioFin: 2,
          },
        ]}
      />,
    );

    const linkDescarga = screen.getByRole("link", { name: /Descargar PDF/i });
    fireEvent.click(linkDescarga);

    await waitFor(() => {
      const alerta = screen.getByRole("alert");
      expect(alerta.textContent).toContain("El archivo digital no se encuentra disponible en el almacenamiento institucional.");
      expect(alerta.textContent).not.toContain("autorización");
    });
  });
});
