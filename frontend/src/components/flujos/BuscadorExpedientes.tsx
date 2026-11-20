import { useMemo, useState, type KeyboardEvent } from "react";

import { ETIQUETA_ESTADO_TRAMITE } from "../../types/workflowAcademico";
import type { WorkflowAcademico } from "../../types/workflowAcademico";

interface BuscadorExpedientesProps {
  expedientes: readonly WorkflowAcademico[];
  expedienteActualId: number | null;
  onSeleccionar: (idTramite: number) => void;
  onCargarPorCut: (cut: string) => Promise<void>;
}

function mensajeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "No se pudo cargar el expediente desde el backend.";
}

/**
 * ENT-M04-01 · Buscador de expedientes académicos.
 * Filtra por N.° de expediente, CUT, trámite, solicitante o programa y carga
 * el seleccionado en el visualizador para pasarlo a revisión.
 */
export default function BuscadorExpedientes({
  expedientes,
  expedienteActualId,
  onSeleccionar,
  onCargarPorCut,
}: BuscadorExpedientesProps) {
  const [busqueda, setBusqueda] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [errorBusqueda, setErrorBusqueda] = useState<string | null>(null);

  const resultados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return [...expedientes];
    return expedientes.filter((e) => {
      const solicitante =
        `${e.solicitante.nombres} ${e.solicitante.apellidos}`.toLowerCase();
      return (
        String(e.idTramite).includes(q) ||
        e.cut.toLowerCase().includes(q) ||
        e.nombreTramite.toLowerCase().includes(q) ||
        solicitante.includes(q) ||
        e.programa.toLowerCase().includes(q)
      );
    });
  }, [busqueda, expedientes]);

  const numerosDisponibles = useMemo(
    () => expedientes.map((e) => e.idTramite).join(", "),
    [expedientes],
  );

  /**
   * Enter: coincide con la lista cargada; si no está, un N.° numérico se abre
   * por id y un CUT se consulta directamente al backend (route por-cut).
   */
  const manejarTecla = async (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key !== "Enter" || buscando) return;
    const q = busqueda.trim();
    if (!q) return;

    setErrorBusqueda(null);
    const qLower = q.toLowerCase();
    const exacto = expedientes.find(
      (e) =>
        String(e.idTramite) === qLower || e.cut.toLowerCase() === qLower,
    );
    if (exacto) {
      if (exacto.idTramite !== expedienteActualId) {
        onSeleccionar(exacto.idTramite);
      }
      return;
    }

    const idNumerico = Number(q);
    if (Number.isInteger(idNumerico) && idNumerico > 0) {
      onSeleccionar(idNumerico);
      return;
    }

    if (!/^EXP-/i.test(q)) return;

    setBuscando(true);
    try {
      await onCargarPorCut(q.toUpperCase());
    } catch (error) {
      setErrorBusqueda(mensajeError(error));
    } finally {
      setBuscando(false);
    }
  };

  return (
    <section
      aria-label="Buscador de expedientes académicos para revisión"
      className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-bold">Buscador de expedientes</h2>
          <p className="text-sm text-slate-500">
            Busque por N.° de expediente, CUT, trámite o solicitante y cárguelo
            para pasarlo a revisión.
          </p>
        </div>
        <label className="w-full sm:max-w-sm">
          <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-400">
            Buscar expediente
          </span>
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            onKeyDown={(e) => void manejarTecla(e)}
            placeholder="Ej. 412, EXP-2026-000412…"
            aria-label="Buscar expediente por número, CUT, trámite o solicitante"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
          />
        </label>
      </div>
      <p className="mt-2 text-xs text-slate-400">
        {expedientes.length > 0 ? (
          <>
            {resultados.length} de {expedientes.length} expediente(s) · N.°
            disponibles: {numerosDisponibles} · Pulse Enter con el N.° o CUT
            exacto para cargar directo.
          </>
        ) : (
          <>
            Sin expedientes precargados. Ingrese el N.° o el CUT y pulse Enter
            para cargarlo desde el backend.
          </>
        )}
      </p>

      {buscando && (
        <p aria-live="polite" className="mt-2 text-xs text-blue-600">
          Consultando el backend…
        </p>
      )}
      {errorBusqueda && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {errorBusqueda}
        </p>
      )}

      {expedientes.length > 0 &&
        (resultados.length === 0 ? (
          <p role="status" className="mt-4 text-sm text-slate-500">
            Sin resultados para “{busqueda}”. Pruebe con el N.° de expediente o
            el CUT.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
            {resultados.map((e) => {
              const esActual = e.idTramite === expedienteActualId;
              const revisable =
                e.estado === "EN_TRAMITE" || e.estado === "EN_REVISION";
              return (
                <li
                  key={e.idTramite}
                  className={`flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between ${
                    esActual ? "bg-blue-50/60" : "bg-white"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800">
                      N.° {e.idTramite} ·{" "}
                      <span className="font-mono">{e.cut}</span>
                      {esActual && (
                        <span className="ml-2 rounded-full bg-blue-600 px-2 py-0.5 text-[0.65rem] font-bold text-white">
                          En visualizador
                        </span>
                      )}
                    </p>
                    <p className="truncate text-sm text-slate-600">
                      {e.nombreTramite}
                    </p>
                    <p className="text-xs text-slate-500">
                      {e.solicitante.nombres} {e.solicitante.apellidos} ·{" "}
                      {e.programa} · {ETIQUETA_ESTADO_TRAMITE[e.estado]}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSeleccionar(e.idTramite)}
                    disabled={esActual}
                    title={
                      revisable
                        ? "Cargar en el visualizador para tomar en revisión"
                        : "Cargar en el visualizador (ver detalle)"
                    }
                    className="shrink-0 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {esActual ? "Cargado" : "Cargar para revisión"}
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
    </section>
  );
}
