import { useEffect, useState } from "react";
import { apiClient } from "../../api/client";

type EstadoPagoPublico = "PENDIENTE_VALIDACION" | "VERIFICADO" | "RECHAZADO" | "ANULADO";

interface PagoPublico {
  codigo: string;
  concepto: string;
  estado: EstadoPagoPublico;
  actualizadoEn: string;
}

const ETIQUETAS: Record<EstadoPagoPublico, string> = {
  PENDIENTE_VALIDACION: "En validación por Tesorería",
  VERIFICADO: "Validado por Tesorería",
  RECHAZADO: "Observado por Tesorería",
  ANULADO: "Anulado",
};

interface Props {
  cut?: string;
}

export default function PagoResultadoPublico({ cut }: Props) {
  const [consulta, setConsulta] = useState<{
    cut: string;
    pagos: PagoPublico[];
    error: string;
  } | null>(null);
  const cutNormalizado = cut?.trim().toUpperCase() ?? "";
  const cutValido = /^EXP-\d{4}-\d{6}$/.test(cutNormalizado);

  useEffect(() => {
    if (!cutValido) return;

    let activo = true;
    void apiClient.get<{ pagos: PagoPublico[] }>(`/api/v1/tesoreria/resultado/${encodeURIComponent(cutNormalizado)}`)
      .then(({ data }) => { if (activo) setConsulta({ cut: cutNormalizado, pagos: data.pagos, error: "" }); })
      .catch(() => {
        if (activo) setConsulta({ cut: cutNormalizado, pagos: [], error: "No se pudo consultar el resultado de Tesorería en este momento." });
      });
    return () => { activo = false; };
  }, [cutNormalizado, cutValido]);

  if (!cutValido) return null;
  const resultado = consulta?.cut === cutNormalizado ? consulta : null;
  const cargando = !resultado;
  const pagos = resultado?.pagos ?? [];
  const error = resultado?.error ?? "";

  return (
    <section className="mt-6 rounded-2xl border border-cyan-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="resultado-pago-publico">
      <h2 id="resultado-pago-publico" className="text-lg font-bold text-slate-900">Resultado de Tesorería</h2>
      <p className="mt-1 text-sm leading-6 text-slate-600">Consulta el estado de validación de pagos asociados a este CUT. Por privacidad, esta consulta no muestra importes ni números de operación.</p>
      {cargando && <p role="status" className="mt-4 text-sm text-slate-600">Consultando…</p>}
      {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!cargando && !error && pagos.length === 0 && <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">No hay pagos vinculados a este CUT.</p>}
      {pagos.length > 0 && (
        <ul className="mt-4 space-y-3">
          {pagos.map((pago, index) => (
            <li key={`${pago.codigo}-${pago.estado}-${index}`} className="flex flex-col gap-1 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-blue-800">{pago.codigo}</p>
                <p className="mt-1 font-semibold text-slate-900">{pago.concepto}</p>
                <p className="mt-1 text-xs text-slate-500">Actualizado: {new Date(pago.actualizadoEn).toLocaleString("es-PE")}</p>
              </div>
              <span className="w-fit rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-sm font-bold text-cyan-900">{ETIQUETAS[pago.estado]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
