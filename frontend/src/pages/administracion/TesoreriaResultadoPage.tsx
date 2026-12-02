import { useState, type FormEvent } from "react";
import { SearchCheck } from "lucide-react";
import { apiClient } from "../../api/client";
import AdminSidebarNav from "../../components/admin/AdminSidebarNav";
import { ApiHttpError } from "../../types/api";

type EstadoPago = "PENDIENTE_VALIDACION" | "VERIFICADO" | "RECHAZADO" | "ANULADO";

interface PagoResultado {
  cut: string;
  codigo: string;
  concepto: string;
  estado: EstadoPago;
  actualizadoEn: string;
}

interface ResultadoResponse {
  cut: string;
  pagos: PagoResultado[];
}

const ETIQUETAS_ESTADO: Record<EstadoPago, string> = {
  PENDIENTE_VALIDACION: "Pendiente de validación",
  VERIFICADO: "Validado por Tesorería",
  RECHAZADO: "Observado por Tesorería",
  ANULADO: "Anulado",
};

const COLORES_ESTADO: Record<EstadoPago, string> = {
  PENDIENTE_VALIDACION: "border-amber-200 bg-amber-50 text-amber-900",
  VERIFICADO: "border-emerald-200 bg-emerald-50 text-emerald-800",
  RECHAZADO: "border-red-200 bg-red-50 text-red-800",
  ANULADO: "border-slate-300 bg-slate-100 text-slate-700",
};

function mensajeError(error: unknown): string {
  if (error instanceof ApiHttpError) return error.problemDetails.detail || "No se pudo consultar el resultado.";
  if (error instanceof Error) return error.message;
  return "No se pudo consultar el resultado.";
}

export default function TesoreriaResultadoPage() {
  const [cut, setCut] = useState("");
  const [resultado, setResultado] = useState<ResultadoResponse | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");

  async function consultar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cutLimpio = cut.trim().toUpperCase();
    if (!/^EXP-\d{4}-\d{6}$/.test(cutLimpio)) {
      setError("Ingrese un CUT con el formato EXP-AAAA-NNNNNN.");
      setResultado(null);
      return;
    }
    setCargando(true);
    setError("");
    setResultado(null);
    try {
      const { data } = await apiClient.get<ResultadoResponse>(
        `/api/v1/tesoreria/admin/resultado/${encodeURIComponent(cutLimpio)}`,
      );
      setResultado(data);
    } catch (causa) {
      setError(mensajeError(causa));
    } finally {
      setCargando(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-slate-100 text-slate-900">
      <AdminSidebarNav />
      <main className="min-w-0 flex-1 p-5 sm:p-8">
        <header className="mx-auto max-w-4xl">
          <p className="text-sm font-semibold uppercase tracking-wide text-blue-700">Tesorería · Consulta interna</p>
          <h1 className="mt-1 text-3xl font-black text-slate-950">Resultado de validación</h1>
          <p className="mt-2 max-w-2xl text-slate-600">
            Consulte por CUT si Tesorería validó, observó o aún revisa el comprobante. Esta vista no permite modificar pagos y no muestra datos del pagador ni referencias de operación.
          </p>
        </header>

        <section className="mx-auto mt-7 max-w-4xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7" aria-label="Consultar pagos por CUT">
          <form onSubmit={(event) => void consultar(event)} className="flex flex-col gap-3 sm:flex-row">
            <label className="min-w-0 flex-1">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Código Único de Trámite (CUT)</span>
              <input
                required
                value={cut}
                onChange={(event) => setCut(event.target.value.toUpperCase())}
                maxLength={15}
                autoComplete="off"
                placeholder="EXP-2026-000123"
                className="w-full rounded-lg border border-slate-300 px-4 py-3 font-mono text-base focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </label>
            <button type="submit" disabled={cargando} className="mt-auto inline-flex items-center justify-center gap-2 rounded-lg bg-blue-800 px-5 py-3 font-bold text-white transition hover:bg-blue-900 disabled:cursor-wait disabled:opacity-60">
              <SearchCheck className="h-5 w-5" aria-hidden="true" />
              {cargando ? "Consultando…" : "Consultar"}
            </button>
          </form>

          {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          {resultado && (
            <div className="mt-6" aria-live="polite">
              <h2 className="text-lg font-bold">Trámite {resultado.cut}</h2>
              {resultado.pagos.length === 0 ? (
                <p className="mt-3 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">No hay validaciones de Tesorería registradas para este CUT.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {resultado.pagos.map((pago, index) => (
                    <li key={`${pago.codigo}-${pago.actualizadoEn}-${index}`} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wide text-blue-800">{pago.codigo}</p>
                          <h3 className="mt-1 font-semibold text-slate-900">{pago.concepto}</h3>
                        </div>
                        <span className={`inline-flex w-fit rounded-full border px-3 py-1 text-sm font-semibold ${COLORES_ESTADO[pago.estado]}`}>
                          {ETIQUETAS_ESTADO[pago.estado]}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
