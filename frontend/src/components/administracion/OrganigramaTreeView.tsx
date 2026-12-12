// Organigrama jerárquico Materialized Path (ENT-M05-05)
import { useMemo, useState } from "react";

import type { AreaOrganica } from "../../types/tablasMaestras";

interface NodoArbol extends AreaOrganica {
  children: NodoArbol[];
}

function construirArbol(areas: AreaOrganica[]): NodoArbol[] {
  const ordenado = [...areas].sort((a, b) =>
    a.ruta.localeCompare(b.ruta, undefined, { numeric: true }),
  );

  const mapa = new Map<string, NodoArbol>();
  ordenado.forEach((area) => mapa.set(area.ruta, { ...area, children: [] }));

  const raices: NodoArbol[] = [];
  ordenado.forEach((area) => {
    const partes = area.ruta.split(".");
    const rutaPadre = partes.slice(0, -1).join(".");
    const padre = rutaPadre ? mapa.get(rutaPadre) : undefined;
    const nodo = mapa.get(area.ruta);
    if (!nodo) return;
    if (padre) padre.children.push(nodo);
    else raices.push(nodo);
  });

  return raices;
}

interface OrganigramaTreeViewProps {
  areas: AreaOrganica[];
  onVerDetalle?: (area: AreaOrganica) => void;
}

interface RamasProps {
  nodos: NodoArbol[];
  expandidos: Set<string>;
  onAlternar: (ruta: string) => void;
  onVerDetalle?: (area: AreaOrganica) => void;
}

function Ramas({ nodos, expandidos, onAlternar, onVerDetalle }: RamasProps) {
  return (
    <ul className="space-y-2">
      {nodos.map((nodo) => {
        const tieneHijos = nodo.children.length > 0;
        const expandido = expandidos.has(nodo.ruta);

        return (
          <li key={nodo.ruta}>
            <div
              className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 ${
                expandido ? "border-blue-200 bg-blue-50/50" : "border-slate-200 bg-white"
              }`}
            >
              {tieneHijos ? (
                <button
                  type="button"
                  onClick={() => onAlternar(nodo.ruta)}
                  aria-label={
                    expandido
                      ? `Contraer ${nodo.nombre}`
                      : `Expandir ${nodo.nombre}`
                  }
                  className="flex h-6 w-6 items-center justify-center rounded text-sm font-bold text-slate-500 hover:bg-slate-200"
                >
                  {expandido ? "−" : "+"}
                </button>
              ) : (
                <span className="h-6 w-6" aria-hidden="true" />
              )}

              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-600">
                {nodo.ruta}
              </span>
              <span className="rounded bg-blue-100 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700">
                {nodo.codigo}
              </span>
              <span className="text-sm font-semibold">{nodo.nombre}</span>
              {nodo.programaCodigo && (
                <span className="rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-xs font-medium text-indigo-800">
                  Programa: {nodo.programaCodigo} — {nodo.programaNombre}
                </span>
              )}
              {nodo.responsables && nodo.responsables.length > 0 ? (
                <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-medium text-emerald-800">
                  {nodo.responsables.map((r) => `${r.nombreCompleto} (${r.cargo})`).join(", ")}
                </span>
              ) : (
                <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs text-amber-800">
                  Área sin responsable designado
                </span>
              )}
              {(nodo.personalAsignadoCount ?? 0) > 0 && (
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {nodo.personalAsignadoCount} asignado{nodo.personalAsignadoCount === 1 ? "" : "s"}
                </span>
              )}

              <div className="ml-auto flex items-center gap-2">
                {onVerDetalle && (
                  <button
                    type="button"
                    onClick={() => onVerDetalle(nodo)}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Ver detalle
                  </button>
                )}
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                    nodo.estado === "Activo"
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {nodo.estado}
                </span>
              </div>
            </div>

            {tieneHijos && expandido && (
              <div className="ml-6 mt-2 border-l-2 border-slate-200 pl-4">
                <Ramas
                  nodos={nodo.children}
                  expandidos={expandidos}
                  onAlternar={onAlternar}
                  onVerDetalle={onVerDetalle}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function OrganigramaTreeView({ areas, onVerDetalle }: OrganigramaTreeViewProps) {
  const arbol = useMemo(() => construirArbol(areas), [areas]);

  const [expandidos, setExpandidos] = useState<Set<string>>(
    () => new Set(areas.map((area) => area.ruta)),
  );

  function alternarRuta(ruta: string) {
    setExpandidos((actuales) => {
      const nuevo = new Set(actuales);
      if (nuevo.has(ruta)) nuevo.delete(ruta);
      else nuevo.add(ruta);
      return nuevo;
    });
  }

  if (areas.length === 0) {
    return (
      <div
        role="status"
        className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 p-8 text-center text-sm text-slate-500"
      >
        <p className="font-semibold text-slate-700">No hay áreas registradas en el organigrama institucional.</p>
        <p className="mt-1 text-xs text-slate-500">
          El catálogo de unidades orgánicas de la base de datos se encuentra vacío.
        </p>
      </div>
    );
  }

  return <Ramas nodos={arbol} expandidos={expandidos} onAlternar={alternarRuta} onVerDetalle={onVerDetalle} />;
}