import { useEffect, useState } from "react";
import { apiClient } from "../../api/client";

interface ActuacionTesoreria {
  movimientoId: string;
  secuencia: string;
  fechaHora: string;
  estadoAnterior: string;
  evento: string;
  estadoNuevo: string;
  areaDestinoId: string | null;
  datosAsociados: Record<string, unknown>;
  tipoActuacion: "NORMAL" | "COMPENSATORIA";
}

interface Props {
  expedienteId: string;
  cut: string;
  onCerrar: () => void;
}

function fechaHora(valor: string): string {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? valor : new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeStyle: "short" }).format(fecha);
}

function textoMovimiento(actuacion: ActuacionTesoreria): string | null {
  const motivo = actuacion.datosAsociados.motivo;
  return typeof motivo === "string" ? motivo : null;
}

export default function HistorialExpedienteTesoreriaDialog({ expedienteId, cut, onCerrar }: Props) {
  const [actuaciones, setActuaciones] = useState<ActuacionTesoreria[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let activo = true;
    void apiClient.get<{ actuaciones: ActuacionTesoreria[] }>(`/api/v1/tesoreria/admin/expedientes/${expedienteId}/trazabilidad`)
      .then(({ data }) => { if (activo) setActuaciones(data.actuaciones); })
      .catch(() => { if (activo) setError("No se pudo cargar el historial documental de este expediente."); })
      .finally(() => { if (activo) setCargando(false); });
    return () => { activo = false; };
  }, [expedienteId]);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCerrar(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="tesoreria-trazabilidad-heading" className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Hoja de ruta institucional</p>
            <h2 id="tesoreria-trazabilidad-heading" className="mt-1 text-xl font-black text-[#123746]">Historial del expediente</h2>
            <p className="mt-1 font-mono text-sm text-slate-600">{cut}</p>
          </div>
          <button type="button" onClick={onCerrar} aria-label="Cerrar historial" className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700">Cerrar</button>
        </div>
        {cargando && <p role="status" className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Cargando movimientos…</p>}
        {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {!cargando && !error && (
          <ol className="mt-5 space-y-3">
            {actuaciones.map((actuacion) => (
              <li key={actuacion.movimientoId} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#123746]">{actuacion.evento.replaceAll("_", " ")}</p>
                    <p className="mt-1 text-sm text-slate-700">{actuacion.estadoAnterior.replaceAll("_", " ")} → {actuacion.estadoNuevo.replaceAll("_", " ")}</p>
                  </div>
                  <time dateTime={actuacion.fechaHora} className="text-xs text-slate-500">{fechaHora(actuacion.fechaHora)}</time>
                </div>
                {textoMovimiento(actuacion) && <p className="mt-2 text-sm leading-5 text-slate-600">{textoMovimiento(actuacion)}</p>}
                <p className="mt-2 text-xs text-slate-500">Movimiento {actuacion.secuencia} · {actuacion.tipoActuacion === "COMPENSATORIA" ? "Compensatorio" : "Historial inmutable"}</p>
              </li>
            ))}
            {actuaciones.length === 0 && <li className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Este expediente no registra movimientos todavía.</li>}
          </ol>
        )}
      </section>
    </div>
  );
}
