import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatbotGreeting from "./ChatbotGreeting";

class MockUtterance {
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

describe("ChatbotGreeting", () => {
  let spoken: SpeechSynthesisUtterance[];
  let synthesis: SpeechSynthesis;

  beforeEach(() => {
    window.sessionStorage.clear();
    spoken = [];
    synthesis = {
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
      value: MockUtterance as unknown as typeof SpeechSynthesisUtterance,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("muestra la burbuja y pronuncia el saludo una vez por sesión", async () => {
    vi.useFakeTimers();
    const onSpeakingChange = vi.fn();
    const { unmount } = render(
      <StrictMode>
        <ChatbotGreeting
          visible
          alinearDerecha={false}
          debajo={false}
          anchoMaximo={320}
          onSpeakingChange={onSpeakingChange}
        />
      </StrictMode>,
    );

    expect(screen.getByText("¡Bienvenido al sistema SIGD! Si tiene alguna duda, puedo ayudarle a resolver cualquier consulta o duda documental que tenga.")).toBeInTheDocument();
    expect(spoken).toHaveLength(0);
    act(() => vi.advanceTimersByTime(1_999));
    expect(spoken).toHaveLength(0);
    act(() => vi.advanceTimersByTime(1));
    expect(spoken).toHaveLength(1);
    const utterance = spoken[0] as unknown as MockUtterance;
    expect(utterance.lang).toMatch(/^es-/i);
    expect(utterance.volume).toBe(1);

    act(() => utterance.onstart?.(new Event("start") as SpeechSynthesisEvent));
    expect(onSpeakingChange).toHaveBeenLastCalledWith(true);
    act(() => utterance.onend?.(new Event("end") as SpeechSynthesisEvent));
    expect(onSpeakingChange).toHaveBeenLastCalledWith(false);
    expect(window.sessionStorage.getItem("sigd.chatbot.welcome.v1")).toBe("reproducida");
    unmount();

    render(<ChatbotGreeting visible alinearDerecha={false} debajo={false} anchoMaximo={320} />);
    expect(screen.queryByRole("status", { name: "Bienvenida del asistente SIGD" })).not.toBeInTheDocument();
    expect(spoken).toHaveLength(1);
  });

  it("reintenta la voz durante la primera interacción cuando el navegador bloquea autoplay", async () => {
    render(<ChatbotGreeting visible alinearDerecha={false} debajo={false} anchoMaximo={320} />);
    await waitFor(() => expect(spoken).toHaveLength(1), { timeout: 3_000 });
    expect(spoken).toHaveLength(1);
    const primerIntento = spoken[0] as unknown as MockUtterance;
    act(() => primerIntento.onerror?.(new Event("error") as SpeechSynthesisErrorEvent));

    await userEvent.click(document.body);
    expect(spoken).toHaveLength(2);
    expect(screen.getByRole("status", { name: "Bienvenida del asistente SIGD" })).toBeInTheDocument();
  });

  it("permite silenciar la voz y conserva la bienvenida visible", async () => {
    render(<ChatbotGreeting visible alinearDerecha={false} debajo={false} anchoMaximo={320} />);
    await waitFor(() => expect(spoken).toHaveLength(1), { timeout: 3_000 });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Silenciar bienvenida hablada" }));

    expect(synthesis.cancel).toHaveBeenCalledOnce();
    expect(window.sessionStorage.getItem("sigd.chatbot.welcome.v1")).toBe("silenciada");
    expect(screen.getByText(/¡Bienvenido al sistema SIGD!/)).toBeInTheDocument();
  });
});
