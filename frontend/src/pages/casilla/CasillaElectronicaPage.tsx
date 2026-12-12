/**
 * Módulo: Bandeja de Casilla Electrónica Ciudadana y Acuse Legal (ENT-M01-03)
 * Página Principal del Administrado (Estudiante / Ciudadano / Empresa)
 * Cumplimiento de la Ley N° 27444 (LPAG) y Ley N° 29733 (Protección de Datos Personales)
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { LogOut } from "lucide-react";

import NotificationList from "../../components/casilla/NotificacionList";
import NotificacionDetailModal from "../../components/casilla/NotificacionDetailModal";
import { useCasilla } from "../../hooks/useCasilla";
import { useAuthStore } from "../../stores/authStore";
import { CasillaBadgeRealtime } from "../../components/casilla/CasillaBadgeRealtime";

export default function CasillaElectronicaPage() {
  const cerrarSesion = useAuthStore((state) => state.cerrarSesion);
  const [cerrandoSesion, setCerrandoSesion] = useState(false);

  async function handleCerrarSesion() {
    if (cerrandoSesion) return;
    setCerrandoSesion(true);
    try {
      await cerrarSesion();
    } catch (err) {
      console.warn("[CASILLA] Error al cerrar sesión, forzando salida:", err);
      useAuthStore.getState().logout();
    } finally {
      setCerrandoSesion(false);
    }
  }

  const nombreUsuario = useAuthStore((state) => state.usuario?.nombreCompleto);
  const {
    filtros,
    hasActiveFilters,
    setTipo,
    setEstado,
    setFechaInicio,
    setFechaFin,
    setBusqueda,
    setPage,
    setLimit,
    resetFiltros,
    notificaciones,
    meta,
    isLoading,
    isError,
    refetch,
    stats,
    isLoadingStats,
    isErrorStats,
    isModalOpen,
    selectedNotificacion,
    isLoadingDetail,
    detailError,
    openDetalle,
    retryDetalle,
    closeDetalle,
    generarAcuse,
    isGenerandoAcuse,
    generarAcuseError,
  } = useCasilla();

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      {/* ==================================================================== */}
      {/* CABECERA INSTITUCIONAL DE LA CASILLA ELECTRÓNICA                     */}
      {/* ==================================================================== */}
      <header className="border-b border-slate-200 bg-white shadow-xs">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-blue-700 px-2 py-0.5 font-mono text-[11px] font-bold text-white uppercase tracking-wider">
                  SIGD • ENT-M01-03
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  IESTP "Suiza" — Pucallpa
                </span>
              </div>

              <h1 className="mt-1.5 text-2xl font-black tracking-tight text-slate-900 sm:text-3xl">
                Bandeja de Casilla Electrónica Ciudadana
              </h1>

              <p className="mt-1 text-sm text-slate-600">
                Consulte las notificaciones depositadas en su casilla.
              </p>
            </div>

            {/* Ficha del Administrado y Dirección de Casilla */}
            <div className="flex items-center gap-3.5">
              <CasillaBadgeRealtime />
              <div className="flex items-center gap-3.5 rounded-2xl border border-blue-200 bg-gradient-to-r from-blue-50/70 to-indigo-50/50 p-3.5 shadow-xs">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-700 font-bold text-white shadow-sm">
                  {nombreUsuario?.trim().charAt(0).toUpperCase() || "C"}
                </div>
                <div className="text-xs">
                  <div className="flex items-center gap-1.5">
                    <p className="font-bold text-slate-900">
                      {nombreUsuario || "Cuenta autenticada"}
                    </p>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>Casilla de la cuenta autenticada</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCerrarSesion}
                disabled={cerrandoSesion}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-red-200 bg-red-50/80 px-3.5 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-100 hover:text-red-800 disabled:opacity-50 cursor-pointer"
                title="Cerrar sesión de la Casilla"
              >
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{cerrandoSesion ? "Cerrando…" : "Cerrar sesión"}</span>
              </button>
              <Link
                to="/"
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                ← Volver al inicio
              </Link>
            </div>
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* CONTENIDO PRINCIPAL                                                  */}
      {/* ==================================================================== */}
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-7">
        {/* Información de la casilla */}
        <section className="rounded-2xl border border-blue-200 bg-gradient-to-r from-blue-50 via-white to-blue-50/40 p-4.5 shadow-xs text-xs sm:text-sm text-slate-700">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white font-bold text-xs">
              §
            </div>
            <div className="space-y-1">
              <p className="font-bold text-blue-950">
                Notificaciones electrónicas
              </p>
              <p className="text-slate-600 leading-relaxed text-xs">
                Consulte el detalle, la fecha de depósito y los documentos disponibles
                de cada notificación. La descarga del acuse requiere una referencia
                documental registrada.
              </p>
            </div>
          </div>
        </section>

        {isErrorStats && (
          <p role="alert" className="text-sm text-red-800">
            No se pudieron consultar los contadores de la Casilla Electrónica.
          </p>
        )}

        {/* Métricas y Contadores de la Casilla */}
        <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {/* Total */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4.5 shadow-xs transition hover:shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Notificaciones
              </span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600 font-bold text-xs">
                #
              </span>
            </div>
            <p className="mt-2 text-2xl font-black text-slate-900 sm:text-3xl">
              {isLoadingStats ? "..." : isErrorStats ? "No disponible" : stats.total}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Registros en su buzón oficial
            </p>
          </div>

          {/* No Leídos */}
          <div
            onClick={() => setEstado("NO_LEIDO")}
            className="cursor-pointer rounded-2xl border border-amber-200 bg-amber-50/40 p-4.5 shadow-xs transition hover:shadow-md hover:bg-amber-50"
            role="button"
            tabIndex={0}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-800">
                No Leídos
              </span>
              <span className="relative flex h-3 w-3">
                {stats.noLeidos > 0 && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                )}
                <span className="relative inline-flex h-3 w-3 rounded-full bg-amber-500" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-black text-amber-900 sm:text-3xl">
              {isLoadingStats ? "..." : isErrorStats ? "No disponible" : stats.noLeidos}
            </p>
            <p className="mt-1 text-[11px] text-amber-700 font-semibold">
              Requieren su lectura y revisión
            </p>
          </div>

          {/* Leídos */}
          <div
            onClick={() => setEstado("LEIDO")}
            className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-4.5 shadow-xs transition hover:shadow-md hover:bg-slate-50"
            role="button"
            tabIndex={0}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Leídos
              </span>
              <svg
                className="h-4 w-4 text-slate-400"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                />
              </svg>
            </div>
            <p className="mt-2 text-2xl font-black text-slate-800 sm:text-3xl">
              {isLoadingStats ? "..." : isErrorStats ? "No disponible" : stats.leidos}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Consultados sin acuse emitido
            </p>
          </div>

          {/* Notificados con Acuse */}
          <div
            onClick={() => setEstado("NOTIFICADO")}
            className="cursor-pointer rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4.5 shadow-xs transition hover:shadow-md hover:bg-emerald-50"
            role="button"
            tabIndex={0}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                Con confirmación
              </span>
              <svg
                className="h-4 w-4 text-emerald-600"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                />
              </svg>
            </div>
            <p className="mt-2 text-2xl font-black text-emerald-900 sm:text-3xl">
              {isLoadingStats ? "..." : isErrorStats ? "No disponible" : stats.notificados}
            </p>
            <p className="mt-1 text-[11px] text-emerald-700 font-semibold">
              Con fecha y hash registrados
            </p>
          </div>
        </section>

        {/* Listado Paginado de Notificaciones */}
        <NotificationList
          notificaciones={notificaciones}
          meta={meta}
          filtros={filtros}
          hasActiveFilters={hasActiveFilters}
          isLoading={isLoading}
          isError={isError}
          onSelectNotificacion={openDetalle}
          onSetTipo={setTipo}
          onSetEstado={setEstado}
          onSetFechaInicio={setFechaInicio}
          onSetFechaFin={setFechaFin}
          onSetBusqueda={setBusqueda}
          onSetPage={setPage}
          onSetLimit={setLimit}
          onResetFiltros={resetFiltros}
          onRetry={() => refetch()}
        />
      </div>

      {/* Modal Accesible de Detalle del Acto Administrativo y Acuse Digital */}
      <NotificacionDetailModal
        isOpen={isModalOpen}
        notificacion={selectedNotificacion}
        isGenerandoAcuse={isGenerandoAcuse}
        isLoadingDetail={isLoadingDetail}
        detailError={detailError}
        acuseError={Boolean(generarAcuseError)}
        onClose={closeDetalle}
        onGenerarAcuse={generarAcuse}
        onRetryDetail={retryDetalle}
      />
    </main>
  );
}
