import { useMemo, useState } from "react";
import { Building2, ChevronDown, ChevronRight, FileCheck2, Search, ShieldCheck, UserCheck, Users } from "lucide-react";
import type { UnidadOrganicaDetalleItem } from "../../../services/rbacAdminService";

interface OrganigramaInstitucionalPanelProps {
  unidades: UnidadOrganicaDetalleItem[];
  cargando: boolean;
}

interface NodoArbol extends UnidadOrganicaDetalleItem {
  hijos: NodoArbol[];
}

export default function OrganigramaInstitucionalPanel({
  unidades,
  cargando,
}: OrganigramaInstitucionalPanelProps) {
  const [busqueda, setBusqueda] = useState("");
  const [expandidos, setExpandidos] = useState<Set<string>>(() => new Set());
  const [unidadSeleccionadaId, setUnidadSeleccionadaId] = useState<string | null>(null);

  const textoFiltro = busqueda.trim().toLowerCase();

  const raices = useMemo<NodoArbol[]>(() => {
    const mapa = new Map<string, NodoArbol>();
    for (const u of unidades) {
      mapa.set(u.areaId, { ...u, hijos: [] });
    }
    const roots: NodoArbol[] = [];
    for (const u of unidades) {
      const nodo = mapa.get(u.areaId)!;
      if (u.areaPadreId && mapa.has(u.areaPadreId)) {
        mapa.get(u.areaPadreId)!.hijos.push(nodo);
      } else {
        roots.push(nodo);
      }
    }
    return roots;
  }, [unidades]);

  const idsExpandidosEfectivos = useMemo(() => {
    if (expandidos.size > 0 || textoFiltro.length > 0) {
      if (textoFiltro.length > 0) {
        return new Set(unidades.map((u) => u.areaId));
      }
      return expandidos;
    }
    return new Set(unidades.filter((u) => u.nivel <= 2).map((u) => u.areaId));
  }, [expandidos, textoFiltro, unidades]);

  const unidadSeleccionada = useMemo(() => {
    if (unidadSeleccionadaId) {
      return unidades.find((u) => u.areaId === unidadSeleccionadaId) ?? unidades[0] ?? null;
    }
    return unidades[0] ?? null;
  }, [unidadSeleccionadaId, unidades]);

  const toggleNodo = (areaId: string) => {
    setExpandidos((prev) => {
      const next = new Set(prev.size > 0 ? prev : unidades.filter((u) => u.nivel <= 2).map((u) => u.areaId));
      if (next.has(areaId)) next.delete(areaId);
      else next.add(areaId);
      return next;
    });
  };

  const coincideSubarbol = (nodo: NodoArbol): boolean => {
    if (!textoFiltro) return true;
    if (
      nodo.nombre.toLowerCase().includes(textoFiltro) ||
      nodo.codigo.toLowerCase().includes(textoFiltro) ||
      nodo.tipoUnidad.toLowerCase().includes(textoFiltro)
    ) {
      return true;
    }
    return nodo.hijos.some(coincideSubarbol);
  };

  const renderNodo = (nodo: NodoArbol, profundidad = 0) => {
    if (!coincideSubarbol(nodo)) return null;
    const tieneHijos = nodo.hijos.length > 0;
    const estaExpandido = idsExpandidosEfectivos.has(nodo.areaId);
    const seleccionado = unidadSeleccionada?.areaId === nodo.areaId;

    return (
      <li key={nodo.areaId} className="select-none">
        <div
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm transition ${
            seleccionado
              ? "bg-blue-50 text-blue-900 ring-1 ring-blue-300"
              : "text-slate-700 hover:bg-slate-100"
          }`}
          style={{ paddingLeft: `${profundidad * 16 + 10}px` }}
        >
          {tieneHijos ? (
            <button
              type="button"
              onClick={() => toggleNodo(nodo.areaId)}
              aria-label={estaExpandido ? `Contraer ${nodo.nombre}` : `Expandir ${nodo.nombre}`}
              className="rounded p-0.5 text-slate-500 hover:bg-slate-200"
            >
              {estaExpandido ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          ) : (
            <span className="inline-block w-5 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => setUnidadSeleccionadaId(nodo.areaId)}
            className="flex flex-1 items-center justify-between gap-2 text-left"
          >
            <span className="min-w-0">
              <span className="mr-2 inline-block rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                {nodo.codigo}
              </span>
              <span className="font-medium break-words">{nodo.nombre}</span>
            </span>
            <span className="shrink-0 text-[11px] text-slate-500">
              {nodo.personalAsignado.length}p · {nodo.perfilesVigentes.length}pf
            </span>
          </button>
        </div>

        {tieneHijos && estaExpandido && (
          <ul className="mt-0.5 space-y-0.5">{nodo.hijos.map((h) => renderNodo(h, profundidad + 1))}</ul>
        )}
      </li>
    );
  };

  if (cargando) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Cargando árbol institucional de OrganiCore...
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Árbol izquierdo */}
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">Árbol Institucional ({unidades.length} unidades)</h2>
            <p className="text-xs text-slate-500">
              Solo lectura jerárquica sobre OrganiCore. La jerarquía no concede firma automática.
            </p>
          </div>
          <div className="flex gap-1 text-xs">
            <button
              type="button"
              onClick={() => setExpandidos(new Set(unidades.map((u) => u.areaId)))}
              className="rounded border border-slate-200 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Expandir
            </button>
            <button
              type="button"
              onClick={() => setExpandidos(new Set())}
              className="rounded border border-slate-200 px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
            >
              Contraer
            </button>
          </div>
        </div>

        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar unidad, sigla o tipo..."
            aria-label="Buscar unidad en árbol organizacional"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-600"
          />
        </div>

        <ul className="max-h-[540px] space-y-1 overflow-y-auto pr-1" role="tree">
          {raices.map((r) => renderNodo(r, 0))}
        </ul>
      </section>

      {/* Detalle derecho de la unidad */}
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
        {!unidadSeleccionada ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Seleccione una unidad del árbol organizacional para consultar su detalle.
          </p>
        ) : (
          <div className="space-y-5">
            <header className="border-b border-slate-100 pb-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2.5 py-1 font-mono text-xs font-bold text-blue-800">
                  <Building2 className="h-3.5 w-3.5" />
                  {unidadSeleccionada.codigo}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  {unidadSeleccionada.tipoUnidad} · Nivel {unidadSeleccionada.nivel}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    unidadSeleccionada.vigente ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                  }`}
                >
                  {unidadSeleccionada.vigente ? "Vigente" : "Inactiva"}
                </span>
              </div>
              <h3 className="mt-2 text-lg font-bold text-slate-900">{unidadSeleccionada.nombre}</h3>
              <p className="mt-1 text-xs text-slate-600">
                Área superior:{" "}
                <strong>
                  {unidadSeleccionada.areaPadreNombre
                    ? `${unidadSeleccionada.areaPadreCodigo} — ${unidadSeleccionada.areaPadreNombre}`
                    : "Raíz institucional"}
                </strong>{" "}
                · Path ltree: <code className="rounded bg-slate-100 px-1.5 py-0.5">{unidadSeleccionada.path}</code>
              </p>
            </header>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <UserCheck className="h-4 w-4 text-blue-700" />
                  Cargo / Jefatura
                </h4>
                {unidadSeleccionada.cargosJefatura.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin jefatura o cargo directivo asignado actualmente.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {unidadSeleccionada.cargosJefatura.map((j, idx) => (
                      <li key={`${j.cargoCodigo}-${idx}`} className="rounded-lg bg-white p-2 border border-slate-200">
                        <p className="font-semibold text-slate-900">{j.titularNombre}</p>
                        <p className="text-slate-600">
                          {j.cargoNombre} ({j.cargoCodigo})
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <FileCheck2 className="h-4 w-4 text-emerald-700" />
                  Competencias Documentales
                </h4>
                <div className="space-y-1.5 text-xs text-slate-700">
                  <p>
                    Sigla documental:{" "}
                    <strong>{unidadSeleccionada.competenciasDocumentales.siglaDocumental || "No configurada"}</strong>{" "}
                    {unidadSeleccionada.competenciasDocumentales.siglaDocumental && (
                      <span
                        className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          unidadSeleccionada.competenciasDocumentales.siglaAprobadaOficial
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {unidadSeleccionada.competenciasDocumentales.siglaAprobadaOficial
                          ? "Aprobada oficial"
                          : "Pendiente aprobación"}
                      </span>
                    )}
                  </p>
                  <p>
                    Políticas M61 activas:{" "}
                    <strong>{unidadSeleccionada.competenciasDocumentales.politicasActivasCount}</strong>
                  </p>
                  <p>
                    Facultades de despacho:{" "}
                    <strong>{unidadSeleccionada.competenciasDocumentales.facultadesDespacho.length}</strong>
                  </p>
                  {unidadSeleccionada.competenciasDocumentales.facultadesDespacho.map((f, i) => (
                    <p key={`${f.usuarioId}-${i}`} className="rounded bg-white px-2 py-1 border border-slate-200">
                      {f.nombreCompleto} · {f.tipoResolucion || "DESPACHO"}
                    </p>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <Users className="h-4 w-4 text-slate-600" />
                  Personal asignado ({unidadSeleccionada.personalAsignado.length})
                </h4>
                {unidadSeleccionada.personalAsignado.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin asignaciones personales activas en esta unidad.</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {unidadSeleccionada.personalAsignado.map((p) => (
                      <div key={p.idAsignacion} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                        <p className="font-semibold text-slate-900">{p.nombreCompleto}</p>
                        <p className="text-slate-600">
                          {p.cargoNombre} ({p.cargoCodigo})
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <ShieldCheck className="h-4 w-4 text-blue-700" />
                  Perfiles vigentes en la unidad ({unidadSeleccionada.perfilesVigentes.length})
                </h4>
                {unidadSeleccionada.perfilesVigentes.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin asignaciones de perfiles operativos directamente en esta unidad.</p>
                ) : (
                  <div className="space-y-1.5">
                    {unidadSeleccionada.perfilesVigentes.map((pf) => (
                      <div
                        key={pf.idAsignacionPerfil}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">{pf.usuarioNombre}</span>
                          <span className="ml-2 text-slate-600">{pf.perfilNombre}</span>
                        </div>
                        <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-800">
                          {pf.perfilCodigo} · {pf.scope}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-700">
                  Encargaturas activas ({unidadSeleccionada.encargaturasActivas.length})
                </h4>
                {unidadSeleccionada.encargaturasActivas.length === 0 ? (
                  <p className="text-xs text-slate-500">No hay encargaturas o suplencias activas.</p>
                ) : (
                  <div className="space-y-1.5">
                    {unidadSeleccionada.encargaturasActivas.map((e) => (
                      <div key={e.idResponsabilidad} className="rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs">
                        <p className="font-semibold text-slate-900">
                          {e.tipoResponsabilidad}: {e.encargadoNombre} ({e.cargoNombre})
                        </p>
                        <p className="text-slate-600">
                          Vigencia: {new Date(e.vigenteDesde).toLocaleDateString("es-PE")} →{" "}
                          {e.vigenteHasta ? new Date(e.vigenteHasta).toLocaleDateString("es-PE") : "Sin fecha fin"}
                          {e.numeroDocumentoSustento ? ` · Sustento: ${e.numeroDocumentoSustento}` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
