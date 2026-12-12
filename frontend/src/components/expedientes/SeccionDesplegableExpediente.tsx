import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

interface SeccionDesplegableExpedienteProps {
  titulo: string;
  tituloId?: string;
  icono?: ReactNode;
  resumenEstado: ReactNode;
  children: ReactNode;
  defaultExpanded?: boolean;
  className?: string;
}

/**
 * Contenedor desplegable institucional para secciones del detalle de expedientes.
 * - Inicia contraído por defecto (defaultExpanded = false).
 * - Mantiene el contenido montado en DOM para conservar formularios, archivos
 *   seleccionados y cargas en progreso al contraer y volver a desplegar.
 * - Aplica `inert`, `aria-hidden` e `invisible` cuando está contraído para evitar
 *   que los controles ocultos reciban foco de teclado.
 */
export default function SeccionDesplegableExpediente({
  titulo,
  tituloId,
  icono,
  resumenEstado,
  children,
  defaultExpanded = false,
  className = "",
}: SeccionDesplegableExpedienteProps) {
  const [abierto, setAbierto] = useState(defaultExpanded);
  const autoId = useId();
  const headingId = tituloId ?? `${autoId}-titulo`;
  const panelId = `${autoId}-panel`;
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = panelRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) {
      el.inert = !abierto;
    }
  }, [abierto]);

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5 sm:gap-3">
          <h2
            id={headingId}
            className="flex items-center gap-2 text-base font-bold text-slate-900"
          >
            {icono && <span aria-hidden="true" className="shrink-0">{icono}</span>}
            <span>{titulo}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {resumenEstado}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setAbierto((prev) => !prev)}
          aria-expanded={abierto}
          aria-controls={panelId}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#006EC7] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#005bb5] focus:outline-none focus:ring-2 focus:ring-[#006EC7]/40 transition cursor-pointer"
        >
          <svg
            className="h-4 w-4 shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4 6h16M4 12h16M4 18h10"
            />
          </svg>
          <span>{abierto ? "Ocultar detalles" : "Ver detalles"}</span>
          <svg
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-300 ${
              abierto ? "rotate-180" : ""
            }`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      <div
        ref={panelRef}
        id={panelId}
        aria-hidden={!abierto}
        className={`grid transition-[grid-template-rows,opacity,margin,visibility] duration-300 ease-in-out ${
          abierto
            ? "mt-4 grid-rows-[1fr] opacity-100 visible"
            : "mt-0 grid-rows-[0fr] opacity-0 pointer-events-none invisible"
        }`}
      >
        <div className="overflow-hidden">
          <div className="border-t border-slate-200 pt-4">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
