export type EstadoChatbotAvatar = "idle" | "talking" | "listening";

export const CHATBOT_AVATAR_SRC = "/assets/sigd-chatbot-holografico.png";

interface ChatbotAvatarProps {
  estado: EstadoChatbotAvatar;
}

/** Usa el arte aprobado; los rasgos animados son recortes de la misma imagen. */
export default function ChatbotAvatar({ estado }: ChatbotAvatarProps) {
  return (
    <span
      className={`sigd-asistente-robot sigd-chatbot-avatar--${estado}`}
      aria-hidden="true"
    >
      <img
        className="sigd-chatbot-avatar__image"
        src={CHATBOT_AVATAR_SRC}
        alt=""
        draggable={false}
        decoding="async"
      />
      <span className="sigd-chatbot-avatar__feature sigd-chatbot-avatar__feature--eye-left" />
      <span className="sigd-chatbot-avatar__feature sigd-chatbot-avatar__feature--eye-right" />
      <span className="sigd-chatbot-avatar__feature sigd-chatbot-avatar__feature--mouth" />
    </span>
  );
}
