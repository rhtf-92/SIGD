import { useEffect, useState } from "react";
import { apiClient } from "../../api/client";

interface EventoPago {
  estadoAnterior: string | null;
  estadoNuevo: string;
  motivo: string | null;
  registroOficialReferencia: string | null;
  ocurridoEn: string;
}

interface Props {
  pagoId: string;
  onCerrar: () => void;
}

function fechaHora(valor: string): string {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? valor : new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeStyle: "short" }).format(fecha);
}

export default function PagoHistorialDialog({ pagoId, onCerrar }: Props) {
  const [eventos, setEventos] = useState<EventoPago[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let activo = true;
    void apiClient.get<{ eventos: EventoPago[] }>(`/api/v1/tesoreria/admin/pagos/${pagoId}/eventos`)
      .then(({ data }) => { if (activo) setEventos(data.eventos); })
      .catch(() => { if (activo) setError("No se pudo cargar el historial de este pago."); })
      .finally(() => { if (activo) setCargando(false); });
    return () => { activo = false; };
  }, [pagoId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCerrar(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="historial-pago-heading" className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="historial-pago-heading" className="text-xl font-black text-slate-950">Historial del pago</h2>
            <p className="mt-1 text-sm text-slate-500">Trazabilidad de estados y observaciones</p>
          </div>
          <button type="button" onClick={onCerrar} aria-label="Cerrar historial" className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700">Cerrar</button>
        </div>
        {cargando && <p role="status" className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Cargando historial…</p>}
        {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {!cargando && !error && (
          <ol className="mt-5 space-y-3">
            {eventos.map((evento, index) => (
              <li key={`${evento.ocurridoEn}-${index}`} className="border-l-2 border-blue-200 pl-4">
                <p className="font-bold text-slate-900">{evento.estadoAnterior ? `${evento.estadoAnterior.replaceAll("_", " ")} → ` : ""}{evento.estadoNuevo.replaceAll("_", " ")}</p>
                <p className="text-xs text-slate-500">{fechaHora(evento.ocurridoEn)}</p>
                {evento.motivo && <p className="mt-1 text-sm text-slate-700">{evento.motivo}</p>}
                {evento.registroOficialReferencia && <p className="mt-1 text-sm text-emerald-800"><strong>Registro oficial conciliado:</strong> {evento.registroOficialReferencia}</p>}
              </li>
            ))}
            {eventos.length === 0 && <li className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Sin eventos registrados.</li>}
          </ol>
        )}
      </section>
    </div>
  );
}
