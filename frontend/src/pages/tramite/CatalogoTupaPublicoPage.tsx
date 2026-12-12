import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search, ArrowRight, FileText } from "lucide-react";
import { useCatalogoTupa2026 } from "../../hooks/useCatalogoTupa";

export default function CatalogoTupaPublicoPage() {
  const { data: catalogo = [], isLoading, isError, refetch } = useCatalogoTupa2026();
  const [busqueda, setBusqueda] = useState("");
  const [rubroActivo, setRubroActivo] = useState("Todos");

  const rubros = useMemo(
    () => ["Todos", ...Array.from(new Set(catalogo.map((item) => item.rubro)))],
    [catalogo],
  );

  const filtrados = useMemo(() => {
    const norm = (v: string) =>
      v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const q = norm(busqueda.trim());
    return catalogo.filter((item) => {
      if (rubroActivo !== "Todos" && item.rubro !== rubroActivo) return false;
      if (!q) return true;
      return norm(
        `${item.codigoInterno} ${item.numeroVisible} ${item.nombre} ${item.rubro} ${item.costoFuente}`,
      ).includes(q);
    });
  }, [catalogo, busqueda, rubroActivo]);

  return (
    <main className="min-h-screen flex-1 bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <nav className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500">
            <Link to="/" className="hover:text-[#004D9E]">
              Inicio
            </Link>
            <span>/</span>
            <span className="text-slate-800">Catálogo TUPA 2026</span>
          </nav>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#004D9E]">
                Transparencia y Servicios Institucionales
              </p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
                Catálogo Oficial de Procedimientos TUPA 2026
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Consulta los {catalogo.length || 72} procedimientos, códigos canónicos, rubros y tarifas vigentes del IESTP Público «Suiza».
              </p>
            </div>
            <Link
              to="/tramite"
              className="inline-flex items-center gap-2 rounded-lg bg-[#004D9E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#003B7A] transition whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              <span>Iniciar Trámite</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-5">
        <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:grid-cols-[1fr_280px]">
          <label className="block text-xs font-semibold text-slate-700">
            Buscar procedimiento o código
            <div className="relative mt-1.5">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Ej. Certificado de estudios, SUZ26-035, Constancia..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm font-normal text-slate-900 focus:border-[#004D9E] focus:outline-none"
              />
            </div>
          </label>
          <label className="block text-xs font-semibold text-slate-700">
            Filtrar por rubro
            <select
              value={rubroActivo}
              onChange={(e) => setRubroActivo(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 focus:border-[#004D9E] focus:outline-none"
            >
              {rubros.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        </div>

        {isLoading && (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
            Consultando catálogo oficial TUPA 2026…
          </div>
        )}

        {isError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-center justify-between">
            <span>No se pudo cargar el catálogo TUPA en este momento.</span>
            <button type="button" onClick={() => void refetch()} className="font-semibold underline cursor-pointer">
              Reintentar
            </button>
          </div>
        )}

        {!isLoading && !isError && (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <span>Mostrando <strong>{filtrados.length}</strong> procedimientos</span>
              <span>IESTP «Suiza» — Pucallpa</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Código TUPA</th>
                    <th className="px-4 py-3">Procedimiento</th>
                    <th className="px-4 py-3">Rubro</th>
                    <th className="px-4 py-3">Derecho / Tarifa</th>
                    <th className="px-4 py-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtrados.map((item) => (
                    <tr key={item.codigoInterno} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-mono text-xs font-bold text-[#004D9E] whitespace-nowrap">
                        {item.codigoInterno}
                        <span className="ml-1.5 font-normal text-slate-500">(Ítem {item.numeroVisible})</span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {item.nombre}
                        {item.detallesTarifa.length > 0 && (
                          <p className="mt-0.5 text-xs text-slate-500">
                            {item.detallesTarifa.join(" · ")}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{item.rubro}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                        {item.costoFuente}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Link
                          to={`/tramite?tupa=${encodeURIComponent(item.codigoInterno)}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-[#004D9E] hover:text-[#004D9E] transition"
                        >
                          Solicitar
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {filtrados.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                        No se encontraron procedimientos para los criterios ingresados.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
