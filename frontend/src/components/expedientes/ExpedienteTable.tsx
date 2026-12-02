import { Check, Copy, Eye, FileText, Inbox } from "lucide-react";
import { useState } from "react";
import type { Resumen, Sla } from "../../pages/expedientes/rutadoc/rutadoc.dto";
import { esEstadoSlaTerminal } from "../../pages/expedientes/rutadoc/rutadoc.summary";
import { FechaRutaDoc } from "../../pages/expedientes/rutadoc/RutaDocEstado";
import { obtenerInfoArea } from "../../utils/areaPresentacion";

const etiquetasSla: Record<Sla["estado"], string> = {
  VERDE: "En plazo",
  AMARILLO: "Por vencer",
  ROJO: "Vencido",
};

const clasesSla: Record<Sla["estado"], string> = {
  VERDE: "border-emerald-200 bg-emerald-50 text-emerald-800",
  AMARILLO: "border-amber-200 bg-amber-50 text-amber-900",
  ROJO: "border-rose-200 bg-rose-50 text-rose-800",
};

export default function ExpedienteTable({
  expedientes,
  onVerExpediente,
  estadosSla,
  slaPendiente,
}: {
  expedientes: Resumen[];
  onVerExpediente: (expediente: Resumen) => void;
  estadosSla: ReadonlyMap<string, Sla["estado"]>;
  slaPendiente: boolean;
}) {
  const [copiado, setCopiado] = useState<string | null>(null);

  const copiarCut = async (cut: string) => {
    try {
      await navigator.clipboard.writeText(cut);
      setCopiado(cut);
      window.setTimeout(() => setCopiado((actual) => actual === cut ? null : actual), 1600);
    } catch {
      setCopiado(null);
    }
  };

  if (!expedientes.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center sm:p-12">
        <Inbox aria-hidden="true" className="mx-auto mb-3.5 h-7 w-7 text-slate-400" />
        <p className="text-sm font-semibold text-slate-800">
          No hay expedientes con los filtros aplicados.
        </p>
      </div>
    );
  }

  const expedientesOrdenados = [...expedientes].sort((a, b) =>
    a.cut.localeCompare(b.cut, undefined, { numeric: true, sensitivity: "base" }),
  );

  return (
    <div
      role="region"
      aria-label="Tabla de expedientes, desplazamiento horizontal"
      tabIndex={0}
      className="max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
    >
      <table className="w-full min-w-[56rem] table-fixed text-left text-xs sm:text-sm [&_td]:break-words [&_td]:px-4 [&_td]:py-3 [&_td]:align-top">
        <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-600">
          <tr>
            {["CUT / Identificador", "Asunto", "Estado", "Estado SLA", "Área actual", "Radicación", "Detalle"].map((t) => (
              <th scope="col" key={t} className="px-4 py-3">{t}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {expedientesOrdenados.map((e) => {
            const area = obtenerInfoArea(e.areaActualId, e.areaActualNombre);
            const estadoSla = estadosSla.get(e.idExpediente);
            const terminal = esEstadoSlaTerminal(e.estadoActual);
            const estadoSlaEtiqueta = terminal
              ? "No aplica"
              : estadoSla
                ? etiquetasSla[estadoSla]
                : slaPendiente
                  ? "Calculando…"
                  : "No disponible";
            const estadoClase = e.estadoActual === "EN_REVISION"
              ? "border-blue-200 bg-blue-50 text-blue-800"
              : "border-slate-200 bg-slate-50 text-slate-700";

            return (
              <tr key={e.idExpediente} className="transition hover:bg-blue-50/30">
                <td className="font-mono font-bold text-blue-950">
                  <span className="inline-flex items-center gap-1.5">
                    <FileText aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-blue-800" />
                    {e.cut}
                    <button
                      type="button"
                      onClick={() => void copiarCut(e.cut)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700"
                      aria-label={`Copiar código ${e.cut}`}
                      title={`Copiar ${e.cut}`}
                    >
                      {copiado === e.cut ? <Check aria-hidden="true" className="h-3 w-3" /> : <Copy aria-hidden="true" className="h-3 w-3" />}
                      {copiado === e.cut ? "Copiado" : "Copiar"}
                    </button>
                  </span>
                </td>
                <td className="font-medium text-slate-800" title={e.asunto}>{e.asunto}</td>
                <td>
                  <span
                    title={e.estadoActual === "EN_REVISION" ? "En trámite" : e.estadoActual}
                    className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${estadoClase}`}
                  >
                    {e.estadoActual}
                  </span>
                </td>
                <td>
                  <span
                    aria-label={`Estado SLA: ${estadoSlaEtiqueta}`}
                    className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${estadoSla ? clasesSla[estadoSla] : "border-slate-200 bg-slate-50 text-slate-600"}`}
                  >
                    {estadoSlaEtiqueta}
                  </span>
                </td>
                <td>
                  <span
                    className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${area.badgeClase}`}
                    title={area.descripcion}
                  >
                    {area.nombre}
                  </span>
                </td>
                <td className="text-xs text-slate-600"><FechaRutaDoc valor={e.fechaRadicacion} /></td>
                <td className="text-center">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-900/30 bg-blue-50/60 px-3 py-1.5 text-xs font-bold text-blue-950 transition hover:bg-blue-900 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    onClick={() => onVerExpediente(e)}
                    aria-label={`Ver ${e.cut}`}
                  >
                    <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                    Ver
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
