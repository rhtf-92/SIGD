export type EstadoChatbotAvatar = "idle" | "talking" | "listening";

interface ChatbotAvatarProps {
  estado: EstadoChatbotAvatar;
}

/** Robot SVG institucional; el estado solo controla sus clases visuales. */
export default function ChatbotAvatar({ estado }: ChatbotAvatarProps) {
  return (
    <svg
      className={`sigd-asistente-robot sigd-chatbot-avatar--${estado}`}
      viewBox="0 0 64 64"
      role="img"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="sigd-avatar-shell" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f0fbff" />
          <stop offset="100%" stopColor="#7dd3fc" />
        </linearGradient>
        <linearGradient id="sigd-avatar-screen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#071631" />
          <stop offset="100%" stopColor="#123a71" />
        </linearGradient>
        <linearGradient id="sigd-avatar-torso" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#bae6fd" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>

      <circle
        className="sigd-chatbot-avatar__listening-ring"
        cx="32"
        cy="26"
        r="22"
        fill="none"
        stroke="#67e8f9"
        strokeWidth="1.2"
      />
      <path d="M32 6v6" stroke="#7dd3fc" strokeWidth="2.4" strokeLinecap="round" />
      <circle className="sigd-chatbot-avatar__antenna-light" cx="32" cy="5" r="3" fill="#22d3ee" />

      <rect x="14" y="12" width="36" height="27" rx="10" fill="url(#sigd-avatar-shell)" stroke="#38bdf8" strokeWidth="1.4" />
      <rect x="18.5" y="16.5" width="27" height="18.5" rx="6.5" fill="url(#sigd-avatar-screen)" />
      <path d="M21 19h7" stroke="#e0f2fe" strokeOpacity="0.28" strokeWidth="1" strokeLinecap="round" />

      <circle className="sigd-chatbot-avatar__eye" cx="26" cy="23.5" r="2.5" fill="#67e8f9" />
      <circle className="sigd-chatbot-avatar__eye" cx="38" cy="23.5" r="2.5" fill="#67e8f9" />

      <path className="sigd-chatbot-avatar__mouth-smile" d="M27.5 28 Q32 31.5 36.5 28" fill="none" stroke="#67e8f9" strokeWidth="1.6" strokeLinecap="round" />
      <ellipse className="sigd-chatbot-avatar__mouth-frame sigd-chatbot-avatar__mouth-frame--one" cx="32" cy="28.5" rx="3.2" ry="1.8" fill="#67e8f9" />
      <ellipse className="sigd-chatbot-avatar__mouth-frame sigd-chatbot-avatar__mouth-frame--two" cx="32" cy="28.5" rx="4" ry="3" fill="#22d3ee" />
      <ellipse className="sigd-chatbot-avatar__mouth-frame sigd-chatbot-avatar__mouth-frame--three" cx="32" cy="28.5" rx="3" ry="4" fill="#67e8f9" />
      <ellipse className="sigd-chatbot-avatar__mouth-inner" cx="32" cy="29" rx="1.7" ry="1.1" fill="#0b1f4d" />

      <path d="M29 39.5h6v2h-6z" fill="#38bdf8" />
      <rect x="19" y="41" width="26" height="16" rx="6.5" fill="url(#sigd-avatar-torso)" stroke="#38bdf8" strokeWidth="1.4" />
      <path d="M24 44h16" stroke="#effaff" strokeOpacity="0.65" strokeWidth="1" strokeLinecap="round" />
      <circle cx="32" cy="50" r="3" fill="#0891b2" />
      <rect x="11.5" y="43" width="6" height="12" rx="3" fill="#93c5fd" />
      <rect x="46.5" y="43" width="6" height="12" rx="3" fill="#93c5fd" />
      <rect x="21.5" y="57" width="9" height="4" rx="2" fill="#60a5fa" />
      <rect x="33.5" y="57" width="9" height="4" rx="2" fill="#60a5fa" />
    </svg>
  );
}
