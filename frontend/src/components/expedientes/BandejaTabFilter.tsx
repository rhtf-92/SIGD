import { ETIQUETAS, PESTANAS, type Bandeja, type Pestana } from "../../pages/expedientes/rutadoc/rutadoc.dto";

export default function BandejaTabFilter({
  estadoActivo,
  onCambiarEstado,
  conteos,
  estadoConteos = "disponible",
}: {
  estadoActivo: Pestana;
  onCambiarEstado: (estado: Pestana) => void;
  conteos?: Bandeja["contadores"];
  estadoConteos?: "cargando" | "error" | "disponible";
}) {
  return (
    <div
      role="tablist"
      aria-label="Pestañas de expedientes"
      className="flex flex-wrap max-w-full gap-2 text-xs sm:text-sm"
    >
      {PESTANAS.map((p) => {
        const activo = p === estadoActivo;
        const conteoTexto =
          estadoConteos === "cargando"
            ? "Cargando…"
            : estadoConteos === "error"
              ? "No disponible"
              : (conteos?.[p] ?? "Sin dato");

        return (
          <button
            type="button"
            role="tab"
            key={p}
            aria-selected={activo}
            onClick={() => onCambiarEstado(p)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
              activo
                ? "border-blue-800 bg-blue-800 font-bold text-white underline decoration-2 underline-offset-4 shadow-xs"
                : "border-slate-300 bg-white font-medium text-slate-800 hover:border-slate-400 hover:bg-slate-50"
            }`}
          >
            <span>{ETIQUETAS[p]}</span>{" "}
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                activo ? "bg-blue-950/60 text-white" : "bg-slate-100 text-slate-700"
              }`}
            >
              ({conteoTexto})
            </span>
          </button>
        );
      })}
    </div>
  );
}
