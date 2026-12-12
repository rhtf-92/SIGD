import {
  ETIQUETAS_TIPO_EVENTO,
  type BitacoraEventoExpediente,
  type ActuacionRutaDoc,
} from "../../types/trazabilidadExpediente";
import { ETIQUETAS_ESTADO_FLUJO } from "../../types/expediente";

interface TimelineItemCardProps {
  evento: BitacoraEventoExpediente | ActuacionRutaDoc;
  /** Indica si es el último nodo (más reciente) para resaltarlo visualmente. */
  esMasReciente?: boolean;
}

const formateadorFechaHora = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const ORIGEN_ESTILOS: Record<string, { bg: string; text: string; label: string }> = {
  TRAMICORE: { bg: "bg-sky-50 border-sky-200", text: "text-sky-700", label: "TramiCore" },
  TESORERIA: { bg: "bg-emerald-50 border-emerald-200", text: "text-emerald-700", label: "Tesorería" },
  RUTADOC: { bg: "bg-indigo-50 border-indigo-200", text: "text-indigo-700", label: "RutaDoc" },
  DOCUCORE: { bg: "bg-amber-50 border-amber-200", text: "text-amber-700", label: "DocuCore" },
  CASILLA: { bg: "bg-purple-50 border-purple-200", text: "text-purple-700", label: "Casilla Electrónica" },
  CASILLA_ELECTRONICA: { bg: "bg-purple-50 border-purple-200", text: "text-purple-700", label: "Casilla Electrónica" },
  ARCHIVO_CENTRAL: { bg: "bg-teal-50 border-teal-200", text: "text-teal-700", label: "Archivo Central" },
};

const ETIQUETAS_EVENTO_TRAZABILIDAD: Record<string, string> = {
  RADICACION_ASIENTO_REGISTRAL: "Radicación (Asiento registral)",
  ORDEN_PAGO_GENERADA: "Orden de pago generada",
  PAGO_CONFIRMADO: "Pago confirmado",
  EXPEDIENTE_HABILITADO: "Expediente habilitado",
  RECEPCION: "Recepción formal",
  INICIAR_CALIFICACION: "Iniciar calificación",
  DERIVACION: "Derivación",
  OBSERVACION: "Observación",
  SUBSANACION: "Subsanación",
  ASIGNACION_EVALUADOR_DOCENTE: "Asignación de docente evaluador",
  PROYECTO_RESOLUCION_ELABORADO: "Proyecto de resolución elaborado",
  RESERVADO_PARA_FIRMA: "Reservado para firma",
  ENVIAR_A_FIRMA: "Enviado a firma",
  ELEVAR_A_FIRMA: "Elevado a firma",
  FIRMA_DIGITAL: "Firma digital",
  NOTIFICACION_DEPOSITADA_CASILLA: "Notificación depositada en casilla",
  ACUSE_DIGITAL_GENERADO: "Acuse digital generado",
  CIERRE_ADMINISTRATIVO: "Cierre administrativo",
  CUSTODIA_ARCHIVO_CENTRAL: "Custodia en Archivo Central",
};

const ETIQUETAS_ESTADO_EXTRA: Record<string, string> = {
  INICIO: "Inicio",
  HABILITADO: "Habilitado",
  EN_EVALUACION: "En evaluación",
  EN_CUSTODIA: "En custodia",
  PENDIENTE_PAGO: "Pendiente de pago",
  PENDIENTE_DISPONIBILIDAD: "Pendiente de disponibilidad",
  EN_FIRMA: "En firma digital",
  RESERVADO_PARA_FIRMA: "Reservado para firma",
  ENVIAR_A_FIRMA: "Enviado a firma",
};

function formatearEventoTrazabilidad(evento: string): string {
  const clave = evento.trim().toUpperCase();
  return ETIQUETAS_EVENTO_TRAZABILIDAD[clave] ?? clave.replace(/_/g, " ");
}

