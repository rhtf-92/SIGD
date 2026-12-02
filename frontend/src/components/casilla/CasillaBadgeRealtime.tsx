interface Props {
  noLeidas?: number;
  isLoadingStats: boolean;
  sseConectado: boolean;
  notificacionesRecibidas: number;
}

export function CasillaBadgeRealtime({ noLeidas, isLoadingStats, sseConectado, notificacionesRecibidas }: Props) {
  const animar = notificacionesRecibidas > 0;

  const mensajeAccesible = isLoadingStats
    ? "Cargando notificaciones de la casilla electrónica"
    : noLeidas === undefined
      ? "No se pudo consultar el conteo de notificaciones"
      : noLeidas > 0
      ? `${noLeidas} notificaciones sin leer en su casilla electrónica`
      : "No tiene notificaciones pendientes en su casilla electrónica";

  return (
    <div className="relative inline-flex items-center" role="status" aria-live="polite">
      <span
        key={`campana-${notificacionesRecibidas}`}
        aria-hidden="true"
        className={`text-2xl ${animar ? "animate-pulse" : ""}`}
        style={animar ? { animationIterationCount: 1 } : undefined}
      >
        🔔
      </span>
      {noLeidas !== undefined && noLeidas > 0 && (
        <span
          className={`absolute -top-1 -right-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-[#006EC7] px-1 text-xs font-bold text-white ${
            animar ? "animate-ping" : ""
          }`}
          style={animar ? { animationIterationCount: 1 } : undefined}
        >
          {noLeidas > 99 ? "99+" : noLeidas}
        </span>
      )}
      <span className="sr-only">
        {mensajeAccesible}
        {!sseConectado && " (actualización en tiempo real no disponible)"}
      </span>
    </div>
  );
}
