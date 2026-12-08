import type { Resumen } from "../../pages/expedientes/rutadoc/rutadoc.dto";
import { FechaRutaDoc } from "../../pages/expedientes/rutadoc/RutaDocEstado";
import { obtenerInfoArea } from "../../utils/areaPresentacion";

export default function ExpedienteTable({
  expedientes,
  onVerExpediente,
}: {
  expedientes: Resumen[];
  onVerExpediente: (expediente: Resumen) => void;
}) {
  if (!expedientes.length) {
    return (
      <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
        No hay expedientes con los filtros aplicados.
      </p>
    );
  }

  return (
    <div
      role="region"
      aria-label="Tabla de expedientes, desplazamiento horizontal"
      tabIndex={0}
      className="w-full max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
    >
      <table className="w-full min-w-[56rem] table-fixed text-left text-sm [&_td]:break-words [&_td]:px-3.5 [&_td]:py-3 [&_td]:align-top [&_th]:px-3.5 [&_th]:py-2.5">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-600">
          <tr>
            {["CUT", "Asunto", "Estado", "Área actual", "Radicación", "Detalle"].map((t) => (
              <th scope="col" key={t}>
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {expedientes.map((e) => {
            const area = obtenerInfoArea(e.areaActualId, e.areaActualNombre);
            return (
              <tr key={e.idExpediente} className="transition-colors hover:bg-slate-50/70">
                <td className="font-mono font-bold text-slate-900 text-xs sm:text-sm">
                  {e.cut}
                </td>
                <td className="text-slate-800 leading-snug">{e.asunto}</td>
                <td>
                  <div className="space-y-1">
                    <span className="inline-block rounded-md px-2 py-0.5 text-xs font-semibold border border-slate-200 bg-slate-50 text-slate-800">
                      {e.estadoActual}
                    </span>
                    {e.estadoActual === "RESUELTO" && e.estadoEntregaDetalle && (
                      <p className="text-[11px] font-medium text-amber-800">
                        {e.estadoEntregaDetalle}
                      </p>
                    )}
                  </div>
                </td>
                <td>
                  <div className="space-y-1">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold border ${area.badgeClase}`}
                      title={area.descripcion}
                    >
                      {area.nombre}
                    </span>
                    {e.estadoActual === "DERIVADO" && (
                      <p className="text-[11px] font-medium text-indigo-800">
                        En tránsito (recepción pendiente)
                        {e.areaOrigenNombre ? ` · Desde ${e.areaOrigenNombre}` : ""}
                      </p>
                    )}
                    {["RECEPCIONADO", "EN_CALIFICACION", "EN_REVISION"].includes(e.estadoActual) && (
                      <p className="text-[11px] text-slate-600">
                        Recibido · Custodia activa
                        {e.usuarioAsignadoNombre ? ` · Asignado: ${e.usuarioAsignadoNombre}` : ""}
                      </p>
                    )}
                    {e.estadoActual === "ARCHIVADO" && (
                      <p className="text-[11px] text-slate-500">Custodia pasiva (Archivo)</p>
                    )}
                  </div>
                </td>
                <td className="text-slate-600 text-xs">
                  <FechaRutaDoc valor={e.fechaRadicacion} />
                </td>
                <td>
                  <button
                    type="button"
                    className="rounded-lg border border-blue-800 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                    onClick={() => onVerExpediente(e)}
                    aria-label={`Ver ${e.cut}`}
                  >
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
