import React from 'react';

export interface SelloFirmaDigitalReniecProps {
  firmanteNombre: string;
  firmanteDni?: string;
  fechaTexto?: string;
  motivo?: string;
  entidad?: string;
  cvd?: string;
  mostrarBarraAdobe?: boolean;
}

/**
 * Representación gráfica oficial de Firma Digital estilo RENIEC / IOFE / Adobe Acrobat
 * con el Escudo Nacional del Perú a color y marco carmesí reglamentario (Ley N° 27269).
 */
export const SelloFirmaDigitalReniec: React.FC<SelloFirmaDigitalReniecProps> = ({
  firmanteNombre,
  firmanteDni,
  fechaTexto,
  motivo = 'Soy el autor del documento',
  entidad = 'RENIEC',
  cvd,
  mostrarBarraAdobe = true,
}) => {
  const fechaMostrada =
    fechaTexto ||
    `${new Date().toLocaleString('es-PE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })} -0500`;

  return (
    <div className="space-y-2.5">
      {mostrarBarraAdobe && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-300 bg-[#e8f5e9] px-3 py-1.5 text-[11.5px] text-emerald-950 shadow-2xs">
          <div className="flex items-center gap-2 font-semibold">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white">
              ✓
            </span>
            <span>Firmado digitalmente y todas las firmas son válidas.</span>
          </div>
          <span className="font-mono text-[10.5px] font-bold text-emerald-800">
            IOFE · Ley N° 27269
          </span>
        </div>
      )}

      {/* Sello rectangular oficial borde carmesí con Escudo Nacional del Perú */}
      <div className="mx-auto flex max-w-[390px] items-center gap-3 rounded-xs border-2 border-[#a3141c] bg-white px-3 py-2.5 shadow-sm">
        {/* Escudo Nacional del Perú SVG vectorial a todo color */}
        <div className="shrink-0">
          <svg
            viewBox="0 0 120 115"
            className="h-[74px] w-[78px]"
            role="img"
            aria-label="Escudo Nacional del Perú"
          >
            {/* Pabellones / Banderas laterales rojo-blanco-rojo */}
            <path d="M16 28 L34 22 L30 94 L10 86 Z" fill="#D91023" />
            <path d="M24 26 L38 22 L35 90 L21 85 Z" fill="#FFFFFF" stroke="#D91023" strokeWidth="1.2" />
            <path d="M8 44 L22 36 L18 78 L5 70 Z" fill="#D91023" />

            <path d="M104 28 L86 22 L90 94 L110 86 Z" fill="#D91023" />
            <path d="M96 26 L82 22 L85 90 L99 85 Z" fill="#FFFFFF" stroke="#D91023" strokeWidth="1.2" />
            <path d="M112 44 L98 36 L102 78 L115 70 Z" fill="#D91023" />

            {/* Ramas de palma y laurel */}
            <path
              d="M34 95 C24 78, 24 48, 34 30"
              fill="none"
              stroke="#1B7F37"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path
              d="M86 95 C96 78, 96 48, 86 30"
              fill="none"
              stroke="#1B7F37"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            {/* Lazo bicolor inferior */}
            <path d="M46 96 L60 103 L74 96 L69 108 L60 104 L51 108 Z" fill="#D91023" />

            {/* Corona Cívica de Encina superior */}
            <ellipse cx="60" cy="15" rx="14" ry="7.5" fill="#1B7F37" />
            <ellipse cx="60" cy="15" rx="7.5" ry="3.8" fill="#FFFFFF" />

            {/* Blazón central con borde dorado */}
            <path
              d="M35 25 H85 V64 C85 82, 73 93, 60 97 C47 93, 35 82, 35 64 Z"
              fill="#FFFFFF"
              stroke="#D4AF37"
              strokeWidth="2.6"
            />

            {/* Cuartel superior izquierdo: Celeste con Vicuña */}
            <path d="M36.3 26.3 H60 V58 H36.3 Z" fill="#38BDF8" />
            {/* Silueta Vicuña */}
            <ellipse cx="47.5" cy="46" rx="6.2" ry="3.4" fill="#B4691E" />
            <path d="M51.5 45 L54.5 34.5 L57 35.5 L53.5 46 Z" fill="#B4691E" />
            <circle cx="55.6" cy="34.5" r="2.1" fill="#B4691E" />
            <line x1="43.5" y1="48.5" x2="43" y2="55.5" stroke="#B4691E" strokeWidth="1.6" />
            <line x1="51" y1="48.5" x2="51.8" y2="55.5" stroke="#B4691E" strokeWidth="1.6" />

            {/* Cuartel superior derecho: Blanco con Árbol de la Quina */}
            <path d="M60 26.3 H83.7 V58 H60 Z" fill="#FFFFFF" />
            <line x1="72" y1="55" x2="72" y2="43" stroke="#78350F" strokeWidth="2.2" />
            <circle cx="72" cy="37.5" r="5.5" fill="#15803D" />
            <circle cx="67.5" cy="40.5" r="4.2" fill="#16A34A" />
            <circle cx="76.5" cy="40.5" r="4.2" fill="#16A34A" />

            {/* Campo inferior: Rojo Gules con Cornucopia Dorada y monedas */}
            <path
              d="M36.3 58 H83.7 V64 C83.7 80.8, 72.3 91.5, 60 95.4 C47.7 91.5, 36.3 80.8, 36.3 64 Z"
              fill="#D91023"
            />
            <path
              d="M47 73 C49 66, 61 65, 68 72 C64 78, 53 79, 47 73 Z"
              fill="#FACC15"
              stroke="#B45309"
              strokeWidth="0.9"
            />
            <circle cx="69.5" cy="76" r="1.9" fill="#FDE047" />
            <circle cx="73" cy="79" r="1.7" fill="#FACC15" />
            <circle cx="66" cy="80" r="1.7" fill="#FDE047" />
            <circle cx="70" cy="82.5" r="1.6" fill="#FACC15" />

            {/* Divisiones doradas internas */}
            <line x1="35.5" y1="58" x2="84.5" y2="58" stroke="#D4AF37" strokeWidth="1.8" />
            <line x1="60" y1="25.5" x2="60" y2="58" stroke="#D4AF37" strokeWidth="1.8" />
          </svg>
        </div>

        {/* Glosa oficial de Firma Digital */}
        <div className="min-w-0 flex-1 leading-tight text-slate-900">
          <div className="text-[13px] font-black tracking-tight text-slate-950 uppercase">
            FIRMA DIGITAL
          </div>
          <div className="mt-0.5 text-[10px] text-slate-600">
            Firmado digitalmente por:
          </div>
          <div className="truncate text-[10.8px] font-extrabold text-slate-950 uppercase">
            {firmanteNombre || 'TITULAR DNIE'}
          </div>
          {firmanteDni && (
            <div className="text-[10px] font-semibold text-slate-700">
              DNI: {firmanteDni}
            </div>
          )}
          <div className="text-[9.8px] text-slate-700">
            Fecha: {fechaMostrada}
          </div>
          <div className="text-[9.8px] text-slate-700">
            Motivo: {motivo}
          </div>
          <div className="text-[10px] font-bold text-[#a3141c]">
            Entidad: {entidad}
          </div>
        </div>
      </div>

      {cvd && (
        <div className="text-center text-[10.5px] text-emerald-900">
          Código de Verificación Digital (CVD): <strong className="font-mono">{cvd}</strong> · Evidencia inmutable registrada en PDF y base de datos.
        </div>
      )}
    </div>
  );
};

export default SelloFirmaDigitalReniec;
