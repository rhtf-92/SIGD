/**
 * Pruebas del Widget del Asistente Virtual Institucional (AsistenteCore)
 * Cubre: renderizado del botón, apertura del panel, bienvenida, envío de una
 * consulta, recepción de la respuesta y manejo de errores.
 */

import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AsistenteVirtualWidget, {
  obtenerPosicionRedimensionada,
  obtenerTamanoBoton,
} from "./AsistenteVirtualWidget";
import { apiClient } from "../../api/client";

class MockWidgetUtterance {
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  pitch = 1;
  volume = 1;
  onstart: ((event: SpeechSynthesisEvent) => void) | null = null;
  onend: ((event: SpeechSynthesisEvent) => void) | null = null;
  onerror: ((event: SpeechSynthesisErrorEvent) => void) | null = null;

  constructor(readonly text: string) {}
}

describe("AsistenteCore - Widget del Asistente Virtual", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("elige el tamaño del avatar según el ancho del dispositivo", () => {
    expect(obtenerTamanoBoton(1280)).toBe(120);
    expect(obtenerTamanoBoton(800)).toBe(105);
    expect(obtenerTamanoBoton(390)).toBe(85);
  });

  it("mantiene el avatar abajo a la derecha al volver de móvil a escritorio", () => {
    expect(
      obtenerPosicionRedimensionada({ x: 293, y: 747 }, 1280, 720, 120, false),
    ).toEqual({ x: 1148, y: 588 });
    expect(
      obtenerPosicionRedimensionada({ x: 293, y: 747 }, 1280, 720, 120, true),
    ).toEqual({ x: 293, y: 588 });
  });

  it("renderiza el botón flotante y abre el panel con la bienvenida", async () => {
    const user = userEvent.setup();
    render(<AsistenteVirtualWidget />);

    const boton = screen.getByRole("button", { name: "Abrir asistente virtual" });
    expect(boton).toBeInTheDocument();
    expect(boton).toHaveClass("sigd-asistente-boton--idle");
    expect(boton.querySelector("img")).toHaveAttribute(
      "src",
      "/assets/sigd-chatbot-holografico.png",
    );

    await user.click(boton);

    expect(
      screen.getByRole("button", { name: "Cerrar asistente virtual" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Soy el asistente virtual del SIGD/i)).toBeInTheDocument();
    await waitFor(() => expect(boton).toHaveClass("sigd-asistente-boton--listening"));

    await user.click(screen.getByRole("button", { name: "Cerrar asistente" }));
    await waitFor(() => expect(boton).toHaveClass("sigd-asistente-boton--idle"));
  });

  it("anima el estado talking solo durante la locución de bienvenida", () => {
    vi.useFakeTimers();
    const spoken: SpeechSynthesisUtterance[] = [];
    const synthesis = {
      getVoices: () => [],
      speak: (utterance: SpeechSynthesisUtterance) => spoken.push(utterance),
      cancel: vi.fn(),
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null,
      pause: vi.fn(),
      resume: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as SpeechSynthesis;

    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      value: MockWidgetUtterance as unknown as typeof SpeechSynthesisUtterance,
    });

    render(<AsistenteVirtualWidget />);
    const boton = screen.getByRole("button", { name: "Abrir asistente virtual" });
    expect(boton).toHaveClass("sigd-asistente-boton--idle");

    act(() => vi.advanceTimersByTime(2_000));
    expect(spoken).toHaveLength(1);
    const utterance = spoken[0] as unknown as MockWidgetUtterance;

    act(() => utterance.onstart?.(new Event("start") as SpeechSynthesisEvent));
    expect(boton).toHaveClass("sigd-asistente-boton--talking");

    act(() => utterance.onend?.(new Event("end") as SpeechSynthesisEvent));
    expect(boton).toHaveClass("sigd-asistente-boton--idle");
  });

  it("envía una consulta y muestra la respuesta del servidor", async () => {
    vi.spyOn(apiClient, "post").mockResolvedValue({
      data: {
        respuesta: "El plazo máximo es de 30 días hábiles.",
        intencion: "plazo_sla",
        confianza: 0.9,
        fuentes: ["TUO de la Ley N° 27444 (LPAG)"],
        sugerencias: ["¿Cómo radico un trámite?"],
        enlaces: [
          { etiqueta: "Radicar en Mesa de Partes Virtual", ruta: "/tramite" },
        ],
        motor: "faq",
        correlationId: "corr-1",
      },
    } as never);

    const user = userEvent.setup();
    render(<AsistenteVirtualWidget />);
    await user.click(screen.getByRole("button", { name: "Abrir asistente virtual" }));

    const input = screen.getByLabelText("Escribe tu consulta al asistente");
    await user.type(input, "¿Cuánto tarda mi trámite?");
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));

    expect(apiClient.post).toHaveBeenCalledWith(
      "/api/v1/asistente/consulta",
      expect.objectContaining({
        contexto: expect.objectContaining({ ruta: expect.any(String) }),
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("El plazo máximo es de 30 días hábiles.")).toBeInTheDocument();
    });
    expect(screen.getByText("¿Cuánto tarda mi trámite?")).toBeInTheDocument();
    expect(screen.queryByText(/Fuente:/i)).not.toBeInTheDocument();
    const enlace = screen.getByRole("link", {
      name: /Radicar en Mesa de Partes Virtual/i,
    });
    expect(enlace).toHaveAttribute("href", "/tramite");
  });

  it("muestra un mensaje de error cuando el servicio no responde", async () => {
    vi.spyOn(apiClient, "post").mockRejectedValue(new Error("red no disponible"));

    const user = userEvent.setup();
    render(<AsistenteVirtualWidget />);
    await user.click(screen.getByRole("button", { name: "Abrir asistente virtual" }));

    const input = screen.getByLabelText("Escribe tu consulta al asistente");
    await user.type(input, "consulta de prueba");
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/No pude conectarme/i);
    });
  });

  it("muestra como máximo dos sugerencias", async () => {
    vi.spyOn(apiClient, "post").mockResolvedValue({
      data: {
        respuesta: "Respuesta con opciones",
        intencion: "ayuda_general",
        confianza: 0.9,
        fuentes: [],
        sugerencias: ["Opción uno", "Opción dos", "Opción tres"],
        enlaces: [],
        motor: "faq",
        correlationId: "corr-3",
      },
    } as never);

    const user = userEvent.setup();
    const { container } = render(<AsistenteVirtualWidget />);
    await user.click(screen.getByRole("button", { name: "Abrir asistente virtual" }));

    const input = screen.getByLabelText("Escribe tu consulta al asistente");
    await user.type(input, "hola");
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));

    await waitFor(() => {
      expect(screen.getByText("Respuesta con opciones")).toBeInTheDocument();
    });
    expect(
      container.querySelectorAll(".sigd-asistente-sugerencia"),
    ).toHaveLength(2);
  });

  it("muestra la nube 'Tienes alguna duda' y abre el chat al pulsarla", async () => {
    const user = userEvent.setup();
    render(<AsistenteVirtualWidget />);

    const globo = screen.getByRole("button", { name: "Tienes alguna duda" });
    expect(globo).toBeInTheDocument();

    await user.click(globo);

    expect(
      screen.queryByRole("button", { name: "Tienes alguna duda" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cerrar asistente virtual" }),
    ).toBeInTheDocument();
  });

  it("permite reiniciar la conversación", async () => {
    vi.spyOn(apiClient, "post").mockResolvedValue({
      data: {
        respuesta: "Respuesta de prueba",
        intencion: "saludo",
        confianza: 1,
        fuentes: [],
        sugerencias: [],
        motor: "faq",
        correlationId: "corr-2",
      },
    } as never);

    const user = userEvent.setup();
    render(<AsistenteVirtualWidget />);
    await user.click(screen.getByRole("button", { name: "Abrir asistente virtual" }));

    const input = screen.getByLabelText("Escribe tu consulta al asistente");
    await user.type(input, "hola");
    await user.click(screen.getByRole("button", { name: "Enviar consulta" }));
    await waitFor(() => {
      expect(screen.getByText("Respuesta de prueba")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Reiniciar conversación" }));
    expect(screen.getByText(/Soy el asistente virtual del SIGD/i)).toBeInTheDocument();
    expect(screen.queryByText("Respuesta de prueba")).not.toBeInTheDocument();
  });
});
