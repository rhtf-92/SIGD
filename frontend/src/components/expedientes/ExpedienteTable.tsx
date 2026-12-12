import type { ExpedienteSGD, ExpedienteResumenRutaDoc } from "../../types/expediente";
import { descargarDocumentoSeguro } from "../../services/descargaDocumentoService";
import SlaBadge from "./SlaBadge";

interface ExpedienteTableProps<T> {
  expedientes: T[];
  onVerExpediente: (expediente: T) => void;
  seleccionados?: string[];
  onToggleSeleccion?: (idExpediente: string) => void;
  onSeleccionarTodos?: () => void;
  permitirSeleccion?: boolean;
}

const formateadorFecha = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function formatearFechaIngreso(fecha: string | null | undefined): string {
  if (!fecha) return '—';
  const instante = new Date(fecha);
  return Number.isNaN(instante.getTime()) ? '—' : formateadorFecha.format(instante);
}

export default function ExpedienteTable<T extends ExpedienteSGD | ExpedienteResumenRutaDoc>({
  expedientes,
  onVerExpediente,
  seleccionados = [],
  onToggleSeleccion,
  onSeleccionarTodos,
  permitirSeleccion = false,
}: ExpedienteTableProps<T>) {
  if (expedientes.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        No hay expedientes en esta pestaña con los filtros aplicados.
      </div>
    );
  }

  const todosSeleccionados =
    expedientes.length > 0 &&
    expedientes.every((e) => {
      const id = "idExpediente" in e ? e.idExpediente : e.id;
      return seleccionados.includes(id);
    });

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            {permitirSeleccion && (
              <th className="w-10 px-4 py-3 text-center">
                <input
                  type="checkbox"
                  checked={todosSeleccionados}
                  onChange={() => onSeleccionarTodos && onSeleccionarTodos()}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  aria-label="Seleccionar todos los expedientes de la página"
                />
              </th>
            )}
            <th className="px-4 py-3">CUT</th>
            <th className="px-4 py-3">Asunto</th>
            <th className="px-4 py-3">Solicitante</th>
            <th className="px-4 py-3">Serie CCD</th>
            <th className="px-4 py-3 text-center">Folios</th>
            <th className="px-4 py-3">Fecha Ingreso</th>
            <th className="px-4 py-3">Plazo Restante</th>
            <th className="sticky right-0 z-10 bg-slate-50 px-4 py-3 text-right shadow-[-6px_0_8px_-6px_rgba(15,23,42,0.14)]">Acciones</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {expedientes.map((expediente) => {
            const real = "idExpediente" in expediente;
            const id = real ? expediente.idExpediente : expediente.id;
            const estaSeleccionado = seleccionados.includes(id);

            return (
              <tr
                key={id}
                className={`transition-colors hover:bg-slate-50 ${
                  estaSeleccionado ? "bg-blue-50/50" : ""
                }`}
              >
                {permitirSeleccion && (
                  <td className="px-4 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={estaSeleccionado}
                      onChange={() => onToggleSeleccion && onToggleSeleccion(id)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      aria-label={`Seleccionar expediente ${real ? expediente.cut : expediente.codigoExpediente}`}
                    />
                  </td>
                )}
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold text-blue-700">
                  <div>{real ? expediente.cut : expediente.codigoExpediente}</div>
                  {real && (
                    <div className="mt-1 font-sans text-[10px] font-medium text-slate-500">
                      Doc.: <span className="font-semibold text-slate-700">{expediente.estadoActual}</span>
                      {expediente.areaActualNombre ? ` · ${expediente.areaActualNombre}` : ""}
                    </div>
                  )}
                  {real && expediente.habilitacionInfo && (
                    <div className="mt-1 flex items-center gap-1">
                      <span className="font-sans text-[10px] text-slate-400">Econ.:</span>
                      {expediente.habilitacionInfo.estadoPago === 'PAGADO' || expediente.habilitacionInfo.estadoPago === 'VERIFICADO' || expediente.habilitacionInfo.pagoVerificado ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void descargarDocumentoSeguro(
                              `/api/v1/tesoreria/pasarela/expedientes/${encodeURIComponent(expediente.cut)}/comprobante/pdf`,
                              `Recibo_Oficial_${expediente.cut}.pdf`
                            );
                          }}
                          title="Estado económico: Pagado. Descargar Comprobante Oficial (PDF)"
                          className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-300 hover:bg-emerald-100 transition cursor-pointer"
                        >
                          ✓ PAGADO
                        </button>
                      ) : expediente.habilitacionInfo.requierePago || expediente.habilitacionInfo.estadoPago === 'PENDIENTE' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void descargarDocumentoSeguro(
                              `/api/v1/tramites/publico/expedientes/${encodeURIComponent(expediente.cut)}/orden-pago/pdf`,
                              `Orden_Pago_${expediente.cut}.pdf`
                            );
                          }}
                          title="Estado económico: Pendiente de pago. Descargar Orden de Pago (PDF)"
                          className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-300 hover:bg-amber-100 transition cursor-pointer"
                        >
                          PAGO PENDIENTE
                        </button>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 border border-slate-200">
                          NO REQUIERE PAGO
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td className="max-w-xs px-4 py-3 text-slate-800">
                  {expediente.asunto}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                  {real ? (expediente.solicitanteNombre ?? "Sin nombre registrado") : expediente.solicitante.nombreOrazonSocial}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                  {real ? "Sin serie CCD asignada" : expediente.clasificacionCCD.serieDocumental}
                </td>
                <td className="px-4 py-3 text-center text-slate-600">
                  {real ? (expediente.totalFolios ?? 0) : expediente.cantidadFolios}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                  {formatearFechaIngreso(expediente.fechaIngreso ?? (real ? expediente.fechaRadicacion : undefined))}
                </td>
                <td className="whitespace-nowrap px-4 py-3">
                  {real ? (
                    <SlaBadge
                      fechaIngreso={expediente.fechaIngreso ?? expediente.fechaRadicacion}
                      plazoMaximoDiasHabiles={expediente.tipoTramitePlazoDias ?? undefined}
                    />
                  ) : <SlaBadge
                    fechaIngreso={expediente.fechaIngreso}
                    fechaLimiteAtencion={expediente.fechaLimiteAtencion}
                  />}
                </td>
                <td className="sticky right-0 z-10 bg-white whitespace-nowrap px-4 py-3 text-right shadow-[-6px_0_8px_-6px_rgba(15,23,42,0.14)]">
                  <button
                    type="button"
                    onClick={() => onVerExpediente(expediente)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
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
