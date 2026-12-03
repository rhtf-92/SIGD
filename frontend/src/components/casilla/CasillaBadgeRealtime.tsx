import { useCasilla } from "../../hooks/useCasilla";
import { useCasillaNotifications } from "../../hooks/useCasillaNotifications";

export function CasillaBadgeRealtime() {
  const { stats, isLoadingStats } = useCasilla();
  const { sseConectado, notificacionesRecibidas } = useCasillaNotifications();
  const noLeidas = stats.noLeidos;
  const pulsoActivo = notificacionesRecibidas > 0;

  const mensajeAccesible = isLoadingStats
    ? "Cargando notificaciones de la casilla electrónica"
    : noLeidas > 0
      ? `${noLeidas} notificaciones sin leer en su casilla electrónica`
      : "No tiene notificaciones pendientes en su casilla electrónica";

  return (
    <div className="relative inline-flex items-center" role="status" aria-live="polite">
      <span
        key={`campana-${notificacionesRecibidas}`}
        aria-hidden="true"
        className={`text-2xl ${pulsoActivo ? "casilla-notificacion-pulso" : ""}`}
      >
        🔔
      </span>
      {noLeidas > 0 && (
        <span
          key={`contador-${notificacionesRecibidas}`}
          className={`absolute -top-1 -right-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-[#006EC7] px-1 text-xs font-bold text-white ${
            pulsoActivo ? "casilla-notificacion-pulso" : ""
          }`}
        >
          {noLeidas > 99 ? "99+" : noLeidas}
        </span>
      )}
      <span className="sr-only">
        {mensajeAccesible}
        {!sseConectado && " (actualizando periódicamente)"}
      </span>
    </div>
  );
}
