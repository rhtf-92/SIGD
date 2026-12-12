import { useId, useState } from "react";
import type {
  ActuacionRutaDoc,
  BitacoraEventoExpediente,
  ResumenTrazabilidadExpediente,
} from "../../types/trazabilidadExpediente";
import TimelineItemCard from "./TimelineItemCard";

interface ExpedienteTimelineProps {
  eventos: (BitacoraEventoExpediente | ActuacionRutaDoc)[];
  resumen?: ResumenTrazabilidadExpediente | null;
  cargando?: boolean;
  onVerComprobante?: () => void;
}

const formateadorResumen = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const ETIQUETA_ESTADO_DOC: Record<string, string> = {
  REGISTRADO: "Registrado",
  PENDIENTE_PAGO: "Pago pendiente",
  PENDIENTE_DISPONIBILIDAD: "Pendiente de disponibilidad",
  RECEPCIONADO: "Recepcionado",
  EN_CALIFICACION: "En calificación",
  DERIVADO: "Derivado",
  EN_REVISION: "En revisión",
  OBSERVADO: "Observado",
  SUBSANADO: "Subsanado",
  ATENDIDO: "Atendido",
  EN_FIRMA: "En firma",
  RESUELTO: "Resuelto",
  ARCHIVADO: "Archivado",
  RECHAZADO: "Rechazado",
  ANULADO: "Anulado",
};

const ETIQUETA_ESTADO_ECO: Record<string, string> = {
  PAGADO: "Pagado",
  PENDIENTE_PAGO: "Pago pendiente",
  GRATUITO: "Gratuito",
  NO_REGISTRADO: "Sin orden registrada",
};

const ESTADOS_SIN_RECEPCION_INICIAL = new Set(["REGISTRADO", "PENDIENTE_PAGO", "PENDIENTE_DISPONIBILIDAD"]);

/**
 * Timeline inmutable de trazabilidad (ENT-M03-03 + Bloque D).
 * Componente de SOLO LECTURA: distingue movimiento económico de transferencia de custodia,
 * diferencia DERIVADO pendiente de recepción vs RECEPCIONADO, y muestra "No registrado"
 * cuando falta algún dato histórico sin fabricarlo.
 */
