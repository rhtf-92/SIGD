import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { apiClient } from "../api/client";

type SeccionTarifa = "ACADEMICO" | "PRODUCTIVO" | "BIENES";
type ModoImporte = "FIJO" | "CONTRACTUAL" | "REVISION";

interface TarifaPublica {
  id: string;
  codigo: string;
  variante: string;
  seccion: SeccionTarifa;
  concepto: string;
  unidad: string;
  montoUnitario: string | null;
  modoImporte: ModoImporte;
  observacion: string | null;
}

interface TarifarioResponse {
  version: string;
  fuente: string;
  tarifas: TarifaPublica[];
}

const SECCIONES: Array<{ id: SeccionTarifa | "TODAS"; etiqueta: string }> = [
  { id: "TODAS", etiqueta: "Todos" },
  { id: "ACADEMICO", etiqueta: "Servicios académicos" },
  { id: "PRODUCTIVO", etiqueta: "Servicios productivos" },
  { id: "BIENES", etiqueta: "Bienes y servicios" },
];

const ETIQUETAS_MODO: Record<ModoImporte, string> = {
  FIJO: "Importe TUPA",
  CONTRACTUAL: "Según contrato",
  REVISION: "Pendiente de validación",
};

function formatoSoles(importe: string): string {
  return new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(Number(importe));
}

export default function TarifarioTupaPage() {
  const [tarifario, setTarifario] = useState<TarifarioResponse | null>(null);
  const [seccion, setSeccion] = useState<SeccionTarifa | "TODAS">("TODAS");
  const [busqueda, setBusqueda] = useState("");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let activo = true;
    void apiClient.get<TarifarioResponse>("/api/v1/tesoreria/tarifario")
      .then(({ data }) => { if (activo) setTarifario(data); })
      .catch(() => { if (activo) setError("No se pudo cargar el tarifario. Intenta nuevamente en unos minutos."); })
      .finally(() => { if (activo) setCargando(false); });
    return () => { activo = false; };
  }, []);

  const tarifasVisibles = useMemo(() => {
    const consulta = busqueda.trim().toLocaleLowerCase("es-PE");
    return (tarifario?.tarifas ?? []).filter((tarifa) => {
      const coincideSeccion = seccion === "TODAS" || tarifa.seccion === seccion;
      const texto = `${tarifa.codigo} ${tarifa.variante} ${tarifa.concepto} ${tarifa.unidad}`.toLocaleLowerCase("es-PE");
      return coincideSeccion && (!consulta || texto.includes(consulta));
    });
  }, [busqueda, seccion, tarifario]);

  return (
    <main className="mx-auto min-h-[70vh] max-w-7xl px-5 py-10 sm:px-8">
      <header className="mb-8 rounded-3xl bg-gradient-to-br from-slate-950 via-blue-950 to-cyan-900 px-6 py-8 text-white shadow-xl sm:px-10 sm:py-10">
        <p className="text-sm font-bold uppercase tracking-[0.16em] text-cyan-200">IESTP “Suiza” · Transparencia</p>
        <h1 className="mt-3 text-3xl font-black sm:text-4xl">Tarifario institucional TUPA</h1>
        <p className="mt-3 max-w-3xl text-base leading-7 text-blue-100">
          Consulta los importes registrados para trámites, servicios académicos y bienes. Los códigos ACA, PRO y BIE son referencias internas del sistema.
        </p>
        <span className="mt-5 inline-flex rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-semibold text-cyan-100">
          Versión {tarifario?.version ?? "TUPA-2026"}
        </span>
      </header>

      <aside className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        <strong>Antes de pagar:</strong> confirma el concepto, el importe y el medio de pago autorizado con Tesorería. Los conceptos que requieren revisión se muestran sin monto para evitar cobros con importes contradictorios.
      </aside>

      <section aria-label="Buscar en el tarifario" className="mb-6 flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-md">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <label htmlFor="buscar-tarifa" className="sr-only">Buscar por concepto o código</label>
          <input
            id="buscar-tarifa"
            value={busqueda}
            onChange={(event) => setBusqueda(event.target.value)}
            placeholder="Buscar concepto o código…"
            className="w-full rounded-xl border border-slate-300 py-2.5 pl-10 pr-3 text-base outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
          />
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Filtrar por sección">
          {SECCIONES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={seccion === item.id}
              onClick={() => setSeccion(item.id)}
              className={`rounded-full px-3.5 py-2 text-sm font-semibold transition ${seccion === item.id ? "bg-blue-800 text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
            >
              {item.etiqueta}
            </button>
          ))}
        </div>
      </section>

      {cargando && <p role="status" className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-blue-900">Cargando tarifario institucional…</p>}
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}
      {!cargando && !error && tarifasVisibles.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">No hay conceptos que coincidan con la búsqueda.</p>
      )}

      {!cargando && !error && tarifasVisibles.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tarifasVisibles.map((tarifa) => (
            <article key={tarifa.id} className="flex min-h-40 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-blue-700">{tarifa.codigo}{tarifa.variante ? ` · ${tarifa.variante.replaceAll("_", " ")}` : ""}</span>
                  <h2 className="mt-1.5 text-lg font-bold leading-6 text-slate-900">{tarifa.concepto}</h2>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${tarifa.modoImporte === "FIJO" ? "bg-emerald-50 text-emerald-800" : tarifa.modoImporte === "CONTRACTUAL" ? "bg-blue-50 text-blue-800" : "bg-amber-100 text-amber-900"}`}>
                  {ETIQUETAS_MODO[tarifa.modoImporte]}
                </span>
              </div>
              <div className="mt-auto flex items-end justify-between gap-3 pt-5">
                <p className="text-sm text-slate-500">Por {tarifa.unidad}</p>
                <p className="text-xl font-extrabold text-slate-900">
                  {tarifa.modoImporte === "FIJO" && tarifa.montoUnitario
                    ? formatoSoles(tarifa.montoUnitario)
                    : tarifa.modoImporte === "CONTRACTUAL" ? "A pactar" : "No disponible"}
                </p>
              </div>
              {tarifa.observacion && <p className="mt-3 text-sm leading-5 text-amber-900">{tarifa.observacion}</p>}
            </article>
          ))}
        </div>
      )}

      <footer className="mt-8 border-t border-slate-200 pt-4 text-sm text-slate-500">
        Fuente registrada: {tarifario?.fuente ?? "TUPA institucional 2026"}. La disponibilidad de medios de pago y la confirmación de una operación se realiza directamente por Tesorería.
      </footer>
    </main>
  );
}
