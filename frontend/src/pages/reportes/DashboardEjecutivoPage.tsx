import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import ExecutiveKpiSummary from "@/components/dashboard/ExecutiveKpiSummary";
import TimeFilterControls, { type DashboardPeriodMode } from "@/components/dashboard/TimeFilterControls";
import KpiMetricGrid from "@/components/reportes/KpiMetricGrid";
import BottleNeckHeatmap from "@/components/reportes/BottleNeckHeatmap";
import ReportExportModal from "@/components/reportes/ReportExportModal";
import { useDashboardMetrics } from "@/hooks/useDashboardMetrics";

type DashboardPageState = "loading" | "error" | "ready";

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-2xl border border-slate-200 bg-slate-100 p-4 shadow-sm">
      <div className="h-4 w-24 rounded bg-slate-200" />
      <div className="mt-4 h-10 w-2/3 rounded bg-slate-200" />
      <div className="mt-6 h-14 w-full rounded bg-slate-200" />
      <div className="mt-4 h-4 w-11/12 rounded bg-slate-200" />
    </div>
  );
}

export default function DashboardEjecutivoPage() {
  const [year, setYear] = useState(2026);
  const [periodMode, setPeriodMode] = useState<DashboardPeriodMode>("year");
  const [month, setMonth] = useState("01");
  const [rangeStart, setRangeStart] = useState("2026-01-01");
  const [rangeEnd, setRangeEnd] = useState("2026-12-31");
  const [unitId, setUnitId] = useState("");
  const start = periodMode === "custom"
    ? rangeStart
    : periodMode === "month"
      ? `${year}-${month}-01`
      : `${year}-01-01`;
  const end = periodMode === "custom"
    ? rangeEnd
    : periodMode === "month"
      ? new Date(Date.UTC(year, Number(month), 0)).toISOString().slice(0, 10)
      : `${year}-12-31`;
  const filters = {
    fechaInicio: start,
    fechaFin: end,
    periodo: periodMode === "year" ? "anual" : periodMode === "month" ? "mensual" : "personalizado",
    diasLimite: 5,
    anio: year,
    ...(periodMode === "month" ? { mes: month } : {}),
    ...(unitId ? { unidadOrganicaId: unitId } : {}),
  };
  const { summary, trend, estados, cuellosBotella, executive, units, isLoading, isError, errorMessage, refetch } = useDashboardMetrics(filters);

  const state: DashboardPageState = isLoading ? "loading" : isError ? "error" : "ready";
  const summaryMetrics = summary?.metrics ?? [];
  const totalRadicados = summaryMetrics.find((metric) => metric.id === "radicados")?.value ?? 0;
  const sinRegistrosEnPeriodo = state === "ready" && totalRadicados === 0 && cuellosBotella.length === 0;
  const filterControls = (
    <TimeFilterControls
      year={year}
      mode={periodMode}
      month={month}
      rangeStart={rangeStart}
      rangeEnd={rangeEnd}
      unitId={unitId}
      units={units}
      onYearChange={setYear}
      onModeChange={setPeriodMode}
      onMonthChange={setMonth}
      onRangeStartChange={setRangeStart}
      onRangeEndChange={setRangeEnd}
      onUnitChange={setUnitId}
    />
  );

  const trendChart = useMemo(() => {
    const maxValue = Math.max(...trend.flatMap((point) => [point.radicados, point.resueltos]), 1);

    return trend.map((point) => ({
      ...point,
      x: (trend.indexOf(point) / Math.max(trend.length - 1, 1)) * 100,
      yRadicados: 100 - (point.radicados / maxValue) * 100,
      yResueltos: 100 - (point.resueltos / maxValue) * 100,
    }));
  }, [trend]);

  if (state === "loading") {
    return (
      <main className="min-h-screen bg-slate-100 p-4 md:p-8" aria-busy="true">
        <div role="status" aria-live="polite" className="sr-only">
          Cargando tablero ejecutivo.
        </div>
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-lg border border-slate-200 bg-white p-4">
            <h1 className="text-2xl font-bold text-slate-900">Tablero Directivo Ejecutivo</h1>
          </header>
          {filterControls}
          <section aria-label="Métricas ejecutivas principales" className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1025px]:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </section>
        </div>
      </main>
    );
  }

  if (state === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-100 p-6" aria-live="assertive">
        <div role="status" aria-live="polite" className="sr-only">
          Error al cargar el tablero ejecutivo.
        </div>
        <section
          className="w-full max-w-xl rounded-lg border border-red-200 bg-white p-8 text-center shadow-sm"
          role="alert"
          aria-label="Error del tablero ejecutivo"
        >
          <h1 className="text-2xl font-bold text-slate-900">No se pudo cargar el tablero ejecutivo</h1>
          <p className="mt-3 text-slate-600">{errorMessage ?? "La consulta a la API de reportes no respondió correctamente."}</p>
          <button type="button" onClick={() => void refetch()} className="mt-5 rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-300">
            Reintentar
          </button>
          {filterControls}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100 p-4 text-slate-900 md:p-8">
      <div role="status" aria-live="polite" className="sr-only">
        Tablero ejecutivo cargado correctamente.
      </div>
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="relative z-30 flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-end md:justify-between">
          <div>
            <Link
              to="/"
              className="mb-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              ← Volver al inicio
            </Link>
            <p className="text-sm font-semibold uppercase tracking-[0.14em] text-blue-700">SIGD / Dashboard</p>
            <h1 className="mt-2 text-2xl font-bold md:text-3xl">Tablero Directivo Ejecutivo</h1>
          </div>
          <ReportExportModal
            reportName="dashboard-ejecutivo"
            filters={filters}
            records={[
              ...summaryMetrics.map((metric) => ({
                indicador: metric.title,
                valor: metric.value,
                unidad: metric.unit,
                detalle: metric.description || "Indicador MGD-PCM",
              })),
              {
                indicador: "Conformidad institucional",
                valor: executive.conformity,
                unidad: "%",
                detalle: "Resoluciones dentro del plazo legal (30 d.h.)",
              },
              {
                indicador: "Crecimiento vs. mes anterior",
                valor: executive.growth,
                unidad: "%",
                detalle: "Variación porcentual de expedientes radicados",
              },
              {
                indicador: "Mesas de partes",
                valor: executive.desksHealth,
                unidad: "estado",
                detalle: unitId ? (units.find((u) => u.id === unitId)?.name ?? unitId) : "Todas las unidades",
              },
            ]}
          />
        </header>

        {filterControls}
        {sinRegistrosEnPeriodo && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 shadow-sm"
          >
            No existen expedientes registrados para los filtros seleccionados ({start} al {end}). Los indicadores muestran valores en cero hasta que existan registros en este periodo.
          </div>
        )}
        <ExecutiveKpiSummary metrics={executive} />
        <KpiMetricGrid metrics={summaryMetrics} />

        <div className="grid min-w-0 grid-cols-1 gap-6 min-[1025px]:grid-cols-[1.7fr_1fr]">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="trend-title">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="trend-title" className="text-lg font-semibold text-slate-900">
                Tendencia de radicados y resueltos
              </h2>
              <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                {trend.length} periodos
              </span>
            </div>

            <svg viewBox="0 0 100 100" className="h-56 w-full" role="img" aria-label="Gráfico de tendencia de radicados y resueltos">
              <path d={trendChart.map((point) => `${point.x === 0 ? "M" : "L"}${point.x},${point.yRadicados}`).join(" ")} fill="none" stroke="#1E40AF" strokeWidth="2.3" strokeLinecap="round" />
              <path d={trendChart.map((point) => `${point.x === 0 ? "M" : "L"}${point.x},${point.yResueltos}`).join(" ")} fill="none" stroke="#10B981" strokeWidth="2.3" strokeLinecap="round" />
              {trendChart.map((point, index) => (
                <g key={`${point.label}-${index}`}>
                  <circle cx={point.x} cy={point.yRadicados} r="1.5" fill="#1E40AF" />
                  <circle cx={point.x} cy={point.yResueltos} r="1.5" fill="#10B981" />
                </g>
              ))}
            </svg>

            {trend.every((point) => point.radicados === 0 && point.resueltos === 0) && (
              <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                No se registran movimientos en los periodos seleccionados.
              </p>
            )}

            <div className="mt-4 flex flex-wrap gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-blue-700" />Radicados</span>
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />Resueltos</span>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="estado-title">
            <h2 id="estado-title" className="mb-4 text-lg font-semibold text-slate-900">Distribución por estado</h2>
            <div className="flex flex-col gap-4">
              {(() => {
                const totalEstados = Math.round(estados.reduce((sum, item) => sum + item.value, 0));
                const fondo = totalEstados > 0
                  ? `conic-gradient(${estados
                    .map((state, index) => {
                      const previous = estados.slice(0, index).reduce((sum, current) => sum + current.value, 0);
                      return `${state.color} ${previous}% ${previous + state.value}%`;
                    })
                    .join(", ")})`
                  : "#e2e8f0";
                return (
                  <div className="mx-auto flex h-32 w-32 items-center justify-center rounded-full border-[14px] border-slate-200 bg-white"
                    style={{ background: fondo }}
                    aria-label="Distribución porcentual por estado"
                  >
                    <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-center text-sm font-bold text-slate-900">
                      {totalEstados}%
                    </div>
                  </div>
                );
              })()}

              <ul className="space-y-2">
                {estados.map((state) => (
                  <li key={state.label} className="flex items-center justify-between text-sm text-slate-600">
                    <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: state.color }} />{state.label}</span>
                    <span className="font-semibold text-slate-800">{state.value}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>

        <BottleNeckHeatmap
          data={cuellosBotella.map((item) => ({
            areaId: item.areaId,
            nombreArea: item.area,
            estancados: item.expedienteCount,
            diasRetencion: item.diasPromedio,
            nivelAlerta: item.severity,
          }))}
        />
      </div>
    </main>
  );
}
