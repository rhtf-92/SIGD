import {
  ETIQUETAS_ESTADO_FLUJO,
  ORDEN_PESTANAS_BANDEJA,
  type EstadoFlujoExpediente,
} from "../../types/expediente";

interface BandejaTabFilterProps {
  estadoActivo: EstadoFlujoExpediente;
  onCambiarEstado: (estado: EstadoFlujoExpediente) => void;
  /** Conteo de expedientes por estado, para mostrar el badge numérico de cada pestaña. */
  conteos: Record<EstadoFlujoExpediente, number>;
}

export default function BandejaTabFilter({
  estadoActivo,
  onCambiarEstado,
  conteos,
}: BandejaTabFilterProps) {
  return (
    <div
      id="tablist-bandeja"
      role="tablist"
      aria-label="Pestañas de la Bandeja Operativa de Expedientes"
      className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
    >
      {ORDEN_PESTANAS_BANDEJA.map((estado) => {
        const activo = estado === estadoActivo;

        return (
          <button
            key={estado}
            type="button"
            role="tab"
            id={`tab-${estado.toLowerCase()}`}
            aria-selected={activo}
            aria-controls={`panel-${estado.toLowerCase()}`}
            data-testid={`tab-${estado.toLowerCase()}`}
            onClick={() => onCambiarEstado(estado)}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
              activo
                ? "bg-blue-700 text-white shadow-sm"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            {ETIQUETAS_ESTADO_FLUJO[estado]}
            <span
              data-testid={`badge-${estado.toLowerCase()}`}
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                activo ? "bg-white/20 text-white" : "bg-white text-slate-600"
              }`}
            >
              {conteos[estado] ?? 0}
            </span>
          </button>
        );
      })}
    </div>
  );
}
