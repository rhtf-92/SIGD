import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import BandejaTabFilter from "../../components/expedientes/BandejaTabFilter";
import CcdTreeSelector from "../../components/expedientes/CcdTreeSelector";
import ExpedienteTable from "../../components/expedientes/ExpedienteTable";
import { useCcdCatalogo } from "../../hooks/useCcdCatalogo";
import {
  aplicarFiltros,
  useExpedientesBase,
} from "../../hooks/useBandejaExpedientes";
import {
  ORDEN_PESTANAS_BANDEJA,
  type EstadoFlujoExpediente,
  type ExpedienteSGD,
} from "../../types/expediente";
import type {
  EstadoRecurso,
  FondoDocumental,
  RutaCcdSeleccionada,
} from "../../types/ccdArchivistica";
import { ApiHttpError } from "../../types/api";
import { diasHabilesRestantes } from "../../utils/slaPorFechaLimite";

function calcularConteosPorEstado(
  expedientes: readonly ExpedienteSGD[] | undefined,
): Record<EstadoFlujoExpediente, number> {
  const conteos = ORDEN_PESTANAS_BANDEJA.reduce(
    (acc, estado) => ({ ...acc, [estado]: 0 }),
    {} as Record<EstadoFlujoExpediente, number>,
  );

  for (const expediente of expedientes ?? []) {
    if (expediente.estadoFlujo in conteos) {
      conteos[expediente.estadoFlujo] += 1;
    }
  }

  return conteos;
}

function filtrarPorCcd(
  expedientes: readonly ExpedienteSGD[],
  filtro: RutaCcdSeleccionada | null,
): ExpedienteSGD[] {
  if (!filtro) return [...expedientes];
  return expedientes.filter(
    (exp) =>
      exp.clasificacionCCD.codigoSerie === filtro.serie.codigo ||
      exp.clasificacionCCD.serieDocumental
        .toLowerCase()
        .includes(filtro.serie.nombre.toLowerCase()),
  );
}