export default function ExpedienteTimeline({
  eventos,
  resumen = null,
  cargando = false,
  onVerComprobante,
}: ExpedienteTimelineProps) {
  const [historialDesplegado, setHistorialDesplegado] = useState(false);
  const historialPanelId = useId();

  if (cargando) {
    return (
      <p className="text-sm text-slate-500">Cargando trazabilidad del expediente…</p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold text-slate-900">
            Hoja de Ruta y Trazabilidad
          </h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-mono text-slate-600">
            {eventos.length} actuación(es) registrada(s)
          </span>
        </div>

        <button
          type="button"
          onClick={() => setHistorialDesplegado((abierto) => !abierto)}
          aria-expanded={historialDesplegado}
          aria-controls={historialPanelId}
          className="inline-flex items-center gap-2 rounded-lg bg-[#004D9E] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#003B7A] focus:outline-none focus:ring-2 focus:ring-[#004D9E]/40 transition cursor-pointer"
        >
          <svg
            className="h-4 w-4 shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <span>
            {historialDesplegado
              ? "Ocultar historial de trazabilidad"
              : "Ver historial de trazabilidad"}
          </span>
          <svg
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-300 ${
              historialDesplegado ? "rotate-180" : ""
            }`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      {resumen && (
        <section
          aria-label="Resumen de trazabilidad y custodia"
          className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
        >
          <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <p className="font-semibold uppercase text-[10px] text-slate-500">CUT y Procedimiento</p>
              <p className="mt-1 font-mono font-bold text-slate-900">{resumen.cut || "No registrado"}</p>
              <p className="text-slate-700">{resumen.procedimientoCodigo} · {resumen.procedimientoNombre || "No registrado"}</p>
            </div>

            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <p className="font-semibold uppercase text-[10px] text-slate-500">Estado Documentario</p>
              <p className="mt-1 font-bold text-slate-900">
                {ETIQUETA_ESTADO_DOC[resumen.estadoDocumentario] ?? resumen.estadoDocumentario ?? "No registrado"}
              </p>
              <p className={
                resumen.derivadoPendienteRecepcion ||
                (!resumen.fechaUltimaRecepcionConfirmada && ESTADOS_SIN_RECEPCION_INICIAL.has(resumen.estadoDocumentario))
                  ? "text-amber-800 font-semibold"
                  : "text-slate-700 font-semibold"
              }>
                {resumen.derivadoPendienteRecepcion
                  ? `Derivado (pendiente de recepción en ${resumen.areaDestinoPendienteRecepcion ?? "destino"})`
                  : !resumen.fechaUltimaRecepcionConfirmada && ESTADOS_SIN_RECEPCION_INICIAL.has(resumen.estadoDocumentario)
                    ? "Pendiente de recepción formal en Mesa de Partes"
                    : "Custodia recepcionada / confirmada en área"}
              </p>
            </div>

            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <p className="font-semibold uppercase text-[10px] text-slate-500">Área Actual</p>
              <p className="mt-1 font-bold text-slate-900">
                {resumen.areaActualConfirmada ||
                  (!resumen.fechaUltimaRecepcionConfirmada && ESTADOS_SIN_RECEPCION_INICIAL.has(resumen.estadoDocumentario)
                    ? "Mesa de Partes Virtual (por recepcionar)"
                    : "Por asignar")}
              </p>
              <p className="text-slate-600">
                Recepción:{" "}
                {resumen.fechaUltimaRecepcionConfirmada
                  ? formateadorResumen.format(new Date(resumen.fechaUltimaRecepcionConfirmada))
                  : "Pendiente de recepción"}
              </p>
            </div>

            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <p className="font-semibold uppercase text-[10px] text-slate-500">Estado Económico (sin traslado de custodia)</p>
              <p className="mt-1 font-bold text-slate-900">
                {ETIQUETA_ESTADO_ECO[resumen.estadoEconomico] ?? resumen.estadoEconomico}
              </p>
              <p className="text-slate-600">
                {resumen.reciboNumero ? `Recibo N.º ${resumen.reciboNumero}` : resumen.ordenPagoCodigo ? `Orden ${resumen.ordenPagoCodigo}` : "Sin orden emitida"}
              </p>
              {resumen.tieneComprobante && onVerComprobante && (
                <button
                  type="button"
                  onClick={onVerComprobante}
                  className="mt-1 font-semibold text-[#004D9E] underline cursor-pointer"
                >
                  Ver / Imprimir comprobante (80 mm)
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] text-slate-600">
            {resumen.detalleEstadoEconomico}
          </p>
        </section>
      )}

      <div
        id={historialPanelId}
        aria-hidden={!historialDesplegado}
        className={`grid transition-[grid-template-rows,opacity,margin,visibility] duration-300 ease-in-out ${
          historialDesplegado
            ? "mt-4 grid-rows-[1fr] opacity-100 visible"
            : "!mt-0 grid-rows-[0fr] opacity-0 pointer-events-none invisible"
        }`}
      >
        <div className="overflow-hidden">
          <div className="pt-1">
            {eventos.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                <p className="font-semibold text-slate-700">Este expediente todavía no registra movimientos en su bitácora.</p>
                <p className="mt-1 text-xs text-slate-500">
                  Expediente registrado en Mesa de Partes. Pendiente de primera derivación o actuación administrativa.
                </p>
              </div>
            ) : (
              <ol className="relative space-y-4 border-l-2 border-slate-200 pl-0">
                {eventos.map((evento, indice) => (
                  <TimelineItemCard
                    key={"movimientoId" in evento ? evento.movimientoId : evento.eventoId}
                    evento={evento}
                    esMasReciente={indice === eventos.length - 1}
                  />
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