function formatearEstadoTrazabilidad(estado?: string | null): string {
  if (!estado || !estado.trim()) return "—";
  const clave = estado.trim().toUpperCase();
  return (
    ETIQUETAS_ESTADO_EXTRA[clave] ??
    ETIQUETAS_ESTADO_FLUJO[clave] ??
    clave.charAt(0) + clave.slice(1).toLocaleLowerCase("es").replaceAll("_", " ")
  );
}

function formatearPermanencia(duracionMinutos: number | null): string {
  if (duracionMinutos == null || !Number.isFinite(duracionMinutos) || duracionMinutos < 0) {
    return "—";
  }
  const mins = Math.round(duracionMinutos);
  if (mins < 60) return `${mins} min`;
  const horas = Math.floor(mins / 60);
  const resto = mins % 60;
  if (horas < 24) return `${horas} h ${resto} min`;
  const dias = Math.floor(horas / 24);
  return `${dias} d ${horas % 24} h`;
}

export default function TimelineItemCard({
  evento,
  esMasReciente = false,
}: TimelineItemCardProps) {
  if ("movimientoId" in evento) {
    const estiloOrigen = evento.origen
      ? ORIGEN_ESTILOS[evento.origen] ?? { bg: "bg-slate-50 border-slate-200", text: "text-slate-700", label: evento.origen }
      : null;

    const esEconomico =
      evento.categoriaMovimiento === "MOVIMIENTO_ECONOMICO" || evento.tipoActuacion === "FINANCIERO";
    const trasladaCustodia = evento.trasladaCustodia === true;
    const areaOrigenTexto = evento.areaOrigenVisible ?? (evento.remitente?.trim() || "—");
    const areaDestinoTexto = evento.areaDestinoVisible ?? (evento.destinatario?.trim() || evento.unidadOrganica?.trim() || "—");
    const responsableTexto =
      evento.responsableVisible
      ?? (evento.usuarioOperadorNombre?.trim() || null)
      ?? (/^\d+$/.test(evento.usuarioOperadorId)
        ? `Operador histórico #${evento.usuarioOperadorId}`
        : /^[0-9a-f-]{36}$/i.test(evento.usuarioOperadorId)
        ? "Usuario registrado del sistema"
        : evento.usuarioOperadorId || "—");

    const etiquetaCustodia = esEconomico
      ? "Movimiento económico (sin traslado físico a Tesorería)"
      : trasladaCustodia
      ? "Transferencia de custodia"
      : "Actuación documental";

    return (
      <li className="relative pl-10">
        <span aria-hidden="true" className={`absolute left-0 top-1.5 h-5 w-5 rounded-full border-2 ${esMasReciente ? "border-blue-700 bg-blue-700" : "border-slate-300 bg-white"}`} />
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-slate-400">#{evento.secuencia}</span>
              <h3 className="text-sm font-bold text-slate-900">{formatearEventoTrazabilidad(evento.evento)}</h3>
              {estiloOrigen && (
                <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${estiloOrigen.bg} ${estiloOrigen.text}`}>
                  {estiloOrigen.label}
                </span>
              )}
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                  esEconomico
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : trasladaCustodia
                    ? "border-blue-200 bg-blue-50 text-blue-800"
                    : "border-slate-200 bg-slate-50 text-slate-700"
                }`}
              >
                {etiquetaCustodia}
              </span>
              {evento.estadoRecepcion === "DERIVADO_PENDIENTE_RECEPCION" && (
                <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                  DERIVADO · Pendiente de recepción
                </span>
              )}
              {evento.estadoRecepcion === "RECEPCIONADO" && (
                <span className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                  RECEPCIONADO · Confirmado
                </span>
              )}
            </div>
            <time dateTime={evento.fechaHora} className="text-xs font-medium text-slate-500">
              {Number.isFinite(Date.parse(evento.fechaHora)) ? formateadorFechaHora.format(new Date(evento.fechaHora)) : evento.fechaHora}
            </time>
          </div>
          <dl className="mt-3 grid gap-2 break-words text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="font-semibold text-slate-700">Dependencia de origen</dt>
              <dd>{areaOrigenTexto}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Dependencia de destino / ámbito</dt>
              <dd>{areaDestinoTexto}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Responsable</dt>
              <dd title={evento.usuarioOperadorId ? `Ref.: ${evento.usuarioOperadorId}` : undefined}>{responsableTexto}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Transición documentaria</dt>
              <dd className="font-medium text-slate-800">{formatearEstadoTrazabilidad(evento.estadoAnterior)} → {formatearEstadoTrazabilidad(evento.estadoNuevo)}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Fecha de recepción</dt>
              <dd>
                {evento.fechaRecepcion && Number.isFinite(Date.parse(evento.fechaRecepcion))
                  ? formateadorFechaHora.format(new Date(evento.fechaRecepcion))
                  : evento.estadoRecepcion === "DERIVADO_PENDIENTE_RECEPCION"
                  ? "Pendiente de recepción en destino"
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Tiempo de permanencia</dt>
              <dd>{formatearPermanencia(evento.duracionMinutos)}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Documento de sustento</dt>
              <dd>{evento.documentoSustento || "—"}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Unidad orgánica</dt>
              <dd>{evento.unidadOrganica?.trim() || "—"}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">Tipo de actuación</dt>
              <dd>{evento.tipoActuacion}</dd>
            </div>
          </dl>
          {evento.proveido != null && (
            <div className="mt-2.5 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs text-slate-700">
              <span className="font-semibold text-slate-900">Proveído / Detalle: </span>
              {typeof evento.proveido === "string" ? evento.proveido : JSON.stringify(evento.proveido, null, 2)}
            </div>
          )}
          {Object.keys(evento.datosAsociados ?? {}).length > 0 && (
            <details className="mt-2 text-xs text-slate-500">
              <summary className="cursor-pointer font-medium hover:text-slate-700">Metadatos estructurados</summary>
              <pre className="mt-1 max-h-36 overflow-auto rounded bg-slate-50 p-2 whitespace-pre-wrap break-words text-[11px]">{JSON.stringify(evento.datosAsociados, null, 2)}</pre>
            </details>
          )}
        </article>
      </li>
    );
  }
  return (
    <li className="relative pl-10">
      <span
        className={`absolute left-0 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 ${
          esMasReciente
            ? "border-blue-700 bg-blue-700"
            : "border-slate-300 bg-white"
        }`}
        aria-hidden="true"
      />

      <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            {ETIQUETAS_TIPO_EVENTO[evento.tipoEvento]}
          </h3>
          <time
            dateTime={evento.timestamp}
            className="text-xs font-medium text-slate-500"
          >
            {formateadorFechaHora.format(new Date(evento.timestamp))}
          </time>
        </div>

        <p className="mt-1 text-sm text-slate-600">
          {evento.descripcionDetallada}
        </p>

        <dl className="mt-3 grid gap-1 text-xs text-slate-500 sm:grid-cols-2">
          <div>
            <dt className="inline font-semibold text-slate-600">Usuario: </dt>
            <dd className="inline">{evento.usuarioNombre || "—"}</dd>
          </div>
          <div>
            <dt className="inline font-semibold text-slate-600">Área: </dt>
            <dd className="inline">{evento.areaNombre || "—"}</dd>
          </div>
          {evento.estadoAnterior && (
            <div>
              <dt className="inline font-semibold text-slate-600">
                Transición:{" "}
              </dt>
              <dd className="inline">
                {formatearEstadoTrazabilidad(evento.estadoAnterior)} → {formatearEstadoTrazabilidad(evento.estadoNuevo)}
              </dd>
            </div>
          )}
          <div className="truncate" title={evento.hashTransaccion}>
            <dt className="inline font-semibold text-slate-600">
              Hash SHA-256:{" "}
            </dt>
            <dd className="inline font-mono">
              {evento.hashTransaccion.slice(0, 16)}…
            </dd>
          </div>
        </dl>
      </article>
    </li>
  );
}
