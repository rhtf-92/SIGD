import { useEffect, useRef, useState, type CSSProperties } from "react";
import { VolumeX, X } from "lucide-react";

const SESSION_KEY = "sigd.chatbot.welcome.v1";
const RETRASO_BIENVENIDA_MS = 2_000;
const MENSAJE_BIENVENIDA =
  "¡Bienvenido al sistema SIGD! Si tiene alguna duda, puedo ayudarle a resolver cualquier consulta o duda documental que tenga.";

type EstadoBienvenida = "pendiente" | "reproducida" | "silenciada" | "cerrada" | "sin-voz";
type EstadoGuardado = EstadoBienvenida | null;

interface ChatbotGreetingProps {
  visible: boolean;
  alinearDerecha: boolean;
  anchoMaximo: number;
  desplazamientoFlecha?: number;
  onSpeakingChange?: (speaking: boolean) => void;
}

function leerEstadoSesion(): EstadoGuardado {
  try {
    if (typeof window === "undefined") return null;
    const estado = window.sessionStorage.getItem(SESSION_KEY);
    return estado === "pendiente" || estado === "reproducida" || estado === "silenciada" || estado === "cerrada" || estado === "sin-voz"
      ? estado
      : null;
  } catch {
    return null;
  }
}

function guardarEstadoSesion(estado: EstadoBienvenida): void {
  try {
    window.sessionStorage.setItem(SESSION_KEY, estado);
  } catch {
    // La bienvenida sigue funcionando aunque el navegador restrinja sessionStorage.
  }
}

function crearEstadoInicial(): { estado: EstadoGuardado; mostrar: boolean } {
  const estadoGuardado = leerEstadoSesion();
  const vozDisponible = typeof window !== "undefined"
    && Boolean(window.speechSynthesis)
    && typeof window.SpeechSynthesisUtterance === "function";
  const estado = estadoGuardado ?? (vozDisponible ? null : "sin-voz");
  const saludoCompletado = estadoGuardado === "reproducida"
    || estadoGuardado === "silenciada"
    || estadoGuardado === "cerrada"
    || estadoGuardado === "sin-voz";
  return { estado, mostrar: !saludoCompletado };
}

function elegirIdioma(voices: SpeechSynthesisVoice[]): string {
  const vozPeruana = voices.find((voice) => voice.lang.toLowerCase() === "es-pe");
  const vozEspanola = voices.find((voice) => voice.lang.toLowerCase().startsWith("es-"));
  return vozPeruana?.lang ?? vozEspanola?.lang ?? "es-PE";
}

