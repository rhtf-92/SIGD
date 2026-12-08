import React from "react";

interface ConsultaCutIllustrationProps {
  className?: string;
}

/**
 * Ilustración vectorial institucional propia del portal público SIGD (Consulta por CUT).
 */
export const ConsultaCutIllustration: React.FC<ConsultaCutIllustrationProps> = ({
  className = "w-full max-w-[180px] h-auto",
}) => {
  return (
    <svg
      viewBox="0 0 220 190"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Ilustración Consulta CUT SIGD"
      className={className}
    >
      <defs>
        <linearGradient id="sigdCutBg" x1="20" y1="16" x2="200" y2="176" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EFF6FF" />
          <stop offset="100%" stopColor="#E0E7FF" />
        </linearGradient>
        <linearGradient id="sigdCutShield" x1="138" y1="86" x2="188" y2="148" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#0F766E" />
        </linearGradient>
      </defs>

      {/* Fondo institucional suave */}
      <rect x="14" y="14" width="192" height="162" rx="28" fill="url(#sigdCutBg)" />
      <circle cx="42" cy="40" r="5" fill="#93C5FD" />
      <circle cx="182" cy="46" r="4" fill="#A5B4FC" />

      {/* Hoja / Expediente principal */}
      <rect x="44" y="34" width="112" height="126" rx="14" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="2.5" />
      <rect x="58" y="48" width="54" height="10" rx="5" fill="#1E3A8A" />
      <rect x="58" y="66" width="84" height="6" rx="3" fill="#CBD5E1" />
      <rect x="58" y="78" width="68" height="6" rx="3" fill="#E2E8F0" />

      {/* Mini recorrido en el documento */}
      <circle cx="64" cy="102" r="5.5" fill="#059669" />
      <line x1="70" y1="102" x2="94" y2="102" stroke="#10B981" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="100" cy="102" r="5.5" fill="#2563EB" />
      <line x1="106" y1="102" x2="128" y2="102" stroke="#CBD5E1" strokeWidth="2.5" strokeDasharray="3 3" strokeLinecap="round" />
      <circle cx="134" cy="102" r="5" fill="#F1F5F9" stroke="#94A3B8" strokeWidth="2" />

      {/* Etiqueta CUT */}
      <rect x="58" y="120" width="70" height="22" rx="7" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
      <rect x="66" y="128" width="46" height="6" rx="3" fill="#3B82F6" />

      {/* Escudo de verificación documental */}
      <path
        d="M164 86L190 96.5V119.5C190 135.2 178.9 149.3 164 154C149.1 149.3 138 135.2 138 119.5V96.5L164 86Z"
        fill="url(#sigdCutShield)"
        stroke="#FFFFFF"
        strokeWidth="3"
      />
      <path
        d="M153.5 119.5L160.8 126.8L175 112.5"
        stroke="#FFFFFF"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export default ConsultaCutIllustration;