export default function BandejaExpedientesPage() {
  const navigate = useNavigate();
  const [estadoActivo, setEstadoActivo] = useState<EstadoFlujoExpediente>("PENDIENTE");
  const [busqueda, setBusqueda] = useState("");
  const [filtroCcd, setFiltroCcd] = useState<RutaCcdSeleccionada | null>(null);
  const [mostrarFiltroCcd, setMostrarFiltroCcd] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => setAhora(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const { data: expedientesBase, isLoading, isError, error } = useExpedientesBase();
  const { data: fondosCcdApi, isLoading: cargandoCcdApi } = useCcdCatalogo();

  const fondosCcd = fondosCcdApi ?? [];
  const recursoCcd: EstadoRecurso<readonly FondoDocumental[]> = cargandoCcdApi
    ? { estado: "cargando" }
    : fondosCcd.length > 0
      ? { estado: "listo", datos: fondosCcd }
      : { estado: "vacio" };

  const sesionSinAccesoBd =
    isError &&
    error instanceof ApiHttpError &&
    (error.status === 401 || error.status === 403);

  // Un único conjunto filtrado alimenta TABLA, badges y KPIs: así el contador
  // de cada pestaña siempre coincide con lo que la pestaña mostraría.
  const expedientesConBusqueda = useMemo(
    () => aplicarFiltros(expedientesBase, { busqueda }),
    [expedientesBase, busqueda],
  );

  const expedientesParaConteos = useMemo(
    () => filtrarPorCcd(expedientesConBusqueda, filtroCcd),
    [expedientesConBusqueda, filtroCcd],
  );

  const conteos = useMemo(
    () => calcularConteosPorEstado(expedientesParaConteos),
    [expedientesParaConteos],
  );

  const expedientesVisibles = useMemo(
    () =>
      expedientesParaConteos.filter(
        (exp) => exp.estadoFlujo === estadoActivo,
      ),
    [expedientesParaConteos, estadoActivo],
  );

  const activos = useMemo(
    () => expedientesParaConteos.filter((exp) => exp.estadoFlujo !== "ARCHIVADO"),
    [expedientesParaConteos],
  );

  const volumenActivo = activos.length;
  const urgentes = activos.filter(
    (exp) => exp.prioridad === "URGENTE" || exp.prioridad === "MUY_URGENTE",
  ).length;
  const proximosAVencer = activos.filter((exp) => {
    const restantes = diasHabilesRestantes(
      exp.fechaLimiteAtencion,
      new Date(ahora),
    );
    return restantes >= 0 && restantes <= 2;
  }).length;

  const limpiarFiltros = () => {
    setBusqueda("");
    setFiltroCcd(null);
    setEstadoActivo("PENDIENTE");
  };

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-5">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="mb-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            ← Volver al inicio
          </button>

          <p className="text-sm font-bold text-blue-700">SIGD · IESTP "Suiza"</p>
          <h1 className="text-2xl font-bold">Bandeja de Trabajo Diario</h1>
          <p className="mt-1 text-sm text-slate-500">
            Gestión operativa de expedientes, semáforo SLA de 30 días LPAG y taxonomía archivística CCD.
          </p>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-6 py-8">
        {/* Panel de KPIs */}
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <p className="text-3xl font-bold text-blue-700">{volumenActivo}</p>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Volumen Activo
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <p className="text-3xl font-bold text-amber-600">{urgentes}</p>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Trámites Urgentes
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            <p className="text-3xl font-bold text-red-600">{proximosAVencer}</p>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Próximos a Vencer (LPAG)
            </p>
          </div>
        </div>

        {/* Barra de Búsqueda y Filtro CCD */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 max-w-md">
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por CUT, solicitante o asunto…"
              aria-label="Buscar expedientes"
              className="w-full rounded-lg border border-slate-300 px-4 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMostrarFiltroCcd(!mostrarFiltroCcd)}
              className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                filtroCcd
                  ? "border-blue-600 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              📂 Taxonomía CCD {filtroCcd ? `(${filtroCcd.serie.codigo})` : ""}
            </button>
            {filtroCcd && (
              <button
                type="button"
                onClick={() => setFiltroCcd(null)}
                className="text-xs text-red-600 hover:underline"
              >
                Limpiar filtro CCD
              </button>
            )}
          </div>
        </div>

        {/* Panel Desplegable de Árbol CCD (ENT-M03-04) */}
        {mostrarFiltroCcd && (
          <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Seleccionar Serie Documental Archivística (Cuadro CCD)
              </h3>
              <button
                type="button"
                onClick={() => setMostrarFiltroCcd(false)}
                className="text-xs text-slate-400 hover:text-slate-600"
              >
                ✕ Cerrar
              </button>
            </div>
            <CcdTreeSelector
              recurso={recursoCcd}
              seleccion={filtroCcd}
              onSeleccionar={(ruta) => {
                setFiltroCcd(ruta);
                setMostrarFiltroCcd(false);
              }}
            />
          </div>
        )}

        {/* Pestañas de la FSM de 6 Estados */}
        <div className="mb-4">
          <BandejaTabFilter
            estadoActivo={estadoActivo}
            onCambiarEstado={setEstadoActivo}
            conteos={conteos}
          />
        </div>

        {/* Tabla Operativa con Semáforo SLA integrado */}
        <section
          id={`panel-${estadoActivo.toLowerCase()}`}
          role="tabpanel"
          aria-labelledby={`tab-${estadoActivo.toLowerCase()}`}
          tabIndex={0}
        >
          {isLoading && (
            <p className="p-6 text-sm text-slate-500">Cargando expedientes…</p>
          )}
          {isError && (
            <p className="p-6 text-sm text-red-600" role="alert">
              {sesionSinAccesoBd
                ? "Tu sesión actual no puede consultar la base de datos. Inicia sesión con un usuario real del backend."
                : "Ocurrió un error al cargar los expedientes. Intenta nuevamente."}
            </p>
          )}
          {!isLoading && !isError && (
            <ExpedienteTable
              expedientes={expedientesVisibles}
              onVerExpediente={(expediente) =>
                navigate(`/expedientes/${expediente.id}`)
              }
              busqueda={busqueda}
              onLimpiarFiltros={limpiarFiltros}
            />
          )}
        </section>
      </section>
    </main>
  );
}