export default function ChatbotGreeting({
  visible,
  alinearDerecha,
  anchoMaximo,
  desplazamientoFlecha = 24,
  onSpeakingChange,
}: ChatbotGreetingProps) {
  const [inicial] = useState(crearEstadoInicial);
  const estadoInicial = inicial.estado;
  const estadoRef = useRef<EstadoGuardado>(estadoInicial);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const [mostrarBurbuja, setMostrarBurbuja] = useState(inicial.mostrar);
  const [estado, setEstado] = useState<EstadoGuardado>(estadoInicial);

  useEffect(() => {
    if (!mostrarBurbuja) return;

    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== "function") {
      estadoRef.current = "sin-voz";
      guardarEstadoSesion("sin-voz");
      return;
    }

    let desmontado = false;
    let intentoEnCurso = false;
    let iniciado = false;
    let autoplayTimer: number | null = null;

    const guardarEstado = (siguiente: EstadoBienvenida) => {
      estadoRef.current = siguiente;
      setEstado(siguiente);
      guardarEstadoSesion(siguiente);
    };

    const iniciarVoz = (desdeInteraccion = false) => {
      if (desmontado || estadoRef.current === "reproducida" || estadoRef.current === "silenciada" || estadoRef.current === "cerrada" || estadoRef.current === "sin-voz") return;

      if (desdeInteraccion && intentoEnCurso && !iniciado) {
        synth.cancel();
        intentoEnCurso = false;
        utteranceRef.current = null;
      }
      if (intentoEnCurso || iniciado) return;

      let utterance: SpeechSynthesisUtterance;
      try {
        utterance = new window.SpeechSynthesisUtterance(MENSAJE_BIENVENIDA);
      } catch {
        guardarEstado("pendiente");
        return;
      }
      let voices: SpeechSynthesisVoice[] = [];
      try {
        voices = synth.getVoices();
      } catch {
        // El idioma configurado en la utterance seguirá usando el español por defecto.
      }
      const vozEspanol = voices.find((voice) => voice.lang.toLowerCase() === "es-pe")
        ?? voices.find((voice) => voice.lang.toLowerCase().startsWith("es-"));
      utterance.lang = elegirIdioma(voices);
      if (vozEspanol) utterance.voice = vozEspanol;
      utterance.rate = 0.96;
      utterance.pitch = 1;
      utterance.volume = 1;
      utteranceRef.current = utterance;
      intentoEnCurso = true;
      guardarEstado("pendiente");

      utterance.onerror = () => {
        if (utteranceRef.current !== utterance) return;
        intentoEnCurso = false;
        utteranceRef.current = null;
        onSpeakingChange?.(false);
        if (!desmontado && !iniciado && estadoRef.current !== "silenciada" && estadoRef.current !== "cerrada") {
          guardarEstado("pendiente");
        }
      };
      utterance.onstart = () => {
        if (desmontado || utteranceRef.current !== utterance) return;
        iniciado = true;
        intentoEnCurso = false;
        onSpeakingChange?.(true);
        guardarEstado("reproducida");
      };
      utterance.onend = () => {
        if (utteranceRef.current !== utterance) return;
        intentoEnCurso = false;
        utteranceRef.current = null;
        onSpeakingChange?.(false);
      };

      try {
        synth.speak(utterance);
      } catch {
        intentoEnCurso = false;
        utteranceRef.current = null;
        onSpeakingChange?.(false);
        guardarEstado("pendiente");
      }
    };

    const alInteractuar = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-sigd-greeting-action]")) return;
      if (estadoRef.current === null || estadoRef.current === "pendiente") {
        if (autoplayTimer !== null) {
          window.clearTimeout(autoplayTimer);
          autoplayTimer = null;
        }
        iniciarVoz(true);
      }
    };

    window.addEventListener("pointerdown", alInteractuar, true);
    window.addEventListener("keydown", alInteractuar, true);
    window.addEventListener("touchstart", alInteractuar, { capture: true, passive: true });

    if (estadoRef.current === null) {
      autoplayTimer = window.setTimeout(() => {
        autoplayTimer = null;
        iniciarVoz();
      }, RETRASO_BIENVENIDA_MS);
    }

    return () => {
      desmontado = true;
      if (autoplayTimer !== null) window.clearTimeout(autoplayTimer);
      window.removeEventListener("pointerdown", alInteractuar, true);
      window.removeEventListener("keydown", alInteractuar, true);
      window.removeEventListener("touchstart", alInteractuar, true);
      if (utteranceRef.current) {
        synth.cancel();
        utteranceRef.current = null;
      }
      onSpeakingChange?.(false);
    };
  }, [mostrarBurbuja, onSpeakingChange]);

  const silenciar = () => {
    if (estado === "silenciada") return;
    if (utteranceRef.current && typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      utteranceRef.current = null;
    }
    onSpeakingChange?.(false);
    estadoRef.current = "silenciada";
    setEstado("silenciada");
    guardarEstadoSesion("silenciada");
  };

  const cerrar = () => {
    if (utteranceRef.current && typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      utteranceRef.current = null;
    }
    onSpeakingChange?.(false);
    estadoRef.current = "cerrada";
    setEstado("cerrada");
    guardarEstadoSesion("cerrada");
    setMostrarBurbuja(false);
  };

  if (!visible || !mostrarBurbuja) return null;

  const clases = [
    "sigd-chatbot-bienvenida",
    "sigd-chatbot-bienvenida--sobre-avatar",
    alinearDerecha ? "sigd-chatbot-bienvenida--derecha" : "",
  ].filter(Boolean).join(" ");

  return (
    <aside
      className={clases}
      style={{
        maxWidth: anchoMaximo,
        "--sigd-chatbot-flecha": `${desplazamientoFlecha}px`,
      } as CSSProperties}
      role="status"
      aria-live="polite"
      aria-label="Bienvenida del asistente SIGD"
    >
      <button
        type="button"
        className="sigd-chatbot-bienvenida__cerrar"
        aria-label="Cerrar bienvenida"
        title="Cerrar bienvenida"
        data-sigd-greeting-action
        onClick={cerrar}
      >
        <X size={15} aria-hidden="true" />
      </button>
      <p className="sigd-chatbot-bienvenida__texto">{MENSAJE_BIENVENIDA}</p>
      <button
        type="button"
        className="sigd-chatbot-bienvenida__voz"
        onClick={silenciar}
        aria-pressed={estado === "silenciada"}
        aria-label={estado === "silenciada" ? "Voz silenciada" : estado === "sin-voz" ? "Voz no disponible" : "Silenciar bienvenida hablada"}
        title={estado === "silenciada" ? "Voz silenciada" : estado === "sin-voz" ? "Voz no disponible en este navegador" : "Silenciar voz"}
        data-sigd-greeting-action
        disabled={estado === "silenciada" || estado === "sin-voz"}
      >
        <VolumeX size={14} aria-hidden="true" />
        <span>{estado === "silenciada" ? "Voz silenciada" : estado === "sin-voz" ? "Voz no disponible" : "Silenciar voz"}</span>
      </button>
    </aside>
  );
}
